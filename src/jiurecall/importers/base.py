"""Parsers for exported chat history.

Supported formats (MVP §2.1):
- ``chatgpt``     — ChatGPT data export: ``conversations.json`` or the export ``.zip``.
- ``sillytavern`` — SillyTavern chat ``.jsonl`` (header line + one message per line).
- ``json``        — generic JSON: a message list, ``{messages: [...]}``, or ``{conversations: [...]}``.
- ``text``        — plain text, one ``说话人: 内容`` per line; unmatched lines continue the previous message.

Every conversation gets a stable ``key`` and every message a stable ``external_id`` so
importing the same file twice (or a longer version of it) does not duplicate anything.
"""

from __future__ import annotations

import hashlib
import io
import json
import re
import zipfile
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any

FORMATS = ("chatgpt", "sillytavern", "json", "text")
ROLES = ("user", "assistant", "system", "tool")
MAX_ZIP_MEMBER = 1 << 30  # refuse to inflate a conversations.json larger than 1 GiB


class ImportFormatError(ValueError):
    pass


@dataclass
class ParsedMessage:
    speaker: str
    content: str
    occurred_at: str | None = None
    role_hint: str | None = None      # set when the format itself says who spoke
    external_id: str | None = None
    raw_prefix: str = ""              # text format: the "说话人：" prefix, so a misread line can be merged back


@dataclass
class ParsedConversation:
    key: str
    title: str
    messages: list[ParsedMessage]


@dataclass
class ParsedFile:
    format: str
    conversations: list[ParsedConversation]
    warnings: list[str] = field(default_factory=list)

    def speakers(self) -> dict[str, dict[str, Any]]:
        out: dict[str, dict[str, Any]] = {}
        for conv in self.conversations:
            for m in conv.messages:
                s = out.setdefault(m.speaker, {"count": 0, "role_hint": m.role_hint, "sample": m.content[:80]})
                s["count"] += 1
        return out

    @property
    def message_count(self) -> int:
        return sum(len(c.messages) for c in self.conversations)


# ---------------------------------------------------------------- helpers

def _sha(*parts: Any) -> str:
    return hashlib.sha256("\x1f".join(str(p) for p in parts).encode("utf-8")).hexdigest()[:32]


def _decode(data: bytes) -> str:
    for enc in ("utf-8-sig", "gb18030"):
        try:
            return data.decode(enc)
        except UnicodeDecodeError:
            continue
    raise ImportFormatError("无法识别文件编码（支持 UTF-8 与 GB18030/GBK）")


_HUMANIZED = re.compile(r"(\d{4})-(\d{1,2})-(\d{1,2}) ?@(\d{1,2})h ?(\d{1,2})m ?(\d{1,2})s(?: ?(\d{1,3})ms)?")
_MERIDIEM = re.compile(r"([A-Za-z]+)\s(\d{1,2}),\s(\d{4})\s(\d{1,2}):(\d{1,2})\s?(am|pm)", re.I)
_MONTHS = {m: i for i, m in enumerate(
    ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october",
     "november", "december"], 1)}


def norm_time(value: Any) -> str | None:
    """Normalize the timestamp shapes seen in exports to ISO-8601 UTC; naive times are local time."""
    if value is None or value == "":
        return None
    dt: datetime | None = None
    if isinstance(value, (int, float)) or (isinstance(value, str) and re.fullmatch(r"\d+(\.\d+)?", value)):
        num = float(value)
        if num <= 0:
            return None
        dt = datetime.fromtimestamp(num / 1000 if num > 1e11 else num, tz=timezone.utc)
    elif isinstance(value, str):
        s = value.strip()
        try:
            dt = datetime.fromisoformat(s.replace("Z", "+00:00").replace("/", "-"))
        except ValueError:
            if m := _HUMANIZED.search(s):
                y, mo, d, h, mi, se, ms = m.groups()
                dt = datetime(int(y), int(mo), int(d), int(h), int(mi), int(se), int(ms or 0) * 1000,
                              tzinfo=timezone.utc)
            elif (m := _MERIDIEM.search(s)) and m.group(1).lower() in _MONTHS:
                mon, d, y, h, mi, ap = m.groups()
                hour = int(h) % 12 + (12 if ap.lower() == "pm" else 0)
                dt = datetime(int(y), _MONTHS[mon.lower()], int(d), hour, int(mi))
    if dt is None:
        return None
    if dt.tzinfo is None:
        dt = dt.astimezone()  # interpret as this machine's local time
    return dt.astimezone(timezone.utc).isoformat(timespec="milliseconds")


