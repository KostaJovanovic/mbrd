// The orbit camera and model framing, by arithmetic. A negated up vector
// (`f x r` for `r x f`) mirrors the picture: invisible to the eye, caught by a
// determinant.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { join } from 'node:path';

import { frame, modelRadius, orbitView } from '../web/assets/js/canvas/model.ts';
import { appCss, JS, read } from './helpers.js';

/** Column-major 4x4 -> the three basis vectors the matrix's rotation holds. */
function basis(m) {
  // Columns are (r.x, u.x, -f.x, 0) and so on, so a row of storage is one
  // basis vector: right is m[0], m[4], m[8].
  return {
    right: [m[0], m[4], m[8]],
    up: [m[1], m[5], m[9]],
    back: [m[2], m[6], m[10]],
  };
}

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = a => Math.hypot(...a);
const det3 = (a, b, c) =>
  a[0] * (b[1] * c[2] - b[2] * c[1])
  - a[1] * (b[0] * c[2] - b[2] * c[0])
  + a[2] * (b[0] * c[1] - b[1] * c[0]);

/** Where the camera is, in world space, recovered from the matrix. */
function eyeOf(m) {
  const { right, up, back } = basis(m);
  const t = [m[12], m[13], m[14]];
  return [0, 1, 2].map(i => -(t[0] * right[i] + t[1] * up[i] + t[2] * back[i]));
}

/** A point through the view matrix, which is what the shader actually does. */
function apply(m, p) {
  return [0, 1, 2].map(i => m[i] * p[0] + m[4 + i] * p[1] + m[8 + i] * p[2] + m[12 + i]);
}

const ANGLES = [];
for (const yaw of [0, 0.6, 2.2, -1.1, 5.9]) {
  for (const pitch of [0, 0.5, -0.5, 1.4, -1.4]) ANGLES.push([yaw, pitch]);
}

test('the camera basis is orthonormal', () => {
  for (const [yaw, pitch] of ANGLES) {
    const { right, up, back } = basis(orbitView([0, 0, 0], 5, yaw, pitch));
    for (const [name, v] of [['right', right], ['up', up], ['back', back]]) {
      assert.ok(Math.abs(len(v) - 1) < 1e-6, `${name} is ${len(v)} long at ${yaw},${pitch}`);
    }
    assert.ok(Math.abs(dot(right, up)) < 1e-6, `right and up are not square at ${yaw},${pitch}`);
    assert.ok(Math.abs(dot(right, back)) < 1e-6);
    assert.ok(Math.abs(dot(up, back)) < 1e-6);
  }
});

test('the camera basis is right-handed, so nothing is mirrored', () => {
  // +1 for a rotation, -1 with a reflection.
  for (const [yaw, pitch] of ANGLES) {
    const { right, up, back } = basis(orbitView([0, 0, 0], 5, yaw, pitch));
    const d = det3(right, up, back);
    assert.ok(Math.abs(d - 1) < 1e-6, `determinant is ${d.toFixed(3)} at ${yaw},${pitch}`);
  }
});

test('up points up', () => {
  // A basis rolled 180 degrees is still right-handed, so check up.y.
  for (const [yaw, pitch] of ANGLES) {
    const { up } = basis(orbitView([0, 0, 0], 5, yaw, pitch));
    assert.ok(up[1] > 0, `up.y is ${up[1].toFixed(3)} at yaw ${yaw}, pitch ${pitch}`);
  }
});

test('the model ends up in front of the camera, dist away', () => {
  // The translation: WebGL looks down -Z, so the centre lands at (0, 0, -dist).
  for (const [yaw, pitch] of ANGLES) {
    for (const centre of [[0, 0, 0], [12, -3, 40], [-1000, 5, 0.5]]) {
      const p = apply(orbitView(centre, 7, yaw, pitch), centre);
      assert.ok(Math.abs(p[0]) < 1e-4 && Math.abs(p[1]) < 1e-4,
        `centre is off axis: ${p.map(n => n.toFixed(3))}`);
      assert.ok(Math.abs(p[2] + 7) < 1e-4, `centre is at z ${p[2].toFixed(3)}, wanted -7`);
    }
  }
});

test('dragging down shows the top of the model', () => {
  // Drag down raises `pitch`, which must put the camera above the model. Read
  // off the matrix, not by restating the formula.
  for (const pitch of [0.2, 0.8, 1.4]) {
    for (const yaw of [0, 1.3, -2.7]) {
      assert.ok(eyeOf(orbitView([0, 0, 0], 5, yaw, pitch))[1] > 0,
        `pitch ${pitch} at yaw ${yaw} put the camera below the model`);
      assert.ok(eyeOf(orbitView([0, 0, 0], 5, yaw, -pitch))[1] < 0,
        `pitch ${-pitch} at yaw ${yaw} put the camera above the model`);
    }
  }
});

