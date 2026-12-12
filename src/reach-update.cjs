/**
 * 客户端自更新（不依赖 electron-updater）
 *
 * 为什么不用 electron-updater：
 *   electron-updater 只认 electron-builder 自己的产物（NSIS 安装包 + latest.yml）。
 *   我们是"复制官方 DSH 目录 → 解包 asar → 注入宿主"的成品，安装器是 Inno Setup，
 *   两者格式对不上。自建一个二十行的检查器，反而和现有安装器严丝合缝。
 *
 * 协议：GET https://reach-academy.pages.dev/version.json
 *   {
 *     "version": "0.1.2",
 *     "url": "https://…/reach-academy-client-setup-0.1.2.exe",
 *     "size": 350974173,
 *     "sha256": "…",
 *     "notes": "一句话更新说明",
 *     "date": "2026-12-11"
 *   }
 *
 * 流程：启动后延迟检查 → 有新版本弹窗 → 用户点「立即更新」→ 下载到 %TEMP% →
 *       校验 SHA-256 → 后台拉起安装器（/VERYSILENT /DIR=当前安装目录）→ 退出自身。
 *
 * 环境变量（调试用）：
 *   REACH_UPDATE_URL    覆盖 version.json 地址
 *   REACH_APP_VERSION   覆盖当前版本号（用来模拟"旧版本"）
 *   REACH_UPDATE_DRYRUN 1 = 只写日志、不弹窗、不下载
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

/** 当前版本：与 installer/reach-academy.iss 的 MyAppVersion 必须一致 */
const APP_VERSION = '0.1.10'; // 每次发新版必须同步改这里，否则装完会自认旧版、反复提示更新
const DEFAULT_FEED = 'https://reach-academy.pages.dev/version.json';

function eapi() {
  try { return require('electron'); } catch (e) { return null; }
}

function parseVer(v) {
  return String(v || '').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
}

/** a > b 返回 1，相等 0，a < b 返回 -1 */
function cmpVer(a, b) {
  const x = parseVer(a), y = parseVer(b);
  const len = Math.max(x.length, y.length);
  for (let i = 0; i < len; i++) {
    const p = x[i] || 0, q = y[i] || 0;
    if (p > q) return 1;
    if (p < q) return -1;
  }
  return 0;
}

/* ---------- 基于 Electron net 的请求：走系统代理，不另配 ---------- */
async function netGet(url, connectTimeoutMs = 12000) {
  const { net } = eapi();
  return new Promise((resolve, reject) => {
    let req, settled = false;
    let timer = null;
    const fail = e => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      reject(e);
    };
    timer = setTimeout(() => {
      try { if (req) req.abort(); } catch (e) {}
      fail(new Error('连接超时 ' + Math.round(connectTimeoutMs / 1000) + 's'));
    }, connectTimeoutMs);
    try { req = net.request({ url, redirect: 'follow', cache: 'no-store' }); }
    catch (e) { if (timer) clearTimeout(timer); return reject(e); }
    req.on('response', res => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(res);
    });
    req.on('error', fail);
    req.end();
  });
}

async function getTextOnce(url, timeoutMs) {
  const res = await netGet(url);
  if (res.statusCode >= 400) throw new Error('HTTP ' + res.statusCode);
  const chunks = [];
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { try { res.destroy(); } catch (e) {} reject(new Error('读取超时')); }, timeoutMs);
    res.on('data', c => chunks.push(c));
    res.on('end', () => { clearTimeout(timer); resolve(Buffer.concat(chunks).toString('utf8')); });
    res.on('error', e => { clearTimeout(timer); reject(e); });
  });
}

// 版本清单只有 200 字节，在国内直连 Pages 偶尔会 ERR_TIMED_OUT，失败重试两次
async function getText(url, timeoutMs = 15000, tries = 3) {
  let last = null;
  for (let i = 1; i <= tries; i++) {
    try { return await getTextOnce(url, timeoutMs); }
    catch (e) {
      last = e;
      if (i < tries) await new Promise(r => setTimeout(r, 1500 * i));
    }
  }
  throw last;
}

