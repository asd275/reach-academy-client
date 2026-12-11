/* 平台命令面板 · 渲染与交互（无框架） */
(() => {
  const $ = id => document.getElementById(id);
  const api = window.reachConsole;

  let all = [];
  let filtered = [];
  let cur = null;

  const el = {
    q: $('q'), list: $('list'), title: $('title'), usage: $('usage'),
    form: $('form'), total: $('total'), run: $('run'), copy: $('copy'),
    clear: $('clear'), result: $('result'), banner: $('banner'),
    status: $('status'), dot: $('dot'), guide: $('guide'), handoff: $('handoff')
  };

  function setStatus(text, kind) {
    el.status.textContent = text;
    el.dot.style.background =
      kind === 'ok' ? 'var(--ok)' : kind === 'err' ? 'var(--err)' : kind === 'run' ? 'var(--acc)' : 'var(--dim)';
  }

  function banner(text, kind) {
    if (!text) { el.banner.className = 'banner'; el.banner.textContent = ''; return; }
    el.banner.className = 'banner ' + (kind || 'bad');
    el.banner.textContent = text;
  }

  /* ---------- 前置引导（P3） ---------- */
  function clearGuide() {
    el.guide.className = 'guide hidden';
    el.guide.innerHTML = '';
  }

  function showGuide(g) {
    clearGuide();
    if (!g) return;
    el.guide.className = 'guide';
    const txt = document.createElement('div');
    txt.className = 'txt';
    txt.textContent = g.message;
    el.guide.appendChild(txt);
    if (g.next) {
      const b = document.createElement('button');
      b.className = 'pick';
      b.textContent = g.next.label;
      b.onclick = () => follow(g.next, b);
      el.guide.appendChild(b);
    }
  }

  // 当前表单里第一个位置参数，作为 {courseId} 占位符的来源
  function captureCtx() {
    const i = el.form.querySelector('input[data-kind="pos"]');
    return i ? i.value.trim() : '';
  }

  function follow(next, btn) {
    if (next.type === 'agent') {
      handoffTo(next.prompt).then(ok => {
        btn.textContent = ok ? '已复制，粘到聊天里' : '复制失败，请手动复制';
      });
      return;
    }
    const c = all.find(x => x.cmd === next.cmd);
    if (!c) { banner('引导指向的命令「' + next.cmd + '」不在清单里', 'bad'); return; }
    const ctx = captureCtx();
    select(c);
    const inputs = [...el.form.querySelectorAll('input[data-kind="pos"]')];
    (next.pos || []).forEach((v, i) => {
      if (!inputs[i]) return;
      inputs[i].value = v === '{courseId}' ? ctx : v;
    });
    (next.flags || []).forEach(f => {
      el.form.querySelectorAll('input[data-kind="flagsw"]').forEach(b => {
        if (b.dataset.name === f) b.checked = true;
      });
    });
    if (inputs[0] && !inputs[0].value) inputs[0].focus();
  }

  // P4：把提示词送进剪贴板并切到主窗口
  async function handoffTo(prompt) {
    const r = await api.handoff({ prompt });
    if (r && r.ok) {
      window.ReachHandoff.toast('提示词已复制（' + r.chars + ' 字），切到聊天框 Ctrl+V 就行', 'ok');
      return true;
    }
    window.ReachHandoff.toast('交接失败：' + ((r && r.error) || '未知原因'), 'bad');
    return false;
  }

  async function handoffCurrent() {
    if (!window.ReachHandoff) return;
    const prompt = window.ReachHandoff.build({
      cmd: cur ? cur.cmd : '',
      args: cur ? collectArgs() : [],
      courseId: captureCtx()
    });
    await handoffTo(prompt);
  }

  function editDistance(a, b) {
    const m = a.length, n = b.length;
    const d = Array.from({ length: m + 1 }, (_, i) => [i].concat(Array(n).fill(0)));
    for (let j = 1; j <= n; j++) d[0][j] = j;
    for (let i = 1; i <= m; i++) {
      for (let j = 1; j <= n; j++) {
        d[i][j] = Math.min(
          d[i - 1][j] + 1,
          d[i][j - 1] + 1,
          d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
        );
      }
    }
    return d[m][n];
  }

  function renderList() {
    el.list.innerHTML = '';
    if (!filtered.length) {
      const q = el.q.value.trim().toLowerCase();
      const near = all.filter(c => q && editDistance(c.cmd.toLowerCase(), q) <= 2).map(c => c.cmd);
      el.list.innerHTML = '<div style="padding:14px;color:var(--dim)">没有匹配的命令' +
        (near.length ? '；你是不是要找：<b style="color:#991b1b">' + near.join('、') + '</b>' : '') + '</div>';
      return;
    }
    const frag = document.createDocumentFragment();
    for (const c of filtered) {
      const d = document.createElement('div');
      d.className = 'item' + (cur && cur.cmd === c.cmd ? ' sel' : '');
      d.innerHTML = '<div class="c"></div><div class="u"></div>';
      d.querySelector('.c').textContent = c.cmd;
      d.querySelector('.u').textContent = c.usage || c.cmd;
      d.onclick = () => select(c);
      frag.appendChild(d);
    }
    el.list.appendChild(frag);
  }

  function applyFilter() {
    const q = el.q.value.trim().toLowerCase();
    filtered = !q ? all.slice() : all.filter(c =>
      c.cmd.toLowerCase().includes(q) ||
      (c.usage || '').toLowerCase().includes(q) ||
      (c.desc || '').toLowerCase().includes(q)
    );
    // 完全相等的排最前
    filtered.sort((a, b) => {
      const ae = a.cmd.toLowerCase() === q ? 0 : 1;
      const be = b.cmd.toLowerCase() === q ? 0 : 1;
      if (ae !== be) return ae - be;
      const as = a.cmd.toLowerCase().startsWith(q) ? 0 : 1;
      const bs = b.cmd.toLowerCase().startsWith(q) ? 0 : 1;
      if (as !== bs) return as - bs;
      return a.cmd.localeCompare(b.cmd);
    });
    renderList();
  }

  function field(labelText, node) {
    const row = document.createElement('div');
    row.className = 'row';
    const lab = document.createElement('label');
    lab.textContent = labelText;
    row.appendChild(lab);
    row.appendChild(node);
    return row;
  }

  function select(c) {
    cur = c;
    banner('');
    clearGuide();
    el.title.textContent = c.cmd;
    el.usage.textContent = c.usage || '';
    el.form.innerHTML = '';
    el.run.disabled = false;
    renderList();

    if (c.desc) {
      const d = document.createElement('div');
      d.className = 'desc';
      d.textContent = c.desc + (c.notes && c.notes.length ? '\n' + c.notes.join('\n') : '');
      el.form.appendChild(d);
    }

    c.args.forEach((a, i) => {
      const input = document.createElement('input');
      input.type = 'text';
      input.dataset.kind = 'pos';
      input.dataset.idx = String(i);
      input.dataset.name = a.name;
      input.placeholder = a.required ? (a.raw || a.name) + '（必填）' : (a.raw || a.name) + '（可选）';
      if (a.file) {
        const wrap = document.createElement('div');
        wrap.style.cssText = 'display:flex;gap:6px;flex:1';
        const btn = document.createElement('button');
        btn.className = 'pick';
        btn.textContent = '选择文件';
        btn.onclick = async () => {
          const p = await api.pickFile();
          if (p) input.value = p;
        };
        wrap.appendChild(input);
        wrap.appendChild(btn);
        el.form.appendChild(field(a.name + (a.required ? ' *' : ''), wrap));
        return;
      }
      el.form.appendChild(field(a.name + (a.required ? ' *' : ''), input));
    });

    c.flags.forEach(f => {
      if (f.takesValue) {
        const input = document.createElement('input');
        input.type = 'text';
        input.dataset.kind = 'flagval';
        input.dataset.name = f.name;
        input.placeholder = f.name + '=（留空不传）';
        el.form.appendChild(field(f.name, input));
      } else {
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.dataset.kind = 'flagsw';
        box.dataset.name = f.name;
        el.form.appendChild(field(f.name + '（开关）', box));
      }
    });

    if (!c.args.length && !c.flags.length) {
      const d = document.createElement('div');
      d.className = 'desc';
      d.textContent = '这条命令没有参数，直接执行即可。';
      el.form.appendChild(d);
    }

    setTimeout(() => {
      const first = el.form.querySelector('input[type=text]');
      if (first) first.focus();
    }, 30);
  }

  function collectArgs() {
    const pos = [];
    const flags = [];
    el.form.querySelectorAll('input').forEach(inp => {
      const kind = inp.dataset.kind;
      const name = inp.dataset.name;
      if (kind === 'pos') {
        const v = inp.value.trim();
        // 必填为空 → 报错；可选为空 → 传空串占位，保持位置不错乱
        if (!v) pos.push('');
        else pos.push(v);
      } else if (kind === 'flagval') {
        const v = inp.value.trim();
        if (v) flags.push(name + '=' + v);
      } else if (kind === 'flagsw') {
        if (inp.checked) flags.push(name);
      }
    });
    return pos.concat(flags);
  }

  function validate() {
    if (!cur) return '先选一条命令';
    const missing = [];
    el.form.querySelectorAll('input[data-kind=pos]').forEach(inp => {
      const idx = Number(inp.dataset.idx);
      if (cur.args[idx] && cur.args[idx].required && !inp.value.trim()) {
        missing.push(cur.args[idx].name);
      }
    });
    if (missing.length) return '缺少必填参数：' + missing.join('、');
    return null;
  }

  async function run() {
    const err = validate();
    if (err) { banner(err, 'bad'); setStatus('参数不完整', 'err'); return; }
    if (!all.some(c => c.cmd === cur.cmd)) {
      banner('该命令不在清单内', 'bad'); return;
    }
    const args = collectArgs();

    // P3 前置拦截：一定跑不通的输入不发出去
    const pre = window.ReachGuide ? window.ReachGuide.preflight(cur, args) : null;
    if (pre) {
      banner('没有执行：这条命令现在跑不通', 'bad');
      setStatus('前置条件不满足，已拦下', 'err');
      showGuide(pre);
      return;
    }

    el.run.disabled = true;
    banner('');
    clearGuide();
    setStatus('执行中… ' + cur.cmd, 'run');
    el.result.textContent = '$ ' + cur.cmd + (args.length ? ' ' + args.filter(Boolean).join(' ') : '');
    const t0 = performance.now();
    try {
      const r = await api.run(cur.cmd, args);
      const ms = Math.round(performance.now() - t0);
      const text = [r.stdout, r.stderr].filter(Boolean).join('\n').trim();
      el.result.textContent = (r.stdout || '').trim() || '(无 stdout)';
      if (r.stderr && r.stderr.trim()) {
        el.result.textContent += '\n\n--- stderr ---\n' + r.stderr.trim();
      }
      const g = window.ReachGuide ? window.ReachGuide.classify(cur, r) : null;
      if (r.code === 0 && !g) {
        setStatus('完成 ' + ms + 'ms', 'ok');
        banner('执行成功（退出码 0）', 'good');
      } else if (r.code === 0) {
        setStatus('完成，但没有返回内容', 'err');
        banner('命令跑完了，平台没回东西（多半是前置数据不存在）', 'bad');
      } else {
        setStatus('失败 code=' + r.code, 'err');
        banner(g ? '执行失败，看下面的引导' : explain(r.stderr || r.stdout || '', r.code), 'bad');
      }
      showGuide(g);
      if (!text) el.result.textContent = '(无输出)';
    } catch (e) {
      setStatus('异常', 'err');
      banner('执行异常：' + (e && e.message), 'bad');
      el.result.textContent = String(e && e.stack || e);
    } finally {
      el.run.disabled = false;
    }
  }

  function explain(text, code) {
    const t = String(text);
    if (/401|403|登录|未登录|auth/i.test(t)) return '登录态可能失效：先在客户端壳里重新登录教师端，再执行。';
    if (/ENOENT|no such file/i.test(t)) return '文件路径不存在：检查参数里的路径，或用「选择文件」重新选。';
    if (/前置|未完成|不满足|required|conflict|409/i.test(t)) return '平台侧前置条件不满足（这条命令需要先完成上游动作，例如先建课件/先发布）。';
    if (/未知命令/.test(t)) return '命令名拼错了，左侧列表里搜一下正确名称。';
    return '退出码 ' + code + '，失败原因见下方 stderr（原文）。';
  }

  function copyCmd() {
    if (!cur) return;
    const args = collectArgs().filter(Boolean);
    const text = 'node platform-client.js ' + cur.cmd + (args.length ? ' ' + args.join(' ') : '');
    navigator.clipboard.writeText(text).then(() => {
      setStatus('命令已复制到剪贴板', 'ok');
    }).catch(() => {
      el.result.textContent = text;
      setStatus('复制失败，已显示在下方，可手动复制', 'err');
    });
  }

  el.q.addEventListener('input', applyFilter);
  el.q.addEventListener('keydown', e => {
    if (e.key === 'Enter' && filtered.length) select(filtered[0]);
    if (e.key === 'ArrowDown' && filtered.length) { e.preventDefault(); select(filtered[0]); }
  });
  el.run.onclick = run;
  el.handoff.onclick = handoffCurrent;
  const tbtn = $('teacher');
  if (tbtn) tbtn.onclick = () => api.openTeacher();
  el.copy.onclick = copyCmd;
  el.clear.onclick = () => { el.result.textContent = ''; banner(''); clearGuide(); setStatus('就绪'); };
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') api.close();
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) run();
  });

  (async () => {
    try {
      const data = await api.list();
      all = data.commands || [];
      el.total.textContent = String(all.length);
      applyFilter();
      setStatus('已载入 ' + all.length + ' 条命令');
    } catch (e) {
      banner('载入命令清单失败：' + (e && e.message), 'bad');
    }

    // 调试：?demo=<命令> 自动选中并执行一次，用来验证引导条（不当功能用）
    const demo = new URLSearchParams(location.search).get('demo');
    if (demo) {
      setTimeout(() => {
        if (demo === 'handoff') {
          select(all.find(x => x.cmd === 'deck-doc') || all[0] || null);
          const i0 = el.form.querySelector('input[data-kind="pos"]');
          if (i0) i0.value = '5c71a7d2-5048-4885-920d-09e5e66f82b9';
          handoffCurrent();
          return;
        }
        const c = all.find(x => x.cmd === demo);
        if (!c) return;
        select(c);
        const inp = el.form.querySelector('input[data-kind="pos"]');
        if (inp) inp.value = '5c71a7d2-5048-4885-920d-09e5e66f82b9';
        run();
      }, 400);
    }
  })();
})();
