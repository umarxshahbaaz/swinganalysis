// Turns OpenStreetMap golf features into holes, and computes yardages from
// any position (the tee, a GPS fix, or a point tapped on the map).
// Pure functions: no DOM, so this file is unit tested in Node.

import {
  makeFrame, centroid, pointInPolygon, rayPolygonHits, polylineLength, projectOnPolyline,
  pointAlong, dist2d, sub, len, scale, cross, closestOnSegment, polygonArea, toYards, M_PER_YD,
} from './geo.js';

// ------------------------------------------------------------ parsing

const HAZARD_KINDS = new Set(['bunker', 'water']);

function kindOf(tags) {
  const g = tags.golf;
  if (g === 'hole') return 'hole';
  if (g === 'green') return 'green';
  if (g === 'tee') return 'tee';
  if (g === 'fairway') return 'fairway';
  if (g === 'bunker' || tags.natural === 'sand' && tags.golf) return 'bunker';
  if (g === 'water_hazard' || g === 'lateral_water_hazard' || tags.natural === 'water' || tags.water) return 'water';
  if (g === 'pin') return 'pin';
  if (tags.leisure === 'golf_course') return 'course';
  return null;
}

// Join relation member ways (outer rings) into closed rings where possible.
function joinRings(members) {
  const parts = members.filter((m) => m.geometry && m.role !== 'inner').map((m) => m.geometry.slice());
  const rings = [];
  while (parts.length) {
    let ring = parts.shift();
    let grew = true;
    while (grew && !samePt(ring[0], ring[ring.length - 1])) {
      grew = false;
      for (let i = 0; i < parts.length; i++) {
        const p = parts[i];
        const end = ring[ring.length - 1];
        if (samePt(end, p[0])) ring = ring.concat(p.slice(1));
        else if (samePt(end, p[p.length - 1])) ring = ring.concat(p.slice(0, -1).reverse());
        else continue;
        parts.splice(i, 1);
        grew = true;
        break;
      }
    }
    rings.push(ring);
  }
  return rings;
}
const samePt = (a, b) => a && b && a.lat === b.lat && a.lon === b.lon;

// Convert an Overpass `out geom` response into a compact, cacheable course
// record (plain lat/lon, no derived data).
export function parseOverpass(json, courseId) {
  const features = [];
  let course = null;
  for (const el of json.elements || []) {
    const tags = el.tags || {};
    const kind = kindOf(tags);
    if (!kind) continue;
    let shapes = [];
    if (el.type === 'node') shapes = [[{ lat: el.lat, lon: el.lon }]];
    else if (el.type === 'way' && el.geometry) shapes = [el.geometry];
    else if (el.type === 'relation' && el.members) shapes = joinRings(el.members);
    shapes = shapes.map((s) => s.filter(Boolean).map((p) => ({ lat: p.lat, lon: p.lon })));
    if (kind === 'course') {
      const id = `${el.type}/${el.id}`;
      if (!course || id === courseId) course = { id, name: tags.name || 'Unnamed course', tags, rings: shapes };
      continue;
    }
    for (const pts of shapes) {
      if (!pts.length) continue;
      const f = { kind, id: `${el.type}/${el.id}`, pts };
      if (kind === 'hole') {
        f.ref = tags.ref || '';
        f.par = tags.par ? parseInt(tags.par, 10) || null : null;
        f.handicap = tags.handicap ? parseInt(tags.handicap, 10) || null : null;
        f.dist = tags.dist ? parseFloat(tags.dist) || null : null; // metres, per the OSM golf schema
        f.name = tags.name || '';
      }
      if (kind === 'tee' && tags.tee) f.tee = tags.tee;
      features.push(f);
    }
  }
  return {
    id: courseId || course?.id || null,
    name: course?.name || 'Golf course',
    boundary: course?.rings || [],
    features,
    fetchedAt: new Date().toISOString(),
  };
}

// ------------------------------------------------------------ model

