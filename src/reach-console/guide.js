/* 平台命令面板 · 前置引导
 * 作用：把「执行失败」翻译成「你现在缺什么 + 下一步点哪个命令」，
 *       并把「一定跑不通」的输入在提交前拦下，避免点了没反应。
 * 规则全部来自 126 条命令全量实测的真实返回文本，不改写、不猜测。
 */
window.ReachGuide = (() => {
  const hit = (s, re) => re.test(String(s || ''));

  // 路径类参数：出现这些词就是文件路径，不是 ID
  const FILEISH = /ids\.json|\.json$|manifest|spec|\.docx|\.pptx|file/i;

  /* ---------- 提交前拦截 ---------- */
  // 返回 {message, next} 表示必须拦下；返回 null 表示放行
  function preflight(cur, values) {
    if (!cur) return null;

    // 1) 文件类参数填成了 ID，不是路径
    const bad = [];
    cur.args.forEach((a, i) => {
      if (!a.file) return;
      const v = String(values[i] || '').trim();
      if (v && !(/[\\/]/.test(v)) && /^[0-9a-f-]{20,}$/i.test(v)) bad.push(a.name);
    });
    if (bad.length) {
      return {
        message: '「' + bad.join('、') + '」要的是文件路径，你填的是一个 ID。先跑 tree <courseId> --ids 生成 ids.json，再用「选择文件」选它。',
        next: { cmd: 'tree', pos: ['{courseId}', ], flags: ['--ids'], label: '去生成 ids.json' }
      };
    }

    // 2) voice-new：没有槽位时平台必然拒绝
    if (cur.cmd === 'voice-new') {
      let slot = null;
      document.querySelectorAll('input[data-kind="flagval"]').forEach(i => {
        if (/slot/i.test(i.dataset.name || '')) slot = i;
      });
      if (slot && !String(slot.value || '').trim()) {
        return {
          message: 'voice-new 需要一个空闲音色槽（--slot=），而这个字段空着。实测该账号 voices 显示「可用 0/0」，先看一眼槽位再决定。',
          next: { cmd: 'voices', pos: [], flags: [], label: '先看音色槽' }
        };
      }
    }
    return null;
  }

  /* ---------- 失败后归因 ---------- */
  function classify(cur, result) {
    const cmd = cur ? cur.cmd : '';
    const out = (result.stdout || '') + '\n' + (result.stderr || '');
    const code = result.code;

    // 跑通且有输出：正常结果，不弹引导
    if (code === 0 && String(result.stdout || '').trim()) return null;

    // 命令跑完但平台什么都没回：几乎都是平台上没有对应数据（空草稿）
    if (code === 0 && !String(result.stdout || '').trim()) {
      if (/deck-doc|pages|narration|preview|publish-deck/.test(cmd)) {
        return {
          message: '命令跑通了，但平台没有返回内容——这门课的课件草稿是空的。平台没有「写课件页面」的命令，正文只能让 Agent 用 reach_deck_* 生成。',
          next: { type: 'agent', prompt: '给课程 <courseId> 的课件节点生成正文：先 reach_structure 看节点，再 reach_deck_texts 写入，最后 pages 自检。', label: '复制提示词给 Agent' }
        };
      }
      return {
        message: '命令跑通了但没有任何输出，通常是平台侧这条数据不存在（不是命令写错）。先 tree 确认课程/节点是否真实存在。',
        next: { cmd: 'tree', pos: ['{courseId}'], flags: [], label: '先看课程结构' }
      };
    }

    // 音色槽位 0/0
    if (hit(out, /可用 0\/0|槽位.*0\/0|slot.*0\/0/i)) {
      const pending = hit(out, /pending/i);
      return pending
        ? {
            message: '音色槽位是 0/0，而且已经有一条状态 pending 的申请在排队。等平台审批通过再来，别重复提交。',
            next: { cmd: 'voices', pos: [], flags: [], label: '再看一眼音色槽' }
          }
        : {
            message: '音色槽位是 0/0，平台要先审批才有槽位。先提一条申请，审批通过后再建音色。',
            next: { cmd: 'voice-slot-req', pos: ['申请 1 个中文音色槽位，用于课件配音'], flags: [], label: '去申请槽位' }
          };
    }

    // 间隔复习前置
    if (hit(out, /不是间隔复习模块|没有 spaced_review|spaced_review/)) {
      return {
        message: '这个节点不是间隔复习模块（草稿里没有 spaced_review），sr / sr-set 只对 spaced-review 类型的节点生效。',
        next: { cmd: 'tree', pos: ['{courseId}'], flags: ['--ids'], label: '看节点类型' }
      };
    }

    // ids.json 相关
    if (hit(out, /ENOENT|no such file|ids\.json|Unexpected token.*JSON/i)) {
      return {
        message: '读不到参数里的 ids.json 文件。这条命令要的是一份 JSON 文件路径（内容 {"ids":{六字段}}），不是课程 ID。',
        next: { cmd: 'tree', pos: ['{courseId}'], flags: ['--ids'], label: '生成 ids.json' }
      };
    }

    // 登录态
    if (hit(out, /401|403|未登录|登录失效|unauthor/i)) {
      return { message: '登录态失效或没有权限。先在客户端壳里重新登录教师端，再回来执行。', next: null };
    }

    // 平台不支持
    if (hit(out, /405|method not allowed/i)) {
      return {
        message: '平台没有开放这个动作（405，接口只读或已下线）。正常路径走不通，交给 Agent 换别的接口试。',
        next: { type: 'agent', prompt: '「' + cmd + '」在平台上返回 405，请换一条接口路径实现同样的目的，并说明平台实际支持什么。', label: '复制提示词给 Agent' }
      };
    }

    // 前置不满足
    if (hit(out, /409|conflict|前置|不满足|must include|required/i)) {
      return {
        message: '平台说前置条件不满足（409/必填缺失）：先完成上游动作再执行这条。',
        next: { cmd: 'tree', pos: ['{courseId}'], flags: [], label: '看课程结构' }
      };
    }

    // 桥/壳掉线
    if (hit(out, /ECONNREFUSED|fetch failed|8787|socket hang up/i)) {
      return { message: '连不上本机桥（8787）：客户端壳掉线了，重启客户端再试。', next: null };
    }

    // 命令名拼错
    if (hit(out, /未知命令|unknown command/i)) {
      return { message: '命令名不对，左侧列表里搜正确名称（面板本身也会在提交前拦这种）。', next: null };
    }

    return { message: '退出码 ' + code + '，原因见下方 stderr 原文。把它连同命令一起复制给 Agent 排查最快。', next: null };
  }

  return { classify, preflight, FILEISH };
})();

