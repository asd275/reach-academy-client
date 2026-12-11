// 校验：121 条命令是否都在 help 分组说明里出现过（防止分组漏项）
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const CMDS = path.join(ROOT, 'src', 'reach-console', 'commands.json');
const HELP = path.join(ROOT, 'src', 'reach', 'tools', 'help');

const cmds = JSON.parse(fs.readFileSync(CMDS, 'utf8')).commands.map(c => c.cmd);
const files = fs.readdirSync(HELP).filter(f => f.endsWith('.md'));
const text = files.map(f => fs.readFileSync(path.join(HELP, f), 'utf8')).join('\n');

const missing = cmds.filter(c => !new RegExp('`' + c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '([ `]|$)').test(text));
console.log('commands=' + cmds.length + '  helpFiles=' + files.length);
console.log(missing.length ? 'MISSING(' + missing.length + '): ' + missing.join(', ') : 'COVERAGE OK');
process.exit(missing.length ? 1 : 0);
