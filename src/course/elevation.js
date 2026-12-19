// Free lidar elevation for green and approach slopes.
//
// Source: Natural Resources Canada's HRDEM mosaic, a 1 m bare-earth terrain
// model built from airborne lidar, published as Cloud-Optimized GeoTIFFs on
// AWS Open Data (bucket `canelevation-dem`, open CORS). We find the right
// tile with NRCan's STAC catalogue, then read only the few kilobytes around
// each green with HTTP range requests. Nothing to prepare ahead of time, and
// no server of our own. Coverage: most populated parts of Canada. Elsewhere
// there is no free lidar, so slopes are reported as unavailable.

import { fromUrl } from 'geotiff';
import proj4 from 'proj4';
import { fitPlane, tiltOf } from './slope.js';
import { pointInPolygon } from './geo.js';

const STAC = 'https://datacube.services.geo.ca/stac/api/search';
const COLLECTIONS = ['hrdem-mosaic-1m', 'hrdem-mosaic-2m'];
const CACHE_PREFIX = 'swing.slope.';
const CACHE_VERSION = 1;

proj4.defs('EPSG:3979', '+proj=lcc +lat_0=49 +lon_0=-95 +lat_1=49 +lat_2=77 +x_0=0 +y_0=0 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs');
const toLcc = proj4('EPSG:4326', 'EPSG:3979');

// ------------------------------------------------------------ tiles

const tiffCache = new Map();

async function findTile(lat, lon) {
  for (const col of COLLECTIONS) {
    const url = `${STAC}?collections=${col}&bbox=${lon},${lat},${lon},${lat}&limit=10`;
    const res = await fetch(url);
    if (!res.ok) continue;
    const json = await res.json();
    const f = (json.features || []).find((x) => x.assets?.dtm?.href);
    if (f) return { href: f.assets.dtm.href, collection: col };
  }
  return null;
}

async function openTile(href) {
  if (!tiffCache.has(href)) {
    tiffCache.set(href, (async () => {
      const tiff = await fromUrl(href, { allowFullFile: false });
      const image = await tiff.getImage();
      const [ox, oy] = image.getOrigin();
      const [rx, ry] = image.getResolution();
      const nodata = image.getGDALNoData();
      return { image, ox, oy, rx, ry, nodata };
    })());
  }
  return tiffCache.get(href);
}

// Read a block of elevations covering the lat/lon points (plus padding).
// Returns samples { x, y, z, lat, lon } with x/y in metres in the caller's
// local frame (east/north), so slopes come out relative to true north.
async function readArea(tile, latlons, frame, padM = 3) {
  const t = await openTile(tile.href);
  const pts = latlons.map((p) => toLcc.forward([p.lon, p.lat]));
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const x0 = Math.min(...xs) - padM, x1 = Math.max(...xs) + padM;
  const y0 = Math.min(...ys) - padM, y1 = Math.max(...ys) + padM;
  const c0 = Math.floor((x0 - t.ox) / t.rx), c1 = Math.ceil((x1 - t.ox) / t.rx);
  const r0 = Math.floor((y1 - t.oy) / t.ry), r1 = Math.ceil((y0 - t.oy) / t.ry);
  const W = c1 - c0, H = r1 - r0;
  if (W <= 0 || H <= 0 || W * H > 400 * 400) throw new Error('Area too large to read.');
  const [band] = await t.image.readRasters({ window: [c0, r0, c1, r1] });
  const toLL = proj4('EPSG:3979', 'EPSG:4326');
  const out = [];
  for (let r = 0; r < H; r++) {
    for (let c = 0; c < W; c++) {
      const z = band[r * W + c];
      if (!Number.isFinite(z) || z === t.nodata || z < -1000) continue;
      const X = t.ox + (c0 + c + 0.5) * t.rx;
      const Y = t.oy + (r0 + r + 0.5) * t.ry;
      const [lon, lat] = toLL.forward([X, Y]);
      const q = frame.toXY({ lat, lon });
      out.push({ x: q.x, y: q.y, z, lat, lon });
    }
  }
  return out;
}

// ------------------------------------------------------------ analysis

// Slope arrows across the green: a small plane fitted every `step` metres
// over a window `win` metres either side. Lidar on a green is accurate to roughly 5-10 cm,
// so these show the main fall lines, not every subtle break.
function slopeGrid(samples, poly, step = 5, win = 4) {
  const inside = samples.filter((s) => pointInPolygon(s, poly));
  if (!inside.length) return [];
  const xs = inside.map((s) => s.x), ys = inside.map((s) => s.y);
  const out = [];
  for (let x = Math.min(...xs) + step / 2; x < Math.max(...xs); x += step) {
    for (let y = Math.min(...ys) + step / 2; y < Math.max(...ys); y += step) {
      if (!pointInPolygon({ x, y }, poly)) continue;
      // Only green pixels: the collar and banks around a green fall away
      // steeply and would swamp the read near the edges.
      const near = inside.filter((s) => Math.abs(s.x - x) <= win && Math.abs(s.y - y) <= win);
      if (near.length < 20) continue;
      const plane = fitPlane(near);
      if (!plane) continue;
      out.push({ x, y, ...tiltOf(plane) });
    }
  }
  return out;
}

