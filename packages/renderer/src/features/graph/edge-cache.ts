// While zooming, rasterize the already laid-out Béziers once. The canvas is
// in graph coordinates, so React Flow transforms it together with the nodes.
// Keep the SVGs for hit testing and restore vector paint at the end of the gesture.
export function cacheEdges(container: HTMLElement, count: number): (() => void) | undefined {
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
  canvas.setAttribute('aria-hidden', 'true');
  canvas.dataset.graphEdges = String(segments.length);
  layer.before(canvas);
  const previous = layer.style.opacity;
  layer.style.opacity = '0';
  return () => {
    layer.style.opacity = previous;
    canvas.remove();
  };
}
