import { analyzeSwing, SOURCES } from './analysis.js';
import { coachingNotes } from './coaching.js';
import { trackVideo, loadLandmarker, POSE_CONNECTIONS } from './pose.js';
import { renderMarkdown } from './markdown.js';

const $ = (id) => document.getElementById(id);
const video = $('video');
const overlay = $('overlay');
let analysis = null;
let keyFrames = [];
let videoUrl = null;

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

  hideError();
  $('analyze').disabled = true;
  video.pause();
  video.controls = false;
  setProgress(0, 'Loading the pose model…');
  try {
    await loadLandmarker();
    const frames = await trackVideo(video, {
      start, end, fps: 30,
      onProgress: (p) => setProgress(p, `Tracking your body: ${Math.round(p * 100)}%`),
    });
    setProgress(1, 'Measuring the swing…');
    analysis = analyzeSwing(frames, { aspect: video.videoWidth / video.videoHeight, handed, view, slowMotion });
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
    out.push({ key, name, t, dataUrl: c.toDataURL('image/jpeg', 0.85) });
  }
  return out;
}

// --------------------------------------------------------------- results

function renderResults(a) {
  // Score
  $('score-value').textContent = a.score;
  $('score').style.setProperty('--pct', a.score);
  $('score').dataset.band = a.score >= 80 ? 'good' : a.score >= 60 ? 'fair' : 'work';
  $('score-text').textContent =
    a.score >= 80 ? 'A solid swing by these measures. Small refinements below.'
    : a.score >= 60 ? 'A decent base with a few clear things to work on.'
    : 'Several measures are outside the usual ranges. Start with the top three fixes.';
  $('detection-text').textContent =
    `The golfer was tracked in ${Math.round(a.detectionRate * 100)}% of frames.` +
    (a.detectionRate < 0.8 ? ' Low tracking can make the numbers unreliable: try a clip with the whole body in frame and good light.' : '');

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
  const num = (m, v) => v.toFixed(m.unit === ': 1' ? 1 : m.unit === 's' ? 2 : Math.abs(v) < 10 && v % 1 ? 1 : 0);
  const fmt = (m, v) => (m.unit === ': 1' ? `${num(m, v)} : 1` : `${num(m, v)} ${m.unit}`);
  const sourceLinks = (m) => m.sources.map((k) => SOURCES[k])
    .map((src) => `<a href="${src.url}" target="_blank" rel="noopener">${escapeHtml(src.name)}</a>`).join('; ');
  $('metrics').innerHTML = a.metrics.map((m) => `
    <tr class="${m.scored ? m.status : 'info'}">
      <td>${escapeHtml(m.label)}${m.estimate ? ' *' : ''}
        <div class="basis">${escapeHtml(m.basis)}${m.sources.length ? ` Source: ${sourceLinks(m)}.` : ''}</div></td>
      <td>${fmt(m, m.value)}</td>
      <td>${num(m, m.range[0])} to ${fmt(m, m.range[1])}</td>
      <td>${m.scored ? `<div class="meter"><div style="width:${m.score}%"></div></div>` : '<span class="hint">Not scored</span>'}</td>
    </tr>`).join('');

  $('api-key').value = getSavedKey();
  $('claude-output').hidden = true;
  $('claude-error').hidden = true;
  drawOverlay();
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