/* ---------- 进度窗（点击“立即更新”后必须有可见反馈） ---------- */
function shortUrl(u) {
  try { const h = new URL(u).hostname; return h; } catch (e) { return u.slice(0, 40); }
}

function makeProgressWindow(parent) {
  const { BrowserWindow } = eapi();
  if (!BrowserWindow) return null;
  const w = new BrowserWindow({
    width: 520, height: 186, resizable: false, minimizable: false, maximizable: false,
    frame: false, show: false, alwaysOnTop: true, center: true,
    webPreferences: { nodeIntegration: false, contextIsolation: true }
  });
  if (parent) { try { w.setParentWindow(parent); } catch (e) {} }
  const html = '<!doctype html><html><head><meta charset="utf-8"><style>'
    + 'html,body{margin:0;height:100%;font:13px/1.6 "Microsoft YaHei",Segoe UI,sans-serif;background:#0f172a;color:#e5e7eb}'
    + '.box{padding:20px 24px}h3{margin:0 0 8px;font-size:15px;font-weight:600;color:#fff}'
    + '#p{min-height:20px;color:#cbd5e1}#bar{height:6px;background:#1e293b;border-radius:3px;margin:12px 0 9px;overflow:hidden}'
    + '#fill{height:100%;width:0;background:linear-gradient(90deg,#38bdf8,#22d3ee);transition:width .3s}'
    + '#sub{font-size:12px;color:#7d8ba1}</style></head><body><div class="box">'
    + '<h3>正在更新 无垠学堂</h3><div id="p">准备下载…</div>'
    + '<div id="bar"><div id="fill"></div></div><div id="sub"></div></div></body></html>';
  w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
  w.once('ready-to-show', () => w.show());
  return w;
}

function setProgress(w, title, sub, pct) {
  if (!w || w.isDestroyed()) return;
  const js = 'document.getElementById("p").textContent=' + JSON.stringify(title)
    + ';document.getElementById("sub").textContent=' + JSON.stringify(sub || '')
    + ';document.getElementById("fill").style.width=' + JSON.stringify((pct > 0 ? Math.min(100, pct) : 0) + '%')
    + ';';
  try { w.webContents.executeJavaScript(js).catch(() => {}); } catch (e) {}
}

/* ---------- 下载：边下边算哈希，带进度与速度 ---------- */
async function downloadTo(url, dest, onProgress) {
  const res = await netGet(url);
  if (res.statusCode >= 400) throw new Error('HTTP ' + res.statusCode + ' ' + url);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  try { fs.unlinkSync(dest); } catch (e) {}
  const out = fs.createWriteStream(dest);
  const h = crypto.createHash('sha256');
  let got = 0, lastAt = Date.now(), lastGot = 0, speed = 0, digest = '';
  await new Promise((resolve, reject) => {
    res.on('data', c => {
      got += c.length;
      h.update(c);
      out.write(c);
      const now = Date.now();
      if (now - lastAt >= 800) {
        speed = (got - lastGot) / 1048576 / ((now - lastAt) / 1000);
        lastAt = now; lastGot = got;
        if (typeof onProgress === 'function') onProgress({ got, speed });
      }
    });
    res.on('error', e => { try { out.destroy(); } catch (x) {} reject(e); });
    res.on('end', () => out.end(() => {
      if (typeof onProgress === 'function') onProgress({ got, speed });
      digest = h.digest('hex');
      resolve({ bytes: got, sha256: digest });
    }));
    out.on('error', e => reject(e));
  });
  if (!got) throw new Error('下载得到 0 字节');
  return { bytes: got, sha256: digest };
}

function sha256File(p) {
  const h = crypto.createHash('sha256');
  h.update(fs.readFileSync(p));
  return h.digest('hex');
}

