/* eslint-disable no-console */
/**
 * Generate the canonical NexNote Linked N SVG family and all platform assets.
 *
 * Run with `pnpm brand:generate`. Geometry and palette live here so every
 * source SVG, favicon, OG image, desktop icon, and iOS icon stays in sync.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import opentype from 'opentype.js';
import sharp from 'sharp';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const sourceDir = resolve(root, 'docs/brand/source');
const fontPath = resolve(root, 'docs/brand/fonts/Manrope-Bold.ttf');

const COLOR = {
  indigo: '#24235E',
  ink: '#1A1A1F',
  cream: '#FFF8EA',
  coral: '#F4774F',
};

const fontBuffer = readFileSync(fontPath);
const font = opentype.parse(
  fontBuffer.buffer.slice(fontBuffer.byteOffset, fontBuffer.byteOffset + fontBuffer.byteLength),
);

const outputs = [];

function round(value, digits = 2) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function writeText(relativePath, content) {
  const target = resolve(root, relativePath);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
  outputs.push(relativePath);
}

function writeBuffer(relativePath, content) {
  const target = resolve(root, relativePath);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
  outputs.push(relativePath);
}

function svgDocument(viewBox, title, desc, body, defs = '') {
  const defsBlock = defs ? `  <defs>\n${defs}\n  </defs>\n` : '';
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" role="img" aria-labelledby="title desc">`,
    `  <title id="title">${title}</title>`,
    `  <desc id="desc">${desc}</desc>`,
    ...(defsBlock ? defsBlock.trimEnd().split('\n') : []),
    ...body.trimEnd().split('\n'),
    '</svg>',
    '',
  ].join('\n');
}

function linkedNArtwork(vertical = COLOR.cream, diagonal = COLOR.coral, indent = '  ') {
  return [
    `${indent}<path d="M154 356V156" fill="none" stroke="${vertical}" stroke-width="64" stroke-linecap="round"/>`,
    `${indent}<path d="M358 156V356" fill="none" stroke="${vertical}" stroke-width="64" stroke-linecap="round"/>`,
    `${indent}<path d="M154 156L358 356" fill="none" stroke="${diagonal}" stroke-width="64" stroke-linecap="round"/>`,
  ].join('\n');
}

function buildMarkSvg() {
  const body = [
    `  <rect x="16" y="16" width="480" height="480" rx="112" fill="${COLOR.indigo}"/>`,
    linkedNArtwork(),
  ].join('\n');
  return svgDocument(
    '0 0 512 512',
    'NexNote mark',
    'A deep indigo rounded tile containing a warm white N whose coral diagonal forms a link.',
    body,
  );
}

function buildAppIconSvg() {
  const body = [`  <rect width="512" height="512" fill="${COLOR.indigo}"/>`, linkedNArtwork()].join(
    '\n',
  );
  return svgDocument(
    '0 0 512 512',
    'NexNote app icon',
    'A full-bleed deep indigo app icon with a warm white N and coral link diagonal.',
    body,
  );
}

function buildMonoMarkSvg() {
  return svgDocument(
    '0 0 512 512',
    'NexNote monochrome mark',
    'A single-ink N whose diagonal stroke represents a link between two notes.',
    linkedNArtwork(COLOR.ink, COLOR.ink),
  );
}

function buildReverseMarkSvg() {
  return svgDocument(
    '0 0 512 512',
    'NexNote reverse mark',
    'A transparent mark for dark surfaces with warm white vertical strokes and a coral link diagonal.',
    linkedNArtwork(COLOR.cream, COLOR.coral),
  );
}

function textPath(text, x, baseline, fontSize, fill) {
  const path = font.getPath(text, x, baseline, fontSize);
  return `<path fill="${fill}" d="${path.toPathData(1)}"/>`;
}

function rightAlignedTextPath(text, right, baseline, fontSize, fill) {
  const probe = font.getPath(text, 0, baseline, fontSize);
  const bounds = probe.getBoundingBox();
  return textPath(text, right - bounds.x2, baseline, fontSize, fill);
}

function buildWordmarkSvg() {
  const pad = 4;
  const raw = font.getPath('NexNote', 0, 0, 112).getBoundingBox();
  const shifted = font.getPath('NexNote', pad - raw.x1, pad - raw.y1, 112);
  const width = round(raw.x2 - raw.x1 + pad * 2);
  const height = round(raw.y2 - raw.y1 + pad * 2);
  return svgDocument(
    `0 0 ${width} ${height}`,
    'NexNote wordmark',
    'The outlined NexNote wordmark set in Manrope Bold.',
    `  <path fill="${COLOR.ink}" d="${shifted.toPathData(1)}"/>`,
  );
}

function buildLockupSvg({ reverse = false } = {}) {
  const nestedMark = reverse
    ? [
        '  <svg x="20" y="20" width="160" height="160" viewBox="0 0 512 512" aria-hidden="true">',
        linkedNArtwork(COLOR.cream, COLOR.coral, '    '),
        '  </svg>',
      ].join('\n')
    : [
        '  <svg x="20" y="20" width="160" height="160" viewBox="0 0 512 512" aria-hidden="true">',
        `    <rect x="16" y="16" width="480" height="480" rx="112" fill="${COLOR.indigo}"/>`,
        linkedNArtwork(COLOR.cream, COLOR.coral, '    '),
        '  </svg>',
      ].join('\n');
  const word = textPath('NexNote', 210, 138, 112, reverse ? COLOR.cream : COLOR.ink);
  return svgDocument(
    '0 0 720 200',
    reverse ? 'NexNote reverse horizontal lockup' : 'NexNote horizontal lockup',
    reverse
      ? 'The Linked N symbol and outlined wordmark in warm white for dark surfaces.'
      : 'The Linked N app mark paired with the outlined NexNote wordmark.',
    `${nestedMark}\n  ${word}`,
  );
}

function buildOgSvg() {
  const defs = [
    '    <pattern id="og-grid" width="48" height="48" patternUnits="userSpaceOnUse">',
    `      <path d="M48 0H0V48" fill="none" stroke="${COLOR.cream}" stroke-opacity=".055" stroke-width="1"/>`,
    '    </pattern>',
  ].join('\n');
  const symbol = [
    '  <g transform="translate(76 52) scale(0.2)">',
    linkedNArtwork(COLOR.cream, COLOR.coral, '    '),
    '  </g>',
    `  ${textPath('NexNote', 194, 130, 62, COLOR.cream)}`,
  ].join('\n');
  const headline = [
    `  ${textPath('Local-first', 76, 316, 82, COLOR.cream)}`,
    `  ${textPath('knowledge.', 76, 402, 82, COLOR.cream)}`,
    `  ${textPath('Block editor · wikilinks · Git · native AI', 80, 472, 25, '#D8D4F0')}`,
  ].join('\n');
  const network = [
    '  <g fill="none" stroke-linecap="round" stroke-linejoin="round">',
    `    <path d="M734 474 858 246 992 392 1118 176" stroke="${COLOR.cream}" stroke-opacity=".18" stroke-width="6"/>`,
    `    <path d="M696 168 816 344 956 132 1092 466" stroke="${COLOR.coral}" stroke-width="9"/>`,
    `    <path d="M858 246 956 132M816 344 992 392" stroke="${COLOR.cream}" stroke-opacity=".34" stroke-width="4"/>`,
    '  </g>',
    `  <g fill="${COLOR.cream}">`,
    '    <circle cx="734" cy="474" r="9"/>',
    '    <circle cx="992" cy="392" r="11"/>',
    '    <circle cx="696" cy="168" r="7"/>',
    '    <circle cx="816" cy="344" r="9"/>',
    '    <circle cx="1092" cy="466" r="8"/>',
    '  </g>',
    `  <g fill="${COLOR.coral}">`,
    '    <circle cx="858" cy="246" r="15"/>',
    '    <circle cx="1118" cy="176" r="18"/>',
    '    <circle cx="956" cy="132" r="11"/>',
    '  </g>',
  ].join('\n');
  const footer = [
    `  <path d="M76 522H1124" fill="none" stroke="${COLOR.cream}" stroke-opacity=".2"/>`,
    `  ${textPath('MACOS  /  WINDOWS  /  LINUX', 80, 566, 17, '#D8D4F0')}`,
    `  ${rightAlignedTextPath('LOCAL-FIRST KNOWLEDGE BASE', 1124, 566, 16, '#D8D4F0')}`,
  ].join('\n');
  const body = [
    `  <rect width="1200" height="630" fill="${COLOR.indigo}"/>`,
    '  <rect width="1200" height="630" fill="url(#og-grid)"/>',
    symbol,
    headline,
    network,
    footer,
  ].join('\n');
  return svgDocument(
    '0 0 1200 630',
    'NexNote — local-first knowledge',
    'A local-first knowledge base for pages, wikilinks, Git, and explicit AI.',
    body,
    defs,
  );
}

async function renderPng(svg, width, height, { opaque = false } = {}) {
  let pipeline = sharp(Buffer.from(svg), { density: 144 }).resize({
    width,
    height,
    fit: 'fill',
    kernel: 'lanczos3',
  });
  if (opaque) pipeline = pipeline.flatten({ background: COLOR.indigo }).removeAlpha();
  return pipeline.png({ compressionLevel: 9, adaptiveFiltering: true }).toBuffer();
}

function buildIco(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);

  const entries = [];
  const payloads = [];
  let offset = 6 + images.length * 16;
  for (const { size, data } of images) {
    const entry = Buffer.alloc(16);
    entry[0] = size >= 256 ? 0 : size;
    entry[1] = size >= 256 ? 0 : size;
    entry[2] = 0;
    entry[3] = 0;
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(data.length, 8);
    entry.writeUInt32LE(offset, 12);
    entries.push(entry);
    payloads.push(data);
    offset += data.length;
  }
  return Buffer.concat([header, ...entries, ...payloads]);
}

function buildIcns(chunks) {
  const encoded = chunks.map(({ type, data }) => {
    const header = Buffer.alloc(8);
    header.write(type, 0, 4, 'ascii');
    header.writeUInt32BE(data.length + 8, 4);
    return Buffer.concat([header, data]);
  });
  const header = Buffer.alloc(8);
  header.write('icns', 0, 4, 'ascii');
  const total = 8 + encoded.reduce((sum, chunk) => sum + chunk.length, 0);
  header.writeUInt32BE(total, 4);
  return Buffer.concat([header, ...encoded]);
}

async function main() {
  const markSvg = buildMarkSvg();
  const appIconSvg = buildAppIconSvg();
  const monoMarkSvg = buildMonoMarkSvg();
  const reverseMarkSvg = buildReverseMarkSvg();
  const wordmarkSvg = buildWordmarkSvg();
  const lockupSvg = buildLockupSvg();
  const reverseLockupSvg = buildLockupSvg({ reverse: true });
  const ogSvg = buildOgSvg();

  const sourceFiles = {
    'mark.svg': markSvg,
    'app-icon.svg': appIconSvg,
    'mark-mono.svg': monoMarkSvg,
    'mark-reverse.svg': reverseMarkSvg,
    'wordmark.svg': wordmarkSvg,
    'lockup-horizontal.svg': lockupSvg,
    'lockup-horizontal-reverse.svg': reverseLockupSvg,
    'og.svg': ogSvg,
  };
  for (const [name, content] of Object.entries(sourceFiles)) {
    writeText(relative(root, resolve(sourceDir, name)), content);
  }

  writeText('apps/website/public/brand/mark.svg', markSvg);
  writeText('apps/website/public/brand/wordmark.svg', lockupSvg);
  writeText('apps/website/public/favicon.svg', markSvg);
  writeText('apps/website/public/og.svg', ogSvg);

  const desktopSizes = [16, 24, 32, 48, 64, 128, 256];
  const desktopImages = [];
  for (const size of desktopSizes) {
    desktopImages.push({ size, data: await renderPng(markSvg, size, size) });
  }
  writeBuffer('build/icon.ico', buildIco(desktopImages));
  writeBuffer('build/icon.png', await renderPng(markSvg, 1024, 1024));
  writeBuffer('build/linux-icon.png', await renderPng(markSvg, 512, 512));

  const icnsSizes = [
    ['icp4', 16],
    ['icp5', 32],
    ['icp6', 64],
    ['ic07', 128],
    ['ic08', 256],
    ['ic09', 512],
    ['ic10', 1024],
  ];
  const icnsChunks = [];
  for (const [type, size] of icnsSizes) {
    const cached = desktopImages.find((image) => image.size === size);
    const data = cached?.data ?? (await renderPng(markSvg, size, size));
    icnsChunks.push({ type, data });
  }
  writeBuffer('build/icon.icns', buildIcns(icnsChunks));

  const faviconSizes = [16, 32, 48];
  const faviconImages = [];
  for (const size of faviconSizes) {
    faviconImages.push({ size, data: await renderPng(markSvg, size, size) });
  }
  writeBuffer('apps/website/public/favicon.ico', buildIco(faviconImages));
  writeBuffer('apps/website/public/favicon.png', await renderPng(markSvg, 64, 64));
  writeBuffer(
    'apps/website/public/apple-touch-icon.png',
    await renderPng(appIconSvg, 180, 180, { opaque: true }),
  );
  writeBuffer('apps/website/public/og.png', await renderPng(ogSvg, 1200, 630, { opaque: true }));

  const appIconSet = 'apps/mobile/ios/Runner/Assets.xcassets/AppIcon.appiconset';
  const appIconManifest = JSON.parse(
    readFileSync(resolve(root, appIconSet, 'Contents.json'), 'utf8'),
  );
  const iosTargets = new Map();
  for (const image of appIconManifest.images) {
    const logicalSize = Number.parseFloat(image.size);
    const scale = Number.parseFloat(image.scale);
    iosTargets.set(image.filename, Math.round(logicalSize * scale));
  }
  for (const [filename, size] of iosTargets) {
    writeBuffer(
      `${appIconSet}/${filename}`,
      await renderPng(appIconSvg, size, size, { opaque: true }),
    );
  }

  const launchDir = 'apps/mobile/ios/Runner/Assets.xcassets/LaunchImage.imageset';
  for (const [filename, size] of [
    ['LaunchImage.png', 168],
    ['LaunchImage@2x.png', 336],
    ['LaunchImage@3x.png', 504],
  ]) {
    writeBuffer(`${launchDir}/${filename}`, await renderPng(markSvg, size, size));
  }

  console.log(`Generated ${outputs.length} brand assets from docs/brand/source:`);
  for (const output of outputs) console.log(`  ${output}`);
}

await main();
