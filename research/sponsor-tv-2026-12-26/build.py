"""Makes tvs.html, every TV mockup on one page, from template.html and tvs.js. Usage: build.py, needs Pillow.
Takes its fonts and pictures from this repository (.github/readme and web/assets)."""
import base64, io, json
from pathlib import Path
from PIL import Image

here = Path(__file__).resolve().parent
repo = here.parent.parent
b64 = lambda b: base64.b64encode(b).decode()


def jpg(im, w, q=80):
    im = im.convert("RGB")
    im = im.resize((w, round(im.height * w / im.width)), Image.LANCZOS)
    buf = io.BytesIO()
    im.save(buf, "JPEG", quality=q)
    return "data:image/jpeg;base64," + b64(buf.getvalue())


b1, b2, b3 = (Image.open(repo / f".github/readme/{n}-board.jpg") for n in ("first", "flower", "dark"))
k = b1.width / 2420
crop = lambda im, box, k=1: im.crop(tuple(round(v * k) for v in box))
og = Image.open(repo / "web/assets/img/og.jpg")
fonts = repo / "web/assets/fonts"

# key in tvs.js, name, board behind it, look level of the card, channel it opens on
TVS = [
    ("D2", "D2. Braun, portable (chosen)", 1, "", 1),
    ("A", "A. Black portable", 1, "", 2),
    ("B", "B. Red space-age", 2, "soft", 1),
    ("C", "C. Grey studio monitor", 3, "harsh", 3),
    ("D", "D. Braun, first try", 1, "", 2),
    ("D1", "D1. Braun, living room", 1, "", 2),
    ("E", "E. Teenage Engineering, first try", 1, "", 1),
    ("E1", "E1. Teenage Engineering, metal", 1, "", 3),
    ("E2first", "E2. Teenage Engineering, white, first drawing", 2, "soft", 0),
    ("E2", "E2. Teenage Engineering, white, redrawn", 2, "soft", 0),
    ("E3", "E3. Teenage Engineering, painted metal", 1, "", 3),
    ("E3b", "E3 in blue", 1, "", 3),
    ("F", "F. Nothing, first try", 3, "harsh", 2),
    ("F1first", "F1. Nothing, white, first drawing", 1, "", 1),
    ("F1", "F1. Nothing, white, redrawn", 1, "", 1),
    ("F2first", "F2. Nothing, black, first drawing", 3, "harsh", 2),
    ("F2", "F2. Nothing, black, redrawn", 3, "harsh", 2),
    ("G", "G. Globe", 2, "soft", 3),
    ("H", "H. Yellow and rubber", 1, "", 0),
]
wins = [f'<h2>{name}</h2><div class="fit"><div class="win {cls}" style="background-image:var(--b{b})"><div class="scrim"></div>'
        f'<div class="pair" id="{key}" data-tv="{key}" data-card="one" data-ch="{ch}"></div></div></div>' for key, name, b, cls, ch in TVS]
phone = '<div class="phone"><div class="scrim"></div><div class="stack" data-tv="D2" data-card="one" data-ch="1" data-w="286"{}></div></div>'
body = "\n".join([
    wins[0],
    '<h2>D2 on the board</h2><p class="cap">On, and turned off.</p><div class="two"><div class="board" data-mini="1"></div><div class="board" data-mini="off"></div></div>',
    '<h2>D2 on a phone</h2><p class="cap">On, and after Turn off.</p><div class="phones">' + phone.format("") + phone.format(' data-off="1"') + "</div>",
    '<h2>Every TV at board size</h2><p class="cap">On, and turned off.</p><div class="line"></div>',
    *wins[1:],
])
vals = {
    "BODY": body, "TVS": (here / "tvs.js").read_text("utf-8"), "LINE": json.dumps([[t[0], t[0]] for t in TVS]),
    "GEIST": b64((fonts / "geist-latin.woff2").read_bytes()),
    "VOLLKORN": b64((fonts / "vollkorn-latin.woff2").read_bytes()),
    "B1": jpg(b1, 1600), "B2": jpg(b2, 1424), "B3": jpg(b3, 1424),
    "P_CAM": jpg(crop(b1, (1655, 600, 1895, 765), k), 480),
    "P_PUG": jpg(crop(b1, (880, 760, 1100, 935), k), 480),
    "P_FROG": jpg(crop(b2, (1384, 706, 1560, 890)), 480),
    "P_FLOWER": jpg(og.crop((0, 0, round(og.width * 0.25), og.height)), 480),
}
html = (here / "template.html").read_text("utf-8")
for name, v in vals.items():
    html = html.replace("{{" + name + "}}", v)
assert "{{" not in html
(here / "tvs.html").write_text(html, "utf-8", newline="\n")
print(len(html))
