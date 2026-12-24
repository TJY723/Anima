"""API key storage (docs/security/principles.md #5).

Model API keys never enter ``anima.db`` or plaintext archive exports.
On Windows, keys are stored in Windows Credential Manager via ``advapi32.dll``
(stdlib ``ctypes``, keeping ADR-0007's zero-extra-dependency rule). On other
platforms (or inside isolated test runs), keys fall back to ``keyring`` when
installed or to an owner-only file excluded from database snapshots and git.
"""

from __future__ import annotations

import ctypes
import ctypes.wintypes as wt
import json
import os
import sys
import tempfile
import threading
from pathlib import Path
from typing import Protocol

from anima.core.errors import PolicyViolation


class SecretStore(Protocol):
    def get(self, key: str) -> str | None: ...
    def set(self, key: str, secret: str) -> None: ...
    def delete(self, key: str) -> None: ...


def mask_key(secret: str) -> str:
    s = secret.strip()
    if not s:
        return ""
    if len(s) <= 8:
        return "••••"
    prefix = s[:3] if s.startswith("sk-") else s[:2]
    return f"{prefix}••••{s[-4:]}"


class MemorySecretStore:
    """In-memory store for unit tests and ephemeral hosts."""

    backend = "memory"

    def __init__(self) -> None:
        self._data: dict[str, str] = {}
        self._lock = threading.Lock()

    def get(self, key: str) -> str | None:
        with self._lock:
            return self._data.get(key)

    def set(self, key: str, secret: str) -> None:
        with self._lock:
            if secret:
                self._data[key] = secret
            else:
                self._data.pop(key, None)

    def delete(self, key: str) -> None:
        with self._lock:
            self._data.pop(key, None)


class LocalVaultSecretStore:
    """Explicit local file backend. Protect its containing directory on Windows."""

    backend = "file"

    def __init__(self, path: Path) -> None:
        self.path = Path(path)
        self._lock = threading.Lock()

    def _read_all(self) -> dict[str, str]:
        try:
            data = json.loads(self.path.read_text(encoding="utf-8"))
            if not isinstance(data, dict) or not all(isinstance(v, str) for v in data.values()):
                raise ValueError
            return data
        except FileNotFoundError:
            return {}
        except (OSError, ValueError, RecursionError):
            raise PolicyViolation("本地密钥文件无法读取，请检查权限或恢复原文件。现有内容已保留") from None

    def _write_all(self, data: dict[str, str]) -> None:
        # Create a private file from the first byte, without reusing a predictable name.
        temp: Path | None = None
        try:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            with tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=self.path.parent,
                                             prefix=".secrets-", suffix=".tmp", delete=False) as handle:
                temp = Path(handle.name)
                json.dump(data, handle, ensure_ascii=False)
                handle.flush()
                os.fsync(handle.fileno())
            os.replace(temp, self.path)
        except OSError:
            if temp is not None:
                try:
                    temp.unlink(missing_ok=True)
                except OSError:
                    raise PolicyViolation("保存密钥失败。请检查数据目录权限及残留的密钥临时文件") from None
            raise PolicyViolation("无法保存密钥，请检查数据目录权限及剩余空间") from None

    def get(self, key: str) -> str | None:
        with self._lock:
            return self._read_all().get(key)

    def set(self, key: str, secret: str) -> None:
        with self._lock:
            data = self._read_all()
            if secret:
                data[key] = secret
            else:
                data.pop(key, None)
            self._write_all(data)

    def delete(self, key: str) -> None:
        with self._lock:
            data = self._read_all()
            if key in data:
                del data[key]
                self._write_all(data)


if sys.platform == "win32":
    _CRED_TYPE_GENERIC = 1
    _CRED_PERSIST_LOCAL_MACHINE = 2
    _ERROR_NOT_FOUND = 1168

    class _FILETIME(ctypes.Structure):
        _fields_ = [("dwLowDateTime", wt.DWORD), ("dwHighDateTime", wt.DWORD)]

    class _CREDENTIALW(ctypes.Structure):
        _fields_ = [
            ("Flags", wt.DWORD),
            ("Type", wt.DWORD),
            ("TargetName", wt.LPWSTR),
            ("Comment", wt.LPWSTR),
            ("LastWritten", _FILETIME),
            ("CredentialBlobSize", wt.DWORD),
            ("CredentialBlob", ctypes.POINTER(ctypes.c_ubyte)),
            ("Persist", wt.DWORD),
            ("AttributeCount", wt.DWORD),
            ("Attributes", ctypes.c_void_p),
            ("TargetAlias", wt.LPWSTR),
            ("UserName", wt.LPWSTR),
        ]

    _PCREDENTIALW = ctypes.POINTER(_CREDENTIALW)
    _advapi32 = ctypes.WinDLL("advapi32", use_last_error=True)
    _CredWriteW = _advapi32.CredWriteW
    _CredWriteW.argtypes = [_PCREDENTIALW, wt.DWORD]
    _CredWriteW.restype = wt.BOOL
    _CredReadW = _advapi32.CredReadW
    _CredReadW.argtypes = [wt.LPCWSTR, wt.DWORD, wt.DWORD, ctypes.POINTER(_PCREDENTIALW)]
    _CredReadW.restype = wt.BOOL
    _CredDeleteW = _advapi32.CredDeleteW
    _CredDeleteW.argtypes = [wt.LPCWSTR, wt.DWORD, wt.DWORD]
    _CredDeleteW.restype = wt.BOOL
    _CredFree = _advapi32.CredFree
    _CredFree.argtypes = [ctypes.c_void_p]
    _CredFree.restype = None


