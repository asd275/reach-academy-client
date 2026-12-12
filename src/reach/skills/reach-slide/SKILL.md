---
name: reach-slide
description: "「一句话课题 → 平台草稿里能播的一节课」。生成器是老师自己的 course-studio（`course-gen` 调它的 `workflow.py` + `slide_emit.py`：大纲 → 逐页生成 → V1 课件 HTML → 量成平台 slide → 几何门自动重排），产物直接是平台 slide JSON，不是 HTML 课件；`deck-replace` 整篇回写进模块草稿（保留测验/互动页），`narration` 逐页生成平台讲稿与配音。凡是老师要「生成一节课/一节课件/把这个知识点做成课件/按大纲出几页」都用这条；只要加一页仍走 deck-add-page。"
---

# 生成一节课：三件事，一个闭环

老师给一句课题（例："高二数学，数列的概念，一节新课"），最后要拿到的是**平台草稿里能播的一节课**：有页面、有讲稿、有配音、能预览。

| 步 | 命令 | 干什么 | 不做什么 |
|---|---|---|---|
| 1 生成 | `course-gen <课题> [--push=ids.json] [--final]` | 跑 course-studio 的 V1 链路（`workflow.py` → HTML → `slide_emit.py` 量成平台 slide），草稿档过几何门、不合格页自动重排 | 不碰平台、不写讲稿 |
| 2 回写 | `deck-replace <ids.json> <deck.json> [--dry]` 或 `deck-gen ... --push=<ids.json>` | 读最新文档 → 换 pages/nativeSlides → rematerialize → 回读校验 | 不动 theme/resources/测验页 |
| 3 配音 | `narration <ids.json> [页码...]` | 平台按页面元素生成讲稿 + TTS + 分段 | 不改版次 |

顺序不能反：3 依赖 2 写进去的元素，2 依赖 1 产出的元素。**不要**先配音再回写，配音会被覆盖。

## 一、生成器只有一套：course-studio

`course-gen` 不自己写内容，它就是把仓库里的 `vendor/course-studio`（老师的原仓库 `asd275/course-studio`）拉起来跑 `course-site/workflow.py`：大纲 → 逐页生成 → 渲染 V1 课件 HTML → `slide_emit.py` 用 Playwright 把 HTML 量成平台 native slide（一个页面一个 `nativeSlides` 元素，文字 / 图形按 DOM 实测坐标映射）。`deck-gen` 走的是同仓库的自由画布链路（`run_native.py`），版式只有"奶油色卡片拼贴"一种，只在想要那套视觉时用。

跑起来的样子（实测，草稿档）：

```
course-gen "等比数列求和"
→ 大纲 → 逐页生成 → 渲染 → slide_emit 10 页 → 几何门报 10 条 → 自动重排 2 轮 → 通过
→ OUT=...\course-site\static\slides\wf_12121935242859.slide.json（10 页 / 241 元素）
```

**几何门怎么判**：桌面 1280×800 单视口，逐步 `next()` 推进，查分步可见性、横向溢出、`.split` 遮挡、文字互压/大标题压正文、切换页号定位到具体页；手机端 V1 是固定舞台缩放预览、不是交付物，不再判。门不过时草稿档会自动把不合格页重生一版（步数不变，讲稿随之重生成），最多两轮；两轮仍不过就报错退出，不给废稿。

原来的拉目录规则：

- 找目录：`--studio=` → 环境变量 `REACH_COURSE_STUDIO` → 仓库内 `vendor/course-studio` → 仓库同级 `reach-ai-bridge/course-studio`。
- 找解释器：`--python=` → `REACH_PYTHON` → `python` / `python3` / `py -3`。
- 依赖：只吃 Python 标准库 + DeepSeek key（`course-site/config.json` 的 `providers.deepseek`）。缺 key 直接报错，不要拿别的生成器顶替。

跑起来的样子（实测）：

```
deck-gen "数列的概念" --pages=4
→ 大纲 4 页 → 逐页生成 → 渲染 native slide → 几何门报警 3 处 → 自动重出 2 页 → 无报警
→ OUT=...\course-site\static\native\native_xxx.json（4 页 / 110 元素）
```

产物两种文件：`*.json`（平台格式，`nativeSlides` 数组，直接喂 `deck-replace`）、`*.pages.json`（元素源数据，排障用）。

**耗时与额度**：约 25–75 秒/页，含几何门返工。多页课先跟老师确认页数，别默认 10 页。

## 二、动手之前：先把三件事定下来

1. **目标模块**：`tree <courseId> --ids` 找到 `moduleType: reach-deck` 的节点，存成 ids.json。没有课件模块就 `create-module`，别塞进测验节点。
2. **页数与深度**：决定工作量，猜错整节重做。老师没说就问（例："这节按 6 页讲完，还是 10 页带例题？"）。
3. **要不要留旧页**：模块已有测验/互动页时 `deck-replace` 默认保留在末尾；要整节重做加 `--drop-non-slide`。

