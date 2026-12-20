import { analyzeSwing, remeasureWithBall, SOURCES } from './analysis.js';
import { coachingNotes } from './coaching.js';
import { trackVideo, grabGrayFrames, loadLandmarker, detectFrameRate, POSE_CONNECTIONS } from './pose.js';
import { renderMarkdown } from './markdown.js';
import { CLUBS, LEVELS, CLUB_BY_ID } from './clubs.js';
import { trackBall } from './ball.js';
import { ballSearchSetup, measureLaunch, evaluateShot, overallScore, explainMismatch, CONTACT_TIPS, toNormalized } from './shot.js';

const $ = (id) => document.getElementById(id);
const video = $('video');
const overlay = $('overlay');
let analysis = null;
let keyFrames = [];
let videoUrl = null;

// ------------------------------------------------------- club and level

const PREFS = 'swinganalysis.prefs';
const prefs = JSON.parse(localStorage.getItem(PREFS) ?? '{}');
$('club').innerHTML = CLUBS.map((c) => `<option value="${c.id}">${escapeHtml(c.label)}</option>`).join('');
$('level').innerHTML = LEVELS.map((l) => `<option value="${l.id}">${escapeHtml(l.label)}</option>`).join('');
$('club').value = prefs.club ?? '7i';
$('level').value = prefs.level ?? 'm2';
for (const id of ['club', 'level']) {
  $(id).addEventListener('change', () => {
    prefs[id] = $(id).value;
    localStorage.setItem(PREFS, JSON.stringify(prefs));
  });
}

// ------------------------------------------------------------ file input

function loadFile(file) {
  if (!file || !file.type.startsWith('video/')) {
    showError('Please choose a video file.');
    return;
  }
  if (videoUrl) URL.revokeObjectURL(videoUrl);
  videoUrl = URL.createObjectURL(file);
  $('analyze').disabled = true; // until the video's length is known
  video.src = videoUrl;
  video.controls = true;
  $('drop-text').innerHTML = `<strong>${escapeHtml(file.name)}</strong> · choose another`;
  $('preview').hidden = false;
  $('results').hidden = true;
  analysis = null;
  hideError();
  // Start downloading the pose model while the user sets options.
  loadLandmarker().catch(() => {});
}

$('file').addEventListener('change', (e) => loadFile(e.target.files[0]));
const drop = $('drop');
drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (e) => {
  e.preventDefault();
  drop.classList.remove('over');
  loadFile(e.dataTransfer.files[0]);
});

video.addEventListener('loadedmetadata', () => {
  $('start').value = '0';
  $('end').value = Math.min(video.duration, 10).toFixed(1);
  $('start').max = $('end').max = video.duration.toFixed(1);
  $('analyze').disabled = false;
  sizeOverlay();
});
$('set-start').addEventListener('click', () => ($('start').value = video.currentTime.toFixed(1)));
$('set-end').addEventListener('click', () => ($('end').value = video.currentTime.toFixed(1)));

// ------------------------------------------------------------- analysis

$('analyze').addEventListener('click', async () => {
  const start = Math.max(0, parseFloat($('start').value) || 0);
  const end = Math.min(video.duration, parseFloat($('end').value) || video.duration);
  if (!(end - start > 0.5)) return showError('Pick a window of at least half a second.');
  const handed = document.querySelector('input[name=handed]:checked').value;
  const view = document.querySelector('input[name=view]:checked').value;
  const slowMotion = parseFloat($('slowmo').value) || 1;
  const club = $('club').value;
  const level = $('level').value;
  const carryIn = parseFloat($('carry').value);
  const manual = { contact: $('contact').value || null, carry: Number.isFinite(carryIn) && carryIn > 0 ? carryIn : null };

  hideError();
  $('analyze').disabled = true;
  video.pause();
  video.controls = false;
  setProgress(0, 'Loading the pose model…');
  try {
    await loadLandmarker();
    // Sample every frame the video has, up to 60 a second: a tour downswing
    // is only about 0.25 s, so fewer frames can't time it, and asking for
    // more than the video has reads frames twice, which skews the timing.
    const nativeFps = await detectFrameRate(video, { from: start });
    const frames = await trackVideo(video, {
      start, end, fps: Math.min(60, nativeFps),
      onProgress: (p) => setProgress(p * 0.85, `Tracking your body: ${Math.round(p * 100)}%`),
    });
    setProgress(0.85, 'Measuring the swing…');
    let a = analyzeSwing(frames, { aspect: video.videoWidth / video.videoHeight, handed, view, slowMotion, club });
    setProgress(0.88, 'Looking for the ball…');
    const ball = await findTheBall(a, { start, end, slowMotion });
    const launch = measureLaunch(ball.track, { view, pxPerM: ball.setup?.pxPerM, slowMotion, handed });
    a = remeasureWithBall(a, { impactIndex: ball.impactIndex });
    const shot = evaluateShot({ clubId: club, levelId: level, launch, manual });
    a.ball = ball;
    a.sampleFps = Math.min(60, nativeFps);
    a.shot = shot;
    a.overall = overallScore(a.score, shot.score);
    a.mismatch = explainMismatch(a.score, shot, a.metrics);
    analysis = a;
    window.__swing = { frames, analysis }; // handy for debugging in the console
    keyFrames = await captureKeyFrames(analysis);
    renderResults(analysis);
    $('progress').hidden = true;
    $('results').hidden = false;
    $('results').scrollIntoView({ behavior: 'smooth' });
  } catch (err) {
    console.error(err);
    $('progress').hidden = true;
    showError(err.message || String(err));
  } finally {
    $('analyze').disabled = false;
    video.controls = true;
  }
});