// Build the working model (local metric frame, holes matched to greens,
// tees and hazards) from a parsed course record.
export function buildCourse(record) {
  const allPts = record.features.flatMap((f) => f.pts).concat(record.boundary.flat());
  if (!allPts.length) throw new Error('This course has no map data.');
  const ref = {
    lat: allPts.reduce((s, p) => s + p.lat, 0) / allPts.length,
    lon: allPts.reduce((s, p) => s + p.lon, 0) / allPts.length,
  };
  const frame = makeFrame(ref);
  const feats = record.features.map((f) => {
    const xy = f.pts.map(frame.toXY);
    const closed = xy.length > 2 && f.pts[0].lat === f.pts[f.pts.length - 1].lat && f.pts[0].lon === f.pts[f.pts.length - 1].lon;
    const poly = closed ? xy.slice(0, -1) : xy;
    return { ...f, xy: poly, closed, c: poly.length > 2 ? centroid(poly) : poly[0] };
  });
  const of = (k) => feats.filter((f) => f.kind === k && (k === 'hole' || k === 'pin' || k === 'tee' || f.closed));
  const greens = of('green');
  const tees = of('tee');
  const hazards = feats.filter((f) => HAZARD_KINDS.has(f.kind) && f.closed);
  const pins = of('pin');
  // Remember which green each hazard guards, so a greenside bunker of one hole
  // isn't listed as a hazard on the next hole's tee shot.
  for (const z of hazards) {
    const near = greens.map((g) => ({ g, d: distToPoly(z.c, g.xy) })).sort((a, b) => a.d - b.d)[0];
    z.guards = near && near.d < 25 ? near.g.id : null;
  }

  const holes = of('hole')
    .filter((h) => h.xy.length >= 2)
    .map((h) => matchHole(h, greens, tees, hazards, pins));
  holes.sort((a, b) => holeOrder(a.ref) - holeOrder(b.ref));
  // The same hole number can appear twice (e.g. a 9-hole course mapped with
  // two sets of tees); keep both but label them.
  const seen = {};
  for (const h of holes) {
    seen[h.ref] = (seen[h.ref] || 0) + 1;
    if (seen[h.ref] > 1) h.label = `${h.ref} (${seen[h.ref]})`;
  }

  const boundary = record.boundary.map((r) => r.map(frame.toXY));
  return {
    id: record.id,
    name: record.name,
    frame,
    boundary,
    features: feats,
    greens, hazards, tees,
    holes,
    hasHoles: holes.length > 0,
    greensWithoutHoles: holes.length === 0 ? greens.length : 0,
  };
}

const holeOrder = (ref) => (/^\d+$/.test(ref) ? parseInt(ref, 10) : 1000);

function distToPoly(p, poly) {
  if (poly.length > 2 && pointInPolygon(p, poly)) return 0;
  let best = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) best = Math.min(best, dist2d(p, closestOnSegment(p, poly[j], poly[i]).point));
  return best;
}

function matchHole(h, greens, tees, hazards, pins) {
  let line = h.xy.slice();
  // OSM holes run tee -> green. If the start is the end nearer a green, flip.
  const nearestGreen = (p) => greens.reduce((best, g) => {
    const d = distToPoly(p, g.xy);
    return d < best.d ? { g, d } : best;
  }, { g: null, d: Infinity });
  const atEnd = nearestGreen(line[line.length - 1]);
  const atStart = nearestGreen(line[0]);
  if (atStart.d + 5 < atEnd.d) line.reverse();
  const end = line[line.length - 1];
  const gm = nearestGreen(end);
  const green = gm.d <= 40 ? gm.g : null;

  // Pin: a golf=pin node inside the green, else the green's centre, else the
  // end of the hole line.
  let target = end;
  if (green) {
    const pin = pins.find((p) => pointInPolygon(p.xy[0], green.xy));
    target = pin ? pin.xy[0] : green.c;
  }
  const teeBoxes = tees.filter((t) => dist2d(t.c, line[0]) < 60 || (t.xy.length > 2 && distToPoly(line[0], t.xy) < 20));
  const length = polylineLength(line);
  const holeHazards = hazards
    .map((z) => {
      const pr = projectOnPolyline(z.c, line);
      return { z, along: pr.along, offset: pr.offset };
    })
    .filter(({ along, offset, z }) => offset < 50 + Math.sqrt(polygonArea(z.xy)) / 2 && along > -10 && along < length + 30)
    .filter(({ z }) => !z.guards || (green && z.guards === green.id))
    .map(({ z, along }) => ({ ...z, along }));

  return {
    id: h.id,
    ref: h.ref,
    label: h.ref || '?',
    par: h.par,
    handicap: h.handicap,
    name: h.name,
    line,
    tee: line[0],
    green,
    target,
    tees: teeBoxes,
    hazards: holeHazards,
    lengthYds: Math.round(toYards(h.dist || length)),
    lengthFromTag: !!h.dist,
  };
}

