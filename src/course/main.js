import { searchCourses, coursesNear, loadCourse, recentCourses, getCached } from './osm.js';
import { buildCourse, yardageBook, nearestHole, layups } from './holes.js';
import { distance, dist2d, bearing, toYards, M_PER_YD, polylineLength } from './geo.js';
import { drawHole, drawGreen, svgPointToLocal } from './render.js';
import { analyseHole, elevationNear } from './elevation.js';
import { describeTilt, puttRead, playsLike } from './slope.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const state = {
  record: null,
  course: null,
  holeIdx: 0,
  from: 'tee',
  teeChoice: {}, // hole id -> index into hole.tees, or -1 for the hole line start
  player: null, // { xy, accuracy, at }
  watchId: null,
  tap: null,
  view: null,
  units: localStorage.getItem('swing.units') || 'yd',
  slope: null,
  playerElev: null,
};

// ------------------------------------------------------------ units

const fromYds = (yd) => (yd == null ? null : state.units === 'm' ? Math.round(yd * M_PER_YD) : yd);
const fmt = (yd) => (yd == null ? '-' : String(fromYds(yd)));
const unitWord = () => (state.units === 'm' ? 'm' : 'yd');
const metresToUnit = (m) => Math.round(state.units === 'm' ? m : toYards(m));

$('units').value = state.units;
$('units').addEventListener('change', (e) => {
  state.units = e.target.value;
  localStorage.setItem('swing.units', state.units);
  render();
});

// ------------------------------------------------------------ search

function resultItem(r) {
  const li = document.createElement('li');
  const b = document.createElement('button');
  b.type = 'button';
  b.innerHTML = `<strong>${esc(r.name)}</strong>${r.where ? `<span>${esc(r.where)}</span>` : ''}${getCached(r.id) ? '<em>saved</em>' : ''}`;
  b.addEventListener('click', () => openCourse(r));
  li.appendChild(b);
  return li;
}

function showResults(list, emptyText) {
  const ul = $('results');
  ul.replaceChildren(...list.map(resultItem));
  setStatus(list.length ? '' : emptyText);
}

function setStatus(text) {
  $('search-status').hidden = !text;
  $('search-status').textContent = text || '';
}
function setSearchError(text) {
  $('search-error').hidden = !text;
  $('search-error').textContent = text || '';
}

$('search-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const q = $('q').value.trim();
  if (!q) return;
  setSearchError('');
  setStatus('Searching OpenStreetMap...');
  try {
    showResults(await searchCourses(q), 'No golf courses found with that name. Try fewer words, or "Courses near me".');
  } catch (err) {
    setStatus('');
    setSearchError(err.message);
  }
});

$('near-me').addEventListener('click', () => {
  setSearchError('');
  if (!navigator.geolocation) return setSearchError('This browser has no location access.');
  setStatus('Finding your location...');
  navigator.geolocation.getCurrentPosition(async (pos) => {
    setStatus('Looking for golf courses within 30 km...');
    try {
      const list = await coursesNear(pos.coords.latitude, pos.coords.longitude);
      showResults(list, 'No mapped golf courses within 30 km.');
    } catch (err) {
      setStatus('');
      setSearchError(err.message);
    }
  }, (err) => {
    setStatus('');
    setSearchError(locationErrorText(err));
  }, { enableHighAccuracy: false, timeout: 15000, maximumAge: 60000 });
});

function locationErrorText(err) {
  if (err.code === 1) return 'Location permission was denied. Allow location for this site in your browser settings.';
  if (err.code === 3) return 'Getting your location timed out. Try again outdoors.';
  return 'Your location is not available right now.';
}

function showRecent() {
  const list = recentCourses();
  $('recent-wrap').hidden = !list.length;
  $('recent').replaceChildren(...list.map(resultItem));
}

// ------------------------------------------------------------ course

