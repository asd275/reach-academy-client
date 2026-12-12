# reach 平台 CLI 命令手册（126 条）

> 本手册由 `tools/gen-commands.js` 从 `pipeline/platform-client.js` 源码推导生成，
> 参数名取自被调用函数的**真实形参**，不是猜的。
> 调用方式：MCP 工具 `reach_cli`，`cmd` 传命令名，`args` 传参数数组。

---

- **`course`** — course <id>
- **`courses`** — `courses`（无位置参数）
- **`publish-deck`** — publish-deck <ids.json>  
  说明：参数是文件路径，文件内容必须是 {"ids":{organizationId,courseId,courseWorkspaceType,courseNodeId,moduleId,moduleVersionId}}（外层必须有 ids 键）。ids 可用 tree <courseId> --ids 生成  
  数据结构：参数是 JSON 文件路径，内容 {"ids":["<uuid>",...]}
- **`publish-quiz`** — publish-quiz <courseId> <nodeId>
- **`qz`** — qz <courseId> <nodeId>   看测验设置概览与题目清单
- **`qz-set`** — qz-set <courseId> <nodeId> --scoring=on --pass=60 --multi=on --lock=10  
  旗标：`--scoring=` `--pass=` `--nopass=` `--multi=` `--lock=` `--review=` `--ai=` `--time=` `--switch=` `--switch-limit=`
- **`qz-points`** — qz-points <courseId> <nodeId> --all=5 | --type=single_choice:3 | --q=2:10  
  旗标：`--all=` `--type=` `--q=`  
  说明：--all=5 | --type=题型:分值 | --q=题号:分值
- **`qz-variant`** — qz-variant <courseId> <nodeId> <标题> <specs.json>  
  说明：qz-variant <courseId> <nodeId> <标题> <specs.json>（附卷至少 1 题）  
  数据结构：参数是 JSON 文件路径
- **`qz-add`** — qz-add <courseId> <nodeId> <specs.json>  
  数据结构：specs.json: [{type,stem,options,answer,points,analysis}]
- **`qz-edit`** — qz-edit <courseId> <nodeId> <ref> --stem=".." --analysis=".." --points=5 --answer=A,B --options="a|b|c"  
  旗标：`--stem=` `--analysis=` `--points=` `--answer=` `--options=` `--type=`
- **`qz-rm`** — qz-rm <courseId> <nodeId> <ref>
- **`qz-order`** — qz-order <courseId> <nodeId> <order>
- **`qz-sub`** — qz-sub <courseId> <nodeId> <ref> <spec.json>  
  说明：qz-sub <courseId> <nodeId> <题号|id> <spec.json>  
  数据结构：参数是 JSON 文件路径
- **`qz-attach`** — qz-attach <courseId> <nodeId> <题号|questionId> <file> [--analysis]  
  旗标：`--analysis`  
  说明：qz-attach <courseId> <nodeId> <题号|id> <file> [--analysis]
- **`import-word`** — import-word <courseId> <nodeId> <file.docx> [--mode=fast|smart] [--pick=1,2] [--points=5]  
  旗标：`--pick=` `--mode=` `--points=`  
  说明：import-word <courseId> <nodeId> <file.docx> [--mode=fast|smart] [--pick=1,2] [--points=5]
- **`video`** — video <courseId> <nodeId>   读视频模块草稿 + 未完成会话
- **`video-upload`** — video-upload <courseId> <nodeId> <filePath> [--duration=12] [--dry]  
  旗标：`--dry` `--duration=`  
  说明：video-upload <courseId> <nodeId> <filePath> [--duration=秒] [--dry]
- **`video-abort`** — video-abort <courseId> <nodeId>
- **`video-sub`** — video-sub <courseId> <nodeId> [--gen] [--drop]  
  旗标：`--gen` `--drop`
- **`video-sub-save`** — video-sub-save <courseId> <nodeId> <cues.json>  
  数据结构：cues.json: [{startMs,endMs,text}, ...]
- **`video-preview`** — video-preview <courseId> <nodeId>
- **`video-retry`** — video-retry <courseId> <nodeId>  
  旗标：`--transcode`
