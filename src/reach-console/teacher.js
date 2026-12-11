/* 我的教学台（P5）· 面向教师：只看课程、章节、状态，不出现任何 UUID */
(() => {
  const $ = id => document.getElementById(id);
  const api = window.reachTeacher;
  let courses = [], curCourse = null, curNode = null, curResult = null, nodes = [];

  const TYPE_CN = {
    'reach-deck': '课件', quiz: '测验', video: '视频',
    'group-collaboration': '小组活动', 'spaced-review': '间隔复习',
    '章': '章', '节': '节'
  };
  const typeCn = t => TYPE_CN[t] || t;

  async function loadOverview() {
    $('classInfo').textContent = '读取中…';
    $('unread').textContent = '未读 —';
    $('courses').innerHTML = '<div class="hint"><span class="spin"></span> 正在读取课程</div>';
    const r = await api.overview();
    if (!r || !r.ok) {
      $('courses').innerHTML = '<div class="empty">读取失败：' + ((r && r.error) || '未知原因') + '</div>';
      $('classInfo').textContent = '读取失败';
      return;
    }
    courses = r.courses || [];
    const p = r.project || {};
    $('classInfo').textContent = (p.name || '没有班级') + (p.count ? ' · ' + p.count + ' 人' : '');
    const un = r.unread;
    const pill = $('unread');
    if (typeof un === 'number') {
      pill.textContent = '未读 ' + un + ' 条';
      pill.className = 'pill' + (un > 0 ? ' hot' : '');
    } else {
      pill.textContent = '未读 —';
    }

    $('courses').innerHTML = '';
    if (!courses.length) {
      $('courses').innerHTML = '<div class="empty">这个账号下还没有课程</div>';
      return;
    }
    courses.forEach(c => {
      const b = document.createElement('button');
      b.className = 'course';
      b.innerHTML = '<span class="nm"></span><span class="mt"></span>';
      b.querySelector('.nm').textContent = c.name;
      b.querySelector('.mt').textContent = [c.grade, c.modules ? c.modules + ' 个模块' : ''].filter(Boolean).join(' · ');
      b.onclick = () => openCourse(c, b);
      $('courses').appendChild(b);
    });
    const dm = /[?&]demo=(\d+)/.exec(location.search);
    const idx = dm ? Math.max(0, Math.min(+dm[1] - 1, courses.length - 1)) : 0;
    openCourse(courses[idx], $('courses').children[idx]);
  }

  async function openCourse(c, btn) {
    curCourse = c;
    curNode = null;
    curResult = null;
    [...$('courses').children].forEach(x => x.classList.remove('sel'));
    if (btn) btn.classList.add('sel');
    $('outline').innerHTML = '<div class="hint"><span class="spin"></span> 正在读取章节</div>';
    $('detail').innerHTML = '<div class="hint">右边这一栏会显示选中项的状态。</div>';

    const r = await api.tree(c.id);
    if (!r || !r.ok) {
      $('outline').innerHTML = '<div class="empty">读取失败：' + ((r && r.error) || '未知原因') + '</div>';
      return;
    }
    nodes = r.nodes || [];
    $('outline').innerHTML = '';
    if (!nodes.length) {
      $('outline').innerHTML = '<div class="hint">这门课还没有章节。</div>';
      return;
    }
    nodes.forEach(n => {
      const row = document.createElement('div');
      row.className = 'node';
      row.style.paddingLeft = (8 + n.depth * 12) + 'px';
      row.innerHTML = '<span class="nm"></span><span class="tp"></span>';
      row.querySelector('.nm').textContent = n.title;
      row.querySelector('.tp').textContent = typeCn(n.type);
      const st = document.createElement('span');
      st.className = 'st ' + (n.published ? 'on' : 'off');
      st.textContent = n.published ? '已发布' : '草稿';
      row.appendChild(st);
      row.onclick = () => openNode(n, row);
      $('outline').appendChild(row);
    });
    demoPick();
  }

  // 调试用：?demo=1 自动选中第一个课件模块，便于截图/自测
  function demoPick() {
    if (!/[?&]demo=\d+/.test(location.search)) return;
    const first = nodes.find(n => n.type === 'reach-deck') || nodes.find(n => !['章', '节'].includes(n.type));
    if (!first) return;
    const row = [...$('outline').children][nodes.indexOf(first)];
    if (row) openNode(first, row);
  }

  async function openNode(n, row) {
    curNode = n;
    curResult = null;
    [...$('outline').children].forEach(x => x.classList.remove('sel'));
    if (row) row.classList.add('sel');

    const d = $('detail');
    if (!['reach-deck', 'quiz', 'spaced-review'].includes(n.type)) {
      curResult = { ok: true, kind: 'other' };
      render(n);
      return;
    }
    d.innerHTML = '<div class="hint"><span class="spin"></span> 正在读取状态</div>';
    const r = await api.node({ courseId: curCourse.id, nodeId: n.id, moduleType: n.type });
    curResult = r || { ok: false, error: '读取失败' };
    render(n);
  }

  function render(n) {
    const r = curResult || {};
    const d = $('detail');
    d.innerHTML = '';

    const head = document.createElement('div');
    head.className = 'detail-head';
    const h = document.createElement('h2');
    h.textContent = n.title;
    head.appendChild(h);
    const tp = document.createElement('span');
    tp.className = 'pill';
    tp.textContent = typeCn(n.type);
    head.appendChild(tp);
    d.appendChild(head);

    if (r.materialized === false) {
      const n0 = document.createElement('div');
      n0.className = 'hint';
      n0.textContent = '这个课件还没有生成内容，可以让 Agent 来做。';
      d.appendChild(n0);
    }

    const metrics = document.createElement('div');
    metrics.className = 'metrics';
    const add = (k, v) => {
      const m = document.createElement('div');
      m.className = 'metric';
      m.innerHTML = '<div class="k"></div><div class="v"></div>';
      m.querySelector('.k').textContent = k;
      m.querySelector('.v').textContent = v;
      metrics.appendChild(m);
    };
    if (r.kind === 'deck') {
      if (r.materialized !== false) {
        add('页数', r.pages == null ? '—' : String(r.pages));
        add('有讲稿', r.narration == null ? '—' : String(r.narration) + ' 页');
        add('有音频', r.audio == null ? '—' : String(r.audio) + ' 页');
      }
    } else if (r.kind === 'quiz') {
      add('题目数', r.questions == null ? '—' : String(r.questions));
    } else {
      add('状态', n.published ? '已发布' : '草稿');
    }
    if (r.materialized !== false) d.appendChild(metrics);

    if (r.error) {
      const e = document.createElement('div');
      e.className = 'hint';
      e.style.color = 'var(--err)';
      e.textContent = '读不到状态：' + r.error;
      d.appendChild(e);
    }

    const acts = document.createElement('div');
    acts.className = 'acts';
    if (!n.published) {
      const b = document.createElement('button');
      b.className = 'primary';
      b.textContent = '发布这一项';
      b.onclick = () => doPublish(n, b);
      acts.appendChild(b);
    }
    const go = document.createElement('button');
    go.textContent = '交给 Agent 处理';
    go.onclick = () => doHandoff(n);
    acts.appendChild(go);
    if (r.text) {
      const raw = document.createElement('button');
      raw.textContent = '看详细输出';
      raw.onclick = () => toggleRaw(r.text, d);
      acts.appendChild(raw);
    }
    d.appendChild(acts);

    const tip = document.createElement('div');
    tip.className = 'hint';
    tip.textContent = n.type === 'reach-deck'
      ? '课件正文和讲稿要由 Agent 生成，这里只显示现状。'
      : (n.type === 'quiz' ? '题目内容由 Agent 出，这里看现有题量。' : '');
    if (tip.textContent) d.appendChild(tip);
  }

  function toggleRaw(text, parent) {
    let pre = parent.querySelector('pre');
    if (pre) { pre.remove(); return; }
    pre = document.createElement('pre');
    pre.style.cssText = 'background:#fbfcfd;border:1px solid var(--line);border-radius:8px;padding:10px;font:11.5px/1.55 Consolas,monospace;white-space:pre-wrap;word-break:break-all;color:#374151;max-height:300px;overflow:auto;margin-top:6px';
    pre.textContent = text;
    parent.appendChild(pre);
  }

  async function doPublish(n, btn) {
    btn.disabled = true;
    btn.textContent = '发布中…';
    const r = await api.publish({ courseId: curCourse.id, nodeId: n.id });
    btn.disabled = false;
    if (r && r.ok) {
      window.ReachHandoff.toast('已发布：' + n.title, 'ok');
      n.published = true;
      const row = [...$('outline').children].find(x => x.classList.contains('sel'));
      openNode(n, row);
    } else {
      window.ReachHandoff.toast('发布失败：' + ((r && r.error) || '未知原因'), 'bad');
      btn.textContent = '发布这一项';
    }
  }

  async function doHandoff(n) {
    const prompt = window.ReachHandoff.build({
      cmd: n.type,
      courseId: curCourse ? curCourse.id : '',
      courseName: curCourse ? curCourse.name : '',
      note: '这一项是「' + n.title + '」（' + typeCn(n.type) + '）'
    });
    const r = await api.handoff({ prompt });
    if (r && r.ok) window.ReachHandoff.toast('提示词已复制，到聊天框 Ctrl+V 就行', 'ok');
    else window.ReachHandoff.toast('交接失败：' + ((r && r.error) || '未知原因'), 'bad');
  }

  $('refresh').onclick = loadOverview;
  $('advanced').onclick = () => api.openConsole();
  document.addEventListener('keydown', e => { if (e.key === 'Escape') api.close(); });

  loadOverview();
})();
