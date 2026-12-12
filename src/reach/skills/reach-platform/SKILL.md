---
name: reach-platform
description: "无垠学堂平台的对象模型与能力边界。任务涉及建课、改课、给课件加页、出题/测验、小组活动、间隔复习、学习轨迹、班级名单、学情、配音或智能体时，先加载我。我写明：五种模块类型；课件页有三种 sceneType——幻灯片 slide、互动 interactive、测验页 quiz（课件里可以直接放题目，不必另建测验节点）；课件内容只能靠一键备课生成，121 条命令没有写页入口；平台没有学案、教案、跨课程题库。不加载就靠猜，会撞 Unsupported module type 或白跑。"
---

# 无垠学堂平台 · 能力边界

这份文件只回答：**平台有什么对象、没有什么、内容怎么产生、界面词对应哪个命令**。
具体参数不在这里，动手前用 `reach_cli help <组>` 取。

> 每条结论都注明了来源。2026-12-12 这一版是拿真实数据核过的（30 门课、47 份课件文档），不是凭界面印象写的。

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
| `interactive` | 互动 | 该页 `scene.documentHtml`（一段 HTML 场景） | `reach-interactive-scene/v2` |
| `quiz` | 测验页 | 该页 `scene.content.questions`（题干/答案/解析/填空） | `reach-quiz-scene/v1` |

**课件里可以直接放题目**：实测 5 份课件含 quiz 页，其中一份 78 页里夹了 40 多个。所以"课中间做题"有两条路，都成立——课件里插 quiz 页，或另建 quiz 节点；不要断言哪条不存在。

`nativeSlides` 只对应 `slide` 页，页数和 nativeSlides 数不必相等（实测 9 页 / 5 个 nativeSlides）。

## 四、课件内容是怎么产生的（最容易卡住）

**121 条命令里没有"往课件写页面"的入口。** `deck-doc` / `pages` / `preview` 是读，`publish-deck` 是发布，`narration` 是重生成讲稿，`deck-replace` 只替换已有文字——没有一条能新建或改写页面。

产出课件内容只有三条路：

1. **一键备课**：`reach_prep_new` 在隔离区建草稿 → 平台 AI 生成整门课（课时计划 + 课件，默认就是 slide / interactive / quiz 混排）→ 确认后 `reach_prep_apply` 落进课程。**推荐走这条，agent 能全自动跑完。**
2. 平台上跑着的生成任务：`/api/reach-deck/generation/<jobId>` 可查进度。
3. 老师在课件编辑器里手工做。

接到"做一节课件"时不要去找写页面的命令，直接走 1。

## 五、测验：两种用法别混

- **课件里的 quiz 页**：一节课中间的小测，跟着课件走，学生看到第 3 页就作答。
- **独立的 quiz 节点**：整节作业/考试，有自己的草稿、附卷（`qz-variant`）、发布（`publish-quiz`）、批阅。

题目只存在于某个 quiz 页或某个 quiz 节点内部，**没有跨课程的独立题库对象**。要找题，先定位那个容器。

## 六、平台没有的对象

- **学案**：121 条命令里没有任何学案入口，教学台界面上也没见到。能做的只有从课件导出 PDF，或另建一份 `reach-deck`。
- **教案**：同上。
- **跨课程题库**：同上。

> 这一节是"没有对应命令、界面上也没见到"级别的结论，**不是"平台绝无此物"**。若你发现别处能建，先改这份文件。

## 七、教师一句话落到哪

| 教师说 | 落到 |
|---|---|
| 备一节课 / 做一节课 | 课程 → 节 → 模块；内容走一键备课 |
| 课中间加一道随堂题 | 在现有课件里插 quiz 页（或让 AI 备课产出） |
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

## 八、动手前的三步

1. 先判"能不能做、叫什么"——看本文件。
2. 再查"这一类怎么用"——`reach_cli help <组>`。不带组名返回 11 个组：结构 / 课程 / 课件 / 测验 / 视频 / 活动 / 班级 / 课堂 / 轨迹 / 语音 / 广场。
3. 最后查单条参数——`reach_cli <命令> --help`，或直接执行（写操作先用 `--dry` 预演）。

**不要把 121 条命令整份读进上下文**：约 1.5 万 token，按组读不会漏、全表扫会漏。

## 九、常见的错法（看到自己这样，停下来）

- 猜 `moduleType` 写 `deck` / `courseware` / `lesson` → 平台回 `Unsupported module type`。
- 断言"课件里没有测验页" → 有，`sceneType: quiz`。
- 找"往课件里写页面/插页"的命令 → 没有，走一键备课。
- 找"学案"入口 → 没有这个对象。
- 一上来就 `reach_api` 乱打接口猜路径 → 先走 CLI，CLI 才对得上平台。
- 用户说"加个练习"，直接新建课程 → 应该加在已有容器里（课件 quiz 页或 quiz 节点）。
