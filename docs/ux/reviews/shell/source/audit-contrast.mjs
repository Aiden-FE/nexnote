import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../../../../..');
const css = await readFile(resolve(root, 'docs/ux/reviews/shell/source/review.css'), 'utf8');
const themePresets = JSON.parse(
  await readFile(resolve(root, 'docs/ux/reviews/shell/source/theme-presets.json'), 'utf8'),
);
const themes = ['folio', 'relay', 'studio'].flatMap((direction) =>
  ['light', 'dark'].map((theme) => ({ name: `${direction}-${theme}`, direction, theme })),
);

function hexToRgb(hex) {
  const normalized = hex.replace('#', '');
  return [0, 2, 4].map((index) => parseInt(normalized.slice(index, index + 2), 16));
}
function luminance(hex) {
  const channels = hexToRgb(hex).map((value) => {
    const channel = value / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}
function ratio(foreground, background) {
  const [high, low] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (high + 0.05) / (low + 0.05);
}

const pairs = [
  ['primary', 'ink', 'bg', 4.5],
  ['primary', 'ink', 'bg-elevated', 4.5],
  ['secondary', 'ink-2', 'bg', 4.5],
  ['secondary', 'ink-2', 'bg-elevated', 4.5],
  ['secondary', 'ink-2', 'bg-soft', 4.5],
  ['muted', 'muted', 'bg', 4.5],
  ['muted', 'muted', 'bg-elevated', 4.5],
  ['muted', 'muted', 'bg-soft', 4.5],
  ['accent text', 'accent', 'accent-soft', 4.5],
  ['accent on base', 'accent', 'bg-elevated', 4.5],
  ['accent button', 'accent-ink', 'accent', 4.5],
  ['link', 'link', 'bg-elevated', 4.5],
  ['success', 'ok', 'ok-soft', 4.5],
  ['danger', 'danger', 'bg-elevated', 4.5],
  ['warning', 'warn', 'bg-elevated', 4.5],
  ['focus ring', 'focus', 'bg-elevated', 3],
  ['focus ring on soft', 'focus', 'bg-soft', 3],
];

const reports = [];
const baseTokensByDirection = {};
let failures = 0;
for (const { name, direction, theme } of themes) {
  const blockRe = new RegExp(`\\.app-shell\\[data-direction="${direction}"\\]\\[data-theme="${theme}"\\]\\s*\\{([\\s\\S]*?)\\}`);
  const block = css.match(blockRe)?.[1];
  if (!block) throw new Error(`Missing token block for ${name}`);
  const tokens = Object.fromEntries([...block.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)].map((m) => [m[1], m[2]]));
  baseTokensByDirection[`${direction}-${theme}`] = tokens;
  const rows = [];
  for (const [label, fg, bg, min] of pairs) {
    if (!tokens[fg] || !tokens[bg]) continue;
    const value = ratio(tokens[fg], tokens[bg]);
    const pass = value >= min;
    if (!pass) failures += 1;
    rows.push({ label, fgToken: fg, bgToken: bg, foreground: tokens[fg], background: tokens[bg], min, ratio: Number(value.toFixed(2)), pass });
  }
  reports.push({ name, tokens, rows });
  console.log(`\n${name}`);
  for (const row of rows) console.log(`  ${row.pass ? 'PASS' : 'FAIL'} ${String(row.ratio).padEnd(5)} (min ${row.min}) ${row.label}: ${row.foreground} on ${row.background}`);
}

for (const direction of ['folio', 'relay', 'studio']) {
  for (const preset of themePresets.filter((theme) => theme.group === 'style')) {
    const baseTokens = baseTokensByDirection[`${direction}-${preset.mode}`];
    const tokens = {
      ...baseTokens,
      ...Object.fromEntries(
        Object.entries(preset.tokens)
          .filter(([, value]) => /^#[0-9a-f]{6}$/i.test(value))
          .map(([key, value]) => [key.replace(/^--/, ''), value]),
      ),
    };
    const name = `${direction}-${preset.id}`;
    const rows = [];
    for (const [label, fg, bg, min] of pairs) {
      if (!tokens[fg] || !tokens[bg]) continue;
      const value = ratio(tokens[fg], tokens[bg]);
      const pass = value >= min;
      if (!pass) failures += 1;
      rows.push({ label, fgToken: fg, bgToken: bg, foreground: tokens[fg], background: tokens[bg], min, ratio: Number(value.toFixed(2)), pass });
    }
    reports.push({ name, preset: preset.id, presetName: preset.name, direction, tokens, rows });
    const failed = rows.filter((row) => !row.pass);
    console.log(`${failed.length ? 'FAIL' : 'PASS'} ${name}: ${rows.length - failed.length}/${rows.length} pairs${failed.length ? ' — ' + failed.map((row) => `${row.label} ${row.ratio}`).join(', ') : ''}`);
  }
}
await writeFile(
  resolve(root, 'docs/ux/reviews/shell/evidence/contrast-audit.json'),
  JSON.stringify({ generatedAt: new Date().toISOString(), pairs, reports, failures }, null, 2),
);
if (failures) {
  console.error(`\n${failures} contrast failures`);
  process.exit(1);
}
console.log(`\nAll ${reports.reduce((sum, report) => sum + report.rows.length, 0)} tested color pairs meet their thresholds.`);
