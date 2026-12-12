import json, os, urllib.request, urllib.error

KEY = os.environ.get("DEEPSEEK_API_KEY", "")
URL = "https://api.deepseek.com/chat/completions"

def test(model):
    body = json.dumps({
        "model": model,
        "messages": [{"role": "user", "content": "hi"}],
        "max_tokens": 5,
        "stream": False
    }).encode()
    req = urllib.request.Request(URL, data=body, method="POST")
    req.add_header("Authorization", "Bearer " + KEY)
    req.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(req, timeout=40) as r:
            d = json.loads(r.read().decode())
            return "OK -> model returned: " + d.get("model", "?")
    except urllib.error.HTTPError as e:
        msg = json.loads(e.read().decode())
        return f"HTTP {e.code}: " + json.dumps(msg.get("error", msg), ensure_ascii=False)

for m in ["deepseek-chat", "DeepSeek-V4.1 flash 1017", "deepseek-v4.1-flash"]:
    print(repr(m), "=>", test(m))
