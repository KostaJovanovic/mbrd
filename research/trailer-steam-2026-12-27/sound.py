# The film's sound, made from sums alone: no samples, no recordings, nothing to credit. 120 bpm, in D minor
# until the door, and D major after it. The joke is in the size of it: a game trailer's drums, brass and choir for
# one sofa, and a single dry pluck wherever the board says something small.
# Every place below is a frame of the film (60 a second, a beat is 30). Some helpers are copied from
# research/trailer-cinetic-2026-12-27/sound.py.
# Writes sound/music.wav, effects.wav, mix.wav, cues.json (for check_sync.py) and trailer.mp4.
#   python research/trailer-steam-2026-12-27/sound.py        (numpy, scipy and ffmpeg)

import json, subprocess
from pathlib import Path
import numpy as np
from scipy import signal as sg
from scipy.io import wavfile
from scipy.ndimage import maximum_filter1d, uniform_filter1d

HERE = Path(__file__).resolve().parent
EDIT = json.loads((HERE / 'edit.json').read_text(encoding='utf8'))
SR, FPS, BEAT, BAR = 48000, 60, 30, 120
TOTAL = sum(c['frames'] for c in EDIT['cuts'])
N = int((TOTAL / FPS + 5) * SR)
rng = np.random.default_rng(8)

C, STARTS, f = {}, [], 0
for c in EDIT['cuts']: C.setdefault(c['shot'], f); STARTS.append(f); f += c['frames']
BOSS, END = C['boss'], C['end']
SILENCE, DROP, FALL, DOOR, ROOM = BOSS, BOSS + 120, BOSS + 540, BOSS + 600, BOSS + 744     # shots.mjs, boss()
cues = []
def cue(f, what): cues.append({'frame': f, 't': round(f / FPS, 4), 'action': what})

def bus(): return np.zeros((2, N))
def add(to, x, f, gain=1.0, pan=0.0):
    """Lay a sound in at a frame. Pan is -1 to 1, at equal power."""
    i = int(round(f / FPS * SR))
    if x.ndim == 1:
        a = (np.clip(pan, -1, 1) + 1) * np.pi / 4
        x = np.stack([x * np.cos(a), x * np.sin(a)]) * 1.414
    if i < 0: x, i = x[:, -i:], 0
    n = min(x.shape[1], N - i)
    if n > 0: to[:, i:i + n] += x[:, :n] * gain
def secs(d): return np.arange(int(d * SR)) / SR
def hz(note): return 440 * 2 ** ((note - 69) / 12)
def smooth(p): p = np.clip(p, 0, 1); return p * p * (3 - 2 * p)
def sos(kind, f, order=2): return sg.butter(order, f, kind, fs=SR, output='sos')
def band(x, lo, hi, order=2): return sg.sosfilt(sos('band', [lo, hi], order), x)
def noise(n): return rng.standard_normal(n)
def curve(points):
    f, v = zip(*points); return np.interp(np.arange(N) / SR * FPS, f, v)
def room(seconds, dark, before):
    """Noise that dies away, the top first."""
    t, out = secs(seconds * 1.4), []
    for _ in range(2):
        x = noise(len(t)); low = sg.sosfilt(sos('low', dark, 1), x)
        y = low * np.exp(-6.9 * t / seconds) + .3 * (x - low) * np.exp(-6.9 * t / (seconds * .35))
        y = sg.sosfilt(sos('high', 160), y) * np.minimum(1, t / .015)
        out.append(np.concatenate([np.zeros(int(before * SR)), y / np.sqrt((y ** 2).sum())]))
    return np.array(out)
def wet(x, r): return np.stack([sg.fftconvolve(x[i], r[i])[:N] for i in (0, 1)])
HALL, SMALL = room(3.4, 3400, .02), room(.45, 5000, .004)

