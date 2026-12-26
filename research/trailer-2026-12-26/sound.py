# The trailer's sound, made from nothing but sums: no samples, no recordings, nothing to credit.
# A soft pad with no drums, a deep bass drop on each new part, and dry little taps, like fingertips
# on paper, for what moves. Everything sits on one grid of sixteenths, which the shots are filmed to
# as well. The taps come in runs: a few quiet ones that hurry towards the moment, the moment, and a
# rest. The tune is plucked by what lands on the board, not beside it. Places come from edit.json.
# Writes sound/music.wav, sound/effects.wav and trailer.mp4.
#   python research/trailer-2026-12-26/sound.py        (numpy, scipy and ffmpeg)

import json, subprocess
from pathlib import Path
import numpy as np
from scipy import signal as sg
from scipy.io import wavfile

HERE = Path(__file__).resolve().parent
EDIT = json.loads((HERE / 'edit.json').read_text(encoding='utf8'))
SR, FPS, BEAT = 48000, 60, 60 / EDIT['bpm']
rng = np.random.default_rng(7)

# --- where everything is ---
cuts, b = [], 0
for c in EDIT['cuts']:
    cuts.append({**c, 't': b * BEAT, 'end': (b + c['beats']) * BEAT})
    b += c['beats']
LENGTH = b * BEAT
first = {}
for c in cuts:
    first.setdefault(c['shot'], c)
STEP = BEAT / 4
def on(shot, step):
    """The time of a sixteenth of a shot, counted from its cut."""
    return first[shot]['t'] + step * STEP
start = lambda shot: first[shot]['t']
PEAK, HUSH, WIDE, END = start('herbarium'), start('title-6'), start('everything'), start('end')
HOME = END + 16 * STEP                                    # the name, once the flowers stand
TITLES = [c for c in cuts if c.get('title')]

N = int((LENGTH + 4) * SR)
def bus(): return np.zeros((2, N))
def add(to, x, t, gain=1.0, pan=0.0):
    """Lay a sound in at a time. Pan is -1 to 1, at equal power."""
    i = int(round(t * SR))
    if x.ndim == 1:
        a = (pan + 1) * np.pi / 4
        x = np.stack([x * np.cos(a), x * np.sin(a)]) * 1.414
    if i < 0: x, i = x[:, -i:], 0
    n = min(x.shape[1], N - i)
    if n > 0: to[:, i:i + n] += x[:, :n] * gain

def secs(d): return np.arange(int(d * SR)) / SR
def hz(note): return 440 * 2 ** ((note - 69) / 12)
def smooth(p): p = np.clip(p, 0, 1); return p * p * (3 - 2 * p)
def band(x, lo, hi, order=2):
    return sg.sosfilt(sg.butter(order, [lo, min(hi, SR * .49)], 'band', fs=SR, output='sos'), x)
def curve(points):
    """A line through (time, value) for the whole length, on every sample."""
    t, v = zip(*points)
    return np.interp(np.arange(N) / SR, t, v)

# --- the room: noise that dies away, the top first ---
def room(seconds, dark, before=.012):
    t = secs(seconds * 1.4)
    out = []
    for _ in range(2):
        x = rng.standard_normal(len(t))
        low = sg.sosfilt(sg.butter(1, dark, 'low', fs=SR, output='sos'), x)
        y = low * np.exp(-6.9 * t / seconds) + .35 * (x - low) * np.exp(-6.9 * t / (seconds * .35))
        y = sg.sosfilt(sg.butter(2, 180, 'high', fs=SR, output='sos'), y) * np.minimum(1, t / .02)
        out.append(np.concatenate([np.zeros(int(before * SR)), y / np.sqrt((y ** 2).sum())]))
    return np.array(out)
def wet(x, r): return np.stack([sg.fftconvolve(x[i], r[i])[:N] for i in (0, 1)])
HALL, SMALL = room(3.4, 2600), room(.7, 5000, .004)

