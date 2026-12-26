const symbols = {
  endpoint: 'M-5 -5H5V5H-5Z', midpoint: 'M0 -6L6 5H-6Z',
  center: 'M-5 0A5 5 0 1 0 5 0A5 5 0 1 0 -5 0M-7 0H7M0 -7V7',
  concentric: 'M-5 0A5 5 0 1 0 5 0A5 5 0 1 0 -5 0M-2 0A2 2 0 1 0 2 0A2 2 0 1 0 -2 0',
  quadrant: 'M0 -6L6 0L0 6L-6 0Z',
  intersection: 'M-5 -5L5 5M5 -5L-5 5',
  extension: 'M-7 0H-4M-2 0H2M4 0H7',
  horizontal: 'M-7 0H7', vertical: 'M0 -7V7',
  parallel: 'M-5 4L1 -4M0 4L6 -4',
  perpendicular: 'M-6 4H6M0 -6V4',
  tangent: 'M-5 0A5 5 0 1 0 5 0A5 5 0 1 0 -5 0M-6 5H6',
  equalLength: 'M-5 -2H5M-5 2H5',
};

export function createSnapMarker(svg) {
  const make = type => document.createElementNS(svg.namespaceURI, type);
  const root = make('g');
  root.style.pointerEvents = 'none';
  root.setAttribute('class', 'viewport-e-sketch-snap');
  const guide = make('path');
  const glyph = make('path');
  const label = make('text');
  root.append(guide, glyph, label);
  svg.append(root);

  let shown=null;
  function draw(candidate) {
    const matrix = svg.getScreenCTM();
    shown=matrix?candidate??null:null;
    if (!candidate || !matrix) {
      root.setAttribute('display', 'none');
      root.removeAttribute('data-snap-kind');
      return;
    }
    root.removeAttribute('display');
    root.setAttribute('data-snap-kind', candidate.kind);
    const [x, y] = candidate.position;
    const factor = 1 / Math.hypot(matrix.a, matrix.b);
    glyph.setAttribute('d', symbols[candidate.kind] ?? symbols.endpoint);
    glyph.setAttribute('transform', `translate(${x} ${-y}) scale(${factor})`);
    const from = candidate.guide || [];
    guide.setAttribute('d', from.length ? `M${from[0][0]} ${-from[0][1]}L${from[1]?.[0] ?? x} ${-(from[1]?.[1] ?? y)}` : '');
    label.setAttribute('transform', `translate(${x} ${-y}) scale(${factor})`);
    const rightLimit = svg.viewBox.baseVal.x + svg.viewBox.baseVal.width;
    const alignLeft = x + 64 * factor > rightLimit;
    label.setAttribute('text-anchor', alignLeft ? 'end' : 'start');
    label.setAttribute('x', alignLeft ? '-9' : '9');
    label.setAttribute('y', '-8');
    label.textContent = candidate.label;
  }
  draw(null);
  return {draw, read:()=>structuredClone(shown), dispose: () => root.remove()};
}
