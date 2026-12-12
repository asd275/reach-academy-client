// reach 壳内宿主（ESM）
// 职责：起窗口 → 确保有 reach 登录态 → 连桥 → 让 126 条平台命令有执行者
// 由 lib/main.js 末尾的 dynamic import() 拉起；不修改 DSH 原有任何逻辑。
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';

const require = createRequire(import.meta.url);
const { app, BrowserWindow } = require('electron');
const { attachReachPlugin } = require('./reach-shell-plugin.cjs');

const ICON = fileURLToPath(new URL('./reach-icon.png', import.meta.url));
const REACH_ROOT = fileURLToPath(new URL('../../reach/', import.meta.url));
const BRIDGE_JS = path.join(REACH_ROOT, 'bridge', 'server.js');
const PLATFORM_JS = path.join(REACH_ROOT, 'tools', 'platform-client.js');
const CONSOLE_DIR = fileURLToPath(new URL('./reach-console/', import.meta.url));
const COMMANDS_JSON = path.join(CONSOLE_DIR, 'commands.json');
const BRIDGE_URL = 'http://127.0.0.1:8787';

// 数据目录：优先 %LOCALAPPDATA%\无垠学堂，日志也落这里（不写死任何作者机器的路径）
const DATA_DIR = process.env.LOCALAPPDATA
  ? path.join(process.env.LOCALAPPDATA, '无垠学堂')
  : path.join(os.homedir(), 'AppData', 'Local', '无垠学堂');
const LOG = path.join(DATA_DIR, 'reach-host.log');

// 统一 Electron 数据目录（必须在 app ready 前设置才生效），避免落到 %APPDATA%\@deepseek-ai\dsh-desktop
try { app.setPath('userData', path.join(DATA_DIR, 'electron')); } catch (e) {}
const TARGET = 'https://teacher.reachacademy.cn/teacher';
const PARTITION = 'persist:reach-auth';
const USER = process.env.REACH_USER || '';
const PASS = process.env.REACH_PASS || '';

