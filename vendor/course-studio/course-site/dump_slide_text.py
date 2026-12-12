# -*- coding: utf-8 -*-
"""把 slide JSON 里的文字按页抽成纯文本，方便人读内容。用法：python dump_slide_text.py <slide.json> [out.txt]"""
import sys, io, json

path = sys.argv[1]
out = sys.argv[2] if len(sys.argv) > 2 else None
d = json.load(io.open(path, encoding="utf-8"))
lines = []
for i, ns in enumerate(d["nativeSlides"], 1):
    lines.append("==== P%02d ====" % i)
    for el in ns["slide"]["elements"]:
        if el.get("type") != "textFrame":
            continue
        doc = el["text"]["doc"]
        for para in doc.get("content", []):
            buf = []
            for node in para.get("content", []):
                if node.get("type") == "text":
                    buf.append(node.get("text", ""))
            t = "".join(buf).strip()
            if t:
                lines.append(t)
    lines.append("")
txt = "\n".join(lines)
if out:
    io.open(out, "w", encoding="utf-8").write(txt)
print(txt)
