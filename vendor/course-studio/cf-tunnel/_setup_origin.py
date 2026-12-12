# -*- coding: utf-8 -*-
"""一次性配置：创建内部源站子域 origin.raysun.asia 指向隧道，并把该主机名加入隧道 ingress。
打印每步原始返回，便于判断 token 写权限。"""
import os
import json, urllib.request, urllib.error

TOKEN = os.environ.get("CF_API_TOKEN", "")
ACCOUNT_ID = "34cbf99ac5a086a7694f69715908d989"
ZONE_ID = "c1d4ddc3b7653f081dd484a67dcd1bec"
TUNNEL_ID = "bd2781c8-499d-45fa-9553-287eade9f6c8"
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


print("===== 1. 创建 origin.raysun.asia CNAME 到隧道（proxied） =====")
body = {"type": "CNAME", "name": "origin.raysun.asia",
        "content": "%s.cfargotunnel.com" % TUNNEL_ID, "proxied": True}
res = call("POST", "/zones/%s/dns_records" % ZONE_ID, body)
print(json.dumps(res, ensure_ascii=False, indent=2)[:800])

print("\n===== 2. 更新隧道 ingress，追加 origin 主机名 =====")
cfg = {"config": {"ingress": [
    {"hostname": "awe.raysun.asia", "service": "http://127.0.0.1:8123"},
    {"hostname": "origin.raysun.asia", "service": "http://127.0.0.1:8123"},
    {"service": "http_status:404"}],
    "warp-routing": {"enabled": False}}}
res2 = call("PUT", "/accounts/%s/cfd_tunnel/%s/configurations" %
            (ACCOUNT_ID, TUNNEL_ID), cfg)
print(json.dumps(res2, ensure_ascii=False, indent=2)[:1200])