# --- what happens, in sixteenths from each shot's own cut ---
HOOK = [2 + i for i in range(8)] + [10 + i / 2 for i in range(33)]    # photos, without a stop: on every sixteenth, then twice as often
KINDS = [0, 2, 3, 4, 6, 8, 14]                           # note, three colours, clip, press, tune
JOIN = [(0, 2), (3, 6), (7, 10)]                          # from this card, to that one
COLOURS = [4, 12, 20]                                     # one set of photos after another
RINGS = [2 * i for i in range(8)]                         # the flowers of the end, a ring to each half beat
LETTERS = [2, 4, 6, 8]

# --- the music ---
# Each part: when, its bass note, its chord, how bright, how loud.
PARTS = [
    (0,                None, [54, 61, 64, 68, 69],      380, .95),     # F#m, from far off
    (on('kinds', 0),   26,   [54, 57, 61, 64, 69],     1500, .85),    # Dmaj9
    (on('join', 0),    37,   [57, 61, 64, 68, 71],     1400, .8),     # A over C#
    (on('join', 16),   35,   [54, 57, 62, 66, 69],     1600, .85),    # Bm7, as everything joins
    (on('tidy', 0),    None, [54, 57, 61, 62, 66],     1100, .7),
    (on('tidy', 12),   28,   [56, 59, 64, 66, 71],     1900, .95),    # E, as the columns stand
    (on('colours', 4), 30,   [57, 61, 64, 68, 69],     1800, .9),     # F#m9
    (on('colours', 12), 28,   [56, 59, 64, 66, 71],     1900, .9),     # E
    (on('colours', 20), 26,   [57, 61, 64, 66, 69],     1900, .9),     # Dmaj9
    (on('dark', 0),    None, [57, 61, 64, 68, 69],     1900, .75),
    (on('dark', 4),    30,   [54, 57, 61, 64, 68],      420, .95),    # the lights go out, and the top with them
    (on('letters', 0), None, [57, 61, 64, 69],          800, .5),
    (on('letters', 14), None, [57, 61, 64, 66, 69],    1100, .65),
    (PEAK,             26,   [57, 61, 64, 66, 69],     2200, 1.0),    # Dmaj9
    (PEAK + 16 * STEP, 28,   [56, 59, 64, 66, 71],     2500, 1.05),   # E
    (PEAK + 32 * STEP, 30,   [57, 61, 64, 68, 73],     3000, 1.1),    # F#m
    (HUSH,             None, [57, 64],                  300, .45),    # black, and one line: almost nothing
    (WIDE,             None, [57, 64, 69],              420, .55),    # the words, already on their way
    (WIDE + 4 * STEP,  None, [54, 57, 61, 64, 69],      700, .7),
    (WIDE + 16 * STEP, 26,   [54, 57, 61, 64, 69, 73], 1700, .95),
    (WIDE + 32 * STEP, 28,   [56, 59, 64, 68, 71, 76], 2500, 1.0),
    (END,              30,   [57, 61, 64, 68, 69],      900, .8),     # F#m9, as they open
    (END + 8 * STEP,   26,   [57, 61, 64, 66, 69],     1700, .95),    # Dmaj9
    (HOME,             33,   [57, 61, 64, 68, 71, 76], 2600, 1.15),   # Amaj9, home
]
ends = [p[0] for p in PARTS[1:]] + [LENGTH]
def chord_at(t): return next(p[2] for p in reversed(PARTS) if p[0] <= t + .001)
music, sub, plucks = bus(), bus(), bus()

