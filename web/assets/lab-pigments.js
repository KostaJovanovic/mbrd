// web/assets/js/notify.ts
var NOWHERE = Object.freeze({
  label() {
  },
  step() {
  },
  end() {
  }
});

// web/assets/js/util.ts
var clamp = (v, lo, hi) => v < lo ? lo : v > hi ? hi : v;

// web/assets/js/color.ts
var cbrt = Math.cbrt;
function toLinear(c) {
  c /= 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}
function toSrgb(c) {
  const v = c <= 31308e-7 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;
  return Math.round(Math.min(1, Math.max(0, v)) * 255);
}
function oklch(r, g, b) {
  const R = toLinear(r), G = toLinear(g), B = toLinear(b);
  const l = cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const Bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const C = Math.hypot(A, Bb);
  let h = Math.atan2(Bb, A) * 180 / Math.PI;
  if (h < 0) h += 360;
  return { L, C, h };
}
function oklchToLinear(L, C, h) {
  const rad = h * Math.PI / 180;
  const A = Math.cos(rad) * C, B = Math.sin(rad) * C;
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s
  ];
}
function inGamut([r, g, b]) {
  const lo = -1e-4, hi = 1 + 1e-4;
  return r >= lo && r <= hi && g >= lo && g <= hi && b >= lo && b <= hi;
}
function maxChroma(L, h, ceiling) {
  if (inGamut(oklchToLinear(L, ceiling, h))) return ceiling;
  let lo = 0, hi = ceiling;
  for (let i = 0; i < 18; i++) {
    const mid = (lo + hi) / 2;
    if (inGamut(oklchToLinear(L, mid, h))) lo = mid;
    else hi = mid;
  }
  return lo;
}
function hex(L, C, h) {
  const [r, g, b] = oklchToLinear(L, maxChroma(L, h, C), h);
  return "#" + [r, g, b].map((v) => toSrgb(v).toString(16).padStart(2, "0")).join("");
}
function luminance(r, g, b) {
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}
function parseHex(s) {
  return [
    parseInt(s.slice(1, 3), 16),
    parseInt(s.slice(3, 5), 16),
    parseInt(s.slice(5, 7), 16)
  ];
}
function contrast(a, b) {
  const x = luminance(...parseHex(a)), y = luminance(...parseHex(b));
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
function mixHex(a, b, t) {
  const [ar, ag, ab] = parseHex(a), [br, bg, bb] = parseHex(b);
  const m = (x, y) => Math.round(x + (y - x) * t).toString(16).padStart(2, "0");
  return "#" + m(ar, br) + m(ag, bg) + m(ab, bb);
}

// web/assets/js/layout-settings.ts
var PALETTE_TOKENS = [
  "--paper",
  "--paper-2",
  "--paper-3",
  "--paper-card",
  "--ink",
  "--ink-2",
  "--ink-3",
  "--rule",
  "--rule-2",
  "--accent",
  "--accent-warm",
  "--accent-deep",
  "--leafy",
  "--accent-fg",
  "--accent-text"
];
var TYPOGRAPHY_TOKENS = ["--font-display", "--font-body"];
var paletteToken = /* @__PURE__ */ new Set([...PALETTE_TOKENS, ...TYPOGRAPHY_TOKENS]);

// web/assets/js/ui/pigments.ts
var apart = (a, b) => {
  const d = Math.abs(a - b) % 360;
  return Math.min(d, 360 - d);
};
var BINS = 72;
var NEUTRAL_C = 0.045;
var NEUTRAL_FAINT = 0.018;
var MIN_L = 0.12;
var MAX_L = 0.95;
var COLOUR_MIN = 5e-3;
var COLOUR_FULL = 0.02;
var MIN_SEP = 40;
var MIN_SHARE = 0.15;
var MAX_HUES = 3;
function huesOf(chunks) {
  return peaksOf(readBoard(chunks)).map((p) => p.h);
}
function standings(mass, peaks) {
  let total = 0;
  for (const v of mass) total += v;
  if (!total) return peaks.map(() => 0);
  return peaks.map(({ i }) => {
    let m = 0;
    for (let k = -2; k <= 2; k++) m += mass[(i + k + BINS) % BINS];
    return m / total;
  });
}
function readBoard(chunks) {
  const strict = census(chunks, NEUTRAL_C);
  return strict.voters ? strict : census(chunks, NEUTRAL_FAINT);
}
function census(chunks, floor) {
  const votes = new Float64Array(BINS);
  const mass = new Float64Array(BINS);
  const litSum = new Float64Array(BINS);
  const chrSum = new Float64Array(BINS);
  const toneWeight = new Float64Array(BINS);
  let voters = 0, vividSum = 0, keySum = 0, lit = 0;
  for (const px of chunks) {
    const one = new Float64Array(BINS);
    const oneL = new Float64Array(BINS);
    const oneC = new Float64Array(BINS);
    let weight = 0, coloured = 0, lSum = 0, opaque = 0;
    for (let i = 0; i + 3 < px.length; i += 4) {
      if (px[i + 3] < 128) continue;
      const { L, C, h } = oklch(px[i], px[i + 1], px[i + 2]);
      lSum += L;
      opaque++;
      if (L < MIN_L || L > MAX_L || C < floor) continue;
      const bin = Math.floor(h / 360 * BINS) % BINS;
      one[bin] += C;
      oneL[bin] += C * L;
      oneC[bin] += C * C;
      weight += C;
      coloured++;
    }
    if (opaque) {
      keySum += lSum / opaque;
      lit++;
    }
    if (!weight) continue;
    const trust = clamp((coloured / opaque - COLOUR_MIN) / (COLOUR_FULL - COLOUR_MIN), 0, 1);
    if (!trust) continue;
    for (let i = 0; i < BINS; i++) {
      votes[i] += trust * one[i] / weight;
      mass[i] += trust * one[i] / opaque;
      litSum[i] += trust * oneL[i];
      chrSum[i] += trust * oneC[i];
      toneWeight[i] += trust * one[i];
    }
    vividSum += trust * (weight / coloured);
    voters += trust;
  }
  return {
    votes,
    mass,
    tone: { litSum, chrSum, toneWeight },
    voters,
    vivid: voters ? vividSum / voters : 0,
    // No pixels at all counts as the reference picture, not a black one.
    key: lit ? keySum / lit : REF_KEY
  };
}
function toneAt({ litSum, chrSum, toneWeight }, i) {
  let l = 0, c = 0, w = 0;
  for (let k = -2; k <= 2; k++) {
    const j = (i + k + BINS) % BINS;
    l += litSum[j];
    c += chrSum[j];
    w += toneWeight[j];
  }
  return w ? { L: l / w, C: c / w } : null;
}
function peaksOf({ votes, mass, tone, voters }) {
  if (!voters) return [];
  const smooth = new Float64Array(BINS);
  const K = [1, 2, 3, 2, 1], KSUM = 9;
  for (let i = 0; i < BINS; i++) {
    let sum = 0;
    for (let k = -2; k <= 2; k++) sum += K[k + 2] * votes[(i + k + BINS) % BINS];
    smooth[i] = sum / KSUM;
  }
  const peaks = [];
  for (let i = 0; i < BINS; i++) {
    const prev = smooth[(i - 1 + BINS) % BINS], next = smooth[(i + 1) % BINS];
    if (smooth[i] > 0 && smooth[i] >= prev && smooth[i] > next) {
      peaks.push({ i, h: (i + 0.5) * 360 / BINS, w: smooth[i] });
    }
  }
  if (!peaks.length) {
    let best = 0;
    for (let i = 1; i < BINS; i++) if (smooth[i] > smooth[best]) best = i;
    if (smooth[best] <= 0) return [];
    peaks.push({ i: best, h: (best + 0.5) * 360 / BINS, w: smooth[best] });
  }
  peaks.sort((a, b) => b.w - a.w);
  const standing = standings(mass, peaks);
  const sheet = { ...peaks[0], standing: standing[0] };
  const floor = sheet.w * MIN_SHARE;
  const rest = peaks.map((p, n) => ({ ...p, standing: standing[n] })).slice(1).filter((p) => p.w >= floor).sort((a, b) => b.standing * facing(b.h, sheet.h) - a.standing * facing(a.h, sheet.h) || b.w - a.w);
  const out = [sheet];
  for (const p of rest) {
    if (out.length >= MAX_HUES) break;
    if (out.every((q) => apart(p.h, q.h) >= MIN_SEP)) out.push(p);
  }
  return out.map((p) => ({ h: p.h, standing: p.standing, tone: toneAt(tone, p.i) }));
}
var SHEET = {
  "--paper": { L: 0.98, C: 7e-3 },
  "--paper-2": { L: 0.952, C: 0.01 },
  "--paper-3": { L: 0.914, C: 0.015 },
  "--paper-card": { L: 0.993, C: 3e-3 },
  "--ink": { L: 0.268, C: 0.026 },
  "--ink-2": { L: 0.437, C: 0.033 },
  "--ink-3": { L: 0.611, C: 0.035 },
  "--rule": { L: 0.878, C: 0.014 },
  "--rule-2": { L: 0.776, C: 0.021 }
};
var PIGMENT = {
  "--accent": { L: 0.548, C: 0.147 },
  "--accent-warm": { L: 0.73, C: 0.158 },
  "--accent-deep": { L: 0.415, C: 0.114 }
};
var WEARABLE_L = { min: 0.36, max: 0.78 };
var WEARABLE_C_MIN = 0.055;
function wearable(tone) {
  if (!tone) return null;
  return {
    L: clamp(tone.L, WEARABLE_L.min, WEARABLE_L.max),
    C: Math.max(tone.C, WEARABLE_C_MIN)
  };
}
var DEEP_DROP = PIGMENT["--accent"].L - PIGMENT["--accent-deep"].L;
var DEEP_TEMPER = PIGMENT["--accent-deep"].C / PIGMENT["--accent"].C;
var deepen = (ink) => ({ L: Math.max(0, ink.L - DEEP_DROP), C: ink.C * DEEP_TEMPER });
var WARM_ANCHOR = 75;
var WARM_TURN = 20;
var LEAFY_SOLO_TURN = 85;
var LEAFY = { L: 0.572, C: 0.111 };
var ANALOGOUS = 60;
var LEAFY_DROP = 0.07;
var facing = (h, sheet) => 1 + apart(h, sheet) / 180;
function rolesFor(hues) {
  const [sheet, ...rest] = hues.map((p) => typeof p === "number" ? { h: p, standing: 0, tone: null } : p);
  const score = (p) => p.standing * facing(p.h, sheet.h);
  const order = [...rest].sort((a, b) => score(b) - score(a) || apart(b.h, sheet.h) - apart(a.h, sheet.h));
  const ranked = order.map((p) => p.h);
  const tone = {
    sheet: sheet.tone || null,
    accent: order.length ? order[0].tone || null : sheet.tone || null,
    leafy: order.length > 1 ? order[1].tone || null : null
  };
  return {
    tone,
    sheet: sheet.h,
    accent: ranked.length ? ranked[0] : sheet.h,
    // A third photographed hue if there is one, else between the two; only a
    // one-hue board invents a turn.
    leafy: ranked.length > 1 ? ranked[1] : ranked.length ? midHue(sheet.h, ranked[0]) : (sheet.h + LEAFY_SOLO_TURN) % 360,
    // --accent-warm has no photographed hue left, so it is a relative of the sheet.
    warm: warmer(sheet.h)
  };
}
var REF_VIVID = 0.065;
var REF_KEY = 0.62;
var VIVID_FLOOR = 0.4;
var VIVID_CEIL = 1.35;
var KEY_GAIN = 0.3;
var KEY_DOWN = 0.085;
var KEY_UP = 0.01;
var PAPERS = ["--paper", "--paper-2", "--paper-3", "--paper-card", "--rule", "--rule-2"];
var PLAIN_PAPER = 0.985;
var PLAIN_TINT = 0.55;
var PASTEL_L = 0.8;
var PASTEL_PULL = 0.75;
var PASTEL_C_SCALE = 0.75;
var PASTEL_C_MIN = 0.065;
var PASTEL_C_MAX = 0.13;
var PASTEL_DYE = 2.6;
var PASTEL_PAPER_DROP = 8e-3;
var PASTEL_INK_LIFT = 0.035;
var PASTEL_INK_C_SCALE = 2.8;
var PASTEL_INK_C_MIN = 0.06;
var PASTEL_INK_C_MAX = 0.095;
var BOLD_C = 0.4;
var CUSP_LO = 0.35;
var CUSP_HI = 0.95;
var CUSP_STEPS = 24;
var BOLD_GROUND = 3;
var BOLD_STEP = 0.02;
var BOLD_SECOND_L = 0.8;
var BOLD_DEEP_L = 0.475;
var COMPLEMENT_TURN = 25;
var BOLD_SHEET = {
  "--ink": { L: 0.135, C: 0.012 },
  "--ink-2": { L: 0.31, C: 0.018 },
  "--ink-3": { L: 0.48, C: 0.022 },
  "--rule": { L: 0.8, C: 8e-3 },
  "--rule-2": { L: 0.64, C: 0.012 }
};
var pastel = (t) => ({
  L: t.L + (PASTEL_L - t.L) * PASTEL_PULL,
  C: clamp(t.C * PASTEL_C_SCALE, PASTEL_C_MIN, PASTEL_C_MAX)
});
var pastelInk = (t, token) => ({
  L: t.L + (token === "--ink" ? PASTEL_INK_LIFT : 0),
  C: clamp(t.C * PASTEL_INK_C_SCALE, PASTEL_INK_C_MIN, PASTEL_INK_C_MAX)
});
function cuspL(h) {
  let best = CUSP_LO, most = -1;
  for (let i = 0; i <= CUSP_STEPS; i++) {
    const L = CUSP_LO + (CUSP_HI - CUSP_LO) * (i / CUSP_STEPS);
    const c = maxChroma(L, h, BOLD_C);
    if (c > most) {
      most = c;
      best = L;
    }
  }
  return best;
}
var bolden = (t, h) => ({ L: t.L + (cuspL(h) - t.L), C: BOLD_C });
var boldSecond = () => ({ L: BOLD_SECOND_L, C: BOLD_C });
var boldDeep = () => ({ L: BOLD_DEEP_L, C: BOLD_C });
var toward = (h, target, limit) => {
  const d = (target - h + 540) % 360 - 180;
  return h + Math.sign(d) * Math.min(Math.abs(d), limit);
};
function toGround(t, h, paper) {
  let L = t.L;
  while (L > CUSP_LO && contrast(hex(L, t.C, h), paper) < BOLD_GROUND) L -= BOLD_STEP;
  return { L: Math.max(L, CUSP_LO), C: t.C };
}
function counterTurn(h, accentH) {
  if (apart(h, accentH) < MIN_SEP) return null;
  return (toward(h, accentH + 180, COMPLEMENT_TURN) + 360) % 360;
}
var asIs = (t) => t;
var dressFor = (tier) => tier === 0 ? (t) => pastel(t) : tier === 2 ? bolden : asIs;
function temper(traits) {
  const scale = traits?.vivid != null ? clamp(Math.sqrt(traits.vivid / REF_VIVID), VIVID_FLOOR, VIVID_CEIL) : 1;
  const key = traits?.key != null ? clamp((traits.key - REF_KEY) * KEY_GAIN, -KEY_DOWN, KEY_UP) : 0;
  const bold = traits?.tier === 2, soft = traits?.tier === 0;
  const shift = bold ? PLAIN_PAPER - SHEET["--paper"].L : key - (soft ? PASTEL_PAPER_DROP : 0);
  const paperDye = bold ? scale * PLAIN_TINT : soft ? scale * PASTEL_DYE : scale;
  const inkDye = bold ? scale * PLAIN_TINT : scale;
  const sheet = {}, pigment = {};
  for (const [key2, { L, C }] of Object.entries(SHEET)) {
    const paper = PAPERS.includes(key2);
    sheet[key2] = bold && BOLD_SHEET[key2] ? { ...BOLD_SHEET[key2] } : soft && !paper ? pastelInk({ L, C: C * scale }, key2) : { L: paper ? clamp(L + shift, 0, 1) : L, C: C * (paper ? paperDye : inkDye) };
  }
  for (const [key2, { L, C }] of Object.entries(PIGMENT)) pigment[key2] = { L, C: C * scale };
  return { sheet, pigment, leafy: { L: LEAFY.L, C: LEAFY.C * scale } };
}
var FLOOR = {
  "--ink": 7,
  "--ink-2": 4.5,
  "--ink-3": 2.2
};
var ACCENT_FLOOR = 4.5;
function paletteFor(hues, traits = null) {
  if (!hues.length) return null;
  return build(rolesFor(hues), traits);
}
function build(roles, traits) {
  const { sheet, pigment, leafy } = temper(traits);
  const dress = dressFor(traits?.tier);
  const vars = {};
  for (const [key, { L, C }] of Object.entries(sheet)) vars[key] = hex(L, C, roles.sheet);
  const bold = traits?.tier === 2;
  const swap = bold && apart(roles.sheet, roles.accent) >= MIN_SEP;
  const accentH = ((swap ? roles.sheet : roles.accent) + 360) % 360;
  const secondH = (swap ? counterTurn(roles.accent, accentH) : roles.leafy) ?? roles.leafy;
  const leafyH = (secondH + 360) % 360;
  const washH = ((swap ? roles.leafy : roles.warm) + 360) % 360;
  const accentTone = swap ? roles.tone?.sheet : roles.tone?.accent;
  const accentInk = dress(wearable(accentTone) || pigment["--accent"], accentH);
  if (bold) {
    const text = toGround(accentInk, accentH, vars["--paper"]);
    vars["--accent-text"] = hex(text.L, text.C, accentH);
  }
  const leafyBase = wearable(roles.tone?.leafy) || leafy;
  const leafyInk = bold ? boldSecond() : dress(leafyBase, leafyH);
  for (const [key, { L, C }] of Object.entries(pigment)) {
    if (key === "--accent-warm") {
      const warm = bold ? boldSecond() : dress({ L, C }, washH);
      vars[key] = hex(warm.L, warm.C, washH);
      continue;
    }
    const ink = key === "--accent-deep" ? deepen(accentInk) : accentInk;
    vars[key] = hex(ink.L, ink.C, accentH);
  }
  const crowded = !bold && apart(roles.accent, roles.leafy) < ANALOGOUS;
  vars["--leafy"] = hex(crowded ? leafyInk.L - LEAFY_DROP : leafyInk.L, leafyInk.C, leafyH);
  return repair(vars, roles, sheet, accentInk, traits?.tier);
}
function repair(vars, roles, sheet, accentInk, tier) {
  const paper = vars["--paper"];
  for (const [key, floor] of Object.entries(FLOOR)) {
    const { C: C2 } = sheet[key];
    let { L: L2 } = sheet[key];
    for (let i = 0; i < 40 && contrast(vars[key], paper) < floor; i++) {
      L2 = Math.max(0, L2 - 0.02);
      vars[key] = hex(L2, C2, roles.sheet);
      if (L2 === 0) break;
    }
  }
  const light = mixHex(paper, "#ffffff", 0.55);
  if (tier === 0 || tier === 2) {
    vars["--accent-fg"] = contrast(vars["--accent"], vars["--ink"]) >= contrast(vars["--accent"], light) ? vars["--ink"] : light;
    return alias(vars);
  }
  const { C } = accentInk;
  let { L } = accentInk;
  for (let i = 0; i < 40 && contrast(vars["--accent"], light) < ACCENT_FLOOR; i++) {
    L = Math.max(0, L - 0.02);
    vars["--accent"] = hex(L, C, roles.accent);
    if (L === 0) break;
  }
  vars["--accent-fg"] = light;
  if (contrast(vars["--accent"], light) < ACCENT_FLOOR) {
    vars["--accent"] = hex(accentInk.L, accentInk.C, roles.accent);
    vars["--accent-fg"] = vars["--ink"];
  }
  return alias(vars);
}
function alias(vars) {
  vars["--accent-text"] ||= vars["--accent"];
  return vars;
}
function paletteFromAccent(picked, { tier = 1 } = {}) {
  if (!/^#[0-9a-f]{6}$/i.test(picked)) return null;
  const chosen = picked.toLowerCase();
  const { C, h } = oklch(...parseHex(chosen));
  if (C < NEUTRAL_C) return null;
  const vars = build(
    { sheet: h, accent: h, leafy: (h + LEAFY_SOLO_TURN) % 360, warm: warmer(h) },
    { tier }
  );
  return wearPick(vars, chosen);
}
function wearPick(vars, chosen) {
  vars["--accent"] = chosen;
  vars["--accent-text"] = chosen;
  const light = mixHex(vars["--paper"], "#ffffff", 0.55);
  vars["--accent-fg"] = contrast(chosen, light) >= contrast(chosen, vars["--ink"]) ? light : vars["--ink"];
  return vars;
}
function neutralPalette(picked, { tier = 1 } = {}) {
  if (!/^#[0-9a-f]{6}$/i.test(picked)) return null;
  const chosen = picked.toLowerCase();
  const vars = build({ sheet: 0, accent: 0, leafy: 0, warm: 0 }, { tier });
  for (const [key, value] of Object.entries(vars)) vars[key] = hex(oklch(...parseHex(value)).L, 0, 0);
  return wearPick(vars, chosen);
}
var DARK_PAPER = [0.245, 0.215, 0.175];
var DARK_DEPTH = 0.6;
var DARK_DEPTH_MAX = 0.03;
var DARK_SHEET_DYE = 2.2;
var DARK_SHEET_C = [0.024, 0.016, 0.012];
var MUD_H = 90;
var MUD_WIDTH = 25;
var DARK_UNMUD = 36;
var DARK_NEAR_L = 0.71;
var DARK_NEAR_SPAN = 16;
var unmud = (h) => h - DARK_UNMUD * Math.max(0, 1 - Math.abs((h - MUD_H + 540) % 360 - 180) / MUD_WIDTH);
var DARK_INK = 0.93;
var DARK_CARD_LIFT = 0.045;
var DARK_SPREAD = 0.7;
var DARK_PRINT_C = [0.06, 0.04, 0.025];
var DARK_ACCENT_GROUND = 4.5;
var DARK_VOICE_GROUND = 3.6;
var DARK_DEEP_SHARE = 0.7;
var DARK_REACH = 0.72;
var DARK_VOICE_REACH = 0.64;
var DARK_DEEP_ROOF = 0.88;
var DARK_LINE = 0.42;
var RAMP = ["--paper-2", "--paper-3", "--rule", "--rule-2", "--ink", "--ink-2", "--ink-3"];
function lift(t, h, paper, ground, reach = DARK_REACH, near = 0) {
  const share = clamp(t.C / Math.max(maxChroma(t.L, h, BOLD_C), 1e-4), 0, 1);
  const at = (L2) => share * maxChroma(L2, h, BOLD_C);
  let L = t.L;
  while (L < CUSP_HI && contrast(hex(L, at(L), h), paper) < ground) L += BOLD_STEP;
  L = Math.min(Math.max(L, Math.min(cuspL(h), reach)), CUSP_HI);
  if (near > 0) {
    L = Math.max(L, L + (DARK_NEAR_L - L) * near);
    const wall = maxChroma(L, h, BOLD_C);
    return { L, C: at(L) + (wall - at(L)) * near };
  }
  return { L, C: at(L) };
}
function darkSheet(vars, tier = 1) {
  const read = (key) => /^#[0-9a-f]{6}$/i.test(vars[key] || "") ? oklch(...parseHex(vars[key])) : null;
  const paper = read("--paper"), ink = read("--ink");
  const sheetH = unmud(paper?.h ?? ink?.h ?? 0);
  const fromP = paper?.L ?? SHEET["--paper"].L, fromI = ink?.L ?? SHEET["--ink"].L;
  const depth = tier === 1 ? clamp((fromI - SHEET["--ink"].L) * DARK_DEPTH, -DARK_DEPTH_MAX, DARK_DEPTH_MAX) : 0;
  const P = (DARK_PAPER[tier] ?? DARK_PAPER[1]) + depth;
  const printC = DARK_PRINT_C[tier] ?? DARK_PRINT_C[1];
  const sheetC = Math.min((paper?.C ?? 0) * DARK_SHEET_DYE, DARK_SHEET_C[tier] ?? DARK_SHEET_C[1]);
  const ground = hex(P, sheetC, sheetH);
  const out = {};
  if (paper) out["--paper"] = ground;
  if (read("--paper-card")) out["--paper-card"] = hex(P + DARK_CARD_LIFT, sheetC, sheetH);
  const floors = FLOOR;
  for (const key of RAMP) {
    const t = read(key);
    if (!t) continue;
    const at = clamp((fromP - t.L) / Math.max(fromP - fromI, 0.1), 0, key === "--rule-2" ? DARK_LINE : 1);
    let L = P + at ** DARK_SPREAD * (DARK_INK - P);
    const C = at < 0.5 ? Math.min(t.C * DARK_SHEET_DYE, DARK_SHEET_C[tier] ?? DARK_SHEET_C[1]) : Math.min(t.C, printC);
    const h = at < 0.5 ? unmud(t.h) : t.h;
    const floor = floors[key];
    while (floor && L < 1 && contrast(hex(L, C, h), ground) < floor) L += 0.02;
    if (paper && (key === "--rule" || key === "--rule-2")) {
      const was = contrast(vars[key], vars["--paper"]);
      while (L > P && contrast(hex(L, C, h), ground) > was) L -= 0.01;
    }
    out[key] = hex(Math.min(L, 1), C, h);
  }
  const accent = read("--accent");
  if (accent) {
    const lost = paper ? apart(paper.h, accent.h) - apart(sheetH, accent.h) : 0;
    const accentH = accent.h;
    const a = lift(accent, accentH, ground, DARK_ACCENT_GROUND, DARK_REACH, clamp(lost / DARK_NEAR_SPAN, 0, 1));
    out["--accent"] = hex(a.L, a.C, accentH);
    if (vars["--accent-text"]) out["--accent-text"] = out["--accent"];
    const deep = read("--accent-deep");
    if (deep) {
      const step = (accent.L - deep.L) * DARK_DEEP_SHARE;
      const L = a.L + step <= DARK_DEEP_ROOF ? a.L + step : a.L - step;
      out["--accent-deep"] = hex(L, a.C * (accent.C ? deep.C / accent.C : 1), deep.h);
    }
    const under = hex(Math.max(P - 0.06, 0.1), sheetC, sheetH);
    const over = hex(0.985, sheetC / 2, sheetH);
    if (vars["--accent-fg"]) {
      out["--accent-fg"] = contrast(out["--accent"], under) >= contrast(out["--accent"], over) ? under : over;
    }
  }
  for (const key of ["--accent-warm", "--leafy"]) {
    const t = read(key);
    if (!t) continue;
    const v = lift(t, t.h, ground, DARK_VOICE_GROUND, DARK_VOICE_REACH);
    out[key] = hex(v.L, v.C, t.h);
  }
  return out;
}
function midHue(a, b) {
  const d = (b - a + 540) % 360 - 180;
  return (a + d / 2 + 360) % 360;
}
function warmer(h) {
  return toward(h, WARM_ANCHOR, WARM_TURN);
}
function extractPalette(chunks, { tier = 1 } = {}) {
  const board = readBoard(chunks);
  const hues = peaksOf(board);
  if (!hues.length) return null;
  return paletteFor(hues, { vivid: board.vivid, key: board.key, tier });
}
function dominantColors(chunk, n = 5) {
  const peaks = peaksOf(readBoard([chunk]));
  const out = [];
  for (const p of peaks) {
    if (out.length >= n) break;
    if (!p.tone) continue;
    out.push(hex(p.tone.L, p.tone.C, p.h));
  }
  return out;
}
var MAX_SOURCES = 24;
var ALL_SOURCES_MAX = 120;
var SAMPLE = 48;
async function samplePixels(urls, limit = MAX_SOURCES) {
  const ctx = sampler();
  if (!ctx) return [];
  const asked = limit || MAX_SOURCES;
  const n = Math.max(1, Math.min(asked, ALL_SOURCES_MAX));
  const out = [];
  for (const url of urls.slice(0, n)) {
    try {
      const src = await frameFor(url);
      ctx.clearRect(0, 0, SAMPLE, SAMPLE);
      ctx.drawImage(src, 0, 0, SAMPLE, SAMPLE);
      out.push(ctx.getImageData(0, 0, SAMPLE, SAMPLE).data);
      if ("close" in src) src.close();
    } catch {
    }
  }
  return out;
}
function sampler() {
  try {
    if (typeof OffscreenCanvas === "function") {
      const ctx = new OffscreenCanvas(SAMPLE, SAMPLE).getContext("2d", { willReadFrequently: true });
      if (ctx) return ctx;
    }
  } catch {
  }
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SAMPLE;
  return canvas.getContext("2d", { willReadFrequently: true });
}
async function frameFor(url) {
  try {
    return await createImageBitmap(await (await fetch(url)).blob());
  } catch {
  }
  const img = new Image();
  img.src = url;
  await img.decode();
  return img;
}
export {
  ALL_SOURCES_MAX,
  MAX_SOURCES,
  NEUTRAL_C,
  PALETTE_TOKENS,
  PASTEL_DYE,
  PASTEL_PAPER_DROP,
  boldDeep,
  boldSecond,
  bolden,
  contrast,
  counterTurn,
  cuspL,
  darkSheet,
  dominantColors,
  extractPalette,
  hex,
  huesOf,
  neutralPalette,
  oklch,
  paletteFor,
  paletteFromAccent,
  pastel,
  pastelInk,
  samplePixels,
  toGround
};