- **`gc`** — gc <courseId> <nodeId>
- **`gc-save`** — gc-save <courseId> <nodeId> --task="..." --rubric="..." --min=2 --max=4 --deadline=2026-12-25T15:59:00Z  
  旗标：`--task=` `--rubric=` `--min=` `--max=` `--deadline=`
- **`gc-publish`** — gc-publish <courseId> <nodeId>
- **`gc-reviews`** — `gc-reviews`（无位置参数）  
  旗标：`--page=` `--status=` `--project=`
- **`gc-review`** — gc-review <reviewId>
- **`gc-applications`** — `gc-applications`（无位置参数）
- **`sr`** — sr <courseId> <nodeId> [--day=7]  
  旗标：`--day=`
- **`sr-set`** — sr-set <courseId> <nodeId> --q=3 --days=1,3,7  
  旗标：`--q=` `--days=`  
  说明：sr-set <courseId> <nodeId> --q=3 --days=1,3,7
- **`quiz-draft`** — quiz-draft <courseId> <nodeId>  
  说明：读测验草稿：返回 moduleVersionId / exists / digest / 题数（只读）
- **`publish-course`** — publish-course <manifest.json>  
  说明：参数是 manifest **文件路径**（不是 courseId）；manifest 形如 {courseId,organizationId,nodes:[{courseNodeId,moduleType,moduleId,moduleVersionId,title}]}，内部按节点类型分别调 quiz/deck 发布  
  数据结构：参数是 JSON 文件路径
- **`structure`** — structure <courseId> <manifest.json>  
  说明：按 manifest.json 重排课程结构。manifest 必须列出**每一个 active 节点各一次**（缺一个报 400 "must include every active course node exactly once"），元素形如 {courseNodeId,nodeType,parentNodeId,title,moduleType,sortKey}，lockVersion 用 tree 打印的当前值  
  数据结构：参数是 JSON 文件路径
- **`deck-doc`** — deck-doc <ids.json>  
  说明：同上：{"ids":{六字段}} 文件路径；deck 草稿无内容时 document 为空会报 nativeSlides 未定义  
  数据结构：参数是 JSON 文件路径，内容 {"ids":["<uuid>",...]}
- **`deck-add-page`** — deck-add-page <ids.json> [--title=页标题] [--after=页码或pageId] [--copy=页码或pageId]  
  说明：真往课件里插一页（`POST /api/reach-deck/workspace/rematerialize?六字段&moduleTitle=`，body = 整篇 document + expectedDraftRevision + expectedContentDigest，与编辑器点 + 号同一条落库路径）。默认追加末尾，`--after` 插在指定页之后，`--copy` 复制某页幻灯片内容。只能插幻灯片页；整篇回写是覆盖式的，先读最新再写。  
  数据结构：参数是 JSON 文件路径
- **`course-gen`** — course-gen <课题> [--push=ids.json] [--python=] [--studio=] [--final]  
  说明：V1 经典链路整课生成。直接跑老师自己的 `course-studio`（`workflow.py`：大纲 → 逐页闭环 → 整份校验 → 渲染 HTML → **同一次跑里 `slide_emit.py` 把 HTML 量成平台 native slide** → 讲稿）。命令行只加 `--draft --emit-slide --auto`，不改它的生成与版式。`--push` 生成完直接整篇回写。默认 `--draft`（零 TTS、快），`--final` 才带整条配音。需要 `course-site/config.json` 的 DeepSeek key；目录按 `--studio` → `REACH_COURSE_STUDIO` → 仓库内 `vendor/course-studio` → 同级 `reach-ai-bridge` 找。第 6 步几何门自身报错时，用本次写出的 slide 继续并在输出里说明。  
  数据结构：参数是文字课题