cutoff = curve([(0, 260), (on('hook', 16), 520), (on('hook', 31.5), 1700)] + [(t, c) for p, e in list(zip(PARTS, ends))[1:] for t, c in ((p[0] + .02, p[3] * .8), (max(p[0] + .03, e - .02), p[3] * 1.15))])
cutoff = sg.sosfiltfilt(sg.butter(1, 4, 'low', fs=SR, output='sos'), cutoff)
for (t0, _, chord, _, loud), t1 in zip(PARTS, ends):
    last = t1 >= LENGTH
    rise, fall = (3.6 if t0 == 0 else .02 if t0 in (HOME, PEAK) else .16), .7
    x = secs(LENGTH - t0 if last else t1 - t0 + fall)
    env = smooth(x / rise) * (np.exp(-x / 1.5) if last else 1 - smooth((x - (t1 - t0)) / fall))
    fc = cutoff[int(t0 * SR):int(t0 * SR) + len(x)]
    out = np.zeros((2, len(x)))
    for note in chord:
        for side in (0, 1):
            for cents in (-6, 0, 7):
                f = hz(note) * 2 ** ((cents + rng.uniform(-2, 2)) / 1200)
                drift = 1 + .0008 * np.sin(2 * np.pi * rng.uniform(.1, .3) * x + rng.uniform(0, 6.28))
                ph = 2 * np.pi * np.cumsum(f * drift) / SR + rng.uniform(0, 6.28)
                for h in range(1, 13):
                    if f * h > 9000: break
                    out[side] += np.sin(h * ph) * h ** -1.25 / np.sqrt(1 + (f * h / fc) ** 4)
    add(music, out * env, t0, .011 * loud * (5 / len(chord)) ** .5)
# One high thread over the empty board.
x = secs(on('kinds', 0) + .6)
thread = sum(np.sin(2 * np.pi * hz(n) * x + p) * (1 + .25 * np.sin(2 * np.pi * r * x)) for n, p, r in ((80, 0, .31), (85, 1, .23)))
add(music, thread * smooth(x / 1.2) * (1 - smooth((x - x[-1] + .9) / .9)), 0, .007)

def pluck(note, bright=1.0, d=1.6):
    """Between a felt piano and a music box."""
    x, f = secs(d), hz(note)
    y = sum(np.sin(2 * np.pi * f * h * (1 + .0004 * h * h) * x) * a * np.exp(-x * (2.4 + 2.8 * h)) for h, a in ((1, 1), (2, .42 * bright), (3, .16 * bright), (4, .09 * bright)))
    return y * smooth(x / .009)
