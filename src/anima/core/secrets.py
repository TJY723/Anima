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
import threading
from pathlib import Path
from typing import Protocol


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
    """Per-data-dir secret file outside SQLite, restricted to the current user."""

    def __init__(self, path: Path) -> None:
        self.path = Path(path)
        self._lock = threading.Lock()

    def _read_all(self) -> dict[str, str]:
        if not self.path.is_file():
            return {}
        try:
            return json.loads(self.path.read_text(encoding="utf-8"))
        except Exception:
            return {}

    def _write_all(self, data: dict[str, str]) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
        try:
            os.chmod(tmp, 0o600)
        except OSError:
            pass
        tmp.replace(self.path)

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

    def __init__(self, instance_id: str, fallback: SecretStore | None = None) -> None:
        self.prefix = f"Anima:{instance_id}:"
        self.fallback = fallback

    def _target(self, key: str) -> str:
        return f"{self.prefix}{key}"

    def get(self, key: str) -> str | None:
        pcred = _PCREDENTIALW()
        ok = _CredReadW(self._target(key), _CRED_TYPE_GENERIC, 0, ctypes.byref(pcred))
        if not ok:
            err = ctypes.get_last_error()
            if err == _ERROR_NOT_FOUND:
                return self.fallback.get(key) if self.fallback else None
            return self.fallback.get(key) if self.fallback else None
        try:
            cred = pcred.contents
            if not cred.CredentialBlobSize or not cred.CredentialBlob:
                return None
            raw = ctypes.string_at(cred.CredentialBlob, cred.CredentialBlobSize)
            return raw.decode("utf-16-le")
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
            if self.fallback:
                self.fallback.set(key, secret)
                return
            raise OSError(ctypes.get_last_error(), "无法写入 Windows 凭据管理器")

    def delete(self, key: str) -> None:
        _CredDeleteW(self._target(key), _CRED_TYPE_GENERIC, 0)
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
            svc = f"Anima:{instance_id}"

            def get(self, k: str) -> str | None:
                return keyring.get_password(self.svc, k)

            def set(self, k: str, s: str) -> None:
                keyring.set_password(self.svc, k, s)

            def delete(self, k: str) -> None:
                try:
                    keyring.delete_password(self.svc, k)
                except Exception:
                    pass

        return _KeyringStore()
    except Exception:
        return vault
