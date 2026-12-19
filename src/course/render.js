// SVG drawings: the hole (tee at the bottom, green at the top, like a
// yardage book) and a close-up of the green with slope arrows.

import { sub, dist2d } from './geo.js';

const NS = 'http://www.w3.org/2000/svg';

// A view rotates local metres so `from -> to` points up the screen.
export function makeView(from, to) {
  const d = sub(to, from);
  const th = Math.atan2(d.x, d.y); // bearing of the hole in the local frame
  const c = Math.cos(th), s = Math.sin(th);
  return {
    angle: th,
    // local (x east, y north) -> screen (x right, y down)
    fwd: (p) => ({ x: p.x * c - p.y * s, y: -(p.x * s + p.y * c) }),
    inv: (q) => {
      const ry = -q.y;
      return { x: q.x * c + ry * s, y: -q.x * s + ry * c };
    },
    // compass bearing (deg) -> screen angle for drawing arrows
    bearingToScreen: (deg) => {
      const b = (deg * Math.PI) / 180;
      return { x: Math.sin(b) * c - Math.cos(b) * s, y: -(Math.sin(b) * s + Math.cos(b) * c) };
    },
  };
}

const pathOf = (pts, view, close = true) =>
  pts.length ? 'M' + pts.map((p) => { const q = view.fwd(p); return `${q.x.toFixed(1)},${q.y.toFixed(1)}`; }).join('L') + (close ? 'Z' : '') : '';

function el(name, attrs = {}, text) {
  const e = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, v);
  if (text != null) e.textContent = text;
  return e;
}

function bounds(points, view, pad) {
  const qs = points.map(view.fwd);
  const xs = qs.map((q) => q.x), ys = qs.map((q) => q.y);
  return { x0: Math.min(...xs) - pad, x1: Math.max(...xs) + pad, y0: Math.min(...ys) - pad, y1: Math.max(...ys) + pad };
}

function drawFeatures(g, course, view) {
  const order = ['fairway', 'tee', 'green', 'water', 'bunker'];
  for (const kind of order) {
    for (const f of course.features) {
      if (f.kind !== kind || !f.closed) continue;
      g.appendChild(el('path', { d: pathOf(f.xy, view), class: `f-${kind}` }));
    }
  }
  for (const r of course.boundary || []) g.appendChild(el('path', { d: pathOf(r, view), class: 'f-boundary' }));
  for (const f of course.features) {
    if (f.kind === 'tee' && !f.closed && f.xy.length === 1) {
      const q = view.fwd(f.xy[0]);
      g.appendChild(el('circle', { cx: q.x, cy: q.y, r: 3, class: 'f-tee' }));
    }
  }
}

function label(g, q, text, cls = 'lbl', anchor = 'start') {
  const t = el('text', { x: q.x, y: q.y, class: cls, 'text-anchor': anchor, 'dominant-baseline': 'middle' }, text);
  g.appendChild(t);
  return t;
}

// Draw a hole. `state` = { origin (local xy), book (yardageBook in display
// units), unit, tap, player, playerAccuracy }.
export function drawHole(svg, course, hole, state) {
  svg.replaceChildren();
  const view = makeView(hole.tee, hole.target);
  const pts = hole.extent || hole.line.concat(hole.green ? hole.green.xy : [], ...hole.tees.map((t) => t.xy), ...hole.hazards.map((h) => h.xy));
  if (state.player && dist2d(state.player, hole.target) < 700) pts.push(state.player);
  const b = bounds(pts, view, 25);
  // Fill the element: widen or lengthen the box to match its aspect ratio,
  // so nothing outside the box shows unstyled.
  const aspect = (svg.clientWidth || 300) / (svg.clientHeight || 600);
  let w = b.x1 - b.x0, h = b.y1 - b.y0;
  if (w / h < aspect) w = h * aspect; else h = w / aspect;
  const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
  const vb = { x: cx - w / 2, y: cy - h / 2, w, h };
  svg.setAttribute('viewBox', `${vb.x.toFixed(1)} ${vb.y.toFixed(1)} ${vb.w.toFixed(1)} ${vb.h.toFixed(1)}`);
  svg.dataset.scale = String(vb.w); // metres across, used to size labels
  const k = vb.w / (svg.clientWidth || 300); // metres per screen pixel, to size labels

  svg.appendChild(el('rect', { x: vb.x, y: vb.y, width: vb.w, height: vb.h, class: 'f-rough' }));
  const g = el('g');
  svg.appendChild(g);
  drawFeatures(g, course, view);

  g.appendChild(el('path', { d: pathOf(hole.line, view, false), class: 'hole-line', 'stroke-width': 1.2 * k, 'stroke-dasharray': `${4 * k} ${3 * k}` }));

  const lg = el('g', { 'font-size': 12 * k });
  svg.appendChild(lg);
  const origin = state.origin;
  const o = view.fwd(origin);

  // Layup marks
  for (const l of state.book.layups) {
    const q = view.fwd(l.point);
    lg.appendChild(el('line', { x1: q.x - 8 * k, y1: q.y, x2: q.x + 8 * k, y2: q.y, class: 'layup', 'stroke-width': 1.5 * k }));
    label(lg, { x: q.x + 10 * k, y: q.y }, `${l.toGreenYds}`, 'lbl layup-lbl');
  }
  // Hazard reach/carry labels
  for (const h of state.book.hazards) {
    const z = hole.hazards.find((x) => x.id === h.id);
    if (!z) continue;
    const q = view.fwd(z.c);
    const right = q.x >= view.fwd(hole.target).x;
    label(lg, { x: q.x + (right ? 1 : -1) * 12 * k, y: q.y }, `${h.reach}-${h.carry}`, 'lbl haz-lbl', right ? 'start' : 'end');
  }

  // Line from origin to green centre
  const t = view.fwd(hole.target);
  if (hole.green) {
    lg.appendChild(el('line', { x1: o.x, y1: o.y, x2: t.x, y2: t.y, class: 'aim', 'stroke-width': 1 * k }));
    lg.appendChild(el('circle', { cx: t.x, cy: t.y, r: 3 * k, class: 'flag' }));
  }

  // Tapped point
  if (state.tap) {
    const q = view.fwd(state.tap.point);
    if (state.hasOrigin !== false) lg.appendChild(el('line', { x1: o.x, y1: o.y, x2: q.x, y2: q.y, class: 'tap-line', 'stroke-width': 1.4 * k }));
    if (hole.green) lg.appendChild(el('line', { x1: q.x, y1: q.y, x2: t.x, y2: t.y, class: 'tap-line', 'stroke-width': 1.4 * k }));
    lg.appendChild(el('circle', { cx: q.x, cy: q.y, r: 4 * k, class: 'tap' }));
    const tl = label(lg, { x: q.x + 8 * k, y: q.y - 8 * k }, state.tap.text, 'lbl tap-lbl');
    tl.setAttribute('font-size', 14 * k);
  }

  // Player
  if (state.player) {
    const q = view.fwd(state.player);
    if (state.playerAccuracy) lg.appendChild(el('circle', { cx: q.x, cy: q.y, r: Math.min(state.playerAccuracy, 60), class: 'acc' }));
    lg.appendChild(el('circle', { cx: q.x, cy: q.y, r: 4.5 * k, class: 'me' }));
  }

  return view;
}

