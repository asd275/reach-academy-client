import os
import json, urllib.request, urllib.error, time

TOKEN = os.environ.get("CF_API_TOKEN", "")
ZONE_ID = "c1d4ddc3b7653f081dd484a67dcd1bec"
body = json.dumps({"files": ["https://awe.raysun.asia/", "https://awe.raysun.asia"]}).encode()
req = urllib.request.Request(
    f"https://api.cloudflare.com/client/v4/zones/{ZONE_ID}/purge_cache",
    data=body, method="POST")
req.add_header("Authorization", "Bearer " + TOKEN)
req.add_header("Content-Type", "application/json")
try:
    with urllib.request.urlopen(req, timeout=30) as r:
        res = json.loads(r.read().decode())
    print("purge success:", res.get("success"), "id:", (res.get("result") or {}).get("id"))
except urllib.error.HTTPError as e:
    print("purge HTTP error:", e.read().decode()); raise SystemExit

time.sleep(4)
# 验证根路径
def get(u):
    rr = urllib.request.Request(u, headers={"Cache-Control": "no-cache"})
    with urllib.request.urlopen(rr, timeout=25) as r:
        return r.read().decode(), dict(r.headers)
html, hd = get("https://awe.raysun.asia/")
print("root len:", len(html), "| cf:", hd.get("cf-cache-status"),
      "| media:", "pointer:coarse" in html,
      "| cache-control:", hd.get("Cache-Control"))
