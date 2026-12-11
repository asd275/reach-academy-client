/* 平台控制台（P2 仪表盘）· 只读卡片，直走桥/CLI，不经过模型 */
(() => {
  const $ = id => document.getElementById(id);
  const api = window.reachDash;
  let timer = null;

  function stamp(text) {
    $('stamp').textContent = text;
  }

  function pickUnread(data) {
    if (typeof data === 'number') return data;
    if (data && typeof data === 'object') {
      for (const k of ['count', 'unreadCount', 'unread', 'total', 'data']) {
        if (typeof data[k] === 'number') return data[k];
        if (data[k] && typeof data[k] === 'object') {
          const v = pickUnread(data[k]);
          if (typeof v === 'number') return v;
        }
      }
    }
    return null;
  }

  async function loadUnread() {
    const numEl = $('unread-num');
    const subEl = $('unread-sub');
    numEl.innerHTML = '<span class="spin"></span>';
    subEl.textContent = '读取中';
    try {
      const r = await api.unread();
      if (!r || !r.ok) {
        numEl.textContent = '—';
        subEl.innerHTML = '<span class="err">' + ((r && (r.error || r.errorText)) || '读取失败') + '</span>';
        return;
      }
      const n = pickUnread(r.data);
      if (typeof n === 'number') {
        numEl.textContent = String(n);
        subEl.textContent = '未读消息' + (r.status ? '（HTTP ' + r.status + '）' : '');
      } else {
        numEl.textContent = '—';
        subEl.textContent = '返回结构未识别（HTTP ' + (r.status || '?') + '）';
        $('unread-sub').title = JSON.stringify(r.data || {}).slice(0, 500);
      }
    } catch (e) {
      numEl.textContent = '—';
      subEl.innerHTML = '<span class="err">' + (e && e.message) + '</span>';
    }
  }

  async function loadCourses() {
    const box = $('courses-list');
    box.innerHTML = '<div class="err">读取中</div>';
    try {
      const r = await api.courses();
      if (!r || !r.ok) {
        box.innerHTML = '<div class="err">' + ((r && r.error) || '读取失败') + '</div>';
        return;
      }
      const list = r.courses || [];
      if (!list.length) {
        box.innerHTML = '<div class="err">没有课程</div>';
        return;
      }
      box.innerHTML = '';
      for (const c of list) {
        const row = document.createElement('div');
        row.className = 'row';
        row.title = '点击复制课程链接';
        row.innerHTML = '<span class="id"></span><span class="meta"></span><span class="tag"></span>';
        row.querySelector('.id').textContent = (c.id || '').slice(0, 8);
        row.querySelector('.meta').textContent = c.id || '';
        row.querySelector('.tag').textContent = (c.grade || '') + ' · ' + (c.modules || '');
        row.onclick = () => {
          const url = 'https://teacher.reachacademy.cn/teacher/courses/' + c.id + '?tab=modules';
          navigator.clipboard.writeText(url).then(() => {
            stamp('已复制课程链接 ' + (c.id || '').slice(0, 8));
          }).catch(() => { stamp(url); });
        };

        // P4：这门课的生成类活儿（备课/出题/批阅）交给 Agent
        const go = document.createElement('button');
        go.className = 'mini';
        go.textContent = '交给 Agent';
        go.title = '把课程上下文拼进提示词并切到聊天窗口';
        go.onclick = async ev => {
          ev.stopPropagation();
          const prompt = window.ReachHandoff ? window.ReachHandoff.build({
            cmd: '',
            courseId: c.id,
            courseName: (c.name || c.id || '').slice(0, 24),
            note: '课程年级 ' + (c.grade || '-') + '，' + (c.modules || '-')
          }) : ('处理课程 ' + c.id);
          const r = await api.handoff({ prompt });
          if (r && r.ok) window.ReachHandoff.toast('提示词已复制，聊天框 Ctrl+V 即可', 'ok');
          else window.ReachHandoff.toast('交接失败：' + ((r && r.error) || '未知原因'), 'bad');
        };
        row.appendChild(go);
        box.appendChild(row);
      }
      stamp('课程 ' + list.length + ' 门');
    } catch (e) {
      box.innerHTML = '<div class="err">' + (e && e.message) + '</div>';
    }
  }

  async function refresh() {
    const t = new Date().toLocaleTimeString('zh-CN', { hour12: false });
    $('refresh').disabled = true;
    await Promise.all([loadUnread(), loadCourses()]);
    $('refresh').disabled = false;
    stamp('更新于 ' + t);
  }

  $('refresh').onclick = refresh;
  $('openConsole').onclick = () => api.openConsole();
  const ot = $('openTeacher');
  if (ot) ot.onclick = () => api.openTeacher();
  document.addEventListener('keydown', e => { if (e.key === 'Escape') api.close(); });

  // 30 秒自动刷新（窗口隐藏时暂停，省得到后台空转）
  function startAuto() {
    stopAuto();
    timer = setInterval(() => { if (!document.hidden) refresh(); }, 30000);
    $('auto').textContent = '自动刷新 30s';
  }
  function stopAuto() {
    if (timer) { clearInterval(timer); timer = null; }
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });

  startAuto();
  refresh();
})();