def _text_of(content: Any) -> str:
    if content is None:
        return ""
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "\n".join(t for t in (_text_of(p) for p in content) if t)
    if isinstance(content, dict):
        for k in ("text", "content", "parts", "mes", "message"):
            if k in content:
                return _text_of(content[k])
    return ""


def _stem(filename: str) -> str:
    name = filename.replace("\\", "/").rsplit("/", 1)[-1]
    return name.rsplit(".", 1)[0] if "." in name else name


def _finish(conv_key: str, title: str, msgs: list[ParsedMessage]) -> ParsedConversation:
    for i, m in enumerate(msgs):
        if not m.external_id:
            m.external_id = _sha(conv_key, i, m.speaker, m.content)
    return ParsedConversation(conv_key, title, msgs)


def _content_key(fmt: str, msgs: list[ParsedMessage]) -> str:
    # The first messages identify a conversation even if later lines are appended or the file is renamed.
    return f"{fmt}:" + _sha(*[f"{m.speaker}:{m.content}" for m in msgs[:5]])


# ---------------------------------------------------------------- chatgpt

_CHATGPT_SKIP_TYPES = {"thoughts", "reasoning_recap", "tether_browsing_display", "tether_quote",
                       "user_editable_context", "system_error"}


def _parse_chatgpt(obj: Any) -> ParsedFile:
    if isinstance(obj, dict):
        obj = [obj]
    convs, skipped_tool, skipped_hidden = [], 0, 0
    for c in obj:
        mapping = c.get("mapping") or {}
        node_id = c.get("current_node")
        chain = []
        seen = set()
        while node_id and node_id in mapping and node_id not in seen:  # walk the visible branch to the root
            seen.add(node_id)
            chain.append(mapping[node_id])
            node_id = mapping[node_id].get("parent")
        if not chain:  # very old exports have no current_node: take nodes in creation order
            chain = sorted(mapping.values(), key=lambda n: ((n.get("message") or {}).get("create_time") or 0))
        else:
            chain.reverse()
        msgs = []
        for node in chain:
            m = node.get("message")
            if not m:
                continue
            role = (m.get("author") or {}).get("role")
            content = m.get("content") or {}
            meta = m.get("metadata") or {}
            if meta.get("is_visually_hidden_from_conversation") or content.get("content_type") in _CHATGPT_SKIP_TYPES:
                skipped_hidden += 1
                continue
            if role == "tool":
                skipped_tool += 1
                continue
            if role not in ("user", "assistant", "system"):
                continue
            parts = content.get("parts")
            if parts is not None:
                text = "\n".join(p if isinstance(p, str) else "[图片]" if isinstance(p, dict)
                                 and "image" in str(p.get("content_type", "")) else "" for p in parts).strip()
            else:
                text = _text_of(content.get("text") or content.get("result")).strip()
            if not text:
                continue
            msgs.append(ParsedMessage(
                speaker="我" if role == "user" else "ChatGPT" if role == "assistant" else "system",
                content=text, occurred_at=norm_time(m.get("create_time")), role_hint=role,
                external_id=m.get("id")))
        if msgs:
            key = "chatgpt:" + str(c.get("conversation_id") or c.get("id") or _content_key("chatgpt", msgs))
            convs.append(_finish(key, c.get("title") or "ChatGPT 对话", msgs))
    warnings = []
    if skipped_tool:
        warnings.append(f"跳过 {skipped_tool} 条工具调用输出（联网、代码执行等）")
    if skipped_hidden:
        warnings.append(f"跳过 {skipped_hidden} 条隐藏内容（思考过程、自定义指令等）")
    return ParsedFile("chatgpt", convs, warnings)


def _is_chatgpt(obj: Any) -> bool:
    items = obj if isinstance(obj, list) else [obj]
    return bool(items) and isinstance(items[0], dict) and "mapping" in items[0]


