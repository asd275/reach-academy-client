# -*- coding: utf-8 -*-
"""V1 经典风格 → 平台 native slide（1600×900）导出器。

这是 V1 课件的**第二个出口**。第一个出口是 render() 生成的播放器 HTML；
本模块把同一份 PAGES 数据渲染出的画面量成平台 native slide，供无垠学堂等
基于 reach-deck 的课件平台直接播放。

为什么必须"渲染后再量"，而不是直接解析 PAGES JSON：
    PAGES 里的 body 是一段 HTML 字符串，p.dia 是词块图的数据。把这些拼成
    DOM 之后再算几何（grid 列宽、flex 换行、table-layout:fixed 等分列、
    自适应字号 fitDia），是浏览器的工作。在 Python 里复刻这一套，误差会累积，
    最终 HTML 与 slide 长得不一样——那正是最难排查的一类问题。
    所以这里让 Chromium 排一次版，然后照抄它的结果。数据源依旧是 PAGES，
    没有引入第二份真值。

映射：
    stage 在 1280×800 视口下实测约 1170×695。平台画布 1600×900。
    以**高度**为准等比 K = 900/695，横向得 1514，左右各留 43 —— 不变形。
    不要用 1600/1280，两者宽高比不同（1.683 vs 1.778），会拉伸。

用法（命令行）：
    python slide_emit.py <课件.html> <out.slide.json> [--debug dom.json]

用法（作为模块，供 workflow.py 调用）：
    from slide_emit import emit
    stat = emit(course_path, slide_path)
"""
import asyncio
import json
import os
import re
import sys
import uuid

PLAY_W, PLAY_H = 1600, 900
VIEW_W, VIEW_H = 1280, 800     # V1 播放器的设计视口，别改

# 播放器 UI（页码、进度点、按钮、侧边目录、字幕条），不属于课件内容
GRAB_JS = r"""() => {
  const stage = document.querySelector('.stage');
  if (!stage) return {err: '.stage not found'};
  const sr = stage.getBoundingClientRect();

  const skip = (el) => {
    const c = (el.className || '').toString();
    return /(^|\s)(pagebar|dots|progress|dbtn|sidenav|drawer|stepper|btn|toolbar|hint|toast)(\s|$)/.test(c)
        || el.tagName === 'SCRIPT' || el.tagName === 'STYLE';
  };
  const opaque = (c) => c && c !== 'transparent' && c !== 'rgba(0, 0, 0, 0)';
  // 渐变底（.mcenter / .hlmark 用 background:linear-gradient）的 backgroundColor 是透明，
  // 只看 backgroundColor 会整块丢底，取渐变里第一个颜色当填充。
  const gradColor = (img) => {
    if (!img || img === 'none') return null;
    const m = img.match(/rgba?\([^)]+\)/);
    return m ? m[0] : null;
  };

  const out = [];
  const walk = (el, depth) => {
    if (skip(el)) return;
    const st = getComputedStyle(el);
    if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) < 0.05) return;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return;

    const bgOn = opaque(st.backgroundColor) || !!gradColor(st.backgroundImage);
    const bgVal = opaque(st.backgroundColor) ? st.backgroundColor : gradColor(st.backgroundImage);
    const bw = parseFloat(st.borderTopWidth) || 0;
    const borderOn = bw > 0 && opaque(st.borderTopColor);
    const ownText = [...el.childNodes]
      .filter(n => n.nodeType === 3)
      .map(n => n.textContent.replace(/\s+/g, ' ').trim())
      .filter(Boolean).join(' ');
    const fullText = (el.innerText || '').replace(/\s+/g, ' ').trim();

    const childBlocks = [...el.querySelectorAll('*')].filter(c => {
      const cs = getComputedStyle(c);
      return opaque(cs.backgroundColor) || (parseFloat(cs.borderTopWidth) || 0) > 0;
    });
    const hasPaintedChild = childBlocks.length > 0;
    // 有块级子元素时不能整段吃下，否则卡片里的 h4 + 多段 p 会被揉成一坨
    const blockKids = [...el.children].filter(c => {
      const cd = getComputedStyle(c).display;
      return /^(block|flow-root|flex|grid|list-item|table)/.test(cd);
    });

    const isBlock = /^(block|flow-root|flex|grid|list-item|table|table-row|table-cell)$/.test(st.display);
    const rec = {
      tag: el.tagName, cls: (el.className || '').toString(),
      x: r.left - sr.left, y: r.top - sr.top, w: r.width, h: r.height,
      fs: parseFloat(st.fontSize),
      lh: st.lineHeight === 'normal' ? parseFloat(st.fontSize) * 1.5 : parseFloat(st.lineHeight),
      fw: parseInt(st.fontWeight) || 400,
      color: st.color, bg: bgOn ? bgVal : null,
      rad: parseFloat(st.borderTopLeftRadius) || 0,
      border: borderOn ? { w: bw, color: st.borderTopColor } : null,
      text: '', depth: depth
    };

    if (isBlock && fullText && !hasPaintedChild && blockKids.length === 0) {
      rec.text = fullText;
      rec.upper = st.textTransform === 'uppercase';
      out.push(rec);
      return;                       // 整段已吃下，不再下钻
    }
    if (ownText) {
      rec.text = ownText;
      rec.upper = st.textTransform === 'uppercase';
    }
    if (rec.text || bgOn || borderOn) out.push(rec);
    [...el.children].forEach(c => walk(c, depth + 1));
  };

  walk(stage, 0);
  const st = getComputedStyle(stage);
  return {sw: sr.width, sh: sr.height, items: out,
          bg: st.backgroundColor || '', grad: st.backgroundImage || ''};
}"""

