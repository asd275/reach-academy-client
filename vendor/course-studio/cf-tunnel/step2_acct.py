import os
import json, urllib.request, urllib.error

TOKEN = os.environ.get("CF_API_TOKEN", "")
ZONE_ID = "c1d4ddc3b7653f081dd484a67dcd1bec"
req = urllib.request.Request("https://api.cloudflare.com/client/v4/zones/" + ZONE_ID)
req.add_header("Authorization", "Bearer " + TOKEN)
with urllib.request.urlopen(req, timeout=30) as r:
    d = json.loads(r.read().decode())
res = d["result"]
out = {"zone_id": ZONE_ID, "zone_name": res["name"], "account_id": res["account"]["id"], "account_name": res["account"]["name"]}
p = r"C:\Users\Administrator\Doubao\chats\2026-11-09\new-chat\cf-tunnel\ids.json"
base = json.load(open(p, encoding="utf-8"))
base.update(out)
json.dump(base, open(p, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print(json.dumps(out, ensure_ascii=False, indent=1))
