import sys, time
from pathlib import Path
sys.path.insert(0, 'J:/Projekti/mbrd/research/wallpaper-photos')
import gen
from PIL import Image
import numpy as np
HERE = Path(__file__).resolve().parent
gen.W, gen.H = 1536, 1024
BACKS = ('Turn every flat pale shape into its own real scrap of plain white printer paper on a flat pure black background, seen from directly '
         'above. A child cut each scrap out with scissors, badly and in a hurry: every outline is a crude lopsided polygon of a few long '
         'straight snips meeting at sharp corners, never a smooth curve, never following small details. Keep every scrap in its place and at '
         'its size, and keep them apart. Flat thin paper, faint fibres, a crease here and there. Blank, no text, no shadows, no frames.')
REAL = ('A flat-bed scan of a lowercase letter m cut out of {} with scissors, lying on a pure black background. Keep the crooked, '
        'badly cut outline exactly as it is. Thin smooth flat paper like school craft paper: even colour, very fine short fibres and specks, '
        'faint wrinkles. No bumps, no relief, no embossing, no plaster, no chipped edges, no border, no shadow, no text. The edge is a clean single scissor cut.')
C = {'white': ('off-white drawing paper', (236, 231, 220)), 'blue': ('ultramarine blue sugar paper', (38, 66, 150)), 'pink': ('dusty rose pink sugar paper', (222, 150, 152)),
     'mustard': ('mustard yellow sugar paper', (226, 178, 52)), 'green': ('leaf green sugar paper', (62, 120, 76))}
def go(name, g):
    t = time.time(); gen.run(g)[0].convert('RGB').save(HERE / (name + '.png')); print(name, f'{time.time() - t:.0f}s', flush=True)
a = np.asarray(Image.open(HERE / 'p2-i2i2-1.png').convert('L'), float)[..., None] / 236
for c, (words, rgb) in C.items():
    p = HERE / f'tint-{c}.png'; Image.fromarray((np.clip(a, 0, 1) * np.array(rgb)).astype(np.uint8)).save(p); src = gen.upload(p, f'mbrd_m_tint_{c}.png')
    if 'papers' in sys.argv: go(f'ed-{c}', gen.qwen(REAL.format(words), 3, [src])); go(f'im-{c}', gen.qwen(REAL.format(words), 3, init=src, start=4))
if 'backs' in sys.argv:
    for f in sorted(HERE.glob('fat-*5-80-?-?.png')): go('done-' + f.stem, gen.qwen(BACKS, 2, [gen.upload(f, 'mbrd_m_' + f.name)]))
