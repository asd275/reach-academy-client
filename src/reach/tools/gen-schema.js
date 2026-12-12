/**
 * 从 platform-client.js 的真实分支推导命令契约，产出 schema.json。
 * 三条事实来源：
 *   1. 分支体里 `if (!aN)` → 该位置参数必填
 *   2. 分支体里 `opt('x')` / `--x=` / `includes('--x')` → 该命令真实的旗标
 *   3. 分支体里 `method: 'POST'|'PUT'|'PATCH'|'DELETE'` → 写操作
 * 文档里的 usage/说明/旗标从 commands.md 取（它本身也是从源码生成的），
 * 分组从 help/*.md 取。任何一项推导不出来就标 inferred + 进 audit，不假装知道。
 *
 * 用法：node gen-schema.js [--check]
 */
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const SRC = path.join(ROOT, 'platform-client.js');
const CMDS = path.join(ROOT, 'commands.md');
const HELP = path.join(ROOT, 'help');
const OUT = path.join(ROOT, 'schema.json');

const src = fs.readFileSync(SRC, 'utf8');
const srcLines = src.split(/\r?\n/);

// ---------- 1. 切分 case 分支 ----------
// 三种写法都要：`case 'x': {` 块体；`case 'x': case 'y': {` 多标签共用体；`case 'x':` 直接接代码（少数老分支）
const cases = [];
for (let i = 0; i < srcLines.length; i++) {
  const m = /^\s{6}case '([^']+)':\s*(\{)?\s*$/.exec(srcLines[i]);
  if (!m) continue;
  const names = [m[1]];
  let labelLine = i;
  let hasBrace = !!m[2];
  // 连续多个标签共用同一段代码（star / watch、node-copy / node-reuse）
  while (!hasBrace && labelLine + 1 < srcLines.length) {
    const next = /^\s{6}case '([^']+)':\s*(\{)?\s*$/.exec(srcLines[labelLine + 1]);
    if (!next) break;
    names.push(next[1]);
    labelLine++;
    hasBrace = !!next[2];
    i = labelLine;
  }
  let end = labelLine + 1;
  if (hasBrace) {
    for (let j = labelLine + 1; j < srcLines.length; j++) {
      if (/^\s{6}\}\s*$/.test(srcLines[j])) { end = j; break; }
    }
  } else {
    for (let j = labelLine + 1; j < srcLines.length; j++) {
      if (/^\s{6}case '/.test(srcLines[j]) || /^\s{6}\}\s*$/.test(srcLines[j]) || /^\s{6}default:/.test(srcLines[j])) { end = j - 1; break; }
    }
  }
  cases.push({ names, start: i + 1, end: end + 1, body: srcLines.slice(i, end + 1).join('\n') });
}

