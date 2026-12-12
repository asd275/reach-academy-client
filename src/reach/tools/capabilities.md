# 平台能力目录（Level 1）

> 给 agent 开局读的一页。只回答三件事：**平台有什么对象、没有什么对象、界面上叫什么**。
> 具体参数不在这里，按名字去查 `docs/命令行手册.md` 或 `reach_cli help <组>`。
> 目标体积 1–2K token，任何新增内容都要先问"这条会不会让 agent 又去猜"。

## 一、对象模型

```
课程 course
 └ 章 chapter
    └ 节 section
       └ 模块节点 module
```

- 节点分三类：`章`、`节`、`模块`（`nodeType` = chapter / section / module）。
- 模块的 `moduleType` 是**平台枚举**，`add-node` 原样透传给平台。实测传错值平台直接拒：`Unsupported module type: mycrazytype`。已确认 5 种：

| 界面名 | moduleType | 里面是什么 | 关键命令 |
|---|---|---|---|
| 课件 | `reach-deck` | 多页幻灯片 + 讲稿 + 音频 + 动画 | `deck-doc` `pages` `narration` `publish-deck` |
| 测验 | `quiz` | 题目的集合，**独立节点** | `qz` `qz-add` `qz-variant` `publish-quiz` |
| 视频 | `video` | 上传的视频 + 字幕 | `video` `video-upload` `video-sub` |
| 小组活动 | `group-collaboration` | 任务 + 评分维度 + 人数 + 截止 | `gc` `gc-save` `gc-publish` |
| 间隔复习 | `spaced-review` | 按天重复出题 | `sr` `sr-set` |

- 模块可以挂在节下面，也可以直接挂在章或课程根（`add-node` 的 `parentNodeId` 传 `-`）。

## 二、课件（reach-deck）的页型：三种，测验页真实存在

数据层是 `reach-deck-document/v2`，`pages[]` 每页有 **`sceneType`**。实测（47 份真实课件文档）出现三种：

| sceneType | 界面叫 | 数据在哪 | schema |
|---|---|---|---|
| `slide` | 幻灯片 | `nativeSlides[]`（elements 图形/文字） | `reach-deck-slide/v2` |
| `quiz` | 测验（编辑器里就叫"测验"） | 该页 `scene.content.questions`（题干/答案/分值/附件题干） | `reach-quiz-scene/v1` |
| `interactive` | GenUI 互动 | 该页 `scene.documentHtml`（HTML 场景，界面靠"上传 HTML"导入） | `reach-interactive-scene/v2` |

> 证据等级：真实 document + 官方手册。手册 3.4 节原文：「点击 ppt 页面之间的 + 号，选择新增页面类型即可新增（幻灯片/测验/GenUI 互动）」。

**课件里可以直接放题目**。想在课中间做题有两条路，都成立：课件里插 quiz 页，或另建 quiz 节点（整节作业/考试用后者）。不要把"没有测验页"当成结论。

`nativeSlides` 只对应 `slide` 页，页数与 nativeSlides 数不必相等（实测 9 页 / 5 个 nativeSlides）。

## 三、课件内容是怎么产生的（最容易卡住的地方）

**整篇生成与回写都有命令了。** V1 经典链路走 `course-gen`：直接跑老师自己的 course-studio（workflow.py），同一次运行里 slide_emit.py 把课件 HTML 量成平台 native slide，再 `deck-replace` 回写。 `deck-gen` 调老师自己的 `course-studio`（`run_native.py`：大纲 → 逐页 → 渲染 native slide → 几何门多轮修复），产物直接是平台 slide JSON；`deck-replace` 把整份 deck 回写进模块草稿（保留测验/互动页、写完自动回读校验），`narration` 再逐页生成讲稿与配音。`deck-build` 只作为没有 Python / 没有 key 时的兜底编译。`deck-add-page` 仍是"只插一页"的轻量入口。逐页改正文还是整页重做，没有"改一句话"的接口。

产出课件内容有五条路：

1. **course-studio 生成**（正路）：一句话课题 → `course-gen "课题"`（V1 课件 HTML → `slide_emit.py` 量成平台 slide，草稿档几何门不过会自动重排该页）→ `deck-replace`（或 `course-gen ... --push=ids.json`）→ `narration`。生成器在仓库里就是 `vendor/course-studio`，客户端只负责回写、配音、验收，细节见 `reach-slide` skill。自由画布那条 `deck-gen` 仍可用，但版式只有一种卡片拼贴。
2. **客户端兜底编译**：没有 Python 或没有 DeepSeek key 时，模型写内容 JSON → `deck-build` → `deck-replace` → `narration`。零额度，但版式与文案要自己写。
3. **一键备课**：`reach_prep_new` 在隔离区建草稿 → 平台 AI 生成整门课（课时计划 + 课件）→ `reach_prep_apply` 落进课程。全自动，但版式与文案由平台定。
4. 平台上跑着的生成任务：`/api/reach-deck/generation/<jobId>` 可查进度。对应界面「从零生成互动课件」四步：教学设计 → 分页大纲 → Deck 工作台 → 完成。
5. **上传已有 PPT / Deck 工作台手工做**：上传 PPT 只在界面（模块编辑页 → 右侧箭头 → 「上传我的 PPT 以开始」→ 「导入并生成讲稿、音频和动画」），128 条命令里没有对应命令；手工做则点页面之间 + 号选页型。

