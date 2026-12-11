/* 平台命令面板 · 交接给 Agent（P4）
 * 原则：确定性动作面板自己做完；凡是需要「理解 / 生成」的，一律交接出去，
 *       并且把上下文（课程、节点、刚填的参数）拼进提示词，不让用户手动找 ID。
 */
window.ReachHandoff = (() => {
  // 需要模型参与的动作族
  const FAMILIES = [
    {
      re: /^(deck-doc|pages|narration|preview|publish-deck|deck|board|agent)/,
      label: '课件与讲稿',
      lead: '这件事要生成课件页面正文/讲稿，平台没有写页面的命令，只能由你来写。'
    },
    {
      re: /^(qz|qz-set|quiz|quiz-|import|spaced-review|sr|sr-set)/,
      label: '出题与测验',
      lead: '这件事涉及题目内容、评分口径或复习计划，需要你来判断和生成。'
    },
    {
      re: /^(review|review-|gc-review|submission)/,
      label: '批阅与评语',
      lead: '这件事要读学生作答并给分/写评语，需要你来判断。'
    },
    {
      re: /^(summary|risks|board-stu|students|srl)/,
      label: '学情分析',
      lead: '这件事要读数据并给出结论，需要你来组织。'
    }
  ];

  function kindOf(cmd) {
    const c = String(cmd || '');
    for (const f of FAMILIES) if (f.re.test(c)) return f;
    return null;
  }

  // 生成交接提示词。ctx: {cmd, args, courseId, courseName, note}
  function build(ctx) {
    const o = ctx || {};
    const fam = kindOf(o.cmd);
    const lines = [];

    lines.push(fam ? fam.lead : '请接手这件事，用 reach_* 工具直接操作平台，不要让我手动复制 ID。');
    lines.push('');

    if (o.courseName || o.courseId) {
      const nm = o.courseName && !/^\(未命名/.test(o.courseName) ? o.courseName + ' ' : '';
      lines.push('课程：' + nm + (o.courseId ? '（courseId=' + o.courseId + '）' : ''));
    }
    if (o.cmd) {
      const args = (o.args || []).filter(Boolean).join(' ');
      lines.push('我原本想执行：' + o.cmd + (args ? ' ' + args : ''));
    }
    if (o.note) lines.push('补充：' + o.note);
    lines.push('');
    lines.push('要求：');
    lines.push('1. 先用 reach_structure / reach_tree 之类只读工具确认节点和前置数据是否存在；');
    lines.push('2. 缺前置就先告诉我缺什么、你打算先做哪一步，不要直接报错；');
    lines.push('3. 做完把结果按「改了哪个节点、变了什么、怎么验证」三段说清楚。');

    return lines.join('\n');
  }

  function toast(msg, kind) {
    let t = document.getElementById('reach-toast');
    if (!t) {
      t = document.createElement('div');
      t.id = 'reach-toast';
      document.body.appendChild(t);
    }
    t.className = 'reach-toast ' + (kind || '');
    t.textContent = msg;
    clearTimeout(t.__h);
    t.__h = setTimeout(() => { t.className = 'reach-toast hidden'; }, 3000);
  }

  return { kindOf, build, toast };
})();
