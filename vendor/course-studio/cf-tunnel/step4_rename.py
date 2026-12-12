import os
import json, urllib.request, urllib.error

TOKEN = os.environ.get("CF_API_TOKEN", "")
ACCOUNT_ID = "34cbf99ac5a086a7694f69715908d989"
ZONE_ID = "c1d4ddc3b7653f081dd484a67dcd1bec"
TUNNEL_ID = "fdba8e26-3bdc-4978-aef7-aaaada592a24"
NEW_HOST = "awe.raysun.asia"
OLD_HOST = "course.raysun.asia"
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

# 1. 更新 ingress 主机名
ing = call("PUT", f"/accounts/{ACCOUNT_ID}/cfd_tunnel/{TUNNEL_ID}/configurations", {
    "config": {"ingress": [
        {"hostname": NEW_HOST, "service": "http://localhost:8123", "originRequest": {}},
        {"service": "http_status:404"}
    ]}
})
print("ingress:", ing.get("success"), ing.get("errors"))

# 2. 删除旧 course 记录
old = call("GET", f"/zones/{ZONE_ID}/dns_records?type=CNAME&name={OLD_HOST}")
for rec in old.get("result", []):
    d = call("DELETE", f"/zones/{ZONE_ID}/dns_records/{rec['id']}")
    print("delete old course:", d.get("success"))

# 3. 创建或更新 awe 记录
body = {"type": "CNAME", "proxied": True, "name": "awe",
        "content": f"{TUNNEL_ID}.cfargotunnel.com"}
exist = call("GET", f"/zones/{ZONE_ID}/dns_records?type=CNAME&name={NEW_HOST}")
if exist.get("result"):
    rid = exist["result"][0]["id"]
    r = call("PUT", f"/zones/{ZONE_ID}/dns_records/{rid}", body)
    print("awe dns updated:", r.get("success"), r.get("errors"))
else:
    r = call("POST", f"/zones/{ZONE_ID}/dns_records", body)
    print("awe dns created:", r.get("success"), r.get("errors"))

json.dump({"hostname": NEW_HOST, "tunnel_id": TUNNEL_ID},
          open(r"C:\Users\Administrator\Doubao\chats\2026-11-09\new-chat\cf-tunnel\host.json", "w", encoding="utf-8"))
