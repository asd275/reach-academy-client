import os
import json, urllib.request, urllib.error, time

TOKEN = os.environ.get("CF_API_TOKEN", "")
ZONE_ID = "c1d4ddc3b7653f081dd484a67dcd1bec"

def purge(payload):
    req = urllib.request.Request(
        f"https://api.cloudflare.com/client/v4/zones/{ZONE_ID}/purge_cache",
        data=json.dumps(payload).encode(), method="POST")
    req.add_header("Authorization", "Bearer " + TOKEN)
    req.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            res = json.loads(r.read())
        print("purge:", payload, "->", res.get("success"))
    except urllib.error.HTTPError as e:
        print("purge error:", e.read().decode()); raise

# 1. 精确清已知静态/API 路径
purge({"files": ["https://awe.raysun.asia/", "https://awe.raysun.asia",
                 "https://awe.raysun.asia/api/config", "https://awe.raysun.asia/api/jobs"]})
# 2. 清整个 zone（覆盖动态 job 轮询缓存）
purge({"purge_everything": True})

time.sleep(5)
def head(u):
    with urllib.request.urlopen(urllib.request.Request(u, headers={"Cache-Control":"no-cache"}), timeout=25) as r:
        return dict(r.headers)
for u in ["https://awe.raysun.asia/api/config", "https://awe.raysun.asia/"]:
    h = head(u)
    print(u, "| cf:", h.get("cf-cache-status"), "| cc:", h.get("Cache-Control"))
