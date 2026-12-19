// Small geometry helpers. Positions are { lat, lon } in degrees.
// For anything more than a distance we project into a flat local frame in
// metres (x east, y north) around a reference point. Over a golf course
// (a few km) the error of this projection is far below GPS accuracy.

const R = 6371008.8; // mean Earth radius, metres
const RAD = Math.PI / 180;
export const M_PER_YD = 0.9144;
export const toYards = (m) => m / M_PER_YD;

export function distance(a, b) {
  const dLat = (b.lat - a.lat) * RAD;
  const dLon = (b.lon - a.lon) * RAD;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

// Compass bearing from a to b, degrees clockwise from north.
export function bearing(a, b) {
  const y = Math.sin((b.lon - a.lon) * RAD) * Math.cos(b.lat * RAD);
  const x = Math.cos(a.lat * RAD) * Math.sin(b.lat * RAD) - Math.sin(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.cos((b.lon - a.lon) * RAD);
  return (Math.atan2(y, x) / RAD + 360) % 360;
}

export function makeFrame(ref) {
  const kx = R * RAD * Math.cos(ref.lat * RAD);
  const ky = R * RAD;
  return {
    ref,
    toXY: (p) => ({ x: (p.lon - ref.lon) * kx, y: (p.lat - ref.lat) * ky }),
    toLL: (q) => ({ lat: ref.lat + q.y / ky, lon: ref.lon + q.x / kx }),
  };
}

export const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
export const add = (a, b) => ({ x: a.x + b.x, y: a.y + b.y });
export const scale = (a, k) => ({ x: a.x * k, y: a.y * k });
export const dot = (a, b) => a.x * b.x + a.y * b.y;
export const cross = (a, b) => a.x * b.y - a.y * b.x;
export const len = (a) => Math.hypot(a.x, a.y);
export const dist2d = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// Area-weighted centroid of a polygon (array of {x,y}); falls back to the
// vertex average for degenerate shapes.
export function centroid(poly) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const f = poly[j].x * poly[i].y - poly[i].x * poly[j].y;
    a += f;
    cx += (poly[j].x + poly[i].x) * f;
    cy += (poly[j].y + poly[i].y) * f;
  }
  if (Math.abs(a) < 1e-9) {
    const n = poly.length || 1;
    return { x: poly.reduce((s, p) => s + p.x, 0) / n, y: poly.reduce((s, p) => s + p.y, 0) / n };
  }
  return { x: cx / (3 * a), y: cy / (3 * a) };
}

export function polygonArea(poly) {
  let a = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) a += poly[j].x * poly[i].y - poly[i].x * poly[j].y;
  return Math.abs(a) / 2;
}

export function pointInPolygon(p, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

// Closest point on segment ab to p, with t in [0,1] along the segment.
export function closestOnSegment(p, a, b) {
  const ab = sub(b, a);
  const l2 = dot(ab, ab);
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, dot(sub(p, a), ab) / l2));
  return { point: add(a, scale(ab, t)), t };
}

// Distances (from the start of the ray at `o`, direction unit vector `d`)
// at which the ray crosses the polygon's edges.
export function rayPolygonHits(o, d, poly) {
  const hits = [];
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[j], b = poly[i];
    const e = sub(b, a);
    const den = cross(d, e);
    if (Math.abs(den) < 1e-12) continue;
    const ao = sub(a, o);
    const t = cross(ao, e) / den; // along the ray
    const u = cross(ao, d) / den; // along the edge
    if (t >= 0 && u >= 0 && u <= 1) hits.push(t);
  }
  return hits.sort((x, y) => x - y);
}

// Polyline helpers. A polyline is an array of {x,y}.
export function polylineLength(line) {
  let s = 0;
  for (let i = 1; i < line.length; i++) s += dist2d(line[i - 1], line[i]);
  return s;
}

// Project p onto the polyline: returns distance along it and the offset.
export function projectOnPolyline(p, line) {
  let best = { along: 0, offset: Infinity, point: line[0] };
  let acc = 0;
  for (let i = 1; i < line.length; i++) {
    const { point, t } = closestOnSegment(p, line[i - 1], line[i]);
    const off = dist2d(p, point);
    const segLen = dist2d(line[i - 1], line[i]);
    if (off < best.offset) best = { along: acc + t * segLen, offset: off, point };
    acc += segLen;
  }
  return best;
}

// Point at distance s along the polyline (clamped to its ends).
export function pointAlong(line, s) {
  if (s <= 0) return line[0];
  let acc = 0;
  for (let i = 1; i < line.length; i++) {
    const segLen = dist2d(line[i - 1], line[i]);
    if (acc + segLen >= s) return add(line[i - 1], scale(sub(line[i], line[i - 1]), (s - acc) / segLen));
    acc += segLen;
  }
  return line[line.length - 1];
}
