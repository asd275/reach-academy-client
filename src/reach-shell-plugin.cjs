/**
 * reach 壳内插件（替代 Chrome 扩展）
 *
 * 作用：在 Electron 主进程里扮演 extension/background.js 的角色，
 *      连本机桥 ws://127.0.0.1:8787/ws，把指令翻译成"页面内执行"。
 *
 * 已实现指令：ping / tabs / api / download / dom
 *   这 4 条覆盖了 mcp/server.js 全部 13 个工具的桥依赖。
 * 其余指令（upload / stream / storage / postFile / hook / nav / open / close ...）
 *   按需参照 extension/background.js 补齐。
 *
 * 用法：
 *   const { attachReachPlugin } = require('./reach-shell-plugin');
 *   const host = attachReachPlugin({ win, log: console.log });
 *   host.connect();
 *   // 退出前 host.close()
 */
const fs = require('fs');
const path = require('path');

function mkExec(win) {
  // 把一段 async 函数体连同参数一起注入页面主世界执行
  return async function exec(fnBody, argsObj) {
    const A = JSON.stringify(argsObj || {});
    const code = `(async () => { const A = ${A}; ${fnBody} })()`;
    const raw = await win.webContents.executeJavaScript(code, true);
    return typeof raw === 'string' ? raw : JSON.stringify(raw);
  };
}

