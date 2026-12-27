# The film's sound, made from sums alone: no samples, no recordings, nothing to credit. 120 bpm, in D.
# It does what the picture does. Scrolling up is one dull note, again and again, in the middle. Sideways the
# sound opens out to both sides and gets chords and a beat. In, everything climbs and shrinks to one small bell.
# Out, it falls and widens until all of it plays at once, and on the way back only the one note is left.
# Every place is a frame of the film (60 a second, a beat is 30), from edit.json and what shots.mjs saw go by.
# Its helpers are from research/trailer-cinetic-2026-12-27/sound.py.
# Writes sound/music.wav, effects.wav, mix.wav, cues.json (for check_sync.py) and trailer.mp4.
#   python research/trailer-vertical-2026-12-27/sound.py        (numpy, scipy and ffmpeg)

import json, subprocess
from pathlib import Path
import numpy as np
from scipy import signal as sg
from scipy.io import wavfile
from scipy.ndimage import maximum_filter1d, uniform_filter1d

HERE = Path(__file__).resolve().parent
EDIT = json.loads((HERE / 'edit.json').read_text(encoding='utf8'))
PASSES = json.loads((HERE / 'passes.json').read_text(encoding='utf8'))
SR, FPS, BEAT, STEP, TOTAL = 48000, 60, 30, 7.5, EDIT['frames']
N = int((TOTAL / FPS + 4) * SR)
rng = np.random.default_rng(5)
FLICKS, SIDE, NEXT, TAP = EDIT['flicks'], *EDIT['sideways'], EDIT['tap']
CARRY, DROP = EDIT['carry'][0], EDIT['carry'][0] + EDIT['carry'][1] + 4
IN, SMALL_ = EDIT['in'][0], sum(EDIT['in'])
OUT, OUT2, ALL = EDIT['out'][0][0], EDIT['out'][1][0], sum(EDIT['out'][1])
BACK, BACK2, HOME = EDIT['back'][0][0], EDIT['back'][1][0], sum(EDIT['back'][1])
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
def curve(points):
    """A line through (frame, value), on every sample."""
    f, v = zip(*points); return np.interp(np.arange(N) / SR * FPS, f, v)
def room(seconds, dark, before):
    """Noise that dies away, the top first."""
    t, out = secs(seconds * 1.4), []
    for _ in range(2):
        x = rng.standard_normal(len(t)); low = sg.sosfilt(sos('low', dark, 1), x)
        y = low * np.exp(-6.9 * t / seconds) + .3 * (x - low) * np.exp(-6.9 * t / (seconds * .35))
        y = sg.sosfilt(sos('high', 200), y) * np.minimum(1, t / .015)
        out.append(np.concatenate([np.zeros(int(before * SR)), y / np.sqrt((y ** 2).sum())]))
    return np.array(out)
def wet(x, r): return np.stack([sg.fftconvolve(x[i], r[i])[:N] for i in (0, 1)])
HALL, SMALL = room(2.6, 3000, .012), room(.5, 5000, .004)

# --- the instruments ---
def mallet(note, d=1.3):
    """Wood, struck softly."""
    x, f = secs(d), hz(note)
    y = np.sin(2 * np.pi * f * x) * np.exp(-x * 4.2) + .5 * np.sin(2 * np.pi * f * 3.93 * x) * np.exp(-x * 15) + .16 * np.sin(2 * np.pi * f * 9.2 * x) * np.exp(-x * 40) + .1 * np.sin(2 * np.pi * f * 2 * x) * np.exp(-x * 8)
    return y * smooth(x / .004)
def keys(note, d=2.0, bite=1.3):
    """An electric piano: one tone bending another, less and less."""
    x, f = secs(d), hz(note)
    return np.sin(2 * np.pi * f * x + bite * np.exp(-x * 5) * np.sin(2 * np.pi * f * x) + .25 * np.exp(-x * 24) * np.sin(2 * np.pi * f * 7 * x)) * np.exp(-x * 2.2) * smooth(x / .006)