- **`deck-gen`** — deck-gen <课题> [--pages=N] [--mode=auto|teach|science] [--studio=目录] [--python=解释器] [--push=ids.json]  
  说明：整课生成的正路。调老师自己的 `reach-ai-bridge/course-studio` 里 `course-site/run_native.py`：大纲 → 逐页生成 → 渲染 native slide → 几何门多轮修复，产物直接是平台 slide JSON（不是 HTML 课件），落 `course-site/static/native/*.json`。约 25–75 秒/页。`--push` 生成完直接整篇回写。目录按 `--studio` → `REACH_COURSE_STUDIO` → 仓库同级 `reach-ai-bridge` 找；解释器按 `--python` → `REACH_PYTHON` → python/python3/py 找；需要 `course-site/config.json` 里的 DeepSeek key。  
  数据结构：参数是文字课题
- **`deck-build`** — deck-build <内容.json> [--out=deck.json] [--no-round]  
  说明：兜底路（机器上没有 Python 或没有 key 时才用）。内容 JSON（pages[].t/sub/kicker + els 零件）→ 平台 native slide JSON，纯本地生成、不调平台、不花额度。输出每页元素数、动画条数和几何门报警（越界/重叠/出框）。`--no-round` 用 preset 矩形代替自定义圆角路径。  
  数据结构：参数是 JSON 文件路径
- **`deck-replace`** — deck-replace <ids.json> <deck.json> [--dry] [--drop-non-slide]  
  说明：用生成的 deck 整篇替换课件幻灯片页：读最新 document → 换 pages/nativeSlides（自动补 revision=1、duration>0、pageId 唯一）→ rematerialize → 回读校验页数与元素数。默认保留模块里的非 slide 页（测验/互动）挪到末尾，`--drop-non-slide` 才丢；`--dry` 只把合并后的文档写到 TEMP，不写平台。覆盖式回写，先读最新避免 409。  
  数据结构：参数是 JSON 文件路径
- **`projects`** — `projects`（无位置参数）
- **`students`** — students <nameOrId>
- **`progress`** — progress [arg1]
- **`classroom`** — classroom <nameOrId>
- **`course-perm`** — course-perm <courseId> --list[=admin|reuse_copy] --query=关键字  
  旗标：`--list=` `--query=` `--grant=` `--teacher=` `--reason=` `--revoke=` `--restore=` `--list`
- **`course-cover`** — course-cover <courseId> --file=本地图片路径  |  --generate --name=… --tagline=…  
  旗标：`--file=` `--name=` `--tagline=` `--desc=` `--generate`  
  说明：course-cover <courseId> --file=D:\\path\\cover.png  或  --generate --name=… --tagline=…
- **`course-access`** — course-access <courseId> [--org=on|off] [--platform=on|off]  
  旗标：`--org=` `--platform=` `--class=` `--dry`  
  说明：course-access <courseId> --org=on --platform=off --class=理科221,文科222
- **`course-config`** — course-config <courseId>
- **`course-set`** — course-set <courseId> --name=… --tagline=… --stage=… --grade=… --subject=… --summary=…  
  旗标：`--name=` `--tagline=` `--summary=` `--stage=` `--grade=` `--subject=`  
  说明：course-set <courseId> --tagline=… --stage=…
- **`class-create`** — class-create <班级名称>
- **`class-import`** — class-import <班级> <file.csv> [--dry] [--force]  
  旗标：`--force` `--dry` `--existing`  
  说明：CSV 表头 username,display_name,email,student_no,grade_level；student_no 必须是纯数字（S121 会 400），--dry 只预览不写
- **`class-template`** — class-template <输出csv路径>  
  说明：class-template <输出csv路径>
- **`class-edit`** — class-edit <班级|projectId> <新名称> [--desc=说明]  
  旗标：`--desc=`
- **`class-add-student`** — class-add-student <班级> <studentId>
- **`class-add-new`** — class-add-new <班级> <登录名> <显示名> [学号] [年级]  
  旗标：`--grade=`
- **`class-rm-student`** — class-rm-student <班级> <studentId>  
  说明：平台拒绝教师侧删除学生路径，实测 405 portal_teacher_self_project_route_rejected
- **`class-candidates`** — class-candidates <班级> [页码]
- **`class-del`** — class-del <班级> --yes **⚠️ 破坏性，必须带 `--yes`**  
  旗标：`--yes`