// Which hole is the player on? The one whose line passes nearest, preferring
// holes where the player is between tee and green.
export function nearestHole(course, p) {
  let best = null;
  for (const h of course.holes) {
    const pr = projectOnPolyline(p, h.line);
    const L = polylineLength(h.line);
    const inside = pr.along > 1 && pr.along < L - 1;
    const score = pr.offset + (inside ? 0 : 40);
    if (!best || score < best.score) best = { hole: h, score, offset: pr.offset };
  }
  return best && best.offset < 150 ? best.hole : null;
}

// ------------------------------------------------------------ yardages

function sideOf(dir, from, pt) {
  const c = cross(dir, sub(pt, from));
  const off = c / len(dir);
  if (Math.abs(off) < 8) return 'centre';
  return c > 0 ? 'left' : 'right';
}

// Front / centre / back of the green measured along the line from `p` to
// the target, as golf GPS apps do.
export function greenYardages(hole, p) {
  const target = hole.target;
  const centre = dist2d(p, target);
  if (!hole.green) return { front: null, centre, back: null };
  const poly = hole.green.xy;
  if (pointInPolygon(p, poly)) {
    return { front: 0, centre, back: Math.max(...poly.map((v) => dist2d(p, v))) };
  }
  const d = scale(sub(target, p), 1 / (centre || 1));
  const hits = rayPolygonHits(p, d, poly);
  if (hits.length >= 2) return { front: hits[0], centre, back: hits[hits.length - 1] };
  const ds = poly.map((v) => dist2d(p, v));
  return { front: Math.min(...ds), centre, back: Math.max(...ds) };
}

// Hazards between the player and the green, nearest first. "reach" is the
// distance to the near edge, "carry" to the far edge.
export function hazardYardages(hole, p) {
  const pr = projectOnPolyline(p, hole.line);
  const dir = sub(hole.target, p);
  const toGreen = len(dir);
  const out = [];
  for (const z of hole.hazards) {
    if (z.along < pr.along + 5) continue;
    const ds = z.xy.map((v) => dist2d(p, v));
    const reach = Math.min(...ds);
    const carry = Math.max(...ds);
    if (reach > toGreen + 15) continue;
    out.push({ kind: z.kind, side: sideOf(dir, p, z.c), reach, carry, id: z.id, nearGreen: hole.green ? distToPoly(z.c, hole.green.xy) < 25 : false });
  }
  return out.sort((a, b) => a.reach - b.reach);
}

// Lay-up spots on the hole line, a set number of yards short of the target.
export function layups(hole, p, marks = [100, 150, 200]) {
  const L = polylineLength(hole.line);
  const pr = projectOnPolyline(p, hole.line);
  const out = [];
  for (const yd of marks) {
    const m = yd * M_PER_YD;
    // Walk back from the green until the straight-line distance to the target is m.
    let lo = 0, hi = L;
    if (dist2d(pointAlong(hole.line, 0), hole.target) < m) continue;
    for (let i = 0; i < 40; i++) {
      const mid = (lo + hi) / 2;
      if (dist2d(pointAlong(hole.line, mid), hole.target) > m) lo = mid; else hi = mid;
    }
    if (lo <= pr.along + 10) continue; // already past it
    const pt = pointAlong(hole.line, lo);
    out.push({ toGreenYds: yd, point: pt, fromPlayer: dist2d(p, pt) });
  }
  return out;
}

// Everything the yardage panel shows, in yards.
export function yardageBook(hole, p) {
  const g = greenYardages(hole, p);
  const y = (m) => (m == null ? null : Math.round(toYards(m)));
  return {
    front: y(g.front),
    centre: y(g.centre),
    back: y(g.back),
    hazards: hazardYardages(hole, p).map((h) => ({ ...h, reach: y(h.reach), carry: y(h.carry) })),
    layups: layups(hole, p).map((l) => ({ ...l, fromPlayer: y(l.fromPlayer) })),
  };
}
