// 无垠学堂 AI 桥 · 本机服务
// 作用：给 Chrome 插件和外部 AI（豆包 / Codex）牵一根线。
// 插件连 ws://127.0.0.1:8787/ws，外部调 http://127.0.0.1:8787/tool/<名字>
//
// 多宿主（2026-12-12）：同一台机器上可能同时连着客户端内的教师端窗口，以及
// 用户浏览器里的旧扩展、别的标签页。旧版只有一个 conn 槽，后连的会把先连的顶掉，
// 结果 CLI 报「没有打开的无垠学堂教师端标签页」而 health 又显示已连接。
// 现在保留全部连接，call() 按宿主 URL 挑：优先 teacher.reachacademy.cn。
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const pathMod = require('path');

const PORT = Number(process.env.PORT) || 8787;
const HOST = '127.0.0.1';
const TEACHER = 'teacher.reachacademy.cn';

const conns = new Set();   // 全部插件连接
const pending = new Map(); // id -> { resolve, reject, timer, conn }
let seq = 0;
let connSeq = 0;

function log(...a) { console.log(new Date().toLocaleTimeString(), ...a); }

function json(res, obj, code = 200) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Access-Control-Allow-Origin': '*'
  });
  res.end(body);
}

/* ---------- WebSocket 服务端（手写，零依赖） ---------- */
function wsAccept(key) {
  return crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
}
function wsSend(c, o) {
  if (!c || !c.socket || c.socket.destroyed) return false;
  const data = Buffer.from(JSON.stringify(o));
  const len = data.length;
  let hdr;
  if (len < 126) { hdr = Buffer.from([0x81, len]); }
  else if (len < 65536) { hdr = Buffer.alloc(4); hdr[0] = 0x81; hdr[1] = 126; hdr.writeUInt16BE(len, 2); }
  else { hdr = Buffer.alloc(10); hdr[0] = 0x81; hdr[1] = 127; hdr.writeBigUInt64BE(BigInt(len), 2); }
  try { c.socket.write(Buffer.concat([hdr, data])); return true; } catch (e) { log('写回失败', e.message); return false; }
}
function wsDrain(c) {
  for (;;) {
    const b = c.buf;
    if (b.length < 2) return;
    const op = b[0] & 0x0f;
    const masked = (b[1] & 0x80) !== 0;
    let len = b[1] & 0x7f, off = 2;
    if (len === 126) { if (b.length < 4) return; len = b.readUInt16BE(2); off = 4; }
    else if (len === 127) { if (b.length < 10) return; len = Number(b.readBigUInt64BE(2)); off = 10; }
    const mlen = masked ? 4 : 0;
    if (b.length < off + mlen + len) return;
    let payload = b.slice(off + mlen, off + mlen + len);
    if (masked) { const m = b.slice(off, off + 4); payload = Buffer.from(payload.map((v, i) => v ^ m[i % 4])); }
    c.buf = b.slice(off + mlen + len);
    if (op === 8) { try { c.socket.end(); } catch (e) { } dropConn(c); return; }
    if (op === 1) {
      let msg; try { msg = JSON.parse(payload.toString('utf8')); } catch (e) { continue; }
      const p = pending.get(msg.id);
      if (p) {
        pending.delete(msg.id);
        clearTimeout(p.timer);
        msg.ok ? p.resolve(msg.result) : p.reject(new Error(msg.error || '插件返回错误'));
      }
    }
  }
}

/* ---------- 连接管理 ---------- */
function dropConn(c) {
  if (!conns.delete(c)) return;
  c.dead = true;
  log('插件断开 ' + (c.url || ('#' + c.id)));
}

/** 问宿主当前页面 URL。用 tabs 而不是 ping，ping 会装网络记录器，有副作用。 */
function probeHost(c) {
  const id = ++seq;
  const timer = setTimeout(() => { pending.delete(id); }, 2500);
  pending.set(id, {
    resolve: r => {
      const tabs = Array.isArray(r) ? r : [];
      const t = tabs.find(x => String(x.url || '').includes(TEACHER)) || tabs[0];
      c.url = t && t.url || '';
      c.title = t && t.title || '';
      log('插件已连接 ' + (c.url || '(无 url)'));
    },
    reject: () => { },
    timer
  });
  wsSend(c, { id, method: 'tabs' });
}