function median(arr) {
  const s = arr.slice().sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : null;
}

function elevationAt(samples, p, r = 1.5) {
  return median(samples.filter((s) => Math.abs(s.x - p.x) <= r && Math.abs(s.y - p.y) <= r).map((s) => s.z));
}

// Analyse one hole: green tilt, slope arrows, the approach in front of the
// green, and the tee-to-green elevation change.
export async function analyseHole(course, hole) {
  if (!hole.green) return { available: false, reason: 'This hole has no green on the map.' };
  const key = `${CACHE_PREFIX}${course.id}:${hole.id}`;
  try {
    const hit = JSON.parse(localStorage.getItem(key) || 'null');
    if (hit && hit.v === CACHE_VERSION) return hit.data;
  } catch { /* no cache */ }

  const { frame } = course;
  const gLL = hole.green.xy.map(frame.toLL);
  const centreLL = frame.toLL(hole.target);
  const tile = await findTile(centreLL.lat, centreLL.lon);
  if (!tile) return { available: false, reason: 'No free lidar covers this course. Canada only for now.' };

  // Approach: the 30 m of hole line in front of the green.
  const line = hole.line;
  const approachEnd = hole.green ? nearestOnLineBefore(line, hole.green.xy) : line[line.length - 1];
  const greenSamples = await readArea(tile, gLL.concat(frame.toLL(approachEnd)), frame, 32);
  const onGreen = greenSamples.filter((s) => pointInPolygon(s, hole.green.xy));
  if (onGreen.length < 20) return { available: false, reason: 'No lidar coverage on this green.' };

  const plane = fitPlane(onGreen);
  const tilt = tiltOf(plane);
  const zs = onGreen.map((s) => s.z);
  const grid = slopeGrid(greenSamples, hole.green.xy);

  const dir = unit(sub(hole.target, approachEnd));
  const corridor = greenSamples.filter((s) => {
    const v = sub(s, approachEnd);
    const along = v.x * dir.x + v.y * dir.y;
    const across = Math.abs(v.x * dir.y - v.y * dir.x);
    return along > -30 && along < 0 && across < 10 && !pointInPolygon(s, hole.green.xy);
  });
  const aPlane = corridor.length > 30 ? fitPlane(corridor) : null;

  let teeRise = null;
  const teeLL = frame.toLL(hole.tee);
  try {
    const teeSamples = await readArea(tile, [teeLL], frame, 3);
    const zt = elevationAt(teeSamples, hole.tee, 3);
    const zg = elevationAt(greenSamples, hole.target, 2);
    if (zt != null && zg != null) teeRise = zg - zt;
  } catch { /* tee outside tile */ }

  const data = {
    available: true,
    source: tile.collection === 'hrdem-mosaic-1m' ? 'NRCan HRDEM lidar, 1 m' : 'NRCan HRDEM lidar, 2 m',
    green: {
      ...tilt,
      rms: plane.rms,
      highLow: Math.max(...zs) - Math.min(...zs),
      elevation: median(zs),
      samples: onGreen.length,
    },
    grid,
    approach: aPlane ? tiltOf(aPlane) : null,
    approachFrom: approachEnd,
    teeRise,
  };
  try { localStorage.setItem(key, JSON.stringify({ v: CACHE_VERSION, data })); } catch { /* full */ }
  return data;
}

// Elevation under one point (for "plays like" from a GPS position).
export async function elevationNear(course, p) {
  const ll = course.frame.toLL(p);
  const tile = await findTile(ll.lat, ll.lon);
  if (!tile) return null;
  const samples = await readArea(tile, [ll], course.frame, 3);
  return elevationAt(samples, p, 3);
}

const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
const unit = (v) => { const l = Math.hypot(v.x, v.y) || 1; return { x: v.x / l, y: v.y / l }; };

// The point on the hole line where it enters the green (the front edge).
function nearestOnLineBefore(line, poly) {
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i];
    for (let k = 0; k <= 50; k++) {
      const p = { x: a.x + ((b.x - a.x) * k) / 50, y: a.y + ((b.y - a.y) * k) / 50 };
      if (pointInPolygon(p, poly)) return p;
    }
  }
  return line[line.length - 1];
}