async function openCourse(result, { refresh = false } = {}) {
  setSearchError('');
  setStatus(`Loading ${result.name}...`);
  try {
    const record = await loadCourse(result, { refresh });
    state.record = record;
    state.course = buildCourse(record);
    state.holeIdx = 0;
    state.tap = null;
    state.slope = null;
    setStatus('');
    $('finder').hidden = true;
    $('course').hidden = false;
    history.replaceState(null, '', `#${result.id}`);
    setupCourse();
    if (state.player) updatePlayerHole(true);
    render();
    window.scrollTo({ top: 0 });
  } catch (err) {
    setStatus('');
    setSearchError(err.message || String(err));
  }
}

function setupCourse() {
  const c = state.course;
  $('course-name').textContent = c.name;
  const total = c.holes.reduce((s, h) => s + h.lengthYds, 0);
  const par = c.holes.reduce((s, h) => s + (h.par || 0), 0);
  const meta = [state.record.where];
  if (c.hasHoles) meta.push(`${c.holes.length} holes${par ? `, par ${par}` : ''}, about ${fmt(total)} ${unitWord()} along the mapped hole lines`);
  meta.push(`map data from ${new Date(state.record.fetchedAt).toLocaleDateString()}`);
  $('course-meta').textContent = meta.filter(Boolean).join(' · ');

  const sel = $('hole-select');
  sel.replaceChildren(...c.holes.map((h, i) => new Option(`Hole ${h.label}${h.par ? ` · Par ${h.par}` : ''}`, String(i))));
  $('hole-nav').hidden = !c.hasHoles;

  const nh = $('no-holes');
  if (!c.hasHoles) {
    const [type, id] = (c.id || '').split('/');
    const editUrl = type && id ? `https://www.openstreetmap.org/edit?${type}=${encodeURIComponent(id)}` : 'https://www.openstreetmap.org/';
    nh.hidden = false;
    nh.innerHTML = `<h3>This course's holes aren't on OpenStreetMap yet</h3>
      <p>The map has ${c.greens.length} greens and ${c.hazards.length} bunkers or water areas, but no hole lines, so the app can't tell which green belongs to which hole.
      You can still use <strong>My location</strong> and tap any spot on the map to get the distance to it.</p>
      <p>Anyone can add the holes for free in about an hour: draw a line from each tee to its green tagged <code>golf=hole</code> with <code>ref</code> (hole number) and <code>par</code>, plus the greens and tees.
      <a href="${editUrl}" target="_blank" rel="noopener">Edit this course on OpenStreetMap</a> ·
      <a href="https://wiki.openstreetmap.org/wiki/Tag:leisure%3Dgolf_course" target="_blank" rel="noopener">How to map a golf course</a>.
      Then tap <em>Refresh map data</em> here (the main servers update within a few minutes).</p>`;
  } else {
    nh.hidden = true;
  }
}

const currentHole = () => state.course?.holes[state.holeIdx] || null;

function holeOrigin(hole) {
  if (state.from === 'gps' && state.player) return state.player.xy;
  const ti = state.teeChoice[hole.id] ?? -1;
  return ti >= 0 && hole.tees[ti] ? hole.tees[ti].c : hole.tee;
}

function selectHole(i) {
  const c = state.course;
  if (!c?.hasHoles) return;
  state.holeIdx = (i + c.holes.length) % c.holes.length;
  state.tap = null;
  state.slope = null;
  state.playerElev = null;
  render();
}

$('prev').addEventListener('click', () => selectHole(state.holeIdx - 1));
$('next').addEventListener('click', () => selectHole(state.holeIdx + 1));
$('hole-select').addEventListener('change', (e) => selectHole(parseInt(e.target.value, 10)));
$('change-course').addEventListener('click', () => {
  $('course').hidden = true;
  $('finder').hidden = false;
  history.replaceState(null, '', location.pathname);
  showRecent();
});
$('refresh-course').addEventListener('click', () => state.record && openCourse(state.record.search, { refresh: true }));

$('tee-select').addEventListener('change', (e) => {
  const h = currentHole();
  if (!h) return;
  state.teeChoice[h.id] = parseInt(e.target.value, 10);
  state.tap = null;
  render();
});

// ------------------------------------------------------------ GPS

