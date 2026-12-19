// Pure swing-analysis functions. No DOM or MediaPipe here, so this file runs
// in Node for tests as well as in the browser.
//
// Input: an array of frames, one per sampled video frame:
//   { t: seconds, lm: [33 x {x, y, z, visibility}] | null, world: [33 x {x, y, z}] | null }
// `lm` are MediaPipe normalized image landmarks (0..1, y grows downward).
// `world` are MediaPipe world landmarks in metres, centred on the hips.
//
// Every number this file produces comes from a single 2D video, so treat it
// as an estimate. Rotation in particular relies on MediaPipe's depth guess.

export const LM = {
  NOSE: 0,
  L_SHOULDER: 11, R_SHOULDER: 12,
  L_ELBOW: 13, R_ELBOW: 14,
  L_WRIST: 15, R_WRIST: 16,
  L_HIP: 23, R_HIP: 24,
  L_KNEE: 25, R_KNEE: 26,
  L_ANKLE: 27, R_ANKLE: 28,
};

// GUESS: average adult distance from mid-hip to mid-shoulder. Used only to
// turn "fraction of torso length" into an approximate centimetre figure.
export const TORSO_CM = 50;

const N_LANDMARKS = 33;

// ---------------------------------------------------------------- helpers

const deg = (r) => (r * 180) / Math.PI;
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: ((a.z ?? 0) + (b.z ?? 0)) / 2 });
const dist2 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function median(values) {
  const v = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!v.length) return NaN;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

/** Angle ABC in degrees, in 3D. */
export function jointAngle(a, b, c) {
  const v1 = { x: a.x - b.x, y: a.y - b.y, z: (a.z ?? 0) - (b.z ?? 0) };
  const v2 = { x: c.x - b.x, y: c.y - b.y, z: (c.z ?? 0) - (b.z ?? 0) };
  const dot = v1.x * v2.x + v1.y * v2.y + v1.z * v2.z;
  const n = Math.hypot(v1.x, v1.y, v1.z) * Math.hypot(v2.x, v2.y, v2.z);
  if (!n) return NaN;
  return deg(Math.acos(Math.max(-1, Math.min(1, dot / n))));
}

/** Yaw (degrees) of the line from landmark a to b, seen from above (x-z plane). */
export function yaw(a, b) {
  return deg(Math.atan2((b.z ?? 0) - (a.z ?? 0), b.x - a.x));
}