# Under it all, a figure of three, three and two sixteenths, that breathes with the bar.
FIGURE = {0: 1, 3: .7, 6: .85, 8: .6, 11: .75, 14: .9}
UP = [0, 2, 3, 1, 4, 2]
def figure(t0, t1, loud, every=False):
    k = int(round(t0 / STEP)); end = int(round(t1 / STEP))
    for i in range(k, end):
        s = i % 16
        if s not in FIGURE and not every: continue
        chord = chord_at(i * STEP); v = FIGURE.get(s, .38)
        note = chord[UP[(i * 5 // 8) % 6] % len(chord)] + 12 * (s in (6, 14))
        add(plucks, pluck(note, .8), i * STEP, .05 * loud * v, .5 * np.sin(i * 1.3))
figure(on('hook', 12), on('kinds', 0), .45)
figure(on('kinds', 0), on('dark', 4), .85)
figure(on('letters', 14), PEAK, .7)
figure(PEAK, HUSH - 4 * STEP, 1.0, True)
figure(WIDE + 12 * STEP, END - 2 * STEP, .85)
# The tune: what lands on the board plays it.
def sing(t, i, gain=.13, pan=0.0, up=12):
    chord = chord_at(t); add(plucks, pluck(chord[i % len(chord)] + up + 12 * (i // len(chord)), 1.1), t, gain * .62, pan)
for i, (s, n) in enumerate(zip((2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 25, 26), (0, 1, 2, 1, 2, 3, 2, 3, 4, 3, 4, 5, 4, 6))): sing(on('hook', s), n, .036 + .003 * i, -.3 + .05 * i)
for s, n in zip(KINDS, (1, 2, 3, 4, 3, None, 4)):
    if n is not None: sing(on('kinds', s), n, .12, -.2 + .1 * n)
for (a, z), n in zip(JOIN, (1, 2, 3)): sing(on('join', a), n - 1, .08, -.3); sing(on('join', z), n + 1, .12, .3)
for i in range(6): sing(on('join', 16) + i * STEP, i, .11 - .008 * i, -.5 + .2 * i)
for i in range(5): sing(on('tidy', 12) + i * STEP / 2, i, .1, -.4 + .2 * i)
for k in COLOURS:
    for i, n in enumerate((1, 3, 4)): sing(on('colours', k + i), n, .12 - .02 * i, -.3 + .3 * i)
for s, n in zip(LETTERS, (0, 1, 2, 3)): sing(on('letters', s), n, .16, -.3 + .2 * n)
for i in range(4): sing(on('letters', 24) + i * STEP, i + 1, .12 - .015 * i, -.4 + .25 * i)
for i, k in enumerate(RINGS): sing(on('end', k), i % 7, .1 + .006 * i, .4 * np.sin(i * 1.9))
for i in range(6): sing(HOME + i * STEP / 2, i, .13, -.5 + .2 * i)
for k, n in ((4, 3), (8, 4), (8, 6)): sing(HOME + k * STEP, n, .11)
# And the words between the shots, a note to each.
for c in TITLES:
    for i in range(len(c['title'].split())): sing(c['t'] + (c.get('wait', 0) * 4 + 2 * i) * STEP, i % 5, .1 if c['shot'] != 'title-6' else .14, 0)
# Plucks come back three sixteenths later, on the other side.
echo = int(3 * STEP * SR)
for g, turn in ((.4, True), (.18, False)):
    k = echo if turn else echo * 2
    plucks[:, k:] += (plucks[::-1] if turn else plucks)[:, :-k].copy() * g

def drop(note, d=2.4, hard=1.0, ring=1):
    """The bass drop: falls into its note, with enough of its octaves to be heard on a phone. `ring` times d is how long it may take to die away."""
    x, f = secs(d * ring), hz(note)
    ph = 2 * np.pi * np.cumsum(f * (1 + 2.2 * np.exp(-x / .028))) / SR
    y = np.tanh(1.7 * np.sin(ph) * np.exp(-x / (d * .3))) + .16 * np.sin(2 * ph) * np.exp(-x / .5) + .07 * np.sin(3 * ph) * np.exp(-x / .3)
    knock = band(rng.standard_normal(len(x)), 90, 700) * np.exp(-x / .02) * .4
    return (y + knock * hard) * smooth(x / .004) * (1 - smooth((x - d * ring + .2) / .2))
drops = []
for (t0, bass, *_), t1 in zip(PARTS, ends):
    if bass is None: continue
    big = t0 in (on('kinds', 0), on('dark', 4), PEAK, WIDE + 16 * STEP, HOME)
    add(sub, drop(bass, 3.4 if t0 == HOME else 2.6 if big else 1.6, 1 if big else .5, 2 if t0 == HOME else 1), t0, .4 if big else .24)
    drops.append((t0, .55 if big else .3))

# --- the small sounds ---
fx, far = bus(), bus()     # far: more room round it
def tap(size=1.0, top=1.0):
    """A fingertip on paper: a low, short body and a breath of air, with nothing between. No two alike."""
    x = secs(.09); f = rng.uniform(190, 330) / size
    body = np.sin(2 * np.pi * f * x + .6) * np.exp(-x / (.013 * size)) + band(rng.standard_normal(len(x)), 180, 800) * np.exp(-x / (.009 * size)) * .9
    air_ = band(rng.standard_normal(len(x)), 6500, 17000) * np.exp(-x / rng.uniform(.003, .0055)) * .75 * top
    return (body + air_) * smooth(x / .0016)
def speck():
    """The smallest one: only the air."""
    x = secs(.03); return band(rng.standard_normal(len(x)), 7500, 16000) * np.exp(-x / .0035) * smooth(x / .001)
def hit(t, gain=.2, pan=0.0, size=1.25, top=1.0): add(fx, tap(size, top), t, gain, pan)
def lead(t, n, gain=.1, step=STEP / 2, pan=(-.5, .2)):
    """A run of n taps that grows towards t, and stops just short of it."""
    for i in range(n):
        p = (i + 1) / (n + 1); add(fx, tap(.8, .9), t - (n - i) * step, gain * (.25 + .75 * p ** 1.4), pan[0] + (pan[1] - pan[0]) * p)
def trail(t, n, gain=.1, step=STEP / 2, pan=(0, .6)):
    """And one that dies away after it."""
    for i in range(1, n + 1): add(fx, tap(.75, 1.1), t + i * step, gain * .72 ** i, pan[0] + (pan[1] - pan[0]) * i / n)
def cards(t, n, gain=.12, span=.075):
    """A handful set down at once, as a deck is riffled: the first is the one you hear."""
    for i in range(n): add(fx, tap(1.15 - .05 * i, 1), t + span * (i / max(1, n - 1)) ** .8, gain * (1 if i == 0 else .5 * .86 ** i), .7 * np.sin(i * 2.1 + t))
def plop(note, size=1.0):
    """A card let go on the board: a round little drop of water, that rises into its note, over a soft knock."""
    x = secs(.2); f = hz(note) * (1 - .45 * np.exp(-x / (.016 * size)))
    drop_ = np.sin(2 * np.pi * np.cumsum(f) / SR); drop_ += .18 * np.sin(4 * np.pi * np.cumsum(f) / SR)
    return drop_ * smooth(x / .004) * np.exp(-x / (.034 * size)) + .55 * np.sin(2 * np.pi * 105 * x) * smooth(x / .003) * np.exp(-x / .022)
def land(t, n, gain=.2, pan=0.0, step=.034, low=0):
    """n cards let go on the board, one just after the other, in the notes of the chord."""
    chord = chord_at(t)
    for i in range(n):
        add(fx, plop(chord[(low + i * 2) % len(chord)] + 12 * ((low + i) % 3 == 2), 1.1 - .06 * i), t + i * step + (i > 0) * rng.uniform(-.004, .004), gain * .74 ** i, np.clip(pan + .4 * np.sin(i * 2.2), -1, 1))
        add(fx, tap(.9, .8), t + i * step, gain * .3 * .74 ** i, pan)
def press(t, pan=0.0): hit(t, .2, pan, .9, 1.4); add(fx, tap(.7, 1.2), t + STEP / 2, .09, pan)
def air(d, shape, lo=300, hi=6000, q=1.4):
    """Moving air. `shape` is 0 to 1 over 0 to 1: how loud, and how high."""
    n = int(d * SR); out = []
    s = shape(np.arange(n) / n)
    for _ in range(2):
        f, tt, Z = sg.stft(rng.standard_normal(n), SR, nperseg=1024)
        m = np.interp(tt * SR, np.arange(n), s); mid = lo * (hi / lo) ** m
        Z *= np.exp(-(np.log2(np.maximum(f, 20)[:, None] / mid[None]) / q) ** 2)
        y = sg.istft(Z, SR, nperseg=1024)[1]
        out.append(np.pad(y, (0, max(0, n - len(y))))[:n] * s)
    y = np.array(out); y = y + 1.2 * sg.sosfilt(sg.butter(1, 7000, 'high', fs=SR, output='sos'), y); return y / (np.abs(y).max() + 1e-9)
into = lambda p: p ** 2.4 * (1 - smooth((p - .96) / .04))   # drawn in, and let go
past = lambda p: np.sin(np.pi * np.clip(p, 0, 1) ** .6) ** 1.6
def whomp(gain, t, f0=300, f1=62, d=.5):
    """Something soft and big set down: it swells, sinks, and is gone."""
    x = secs(d); f = f1 + (f0 - f1) * np.exp(-x / .06)
    y = np.sin(2 * np.pi * np.cumsum(f) / SR) + .5 * band(rng.standard_normal(len(x)), 60, 420)
    add(fx, y * smooth(x / .035) * np.exp(-x / .11), t, gain)

# The pulse: specks of air on every sixteenth, that swell through each pair of bars and are gone before each drop.
PULSE = [.9, .3, .5, .35, .75, .3, .6, .4, .85, .3, .5, .7, .75, .35, .65, .5]
def pulse(t0, t1, gain, half=False):
    a, z = int(round(t0 / STEP)), int(round(t1 / STEP))
    for i in range(a, z):
        p = (i - a) / max(1, z - a); swell = .35 + .65 * np.sin(np.pi * p ** 1.5)
        add(far, speck(), i * STEP, gain * PULSE[i % 16] * swell, .6 * np.sin(i * .8))
        if half: add(far, speck(), (i + .5) * STEP, gain * .4 * swell * p, -.6 * np.sin(i * .8))
pulse(on('hook', 8), on('kinds', 0) - 2 * STEP, .05)
pulse(on('kinds', 0), on('join', 0) - 2 * STEP, .055)
pulse(on('join', 0), on('join', 16), .055); pulse(on('join', 17), on('tidy', 0), .05)
pulse(on('tidy', 12), on('colours', 0) - STEP, .055); pulse(on('colours', 0), on('dark', 2), .065)
pulse(on('letters', 8), on('letters', 14), .04); pulse(PEAK, HUSH - 2 * STEP, .09, True)
pulse(WIDE + 12 * STEP, WIDE + 40 * STEP, .055, True)

# 1. The photos are set down one after another, softer as they come thicker, until the board is full.
whomp(.34, on('hook', 2) - .03)
for i, s in enumerate(HOOK):
    p = i / (len(HOOK) - 1); firm = 1 if s % 4 == 0 else .8 if s % 2 == 0 else .62 if s % 1 == 0 else .42
    land(on('hook', s), 1 + (p > .3 and s % 1 == 0) + (p > .7 and s % 2 == 0), (.25 - .08 * p) * (firm if s >= 10 else .85), .55 * np.sin(i * 1.7), .028, low=i % 7)
whomp(.3, on('hook', 26) - .03, 260, 55); trail(on('hook', 26), 6, .12)

# 2. The note, three colours in a row, the clip, the tune.
land(on('kinds', 0), 1, .3, -.4); trail(on('kinds', 0), 3, .08, pan=(-.4, 0))
for i in range(3): land(on('kinds', 2 + i), 1, .22 + .02 * i, .2 + .15 * i, low=1 + i)
whomp(.2, on('kinds', 6) - .03, 240, 70); land(on('kinds', 6), 2, .32, .1)
lead(on('kinds', 8), 2, .08); press(on('kinds', 8), .1); trail(on('kinds', 8), 4, .08)
# The lavender moves: two breaths of wind, far off.
for k in (0, 7): add(far, air(9 * STEP, past, 500, 2600, 1.2), on('kinds', 8.5 + k), .05, -.1)
lead(on('kinds', 14), 4, .1); land(on('kinds', 14), 2, .32, 0, low=2); trail(on('kinds', 14), 3, .08)

# 3. This card, a line, that card. Then all of them, one after the other.
for i, (a, z) in enumerate(JOIN):
    hit(on('join', a), .17, -.4 + .2 * i, 1.0)
    n = (z - a) * 2 - 1; lead(on('join', z), n, .1, pan=(-.4 + .2 * i, .1 + .2 * i)); hit(on('join', z), .21, .1 + .2 * i, 1.3)
hit(on('join', 12), .1, .1, .8); lead(on('join', 16), 3, .09); hit(on('join', 16), .22, 0, 1.4)
for i in range(11): add(fx, tap(1.1 - .03 * i, 1), on('join', 16) + (i + 1) * STEP / 2, .15 * .9 ** i, .75 * np.sin(i * 1.9))

# 4. The heap: a press, a rush of cards that comes up and goes by, and they stand.
hit(on('tidy', 4), .1, .1, .8); lead(on('tidy', 7), 2, .07); press(on('tidy', 7), .1)
for i in range(18):
    p = (i + .5) / 18; add(fx, tap(.9, 1), on('tidy', 8 + 4 * p), .05 + .11 * np.sin(np.pi * p ** 1.2), -.9 + 1.8 * p)
add(fx, air(4.4 * STEP, lambda p: np.sin(np.pi * p ** 1.15) ** 1.6, 350, 5000), on('tidy', 8), .1)
cards(on('tidy', 12), 5, .22, .05); trail(on('tidy', 12), 6, .13)

# 5. Three sets of photos, each with its colours, and each its own little figure.
for k in COLOURS:
    lead(on('colours', k), 3, .08); land(on('colours', k), 5, .28, -.2, .03, low=1); trail(on('colours', k + 1), 3, .09)
    add(far, air(6 * STEP, past, 1800, 8000), on('colours', k), .035)

# Light to dark: a switch, and it is quiet.
hit(on('dark', 0), .12); lead(on('dark', 3.3), 3, .07); press(on('dark', 3.3), -.4)
whomp(.3, on('dark', 4) - .03, 220, 50, .7)

# 6. A letter, a key. Then they shuffle, all the way round and slower, and stop.
for i, s in enumerate(LETTERS):
    hit(on('letters', s), .2, -.25 + .15 * i, 1.1); add(fx, tap(.7, 1.3), on('letters', s) + STEP * .75, .07, -.25 + .15 * i)
lead(on('letters', 14), 4, .08, STEP); press(on('letters', 14), .35)
for i in range(16):
    p = i / 15; add(fx, tap(.72 + .1 * (i % 4 == 0), 1.2), on('letters', 16) + i * STEP / 2, (.07 + .1 * np.sin(np.pi * p)) * (1 if i % 4 == 0 else .62), .7 * np.sin(i * .8))
cards(on('letters', 24), 4, .19, .06); trail(on('letters', 24), 5, .1)
lead(PEAK, 8, .16)

# 7. The peak: each cut lands like a card on a table, with a run between them for as long as there is room.
peak = [c for c in cuts if PEAK <= c['t'] < HUSH]
for i, c in enumerate(peak):
    room_, side = c['beats'], .45 * (-1) ** i
    whomp(.3 if room_ >= 1 else .2 if room_ >= .5 else .13, c['t'] - .012, 210, 62, .3)
    cards(c['t'], 3 if room_ >= .5 else 1, .22 if room_ >= .5 else .19, .035)
    if room_ >= 1: trail(c['t'], 3, .1, pan=(side, -side)); lead(c['end'], 3 if room_ == 1 else 6, .12, pan=(-side, side))
    if room_ >= .5: add(fx, air(min(.5, c['end'] - c['t']), past, 900, 8000), c['t'], .05)

# 8. Out from the words to all there is, in one breath. The taps gather as the cards do, and thin out as it slows.
z0, z1 = WIDE, WIDE + 42 * STEP
speed = lambda p: 6.75 * np.clip(p, 0, 1) * (1 - np.clip(p, 0, 1)) ** 2      # the camera's own
add(far, air(z1 - z0, speed, 220, 3600, 1.7), z0, .13)
for i in range(84):
    p = i / 84; v = speed(p)
    if i % 2 == 0 or v > .45: add(fx, tap(.7 + .25 * (i % 8 == 0), 1.1), z0 + i * STEP / 2, .13 * v * (1 if i % 8 == 0 else .6 if i % 2 == 0 else .38), .8 * np.sin(i * .55))
hit(z1, .1, 0, 1.4)

# 9. The flowers open, ring by ring, each with a soft rustle, and then the name, a line to a beat.
for i, k in enumerate(RINGS):
    t0 = on('end', k); hit(t0, .15 + .008 * i, .5 * np.sin(i * 1.9), 1.2)
    for j in range(3 + i): add(fx, tap(rng.uniform(.65, .95), 1), t0 + .015 + j * .022, .085 * .84 ** j, .8 * np.sin(j * 2.1 + i))
    add(far, air(1.8 * STEP, past, 900, 5000), t0, .02 + .004 * i)
for k in (0, 4, 8): hit(HOME + k * STEP, .15, 0, 1.5)

# The words: a fingertip to each, a little firmer every time, and the last one leads into the shot.
for c in TITLES:
    n, quiet = len(c['title'].split()), .8 if c['shot'] == 'title-6' else 1
    for i in range(n): hit(c['t'] + (c.get('wait', 0) * 4 + 2 * i) * STEP, (.13 + .07 * i / n) * quiet, -.25 + .5 * i / max(1, n - 1), 1.2)
    if quiet == 1: lead(c['end'], 3, .1)

# Air drawn in before each new part.
for t0, d, g in ((on('kinds', 0), 1.0, .16), (on('join', 0), .5, .06), (on('tidy', 0), .4, .05), (on('colours', 4), .5, .06), (on('letters', 0), .5, .07), (PEAK, 1.0, .17), (HUSH, .75, .17), (WIDE, .9, .05), (END, .75, .08), (HOME, 1.0, .17)):
    add(fx, air(d, into, 500, 9000, 1.5), t0 - d, g)

# --- the mix ---
# The pad gives way to each drop, breathes a little on every beat, and is drawn out before the pause.
t = np.arange(N) / SR
give = 1 - .14 * np.exp(-(t % BEAT) / .12) * smooth((t % BEAT) / .01) * (t > on('kinds', 0)) * (t < HOME)
for t0, depth in drops: give *= 1 - depth * np.where(t >= t0, np.exp(-(t - t0) / .22), 0) * np.minimum(1, np.maximum(0, t - t0) / .004)
hush = curve([(0, 1), (HUSH - .3, 1), (HUSH - .02, .12), (HUSH + .5, 1), (LENGTH + 4, 1)])
close = curve([(0, 1), (LENGTH - 1.1, 1), (LENGTH - .03, 0), (LENGTH + 4, 0)])
bed = (music + .5 * wet(music, HALL)) * give + (plucks * .9 + .8 * wet(plucks, HALL)) * (give * .5 + .5)
bed = sg.sosfilt(sg.butter(2, 95, 'high', fs=SR, output='sos'), bed) * hush + sub
small = 1.6 * (fx + .3 * wet(fx, SMALL) + .1 * wet(fx, HALL) + far + .5 * wet(far, HALL))
bed, small = (x[:, :int(LENGTH * SR)] * close[:int(LENGTH * SR)] for x in (bed, small))

def loudness(x):
    """Integrated loudness, as ITU-R BS.1770 measures it."""
    k = sg.sosfilt([[1.53512485958697, -2.69169618940638, 1.19839281085285, 1, -1.69065929318241, .73248077421585], [1, -2, 1, 1, -1.99004745483398, .99007225036621]], x)
    p = sg.oaconvolve(k ** 2, np.ones((1, int(.4 * SR))) / (.4 * SR), 'valid', axes=1).sum(0)[::SR // 10]
    l = lambda v: -.691 + 10 * np.log10(v + 1e-12)
    p = p[l(p) > -70]; return l(p[l(p) > l(p.mean()) - 10].mean())
def limit(x, top):
    """Holds the peaks under `top`, looking 4 ms ahead."""
    n = int(.004 * SR); over = np.maximum(1, np.abs(sg.resample_poly(x, 4, 1, axis=1)).max(0).reshape(-1, 4).max(1) / top)
    from scipy.ndimage import maximum_filter1d, uniform_filter1d
    return x / uniform_filter1d(maximum_filter1d(over, 2 * n + 1), n)
mix = bed + small
for _ in range(4): gain = 10 ** ((-14 - loudness(limit(mix, .82))) / 20); mix *= gain; bed *= gain; small *= gain
mix = limit(mix, .82)
print(f'{LENGTH:.2f} s, {loudness(mix):.1f} LUFS; music {loudness(bed):.1f}, effects {loudness(small):.1f}')

out = HERE / 'sound'; out.mkdir(exist_ok=True)
for name, x in (('music', bed), ('effects', small), ('mix', mix)):
    wavfile.write(out / f'{name}.wav', SR, (np.clip(x.T, -1, 1) * 8388607).astype(np.int32) << 8)
subprocess.run(['ffmpeg', '-y', '-v', 'error', '-i', HERE / 'trailer-silent.mp4', '-i', out / 'mix.wav', '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '320k', '-movflags', '+faststart', HERE / 'trailer.mp4'], check=True)