function attachReachPlugin({ win, bridgeUrl = 'ws://127.0.0.1:8787/ws', log = () => {}, onAuthLost = null }) {
  let ws = null;
  const exec = mkExec(win);

  /* ---------- 页面内 fetch，等价扩展的 api 指令 ---------- */
  async function pageApi(p) {
    const r = await exec(`
      try {
        const r = await fetch(A.path, {
          method: (A.method || 'GET').toUpperCase(),
          credentials: 'include',
          headers: Object.assign({ 'Content-Type': 'application/json' }, A.headers || {}),
          body: (A.method || 'GET').toUpperCase() === 'GET' || (A.method || 'GET').toUpperCase() === 'HEAD'
            ? undefined
            : (A.body === null || A.body === undefined ? undefined : A.body)
        });
        const t = await r.text();
        let d = t; try { d = JSON.parse(t); } catch (e) {}
        return JSON.stringify({ ok: true, status: r.status, data: d, length: t.length });
      } catch (e) {
        return JSON.stringify({ ok: false, error: String(e && e.message) });
      }
    `, {
      path: p.path,
      method: p.method || 'GET',
      body: p.body === undefined || p.body === null
        ? null
        : (typeof p.body === 'string' ? p.body : JSON.stringify(p.body)),
      headers: p.headers || {}
    });
    const out = JSON.parse(r);
    if (!out.ok) throw new Error(out.error);
    if (out.status === 401 || out.status === 403) {
      log('[auth] api 返回 ' + out.status + ' → 判定登录失效: ' + (p.path || ''));
      try { if (typeof onAuthLost === 'function') onAuthLost(out); } catch (e) {}
    }
    return out;
  }

  /* ---------- 大响应流式落盘，等价扩展的 download 指令 ---------- */
  async function pageDownload(p) {
    if (!p.sink) throw new Error('download 需要 sink（落盘绝对路径）');
    const r = await exec(`
      try {
        const ac = new AbortController();
        const timer = setTimeout(() => ac.abort(), A.maxMs || 120000);
        const sink = 'http://127.0.0.1:8787/sink?path=' + encodeURIComponent(A.sink);
        let written = 0, seq = 0, status = 0, partial = false;
        const post = async (txt, trunc) => {
          const rr = await fetch(sink + '&truncate=' + (trunc ? 1 : 0), {
            method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: txt
          });
          if (!rr.ok) throw new Error('落盘失败 HTTP ' + rr.status);
          const j = await rr.json();
          written = j.bytes; seq++;
        };
        const res = await fetch(A.path, {
          method: (A.method || 'GET').toUpperCase(),
          credentials: 'include',
          signal: ac.signal,
          headers: Object.assign({ 'Content-Type': 'application/json' }, A.headers || {}),
          body: A.body === null ? undefined : A.body
        });
        status = res.status;
        const reader = res.body.getReader();
        const dec = new TextDecoder('utf-8');
        let buf = '';
        while (true) {
          const rr = await reader.read();
          if (rr.done) break;
          buf += dec.decode(rr.value, { stream: true });
          while (buf.length >= (A.chunkChars || 40000)) {
            const cut = buf.slice(0, A.chunkChars || 40000);
            buf = buf.slice(A.chunkChars || 40000);
            await post(cut, seq === 0);
          }
          if (written >= (A.maxBytes || 20000000)) { partial = true; try { await reader.cancel(); } catch (e) {} break; }
        }
        buf += dec.decode();
        if (buf.length || seq === 0) await post(buf, seq === 0);
        clearTimeout(timer);
        return JSON.stringify({ ok: true, status, bytes: written, chunks: seq, partial });
      } catch (e) {
        return JSON.stringify({ ok: false, error: String(e && e.message) });
      }
    `, {
      path: p.path, method: p.method || 'GET', body: p.body === null || p.body === undefined ? null : p.body,
      headers: p.headers || {}, sink: p.sink,
      maxMs: p.maxMs || 120000, maxBytes: p.maxBytes || 20000000, chunkChars: p.chunkChars || 40000
    });
    const out = JSON.parse(r);
    if (!out.ok) throw new Error(out.error);
    return out;
  }

  /* ---------- 读页面文本 / HTML，等价扩展的 dom 指令 ---------- */
  async function pageDom(p) {
    if (p.url) {
      const cur = win.webContents.getURL();
      if (cur !== p.url) {
        await win.loadURL(p.url);
        await new Promise(r => setTimeout(r, 2500));
      }
    }
    const r = await exec(`
      try {
        const kind = A.kind || 'text';
        const max = A.maxChars || 20000;
        const v = kind === 'html'
          ? (document.documentElement ? document.documentElement.innerHTML : '')
          : (document.body ? (document.body.innerText || document.body.textContent || '') : '');
        return JSON.stringify({ ok: true, url: location.href, value: v.slice(0, max), length: v.length });
      } catch (e) {
        return JSON.stringify({ ok: false, error: String(e && e.message) });
      }
    `, { kind: p.kind || 'text', maxChars: p.maxChars || 20000 });
    const out = JSON.parse(r);
    if (!out.ok) throw new Error(out.error);
    return out;
  }

  /* ---------- 上传二进制（multipart 原样转发），等价扩展的 upload 指令 ----------
   * platform-client 传的是已经拼好的完整 body（含 multipart boundary 或裸二进制），
   * 这里只负责在页面里还原成 Blob 并发出去；Content-Type 必须原样带上，
   * 否则服务端解析不了 multipart。
   */
  async function pageUpload(p) {
    if (!p.bodyBase64) throw new Error('upload 需要 bodyBase64');
    const r = await exec(`
      try {
        const bin = atob(A.b64);
        const n = bin.length;
        const u8 = new Uint8Array(n);
        for (let i = 0; i < n; i++) u8[i] = bin.charCodeAt(i);
        const blob = new Blob([u8], { type: A.ct || 'application/octet-stream' });
        const hdrs = Object.assign({}, A.hdrs || {});
        // multipart 的 boundary 必须显式给到 Content-Type，否则服务端拆不出 FormData
        if (A.ct) hdrs['Content-Type'] = A.ct;
        const r = await fetch(A.path, {
          method: (A.method || 'POST').toUpperCase(),
          credentials: 'include',
          headers: hdrs,
          body: blob
        });
        const t = await r.text();
        let d = t; try { d = JSON.parse(t); } catch (e) {}
        return JSON.stringify({ ok: true, status: r.status, data: d, length: t.length });
      } catch (e) {
        return JSON.stringify({ ok: false, error: String(e && e.message) });
      }
    `, {
      path: p.path,
      method: p.method || 'POST',
      ct: p.contentType || 'application/octet-stream',
      hdrs: p.headers || {},
      b64: p.bodyBase64
    });
    const out = JSON.parse(r);
    if (!out.ok) throw new Error(out.error);
    if (out.status === 401 || out.status === 403) {
      log('[auth] upload 返回 ' + out.status + ' → 判定登录失效: ' + (p.path || ''));
      try { if (typeof onAuthLost === 'function') onAuthLost(out); } catch (e) {}
    }
    return out;
  }

  /* ---------- 指令分发 ---------- */
  async function handle(method, p) {
    if (method === 'ping') return { pong: Date.now(), url: win.webContents.getURL() };
    if (method === 'tabs') return [{ id: win.id, url: win.webContents.getURL(), title: 'reach' }];
    if (method === 'api') return await pageApi(p);
    if (method === 'download') return await pageDownload(p);
    if (method === 'upload') return await pageUpload(p);
    if (method === 'dom') return await pageDom(p);
    throw new Error('壳插件尚未实现指令: ' + method);
  }

  /* ---------- WS 连接 ---------- */
  function connect(attempt = 0) {
    if (typeof WebSocket !== 'function') {
      log('致命：当前 Electron 版本无 WebSocket 全局');
      return;
    }
    try { ws = new WebSocket(bridgeUrl); }
    catch (e) { log('WS 构造失败 ' + e.message); setTimeout(() => connect(attempt + 1), 2000); return; }

    ws.onopen = () => log('已连上桥 ' + bridgeUrl);
    ws.onerror = () => log('WS 错误（桥是否在跑？）');
    ws.onclose = () => {
      log('WS 断开，2s 后重连');
      setTimeout(() => connect(attempt + 1), 2000);
    };
    ws.onmessage = async ev => {
      let m; try { m = JSON.parse(ev.data); } catch (e) { return; }
      try {
        const result = await handle(m.method, m.params || {});
        ws.send(JSON.stringify({ id: m.id, ok: true, result }));
      } catch (e) {
        ws.send(JSON.stringify({ id: m.id, ok: false, error: String((e && e.message) || e) }));
      }
    };
  }

  function close() {
    try { if (ws) ws.close(); } catch (e) {}
    ws = null;
  }

  return { connect, close, api: pageApi, ping: () => handle('ping') };
}

module.exports = { attachReachPlugin };