/**
 * Second pass over the video for the ball: a few frames at address, a
 * light sampling up to impact (to follow the ball if the camera drifts),
 * then every frame we can get for a short while after impact.
 */
async function findTheBall(a, { start, end, slowMotion }) {
  const s = a.series;
  const tA = s[a.phases.address].t, tI = s[a.phases.impact].t;
  const times = [];
  for (let k = -2; k <= 2; k++) times.push(tA + k / 30);
  for (let t = tA + 0.1; t < tI - 0.25; t += 0.1) times.push(t);
  // Real-time video rarely goes past 60 fps; slow motion stretches the flight.
  const after = Math.min(3, 0.5 * slowMotion + 0.2);
  for (let t = tI - 0.25; t <= Math.min(end, tI + after); t += 1 / 60) times.push(t);
  const clean = [...new Set(times.filter((t) => t >= start && t <= end).map((t) => Math.round(t * 1000) / 1000))].sort((p, q) => p - q);
  const gray = await grabGrayFrames(video, clean, {
    maxWidth: 960,
    onProgress: (p) => setProgress(0.88 + 0.12 * p, `Looking for the ball: ${Math.round(p * 100)}%`),
  });
  if (gray.length < 8) return { track: null, gray: [] };
  const { w, h } = gray[0];
  const setup = ballSearchSetup(a, w, h);
  const nearest = (t) => gray.reduce((b, f, i) => (Math.abs(f.t - t) < Math.abs(gray[b].t - t) ? i : b), 0);
  const maxSpeedPx = (90 / Math.max(1, slowMotion)) * setup.pxPerM / 60 * 1.5;
  const track = trackBall(gray, {
    roi: setup.roi, avoid: setup.avoid, prefer: setup.prefer, expectedR: setup.expectedR, address: nearest(tA), impact: nearest(tI),
    exclude: (i) => setup.bodyBox(gray[i].t), maxSpeedPx,
  });
  // The frame before the ball left is impact; map it back to the pose frames.
  let impactIndex = null;
  if (track.found && track.leaveIndex > 0) {
    const tImpact = gray[track.leaveIndex - 1].t;
    impactIndex = s.reduce((b, f, i) => (Math.abs(f.t - tImpact) < Math.abs(s[b].t - tImpact) ? i : b), 0);
  }
  return {
    track, setup, impactIndex, w, h,
    normalized: track.ball ? toNormalized(track.ball, w, h) : null,
    flight: track.points.map((p) => ({ t: p.t, ...toNormalized(p, w, h) })),
  };
}

function setProgress(fraction, text) {
  $('progress').hidden = false;
  $('progress-bar').style.width = `${Math.round(fraction * 100)}%`;
  $('progress-text').textContent = text;
}

// ---------------------------------------------------- skeleton drawing

function drawSkeleton(ctx, lm, w, h, { lineWidth = 3 } = {}) {
  ctx.lineWidth = lineWidth;
  ctx.strokeStyle = 'rgba(80, 230, 140, 0.9)';
  ctx.fillStyle = '#ffffff';
  for (const { start, end } of POSE_CONNECTIONS) {
    if (start < 11 || end < 11) continue; // skip face points
    ctx.beginPath();
    ctx.moveTo(lm[start].x * w, lm[start].y * h);
    ctx.lineTo(lm[end].x * w, lm[end].y * h);
    ctx.stroke();
  }
  for (const i of [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28]) {
    ctx.beginPath();
    ctx.arc(lm[i].x * w, lm[i].y * h, lineWidth * 1.2, 0, Math.PI * 2);
    ctx.fill();
  }
}