- **`track-template`** — track-template <courseId> [模板名]
- **`track-assign`** — track-assign <templateId> <班级> [天数] [--free] [--no-changes] [--due=20:00] [--force] [--dry]  
  旗标：`--free` `--force` `--dry` `--no-changes` `--due=`
- **`track-unassign`** — track-unassign（无实际参数，仅打印提示）  
  说明：平台路由层不接受任何删除轨道的写法，这里只做提示
- **`track-arr`** — track-arr <trackId> [--json]  
  旗标：`--json`
- **`track-policy`** — track-policy <trackId> [--changes=on|off] [--main-seq=on|off] [--self-seq=on|off] [--page-seq=on|off] [--dry]  
  旗标：`--dry` `--changes=` `--main-seq=` `--self-seq=` `--page-seq=`  
  说明：这是**写**命令（PUT assignment-policy）。未传字段沿用平台现值不会清空；只想看现值加 --dry
- **`track-save`** — track-save <trackId> <body.json>  
  说明：body.json 给**要改的字段**即可（如 {"deadlineOverrides":[]}）。平台要求 policy 非空且 learningSettingsIntent 只能是 keep|independent|follow；keep+policy 会被判「保持设置却改了有效值」400，故默认按 independent 写入平台现值  
  数据结构：参数是 JSON 文件路径
- **`track-archive`** — track-archive <trackId> --yes **⚠️ 破坏性，必须带 `--yes`**  
  旗标：`--yes`  
  说明：平台路由拒绝 DELETE 已分配轨道，实测 405 portal_teacher_assigned_track_route_rejected，只能进平台手动取消
- **`plan-show`** — plan-show <planId>
- **`plan-edit`** — plan-edit <planId> [--start=2026-12-09] [--end=] [--due=20:00] [--changes=on] [--main-seq=on] [--self-seq=off] [--page-seq=on] [--dry]  
  旗标：`--dry` `--start=` `--end=` `--due=` `--changes=` `--main-seq=` `--self-seq=` `--page-seq=`
- **`track-stage-add`** — track-stage-add <templateId> <阶段序号|阶段名> <courseId> <courseNodeId> [--title=] [--type=] [--minutes=] [--day=] [--dry] [--force-topology]  
  旗标：`--dry` `--force-topology` `--type=` `--title=` `--minutes=` `--day=`  
  说明：走 update-preview → update-confirm（直接 PUT 模板会被平台 422 拒）；--dry 只看影响面
- **`track-catalog`** — track-catalog [--collection=created|managed|favorited|teacher-shared] [--page=1]  
  旗标：`--collection=` `--page=` `--size=`
- **`track-self-add`** — track-self-add <trackId> <courseId> <courseNodeId> [--title=] [--type=quiz] [--minutes=20] [--at=ISO]  
  旗标：`--title=` `--type=` `--minutes=` `--at=`  
  说明：track-self-add <trackId> <courseId> <courseNodeId> [--title=] [--type=] [--minutes=] [--at=ISO]
- **`track-self-clear`** — track-self-clear <trackId>  
  说明：track-self-clear <trackId>
- **`template-edit`** — template-edit <templateId> [--title=新名] [--dry] [--force-topology]  
  旗标：`--dry` `--force-topology` `--title=`  
  说明：template-edit <templateId> [--title=] [--dry] [--force-topology]
- **`market`** — market [--collection=marketplace|created|managed|favorited|teacher-shared] [--q=] [--page=] [--size=] [--sort=]  
  旗标：`--collection=` `--q=` `--page=` `--size=` `--sort=`
- **`market-show`** — market-show <courseId>  
  说明：market-show <courseId>
- **`star`** — star <courseId>  
  旗标：`--off`  
  说明：star <courseId> [--off]
- **`watch`** — watch <courseId>  
  旗标：`--off`  
  说明：watch <courseId> [--off]
- **`course-copy`** — course-copy <srcCourseId> [--name=] [--chapter=<id,id>] [--nodes=<id,id>]  
  旗标：`--name=` `--chapter=` `--nodes=`  
  说明：course-copy <srcCourseId> [--name=副本名] [--chapter=id,id] [--nodes=id,id]