/* ---------- 检查 ---------- */
async function checkForUpdate({ log = () => {} } = {}) {
  const feed = process.env.REACH_UPDATE_URL || DEFAULT_FEED;
  const current = process.env.REACH_APP_VERSION || APP_VERSION;
  let info;
  try {
    info = JSON.parse(await getText(feed));
  } catch (e) {
    log('[update] 读版本清单失败: ' + (e && e.message || e));
    return { current, hasUpdate: false, error: String(e && e.message || e) };
  }
  if (!info || !info.version) {
    log('[update] 版本清单缺 version 字段');
    return { current, hasUpdate: false, error: 'bad feed' };
  }
  const hasUpdate = cmpVer(info.version, current) > 0 && !!info.url;
  // 多下载源：url 为主，mirrors 为备用（R2 走国内较快的跨境线路，GitHub 兜底）
  const urls = [info.url, ...(Array.isArray(info.mirrors) ? info.mirrors : [])]
    .filter(Boolean)
    .filter((u, i, arr) => arr.indexOf(u) === i);
  log('[update] 当前 ' + current + '，线上 ' + info.version + ' → ' + (hasUpdate ? '有更新' : '已是最新'));
  return { current, hasUpdate, latest: info.version, url: info.url, urls, sha256: info.sha256 || '', size: info.size || 0, notes: info.notes || '', date: info.date || '' };
}

/* ---------- 下载并安装 ---------- */
async function downloadAndInstall(r, { log = () => {}, win = null } = {}) {
  const { app } = eapi();
  const parent = win || null;
  const dest = path.join(app.getPath('temp'), 'reach-setup-' + r.latest + '.exe');
  const urls = Array.isArray(r.urls) && r.urls.length ? r.urls : [r.url];
  const total = Number(r.size) || 0;
  const pw = makeProgressWindow(parent);
  const say = (t, s, p) => setProgress(pw, t, s, p);
  let bytes = 0;
  let used = '';
  let lastErr = null;
  let lastLogAt = 0;

  say('正在下载 ' + r.latest, '正在连接下载源…', 0);
  for (const u of urls) {
    log('[update] 下载源：' + u);
    try {
      const got = await downloadTo(u, dest, st => {
        const mb = (st.got / 1048576).toFixed(1);
        const tot = total ? (total / 1048576).toFixed(0) : '?';
        const pct = total ? st.got / total * 100 : 0;
        say('正在下载 ' + r.latest, mb + ' / ' + tot + ' MB · ' + st.speed.toFixed(2) + ' MB/s · ' + shortUrl(u), pct);
        const now = Date.now();
        if (now - lastLogAt > 4000) { lastLogAt = now; log('[update] 已下载 ' + Math.round(st.got / 1048576) + ' MB（' + (total ? Math.round(pct) + '%' : '未知总大小') + '）'); }
      });
      bytes = got.bytes;
      const sha = String(got.sha256 || '').toLowerCase();
      log('[update] 下载完成 ' + Math.round(bytes / 1048576) + ' MB → ' + dest);
      say('校验安装包', 'SHA-256 ' + sha.slice(0, 16) + '…', 100);
      if (r.sha256) {
        if (sha !== String(r.sha256).toLowerCase()) {
          throw new Error('校验失败：期望 ' + r.sha256 + '，实际 ' + sha);
        }
        log('[update] SHA-256 校验通过');
      } else {
        log('[update] 清单未提供 sha256，跳过校验（不建议这样发布）');
      }
      used = u;
      break;
    } catch (e) {
      lastErr = e;
      log('[update] 这个源失败（' + (e && e.message || e) + '），换下一个');
      say('这个源失败了，换下一个源', String(e && e.message || e), 0);
      try { fs.unlinkSync(dest); } catch (x) {}
    }
  }
  if (!used) { try { if (pw && !pw.isDestroyed()) pw.close(); } catch (e) {} throw lastErr || new Error('所有下载源都失败了'); }

  const installDir = path.dirname(process.execPath);
  if (process.env.REACH_UPDATE_NOINSTALL === '1') {
    log('[update] NOINSTALL：跳过安装器，保留 ' + dest);
    say('已下载（NOINSTALL 模式）', dest, 100);
    return { ok: true, skipped: 'noinstall', file: dest, bytes };
  }
  // /SILENT 而不是 /VERYSILENT：安装器会显示自己的进度窗，用户看得见“正在装”
  // /FORCECLOSEAPPLICATIONS 必须有：客户端当时还在跑，RestartManager 会列出它，
  // 静默模式下弹不出“是否关闭”的框 → Inno 默认选 Abort，整个安装直接退出（exit 5），
  // 表现就是“点了更新没反应、框也没了、版本没变”。实测在 0.1.4 机器上就是这个原因。
  const args = ['/SILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/CLOSEAPPLICATIONS', '/FORCECLOSEAPPLICATIONS', '/DIR=' + installDir];
  log('[update] 拉起安装器 dir=' + installDir);
  say('正在安装', '安装器马上弹出进度窗，客户端会自动退出，装完自动重开', 100);
  try {
    const child = spawn(dest, args, { detached: true, stdio: 'ignore' });
    child.unref();
  } catch (e) {
    throw new Error('拉起安装器失败: ' + (e && e.message));
  }
  log('[update] 安装器已启动，本进程退出');
  setTimeout(() => { try { app.quit(); } catch (e) {} }, 1200);
  return { ok: true };
}