test('swiping right turns the model right', () => {
  // Swiping right raises `yaw`: the front face must move right on screen.
  for (const yaw of [0.15, 0.4, 0.9]) {
    const front = apply(orbitView([0, 0, 0], 5, yaw, 0), [0, 0, 1]);
    assert.ok(front[0] > 0, `yaw ${yaw} sent the front face to x ${front[0].toFixed(3)}`);
    const back = apply(orbitView([0, 0, 0], 5, -yaw, 0), [0, 0, 1]);
    assert.ok(back[0] < 0, `yaw ${-yaw} sent the front face to x ${back[0].toFixed(3)}`);
  }
});

test('yaw turns the model about the vertical, not about the camera', () => {
  // A point above the centre stays there; swapped up and forward would not.
  for (let yaw = 0; yaw < 6.2; yaw += 0.4) {
    const p = apply(orbitView([0, 0, 0], 5, yaw, 0), [0, 2, 0]);
    assert.ok(Math.abs(p[0]) < 1e-4, `the top of the model slid sideways to ${p[0]}`);
    assert.ok(p[1] > 1.9, `the top of the model is at height ${p[1]}`);
  }
});

// ---------------------------------------------------------------------------
// The framing, and the shape of the still
// ---------------------------------------------------------------------------
//
// The live canvas and the resting still must land on the same pixels; the
// bounding sphere keeps the size constant while turning.

const near = (a, b, msg, eps) => assert.ok(Math.abs(a - b) < eps, `${msg}: ${a} vs ${b}`);

/** A box, as bounds centred on the origin. */
const box = (x, y, z) => ({ min: [-x / 2, -y / 2, -z / 2], max: [x / 2, y / 2, z / 2] });

/** `shell` puts vertices on the box's corners, `barrel` on an inscribed
 *  cylinder. */
function mesh(bounds, kind = 'shell') {
  const { min, max } = bounds;
  const c = [0, 1, 2].map(k => (min[k] + max[k]) / 2);
  const out = [];
  if (kind === 'shell') {
    for (const x of [min[0], max[0]]) {
      for (const y of [min[1], max[1]]) for (const z of [min[2], max[2]]) out.push(x, y, z);
    }
  } else {
    const rx = (max[0] - min[0]) / 2, ry = (max[1] - min[1]) / 2;
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      for (const z of [min[2], max[2]]) out.push(c[0] + rx * Math.cos(a), c[1] + ry * Math.sin(a), z);
    }
  }
  return { bounds, positions: new Float32Array(out) };
}

/** The model's diameter in pixels, drawn into a w x h canvas. */
const drawn = (radius, w, h, zoom = 1) => {
  const f = frame(radius, zoom, w, h);
  return 2 * f.tan * f.scale;
};

test('the model is the same size at every angle, which is the whole rule', () => {
  // frame() takes no angle: a framing that could resize would need one.
  assert.equal(frame.length, 4, 'frame() grew an argument - if one of them is an angle, that is the bug');
  const r = modelRadius(mesh(box(300, 100, 4)));
  for (const [w, h] of [[400, 400], [800, 300], [300, 800], [222, 197]]) {
    near(drawn(r, w, h), Math.min(w, h) / 1.12, `${w}x${h}`, 1e-9);
  }
});

test('the model never leaves the frame, which is what the margin buys', () => {

  for (const bounds of [box(1, 1, 1), box(300, 100, 4), box(4, 4, 400)]) {
    for (const kind of ['shell', 'barrel']) {
      const r = modelRadius(mesh(bounds, kind));
      for (const [w, h] of [[400, 400], [800, 300], [300, 800], [222, 197]]) {
        assert.ok(drawn(r, w, h) < Math.min(w, h), `${w}x${h} clips a ${kind}`);
      }
    }
  }
});

