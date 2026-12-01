# Viewport frames of a page at scroll stops, joined in one sheet. python -I scripts/frames.py <path> <out.png> [width] [height] [cols]
import io, os, sys
from PIL import Image
from playwright.sync_api import sync_playwright
path, out = sys.argv[1], sys.argv[2]
w, h, cols = [int(x) for x in (sys.argv[3:6] + ["1440", "900", "3"][len(sys.argv[3:6]):])]
with sync_playwright() as p:
    b = p.chromium.launch(channel="chrome", args=["--use-angle=d3d11"])
    c = b.new_context(viewport={"width": w, "height": h}, is_mobile=w < 500, has_touch=w < 500); pg = c.new_page()
    pg.on("pageerror", lambda e: print("ERR", e)); pg.on("console", lambda m: print("CON", m.text) if m.type == "error" else None)
    pg.goto("http://127.0.0.1:5360" + path); pg.wait_for_timeout(5500)
    H = pg.evaluate("document.documentElement.scrollHeight"); ims = []; y = 0
    while y < H and len(ims) < 40:
        pg.evaluate(f"scrollTo({{top:{y},behavior:'instant'}})"); pg.wait_for_timeout(1300)
        im = Image.open(io.BytesIO(pg.screenshot())).convert("RGB"); ims.append(im)
        if y + h >= H: break
        y += h - 90; H = pg.evaluate("document.documentElement.scrollHeight")
    print("height", H, "frames", len(ims), "gl", pg.evaluate("document.documentElement.className"), "scrollW", pg.evaluate("document.documentElement.scrollWidth"))
    tw = min(w, 1920 // cols); th = round(h * tw / w); rows = -(-len(ims) // cols)
    s = Image.new("RGB", (cols * (tw + 6), rows * (th + 6)), (60, 60, 60))
    for i, m in enumerate(ims): s.paste(m.resize((tw, th), Image.LANCZOS), (i % cols * (tw + 6), i // cols * (th + 6)))
    s.save(out)
    d = os.path.splitext(out)[0]; os.makedirs(d, exist_ok=True)
    for i, m in enumerate(ims): m.save(f"{d}/{i:02d}.png")
    b.close()
