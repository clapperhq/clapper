# Builds web/assets/tickers/<SYM>.svg (colour tile) and <SYM>-m.svg (monochrome glyph for dense tables) from CC0 icon
# sets in .tmp/dl (npm i simple-icons@9.21.0). ETFs have no CC0 issuer mark, so they get a monogram tile in our style.
# Sources: ASSETS.md. python -I scripts/tickers.py
import os, re
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
si = root + "/.tmp/dl/node_modules/simple-icons/icons/"
out = root + "/web/assets/tickers/"
brand = {  # symbol: (icon, tile background, glyph colour)
    "NVDA": ("nvidia", "#76B900", "#0b0f0a"), "TSLA": ("tesla", "#CC0000", "#fff"), "AAPL": ("apple", "#E9ECEA", "#0b0d0c"),
    "MSFT": ("microsoft", "#16191A", "ms"), "AMZN": ("amazon", "#FF9900", "#141414"), "META": ("meta", "#0467DF", "#fff"),
    "GOOGL": ("google", "#F4F6F5", "#4285F4"), "AMD": ("amd", "#16191A", "#fff"), "COIN": ("coinbase", "#0052FF", "#fff"),
    "MSTR": ("microstrategy", "#D9232E", "#fff"), "PLTR": ("palantir", "#101113", "#fff"), "BTC": ("bitcoin", "#F7931A", "#fff"),
    "ETH": ("ethereum", "#627EEA", "#fff"), "LINK": ("chainlink", "#375BD2", "#fff")}
mono = {"SPY": "SP", "QQQ": "QQ", "GLD": "Au", "SLV": "Ag", "USO": "Oil", "EWY": "KR"}
os.makedirs(out, exist_ok=True)


def w(n, s):
    open(out + n, "w", encoding="utf8", newline="\n").write(s)


NS = 'xmlns="http://www.w3.org/2000/svg"'
for sym, (icon, bg, fg) in brand.items():
    d = re.search(r'<path d="([^"]+)"', open(si + icon + ".svg", encoding="utf8").read()).group(1)
    if fg == "ms":
        g = '<path fill="#F25022" d="M9 9h6.6v6.6H9z"/><path fill="#7FBA00" d="M16.4 9H23v6.6h-6.6z"/><path fill="#00A4EF" d="M9 16.4h6.6V23H9z"/><path fill="#FFB900" d="M16.4 16.4H23V23h-6.6z"/>'
    else:
        g = f'<path fill="{fg}" transform="translate(7 7) scale(.75)" d="{d}"/>'
    if sym == "COIN":  # the CC0 glyph is the wordmark, too small at 16 px: draw the ring with its opening
        d = "M21.5 14.4A9.8 9.8 0 1 1 21.5 9.6H17.3A5.6 5.6 0 1 0 17.3 14.4Z"
        g = f'<path fill="{fg}" transform="translate(5.5 4) " d="{d}"/>'
    w(sym + ".svg", f'<svg {NS} viewBox="0 0 32 32"><rect width="32" height="32" rx="2" fill="{bg}"/>{g}</svg>')
    w(sym + "-m.svg", f'<svg {NS} viewBox="0 0 24 24"><path fill="#ECEFEA" d="{d}"/></svg>')
f = TTFont(root + "/server/fonts/Geist.ttf"); gs = f.getGlyphSet(); cm = f.getBestCmap(); upm = f["head"].unitsPerEm
for sym, t in mono.items():
    x = 0; paths = []
    for ch in t:
        p = SVGPathPen(gs); gs[cm[ord(ch)]].draw(p); paths.append((x, p.getCommands())); x += gs[cm[ord(ch)]].width
    px = 12 if len(t) == 2 else 9.5
    s = px / upm; ox = 16 - x * s / 2; oy = 16 + .355 * px
    g = "".join(f'<path transform="translate({ox + a * s:.2f} {oy:.2f}) scale({s:.5f} {-s:.5f})" d="{d}"/>' for a, d in paths)
    w(sym + ".svg", f'<svg {NS} viewBox="0 0 32 32"><rect width="32" height="32" rx="2" fill="#191F1D"/><circle cx="16" cy="16" r="11.5" fill="none" stroke="#ECEFEA" stroke-opacity=".34"/><g fill="#ECEFEA">{g}</g></svg>')
    w(sym + "-m.svg", f'<svg {NS} viewBox="5 5 22 22"><g fill="#ECEFEA">{g}</g></svg>')
print(len(os.listdir(out)), "files")
