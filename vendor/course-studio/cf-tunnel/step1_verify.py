import os
import json, urllib.request, urllib.error

TOKEN = os.environ.get("CF_API_TOKEN", "")
BASE = "https://api.cloudflare.com/client/v4"

def call(method, path, body=None):
    url = BASE + path
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method)
    req.add_header("Authorization", "Bearer " + TOKEN)
    req.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return json.loads(r.read().decode())
    except urllib.error.HTTPError as e:
        return json.loads(e.read().decode())

out = {}
v = call("GET", "/user/tokens/verify")
out["verify_success"] = v.get("success")
out["token_status"] = (v.get("result") or {}).get("status")

a = call("GET", "/accounts")
out["accounts"] = [{"id": x["id"], "name": x["name"]} for x in a.get("result", [])]

z = call("GET", "/zones?name=raysun.asia")
out["zones"] = [{"id": x["id"], "name": x["name"]} for x in z.get("result", [])]

p = r"C:\Users\Administrator\Doubao\chats\2026-11-09\new-chat\cf-tunnel\ids.json"
open(p, "w", encoding="utf-8").write(json.dumps(out, ensure_ascii=False, indent=1))
print(json.dumps(out, ensure_ascii=False, indent=1))