- **`node-copy`** — node-copy <srcCourseId> <courseNodeId> <targetCourseId>  
  旗标：`--parent=`  
  说明：node-copy|node-reuse <srcCourseId> <nodeId> <targetCourseId> [--parent=uuid]
- **`node-reuse`** — node-reuse <srcCourseId> <courseNodeId> <targetCourseId>  
  旗标：`--parent=`  
  说明：node-copy|node-reuse <srcCourseId> <nodeId> <targetCourseId> [--parent=uuid]
- **`node-convert`** — node-convert <courseId> <courseNodeId>  
  说明：node-convert <courseId> <nodeId>
- **`tracks`** — `tracks`（无位置参数）
- **`track`** — track <id>
- **`templates`** — `templates`（无位置参数）
- **`plans`** — `plans`（无位置参数）
- **`changes`** — changes <status>
- **`assessments`** — assessments [arg1]
- **`groups`** — `groups`（无位置参数）
- **`voices`** — `voices`（无位置参数）
- **`voice-slot-req`** — voice-slot-req <requestNote>  
  旗标：`--note=`
- **`voice-new`** — `voice-new`（无位置参数）  
  旗标：`--name=` `--lang=` `--slot=`
- **`voice-train`** — voice-train <id>  
  旗标：`--denoise` `--asset=` `--demo=` `--lang=`  
  说明：voice-train <voiceId> --asset=<uploadAssetId> [--demo=试听文案] [--denoise] [--lang=zh-CN]
- **`voice-stat`** — voice-stat <id>
- **`agents`** — agents <courseId>  
  说明：agents <courseId>
- **`agent-set`** — agent-set <courseId> [arg2]  
  旗标：`--off` `--on` `--name=` `--lang=` `--voice=`  
  说明：agent-set <courseId> <teacher|assistant|classmate|agentId> [--name=] [--lang=] [--voice=] [--off|--on]
- **`agent-reset`** — agent-reset <courseId> [arg2]
- **`agent-del`** — agent-del <courseId> [arg2] **⚠️ 破坏性，必须带 `--yes`**  
  旗标：`--yes`
- **`kb`** — kb <courseId>
- **`timetable`** — `timetable`（无位置参数）
- **`tt-new`** — tt-new <name>  
  说明：tt-new <课表名>
- **`tt-rename`** — tt-rename <id> <name>  
  说明：tt-rename <id> <新名字>  （PATCH 是整体校验，name 必填）
- **`tt-slot-add`** — tt-slot-add <课表id> <星期1-7> <HH:mm> <HH:mm> <时段名>  
  说明：tt-slot-add <课表id> <1-7> <08:00> <08:45> <时段名>
- **`tt-slot-del`** — tt-slot-del <id> <slotId>  
  说明：tt-slot-del <课表id> <时段id>
- **`tt-del`** — tt-del <id>  
  说明：tt-del <课表id>
- **`reviews`** — reviews [projectId] [--status=]  
  旗标：`--status=`
- **`review-show`** — review-show <id>  
  说明：review-show <submissionId>
- **`review-save`** — review-save <submissionId> [--q=<题id>=<分>]... [--comment=]  
  旗标：`--dry` `--q=` `--comment=`  
  说明：review-save <submissionId> --q=<题id>=<分> [--comment=总评] [--dry]
- **`review-pubs`** — review-pubs <id>  
  说明：review-pubs <submissionId>
- **`review-publish`** — review-publish <id> **⚠️ 破坏性，必须带 `--yes`**  
  旗标：`--yes`  
  说明：review-publish <submissionId> --yes  （会推送给学生，必须带 --yes）
- **`board`** — board [projectId] [--sort=online_first|stage]  
  旗标：`--sort=`
- **`board-stu`** — board-stu <pid> <studentId>  
  说明：board-stu <projectId> <studentId>
- **`srl`** — `srl`（无位置参数）
- **`tree`** — tree <courseId>  
  旗标：`--ids`