def wire(note, d=.34):
    """Harsh: dry, short and square."""
    x, f = secs(d), hz(note)
    return .55 * sum(np.sin(2 * np.pi * f * h * x) / h * np.exp(-x * (5 + 2.2 * h)) for h in (1, 3, 5, 7, 9)) * smooth(x / .002) * (1 - smooth((x - d + .05) / .05))
def dusk(note): return sg.sosfilt(sos('low', 750), keys(note, 1.6, .8)) * .7
SOUND = {'soft': mallet, 'middle': keys, 'harsh': wire, 'dark': dusk}

def bass(note, d=.5):
    x, f = secs(d), hz(note)
    return np.tanh(1.5 * (np.sin(2 * np.pi * f * x) + .35 * np.sin(4 * np.pi * f * x) * np.exp(-x * 7) + .12 * np.sin(6 * np.pi * f * x) * np.exp(-x * 12))) * np.exp(-x * 2.6 / d) * smooth(x / .005) * (1 - smooth((x - d + .06) / .06))
def kick(hard=1.0):
    """A soft one, felt more than heard."""
    x = secs(.34); f = 48 + 95 * np.exp(-x / .022)
    return (np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-x / .1) + band(rng.standard_normal(len(x)), 200, 1600) * np.exp(-x / .006) * .3 * hard) * smooth(x / .002)
def brush(): x = secs(.12); return band(rng.standard_normal(len(x)), 1400, 7500) * np.exp(-x / .028) * smooth(x / .003)
def grain(): x = secs(.05); return band(rng.standard_normal(len(x)), 7000, 15000) * np.exp(-x / .009) * smooth(x / .003)
def tap(size=1.0, top=1.0):
    """A fingertip on paper. No two alike."""
    x = secs(.09); f = rng.uniform(190, 330) / size
    body = np.sin(2 * np.pi * f * x + .6) * np.exp(-x / (.013 * size)) + band(rng.standard_normal(len(x)), 180, 800) * np.exp(-x / (.009 * size)) * .9
    return (body + band(rng.standard_normal(len(x)), 6500, 17000) * np.exp(-x / rng.uniform(.003, .0055)) * .75 * top) * smooth(x / .0016)
def plop(note):
    """A card let go on the board: a round drop that rises into its note, over a soft knock."""
    x = secs(.24); f = hz(note) * (1 - .4 * np.exp(-x / .014)); p = 2 * np.pi * np.cumsum(f) / SR
    return (np.sin(p) + .2 * np.sin(2 * p)) * smooth(x / .003) * np.exp(-x / .045) + .5 * np.sin(2 * np.pi * 110 * x) * smooth(x / .003) * np.exp(-x / .022)
def air(frames, shape, lo=300, hi=6000, q=1.4):
    """Moving air. `shape` is 0 to 1 over 0 to 1: how loud, and how high."""
    n = int(frames / FPS * SR); out = []; s = shape(np.arange(n) / n)
    for _ in range(2):
        f, tt, Z = sg.stft(rng.standard_normal(n), SR, nperseg=1024)
        mid = lo * (hi / lo) ** np.interp(tt * SR, np.arange(n), s)
        y = sg.istft(Z * np.exp(-(np.log2(np.maximum(f, 20)[:, None] / mid[None]) / q) ** 2), SR, nperseg=1024)[1]
        out.append(np.pad(y, (0, max(0, n - len(y))))[:n] * s)
    y = np.array(out); return y / (np.abs(y).max() + 1e-9)
into = lambda p: p ** 2.4 * (1 - smooth((p - .95) / .05))   # drawn in, and let go
past = lambda p: np.sin(np.pi * np.clip(p, 0, 1) ** .7) ** 1.6

