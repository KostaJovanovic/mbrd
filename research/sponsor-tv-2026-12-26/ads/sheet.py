# One sheet of the frames film.mjs --look wrote, for looking at an ad on one page.
import os, sys
from PIL import Image
for n in sys.argv[1:]:
    d = os.environ['TEMP'] + '/tv-ads/' + n
    s = Image.new('RGB', (4 * 404, 4 * 304), '#f0f')
    for i, f in enumerate(sorted(os.listdir(d))[:16]):
        s.paste(Image.open(d + '/' + f).convert('RGB').resize((400, 300)), (i % 4 * 404, i // 4 * 304))
    s.save(d + '.png')
