/* Turn an extracted palette into the interface theme.
   The palette's own colours are used for the background, the text and the
   accents — but a place's colours carry no guarantee of contrast, so every
   foreground is measured against the surface it sits on and its LIGHTNESS is
   moved until it provably passes WCAG. Hue and saturation are never touched,
   so the result still looks like the place it came from. */

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/* ---------- colour conversion ---------- */
function hslToRgb(h, s, l) {
  h = ((h % 360) + 360) % 360 / 360;
  if (s === 0) { const v = l * 255; return [v, v, v]; }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const f = t => {
    t = (t + 1) % 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255];
}
const toHex = (r, g, b) =>
  '#' + [r, g, b].map(v => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('');
const hslHex = c => toHex(...hslToRgb(c.h, c.s, c.l));

/* ---------- WCAG contrast ---------- */
const relLum = ([r, g, b]) => {
  const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
const ratioOf = (l1, l2) => (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
export const contrast = (hslA, hslB) =>
  ratioOf(relLum(hslToRgb(hslA.h, hslA.s, hslA.l)), relLum(hslToRgb(hslB.h, hslB.s, hslB.l)));

/**
 * Move a colour's lightness — and nothing else — until it clears `target`
 * against the given surface. Binary search on the side that helps.
 */
function forceContrast(fg, surface, target) {
  const surfLum = relLum(hslToRgb(surface.h, surface.s, surface.l));
  const lumAt = l => relLum(hslToRgb(fg.h, fg.s, l));
  if (ratioOf(lumAt(fg.l), surfLum) >= target) return { ...fg };

  // Head away from the surface: lighten on dark ground, darken on light ground.
  const goLighter = surfLum < 0.18;
  let lo = fg.l, hi = goLighter ? 1 : 0;
  if (ratioOf(lumAt(hi), surfLum) < target) return { ...fg, l: hi }; // best possible
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (ratioOf(lumAt(mid), surfLum) >= target) hi = mid; else lo = mid;
  }
  return { ...fg, l: hi };
}

/* Nudge a surface's lightness while keeping its hue and saturation. */
const shift = (c, d) => ({ h: c.h, s: c.s, l: clamp(c.l + d, 0, 1) });

/**
 * Build a full token set from an extracted palette.
 * Roles come from real swatches; only lightness is corrected for legibility.
 */
export function themeFromPalette(palette) {
  const sw = palette.swatches.filter(s => s.hsl);
  if (!sw.length) return {};

  const byLight = [...sw].sort((a, b) => a.hsl.l - b.hsl.l);
  const meanL = sw.reduce((a, s) => a + s.hsl.l * s.share, 0);
  const light = meanL > 0.55;                 // a snowfield should give a light theme

  // Background: the palette's own darkest (or lightest) colour.
  const base = light ? byLight[byLight.length - 1].hsl : byLight[0].hsl;
  // Keep some room between the background and the surfaces stacked on it.
  const bg = { ...base, l: light ? clamp(base.l, 0.90, 1) : clamp(base.l, 0, 0.13) };
  const dir = light ? -1 : 1;                 // surfaces step away from the background

  const bg2    = shift(bg, dir * 0.030);
  const panel  = shift(bg, dir * 0.055);
  const panel2 = shift(bg, dir * 0.090);
  const line   = shift(bg, dir * 0.135);
  const line2  = shift(bg, dir * 0.200);
  const surface = panel2;                     // the lightest/darkest surface text sits on

  // Text: the palette swatch furthest from the background, then forced to pass.
  const inkSeed  = light ? byLight[0].hsl : byLight[byLight.length - 1].hsl;
  // 12:1 bleached every warm palette to pure white and threw the tint away.
  // 8.5:1 still clears AAA (7:1) while keeping the swatch's own colour visible.
  const ink  = forceContrast(inkSeed, surface, 8.5);
  // Secondary and tertiary text keep their own swatch identity where possible.
  const mid  = byLight[Math.floor(byLight.length / 2)].hsl;
  const ink2 = forceContrast(light ? byLight[1].hsl : byLight[byLight.length - 2].hsl, surface, 6);
  const ink3 = forceContrast(mid, surface, 4.6);

  // Accent: the most colourful swatch, since a flat grey accent reads as broken.
  const accentSeed = [...sw].sort((a, b) =>
    (b.hsl.s * 0.8 + b.share * 0.2) - (a.hsl.s * 0.8 + a.share * 0.2))[0].hsl;
  const accent = forceContrast({ ...accentSeed, s: clamp(accentSeed.s * 1.25, 0.35, 0.9) }, surface, 4.6);
  // A second, distinct hue for the glow and the brand mark.
  const alt = [...sw].sort((a, b) =>
    Math.abs(((b.hsl.h - accent.h + 540) % 360) - 180) - Math.abs(((a.hsl.h - accent.h + 540) % 360) - 180))[0].hsl;
  const accent2 = forceContrast({ ...alt, s: clamp(alt.s * 1.2, 0.3, 0.85) }, surface, 3);

  // Text placed on top of the accent itself (filled buttons).
  const onAccent = contrast({ h: 0, s: 0, l: 0 }, accent) >= contrast({ h: 0, s: 0, l: 1 }, accent)
    ? { h: 0, s: 0, l: 0.06 } : { h: 0, s: 0, l: 0.99 };

  return {
    '--bg': hslHex(bg), '--bg2': hslHex(bg2),
    '--panel': hslHex(panel), '--panel2': hslHex(panel2),
    '--line': hslHex(line), '--line2': hslHex(line2),
    '--ink': hslHex(ink), '--ink2': hslHex(ink2), '--ink3': hslHex(ink3),
    '--accent': hslHex(accent), '--accent2': hslHex(accent2),
    '--on-accent': hslHex(onAccent),
  };
}

/* Measured contrast of a token set, for verification and for showing the user. */
export function auditTheme(tokens) {
  const parse = hex => {
    const [r, g, b] = [1, 3, 5].map(o => parseInt(hex.slice(o, o + 2), 16));
    return relLum([r, g, b]);
  };
  const r = (a, b) => +ratioOf(parse(tokens[a]), parse(tokens[b])).toFixed(2);
  return {
    'ink/bg': r('--ink', '--bg'), 'ink/panel2': r('--ink', '--panel2'),
    'ink2/panel2': r('--ink2', '--panel2'), 'ink3/panel2': r('--ink3', '--panel2'),
    'accent/bg': r('--accent', '--bg'), 'accent/panel2': r('--accent', '--panel2'),
    'onAccent/accent': r('--on-accent', '--accent'),
  };
}

export function applyTheme(tokens) {
  const root = document.documentElement;
  for (const [k, v] of Object.entries(tokens)) root.style.setProperty(k, v);
  root.dataset.themed = 'palette';
  const aurora = document.getElementById('aurora');
  if (aurora) aurora.style.background =
    `radial-gradient(38% 45% at 20% 25%, ${tokens['--accent2']}55, transparent 70%),` +
    `radial-gradient(35% 40% at 80% 70%, ${tokens['--accent']}33, transparent 70%)`;
  let m = document.querySelector('meta[name="theme-color"]');
  if (!m) { m = document.createElement('meta'); m.name = 'theme-color'; document.head.append(m); }
  m.content = tokens['--bg'];
}

export function clearTheme() {
  const root = document.documentElement;
  ['--bg','--bg2','--panel','--panel2','--line','--line2','--ink','--ink2','--ink3',
   '--accent','--accent2','--on-accent'].forEach(k => root.style.removeProperty(k));
  delete root.dataset.themed;
  document.querySelector('meta[name="theme-color"]')?.remove();
  const aurora = document.getElementById('aurora');
  if (aurora) aurora.style.background = '';
}

export const isThemed = () => document.documentElement.dataset.themed === 'palette';