# --- the harmony: from this frame, the bass note, the chord, how bright, how loud ---
PARTS = [
    (SIDE, 31, [55, 59, 62, 66], 1500, .9), (TAP, 33, [57, 59, 62, 64], 1600, .85), (DROP, 35, [57, 59, 62, 66], 1900, .95),
    (NEXT, 31, [55, 59, 62, 66], 1700, .9), (480, 33, [57, 61, 62, 64], 1900, .9), (IN, None, [57, 62, 64, 69], 2600, .7),
    (SMALL_, None, [74, 81], 1400, .22),
    (OUT, 28, [52, 59, 62, 67], 1300, .9), (OUT2, 33, [52, 57, 61, 64, 69], 1700, 1.0),
    (ALL, 38, [50, 57, 62, 66, 69], 2600, 1.15), (ALL + 60, 35, [54, 57, 59, 62, 66], 2300, 1.0),
    (ALL + 120, 31, [55, 59, 62, 66, 69], 2400, 1.0), (ALL + 180, 33, [57, 61, 62, 64, 69], 2500, 1.0),
    (BACK, None, [57, 62, 64], 1500, .6), (HOME, None, [62], 700, .3),
]
def chord_at(f): return next(p[2] for p in reversed(PARTS) if p[0] <= f)
pad, low, tune, drums, fx = bus(), bus(), bus(), bus(), bus()
for (f0, root, chord, fc, loud), f1 in zip(PARTS, [p[0] for p in PARTS[1:]] + [TOTAL]):
    long = (f1 - f0) / FPS; x = secs(long + .5)
    env = smooth(x / (.25 if root is None else .03)) * (1 - smooth((x - long) / .3))
    out = np.zeros((2, len(x)))
    for note in chord:
        for side in (0, 1):
            for cents in (-6, 7):
                f = hz(note) * 2 ** ((cents + rng.uniform(-2, 2)) / 1200); ph = 2 * np.pi * f * x + rng.uniform(0, 6.28)
                for h in range(1, 12): out[side] += np.sin(h * ph) * h ** -1.05 / np.sqrt(1 + (f * h / fc) ** 4)
    add(pad, out * env, f0, .02 * loud * (4 / len(chord)) ** .5)
    if root:                       # an octave up as well, or a phone plays none of it
        f = f0
        while f < f1:
            k = f - f0
            if k % 60 in (0, 22.5, 45): add(low, bass(root, .4), f, .34 if k == 0 else .22); add(low, bass(root + 12, .3), f, .16)
            f += STEP

# --- scrolling: one note, dull and dry, in the middle. A tick for each card that goes by. ---
def dull(note, d=.5): return sg.sosfilt(sos('low', 1500), mallet(note, d))
add(tune, keys(62, 1.2, .8), 1, .2); cue(1, 'the first line')
for i, f in enumerate(FLICKS):
    add(tune, dull(62), f + 6, .5); add(tune, dull(50), f + 6, .3); add(fx, tap(1.4, .8), f, .3); cue(f, 'flick')
    add(fx, air(44, past, 250, 1700), f + 3, .16)
for f in range(0, 210, BEAT): add(drums, kick(.6), f + (0 if f else 1), .16)
for f, wide in PASSES:
    if f < SIDE: add(tune, dull(74, .2), f, .13); add(fx, tap(.8), f, .13); cue(f, 'card')
# "Try sideways.": the same note, and one that is not.
add(tune, keys(62, 1.0), 210, .2); add(tune, keys(69, 1.6), 225, .26); add(tune, mallet(69), 225, .12); cue(225, 'try sideways')

# --- sideways: it opens ---
def sweep(f, n, frm, to, lo=400, hi=5200, gain=.2, shape=past):
    """Air that crosses from one side to the other."""
    y = air(n, shape, lo, hi).mean(0); p = np.linspace(frm, to, len(y)); a = (p + 1) * np.pi / 4
    add(fx, np.stack([y * np.cos(a), y * np.sin(a)]) * 2.2, f, gain)
