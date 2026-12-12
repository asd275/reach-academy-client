"""分片上传安装包到 R2（经临时 Worker，绕开 REST 单次 PUT 的 413 和 wrangler 的 300 MiB 上限）

用法（PowerShell）：
  $env:R2_BASE  = "https://r2-upl.<子域>.workers.dev"
  $env:R2_TOKEN = "<与 wrangler.toml 的 TOKEN 一致>"
  $env:R2_KEY   = "reach-academy-client-setup-0.1.4.exe"
  $env:R2_FILE  = "E:\\插件\\_release\\reach-academy-client-setup-0.1.4.exe"
  python tools/r2-upload/upload.py

workers.dev 在国内直连不通，脚本默认走本机代理；没有代理时把 R2_PROXY 设成空串。
"""
import json, os, sys, time
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed

BASE = os.environ['R2_BASE'].rstrip('/')
TOK = os.environ['R2_TOKEN']
KEY = os.environ['R2_KEY']
PATH = os.environ['R2_FILE']
PROXY = os.environ.get('R2_PROXY', 'http://127.0.0.1:10090')
PART = int(os.environ.get('R2_PART_MB', '16')) * 1024 * 1024
WORKERS = int(os.environ.get('R2_WORKERS', '4'))

handlers = [urllib.request.ProxyHandler({'http': PROXY, 'https': PROXY})] if PROXY else []
opener = urllib.request.build_opener(*handlers)


def call(url, data=None, method='GET', ctype='application/octet-stream'):
    req = urllib.request.Request(url, data=data, method=method)
    req.add_header('x-upload-token', TOK)
    req.add_header('User-Agent', 'curl/8.5.0')  # 不带正常 UA 会被 Cloudflare 拦 403
    if data is not None:
        req.add_header('Content-Type', ctype)
    with opener.open(req, timeout=300) as resp:
        raw = resp.read().decode()
    try:
        return json.loads(raw)
    except Exception:
        raise RuntimeError('bad response: ' + raw[:300])


size = os.path.getsize(PATH)
nparts = (size + PART - 1) // PART
print(f'file={size} bytes, parts={nparts}', flush=True)

upload_id = call(f'{BASE}/mpu?key={KEY}', data=b'', method='POST')['uploadId']
print('uploadId=' + upload_id, flush=True)


def up(i):
    with open(PATH, 'rb') as f:
        f.seek((i - 1) * PART)
        blob = f.read(PART)
    last = None
    for attempt in range(4):
        try:
            return call(f'{BASE}/part?key={KEY}&uploadId={upload_id}&n={i}', data=blob, method='PUT')
        except Exception as e:
            last = e
            time.sleep(1.5 * (attempt + 1))
    raise last


started = time.time()
parts = []
try:
    with ThreadPoolExecutor(max_workers=WORKERS) as pool:
        futs = [pool.submit(up, i) for i in range(1, nparts + 1)]
        done = 0
        for fut in as_completed(futs):
            r = fut.result()
            parts.append({'partNumber': r['partNumber'], 'etag': r['etag']})
            done += 1
            if done % 4 == 0 or done == nparts:
                el = time.time() - started
                mb = done * PART / (1024 * 1024)
                print(f'{done}/{nparts} parts, {mb:.0f} MB, {mb/el:.1f} MB/s', flush=True)
except Exception:
    print('part upload failed, aborting', flush=True)
    try:
        call(f'{BASE}/abort?key={KEY}&uploadId={upload_id}', data=b'', method='POST')
    except Exception as e:
        print('abort error ' + str(e), flush=True)
    raise

parts.sort(key=lambda p: p['partNumber'])
res = call(f'{BASE}/complete?key={KEY}&uploadId={upload_id}',
           data=json.dumps({'parts': parts}).encode(), method='POST', ctype='application/json')
print('complete: ' + json.dumps(res), flush=True)
print('elapsed %.1fs' % (time.time() - started), flush=True)

