# 无垠学堂 · 定制客户端

把 DeepSeek Harness 桌面版改造成**教育场景专用客户端**：能对话，也能直接操作「无垠学堂」教师端（建课、出题、发轨道、批阅），中文界面、自有图标与登录态。

> 独立项目，**自包含**。平台 121 条命令、本机桥、MCP 全部以源码形式放在本仓库 `src/reach/`，组装时直接复制进成品；运行时不依赖任何外部仓库、不需要额外起服务。壳内宿主、渲染侧插件、品牌资产与启动脚本在 `src/` 与 `scripts/`。

## 这是什么

- **一个组装方案**：拿官方 DSH 桌面版的 `app` 目录，注入 `reach-host.mjs`，加上壳插件与图标，改名「无垠学堂」。
- **独立运行**：双击 exe 即用，不需要额外装浏览器扩展、不需要手动改配置文件。
- **自带登录态**：壳里用一个 `persist:reach-auth` 分区完成教师端登录，之后 121 条命令都有执行者。

## 这不是什么

诚实划界，避免误期待：

- **不是 DSH 的分支**。没有 fork 源码、没有重打包 `app.asar`（实测重打包体积翻倍且原生模块加载失败）。改的是解包后的 app 目录。
- **不含可执行文件**。`无垠学堂.exe` 与 Electron 运行时共 240 MB+，不进仓库，由组装脚本从你本机的 DSH 安装目录复制。
- **自带运行时源码**。`src/reach/` 里是平台 121 条命令的实现、本机桥与 MCP 服务，随客户端一起走；组装时从这个目录复制，不再从外部仓库取。桥进程也不用你手动起，宿主会自己拉起。

## 目录

| 路径 | 作用 |
|---|---|
| `src/reach-host.mjs` | Electron 主进程侧宿主：起窗口、确保登录态、连桥、给命令提供执行环境。由改过的 `lib/main.js` 末尾 `import()` 拉起，不改 DSH 原有逻辑 |
| `src/reach-shell-plugin.cjs` | 渲染侧插件：`ping / tabs / api / download / upload / dom` 六条指令。`upload` 负责把文件字节在页面内还原成 Blob 再按原 Content-Type 发出 |
| `src/reach/` | 运行时源码：`mcp/server.js`（14 个 MCP 工具）、`bridge/server.js`（8787 本机桥）、`tools/`（121 条命令实现与 deck/结构/试题辅助脚本）。组装时整目录复制到成品 `resources/reach/`，见 `src/reach/README.md` |
| `src/reach-console/` | 平台命令面板：`Ctrl+Shift+R` 呼出，121 条命令可搜、填表单执行，结果与 CLI 完全一致（同一份 `platform-client.js`）。命令清单由 `tools/parse-commands.js` 从 `docs/命令行手册.md` 生成 |
| `assets/reach-icon.png` `.ico` | 品牌图标（书页 + 金色星芒） |
| `scripts/启动无垠学堂.bat`、`创建桌面快捷方式.ps1` | 启动与快捷方式 |
| `scripts/mount-official-dsh/setup-reach-dsh.ps1` | A 阶段方案：不做出 exe，只往官方 DSH 的 `cordis.patch.yml` 注入 `mcp-reach`。从**本仓库** `src/reach/` 取文件，无需外部仓库 |
| `docs/定制客户端计划.md` | 完整实施清单：每步的实测数据、走过的弯路、被否掉的方案 |
| `docs/命令行手册.md` | 121 条平台命令的参数手册（由 reach-ai-bridge 的推导脚本生成） |

## 组装

1. 取官方 DeepSeek Harness 桌面版安装目录，复制整个 `app` 到 `resources/app`
2. 把 `src/reach-host.mjs`、`assets/reach-icon.*`、`src/reach-shell-plugin.cjs`、`src/reach-console/`（整个目录）放进 `resources/app/lib/`
3. 在 `resources/app/lib/main.js` 末尾追加一行动态 `import('./reach-host.mjs')`
4. 把本仓库 `src/reach/`（`bridge/`、`mcp/`、`tools/`）整体拷到 `resources/reach/`，再把 `docs/命令行手册.md` 复制成 `resources/reach/tools/commands.md`（MCP 调 `reach_cli` 时要读它）
5. 改标题与 i18n 文案为「无垠学堂」

细节与踩坑记录见 `docs/定制客户端计划.md`。

## 环境要求

- Windows x64
- Node ≥ 24.9（DSH 的 engine 要求）
- 首次启动需填 DeepSeek API Key
- 平台账号：`REACH_USER` / `REACH_PASS`，组织：`REACH_ORG`（三者为宿主环境变量，密码不落盘）

## 状态

组装与实测已完成：能起窗口、能登录、能对话，agent 可调用 121 条平台命令（实测 109 条跑到有意义返回）。尚未做安装包，当前是绿色版目录分发。

## 许可

MIT，见 `LICENSE`。DeepSeek Harness 本身按 MIT 发布，其名称与图标版权归原方所有；本仓库只包含改造侧代码与自绘图标。
