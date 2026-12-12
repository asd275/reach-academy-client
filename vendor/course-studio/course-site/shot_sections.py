# -*- coding: utf-8 -*-
"""按 section 序号截 deck-render 出来的 HTML。用法：python shot_sections.py <html> <outdir> 1 3 5"""
import sys, os
from playwright.sync_api import sync_playwright
from _paths import CHROME

html, outdir = sys.argv[1], sys.argv[2]
idxs = [int(x) for x in sys.argv[3:]] or [1]
os.makedirs(outdir, exist_ok=True)
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME, headless=True, args=["--no-sandbox"])
    pg = b.new_page(viewport={"width": 1700, "height": 1000})
    pg.goto("file:///" + html.replace("\\", "/"), wait_until="domcontentloaded")
    pg.wait_for_timeout(500)
    secs = pg.query_selector_all("section.pg")
    print("sections:", len(secs))
    for i in idxs:
        if i >= len(secs):
            continue
        out = os.path.join(outdir, "sec%02d.png" % i)
        secs[i].screenshot(path=out)
        print(out)
    b.close()