function sizeOverlay() {
  const r = video.getBoundingClientRect();
  overlay.width = r.width * devicePixelRatio;
  overlay.height = r.height * devicePixelRatio;
  overlay.style.width = `${r.width}px`;
  overlay.style.height = `${r.height}px`;
  drawOverlay();
}
window.addEventListener('resize', sizeOverlay);

/** Draw the tracked skeleton for the frame nearest the video's current time. */
function drawOverlay() {
  const ctx = overlay.getContext('2d');
  ctx.clearRect(0, 0, overlay.width, overlay.height);
  if (!analysis) return;
  const t = video.currentTime;
  const s = analysis.series;
  if (t < s[0].t - 0.05 || t > s[s.length - 1].t + 0.05) return;
  let best = 0;
  for (let i = 1; i < s.length; i++) if (Math.abs(s[i].t - t) < Math.abs(s[best].t - t)) best = i;
  // The video is letterboxed inside its element (object-fit: contain).
  const { x, y, w, h } = videoContentBox(overlay.width, overlay.height);
  ctx.save();
  ctx.translate(x, y);
  drawSkeleton(ctx, analysis.track[best].lm, w, h, { lineWidth: 2.5 * devicePixelRatio });
  ctx.restore();
}

function videoContentBox(boxW, boxH) {
  const ar = video.videoWidth / video.videoHeight;
  let w = boxW, h = boxW / ar;
  if (h > boxH) { h = boxH; w = boxH * ar; }
  return { x: (boxW - w) / 2, y: (boxH - h) / 2, w, h };
}

const tick = () => { drawOverlay(); video.requestVideoFrameCallback?.(tick); };
if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(tick);
video.addEventListener('timeupdate', drawOverlay);
video.addEventListener('seeked', drawOverlay);

// ------------------------------------------------------------ key frames

const PHASES = [
  ['address', 'Address'],
  ['top', 'Top of backswing'],
  ['impact', 'Impact'],
  ['finish', 'Finish'],
];

async function captureKeyFrames(a) {
  const out = [];
  const maxW = 480;
  const scale = Math.min(1, maxW / video.videoWidth);
  for (const [key, name] of PHASES) {
    const i = a.phases[key];
    const t = a.series[i].t;
    await new Promise((resolve) => {
      const done = () => { video.removeEventListener('seeked', done); resolve(); };
      video.addEventListener('seeked', done);
      video.currentTime = t;
    });
    const c = document.createElement('canvas');
    c.width = Math.round(video.videoWidth * scale);
    c.height = Math.round(video.videoHeight * scale);
    const ctx = c.getContext('2d');
    ctx.drawImage(video, 0, 0, c.width, c.height);
    drawSkeleton(ctx, a.track[i].lm, c.width, c.height, { lineWidth: Math.max(2, c.width / 160) });
    drawBall(ctx, a, key, c.width, c.height);
    out.push({ key, name, t, dataUrl: c.toDataURL('image/jpeg', 0.85) });
  }
  return out;
}

function drawBall(ctx, a, key, w, h) {
  const b = a.ball?.normalized;
  if (!b) return;
  ctx.strokeStyle = '#ffd400';
  ctx.lineWidth = Math.max(2, w / 200);
  const r = Math.max(6, (a.ball.track.ball.r / a.ball.w) * w * 2.2);
  if (key === 'address' || key === 'impact') {
    ctx.beginPath(); ctx.arc(b.x * w, b.y * h, r, 0, Math.PI * 2); ctx.stroke();
  }
  if (key === 'impact' || key === 'finish') {
    ctx.fillStyle = '#ffd400';
    for (const p of a.ball.flight) { ctx.beginPath(); ctx.arc(p.x * w, p.y * h, r / 2.5, 0, Math.PI * 2); ctx.fill(); }
  }
}

// --------------------------------------------------------------- results

