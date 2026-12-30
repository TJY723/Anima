"""ModelGateway: outbound LLM calls (OpenAI-compatible & Ollama), budgets, and egress transparency.

Every outbound payload that carries user events, memories, or documents is logged in
``egress_log`` (provider, model, purpose, item IDs, token counts, status) so the user
can audit exactly what left the machine (docs/security/principles.md #3).
"""

from __future__ import annotations

import base64
import binascii
import ipaddress
import json
import re
import time
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any, Callable, Iterable, Literal, get_args
from urllib.parse import urlsplit

import httpx

from anima.core.db import Database, utcnow
from anima.core.errors import (
    BudgetExceededError,
    ModelGatewayError,
    ModelNotConfiguredError,
    NotFound,
    PolicyViolation,
)
from anima.core.ids import new_id
from anima.core.secrets import SecretStore, mask_key

ProviderKind = Literal["openai_compatible", "ollama"]
ModelRole = Literal["extraction", "chat", "embedding", "rerank", "speech", "hearing", "vision", "drawing"]
ROLES: tuple[str, ...] = get_args(ModelRole)
MAX_SOUND = 12_000_000
MAX_PICTURE = 20_000_000

# Names and addresses follow each service's own documentation, last read on 2026-12-24. Names retire quickly,
# so connect() looks at what the key can really use before anything is kept.
PROVIDER_PRESETS: list[dict[str, str]] = [
    {"id": "deepseek", "name": "DeepSeek 官方", "kind": "openai_compatible", "base_url": "https://api.deepseek.com/v1",
     "suggested_model": "deepseek-flash", "key_url": "https://platform.deepseek.com/api_keys", "note": "按用量付费"},
    {"id": "zhipu", "name": "智谱 BigModel", "kind": "openai_compatible",
     "base_url": "https://open.bigmodel.cn/api/paas/v4", "suggested_model": "glm-4.7-flash",
     "key_url": "https://bigmodel.cn/usercenter/proj-mgmt/apikeys", "note": "这个模型免费"},
    {"id": "siliconflow", "name": "硅基流动 SiliconFlow", "kind": "openai_compatible",
     "base_url": "https://api.siliconflow.cn/v1", "suggested_model": "deepseek-ai/DeepSeek-V4.1-Flash",
     "key_url": "https://cloud.siliconflow.cn/account/ak", "note": "按用量付费，也有声音和画图"},
    {"id": "ollama", "name": "Ollama（本机）", "kind": "ollama", "base_url": "http://127.0.0.1:11434",
     "suggested_model": "qwen2.5:7b", "key_url": "", "note": "不用密钥，内容不离开电脑"},
    {"id": "dashscope", "name": "阿里云百炼（Qwen 通义千问）", "kind": "openai_compatible",
     "base_url": "https://dashscope.aliyuncs.com/compatible-mode/v1", "suggested_model": "qwen3.7-flash",
     "key_url": "https://bailian.console.aliyun.com/cn-beijing/model/settings/api-key", "note": "按用量付费"},
    {"id": "ark", "name": "火山方舟（豆包 Doubao）", "kind": "openai_compatible",
     "base_url": "https://ark.cn-beijing.volces.com/api/v3", "suggested_model": "doubao-seed-2-1-lite-260915",
     "key_url": "https://ark.volcengine.com/region:cn-beijing/apiKey", "note": "按用量付费"},
    {"id": "moonshot", "name": "Moonshot（Kimi）", "kind": "openai_compatible",
     "base_url": "https://api.moonshot.cn/v1", "suggested_model": "kimi-k3",
     "key_url": "https://platform.kimi.com/console/api-keys", "note": "按用量付费，旗舰模型"},
    {"id": "minimax", "name": "MiniMax", "kind": "openai_compatible",
     "base_url": "https://api.minimax.cn/v1", "suggested_model": "MiniMax-M3.1-Flash",
     "key_url": "https://platform.minimax.cn/user-center/basic-information/interface-key", "note": "按用量付费"},
    {"id": "openai", "name": "OpenAI", "kind": "openai_compatible", "base_url": "https://api.openai.com/v1",
     "suggested_model": "gpt-6-luna", "key_url": "https://platform.openai.com/api-keys", "note": "按用量付费"},
    {"id": "gemini", "name": "Google Gemini", "kind": "openai_compatible",
     "base_url": "https://generativelanguage.googleapis.com/v1beta/openai", "suggested_model": "gemini-3.8-flash",
     "key_url": "https://aistudio.google.com/apikey", "note": "有免费额度，免费时谷歌会用内容改进产品"},
    {"id": "openrouter", "name": "OpenRouter", "kind": "openai_compatible", "base_url": "https://openrouter.ai/api/v1",
     "suggested_model": "deepseek/deepseek-v4.1-flash", "key_url": "https://openrouter.ai/settings/keys",
     "note": "一个密钥用多家模型"},
    {"id": "lmstudio", "name": "LM Studio（本机）", "kind": "openai_compatible", "base_url": "http://127.0.0.1:1234/v1",
     "suggested_model": "local-model", "key_url": "", "note": "不用密钥，内容不离开电脑"},
]
_NOT_FOR_TALK = re.compile(r"embed|bge|rerank|tts|asr|speech|voice|audio|whisper|image|draw|video|ocr|moderation|cogview|cosy|imagen|veo|lyria",
                           re.I)
_FOR_SEARCH = re.compile(r"embed|bge-(?!rerank)", re.I)
_LIGHT = re.compile(r"flash|lite|mini|small|luna|turbo|air", re.I)

DEFAULT_DREAMING_POLICY: dict[str, Any] = {
    "auto_extract": True,
    "read_moods": True,              # let a companion read the last lines and say how it feels
    "quiet_mode": True,              # auto-admit reasonable memories quietly; only ask user on conflicts
    "paused": False,
    "daily_token_budget": 200_000,   # 0 means unlimited
    "auto_admit_confidence": 0.80,
    "nightly_enabled": False,
    "schedule_hour": 3,
    "off_peak_only": False,          # prefer off-peak 50% discount windows (night/weekend)
    "fallback_to_eco_on_budget": True,
    "remember_own": "",              # in the owner's words: what is worth keeping
    "forget_own": "",                # and what is never written down
    "gather": 0,                     # new lines to wait for before a conversation is read, 0 is right away
    "recall_count": 5,               # memories that may go with one reply
}


class Stopped(Exception):
    """The owner no longer wants the answer. Not an error, so nothing that handles errors may keep the turn."""


@dataclass
class ChatResult:
    content: str
    tokens_in: int
    tokens_out: int
    provider_id: str
    provider_name: str
    model: str
    egress_id: str


def normalize_base_url(kind: ProviderKind, raw: str) -> str:
    url = raw.strip().rstrip("/")
    if not url.startswith(("http://", "https://")):
        raise PolicyViolation("接口地址必须以 http:// 或 https:// 开头")
    try:
        parts = urlsplit(url)
        if (not parts.hostname or parts.port == 0 or parts.username is not None or "?" in url or "#" in url
                or "\\" in url or "%" in parts.netloc or any(ord(ch) < 33 or ch.isspace() for ch in url)):
            raise ValueError
    except ValueError:
        raise PolicyViolation("请只填写有效的服务地址和路径，密钥请单独填写") from None
    if kind == "openai_compatible":
        # Accept bare host like https://api.deepseek.com and add /v1 automatically;
        # preserve explicit versioned paths like /v1, /api/v1, /v1beta/openai, /api/paas/v4.
        after_scheme = url.split("://", 1)[1]
        if "/" not in after_scheme:
            url = f"{url}/v1"
    return url


