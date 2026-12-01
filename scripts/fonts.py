# Pins and subsets the chosen faces: Anybody 260 at width 112 (display), Geist 400-600, Geist Mono 400-500. python -I scripts/fonts.py
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer
from fontTools import subset
import io, os
os.chdir(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.makedirs("server/fonts", exist_ok=True)
U = list(range(0x20, 0x7F)) + [0xA0, 0xB7, 0xD7, 0x2026, 0x2212, 0x2192]


def make(src, axes, out, flavor):
    f = instancer.instantiateVariableFont(TTFont(src), axes)
    b = io.BytesIO(); f.flavor = None; f.save(b); b.seek(0); f = TTFont(b)
    o = subset.Options(); o.layout_features = ["*"]; o.flavor = flavor
    s = subset.Subsetter(o); s.populate(unicodes=U); s.subset(f)
    fam = os.path.basename(out).split(".")[0].replace("GeistMono", "Geist Mono")  # one plain family name per file, so resvg can find it
    for n in list(f["name"].names):
        if n.nameID in (16, 17, 21, 22, 25): f["name"].removeNames(nameID=n.nameID)
    for i, v in ((1, fam), (2, "Regular"), (4, fam), (6, fam.replace(" ", ""))): f["name"].setName(v, i, 3, 1, 0x409)
    f.flavor = flavor; f.save(out); print(out, os.path.getsize(out))


for flavor, d, e in (("woff2", "web/fonts", "woff2"), (None, "server/fonts", "ttf")):
    make("fonts/Anybody.woff2", {"wght": 260, "wdth": 112}, f"{d}/Anybody.{e}", flavor)
    make("fonts/Geist.woff2", {"wght": (400, 600)} if flavor else {"wght": 400}, f"{d}/Geist.{e}", flavor)
    make("fonts/GeistMono.woff2", {"wght": (400, 500)} if flavor else {"wght": 400}, f"{d}/GeistMono.{e}", flavor)
