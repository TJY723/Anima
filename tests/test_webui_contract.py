"""Check the literal WebUI calls against the installed FastAPI router, offline."""

import re
from pathlib import Path

from fastapi.testclient import TestClient
from starlette.routing import Match

from anima import Anima
from anima.server.app import AgentCreate, create_app

WEB = Path(__file__).parents[1] / "webui" / "src"


def test_webui_endpoints_exist(tmp_path):
    # Concatenated URLs are exercised in API tests. Here we check full literals
    # and template paths, which TypeScript cannot compare to the Python router.
    calls = re.compile(r'api\.(get|del|patch|post|put)(?:<[^\n]*?>)?\(\s*([`"])(/[^"`\n]*?)\2\s*(?=[,)])')
    with Anima.open(tmp_path / "sample") as core:
        router = create_app(core).router
        routes = [r for r in router.routes if ":path}" not in getattr(r, "path", "")]
        missing = []
        seen = set()
        for page in WEB.rglob("*.tsx"):
            for verb, _, url in calls.findall(page.read_text(encoding="utf-8")):
                path = "/api" + re.sub(r"\$\{[^}]*}", "sample", url).split("?")[0]
                method = "DELETE" if verb == "del" else verb.upper()
                scope = {"type": "http", "path": path, "method": method}
                seen.add((method, path))
                if not any(r.matches(scope)[0] == Match.FULL for r in routes):
                    missing.append((page.name, method, path))
        assert ("GET", "/api/souls") in seen and ("POST", "/api/agents") in seen
        assert not missing


def test_workbench_agent_categories():
    workbench = (WEB / "pages" / "Home.tsx").read_text(encoding="utf-8")
    branch = re.search(r'category:\s*newSoulPreset\s*===\s*"app_backend"\s*\?\s*"(\w+)"\s*:\s*"(\w+)"', workbench)
    assert branch
    for category in branch.groups():
        AgentCreate(name="Example", platform="manual", category=category)


def test_personal_home_after_restart(tmp_path):
    db = tmp_path / "sample"
    options = {"base_url": "http://127.0.0.1:8730", "headers": {"X-Anima-Client": "webui"}}
    with Anima.open(db) as a, TestClient(create_app(a), **options) as c:
        assert c.get("/api/souls").json() == []
        created = c.post("/api/agents", json={"name": "学习助手", "category": "agent", "platform": "manual"}).json()
        sid = created["id"]
        uri = f"/api/souls/{sid}"
        assert c.patch(uri + "/modules", json={"preset": "memory_only"}).status_code == 200
        assert c.patch(uri, json={"share_global": False, "default_mode": "deep"}).status_code == 200
        ns = c.get(uri).json()["namespace_id"]
        record = c.post("/api/memories", json={"content": "练习之前先热身", "namespace_id": ns, "kind": "preference"})
        assert record.status_code == 201
        pid = c.post("/api/namespaces/projects", json={"title": "学期复习"}).json()["id"]
        task = c.post(f"/api/projects/{pid}/tasks", json={"title": "期末考试", "progress": 45}).json()
        pair = f"/api/people/{a.owner_id}/relationships/{sid}"
        assert c.patch(pair, json={"revision": 0, "attitude": "先听完。"}).status_code == 200
    with Anima.open(db) as a, TestClient(create_app(a), **options) as c:
        assert c.get("/api/overview").json()["owner_id"] == a.owner_id
        profile = c.get("/api/souls").json()[0]
        assert profile["id"] == sid and profile["default_mode"] == "deep" and not profile["share_global"]
        assert c.get(pair).json()["manual"] == {"attitude": "先听完。", "impression": None}
        assert c.get("/api/memories", params={"namespace_id": ns}).json()[0]["id"] == record.json()["id"]
        saved = c.get("/api/projects?include_tasks=true").json()[0]["tasks"][0]
        assert saved["id"] == task["id"] and saved["progress"] == 45
