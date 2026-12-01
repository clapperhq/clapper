# Screenshots of every page (1440 and 390) into shots/, plus console errors and horizontal overflow. python -I scripts/shots.py
import io, os, sys
from PIL import Image
from playwright.sync_api import sync_playwright
sys.stdout.reconfigure(encoding="utf-8")
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
base = "http://127.0.0.1:5360"
pages = {"home": "/", "markets": "/markets", "market-settled": "/market/0", "market-open": "/market/31", "overview": "/overview", "activity": "/activity", "cli": "/docs/cli", "create": "/create", "portfolio": "/portfolio", "rules": "/rules", "status": "/status", "docs": "/docs", "404": "/nope"}
only = sys.argv[1:]
bad = 0
with sync_playwright() as p:
    b = p.chromium.launch(args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
    for size, (w, h) in {"desk": (1440, 900), "mob": (390, 844)}.items():
        for name, path in pages.items():
            if only and name not in only: continue
            c = b.new_context(viewport={"width": w, "height": h}, is_mobile=size == "mob", has_touch=size == "mob")
            pg = c.new_page(); errs = []
            pg.on("pageerror", lambda e: errs.append(str(e)))
            pg.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
            pg.goto(base + path); pg.wait_for_timeout(4500 if name == "home" else 2000)
            if name == "404": errs = [e for e in errs if "404" not in e]  # the document itself is a 404
            if name in ("home",): pg.screenshot(path=f"{root}/shots/pass2/{name}-{size}-hero.png")
            for y in range(0, pg.evaluate("document.documentElement.scrollHeight"), 700):
                pg.evaluate(f"scrollTo(0,{y})"); pg.wait_for_timeout(120)
            pg.evaluate("scrollTo(0,0)"); pg.wait_for_timeout(300)
            if name == "home":  # taller than the software-GL texture limit: stitch viewport shots
                pg.add_style_tag(content=".site-head{position:static!important}.skip{display:none}")
                H = pg.evaluate("document.documentElement.scrollHeight"); im = Image.new("RGB", (w, H))
                for y in range(0, H, h):
                    pg.evaluate(f"scrollTo(0,{y})"); pg.wait_for_timeout(700)
                    im.paste(Image.open(io.BytesIO(pg.screenshot())), (0, pg.evaluate("Math.round(scrollY)")))
                im.save(f"{root}/shots/pass2/{name}-{size}.png")
            else: pg.screenshot(path=f"{root}/shots/pass2/{name}-{size}.png", full_page=True)
            sw = pg.evaluate("document.documentElement.scrollWidth"); bw = pg.evaluate("document.body.scrollWidth")
            wide = pg.evaluate("w=>[...document.querySelectorAll('main *')].filter(e=>e.getBoundingClientRect().right>w+1&&!e.closest('.scroll-x,.tape,.tabs,svg,.stage,.orb-a,.marquee,.bg,.mkt-em,pre')).slice(0,3).map(e=>e.tagName+'.'+e.className)", w)
            ok = not errs and sw <= w and not wide; bad += not ok
            print("ok " if ok else "BAD", size, name, "scrollW", sw, bw, "errors", errs, "wide", wide, flush=True)
            c.close()
    b.close()
print("problems:", bad)