class WindowsCredStore:
    """Windows Credential Manager (Generic Credentials) via Win32 CredWriteW/CredReadW."""

    backend = "windows"

    def __init__(self, instance_id: str, fallback: SecretStore | None = None) -> None:
        self.prefix = f"Anima:{instance_id}:"
        self.fallback = fallback
        self.legacy_cleanup_failed = False

    def has_legacy_keys(self) -> bool:
        if isinstance(self.fallback, LocalVaultSecretStore):
            try:
                return bool(self.fallback._read_all())
            except PolicyViolation:
                return True
        return self.legacy_cleanup_failed

    def _target(self, key: str) -> str:
        return f"{self.prefix}{key}"

    def get(self, key: str) -> str | None:
        pcred = _PCREDENTIALW()
        ok = _CredReadW(self._target(key), _CRED_TYPE_GENERIC, 0, ctypes.byref(pcred))
        if not ok:
            err = ctypes.get_last_error()
            if err == _ERROR_NOT_FOUND:
                return self.fallback.get(key) if self.fallback else None
            raise PolicyViolation("无法读取 Windows 凭据管理器，请检查当前账户的凭据权限")
        try:
            cred = pcred.contents
            if not cred.CredentialBlobSize or not cred.CredentialBlob:
                return None
            raw = ctypes.string_at(cred.CredentialBlob, cred.CredentialBlobSize)
            try:
                return raw.decode("utf-16-le")
            except UnicodeError:
                raise PolicyViolation("Windows 凭据管理器中的密钥无法读取") from None
        finally:
            _CredFree(pcred)

    def set(self, key: str, secret: str) -> None:
        if not secret:
            self.delete(key)
            return
        encoded = secret.encode("utf-16-le")
        buf = (ctypes.c_ubyte * len(encoded)).from_buffer_copy(encoded)
        cred = _CREDENTIALW()
        cred.Flags = 0
        cred.Type = _CRED_TYPE_GENERIC
        cred.TargetName = self._target(key)
        cred.Comment = "Anima model provider API key"
        cred.CredentialBlobSize = len(encoded)
        cred.CredentialBlob = ctypes.cast(buf, ctypes.POINTER(ctypes.c_ubyte))
        cred.Persist = _CRED_PERSIST_LOCAL_MACHINE
        cred.UserName = "anima"
        if not _CredWriteW(ctypes.byref(cred), 0):
            raise PolicyViolation("无法写入 Windows 凭据管理器。请检查系统权限与密钥长度，密钥未保存")
        if self.fallback:
            try:
                self.fallback.delete(key)
            except PolicyViolation:
                # A successful credential rotation must not roll the endpoint back.
                # Settings reports the retained legacy file separately.
                self.legacy_cleanup_failed = True

    def delete(self, key: str) -> None:
        if not _CredDeleteW(self._target(key), _CRED_TYPE_GENERIC, 0) and ctypes.get_last_error() != _ERROR_NOT_FOUND:
            raise PolicyViolation("无法从 Windows 凭据管理器移除密钥，请检查当前账户的权限")
        if self.fallback:
            self.fallback.delete(key)


def default_secret_store(data_dir: Path, instance_id: str) -> SecretStore:
    vault = LocalVaultSecretStore(Path(data_dir) / ".secrets.json")
    # Keep automated pytest runs isolated from the developer's OS credential vault.
    if os.environ.get("PYTEST_CURRENT_TEST") or os.environ.get("ANIMA_SECRET_BACKEND") == "file":
        return vault
    if sys.platform == "win32":
        return WindowsCredStore(instance_id, fallback=vault)
    try:
        import keyring  # type: ignore[import-not-found]

        class _KeyringStore:
            backend = "keyring"
            svc = f"Anima:{instance_id}"

            def get(self, k: str) -> str | None:
                try:
                    return keyring.get_password(self.svc, k)
                except Exception:
                    raise PolicyViolation("无法读取系统密钥库，请检查当前账户的权限") from None

            def set(self, k: str, s: str) -> None:
                try:
                    keyring.set_password(self.svc, k, s)
                except Exception:
                    raise PolicyViolation("无法写入系统密钥库，密钥未保存") from None

            def delete(self, k: str) -> None:
                if self.get(k) is not None:
                    try:
                        keyring.delete_password(self.svc, k)
                    except Exception:
                        raise PolicyViolation("无法从系统密钥库移除密钥，请检查当前账户的权限") from None

        return _KeyringStore()
    except ImportError:
        return vault
