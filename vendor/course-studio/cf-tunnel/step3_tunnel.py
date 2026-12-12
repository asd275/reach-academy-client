import os
import json, urllib.request, urllib.error

TOKEN = os.environ.get("CF_API_TOKEN", "")
ACCOUNT_ID = "34cbf99ac5a086a7694f69715908d989"
ZONE_ID = "c1d4ddc3b7653f081dd484a67dcd1bec"
HOSTNAME = "course.raysun.asia"
TUNNEL_NAME = "course-site"
BASE = "https://api.cloudflare.com/client/v4"

def call(method, path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(BASE + path, data=data, method=method)
    req.add_header("Authorization", "Bearer " + TOKEN)
    req.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return json.loads(r.read().decode())
    except urllib.error.HTTPError as e:
        return json.loads(e.read().decode())

# 1. 查找或创建隧道
lst = call("GET", f"/accounts/{ACCOUNT_ID}/cfd_tunnel?is_deleted=false")
existing = [t for t in lst.get("result", []) if t["name"] == TUNNEL_NAME]
if existing:
    t = existing[0]
    action = "reused"
else:
    created = call("POST", f"/accounts/{ACCOUNT_ID}/cfd_tunnel",
                   {"name": TUNNEL_NAME, "config_src": "cloudflare"})
    if not created.get("success"):
        print("CREATE FAILED:", json.dumps(created, ensure_ascii=False)); raise SystemExit
    t = created["result"]; action = "created"

TUNNEL_ID = t["id"]
TUNNEL_TOKEN = t["token"]
print("tunnel", action, TUNNEL_ID)

# 2. 配置 ingress（远程配置）
ing = call("PUT", f"/accounts/{ACCOUNT_ID}/cfd_tunnel/{TUNNEL_ID}/configurations", {
    "config": {"ingress": [
        {"hostname": HOSTNAME, "service": "http://localhost:8123", "originRequest": {}},
        {"service": "http_status:404"}
    ]}
})
print("ingress success:", ing.get("success"), ing.get("errors"))

# 3. DNS 记录（先查是否已存在）
dlist = call("GET", f"/zones/{ZONE_ID}/dns_records?type=CNAME&name={HOSTNAME}")
recs = dlist.get("result", [])
dns_body = {"type": "CNAME", "proxied": True, "name": "course",
            "content": f"{TUNNEL_ID}.cfargotunnel.com"}
if recs:
    rid = recs[0]["id"]
    dns = call("PUT", f"/zones/{ZONE_ID}/dns_records/{rid}", dns_body)
    dns_action = "updated"
else:
    dns = call("POST", f"/zones/{ZONE_ID}/dns_records", dns_body)
    dns_action = "created"
print("dns", dns_action, "success:", dns.get("success"), dns.get("errors"))

meta = {"tunnel_id": TUNNEL_ID, "tunnel_token": TUNNEL_TOKEN, "hostname": HOSTNAME, "tunnel_name": TUNNEL_NAME}
p = r"C:\Users\Administrator\Doubao\chats\2026-11-09\new-chat\cf-tunnel\tunnel.json"
json.dump(meta, open(p, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print("saved meta")
