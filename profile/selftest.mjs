// Run: node profile/selftest.mjs   (no network, no token needed)
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { blocksFor, streaks, shares, nameBitmap, levelOf, wrap, shades7, THEMES, render, sampleData, layoutOf } from './render.mjs';
import { shape } from './fetch.mjs';

// log-scale tower heights
assert.equal(blocksFor(0), 0);
assert.equal(blocksFor(1), 1);
assert.equal(blocksFor(10), 3);
assert.equal(blocksFor(1000), 8);
assert.equal(blocksFor(10 ** 9), 12);

// streaks: longest, and current ignoring a still-empty "today"
const d = c => c.map((count, i) => ({ date: `2026-01-${String(i + 1).padStart(2, '0')}`, count }));
let s = streaks(d([0, 1, 1, 1, 0, 2, 2, 0, 3, 3]));
assert.deepEqual(s.longest, { len: 3, from: 1, to: 3 });
assert.equal(s.current.len, 2);
assert.equal(streaks(d([1, 1, 0])).current.len, 2);   // today empty -> streak through yesterday
assert.equal(streaks(d([0, 0, 0])).longest.len, 0);
assert.equal(streaks([]).current.len, 0);

// language shares always sum to exactly 100
for (const langs of [[{ name: 'A', size: 1 }, { name: 'B', size: 1 }, { name: 'C', size: 1 }], [{ name: 'A', size: 7 }, { name: 'B', size: 5 }, { name: 'C', size: 4 }, { name: 'D', size: 3 }, { name: 'E', size: 2 }, { name: 'F', size: 1 }]]) {
  assert.equal(shares(langs).reduce((a, l) => a + l.pct, 0), 100);
}
assert.deepEqual(shares([]), []);

// pixel font + helpers
assert.equal(nameBitmap('I').cols, 5);
assert.equal(nameBitmap('AB').cols, 11);
assert.equal(nameBitmap('A B').cols, 15);
assert.ok(nameBitmap('ABCDEFGHIJ').cols === 47); // capped at 8 letters
assert.equal(levelOf(0, 10), 0); assert.equal(levelOf(10, 10), 4); assert.equal(levelOf(1, 10), 1);
assert.ok(wrap('one two three four five six seven', 10, 2).length <= 2);
assert.equal(shades7(THEMES.light).length, 7);

// fetch.mjs shape(): API pieces -> render input
const shaped = shape({
  login: 'x',
  user: { contributionsCollection: { contributionCalendar: { totalContributions: 3, weeks: [{ contributionDays: [{ date: '2026-01-01', contributionCount: 3 }] }] } }, pullRequests: { totalCount: 4 }, issues: { totalCount: 5 }, repositories: { totalCount: 2 }, followers: { totalCount: 1 } },
  perYear: [10, 20],
  repos: [{ stargazerCount: 2, languages: { edges: [{ size: 10, node: { name: 'JS' } }] } }, { stargazerCount: 3, languages: { edges: [{ size: 5, node: { name: 'JS' } }, { size: 1, node: { name: 'CSS' } }] } }],
});
assert.equal(shaped.stats.commits, 30); assert.equal(shaped.stats.stars, 5);
assert.deepEqual(shaped.languages, [{ name: 'JS', size: 15 }, { name: 'CSS', size: 1 }]);
assert.equal(shaped.calendar.weeks[0][0].count, 3);

// sample data is flagged, and every generated SVG rasterises (valid XML) at its declared size
assert.equal(sampleData().sample, true);
const { files, readme } = await render({ write: false });
const sizes = { header: [1280, 420], stack: [1280], stats: [630, 340], languages: [630, 340], footer: [1280, 150], 'link-0': [300, 100], 'project-0': [630, 210] };
for (const [name, svg] of Object.entries(files)) {
  const m = await sharp(Buffer.from(svg)).metadata();
  const key = name.replace(/-(light|dark)\.svg$/, '');
  if (sizes[key]) assert.equal(m.width, sizes[key][0], name);
  assert.ok(svg.length < 700_000, `${name} too large: ${svg.length}`);
  assert.ok(svg.includes('prefers-reduced-motion'), name + ' lacks reduced-motion rule');
  assert.ok(!/<script|href=["']http|@import|url\(["']?http/.test(svg), name + ' references outside resources');
}
for (const row of layoutOf(JSON.parse((await import('node:fs')).readFileSync(new URL('./config.json', import.meta.url))))) for (const it of row.items) {
  assert.ok(files[`${it.id}-dark.svg`], "missing card " + it.id);
  assert.ok(readme.includes(`alt="`) && !/alt=""/.test(readme));
}
assert.ok(Object.values(files).filter((_, i) => i % 1 === 0).some(s => s.includes('Sample data')));
console.log(`selftest OK (${Object.keys(files).length} SVGs checked)`);