def _check_destination(base: str, secret: str) -> None:
    if secret and (not secret.isascii() or any(ord(ch) < 33 or ord(ch) > 126 for ch in secret)):
        raise PolicyViolation("密钥格式不正确，请检查有无空格或换行")
    if secret and not base.startswith("https://"):
        host = urlsplit(base).hostname
        try:
            local = ipaddress.ip_address(host or "").is_loopback
        except ValueError:
            local = host == "localhost"
        if not local:
            raise PolicyViolation("带密钥的远程接口必须使用 HTTPS，避免明文传输")


def _status_error(status: int) -> ModelGatewayError:
    detail = {
        400: "请检查模型名称与接口格式",
        401: "请更新密钥", 403: "请检查模型权限", 404: "请检查接口地址和模型名称",
        402: "请核对接口余额", 429: "请求过于频繁或达到限额，请稍后重试",
    }.get(status, "模型服务暂时无法使用，请稍后重试")
    # Never store the provider response body. It may echo a key or conversation.
    return ModelGatewayError(f"模型接口返回 HTTP {status}，{detail}")


def _accepting(payload: dict[str, Any], said: str) -> dict[str, Any] | None:
    """The same request without the option this model just refused, or None when the refusal is about something else."""
    said = said.lower()
    for option in ("response_format", "temperature", "max_tokens"):
        if option in said and option in payload:
            rest = {k: v for k, v in payload.items() if k != option}
            return {**rest, "max_completion_tokens": payload[option]} if option == "max_tokens" else rest
    return None


def _quick(base_url: str, model: str) -> dict[str, Any]:
    """Ask models that ponder by default to simply answer, on the services that document the switch."""
    host = urlsplit(base_url).hostname
    if host == "open.bigmodel.cn" and model.lower().startswith("glm-4.7"):
        return {"thinking": {"type": "disabled"}}
    if host == "dashscope.aliyuncs.com" and re.match(r"qwen3\.[78]-flash", model):
        return {"enable_thinking": False}
    if host == "generativelanguage.googleapis.com" and model.lower().startswith("gemini-3"):
        return {"reasoning_effort": "low"}  # It cannot be switched off there.
    return {}


def _model_id(row: dict[str, Any]) -> str:
    """Google lists its models as "models/name" and calls them by the name alone."""
    return str(row["id"]).removeprefix("models/")


def pick_model(listed: list[str], wanted: str) -> str:
    """A model for talking that this key can use: the wanted one, else a light one, else any."""
    if wanted in listed:
        return wanted
    fit = [m for m in listed if not _NOT_FOR_TALK.search(m)]
    return next((m for m in fit if _LIGHT.search(m)), fit[0] if fit else "")


def _safe_error(exc: Exception) -> str:
    if isinstance(exc, Stopped):
        return "你停下了这次回复"
    if isinstance(exc, ModelGatewayError):
        return str(exc)[:300]
    if isinstance(exc, httpx.TimeoutException):
        return "模型请求超时，请稍后重试"
    if isinstance(exc, httpx.RequestError):
        return "无法连接模型，请检查服务地址和网络"
    return "无法解析模型响应，请核对接口协议、模型名称和输出格式"


def hear_seconds(base_url: str) -> int:
    """How long one recording may be. Zhipu documents 30 seconds, others allow more."""
    return 30 if urlsplit(base_url).hostname == "open.bigmodel.cn" else 60


def _sound_kind(data: bytes) -> str:
    if data[:4] == b"RIFF" and data[8:12] == b"WAVE":
        return "audio/wav"
    if data[:3] == b"ID3" or (len(data) > 1 and data[0] == 0xFF and data[1] & 0xE0 == 0xE0):
        return "audio/mpeg"
    if data[:4] == b"OggS":
        return "audio/ogg"
    raise ModelGatewayError("声音服务没有返回可以播放的声音，请核对模型名称")


def _picture_size(base_url: str, model: str) -> dict[str, str]:
    """The square each documented family asks for."""
    name = model.lower()
    size = "1328x1328" if "qwen-image" in name else "1280x1280" if name.startswith("glm-image") else "1024x1024"
    return {"image_size" if (urlsplit(base_url).hostname or "").startswith("api.siliconflow.") else "size": size}


def _picture_url(url: Any, base_url: str) -> str:
    """Where a drawn picture may be fetched from: the open web, or the owner's own service itself."""
    try:
        parts, home = urlsplit(url), urlsplit(base_url)
        if (parts.scheme, parts.netloc) == (home.scheme, home.netloc):
            return url
        host = parts.hostname or ""
        if parts.scheme != "https" or parts.username is not None or "." not in host or host.endswith((".local", ".internal", ".localhost")):
            raise ValueError
        try:
            address = ipaddress.ip_address(host)
        except ValueError:
            return url
        if not address.is_global:
            raise ValueError
        return url
    except (ValueError, TypeError, AttributeError):
        raise ModelGatewayError("画图的服务给了一个不能打开的图片地址") from None


def _words_of(message: dict[str, Any]) -> str:
    content = message.get("content") or ""
    return content if isinstance(content, str) else " ".join(p["text"] for p in content if p.get("type") == "text")


def _for_ollama(message: dict[str, Any]) -> dict[str, Any]:
    """Ollama takes pictures beside the words, not among them."""
    if isinstance(message.get("content"), str):
        return message
    pictures = [p["image_url"]["url"].partition("base64,")[2] for p in message["content"] if p.get("type") == "image_url"]
    return {**message, "content": _words_of(message), "images": pictures}