// ---------- 2. 函数级写操作传播 ----------
// 分支里多数写操作是调 helper（publish-deck → deckPublish），所以先建立“哪些函数会写”的索引，
// 再看分支调了谁。显式 method 与 helper 调用两条路都算证据。
const WRITE_METHOD = /method:\s*[^,}]{0,48}'(POST|PUT|PATCH|DELETE)'/;
// 传输层：它们都带字面 POST（打本机桥就是 POST），但“用了桥”不等于“写了平台数据”
const TRANSPORT = new Set(['call', 'api', 'fetchJson', 'post', 'request', 'rawCall', 'download']);
const fnBodies = new Map();
{
  const scanFns = (re) => {
    let m;
    while ((m = re.exec(src))) {
      const name = m[1];
      const braceStart = src.indexOf('{', m.index + m[0].length - 1);
      if (braceStart < 0) continue;
      let depth = 0, i = braceStart;
      for (; i < src.length; i++) {
        if (src[i] === '{') depth++;
        else if (src[i] === '}') { depth--; if (!depth) break; }
      }
      fnBodies.set(name, src.slice(braceStart, i + 1));
      re.lastIndex = i;
    }
  };
  const PARAMS = '(?:[^()]|\\([^()]*\\))*';
  scanFns(new RegExp(`(?:async\\s+)?function\\s+(\\w+)\\s*\\(${PARAMS}\\)\\s*\\{`, 'g'));
  // 箭头函数：块体与表达式体两种都要（写请求常写成 `const srSave = (...) => api(...)`）
  scanFns(new RegExp(`const\\s+(\\w+)\\s*=\\s*(?:async\\s*)?(?:\\(${PARAMS}\\)|\\w+)\\s*=>\\s*\\{`, 'g'));
  {
    const arrowExpr = new RegExp(`const\\s+(\\w+)\\s*=\\s*(?:async\\s*)?(?:\\(${PARAMS}\\)|\\w+)\\s*=>\\s*(?!\\{)`, 'g');
    let m;
    while ((m = arrowExpr.exec(src))) {
      let i = m.index + m[0].length;
      let depth = 0;
      const startExpr = i;
      for (; i < src.length; i++) {
        const ch = src[i];
        if (ch === '(' || ch === '[' || ch === '{') depth++;
        else if (ch === ')' || ch === ']' || ch === '}') depth--;
        else if (ch === ';' && depth <= 0) { i++; break; }
        else if (ch === '\n' && depth <= 0 && /^(const|function|async|let|var|\/\*|module|if|for|while|return)\b/.test(src.slice(i + 1, i + 40).trim())) break;
      }
      if (!fnBodies.has(m[1])) fnBodies.set(m[1], src.slice(startExpr, i));
    }
  }
}
const writeFns = new Set();
for (const [name, body] of fnBodies) {
  if (TRANSPORT.has(name)) continue;
  if (WRITE_METHOD.test(body)) writeFns.add(name);
}
// 第三种写法：`async function structureOp(courseId, body, method = 'POST')` —— 默认参数就是写，
// 请求里写 `method,` 而不是字面量。这类是平台写接口的总闸（authoring/ops），必须认出来。
for (const m of src.matchAll(/(?:async\s+)?function\s+(\w+)\s*\([^)]*method\s*=\s*'(POST|PUT|PATCH|DELETE)'/g)) {
  if (!TRANSPORT.has(m[1])) writeFns.add(m[1]);
}
// 同目录其它模块（structure.js / deck.js / quiz-import.js …）里的写 helper 也要认：
// 按“离 method 字面最近的那条函数声明”归属，避免把整文件都算成写。
{
  const declRe = /(?:async\s+)?function\s+(\w+)|const\s+(\w+)\s*=\s*(?:async\s*)?(?:\([^)]*\)|\w+)\s*=>/;
  for (const f of fs.readdirSync(ROOT)) {
    if (!f.endsWith('.js') || f === 'gen-schema.js') continue;
    const lines = fs.readFileSync(path.join(ROOT, f), 'utf8').split(/\r?\n/);
    lines.forEach((line, idx) => {
      if (!WRITE_METHOD.test(line)) return;
      for (let j = idx; j >= Math.max(0, idx - 80); j--) {
        const d = declRe.exec(lines[j]);
        if (d) {
          const name = d[1] || d[2];
          if (name && !TRANSPORT.has(name)) writeFns.add(name);
          break;
        }
      }
    });
  }
}
for (let pass = 0; pass < 4; pass++) {
  let grew = false;
  for (const [name, body] of fnBodies) {
    if (writeFns.has(name)) continue;
    for (const m of body.matchAll(/\b(\w+)\s*\(/g)) {
      if (writeFns.has(m[1]) && !TRANSPORT.has(m[1])) { writeFns.add(name); grew = true; break; }
    }
  }
  if (!grew) break;
}

const VERB = /^(publish|add|set|remove|delete|copy|patch|update|upload|import|reorder|move|regenerate|train|apply|abandon|decide|create|rename|revoke|grant|restore|kick|invite|abort|edit|submit|save|bind|unbind|reset|start|stop|clear)/i;

function deriveFlags(body) {
  const names = new Set();
  const booleanOnly = new Set();
  let m;
  const reOpt = /opt\(\s*'([a-z0-9-]+)'\s*\)/g;
  while ((m = reOpt.exec(body))) { names.add(m[1]); }
  const reVal = /--([a-z0-9-]+)=/g;
  while ((m = reVal.exec(body))) { names.add(m[1]); }
  const reBool = /includes\(\s*'--([a-z0-9-]+)'\s*\)/g;
  while ((m = reBool.exec(body))) { names.add(m[1]); booleanOnly.add(m[1]); }
  const kindOf = (n) => {
    const esc = n.replace(/[-]/g, '\\-');
    // 只用来判断“出现没出现”（opt('x') !== undefined）→ 纯开关，给什么值都被忽略
    const occ = [...body.matchAll(new RegExp(`opt\\(\\s*'${esc}'\\s*\\)`, 'g'))];
    const presenceOnly = occ.length > 0 && occ.every(o => {
      const around = body.slice(o.index, o.index + o[0].length + 24);
      return /^\s*(?:===|!==)\s*undefined/.test(around.slice(o[0].length));
    });
    if (presenceOnly) return 'switch';
    if (new RegExp(`onoff\\(\\s*opt\\(\\s*'${esc}'\\s*\\)\\s*\\)`).test(body)) return 'toggle';
    if (new RegExp(`opt\\(\\s*'${esc}'\\s*\\)\\s*(?:===|!==|==)\\s*'(?:on|off|0|1|true|false)'`, 'i').test(body)) return 'toggle';
    if (new RegExp(`Number\\(\\s*opt\\(\\s*'${esc}'\\s*\\)\\s*\\)`).test(body)) return 'number';
    if (booleanOnly.has(n)) return 'boolean';
    return 'text';
  };
  return [...names].map(n => {
    const f = { name: n, takesValue: !booleanOnly.has(n), kind: kindOf(n) };
    const fmt = formatOf(body, n);
    if (fmt) f.format = fmt;
    return f;
  });
}

// 值格式：代码里怎么切这个值，就是它的真实写法
function formatOf(body, name) {
  const esc = name.replace(/[-]/g, '\\-');
  const delimName = d => (d === ',' ? '逗号' : d === '|' ? '竖线' : d === ':' ? '冒号' : `「${d}」`);
  // const [a, b] = opt('x').split(':') → 多段
  const seg = new RegExp(`\\[\\s*([A-Za-z_$][\\w$]*)\\s*,\\s*([A-Za-z_$][\\w$]*)\\s*(?:,\\s*([A-Za-z_$][\\w$]*)\\s*)?\\]\\s*=\\s*opt\\('${esc}'\\)\\.split\\('(.)'\\)`).exec(body);
  if (seg) {
    const parts = [seg[1], seg[2], seg[3]].filter(Boolean);
    return `${delimName(seg[4])}分隔 ${parts.length} 段`;
  }
  // opt('x').split(',') → 列表
  const list = new RegExp(`opt\\('${esc}'\\)\\.split\\('(.)'\\)`).exec(body);
  if (list) return `${delimName(list[1])}分隔的列表`;
  return null;
}

// ---------- 2.5 约束：互斥组与“必须选一个” ----------
// 证据全在分支代码里：
//   ① if (opt('a') !== undefined) … else if (opt('b') …) 链 → 这几个旗标互斥（至多一个）
//   ② 链尾还有 else { console.log('用法…') } → 至少要给一个（oneOfRequired）
//   ③ 两个旗标把同一个字段分别置 true/false → 语义互斥（exclusive）
function deriveConstraints(body) {
  const out = [];
  // ① / ② if-else-if 链
  const heads = [...body.matchAll(/(if|else\s+if)\s*\(\s*opt\('([a-z0-9-]+)'\s*\)\s*!==\s*undefined/g)];
  let chain = [];
  const flush = () => {
    if (chain.length >= 2) {
      const lastAt = chain[chain.length - 1].tail;
      const tailTxt = body.slice(lastAt, lastAt + 260);
      const required = /\belse\s*\{[\s\S]{0,200}(用法|Usage|没有要|至少要)/.test(tailTxt);
      out.push({ kind: 'oneOf', flags: chain.map(x => x.flag), required });
    }
    chain = [];
  };
  for (const m of heads) {
    const isElseIf = /else\s+if/.test(m[1]);
    if (!isElseIf && chain.length) flush();
    chain.push({ flag: m[2], tail: m.index + m[0].length });
  }
  flush();
  // ③ 同一字段被两个旗标置成相反的布尔
  const setting = new Map(); // prop -> [{flag, val}]
  for (const m of body.matchAll(/(\w+)\s*=\s*(true|false)\s*[;}]/g)) {
    const prop = m[1];
    const before = body.slice(Math.max(0, m.index - 220), m.index);
    const f = [...before.matchAll(/opt\('([a-z0-9-]+)'\s*\)\s*!==\s*undefined/g)].pop();
    if (!f) continue;
    if (!setting.has(prop)) setting.set(prop, []);
    setting.get(prop).push({ flag: f[1], val: m[2] === 'true' });
  }
  for (const [prop, list] of setting) {
    const pos = new Set(list.filter(x => x.val).map(x => x.flag));
    const neg = new Set(list.filter(x => !x.val).map(x => x.flag));
    for (const p of pos) for (const n of neg) {
      if (p === n) continue;
      out.push({ kind: 'exclusive', flags: [p, n], field: prop, reason: `${p} 置 true / ${n} 置 false 同一字段 ${prop}` });
    }
  }
  // ④ 「至少要给一个」的另一种写法：if (!opt('a') && !opt('b')) { … 用法 … }
  const guarded = [...body.matchAll(/if\s*\(([^)]{0,200})\)\s*\{[\s\S]{0,160}?(用法|Usage)/g)];
  for (const m of guarded) {
    const cond = m[1];
    if (!/opt\('|has\('--|includes\('--/.test(cond)) continue;
    const fs_ = [...cond.matchAll(/opt\('([a-z0-9-]+)'\)|has\('--([a-z0-9-]+)'\)|includes\('--([a-z0-9-]+)'\)/g)]
      .map(x => x[1] || x[2] || x[3]);
    const uniq = [...new Set(fs_)];
    if (uniq.length >= 2 && /!/.test(cond)) out.push({ kind: 'oneOf', flags: uniq, required: true });
  }
  // ⑤ 伴生：开关类旗标与它的细项旗标
  //    证据一：旗标名本身就成对（--switch / --switch-limit、--time / --time-limit、--a / --a-on）
  //    证据二：`const v = onoff(opt('a'))` 之后 `if (v) { … opt('b') … }` —— b 只在 a 开时被读
  const onoffVar = new Map(); // 变量 -> 旗标
  for (const m of body.matchAll(/const\s+([A-Za-z_$][\w$]*)\s*=\s*onoff\(opt\('([a-z0-9-]+)'\)\)/g)) onoffVar.set(m[1], m[2]);
  const flagsAll = new Set([...body.matchAll(/opt\('([a-z0-9-]+)'\)/g)].map(m => m[1]));
  const add = (child, parent, field, reason) => out.push({ kind: 'companion', flags: [child], requires: parent, when: 'on', field, reason });
  for (const b of flagsAll) {
    for (const a of flagsAll) {
      if (a === b) continue;
      if (b.startsWith(a + '-')) add(b, a, null, `--${b} 是 --${a} 的细项，--${a}=on 时才有意义`);
    }
  }
  for (const m of body.matchAll(/if\s*\(\s*([A-Za-z_$][\w$]*)\s*(?:===?\s*true\s*)?\)\s*\{/g)) {
    const parent = onoffVar.get(m[1]);
    if (!parent) continue;
    const start = m.index + m[0].length;
    let depth = 1, i = start;
    while (i < body.length && depth > 0) {
      if (body[i] === '{') depth++;
      else if (body[i] === '}') depth--;
      i++;
    }
    const block = body.slice(start, i - 1);
    for (const f of new Set([...block.matchAll(/opt\('([a-z0-9-]+)'\)/g)].map(x => x[1]))) {
      if (f === parent) continue;
      add(f, parent, null, `--${f} 只在 --${parent}=on 的分支里被读，开关没开时填了没用`);
    }
  }
  // 同一组别重复登记
  const dedup = [];
  for (const item of out) {
    const key = item.kind + ':' + item.flags.slice().sort().join(',') + ':' + (item.requires || '');
    if (!dedup.some(x => x.key === key)) dedup.push({ key, item });
  }
  return dedup.map(x => x.item);
}

function deriveCase(c, usage) {
  const body = c.body;
  let maxPos = 0;
  for (const m of body.matchAll(/\ba([1-9])\b/g)) maxPos = Math.max(maxPos, Number(m[1]));
  for (const m of body.matchAll(/process\.argv\[(\d+)\]/g)) {
    const k = Number(m[1]);
    if (k >= 3) maxPos = Math.max(maxPos, k - 2);
  }
  // 文档 usage 里真正的位置参数 = 第一个 `--` 之前、形如 <x> / [x] 的占位符；方括号是可选
  const usageTokens = (usage || '').split(/\s+/).filter(Boolean);
  let angleCount = 0;
  const optionalIdx = new Set();
  const posNames = [];
  for (const t of usageTokens) {
    if (t.startsWith('--') || t.startsWith('-')) break;
    const bare = t.replace(/,/g, '');
    if (/^<[^>]+>$/.test(bare)) { angleCount++; posNames.push(bare.slice(1, -1)); }
    else if (/^\[[^\]]+\]$/.test(bare)) {
      const inner = bare.slice(1, -1);
      if (inner.startsWith('-')) break; // [--flag] 是旗标，不是位置参数
      angleCount++; optionalIdx.add(angleCount); posNames.push(inner);
    }
    // 其它词（命令名、说明性文字）跳过，不算位置参数
  }
  maxPos = Math.max(maxPos, angleCount);
  const positional = [];
  for (let n = 1; n <= maxPos; n++) {
    const guard = new RegExp(`!a${n}\\b`).test(body)
      || new RegExp(`!process\\.argv\\[${n + 2}\\]`).test(body);
    const fromDoc = n <= angleCount;
    const optional = optionalIdx.has(n);
    positional.push({
      index: n,
      name: posNames[n - 1] || null,
      required: guard || (fromDoc && !optional),
      requiredSource: guard ? 'guard' : (fromDoc ? (optional ? 'doc-usage-optional' : 'doc-usage') : 'unknown')
    });
  }
  // 写操作：显式 method，或调了会写的 helper
  const explicitMethod = WRITE_METHOD.exec(body);
  let viaHelper = null;
  if (!explicitMethod) {
    for (const m of body.matchAll(/\b(\w+)\s*\(/g)) {
      if (writeFns.has(m[1])) { viaHelper = m[1]; break; }
    }
  }
  const write = !!explicitMethod || !!viaHelper;
  const destructive = /^(delete|remove|revoke|abort|kick|unpublish|rm|delete-)/i.test(c.name);
  return {
    positional,
    flags: deriveFlags(body),
    constraints: deriveConstraints(body),
    write,
    writeSource: explicitMethod ? 'method' : (viaHelper ? 'helper:' + viaHelper : null),
    destructive,
    sourceLine: c.start
  };
}

// ---------- 3. 从 commands.md 取 usage/说明 ----------
const cmdsTxt = fs.readFileSync(CMDS, 'utf8');
const docEntries = {};
{
  const lines = cmdsTxt.split(/\r?\n/);
  let cur = null;
  for (const line of lines) {
    const h = /^- \*\*`([^`]+)`\*\* — (.+)$/.exec(line);
    if (h) {
      cur = { usage: h[2].trim(), flagsText: null, summary: null };
      docEntries[h[1]] = cur;
      continue;
    }
    if (!cur) continue;
    const f = /^\s*旗标：(.+)$/.exec(line);
    if (f) { cur.flagsText = f[1].trim(); continue; }
    const s = /^\s*说明：(.+)$/.exec(line);
    if (s) { cur.summary = s[1].trim(); continue; }
    if (/^- \*\*/.test(line)) cur = null;
  }
}

// ---------- 4. 分组：help/*.md 里出现过该命令即归该组 ----------
const groupDocs = [];
if (fs.existsSync(HELP)) {
  for (const f of fs.readdirSync(HELP)) {
    if (!f.endsWith('.md')) continue;
    groupDocs.push({ group: f.replace(/\.md$/, ''), text: fs.readFileSync(path.join(HELP, f), 'utf8') });
  }
}
const PREFIX_GROUP = [
  [/^qz-|^quiz|^publish-quiz|^import-word/, '测验'],
  [/^deck-|^publish-deck/, '课件'],
  [/^track-|^schedule-|^spaced/, '轨迹与课表'],
  [/^group-|^activity|^review/, '活动与复习'],
  [/^class(room)?-|^students|^student-|^progress|^classroom|^clone/, '班级'],
  [/^voice|^agent|^voices/, '语音与智能体'],
  [/^video/, '视频'],
  [/^structure|^add-|^delete-|^rename|^move-|^copy-|^course/, '课程结构'],
  [/^publish-|^course-perm|^course-cover|^course-settings/, '课程设置与发布'],
  [/^fs-|^live|^inbox|^msg|^notice|^board|^console/, '课堂与学情'],
];

function groupOf(name) {
  if (name === 'schema' || name === 'resolve') return { group: '元命令', inferred: false };
  if (name === 'deck-add-page') return { group: '课件', inferred: false };
  for (const g of groupDocs) {
    if (new RegExp('`' + name.replace(/-/g, '\\-') + '[,` ]').test(g.text) || g.text.includes('`' + name + ' ')) {
      return { group: g.group, inferred: false };
    }
  }
  for (const [re, group] of PREFIX_GROUP) if (re.test(name)) return { group, inferred: true };
  return { group: null, inferred: true };
}

// ---------- 4.5 枚举：值域从三处取，不手写清单 ----------
// ① aliases.json 的 objects/pages 规范名（老师口语归一的目标值，本来就是平台的合法枚举）
// ② 源码里的字符串常量数组（QUIZ_TYPES / AGENT_ROLES …）
// ③ 文档里的等式写法（stage=小学|初中|高中、subjectCode=语文|数学…）
const enums = {};
function cleanVal(v) {
  let s = String(v).trim();
  s = s.replace(/\\/g, '').replace(/`/g, '').replace(/[\[\]]/g, '');
  s = s.replace(/^['"]|['"]$/g, '');
  s = s.replace(/（[^）]*$/g, '');          // 括号没闭合：截掉（后半句是解释）
  s = s.replace(/[（(][^）)]*[）)]$/g, m => (/必须|例如|不能|表示|默认/.test(m) ? '' : m));
  s = s.replace(/[。，,；;、]+$/g, '').trim(); // 只去标点，保留收尾的 ）
  return s;
}
const ENUM_RANK = { alias: 3, code: 2, doc: 1 };
function addEnum(field, values, source, note) {
  if (!field || !Array.isArray(values)) return;
  const vs = [...new Set(values.map(cleanVal).filter(v => v && v.length <= 24 && !v.includes('=') && !v.includes('<')))];
  if (vs.length < 2) return;
  const cur = enums[field];
  if (!cur || ENUM_RANK[source] > ENUM_RANK[cur.source]) enums[field] = { values: vs, source, note: note || null };
}
{
  // ① 别名表：objects 的规范名是 moduleType 的真实取值，pages 的规范名是页型
  try {
    const al = JSON.parse(fs.readFileSync(path.join(ROOT, 'aliases.json'), 'utf8'));
    const canon = obj => [...new Set(Object.values(obj || {}).filter(v => typeof v === 'string'))];
    addEnum('moduleType', canon(al.objects), 'alias', 'aliases.json objects 归一后的规范名');
    addEnum('pageType', canon(al.pages), 'alias', 'aliases.json pages 归一后的规范名');
  } catch { /* 没有别名表就跳过，不臆造 */ }
  // ② 源码常量数组：const X = ['a','b',...] → 名字按 X 转小驼峰（末段去复数 S）
  const enumName = (constName) => {
    const parts = constName.toLowerCase().split('_').filter(Boolean);
    if (parts.length === 1) return parts[0];
    const last = parts.pop().replace(/s$/, '');
    return parts[0] + last.charAt(0).toUpperCase() + last.slice(1);
  };
  for (const file of fs.readdirSync(ROOT)) {
    if (!file.endsWith('.js') || file === 'gen-schema.js') continue;
    const txt = fs.readFileSync(path.join(ROOT, file), 'utf8');
    for (const m of txt.matchAll(/const\s+([A-Z][A-Z0-9_]{2,})\s*=\s*\[([^\]]*)\]/g)) {
      if (/[{}]/.test(m[2])) continue;            // 数组里有对象/模板，不是纯枚举
      const items = [...m[2].matchAll(/'([^']+)'/g)].map(x => x[1]);
      const slots = m[2].split(',').map(s => s.trim()).filter(Boolean).length;
      if (items.length === 0 || items.length !== slots) continue; // 有非字符串元素，跳过
      addEnum(enumName(m[1]), items, 'code', `${file} 的 ${m[1]}`);
    }
  }
  // ③ 文档等式：field=v1|v2|v3（值里带空格/等号的不算，避免把说明句当枚举）
  const PROSE_ENUM = /([A-Za-z][A-Za-z0-9_]{1,24})\s*=\s*([^=<>；;，,。\s|｜`\\[\]]+(?:[|｜][^=<>；;，,。\s`\\[\]]+)+)/g;
  const proseSources = [];
  for (const doc of Object.values(docEntries)) if (doc.summary) proseSources.push(doc.summary);
  for (const g of groupDocs) proseSources.push(g.text);
  for (const text of proseSources) {
    for (const m of text.matchAll(PROSE_ENUM)) addEnum(m[1], m[2].split(/[|｜]/), 'doc');
  }
}


// ---------- 4.6 旗标语义：同名不同义的旗标（--type）要能区分 ----------
// 只看代码证据，不猜：① 值落进哪个属性（moduleType: opt('type')）② 分支里出现了哪个枚举集的字面量
// ③ 分支上下文词（quiz/module/page/agent）。都没有就给 null，让 agent 知道这里确实没证据。
function flagMeaning(flag, body) {
  const esc = flag.replace(/-/g, '\\-');
  for (const m of body.matchAll(new RegExp(`(\\w+)\\s*[:=]\\s*opt\\(\\s*'${esc}'\\s*\\)`, 'g'))) {
    if (enums[m[1]] && m[1] !== flag) return { meaning: m[1], meaningSource: 'prop' };
  }
  // 字面量要贴着这个旗标出现，否则整条分支里任何一个枚举值都会把别的旗标污染
  const sites = [...body.matchAll(new RegExp(`opt\\(\\s*'${esc}'\\s*\\)`, 'g'))].map(m => m.index);
  let best = null;
  if (sites.length) {
    for (const [key, e] of Object.entries(enums)) {
      let n = 0;
      for (const v of e.values) {
        if (v.length < 3) continue;
        for (const q of [`'${v}'`, `"${v}"`]) {
          let at = body.indexOf(q);
          while (at >= 0) {
            if (sites.some(s => Math.abs(at - s) <= 30)) { n++; break; }
            at = body.indexOf(q, at + 1);
          }
        }
      }
      if (n && (!best || n > best.n)) best = { key, n };
    }
  }
  if (best) return { meaning: best.key, meaningSource: 'literal' };
  // 上下文词只给“名字本身就是泛称”的旗标兜底，别把 --dry 也算成语义
  const GENERIC = new Set(['type', 'kind']);
  if (GENERIC.has(flag)) {
    for (const [word, key] of [['quiz', 'quizType'], ['module', 'moduleType'], ['page', 'pageType'], ['agent', 'agentRole']]) {
      if (enums[key] && new RegExp(`\\b${word}`, 'i').test(body)) return { meaning: key, meaningSource: 'context' };
    }
  }
  return { meaning: null, meaningSource: null };
}

const commands = {};
const audit = { noDoc: [], noGroup: [], positionalOnly: [], verbButRead: [], noPositional: [], missingCase: [], docOnly: [] };

for (const c of cases) {
 for (const name of c.names) {
  const doc = docEntries[name] || {};
  const d = deriveCase({ name, body: c.body, start: c.start }, doc.usage);
  const g = groupOf(name);
  const docFlagNames = [];
  if (doc.flagsText) {
    for (const m of doc.flagsText.matchAll(/`--([a-z0-9-]+)`/g)) docFlagNames.push(m[1]);
    for (const m of doc.flagsText.matchAll(/--([a-z0-9-]+)/g)) docFlagNames.push(m[1]);
  }
  const flags = [...new Set([...d.flags.map(f => f.name), ...docFlagNames])]
    .map(n => {
      const fromCode = d.flags.find(f => f.name === n);
      const f = { name: n, takesValue: fromCode ? fromCode.takesValue : true, kind: fromCode ? fromCode.kind : 'text', source: fromCode ? 'code' : 'doc' };
      if (fromCode && fromCode.format) f.format = fromCode.format;
      return f;
    });
  // 旗标语义只在“名字本身说不清”时补（--type / --kind），名字唯一的不加赘述
  for (const f of flags) {
    const m = flagMeaning(f.name, c.body);
    if (!m.meaning) continue;
    if (m.meaning !== f.name) Object.assign(f, m);
    if (enums[m.meaning]) { f.values = enums[m.meaning].values; f.valuesSource = enums[m.meaning].source; }
  }

  // 这条命令自己的值域：字段名对上位置参数名/旗标名，或旗标语义指向的枚举，都要带上
  const cmdEnums = {};
  for (const [field, e] of Object.entries(enums)) {
    const hitPos = d.positional.some(p => p.name === field);
    const hitFlag = flags.some(f => f.name === field || f.meaning === field);
    if (hitPos || hitFlag) cmdEnums[field] = { values: e.values, source: e.source };
  }

  const entry = {
    name,
    group: g.group,
    groupInferred: g.inferred,
    usage: doc.usage || null,
    summary: doc.summary || null,
    positional: d.positional,
    flags,
    constraints: d.constraints,
    enums: cmdEnums,
    write: d.write,
    writeSource: d.writeSource,
    destructive: d.destructive,
    sourceLine: d.sourceLine
  };
  commands[name] = entry;
  if (!doc.usage) audit.noDoc.push(name);
  if (!g.group || g.inferred) audit.noGroup.push(name);
  if (!flags.length) audit.positionalOnly.push(name);
  if (!d.write && VERB.test(name)) audit.verbButRead.push(name);
  if (!d.positional.length) audit.noPositional.push(name);
 }
}

// 文档与源码的差集：文档有但代码里没有 case（可能是旧名），代码里有但文档没写
for (const name of Object.keys(docEntries)) if (!commands[name]) audit.missingCase.push(name);
for (const name of Object.keys(commands)) if (!docEntries[name]) audit.docOnly.push(name);

const schema = {
  meta: {
    version: 'reach-cli-schema/v1',
    generatedFrom: path.basename(SRC),
    sourceBytes: fs.statSync(SRC).size,
    sourceLines: srcLines.length,
    commands: Object.keys(commands).length,
    writeCommands: Object.values(commands).filter(c => c.write).length,
    enumSets: Object.keys(enums).length,
    generatedAt: new Date().toISOString(),
    note: '由 gen-schema.js 从源码分支推导；positional.required / flags 以 source 标注 code|doc，未推导出的进 audit 不臆造。'
  },
  enums,
  commands,
  audit
};

fs.writeFileSync(OUT, JSON.stringify(schema, null, 2), 'utf8');
console.log(`命令 ${schema.meta.commands} 条，写操作 ${schema.meta.writeCommands} 条，枚举集 ${schema.meta.enumSets} 个 → ${OUT}`);
for (const [k, v] of Object.entries(audit)) {
  if (v.length) console.log(`  ${k}: ${v.length} 条 ${v.slice(0, 8).join(', ')}${v.length > 8 ? ' …' : ''}`);
}
if (process.argv.includes('--check')) {
  const bad = audit.noGroup.length + audit.verbButRead.length;
  process.exit(bad ? 1 : 0);
}