$('from-seg').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-from]');
  if (!b) return;
  state.from = b.dataset.from;
  for (const x of $('from-seg').querySelectorAll('button')) x.setAttribute('aria-pressed', String(x === b));
  if (state.from === 'gps') startGps(); else stopGps();
  render();
});

let wakeLock = null;
function startGps() {
  if (!navigator.geolocation) {
    $('gps-status').textContent = 'This browser has no location access.';
    return;
  }
  if (state.watchId != null) return;
  $('gps-status').textContent = 'Waiting for GPS...';
  state.watchId = navigator.geolocation.watchPosition(onPosition, (err) => {
    $('gps-status').textContent = locationErrorText(err);
  }, { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 });
  // Keep the screen on while walking the course, where supported.
  navigator.wakeLock?.request('screen').then((l) => { wakeLock = l; }).catch(() => {});
}

function stopGps() {
  if (state.watchId != null) navigator.geolocation.clearWatch(state.watchId);
  state.watchId = null;
  state.player = null;
  wakeLock?.release().catch(() => {});
  wakeLock = null;
  $('gps-status').textContent = '';
}

let firstFix = true;
function onPosition(pos) {
  if (!state.course) return;
  const ll = { lat: pos.coords.latitude, lon: pos.coords.longitude };
  const prev = state.player;
  state.player = { xy: state.course.frame.toXY(ll), ll, accuracy: pos.coords.accuracy, at: Date.now() };
  if (firstFix) { updatePlayerHole(true); firstFix = false; }
  if (!prev || dist2d(prev.xy, state.player.xy) > 8) state.playerElev = null;
  render();
}

function updatePlayerHole(jump) {
  const c = state.course;
  if (!c?.hasHoles || !state.player) return;
  const h = nearestHole(c, state.player.xy);
  if (h && jump && c.holes.indexOf(h) !== state.holeIdx) {
    state.holeIdx = c.holes.indexOf(h);
    state.tap = null;
    state.slope = null;
  }
}

function gpsText() {
  if (state.from !== 'gps') return '';
  if (!state.player) return 'Waiting for GPS...';
  const c = state.course;
  const away = distance(state.player.ll, c.frame.ref);
  const acc = `GPS accurate to about ${metresToUnit(state.player.accuracy)} ${unitWord()}.`;
  if (away > 3000) return `You're ${(away / 1000).toFixed(1)} km from this course, so distances from your spot won't mean much. ${acc}`;
  const h = currentHole();
  const onHole = h && nearestHole(c, state.player.xy);
  const hint = onHole && onHole !== h ? ` You look to be on hole ${onHole.label}. <button type="button" class="link" id="go-hole">Go there</button>` : '';
  return `${acc}${hint}`;
}

document.addEventListener('click', (e) => {
  if (e.target.id === 'go-hole') {
    const h = nearestHole(state.course, state.player.xy);
    if (h) selectHole(state.course.holes.indexOf(h));
  }
});

// ------------------------------------------------------------ map taps

$('hole-svg').addEventListener('click', (e) => {
  if (!state.view || !state.course) return;
  const p = svgPointToLocal($('hole-svg'), state.view, e);
  const h = currentHole();
  const origin = h ? holeOrigin(h) : state.player?.xy;
  const parts = [];
  if (origin) parts.push(`${metresToUnit(dist2d(origin, p))}`);
  if (h?.green) parts.push(`${metresToUnit(dist2d(p, h.target))}`);
  state.tap = { point: p, text: parts.length ? parts.join(' / ') + ` ${unitWord()}` : 'Turn on My location to measure' };
  render();
});

// ------------------------------------------------------------ render

