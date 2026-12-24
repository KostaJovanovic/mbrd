"""Scratch: badly cut paper, looser. m-<start>: repaint the letter from a later or earlier step. backs: one paper per piece, from a sheet of silhouettes."""
import sys, time, json
from pathlib import Path
sys.path.insert(0, 'J:/Projekti/mbrd/research/wallpaper-photos')
import gen
from PIL import Image, ImageFilter
HERE = Path(__file__).resolve().parent
gen.W, gen.H = 1536, 1024


def shape(grow, cut=250):
    m = Image.open(HERE / 'mask.png').convert('L').resize((1500, 960))
    a = Image.new('L', (1536, 1024), 255); a.paste(m, (18, 32))
    a = a.filter(ImageFilter.GaussianBlur(grow)).point(lambda v: 232 if v < cut else 5)
    p = HERE / f'shape-{grow}.png'; a.convert('RGB').save(p)
    return gen.upload(p, f'mbrd_m_shape_{grow}.png')


BAD = ('A child\'s scrapbook: a big lowercase letter m that a small child cut out of thick off-white paper with blunt scissors, '
       'photographed from directly above on a flat pure black background. The cutting is very bad: the outline is a chain of '
       'straight snips with sharp corners, like a crude polygon, no smooth curves anywhere, edges lopsided and crooked, some '
       'parts too fat, notches where the scissors slipped. Matt paper with visible fibres and a few creases. '
       'Soft even light, blank paper, no shadows, nothing else.')
EDIT = ('Recut this paper letter m as if a small child had done it with blunt scissors: replace every smooth curve with a few '
        'long straight snips that meet at sharp corners, so the outline becomes a crude lopsided polygon, with notches where '
        'the scissors slipped and some parts cut too fat. Same place and size, same off-white matt paper with visible fibres, '
        'same flat pure black background. No thick edge, no shadow, no text.')
BACKS = ('Turn every flat pale shape into its own real scrap of off-white matt paper on a flat pure black background, seen from directly '
         'above. Each scrap was cut out by hand with scissors, badly and in a hurry: straight snips meeting at sharp corners, '
         'crooked, uneven, a crude polygon and not a smooth outline. Keep every scrap in its place and at its size, and keep them '
         'apart. Visible paper fibres, a crease here and there. Blank paper, no text, no shadows.')


def up(name):
    return gen.upload(HERE / name, 'mbrd_m_' + name)


job, seeds = sys.argv[1], list(map(int, sys.argv[2].split(',')))
for s in seeds:
    t = time.time()
    if job.startswith('i2i'):
        g = gen.qwen(BAD, s, init=shape(26, 252), start=int(job[3:]))
    elif job == 'edit':
        g = gen.qwen(EDIT, s, [up('paper-m-1.png')])
    else:
        g = gen.qwen(BACKS, s, [up(job + '.png')])
    gen.run(g)[0].convert('RGB').save(HERE / f'p2-{job}-{s}.png'); print(job, s, f'{time.time() - t:.0f}s', flush=True)
