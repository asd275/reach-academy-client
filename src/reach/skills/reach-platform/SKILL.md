---
name: reach-platform
description: "无垠学堂平台的对象模型与能力边界。任务涉及建课、改课、给课件加页、出题/测验、小组活动、间隔复习、学习轨迹、班级名单、学情、配音或智能体时，先加载我。我写明：五种模块类型；课件页三种——幻灯片 / 测验 / GenUI 互动（课件里可直接放题，不必另建测验节点）；课件内容由老师自己的 course-studio 经 `deck-gen` 整课生成（产物直接是平台 slide）、`deck-replace` 整篇回写，`deck-build` 仅在没有 Python/key 时兜底，也可走一键备课或上传已有 PPT；`deck-add-page` 能在任意位置插一页幻灯片（整篇回写 rematerialize，非页级 CRUD）；平台没有学案、教案、跨课程题库。老师用大白话（学案/小测/讲一练一/我的声音）时按 tools/aliases.json 归一再动手，不反问术语。不加载就靠猜，会撞 Unsupported module type 或白跑。"
---

# 无垠学堂平台 · 能力边界

这份文件只回答：**平台有什么对象、没有什么、内容怎么产生、界面词对应哪个命令**。
具体参数不在这里，动手前用 `reach_cli help <组>` 取。

> 每条结论都注明了来源。2026-12-12 这一版是拿真实数据核过的（30 门课、47 份课件文档），不是凭界面印象写的。
>
> **参数不齐就别动手**：老师说"建个课""加个测验"但没给齐关键项时，先加载 `reach-intake`——按 `reach_cli help <组>` 盘出这次调用要填的字段与平台现值，只对"读不到、猜错代价高"的项用 `ask_user_question` 问一次，别套默认值开工。

## 一、对象模型

```
课程 course
 └ 章 chapter
    └ 节 section
       └ 模块节点 module
```

模块可以挂在节下，也可以直接挂章或课程根（`add-node` 的 `parentNodeId` 传 `-`）。

## 二、模块类型只有五种

`moduleType` 原样透传给平台。实测传错值，平台直接拒：`Unsupported module type: mycrazytype`。

| 界面名 | moduleType | 里面是什么 |
|---|---|---|
| 课件 | `reach-deck` | 多页场景（幻灯片 / 互动 / 测验页）+ 讲稿 + 音频 |
| 测验 | `quiz` | 题目的集合，**独立节点**，用于整节测验/作业 |
| 视频 | `video` | 上传的视频 + 字幕 |
| 小组活动 | `group-collaboration` | 任务 + 评分维度 + 人数 + 截止 |
| 间隔复习 | `spaced-review` | 按天重复出题；接口与测验共用 quiz 那一套 |

## 三、课件页有三种，测验页真实存在

课件文档是 `reach-deck-document/v2`，`pages` 里每页有 **`sceneType`**，实测出现三种：

| sceneType | 界面叫 | 数据在哪 | schema |
|---|---|---|---|
| `slide` | 幻灯片 | `nativeSlides` 数组（elements 图形/文字） | `reach-deck-slide/v2` |
| `quiz` | 测验（官方页型名，编辑器里就叫"测验"） | 该页 `scene.content.questions`（题干/答案/分值/附件题干） | `reach-quiz-scene/v1` |
| `interactive` | GenUI 互动 | 该页 `scene.documentHtml`（一段 HTML 场景，编辑器里靠"上传 HTML"导入） | `reach-interactive-scene/v2` |

> 官方手册《无垠学堂教师操作手册》3.4 节原文：「点击 ppt 页面之间的 + 号，选择新增页面类型即可新增（幻灯片/测验/GenUI 互动）」——三种页型是平台自己写明的。

**课件里可以直接放题目**：实测 5 份课件含 quiz 页，其中一份 78 页里夹了 40 多个。所以"课中间做题"有两条路，都成立——课件里插 quiz 页，或另建 quiz 节点；不要断言哪条不存在。

`nativeSlides` 只对应 `slide` 页，页数和 nativeSlides 数不必相等（实测 9 页 / 5 个 nativeSlides）。

## 四、课件内容是怎么产生的（最容易卡住）

**写页面有两条入口，都走同一条落库路径。** 平台没有页级 CRUD（`POST /workspace/pages` 实测 404，`PUT/PATCH /workspace/pages/{id}` 走 catch-all）；编辑器"点 + 号加页"实际是**整篇回写** `POST /api/reach-deck/workspace/rematerialize?<六字段>&moduleTitle=`，body 为 `{document, expectedDraftRevision, expectedContentDigest}`。命令行两条：