_PAGE_RE = r"""() => {
  const all=[...document.querySelectorAll('*')];
  const n=all.filter(e=>e.children.length===0 &&
    /^\s*\d+\s*\/\s*\d+\s*$/.test(e.textContent||''));
  return n.length ? n[0].textContent.trim() : '';
}"""


# ---------- 抓取 ----------
async def grab(html_path, out_debug=None, verbose=True):
    """打开课件，逐页推进到末步，把 .stage 的真实 DOM 盒子全部量下来。"""
    try:
        from playwright.async_api import async_playwright
    except ImportError:
        raise SystemExit(
            "缺少 playwright。装一次就行：\n"
            "  <项目>/.venv/Scripts/python.exe -m pip install playwright\n"
            "  <项目>/.venv/Scripts/python.exe -m playwright install chromium")

    html_path = os.path.abspath(html_path)
    if not os.path.exists(html_path):
        raise SystemExit("找不到课件：%s" % html_path)

    pages = []
    async with async_playwright() as p:
        b = await p.chromium.launch()
        pg = await b.new_page(viewport={"width": VIEW_W, "height": VIEW_H})
        await pg.goto("file:///" + html_path.replace("\\", "/"))
        await pg.wait_for_timeout(1400)

        async def cur():
            return await pg.evaluate(_PAGE_RE)

        total = await pg.evaluate("""() => {
            const all=[...document.querySelectorAll('*')];
            const n=all.filter(e=>e.children.length===0 &&
              /^\\s*\\d+\\s*\\/\\s*\\d+\\s*$/.test(e.textContent||''));
            return n.length ? parseInt(n[0].textContent.split('/')[1]) : 0;
        }""")
        if not total:
            raise SystemExit("读不到页码（形如 03 / 11），这个 HTML 不是 V1 播放器？")
        if verbose:
            print("总页数", total)

        for want in range(1, total + 1):
            w = f"{want:02d}"
            for _ in range(12):
                if (await cur()).split("/")[0].strip().zfill(2) == w:
                    break
                await pg.keyboard.press("ArrowRight")
                await pg.wait_for_timeout(300)
            # 推进到本页末步：按到页码变了再退回来，此时画面最完整
            for _ in range(10):
                await pg.keyboard.press("ArrowRight")
                await pg.wait_for_timeout(300)
                if (await cur()).split("/")[0].strip().zfill(2) != w:
                    await pg.keyboard.press("ArrowLeft")
                    await pg.wait_for_timeout(300)
                    break
            data = await pg.evaluate(GRAB_JS)
            if data.get("err"):
                raise SystemExit(f"P{want} 抓取失败: {data['err']}")
            pages.append(data)
            if verbose:
                print(f"  P{want:02d} 元素 {len(data['items'])}  "
                      f"stage {data['sw']:.0f}x{data['sh']:.0f}")
        await b.close()

    if out_debug:
        os.makedirs(os.path.dirname(os.path.abspath(out_debug)) or ".", exist_ok=True)
        json.dump(pages, open(out_debug, "w", encoding="utf-8"),
                  ensure_ascii=False, indent=1)
    return pages


# ---------- 颜色与文本 ----------
def rgb_ok(c):
    """CSS 颜色 → rgb(r, g, b)；rgba 丢掉 alpha"""
    if not c:
        return None
    m = re.match(r"rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)", c)
    if not m:
        return None
    r, g, b = (int(float(x)) for x in m.groups())
    return f"rgb({r}, {g}, {b})"


