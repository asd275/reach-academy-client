/**
 * reach 壳内插件（替代 Chrome 扩展）
 *
 * 作用：在 Electron 主进程里扮演 extension/background.js 的角色，
 *      连本机桥 ws://127.0.0.1:8787/ws，把指令翻译成"页面内执行"。
 *
 * 已实现指令，对齐 extension/background.js 全集：
 *   ping / tabs / api / download / upload / stream / storage / postFile
 *   dom / hook / hookLog / hookClear / nav / open / autoTab / close
 *   net / netAll / netClear / selfReload
 *
 * 与扩展的语义差异（客户端只有一个常驻的教师端窗口，没有标签页模型）：
 *   - tabs 恒返回 1 项；p.tabId 一律忽略
 *   - open / autoTab / nav 复用同一窗口，只换 URL，不新开窗口
 *   - close 不真的销毁窗口（那会断开整条链路），返回 closed:false + reason
 *   - selfReload 重载整个客户端进程（app.relaunch + app.exit）
 *   - net 用 session.webRequest 采集，规则与扩展一致（/api 全记，其它写请求记，静态资源要开 netAll）
 *
 * 用法：
 *   const { attachReachPlugin } = require('./reach-shell-plugin');
 *   const host = attachReachPlugin({ win, log: console.log });
 *   host.connect();
 *   // 退出前 host.close()
 */
const fs = require('fs');
const path = require('path');

const HOST = 'https://teacher.reachacademy.cn';
const NET_CAP = 400;
const WANT_HDRS = new Set(['next-action', 'content-type', 'x-requested-with', 'rsc', 'next-router-state-tree']);

function mkExec(win) {
  // 把一段 async 函数体连同参数一起注入页面主世界执行
  return async function exec(fnBody, argsObj) {
    const A = JSON.stringify(argsObj || {});
    const code = '(async () => { const A = ' + A + '; ' + fnBody + ' })()';
    const raw = await win.webContents.executeJavaScript(code, true);
    return typeof raw === 'string' ? raw : JSON.stringify(raw);
  };
}

/* ---------- 请求体解码（Electron webRequest 的 uploadData → 字符串） ---------- */
function decodeUploadData(ud) {
  if (!ud) return null;
  try {
    if (ud.formData) return { formData: ud.formData };
    if (Array.isArray(ud)) {
      const bufs = [];
      const files = [];
      ud.forEach(x => {
        if (x && x.bytes) {
          const ab = x.bytes;
          bufs.push(Buffer.isBuffer(ab) ? ab : Buffer.from(ab));
        } else if (x && x.file) {
          files.push(x.file);
        }
      });
      if (files.length) return { files: files.filter(f => f && !String(f).startsWith('blob:')) };
      return Buffer.concat(bufs).toString('utf8');
    }
    return { keys: Object.keys(ud) };
  } catch (e) {
    return { decodeError: String(e && e.message || e) };
  }
}

