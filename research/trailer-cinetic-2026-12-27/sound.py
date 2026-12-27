# The film's sound, made from sums alone: no samples, no recordings, nothing to credit. 100 bpm, in D.
# The tune is the sentence, two notes to each of its notes on the board: "Plan it," A-D, "see it." B-E,
# "Sorted." F#-D. It is heard in pieces, then in a jumble under the heap, and whole once Arrange has
# put the words in order. Every place below is a frame of the film (60 a second, a sixteenth is 9).
# Some helpers are copied from research/trailer-2026-12-26/sound.py.
# Writes sound/music.wav, effects.wav, mix.wav, cues.json (for check_sync.py) and trailer.mp4.
#   python research/trailer-cinetic-2026-12-27/sound.py        (numpy, scipy and ffmpeg)

import json, subprocess
from pathlib import Path
import numpy as np
from scipy import signal as sg
from scipy.io import wavfile
from scipy.ndimage import maximum_filter1d, uniform_filter1d

HERE = Path(__file__).resolve().parent
EDIT = json.loads((HERE / 'edit.json').read_text(encoding='utf8'))
LANDINGS = json.loads((HERE / 'landings.json').read_text(encoding='utf8'))
SR, FPS, BEAT, STEP = 48000, 60, 36, 9
TOTAL = sum(c['frames'] for c in EDIT['cuts'])
N = int((TOTAL / FPS + 4) * SR)
rng = np.random.default_rng(5)