# --- the instruments ---
def saws(note, d, spread=9, voices=5, top=14):
    """Many saws a little apart, in stereo: strings, brass and the big low horn are all made from it."""
    x, out = secs(d), np.zeros((2, int(d * SR)))
    for v in range(voices):
        cents = spread * (2 * v / max(1, voices - 1) - 1); f = hz(note) * 2 ** (cents / 1200); ph = 2 * np.pi * f * x + rng.uniform(0, 6.28)
        y = sum(np.sin(h * ph) / h for h in range(1, top) if h * f < 15000); a = (.75 * (v % 2 * 2 - 1) * (v > 0) + 1) * np.pi / 4
        out[0] += y * np.cos(a); out[1] += y * np.sin(a)
    return out / voices ** .5
def swept(x, lo, hi, rise, fall):
    """A filter that opens in `rise` and closes in `fall` seconds, by crossing between fixed ones."""
    t = secs(x.shape[1] / SR)[:x.shape[1]]; k = np.where(t < rise, smooth(t / rise), np.exp(-(t - rise) / fall)) * 3
    fc = [lo * (hi / lo) ** (i / 3) for i in range(4)]; ys = [sg.sosfilt(sos('low', min(f, 20000)), x) for f in fc]
    return sum(y * np.clip(1 - np.abs(k - i), 0, 1) for i, y in enumerate(ys))
def horn(note, d=3.4, hard=1.0):
    """The low blast of every game trailer: saws an octave and a fifth deep, driven, opening and dying."""
    x = secs(d); y = saws(note, d, 14, 7, 30) + .8 * saws(note + 12, d, 12, 5, 24) + .45 * saws(note + 19, d, 10, 3, 18)
    y = swept(y, 110, 2600 * hard, .09, .85) * (smooth(x / .02) * np.exp(-x / 1.3))
    return np.tanh(1.7 * y) * (1 - smooth((x - d + .4) / .4))
def taiko(size=1.0, hard=1.0):
    x = secs(1.1); f = (44 + 60 * np.exp(-x / .035)) / size ** .5
    y = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-x / (.26 * size)) + .5 * np.sin(2 * np.pi * np.cumsum(f * 1.62) / SR) * np.exp(-x / .09)
    y += band(noise(len(x)), 120, 2200) * np.exp(-x / .018) * .55 * hard + band(noise(len(x)), 2500, 9000) * np.exp(-x / .007) * .25 * hard
    return np.tanh(1.8 * y) * smooth(x / .0015)
def stick(bright=1.0): x = secs(.14); return (band(noise(len(x)), 900, 6500 * bright) * np.exp(-x / .022) + .4 * np.sin(2 * np.pi * 420 * x) * np.exp(-x / .012)) * smooth(x / .0012)
def snare(): x = secs(.35); return (band(noise(len(x)), 700, 9000) * np.exp(-x / .075) * .8 + .8 * np.sin(2 * np.pi * (175 * x + 2 * (1 - np.exp(-x / .02)))) * np.exp(-x / .06)) * smooth(x / .0015)
def crash(d=3.2):
    x = secs(d); return np.stack([sg.sosfilt(sos('high', 3200), noise(len(x))) * (np.exp(-x / .9) * .7 + np.exp(-x / .12)) for _ in (0, 1)]) * smooth(x / .003)
def sub(d=2.6): x = secs(d); return np.tanh(1.4 * np.sin(2 * np.pi * np.cumsum(34 + 46 * np.exp(-x / .12)) / SR)) * np.exp(-x / .8) * smooth(x / .004)
def bow(note, d=.26, gain=1.0):
    """A short bowed note, for the figure that runs under everything."""
    x = secs(d); return swept(saws(note, d, 8, 4, 16), 500, 3800, .012, .12) * smooth(x / .008) * (1 - smooth((x - d + .08) / .08)) * gain
def brass(note, d):
    x = secs(d + .35); y = saws(note, d + .35, 7, 5, 22) + .5 * saws(note - 12, d + .35, 7, 3, 16)
    return np.tanh(1.1 * swept(y, 420, 3600, .09, 1.3 + d)) * smooth(x / .035) * (1 - smooth((x - d) / .33))