/** Smallest absolute difference between two angles in degrees (0..180). */
export function angleDiff(a, b) {
  let d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

// ------------------------------------------------- cleaning the pose track

/**
 * Fill frames with no detection by linear interpolation (holding the ends),
 * then smooth every coordinate with a centred moving average.
 * Returns a new array; frames keep their `t`. Throws if no frame has a pose.
 */
export function cleanTrack(frames, { window = 5 } = {}) {
  const keys = ['lm', 'world'];
  const out = frames.map((f) => ({ t: f.t, detected: !!f.lm, lm: null, world: null }));
  for (const key of keys) {
    const idx = frames.map((f, i) => (f[key] ? i : -1)).filter((i) => i >= 0);
    if (!idx.length) {
      if (key === 'lm') throw new Error('No golfer was detected in any frame.');
      continue;
    }
    // Interpolate.
    const filled = frames.map(() => null);
    for (let i = 0; i < frames.length; i++) {
      if (frames[i][key]) { filled[i] = frames[i][key]; continue; }
      const prev = [...idx].reverse().find((j) => j < i);
      const next = idx.find((j) => j > i);
      if (prev === undefined) { filled[i] = frames[next][key]; continue; }
      if (next === undefined) { filled[i] = frames[prev][key]; continue; }
      const w = (i - prev) / (next - prev);
      filled[i] = frames[prev][key].map((p, k) => {
        const q = frames[next][key][k];
        return {
          x: p.x + (q.x - p.x) * w,
          y: p.y + (q.y - p.y) * w,
          z: (p.z ?? 0) + ((q.z ?? 0) - (p.z ?? 0)) * w,
          visibility: Math.min(p.visibility ?? 1, q.visibility ?? 1),
        };
      });
    }
    // Smooth.
    const half = Math.floor(window / 2);
    for (let i = 0; i < frames.length; i++) {
      const lo = Math.max(0, i - half);
      const hi = Math.min(frames.length - 1, i + half);
      const n = hi - lo + 1;
      const pts = [];
      for (let k = 0; k < N_LANDMARKS; k++) {
        let x = 0, y = 0, z = 0, v = 0;
        for (let j = lo; j <= hi; j++) {
          const p = filled[j][k];
          x += p.x; y += p.y; z += p.z ?? 0; v += p.visibility ?? 1;
        }
        pts.push({ x: x / n, y: y / n, z: z / n, visibility: v / n });
      }
      out[i][key] = pts;
    }
  }
  return out;
}

// ------------------------------------------------------- per-frame series

/**
 * Turn the cleaned track into simple per-frame series in pixel space.
 * `aspect` is video width / height, so x and y share a unit.
 */
export function buildSeries(track, aspect = 1) {
  const px = (p) => ({ x: p.x * aspect, y: p.y, z: p.z });
  const series = track.map((f) => {
    const l = f.lm.map(px);
    const shoulders = mid(l[LM.L_SHOULDER], l[LM.R_SHOULDER]);
    const hips = mid(l[LM.L_HIP], l[LM.R_HIP]);
    const hands = mid(l[LM.L_WRIST], l[LM.R_WRIST]);
    return { t: f.t, l, shoulders, hips, hands, nose: l[LM.NOSE], torso: dist2(shoulders, hips) };
  });
  const torso = median(series.map((s) => s.torso));
  // Hand speed in torso lengths per second (central difference).
  for (let i = 0; i < series.length; i++) {
    const a = series[Math.max(0, i - 1)];
    const b = series[Math.min(series.length - 1, i + 1)];
    const dt = b.t - a.t;
    series[i].handSpeed = dt > 0 ? dist2(a.hands, b.hands) / torso / dt : 0;
    // Hand height above the shoulders, in torso lengths (positive = above).
    series[i].handHeight = (series[i].shoulders.y - series[i].hands.y) / torso;
  }
  return { series, torso };
}

// -------------------------------------------------------- phase detection

/**
 * Find the frame indices of address (takeaway start), top of backswing,
 * impact and finish from the hand path.
 *
 * GUESS: impact is taken as the lowest hand point near the fastest hand
 * movement while the hands are below the shoulders. This works for normal
 * full swings filmed from face-on or down-the-line; practice swings or
 * several swings in one clip will confuse it.
 */
export function detectPhases(series) {
  const n = series.length;
  if (n < 10) throw new Error('The clip is too short to find a swing.');
  const speeds = series.map((s) => s.handSpeed);

  // 1. Peak hand speed while the hands are below the shoulders.
  let peak = -1;
  for (let i = 1; i < n - 1; i++) {
    if (series[i].handHeight < 0 && (peak < 0 || speeds[i] > speeds[peak])) peak = i;
  }
  if (peak < 0) throw new Error('Could not find the downswing: the hands never dropped below the shoulders.');
  const peakSpeed = speeds[peak];

  // 2. Impact: lowest hands within a few frames of peak speed.
  const win = Math.max(2, Math.round(n * 0.03));
  let impact = peak;
  for (let i = Math.max(0, peak - win); i <= Math.min(n - 1, peak + win); i++) {
    if (series[i].hands.y > series[impact].hands.y) impact = i;
  }

  // 3. Top: highest hands before impact, searching back until the hands
  //    have settled (so a previous waggle or practice swing is not picked).
  let top = -1;
  for (let i = impact - 1; i >= 0; i--) {
    if (top < 0 || series[i].hands.y < series[top].hands.y) top = i;
    // Stop once we're well below the top again and the hands are still.
    if (top >= 0 && series[i].handHeight < series[top].handHeight - 1 && speeds[i] < 0.1 * peakSpeed) break;
  }
  if (top < 0 || top >= impact) throw new Error('Could not find the top of the backswing.');

  // 4. Address: walk back from the top until the hands are back down near
  //    impact height (the hands also pause at the top, so stillness alone
  //    is not enough), then on to the first spell of still hands.
  const still = 0.05 * peakSpeed;
  const lowEnough = series[top].handHeight - 0.75 * (series[top].handHeight - series[impact].handHeight);
  let i = top - 1;
  while (i > 0 && series[i].handHeight > lowEnough) i--;
  let rest = 0;
  for (; i >= 2; i--) {
    if (speeds[i] < still && speeds[i - 1] < still && speeds[i - 2] < still) { rest = i; break; }
  }
  // Then forward again to the last frame before the hands leave that spot,
  // so the takeaway starts when the hands first really move.
  const torso = median(series.map((s) => s.torso));
  let address = rest;
  while (address + 1 < top && dist2(series[address + 1].hands, series[rest].hands) < 0.06 * torso) address++;

  // 5. Finish: after impact, once the hands are up and have nearly stopped.
  let finish = n - 1;
  for (let i = impact + 1; i < n; i++) {
    if (series[i].handHeight > 0 && speeds[i] < 0.12 * peakSpeed) { finish = i; break; }
  }

  return { address, top, impact, finish, peakSpeed };
}

// ---------------------------------------------------------------- metrics

/**
 * Metric definitions. `range` is the target range, `tol` how far outside it
 * the score drops to zero, `views` which camera angles it is valid for.
 *
 * GUESS: target ranges are broad amateur-friendly numbers drawn from common
 * coaching guidance, not from a validated data set. Tune them as you learn.
 */
export const METRICS = {
  tempoRatio:      { label: 'Tempo (backswing : downswing)', unit: ': 1', range: [2.5, 3.5], tol: 1.5, weight: 1.5, views: ['face-on', 'down-the-line'] },
  backswingTime:   { label: 'Backswing time', unit: 's', range: [0.65, 1.1], tol: 0.5, weight: 0.5, views: ['face-on', 'down-the-line'] },
  downswingTime:   { label: 'Downswing time', unit: 's', range: [0.2, 0.4], tol: 0.2, weight: 0.5, views: ['face-on', 'down-the-line'] },
  shoulderTurn:    { label: 'Shoulder turn at top', unit: '°', range: [80, 105], tol: 35, weight: 0.6, views: ['face-on'], estimate: true },
  hipTurn:         { label: 'Hip turn at top', unit: '°', range: [35, 55], tol: 25, weight: 0.4, views: ['face-on'], estimate: true },
  xFactor:         { label: 'X-factor (shoulders minus hips)', unit: '°', range: [30, 60], tol: 25, weight: 0.4, views: ['face-on'], estimate: true },
  spineTiltAddress:{ label: 'Spine tilt at address', unit: '°', range: [30, 45], tol: 15, weight: 0.8, views: ['down-the-line'] },
  spineChange:     { label: 'Spine angle lost by impact', unit: '°', range: [-5, 6], tol: 10, weight: 1.2, views: ['down-the-line'] },
  headLateralTop:  { label: 'Head shift at top (across the frame)', unit: 'cm', range: [0, 8], tol: 12, weight: 1.0, views: ['face-on', 'down-the-line'] },
  headDropImpact:  { label: 'Head height change at impact', unit: 'cm', range: [-6, 4], tol: 8, weight: 0.8, views: ['face-on', 'down-the-line'] },
  hipSwayTop:      { label: 'Hip sway at top', unit: 'cm', range: [0, 8], tol: 12, weight: 0.8, views: ['face-on'] },
  leadArmTop:      { label: 'Lead arm straightness at top', unit: '°', range: [160, 180], tol: 35, weight: 0.8, views: ['face-on', 'down-the-line'], estimate: true },
  handHeightTop:   { label: 'Hand height at top (above shoulders)', unit: 'cm', range: [5, 40], tol: 25, weight: 0.4, views: ['face-on', 'down-the-line'] },
};

/** Spine tilt from vertical, in degrees, from the image (hips -> shoulders). */
function spineTilt(s) {
  return deg(Math.atan2(Math.abs(s.shoulders.x - s.hips.x), s.hips.y - s.shoulders.y));
}

/**
 * Compute the metric values for one swing.
 * options.handed: 'right' | 'left' (lead side is the golfer's left for a right-hander).
 * options.view: 'face-on' | 'down-the-line'.
 * options.slowMotion: how many times slower than real time the clip plays (1 = real time).
 */
export function computeMetrics(track, series, torso, phases, { handed = 'right', view = 'face-on', slowMotion = 1 } = {}) {
  const { address: A, top: T, impact: I } = phases;
  const cm = (v) => (v / torso) * TORSO_CM;
  const lead = handed === 'right'
    ? { shoulder: LM.L_SHOULDER, elbow: LM.L_ELBOW, wrist: LM.L_WRIST }
    : { shoulder: LM.R_SHOULDER, elbow: LM.R_ELBOW, wrist: LM.R_WRIST };
  const values = {};

  const tA = series[A].t, tT = series[T].t, tI = series[I].t;
  // A slow-motion clip stretches time; divide to get real seconds.
  values.backswingTime = (tT - tA) / slowMotion;
  values.downswingTime = (tI - tT) / slowMotion;
  values.tempoRatio = values.downswingTime > 0 ? values.backswingTime / values.downswingTime : NaN;

  // Rotation is the hardest thing to see from one camera, so it is
  // estimated two ways and the larger is kept (both tend to under-read
  // when an arm or the head hides a shoulder):
  //  a) MediaPipe's 3D world landmarks: change in the line's yaw.
  //  b) The line's 2D width in the frame compared with its widest width in
  //     the clip: face-on the line starts wide and narrows as you turn;
  //     down the line it starts end-on and widens.
  // GUESS: the turn is read as the extreme over the late backswing rather
  // than the single top frame, to soften tracking glitches at the top.
  const from = Math.round(A + 0.5 * (T - A));
  const to = Math.min(series.length - 1, Math.round(T + 0.15 * (I - T)));
  const turn = (a, b) => {
    let best3d = NaN, best2d = NaN;
    const wA = track[A].world;
    const width = (i) => Math.abs(series[i].l[a].x - series[i].l[b].x);
    const fullWidth = Math.max(...series.map((s, i) => width(i)));
    for (let i = from; i <= to; i++) {
      const wi = track[i].world;
      if (wA && wi) {
        const d = angleDiff(yaw(wA[a], wA[b]), yaw(wi[a], wi[b]));
        best3d = Number.isFinite(best3d) ? Math.max(best3d, d) : d;
      }
      if (fullWidth > 0) {
        const r = Math.min(1, width(i) / fullWidth);
        const d = view === 'face-on' ? deg(Math.acos(r)) : deg(Math.asin(r));
        best2d = Number.isFinite(best2d) ? Math.max(best2d, d) : d;
      }
    }
    return Math.max(Number.isFinite(best3d) ? best3d : 0, Number.isFinite(best2d) ? best2d : 0);
  };
  values.shoulderTurn = turn(LM.L_SHOULDER, LM.R_SHOULDER);
  values.hipTurn = turn(LM.L_HIP, LM.R_HIP);
  values.xFactor = values.shoulderTurn - values.hipTurn;

  const wT = track[T].world;
  if (wT) values.leadArmTop = jointAngle(wT[lead.shoulder], wT[lead.elbow], wT[lead.wrist]);

  values.spineTiltAddress = spineTilt(series[A]);
  values.spineChange = values.spineTiltAddress - spineTilt(series[I]);

  values.headLateralTop = cm(Math.abs(series[T].nose.x - series[A].nose.x));
  // Positive = head moved up (image y shrinks), negative = dipped.
  values.headDropImpact = cm(series[A].nose.y - series[I].nose.y);
  values.hipSwayTop = cm(Math.abs(series[T].hips.x - series[A].hips.x));
  values.handHeightTop = cm(series[T].shoulders.y - series[T].hands.y);

  const metrics = [];
  for (const [key, def] of Object.entries(METRICS)) {
    if (!def.views.includes(view)) continue;
    const value = values[key];
    if (!Number.isFinite(value)) continue;
    metrics.push({ key, ...def, value, score: metricScore(value, def), status: metricStatus(value, def) });
  }
  return metrics;
}

/** 100 inside the range, falling linearly to 0 at `tol` outside it. */
export function metricScore(value, { range: [lo, hi], tol }) {
  if (value >= lo && value <= hi) return 100;
  const off = value < lo ? lo - value : value - hi;
  return Math.max(0, Math.round(100 * (1 - off / tol)));
}

export function metricStatus(value, def) {
  const [lo, hi] = def.range;
  if (value < lo) return 'low';
  if (value > hi) return 'high';
  return 'ok';
}

/** Weighted average of metric scores, 0..100. */
export function swingScore(metrics) {
  let sum = 0, wsum = 0;
  for (const m of metrics) { sum += m.score * m.weight; wsum += m.weight; }
  return wsum ? Math.round(sum / wsum) : 0;
}

/** Run the whole pipeline on raw frames. */
export function analyzeSwing(frames, { aspect = 1, handed = 'right', view = 'face-on', slowMotion = 1 } = {}) {
  const detected = frames.filter((f) => f.lm).length;
  const track = cleanTrack(frames);
  const { series, torso } = buildSeries(track, aspect);
  const phases = detectPhases(series);
  const metrics = computeMetrics(track, series, torso, phases, { handed, view, slowMotion });
  return {
    track, series, torso, phases, metrics,
    score: swingScore(metrics),
    detectionRate: detected / frames.length,
    options: { handed, view, slowMotion },
  };
}