def figure(f0, f1, how, gain, wide=.7):
    f, i = f0, 0
    while f < f1:
        c = chord_at(f); s = i % 8
        if s in (0, 2, 3, 5, 6): add(tune, how(c[(0, 0, 2, 1, 0, 3, 2)[s] % len(c)] + 12), f, gain * (1 if s == 0 else .75), wide * np.sin(i * 1.7))
        f += STEP; i += 1
def beat(f0, f1, gain, sand=.12):
    i, f = 0, f0
    while f < f1:
        if i % 4 == 0: add(drums, kick(), f, gain * (1 if i % 8 == 0 else .85))
        if i % 8 == 4: add(drums, brush(), f, .34, .1)
        add(drums, grain(), f, sand * (1, .45, .75, .5)[i % 4], .5 * np.sin(i * .9))
        f += STEP; i += 1
for f in (SIDE, NEXT):
    add(fx, tap(1.3), f, .3, .4); sweep(f + 2, 48, .8, -.8); cue(f, 'swipe')
    for i, n in enumerate(chord_at(f)): add(tune, mallet(n + 12), f + 6 + i * 3.75, .13, .8 - .5 * i)
beat(SIDE, IN, .36); figure(SIDE + 30, IN, mallet, .1)
# A photo is picked up, carried and put down.
add(fx, tap(.9, 1.5), TAP, .36); add(fx, tap(.7), TAP + 4, .16); add(tune, mallet(81, .5), TAP, .1); cue(TAP, 'tap')
sweep(CARRY, DROP - CARRY, .1, .1, 500, 3000, .1, into)
add(fx, plop(74), DROP, .5); add(fx, tap(1.4), DROP, .42); add(tune, keys(74), DROP, .16); cue(DROP, 'put down')
for f, a, b in ((480, 69, 76),): add(tune, keys(a), f, .17); add(tune, keys(b), f + 15, .22); add(tune, mallet(b), f + 15, .1); cue(f + 15, 'or in')

# --- in: it climbs, gets thin, and is one small bell ---
def bell(note, d=2.2): x, f = secs(d), hz(note); return (np.sin(2 * np.pi * f * x) * np.exp(-x * 2.6) + .3 * np.sin(2 * np.pi * f * 2.76 * x) * np.exp(-x * 7)) * smooth(x / .002)
add(fx, tap(.9), IN, .3); cue(IN, 'pinch in'); add(fx, air(SMALL_ - IN, into, 500, 9000, 1.2), IN, .24)
CLIMB = [69, 71, 74, 76, 78, 81, 83, 86, 88, 90]
for i, n in enumerate(CLIMB): add(tune, mallet(n, .7), IN + 3 + (SMALL_ - IN - 6) * (i / 10) ** .8, .11 + .006 * i, .5 * (1 - i / 9) * (-1) ** i)
add(tune, bell(93), SMALL_ + 2, .34); add(fx, tap(.6, 1.2), SMALL_ + 2, .22); add(tune, bell(98), SMALL_ + 17, .3); cue(SMALL_ + 2, 'or out')

# --- out: down and wide, twice, and then all of it ---
for f, n, g in ((OUT, 42, .3), (OUT2, 60, .42)):
    add(fx, tap(1.6), f, .4); add(drums, kick(), f, .4); cue(f, 'pinch out')
    add(fx, air(n + 14, lambda p: past(p) * (1 - .55 * p), 260, 7000, 1.7), f, g)
    x = secs(n / FPS); ph = 2 * np.pi * np.cumsum(hz(86 if f == OUT else 78) * 2 ** (-2.4 * smooth(x / x[-1]))) / SR     # one tone, falling
    for side, k in ((-.8, 1), (.8, 1.006)): add(tune, (np.sin(ph * k) + .3 * np.sin(2 * ph * k)) * np.sin(np.pi * x / x[-1]) ** 1.2, f, .09, side)
    for i in range(int(n * .5)):                                # the cards come in, more and more of them
        p = (i + .5) / (n * .5); add(fx, tap(rng.uniform(.6, 1)), f + 6 + (n - 8) * p ** .8, .05 + .1 * p, .9 * np.sin(i * 2.4))