function renderResults(a) {
  // Score
  const band = (v) => (v >= 80 ? 'good' : v >= 60 ? 'fair' : 'work');
  const hasShot = a.shot.score != null;
  $('score-value').textContent = a.overall ?? '–';
  $('score').style.setProperty('--pct', a.overall ?? 0);
  $('score').dataset.band = band(a.overall ?? 0);
  $('score-title').textContent = hasShot ? 'Overall score' : 'Swing score';
  $('swing-score').textContent = a.score ?? 'n/a';
  $('shot-score').textContent = hasShot ? a.shot.score : 'n/a';
  $('club-name').textContent = `${CLUB_BY_ID[a.options.club].label}, compared with ${a.shot.ref.level.label.replace(/^(Men|Women)/, (c) => c.toLowerCase())}`;
  const scored = a.metrics.filter((m) => m.scored).length;
  $('score-text').textContent = a.overall == null
    ? 'The body was not tracked clearly enough to score this swing. Film with the whole body in frame, in good light, with the camera still.'
    : `The swing is judged on ${scored} key feature${scored === 1 ? '' : 's'} for this camera view. ` +
    (a.overall >= 80 ? 'A solid swing and shot by these measures.'
      : a.overall >= 60 ? 'A decent base with a few clear things to work on.'
      : 'Several measures are outside the usual ranges. Start with the top three fixes.') +
    (hasShot ? ' The shot counts for 60% of the overall score and the swing for 40%.' : ' No shot result was available, so this is the swing alone. Add the strike or carry above for a shot score.');
  $('detection-text').textContent =
    `The golfer was tracked in ${Math.round(a.detectionRate * 100)}% of frames.` +
    (a.detectionRate < 0.8 ? ' Low tracking can make the numbers unreliable: try a clip with the whole body in frame and good light.' : '');

  // Swing vs shot
  const mm = a.mismatch;
  $('mismatch').hidden = !mm;
  if (mm) {
    $('mismatch').innerHTML = `<h2>${mm.kind === 'swing-better' ? 'Good swing numbers, poor shot' : 'Better shot than the swing numbers'}</h2>
      <p>${escapeHtml(mm.text)}</p>
      ${mm.causes.length ? `<ul>${mm.causes.map((c) => `<li><strong>${escapeHtml(c.label)}.</strong> ${escapeHtml(c.text)}</li>`).join('')}</ul>` : ''}`;
  }

  renderShot(a);

  // Key frames
  $('keyframes').innerHTML = '';
  for (const f of keyFrames) {
    const fig = document.createElement('figure');
    fig.innerHTML = `<img alt="${f.name}" src="${f.dataUrl}" /><figcaption>${f.name}<span>${f.t.toFixed(2)} s</span></figcaption>`;
    fig.addEventListener('click', () => { video.pause(); video.currentTime = f.t; $('preview').scrollIntoView({ behavior: 'smooth' }); });
    $('keyframes').append(fig);
  }

  renderChart(a);

  // Notes
  const notes = coachingNotes(a.metrics);
  const li = (n) => `<li><strong>${escapeHtml(n.label)}.</strong> ${escapeHtml(n.text)}</li>`;
  $('notes').innerHTML = `
    ${notes.topThree.length ? `<h3>Top things to fix first</h3><ol>${notes.topThree.map(li).join('')}</ol>` : '<p>Nothing stands out as needing a fix. Nice swing.</p>'}
    ${notes.fixes.length > 3 ? `<h3>Also worth a look</h3><ul>${notes.fixes.slice(3).map(li).join('')}</ul>` : ''}
    ${notes.strengths.length ? `<h3>What you do well</h3><ul>${notes.strengths.map(li).join('')}</ul>` : ''}`;

  // Metrics table
  const num = (m, v) => v.toFixed(m.unit === ': 1' ? 1 : 0);
  const fmt = (m, v) => (m.unit === ': 1' ? `${num(m, v)} : 1` : `${num(m, v)} ${m.unit}`);
  const sourceLinks = (m) => m.sources.map((k) => SOURCES[k])
    .map((src) => `<a href="${src.url}" target="_blank" rel="noopener">${escapeHtml(src.name)}</a>`).join('; ');
  $('metrics').innerHTML = a.metrics.map((m) => `
    <tr class="${m.scored ? m.status : 'info'}">
      <td>${escapeHtml(m.label)}${m.strike ? '<span class="tag">strike</span>' : ''}
        <div class="basis">${m.detail ? `${escapeHtml(m.detail)} ` : ''}${escapeHtml(m.basis)}${m.sources.length ? ` Source: ${sourceLinks(m)}.` : ''}</div></td>
      <td>${escapeHtml(m.display ?? fmt(m, m.value))}</td>
      <td>${escapeHtml(m.target ?? `${num(m, m.range[0])} to ${fmt(m, m.range[1])}`)}</td>
      <td>${m.scored ? `<div class="meter"><div style="width:${m.score}%"></div></div>` : `<span class="hint">Not scored. ${escapeHtml(m.unscoredReason ?? '')}</span>`}</td>
    </tr>`).join('');

  $('api-key').value = getSavedKey();
  $('claude-output').hidden = true;
  $('claude-error').hidden = true;
  drawOverlay();
}

