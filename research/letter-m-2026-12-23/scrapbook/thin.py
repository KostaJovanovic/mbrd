"""Scratch: the badly cut letter, thinner. thin.py shapes | thin.py papers <grow> <seed>"""
import sys, time, re
from pathlib import Path
sys.path.insert(0, 'J:/Projekti/mbrd/research/wallpaper-photos')
import gen
import numpy as np
from PIL import Image, ImageFilter
HERE = Path(__file__).resolve().parent
gen.W, gen.H = 1536, 1024
text = lambda f, n: eval(re.search(n + r' = (\(.*?\'\))\n', (HERE / f).read_text(encoding='utf-8'), re.S)[1])
BAD, REAL = text('paper2.py', 'BAD').replace(', some parts too fat', '').replace('some parts too fat, ', ''), text('paper4.py', 'REAL')
C = {'white': ('off-white drawing paper', (236, 231, 220)), 'blue': ('ultramarine blue sugar paper', (38, 66, 150)), 'pink': ('dusty rose pink sugar paper', (222, 150, 152)),
     'mustard': ('mustard yellow sugar paper', (226, 178, 52)), 'green': ('leaf green sugar paper', (62, 120, 76))}
def go(name, g):
    t = time.time(); gen.run(g)[0].convert('RGB').save(HERE / (name + '.png')); print(name, f'{time.time() - t:.0f}s', flush=True)
def shape(grow):
    m = Image.open(HERE / 'mask.png').convert('L').resize((1500, 960)); a = Image.new('L', (1536, 1024), 255); a.paste(m, (18, 32))
    a.filter(ImageFilter.GaussianBlur(grow)).point(lambda v: 232 if v < 252 else 5).convert('RGB').save(HERE / f'thin-shape-{grow}.png')
    return gen.upload(HERE / f'thin-shape-{grow}.png', f'mbrd_m_thin_{grow}.png')
if sys.argv[1] == 'shapes':
    for g in (5, 9):
        for s in (1, 2, 3): go(f'thin-{g}-{s}', gen.qwen(BAD, s, init=shape(g), start=2))
else:
    a = np.asarray(Image.open(HERE / f'thin-{sys.argv[2]}-{sys.argv[3]}.png').convert('L').filter(ImageFilter.MedianFilter(15)).point(lambda v: 255 if v > 120 else 0).filter(ImageFilter.GaussianBlur(.8)), float)[..., None] / 255
    for c, (words, rgb) in C.items():
        p = HERE / f'thint-{c}.png'; Image.fromarray((np.clip(a, 0, 1) * np.array(rgb)).astype(np.uint8)).save(p)
        go(f'thined-{c}', gen.qwen(REAL.format(words), 3, [gen.upload(p, f'mbrd_m_thint_{c}.png')]))