/* ---------- 启动时自动检查 ---------- */
function startUpdateCheck({ log = () => {}, win = null, delayMs = 9000 } = {}) {
  const { dialog, BrowserWindow, app } = eapi();
  if (!app) return;
  setTimeout(async () => {
    try {
      const r = await checkForUpdate({ log });
      if (!r.hasUpdate) return;
      if (process.env.REACH_UPDATE_DRYRUN === '1') { log('[update] DRYRUN：有更新到 ' + r.latest + '，不弹窗'); return; }

      const parent = win || BrowserWindow.getAllWindows()[0] || null;
      const opts = {
        type: 'info',
        title: '有新版本可用',
        message: '无垠学堂 ' + r.latest + ' 已经发布',
        detail: '当前版本 ' + r.current + '。\n' +
          (r.notes ? '\n' + r.notes + '\n' : '') +
          '\n点「立即更新」会自动下载并安装，装完客户端自己重启，不用手动操作。',
        buttons: ['立即更新', '稍后提醒'],
        defaultId: 0,
        cancelId: 1,
        noLink: true
      };
      if (process.env.REACH_UPDATE_AUTO === '1') {
        log('[update] AUTO：跳过弹窗，直接进入下载');
      } else {
        const res = parent ? await dialog.showMessageBox(parent, opts) : await dialog.showMessageBox(opts);
        if (res.response !== 0) { log('[update] 用户选择稍后'); return; }
      }

      log('[update] 用户确认更新');
      try { if (parent) parent.show(); } catch (e) {}
      await downloadAndInstall(r, { log, win: parent });
    } catch (e) {
      log('[update] 失败: ' + (e && e.message || e));
      try {
        const parent = win || BrowserWindow.getAllWindows()[0] || null;
        const o = { type: 'error', title: '更新失败', message: '没能完成更新', detail: String(e && e.message || e) + '\n\n可以到官网手动下载安装包：https://reach-academy.pages.dev', noLink: true };
        if (parent) await dialog.showMessageBox(parent, o); else await dialog.showMessageBox(o);
      } catch (x) {}
    }
  }, Math.max(1000, delayMs));
  log('[update] 将在 ' + Math.round(delayMs / 1000) + ' 秒后检查更新（当前 ' + (process.env.REACH_APP_VERSION || APP_VERSION) + '）');
}

module.exports = { APP_VERSION, checkForUpdate, downloadAndInstall, startUpdateCheck, cmpVer };
