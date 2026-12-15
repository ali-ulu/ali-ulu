// Draws every profile card twice (light + dark) into profile/cards/ and writes README.md + profile/preview.html.
// Cards are plain SVGs: GitHub loads them as <img>, so animation is CSS keyframes only (no JS, no outside files).
import fs from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import subsetFont from 'subset-font';
import * as SI from 'simple-icons';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const P = (...a) => path.join(ROOT, ...a);
const FONT_DIR = P('node_modules/@fontsource/jetbrains-mono/files');
const FONTS = { 400: readFileSync(path.join(FONT_DIR, 'jetbrains-mono-latin-400-normal.woff')), 700: readFileSync(path.join(FONT_DIR, 'jetbrains-mono-latin-700-normal.woff')) };
const SI_MAP = new Map(Object.values(SI).filter(v => v && v.slug && v.path).map(v => [v.slug, v]));

export const THEMES = {
  light: { name: 'light', bg: '#FBF3EC', border: '#EAD3CC', text: '#1E0B0C', sub: '#7A5E5A', sq: ['#F1E2DD', '#F7C6BF', '#F08A80', '#E1141A', '#9A0B10'] },
  dark: { name: 'dark', bg: '#140A0B', border: '#2E1A1C', text: '#FBF3EC', sub: '#A98F8B', sq: ['#24100F', '#5A0D12', '#9A1218', '#E1141A', '#FF5A5E'] },
};

