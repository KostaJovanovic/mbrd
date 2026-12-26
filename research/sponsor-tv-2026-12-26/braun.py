"""Makes braun.html, the twelve TVs after things Braun made, from braun.js and the shared
drawing code in template.html and tvs.js. The screens show the ads the app ships."""
import base64, json
from pathlib import Path

here = Path(__file__).resolve().parent
repo = here.parent.parent
b64 = lambda p: base64.b64encode(p.read_bytes()).decode()

TVS = [
    ("J1", "HF 1 television, 1958", 3), ("J2", "FS 1000 television, 1967", 2), ("J3", "Portable television, a 1962 model", 0),
    ("J4", "SK 4 radio and record player, 1956", 1), ("J5", "regie 510 receiver, 1972", 2), ("J6", "ET 66 calculator, 1987", 4),
    ("J7", "HLD 4 hair dryer, 1970", 0), ("J8", "phase 1 alarm clock, 1971", 2), ("J9", "AB 1 alarm clock, 1987", 3),
    ("J10", "micron plus shaver, about 1980", 1), ("J11", "HT 2 toaster, 1963", 4), ("J12", "KM 3 kitchen machine, 1957", 0),
]
ADS = ["kosta", "links", "omar", "analyser", "horse"]
script = (here / "template.html").read_text("utf-8")
script = script[script.index("let uid=0;"):script.index("{{TVS}}")]
# The channel number where the app has it.
old = '<text x="${x+20}" y="${y+34}" fill="#9dff8a"'
assert old in script
script = script.replace(old, '<text x="${x+w-20}" y="${y+34}" text-anchor="end" stroke="#000" stroke-opacity=".62" stroke-width="5" stroke-linejoin="round" paint-order="stroke" fill="#9dff8a"')
ch = [{"n": a, "k": "", "big": "", "img": "data:image/webp;base64," + b64(repo / f"web/assets/img/tv/{a}.webp")} for a in ADS]
html = f"""<!doctype html><html lang="en"><head><meta charset="utf-8"><title>TVs after Braun</title><style>
@font-face{{font-family:Geist;font-weight:100 900;src:url(data:font/woff2;base64,{b64(repo / "web/assets/fonts/geist-latin.woff2")})}}
body{{margin:0;padding:34px;background:#f4f4f3;color:#222;font:500 16px/1.35 Geist,sans-serif}}
main{{display:grid;grid-template-columns:repeat(3,440px);gap:44px 46px;width:max-content;margin:auto}}
figure{{margin:0}} figure svg{{display:block;filter:drop-shadow(0 3px 5px rgb(0 0 0/.22))}} .row{{display:flex;justify-content:space-between;align-items:center;margin-top:14px}}
b{{font-weight:600;font-size:21px;display:block}} [data-tv]{{cursor:pointer}}
</style></head><body><main>{"".join(f'<figure><div data-tv="{k}" data-ch="{c}"></div><div class="row"><span><b>{k}</b>{n}</span><div data-tv="{k}" data-off="1" data-w="124"></div></div></figure>' for k, n, c in TVS)}</main>
<script>const CH={json.dumps(ch)};
{script}
{(here / "tvs.js").read_text("utf-8")}
{(here / "braun.js").read_text("utf-8")}
// A click changes the channel.
document.querySelectorAll('[data-tv]').forEach(el=>{{const d=el.dataset,s={{ch:+(d.ch||0),off:!!d.off,snd:false}},w=+(d.w||440);
 const draw=()=>{{const [W,H,b]=TV[d.tv](s);el.innerHTML=`<svg width="${{w}}" height="${{w*H/W}}" viewBox="0 0 ${{W}} ${{H}}">${{b}}</svg>`}};
 el.onclick=()=>{{if(s.off)s.off=false;else s.ch=(s.ch+1)%5;draw()}};draw()}});
</script></body></html>"""
(here / "braun.html").write_text(html, "utf-8", newline="\n")
print(len(html))