let logReady = false;
function log(s) {
  try {
    if (!logReady) { fs.mkdirSync(path.dirname(LOG), { recursive: true }); logReady = true; }
    fs.appendFileSync(LOG, `[${new Date().toISOString().slice(11, 19)}] ${s}\n`, 'utf8');
  } catch (e) {}
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function bridgeAlive() {
  try {
    const r = await fetch(BRIDGE_URL + '/health', { signal: AbortSignal.timeout(3000) });
    return r.ok;
  } catch (e) { return false; }
}

// 出厂即用：桥没起就自己拉起来（用 Electron exe 当 node 跑，零外部依赖）
async function ensureBridge() {
  if (await bridgeAlive()) { log('桥已在运行，直接复用'); return null; }
  log('桥未运行，启动内置桥: ' + BRIDGE_JS);
  let child;
  try {
    child = spawn(process.execPath, [BRIDGE_JS], {
      env: Object.assign({}, process.env, { ELECTRON_RUN_AS_NODE: '1' }),
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true
    });
  } catch (e) {
    log('桥启动失败: ' + e.message);
    return null;
  }
  child.stdout.on('data', d => log('[bridge] ' + d.toString().trim()));
  child.stderr.on('data', d => log('[bridge:err] ' + d.toString().trim()));
  child.on('exit', c => log('[bridge] 子进程退出 code=' + c));
  for (let i = 0; i < 24; i++) {
    await sleep(500);
    if (await bridgeAlive()) { log('桥已就绪（第' + (i + 1) + '次探测）'); return child; }
  }
  log('桥启动超时（12 秒）');
  return child;
}

async function hasTeacherSession(sess) {
  const list = await sess.cookies.get({ url: 'https://teacher.reachacademy.cn' });
  return list.some(c => c.name === 'reachany_teacher_session_prod');
}

// 在登录页执行一次填充 + 提交；幂等，可反复调用
function loginScript(user, pass) {
  return `(() => {
    try {
      const roleBtn = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === '教师端');
      if (roleBtn) roleBtn.click();

      const setVal = (el, v) => {
        const d = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value');
        d.set.call(el, v);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };

      const u = document.querySelector('input[name=username]');
      const p = document.querySelector('input[name=password]');
      const cb = document.querySelector('input[name=agreement]');
      if (!u || !p) return 'no-form';

      setVal(u, ${JSON.stringify(user)});
      setVal(p, ${JSON.stringify(pass)});
      if (cb && !cb.checked) cb.click();

      const submit = [...document.querySelectorAll('button')].find(b => b.type === 'submit');
      if (!submit) return 'no-submit';
      setTimeout(() => { try { submit.click(); } catch (e) {} }, 300);
      return 'submitted';
    } catch (e) { return 'err:' + e.message; }
  })()`;
}

// 首次运行：没有可用 DSH_HOME 时自建隔离目录，并从出厂模板复制 profile
// 隔离策略（2026-12-11 修正）：无垠学堂与官方 DeepSeek Harness 是两个应用，配置目录必须分开。
//   - 显式 DSH_HOME（不指向官方 ~/.dsh） > %LOCALAPPDATA%\无垠学堂\dsh
//   - 绝不复用 ~/.dsh。0.1.2 及更早复用过，结果把 mcp-reach 写进官方 profile，
//     用户打开桌面上的 DeepSeek 就发现被改了。这条是硬规则，不留开关。
const OFFICIAL_DSH_HOME = path.join(os.homedir(), '.dsh');

function resolveDshHome() {
  const explicit = (process.env.DSH_HOME || '').trim();
  if (explicit && path.resolve(explicit) !== path.resolve(OFFICIAL_DSH_HOME)) return explicit;
  if (explicit) log('[home] 拒绝把官方 ~/.dsh 当数据目录，改用隔离目录');
  return path.join(DATA_DIR, 'dsh');
}

function seedTemplate(target, why) {
  try {
    const tpl = path.join(REACH_ROOT, '..', 'default-dsh-home');
    if (fs.existsSync(path.join(target, 'profiles', 'desktop', 'cordis.patch.yml'))) {
      log('[home] ' + why + '，profile 已存在，跳过');
      return;
    }
    if (!fs.existsSync(tpl)) { log('[home] 模板缺失: ' + tpl + '（交给 DSH 自行初始化）'); return; }
    fs.mkdirSync(target, { recursive: true });
    fs.cpSync(tpl, target, { recursive: true, force: true });
    log('[home] ' + why + ' → ' + target);
  } catch (e) {
    log('[home] 模板复制失败: ' + (e && e.message || e));
  }
}

// 出厂 Skill：让 agent 在会话开始就看到「平台有什么对象、没有什么」与「缺参数时怎么问」。
// DSH 的 skill-filesystem 默认扫描 <DSH_HOME>/skills（rank 400），所以投放到那里即可，
// 不改任何 profile 配置。每次启动幂等覆盖，好处是升级能同步正文，代价是用户改过的同名文件会被盖回。
function ensureBundledSkills(home) {
  const root = path.join(REACH_ROOT, 'skills');
  let dirs = [];
  try {
    dirs = fs.readdirSync(root, { withFileTypes: true })
      .filter(d => d.isDirectory())
      .map(d => d.name);
  } catch (e) {
    log('[skill] 出厂 skill 目录不可读: ' + root);
    return;
  }
  for (const name of dirs) {
    try {
      const src = path.join(root, name);
      if (!fs.existsSync(path.join(src, 'SKILL.md'))) {
        log('[skill] 跳过（缺 SKILL.md）: ' + name);
        continue;
      }
      const dst = path.join(home, 'skills', name);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.cpSync(src, dst, { recursive: true, force: true });
      log('[skill] ' + name + ' 已投放 → ' + dst);
    } catch (e) {
      log('[skill] 投放失败(' + name + '): ' + (e && e.message || e));
    }
  }
}

function ensureDshHome() {
  try {
    const home = resolveDshHome();
    process.env.DSH_HOME = home;
    seedTemplate(home, '隔离 DSH_HOME');
    ensureBundledSkills(home);
    healOfficialProfile();
  } catch (e) {
    log('[home] 初始化失败: ' + (e && e.message || e));
  }
}

// 迁移修复：0.1.2 及更早版本把 mcp-reach 写进了官方 ~/.dsh，用户桌面上的 DeepSeek 因此被改。
// 新版启动时把官方 profile 里指向本客户端的残留块摘掉，原文件先存 .bak，用户自己的配置一行不动。
function healOfficialProfile() {
  try {
    const profiles = path.join(OFFICIAL_DSH_HOME, 'profiles');
    if (!fs.existsSync(profiles)) return;
    for (const name of fs.readdirSync(profiles)) {
      const file = path.join(profiles, name, 'cordis.patch.yml');
      if (!fs.existsSync(file)) continue;
      let text = fs.readFileSync(file, 'utf8');
      if (!text.includes('id: mcp-reach')) continue;
      const lines = text.split('\n');
      let touched = false;
      for (let i = 0; i + 1 < lines.length; i++) {
        if (lines[i].trim() !== '- insert:' || !/id:\s*mcp-reach/.test(lines[i + 1])) continue;
        let end = lines.length;
        for (let j = i + 1; j < lines.length; j++) { if (/^- \S/.test(lines[j])) { end = j; break; } }
        const body = lines.slice(i, end).join('\n');
        // 只摘指向本客户端的块，别动用户自己配的 reach MCP
        if (!/无垠学堂|reach[\\/]mcp[\\/]server\.js/.test(body)) continue;
        const stamp = new Date().toISOString().replace(/[:T]/g, '').slice(0, 15);
        fs.writeFileSync(file + '.bak-heal-reach-' + stamp, text, 'utf8');
        lines.splice(i, end - i);
        fs.writeFileSync(file, lines.join('\n'), 'utf8');
        touched = true;
        log('[migrate] 已从官方 profile 摘除遗留注入: ' + file);
        break;
      }
      if (!touched) log('[migrate] ' + file + ' 里的 mcp-reach 不是本客户端写的，保持不动');
    }
  } catch (e) {
    log('[migrate] 清理失败: ' + (e && e.message || e));
  }
}

// 出厂自注册：把 mcp-reach 写进 DSH profile
// - 没有条目：追加
// - 有条目但 command/args 不是本 exe + 内置 mcp：整块替换（用户机器上常留有旧路径）
// - 已指向本程序：保留不动
function ensureMcpConfig() {
  try {
    const home = resolveDshHome();
    if (path.resolve(home) === path.resolve(OFFICIAL_DSH_HOME)) {
      log('[mcp] 拒绝写官方 ~/.dsh，跳过注入');
      return;
    }
    const file = path.join(home, 'profiles', 'desktop', 'cordis.patch.yml');
    if (!fs.existsSync(file)) { log('[mcp] profile 不存在，跳过: ' + file); return; }
    const text = fs.readFileSync(file, 'utf8');
    const q = s => "'" + String(s).replace(/'/g, "''") + "'";
    const mcpJs = path.join(REACH_ROOT, 'mcp', 'server.js');
    const block =
      '- insert:\n' +
      '    - id: mcp-reach\n' +
      "      name: '@deepseek-ai/dsh-mcp-client'\n" +
      '      config:\n' +
      '        serverName: reach\n' +
      '        transport: stdio\n' +
      '        command: ' + q(process.execPath) + '\n' +
      '        env:\n' +
      "          ELECTRON_RUN_AS_NODE: '1'\n" +
      (process.env.REACH_ORG ? "          REACH_ORG: '" + process.env.REACH_ORG + "'\n" : '') +
      '        args:\n' +
      '          - ' + q(mcpJs) + '\n' +
      '        toolCallTimeoutMs: 240000';

    if (!text.includes('id: mcp-reach')) {
      fs.appendFileSync(file, '\n' + block + '\n', 'utf8');
      log('[mcp] 已写入 mcp-reach → ' + file);
      return;
    }

    // 已存在：定位整块（从 `- insert:` 起，到下一个顶层 `- ` 或文件尾）
    const lines = text.split('\n');
    let start = -1, end = lines.length;
    for (let i = 0; i + 1 < lines.length; i++) {
      if (lines[i].trim() === '- insert:' && /id:\s*mcp-reach/.test(lines[i + 1])) { start = i; break; }
    }
    if (start === -1) { log('[mcp] 检测到 mcp-reach 但无法定位块，跳过'); return; }
    for (let j = start + 1; j < lines.length; j++) {
      if (/^- \S/.test(lines[j])) { end = j; break; }
    }
    const norm = s => String(s).replace(/\\/g, '/');
    const current = norm(lines.slice(start, end).join('\n'));
    if (current.includes(norm(process.execPath)) && current.includes(norm(mcpJs))) {
      log('[mcp] mcp-reach 已指向本程序，保留');
      return;
    }
    const next = lines.slice(0, start).concat(block.split('\n')).concat(lines.slice(end));
    fs.writeFileSync(file, next.join('\n'), 'utf8');
    log('[mcp] mcp-reach 已更新为当前路径 → ' + file);
  } catch (e) {
    log('[mcp] 写入失败: ' + (e && e.message || e));
  }
}

// ---------- 平台命令面板（P1） ----------
// 把「下命令」变成「填表单」：命令清单来自 reach-console/commands.json，
// 执行仍走平台 CLI（platform-client.js），与 Agent 用同一份实现，行为完全一致。
function setupConsole({ win, log }) {
  const { ipcMain, globalShortcut, dialog, clipboard } = require('electron');
  let consoleWin = null;

  function execCli(cmd, args) {
    return new Promise(resolve => {
      let out = '', err = '';
      let child;
      try {
        child = spawn(process.execPath, [PLATFORM_JS, cmd, ...(args || [])], {
          env: Object.assign({}, process.env, { ELECTRON_RUN_AS_NODE: '1' }),
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true
        });
      } catch (e) {
        resolve({ code: -1, stdout: '', stderr: 'spawn 失败: ' + e.message });
        return;
      }
      child.stdout.on('data', d => { out += d.toString(); });
      child.stderr.on('data', d => { err += d.toString(); });
      const timer = setTimeout(() => { try { child.kill(); } catch (e) {} }, 300000);
      child.on('exit', code => { clearTimeout(timer); resolve({ code, stdout: out, stderr: err }); });
      child.on('error', e => { clearTimeout(timer); resolve({ code: -1, stdout: out, stderr: err + '\n' + e.message }); });
    });
  }

  ipcMain.handle('reach-console:list', async () => {
    if (!fs.existsSync(COMMANDS_JSON)) throw new Error('缺少 ' + COMMANDS_JSON + '（组装时需复制 reach-console/）');
    const data = JSON.parse(fs.readFileSync(COMMANDS_JSON, 'utf8'));
    log('[console] 命令清单载入 ' + ((data.commands || []).length) + ' 条');
    return data;
  });

  ipcMain.handle('reach-console:run', async (_e, payload) => {
    const cmd = String((payload && payload.cmd) || '').trim();
    if (!cmd) return { code: -1, stdout: '', stderr: '命令为空' };
    if (!fs.existsSync(PLATFORM_JS)) return { code: -1, stdout: '', stderr: '缺少 ' + PLATFORM_JS };
    log('[console] run ' + cmd + ' ' + JSON.stringify((payload && payload.args) || []));
    return execCli(cmd, (payload && payload.args) || []);
  });

  ipcMain.handle('reach-console:pick', async () => {
    const r = await dialog.showOpenDialog(consoleWin || win, {
      properties: ['openFile'],
      filters: [
        { name: '数据文件', extensions: ['json'] },
        { name: '文档', extensions: ['docx', 'txt', 'csv'] },
        { name: '全部', extensions: ['*'] }
      ]
    });
    return r.canceled || !r.filePaths.length ? null : r.filePaths[0];
  });

  ipcMain.handle('reach-console:close', e => {
    const w = BrowserWindow.fromWebContents(e.sender);
    if (w && !w.isDestroyed()) w.close();
  });

  function openConsole() {
    if (consoleWin && !consoleWin.isDestroyed()) {
      try { consoleWin.show(); consoleWin.focus(); } catch (e) {}
      return;
    }
    consoleWin = new BrowserWindow({
      width: 1020,
      height: 730,
      show: false,
      title: '平台命令面板',
      icon: ICON,
      webPreferences: {
        preload: path.join(CONSOLE_DIR, 'preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false
      }
    });
    try { consoleWin.setMenuBarVisibility(false); } catch (e) {}
    const demoCmd = process.env.REACH_CONSOLE_DEMO;
    consoleWin.loadFile(path.join(CONSOLE_DIR, 'index.html'), demoCmd ? { query: { demo: demoCmd } } : undefined);

    // 面板的前端错误不能静默：全部写进 reach-host.log，否则出问题只能猜
    consoleWin.webContents.on('console-message', (_e, level, message) => {
      log('[console:ui] ' + (message || ''));
    });
    consoleWin.webContents.on('preload-error', (_e, preloadPath, err) => {
      log('[console] preload 错误: ' + preloadPath + ' ' + ((err && err.message) || err));
    });
    consoleWin.webContents.on('did-fail-load', (_e, code, desc, url) => {
      log('[console] 加载失败 code=' + code + ' ' + desc + ' ' + url);
    });
    consoleWin.webContents.on('did-finish-load', () => {
      log('[console] 页面已加载: ' + consoleWin.webContents.getURL());
    });
    consoleWin.once('ready-to-show', () => { try { consoleWin.show(); consoleWin.focus(); } catch (e) {} });
    consoleWin.on('closed', () => { consoleWin = null; });
    log('[console] 打开面板');
  }

  // ---------- P2 控制台：只读卡片 ----------
  async function bridgeApi(p) {
    try {
      const r = await fetch(BRIDGE_URL + '/tool/api', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: p, method: 'GET' }),
        signal: AbortSignal.timeout(12000)
      });
      const j = await r.json().catch(() => null);
      if (!j) return { ok: false, error: '桥返回非 JSON（HTTP ' + r.status + '）' };
      if (!j.ok) return { ok: false, error: j.error || ('HTTP ' + r.status) };
      // 桥的响应是两层：{ok:true, result:{ok, status, data}}，真实状态在内层
      const res = j.result || j;
      if (res.ok === false) return { ok: false, error: res.error || '桥内层失败' };
      return { ok: true, status: res.status, data: res.data };
    } catch (e) {
      return { ok: false, error: String(e && e.message || e) };
    }
  }

  let dashWin = null;

  function openDashboard() {
    if (dashWin && !dashWin.isDestroyed()) {
      try { dashWin.show(); dashWin.focus(); refreshDash(); } catch (e) {}
      return;
    }
    dashWin = new BrowserWindow({
      width: 900,
      height: 720,
      show: false,
      title: '平台控制台',
      icon: ICON,
      webPreferences: {
        preload: path.join(CONSOLE_DIR, 'preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false
      }
    });
    try { dashWin.setMenuBarVisibility(false); } catch (e) {}
    dashWin.loadFile(path.join(CONSOLE_DIR, 'dashboard.html'));
    dashWin.webContents.on('console-message', (_e, level, message) => log('[dash:ui] ' + (message || '')));
    dashWin.webContents.on('preload-error', (_e, p, err) => log('[dash] preload 错误 ' + ((err && err.message) || err)));
    dashWin.webContents.on('did-finish-load', () => log('[dash] 页面已加载'));
    dashWin.once('ready-to-show', () => { try { dashWin.show(); dashWin.focus(); } catch (e) {} });
    dashWin.on('closed', () => { dashWin = null; });
    log('[dash] 打开控制台');
  }

  // ---------- P5 我的教学台 ----------
  let teacherWin = null;

  function openTeacher() {
    if (teacherWin && !teacherWin.isDestroyed()) {
      try { teacherWin.show(); teacherWin.focus(); } catch (e) {}
      return;
    }
    teacherWin = new BrowserWindow({
      width: 1180,
      height: 780,
      minWidth: 940,
      show: false,
      title: '我的教学台',
      icon: ICON,
      webPreferences: {
        preload: path.join(CONSOLE_DIR, 'preload.cjs'),
        contextIsolation: true,
        sandbox: false
      }
    });
    try { teacherWin.setMenuBarVisibility(false); } catch (e) {}
    teacherWin.loadFile(path.join(CONSOLE_DIR, 'teacher.html'),
      process.env.REACH_TEACHER_DEMO ? { search: 'demo=' + encodeURIComponent(process.env.REACH_TEACHER_DEMO) } : undefined);
    teacherWin.webContents.on('console-message', (_e, level, message) => log('[teacher:ui] ' + (message || '')));
    teacherWin.webContents.on('preload-error', (_e, p, err) => log('[teacher] preload 错误 ' + ((err && err.message) || err)));
    teacherWin.webContents.on('did-finish-load', () => log('[teacher] 页面已加载'));
    teacherWin.once('ready-to-show', () => { try { teacherWin.show(); teacherWin.focus(); } catch (e) {} });
    teacherWin.on('closed', () => { teacherWin = null; });
    log('[teacher] 打开教学台');
  }

  function refreshDash() {
    try { if (dashWin && !dashWin.isDestroyed()) dashWin.webContents.send('reach-dash:refresh'); } catch (e) {}
  }

  ipcMain.handle('reach-console:open', () => { openConsole(); return true; });
  ipcMain.handle('reach-teacher:open', () => { openTeacher(); return true; });

  // P4 交接：提示词进剪贴板 + 主窗口置前，用户在聊天框 Ctrl+V 即可
  ipcMain.handle('reach-console:handoff', async (_e, payload) => {
    const prompt = String((payload && payload.prompt) || '').trim();
    if (!prompt) return { ok: false, error: '提示词为空' };
    try { clipboard.writeText(prompt); } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
    try {
      if (win && !win.isDestroyed()) {
        if (win.isMinimized()) win.restore();
        win.show();
        win.focus();
      }
    } catch (e) {}
    log('[handoff] 已复制 ' + prompt.length + ' 字到剪贴板，并切到主窗口');
    return { ok: true, chars: prompt.length };
  });

  ipcMain.handle('reach-dash:unread', async () => {
    // 平台真实路径：/api/teacher/messages/unread-count → {code:0,data:{count}}
    const r = await bridgeApi('/api/teacher/messages/unread-count');
    log('[dash] unread ok=' + r.ok + ' status=' + (r.status || '-') + ' data=' + JSON.stringify(r.data || {}).slice(0, 80));
    return r;
  });

  ipcMain.handle('reach-dash:courses', async () => {
    const r = await execCli('courses', []);
    if (r.code !== 0) {
      log('[dash] courses 失败 code=' + r.code + ' ' + (r.stderr || '').slice(0, 200));
      return { ok: false, error: (r.stderr || '未知错误').trim().slice(0, 300) };
    }
    const courses = (r.stdout || '').split(/\r?\n/).filter(Boolean).map(line => {
      const parts = line.split('\t').filter(Boolean);
      return { id: parts[0] || '', grade: parts[1] || '', modules: parts[2] || '' };
    });
    log('[dash] courses ' + courses.length + ' 门');
    return { ok: true, courses };
  });

  // ---------- P5 教师视图：只给名字和状态，不暴露 UUID ----------
  const NOISE = /crashpad|TransactNamedPipe|third_party|\bERROR:/;
  const cleanText = s => String(s || '').split(/\r?\n/).filter(l => l.trim() && !NOISE.test(l)).join('\n').trim();

  function parseCourses(text) {
    const rows = [];
    cleanText(text).split('\n').forEach(line => {
      const parts = line.split('\t');
      if (parts.length < 2) return;
      const id = (parts[0] || '').trim();
      if (!/^[0-9a-f-]{30,}$/i.test(id)) return;
      rows.push({
        id,
        name: (parts[1] || '').trim(),
        grade: (parts[2] || '').trim(),
        modules: parseInt((parts[3] || '').replace(/[^\d]/g, ''), 10) || 0
      });
    });
    return rows;
  }

  const courseTitleOf = text => {
    const m = /课程\s+(.+?)\s+·\s+lockVersion/.exec(String(text || ''));
    return m ? m[1].trim() : '';
  };

  function parseTree(text) {
    const out = [];
    cleanText(text).split('\n').forEach(line => {
      const m = /^( *)\[([^\]]+)\]\s*(.*?)\s*\(([0-9a-f-]{36})\)\s*$/.exec(line);
      if (!m) return;
      out.push({
        depth: m[1].length,
        type: m[2].trim(),
        title: m[3].replace(/·?已发布/g, '').replace(/·?草稿/g, '').trim(),
        id: m[4],
        published: /已发布/.test(m[3])
      });
    });
    return out;
  }

  // 教师点「看课件」时，ids.json 由宿主自己拼好，不让用户碰文件
  async function idsFileFor(courseId, nodeId) {
    const r = await execCli('tree', [String(courseId), '--ids']);
    let arr = [];
    try { arr = JSON.parse(cleanText(r.stdout) || '[]'); } catch (e) { arr = []; }
    const item = (Array.isArray(arr) ? arr : []).find(x => String(x.courseNodeId) === String(nodeId));
    if (!item) throw new Error('课程结构里找不到这个节点，刷新后再试');
    // CLI 的 readIds 取 .ids，且 deckQS 要的是单个对象 → 必须写 {ids:{...}}，不能直接放数组
    const file = path.join(os.tmpdir(), 'reach-ids-' + String(nodeId).slice(0, 8) + '.json');
    fs.writeFileSync(file, JSON.stringify({ ids: item }), 'utf8');
    return file;
  }

  ipcMain.handle('reach-teacher:overview', async () => {
    try {
      const [cRes, pRes, uRes] = await Promise.all([
        execCli('courses', []),
        execCli('projects', []),
        bridgeApi('/api/teacher/messages/unread-count')
      ]);
      const courses = parseCourses(cRes.stdout);
      await Promise.all(courses.map(async c => {
        const t = await execCli('tree', [c.id]);
        if (!c.name) c.name = courseTitleOf(t.stdout) || ('课程 ' + c.id.slice(0, 6));
      }));

      let project = { id: '', name: '', count: 0 };
      const firstRow = cleanText(pRes.stdout).split('\n').find(l => l.includes('\t'));
      if (firstRow) {
        const p = firstRow.split('\t');
        project = { id: (p[0] || '').trim(), name: (p[1] || '').trim(), count: 0 };
        if (project.id) {
          const s = await execCli('students', [project.id]);
          const m = /共\s*(\d+)\s*人/.exec(cleanText(s.stdout));
          if (m) project.count = parseInt(m[1], 10);
        }
      }

      let unread = null;
      const d = uRes && uRes.ok ? uRes.data : null;
      if (d && d.data && typeof d.data.count === 'number') unread = d.data.count;

      log('[teacher] 课程 ' + courses.length + ' 门 · 班级 ' + (project.name || '-') + ' ' + project.count + ' 人 · 未读 ' + unread);
      return { ok: true, project, unread, courses, at: Date.now() };
    } catch (e) {
      log('[teacher] overview 失败 ' + ((e && e.message) || e));
      return { ok: false, error: String((e && e.message) || e) };
    }
  });

  ipcMain.handle('reach-teacher:tree', async (_e, courseId) => {
    const r = await execCli('tree', [String(courseId || '')]);
    if (r.code !== 0) return { ok: false, error: cleanText(r.stderr).slice(0, 300) };
    return { ok: true, title: courseTitleOf(r.stdout), nodes: parseTree(r.stdout) };
  });

  ipcMain.handle('reach-teacher:node', async (_e, payload) => {
    const { courseId, nodeId, moduleType } = payload || {};
    if (!courseId || !nodeId) return { ok: false, error: '缺少课程或节点' };
    const type = String(moduleType || '');
    try {
      if (type === 'quiz') {
        const r = await execCli('qz', [courseId, nodeId]);
        const txt = cleanText(r.stdout);
        const qn = (txt.match(/^\s*Q[0-9]/gm) || []).length;
        return {
          ok: r.code === 0, kind: 'quiz', questions: qn || null,
          text: txt.slice(0, 4000),
          error: r.code === 0 ? '' : cleanText(r.stderr).slice(0, 300)
        };
      }
      if (type === 'reach-deck') {
        const file = await idsFileFor(courseId, nodeId);
        const r = await execCli('deck-doc', [file]);
        const txt = cleanText(r.stdout);
        // 平台对没生成过文档的课件只回 {materialized:false}
        if (/materialized=false/.test(txt)) {
          return { ok: true, kind: 'deck', materialized: false, pages: 0, narration: 0, audio: 0, text: txt, error: '' };
        }
        if (/结构异常/.test(txt)) {
          return { ok: false, kind: 'deck', error: txt.slice(0, 200), text: txt };
        }
        const pg = /pages=(\d+)/.exec(txt);
        const nm = /有讲稿=(\d+)/.exec(txt);
        const am = /有音频=(\d+)/.exec(txt);
        return {
          ok: r.code === 0, kind: 'deck',
          pages: pg ? +pg[1] : null,
          narration: nm ? +nm[1] : null,
          audio: am ? +am[1] : null,
          text: txt.slice(0, 4000),
          error: r.code === 0 ? '' : cleanText(r.stderr).slice(0, 300)
        };
      }
      if (type === 'spaced-review') {
        const r = await execCli('sr', [courseId, nodeId]);
        return {
          ok: r.code === 0, kind: 'sr',
          text: cleanText(r.stdout).slice(0, 2000),
          error: r.code === 0 ? '' : cleanText(r.stderr).slice(0, 300)
        };
      }
      return { ok: true, kind: 'other', text: '' };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  });

  ipcMain.handle('reach-teacher:publish', async (_e, payload) => {
    const { courseId, nodeId } = payload || {};
    if (!courseId || !nodeId) return { ok: false, error: '缺少课程或节点' };
    const r = await execCli('publish-node', [courseId, nodeId]);
    const txt = cleanText(r.stdout);
    log('[teacher] publish-node ' + (r.code === 0 ? 'ok' : 'fail ' + cleanText(r.stderr).slice(0, 120)));
    return { ok: r.code === 0, text: txt.slice(0, 500), error: r.code === 0 ? '' : cleanText(r.stderr).slice(0, 300) };
  });

  // ---------- 快捷键 ----------
  const hotkey = process.env.REACH_CONSOLE_HOTKEY || 'Control+Shift+R';
  const hotkeyDash = process.env.REACH_DASH_HOTKEY || 'Control+Shift+D';
  const hotkeyTeacher = process.env.REACH_TEACHER_HOTKEY || 'Control+Shift+T';
  let registered = false, registeredDash = false, registeredTeacher = false;
  try { registered = globalShortcut.register(hotkey, openConsole); } catch (e) { registered = false; }
  try { registeredDash = globalShortcut.register(hotkeyDash, openDashboard); } catch (e) { registeredDash = false; }
  try { registeredTeacher = globalShortcut.register(hotkeyTeacher, openTeacher); } catch (e) { registeredTeacher = false; }
  log(registered
    ? '[console] 快捷键已注册: ' + hotkey
    : '[console] 快捷键注册失败（可能被占用）: ' + hotkey);
  log(registeredDash
    ? '[dash] 快捷键已注册: ' + hotkeyDash
    : '[dash] 快捷键注册失败（可能被占用）: ' + hotkeyDash);
  log(registeredTeacher
    ? '[teacher] 快捷键已注册: ' + hotkeyTeacher
    : '[teacher] 快捷键注册失败（可能被占用）: ' + hotkeyTeacher);

  globalThis.__REACH_CONSOLE__ = { open: openConsole, openDash: openDashboard, openTeacher, hotkey, hotkeyDash, hotkeyTeacher, registered, registeredDash, registeredTeacher };

  // 调试：REACH_CONSOLE_AUTO=1 时启动后自动打开面板（用于自动验证，不给人用）
  if (process.env.REACH_CONSOLE_AUTO === '1') setTimeout(openConsole, 2500);
  // 调试：REACH_DASH_AUTO=1 时启动后自动打开控制台
  if (process.env.REACH_DASH_AUTO === '1') setTimeout(openDashboard, 5000);
  // 调试：REACH_TEACHER_AUTO=1 时启动后自动打开教学台
  if (process.env.REACH_TEACHER_AUTO === '1') setTimeout(openTeacher, 3000);

  // 调试：REACH_CONSOLE_SELFTEST=1 时自动跑一次 courses，验证「面板执行」这条路真能通
  if (process.env.REACH_CONSOLE_SELFTEST === '1') {
    setTimeout(async () => {
      const r = await execCli('courses', []);
      log('[console:selftest] code=' + r.code +
        ' out=' + (r.stdout || '').replace(/\s+/g, ' ').slice(0, 220) +
        ' err=' + (r.stderr || '').replace(/\s+/g, ' ').slice(0, 120));
    }, 6000);
  }

  return { open: openConsole };
}

async function boot() {
  try {
    log('reach-host 被加载, app.isReady=' + app.isReady());
    log('REACH_ROOT=' + REACH_ROOT + ' 存在=' + fs.existsSync(BRIDGE_JS));
    ensureDshHome();
    ensureMcpConfig();
    const bridgeChild = await ensureBridge();
    if (!app.isReady()) await app.whenReady();

    const hasCreds = !!(USER && PASS);
    log('凭证来源: ' + (hasCreds ? 'env(REACH_USER/REACH_PASS)' : '无，将等待人工登录'));

    const win = new BrowserWindow({
      width: 1100,
      height: 820,
      show: !hasCreds,          // 有凭证先隐藏，登录完成再决定；无凭证直接给用户看
      icon: ICON,
      webPreferences: {
        partition: PARTITION,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false
      }
    });

    const sess = win.webContents.session;
    await win.loadURL(TARGET).catch(e => log('load-err ' + e.message));
    await sleep(4000);

    let logged = await hasTeacherSession(sess);
    log('初始登录态: ' + (logged ? '已登录' : '未登录') + ' url=' + win.webContents.getURL());

    if (!logged) {
      if (!hasCreds) {
        log('等待人工登录…（窗口已显示）');
        win.show();
      } else {
        log('开始自动登录');
        for (let i = 0; i < 8 && !logged; i++) {
          const r = await win.webContents.executeJavaScript(loginScript(USER, PASS)).catch(e => 'exec-err:' + e.message);
          log('  第' + (i + 1) + '次填充: ' + r);
          await sleep(2500);
          logged = await hasTeacherSession(sess);
          if (logged) break;
          // 若被弹回登录页，重新加载一次再试
          const url = win.webContents.getURL();
          if (!url.includes('/teacher')) await win.loadURL(TARGET).catch(() => {});
          await sleep(1500);
        }
      }
    }

    logged = logged || await hasTeacherSession(sess);
    if (!logged) {
      log('登录未完成，仍连桥（桥会连上，但 api 会返回未登录）');
    }
    log('最终登录态: ' + (logged ? '已登录' : '未登录'));

    // 确保停在教师台
    const url = win.webContents.getURL();
    if (!url.includes('teacher.reachacademy.cn/teacher')) {
      await win.loadURL(TARGET).catch(() => {});
      await sleep(3000);
    }
    log('宿主 url=' + win.webContents.getURL());

    // 2.2 品牌：把 DSH 主窗口标题改成自己的（不碰 main.js，只从外部抢）
    const APP_NAME = '无垠学堂';
    const retitle = () => {
      const others = BrowserWindow.getAllWindows().filter(w => {
        if (w === win || w.isDestroyed()) return false;
        // 面板/控制台是独立工具窗口，别跟着改成产品名
        try {
          if (/reach-console[\\/]/.test(w.webContents.getURL())) return false;
        } catch (e) {}
        return true;
      });
      for (const w of others) {
        try {
          if (w.getTitle() !== APP_NAME) w.setTitle(APP_NAME);
          try { w.setIcon(ICON); } catch (x) {}
          // 拦掉页面 <title> 回写，否则会被 DSH 自己的 title 覆盖
          if (!w.__reachRetitled) {
            w.__reachRetitled = true;
            w.on('page-title-updated', (e) => { e.preventDefault(); try { w.setTitle(APP_NAME); } catch (x) {} });
          }
        } catch (e) {}
      }
      return others.length;
    };
    log('可改名窗口数: ' + retitle());
    const titleTimer = setInterval(retitle, 2000);
    setTimeout(() => clearInterval(titleTimer), 90000);

    let reauthing = false;
    const onAuthLost = async () => {
      if (reauthing) return;
      reauthing = true;
      log('[auth] 检测到登录失效，开始重登');
      try { win.show(); } catch (e) {}
      await win.loadURL(TARGET).catch(() => {});
      await sleep(2500);
      if (hasCreds) {
        for (let i = 0; i < 6; i++) {
          const r = await win.webContents.executeJavaScript(loginScript(USER, PASS)).catch(e => 'exec-err:' + e.message);
          log('  重登第' + (i + 1) + '次: ' + r);
          await sleep(2500);
          if (await hasTeacherSession(win.webContents.session)) break;
          if (!win.webContents.getURL().includes('/teacher')) await win.loadURL(TARGET).catch(() => {});
          await sleep(1200);
        }
      }
      const ok = await hasTeacherSession(win.webContents.session);
      log('[auth] 重登结果: ' + (ok ? '成功' : '失败，需人工接管'));
      if (ok) { await win.loadURL(TARGET).catch(() => {}); try { win.hide(); } catch (e) {} }
      reauthing = false;
    };

    const host = attachReachPlugin({ win, log, onAuthLost });
    host.connect();
    log('plugin attached, show=' + win.isVisible());

    // 平台命令面板：快捷键 Ctrl+Shift+R 呼出，执行走同一份 platform-client.js
    try { setupConsole({ win, log }); } catch (e) { log('[console] 初始化失败: ' + (e && e.message || e)); }

    // 调试用：模拟登录过期，验证 3.7 的失效检测链路
    if (process.env.REACH_DEBUG_EXPIRE === '1') {
      setTimeout(async () => {
        try {
          log('[debug] 清除 teacher cookie 模拟过期');
          const c = await win.webContents.session.cookies.get({ url: 'https://teacher.reachacademy.cn' });
          for (const x of c) await win.webContents.session.cookies.remove('https://teacher.reachacademy.cn', x.name).catch(() => {});
          log('[debug] 剩余 cookie: ' + (await win.webContents.session.cookies.get({ url: 'https://teacher.reachacademy.cn' })).map(x => x.name).join(',') || '(空)');
          const r = await host.api({ path: '/api/teacher/messages/unread-count', method: 'GET' });
          log('[debug] 调试 api 返回 status=' + r.status);
        } catch (e) {
          log('[debug] 异常: ' + (e && e.message || e));
        }
      }, 15000);
    }

    // 自更新：延迟检查 version.json，有新版本时提示并就地安装
    try { require('./reach-update.cjs').startUpdateCheck({ log, win }); }
    catch (e) { log('[update] 初始化失败: ' + (e && e.message || e)); }

    app.on('will-quit', () => {
      try { host.close(); } catch (e) {}
      try { if (bridgeChild && !bridgeChild.killed) bridgeChild.kill(); } catch (e) {}
      log('宿主退出，桥已带走');
    });
    globalThis.__REACH_HOST__ = { win, host };
  } catch (e) {
    log('boot 失败: ' + (e && e.stack || e));
  }
}

boot();

