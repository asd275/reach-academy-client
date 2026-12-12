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
| `interactive` | 互动 | 该页 `scene.documentHtml`（一段 HTML 场景） | `reach-interactive-scene/v2` |
| `quiz` | 测验页 | 该页 `scene.content.questions`（题干/答案/解析/填空） | `reach-quiz-scene/v1` |

> 证据等级：真实 document。5 份课件含 quiz 页，其中一份 78 页里夹了 40 多个。

**课件里可以直接放题目**。想在课中间做题有两条路，都成立：课件里插 quiz 页，或另建 quiz 节点（整节作业/考试用后者）。不要把"没有测验页"当成结论。

`nativeSlides` 只对应 `slide` 页，页数与 nativeSlides 数不必相等（实测 9 页 / 5 个 nativeSlides）。

## 三、课件内容是怎么产生的（最容易卡住的地方）

**121 条命令里没有"往课件写页面"的入口。** `deck-doc` / `pages` / `preview` 是读，`publish-deck` 是发布，`narration` 是重生成讲稿——没有一条能新建或改写页面。

产出课件内容只有三条路：

1. **一键备课**：`reach_prep_new` 在隔离区建草稿 → 平台 AI 生成整门课（课时计划 + 课件）→ `reach_prep_apply` 落进课程。推荐，agent 能全自动跑完。
2. 平台上跑着的生成任务：`/api/reach-deck/generation/<jobId>` 可查进度。
3. 老师在编辑器里手工做，或从别处导入 PPT。

接到"做一节课件"时不要去找写页面的命令，直接走 1。

## 四、平台没有的对象（最常被误认的）

- **学案**：121 条命令里没有任何学案入口，教学台上也没见到这个对象。能做的只有从课件导出 PDF，或者另建一份 `reach-deck` 课件。不要在平台里找"学案页型/学案文档"。
- **教案**：同上，没有。
- 题目的归属：题目只存在于**某个 quiz 节点**里，没有跨课程的独立题库对象。要找题，先找到那个测验节点。

> 这一节是"没有对应命令、界面上也没见到"级别的结论，不是"平台绝无此物"。发现平台确实新增了，先改这份文件。

## 四、意图 → 对象（教师一句话落到哪）

| 教师说 | 落到 |
|---|---|
| 备一节课 / 做一节课 | 课程 → 节 → 若干模块（课件 + 测验 + 视频 + 活动） |
| 加练习 / 出题 | 随堂小题放进课件 quiz 页；整节作业用 quiz 节点：`add-node <courseId> quiz <节id> <标题>` + `qz-add` |
| 课件里加一页 | 页型见第二节：`slide` 幻灯片 / `interactive` 互动 / `quiz` 测验页 |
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
| 幻灯片 / 互动 / 测验页 | sceneType = slide / interactive / quiz |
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

不要把 121 条命令整份塞进上下文：59 KB、约 1.5 万 token，且按组读不会漏，检索会漏。
