# A four second loop of the lavender with more wind in it: the clip itself, its stems bent a
# little further the higher they stand, in waves that come round with the loop, and its last
# part-second faded into what came before its first frame.
#   python sway.py <in> <out> <first second>          (numpy, scipy and ffmpeg)
import subprocess, sys
import numpy as np
from scipy.ndimage import map_coordinates
src, out, start = sys.argv[1], sys.argv[2], float(sys.argv[3])
W, H, FPS, N, FADE = 960, 540, 30, 120, 12
raw = subprocess.run(['ffmpeg', '-v', 'error', '-ss', str(start - FADE / FPS), '-i', src, '-frames:v', str(N + FADE), '-vf', f'fps={FPS},scale={W}:{H}', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'], capture_output=True, check=True).stdout
film = np.frombuffer(raw, np.uint8).reshape(-1, H, W, 3)
assert len(film) == N + FADE, len(film)
enc = subprocess.Popen(['ffmpeg', '-y', '-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{W}x{H}', '-r', str(FPS), '-i', '-', '-c:v', 'libvpx', '-b:v', '8M', '-g', '4', '-deadline', 'good', '-cpu-used', '5', '-threads', '4', '-pix_fmt', 'yuv420p', out], stdin=subprocess.PIPE)
y, x = np.mgrid[0:H, 0:W].astype(np.float32)
up, turn = (1 - y / H) ** 1.4, 2 * np.pi / N
for i in range(N):
    f = film[i + FADE].astype(np.float32)
    k = (i - (N - FADE) + 1) / FADE
    if k > 0: f = f * (1 - k) + film[i - (N - FADE)] * k
    bend = up * (17 * np.sin(2 * turn * i - x / 210) + 8 * np.sin(3 * turn * i - x / 90 + 1) + 6)
    # Drawn a touch larger, so that no edge comes in.
    at = [H / 2 + (y - H / 2) / 1.08, W / 2 + (x - W / 2) / 1.08 + bend]
    enc.stdin.write(np.stack([np.clip(map_coordinates(f[..., c], at, order=1, mode='nearest'), 0, 255) for c in range(3)], -1).astype(np.uint8).tobytes())
enc.stdin.close()
assert enc.wait() == 0