# ---------------------------------------------------------------- sillytavern

def _parse_sillytavern(text: str, filename: str) -> ParsedFile:
    lines = [ln for ln in text.splitlines() if ln.strip()]
    if not lines:
        raise ImportFormatError("文件为空")
    header: dict[str, Any] = {}
    msgs: list[ParsedMessage] = []
    bad = hidden = 0
    for i, ln in enumerate(lines):
        try:
            obj = json.loads(ln)
        except json.JSONDecodeError:
            bad += 1
            continue
        if i == 0 and "mes" not in obj and ("chat_metadata" in obj or "user_name" in obj or "character_name" in obj):
            header = obj
            continue
        if "mes" not in obj:
            bad += 1
            continue
        extra = obj.get("extra") or {}
        if obj.get("is_system"):
            hidden += 1
        role = "system" if extra.get("type") == "narrator" else "user" if obj.get("is_user") else "assistant"
        content = str(obj.get("mes") or "").strip()
        if content:
            msgs.append(ParsedMessage(speaker=str(obj.get("name") or role), content=content,
                                      occurred_at=norm_time(obj.get("send_date")), role_hint=role))
    integrity = (header.get("chat_metadata") or {}).get("integrity")
    key = f"sillytavern:{integrity}" if integrity else _content_key("sillytavern", msgs)
    # Current ST versions write "unused" here; the file name ("角色 - 日期") is the useful title.
    title = header.get("character_name") if header.get("character_name") not in (None, "unused") else _stem(filename)
    warnings = []
    if bad:
        warnings.append(f"{bad} 行无法解析，已跳过")
    if hidden:
        warnings.append(f"{hidden} 条在酒馆中被隐藏或标为系统消息，仍会导入，可在预览中按说话人跳过")
    return ParsedFile("sillytavern", [_finish(key, title or "SillyTavern 对话", msgs)] if msgs else [], warnings)


def _looks_sillytavern(text: str, filename: str) -> bool:
    first = text.lstrip().split("\n", 1)[0]
    try:
        obj = json.loads(first)
    except json.JSONDecodeError:
        return False
    if not isinstance(obj, dict):
        return False
    return filename.lower().endswith(".jsonl") or "chat_metadata" in obj or ("mes" in obj and "is_user" in obj)


# ---------------------------------------------------------------- generic json

def _msg_from_obj(o: dict[str, Any]) -> ParsedMessage | None:
    author = o.get("author")
    role = o.get("role") or (author.get("role") if isinstance(author, dict) else None)
    speaker = (o.get("speaker") or o.get("name") or o.get("sender") or
               (author.get("name") if isinstance(author, dict) else author) or role)
    if o.get("is_user") is True:
        role = "user"
    content = _text_of(next((o[k] for k in ("content", "text", "mes", "message") if k in o), None)).strip()
    if not content or not speaker:
        return None
    time = next((o[k] for k in ("time", "timestamp", "created_at", "create_time", "date", "send_date") if k in o), None)
    mid = o.get("id") or o.get("message_id")
    return ParsedMessage(speaker=str(speaker), content=content, occurred_at=norm_time(time),
                         role_hint=role if role in ROLES else None, external_id=str(mid) if mid else None)


def _parse_generic_json(obj: Any, filename: str) -> ParsedFile:
    if isinstance(obj, dict) and isinstance(obj.get("conversations"), list):
        raw_convs = obj["conversations"]
    elif isinstance(obj, dict) and isinstance(obj.get("messages"), list):
        raw_convs = [obj]
    elif isinstance(obj, list) and obj and all(isinstance(x, dict) and isinstance(x.get("messages"), list) for x in obj):
        raw_convs = obj
    elif isinstance(obj, list):
        raw_convs = [{"messages": obj}]
    else:
        raise ImportFormatError("无法识别的 JSON 结构：需要消息列表、{messages: [...]} 或 {conversations: [...]}")
    convs, skipped = [], 0
    for i, rc in enumerate(raw_convs):
        msgs = []
        for o in rc.get("messages", []):
            m = _msg_from_obj(o) if isinstance(o, dict) else None
            if m:
                msgs.append(m)
            else:
                skipped += 1
        if not msgs:
            continue
        conv_id = rc.get("id") or rc.get("conversation_id")
        key = f"json:{conv_id}" if conv_id else _content_key("json", msgs)
        # Platform ids may repeat across conversations in hand-made files; scope them to the conversation.
        for m in msgs:
            if m.external_id:
                m.external_id = f"{key}/{m.external_id}"
        convs.append(_finish(key, rc.get("title") or (_stem(filename) if len(raw_convs) == 1 else f"对话 {i + 1}"), msgs))
    warnings = [f"{skipped} 条记录缺少说话人或内容，已跳过"] if skipped else []
    return ParsedFile("json", convs, warnings)


