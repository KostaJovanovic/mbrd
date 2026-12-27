# Does the finished film sound where it moves? librosa finds the onsets in trailer.mp4 itself, ffmpeg the
# frames its picture jumps on, and each is held against the frame it was made for (sound/cues.json, edit.json).
# As many random moments are held against the same onsets, to show what chance alone would give.
#   <a python with librosa> research/trailer-cinetic-2026-12-27/check_sync.py

import json, subprocess
from pathlib import Path
import numpy as np
import librosa

HERE = Path(__file__).resolve().parent
FILM, SR, HOP, FPS, NEAR = str(HERE / 'trailer.mp4'), 48000, 128, 60, .035     # two frames either way
raw = subprocess.check_output(['ffmpeg', '-v', 'error', '-i', FILM, '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'])
y = np.frombuffer(raw, np.float32)
mel = librosa.power_to_db(librosa.feature.melspectrogram(y=y, sr=SR, n_fft=1024, hop_length=HOP, n_mels=138, fmin=60, fmax=16000), ref=np.max)
strength = librosa.onset.onset_strength(S=mel, sr=SR, hop_length=HOP, lag=2, max_size=3)
onsets = librosa.onset.onset_detect(onset_envelope=strength, sr=SR, hop_length=HOP, units='time', delta=.05, wait=8, backtrack=False)
def off(t): return onsets[np.abs(onsets - t).argmin()] - t

cues = json.loads((HERE / 'sound' / 'cues.json').read_text(encoding='utf8'))
offs = np.array([off(c['t']) for c in cues]); ok = np.abs(offs) <= NEAR
chance = np.mean([abs(off(t)) <= NEAR for t in np.random.default_rng(1).uniform(0, len(y) / SR, 4000)])
print(f'{len(onsets)} onsets in {len(y) / SR:.2f} s; {ok.sum()} of {len(cues)} moments have one within {NEAR * 1000:.0f} ms (random moments: {chance:.0%})')
mid = np.median(offs[ok])                            # the detector's own lag, for the most part
tight = np.mean([abs(off(t) - mid) <= .008 for t in np.random.default_rng(2).uniform(0, len(y) / SR, 4000)])
print(f'within 8 ms of the middle offset: {(np.abs(offs - mid) <= .008).sum()} of {len(cues)} (random moments: {tight:.0%})')
print(f'middle offset {np.median(offs[ok]) * 1000:+.0f} ms, 90% within {np.percentile(np.abs(offs[ok]), 90) * 1000:.0f} ms')
for c, o in zip(cues, offs):
    if abs(o) > NEAR: print(f"  no onset at {c['t']:.2f} s, {c['action']} (nearest {o * 1000:+.0f} ms)")
tempo = librosa.feature.tempo(onset_envelope=strength, sr=SR, hop_length=HOP, start_bpm=100)
print(f'tempo as heard: {float(np.atleast_1d(tempo)[0]):.1f}')

# The cuts, off the picture.
grey = np.frombuffer(subprocess.check_output(['ffmpeg', '-v', 'error', '-i', FILM, '-vf', 'scale=96:54,format=gray', '-f', 'rawvideo', '-']), np.uint8).reshape(-1, 54, 96).astype(float)
jump = np.r_[0, np.abs(np.diff(grey, axis=0)).mean((1, 2))]
f = 0
for c in json.loads((HERE / 'edit.json').read_text(encoding='utf8'))['cuts']:
    if f:
        near = range(f - 4, f + 5); at = max(near, key=lambda k: jump[k])
        print(f"cut to {c['shot']:20} frame {f:4}: picture jumps at {at:4} ({jump[at]:.1f}), sound {off(f / FPS) * 1000:+4.0f} ms")
    f += c['frames']
