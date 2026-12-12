# -*- coding: utf-8 -*-
"""字幕不遮挡几何检测（质量门，可对任意 stem 使用，也可作为模块导入）。
只检测 #sheet 内的实际课件内容，天然排除 drawer/scrim/toast 等覆盖层。
命令行：python _verify_caption.py <stem>
模块：  from _verify_caption import verify_caption; ok, errs = verify_caption(stem)
"""
import json, os, sys
from playwright.sync_api import sync_playwright

BASE = os.path.dirname(os.path.abspath(__file__))
from _paths import CHROME  # 自动探测：CHROME_PATH 环境变量 > ms-playwright > 系统 Chrome/Edge
def _run(p, w, h, stem, url, cuts, errors):
    pg = p.new_page(viewport={"width": w, "height": h})
    js_errs = []
    pg.on("pageerror", lambda e: js_errs.append(str(e)))
    pg.goto(url, wait_until="domcontentloaded", timeout=30000)
    pg.wait_for_function("()=>(typeof HAS_FULL !== 'undefined') ? HAS_FULL : false", timeout=10000)
    pg.wait_for_function("()=>lecture.readyState>=1", timeout=15000)
    pg.evaluate("()=>startTick()")

    # 1) 轮询等待 subbar 稳定落在 stage 下边界之下（不在过渡瞬时态取一次就断言）
    pg.evaluate("(t)=>{lecture.currentTime=t}", cuts[0] + 0.1)
    pg.wait_for_function("""()=>{
      const s=document.getElementById('stage').getBoundingClientRect();
      const b=document.querySelector('.subbar').getBoundingClientRect();
      const c=document.getElementById('caption').getBoundingClientRect();
      return b.top>=s.bottom-1 && c.top>=s.bottom-1;
    }""", timeout=8000)

    # 2) 每个 cut 点：课件元素"被 sheet 裁切后的可见部分"与 subbar 不相交。
    #    内容超长时内部元素布局矩形会延伸，但被 sheet overflow 裁切，可见部分不超过 sheet 边界，
    #    故用元素与 sheet 的交集代表真实可见区域，避免把不可见的溢出部分误判成遮挡。
    for i in range(len(cuts)):
        pg.evaluate("(t)=>{lecture.currentTime=t}", cuts[i] + 0.1)
        pg.wait_for_timeout(160)
        hit = pg.evaluate("""()=>{
          const sh=document.getElementById('sheet').getBoundingClientRect();
          const sub=document.querySelector('.subbar').getBoundingClientRect();
          const out=[];
          document.getElementById('sheet').querySelectorAll('*').forEach(el=>{
            const cs=getComputedStyle(el);
            if(cs.display==='none'||cs.visibility==='hidden'||(+cs.opacity)===0) return;
            const r=el.getBoundingClientRect();
            // 可见矩形 = 元素矩形与 sheet 裁切矩形的交集
            const vis={left:Math.max(r.left,sh.left),right:Math.min(r.right,sh.right),
                       top:Math.max(r.top,sh.top),bottom:Math.min(r.bottom,sh.bottom)};
            if(vis.right<=vis.left||vis.bottom<=vis.top) return;
            const intersects=!(vis.right<=sub.left+1||sub.right<=vis.left-1||vis.bottom<=sub.top+1||sub.bottom<=vis.top-1);
            if(intersects) out.push(el.className.toString().split(' ')[0]||el.tagName);
          });
          return out.slice(0,5);
        }""")
        assert not hit, "cut%d 有可见课件元素与字幕栏相交：%s" % (i, hit)

    # 3) 全程 subbar 始终在 stage 下方
    ok = pg.evaluate("""()=>{
      const s=document.getElementById('stage').getBoundingClientRect();
      const b=document.querySelector('.subbar').getBoundingClientRect();
      return b.top>=s.bottom-1;
    }""")
    assert ok
    pg.close()
    if js_errs:
        errors.extend(js_errs)


def verify_caption(stem, base_url="http://127.0.0.1:8123"):
    """返回 (ok, errors)。"""
    adir = os.path.join(BASE, "static", "courses", "audio", stem)
    mf = json.load(open(os.path.join(adir, "manifest.json"), encoding="utf-8"))
    cuts = mf["cuts"]
    url = "%s/courses/%s.html" % (base_url, stem)
    errors = []
    try:
        with sync_playwright() as p:
            b = p.chromium.launch(executable_path=CHROME, headless=True, args=[
                "--no-sandbox", "--autoplay-policy=no-user-gesture-required"])
            _run(b, 1280, 800, stem, url, cuts, errors)
            _run(b, 375, 812, stem, url, cuts, errors)
            b.close()
    except Exception as e:
        errors.append(repr(e))
    return (not errors, errors)


if __name__ == "__main__":
    stem = sys.argv[1]
    ok, errs = verify_caption(stem)
    mf = json.load(open(os.path.join(BASE, "static", "courses", "audio",
                                     stem, "manifest.json"), encoding="utf-8"))
    print("=== 字幕不遮挡验证：%s ===" % stem)
    if not ok:
        for e in errs:
            print("  [错误] " + e)
        print("结果：不通过")
        sys.exit(1)
    print("桌面+手机：字幕位于 stage 下方，%d 个 cut 点均无课件内容与字幕栏相交"
          % len(mf["cuts"]))
    print("结果：通过")