function metricRow(m) {
  const num = (v) => v.toFixed(m.unit === '°' ? 1 : 0);
  const val = m.display ?? `${num(m.value)} ${m.unit}`;
  const target = m.range ? `${num(m.range[0])} to ${num(m.range[1])} ${m.unit}` : 'Solid';
  const src = (m.sources ?? []).map((k) => SOURCES[k]).filter(Boolean)
    .map((x) => `<a href="${x.url}" target="_blank" rel="noopener">${escapeHtml(x.name)}</a>`).join('; ');
  return `<tr class="${m.scored ? m.status : 'info'}">
    <td>${escapeHtml(m.label)}<div class="basis">${escapeHtml(m.basis ?? '')}${src ? ` Source: ${src}.` : ''}</div></td>
    <td>${escapeHtml(val)}</td><td>${escapeHtml(target)}</td>
    <td>${m.scored ? `<div class="meter"><div style="width:${m.score}%"></div></div>` : '<span class="hint">Not scored</span>'}</td></tr>`;
}

function renderShot(a) {
  const { shot, ball } = a;
  const t = ball.track;
  const view = a.options.view;
  let status;
  if (!t) status = 'The ball could not be looked for in this clip.';
  else if (!t.ball) status = 'No ball was found near your feet at address, so the shot is scored from what you entered only. Keep the ball in view and in focus.';
  else if (t.stayed) status = 'The ball was found at address but did not move in the clip.';
  else {
    status = `Ball found at address and seen leaving at ${ball.track.leaveIndex >= 0 ? `${(a.series[a.phases.impact].t).toFixed(2)} s` : 'impact'}`;
    status += a.phases.impactFromBall ? ', which also sets the exact impact frame for the swing timing.'
      : view !== 'face-on' ? '. Down the line the club hides the ball just before it is struck, so impact is timed from your hands instead.' : '.';
    status += t.points.length ? ` Followed for ${t.points.length} frame${t.points.length > 1 ? 's' : ''}.` : ' Its flight was too fast to follow at this frame rate.';
    if (view !== 'face-on') status += ' From down the line the ball flies away from the camera, so launch angle and speed can only be measured face-on.';
    else if (!Number.isFinite(shot.ballSpeed)) status += ' Ball speed needs the ball in at least two frames: slow motion (120 or 240 fps) helps a lot.';
  }
  const rows = [...shot.notes.map((n) => `${escapeHtml(n)} `)];
  $('ball-status').innerHTML = escapeHtml(status) + (rows.length ? `<br>${rows.join('')}` : '');
  $('shot-metrics').innerHTML = shot.metrics.length ? shot.metrics.map(metricRow).join('')
    : '<tr><td colspan="4" class="hint">Nothing to score yet. Pick the strike or enter the carry before analyzing, or film face-on with the ball in view.</td></tr>';
  $('contact-tip').textContent = shot.contact && shot.contact !== 'solid' ? CONTACT_TIPS[shot.contact] : '';
  renderFlight(shot);
}