def choir(notes, d, bright=1.0):
    """Saws through the three rings of an open "ah"."""
    x, out = secs(d + .9), 0
    for n in notes:
        y = saws(n, d + .9, 16, 5, 26) * (1 + .1 * np.sin(2 * np.pi * 5.1 * x + n))
        out = out + sum(band(y, f * .84, f * 1.2, 1) * g for f, g in ((640, 1), (1080, .7), (2600, .3 * bright)))
    return out * smooth(x / .22) * (1 - smooth((x - d) / .85)) / len(notes) ** .5
def pluck(note, d=.9):
    """One string, plucked and left dry: what the board says for itself."""
    x, f = secs(d), hz(note); return sum(np.sin(2 * np.pi * f * h * (1 + .0002 * h * h) * x) / h ** 1.1 * np.exp(-x * (4.2 + 2.6 * h)) for h in range(1, 9)) * smooth(x / .003)
def bell(note, d=2.2): x, f = secs(d), hz(note); return (np.sin(2 * np.pi * f * x) * np.exp(-x * 2.2) + .4 * np.sin(2 * np.pi * f * 2.76 * x) * np.exp(-x * 5) + .2 * np.sin(2 * np.pi * f * 5.4 * x) * np.exp(-x * 11)) * smooth(x / .003)
def tap(size=1.0, top=1.0):
    x = secs(.09); f = rng.uniform(190, 330) / size
    body = np.sin(2 * np.pi * f * x + .6) * np.exp(-x / (.013 * size)) + band(noise(len(x)), 180, 800) * np.exp(-x / (.009 * size)) * .9
    return (body + band(noise(len(x)), 6500, 17000) * np.exp(-x / rng.uniform(.003, .0055)) * .75 * top) * smooth(x / .0016)
def air(frames, shape, lo=300, hi=6000, q=1.4):
    """Moving air. `shape` is 0 to 1 over 0 to 1: how loud, and how high."""
    n = int(frames / FPS * SR); out = []; s = shape(np.arange(n) / n)
    for _ in range(2):
        f, tt, Z = sg.stft(noise(n), SR, nperseg=1024)
        mid = lo * (hi / lo) ** np.interp(tt * SR, np.arange(n), s)
        y = sg.istft(Z * np.exp(-(np.log2(np.maximum(f, 20)[:, None] / mid[None]) / q) ** 2), SR, nperseg=1024)[1]
        out.append(np.pad(y, (0, max(0, n - len(y))))[:n] * s)
    y = np.array(out); return y / (np.abs(y).max() + 1e-9)
into = lambda p: p ** 2.4 * (1 - smooth((p - .97) / .03))
past = lambda p: np.sin(np.pi * np.clip(p, 0, 1) ** .7) ** 1.6
def climb(frames, a=50, b=74):
    """A tone that slides up two octaves, louder all the way, and stops dead."""
    n = int(frames / FPS * SR); p = np.arange(n) / n; ph = 2 * np.pi * np.cumsum(hz(a + (b - a) * p ** 1.3)) / SR
    y = sum(np.sin(h * ph * (1 + d)) / h for h in (1, 2, 3, 4, 5) for d in (0, .004)); return sg.sosfilt(sos('low', 3500), y) * p ** 2 * (1 - smooth((p - .985) / .015)) * .2

# --- the harmony: a bar to a chord. The bass, the chord, and the notes the strings run over ---
DM, BB, FF, CC = (38, [62, 65, 69]), (34, [62, 65, 70]), (41, [60, 65, 69]), (36, [60, 64, 67])
GM, AA = (43, [62, 67, 70]), (33, [61, 64, 69])
low, brasses, strings, voices, drums, plucks, fx = (bus() for _ in range(7))