CUTS, f = {}, 0
for c in EDIT['cuts']: CUTS[c['shot']] = f; f += c['frames']
KEYS = [3, 7, 11, 15, 22, 27, 32, 39]                      # the typed letters (shots.mjs)
SAVE, DIAL, HEAP = 53, CUTS['dial'], CUTS['sorted']
MIDDLE, HARSH, BACK = DIAL + 36, DIAL + 72, DIAL + 144     # where the dial changes the look
PRESS, STAND, CLEAR = HEAP + 144, HEAP + 200, HEAP + 360   # Arrange, its cards in place, the rest cleared
FLICKS = [HEAP + 432 + 6 * i for i in range(12)]
LAST = [HEAP + k for k in range(504, 793, 36)]              # the letters a beat apart: the name, its three lines, and on to the last
WORDS = [HEAP + 216, HEAP + 252, HEAP + 288]               # the sentence, read a word to a beat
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
C = CUTS
PARTS = [
    (54, None, [50, 57, 62], 500, .55),                               # an empty board
    (144, 38, [57, 62, 64, 66], 900, .8),                             # D
    (288, 35, [57, 59, 62, 66], 1100, .85),                           # Bm7
    (432, 31, [55, 59, 62, 66], 1300, .9),                            # Gmaj7
    (504, 33, [57, 59, 62, 64], 1500, .9),                            # A, waiting: "see it." lands
    (DIAL, 38, [57, 62, 64, 66], 1500, .8),                           # Softish
    (MIDDLE - 2, 30, [57, 61, 64, 66], 1900, .7),                     # Middle
    (HARSH, 28, [55, 59, 62, 64], 3400, .5),                          # Harsh.
    (BACK + 2, 31, [55, 59, 62, 66], 1300, .85),                      # and back
    (C['soft-tearose'], 38, [57, 62, 64, 66], 1700, .9),
    (C['soft-orca-dark'], 35, [54, 59, 62, 64], 420, .95),
    (C['soft-absinthe'], 31, [55, 59, 62, 64], 1900, .9),
    (C['harsh-neutral'], 28, [55, 59, 62, 64], 3400, .5),
    (C['harsh-neutral-dark'], 33, [55, 59, 61, 64], 700, .6),
    (C['middle-tearose-dark'], 35, [57, 59, 62, 66], 600, .8),
    (C['soft-papyrus'], 37, [57, 59, 61, 64], 1500, .8),
    (C['middle-neutral'], 38, [57, 59, 62, 66], 2100, .8),
    (C['harsh-absinthe'], 40, [56, 59, 62, 64], 3000, .6),
    (C['soft-orca'], 33, [57, 59, 62, 64], 2200, 1.0),                # A, held up
    (HEAP, None, [52, 58, 62, 64], 800, .7),                          # the heap: E, with something wrong in it
    (PRESS + 1, None, [57, 62, 64], 700, .5),
    (WORDS[0], 31, [55, 59, 62, 66], 1300, .85),                      # G, A,
    (WORDS[1], 33, [57, 61, 62, 64], 1700, .9),
    (WORDS[2], 38, [57, 62, 66, 69], 2600, 1.1),                      # D: sorted
    (CLEAR, 35, [57, 59, 62, 66], 1500, .8),
    (FLICKS[0], 31, [55, 59, 62, 64], 1200, .8),
    *((LAST[i + j], *p) for i in (0, 4) for j, p in enumerate((       # the same four, twice
        (33, [57, 59, 62, 64], 1700, .85),
        (35, [57, 59, 62, 66], 1900, .85),
        (31, [55, 59, 62, 66], 2100, .9),
        (33, [57, 61, 62, 64], 2300, .95)))),
    (LAST[-1], 26, [57, 62, 66, 69, 74], 2800, 1.2),                   # home
]
ends = [p[0] for p in PARTS[1:]] + [TOTAL]
HUSH = PRESS - 18                                                     # nothing, just before the press
def chord_at(f): return next(p[2] for p in reversed(PARTS) if p[0] <= f)
pad, low, tune, drums = bus(), bus(), bus(), bus()
for (f0, root, chord, fc, loud), f1 in zip(PARTS, ends):
    last, long = f1 == TOTAL, (f1 - f0) / FPS
    x = secs(long + .5); rise = .5 if f0 in (54, HEAP, PRESS + 1) else .03
    env = smooth(x / rise) * (np.exp(-x / 1.1) if last else 1 - smooth((x - long) / .35))
    out = np.zeros((2, len(x)))
    for note in chord:
        for side in (0, 1):
            for cents in (-5, 6):
                f = hz(note) * 2 ** ((cents + rng.uniform(-2, 2)) / 1200); ph = 2 * np.pi * f * x + rng.uniform(0, 6.28)
                for h in range(1, 12): out[side] += np.sin(h * ph) * h ** -1.05 / np.sqrt(1 + (f * h / fc) ** 4)
    add(pad, out * env, f0, .019 * loud * (4 / len(chord)) ** .5)
    if root:      # the bass walks in threes: on the beat, three sixteenths on, and three on again
        if last: add(low, bass(root, 2.2), f0, .5); add(low, bass(root + 12, 1.6), f0, .22); continue
        for k in range(0, f1 - f0, STEP):
            s = ((f0 + k) // STEP) % 16
            if k == 0 or s in (0, 6, 10, 14): add(low, bass(root + 12 * (s in (10,)), .5 if k == 0 else .32), f0 + k, .36 if k == 0 else .22)

# --- the tune ---
MOTIF = {'plan': (69, 74), 'see': (71, 76), 'sorted': (78, 74)}
def say(f, word, how=mallet, gain=.2, gap=STEP, pan=0.0, up=0):
    """Two notes for one of the three notes on the board."""
    for i, n in enumerate(MOTIF[word]):
        add(tune, how(n + up), f + i * gap, gain * (1 if i else .85), pan); add(tune, how(n + up - 12), f + i * gap, gain * .4, -pan)
say(63, 'plan', keys, .2)
say(504, 'see', keys, .24); say(504, 'see', mallet, .12)
# A figure over the chords, in the voice of the look: up the chord and back.
def figure(f0, f1, how, gain):
    for f in range(f0, f1, STEP):
        s = (f // STEP) % 16
        if s in (0, 3, 6, 8, 11, 14): add(tune, how(chord_at(f)[(0, 2, 1, 3, 2, 3)[(0, 3, 6, 8, 11, 14).index(s)]] + 12), f, gain * (1 if s % 8 == 0 else .75), .55 * np.sin(f))
figure(144, 504, mallet, .055); figure(540, MIDDLE - 5, mallet, .07)
figure(MIDDLE, HARSH - 2, keys, .07); figure(HARSH, BACK, wire, .09); figure(BACK + 2, C['soft-tearose'], mallet, .07)
figure(WORDS[2] + 18, FLICKS[0], mallet, .06); figure(LAST[0], LAST[-1], mallet, .065)
# The dial: the look changes, and "see it." is said again in its voice.
for f, how in ((MIDDLE, keys), (HARSH, wire), (BACK, mallet)): say(f, 'see', how, .2)
# The looks: the same two notes on every cut.
voice = {k: SOUND['dark' if k.endswith('dark') else k.split('-')[0]] for k in C if k.split('-')[0] in SOUND}
looks = [k for k in C if k in voice]
for i, k in enumerate(looks):
    f, how, short = C[k], voice[k], EDIT['cuts'][list(C).index(k)]['frames'] < 36
    say(f, 'see', how, .16 if short else .24, 9)
    for j, n in enumerate(chord_at(f)): add(tune, how(n), f, .055, -.5 + .33 * j)
    if not short: figure(f + 18, f + EDIT['cuts'][list(C).index(k)]['frames'], how, .07)
# The heap: the three in the wrong order, over each other, thinner and thinner.
for f, w, g, p in ((0, 'sorted', .18, -.6), (27, 'plan', .16, .6), (45, 'sorted', .12, -.6), (63, 'see', .15, 0), (81, 'plan', .1, .6), (99, 'sorted', .08, -.6)): say(HEAP + f, w, dusk if f % 2 else keys, g, 9, p)
# And in order: said once, a beat to a word, and home.
for f, w, p in zip(WORDS, ('plan', 'see', 'sorted'), (-.4, 0, .4)): say(f, w, keys, .27, 18, p); say(f, w, mallet, .16, 18, p)
for i, n in enumerate((62, 66, 69, 74, 78)): add(tune, mallet(n), WORDS[2] + 18 + i * 4.5, .08, -.5 + .25 * i)
for i in (0, 4): say(LAST[i], 'plan', mallet, .17); say(LAST[i + 1], 'see', mallet, .17); say(LAST[i + 2], 'plan', keys, .18); say(LAST[i + 3], 'see', keys, .2)
say(LAST[-1], 'sorted', keys, .3, 9); say(LAST[-1], 'sorted', mallet, .18, 9)
for i, n in enumerate((62, 66, 69, 74, 81)): add(tune, mallet(n, 1.6), LAST[-1] + 9 + i * 4.5, .09, -.5 + .25 * i)
back = int(27 / FPS * SR)      # an echo three sixteenths later, on the other side
tune[:, back:] += tune[::-1, :-back].copy() * .26 * (1 - .8 * curve([(HARSH - 1, 0), (HARSH, 1), (BACK, 1), (BACK + 1, 0)]))[:-back]

# --- the drums: they come in with the trip, stop for the heap, and are back once it is sorted ---
def beat(f0, f1, gain, back_=False, sand=.05):
    for f in range(f0, f1, STEP):
        s = (f // STEP) % 16
        if s % 4 == 0: add(drums, kick(), f, gain * (1 if s % 8 == 0 else .8))
        if back_ and s in (4, 12): add(drums, brush(), f, .3, .1)
        add(drums, grain(), f, sand * (1, .45, .75, .5)[s % 4], .35 * np.sin(f * .7))
beat(144, 504, .24, False, .09); beat(504, C['soft-tearose'], .3, True, .12)
beat(C['soft-tearose'], HEAP - 18, .38, True, .16)
beat(WORDS[2], LAST[-1], .27, True, .11)
add(drums, kick(), LAST[-1], .42); add(drums, kick(), WORDS[2], .2)

# --- what is seen, heard ---
fx = bus()
def hit(f, gain=.2, pan=0.0, size=1.25, top=1.0): add(fx, tap(size, top), f, gain, pan)
def press(f, pan=0.0, gain=.3): hit(f, gain, pan, .9, 1.5); hit(f + 3, gain * .45, pan, .7, 1.2)
for i, f in enumerate(KEYS): hit(f, .3 + .02 * i, -.25 + .07 * i, .85 + .1 * (i == 4), 1.3); cue(f, 'key')
press(SAVE, .15, .34); cue(SAVE, 'save'); hit(60, .22, 0, 1.6)
LADDER = [62, 64, 66, 69, 71, 74, 76, 78, 81]
for i, (f, kind, pan) in enumerate(LANDINGS):
    if kind == 'line':         # the line is drawn from card to card: a short stroke
        add(fx, air(11, past, 1800, 5200, .8), f - 2, .06, 0); hit(f + 6, .05, pan, .7)
        continue
    way = f in (72, 144, 216, 288, 360, 504)
    chord = [n for n in LADDER if n % 12 in {c % 12 for c in chord_at(f)}]
    add(fx, plop(chord[(i * 2) % len(chord)]), f, .3 if way else .17, pan); hit(f, .17 if way else .1, pan, 1.3 if way else 1)
    cue(f, 'card' if way else 'small card')
hit(468, .1, .6)
press(DIAL + 26, -.7, .22)
for a, z in ((30, 42), (67, 79), (136, 148)):              # the dial runs along its line
    for f in range(DIAL + a, DIAL + z, 3): add(fx, grain(), f, .09, -.7 + .3 * (f - DIAL - a) / 12)
for f, w in ((MIDDLE, 'middle'), (HARSH, 'harsh'), (BACK, 'softish')): press(f, -.45, .3); cue(f, w)
hit(DIAL + 168, .12, -.7)
for i, k in enumerate(looks): press(C[k], .5 * (-1) ** i, .3); cue(C[k], k)
add(fx, air(30, into, 500, 8000, 1.5), C['soft-tearose'] - 30, .13)
cue(HEAP, 'heap'); hit(HEAP, .26, 0, 1.6)
add(fx, air(66, past, 200, 2600, 1.6), HEAP, .16)          # back from the board
for i in range(34):                                        # there is more, and more, and then no more
    f = HEAP + 4 + 100 * (i / 34) ** 1.25; add(fx, tap(rng.uniform(.8, 1.2)), f, .15 * (1 - i / 40), .85 * np.sin(i * 2.4))
press(PRESS, .4, .42); cue(PRESS, 'arrange')
for i in range(44):                                        # the cards go by each other
    p = (i + .5) / 44; add(fx, tap(rng.uniform(.75, 1.05)), PRESS + 5 + 50 * p ** .85, .05 + .15 * np.sin(np.pi * p ** 1.1), .85 * np.sin(i * 1.9))
add(fx, air(58, past, 300, 4600), PRESS + 2, .16)
for i in range(6): hit(STAND + i * 1.6, .24 * .72 ** i, .6 * np.sin(i * 2.2), 1.35)
cue(STAND, 'cards stand')
for f, w, p in zip(WORDS, ('Plan it,', 'see it.', 'Sorted.'), (-.4, 0, .4)): hit(f, .2, p, 1.4); cue(f, w)
add(fx, air(34, lambda p: past(1 - p), 700, 5200), CLEAR - 3, .13); hit(CLEAR, .22, 0, 1.5); cue(CLEAR, 'clear')
for i in range(9): hit(CLEAR + 2 + i * 2.2, .13 * .84 ** i, .8 * np.sin(i * 2.1), .8)
for i, f in enumerate(FLICKS): hit(f, .12 + .008 * i, .4 * np.sin(i * 1.7), .75, 1.3); cue(f, 'letters')
for f, w in zip(LAST, ('name', 'An infinite mood board.', 'Free. No account.', 'address', *['letters'] * 4, 'last letters')): hit(f, .25, 0, 1.4); press(f, .1, .16); cue(f, w)
add(fx, air(30, into, 500, 8000, 1.5), LAST[-1] - 30, .1)

# --- the mix ---
hush = curve([(0, 1), (HUSH - 14, 1), (HUSH, .02), (PRESS, .02), (PRESS + 1, 1), (TOTAL + 240, 1)])
dip = np.ones(N); at = np.arange(N) / SR * FPS             # the pad gives way to the beat
for f in range(144, TOTAL, BEAT):
    if not HEAP - 18 <= f < WORDS[2]: dip *= 1 - .3 * np.where(at >= f, np.exp(-(at - f) / 9), 0) * np.clip((at - f) / .4, 0, 1)
close = curve([(0, 1), (TOTAL - 45, 1), (TOTAL - 20, .35), (TOTAL - 1, 0), (TOTAL + 240, 0)])
bed = sg.sosfilt(sos('high', 110), (pad + .4 * wet(pad, HALL)) * dip + .72 * tune + .36 * wet(tune, HALL)) + low + drums + .12 * wet(drums, SMALL)
bed = bed * hush
small = fx + .28 * wet(fx, SMALL) + .1 * wet(fx, HALL) * np.maximum(hush, .3)
small = .5 * np.tanh(2.7 / .5 * small)      # the hardest taps are rounded off, so that the limiter has little to do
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
