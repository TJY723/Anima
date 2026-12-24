"""Opt-in Windows interoperability check using two installed CLI clients.

The Codex app-server calls the actual MCP tools without starting a model turn.
Claude Code uses a loopback-only Messages fixture that selects two named tools.
It runs in a disposable profile with no inherited AI credentials or project data.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import queue
import re
import socket
import subprocess
import sys
import tempfile
import threading
import time
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from uuid import uuid4

import httpx
from endurance import desktop, install, private_environment

GET_TOOL = "mcp__anima__get_project"
EDIT_TOOL = "mcp__anima__update_project_task"


def client_environment(home: Path, env: dict[str, str]) -> dict[str, str]:
    # Begin with the installer's allowlist. Do not pass owner credentials,
    # cloud API keys, global Git configuration or the user's CLI profiles.
    return {
        **env,
        "HOMEDRIVE": home.drive,
        "HOMEPATH": str(home)[len(home.drive) :],
        "CLAUDE_CONFIG_DIR": str(home),
        "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1",
        "DISABLE_TELEMETRY": "1",
        "DISABLE_ERROR_REPORTING": "1",
        "DISABLE_AUTOUPDATER": "1",
        "CLAUDE_CODE_DISABLE_AUTO_MEMORY": "1",
        "ENABLE_TOOL_SEARCH": "false",
        "HTTP_PROXY": "http://127.0.0.1:1",
        "HTTPS_PROXY": "http://127.0.0.1:1",
        "ANTHROPIC_BASE_URL": "http://127.0.0.1:1",
        "ANTHROPIC_API_KEY": "synthetic-placeholder",
        "GIT_CONFIG_GLOBAL": str(home / "gitconfig"),
        "GIT_CONFIG_NOSYSTEM": "1",
        "TERM": "dumb",
        "NO_COLOR": "1",
    }


def run_cli(env: dict, cli: Path, *args: str) -> str:
    result = subprocess.run(
        [cli, *args],
        cwd=env["HOME"],
        env=env,
        timeout=60,
        capture_output=True,
        creationflags=subprocess.CREATE_NO_WINDOW,
    )
    if result.returncode:
        # CLI output can contain connection credentials. Keep it out of diagnostics.
        raise RuntimeError(f"{cli.name} returned exit code {result.returncode}")
    return result.stdout.decode("utf8", errors="replace")


@contextmanager
def codex_tools(env: dict, cli: Path):
    with subprocess.Popen(
        [cli, "app-server"],
        cwd=env["HOME"],
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        stdin=subprocess.PIPE,
        creationflags=subprocess.CREATE_NO_WINDOW,
    ) as proc:
        messages = queue.Queue()

        def read():
            for line in proc.stdout:
                try:
                    messages.put(json.loads(line))
                except ValueError:
                    continue
            messages.put(None)

        sequence = 0

        def rpc(method, notify=False, **params):
            nonlocal sequence
            sequence += 1
            msg = {"method": method, "params": params}
            if not notify:
                msg["id"] = sequence
            proc.stdin.write(json.dumps(msg).encode() + b"\n")
            proc.stdin.flush()
            if notify:
                return
            deadline = time.monotonic() + 30
            while time.monotonic() < deadline:
                try:
                    obj = messages.get(timeout=max(0.01, deadline - time.monotonic()))
                except queue.Empty:
                    break
                if obj is None:
                    raise RuntimeError(f"Codex exited during {method}")
                if obj.get("id") != sequence:
                    continue
                if "error" in obj:
                    raise RuntimeError(f"Codex rejected {method}")
                return obj["result"]
            raise TimeoutError(f"Codex timeout during {method}")

        reader = threading.Thread(target=read, daemon=True)
        reader.start()
        try:
            rpc(
                "initialize",
                clientInfo={"name": "anima_acceptance", "title": "Anima QA", "version": "1.0.0"},
                capabilities={"experimentalApi": True},
            )
            rpc("initialized", notify=True)
            thread = rpc("thread/start", ephemeral=True, cwd=env["HOME"])["thread"]["id"]

            def call(tool, expect_error=False, **arguments):
                result = rpc("mcpServer/tool/call", threadId=thread, server="anima", tool=tool, arguments=arguments)
                assert result["isError"] is expect_error, tool
                if not expect_error:
                    return result["structuredContent"]

            yield call
        finally:
            proc.stdin.close()
            try:
                proc.wait(timeout=6)
            except subprocess.TimeoutExpired:
                proc.terminate()
                proc.wait(timeout=5)
            reader.join(timeout=2)


def response_bytes(body: dict, tool: str, arguments: dict) -> tuple[bytes, str]:
    """Encode just the subset of the Messages protocol exercised by this test."""
    if tool:
        output = {"type": "tool_use", "id": "toolu_" + uuid4().hex, "name": tool, "input": arguments}
        delta = {"type": "input_json_delta", "partial_json": json.dumps(arguments)}
        block = {**output, "input": {}}
    else:
        output = {"type": "text", "text": "Fixture complete."}
        delta = {"type": "text_delta", "text": output["text"]}
        block = {"type": "text", "text": ""}
    reason = "tool_use" if tool else "end_turn"
    message = {
        "id": "msg_" + uuid4().hex,
        "type": "message",
        "role": "assistant",
        "model": body.get("model", "fixture"),
        "content": [],
        "stop_reason": None,
        "stop_sequence": None,
        "usage": {"input_tokens": 50, "output_tokens": 1},
    }
    if not body.get("stream"):
        return json.dumps({**message, "content": [output], "stop_reason": reason}).encode(), "application/json"
    events = [
        dict(type="message_start", message=message),
        dict(type="content_block_start", index=0, content_block=block),
        dict(type="content_block_delta", index=0, delta=delta),
        dict(type="content_block_stop", index=0),
        dict(type="message_delta", delta={"stop_reason": reason, "stop_sequence": None}, usage={"output_tokens": 40}),
        dict(type="message_stop"),
    ]
    return b"".join(f"event: {e['type']}\ndata: {json.dumps(e)}\n\n".encode() for e in events), "text/event-stream"


def claude_turn(env, cli, project, task, before, after):
    observed = []

    class Fixture(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_POST(self):
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length < 4 * 1024**2:
                self.send_error(413)
                return
            body = json.loads(self.rfile.read(length))
            if self.path.startswith("/v1/messages/count_tokens"):
                raw, mime = b'{"input_tokens":100}', "application/json"
            elif self.path.split("?")[0] == "/v1/messages":
                names = {t["name"] for t in body.get("tools", [])}
                # Verify the random handoff in a returned tool result. Never
                # accept a marker from the original instruction or assistant.
                replies = json.dumps([m for m in body.get("messages", []) if m["role"] == "user"])
                tool, args = "", {}
                if {GET_TOOL, EDIT_TOOL} <= names:
                    if not observed:
                        tool, args = GET_TOOL, {"project_id": project}
                    elif observed == [GET_TOOL] and before in replies:
                        tool = EDIT_TOOL
                        args = dict(
                            project_id=project,
                            task_id=task,
                            revision=2,
                            progress=92,
                            handoff=after,
                            next_step="交付检查",
                        )
                    elif observed == [GET_TOOL, EDIT_TOOL] and after in replies:
                        observed.append("verified")
                    if tool:
                        observed.append(tool)
                raw, mime = response_bytes(body, tool, args)
            else:
                self.send_error(404)
                return
            self.send_response(200)
            self.send_header("Content-Length", str(len(raw)))
            self.send_header("Content-Type", mime)
            self.end_headers()
            self.wfile.write(raw)

    with ThreadingHTTPServer(("127.0.0.1", 0), Fixture) as server:
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            private = {**env, "ANTHROPIC_BASE_URL": f"http://127.0.0.1:{server.server_port}"}
            run_cli(
                private,
                cli,
                "-p",
                "Read and update the test project only through Anima.",
                "--model",
                "claude-sonnet-4-6",
                "--no-session-persistence",
                "--disable-slash-commands",
                "--tools",
                "",
                "--allowedTools",
                GET_TOOL + "," + EDIT_TOOL,
                "--max-turns",
                "4",
                "--output-format",
                "json",
            )
        finally:
            server.shutdown()
            thread.join(timeout=2)
    assert observed == [GET_TOOL, EDIT_TOOL, "verified"], f"Unexpected Claude tool sequence: {observed}"


def verify(env, client, owner, codex, claude):
    home = Path(env["HOME"])
    endpoint = str(client.base_url).rstrip("/")
    safe = client_environment(home, env)

    def api(method, path, data=None):
        return client.request(method, "/api/" + path, headers=owner, json=data).raise_for_status().json()

    def connect(client_id):
        vessel = next(v for v in api("GET", "vessels/detect") if v["id"] == client_id)
        assert Path(vessel["config_path"]).resolve().is_relative_to(home.resolve())
        connection = api("POST", f"vessels/{client_id}/infuse", {"server_url": endpoint, "share_global": False})
        return connection["agent"]["id"]

    assert Path(api("GET", "overview")["data_dir"]).resolve() == Path(env["ANIMA_DATA"]).resolve()
    a, b = connect("codex"), connect("claude-code")
    for cli in (codex, claude):
        version = re.search(r"\d+\.\d+\.\d+(?:\.\d+)?", run_cli(safe, cli, "--version"))
        print(cli.name, version[0] if version else "unknown", flush=True)
        parsed = run_cli(safe, cli, "mcp", "get", "anima")
        assert endpoint + "/mcp" in parsed
    pid = api("POST", "namespaces/projects", {"title": "模拟任务", "member_soul_ids": [a, b], "can_write": True})["id"]
    api("POST", "namespaces/projects", {"title": "不共享的项目"})
    api(
        "PUT",
        f"projects/{pid}/plan",
        {"steps": [{"name": "规划"}, {"name": "联调"}, {"name": "交付"}], "revision": 0, "current": 1},
    )
    task = api(
        "POST",
        f"projects/{pid}/tasks",
        {"title": "验收离线包", "progress": 15, "stage": "联调", "requirements": "保持数据完整"},
    )
    ids = {"project_id": pid, "task_id": task["id"]}
    before, after = uuid4().hex, uuid4().hex
    with codex_tools(safe, codex) as call:
        assert [p["id"] for p in call("list_projects")["projects"]] == [pid]
        initial = call("get_project", project_id=pid)
        assert initial["plan"]["current"] == 1 and initial["tasks"][0]["progress"] == 15
        update = call("update_project_task", **ids, revision=1, progress=60, handoff=before, next_step="核对清单")
        assert update["author_id"] == a and update["revision"] == 2
        print("PASS Codex read the shared project only and wrote revision 2", flush=True)
        claude_turn(safe, claude, pid, task["id"], before, after)
        print("PASS Claude Code read and updated the same task via a local model fixture", flush=True)
        call("update_project_task", expect_error=True, **ids, revision=2, progress=61)
        latest = call("get_project", project_id=pid)["tasks"][0]
        assert latest["author_id"] == b and latest["revision"] == 3 and latest["progress"] == 92
        assert latest["handoff"] == after and latest["requirements"] == task["requirements"]
        print("PASS stale update rejected and Codex verified revision 3, progress 15 -> 60 -> 92", flush=True)


def main():
    if sys.platform != "win32" or not __debug__:
        raise SystemExit("Requires Windows with Python assertions enabled.")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("setup", type=Path)
    parser.add_argument("--codex", required=True, type=Path, help="Trusted local codex.exe")
    parser.add_argument("--claude", required=True, type=Path, help="Trusted local claude.exe")
    args = parser.parse_args()
    setup = args.setup.resolve(strict=True)
    for cli, name in ((args.codex, "codex.exe"), (args.claude, "claude.exe")):
        if not cli.is_absolute() or not cli.is_file() or cli.name.lower() != name:
            parser.error(f"Supply the full path to {name}")
    with setup.open("rb") as file:
        print("installer SHA-256", hashlib.file_digest(file, "sha256").hexdigest(), flush=True)
    with tempfile.TemporaryDirectory(prefix="anima-handoff-") as temp, socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
        sock.close()
        home = Path(temp) / "Sample User"
        env = private_environment(home, port)
        env["CODEX_HOME"] = str(home / ".codex")
        (home / ".codex").mkdir()
        (home / ".codex/config.toml").write_text("# fixture\n", encoding="utf8")
        (home / ".claude.json").write_text('{"mcpServers":{}}', encoding="utf8")
        with httpx.Client(
            base_url=f"http://127.0.0.1:{port}", headers={"X-Anima-Client": "fixture"}, timeout=15, trust_env=False
        ) as client:
            runtime = install(setup, env, client)
            with desktop(runtime, env, client) as unlock:
                verify(env, client, unlock(), args.codex, args.claude)


if __name__ == "__main__":
    main()