def _estimate_tokens(text: str) -> int:
    # Fallback only when a local OpenAI-compatible server omits token usage.
    cjk = sum(1 for ch in text if "\u4e00" <= ch <= "\u9fff")
    other = max(0, len(text) - cjk)
    return max(1, cjk + (other + 3) // 4)


def extract_json_object(text: str) -> dict[str, Any]:
    """Parse a JSON object from model output, tolerating ```json fences or brief preambles."""
    s = text.strip()
    if s.startswith("```"):
        s = re.sub(r"^```(?:json)?\s*", "", s, flags=re.IGNORECASE)
        s = re.sub(r"\s*```$", "", s)
        s = s.strip()
    try:
        parsed = json.loads(s)
        if isinstance(parsed, dict):
            return parsed
        if isinstance(parsed, list):
            return {"items": parsed}
    except json.JSONDecodeError:
        pass
    start = s.find("{")
    end = s.rfind("}")
    if start != -1 and end > start:
        try:
            parsed = json.loads(s[start:end + 1])
            if isinstance(parsed, dict):
                return parsed
        except json.JSONDecodeError:
            pass
    raise ModelGatewayError("模型返回的内容不是有效的 JSON 对象")


class ModelGateway:
    def __init__(self, db: Database, secrets: SecretStore, *,
                 transport: httpx.BaseTransport | None = None, timeout: float = 60.0) -> None:
        self.db = db
        self.secrets = secrets
        self._transport = transport
        self._timeout = timeout

    # ------------------------------------------------------------------ providers

    def list_providers(self) -> list[dict[str, Any]]:
        rows = self.db.query("SELECT * FROM model_providers ORDER BY created_at")
        out = []
        for r in rows:
            d = dict(r)
            try:
                secret = self.secrets.get(d["id"]) if d["key_hint"] else None
                if d["key_hint"] and not secret:
                    d["credential_error"] = "找不到此接口的密钥，请重新填写"
            except PolicyViolation as exc:
                # Keep backup/restore reachable when the system vault is locked.
                d["credential_error"] = str(exc)
                secret = None
            d["has_api_key"] = bool(secret)
            out.append(d)
        return out

    def cost_summary(self, *, days: int = 30) -> dict[str, Any]:
        """Aggregate real egress_log token counts and estimate RMB cost transparently."""
        from datetime import datetime, timedelta, timezone

        cutoff = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat(timespec="milliseconds")
        rows = self.db.query(
            "SELECT provider, model, purpose, COALESCE(SUM(tokens_in), 0) AS tin,"
            " COALESCE(SUM(tokens_out), 0) AS tout, COUNT(*) AS calls"
            " FROM egress_log WHERE at >= ? AND status='ok'"
            " GROUP BY provider, model, purpose ORDER BY (tin + tout) DESC",
            (cutoff,),
        )

        # Conservative reference rates (RMB per 1M tokens: (input_rmb, output_rmb))
        def _rate(prov: str, model: str, purpose: str) -> tuple[float, float]:
            m = model.lower()
            p = prov.lower()
            if "ollama" in p or "lm studio" in p or "127.0.0.1" in p or "localhost" in p:
                return (0.0, 0.0)
            if "bge" in m or "rerank" in m or "embed" in purpose:
                return (0.07, 0.0)
            if m in ("deepseek-flash", "deepseek-v4-flash"):
                return (2.0, 8.0)
            if m == "deepseek-v4-pro":
                return (9.0, 27.0)
            if "flash" in m or "lite" in m or "turbo" in m:
                return (0.4, 1.2)
            if "deepseek" in m:
                return (1.5, 6.0)
            return (1.5, 4.5)

        total_in = 0
        total_out = 0
        total_calls = 0
        est_rmb = 0.0
        breakdown = []
        for r in rows:
            tin, tout, calls = int(r["tin"]), int(r["tout"]), int(r["calls"])
            ri, ro = _rate(r["provider"], r["model"], r["purpose"])
            cost = (tin / 1_000_000.0) * ri + (tout / 1_000_000.0) * ro
            total_in += tin
            total_out += tout
            total_calls += calls
            est_rmb += cost
            breakdown.append({
                "provider": r["provider"],
                "model": r["model"],
                "purpose": r["purpose"],
                "tokens_in": tin,
                "tokens_out": tout,
                "calls": calls,
                "estimated_rmb": round(cost, 4),
            })

        return {
            "days": days,
            "calls": total_calls,
            "tokens_in": total_in,
            "tokens_out": total_out,
            "total_tokens": total_in + total_out,
            "estimated_rmb": round(est_rmb, 4),
            "zero_cost_local": est_rmb == 0.0,
            "note": "基于实际出站 Token 与公开参考费率估算，本地 Ollama / 纯本地 Eco 模式不产生费用。",
            "breakdown": breakdown,
        }

    def get_provider(self, provider_id: str) -> dict[str, Any]:
        row = self.db.query_one("SELECT * FROM model_providers WHERE id=?", (provider_id,))
        if not row:
            raise NotFound(provider_id)
        d = dict(row)
        d["has_api_key"] = bool(d["key_hint"] and self.secrets.get(provider_id))
        return d

    def create_provider(self, name: str, kind: ProviderKind, base_url: str, *, api_key: str = "") -> dict[str, Any]:
        if kind not in ("openai_compatible", "ollama"):
            raise PolicyViolation(f"不支持的模型接口类型：{kind}")
        clean_name = name.strip()
        if not clean_name:
            raise PolicyViolation("供应商名称不能为空")
        norm_url = normalize_base_url(kind, base_url)
        pid = new_id("provider")
        now = utcnow()
        clean_key = api_key.strip()
        _check_destination(norm_url, clean_key)
        hint = mask_key(clean_key)
        with self.db.tx() as c:
            c.execute(
                "INSERT INTO model_providers(id, name, kind, base_url, key_hint, created_at, updated_at)"
                " VALUES (?,?,?,?,?,?,?)",
                (pid, clean_name, kind, norm_url, hint, now, now),
            )
            if clean_key:
                self.secrets.set(pid, clean_key)
        return self.get_provider(pid)

    def update_provider(self, provider_id: str, *, name: str | None = None, kind: ProviderKind | None = None,
                        base_url: str | None = None, api_key: str | None = None) -> dict[str, Any]:
        with self.db.tx() as c:
            cur = self.get_provider(provider_id)
            new_kind: ProviderKind = kind or cur["kind"]
            if new_kind not in ("openai_compatible", "ollama"):
                raise PolicyViolation(f"不支持的模型接口类型：{new_kind}")
            new_name = (name.strip() if name is not None else cur["name"])
            if not new_name:
                raise PolicyViolation("供应商名称不能为空")
            new_url = normalize_base_url(new_kind, base_url) if base_url is not None else normalize_base_url(new_kind, cur["base_url"])
            if (new_url, new_kind) != (cur["base_url"], cur["kind"]) and cur["key_hint"] and api_key is None:
                raise PolicyViolation("更换接口地址或协议时需要重新填写密钥，留空可清除原密钥")
            clean_key = api_key.strip() if api_key is not None else self._provider_key(cur)
            _check_destination(new_url, clean_key)
            c.execute(
                "UPDATE model_providers SET name=?, kind=?, base_url=?, key_hint=?, updated_at=? WHERE id=?",
                (new_name, new_kind, new_url, mask_key(clean_key), utcnow(), provider_id),
            )
            if api_key is not None:
                if clean_key:
                    self.secrets.set(provider_id, clean_key)
                elif cur["key_hint"]:
                    self.secrets.delete(provider_id)
        return self.get_provider(provider_id)

    def delete_provider(self, provider_id: str) -> None:
        with self.db.tx() as c:
            if self.get_provider(provider_id)["key_hint"]:
                self.secrets.delete(provider_id)
            c.execute("DELETE FROM model_providers WHERE id=?", (provider_id,))
            # Clear role bindings pointing at the deleted provider so status stays truthful.
            for role in ROLES:
                key = f"model.{role}"
                row = c.execute("SELECT value_json FROM settings WHERE key=?", (key,)).fetchone()
                if row:
                    cfg = json.loads(row[0])
                    if cfg.get("provider_id") == provider_id:
                        c.execute("DELETE FROM settings WHERE key=?", (key,))

    # ------------------------------------------------------------------ role bindings & policy

    def get_role(self, role: ModelRole) -> dict[str, Any] | None:
        row = self.db.query_one("SELECT value_json FROM settings WHERE key=?", (f"model.{role}",))
        if not row:
            return None
        cfg = json.loads(row["value_json"])
        if not cfg or not cfg.get("provider_id") or not cfg.get("model"):
            return None
        prov = self.db.query_one("SELECT id, name, kind, base_url FROM model_providers WHERE id=?",
                                 (cfg["provider_id"],))
        if not prov:
            return None
        return {**cfg, "provider_name": prov["name"], "provider_kind": prov["kind"], "base_url": prov["base_url"]}

    def set_role(self, role: ModelRole, provider_id: str | None, model: str = "", *,
                 temperature: float = 0.2) -> dict[str, Any] | None:
        if role not in ROLES:
            raise PolicyViolation(f"未知模型用途：{role}")
        key = f"model.{role}"
        if not provider_id or not model.strip():
            with self.db.tx() as c:
                c.execute("DELETE FROM settings WHERE key=?", (key,))
            return None
        provider = self.get_provider(provider_id)  # verify exists
        if role in ("speech", "hearing", "drawing") and provider["kind"] == "ollama":
            raise PolicyViolation(f"Ollama 不能{'画图' if role == 'drawing' else '处理声音'}，请选一个 OpenAI 兼容的服务")
        val = {"provider_id": provider_id, "model": model.strip(),
               "temperature": max(0.0, min(2.0, float(temperature)))}
        with self.db.tx() as c:
            c.execute(
                "INSERT INTO settings(key, value_json, updated_at) VALUES (?,?,?)"
                " ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json, updated_at=excluded.updated_at",
                (key, json.dumps(val, ensure_ascii=False), utcnow()),
            )
        return self.get_role(role)

    def get_policy(self) -> dict[str, Any]:
        row = self.db.query_one("SELECT value_json FROM settings WHERE key='dreaming.policy'")
        saved = json.loads(row["value_json"]) if row else {}
        return {**DEFAULT_DREAMING_POLICY, **saved}

    def update_policy(self, changes: dict[str, Any]) -> dict[str, Any]:
        cur = self.get_policy()
        if "auto_extract" in changes:
            cur["auto_extract"] = bool(changes["auto_extract"])
        if "read_moods" in changes:
            cur["read_moods"] = bool(changes["read_moods"])
        if "quiet_mode" in changes:
            cur["quiet_mode"] = bool(changes["quiet_mode"])
        if "paused" in changes:
            cur["paused"] = bool(changes["paused"])
        if "daily_token_budget" in changes:
            budget = int(changes["daily_token_budget"])
            if budget < 0:
                raise PolicyViolation("每日 Token 预算不能为负数")
            cur["daily_token_budget"] = budget
        if "auto_admit_confidence" in changes:
            conf = float(changes["auto_admit_confidence"])
            if not (0.5 <= conf <= 1.0):
                raise PolicyViolation("自动入库置信度阈值需在 0.5 到 1.0 之间")
            cur["auto_admit_confidence"] = round(conf, 2)
        if "nightly_enabled" in changes:
            cur["nightly_enabled"] = bool(changes["nightly_enabled"])
        if "schedule_hour" in changes:
            hr = int(changes["schedule_hour"])
            if not (0 <= hr <= 23):
                raise PolicyViolation("定时整理小时数需在 0 到 23 之间")
            cur["schedule_hour"] = hr
        if "off_peak_only" in changes:
            cur["off_peak_only"] = bool(changes["off_peak_only"])
        if "fallback_to_eco_on_budget" in changes:
            cur["fallback_to_eco_on_budget"] = bool(changes["fallback_to_eco_on_budget"])
        for key in ("remember_own", "forget_own"):
            if key in changes:
                text = str(changes[key] or "").strip()
                if len(text) > 400 or "\0" in text:
                    raise PolicyViolation("每一栏最多 400 个字")
                cur[key] = text
        for key, low, high, what in (("gather", 0, 100, "攒够多少句"), ("recall_count", 1, 12, "每次想起几条")):
            if key in changes:
                number = int(changes[key])
                if not low <= number <= high:
                    raise PolicyViolation(f"「{what}」应在 {low} 到 {high} 之间")
                cur[key] = number
        with self.db.tx() as c:
            c.execute(
                "INSERT INTO settings(key, value_json, updated_at) VALUES ('dreaming.policy',?,?)"
                " ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json, updated_at=excluded.updated_at",
                (json.dumps(cur, ensure_ascii=False), utcnow()),
            )
        return cur

    def background_allowed(self) -> bool:
        policy = self.get_policy()
        if policy["paused"]:
            return False
        if not policy.get("off_peak_only"):
            return True
        now = datetime.fromisoformat(utcnow()).astimezone(timezone(timedelta(hours=8)))
        return now.weekday() >= 5 or not (9 <= now.hour < 12 or 14 <= now.hour < 18)

    def is_configured(self, role: ModelRole = "extraction") -> bool:
        return self.get_role(role) is not None

    # ------------------------------------------------------------------ budget & egress log

    def tokens_used_today(self) -> dict[str, int]:
        today_prefix = utcnow()[:10]
        row = self.db.query_one(
            "SELECT COALESCE(SUM(tokens_in), 0) AS tin, COALESCE(SUM(tokens_out), 0) AS tout,"
            " COUNT(*) AS calls FROM egress_log WHERE at >= ? AND status='ok'",
            (today_prefix,),
        )
        tin, tout, calls = int(row["tin"]), int(row["tout"]), int(row["calls"])
        return {"tokens_in": tin, "tokens_out": tout, "total_tokens": tin + tout, "calls": calls}

    def check_budget(self) -> None:
        policy = self.get_policy()
        budget = int(policy.get("daily_token_budget") or 0)
        if budget > 0:
            used = self.tokens_used_today()["total_tokens"]
            if used >= budget:
                raise BudgetExceededError(f"今日外部模型用量已达上限（{used} / {budget} tokens）")

    def list_egress(self, *, limit: int = 100, offset: int = 0) -> list[dict[str, Any]]:
        rows = self.db.query(
            "SELECT * FROM egress_log ORDER BY at DESC, rowid DESC LIMIT ? OFFSET ?", (limit, offset)
        )
        out = []
        for r in rows:
            d = dict(r)
            d["item_refs"] = json.loads(d.pop("item_refs_json") or "[]")
            out.append(d)
        return out

    def egress_for_item(self, item_id: str, extra_ids: Iterable[str] = ()) -> list[dict[str, Any]]:
        """Return outbound LLM calls that included ``item_id`` (or any of its source event IDs)."""
        targets = {item_id, *extra_ids}
        if not targets:
            return []
        # Fast LIKE pre-filter over item_refs_json, then exact JSON membership check.
        clauses = " OR ".join("item_refs_json LIKE ?" for _ in targets)
        params = [f'%"{t}"%' for t in targets]
        rows = self.db.query(
            f"SELECT id, provider, model, purpose, item_refs_json, tokens_in, tokens_out, status, at"
            f" FROM egress_log WHERE ({clauses}) AND status='ok' ORDER BY at DESC LIMIT 20",
            params,
        )
        matched = []
        for r in rows:
            refs = set(json.loads(r["item_refs_json"] or "[]"))
            if refs & targets:
                d = dict(r)
                d.pop("item_refs_json", None)
                matched.append(d)
        return matched

    # ------------------------------------------------------------------ outbound calls

    def _provider_key(self, provider: dict[str, Any]) -> str:
        if not provider["key_hint"]:
            return ""
        key = self.secrets.get(provider["id"])
        if not key:
            raise PolicyViolation("找不到此接口的密钥。请先在设置中更换或清除密钥")
        return key

    def _request_target(self, provider_id: str) -> tuple[dict[str, Any], str]:
        # Snapshot the origin and its credential together, before any network IO.
        with self.db.tx():
            provider = self.get_provider(provider_id)
            provider["base_url"] = normalize_base_url(provider["kind"], provider["base_url"])
            key = self._provider_key(provider)
            _check_destination(provider["base_url"], key)
            return provider, key

    def _client(self) -> httpx.Client:
        return httpx.Client(transport=self._transport, timeout=self._timeout, follow_redirects=False)

    def test_provider(self, provider_id: str, model: str = "") -> dict[str, Any]:
        """Verify connectivity (lists models or performs a minimal 1-token ping, no user data sent)."""
        prov, api_key = self._request_target(provider_id)
        t0 = time.perf_counter()
        try:
            with self._client() as client:
                if prov["kind"] == "ollama":
                    r = client.get(f"{prov['base_url']}/api/tags")
                    if not r.is_success:
                        raise _status_error(r.status_code)
                    data = r.json()
                    models = [m.get("name", "") for m in data.get("models", []) if m.get("name")]
                    ms = int((time.perf_counter() - t0) * 1000)
                    return {"ok": True, "latency_ms": ms, "models": models[:50],
                            "message": f"连接成功，发现 {len(models)} 个本地模型" if models else "已连接 Ollama（尚未拉取模型）"}

                headers = {"Authorization": f"Bearer {api_key}"} if api_key else {}
                models: list[str] = []
                r = client.get(f"{prov['base_url']}/models", headers=headers)
                if r.status_code == 200:
                    body = r.json()
                    if isinstance(body, dict) and isinstance(body.get("data"), list):
                        models = [_model_id(m) for m in body["data"] if isinstance(m, dict) and m.get("id")]
                elif r.status_code in (401, 403):
                    raise ModelGatewayError(f"鉴权失败（HTTP {r.status_code}），请检查 API Key")

                # If caller supplied a specific model (or /models isn't exposed by this gateway), ping chat/completions.
                if model.strip() or not models:
                    target_model = model.strip()
                    if not target_model:
                        raise ModelGatewayError(f"无法读取模型列表（HTTP {r.status_code}），请填写模型名称后再测试")
                    pr = client.post(
                        f"{prov['base_url']}/chat/completions",
                        headers=headers,
                        json={"model": target_model, "messages": [{"role": "user", "content": "ping"}], "max_tokens": 4},
                    )
                    if not pr.is_success:
                        raise _status_error(pr.status_code)
                ms = int((time.perf_counter() - t0) * 1000)
                return {"ok": True, "latency_ms": ms, "models": models[:80],
                        "message": f"连接正常（{ms} ms）" + (f"，可用模型 {len(models)} 个" if models else "")}
        except (httpx.RequestError, ValueError, KeyError, TypeError, AttributeError) as exc:
            raise ModelGatewayError(_safe_error(exc)) from None

    def connect(self, name: str, kind: ProviderKind, base_url: str, *, api_key: str = "", model: str = "",
                use: bool = True) -> dict[str, Any]:
        """Try a service with one short greeting first, and keep it only when it answers. Sends nothing personal."""
        base = normalize_base_url(kind, base_url)
        key, wanted = api_key.strip(), model.strip()
        _check_destination(base, key)
        t0 = time.perf_counter()
        search = bool(_FOR_SEARCH.search(wanted))
        try:
            with self._client() as client:
                listed = self._listed(client, kind, base, key)
                if search:  # A model for finding things cannot greet back, so it is tried at its own job.
                    chosen = wanted
                    if kind == "ollama":
                        self._embed_ollama(client, base, wanted, ["你好"])
                    else:
                        self._embed_openai(client, base, key, wanted, ["你好"])
                elif kind == "ollama":
                    chosen = pick_model(listed, wanted)
                    if not chosen:
                        raise ModelGatewayError("Ollama 已经打开，但里面还没有能对话的模型。先下载一个，再来验证")
                else:
                    tries = list(dict.fromkeys(m for m in (wanted, pick_model(listed, wanted)) if m))
                    if not tries:
                        raise ModelGatewayError("没有读到模型列表，请填写模型名称后再验证")
                    for chosen in tries:
                        status = self._greet(client, base, key, chosen)
                        if status not in (400, 404) or chosen == tries[-1]:
                            break
                    if status == 402:
                        raise ModelGatewayError("密钥是对的，但账户余额不足。充值后再验证")
                    if not 200 <= status < 300:
                        raise _status_error(status)
        except (httpx.RequestError, ValueError, KeyError, TypeError, AttributeError) as exc:
            if kind == "ollama" and isinstance(exc, httpx.ConnectError):
                raise ModelGatewayError("没有找到 Ollama。请先安装并打开它，再来验证") from None
            raise ModelGatewayError(_safe_error(exc)) from None
        ms = int((time.perf_counter() - t0) * 1000)
        with self.db.tx():
            provider = self.create_provider(name, kind, base, api_key=key)
            if search and not self.get_role("embedding"):
                self.set_role("embedding", provider["id"], chosen)
            elif use and not search:
                self.set_role("extraction", provider["id"], chosen)
        return {"provider": provider, "model": chosen, "models": listed[:80], "latency_ms": ms, "search": search}

    @staticmethod
    def _listed(client: httpx.Client, kind: ProviderKind, base: str, key: str) -> list[str]:
        """Names this key may use. Services without a list are fine, a refused key is not."""
        if kind == "ollama":
            r = client.get(f"{base}/api/tags")
            if not r.is_success:
                raise _status_error(r.status_code)
            return [m["name"] for m in r.json().get("models") or [] if m.get("name")]
        r = client.get(f"{base}/models", headers={"Authorization": f"Bearer {key}"} if key else {})
        if r.status_code == 401:
            raise ModelGatewayError("密钥不对，或者已经失效。请重新复制一次，注意不要多出空格")
        if r.status_code != 200:
            return []
        try:
            data = r.json()
            rows = data.get("data") if isinstance(data, dict) else None
        except ValueError:
            return []
        return [_model_id(m) for m in rows or [] if isinstance(m, dict) and m.get("id")]

    @staticmethod
    def _greet(client: httpx.Client, base: str, key: str, model: str) -> int:
        payload = {"model": model, "messages": [{"role": "user", "content": "你好"}], "max_tokens": 16,
                   **_quick(base, model)}
        while True:
            r = client.post(f"{base}/chat/completions", json=payload,
                            headers={"Authorization": f"Bearer {key}"} if key else {})
            if r.status_code == 401:
                raise ModelGatewayError("密钥不对，或者已经失效。请重新复制一次，注意不要多出空格")
            fixed = _accepting(payload, r.text) if r.status_code in (400, 422) else None
            if not fixed:
                return r.status_code
            payload = fixed

    def writing_target(self, role: ModelRole) -> dict[str, str] | None:
        """Identity displayed by the owner approval screen, excluding credential data."""
        cfg = self.get_role(role)
        if not cfg:
            return None
        row = self.db.query_one("SELECT updated_at FROM model_providers WHERE id=?", (cfg["provider_id"],))
        if not row:
            return None
        return {**{key: cfg[key] for key in ("provider_id", "provider_name", "provider_kind", "base_url", "model")},
                "role": role, "updated_at": row["updated_at"]}

    def chat(self, messages: list[dict[str, Any]], *, role: ModelRole = "extraction",
             purpose: str = "extract", item_refs: Iterable[str] = (),
             json_mode: bool = False, temperature: float | None = None,
             approved: dict[str, str] | None = None, heard: Callable[[str], None] | None = None) -> ChatResult:
        """``heard`` asks for the answer piece by piece and gets everything written so far each time."""
        cfg = self.get_role(role)
        if not cfg and role == "chat":
            cfg = self.get_role("extraction")
        if not cfg:
            raise ModelNotConfiguredError("尚未配置模型，请先在「模型与整理」中添加模型接口并指定整理模型")
        self.check_budget()

        if approved is not None:
            # Compare the binding and snapshot its credential before releasing the DB lock.
            with self.db.tx():
                if (approved != self.writing_target(role) or approved["provider_id"] != cfg["provider_id"]
                        or approved["model"] != cfg["model"]):
                    raise PolicyViolation("模型或接口已更换，请重新确认发送范围")
                prov, api_key = self._request_target(cfg["provider_id"])
        else:
            prov, api_key = self._request_target(cfg["provider_id"])
        model = cfg["model"]
        temp = cfg.get("temperature", 0.2) if temperature is None else temperature
        refs = list(dict.fromkeys(item_refs))
        egress_id = new_id("egress")
        t0 = time.perf_counter()

        try:
            with self._client() as client:
                if prov["kind"] == "ollama":
                    content, tin, tout = self._call_ollama(client, prov["base_url"], model, messages,
                                                           temp=temp, json_mode=json_mode, heard=heard)
                else:
                    content, tin, tout = self._call_openai(client, prov["base_url"], api_key, model, messages,
                                                           temp=temp, json_mode=json_mode, heard=heard)
        except Exception as exc:
            ms = int((time.perf_counter() - t0) * 1000)
            err_msg = _safe_error(exc)
            self._record_egress(egress_id, prov["name"], model, purpose, refs, None, None,
                                status="error", duration_ms=ms, error=err_msg)
            if isinstance(exc, (ModelGatewayError, Stopped)):
                raise
            raise ModelGatewayError(f"调用模型 {prov['name']} / {model} 失败：{_safe_error(exc)}") from None

        ms = int((time.perf_counter() - t0) * 1000)
        self._record_egress(egress_id, prov["name"], model, purpose, refs, tin, tout,
                            status="ok", duration_ms=ms, error=None)
        return ChatResult(content=content, tokens_in=tin, tokens_out=tout, provider_id=prov["id"],
                          provider_name=prov["name"], model=model, egress_id=egress_id)

    def chat_json(self, messages: list[dict[str, Any]], *, role: ModelRole = "extraction",
                  purpose: str = "extract", item_refs: Iterable[str] = (),
                  temperature: float | None = None) -> tuple[dict[str, Any], ChatResult]:
        res = self.chat(messages, role=role, purpose=purpose, item_refs=item_refs,
                        json_mode=True, temperature=temperature)
        return extract_json_object(res.content), res

    def embedding_model_key(self) -> str | None:
        cfg = self.get_role("embedding")
        if not cfg:
            return None
        return f"{cfg['provider_id']}:{cfg['model']}"

    def embed(self, texts: list[str], *, purpose: str = "embed",
              item_refs: Iterable[str] = ()) -> tuple[list[list[float]], str]:
        """Compute embedding vectors via OpenAI-compatible ``/embeddings`` or Ollama ``/api/embed``."""
        if not texts:
            return [], self.embedding_model_key() or ""
        cfg = self.get_role("embedding")
        if not cfg:
            raise ModelNotConfiguredError("尚未配置向量嵌入模型（Embedding）")
        self.check_budget()

        prov, api_key = self._request_target(cfg["provider_id"])
        model = cfg["model"]
        model_key = f"{prov['id']}:{model}"
        refs = list(dict.fromkeys(item_refs))
        egress_id = new_id("egress")
        t0 = time.perf_counter()

        try:
            with self._client() as client:
                if prov["kind"] == "ollama":
                    vectors, tin = self._embed_ollama(client, prov["base_url"], model, texts)
                else:
                    vectors, tin = self._embed_openai(client, prov["base_url"], api_key, model, texts)
        except Exception as exc:
            ms = int((time.perf_counter() - t0) * 1000)
            self._record_egress(egress_id, prov["name"], model, purpose, refs, None, None,
                                status="error", duration_ms=ms, error=_safe_error(exc))
            if isinstance(exc, ModelGatewayError):
                raise
            raise ModelGatewayError(f"调用嵌入模型 {prov['name']} / {model} 失败：{_safe_error(exc)}") from None

        ms = int((time.perf_counter() - t0) * 1000)
        self._record_egress(egress_id, prov["name"], model, purpose, refs, tin, 0,
                            status="ok", duration_ms=ms, error=None)
        return vectors, model_key

    def rerank(self, query: str, documents: list[str], *, top_n: int | None = None,
               purpose: str = "deep_rerank", item_refs: Iterable[str] = ()) -> list[tuple[int, float]]:
        """Call a standard Rerank API (SiliconFlow / Cohere / Jina / vLLM / Xinference ``/rerank``).

        Returns a list of ``(original_index, relevance_score)`` sorted highest-first.
        """
        if not documents:
            return []
        cfg = self.get_role("rerank")
        if not cfg:
            raise ModelNotConfiguredError("尚未配置重排序模型（Rerank）")
        self.check_budget()

        prov, api_key = self._request_target(cfg["provider_id"])
        model = cfg["model"]
        refs = list(dict.fromkeys(item_refs))
        egress_id = new_id("egress")
        t0 = time.perf_counter()

        headers = {"Authorization": f"Bearer {api_key}"} if api_key else {}
        payload: dict[str, Any] = {
            "model": model,
            "query": query,
            "documents": documents,
            "return_documents": False,
        }
        if top_n is not None:
            payload["top_n"] = max(1, min(len(documents), int(top_n)))

        try:
            with self._client() as client:
                url = f"{prov['base_url']}/rerank"
                r = client.post(url, headers=headers, json=payload)
                if not r.is_success:
                    raise _status_error(r.status_code)
                data = r.json()
        except Exception as exc:
            ms = int((time.perf_counter() - t0) * 1000)
            self._record_egress(egress_id, prov["name"], model, purpose, refs, None, None,
                                status="error", duration_ms=ms, error=_safe_error(exc))
            if isinstance(exc, ModelGatewayError):
                raise
            raise ModelGatewayError(f"调用重排序模型 {prov['name']} / {model} 失败：{_safe_error(exc)}") from None

        results = data.get("results") or data.get("data") or []
        ranked: list[tuple[int, float]] = []
        for item in results:
            if not isinstance(item, dict):
                continue
            idx = item.get("index")
            score = item.get("relevance_score", item.get("score"))
            if isinstance(idx, int) and 0 <= idx < len(documents) and score is not None:
                ranked.append((idx, float(score)))
        ranked.sort(key=lambda pair: pair[1], reverse=True)

        usage = data.get("usage") or data.get("meta", {}).get("tokens") or {}
        tin = int(usage.get("total_tokens") or usage.get("prompt_tokens")
                  or _estimate_tokens(query) + sum(_estimate_tokens(d) for d in documents))
        ms = int((time.perf_counter() - t0) * 1000)
        self._record_egress(egress_id, prov["name"], model, purpose, refs, tin, 0,
                            status="ok", duration_ms=ms, error=None)
        return ranked

    # ------------------------------------------------------------------ sound and pictures

    def _media(self, role: ModelRole, purpose: str, approved: dict[str, str], refs: Iterable[str],
               call: Callable[[httpx.Client, str, dict[str, str]], Any]) -> Any:
        """One logged request to the approved service. Sound and pictures are not billed by tokens, so none are noted."""
        self.check_budget()
        with self.db.tx():
            if approved != self.writing_target(role):
                raise PolicyViolation(("画图" if role == "drawing" else "声音") + "服务已更换，请重新确认")
            prov, api_key = self._request_target(approved["provider_id"])
        egress_id, t0, result, error = new_id("egress"), time.perf_counter(), None, None
        try:
            with self._client() as client:
                result = call(client, prov["base_url"], {"Authorization": f"Bearer {api_key}"} if api_key else {})
        except Exception as exc:
            error = _safe_error(exc)
        self._record_egress(egress_id, prov["name"], approved["model"], purpose, list(dict.fromkeys(refs)), None, None,
                            status="error" if error else "ok", duration_ms=int((time.perf_counter() - t0) * 1000), error=error)
        if error:
            raise ModelGatewayError(error)
        return result

    def speak(self, text: str, *, voice: str, speed: float, approved: dict[str, str], manner: str = "",
              item_refs: Iterable[str] = (), wav: bool = False) -> tuple[bytes, str]:
        model = approved["model"]
        payload: dict[str, Any] = {"model": model, "input": text, "voice": voice, "speed": speed,
                                   "response_format": "wav" if wav or model.lower().startswith("glm-") else "mp3"}
        if manner and "cosyvoice" in model.lower():
            payload["input"] = f"你能用{manner}的情感说吗？<|endofprompt|>{text}"
        elif manner:
            payload["instructions"] = f"用{manner}的语气说。"

        def call(client: httpx.Client, base: str, headers: dict[str, str]) -> tuple[bytes, str]:
            with client.stream("POST", f"{base}/audio/speech", headers=headers, json=payload) as r:
                if not r.is_success:
                    raise _status_error(r.status_code)
                data = bytearray()
                for chunk in r.iter_bytes():
                    data += chunk
                    if len(data) > MAX_SOUND:
                        raise ModelGatewayError("返回的声音太长，没有播放")
            return bytes(data), _sound_kind(bytes(data))

        return self._media("speech", "speech_say", approved, item_refs, call)

    def hear(self, data: bytes, *, approved: dict[str, str]) -> str:
        if _sound_kind(data) != "audio/wav":
            raise PolicyViolation("录音格式不对，请重新说一次")

        def call(client: httpx.Client, base: str, headers: dict[str, str]) -> str:
            r = client.post(f"{base}/audio/transcriptions", headers=headers, data={"model": approved["model"]},
                            files={"file": ("voice.wav", data, "audio/wav")})
            if not r.is_success:
                raise _status_error(r.status_code)
            text = r.json().get("text")
            if not isinstance(text, str):
                raise ModelGatewayError("听写服务没有返回文字，请核对模型名称")
            return text.strip()

        return self._media("hearing", "speech_hear", approved, (), call)

    def draw(self, prompt: str, *, approved: dict[str, str], item_refs: Iterable[str] = ()) -> bytes:
        def fetch(client: httpx.Client, url: str) -> bytes:
            # The address comes from the answer, so it never gets the key and must not lead home.
            with client.stream("GET", url) as r:
                if not r.is_success:
                    raise ModelGatewayError("画好了，但没能取回图片，请再试一次")
                data = bytearray()
                for chunk in r.iter_bytes():
                    data += chunk
                    if len(data) > MAX_PICTURE:
                        raise ModelGatewayError("返回的图片太大，没有保存")
            return bytes(data)

        def call(client: httpx.Client, base: str, headers: dict[str, str]) -> bytes:
            r = client.post(f"{base}/images/generations", headers=headers, timeout=180,
                            json={"model": approved["model"], "prompt": prompt, **_picture_size(base, approved["model"])})
            if not r.is_success:
                raise _status_error(r.status_code)
            answer = r.json()
            first = next(iter(answer.get("data") or answer.get("images") or []), {})
            try:
                data = base64.b64decode(first["b64_json"], validate=True) if first.get("b64_json") else fetch(client, _picture_url(first.get("url"), base))
            except binascii.Error:
                data = b""
            if not data.startswith((b"\x89PNG", b"\xff\xd8\xff", b"RIFF")):
                raise ModelGatewayError("画图的服务没有返回图片，请核对模型名称")
            return data

        return self._media("drawing", "picture_draw", approved, item_refs, call)

    def _embed_openai(self, client: httpx.Client, base_url: str, api_key: str, model: str,
                      texts: list[str]) -> tuple[list[list[float]], int]:
        headers = {"Authorization": f"Bearer {api_key}"} if api_key else {}
        r = client.post(f"{base_url}/embeddings", headers=headers, json={"model": model, "input": texts})
        if not r.is_success:
            raise _status_error(r.status_code)
        data = r.json()
        rows = sorted(data.get("data") or [], key=lambda item: int(item.get("index", 0)))
        vectors = [[float(x) for x in row["embedding"]] for row in rows if isinstance(row.get("embedding"), list)]
        if len(vectors) != len(texts):
            raise ModelGatewayError(f"嵌入返回数量不匹配（期望 {len(texts)}，得到 {len(vectors)}）")
        usage = data.get("usage") or {}
        tin = int(usage.get("prompt_tokens") or usage.get("total_tokens") or sum(_estimate_tokens(t) for t in texts))
        return vectors, tin

    def _embed_ollama(self, client: httpx.Client, base_url: str, model: str,
                      texts: list[str]) -> tuple[list[list[float]], int]:
        # Ollama >= 0.3 supports batch /api/embed; older Ollama uses single-input /api/embeddings.
        r = client.post(f"{base_url}/api/embed", json={"model": model, "input": texts})
        if r.status_code == 200:
            data = r.json()
            embs = data.get("embeddings")
            if isinstance(embs, list) and len(embs) == len(texts):
                tin = int(data.get("prompt_eval_count") or sum(_estimate_tokens(t) for t in texts))
                return [[float(x) for x in v] for v in embs], tin
        vectors: list[list[float]] = []
        for t in texts:
            r2 = client.post(f"{base_url}/api/embeddings", json={"model": model, "prompt": t})
            if not r2.is_success:
                raise _status_error(r2.status_code)
            emb = r2.json().get("embedding")
            if not isinstance(emb, list):
                raise ModelGatewayError("Ollama 未返回 embedding 向量")
            vectors.append([float(x) for x in emb])
        return vectors, sum(_estimate_tokens(t) for t in texts)

    def _call_openai(self, client: httpx.Client, base_url: str, api_key: str, model: str,
                     messages: list[dict[str, Any]], *, temp: float, json_mode: bool,
                     heard: Callable[[str], None] | None = None) -> tuple[str, int, int]:
        headers = {"Authorization": f"Bearer {api_key}"} if api_key else {}
        payload: dict[str, Any] = {"model": model, "messages": messages, "temperature": temp}
        if json_mode:
            payload["response_format"] = {"type": "json_object"}
        if urlsplit(base_url).hostname == "api.deepseek.com" and model in ("deepseek-flash", "deepseek-v4-flash"):
            payload["max_tokens"] = 8192 if json_mode else 2048
            payload["thinking"] = {"type": "disabled"}
        payload.update(_quick(base_url, model))
        if heard:
            data = self._streamed(client, f"{base_url}/chat/completions", headers, payload, heard)
            return self._read_openai(data, messages)
        while True:
            r = client.post(f"{base_url}/chat/completions", headers=headers, json=payload)
            # Older local servers refuse response_format, newer cloud models refuse a temperature of their own.
            fixed = _accepting(payload, r.text) if r.status_code in (400, 422) else None
            if not fixed:
                break
            payload = fixed
        if not r.is_success:
            raise _status_error(r.status_code)
        return self._read_openai(r.json(), messages)

    @staticmethod
    def _streamed(client: httpx.Client, url: str, headers: dict[str, str], payload: dict[str, Any],
                  heard: Callable[[str], None]) -> dict[str, Any]:
        """Collect a streamed answer into the shape of a whole one. A service that does not stream just answers."""
        forms = [{"stream": True, "stream_options": {"include_usage": True}}, {"stream": True}, {}]
        while forms:
            with client.stream("POST", url, headers=headers, json={**payload, **forms[0]}) as r:
                if r.status_code in (400, 422):
                    said = r.read().decode(errors="replace")
                    if fixed := _accepting(payload, said):
                        payload = fixed
                        continue
                    if len(forms) > 1 and "stream" in said.lower():
                        forms.pop(0)  # Some servers know neither the option nor streaming itself.
                        continue
                if not r.is_success:
                    raise _status_error(r.status_code)
                if "text/event-stream" not in r.headers.get("content-type", ""):
                    return json.loads(r.read())
                text, usage, reason, ended = "", None, None, False
                for line in r.iter_lines():
                    if not line.startswith("data:"):
                        continue
                    piece = line[5:].strip()
                    if piece == "[DONE]":
                        ended = True
                        break
                    if not piece:
                        continue
                    chunk = json.loads(piece)
                    if chunk.get("error"):
                        raise ModelGatewayError("模型服务中途出错，请稍后重试")
                    usage = chunk.get("usage") or usage
                    choice = next(iter(chunk.get("choices") or []), {})
                    reason = choice.get("finish_reason") or reason
                    text += (choice.get("delta") or {}).get("content") or ""
                    heard(text)  # Called for silent pieces too, so that thinking can be stopped.
                if not ended and not reason:
                    raise ModelGatewayError("模型的回答中途断开了，请再试一次")
                return {"choices": [{"message": {"content": text}, "finish_reason": reason}], "usage": usage}
        raise ModelGatewayError("模型服务暂时无法使用，请稍后重试")

    @staticmethod
    def _read_openai(data: dict[str, Any], messages: list[dict[str, Any]]) -> tuple[str, int, int]:
        choices = data.get("choices") or []
        if not choices:
            raise ModelGatewayError("模型未返回 choices")
        if choices[0].get("finish_reason") in ("length", "content_filter"):
            raise ModelGatewayError("模型输出被截断，未采用不完整的内容。请缩短单次输入")
        msg = choices[0].get("message") or {}
        content = msg.get("content")
        if not isinstance(content, str) or not content.strip():
            raise ModelGatewayError("模型返回内容为空")
        usage = data.get("usage") or {}
        tin = int(usage.get("prompt_tokens") or sum(_estimate_tokens(_words_of(m)) for m in messages))
        tout = int(usage.get("completion_tokens") or _estimate_tokens(content))
        return content, tin, tout

    def _call_ollama(self, client: httpx.Client, base_url: str, model: str,
                     messages: list[dict[str, Any]], *, temp: float, json_mode: bool,
                     heard: Callable[[str], None] | None = None) -> tuple[str, int, int]:
        payload: dict[str, Any] = {
            "model": model,
            "messages": [_for_ollama(m) for m in messages],
            "stream": bool(heard),
            "options": {"temperature": temp},
        }
        if json_mode:
            payload["format"] = "json"
        if heard:
            data, text = {}, ""
            with client.stream("POST", f"{base_url}/api/chat", json=payload) as r:
                if not r.is_success:
                    raise _status_error(r.status_code)
                for line in r.iter_lines():
                    if not line.strip():
                        continue
                    data = json.loads(line)
                    if data.get("error"):
                        raise ModelGatewayError("Ollama 中途出错，请稍后重试")
                    text += (data.get("message") or {}).get("content") or ""
                    heard(text)
            if not data.get("done", True):
                raise ModelGatewayError("模型的回答中途断开了，请再试一次")
            content: Any = text
        else:
            r = client.post(f"{base_url}/api/chat", json=payload)
            if not r.is_success:
                raise _status_error(r.status_code)
            data = r.json()
            content = (data.get("message") or {}).get("content")
        if not isinstance(content, str) or not content.strip():
            raise ModelGatewayError("Ollama 返回内容为空")
        tin = int(data.get("prompt_eval_count") or sum(_estimate_tokens(_words_of(m)) for m in messages))
        tout = int(data.get("eval_count") or _estimate_tokens(content))
        return content, tin, tout

    def _record_egress(self, egress_id: str, provider: str, model: str, purpose: str,
                       item_refs: list[str], tokens_in: int | None, tokens_out: int | None, *,
                       status: str, duration_ms: int, error: str | None) -> None:
        with self.db.tx() as c:
            c.execute(
                "INSERT INTO egress_log(id, provider, model, purpose, item_refs_json, tokens_in, tokens_out,"
                " at, status, duration_ms, error) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                (egress_id, provider, model, purpose, json.dumps(item_refs, ensure_ascii=False),
                 tokens_in, tokens_out, utcnow(), status, duration_ms, error),
            )
