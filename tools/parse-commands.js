#!/usr/bin/env node
/**
 * 把 docs/命令行手册.md 解析成 src/reach-console/commands.json
 *
 * 为什么从手册解析而不是从 platform-client.js 反射：
 * 手册本身已经是从源码推导的（tools/gen-commands.js），是给人看的单源；
 * 再给面板单独维护一份命令表，必然漂移。
 *
 * 用法：node tools/parse-commands.js
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const MANUAL = path.join(ROOT, 'docs', '命令行手册.md');
const OUT = path.join(ROOT, 'src', 'reach-console', 'commands.json');

const text = fs.readFileSync(MANUAL, 'utf8');
const lines = text.split(/\r?\n/);

const items = [];
let cur = null;

const isFileArg = name =>
  /\.(json|docx|doc|png|jpg|jpeg|txt|csv)$/i.test(name) ||
  /(^|[-_])(file|path)([-_]|$)/i.test(name) ||
  /ids/i.test(name);

function parseArgs(usage) {
  const posArgs = [];
  // <x> 必填；[x] 可选；<题号|id> 这类带竖线的视为一个参数，名字取第一个
  const reqRe = /<([^<>]+)>/g;
  const optRe = /\[([^\[\]]+)\]/g;
  let m;
  while ((m = reqRe.exec(usage))) {
    const raw = m[1].trim();
    if (raw.startsWith('--')) continue;            // [--dry] 归旗标
    posArgs.push({ name: raw.split('|')[0], raw, required: true, file: isFileArg(raw) });
  }
  while ((m = optRe.exec(usage))) {
    const raw = m[1].trim();
    if (raw.startsWith('--')) continue;
    posArgs.push({ name: raw.split('|')[0], raw, required: false, file: isFileArg(raw) });
  }
  return posArgs;
}

function parseFlags(usage, flagLine) {
  const flags = [];
  const seen = new Set();
  const push = (name, takesValue) => {
    if (!name || name === '--' || seen.has(name)) return;
    seen.add(name);
    flags.push({ name, takesValue });
  };
  if (flagLine) {
    for (const m of flagLine.matchAll(/--([a-z0-9-]+)(=)?/g)) push('--' + m[1], !!m[2]);
  }
  for (const m of usage.matchAll(/--([a-z0-9-]+)(=)?/g)) push('--' + m[1], !!m[2]);
  return flags.map(f => ({ ...f, value: f.takesValue ? '' : true, enabled: !f.takesValue }));
}

for (const line of lines) {
  const head = line.match(/^-\s+\*\*`([^`]+)`\*\*\s+—\s*(.*)$/);
  if (head) {
    if (cur) items.push(cur);
    cur = {
      cmd: head[1].trim(),
      usage: head[2].trim(),
      args: [],
      flags: [],
      desc: '',
      notes: []
    };
    cur.args = parseArgs(head[2]);
    continue;
  }
  if (!cur) continue;
  const indented = line.match(/^\s+(\S.*)$/);
  if (!indented) continue;
  const body = indented[1].trim();
  if (body.startsWith('旗标：')) {
    cur.flags = parseFlags(cur.usage, body);
  } else if (body.startsWith('说明：')) {
    cur.desc = body.replace(/^说明：/, '').trim();
  } else if (body.startsWith('数据结构：')) {
    cur.notes.push(body.replace(/^数据结构：/, '').trim());
  }
}
if (cur) items.push(cur);

// 补全没有显式旗标行的命令
for (const it of items) {
  if (!it.flags.length) it.flags = parseFlags(it.usage, '');
  if (!it.desc) it.desc = '';
  it.fileArg = it.args.some(a => a.file);
}

const json = {
  source: 'docs/命令行手册.md',
  generatedAt: new Date().toISOString(),
  count: items.length,
  commands: items
};

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(json, null, 1), 'utf8');

console.log(`解析完成：${items.length} 条 -> ${OUT}`);
const bad = items.filter(i => !i.cmd || !i.usage);
if (bad.length) console.log('可疑条目:', bad.map(b => b.cmd).join(','));
