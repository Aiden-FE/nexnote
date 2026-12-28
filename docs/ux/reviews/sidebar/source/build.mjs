import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { format, resolveConfig } from 'prettier';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const repo = join(here, '../../../../..');
const lucideDir = join(repo, 'packages/renderer/node_modules/lucide-react/dist/esm/icons');
const iconNames = [
  'chevron-down',
  'chevron-right',
  'file-text',
  'folder',
  'folder-git-2',
  'folder-tree',
  'git-branch',
  'link-2',
  'network',
  'panel-left-close',
  'panel-left-open',
  'panel-right-close',
  'plus',
  'search',
  'settings-2',
  'sparkles',
  'sun-moon',
  'tags',
];

function escapeAttr(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

const symbols = [];
for (const name of iconNames) {
  const file = join(lucideDir, `${name}.mjs`);
  let module = await import(pathToFileURL(file).href);
  let nodes = module.__iconNode;
  if (!Array.isArray(nodes)) {
    const source = await readFile(file, 'utf8');
    const reexport = /from ['"]\.\/([^'"]+)\.mjs['"]/.exec(source)?.[1];
    if (reexport)
      nodes = (await import(pathToFileURL(join(lucideDir, `${reexport}.mjs`)).href)).__iconNode;
  }
  if (!Array.isArray(nodes)) throw new Error(`Missing Lucide icon nodes: ${name}`);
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

const page = await readFile(join(here, 'page.html'), 'utf8');
const css = await readFile(join(here, 'review.css'), 'utf8');
const js = await readFile(join(here, 'review.js'), 'utf8');
const sprite = `<svg xmlns="http://www.w3.org/2000/svg" aria-hidden="true" style="position:absolute;width:0;height:0;overflow:hidden">${symbols.join('')}</svg>`;
const html = page
  .replace('<!--@ICONS@-->', sprite)
  .replace('/*@CSS@*/', css)
  .replace('/*@JS@*/', js);
await mkdir(root, { recursive: true });
const output = join(root, 'index.html');
const formatted = await format(html, { ...(await resolveConfig(output)), filepath: output });
await writeFile(output, formatted, 'utf8');
console.log(`Built sidebar review: ${output} (${Buffer.byteLength(formatted)} bytes)`);