function render() {
  const c = state.course;
  if (!c) return;
  if (!c.hasHoles) return renderOverview();
  const h = currentHole();
  $('hole-select').value = String(state.holeIdx);
  const len = state.teeChoice[h.id] >= 0 && h.tees[state.teeChoice[h.id]]
    ? Math.round(toYards(polylineLength([h.tees[state.teeChoice[h.id]].c, ...h.line.slice(1)])))
    : h.lengthYds;
  $('hole-info').innerHTML = `<strong>Hole ${esc(h.label)}</strong>${h.par ? ` · Par ${h.par}` : ''} · ${fmt(len)} ${unitWord()}${h.handicap ? ` · Index ${h.handicap}` : ''}${h.name ? ` · ${esc(h.name)}` : ''}`;

  // Tee boxes
  const ts = $('tee-select');
  ts.hidden = state.from === 'gps' || h.tees.length < 2;
  if (!ts.hidden) {
    const opts = [new Option('Mapped tee', '-1')];
    h.tees
      .map((t, i) => ({ t, i, d: dist2d(t.c, h.target) }))
      .sort((a, b) => b.d - a.d)
      .forEach(({ t, i, d }, n) => opts.push(new Option(`${t.tee ? t.tee + ' tee' : `Tee ${n + 1}`} (${metresToUnit(d)} ${unitWord()})`, String(i))));
    ts.replaceChildren(...opts);
    ts.value = String(state.teeChoice[h.id] ?? -1);
  }

  const origin = holeOrigin(h);
  const marks = (state.units === 'm' ? [100, 150, 200].map((m) => m / M_PER_YD) : [100, 150, 200]);
  const book = yardageBook(h, origin);
  const lays = layups(h, origin, marks).map((l) => ({ ...l, toGreenYds: Math.round(state.units === 'm' ? l.toGreenYds * M_PER_YD : l.toGreenYds), fromPlayer: Math.round(toYards(l.fromPlayer)) }));
  $('y-front').textContent = fmt(book.front);
  $('y-centre').textContent = fmt(book.centre);
  $('y-back').textContent = fmt(book.back);
  $('gps-status').innerHTML = gpsText();

  $('hazards').innerHTML = book.hazards.length
    ? book.hazards.map((z) => `<li><span>${z.kind === 'water' ? 'Water' : z.nearGreen ? 'Greenside bunker' : 'Bunker'}, ${z.side}</span><span>${fmt(z.reach)} to reach · ${fmt(z.carry)} to carry</span></li>`).join('')
    : '<li class="hint">No mapped hazards ahead.</li>';
  $('layups').innerHTML = lays.length
    ? lays.map((l) => `<li><span>Leave ${l.toGreenYds} ${unitWord()} in</span><span>hit ${fmt(l.fromPlayer)}</span></li>`).join('')
    : '<li class="hint">Inside 100 to the green.</li>';

  state.view = drawHole($('hole-svg'), c, h, {
    origin,
    book: { ...book, layups: lays },
    player: state.player?.xy,
    playerAccuracy: state.player?.accuracy,
    tap: state.tap,
  });

  renderSlope(h, book);
}

function renderOverview() {
  const c = state.course;
  const pts = c.features.flatMap((f) => f.xy).concat(c.boundary.flat());
  const ys = pts.map((p) => p.y), xs = pts.map((p) => p.x);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const fake = {
    line: [{ x: cx, y: Math.min(...ys) }, { x: cx, y: Math.max(...ys) }],
    tee: { x: cx, y: Math.min(...ys) },
    target: { x: cx, y: Math.max(...ys) },
    green: null, tees: [], hazards: [],
    extent: pts.concat(state.player ? [state.player.xy] : []),
  };
  $('y-front').textContent = '-';
  $('y-back').textContent = '-';
  $('y-centre').textContent = state.tap && state.player ? String(metresToUnit(dist2d(state.player.xy, state.tap.point))) : '-';
  $('gps-status').innerHTML = gpsText() || 'Turn on My location, then tap the map to measure to any point.';
  $('hazards').innerHTML = '<li class="hint">Needs mapped holes.</li>';
  $('layups').innerHTML = '<li class="hint">Needs mapped holes.</li>';
  $('tee-select').hidden = true;
  state.view = drawHole($('hole-svg'), c, fake, {
    origin: state.player?.xy || fake.tee,
    hasOrigin: !!state.player,
    book: { layups: [], hazards: [] },
    player: state.player?.xy,
    playerAccuracy: state.player?.accuracy,
    tap: state.tap,
  });
  $('green-svg').replaceChildren();
  $('green-read').innerHTML = '<p class="hint">Green reads need the greens to be linked to holes on the map.</p>';
  $('plays-like').hidden = true;
}