add(drums, kick(1.4), ALL, .6); add(fx, tap(1.8), ALL, .4); cue(ALL, 'the name')
for i, n in enumerate((62, 66, 69, 74)):                        # m, b, r, d
    for how, g in ((keys, .2), (mallet, .15)): add(tune, how(n + 12), ALL + i * STEP, g, -.75 + .5 * i)
beat(ALL, BACK, .42, .15); figure(ALL + 30, BACK, mallet, .1, .9)
for f, n in ((60, 78), (90, 76), (120, 74), (150, 71), (180, 73), (210, 76)): add(tune, keys(n), ALL + f, .2, .2); add(tune, mallet(n + 12), ALL + f, .07, -.4)
for k in range(0, BACK - ALL, 60): cue(ALL + k, 'chord')

# --- and back to the one note ---
for f, n in ((BACK, 34), (BACK2, 34)):
    add(fx, tap(1.2), f, .3); add(fx, air(n, into, 300, 5500, 1.5), f, .26); cue(f, 'back')
    for i, m in enumerate((62, 69, 74, 81) if f == BACK else (69, 74, 78)): add(tune, mallet(m, .8), f + 4 + i * 6, .12, .6 * (-1) ** i * (1 - i / 4))
add(tune, keys(62, .8, .8), HOME, .2); add(fx, tap(1.6), HOME, .3); cue(HOME, 'back at the first line')
echo = int(22.5 / FPS * SR)
wide = curve([(0, 0), (SIDE - 1, 0), (SIDE, 1), (HOME - 10, 1), (HOME, 0), (TOTAL + 240, 0)])
tune[:, echo:] += (tune[::-1] * wide)[:, :-echo] * .26

# --- the mix ---
hush = curve([(0, 1), (SMALL_ - 6, 1), (SMALL_, .25), (OUT - 1, .25), (OUT, 1), (TOTAL + 240, 1)])     # the beat's tails go with the bell
dip = np.ones(N); at = np.arange(N) / SR * FPS
for a, b in ((SIDE, IN), (ALL, BACK)):
    for f in range(a, b, BEAT): dip *= 1 - .32 * np.where(at >= f, np.exp(-(at - f) / 8), 0) * np.clip((at - f) / .4, 0, 1)
close = curve([(0, 1), (TOTAL - 5, 1), (TOTAL - 1, 0), (TOTAL + 240, 0)])
bed = sg.sosfilt(sos('high', 120), (pad + .4 * wet(pad, HALL)) * dip * hush + .8 * tune + .34 * wet(tune * (.25 + .75 * wide), HALL)) + (low + drums) * hush + .12 * wet(drums, SMALL)
bed += .5 * sg.sosfilt(sos('band', [160, 900]), np.tanh(3 * low))      # what a small speaker can play of the bass
small = fx + .25 * wet(fx, SMALL)
small = .5 * np.tanh(2.6 / .5 * small)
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
mix = limit(mix, .8)
out = HERE / 'sound'; out.mkdir(exist_ok=True)
for name, x in (('music', bed), ('effects', small), ('mix', mix)):
    wavfile.write(out / f'{name}.wav', SR, (np.clip(x.T, -1, 1) * 8388607).astype(np.int32) << 8)
(out / 'cues.json').write_text(json.dumps(sorted(cues, key=lambda c: c['t']), indent=1), encoding='utf8')
subprocess.run(['ffmpeg', '-y', '-v', 'error', '-i', HERE / 'trailer-silent.mp4', '-i', out / 'mix.wav', '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '320k', '-movflags', '+faststart', HERE / 'trailer.mp4'], check=True)