function attachReachPlugin({ win, bridgeUrl = 'ws://127.0.0.1:8787/ws', log = () => {}, onAuthLost = null }) {
  let ws = null;
  const exec = mkExec(win);

  /* ---------- 网络记录簿（等价扩展的 chrome.webRequest 监听） ---------- */
  const netLog = [];
  let netAllOn = false;
  let netHooked = false;
  const byRid = new Map();

  function saveNet(item) {
    const old = item.rid ? byRid.get(item.rid) : null;
    if (old) {
      Object.assign(old, item);
      return old;
    }
    netLog.push(item);
    if (item.rid) byRid.set(item.rid, item);
    if (netLog.length > NET_CAP) {
      const drop = netLog.splice(0, netLog.length - NET_CAP);
      drop.forEach(x => { if (x.rid) byRid.delete(x.rid); });
    }
    return item;
  }

  function installNetRecorder() {
    if (netHooked) return;
    netHooked = true;
    try {
      const sess = win.webContents.session;
      const filter = { urls: [HOST + '/*'] };
      sess.webRequest.onBeforeRequest(filter, (d, cb) => {
        try {
          const isApi = /^https:\/\/teacher\.reachacademy\.cn\/api\//.test(d.url);
          const isWrite = d.method !== 'GET';
          if (isApi || isWrite) {
            saveNet({ rid: d.requestId, t: Date.now(), method: d.method, url: d.url, headers: {}, body: decodeUploadData(d.uploadData) });
          } else if (netAllOn && d.resourceType !== 'image' && d.resourceType !== 'font') {
            saveNet({ rid: d.requestId, t: Date.now(), method: d.method, url: d.url, headers: {}, body: decodeUploadData(d.uploadData) });
          }
        } catch (e) { log('[net] 记录失败 ' + (e && e.message)); }
        cb({});
      });
      sess.webRequest.onBeforeSendHeaders(filter, (d, cb) => {
        try {
          const hdrs = {};
          (d.requestHeaders || []).forEach(h => {
            const k = String(h.name || '').toLowerCase();
            if (WANT_HDRS.has(k)) hdrs[k] = h.value;
          });
          const it = byRid.get(d.requestId);
          if (it) it.headers = hdrs;
        } catch (e) {}
        cb({ requestHeaders: d.requestHeaders });
      });
      log('[net] 监听已挂上 ' + HOST);
    } catch (e) {
      log('[net] 挂监听失败 ' + (e && e.message));
    }
  }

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

  /* ---------- 流式读取：读到上限主动断开，等价扩展的 stream 指令 ---------- */
  async function pageStream(p) {
    const r = await exec(`
      try {
        const ac = new AbortController();
        const timer = setTimeout(() => ac.abort(), A.maxMs);
        const res = await fetch(A.path, {
          method: (A.method || 'GET').toUpperCase(),
          credentials: 'include',
          signal: ac.signal,
          headers: Object.assign({ 'Content-Type': 'application/json' }, A.headers || {}),
          body: A.body === null ? undefined : A.body
        });
        const ctype = res.headers.get('content-type') || '';
        if (!res.body) {
          const t = await res.text();
          clearTimeout(timer);
          return JSON.stringify({ ok: true, status: res.status, contentType: ctype, text: t.slice(0, A.maxChars), partial: t.length > A.maxChars });
        }
        const reader = res.body.getReader();
        const dec = new TextDecoder('utf-8');
        let text = '', done = false, chunks = 0;
        while (!done) {
          const rr = await reader.read();
          if (rr.done) { done = true; break; }
          text += dec.decode(rr.value, { stream: true });
          chunks++;
          if (text.length >= A.maxChars) { try { await reader.cancel(); } catch (e) {} break; }
        }
        clearTimeout(timer);
        return JSON.stringify({ ok: true, status: res.status, contentType: ctype, text: text.slice(0, A.maxChars), partial: !done, chunks });
      } catch (e) {
        return JSON.stringify({ ok: false, error: String(e && e.message) });
      }
    `, {
      path: p.path, method: p.method || 'GET',
      body: p.body === null || p.body === undefined ? null : (typeof p.body === 'string' ? p.body : JSON.stringify(p.body)),
      headers: p.headers || {}, maxMs: p.maxMs || 8000, maxChars: p.maxChars || 400000
    });
    const out = JSON.parse(r);
    if (!out.ok) throw new Error(out.error);
    return out;
  }

  /* ---------- 读页面本地存储，等价扩展的 storage 指令 ---------- */
  async function pageStorage(p) {
    const r = await exec(`
      try {
        const kind = A.kind || 'keys';
        if (kind === 'keys') return JSON.stringify({ ok: true, value: { local: Object.keys(localStorage), session: Object.keys(sessionStorage) } });
        const dump = st => {
          const o = {};
          for (let i = 0; i < st.length; i++) {
            const k = st.key(i);
            let v = st.getItem(k) || '';
            o[k] = v.length > A.max ? v.slice(0, A.max) + '…（共 ' + v.length + ' 字）' : v;
          }
          return o;
        };
        if (kind === 'local') return JSON.stringify({ ok: true, value: dump(localStorage) });
        if (kind === 'session') return JSON.stringify({ ok: true, value: dump(sessionStorage) });
        if (kind === 'get') return JSON.stringify({ ok: true, value: localStorage.getItem(A.key) ?? sessionStorage.getItem(A.key) });
        if (kind === 'idb') {
          const dbs = (indexedDB && indexedDB.databases) ? await indexedDB.databases() : [];
          return JSON.stringify({ ok: true, value: dbs });
        }
        return JSON.stringify({ ok: false, error: '未知存储操作: ' + kind });
      } catch (e) {
        return JSON.stringify({ ok: false, error: String(e && e.message) });
      }
    `, { kind: p.kind || 'keys', key: p.key || '', max: p.max || 40000 });
    const out = JSON.parse(r);
    if (!out.ok) throw new Error(out.error);
    return out.value;
  }

  /* ---------- 大请求体直发：页面从桥取本地文件，再原样 POST 给站点，等价扩展的 postFile ---------- */
  async function pagePostFile(p) {
    if (!p.file) throw new Error('postFile 需要 file（本地绝对路径）');
    const r = await exec(`
      try {
        const ac = new AbortController();
        const timer = setTimeout(() => ac.abort(), A.maxMs);
        const fr = await fetch('http://127.0.0.1:8787/sink?path=' + encodeURIComponent(A.file), { cache: 'no-store' });
        if (!fr.ok) throw new Error('读本地文件失败 HTTP ' + fr.status);
        const body = await fr.text();
        const res = await fetch(A.path, {
          method: (A.method || 'POST').toUpperCase(),
          credentials: 'include',
          signal: ac.signal,
          headers: Object.assign({ 'Content-Type': 'application/json' }, A.headers || {}),
          body
        });
        const text = await res.text();
        let snippet = text;
        try { snippet = JSON.stringify(JSON.parse(text)).slice(0, 1500); } catch (e) { snippet = text.slice(0, 1500); }
        clearTimeout(timer);
        return JSON.stringify({ ok: true, status: res.status, snippet, length: text.length, sentBytes: body.length });
      } catch (e) {
        return JSON.stringify({ ok: false, error: String(e && e.message) });
      }
    `, {
      path: p.path, file: p.file, method: p.method || 'POST',
      headers: p.headers || {}, maxMs: p.maxMs || 180000
    });
    const out = JSON.parse(r);
    if (!out.ok) throw new Error(out.error);
    return out;
  }

  /* ---------- 页面操作：text/texts/html/attr/count/click/clickText/fill/type ----------
   * 扩展里因为页面 CSP 禁 eval 才只能跑固定动作集；Electron 这里是原生注入，
   * 但保持同一套动作名，调用方不用区分。
   */
  async function pageDom(p) {
    if (p.url) await pageNav({ url: p.url });
    const r = await exec(`
      try {
        const a = { op: A.op || (A.kind === 'html' ? 'html' : A.kind === 'text' ? 'text' : 'textBlock'), selector: A.selector, value: A.value, index: A.index || 0, attr: A.attr, maxChars: A.maxChars || 200000 };
        const els = a.selector ? Array.from(document.querySelectorAll(a.selector)) : [document.body];
        const txt = e => (e.innerText || e.textContent || '').replace(/\\s+/g, ' ').trim();
        if (a.op === 'count') return JSON.stringify({ ok: true, value: els.length });
        if (a.op === 'texts') return JSON.stringify({ ok: true, value: els.slice(0, 300).map(txt) });
        if (a.op === 'pageText') {
          const v = document.body ? (document.body.innerText || document.body.textContent || '') : '';
          return JSON.stringify({ ok: true, url: location.href, value: v.slice(0, a.maxChars), length: v.length });
        }
        if (a.op === 'pageHtml') {
          const v = document.documentElement ? document.documentElement.innerHTML : '';
          return JSON.stringify({ ok: true, url: location.href, value: v.slice(0, a.maxChars), length: v.length });
        }
        const el = els[a.index];
        if (!el) return JSON.stringify({ ok: false, error: '找不到元素: ' + a.selector });
        if (a.op === 'text') return JSON.stringify({ ok: true, value: txt(el) });
        if (a.op === 'html') return JSON.stringify({ ok: true, value: el.innerHTML.slice(0, 200000) });
        if (a.op === 'attr') return JSON.stringify({ ok: true, value: el.getAttribute(a.attr) });
        if (a.op === 'clickText') {
          const hit = els.find(e => (e.innerText || e.textContent || '').trim() === a.value);
          if (!hit) return JSON.stringify({ ok: false, error: '没有文字等于「' + a.value + '」的元素，候选：' + els.slice(0, 25).map(txt).join(' / ') });
          hit.click();
          return JSON.stringify({ ok: true, value: 'clicked' });
        }
        if (a.op === 'click') { el.click(); return JSON.stringify({ ok: true, value: 'clicked' }); }
        if (a.op === 'fill') {
          const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
          Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, a.value);
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
          return JSON.stringify({ ok: true, value: el.value });
        }
        if (a.op === 'type') {
          const text = a.value == null ? '' : String(a.value);
          el.focus();
          if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
            const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
            Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, text);
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
            return JSON.stringify({ ok: true, value: el.value });
          }
          const sel = window.getSelection();
          const range = document.createRange();
          range.selectNodeContents(el);
          sel.removeAllRanges();
          sel.addRange(range);
          document.execCommand('delete', false, null);
          let done = false;
          try { done = document.execCommand('insertText', false, text); } catch (e) { done = false; }
          const got = (el.innerText || el.textContent || '').trim();
          if (!done || got.length < text.trim().length) {
            el.textContent = text;
            el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
          }
          sel.removeAllRanges();
          return JSON.stringify({ ok: true, value: (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 200) });
        }
        return JSON.stringify({ ok: false, error: '未知页面操作: ' + a.op });
      } catch (e) {
        return JSON.stringify({ ok: false, error: String(e && e.message) });
      }
    `, {
      op: p.op || '', selector: p.selector || '', value: p.value === undefined ? null : p.value,
      index: p.index || 0, attr: p.attr || '', kind: p.kind || '', maxChars: p.maxChars || 200000
    });
    const out = JSON.parse(r);
    if (!out.ok) throw new Error(out.error);
    return out;
  }

  /* ---------- hook：在主世界包一层 fetch / XHR，把写请求的 body 记下来 ---------- */
  async function pageHook(p) {
    const r = await exec(`
      try {
        if (window.__REACH_HOOK__) return JSON.stringify({ installed: true, existing: true, n: (window.__REACH_LOG__ || []).length });
        const cap = A.cap || 4000;
        const log = (window.__REACH_LOG__ = []);
        const push = r => { log.push(r); if (log.length > 300) log.shift(); };
        const cut = v => {
          try {
            if (v == null) return null;
            if (typeof v === 'string') return v.length > cap ? v.slice(0, cap) + '…' : v;
            if (v instanceof URLSearchParams) return v.toString().slice(0, cap);
            if (typeof FormData !== 'undefined' && v instanceof FormData) {
              const o = {}; v.forEach((x, k) => { o[k] = typeof x === 'string' ? x.slice(0, 200) : '[file]'; }); return o;
            }
            return JSON.stringify(v).slice(0, cap);
          } catch (e) { return '[unserializable]'; }
        };
        const of = window.fetch;
        window.fetch = function (input, init) {
          const url = typeof input === 'string' ? input : (input && input.url) || '';
          const method = ((init && init.method) || (input && input.method) || 'GET').toUpperCase();
          const body = init && init.body ? cut(init.body) : null;
          const t0 = Date.now();
          return of.apply(this, arguments).then(
            res => { push({ kind: 'fetch', url, method, body, status: res.status, ms: Date.now() - t0, t: Date.now() }); return res; },
            err => { push({ kind: 'fetch', url, method, body, error: String(err), t: Date.now() }); throw err; }
          );
        };
        const OX = window.XMLHttpRequest;
        function NX() {
          const x = new OX();
          let m = 'GET', u = '';
          const oo = x.open, os = x.send;
          x.open = function (mm, uu) { m = (mm || 'GET').toUpperCase(); u = uu; return oo.apply(x, arguments); };
          x.send = function (b) {
            const t0 = Date.now();
            x.addEventListener('loadend', () => push({ kind: 'xhr', url: u, method: m, body: b == null ? null : cut(b), status: x.status, ms: Date.now() - t0, t: Date.now() }));
            return os.apply(x, arguments);
          };
          return x;
        }
        NX.prototype = OX.prototype;
        window.XMLHttpRequest = NX;
        window.__REACH_HOOK__ = true;
        return JSON.stringify({ installed: true, existing: false });
      } catch (e) {
        return JSON.stringify({ ok: false, error: String(e && e.message) });
      }
    `, { cap: p.cap || 4000 });
    const out = JSON.parse(r);
    if (out.error) throw new Error(out.error);
    return out;
  }

  async function pageHookLog(p) {
    const r = await exec(`
      try {
        const log = window.__REACH_LOG__ || [];
        const onlyWrites = A.onlyWrites !== false;
        const pick = onlyWrites ? log.filter(r => r.method && r.method !== 'GET') : log;
        return JSON.stringify({ total: log.length, hooked: !!window.__REACH_HOOK__, list: pick.slice(-A.limit) });
      } catch (e) {
        return JSON.stringify({ ok: false, error: String(e && e.message) });
      }
    `, { limit: p.limit || 80, onlyWrites: p.onlyWrites !== false });
    const out = JSON.parse(r);
    if (out.error) throw new Error(out.error);
    return out;
  }

  async function pageHookClear() {
    const r = await exec(`
      try { window.__REACH_LOG__ = []; return JSON.stringify({ cleared: true }); }
      catch (e) { return JSON.stringify({ ok: false, error: String(e && e.message) }); }
    `, {});
    const out = JSON.parse(r);
    if (out.error) throw new Error(out.error);
    return out;
  }

  /* ---------- 导航：复用同一个窗口 ---------- */
  async function pageNav(p) {
    const url = p.url || (HOST + '/teacher');
    await win.loadURL(url).catch(e => { throw new Error('导航失败: ' + (e && e.message)); });
    await new Promise(r => setTimeout(r, p.wait || 2500));
    return { id: win.id, url: win.webContents.getURL() };
  }

  async function pageOpen(p) {
    const url = p.url || (HOST + '/teacher');
    const cur = win.webContents.getURL();
    if (cur !== url) {
      await win.loadURL(url).catch(e => { throw new Error('打开失败: ' + (e && e.message)); });
      await new Promise(r => setTimeout(r, 1200));
    }
    const silent = p.silent !== false;
    if (!silent) { try { win.show(); } catch (e) {} } else { try { win.hide(); } catch (e) {} }
    return { id: win.id, url: win.webContents.getURL(), silent, created: false };
  }

  /* ---------- 关闭：不销毁窗口，只隐藏（销毁会断掉整条桥链路） ---------- */
  async function pageClose() {
    return { closed: false, reason: '客户端只有一个常驻教师端窗口，关闭即断链；如需停止请退出客户端' };
  }

  /* ---------- 自重启：等价扩展的 selfReload ---------- */
  async function selfReload() {
    let app = null;
    try { app = require('electron').app; } catch (e) {}
    if (!app) return { reloading: false, reason: '不在 Electron 主进程' };
    setTimeout(() => { try { app.relaunch(); } catch (e) {} try { app.exit(0); } catch (e) {} }, 400);
    return { reloading: true };
  }

  /* ---------- 指令分发 ---------- */
  async function handle(method, p) {
    p = p || {};
    if (method === 'ping') {
      installNetRecorder();
      return { pong: Date.now(), url: win.webContents.getURL(), hooked: !!win, healthy: !win.isDestroyed() };
    }
    if (method === 'tabs') return [{ id: win.id, url: win.webContents.getURL(), title: 'reach' }];

    if (method === 'api') return await pageApi(p);
    if (method === 'download') return await pageDownload(p);
    if (method === 'upload') return await pageUpload(p);
    if (method === 'stream') return await pageStream(p);
    if (method === 'storage') return await pageStorage(p);
    if (method === 'postFile') return await pagePostFile(p);
    if (method === 'dom') return await pageDom(p);

    if (method === 'hook') return await pageHook(p);
    if (method === 'hookLog') return await pageHookLog(p);
    if (method === 'hookClear') return await pageHookClear(p);

    if (method === 'nav') return await pageNav(p);
    if (method === 'open') return await pageOpen(p);
    if (method === 'autoTab') return await pageOpen({ ...p, silent: true });
    if (method === 'close') return await pageClose(p);

    if (method === 'net') {
      installNetRecorder();
      const limit = Math.max(1, Math.min(Number(p.limit) || 100, NET_CAP));
      return netLog.slice(-limit);
    }
    if (method === 'netAll') {
      netAllOn = !!p.on;
      return { netAll: netAllOn };
    }
    if (method === 'netClear') {
      netLog.length = 0;
      byRid.clear();
      return { cleared: true };
    }

    if (method === 'selfReload') return await selfReload();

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

    ws.onopen = () => { log('已连上桥 ' + bridgeUrl); installNetRecorder(); };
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

  return { connect, close, api: pageApi, ping: () => handle('ping'), handle };
}

module.exports = { attachReachPlugin };