接到"做一节课件"时：从零做走 1；没有 Python/key 走 2；要平台风格走 3；已有课件要加一页走 `deck-add-page`；整份重做走 1 的回写+配音两步。

## 四、平台没有的对象（最常被误认的）

- **学案**：128 条命令里没有任何学案入口，官方手册 114 页全文未出现"学案"。能做的只有从课件导出 PDF，或者另建一份 `reach-deck` 课件。不要在平台里找"学案页型/学案文档"。
- **教案**：不是平台对象。手册里"教案"只出现一次，是「PPT 辅助生成功能：上传教案/PPT/练习题目，辅助生成」——喂给 AI 的素材，不是可建可发的对象。
- 题目的归属：题目只存在于**某个 quiz 页**或**某个 quiz 节点**里，没有跨课程的独立题库对象。要找题，先找到那个容器。

> 这一节是"没有对应命令、界面与官方手册里也没有"级别的结论，不是"平台绝无此物"。发现平台确实新增了，先改这份文件。

## 四、意图 → 对象（教师一句话落到哪）

| 教师说 | 落到 |
|---|---|
| 备一节课 / 做一节课 | 课程 → 节 → 若干模块（课件 + 测验 + 视频 + 活动） |
| 加练习 / 出题 | 随堂小题放进课件 quiz 页；整节作业建 quiz 节点：`add-node <courseId> quiz <节id> <标题>` |
| 出题 / 导入题目 | `qz-add <specs.json>` 手写；`import-word <file.docx> --mode=fast\|smart` 从 Word 解析导入；界面另有「学科网快速导入」 |
| 课件里加一页 | 页型见第二节：`slide` 幻灯片 / `quiz` 测验 / `interactive` GenUI 互动 |
| 把现成 PPT 变课件 | 界面「上传我的 PPT」→ 解析并预览 → 导入并生成讲稿音频（CLI 无此命令） |
| 布置测验 / 考试 | quiz 节点 + `publish-quiz` |
| 小组讨论 / 合作任务 | `group-collaboration` 节点 |
| 每天/隔几天复习 | `spaced-review` 节点 + `sr-set --days=1,3,7` |
| 看学生完成情况 | `progress` / `board` / `reviews` |
| 排到班里去 | 学习轨迹：`track-template` → `track-assign` → `plan-*` |
| 改班级名单 | `class-*` |
| 做声音 / 数字人 | `voice-*` / `agent-*` |
| 排课表 | `timetable` / `tt-*` |

## 五、界面词 ↔ 命令词（对不上就查这张）

| 界面上叫 | 代码/命令里叫 |
|---|---|
| 课件 | `reach-deck`、`deck-*` |
| 幻灯片 / GenUI 互动 / 测验 | sceneType = slide / interactive / quiz |
| 测验 | `quiz`、`qz-*` |
| 讲稿 | narration / 台词 |
| 附卷 | `qz-variant`（另出一套同结构的卷） |
| 小组活动 | `group-collaboration`、`gc-*` |
| 间隔复习 | `spaced-review`、`sr-*` |
| 我的教学台 | reach-console / teacher |
| 学习轨迹 | track / template / plan |

## 六、查的顺序

1. 本文件 —— 判断"能不能做、叫什么"
2. `reach_cli help <组>` —— 这一组十来条怎么用（待建）
3. `docs/命令行手册.md` / `reach_cli <命令>` —— 完整参数

不要把 128 条命令整份塞进上下文：59 KB、约 1.5 万 token，且按组读不会漏，检索会漏。
## 七、老师的说法不用改（口语归一）

老师不会说术语，会说「学案」「讲课中间练一道」「贴段视频」「用我自己的声音」。先归一到对象，再动手，再一句话说明「我按 X 做的」；**不反问"你说的学案是哪种形态"**。

| 老师说 | 落到 | 不要做 |
|---|---|---|
| 学案 / 学习单 / 讲义 | 没有「学案」对象 → 自学用课件（讲解 + 填空 + 小节测），可导 PDF | 别答"没有"就停手，别反问形态 |
| 教案 / 教学设计 | 备课输入（提示词或 Markdown） | 别当模块建 |
| 随堂练 / 课中间插一道 | 课件 quiz 页（CLI 无写页命令）或该节下建 quiz 节点 | 别新建课程，别声称能直接插现成课件 |
| 作业 / 练一练 | quiz 节点（课后测验模块） | 别做成课件内 quiz 页 |
| 考试 / 单元测 | quiz 节点 + 附卷 + 限时 | 同上 |
| 找题 / 来十道 | 只在具体 quiz 页或节点里加 | 没有公共题库 |
| 我的声音 / 配音 | `voice-*`（没训过先 `voice-train`） | 别默认换系统音 |
| 加两个学生 / 名单 | `class-*` | 别新建课程 |

`reach_cli resolve "<老师原话>"` 直接返回落点、默认动作、该对老师说的那句话；全表在 `tools/aliases.json`。命中不了就按最接近的对象做，**不反问术语、不让老师换词**。



