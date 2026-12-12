# -*- coding: utf-8 -*-
"""不走 workflow：直接把断点里已生成的 11 页拼成一份 deck 并渲染 + 导出 slide。
用于 DeepSeek 余额不足、想先看化学课生成效果时。用法：python partial_deck.py 氧化还原反应"""
import sys, os, json, io, time, random
BASE = os.path.dirname(os.path.abspath(__file__))

topic = sys.argv[1] if len(sys.argv) > 1 else "氧化还原反应"
ck = os.path.join(BASE, "_wf_checkpoint", topic)
outline = json.load(io.open(os.path.join(ck, "outline.json"), encoding="utf-8"))
session = json.load(io.open(os.path.join(ck, "session.json"), encoding="utf-8"))
pages = session["pages"]
print("已生成页：", len(pages), "步数：", [int(p["s"]) for p in pages])

from build import render
from slide_emit import emit

doc = {"meta": outline.get("meta", {}), "pages": pages}
stem = "wf_" + time.strftime("%m%d%H%M%S") + str(random.randint(1000, 9999))
html_path = os.path.join(BASE, "static", "courses", stem + ".html")
render(doc, html_path, audio_map={})
slide_path = os.path.join(BASE, "static", "slides", stem + ".slide.json")
st = emit(html_path, slide_path)
print("HTML:", html_path)
print("SLIDE:", slide_path, st)
