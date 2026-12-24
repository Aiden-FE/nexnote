import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../../../../..');
const shellDir = resolve(here, '..');

const ICONS = [
  'archive',
  'arrow-left',
  'arrow-right',
  'book-open',
  'check',
  'check-check',
  'chevron-down',
  'chevron-left',
  'chevron-right',
  'circle-alert',
  'circle-check',
  'clock',
  'cloud-check',
  'command',
  'copy',
  'corner-down-left',
  'download',
  'ellipsis',
  'external-link',
  'eye',
  'file-plus',
  'file-spreadsheet',
  'file-text',
  'folder',
  'folder-open',
  'folder-plus',
  'git-branch',
  'hash',
  'history',
  'house',
  'inbox',
  'link-2',
  'list-filter',
  'list-tree',
  'maximize-2',
  'menu',
  'message-square',
  'minimize-2',
  'moon',
  'network',
  'panel-bottom',
  'panel-bottom-close',
  'panel-left-close',
  'panel-left-open',
  'panel-right',
  'panel-right-close',
  'panel-right-open',
  'paperclip',
  'pin',
  'plus',
  'printer',
  'refresh-cw',
  'search',
  'send',
  'settings',
  'settings-2',
  'shield-check',
  'sliders-horizontal',
  'sparkles',
  'square-pen',
  'sun',
  'table-2',
  'tags',
  'text-select',
  'undo-2',
  'x',
];

function escapeAttr(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

const iconDir = join(repo, 'packages/renderer/node_modules/lucide-react/dist/esm/icons');
const symbols = [];
for (const name of ICONS) {
  const iconPath = join(iconDir, `${name}.mjs`);
  const mod = await import(pathToFileURL(iconPath).href);
  let nodes = mod.__iconNode;
  if (!Array.isArray(nodes)) {
    const source = await readFile(iconPath, 'utf8');
    const reexport = source.match(/from ['"]\.\/([^'"]+)\.mjs['"]/);
    if (reexport) {
      const target = await import(pathToFileURL(join(iconDir, `${reexport[1]}.mjs`)).href);
      nodes = target.__iconNode;
    }
  }
  if (!Array.isArray(nodes)) throw new Error(`No Lucide nodes for ${name}`);
  const body = nodes
    .map(([tag, attrs]) => {
      const serialized = Object.entries(attrs)
        .filter(([key]) => key !== 'key')
        .map(([key, value]) => `${key}="${escapeAttr(value)}"`)
        .join(' ');
      return `<${tag} ${serialized}/>`;
    })
    .join('');
  symbols.push(`<symbol id="i-${name}" viewBox="0 0 24 24">${body}</symbol>`);
}

async function dataUri(path, mime) {
  const bytes = await readFile(path);
  return `data:${mime};base64,${bytes.toString('base64')}`;
}

const brandDir = join(repo, 'docs/brand/source');
const assets = {
  mark: await dataUri(join(brandDir, 'mark.svg'), 'image/svg+xml'),
  markReverse: await dataUri(join(brandDir, 'mark-reverse.svg'), 'image/svg+xml'),
  lockupLight: await dataUri(join(brandDir, 'lockup-horizontal.svg'), 'image/svg+xml'),
  lockupDark: await dataUri(join(brandDir, 'lockup-horizontal-reverse.svg'), 'image/svg+xml'),
  manrope: await dataUri(join(repo, 'docs/brand/fonts/Manrope-Bold.ttf'), 'font/ttf'),
};

const template = await readFile(join(here, 'page.html'), 'utf8');
const css = await readFile(join(here, 'review.css'), 'utf8');
const js = await readFile(join(here, 'review.js'), 'utf8');
const themes = JSON.parse(await readFile(join(here, 'theme-presets.json'), 'utf8'));

const replacements = {
  __CSS__: css,
  __JS__: js,
  __ICON_SPRITE__: `<svg xmlns="http://www.w3.org/2000/svg" class="icon-sprite" aria-hidden="true">${symbols.join('')}</svg>`,
  __BRAND_MARK__: assets.mark,
  __BRAND_LOCKUP_LIGHT__: assets.lockupLight,
  __BRAND_LOCKUP_DARK__: assets.lockupDark,
  __FAVICON__: assets.mark,
  __MANROPE__: assets.manrope,
  __ASSET_JSON__: JSON.stringify({
    mark: assets.mark,
    markReverse: assets.markReverse,
    lockupLight: assets.lockupLight,
    lockupDark: assets.lockupDark,
  }).replaceAll('<', '\\u003c'),
  __THEME_JSON__: JSON.stringify(themes).replaceAll('<', '\\u003c'),
};

let html = template;
for (const [key, value] of Object.entries(replacements)) {
  html = html.replaceAll(key, value);
}
if (/__(?!NX_)[A-Z_]+__/.test(html)) {
  throw new Error(`Unresolved build placeholder: ${html.match(/__[A-Z_]+__/)?.[0]}`);
}

await writeFile(join(shellDir, 'index.html'), html, 'utf8');
process.stdout.write(`Built ${join(shellDir, 'index.html')} (${Buffer.byteLength(html)} bytes)\n`);
