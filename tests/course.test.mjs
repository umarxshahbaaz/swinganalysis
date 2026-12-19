import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { distance, makeFrame, rayPolygonHits, pointInPolygon, toYards } from '../src/course/geo.js';
import { parseOverpass, buildCourse, yardageBook, nearestHole, greenYardages } from '../src/course/holes.js';
import { clipToCourse, courseQuery } from '../src/course/osm.js';
import { fitPlane, tiltOf, describeTilt, puttRead, playsLike } from '../src/course/slope.js';

// Fixtures are real OpenStreetMap data (ODbL, © OpenStreetMap contributors),
// downloaded 2026-12-19 and stored in Overpass `out geom` format.
const load = (name, id) => buildCourse(clipToCourse(parseOverpass(JSON.parse(fs.readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url))), id)));

test('distance: one degree of latitude is about 111 km', () => {
  const d = distance({ lat: 44, lon: -79 }, { lat: 45, lon: -79 });
  assert.ok(Math.abs(d - 111195) < 200, String(d));
});

test('local frame round-trips and matches haversine', () => {
  const f = makeFrame({ lat: 43.96, lon: -78.93 });
  const a = { lat: 43.961, lon: -78.931 }, b = { lat: 43.964, lon: -78.926 };
  const pa = f.toXY(a), pb = f.toXY(b);
  assert.ok(Math.abs(Math.hypot(pa.x - pb.x, pa.y - pb.y) - distance(a, b)) < 0.5);
  const back = f.toLL(pa);
  assert.ok(Math.abs(back.lat - a.lat) < 1e-9 && Math.abs(back.lon - a.lon) < 1e-9);
});

test('ray hits a square front and back', () => {
  const sq = [{ x: 10, y: -5 }, { x: 20, y: -5 }, { x: 20, y: 5 }, { x: 10, y: 5 }];
  assert.deepEqual(rayPolygonHits({ x: 0, y: 0 }, { x: 1, y: 0 }, sq).map(Math.round), [10, 20]);
  assert.ok(pointInPolygon({ x: 15, y: 0 }, sq));
});

test('Kedron Dells: 18 holes with greens, par 71', () => {
  const c = load('kedron-dells', 'way/76820515');
  assert.equal(c.name, 'Kedron Dells Golf Course');
  assert.equal(c.holes.length, 18);
  assert.deepEqual(c.holes.map((h) => h.ref), Array.from({ length: 18 }, (_, i) => String(i + 1)));
  assert.equal(c.holes.reduce((s, h) => s + h.par, 0), 71);
  for (const h of c.holes) assert.ok(h.green, `hole ${h.ref} has a green`);
});

test('yardages from the tee are ordered and match hole length', () => {
  const c = load('kedron-dells', 'way/76820515');
  for (const h of c.holes) {
    const b = yardageBook(h, h.tee);
    assert.ok(b.front < b.centre && b.centre < b.back, `hole ${h.ref}: ${b.front}/${b.centre}/${b.back}`);
    assert.ok(b.back - b.front < 60, `hole ${h.ref} green depth ${b.back - b.front}`);
    // Straight-line distance can't exceed the (dog-legged) hole line by much.
    assert.ok(b.centre <= h.lengthYds + 15, `hole ${h.ref}: ${b.centre} vs ${h.lengthYds}`);
  }
});

test('hazards are ahead of the player and reach < carry', () => {
  const c = load('winchester', 'way/76819927');
  let n = 0;
  for (const h of c.holes) {
    const b = yardageBook(h, h.tee);
    for (const z of b.hazards) {
      n++;
      assert.ok(z.reach < z.carry);
      assert.ok(z.reach <= b.centre + 15);
    }
  }
  assert.ok(n > 10, `found ${n} hazards`);
});

test('standing on the green gives front 0', () => {
  const c = load('winchester', 'way/76819927');
  const h = c.holes[0];
  const g = greenYardages(h, h.green.c);
  assert.equal(g.front, 0);
  assert.ok(toYards(g.centre) < 5);
});

test('nearestHole finds the hole you are standing on', () => {
  const c = load('kedron-dells', 'way/76820515');
  for (const h of c.holes) {
    const mid = { x: (h.line[0].x + h.target.x) / 2, y: (h.line[0].y + h.target.y) / 2 };
    const found = nearestHole(c, h.line[1] && h.line.length > 2 ? h.line[1] : mid);
    assert.ok(found, `hole ${h.ref}`);
  }
});

test('Fox Meadow: mapped bunkers but no holes is handled', () => {
  const c = load('fox-meadow', 'way/39894331');
  assert.equal(c.holes.length, 0);
  assert.equal(c.hasHoles, false);
  assert.ok(c.hazards.length > 30);
});

test('course query asks for the course and its golf features', () => {
  const q = courseQuery({ id: 'way/76820515', bounds: { s: 43.95, w: -78.89, n: 43.97, e: -78.87 } });
  assert.match(q, /way\(76820515\)/);
  assert.match(q, /nwr\["golf"\]/);
  assert.match(q, /out geom/);
});

test('plane fit recovers a known slope and direction', () => {
  // 2% slope falling to the east (downhill bearing 90).
  const pts = [];
  for (let x = -5; x <= 5; x++) for (let y = -5; y <= 5; y++) pts.push({ x, y, z: 100 - 0.02 * x + (((x * 7 + y * 13) % 5) - 2) * 0.002 });
  const t = tiltOf(fitPlane(pts));
  assert.ok(Math.abs(t.pct - 2) < 0.1, String(t.pct));
  assert.ok(Math.abs(t.downhill - 90) < 3, String(t.downhill));
});

test('tilt described relative to the player', () => {
  // Playing north, green falls south (towards the player): back to front.
  assert.match(describeTilt({ pct: 2, downhill: 180 }, 0).text, /back to front/);
  assert.match(describeTilt({ pct: 2, downhill: 90 }, 0).text, /to the right/);
  assert.match(describeTilt({ pct: 0.2, downhill: 90 }, 0).text, /flat/i);
  assert.match(puttRead({ pct: 2, downhill: 180 }, 0), /uphill/);
  assert.match(puttRead({ pct: 2, downhill: 270 }, 0), /breaks left/i);
  assert.equal(playsLike(150, 9.144), 160);
});