/** 选宿主：优先教师端，其次唯一连接，最后第一个。 */
function pickHost() {
  if (conns.size === 0) return null;
  const live = [...conns].filter(c => !c.dead);
  if (live.length === 0) return null;
  const teacher = live.find(c => String(c.url || '').includes(TEACHER));
  if (teacher) return teacher;
  if (live.length === 1) {
    const only = live[0];
    // 单连接且还没探到 url：等探针结果最多一轮
    if (!only.url) return only;
    return only;
  }
  // 多个都不像教师端：选第一个非空 url 的，并提示
  const any = live.find(c => c.url) || live[0];
  log('多个宿主且都不是教师端，暂用 ' + (any.url || ('#' + any.id)));
  return any;
}

/* ---------- 调用插件 ---------- */
function call(method, params = {}, timeout = 60000) {
  const host = (params && params.__host) || pickHost();
  if (!host) return Promise.reject(new Error('插件未连接：先在 Chrome 里打开扩展并确认状态为已连接'));
  const id = ++seq;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      const hint = host.url ? '（当前宿主 ' + host.url + '）' : '';
      reject(new Error('等待插件超时：' + method + hint));
    }, timeout);
    pending.set(id, { resolve, reject, timer });
    wsSend(host, { id, method, params });
  });
}

/* ---------- HTTP 入口 ---------- */
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  if (req.method === 'OPTIONS') {
    res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-type' });
    return res.end();
  }
  if (u.pathname === '/health') {
    const hosts = [...conns].filter(c => !c.dead).map(c => ({ id: c.id, url: c.url || '', title: c.title || '' }));
    return json(res, { ok: true, connected: hosts.length > 0, hosts, pending: pending.size });
  }
  // 取本地文件给页面用：GET /sink?path=<绝对路径>
  if (u.pathname === '/sink' && req.method === 'GET') {
    const target = u.searchParams.get('path');
    if (!target) return json(res, { ok: false, error: '缺少 path' }, 400);
    return fs.readFile(target, (err, buf) => {
      if (err) return json(res, { ok: false, error: String(err.message) }, 404);
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': buf.length,
        'Access-Control-Allow-Origin': '*'
      });
      res.end(buf);
    });
  }
  // 落盘入口：插件把大响应一段段 POST 进来，绕开插件消息体积上限
  // POST /sink?path=<绝对路径>&truncate=1
  if (u.pathname === '/sink' && req.method === 'POST') {
    const target = u.searchParams.get('path');
    if (!target) return json(res, { ok: false, error: '缺少 path' }, 400);
    const trunc = u.searchParams.get('truncate') === '1';
    const chunks = [];
    req.on('data', d => chunks.push(d));
    req.on('end', () => {
      try {
        const buf = Buffer.concat(chunks);
        fs.mkdirSync(pathMod.dirname(target), { recursive: true });
        if (trunc) fs.writeFileSync(target, buf); else fs.appendFileSync(target, buf);
        json(res, { ok: true, bytes: fs.statSync(target).size });
      } catch (e) {
        json(res, { ok: false, error: String(e.message || e) }, 500);
      }
    });
    return;
  }
  if (u.pathname.startsWith('/tool/') && req.method === 'POST') {
    let body = '';
    req.on('data', d => body += d);
    req.on('end', async () => {
      let p = {};
      try { p = body ? JSON.parse(body) : {}; } catch (e) { return json(res, { ok: false, error: '参数不是合法 JSON' }, 400); }
      const name = u.pathname.slice(6);
      try {
        const r = await call(name, p, p.timeout || 60000);
        json(res, { ok: true, result: r });
      } catch (e) {
        json(res, { ok: false, error: String(e.message || e) }, 502);
      }
    });
    return;
  }
  json(res, { ok: false, error: '未知入口' }, 404);
});

server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  if (!key) { socket.destroy(); return; }
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\n' +
    'Connection: Upgrade\r\n' +
    'Sec-WebSocket-Accept: ' + wsAccept(key) + '\r\n\r\n'
  );
  const c = { id: ++connSeq, socket, buf: Buffer.alloc(0), url: '', title: '', dead: false };
  conns.add(c);
  socket.on('data', d => { c.buf = Buffer.concat([c.buf, d]); wsDrain(c); });
  socket.on('close', () => dropConn(c));
  socket.on('error', () => { try { socket.destroy(); } catch (e) { } dropConn(c); });
  probeHost(c);
});

server.listen(PORT, HOST, () => {
  console.log('无垠学堂 AI 桥已启动  http://' + HOST + ':' + PORT);
  console.log('健康检查: GET /health    调用工具: POST /tool/<名字>');
});
