# Overflow, clipped text and console errors for every page at five widths, plus reduced motion. python -I scripts/widths.py
from playwright.sync_api import sync_playwright
P = ["/", "/overview", "/markets", "/market/0", "/market/31", "/market/38", "/create", "/portfolio", "/activity", "/status", "/rules", "/docs", "/verify", "/admin/login", "/docs/cli", "/nope"]
bad = 0
with sync_playwright() as p:
    b = p.chromium.launch(channel="chrome", args=["--use-angle=d3d11"])
    for w, h, red in ((1440, 900, 0), (1280, 800, 0), (1024, 768, 0), (768, 1024, 0), (390, 844, 0), (1440, 900, 1)):
        c = b.new_context(viewport={"width": w, "height": h}, reduced_motion="reduce" if red else "no-preference"); pg = c.new_page(); errs = []
        pg.on("pageerror", lambda e: errs.append(str(e))); pg.on("console", lambda m: errs.append(m.text) if m.type == "error" and "404" not in m.text else None)
        for u in P:
            pg.goto("http://127.0.0.1:5360" + u); pg.wait_for_timeout(1500)
            wide = pg.evaluate("w=>[...document.querySelectorAll('main *, .site-head *')].filter(e=>e.getBoundingClientRect().width>0&&e.getBoundingClientRect().right>w+1&&!e.closest('.scroll-x,.tape,.tabs,svg,.orb-a,.al-orb,.marquee,pre,.mkt-em,.mrow-em')).slice(0,3).map(e=>e.tagName+'.'+e.className)", w)
            sw = pg.evaluate("document.documentElement.scrollWidth")
            if wide or sw > w or errs: bad += 1; print("BAD", w, "reduced" if red else "", u, sw, wide, errs); errs.clear()
        print("done", w, red, flush=True); c.close()
    b.close()
print("problems", bad)