test('a stage-shaped still lands exactly where the live canvas would draw it', () => {
  // takeShot() shoots at the stage's proportions, or square for an unmounted
  // card; contained back, both match frame() drawn straight.
  const contain = (bw, bh, iw, ih) => Math.min(bw / iw, bh / ih);
  const r = modelRadius(mesh(box(120, 80, 60)));
  for (const [bw, bh] of [[222, 197], [222, 257], [382, 217], [242, 357], [100, 700]]) {
    const edge = 900;
    for (const shape of [bw / bh, 1]) {
      const iw = shape >= 1 ? edge : Math.max(1, Math.round(edge * shape));
      const ih = shape >= 1 ? Math.max(1, Math.round(edge / shape)) : edge;
      const still = drawn(r, iw, ih) * contain(bw, bh, iw, ih);
      // Within a pixel: iw and ih are whole numbers, the stage's shape isn't.
      near(still, drawn(r, bw, bh), `a ${bw}x${bh} stage at ${shape.toFixed(2)}`, 1.5);
    }
  }
});

test('a card-shaped still does not, which is the bug that started all this', () => {
  // Guards against shooting at the card's proportions: the card is tall, its
  // stage is wide.
  const r = modelRadius(mesh(box(120, 80, 60)));
  const [cw, ch] = [240, 300];
  const [bw, bh] = [222, 257];
  const iw = Math.round(900 * (cw / ch)), ih = 900;
  const matched = drawn(r, iw, ih) * Math.min(bw / iw, bh / ih);
  assert.ok(Math.abs(matched / drawn(r, bw, bh) - 1) > 0.05,
    'a card-shaped still now agrees with the live canvas - if that is a real fix, '
    + 'this test is the thing to delete, not stageShape()');
});

test('the radius is the model, not the box it came in', () => {
  // A barrel never reaches the corners, so the diagonal would draw it small.
  const bounds = box(100, 100, 40);
  const shell = modelRadius(mesh(bounds, 'shell'));
  const barrel = modelRadius(mesh(bounds, 'barrel'));
  near(shell, Math.hypot(50, 50, 20), 'a box of corners is not its own diagonal', 1e-4);
  near(barrel, Math.hypot(50, 20), 'a barrel is measured as though it had corners', 1e-3);
  assert.ok(barrel < shell * 0.85, `the tighter sphere is not tighter: ${barrel} vs ${shell}`);
});

test('zoom scales the model', () => {
  const r = modelRadius(mesh(box(120, 80, 60)));
  near(drawn(r, 400, 400, 2) / drawn(r, 400, 400, 1), 2, 'zoom does not scale', 1e-9);
  // Second line of defence behind liveView() coercing the stored view.
  near(drawn(r, 400, 400, 0), drawn(r, 400, 400, 1), 'a zero zoom is not ignored', 1e-9);
});

// ---------------------------------------------------------------------------
// The CSS behind it: specificity is asserted, since a `contain` rule that
// loses to `.item-body img` draws the still `cover`.

/** [ids, classes, types], only enough for these selectors. The type arm needs
 *  a combinator or start, so `model` in `.card-model` is not an element. */
function specificity(selector) {
  return [
    (selector.match(/#[\w-]+/g) || []).length,
    (selector.match(/\.[\w-]+|\[[^\]]*\]|:(?!:)[\w-]+/g) || []).length,
    (selector.match(/(?:^|[\s>+~])[a-z][\w-]*/gi) || []).length,
  ];
}

/** Does `a` win over `b` on specificity alone, whatever the source order? */
const beats = (a, b) => {
  const [x, y] = [specificity(a), specificity(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
};

// ---------------------------------------------------------------------------
// The ceiling that is not there, read off the source rather than exporting
// internals.

test('the still is never refused for being too big for its card', () => {
  const src = read(join(JS, 'canvas', 'model.ts'));

  // drawInto() clamps the live buffer to MAX_BUFFER, so a still at the same
  // limit is never softer. A literal would let them drift.
  assert.match(src, /const SHOT_MAX = MAX_BUFFER;/,
    'SHOT_MAX is no longer tied to MAX_BUFFER - a still can now be softer than the live canvas');
});

test('the model still is fitted by a rule that actually reaches it', () => {
  const css = appCss();
  // The generic rule it has to beat.
  assert.match(css, /\.item-body img,\s*\n\s*\.item-body video\s*\{[^}]*object-fit:\s*cover/,
    '.item-body img no longer forces cover - re-read the model still rule');


  const rule = css.match(/([^{}]*\.model-still[^{}]*)\{([^}]*)\}/);
  assert.ok(rule, 'no rule in the app CSS mentions .model-still');
  const [, selector, body] = rule;
  assert.match(body, /object-fit:\s*contain/, 'the model still is not fitted `contain`');
  assert.ok(beats(selector.trim(), '.item-body img'),
    `\`${selector.trim()}\` loses to \`.item-body img\`, so the still is drawn cover: `
    + `${JSON.stringify(specificity(selector.trim()))} vs [0,1,1]`);
});
