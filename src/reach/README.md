# reach 运行时源码

这里的文件是客户端**自己运行时要用的那一套**，组装时整目录复制到成品的 `resources/reach/`。运行时链路完全闭合在本客户端内，不依赖任何外部仓库或外部进程。

## 链路

1. `src/reach-host.mjs` 启动时 spawn `reach/bridge/server.js`，占用 `127.0.0.1:8787`
2. 宿主往 DSH 的 `profiles/desktop/cordis.patch.yml` 注入 `mcp-reach`（stdio 启 `reach/mcp/server.js`）
3. MCP 的 14 个工具（`reach_cli` / `reach_api` / `reach_tree` / `reach_quiz_draft` …）产生命令，`platform-client.js` 把命令翻译成 `{path, method, body}`
4. 请求打到内置桥 `8787/tool/api`，桥经 ws 转给 `src/reach-shell-plugin.cjs`，壳插件在已登录页面里带 cookie 发出
5. 返回沿原路回给 agent

## 文件

| 路径 | 作用 |
|---|---|
| `mcp/server.js` | MCP 服务，14 个工具；`reach_cli` 把 126 条子命令转成对 `tools/platform-client.js` 的 execFile |
| `bridge/server.js` | 本机桥，`/tool/<name>` 转发到壳插件，`/sink` 落大文件，`/health` 探活 |
| `tools/platform-client.js` | 126 条平台命令的真实实现（3,544 行），唯一权威定义 |
| `tools/deck*.js`、`native-pages.js`、`structure.js`、`quiz-import.js`、`prep-export.js` | deck 渲染 / 原生页 / 结构树 / 试题导入 / 备课导出等辅助脚本，由 `reach_cli` 调用 |
| `tools/deck-style.example.json` | deck 样式示例 |

## commands.md 不放这里

`tools/commands.md` 是 agent 每次调 `reach_cli` 时读的参数手册，**不在本目录保存副本**，避免与 `docs/命令行手册.md` 出现两份。组装时复制：

```
copy docs\命令行手册.md  →  resources\reach\tools\commands.md
```

手册内容由 `platform-client.js` 源码推导，改命令就要同步重生成手册。

## 改命令的正确顺序

1. 改 `tools/platform-client.js`
2. 重新推导手册，覆盖 `docs/命令行手册.md`
3. 复制到成品 `resources/reach/`（或整目录重跑组装）
4. 起壳实测该命令，确认真调用通过

## 来源

初始版本一次性迁自 `reach-ai-bridge`（`pipeline/platform-client.js`、`mcp/server.js`、`bridge/server.js` 及 `tools/`）。迁移时三者哈希与上游一致。此后**以本目录为准**，上游不再作为更新源。

