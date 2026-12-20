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

import { clubSwingTargets } from './clubs.js';

export const LM = {
  NOSE: 0,
  L_SHOULDER: 11, R_SHOULDER: 12,
  L_ELBOW: 13, R_ELBOW: 14,
  L_WRIST: 15, R_WRIST: 16,
  L_HIP: 23, R_HIP: 24,
  L_KNEE: 25, R_KNEE: 26,
  L_ANKLE: 27, R_ANKLE: 28,
  L_HEEL: 29, R_HEEL: 30,
  L_FOOT: 31, R_FOOT: 32,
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
 * then smooth every coordinate with a centred moving average. The window
 * is kept short (3 frames): a tour downswing is only 7 or 8 frames of
 * real-time video, and a wider window smears it and the tempo with it.
 * Returns a new array; frames keep their `t`. Throws if no frame has a pose.
 */
export function cleanTrack(frames, { window = 3 } = {}) {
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

/**
 * Drop repeated frames. A screen recording runs at 60 fps whatever the
 * video in it was (often 24 or 30), so many frames repeat the one before;
 * read as new frames, they stretch the swing timing. A repeat changes
 * little while a frame next to it (within 2, since 24 in 60 puts two
 * repeats in a row) changes much more: on real screen recordings, repeats
 * measured 0.02 to 0.98 grey levels and the new frames beside them 2 to 11.
 * So a frame is a repeat if it changed by under 1 and a near frame changed
 * over 4 times as much. A real camera's frames change smoothly, so this is
 * only applied when at least 20% of a clip's frames fit the pattern: on
 * three real phone clips, none did; on three screen recordings, 46 to 59%.
 * `frames[i].change` is the mean grey-level change from the frame before
 * (from trackVideo); frames without it are kept.
 */
export const REPEAT = { below: 1, ratio: 4, minShare: 0.2 };
export function dropRepeats(frames) {
  const c = frames.map((f) => f.change);
  const isRepeat = c.map((x, i) => {
    if (i === 0 || !Number.isFinite(x) || x >= REPEAT.below) return false;
    return [c[i - 2], c[i - 1], c[i + 1], c[i + 2]].some((y) => Number.isFinite(y) && y > REPEAT.ratio * Math.max(x, 0.02));
  });
  const n = isRepeat.filter(Boolean).length;
  if (n < REPEAT.minShare * frames.length) return { frames, repeats: 0 };
  return { frames: frames.filter((f, i) => !isRepeat[i]), repeats: n };
}

/**
 * Drop frames where MediaPipe mis-fitted the whole body. The feet stay
 * planted through a swing, so a frame whose feet sit well away from where
 * they are in the frames around it (more than 0.3 torso lengths from the
 * median of the 9 frames around it) is a bad fit, not movement. Slow
 * camera drift moves the feet gradually and is not caught. On one real clip
 * a 3-frame glitch like this was taken for the downswing.
 * Returns a copy with those frames' landmarks set to null (so cleanTrack
 * fills them in) and the number dropped.
 */
export function dropGlitches(frames) {
  const feet = frames.map((f) => (f.lm ? mid(f.lm[LM.L_ANKLE], f.lm[LM.R_ANKLE]) : null));
  const torso = median(frames.filter((f) => f.lm).map((f) => dist2(mid(f.lm[LM.L_SHOULDER], f.lm[LM.R_SHOULDER]), mid(f.lm[LM.L_HIP], f.lm[LM.R_HIP]))));
  let dropped = 0;
  const out = frames.map((f, i) => {
    if (!feet[i] || !(torso > 0)) return f;
    const near = feet.slice(Math.max(0, i - 4), i + 5).filter(Boolean);
    if (near.length < 5) return f;
    const ref = { x: median(near.map((p) => p.x)), y: median(near.map((p) => p.y)) };
    if (dist2(feet[i], ref) <= 0.3 * torso) return f;
    dropped++;
    return { ...f, lm: null, world: null };
  });
  return { frames: out, dropped };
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
    // The feet stay planted, so positions are measured from them: a
    // handheld or panning camera then doesn't read as body movement.
    const feet = mid(l[LM.L_ANKLE], l[LM.R_ANKLE]);
    return { t: f.t, l, shoulders, hips, hands, feet, nose: l[LM.NOSE], torso: dist2(shoulders, hips) };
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

  // 2. Bottom of the swing: follow the hands down from peak speed until
  //    they start rising. Hand speed peaks before impact (the hands slow
  //    as the club catches up), so the bottom can be a few frames on.
  let impact = peak;
  while (impact + 1 < n && series[impact + 1].hands.y >= series[impact].hands.y) impact++;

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

  // 6. Times between frames. A tour downswing lasts about 0.25 s, only 7 or
  //    8 frames of real-time video, so whole-frame times put up to 15% of
  //    error into the tempo. Each moment is placed between frames instead.
  const times = {
    address: takeawayTime(series, rest, top, torso, still),
    top: topTime(series, top),
  };
  const hit = impactTime(series, top, impact, address);
  times.impact = hit.t;
  impact = hit.index;

  return { address, top, impact, finish, peakSpeed, times };
}

/**
 * When the hands start back, between frames: the times the hands pass 15%
 * and 45% of a torso length from where they rested, carried back to zero
 * on the curve of hands speeding up from rest (distance growing with time
 * squared), so a slow, smooth takeaway is not timed late. The marks are
 * well clear of the rest spot so that hands creeping before the takeaway
 * (a forward press, a slow drift of a few % of a torso length) barely move
 * them: on one tour clip, 5% and 15% marks put the takeaway at the start
 * of the clip.
 */
const TAKEAWAY_MARKS = [0.15, 0.45];
function takeawayTime(series, rest, top, torso, still) {
  // The still spell before the takeaway: the start can't be earlier.
  let from = rest;
  while (from > 0 && series[from - 1].handSpeed < still) from--;
  const d = (i) => dist2(series[i].hands, series[rest].hands) / torso;
  const cross = (level) => {
    for (let i = rest + 1; i <= top; i++) {
      if (d(i) >= level) {
        const w = (level - d(i - 1)) / (d(i) - d(i - 1) || 1);
        return series[i - 1].t + w * (series[i].t - series[i - 1].t);
      }
    }
    return NaN;
  };
  const [lo, hi] = TAKEAWAY_MARKS;
  const t1 = cross(lo), t2 = cross(hi);
  if (!Number.isFinite(t1) || !Number.isFinite(t2) || t2 <= t1) return series[rest].t;
  return Math.max(series[from].t, t1 - (t2 - t1) / (Math.sqrt(hi / lo) - 1));
}

/** Top of the backswing between frames: a parabola through the highest hand frames. */
function topTime(series, top) {
  if (top < 1 || top >= series.length - 1) return series[top].t;
  const [a, b, c] = [series[top - 1], series[top], series[top + 1]].map((s) => s.hands.y);
  const den = a - 2 * b + c;
  const off = den ? Math.max(-0.5, Math.min(0.5, (a - c) / (2 * den))) : 0;
  const dt = (series[top + 1].t - series[top - 1].t) / 2;
  return series[top].t + off * dt;
}

/**
 * Impact between frames from the hands: when they come back closest to
 * where they were at address, on a parabola through the nearest frames.
 * The hands return to about their address spot at impact from any camera
 * angle. Their lowest point in the picture doesn't: down the line it can
 * come well after impact. Checked against the frame where the club
 * reaches the ball on five real driver swings (two tour, three club
 * golfers): closest-to-address was 32 ms off on average (worst 73), the
 * lowest point 58 ms (worst 129, on a tour swing), and the hands passing
 * address height up to 90 ms early. The ball, when it is seen leaving,
 * replaces this (see remeasureWithBall).
 * Returns { t, index }.
 */
function impactTime(series, top, bottom, address) {
  // Measured from the feet, so a moving camera doesn't shift it.
  const rel = (i) => ({ x: series[i].hands.x - series[i].feet.x, y: series[i].hands.y - series[i].feet.y });
  const home = rel(address);
  const gap = (i) => dist2(rel(i), home);
  const last = Math.min(series.length - 2, bottom + Math.max(2, Math.round((bottom - top) / 2)));
  let best = Math.min(top + 1, last);
  for (let i = top + 1; i <= last; i++) if (gap(i) < gap(best)) best = i;
  if (best < 1 || best >= series.length - 1) return { t: series[best].t, index: best };
  const [a, b, c] = [gap(best - 1), gap(best), gap(best + 1)];
  const den = a - 2 * b + c;
  const off = den ? Math.max(-0.5, Math.min(0.5, (a - c) / (2 * den))) : 0;
  return { t: series[best].t + off * (series[best + 1].t - series[best - 1].t) / 2, index: best };
}

// ---------------------------------------------------------------- metrics

/**
 * Published reference data the target ranges come from. Full notes are in
 * docs/metrics.md.
 */
export const SOURCES = {
  sportsboxTempo: { name: 'Sportsbox AI 3D Tour Database, tempo (MyGolfSpy, 2026)', url: 'https://mygolfspy.com/news-opinion/the-ideal-tempo-is-3-to-1-myth-or-fact-heres-what-tour-players-do/' },
  sportsboxSway: { name: 'Sportsbox AI 3D Tour Database, sway (MyGolfSpy, 2026)', url: 'https://mygolfspy.com/news-opinion/dont-sway-off-the-ball-myth-or-fact-heres-what-tour-players-do/' },
  sportsboxFacts: { name: 'Sportsbox AI tour averages (Golf Digest)', url: 'https://www.golfdigest.com/story/useful-golf-swingfacts-sportsbox-ai-graph' },
  myers2008: { name: 'Myers et al. 2008, 100 golfers, 3D motion capture', url: 'https://chs.uky.edu/sites/default/files/2023-12/Myers_2008_Role%20of%20upper%20torso%20and%20pelvis%20during%20golf%20swing.pdf' },
  chu2010: { name: 'Chu, Sell & Lephart 2010, 308 golfers, 3D motion capture', url: 'https://people.stfx.ca:443/smackenz/Courses/HK396/Handouts/Chu%202010%20The%20relationship%20between%20biomechanical%20variables%20and%20driving%20performance.pdf' },
  psuLinear: { name: 'Penn State Golf Teaching & Research Center, linear motions', url: 'https://golf.psu.edu/biomechanics-of-golf/biomechanical-assessment-of-3d-data/linear-motions' },
};
// Club and ball-flight sources live in clubs.js; merge them so every metric
// can cite either.
import { CLUB_SOURCES } from './clubs.js';
for (const [k, v] of Object.entries(CLUB_SOURCES)) if (!SOURCES[k]) SOURCES[k] = v;

/**
 * The five features the swing is judged on. Each was picked because it
 *  1. separates good ball strikers from poor ones in published 3D data,
 *  2. can be measured from one 2D video with body landmarks MediaPipe finds
 *     reliably (head, hips, shoulders, hands at slow moments), and
 *  3. doesn't overlap another feature, so no fault is counted twice.
 * Rotation (shoulder turn, hip turn, X-factor), lead arm bend and the
 * hand-at-impact measures were dropped: one camera can't see them well
 * enough, and their noise was outweighing real differences between swings.
 *
 * `range` is the target band (full marks inside it). `sd` sets how fast
 * the score falls outside it: one sd out scores 61, two sd out 14. `views`
 * is where a feature can be seen, `lm` the landmarks it depends on (to
 * check the tracking was confident enough to score it), `at` the swing
 * positions it is read at.
 */
export const METRICS = {
  tempoRatio: {
    label: 'Tempo (backswing : downswing)', unit: ': 1', range: [2.7, 4.8], sd: 0.8,
    views: ['face-on', 'down-the-line'], lm: [LM.L_WRIST, LM.R_WRIST], at: ['address', 'top', 'impact'],
    sources: ['sportsboxTempo'],
    basis: 'Tour players average about 3.7 to 3.9 : 1; two thirds of men with a driver fall between 2.7 and 5.1. A ratio, so it does not depend on the slow-motion setting.',
  },
  headStability: {
    label: 'Head position at impact', unit: 'cm', range: [0, 0], sd: 4, strike: true,
    views: ['face-on', 'down-the-line'], lm: [LM.NOSE, LM.L_ANKLE, LM.R_ANKLE], at: ['address', 'impact'],
    sources: ['sportsboxFacts', 'sportsboxSway', 'psuLinear'],
    basis: 'How far the head ends up outside the band tour players keep it in at impact, compared with address. Staying behind the ball and dipping a little is normal (tour chest drops about 2 in, rises 1 in through impact, and stays a few cm behind its address spot). Rising, or moving ahead of the ball, is what moves the bottom of the swing.',
  },
  hipSwayTop: {
    label: 'Hip sway at top', unit: 'cm', range: [0, 5], sd: 4,
    views: ['face-on'], lm: [LM.L_HIP, LM.R_HIP, LM.L_ANKLE, LM.R_ANKLE], at: ['address', 'top'],
    sources: ['sportsboxSway', 'psuLinear'],
    basis: 'Tour pelvis is within about -1.7 to +0.5 in (4 cm) of address at the top; about 2 in (5 cm) at the deepest point.',
  },
  pelvisSwayImpact: {
    label: 'Hips toward target at impact', unit: 'cm', range: [7, 20], sd: 5, strike: true,
    views: ['face-on'], lm: [LM.L_HIP, LM.R_HIP, LM.L_ANKLE, LM.R_ANKLE], at: ['address', 'impact'],
    sources: ['sportsboxSway', 'sportsboxStrike'],
    basis: 'Tour pelvis is about 4.5 to 4.8 in (11 to 12 cm) toward the target at impact (men; women about 3.5 in). Getting there is what puts the low point ahead of the ball.',
  },
  spineChange: {
    label: 'Posture held into impact', unit: '°', range: [-5, 5], sd: 5, strike: true,
    views: ['down-the-line'], lm: [LM.L_SHOULDER, LM.R_SHOULDER, LM.L_HIP, LM.R_HIP], at: ['address', 'impact'],
    sources: ['sportsboxFacts', 'chu2010'],
    basis: 'Forward bend lost between address and impact (positive = stood up). Tour forward bend is about the same at setup and impact (about 30° both); club golfers 22.0° at top vs 22.6° at impact.',
  },
};

/**
 * The band tour players keep the head in at impact, compared with address,
 * in cm. Face-on, "back" is away from the target; down the line it is
 * toward or away from the ball, which has no published norm, so it gets a
 * band set from tour clips (see below).
 * GUESS: no published tour head data was found. These are set from the chest and
 * torso numbers (Sportsbox, Penn State) plus a little, since the head moves
 * a little more than the chest.
 */
export const HEAD_BAND = {
  'face-on': { back: 10, forward: 3, down: 6, up: 3 },
  // Down the line, "back" is away from the ball. Both tour swings checked
  // (McIlroy, Dufner) moved the head 8 to 11 cm away from the ball by
  // impact, so that side is wider than the toward-the-ball side.
  'down-the-line': { back: 12, forward: 5, down: 6, up: 3 },
};

/** Spine tilt from vertical, in degrees, from the image (hips -> shoulders). */
function spineTilt(s) {
  return deg(Math.atan2(Math.abs(s.shoulders.x - s.hips.x), s.hips.y - s.shoulders.y));
}

/**
 * How sure the tracking is for a feature, 0..1: the share of frames around
 * each swing position where the golfer was actually detected (not filled
 * in), times the landmarks' mean visibility there.
 */
function confidence(track, phases, def) {
  let detected = 0, vis = 0, n = 0;
  for (const at of def.at) {
    const c = phases[at];
    for (let d = -2; d <= 2; d++) {
      const f = track[Math.min(track.length - 1, Math.max(0, c + d))];
      n++;
      if (f.detected) detected++;
      vis += def.lm.reduce((t, k) => t + (f.lm[k].visibility ?? 1), 0) / def.lm.length;
    }
  }
  return (detected / n) * (vis / n);
}

/** Below this, a feature is shown but not scored. */
export const MIN_CONFIDENCE = 0.5;

/**
 * Compute the features for one swing.
 * options.handed: 'right' | 'left' (lead side is the golfer's left for a right-hander).
 * options.view: 'face-on' | 'down-the-line'.
 * options.slowMotion: how many times slower than real time the clip plays (1 = real time).
 */
export function computeMetrics(track, series, torso, phases, { handed = 'right', view = 'face-on', slowMotion = 1, club = null } = {}) {
  const { address: A, top: T, impact: I } = phases;
  const times = phases.times ?? {};
  const cm = (v) => (v / torso) * TORSO_CM;
  // Read single-frame measures as the median over 5 frames around the
  // position, so one noisy frame can't swing the result.
  const around = (i, f) => median([-2, -1, 0, 1, 2].map((d) => series[Math.min(series.length - 1, Math.max(0, i + d))]).map(f));
  // Face-on, a right-hander's target is to the right of the frame (the
  // golfer faces the camera). Down the line, the ball is to their right.
  const toTarget = handed === 'right' ? 1 : -1;
  const values = {}, extra = {};

  // 1. Tempo, from the times between frames.
  const tA = times.address ?? series[A].t, tT = times.top ?? series[T].t, tI = times.impact ?? series[I].t;
  const back = (tT - tA) / slowMotion, down = (tI - tT) / slowMotion;
  values.tempoRatio = down > 0 ? back / down : NaN;
  extra.tempoRatio = {
    detail: `${back.toFixed(2)} s back, ${down.toFixed(2)} s down${slowMotion === 1 ? '' : ` (at ${slowMotion}x slow motion)`}.`,
    // A ratio this far out means a swing position was misread, not a real tempo.
    plausible: values.tempoRatio > 1.2 && values.tempoRatio < 7,
  };

  // 2. Head at impact against the tour band. Positive x = toward the
  //    target (face-on) or the ball (down the line); positive y = up.
  // Head and hips are measured from the feet (see buildSeries).
  const fromFeet = (k, axis) => (s) => s[k][axis] - s.feet[axis];
  const headX = cm(toTarget * (around(I, fromFeet('nose', 'x')) - around(A, fromFeet('nose', 'x'))));
  const headY = cm(around(A, fromFeet('nose', 'y')) - around(I, fromFeet('nose', 'y')));
  const band = HEAD_BAND[view] ?? HEAD_BAND['face-on'];
  const out = {
    forward: Math.max(0, headX - band.forward), back: Math.max(0, -headX - band.back),
    up: Math.max(0, headY - band.up), down: Math.max(0, -headY - band.down),
  };
  values.headStability = Math.hypot(out.forward + out.back, out.up + out.down);
  const worst = Object.entries(out).sort((p, q) => q[1] - p[1])[0];
  const fwd = view === 'face-on' ? ['ahead', 'back'] : ['toward the ball', 'away from the ball'];
  extra.headStability = {
    display: `${Math.round(Math.abs(headY))} cm ${headY >= 0 ? 'up' : 'down'}, ${Math.round(Math.abs(headX))} cm ${headX >= 0 ? fwd[0] : fwd[1]}`,
    target: `up to ${band.down} cm down, ${band.up} cm up, ${band.back} cm ${fwd[1]}, ${band.forward} cm ${fwd[0]}`,
    fault: worst[1] > 0 ? worst[0] : null,
    parts: { x: headX, y: headY },
  };

  // 3. Hip sway at the top.
  values.hipSwayTop = cm(Math.abs(around(T, fromFeet('hips', 'x')) - around(A, fromFeet('hips', 'x'))));

  // 4. Hips toward the target at impact.
  values.pelvisSwayImpact = cm(toTarget * (around(I, fromFeet('hips', 'x')) - around(A, fromFeet('hips', 'x'))));

  // 5. Forward bend lost by impact.
  values.spineChange = around(A, spineTilt) - around(I, spineTilt);

  const targets = club ? clubSwingTargets(club) : {};
  const metrics = [];
  for (const [key, base] of Object.entries(METRICS)) {
    if (!base.views.includes(view)) continue;
    const value = values[key];
    if (!Number.isFinite(value)) continue;
    const def = { ...base, ...(targets[key] ?? {}), ...(extra[key] ?? {}) };
    const conf = confidence(track, phases, def);
    let unscoredReason = null;
    if (conf < MIN_CONFIDENCE) unscoredReason = 'The body was not tracked clearly enough at these swing positions to score this.';
    else if (def.plausible === false) unscoredReason = 'This came out far outside anything golfers do, so a swing position was probably misread. Trim the clip to one swing.';
    const status = def.fault ?? metricStatus(value, def);
    metrics.push({ key, ...def, value, confidence: conf, score: metricScore(value, def), status, scored: !unscoredReason, unscoredReason, weight: 1 });
  }
  return metrics;
}

/**
 * 100 inside the range. Outside it, with `sd`: a smooth bell falling to 61
 * at one sd and 14 at two, so being a little outside a tour band (which a
 * third of tour players are on any one measure) costs little and only clear
 * faults cost a lot. With `tol` instead: a straight line to 0 at `tol`.
 */
export function metricScore(value, { range: [lo, hi], sd, tol }) {
  if (value >= lo && value <= hi) return 100;
  const off = value < lo ? lo - value : value - hi;
  if (sd) return Math.round(100 * Math.exp(-0.5 * (off / sd) ** 2));
  return Math.max(0, Math.round(100 * (1 - off / tol)));
}

export function metricStatus(value, def) {
  const [lo, hi] = def.range;
  if (value < lo) return 'low';
  if (value > hi) return 'high';
  return 'ok';
}

/** Mean of the scored features, 0..100. Every feature counts the same. */
export function swingScore(metrics) {
  let sum = 0, wsum = 0;
  for (const m of metrics) if (m.scored) { sum += m.score * m.weight; wsum += m.weight; }
  return wsum ? Math.round(sum / wsum) : null;
}

/** Run the whole pipeline on raw frames. */
export function analyzeSwing(frames, { aspect = 1, handed = 'right', view = 'face-on', slowMotion = 1, club = null } = {}) {
  const { frames: unique, repeats } = dropRepeats(frames);
  frames = unique;
  const detected = frames.filter((f) => f.lm).length;
  const { frames: kept, dropped } = dropGlitches(frames);
  const track = cleanTrack(kept);
  const { series, torso } = buildSeries(track, aspect);
  const phases = detectPhases(series);
  const metrics = computeMetrics(track, series, torso, phases, { handed, view, slowMotion, club });
  return {
    track, series, torso, phases, metrics,
    score: swingScore(metrics),
    detectionRate: detected / frames.length,
    glitches: dropped,
    repeats,
    // The video's own frame rate, after repeats are dropped.
    contentFps: frames.length > 1 ? (frames.length - 1) / (frames[frames.length - 1].t - frames[0].t) : NaN,
    options: { handed, view, slowMotion, club, aspect },
  };
}

/**
 * Re-measure after the ball has been found: face-on, the exact impact
 * frame (the frame before the ball left) replaces the hand-path guess when
 * they are close. Impact is then placed halfway to the next frame, since the ball
 * left somewhere between the two.
 */
export function remeasureWithBall(a, { impactIndex = null } = {}) {
  const phases = { ...a.phases, times: { ...a.phases.times } };
  // Only face-on: down the line the clubhead comes in along the camera's
  // line of sight and hides the ball a few frames before it is struck, so
  // the ball "leaves" early (100 ms or more on two tour clips).
  if (a.options.view === 'face-on' && impactIndex != null && impactIndex > phases.top && Math.abs(impactIndex - phases.impact) <= 5) {
    phases.impact = impactIndex;
    phases.impactFromBall = true;
    const next = a.series[Math.min(a.series.length - 1, impactIndex + 1)].t;
    phases.times.impact = (a.series[impactIndex].t + next) / 2;
  }
  const metrics = computeMetrics(a.track, a.series, a.torso, phases, a.options);
  return { ...a, phases, metrics, score: swingScore(metrics) };
}
