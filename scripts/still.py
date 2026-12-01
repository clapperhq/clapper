# Renders the orb's five poses to web/img/orb-<pose>.webp with the real scene (needs npm run build and the server).
# These are the fallback on phones, with reduced motion and before WebGL is ready. python -I scripts/still.py
import base64, io, os, sys
from PIL import Image
from playwright.sync_api import sync_playwright
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
JS = """async ([pose, size, share]) => { const c = document.createElement('canvas').transferControlToOffscreen(); const w = new Worker('/js/orb-worker.js', { type: 'module' });
 return await new Promise((ok, no) => { w.onmessage = async ({ data }) => { if (data.failed) no(new Error(data.failed)); if (data.ready) w.postMessage({ call: ['snap', pose, size, share] });
 if (data.blob) { const r = new FileReader(); r.onload = () => { w.terminate(); ok(r.result.split(',')[1]); }; r.readAsDataURL(data.blob); } }; w.postMessage({ init: { dpr: 1 }, canvas: c }, [c]); }); }"""
only = sys.argv[1:]
with sync_playwright() as p:
    b = p.chromium.launch(channel="chrome"); pg = b.new_page(); pg.goto("http://127.0.0.1:5360/rules")
    for pose in only or ["whole", "split", "louvre", "fan", "stack"]:
        im = Image.open(io.BytesIO(base64.b64decode(pg.evaluate(JS, [pose, 1000, 0.58]))))
        im.resize((760, 760), Image.LANCZOS).save(f"{root}/web/img/orb-{pose}.webp", quality=80, method=6)
        print(pose, os.path.getsize(f"{root}/web/img/orb-{pose}.webp"))
    b.close()