function renderFlight(shot) {
  const W = 720, H = 220, pad = 30;
  const ref = shot.ref;
  const you = shot.flight?.path;
  const manualCarry = shot.carrySource === 'you' ? shot.carry : null;
  const maxX = Math.max(ref.carry, ref.modelCarry, you ? shot.flight.carry : 0, manualCarry ?? 0) * 1.08;
  const maxY = Math.max(ref.apex, you ? shot.flight.apex : 0) * 1.25 || 10;
  const X = (x) => pad + (x / maxX) * (W - 2 * pad);
  const Y = (y) => H - pad - (y / maxY) * (H - 2 * pad);
  const line = (path) => path.map((p) => `${X(p.x).toFixed(1)},${Y(p.y).toFixed(1)}`).join(' ');
  const parts = [`<line class="ground" x1="${pad}" x2="${W - pad}" y1="${Y(0)}" y2="${Y(0)}" />`,
    `<polyline class="ref" points="${line(ref.path)}" />`,
    `<text x="${X(ref.modelCarry)}" y="${Y(0) + 16}" text-anchor="middle">${escapeHtml(ref.level.label)}: ${Math.round(ref.carry)} yd</text>`];
  if (you) {
    parts.push(`<polyline class="you" points="${line(you)}" />`,
      `<text x="${X(shot.flight.carry)}" y="${Y(shot.flight.apex) - 6}" text-anchor="middle">You (estimated): ${Math.round(shot.flight.carry)} yd</text>`);
  } else if (manualCarry) {
    parts.push(`<circle cx="${X(manualCarry)}" cy="${Y(0)}" r="6" fill="var(--accent)" />`,
      `<text x="${X(manualCarry)}" y="${Y(0) - 12}" text-anchor="middle">You: ${Math.round(manualCarry)} yd</text>`);
  }
  $('flight-chart').innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Ball flight compared with the reference">${parts.join('')}</svg>
    <p class="hint">Dashed: modelled flight of a typical ${escapeHtml(ref.club.label.toLowerCase())} for ${escapeHtml(ref.level.label.replace(/^(Men|Women)/, (c) => c.toLowerCase()))}${ref.estimated ? ' (partly estimated, see the data library)' : ''}. ${you ? 'Solid: your shot flown with the launch angle and ball speed measured from the video, and spin assumed from the club.' : ''}</p>`;
}

function renderChart(a) {
  const W = 720, H = 200, pad = 28;
  const s = a.series;
  const t0 = s[0].t, t1 = s[s.length - 1].t;
  const vals = s.map((p) => p.handHeight);
  const lo = Math.min(...vals), hi = Math.max(...vals);
  const X = (t) => pad + ((t - t0) / (t1 - t0 || 1)) * (W - 2 * pad);
  const Y = (v) => H - pad - ((v - lo) / (hi - lo || 1)) * (H - 2 * pad);
  const line = s.map((p) => `${X(p.t).toFixed(1)},${Y(p.handHeight).toFixed(1)}`).join(' ');
  const marks = PHASES.map(([key, name]) => {
    const p = s[a.phases[key]];
    const x = X(p.t);
    return `<line x1="${x}" x2="${x}" y1="${pad - 8}" y2="${H - pad}" class="mark" />
      <circle cx="${x}" cy="${Y(p.handHeight)}" r="4" class="dot" />
      <text x="${x}" y="${pad - 12}" text-anchor="middle">${name.split(' ')[0]}</text>`;
  }).join('');
  const zero = lo < 0 && hi > 0 ? `<line x1="${pad}" x2="${W - pad}" y1="${Y(0)}" y2="${Y(0)}" class="zero" /><text x="${W - pad}" y="${Y(0) - 4}" text-anchor="end" class="small">shoulder height</text>` : '';
  $('chart').innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Hand height through the swing">
    ${zero}<polyline points="${line}" class="path" />${marks}
    <text x="${pad}" y="${H - 8}" class="small">${t0.toFixed(1)} s</text>
    <text x="${W - pad}" y="${H - 8}" text-anchor="end" class="small">${t1.toFixed(1)} s</text>
  </svg>`;
}

// ------------------------------------------------------------- Claude

$('ask-claude').addEventListener('click', async () => {
  const apiKey = $('api-key').value.trim();
  $('claude-error').hidden = true;
  if (!apiKey) { $('claude-error').textContent = 'Paste an Anthropic API key first.'; $('claude-error').hidden = false; return; }
  if (!analysis) return;
  saveKey(apiKey);
  const btn = $('ask-claude');
  btn.disabled = true;
  btn.textContent = 'Claude is reviewing…';
  try {
    // Loaded on demand so the SDK isn't downloaded unless it's used.
    const { askClaude } = await import('./claude.js');
    const text = await askClaude({ apiKey, analysis, keyFrames });
    $('claude-output').innerHTML = renderMarkdown(text);
    $('claude-output').hidden = false;
  } catch (err) {
    console.error(err);
    $('claude-error').textContent = err.status === 401 ? 'That API key was not accepted.' : (err.message || String(err));
    $('claude-error').hidden = false;
  } finally {
    btn.disabled = false;
    btn.textContent = 'Get coaching notes';
  }
});

// ---------------------------------------------------------------- utils

const KEY_STORAGE = 'swinganalysis.anthropicKey';
function getSavedKey() { return localStorage.getItem(KEY_STORAGE) ?? ''; }
function saveKey(key) { localStorage.setItem(KEY_STORAGE, key); }

function showError(msg) { $('error').textContent = msg; $('error').hidden = false; }
function hideError() { $('error').hidden = true; }
function escapeHtml(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
