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
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  const segments = [];
  for (const path of paths) {
    const d = path.getAttribute('d');
    if (!d) return;
    const box = path.getBBox();
    left = Math.min(left, box.x - 4);
    top = Math.min(top, box.y - 4);
    right = Math.max(right, box.x + box.width + 4);
    bottom = Math.max(bottom, box.y + box.height + 4);
    const style = getComputedStyle(path);
    segments.push({
      d,
      stroke: style.stroke,
      width: parseFloat(style.strokeWidth),
      opacity: Number(style.opacity),
    });
  }
  const width = right - left;
  const height = bottom - top;
  const scale = Math.min(2, 4096 / Math.max(width, height));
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