# ---------------------------------------------------------------- plain text

_TS = r"(?:\[?(\d{4}[-/.]\d{1,2}[-/.]\d{1,2}[ T]\d{1,2}:\d{2}(?::\d{2})?)\]?\s*)?"
_LINE = re.compile(_TS + r"([^\s:：，。,.!?！？][^:：，。,.!?！？]{0,23}?)\s*[:：]\s?(.*)$")


def _parse_text(text: str, filename: str) -> ParsedFile:
    msgs: list[ParsedMessage] = []
    orphan = 0
    for line in text.splitlines():
        m = _LINE.match(line.strip())
        if m:
            ts, speaker, content = m.groups()
            msgs.append(ParsedMessage(speaker=speaker.strip(), content=content.strip(),
                                      occurred_at=norm_time(ts.replace(".", "-") if ts else None),
                                      raw_prefix=line.strip()[: len(line.strip()) - len(content)]))
        elif msgs:
            msgs[-1].content = (msgs[-1].content + "\n" + line.rstrip()).strip("\n")
        elif line.strip():
            orphan += 1
    msgs = [m for m in msgs if m.content.strip()]
    for m in msgs:
        m.content = m.content.strip()
    warnings = [f"开头 {orphan} 行没有“说话人：”前缀，已跳过"] if orphan else []
    if not msgs:
        raise ImportFormatError("没有找到“说话人：内容”格式的行")
    return ParsedFile("text", [_finish(_content_key("text", msgs), _stem(filename) or "文本对话", msgs)], warnings)


# ---------------------------------------------------------------- entry point

def _unzip_chatgpt(data: bytes) -> bytes:
    try:
        zf = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile as e:
        raise ImportFormatError("无法打开 zip 文件") from e
    member = next((i for i in zf.infolist() if i.filename.rsplit("/", 1)[-1] == "conversations.json"), None)
    if not member:
        raise ImportFormatError("zip 中没有 conversations.json（目前只支持 ChatGPT 官方导出包）")
    if member.file_size > MAX_ZIP_MEMBER:
        raise ImportFormatError("conversations.json 超过 1 GiB，拒绝解压")
    return zf.read(member)


def detect(data: bytes, filename: str = "") -> str:
    if data[:2] == b"PK":
        return "chatgpt"
    text = _decode(data)
    if _looks_sillytavern(text, filename):
        return "sillytavern"
    try:
        obj = json.loads(text)
    except json.JSONDecodeError:
        return "text"
    return "chatgpt" if _is_chatgpt(obj) else "json"


def parse(data: bytes, filename: str = "", fmt: str | None = None) -> ParsedFile:
    fmt = fmt or detect(data, filename)
    if fmt not in FORMATS:
        raise ImportFormatError(f"不支持的格式：{fmt}")
    if fmt == "chatgpt":
        if data[:2] == b"PK":
            data = _unzip_chatgpt(data)
        try:
            obj = json.loads(_decode(data))
        except json.JSONDecodeError as e:
            raise ImportFormatError(f"JSON 解析失败：{e}") from e
        if not _is_chatgpt(obj):
            raise ImportFormatError("不是 ChatGPT 导出格式（缺少 mapping 字段）")
        return _parse_chatgpt(obj)
    text = _decode(data)
    if fmt == "sillytavern":
        return _parse_sillytavern(text, filename)
    if fmt == "text":
        return _parse_text(text, filename)
    try:
        obj = json.loads(text)
    except json.JSONDecodeError as e:
        raise ImportFormatError(f"JSON 解析失败：{e}") from e
    return _parse_generic_json(obj, filename)