// ---------- small helpers ----------
const r1 = n => +n.toFixed(1);
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const hex2rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const rgb2hex = c => '#' + c.map(v => Math.round(v).toString(16).padStart(2, '0')).join('');
function lerpHex(a, b, t) { const A = hex2rgb(a), B = hex2rgb(b); return rgb2hex(A.map((v, i) => v + (B[i] - v) * t)); }
export function shades7(th) {
  const ramp = th.sq.slice(1); // 4 non-empty colours -> 7 steps
  return Array.from({ length: 7 }, (_, i) => { const p = (i / 6) * 3, k = Math.min(2, Math.floor(p)); return lerpHex(ramp[k], ramp[k + 1], p - k); });
}
function rng(seed) { let a = seed >>> 0; return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const fmtDate = d => new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const fmtShort = d => new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const num = n => Math.round(n).toLocaleString('en-US');
const cut = (s, max) => (s.length > max ? s.slice(0, max - 1) + '…' : s);
export function wrap(s, max, lines = 2) {
  const out = []; let cur = '';
  for (const w of s.split(/\s+/)) {
    if ((cur ? cur + ' ' : '') .length + w.length <= max) cur = cur ? cur + ' ' + w : w;
    else { if (cur) out.push(cur); cur = w; }
  }
  if (cur) out.push(cur);
  if (out.length > lines) { out.length = lines; const l = out[lines - 1]; out[lines - 1] = l.length > max - 1 ? l.slice(0, max - 1) + '…' : l + '…'; }
  return out;
}

// ---------- pure logic (exported for selftest) ----------
export function blocksFor(v) { return v <= 0 ? 0 : Math.min(12, Math.max(1, Math.ceil((12 * Math.log10(v + 1)) / 5))); }

export function streaks(days) { // days: [{date,count}] ascending
  let best = { len: 0, from: 0, to: -1 }, run = 0, start = 0;
  days.forEach((d, i) => {
    if (d.count > 0) { if (run === 0) start = i; run++; if (run > best.len) best = { len: run, from: start, to: i }; } else run = 0;
  });
  let end = days.length - 1;
  if (end >= 0 && days[end].count === 0) end--; // today may not have a contribution yet
  let cur = 0; while (end - cur >= 0 && days[end - cur].count > 0) cur++;
  return { longest: best, current: { len: cur, from: end - cur + 1, to: end } };
}

export function shares(languages) { // -> [{name,pct}] summing to exactly 100 (largest remainder), top 4 + Other
  const total = languages.reduce((a, l) => a + l.size, 0);
  if (!total) return [];
  const top = languages.slice(0, 4).map(l => ({ name: l.name, size: l.size }));
  const rest = languages.slice(4).reduce((a, l) => a + l.size, 0);
  if (rest > 0) top.push({ name: 'Other', size: rest });
  const raw = top.map(l => (l.size / total) * 100);
  const pct = raw.map(Math.floor);
  let left = 100 - pct.reduce((a, b) => a + b, 0);
  raw.map((v, i) => [v - Math.floor(v), i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (left > 0) { pct[i]++; left--; } });
  return top.map((l, i) => ({ name: l.name, pct: pct[i] })).filter(l => l.pct > 0);
}

const G = {
  A: '.###./#...#/#...#/#####/#...#/#...#/#...#', B: '####./#...#/#...#/####./#...#/#...#/####.', C: '.####/#..../#..../#..../#..../#..../.####',
  D: '####./#...#/#...#/#...#/#...#/#...#/####.', E: '#####/#..../#..../####./#..../#..../#####', F: '#####/#..../#..../####./#..../#..../#....',
  G: '.####/#..../#..../#..##/#...#/#...#/.###.', H: '#...#/#...#/#...#/#####/#...#/#...#/#...#', I: '#####/..#../..#../..#../..#../..#../#####',
  J: '..###/...#./...#./...#./...#./#..#./.##..', K: '#...#/#..#./#.#../##.../#.#../#..#./#...#', L: '#..../#..../#..../#..../#..../#..../#####',
  M: '#...#/##.##/#.#.#/#.#.#/#...#/#...#/#...#', N: '#...#/##..#/##..#/#.#.#/#..##/#..##/#...#', O: '.###./#...#/#...#/#...#/#...#/#...#/.###.',
  P: '####./#...#/#...#/####./#..../#..../#....', Q: '.###./#...#/#...#/#...#/#.#.#/#..#./.##.#', R: '####./#...#/#...#/####./#.#../#..#./#...#',
  S: '.####/#..../#..../.###./....#/....#/####.', T: '#####/..#../..#../..#../..#../..#../..#..', U: '#...#/#...#/#...#/#...#/#...#/#...#/.###.',
  V: '#...#/#...#/#...#/#...#/#...#/.#.#./..#..', W: '#...#/#...#/#...#/#.#.#/#.#.#/##.##/#...#', X: '#...#/#...#/.#.#./..#../.#.#./#...#/#...#',
  Y: '#...#/#...#/.#.#./..#../..#../..#../..#..', Z: '#####/....#/...#./..#../.#.../#..../#####',
  0: '.###./#...#/#..##/#.#.#/##..#/#...#/.###.', 1: '..#../.##../..#../..#../..#../..#../.###.', 2: '.###./#...#/....#/...#./..#../.#.../#####',
  3: '####./....#/....#/.###./....#/....#/####.', 4: '...#./..##./.#.#./#..#./#####/...#./...#.', 5: '#####/#..../####./....#/....#/#...#/.###.',
  6: '..##./.#.../#..../####./#...#/#...#/.###.', 7: '#####/....#/...#./..#../.#.../.#.../.#...', 8: '.###./#...#/#...#/.###./#...#/#...#/.###.',
  9: '.###./#...#/#...#/.####/....#/...#./.##..', '-': '...../...../...../#####/...../...../.....', '.': '...../...../...../...../...../..##./..##.',
  _: '...../...../...../...../...../...../#####',
};
export function nameBitmap(name) { // -> {cols, cells:[[col,row]]}
  const cells = []; let x = 0;
  for (const ch of name.toUpperCase().slice(0, 8)) {
    if (ch === ' ') { x += 4; continue; }
    const g = (G[ch] || '...../...../...../...../...../...../.....').split('/');
    g.forEach((row, ry) => [...row].forEach((v, rx) => { if (v === '#') cells.push([x + rx, ry]); }));
    x += 6;
  }
  return { cols: Math.max(1, x - 1), cells };
}

export function levelOf(count, max) { if (!count) return 0; const q = count / max; return q <= 0.25 ? 1 : q <= 0.5 ? 2 : q <= 0.75 ? 3 : 4; }

export function sampleData() {
  const rand = rng(20260101);
  const today = new Date(); today.setUTCHours(0, 0, 0, 0);
  const start = new Date(today); start.setUTCDate(start.getUTCDate() - 364); start.setUTCDate(start.getUTCDate() - start.getUTCDay());
  const weeks = []; let total = 0, week = [];
  for (let d = new Date(start), i = 0; d <= today; d.setUTCDate(d.getUTCDate() + 1), i++) {
    const wd = d.getUTCDay();
    let count = rand() < (wd === 0 || wd === 6 ? 0.3 : 0.65) ? Math.floor(rand() ** 2 * 14) + 1 : 0;
    if (i >= 150 && i < 173) count = Math.max(count, 1 + Math.floor(rand() * 8)); // a visible sample streak
    total += count; week.push({ date: d.toISOString().slice(0, 10), count });
    if (wd === 6) { weeks.push(week); week = []; }
  }
  if (week.length) weeks.push(week);
  return {
    login: 'sample', sample: true,
    calendar: { total, weeks },
    stats: { commits: 1240, prs: 86, issues: 41, stars: 212, repos: 34, followers: 57 },
    languages: [{ name: 'TypeScript', size: 520 }, { name: 'JavaScript', size: 230 }, { name: 'Python', size: 140 }, { name: 'CSS', size: 70 }, { name: 'HTML', size: 40 }],
  };
}

// ---------- icons ----------
const LINE = {
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>',
  linkedin: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M8 10v7M8 7v.01M12 17v-7M12 13c0-2 1.5-3 3-3s2.5 1 2.5 3v4"/>',
  amazon: '<path d="M3 8l9-5 9 5v8l-9 5-9-5z"/><path d="M3 8l9 5 9-5M12 13v8"/>',
  code: '<path d="M8 8l-5 4 5 4M16 8l5 4-5 4M14 5l-4 14"/>',
};
function icon(key, x, y, size, color) {
  const s = size / 24, si = SI_MAP.get(key);
  if (si) return `<path transform="translate(${r1(x)} ${r1(y)}) scale(${s})" fill="${color}" d="${si.path}"/>`;
  return `<g transform="translate(${r1(x)} ${r1(y)}) scale(${s})" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${LINE[key] || LINE.code}</g>`;
}

// ---------- the card canvas ----------
class Card {
  constructor(id, w, h, th, { T = 12, alt = '', sample = false, grow = 20 } = {}) {
    Object.assign(this, { id, w, h, th, T, alt, sample, grow, out: [], chars: new Set() });
    this.rect(0.5, 0.5, w - 1, h - 1, { rx: 10, fill: th.bg, stroke: th.border });
    if (sample) this.text(w - 20, 30, 'Sample data', { size: 13, anchor: 'end', fill: th.sub });
  }
  rect(x, y, w, h, o = {}) {
    const a = [];
    if (o.cls) a.push(`class="${o.cls}"`);
    if (o.delay != null) a.push(`style="animation-delay:${o.delay.toFixed(2)}s"`);
    a.push(`x="${r1(x)}" y="${r1(y)}" width="${r1(w)}" height="${r1(h)}"`);
    if (o.rx) a.push(`rx="${o.rx}"`);
    if (o.fill) a.push(`fill="${o.fill}"`);
    if (o.stroke) a.push(`stroke="${o.stroke}"`);
    if (o.sw) a.push(`stroke-width="${o.sw}"`);
    if (o.op != null) a.push(`opacity="${o.op}"`);
    this.out.push(`<rect ${a.join(' ')}/>`);
  }
  text(x, y, s, o = {}) {
    s = String(s); for (const ch of s) this.chars.add(ch);
    const a = [];
    if (o.cls) a.push(`class="${o.cls}"`);
    if (o.delay != null) a.push(`style="animation-delay:${o.delay.toFixed(2)}s"`);
    a.push(`x="${r1(x)}" y="${r1(y)}" font-size="${o.size || 18}"`);
    if (o.weight) a.push(`font-weight="${o.weight}"`);
    a.push(`fill="${o.fill || this.th.text}"`);
    if (o.anchor) a.push(`text-anchor="${o.anchor}"`);
    this.out.push(`<text ${a.join(' ')}>${esc(s)}</text>`);
  }
  raw(s) { this.out.push(s); }
  g(cls, delay, inner) { this.out.push(`<g class="${cls}" style="animation-delay:${delay.toFixed(2)}s">${inner}</g>`); }
  css(fonts) {
    const { th, T } = this, s7 = shades7(th);
    return `
@font-face{font-family:JB;font-weight:400;src:url(data:font/woff2;base64,${fonts[0]}) format("woff2")}
@font-face{font-family:JB;font-weight:700;src:url(data:font/woff2;base64,${fonts[1]}) format("woff2")}
text{font-family:JB,ui-monospace,Menlo,Consolas,monospace;font-feature-settings:"liga" 0,"calt" 0}
${th.sq.map((c, i) => `.c${i}{fill:${c}}`).join('')}${s7.map((c, i) => `.s${i}{fill:${c}}`).join('')}
.p,.dr,.fl,.fd,.ln,.ty{transform-box:fill-box;transform-origin:center;animation-duration:${T}s;animation-iteration-count:infinite;animation-fill-mode:backwards}
.p{animation-name:pop;animation-timing-function:cubic-bezier(.2,.8,.2,1)}
.dr{animation-name:dr;animation-timing-function:cubic-bezier(.3,1.4,.5,1)}
.fl{animation-name:fl;animation-timing-function:ease-out}
.fd{animation-name:fd;animation-timing-function:ease-out}
.ty{animation-name:ty;animation-timing-function:linear}
.ln{transform-origin:50% 0;animation-name:ln;animation-timing-function:linear}
.gl{opacity:0;animation:gl ${T}s linear infinite backwards}
@keyframes pop{0%{opacity:0;transform:scale(.2)}3%{opacity:1;transform:scale(1.15)}5%{opacity:1;transform:scale(1)}90%{opacity:1;transform:scale(1)}95%,100%{opacity:0;transform:scale(.2)}}
@keyframes dr{0%{opacity:0;transform:translateY(-70px)}4%{opacity:1;transform:translateY(0)}90%{opacity:1;transform:translateY(0)}95%,100%{opacity:0;transform:translateY(0)}}
@keyframes fl{0%{opacity:0;transform:scaleX(0)}4%{opacity:1;transform:scaleX(1)}90%{opacity:1;transform:scaleX(1)}95%,100%{opacity:0;transform:scaleX(0)}}
@keyframes fd{0%{opacity:0;transform:translateX(-14px)}3%{opacity:1;transform:translateX(0)}90%{opacity:1;transform:translateX(0)}95%,100%{opacity:0;transform:translateX(0)}}
@keyframes ty{0%{opacity:0}.5%{opacity:1}90%{opacity:1}95%,100%{opacity:0}}
@keyframes ln{0%{transform:scaleY(0);opacity:1}${this.grow}%{transform:scaleY(1);opacity:1}90%{transform:scaleY(1);opacity:1}95%,100%{transform:scaleY(1);opacity:0}}
@keyframes gl{0%,34%{opacity:0}42%{opacity:.38}54%,100%{opacity:0}}
@media (prefers-reduced-motion:reduce){*{animation:none!important}}`;
  }
  async svg() {
    const text = [...this.chars].join('') || ' ';
    const fonts = await Promise.all([400, 700].map(async w => (await subsetFont(FONTS[w], text, { targetFormat: 'woff2' })).toString('base64')));
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${this.w} ${this.h}" width="${this.w}" height="${this.h}" role="img" aria-labelledby="t"><title id="t">${esc(this.alt)}</title><style>${this.css(fonts)}</style>${this.out.join('')}</svg>`;
  }
}

// ---------- photo -> 40x40 grid ----------
const N = 72; // face grid size (cells per side)
async function faceGrid(cfg) {
  const file = ['jpg', 'jpeg', 'png', 'webp'].map(e => P('profile', 'photo.' + e)).find(existsSync);
  let src = file;
  if (!file) {
    console.warn('! profile/photo.jpg not found: using a placeholder silhouette. Add your photo and re-run.');
    src = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><rect width="400" height="400" fill="#f4f1ee"/><path d="M60 400c0-95 60-130 140-130s140 35 140 130z" fill="#6b625f"/><rect x="172" y="215" width="56" height="70" rx="20" fill="#8a7f7a"/><ellipse cx="200" cy="165" rx="62" ry="78" fill="#a89c96"/><path d="M135 150c0-60 30-85 68-85s62 28 62 82c-10-30-30-45-62-45s-55 15-68 48z" fill="#2c2524"/><ellipse cx="178" cy="165" rx="7" ry="4" fill="#2c2524"/><ellipse cx="222" cy="165" rx="7" ry="4" fill="#2c2524"/><path d="M185 205q15 10 30 0" stroke="#4a3f3c" stroke-width="5" fill="none" stroke-linecap="round"/></svg>`);
  }
  let img = sharp(src).rotate().flatten({ background: '#ffffff' });
  const crop = cfg.photoCrop; // optional {x,y,size} as fractions of the image
  if (file && crop) {
    const m = await sharp(file).rotate().metadata(); const s = Math.round(crop.size * Math.min(m.width, m.height));
    img = sharp(await img.extract({ left: Math.round(crop.x * m.width), top: Math.round(crop.y * m.height), width: s, height: s }).toBuffer());
  }
  const { data } = await img.resize(N, N, { fit: 'cover', position: file && !crop ? 'attention' : 'centre' }).grayscale().raw().toBuffer({ resolveWithObject: true });
  const lum = Array.from(data);
  const border = []; for (let i = 0; i < N; i++) border.push(lum[i], lum[(N - 1) * N + i], lum[i * N], lum[i * N + N - 1]);
  const bg = border.sort((a, b) => a - b)[border.length >> 1];
  const lo = [...lum].sort((a, b) => a - b)[Math.floor(lum.length * 0.05)];
  const lo0 = [...lum].sort((a, b) => a - b)[Math.floor(lum.length * 0.02)];
  const hi = [...lum].sort((a, b) => a - b)[Math.floor(lum.length * 0.97)];
  // photoDarkBg: dark backdrop, lit subject -> brightness drives intensity (no negative)
  const d = cfg.photoDarkBg ? lum.map(v => clamp((v - lo0) / Math.max(1, hi - lo0), 0, 1) ** 1.8)
    : lum.map(v => clamp((bg - v) / Math.max(1, bg - lo), 0, 1) ** 0.85);
  // plain background = low-contrast pixels connected to the border (flood fill); everything else is the face
  const isBg = new Uint8Array(N * N), q = [];
  const push = (x, y) => { if (x < 0 || y < 0 || x > N - 1 || y > N - 1) return; const i = y * N + x; if (isBg[i] || d[i] >= (cfg.photoDarkBg ? 0.05 : 0.14)) return; isBg[i] = 1; q.push(i); };
  for (let i = 0; i < N; i++) { push(i, 0); push(i, N - 1); push(0, i); push(N - 1, i); }
  while (q.length) { const i = q.pop(), x = i % N, y = (i / N) | 0; push(x + 1, y); push(x - 1, y); push(x, y + 1); push(x, y - 1); }
  return Array.from({ length: N }, (_, y) => Array.from({ length: N }, (_, x) => (isBg[y * N + x] ? null : cfg.photoDarkBg ? 1 - d[y * N + x] : d[y * N + x])));
}

// ---------- cards ----------
function header(cfg, th, face) {
  const c = new Card('header', 1280, 420, th, { T: 13, alt: `${cfg.name}: ${cfg.role}. Photo and name drawn as a grid of contribution squares.` });
  const rand = rng(7);
  const fx = 40, fy = 30, fc = 360 / N;
  const real = P('profile', 'photo-real.jpg');
  if (existsSync(real)) { // real photo instead of the square grid
    const uri = 'data:image/jpeg;base64,' + readFileSync(real).toString('base64');
    c.g('fd', 0.2, `<clipPath id="ph"><rect x="${fx}" y="${fy}" width="360" height="360" rx="10"/></clipPath><image href="${uri}" x="${fx}" y="${fy}" width="360" height="360" clip-path="url(#ph)" preserveAspectRatio="xMidYMid slice"/><rect x="${fx + 0.5}" y="${fy + 0.5}" width="359" height="359" rx="10" fill="none" stroke="${th.border}"/>`);
  } else face.forEach((row, y) => row.forEach((d, x) => {
    if (d === null) return c.rect(fx + x * fc, fy + y * fc, fc - 1, fc - 1, { cls: 'c0', rx: 1 });
    const idx = clamp(Math.round((th.name === 'light' ? d : 1 - d) * 6), 0, 6);
    const r = Math.hypot(x - (N - 1) / 2, y - (N - 1) / 2);
    c.rect(fx + x * fc, fy + y * fc, fc - 1, fc - 1, { cls: `p s${idx}`, rx: 1, delay: (r / (N * 0.68)) * 2.2 + rand() * 0.3 });
  }));
  // name grid
  const nb = nameBitmap(cfg.name), total = Math.max(nb.cols + 4, 40), off = Math.floor((total - nb.cols) / 2);
  const cs = Math.floor(Math.min(20, 780 / total)), gx = 440, gy = 56, rows = 11, sz = cs - 2;
  const lit = new Set(nb.cells.map(([x, y]) => `${x + off},${y + 2}`));
  for (let x = 0; x < total; x++) for (let y = 0; y < rows; y++) {
    if (lit.has(`${x},${y}`)) continue;
    const v = rand(); const lvl = v < 0.55 ? 0 : v < 0.95 ? 1 : 2; // random contribution graph, kept dim so the name reads
    c.rect(gx + x * cs, gy + y * cs, sz, sz, { cls: `p c${lvl}`, rx: 2, delay: (x / total) * 1.2 + rand() * 0.2 });
  }
  for (const k of lit) {
    const [x, y] = k.split(',').map(Number);
    c.rect(gx + x * cs, gy + y * cs, sz, sz, { cls: 'p c4', rx: 2, delay: 1.3 + (x / total) * 2.2 + rand() * 0.1 });
  }
  for (const k of lit) {
    const [x, y] = k.split(',').map(Number);
    c.rect(gx + x * cs, gy + y * cs, sz, sz, { cls: 'gl', rx: 2, fill: '#ffffff', delay: x * 0.06 });
  }
  const gb = gy + rows * cs;
  // GitHub-style legend
  const lx = gx + total * cs - 5 * 14 - 38 - 10;
  c.text(lx, gb + 18, 'Less', { size: 12, fill: th.sub, anchor: 'end' });
  th.sq.forEach((_, i) => c.rect(lx + 8 + i * 14, gb + 7, 11, 11, { cls: `c${i}`, rx: 2 }));
  c.text(lx + 8 + 5 * 14 + 4, gb + 18, 'More', { size: 12, fill: th.sub });
  const lines = wrap(cfg.role, Math.floor(790 / 13.2), 2);
  lines.forEach((l, i) => { [...l].forEach(ch => c.chars.add(ch)); c.g('fd', 3.2 + i * 0.2, `<text x="${gx}" y="${gb + 62 + i * 30}" font-size="22" fill="${th.text}">${esc(l)}</text>`); });
  const ly = gb + 62 + lines.length * 30 + 12;
  c.rect(gx, ly - 12, 12, 12, { cls: 'p c3', rx: 2, delay: 3.6 });
  c.g('fd', 3.6, `<text x="${gx + 24}" y="${ly}" font-size="18" fill="${th.sub}">${esc(cfg.location)}</text>`); [...cfg.location].forEach(ch => c.chars.add(ch));
  return c;
}

const hashOf = s => crypto.createHash('sha1').update(s).digest('hex').slice(0, 7);

function about(cfg, th) {
  const items = cfg.about, n = items.length, rowH = 58, y0 = 140, H = y0 + (n - 1) * rowH + 70;
  const T = 12, step = 0.55, grow = clamp(((n * step + 0.4) / T) * 100, 5, 40);
  const c = new Card('about', 1280, H, th, { T, grow, alt: 'Recent activity as a git log: ' + items.map(i => `${i.message} (${i.date})`).join('; ') });
  [1, 2, 3].forEach((i, k) => c.rect(32 + k * 22, 24, 12, 12, { cls: `c${i}`, rx: 3 }));
  c.text(124, 36, `~/${cfg.username}`, { size: 16, fill: th.sub });
  c.text(32, 88, '$', { size: 21, weight: 700, fill: th.sq[3] }); c.text(54, 88, 'git log --graph --oneline', { size: 21 });
  const nodeX = 64;
  c.rect(nodeX - 1.5, y0, 3, (n - 1) * rowH + 40, { cls: 'ln', fill: th.sq[2] });
  items.forEach((it, i) => {
    const y = y0 + i * rowH, d = 0.4 + i * step, hash = hashOf(it.message);
    c.rect(nodeX - 9, y - 9, 18, 18, { cls: 'p', rx: 4, delay: d, fill: th.sq[3], stroke: i === 0 ? th.text : th.bg, sw: 2 });
    let x = 100, inner = `<text x="${x}" y="${y + 7}" font-size="20" font-weight="700" fill="${th.sq[3]}">${hash}</text>`; [...hash].forEach(ch => c.chars.add(ch));
    x += 8 * 12;
    if (i === 0) {
      const dec = '(HEAD -> main)'; [...dec].forEach(ch => c.chars.add(ch));
      inner += `<rect x="${x - 8}" y="${y - 16}" width="${dec.length * 12 + 16}" height="32" rx="6" fill="${th.sq[1]}"/><text x="${x}" y="${y + 7}" font-size="20" fill="${th.text}">${dec}</text>`;
      x += (dec.length + 1) * 12 + 14;
    }
    const msg = cut(it.message, Math.floor((1240 - 170 - x) / 12)); [...msg].forEach(ch => c.chars.add(ch)); [...it.date].forEach(ch => c.chars.add(ch));
    inner += `<text x="${x}" y="${y + 7}" font-size="20" fill="${th.text}">${esc(msg)}</text><text x="1240" y="${y + 6}" font-size="17" fill="${th.sub}" text-anchor="end">${esc(it.date)}</text>`;
    c.g('fd', d, inner);
  });
  return c;
}

function stack(cfg, th) {
  const items = cfg.stack.slice(0, 16), rows = Math.ceil(items.length / 8), tile = 136, gap = 16, x0 = 40, y0 = 76, H = y0 + rows * (tile + gap) - gap + 36;
  const c = new Card('stack', 1280, H, th, { T: 12, alt: 'Tech stack: ' + items.map(i => i.name).join(', ') });
  c.text(40, 44, '~/stack', { size: 18, fill: th.sub }); c.text(1240, 44, `${items.length} tools`, { size: 14, fill: th.sub, anchor: 'end' });
  items.forEach((it, i) => {
    const tx = x0 + (i % 8) * (tile + gap), ty = y0 + Math.floor(i / 8) * (tile + gap);
    [...it.name].forEach(ch => c.chars.add(ch));
    c.g('fl', 0.2 + i * 0.12, `<rect x="${tx}" y="${ty}" width="${tile}" height="${tile}" rx="8" fill="${th.sq[0]}" stroke="${th.border}"/>${icon(it.icon, tx + (tile - 48) / 2, ty + 24, 48, th.sq[3])}<text x="${tx + tile / 2}" y="${ty + 106}" font-size="16" fill="${th.text}" text-anchor="middle">${esc(cut(it.name, 14))}</text>`);
  });
  return c;
}

function stats(data, th) {
  const s = data.stats, items = [['commits', s.commits], ['PRs', s.prs], ['issues', s.issues], ['stars', s.stars], ['repos', s.repos]];
  const c = new Card('stats', 630, 340, th, { T: 12, sample: !!data.sample, alt: 'GitHub stats: ' + items.map(([l, v]) => `${num(v)} ${l}`).join(', ') + '.' });
  c.text(28, 44, '~/stats', { size: 18, fill: th.sub });
  const colW = 574 / 5, base = 272;
  items.forEach(([label, v], i) => {
    const cx = 28 + colW * (i + 0.5), n = blocksFor(v);
    for (let k = 0; k < n; k++) {
      const lvl = n === 1 ? 4 : 1 + Math.round((k / (n - 1)) * 3);
      c.rect(cx - 27, base - 13 - k * 16, 54, 13, { cls: `dr c${lvl}`, rx: 3, delay: 0.3 + i * 0.25 + k * 0.07 });
    }
    c.text(cx, base - 13 - Math.max(0, n - 1) * 16 - 12, num(v), { size: 20, weight: 700, anchor: 'middle', cls: 'fd', delay: 0.4 + i * 0.25 + n * 0.07 });
    c.text(cx, 304, label, { size: 15, fill: th.sub, anchor: 'middle' });
  });
  return c;
}

function languages(data, th) {
  const sh = shares(data.languages), cols = [th.sq[4], th.sq[3], th.sq[2], th.sq[1], th.border];
  const c = new Card('languages', 630, 340, th, { T: 12, sample: !!data.sample, alt: sh.length ? 'Language share of code: ' + sh.map(l => `${l.name} ${l.pct}%`).join(', ') + '.' : 'No language data yet.' });
  c.text(28, 44, '~/languages', { size: 18, fill: th.sub });
  const seq = []; sh.forEach((l, li) => { for (let k = 0; k < l.pct; k++) seq.push(li); });
  for (let i = 0; i < 100; i++) {
    const li = seq[i], x = 28 + (i % 10) * 26, y = 64 + Math.floor(i / 10) * 26;
    if (li === undefined) c.rect(x, y, 24, 24, { cls: 'c0', rx: 4 });
    else c.rect(x, y, 24, 24, { cls: 'p', rx: 4, fill: li === sh.length - 1 && sh[li].name === 'Other' ? cols[4] : cols[li], delay: 0.2 + i * 0.028 });
  }
  sh.forEach((l, j) => {
    const y = 96 + j * 44, col = l.name === 'Other' ? cols[4] : cols[j];
    c.rect(322, y - 14, 18, 18, { cls: 'p', rx: 4, fill: col, delay: 0.4 + j * 0.15 });
    c.text(352, y, cut(l.name, 12), { size: 18, cls: 'fd', delay: 0.4 + j * 0.15 });
    c.text(602, y, `${l.pct}%`, { size: 18, weight: 700, anchor: 'end', cls: 'fd', delay: 0.5 + j * 0.15 });
  });
  if (!sh.length) c.text(322, 110, 'no code yet', { size: 18, fill: th.sub });
  return c;
}

function streak(data, th) {
  const weeks = data.calendar.weeks, days = weeks.flat(), max = Math.max(1, ...days.map(d => d.count));
  const st = streaks(days);
  const c = new Card('streak', 1280, 330, th, { T: 13, sample: !!data.sample, alt: `${num(data.calendar.total)} contributions in the last year. Current streak ${st.current.len} days, longest streak ${st.longest.len} days.` });
  c.text(40, 44, '~/streak', { size: 18, fill: th.sub });
  const gx = 40, gy = 112, step = 18, pos = new Map();
  let lastMonth = -9, lastX = -99;
  weeks.forEach((w, wi) => {
    w.forEach(d => {
      const row = new Date(d.date + 'T00:00:00Z').getUTCDay(), x = gx + wi * step, y = gy + row * step;
      pos.set(d.date, [x, y]);
      c.rect(x, y, 15, 15, { cls: `p c${levelOf(d.count, max)}`, rx: 3, delay: wi * 0.035 + row * 0.012 });
    });
    const m = new Date(w[0].date + 'T00:00:00Z').getUTCMonth();
    if (m !== lastMonth && gx + wi * step - lastX > 40) { c.text(gx + wi * step, 100, new Date(w[0].date + 'T00:00:00Z').toLocaleString('en-US', { month: 'short', timeZone: 'UTC' }), { size: 12, fill: th.sub }); lastX = gx + wi * step; }
    lastMonth = m;
  });
  if (st.longest.len > 0) {
    const per = Math.min(0.05, 3 / st.longest.len);
    for (let i = st.longest.from; i <= st.longest.to; i++) {
      const [x, y] = pos.get(days[i].date);
      c.rect(x, y, 15, 15, { cls: 'p', rx: 3, fill: th.sq[4], stroke: th.text, sw: 1.5, delay: 2.6 + (i - st.longest.from) * per });
    }
  }
  const range = (a, b) => (a > b ? 'no active streak' : `${fmtShort(days[a].date)} – ${fmtDate(days[b].date)}`);
  const blocks = [
    ['Total contributions', num(data.calendar.total), `${fmtDate(days[0].date)} – ${fmtDate(days[days.length - 1].date)}`],
    ['Current streak (days)', String(st.current.len), range(st.current.from, st.current.to)],
    ['Longest streak (days)', String(st.longest.len), st.longest.len ? range(st.longest.from, st.longest.to) : 'none yet'],
  ];
  blocks.forEach(([label, big, sub], i) => {
    const y = 84 + i * 84;
    c.text(1040, y, label, { size: 13, fill: th.sub, cls: 'fd', delay: 0.5 + i * 0.3 });
    c.text(1040, y + 36, big, { size: 38, weight: 700, fill: i === 0 ? th.text : th.sq[3], cls: 'fd', delay: 0.6 + i * 0.3 });
    c.text(1040, y + 58, sub, { size: 12, fill: th.sub, cls: 'fd', delay: 0.7 + i * 0.3 });
  });
  return c;
}

function projectsTitle(cfg, th) {
  const c = new Card('projects', 1280, 96, th, { T: 12, alt: 'Projects' });
  c.text(40, 60, 'Projects', { size: 32, weight: 700, cls: 'fd', delay: 0.2 });
  c.text(236, 58, `~/${cfg.username}/pinned`, { size: 16, fill: th.sub, cls: 'fd', delay: 0.5 });
  for (let i = 0; i < 12; i++) c.rect(1040 + i * 17, 38, 14, 14, { cls: `p c${[0, 1, 1, 2, 2, 3, 2, 3, 4, 3, 4, 4][i]}`, rx: 3, delay: 0.3 + i * 0.08 });
  return c;
}

function project(p, i, th) {
  const c = new Card(`project-${i}`, 630, 210, th, { T: 12, alt: `${p.repo}: ${p.description} Language ${p.language}. Tags: ${p.tags.join(', ')}.` });
  c.text(28, 52, cut(p.repo, 34), { size: 24, weight: 700, cls: 'fd', delay: 0.2 + i * 0.1 });
  for (let k = 0; k < 9; k++) c.rect(540 + (k % 3) * 18, 28 + Math.floor(k / 3) * 18, 14, 14, { cls: `p c${[1, 2, 3, 2, 3, 4, 3, 4, 4][k]}`, rx: 3, delay: 0.3 + k * 0.07 + i * 0.1 });
  wrap(p.description, 46, 3).forEach((l, k) => c.text(28, 88 + k * 26, l, { size: 17, fill: th.sub, cls: 'fd', delay: 0.5 + k * 0.15 + i * 0.1 }));
  c.rect(28, 154, 12, 12, { cls: 'p c3', rx: 3, delay: 1.0 + i * 0.1 });
  c.text(48, 165, p.language, { size: 15, cls: 'fd', delay: 1.0 + i * 0.1 });
  let x = 48 + p.language.length * 9 + 28;
  p.tags.slice(0, 3).forEach((t, k) => {
    const w = t.length * 8.4 + 20;
    c.g('p', 1.2 + k * 0.15 + i * 0.1, `<rect x="${r1(x)}" y="148" width="${r1(w)}" height="26" rx="5" fill="${th.sq[0]}" stroke="${th.border}"/><text x="${r1(x + w / 2)}" y="166" font-size="14" fill="${th.sub}" text-anchor="middle">${esc(t)}</text>`);
    [...t].forEach(ch => c.chars.add(ch)); x += w + 10;
  });
  return c;
}

function linkBtn(l, i, th) {
  const c = new Card(`link-${i}`, 300, 100, th, { T: 12, alt: l.label });
  c.rect(20, 30, 40, 40, { cls: 'p c1', rx: 8, delay: 0.2 + i * 0.12 });
  c.g('p', 0.3 + i * 0.12, icon(l.icon, 28, 38, 24, th.sq[3]));
  c.text(76, 59, l.label, { size: 22, weight: 700, cls: 'fd', delay: 0.4 + i * 0.12 });
  for (let k = 0; k < 3; k++) c.rect(262, 28 + k * 16, 12, 12, { cls: `p c${k + 2}`, rx: 3, delay: 0.5 + k * 0.1 + i * 0.12 });
  return c;
}

function footer(cfg, th) {
  const c = new Card('footer', 1280, 150, th, { T: 12, alt: 'git push origin main: everything up-to-date.' });
  const cmd = 'git push origin main';
  c.text(40, 52, '$', { size: 22, weight: 700, fill: th.sq[3], cls: 'ty', delay: 0.2 });
  [...cmd].forEach((ch, i) => { if (ch !== ' ') c.text(66 + i * 13.2, 52, ch, { size: 22, cls: 'ty', delay: 0.4 + i * 0.07 }); });
  const n = 48, sw = 20, st = 25;
  for (let i = 0; i < n; i++) {
    const lvl = 1 + Math.min(3, Math.floor((i / n) * 4));
    c.rect(40 + i * st, 78, sw, 24, { cls: 'p', rx: 4, fill: th.sq[lvl], delay: 2.1 + i * 0.045 });
  }
  c.text(40, 132, 'Everything up-to-date', { size: 20, weight: 700, fill: th.sq[3], cls: 'fd', delay: 4.5 });
  c.text(1240, 132, `${cfg.username}`, { size: 14, fill: th.sub, anchor: 'end', cls: 'fd', delay: 4.6 });
  return c;
}

// ---------- layout -> README + preview ----------
export function layoutOf(cfg) {
  const L = [
    { w: '100%', items: [{ id: 'header', alt: `${cfg.name}: ${cfg.role}` }] },
    { w: '100%', items: [{ id: 'about', alt: 'About: recent activity as a git log' }] },
    { w: '100%', items: [{ id: 'stack', alt: 'Tech stack' }] },
    { w: '49%', items: [{ id: 'stats', alt: 'GitHub stats as towers of blocks' }, { id: 'languages', alt: 'Language share of code as 100 squares' }] },
    { w: '100%', items: [{ id: 'streak', alt: 'Contribution streaks over the last year' }] },
    { w: '100%', items: [{ id: 'projects', alt: 'Projects' }] },
  ];
  for (let i = 0; i < cfg.projects.length; i += 2)
    L.push({ w: '49%', items: cfg.projects.slice(i, i + 2).map((p, k) => ({ id: `project-${i + k}`, alt: `${p.repo}: ${p.description}`, href: p.url })) });
  L.push({ w: '23%', items: cfg.links.map((l, i) => ({ id: `link-${i}`, alt: l.label, href: l.url })) });
  L.push({ w: '100%', items: [{ id: 'footer', alt: 'git push origin main: everything up-to-date' }] });
  return L;
}
const imgTag = (it, w, dir, mode) => {
  const body = mode === 'picture'
    ? `<picture><source media="(prefers-color-scheme: dark)" srcset="${dir}/${it.id}-dark.svg"><img src="${dir}/${it.id}-light.svg" alt="${esc(it.alt)}" width="${w}"></picture>`
    : `<img src="${dir}/${it.id}-${mode}.svg" alt="${esc(it.alt)}" width="${w}">`;
  return it.href ? `<a href="${esc(it.href)}">${body}</a>` : body;
};
export const htmlOf = (layout, dir, mode) => layout.map(r => `<p align="center">\n${r.items.map(it => imgTag(it, r.w, dir, mode)).join('\n')}\n</p>`).join('\n\n');

async function buildAll(cfg, data, th, face) {
  return [header(cfg, th, face), about(cfg, th), stack(cfg, th), stats(data, th), languages(data, th), streak(data, th), projectsTitle(cfg, th),
    ...cfg.projects.map((p, i) => project(p, i, th)), ...cfg.links.map((l, i) => linkBtn(l, i, th)), footer(cfg, th)];
}

export async function render({ write = true } = {}) {
  const cfg = JSON.parse(await fs.readFile(P('profile/config.json'), 'utf8'));
  const dataFile = P('profile/data/github.json');
  const real = existsSync(dataFile);
  const data = real ? JSON.parse(await fs.readFile(dataFile, 'utf8')) : sampleData();
  const face = await faceGrid(cfg);
  const files = {};
  for (const th of [THEMES.dark]) for (const card of await buildAll(cfg, data, th, face)) files[`${card.id}-${th.name}.svg`] = await card.svg();
  const layout = layoutOf(cfg);
  const readme = `<!-- Generated by profile/render.mjs from profile/config.json. Do not edit by hand. -->\n${htmlOf(layout, 'profile/cards', 'dark')}\n`;
  const panel = (m, bg, fg) => `<section><h2>${m}</h2><div class="gh" style="background:${bg};color:${fg}">${htmlOf(layout, 'cards', m)}</div></section>`;
  const preview = `<!doctype html><meta charset="utf-8"><title>Profile preview</title><style>body{margin:0;padding:24px;background:#e8e8e8;font:14px system-ui;display:flex;gap:24px;flex-wrap:wrap;align-items:flex-start}h2{margin:0 0 8px}.gh{width:888px;padding:24px;border:1px solid #8884;border-radius:8px;box-sizing:content-box}p{margin:0 0 16px}img{vertical-align:bottom;max-width:100%}</style>${panel('dark', '#0d1117', '#f0f6fc')}`;
  if (write) {
    await fs.mkdir(P('profile/cards'), { recursive: true });
    for (const [n, s] of Object.entries(files)) await fs.writeFile(P('profile/cards', n), s);
    await fs.writeFile(P('README.md'), readme);
    await fs.writeFile(P('profile/preview.html'), preview);
    console.log(`Rendered ${Object.keys(files).length} SVGs (${real ? 'real GitHub data' : 'SAMPLE data'}) -> profile/cards/, README.md, profile/preview.html`);
  }
  return { files, readme, preview, real };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) render().catch(e => { console.error(e); process.exit(1); });