- `deck-add-page`：只插一页（空白页 / 复制某页内容）。实测 2026-12-12 在副本课件上 45→49 页全 200，编辑器刷新后可见、页序正确。
- `deck-gen`：**整课生成的正路**，调老师自己的 `reach-ai-bridge/course-studio`（`course-site/run_native.py`：大纲 → 逐页生成 → 渲染 native slide → 几何门多轮修复），产物直接是平台 slide JSON（`course-site/static/native/*.json`），不是 HTML。约 25–75 秒/页，要 Python + `course-site/config.json` 的 DeepSeek key。
- `deck-build` + `deck-replace`：兜底与回写。`deck-build` 把内容 JSON 在本地编译成 native slide（机器上没有 Python/key 时才用），`deck-replace` 换掉全部幻灯片页、保留测验/互动页、写完自动回读校验。实测 2026-12-12：4 页 course-studio 生成稿 `deck-gen` 77 秒出、`deck-replace` 回写副本课件成功，110 元素，渲染与版式正常。

它的边界要说准：
- 能：从零攒一整套幻灯片；往任意位置插一页；保留模块里的 quiz / interactive 页（默认挪到末尾）。
- 不能：在原页里增删元素（元素级编辑走界面"属性"，或 DeckSmith 提案→审批）；不能直接造 quiz / interactive 页（那两种页型 `scene` 结构不同，模板得从已有页复制）；不能只改一句话再回写——要么整页重做，要么界面改。
- 整篇回写是**破坏性覆盖**：拿旧 `expectedDraftRevision` / `expectedContentDigest` 回写会被拒；中途若有人在界面改了同一份文档，回写会冲掉——先读最新再写，第一次走副本。

读用 `deck-doc` / `pages` / `preview`，发布用 `publish-deck`，重生成讲稿用 `narration`。`deck-replace` 是"整份换页"，不是"替换文字"；改少量文字用 `deck.js replace`（离线工具）或界面。

产出课件内容有五条路（第 1 条是老师自己的生成器，2 是客户端兜底，3–4 是平台 AI 生成，5 是界面手工做）：

1. **course-studio 生成**（正路）：一句话课题 → `deck-gen "课题" --pages=N`（可加 `--push=<ids.json>` 一步到草稿）→ `narration`。生成器就是老师仓库里的 `course-studio`，客户端只做回写、配音、验收。细节见 `reach-slide` skill。
2. **客户端兜底编译**：没有 Python 或没有 DeepSeek key 时，模型写内容 JSON → `deck-build` → `deck-replace` → `narration`。零额度，但版式与文案自己写。
3. **一键备课**：`reach_prep_new` 在隔离区建草稿 → 平台 AI 生成整门课（课时计划 + 课件，默认就是 slide / quiz / GenUI 互动 混排）→ 确认后 `reach_prep_apply` 落进课程。全自动，但版式与文案由平台定。
4. 平台上跑着的生成任务：`/api/reach-deck/generation/<jobId>` 可查进度。对应界面上「从零生成互动课件」的四步：教学设计 → 分页大纲 → Deck 工作台 → 生成完成。
5. **上传已有 PPT / Deck 工作台手工改**：上传 PPT 界面上有、CLI 没有（模块编辑页 → 右侧箭头 → 「上传我的 PPT 以开始」→ 「导入并生成讲稿、音频和动画」），127 条里没有；手工改页则点 + 号选页型、走"属性"、DeckSmith 对话。

接到"做一节课件"时：从零做走 1；没有 Python/key 走 2；要平台风格走 3；现成课件加一页用 `deck-add-page`；整份重做走 1 的回写+配音。

## 五、测验：两种用法别混

- **课件里的 quiz 页**：一节课中间的小测，跟着课件走，学生看到第 3 页就作答。可设题型/分值/多题，可上传附件当题干，也能让 DeckSmith 直接生成题。
- **独立的 quiz 节点**（界面叫"课后测验模块"）：整节作业/考试，有自己的草稿、附卷（`qz-variant`，界面上是"多份试卷"）、发布（`publish-quiz`）、批阅（教师批阅 / AI 批阅）、限时作答、切屏检测。

题目只存在于某个 quiz 页或某个 quiz 节点内部，**没有跨课程的独立题库对象**。要找题，先定位那个容器。

往 quiz 节点灌题有三条通路，别自己编：`qz-add <courseId> <nodeId> <specs.json>`（手写题目规格）、`import-word <courseId> <nodeId> <file.docx> [--mode=fast|smart]`（从 Word 导入，fast 快速 / smart 智能解析，可 `--pick` 选第几题）、界面上「手动导入题目 / 学科网快速导入 / 智能解析」。

## 六、平台没有的对象

- **学案**：127 条命令里没有任何学案入口，官方手册 114 页全文也没有出现"学案"二字。能做的只有从课件导出 PDF，或另建一份 `reach-deck`。
- **教案**：不是平台对象。手册里"教案"只出现一次，位置是「PPT 辅助生成功能：上传教案/PPT/练习题目，辅助生成」——它是**喂给 AI 的素材**，不是可以建、可以发、可以推给学生的对象。
- **跨课程题库**：手册与命令表都没有。

> 这一节是"没有对应命令、界面与官方手册里也没有"级别的结论，**不是"平台绝无此物"**。若你发现别处能建，先改这份文件。

## 七、教师一句话落到哪

