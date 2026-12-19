// Course search and download from OpenStreetMap. Free, no API keys.
//   - Search by name: Nominatim (OpenStreetMap's own geocoder).
//   - Courses near me, and the course map itself: the Overpass API.
// Downloaded courses are cached in localStorage, so each course is fetched
// once and then works offline on the course.

import { parseOverpass } from './holes.js';

export const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];
const NOMINATIM = 'https://nominatim.openstreetmap.org/search';
const CACHE_PREFIX = 'swing.course.';
const RECENT_KEY = 'swing.recentCourses';
const CACHE_VERSION = 1;

async function overpass(query) {
  let lastErr = null;
  for (const url of OVERPASS_ENDPOINTS) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'data=' + encodeURIComponent(query),
      });
      if (!res.ok) throw new Error(`Overpass ${res.status}`);
      const json = await res.json();
      if (json.remark && /error|timed out/i.test(json.remark) && !json.elements?.length) throw new Error(json.remark);
      return json;
    } catch (e) {
      lastErr = e;
    }
  }
  throw new Error(`Couldn't reach the OpenStreetMap servers (${lastErr?.message || 'network error'}). Check your connection and try again.`);
}

function toResult(type, id, name, lat, lon, bounds, where = '') {
  return { id: `${type}/${id}`, name: name || 'Unnamed golf course', lat, lon, bounds, where };
}

// Search golf courses by name. Returns [{ id, name, where, lat, lon, bounds }].
export async function searchCourses(q) {
  const run = async (text) => {
    const url = `${NOMINATIM}?format=jsonv2&limit=20&q=${encodeURIComponent(text)}`;
    const res = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`Search failed (${res.status}).`);
    const list = await res.json();
    return list
      .filter((r) => r.category === 'leisure' && r.type === 'golf_course' && r.osm_type !== 'node')
      .map((r) => {
        const [s, n, w, e] = (r.boundingbox || []).map(Number);
        const parts = (r.display_name || '').split(', ');
        return toResult(r.osm_type, r.osm_id, r.name || parts[0], +r.lat, +r.lon, { s, w, n, e }, parts.slice(1, 4).join(', '));
      });
  };
  let out = await run(q);
  if (!out.length && !/golf/i.test(q)) out = await run(`${q} golf`);
  return out;
}

// Courses within `radiusKm` of a point, nearest first.
export async function coursesNear(lat, lon, radiusKm = 30) {
  const q = `[out:json][timeout:25];nwr["leisure"="golf_course"](around:${Math.round(radiusKm * 1000)},${lat},${lon});out tags bb 60;`;
  const json = await overpass(q);
  const res = (json.elements || [])
    .filter((e) => e.type !== 'node')
    .map((e) => {
      const b = e.bounds ? { s: e.bounds.minlat, w: e.bounds.minlon, n: e.bounds.maxlat, e: e.bounds.maxlon } : null;
      const c = b ? { lat: (b.s + b.n) / 2, lon: (b.w + b.e) / 2 } : {};
      const t = e.tags || {};
      const where = [t['addr:city'], t['addr:province'] || t['addr:state']].filter(Boolean).join(', ');
      return toResult(e.type, e.id, t.name, c.lat, c.lon, b, where);
    });
  const d = (r) => (r.lat - lat) ** 2 + ((r.lon - lon) * Math.cos((lat * Math.PI) / 180)) ** 2;
  return res.sort((a, b) => d(a) - d(b));
}

// Download one course's holes, greens, tees, fairways, bunkers and water.
export function courseQuery(result) {
  const [type, id] = result.id.split('/');
  const b = result.bounds;
  const pad = 0.002; // ~200 m, so holes drawn slightly outside the boundary still come through
  const bbox = `${b.s - pad},${b.w - pad},${b.n + pad},${b.e + pad}`;
  const self = type === 'relation' ? `relation(${id})` : `way(${id})`;
  return `[out:json][timeout:60];(${self};nwr["golf"](${bbox});way["natural"="water"](${bbox});relation["natural"="water"](${bbox}););out geom;`;
}

export async function loadCourse(result, { refresh = false } = {}) {
  if (!refresh) {
    const cached = getCached(result.id);
    if (cached) return cached;
  }
  if (!result.bounds || [result.bounds.s, result.bounds.w, result.bounds.n, result.bounds.e].some((v) => !Number.isFinite(v))) {
    throw new Error('This search result has no map area. Try another result.');
  }
  const json = await overpass(courseQuery(result));
  const record = clipToCourse(parseOverpass(json, result.id));
  if (!record.name || record.name === 'Golf course') record.name = result.name;
  record.where = result.where || '';
  record.search = { ...result };
  saveCached(record);
  return record;
}

// Drop features that belong to a neighbouring course in the same box.
export function clipToCourse(record) {
  const rings = record.boundary.filter((r) => r.length > 3);
  if (!rings.length) return record;
  const inRing = (p, ring) => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[i], b = ring[j];
      if ((a.lat > p.lat) !== (b.lat > p.lat) && p.lon < ((b.lon - a.lon) * (p.lat - a.lat)) / (b.lat - a.lat) + a.lon) inside = !inside;
    }
    return inside;
  };
  // Keep a feature if most of its points are inside the course boundary (with
  // a little slack: tees and holes are often drawn just over the line).
  const slack = 0.0004; // ~40 m
  const nearRing = (p) => rings.some((r) => inRing(p, r) || [[slack, 0], [-slack, 0], [0, slack], [0, -slack]].some(([dl, dn]) => inRing({ lat: p.lat + dl, lon: p.lon + dn * 1.4 }, r)));
  const features = record.features.filter((f) => {
    const n = f.pts.filter(nearRing).length;
    return n / f.pts.length >= 0.5;
  });
  return { ...record, features };
}

// ------------------------------------------------------------ cache

export function getCached(id) {
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + id);
    if (!raw) return null;
    const rec = JSON.parse(raw);
    return rec.v === CACHE_VERSION ? rec : null;
  } catch {
    return null;
  }
}

function saveCached(record) {
  try {
    localStorage.setItem(CACHE_PREFIX + record.id, JSON.stringify({ ...record, v: CACHE_VERSION }));
    const recent = recentCourses().filter((r) => r.id !== record.id);
    recent.unshift({ ...record.search, name: record.name, where: record.where });
    localStorage.setItem(RECENT_KEY, JSON.stringify(recent.slice(0, 8)));
  } catch {
    // Storage full or disabled: the course still works for this visit.
  }
}

export function recentCourses() {
  try {
    return JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
  } catch {
    return [];
  }
}

export function forgetCourse(id) {
  localStorage.removeItem(CACHE_PREFIX + id);
  localStorage.setItem(RECENT_KEY, JSON.stringify(recentCourses().filter((r) => r.id !== id)));
}
