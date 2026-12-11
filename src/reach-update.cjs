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
const APP_VERSION = '0.1.4'; // 每次发新版必须同步改这里，否则装完会自认旧版、反复提示更新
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

async function downloadTo(url, dest, onProgress) {
  const res = await netGet(url);
  if (res.statusCode >= 400) throw new Error('HTTP ' + res.statusCode + ' ' + url);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  try { fs.unlinkSync(dest); } catch (e) {}
  let got = 0;
  await new Promise((resolve, reject) => {
    res.on('data', c => {
      try { fs.appendFileSync(dest, c); } catch (e) { reject(e); }
      got += c.length;
      if (typeof onProgress === 'function') onProgress(got);
    });
    res.on('end', resolve);
    res.on('error', reject);
  });
  if (!got) throw new Error('下载得到 0 字节');
  return got;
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
  const { app, dialog } = eapi();
  const dest = path.join(app.getPath('temp'), 'reach-setup-' + r.latest + '.exe');
  const urls = Array.isArray(r.urls) && r.urls.length ? r.urls : [r.url];
  let lastLogAt = 0;
  let bytes = 0;
  let used = '';
  let lastErr = null;
  for (const u of urls) {
    log('[update] 下载源：' + u);
    try {
      bytes = await downloadTo(u, dest, got => {
        const now = Date.now();
        if (now - lastLogAt > 2000) { lastLogAt = now; log('[update] 已下载 ' + Math.round(got / 1048576) + ' MB'); }
      });
      log('[update] 下载完成 ' + Math.round(bytes / 1048576) + ' MB → ' + dest);
      if (r.sha256) {
        const got = sha256File(dest);
        if (got.toLowerCase() !== String(r.sha256).toLowerCase()) {
          throw new Error('校验失败：期望 ' + r.sha256 + '，实际 ' + got);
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
      try { fs.unlinkSync(dest); } catch (x) {}
    }
  }
  if (!used) throw lastErr || new Error('所有下载源都失败了');

  const installDir = path.dirname(process.execPath);
  if (process.env.REACH_UPDATE_NOINSTALL === '1') {
    log('[update] NOINSTALL：跳过安装器，保留 ' + dest);
    return { ok: true, skipped: 'noinstall', file: dest, bytes };
  }
  const args = ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/CLOSEAPPLICATIONS', '/DIR=' + installDir];
  log('[update] 拉起安装器 dir=' + installDir);
  try {
    const child = spawn(dest, args, { detached: true, stdio: 'ignore' });
    child.unref();
  } catch (e) {
    throw new Error('拉起安装器失败: ' + (e && e.message));
  }
  log('[update] 安装器已启动，本进程退出');
  setTimeout(() => { try { app.quit(); } catch (e) {} }, 800);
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