| 教师说 | 落到 |
|---|---|
| 备一节课 / 做一节课 | 课程 → 节 → 模块；内容走一键备课 |
| 课中间加一道随堂题 | 在现有课件里插 quiz 页（编辑器里叫"测验"页） |
| 把现成 PPT 变成课件 | 界面「上传我的 PPT」→ 解析并预览 → 导入并生成讲稿音频；CLI 无此命令 |
| 加练习 / 整节作业 | 建 quiz 节点：`add-node <courseId> quiz <节id> <标题>` → `qz-add` |
| 改课件某一页的字 | `deck-replace`（批量替换文字），不是重建页面 |
| 布置测验 / 考试 | quiz 节点 + `publish-quiz`（可先 `qz-variant` 出附卷） |
| 小组讨论 / 合作任务 | `group-collaboration` 节点 |
| 每天或隔几天复习 | `spaced-review` 节点（要平台侧先有内容，`sr-set` 才能设天数） |
| 看学生完成情况 | `progress` / `board` / `reviews` |
| 排到班里去 | 学习轨迹：`track-template` → `track-assign` → `plan-*` |
| 改班级名单 | `class-*` |
| 做声音 / 数字人 | `voice-*` / `agent-*` |
| 排课表 | `timetable` / `tt-*` |

## 七·一 老师不用改说辞：口语归一到对象再动手

老师不会说 `moduleType`，说的是「学案」「小测」「贴段视频」「讲一练一」「我自己的声音」，也可能带方言。**不许反问"你说的学案在平台上是哪种形态"，也不许要求老师改用专业词**——那等于让他改说辞，不现实。

现成的表在 `tools/aliases.json`（16 条意图、34 个对象别名，带正则兜底）。一条命令就能拿到落点与动作：

```
node platform-client.js resolve "这节加个学案，发给学生自己看"
→ { id: "worksheet", target: "平台无「学案」对象 → 落到 reach-deck（自学用课件…）",
    steps: [...], tell_teacher: "...", still_need: "" }
```

最容易被说歪的几组，先记住落点：

| 老师原话 | 落到 | 别做 |
|---|---|---|
| 学案 / 导学案 / 学习单 / 讲义 | 自学用课件（讲解 + 填空 + 小节测），可导 PDF | 别答"平台没有学案"就停手，别反问形态 |
| 教案 / 教学设计 | 备课输入（写进提示词，或产出一份 Markdown） | 别当模块建 |
| 随堂 / 课中间插一道 / 讲一练一 | 课件 quiz 页，或在该节下建 quiz 节点 | 别新建课程；别声称能直接插进现成课件 |
| 作业 / 练一练 | quiz 节点（课后测验模块） | 别做成课件里的 quiz 页 |
| 考试 / 单元测 | quiz 节点 + 附卷 + 限时 | 同上 |
| 找题 / 来十道 | 现有 quiz 页或 quiz 节点内加题 | 别找"公共题库"（不存在） |
| 我自己的声音 / 配音 | `voice-*` 音色（没训过就先 `voice-train`） | 别默认改用系统音色 |
| 加两个学生 / 名单 | `class-*` | 别新建课程 |

原则：**先归一 → 直接动手 → 一句话说明「我按 X 做的」**。只有真的二选一会改变结果时才问，而且问的是选择（"重新备课，还是加个随堂测验节点"），不是术语（"你的学案是哪种形态"）。

## 八、动手前的三步

1. 先判"能不能做、叫什么"——看本文件；**说法不像术语（学案/小测/贴段视频/讲一练一）就先 `platform-client.js resolve "<老师原话>"`**，别自己猜也别反问。
2. 再查"这一类怎么用"——`reach_cli help <组>`。不带组名返回 11 个组：结构 / 课程 / 课件 / 测验 / 视频 / 活动 / 班级 / 课堂 / 轨迹 / 语音 / 广场。
3. 最后查单条参数——`reach_cli <命令> --help`，或直接执行（写操作先用 `--dry` 预演）。

**不要把 127 条命令整份读进上下文**：约 1.5 万 token，按组读不会漏、全表扫会漏。

## 九、常见的错法（看到自己这样，停下来）

- 猜 `moduleType` 写 `deck` / `courseware` / `lesson` → 平台回 `Unsupported module type`。
- 断言"课件里没有测验页" → 有，`sceneType: quiz`。
- 找"往课件里插页"的命令却去走一键备课 → 现成课件加一页用 `deck-add-page`，别重建整份课件。
- 找"学案"入口 → 没有这个对象；但**别把这句话当答复**，归一成自学课件（讲解 + 填空 + 小节测）后直接做。
- 反问"你说的学案/讲义是哪种形态" → 老师在教的是课，不是在填平台术语表；先归一、先动手、再说明理解。
- 一上来就 `reach_api` 乱打接口猜路径 → 先走 CLI，CLI 才对得上平台。
- 用户说"加个练习"，直接新建课程 → 应该加在已有容器里（课件 quiz 页或 quiz 节点）。