- **`add-chapter`** — add-chapter <courseId> <title>
- **`add-section`** — add-section <courseId> <chapterId> <title>
- **`add-node`** — add-node <courseId> <moduleType> <parentNodeId|-> <title>
- **`rename`** — rename <courseId> <courseNodeId> <title>
- **`rm-node`** — rm-node <courseId> <courseNodeId>
- **`copy-node`** — copy-node <courseId> <courseNodeId>
- **`unpublish`** — unpublish <courseId> <courseNodeId> <publishedVersionId> <moduleLockVersion>
- **`publish-node`** — publish-node <courseId> <courseNodeId>
- **`pages`** — pages <ids.json>  
  说明：同上：{"ids":{六字段}} 文件路径；自检每页元素/讲稿/音频/动画  
  数据结构：参数是 JSON 文件路径，内容 {"ids":["<uuid>",...]}
- **`narration`** — narration <ids.json> [页码...]  
  说明：同上：{"ids":{六字段}} 文件路径；不给页码=全量串行重新生成讲稿  
  数据结构：参数是 JSON 文件路径，内容 {"ids":["<uuid>",...]}
- **`preview`** — preview <ids.json>  
  说明：同上：{"ids":{六字段}} 文件路径；建平台侧预览会话  
  数据结构：参数是 JSON 文件路径，内容 {"ids":["<uuid>",...]}
- **`preview-node`** — preview-node <courseId> <courseNodeId>  
  说明：仅 reach-deck 模块有预览路径；对 quiz 节点 GET /teacher/courses/<c>/preview/<n> 返回 404
- **`risks`** — risks <nameOrId>
- **`create-course`** — create-course <name> <stage> <gradeLevel> <subjectCode> <tagline>  
  说明：分类必须用平台枚举，否则 400 classification_invalid：stage=小学|小学（五四制）|初中|初中（五四制）|高中；gradeLevel=高一|高二|高三；subjectCode=语文|数学|英语|物理|化学|生物|道法|历史|地理|其他（必须是中文，不能写 physics 这类英文码）
- **`delete-course`** — delete-course <courseId>

---

## 题目规格 `specs.json` 契约

> 由 `quizMakeQuestion` 的形参默认值提取。字段名写错会被服务端拒绝（`unexpected-options` 一类报错）。

- `type` — 默认 `'single_choice'`；取值如 `single_choice` / `multiple_choice`；注意**不是** `single`
- `stem` — 默认 `''`；题干纯文本（Markdown 可用）
- `options` — 默认 `无默认值（源码内有兜底，可缺省）`；选项**文本数组**，如 `["1","2","3","4"]`，自动配 A/B/C/D
- `answer` — 默认 `无默认值（源码内有兜底，可缺省）`；**必须是数组**，如 `["B"]`；填空题为答案文本数组
- `points` — 默认 `5`
- `analysis` — 默认 `无默认值（源码内有兜底，可缺省）`；解析纯文本
- `subProblems` — 默认 `无默认值（源码内有兜底，可缺省）`

正确示例：

```json
[{"type":"single_choice","stem":"1+1=?","options":["1","2","3","4"],"answer":["B"],"points":5}]
```

---

> 标注为「无位置参数」的，参数全部走旗标；
> 需要文件的命令，先用绝对路径落盘再传路径。
---

## 元命令

- **`schema`** — schema [<命令名>] [--audit] [--enums] [--json]
  旗标：`--audit`、`--enums`、`--json`
  说明：查参数契约：位置参数是否必填（来源是守卫还是文档 usage）、真实旗标（含同名旗标的 meaning 与取值、值格式 `format`）、读/写、是否不可逆；`--enums` 列全部值域（alias/code/doc 三来源）；`constraints` 列约束（`oneOf` 必须/至多给一个，`exclusive` 不能同给，`companion` 是伴生：某旗标只在 `requires` 那个开关 `=on` 时才有意义）。不带参数列全表。由 gen-schema.js 从源码分支推导，改代码后重跑即可。

- **`resolve`** — resolve "<老师原话>"
  说明：口语 → 平台对象/默认动作的本地归一，不连桥；返回 target、moduleType、steps、still_need。