真课件整篇回写是覆盖式的：**第一次一定在副本课上跑**（`course-copy <courseId> --nodes=<nodeId> --name=【生成测试】…`），渲染与讲稿都对了，再动真课。

## 三、生成后不满意怎么改

- **整节重来**：改课题措辞或加 `--pages=`，重跑 `deck-gen`。
- **单页版式坏**：草稿档的几何门已经会自动重排该页（最多两轮）；两轮仍不过，说明提示词约束不够，回 course-studio 调 `deepseek_gen.py` 的 `SCHEMA_RULES` 或 `template.html`，别在客户端里手写坐标硬顶。
- **只在客户端兜底**（机器上没有 Python 或没有 key）：可以用 `deck-build <内容.json>` 把一份手写内容编译成 native slide，这是降级路，不是主路；用它的产物同样走 `deck-replace`。内容 JSON 的零件与坐标见本文件附录。

## 四、验收：三个必须看的证据

1. 跑完看到 `[workflow] 用时 … 桌面+手机通过`、没有 `[结构门]` 报错行。有报错先别回写。
2. `deck-replace` 回读两行：`nativeSlides` 等于写入页数、元素数不为 0、revision 有变化。不一致就 `deck-doc` 复查，别发布。
3. `pages <ids.json>` 看每页 `元素 / 讲稿字数 / 音频✓ / 分段`。讲稿 0 字 = `narration` 没跑或失败；音频 ✗ = TTS 没回。

**视觉复核**（第一次用新主题时必做）：

```
node src/reach/tools/deck-render.js deck <拉下来的 deck.json> <out.html>
msedge --headless --disable-gpu --hide-scrollbars --window-size=1600,900 --screenshot=<png> file:///<out.html>
```

截图就是学生看到的样子。看三件事：文字有没有溢出卡片、卡片有没有叠、底部条有没有压住正文。多页时整篇 HTML 是竖排的，要逐页截就先只留一页的 `pages`/`nativeSlides` 再渲染。

## 五、平台会拒的地方（代码已兜住，出问题先看这几条）

- `page.revision` 必须正整数；`slide.duration` 必须为正 —— `deck-replace` 自动补（按字数估 15–90 秒），讲稿重生后平台改成真实时长。
- `pageId` 必须唯一 —— 换页统一发新 uuid。
- 整篇回写是覆盖式：先读最新 `draftRevision/contentDigest`，乐观锁会挡并发写；读旧了 409，重读再来。
- 非 slide 页不在 `nativeSlides` 里，重建 `pages` 会丢；`deck-replace` 默认挪末尾保留。

## 六、回退

- 版式写坏：`course-copy` 出副本，回写副本，不动原件。
- 原件已被覆盖：平台没有草稿版本回滚 API，只能重生成一遍；所以第一次必须走副本。
- 配音失败：`narration <ids.json> <页码>` 单页重试，别全量重跑。

---

## 附录：客户端兜底路 `deck-build` 的内容 JSON

仅在没有 Python / 没有 key 时用。模型写"这一页要说什么、怎么摆"，本地编译成 native slide。

```json
{
  "course": "第1课时 史前中国",
  "lesson": "第 1 课时 · 史前中国",
  "pages": [
    {
      "t": "一块石头，把原始社会切成两段",
      "sub": "旧石器与新石器，靠的不是年代，是石器怎么造",
      "head": true,
      "els": [
        { "k": "card", "x": 100, "y": 300, "w": 688, "h": 420, "color": "blue", "pad": 40,
          "tag": "旧石器时代", "title": "打制石器",
          "body": "把石头打下来、打出刃口，不修整。工具粗糙，靠渔猎采集过活。" },
        { "k": "bar", "tag": "抓住主线", "text": "判断时代看制作方法，不看石头糙不糙。" }
      ]
    }
  ]
}
```

零件：`card`（卡片，`x/y/w/h` 必给，`solid` 彩色底，`color` 取 blue/green/orange/red/yellow/purple/brown）、`bar`（一句话条，自动贴底，一页一条放最后）、`text`、`chip`、`line`、`rect`、`round`、`fig`（内置图元）、`svg`（`viewBox` + `paths`，`d` 以 M/m 开头）。

坐标（1600×900，安全区 x 100–1500、y 27–873）：页头占 y 27–240，正文从 y≈290；卡片底边 ≤790（有 `bar` 时 ≤760）；横排 2 卡 `w=688` x=100/812，3 卡 `w=440` x=100/564/1028，4 卡 `w=320` x=100/460/820/1180；同行同 y 同 h，上下行间距 ≥24；卡片 `w` 不小于 300。

文案：一页一件事，页标题是判断或问题不是章节名；`tag` ≤12 字，`body` 40–70 字；`**双星号**` 包住要高亮的词（≤2 处/页）；不写"本页主要讲了…"。

## 一句话

> 生成交给老师自己的 course-studio，客户端只做回写、配音和验收；不另造生成器，兜底路只在没有 Python 或没有 key 时用。