def hex_of(c):
    v = rgb_ok(c)
    if not v:
        return "#FFFFFF"
    r, g, b = re.findall(r"\d+", v)
    return "#{:02X}{:02X}{:02X}".format(int(r), int(g), int(b))


def luma(h):
    try:
        r, g, b = int(h[1:3], 16), int(h[3:5], 16), int(h[5:7], 16)
    except Exception:
        return 1.0
    return (0.299 * r + 0.587 * g + 0.114 * b) / 255.0


def text_units(s):
    """宽度估算：全角 1.0，半角 0.52"""
    u = 0.0
    for ch in s:
        u += 1.0 if ord(ch) > 0x2E80 else 0.52
    return max(0.5, u)


def est_lines(text, width_px, size):
    per = max(1.0, width_px / float(size))
    return max(1, int(-(-text_units(text) // per)))


# ---------- 组装 native 元素 ----------
def make_tf(eid, x, y, w, h, text, size, color, weight, lh, z=5):
    paras = []
    for line in (text or "").split("\n"):
        line = line.strip()
        if not line:
            continue
        paras.append({
            "type": "paragraph",
            "attrs": {"fontSize": int(size), "lineHeightPx": int(lh)},
            "content": [{"type": "text", "text": line, "marks": [{"type": "textStyle", "attrs": {
                "color": color, "fontFamily": "Source Han Sans VF",
                "fontSize": f"{int(size)}px", "fontWeight": weight,
                "lineHeightPx": int(lh), "letterSpacing": 0}}]}],
        })
    if not paras:
        return None
    return {
        "id": eid, "type": "textFrame",
        "transform": {"x": int(round(x)), "y": int(round(y)),
                      "width": max(8, int(round(w))), "height": max(10, int(round(h)))},
        "zIndex": z, "ariaLabel": (text or "")[:40],
        "text": {"margins": {"left": 0, "right": 0, "top": 0, "bottom": 0},
                 "verticalAlignment": "top", "wrap": True, "autofit": {"mode": "none"},
                 "doc": {"type": "doc", "content": paras}, "fontSubstitutions": []},
    }


_pc = {}


# 字号阶梯：同一个"角色"的文字在不同页必须一样大，否则每页标题 38/39/41 乱跳，
# 整份课件看起来像拼的。只吸附 ±3px 以内的接近值，不动真正的大/小字。
_TIERS = (15, 18, 21, 26, 32, 40, 48, 60)


def snap_size(s):
    s = int(round(s))
    for t in _TIERS:
        if abs(s - t) <= 3:
            return t
    return s


def make_shape(eid, x, y, w, h, rad, fill, stroke=None, sw=2, z=1):
    w, h = max(1, int(round(w))), max(1, int(round(h)))
    rad = max(0, int(min(rad, w / 2, h / 2)))
    key = (w, h, rad)
    path = _pc.get(key)
    if path is None:
        if rad == 0:
            path = f"M0,0 H{w} V{h} H0 Z"
        else:
            path = (f"M{rad},0 H{w-rad} A{rad},{rad} 0 0 1 {w},{rad} V{h-rad} "
                    f"A{rad},{rad} 0 0 1 {w-rad},{h} H{rad} A{rad},{rad} 0 0 1 0,{h-rad} "
                    f"V{rad} A{rad},{rad} 0 0 1 {rad},0 Z")
        _pc[key] = path
    style = {"fill": {"kind": "solid", "color": {"kind": "srgb", "value": fill}}}
    if stroke:
        style["stroke"] = {"width": sw, "fill": {"kind": "srgb", "value": stroke}}
    return {"id": eid, "type": "shape",
            "transform": {"x": int(round(x)), "y": int(round(y)), "width": w, "height": h},
            "zIndex": z,
            "geometry": {"kind": "custom", "viewBox": {"width": w, "height": h}, "path": path},
            "style": style}


def _grid_lines(items, idx, K, off):
    """表格分隔线。

    源页里的表（.matrix / .ctable / <table>）靠 CSS 的 border-bottom 画线，
    抓取下来的矩形不带这条线，落到 native slide 上"行"就消失了，只剩一列列
    文字悬在米色底上。这里按几何识别：连续 ≥3 行、每行 ≥2 个文字块、
    右边缘对齐 → 认为是一张表，补回横向分隔线和列分隔线。

    返回的是"行 = 若干 item 下标"的结构，线要等版式挪完（上移/段间距分摊）
    之后再按文字的最终位置算，否则线会留在原地、跟表身错开。
    """
    cells = [(i, it) for i, it in enumerate(items)
             if it.get("text") and it["w"] > 20 and it["h"] > 10]
    if len(cells) < 6:
        return []
    rows = []
    for i, it in sorted(cells, key=lambda a: (a[1]["y"], a[1]["x"])):
        if rows and abs(it["y"] - rows[-1][0]) <= 4:
            rows[-1][1].append((i, it))
        else:
            rows.append([it["y"], [(i, it)]])
    groups, run = [], []
    for y, group in rows:
        if len(group) < 2:
            if len(run) >= 3:
                groups.append(run)
            run = []
            continue
        right = max(c["x"] + c["w"] for _, c in group)
        if run and (y - run[-1]["y"] > 60 or abs(right - run[-1]["right"]) > 24):
            if len(run) >= 3:
                groups.append(run)
            run = []
        run.append({"y": y, "right": right, "group": group})
    if len(run) >= 3:
        groups.append(run)
    out = []
    for g in groups:
        left = min(c["x"] for r in g for _, c in r["group"])
        right = max(r["right"] for r in g)
        if right - left < 400:
            continue
        seen = {}
        for r in g:
            for _, c in r["group"]:
                seen[round(c["x"])] = seen.get(round(c["x"]), 0) + 1
        cols = sorted(x for x, n in seen.items() if n >= 2 and x > left + 40)[:3]
        out.append({"rows": [[i for i, _ in r["group"]] for r in g],
                    "cols": cols, "right": right})
    return out


def _draw_grid(grid, els, tf_map, idx, K, off):
    """把识别出来的表当成"一张真表"来排版，而不是给一堆散字补线：
    单元格内边距 12px、文字在行内垂直居中、隔行浅底、行间一条线、列间一条线。
    必须在所有挪动（上移 / 段间距分摊）之后调用。
    """
    rows = []
    for ids in grid["rows"]:
        es = [tf_map[i] for i in ids if i in tf_map]
        if es:
            rows.append(es)
    if len(rows) < 2:
        return

    def box(es):
        return (min(e["transform"]["x"] for e in es),
                max(e["transform"]["x"] + e["transform"]["width"] for e in es),
                min(e["transform"]["y"] for e in es),
                max(e["transform"]["y"] + e["transform"]["height"] for e in es))

    boxes = [box(es) for es in rows]
    left = min(b[0] for b in boxes)
    right = min(max(b[1] for b in boxes), off + grid["right"] * K)
    # 表右沿对齐到版面里同宽的卡片（蓝带/白卡），别让表比上下两块窄一截
    for sh in els:
        t = sh["transform"]
        if sh["type"] != "shape" or t["height"] < 18:
            continue
        if t["x"] <= left + 30 and t["width"] > 500:
            right = max(right, min(t["x"] + t["width"], PLAY_W - 40))

    # 列边界沿用模板自己的列（表头/表身的 x 都是按它排的），只把右沿推到卡片边。
    # 试过按内容重算列宽，结果列和表头对不上、标签列被撑成一条空紫带，已放弃。
    colx = sorted(set([int(round(left))] + [int(round(off + cx * K)) for cx in grid["cols"]]
                      + [int(round(right))]))
    if len(colx) < 3:
        colx = [int(round(left)), int(round(right))]
    ncol = len(colx) - 1

    def col_of(x):
        i = 0
        while i < ncol - 1 and x >= colx[i + 1] - 6:
            i += 1
        return i

    def tf_text(e):
        d = e.get("text", {}).get("doc", {}).get("content", [])
        return "".join(t.get("text", "") for p in d for t in p.get("content", []))

    def tf_size(e):
        d = e.get("text", {}).get("doc", {}).get("content", [])
        try:
            return float(d[0]["attrs"]["fontSize"])
        except Exception:
            return 18.0

    widths = [colx[i + 1] - colx[i] for i in range(ncol)]
    starts = list(colx)
    import os as _os
    if _os.environ.get("SLIDE_DBG"):
        import sys as _s
        print(f"DBG grid P{idx} left={left:.0f} right={right:.0f} colx={colx}"
              f" widths={[round(w) for w in widths]}", file=_s.stderr)

    # 内边距 + 垂直居中 + 贴到重算后的列里
    for es, (bx0, bx1, by0, by1) in zip(rows, boxes):
        rh = by1 - by0
        for e in es:
            t = e["transform"]
            c = col_of(t["x"])
            avail = widths[c] - 26
            # 一行放不下就降一档字号，绝不折成两行把行高撑破
            size = tf_size(e)
            while size > 15 and text_units(tf_text(e)) * size > avail:
                size = max(15, size - 3)
            if size != tf_size(e):
                for p in e["text"]["doc"]["content"]:
                    p["attrs"]["fontSize"] = int(size)
                    p["attrs"]["lineHeightPx"] = int(size * 1.35)
                    for run in p["content"]:
                        for m in run.get("marks", []):
                            a = m.setdefault("attrs", {})
                            a["fontSize"] = f"{int(size)}px"
                            a["lineHeightPx"] = int(size * 1.35)
            t["x"] = starts[c] + 13
            t["width"] = max(40, avail)
            t["y"] = by0 + (rh - t["height"]) / 2.0

    # 隔行浅底（表头行不加）
    for i, (bx0, bx1, by0, by1) in enumerate(boxes):
        if i % 2 == 0 and i > 0:
            els.append(make_shape(f"p{idx}-zb{i}", left, by0 - 1, right - left,
                                  by1 - by0 + 2, 0, "#FAF9F3", z=2))
    # 行线（最后一行的线贴着表底，跟表头紫带同宽）
    for i, (bx0, bx1, by0, by1) in enumerate(boxes[:-1]):
        els.append(make_shape(f"p{idx}-glh{i}", left, by1 + 1, right - left, 1, 0,
                              "#E1DDD0", z=3))
    # 列线
    for j, cx in enumerate(starts[1:-1]):
        els.append(make_shape(f"p{idx}-glv{j}", cx, boxes[0][2] - 2, 1,
                              boxes[-1][3] - boxes[0][2] + 4, 0, "#E7E3D7", z=3))
    # 左右两边 + 表底封口，让表看起来是"一张完整的表"而不是一堆悬空的线
    els.append(make_shape(f"p{idx}-glvl", left, boxes[0][2] - 2, 1,
                          boxes[-1][3] - boxes[0][2] + 4, 0, "#E7E3D7", z=3))
    els.append(make_shape(f"p{idx}-glvr", right - 1, boxes[0][2] - 2, 1,
                          boxes[-1][3] - boxes[0][2] + 4, 0, "#E7E3D7", z=3))
    els.append(make_shape(f"p{idx}-glhb", left, boxes[-1][3] + 1, right - left, 1, 0,
                          "#E1DDD0", z=3))


def build(page, idx, warn=None, total=None):
    K = PLAY_H / page["sh"]
    off = (PLAY_W - page["sw"] * K) / 2.0
    els = []
    n_text = n_shape = 0
    # 舞台底色随页带走：平台 native slide 必须自带 background，否则 rematerialize 直接 500
    stage_bg = rgb_ok(page.get("bg"))
    if not stage_bg:
        m = re.search(r"rgba?\([^)]+\)", page.get("grad") or "")
        stage_bg = rgb_ok(m.group(0)) if m else None
    bg_hex = hex_of(stage_bg) if stage_bg else "#FFFFFF"

    grids = _grid_lines(page["items"], idx, K, off)
    tf_map = {}

    for i, it in enumerate(page["items"]):
        x, y = off + it["x"] * K, it["y"] * K
        w, h = it["w"] * K, it["h"] * K
        # 注：这里刻意不做"逐元素 8px 吸附"。试过一版，相邻卡片各自四舍五入后
        # 会在接缝处撕出 1~4px 白缝（P04 表头被劈成两半）。真正的栅格需要整体
        # 重排，不是把每个矩形取整。
        bg = rgb_ok(it["bg"])
        bd = it["border"]
        if bg or bd:
            # 页底那层整幅底色：内容把 DOM 撑高时它会跟着超出 900，裁回画布内
            is_page_bg = y <= 2 and w >= PLAY_W * 0.86 and h > PLAY_H - 20
            if is_page_bg:
                h = PLAY_H
            fill_hex = hex_of(it["bg"]) if bg else "#FFFFFF"
            stroke_hex = hex_of(bd["color"]) if bd else None
            # 浅色块（卡片底、表格行、提示条）原本没有任何边界，整页就是米色里
            # 更浅的色块，表也看不出是表。统一补一根 1px 暖灰描边；页底整幅底色
            # 和深色块不补。
            # 纯白底板（表格后面那张白卡）不加：它的上下沿会从表下"漏"出一条假线
            if (not stroke_hex and not is_page_bg and h > 2
                    and 0.84 < luma(fill_hex) < 0.965):
                stroke_hex = "#E6E2D7"
            els.append(make_shape(f"p{idx}-s{i}", x, y, w, h, it["rad"] * K,
                                  fill_hex, stroke_hex,
                                  1 if (not bd and stroke_hex) else
                                  (max(1, round(bd["w"] * K)) if bd else 2),
                                  z=2))
            n_shape += 1
        txt = it.get("text") or ""
        if txt:
            if it.get("upper"):
                txt = txt.upper()
            size = snap_size(max(9, it["fs"] * K))
            lh = max(11, round(it["lh"] * K))
            # 平台上的字体与浏览器不是同一套度量，同一个字在平台更宽 → 原本一行的
            # 文字会多折一行，压到下一条。这里按"一行放得下"来定字号：宽了就缩字号，
            # 而不是把盒子撑宽（撑宽会撞到右边的栏）。
            # 字号下限按文本长度分档：正文（≥20 字）不许压到 16 以下，
            # 只有编号、标签这类极短文本才允许 11~15。
            floor = 16 if len(txt) >= 20 else 11
            dom_lines = max(1, int(round(h / max(1, it["lh"])))
                            )
            # 药丸/角标：文字框就是胶囊本身时，字号必须压到"一行塞得进胶囊"，
            # 否则平台上会从胶囊右沿漏出去。
            host = None
            for sh in els:
                if sh["type"] != "shape":
                    continue
                t = sh["transform"]
                if (t["x"] - 1 <= x and t["y"] - 1 <= y
                        and t["x"] + t["width"] >= x + w - 1
                        and t["y"] + t["height"] >= y + h - 1):
                    if host is None or t["width"] < host["transform"]["width"]:
                        host = sh
            if host is not None and len(txt) <= 40:
                inner = host["transform"]["width"] - 16
                fit = int(inner / (text_units(txt) * 1.18))
                if fit < size:
                    floor = min(floor, 13)
                    size = max(floor, fit)
                    lh = max(11, round(size * (it["lh"] / max(1, it["fs"]))))
            # 底卡比文字框宽出一大截、右边空着：直接吃满卡内宽度，别留半页空白
            if host is not None and len(txt) >= 12:
                ht = host["transform"]
                right_room = (ht["x"] + ht["width"] - 8) - (x + w)
                if right_room > 100 and text_units(txt) * size * 1.18 > w:
                    w = w + right_room
            # 胶囊里的标签：文字框贴到胶囊左沿时左边距为 0，平台上字会顶格像被裁。
            # 统一往里收 8px，右沿同步留白。
            if host is not None:
                ht0 = host["transform"]
                if x <= ht0["x"] + 2 and w >= ht0["width"] - 24:
                    x = ht0["x"] + 8
                    w = max(40, w - 12)
            while size > floor and text_units(txt) * size * 1.02 > max(8, w) * dom_lines:
                size -= 1
                lh = max(11, round(size * (it["lh"] / max(1, it["fs"]))))
            # 平台字体度量与浏览器不完全一致，换行后原 rect 常常不够高 → 会裁字。
            # 只向下补高度，绝不改 y：上移会把标题压到上一段正文上。
            # 深底胶囊 + 深色字 = 平台上糊成一团，直接改白字
            text_color = hex_of(it["color"])
            if host is not None:
                try:
                    bgv = host["style"]["fill"]["color"]["value"]
                except Exception:
                    bgv = "#FFFFFF"
                if luma(bgv) < 0.55 and luma(text_color) < 0.55:
                    text_color = "#FFFFFF"
            need = est_lines(txt, max(8, w), size) * lh + 6
            if need > h:
                # 长高前先看下面有没有一块挡着：卡片不能长到压住下一段标题。
                # 有挡的就先小一号字，实在放不下才在空隙内有限长高。
                cap_bottom = None
                for e2 in els:
                    if e2 is host:
                        continue
                    t2 = e2["transform"]
                    if t2["y"] > y + h - 4:
                        x_overlap = min(t2["x"] + t2["width"], x + w) - max(t2["x"], x)
                        if x_overlap > 20 and (cap_bottom is None or t2["y"] < cap_bottom):
                            cap_bottom = t2["y"]
                allowed = None if cap_bottom is None else max(0, (cap_bottom - 6) - (y + h))
                # 先试试把下面那一段整体往下推，给卡片腾地方（页底还有空就不用缩字）
                if allowed is not None and need - h > allowed:
                    delta = (need - h) - allowed
                    bottom = max(e["transform"]["y"] + e["transform"]["height"] for e in els)
                    if bottom + delta <= PLAY_H - 16:
                        for e3 in els:
                            if e3["transform"]["y"] >= cap_bottom:
                                e3["transform"]["y"] += delta
                        cap_bottom += delta
                        allowed += delta
                        if warn is not None and delta > 0:
                            warn.append(f"P{idx} 卡片长高 {int(delta)}px，下方内容顺延")
                while allowed is not None and need - h > allowed and size > 13:
                    size -= 1
                    lh = max(11, round(size * (it["lh"] / max(1, it["fs"]))))
                    need = est_lines(txt, max(8, w), size) * lh + 6
                grow = need - h
                if allowed is not None and grow > allowed:
                    grow = allowed
                # 卡片底是独立的 shape，文字变高后要一起长高，否则字会从卡片下沿漏出去。
                # 只长最内层那张卡：同时长所有祖先会把外框整体撑大，压住下面一整段。
                best = None
                for sh in els:
                    if sh["type"] != "shape":
                        continue
                    t = sh["transform"]
                    # 页底整幅底色永远不许"跟着长高"：它一长就是整页溢出 900
                    if t["width"] >= PLAY_W * 0.86 and t["height"] >= PLAY_H - 20:
                        continue
                    if (t["x"] <= x + 1 and t["y"] <= y + 1
                            and t["x"] + t["width"] >= x + w - 1
                            and t["y"] + t["height"] >= y + h - 1):
                        if best is None or t["width"] * t["height"] < best["transform"]["width"] * best["transform"]["height"]:
                            best = sh
                if best is not None:
                    best["transform"]["height"] += grow
                h = h + grow
            e = make_tf(f"p{idx}-t{i}", x, y, w, h, txt, size,
                        text_color, it["fw"], lh, z=6)
            if e:
                els.append(e)
                tf_map[i] = e
                n_text += 1

    # ---- 版式归一：正文块顶到标题下方 ----
    # 浏览器里 .body 用 margin:auto 垂直居中，量出来的正文常常压在下半页，
    # 上半页空出 200~300px（化学 P02 就是这样塌的）。平台 native slide 不会
    # 重排，只能在这里把正文整体上移，紧贴标题区下沿；标题与块间距不动。
    if els:
        def _y0(e): return e["transform"]["y"]
        def _y1(e): return e["transform"]["y"] + e["transform"]["height"]
        header = [e for e in els if _y0(e) < 240 and _y1(e) <= 250]
        if header:
            header_bottom = max(_y1(e) for e in header)
            body = [e for e in els if _y0(e) >= header_bottom + 40]
            if body:
                body_top = min(_y0(e) for e in body)
                body_bottom = max(_y1(e) for e in body)
                gap = body_top - header_bottom
                if gap > 72 and body_bottom - header_bottom + 28 <= PLAY_H - 34:
                    dy = (header_bottom + 26) - body_top
                    for e in body:
                        e["transform"]["y"] += dy
                    # 归位后底部还剩大片空白：把正文块按纵向等比拉伸（最多 1.15 倍），
                    # 相对间距一起放大，行内标题与正文不会被拆散。
                    body_top2 = min(_y0(e) for e in body)
                    body_bottom2 = max(_y1(e) for e in body)
                    span = max(1, body_bottom2 - body_top2)
                    room = (PLAY_H - 40) - body_top2
                    k = min(1.15, room / span)
                    if k > 1.04:
                        for e in body:
                            e["transform"]["y"] = body_top2 + (e["transform"]["y"] - body_top2) * k
                elif gap > 72 and warn is not None:
                    warn.append(f"P{idx} 正文块上移后超出画布，未做归位")

    # 行间距保底：上下相邻但左右有交叠的两块，间隔不足 18 就把下面整段往下推，
    # 否则像"四步流程"这种组件会贴着上一张卡片的下沿。推不动（会出画布）就放弃。
    for _ in range(3):
        order = sorted(els, key=lambda e: e["transform"]["y"])
        fixed = False
        for a, b in zip(order, order[1:]):
            ta, tb = a["transform"], b["transform"]
            if ta["y"] + ta["height"] > tb["y"] - 18 and ta["y"] + ta["height"] <= tb["y"]:
                if tb["width"] > PLAY_W * 0.9:
                    continue
                x_overlap = min(ta["x"] + ta["width"], tb["x"] + tb["width"]) - max(ta["x"], tb["x"])
                if x_overlap < 40:
                    continue
                dy = 18 - (tb["y"] - (ta["y"] + ta["height"]))
                if dy <= 0:
                    continue
                if max(_y1(e) for e in els) + dy > PLAY_H - 12:
                    continue
                for e in els:
                    if e["transform"]["y"] >= tb["y"]:
                        e["transform"]["y"] += dy
                fixed = True
                break
        if not fixed:
            break

    # 余量分摊：内容整体只占到页面 six 成高时，底部会留下三四成全白（浏览器里
    # 靠 .body 的 margin:auto 居中遮住了这个空，静态 slide 上就露出来）。这里把
    # 内容按"纵向重叠"切成若段，把多余高度均摊进段与段之间；段内元素一起平移，
    # 所以标题/正文/卡片不会被拆散，只是整体变松。
    if els:
        def _span(e):
            t = e["transform"]
            return t["y"], t["y"] + t["height"]

        stick = [e for e in els
                 if not (e["transform"]["width"] >= PLAY_W * 0.86
                         and e["transform"]["height"] >= PLAY_H - 20)
                 and not (_span(e)[0] >= PLAY_H - 76 and e["transform"]["x"] >= PLAY_W - 140)]
        stick.sort(key=lambda e: _span(e)[0])
        bands = []
        for e in stick:
            y0, y1 = _span(e)
            if bands and y0 < bands[-1][1] - 4:
                bands[-1][1] = max(bands[-1][1], y1)
                bands[-1][2].append(e)
            else:
                bands.append([y0, y1, [e]])
        if len(bands) >= 3:
            bottom = bands[-1][1]
            blank = PLAY_H - 34 - bottom
            if blank > PLAY_H * 0.16:
                per = min(46.0, (blank - PLAY_H * 0.09) / (len(bands) - 1))
                if per > 6:
                    for i, b in enumerate(bands[1:], start=1):
                        for e in b[2]:
                            e["transform"]["y"] += per * i
                    if warn is not None:
                        warn.append(f"P{idx} 底部空白 {int(blank)}px，段间距 +{int(per)}px/{len(bands)-1}段")

    # 表格：等上面所有挪动结束后，按文字的最终坐标整表重排（内边距/居中/斑马/框线）
    for g in grids:
        _draw_grid(g, els, tf_map, idx, K, off)


    # 页脚：一条细线 + 右下角"03 / 09"。平台不会像网页那样自动加页号，
    # 缺了这条整页就像一张截图；有了它才像一份课件。
    if total:
        fx = 112
        fw = 1376
        els.append(make_shape(f"p{idx}-ftrule", fx, PLAY_H - 44, fw, 2, 0,
                              "#DAD6CA", z=3))
        label = f"{idx:02d} / {total:02d}"
        tw = int(text_units(label) * 15 * 1.05) + 6
        els.append(make_tf(f"p{idx}-ftnum", fx + fw - tw, PLAY_H - 40, tw, 22,
                           label, 15, "#8C8779", 400, 19, z=6))
        n_text += 1
        n_shape += 1

    over = [e for e in els if e["transform"]["y"] + e["transform"]["height"] > PLAY_H + 2]
    if over and warn is not None:
        warn.append(f"P{idx} 有 {len(over)} 个元素超出画布下沿")

    return {"slide": {
        "schemaVersion": "reach-deck-slide/v2",
        "textCompatibility": "native",
        "id": "slide-" + str(uuid.uuid4()),
        "title": f"第{idx}页",
        "background": {"kind": "solid", "color": {"kind": "srgb", "value": bg_hex}},
        "elements": els,
        "animations": [],
        "duration": 0,
    }}, n_text, n_shape


def emit(html_path, out_path, debug=None, verbose=True):
    """把一份 V1 课件 HTML 导出成平台 native slide JSON。

    返回 {"pages": 页数, "texts": 文字块数, "shapes": 图形块数,
          "warnings": [...], "out": 输出路径}
    """
    pages = asyncio.run(grab(html_path, debug, verbose=verbose))
    slides, warns = [], []
    tt = ts = 0
    for i, pg in enumerate(pages, 1):
        s, nt, ns = build(pg, i, warn=warns, total=len(pages))
        slides.append(s)
        tt += nt
        ts += ns
        if verbose:
            print(f"  P{i:02d} 文字 {nt}  图形 {ns}")

    out_path = os.path.abspath(out_path)
    d = os.path.dirname(out_path)
    if d:
        os.makedirs(d, exist_ok=True)
    json.dump({"nativeSlides": slides}, open(out_path, "w", encoding="utf-8"),
              ensure_ascii=False, indent=1)
    for w in warns:
        print("  ! " + w, file=sys.stderr)
    if verbose:
        print(f"完成：{len(slides)} 页 / 文字 {tt} / 图形 {ts} → {out_path}")
    return {"pages": len(slides), "texts": tt, "shapes": ts,
            "warnings": warns, "out": out_path}


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    if len(args) < 2:
        print("用法：python slide_emit.py <课件.html> <out.slide.json> [--debug dom.json]")
        raise SystemExit(2)
    dbg = None
    if "--debug" in sys.argv:
        dbg = sys.argv[sys.argv.index("--debug") + 1]
    emit(args[0], args[1], debug=dbg)


if __name__ == "__main__":
    main()