let slopeReq = 0;
function renderSlope(h, book) {
  const c = state.course;
  if (state.slope && state.slope.holeId === h.id) {
    showSlope(h, state.slope.data, book);
    return;
  }
  drawGreen($('green-svg'), c, h, null);
  $('green-read').innerHTML = '<p class="hint">Loading lidar slope data...</p>';
  $('plays-like').hidden = true;
  const req = ++slopeReq;
  analyseHole(c, h)
    .then((data) => {
      if (req !== slopeReq) return;
      state.slope = { holeId: h.id, data };
      showSlope(h, data, book);
    })
    .catch((err) => {
      if (req !== slopeReq) return;
      state.slope = { holeId: h.id, data: { available: false, reason: `Couldn't load slope data (${err.message}).` } };
      showSlope(h, state.slope.data, book);
    });
}

let elevReq = 0;
function showSlope(h, data, book) {
  const c = state.course;
  drawGreen($('green-svg'), c, h, data);
  if (!data.available) {
    $('green-read').innerHTML = `<p class="hint">${esc(data.reason)}</p>`;
    $('plays-like').hidden = true;
    return;
  }
  const playBearing = bearing(c.frame.toLL(data.approachFrom), c.frame.toLL(h.target));
  const d = describeTilt(data.green, playBearing);
  const putt = puttRead(data.green, playBearing);
  const approach = data.approach ? describeTilt(data.approach, playBearing) : null;
  const cm = (m) => (state.units === 'm' ? `${Math.round(m * 100)} cm` : `${Math.round(m / 0.3048 * 12)} in`);
  $('green-read').innerHTML = `
    <p class="read-main">${esc(d.text)} <span class="pct">${data.green.pct.toFixed(1)}%</span></p>
    <p>${esc(putt)} <span class="hint">(putting from the front of the green towards the back)</span></p>
    <p>About ${cm(data.green.highLow)} between the high and low points of the green.</p>
    ${approach ? `<p><strong>Approach:</strong> ${esc(approach.text.replace('slope', 'slope in the last 30 m'))}${approach.away < -2 ? ', so it runs up to the green and can stop balls short' : approach.away > 2 ? ', so it feeds balls onto the green' : ''}.</p>` : ''}
    <p class="hint">Arrows point downhill. Drawn from the ${esc(data.source)} terrain model, viewed from the fairway. It catches the main tilt, not small breaks, and may be a few years older than the current green.</p>`;

  // Plays-like from the tee or the player
  const pl = $('plays-like');
  const showRise = (rise, from) => {
    if (rise == null || book.centre == null) { pl.hidden = true; return; }
    const adj = playsLike(book.centre, rise);
    const upDown = Math.abs(rise) < 1 ? 'about level with' : rise > 0 ? `${metresToUnit(Math.abs(rise))} ${unitWord()} above` : `${metresToUnit(Math.abs(rise))} ${unitWord()} below`;
    pl.hidden = false;
    pl.innerHTML = `Green is ${upDown} ${from}. Plays like <strong>${fmt(adj)}</strong> to the centre <span class="hint">(rule of thumb, before wind)</span>.`;
  };
  if (state.from === 'gps' && state.player) {
    if (state.playerElev?.holeId === h.id) showRise(data.green.elevation - state.playerElev.z, 'you');
    else {
      pl.hidden = true;
      const req = ++elevReq;
      elevationNear(c, state.player.xy).then((z) => {
        if (req !== elevReq || z == null) return;
        state.playerElev = { holeId: h.id, z };
        showRise(data.green.elevation - z, 'you');
      }).catch(() => {});
    }
  } else if ((state.teeChoice[h.id] ?? -1) < 0) {
    showRise(data.teeRise, 'the tee');
  } else {
    pl.hidden = true;
  }
}

// ------------------------------------------------------------ start

showRecent();
const hash = decodeURIComponent(location.hash.slice(1));
if (hash) {
  const r = recentCourses().find((x) => x.id === hash);
  if (r) openCourse(r);
}
