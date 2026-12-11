# R2 分片上传通道

把 300 MB 以上的安装包传进 R2 桶 `reach-client` 的临时办法。

## 为什么需要它

三条路都走不通：

| 方式 | 卡点 |
| --- | --- |
| `wrangler r2 object put` | 单文件 300 MiB 上限，335 MB 的安装包传不进去 |
| Cloudflare REST `PUT .../objects/<key>` | 网关 413 Payload Too Large（实测 3 秒即返回） |
| S3 接口（`aws` / `boto3`） | 需要 Access Key ID / Secret，控制台才能生成，账号里没有 |

`POST .../r2/temp-access-credentials` 试过，返回 400 且报「JSON not well formed」，缺必填字段，拿不到临时凭据。

所以改用 Worker 里的 R2 绑定：Worker 调 `createMultipartUpload` / `uploadPart` / `complete`，本机只负责把 16 MB 的片推上去。**不需要任何 S3 凭据**。

## 步骤

```powershell
# 1. 改 wrangler.toml 里的 TOKEN 为随机串，然后部署（约 5 秒）
cd tools/r2-upload
wrangler deploy

# 2. 推送安装包（会打印进度、速度、最终 etag）
$env:R2_BASE  = "https://r2-upl.<你的子域>.workers.dev"
$env:R2_TOKEN = "<与 wrangler.toml 的 TOKEN 一致>"
$env:R2_KEY   = "reach-academy-client-setup-0.1.4.exe"
$env:R2_FILE  = "E:\插件\_release\reach-academy-client-setup-0.1.4.exe"
python upload.py

# 3. 用完删掉这个公开口子
wrangler delete r2-upl --force
```

## 实测

- 351,003,936 字节 → 21 片，35.9 秒，峰值 9.6 MB/s，`etag` 尾号 `-21`
- 公网下载（`pub-*.r2.dev`）实测 1.22 MB/s，335 MB 约 5 分钟；同一台机器下 GitHub Release 直链只有 116 KB/s
- `workers.dev` 域名在国内**直连不通**（`curl` 15 秒 0 响应），必须走本机代理；`pub-*.r2.dev` 是直连可达的
- Python 默认 UA 会被 Cloudflare 判 403，脚本里伪装成 `curl/8.5.0`

## 注意

- 桶是公开读的，Worker 只是**写入口**，token 泄露等于别人能往桶里塞垃圾，别长期留着
- 上传完记得核对 `HEAD` 的 `Content-Length` 和本地文件字节数
- 下载地址不要手写，以 `site/version.json` 的 `url`（主）和 `mirrors`（备）为准
