// While zooming, rasterize the already laid-out Béziers once. The canvas is
// in graph coordinates, so React Flow transforms it together with the nodes.
// Restore vector paint and hit testing together when the gesture ends.
import type { graphElements } from './model';

export function cacheEdges(
  container: HTMLElement,
  count: number,
  nodes?: ReturnType<typeof graphElements>['nodes'],
): (() => void) | undefined {
  if (count < 500) return;
  const layer = container.querySelector<HTMLElement>('.react-flow__edges');
  if (!layer) return;
  const paths = layer.querySelectorAll<SVGPathElement>('.react-flow__edge-path');
  if (paths.length !== count) return;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  // Avoid one synchronous SVG layout and style calculation per edge.
  // A cubic curve is contained in the bounds of its four control points.
  const colors = getComputedStyle(layer);
  const normal = colors.getPropertyValue('--muted-foreground').trim();
  const primary = colors.getPropertyValue('--primary').trim();
  if (!normal || !primary) return;
  const segments = [];
  for (const path of paths) {
    const d = path.getAttribute('d');
    if (!d) return;
    if (!/^M[^A-Z]+C[^A-Z]+$/.test(d)) return;
    const coords = d.match(/-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/gi)?.map(Number);
    if (coords?.length !== 8 || !coords.every(Number.isFinite)) return;
    for (let i = 0; i < coords.length; i += 2) {
      left = Math.min(left, coords[i]! - 4);
      top = Math.min(top, coords[i + 1]! - 4);
      right = Math.max(right, coords[i]! + 4);
      bottom = Math.max(bottom, coords[i + 1]! + 4);
    }
    const style = path.style;
    segments.push({
      d,
      stroke: style.stroke === 'var(--primary)' ? primary : normal,
      width: parseFloat(style.strokeWidth) || 1.4,
      opacity: Number(style.opacity || 1),
    });
  }
  const host = nodes && container.querySelector<HTMLElement>('.react-flow__nodes');
  if (host && nodes) {
    for (const { position, style } of nodes) {
      left = Math.min(left, position.x - 2);
      top = Math.min(top, position.y - 2);
      right = Math.max(right, position.x + Number(style.width) + 2);
      bottom = Math.max(bottom, position.y + Number(style.height) + 2);
    }
  }
  const width = right - left;
  const height = bottom - top;
  const scale = Math.min(window.devicePixelRatio || 1, 2, 4096 / Math.max(width, height));
  if (!(scale >= 1)) return;
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil(height * scale);
  Object.assign(canvas.style, {
    position: 'absolute',
    pointerEvents: 'none',
    left: left + 'px',
    top: top + 'px',
    width: canvas.width / scale + 'px',
    height: canvas.height / scale + 'px',
  });
  ctx.scale(scale, scale);
  ctx.translate(-left, -top);
  for (const segment of segments) {
    ctx.strokeStyle = segment.stroke;
    ctx.lineWidth = segment.width;
    ctx.globalAlpha = segment.opacity;
    ctx.stroke(new Path2D(segment.d));
  }
  // Keep all nodes and labels in the same temporary bitmap. Re-rasterizing
  // hundreds of rounded DOM elements during every zoom frame is expensive.
  if (host && nodes) {
    const card = colors.getPropertyValue('--card').trim();
    const border = colors.getPropertyValue('--border').trim();
    const ink = colors.getPropertyValue('--foreground').trim();
    if (!card || !border || !ink) return;
    ctx.font = '500 9px ' + colors.fontFamily;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const { position, style, data } of nodes) {
      const radius = Number(style.width) / 2;
      const x = position.x + radius;
      const y = position.y + radius;
      ctx.globalAlpha = 1;
      ctx.beginPath();
      ctx.arc(x, y, radius - 1, 0, Math.PI * 2);
      ctx.fillStyle = data.selected ? primary : card;
      ctx.fill();
      ctx.strokeStyle = data.highlighted || data.selected ? primary : border;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = ink;
      ctx.globalAlpha = data.dimmed ? 0.35 : 1;
      const title = Array.from(data.title);
      const n = Math.max(3, Math.floor((2 * radius - 8) / 9));
      const first = title.slice(0, n).join('');
      ctx.fillText(first, x, title.length > n ? y - 5 : y, 2 * radius - 8);
      if (title.length > n) {
        const rest =
          title.length > n * 2 ? title.slice(n, n * 2 - 1).join('') + '…' : title.slice(n).join('');
        ctx.fillText(rest, x, y + 5, 2 * radius - 8);
      }
    }
    canvas.dataset.graphNodes = String(nodes.length);
  }
  canvas.setAttribute('aria-hidden', 'true');
  canvas.dataset.graphEdges = String(segments.length);
  layer.before(canvas);
  const previous = layer.style.display;
  const nodeDisplay = host?.style.display;
  if (host) host.style.display = 'none';
  layer.style.display = 'none';
  return () => {
    if (host) host.style.display = nodeDisplay ?? '';
    layer.style.display = previous;
    canvas.remove();
  };
}