// Close-up of the green, viewed from the approach, with slope arrows.
export function drawGreen(svg, course, hole, slope) {
  svg.replaceChildren();
  if (!hole.green) return;
  const from = slope?.approachFrom || hole.line[hole.line.length - 2] || hole.tee;
  const view = makeView(from, hole.target);
  const b = bounds(hole.green.xy, view, 5);
  const size = Math.max(b.x1 - b.x0, b.y1 - b.y0);
  const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
  svg.setAttribute('viewBox', `${cx - size / 2} ${cy - size / 2} ${size} ${size}`);
  const k = size / 260;
  svg.appendChild(el('rect', { x: cx - size / 2, y: cy - size / 2, width: size, height: size, class: 'f-rough' }));
  const g = el('g');
  svg.appendChild(g);
  for (const f of course.features) {
    if (!f.closed || !['green', 'bunker', 'water', 'fairway'].includes(f.kind)) continue;
    g.appendChild(el('path', { d: pathOf(f.xy, view), class: `f-${f.kind}${f === hole.green ? ' this-green' : ''}` }));
  }
  if (!slope?.available) return;
  const ag = el('g');
  svg.appendChild(ag);
  for (const a of slope.grid) arrow(ag, view.fwd(a), view.bearingToScreen(a.downhill), a.pct, k, 'arrow');
  // Overall tilt arrow from the centre
  arrow(ag, view.fwd(hole.target), view.bearingToScreen(slope.green.downhill), slope.green.pct, k * 1.8, 'arrow main');
}

function arrow(g, q, d, pct, k, cls) {
  if (pct < 0.5) {
    g.appendChild(el('circle', { cx: q.x, cy: q.y, r: 1.5 * k, class: `${cls} flat` }));
    return;
  }
  const L = Math.min(28, 8 + pct * 4) * k;
  const tip = { x: q.x + d.x * L / 2, y: q.y + d.y * L / 2 };
  const tail = { x: q.x - d.x * L / 2, y: q.y - d.y * L / 2 };
  const n = { x: -d.y, y: d.x };
  const h = 3.2 * k;
  const band = pct < 1.5 ? 'gentle' : pct < 3 ? 'moderate' : 'strong';
  g.appendChild(el('line', { x1: tail.x, y1: tail.y, x2: tip.x, y2: tip.y, class: `${cls} ${band}`, 'stroke-width': 1.3 * k }));
  g.appendChild(el('path', {
    d: `M${tip.x},${tip.y}L${tip.x - d.x * h + n.x * h * 0.6},${tip.y - d.y * h + n.y * h * 0.6}L${tip.x - d.x * h - n.x * h * 0.6},${tip.y - d.y * h - n.y * h * 0.6}Z`,
    class: `${cls} head ${band}`,
  }));
}

// Convert a click on the hole SVG to local metres.
export function svgPointToLocal(svg, view, evt) {
  const pt = svg.createSVGPoint();
  pt.x = evt.clientX;
  pt.y = evt.clientY;
  const q = pt.matrixTransform(svg.getScreenCTM().inverse());
  return view.inv(q);
}
