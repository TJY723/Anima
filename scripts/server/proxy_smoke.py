"""Verify the HTTPS example with an internal CA. No published proxy port or host trust changes."""

from __future__ import annotations

import json
import os
import re
import time

from smoke import docker, isolated, start

CADDY = "caddy:2-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0"
CADDYFILE = b"""{
    admin off
    auto_https disable_redirects
    skip_install_trust
    persist_config off
}

https://memory.test:9443 {
    tls internal
    reverse_proxy anima:8730
}
"""
# Only public test code goes on the command line. All grants and the local trust root
# arrive over stdin. This process uses the built image's dependencies and isolated network.
CLIENT = r"""
import json, ssl, sys, httpx
args = json.load(sys.stdin)
base = 'https://memory.test:9443'
trust = ssl.create_default_context(cadata=args["ca"])
h = {"Origin":base, "X-Anima-Client":"webui", "X-Anima-Owner-Token":args["code"]}
with httpx.Client(base_url=base, verify=trust, follow_redirects=False, trust_env=False, timeout=10) as c:
    assert c.get('/').status_code == 200
    assert c.get('/api/overview').status_code == 401
    assert c.post('/api/access/login', headers={**h, "Origin":"https://other.test"}).status_code == 403
    login = c.post('/api/access/login', headers=h)
    assert login.status_code == 200 and login.headers['cache-control'] == 'no-store'
    assert c.post('/api/access/login', headers=h).status_code == 401
    h["X-Anima-Owner-Token"] = login.json()['session']
    view = c.get('/api/overview', headers=h).raise_for_status().json()
    assert view['remote_mode']
    role = c.post('/api/characters', headers=h, json={"name":"River","preset":"full_soul","share_global":True})
    soul = role.raise_for_status().json()["id"]
    acc = c.post('/api/people/'+view["owner_id"]+'/accounts', headers=h,
        json={"platform":"qq","external_id":"0001","confirmed":True}).raise_for_status().json()
    for endpoint in (base, "http://anima:8730"):
        link = c.post('/api/astrbot/links?pair=true', headers=h,
            json={"adapter_id":"fixture", "account_ids":[acc["id"]], "soul_id":soul,"mode":"recall"}).raise_for_status().json()
        adapter = {"X-Anima-Client":"astrbot", "X-Anima-Pairing":link["token"]}
        key = c.post(endpoint+'/api/access/astrbot', headers=adapter).raise_for_status().json()['token']
        adapter = {"X-Anima-Client":"astrbot", "Authorization":"Bearer "+key}
        st = c.get(endpoint+'/api/v1/astrbot/status',headers=adapter).raise_for_status().json()
        assert st["adapter_id"] == "fixture" and len(st["accounts"])==1 and st["mode"]=="recall"
        assert c.get(endpoint+'/api/overview',headers=adapter).status_code == 401
        c.delete("/api/tokens/"+link["id"], headers=h).raise_for_status()
        assert c.get(endpoint+'/api/v1/astrbot/status',headers=adapter).status_code == 401
    c.post("/api/access/lock",headers=h).raise_for_status()
    assert c.get('/api/overview',headers=h).status_code == 401
print('ok')
"""


def main() -> None:
    if not __debug__:
        raise SystemExit("Run with assertions enabled.")
    ctx = docker("context", "inspect", "--format", "{{.Endpoints.docker.Host}}").decode().strip()
    if not ctx.startswith(("unix://", "npipe://")) or os.environ.get("DOCKER_HOST"):
        raise SystemExit("Only a local Docker engine is supported.")
    with isolated() as (compose, client):
        start(compose, client)
        name = json.loads(compose("config", "--format", "json"))["name"]
        assert re.fullmatch("anima-check-[0-9a-f]{16}", name)
        proxy = (
            docker(
                "create",
                "--network",
                name + "_default",
                "--network-alias",
                "memory.test",
                "--user",
                "10001:10001",
                "--read-only",
                "--cap-drop",
                "ALL",
                "--security-opt",
                "no-new-privileges",
                "--tmpfs",
                "/data:uid=10001,gid=10001,mode=0700",
                "--tmpfs",
                "/config:uid=10001,gid=10001,mode=0700",
                "--tmpfs",
                "/tmp:mode=1777",
                CADDY,
                "sh",
                "-c",
                'printf "%s" "$1" > /config/Caddyfile && exec caddy run --config /config/Caddyfile',
                "caddy-test",
                CADDYFILE.decode(),
            )
            .decode()
            .strip()
        )
        assert re.fullmatch("[0-9a-f]{64}", proxy)
        try:
            docker("start", proxy)
            root = "/data/caddy/pki/authorities/local/root.crt"
            for _ in range(50):
                if docker("exec", proxy, "sh", "-c", "if test -s " + root + "; then echo ready; fi").strip():
                    break
                time.sleep(0.15)
            ca = docker("exec", proxy, "cat", root).decode()
            assert ca.startswith("-----BEGIN CERTIFICATE-----")
            code = compose("exec", "-T", "anima", "pair").decode().strip()
            data = json.dumps({"ca": ca, "code": code}).encode()
            assert compose("exec", "-T", "anima", "python", "-I", "-c", CLIENT, data=data).strip() == b"ok"
            logs = compose("logs", "--no-color") + docker("logs", proxy)
            assert code.encode() not in logs and not re.search(rb"(?:anm_|anb_|abp_)[a-zA-Z0-9_-]{25,}", logs)
            print("PASS Caddy TLS, validated certificate, same-origin pairing, dedicated Docker DNS, revoke and lock")
        finally:
            docker("rm", "-fv", proxy)


if __name__ == "__main__":
    main()