def run(f0, f1, chords, gain, up=0, half=True):
    """The strings' figure, in eighths, or in sixteenths where `half` is off."""
    step = 15 if half else 7.5; k = 0; f = f0
    while f < f1:
        root, ch = chords[int((f - f0) // BAR) % len(chords)]
        n = ([ch[0], ch[2], ch[1], ch[2]] if half else [ch[0], ch[2], ch[1], ch[2], ch[0] + 12, ch[2], ch[1], ch[2]])[k % (4 if half else 8)] + up
        add(strings, bow(n, .24 if half else .16), f, gain * (1.25 if k % 4 == 0 else .8) * (.75 + .25 * (f - f0) / (f1 - f0)), .0)
        add(strings, bow(root + 12, .24 if half else .16), f, gain * (.95 if k % 2 == 0 else .6)); k += 1; f += step
def ground(f0, chords, gain, bars):
    for i in range(bars):
        root, _ = chords[i % len(chords)]; x = secs(2.05)
        add(low, np.tanh(1.5 * (np.sin(2 * np.pi * hz(root) * x) + .4 * np.sin(4 * np.pi * hz(root) * x))) * smooth(x / .02) * (1 - smooth((x - 1.95) / .1)), f0 + i * BAR, gain)
def war(f0, f1, gain, level):
    """The drums. 1 is a heart, 2 walks, 3 runs."""
    f = f0; k = 0
    while f < f1 - 1:
        s = k % 16
        big = {1: (0,), 2: (0, 6, 8), 3: (0, 3, 6, 8, 11, 14)}[level]
        if s in big: add(drums, taiko(1.15 if s % 8 == 0 else .8), f, gain * (1 if s % 8 == 0 else .62), .25 * np.sin(k))
        if level > 1 and s in (4, 12): add(drums, snare(), f, gain * .42, .1)
        if level > 1: add(drums, stick(), f, gain * (.05 if level == 2 else .1) * (1.6 if s % 4 == 2 else 1), .5 * np.sin(k * 1.3))
        k += 1; f += 7.5
def boom(f, size=1.0, tail=True, note=26):
    """What a title lands on."""
    add(drums, taiko(1.5), f, .62 * size); add(drums, taiko(.8), f, .3 * size, -.4); add(low, sub(), f, .5 * size); add(brasses, horn(note), f, .27 * size)
    if tail: add(drums, crash(), f, .1 * size)
def line(f, notes, gain, oct_=0):
    """The brass: (note, beats) one after another."""
    for n, b in notes:
        if n: add(brasses, brass(n + oct_, b * .5 * .96), f, gain)
        f += b * BEAT
THEME = [(62, 1.5), (69, .5), (65, 1), (64, 1), (62, 1.5), (58, .5), (60, 2), (65, 1.5), (72, .5), (69, 1), (67, 1), (64, 2), (67, 1), (69, 1)]

# 1. The fjord: all of it at once. Then the board, and one pluck to a line of the note.
boom(0, .8); cue(0, 'A vast open world.')
add(voices, choir([50, 57, 62, 65, 69], 1.55), 0, .3); add(voices, choir([74], 1.5), 6, .1)
add(fx, air(66, lambda p: past(1 - p), 200, 3600, 1.5), 80, .3); add(fx, tap(1.6), 146, .4); cue(146, 'the board')
for f, n in ((162, 74), (192, 69)): add(plucks, pluck(n), f, .3); add(plucks, pluck(n - 12), f, .16)
cue(162, 'This blue.'); cue(192, 'But a sofa.')
add(fx, air(34, into, 300, 7000, 1.6), 236, .24)
boom(270, .85); cue(270, 'It is a mood board.'); add(voices, choir([50, 58, 62, 65], 1.1), 270, .2)
for i in range(4): add(drums, taiko(.8), 330 + 7.5 * i, .16 + .07 * i, -.3 + .2 * i)

# 2. Gather, and 3. choose: the strings start to run, and the drums to walk.
G = C['gather']; boom(G, .72); cue(G, 'Gather everything.')
ground(G, [DM, BB, FF], .16, 2); run(G, G + 300, [DM, BB, FF], .085); war(G, G + 300, .3, 1)
for i, f in enumerate((90, 150, 210)):
    add(fx, air(24, into, 400, 6000), G + f - 24, .1 + .05 * i); add(drums, taiko(1.2), G + f, .36 + .1 * i); add(drums, crash(1.6), G + f, .05 + .025 * i); cue(G + f, 'files land')
    for j in range((4, 8, 18)[i]): add(fx, tap(rng.uniform(.8, 1.3)), G + f + 1 + j * 1.6, .24 * (1 - j / 26), .8 * np.sin(j * 2.4))
H = C['choose']; boom(H, .72); cue(H, 'Choose your fighter.')
ground(H, [DM, BB], .16, 2); run(H, H + 240, [DM, BB], .1); war(H, H + 180, .32, 2)
for i, f in enumerate([75 + 15 * i for i in range(7)] + [180]):
    n = (62, 65, 69, 70, 69, 72, 74, 77)[i]; big = i == 7
    add(brasses, brass(n, .95 if big else .16), H + f, .2 if big else .13); add(fx, tap(.8, 1.6), H + f, .3); add(plucks, bell(n + 12), H + f, .09 if big else .05); cue(H + f, 'a sofa picked')
boom(H + 180, .62); add(fx, air(58, past, 300, 4200), H + 184, .16); add(voices, choir([50, 57, 62, 65, 69, 74], 2.6), H + 190, .26)
K = C['champion']; add(fx, air(86, past, 180, 1800, 1.8), K, .16); add(low, sub(), K, .28); add(drums, taiko(1.2), K, .4); cue(K, 'the champion'); add(voices, choir([50, 57, 62, 66, 69], 1.6, 1.4), K, .3)
for i in range(8): add(drums, taiko(.75), K + 60 + 7.5 * i, .1 + .035 * i, .4 * np.sin(i * 2))

# 4. Join, 5. sides: the first half of the tune.
J = C['join']; boom(J, .75); cue(J, 'Join forces.')
S = C['side']; W = C['worlds']
ground(J, [DM, BB, FF, CC], .17, 4); run(J, W, [DM, BB, FF, CC], .1); war(J, W, .34, 2); line(J, THEME, .15)
for f, n in ((90, 74), (120, 77)): add(fx, tap(.8, 1.5), J + f, .3, .4); add(plucks, bell(n), J + f, .1, .4); cue(J + f, 'a line')
add(fx, tap(.8, 1.6), J + 165, .3)
for i in range(12): add(plucks, bell((62, 65, 69, 72, 74, 77)[i % 6] + 12 * (i // 6)), J + 167 + 2.5 * i, .05, -.7 + .13 * i)
cue(J + 166, 'all the lines')
boom(S, .75); cue(S, 'Pick a side.')
for f, dark in ((75, True), (120, False), (165, True)):
    add(fx, tap(.8, 1.7), S + f, .42, -.5); add(drums, taiko(1.3 if dark else .7), S + f, .42 if dark else .2); cue(S + f, 'dark' if dark else 'light')
    if dark: add(brasses, horn(26, 1.4, .5), S + f, .2)
    else: add(voices, choir([69, 74, 78], .5, 1.8), S + f, .22)

# 6. Other worlds: each one higher.
boom(W, .75); cue(W, 'Enter other worlds.')
ground(W, [GM], .17, 1); run(W, W + 120, [GM], .11); war(W, W + 120, .34, 2)
add(fx, tap(.8, 1.6), W + 73, .3); add(fx, tap(.8, 1.6), W + 77, .26)
for i, (f, ch) in enumerate(((120, BB), (180, CC), (240, (38, [62, 66, 69])))):
    add(fx, air(46, into, 250, 7000, 1.6), W + f - 46, .3); add(drums, taiko(1.3), W + f, .5); add(drums, crash(2), W + f, .08); add(low, sub(1.4), W + f, .3); cue(W + f, 'through')
    add(voices, choir([ch[1][0] - 12, *ch[1], ch[1][0] + 12], .8 if i < 2 else 1.0, 1.4), W + f, .28); run(W + f, W + f + 60, [ch], .11, 0, False)
    for j in (15, 30, 45): add(drums, taiko(.75), W + f + j, .2, .3 * np.sin(j))

# 7. Time: everything is drawn backwards, a click to a step, and then let go again.
T = C['time']; boom(T, .7); cue(T, 'Turn back time.')
war(T, T + 60, .28, 1)
def backwards(x): return x[..., ::-1]
add(voices, backwards(choir([50, 57, 62, 65, 69], 1.0)), T + 60, .3); add(brasses, backwards(horn(26, 1.6)), T + 70, .26); add(fx, backwards(air(100, into, 200, 6000)), T + 72, .24)
for i in range(17):          # as far along as the pointer is (EASE.soft in film.mjs)
    p = np.arccos(1 - 2 * (i + .5) / 17) / np.pi
    add(fx, tap(.55, 1.8), T + 75 + 90 * p, .2, .5 - i / 17); add(plucks, pluck(81 - i, .3), T + 75 + 90 * p, .1, .5 - i / 17)
    add(fx, tap(.7, 1.6), T + 180 + 60 * p, .24, -.5 + i / 17); add(plucks, pluck(64 + i, .3), T + 180 + 60 * p, .12, -.5 + i / 17)
add(low, sub(1.0), T + 165, .3); cue(T + 165, 'the first card')
add(fx, climb(60, 50, 69), T + 180, .3); boom(T + 240, .6); cue(T + 240, 'all back')
for i in range(8): add(drums, taiko(.8), T + 240 + 7.5 * i, .16 + .04 * i, .4 * np.sin(i * 2))

# 8. The biomes: all of it, faster and faster, and then nothing.
A = C['woods']; boom(A, .95); cue(A, 'Explore every biome.')
ground(A, [DM, BB, FF, CC], .2, 4); run(A, A + 240, [DM, BB], .12, 0, False); run(A + 240, SILENCE, [FF, CC], .14, 12, False); war(A, A + 420, .42, 3)
line(A, THEME, .2); line(A, THEME, .1, 12); add(voices, choir([50, 57, 62, 65], 1.8), A, .22)
for i, n in enumerate((BB, FF, CC)): add(voices, choir([n[1][0] - 12, *n[1]], 1.8), A + BAR * (i + 1), .22 + .03 * i)
for f, c in zip(STARTS, EDIT['cuts']):
    if A < f < SILENCE:
        add(drums, taiko(1.2), f, .4); add(drums, snare(), f, .2); add(fx, tap(.8, 1.6), f, .2); cue(f, c['shot'])
        if c['frames'] > 30: add(drums, crash(1.4), f, .07)
for i in range(32): add(drums, snare(), SILENCE - 120 + i * 3.75, .05 + .3 * (i / 32) ** 2, .2 * np.sin(i))
add(fx, climb(240, 50, 86), SILENCE - 240, .42); add(fx, air(240, into, 300, 11000, 1.8), SILENCE - 240, .4)

# 9. The last boss: a heart, and a breath in.
cue(SILENCE + 8, 'The final boss.'); add(low, sub(3), SILENCE + 2, .3); add(drums, taiko(1.5, .3), SILENCE + 8, .3)
for f in (45, 52.5, 75, 82.5): add(drums, taiko(1.4, .2), SILENCE + f, .26 if f in (45, 75) else .17)
add(fx, air(40, into, 200, 8000, 1.7), DROP - 40, .36); add(voices, backwards(choir([50, 57, 62], .1)), DROP - 58, .24)
# And out. The horn, three times, and the tune over all of it.
boom(DROP, 1.25); add(brasses, horn(38, 3.4, 1.4), DROP, .22); cue(DROP, 'out')
P = DROP + BAR; boom(P, 1.1, note=22); cue(P, 'a sofa'); boom(P + BAR, 1.0, note=29); boom(P + 2 * BAR, .9, note=24); cue(P + BAR, 'dark'); cue(P + 2 * BAR, 'light')
ground(DROP, [DM, BB, FF, CC], .22, 3); run(DROP, DROP + 60, [DM], .1); run(DROP + 60, FALL, [DM, BB, FF, CC], .13, 0, False)
war(DROP, FALL - 30, .46, 3); line(DROP, THEME, .22); line(DROP, THEME, .13, 12)
for i, (n, w) in enumerate(((DM, 1.9), (BB, 1.9), (FF, 1.9), (CC, .8))): add(voices, choir([n[1][0] - 12, *n[1], n[1][0] + 12], w, 1.5), DROP + BAR * i, .36)
# 10. Down to the note. Two plucks, as at the start.
add(fx, air(58, lambda p: past(1 - p), 180, 5200, 1.6), FALL, .32); add(fx, tap(1.6), DOOR, .4); cue(DOOR, 'the note')
for f, n in ((12, 74), (42, 68)): add(plucks, pluck(n), DOOR + f, .34); add(plucks, pluck(n - 12), DOOR + f, .18)
cue(DOOR + 12, 'Will it fit'); cue(DOOR + 42, 'through the door?')
add(fx, air(60, past, 200, 3800), DOOR + 92, .2)
# 11. Always more room: the same tune, in the major, and at rest.
MAJOR = [(38, [62, 66, 69]), (43, [62, 67, 71]), (47, [62, 66, 71]), (45, [61, 64, 69])]
cue(ROOM, 'There is always more room.'); add(low, sub(), ROOM, .4); add(drums, taiko(1.4, .4), ROOM, .4); add(voices, choir([50, 57, 62, 66, 69], 1.5), ROOM, .32); add(plucks, bell(78), ROOM, .1)
for i, n in enumerate((62, 66, 69, 74)): add(plucks, pluck(n + 12), ROOM + 15 + 15 * i, .1, -.4 + .25 * i)
boom(END, .6, note=26); cue(END, 'the name'); ground(END, MAJOR, .15, 3); run(END, END + 360, MAJOR, .065)
for f in range(END, END + 330, 60): add(drums, taiko(1.1, .5), f, .24)
line(END, [(62, 1.5), (69, .5), (66, 1), (64, 1), (62, 1.5), (67, .5), (71, 2), (74, 2), (73, 2)], .14); add(brasses, brass(74, 1.6), END + 360, .16); add(brasses, brass(66, 1.6), END + 360, .12)
for i in range(3): add(voices, choir([MAJOR[i][1][0] - 12, *MAJOR[i][1]], 1.85), END + BAR * i, .24)
boom(END + 360, .7, note=26); add(voices, choir([50, 57, 62, 66, 69, 74], .9), END + 360, .34); cue(END + 360, 'the last chord')
for i in range(5): add(fx, tap(.75, 1.3), END + 6 * i, .16, .4 * np.sin(i * 1.7))
for i, w in enumerate(('An infinite mood board.', 'address', 'Free. No account.', 'where it runs')): add(fx, tap(1.3), END + 30 + 30 * i, .22); add(plucks, bell((74, 78, 81, 86)[i]), END + 30 + 30 * i, .09, -.3 + .2 * i); cue(END + 30 + 30 * i, w)

# --- the mix ---
# Whatever rings on is let go of at the two silences, and as the fjord turns out to be a card.
gate = curve([(0, 1), (96, 1), (140, .05), (160, .02), (262, .02), (263, 1), (SILENCE - 2, 1), (SILENCE + 1, .0), (SILENCE + 2, .0), (SILENCE + 3, 1), (FALL - 4, 1), (FALL + 30, .1), (DOOR, .0), (ROOM - 4, .0), (ROOM - 1, 1), (TOTAL + 300, 1)])
close = curve([(0, 1), (TOTAL - 36, 1), (TOTAL - 16, .4), (TOTAL - 1, 0), (TOTAL + 300, 0)])
at = np.arange(N) / SR * FPS; dip = np.ones(N)
for f in [c['frame'] for c in cues if c['frame'] in {0, 270, G, H, J, S, W, T, A, DROP, P, END} | set(STARTS)]: dip *= 1 - .45 * np.where(at >= f, np.exp(-(at - f) / 12), 0) * np.clip((at - f) / .4, 0, 1)
hp = lambda x, f: sg.sosfilt(sos('high', f), x)
bed = (hp(strings, 90) * 1.05 + .45 * wet(hp(strings, 200), HALL) + hp(voices, 160) * .85 + .8 * wet(hp(voices, 200), HALL)) * dip + hp(brasses, 38) + .4 * wet(hp(brasses, 200), HALL) + low + drums + .3 * wet(hp(drums, 120), HALL)
bed = bed * gate + plucks + .12 * wet(plucks, SMALL) + .1 * wet(plucks, HALL)
small = fx + .22 * wet(fx, SMALL) + .12 * wet(fx, HALL)
bed = 1.1 * np.tanh(bed / 1.1)
bed, small = (x[:, :TOTAL * SR // FPS] * close[:TOTAL * SR // FPS] for x in (bed, small))
def loudness(x):
    """Integrated loudness, as ITU-R BS.1770 measures it."""
    k = sg.sosfilt([[1.53512485958697, -2.69169618940638, 1.19839281085285, 1, -1.69065929318241, .73248077421585], [1, -2, 1, 1, -1.99004745483398, .99007225036621]], x)
    p = sg.oaconvolve(k ** 2, np.ones((1, int(.4 * SR))) / (.4 * SR), 'valid', axes=1).sum(0)[::SR // 10]
    l = lambda v: -.691 + 10 * np.log10(v + 1e-12)
    p = p[l(p) > -70]; return l(p[l(p) > l(p.mean()) - 10].mean())
def limit(x, top):
    """Holds the peaks under `top`, looking 4 ms ahead."""
    n = int(.004 * SR); over = np.maximum(1, np.abs(sg.resample_poly(x, 4, 1, axis=1)).max(0).reshape(-1, 4).max(1) / top)
    return x / uniform_filter1d(maximum_filter1d(over, 2 * n + 1), n)
mix = bed + small
for _ in range(4): gain = 10 ** ((-14 - loudness(limit(mix, .8))) / 20); mix *= gain; bed *= gain; small *= gain
print(f'{TOTAL / FPS:.2f} s, {loudness(limit(mix, .8)):.1f} LUFS; music {loudness(bed):.1f}, effects {loudness(small):.1f}; {20 * np.log10(np.abs(mix).max() / .8):.1f} dB over the limit at most')
for n, a, b in (('fjord', 0, 84), ('note', 150, 236), ('gather', G, H), ('choose', H, K), ('join', J, S), ('side', S, W), ('worlds', W, T), ('time', T, A), ('biomes', A, SILENCE), ('boss', SILENCE, DROP), ('sofa', DROP, FALL), ('door', DOOR, ROOM - 10), ('room', ROOM, END), ('end', END, TOTAL)):
    print(f'  {n:8} {20 * np.log10(np.sqrt((mix[:, int(a / 60 * SR):int(b / 60 * SR)] ** 2).mean()) + 1e-9):6.1f} dB')
mix = limit(mix, .8)
out = HERE / 'sound'; out.mkdir(exist_ok=True)
for name, x in (('music', bed), ('effects', small), ('mix', mix)):
    wavfile.write(out / f'{name}.wav', SR, (np.clip(x.T, -1, 1) * 8388607).astype(np.int32) << 8)
(out / 'cues.json').write_text(json.dumps(sorted(cues, key=lambda c: c['t']), indent=1), encoding='utf8')
if (HERE / 'trailer-silent.mp4').exists():
    subprocess.run(['ffmpeg', '-y', '-v', 'error', '-i', HERE / 'trailer-silent.mp4', '-i', out / 'mix.wav', '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-bsf:v', 'h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1', '-c:a', 'aac', '-b:a', '320k', '-movflags', '+faststart', HERE / 'trailer.mp4'], check=True)
