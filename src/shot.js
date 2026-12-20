// Shot evaluation: turns the tracked ball (and/or what the golfer reports)
// into ball-flight numbers, scores them against the chosen club and skill
// level, and explains any gap between the swing score and the shot.

import { referenceShot, CLUB_BY_ID } from './clubs.js';
import { flyBall, MPH } from './flight.js';
import { LM, TORSO_CM, metricScore, metricStatus } from './analysis.js';

export const CONTACTS = {
  solid:  { label: 'Solid', score: 100 },
  thin:   { label: 'Thin', score: 45 },
  fat:    { label: 'Fat (chunked)', score: 25 },
  topped: { label: 'Topped', score: 10 },
  shank:  { label: 'Shank', score: 5 },
  whiff:  { label: 'Missed the ball', score: 0 },
};

/**
 * Where to look for the ball, from the pose at address. Returns the search
 * box and expected radius in pixels of a w x h frame, and a function that
 * gives the golfer's body box at a given time (to ignore while following
 * the ball).
 */
export function ballSearchSetup(analysis, w, h) {
  const { track, phases, torso, options } = analysis;
  const aspect = options.aspect;
  const lmA = track[phases.address].lm;
  const P = (p) => ({ x: p.x * w, y: p.y * h });
  const ankles = [LM.L_ANKLE, LM.R_ANKLE, LM.L_HEEL, LM.R_HEEL, LM.L_FOOT, LM.R_FOOT].map((k) => P(lmA[k]));
  const hands = P({ x: (lmA[LM.L_WRIST].x + lmA[LM.R_WRIST].x) / 2, y: (lmA[LM.L_WRIST].y + lmA[LM.R_WRIST].y) / 2 });
  // torso is in units of frame height (x was scaled by aspect).
  const torsoPx = torso * h;
  const footY = Math.max(...ankles.map((p) => p.y));
  const xs = [...ankles.map((p) => p.x), hands.x];
  // Face-on the ball sits between the feet; down the line it can be well
  // out past the toes (a driver at full arm's length), so search wide.
  const reach = options.view === 'face-on' ? 1.2 : 2.4;
  const roi = {
    x0: Math.min(...xs) - reach * torsoPx, x1: Math.max(...xs) + reach * torsoPx,
    y0: footY - 0.5 * torsoPx, y1: footY + 0.45 * torsoPx,
  };
  // Shoes are often white and ball sized from a distance: skip them.
  const avoid = ankles.map((p) => ({ x: p.x, y: p.y, r: 0.3 * torsoPx }));
  // The ball is never inside the golfer's outline above the ankles.
  const body = [0, 11, 12, 23, 24, 25, 26].map((k) => P(lmA[k]));
  avoid.push({ x0: Math.min(...body.map((p) => p.x), ...ankles.map((p) => p.x)), x1: Math.max(...body.map((p) => p.x), ...ankles.map((p) => p.x)), y0: 0, y1: Math.min(...ankles.map((p) => p.y)) - 0.1 * torsoPx });
  // Most likely spot: on the ground below the hands (face-on), or out past
  // them (down the line, where the club reaches away from the feet).
  const feetX = ankles.reduce((t, p) => t + p.x, 0) / ankles.length;
  const prefer = {
    x: options.view === 'face-on' ? hands.x : hands.x + 0.8 * (hands.x - feetX),
    y: footY - 0.05 * torsoPx,
    // The ball is on the ground, so height is a much tighter clue than
    // left-right position.
    sx: (options.view === 'face-on' ? 1.2 : 2) * torsoPx,
    sy: 0.25 * torsoPx,
  };
  const expectedR = Math.max(1.2, (torsoPx * 2.134) / TORSO_CM);
  const times = analysis.series.map((s) => s.t);
  const bodyBox = (t) => {
    let best = 0;
    for (let i = 1; i < times.length; i++) if (Math.abs(times[i] - t) < Math.abs(times[best] - t)) best = i;
    const lm = track[best].lm;
    const pts = [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28].map((k) => P(lm[k]));
    const pad = 0.12 * torsoPx;
    return { x0: Math.min(...pts.map((p) => p.x)) - pad, x1: Math.max(...pts.map((p) => p.x)) + pad, y0: Math.min(...pts.map((p) => p.y)) - pad, y1: Math.max(...pts.map((p) => p.y)) + pad };
  };
  return { roi, avoid, prefer, expectedR, torsoPx, bodyBox, pxPerM: torsoPx / (TORSO_CM / 100), aspect };
}

/**
 * Turn a ball track (from ball.js) into launch numbers, where the view
 * allows. Only face-on video shows the true launch angle and speed: from
 * down the line the ball flies away from the camera.
 */
export function measureLaunch(ballTrack, { view, pxPerM, slowMotion = 1, handed = 'right' }) {
  const out = { seen: !!ballTrack?.found, stayed: !!ballTrack?.stayed, points: ballTrack?.points?.length ?? 0, notes: [] };
  if (!ballTrack?.found || view !== 'face-on' || !ballTrack.points?.length) return out;
  // Face-on, a right-hander's target is to the right of the frame. A ball
  // flying the other way means the view or handedness setting is off (or
  // the tracker followed something else), so its numbers can't be trusted.
  const expected = handed === 'right' ? 1 : -1;
  if (ballTrack.points.length >= 2 && ballTrack.direction && ballTrack.direction !== expected) {
    out.notes.push(`The ball flew toward the ${expected > 0 ? 'left' : 'right'} of the frame, the opposite way to a ${handed}-handed golfer's target filmed face-on. Check the camera view and handedness settings. Launch numbers from the video are not used.`);
    out.wrongWay = true;
    return out;
  }
  const angle = ballTrack.imageAngle;
  if (Number.isFinite(angle) && angle > -10 && angle < 70) out.launch = Math.max(0, angle);
  // Speed needs three positions: with two, one bad detection decides it.
  if (ballTrack.points.length >= 3 && Number.isFinite(ballTrack.imageSpeed)) {
    const mph = ((ballTrack.imageSpeed / pxPerM) * slowMotion) / MPH;
    if (mph > 5 && mph < 220) out.ballSpeed = mph;
  }
  return out;
}

/** Guess the contact from the launch, against the reference for the club. */
export function inferContact({ launch, ballSpeed }, ref) {
  if (!Number.isFinite(ballSpeed) || !Number.isFinite(launch)) return null;
  const speedRatio = ballSpeed / ref.ballSpeed;
  const low = Math.max(5, 2 * ref.launchSd);
  if (launch < 3 && speedRatio < 0.85) return 'topped';
  if (launch < ref.launch - low && speedRatio >= 0.6) return 'thin';
  if (speedRatio < 0.75) return 'fat';
  return 'solid';
}

/**
 * Score the shot.
 * input: { clubId, levelId, launch: measureLaunch() result, manual: { contact, carry } }
 * Returns { ref, contact, contactSource, launch, ballSpeed, carry, carrySource,
 *           flight, metrics, score (null if nothing to score), notes }.
 */
export function evaluateShot({ clubId, levelId = 'pga', launch = {}, manual = {} }) {
  const ref = referenceShot(clubId, levelId);
  const notes = [];
  const out = { ref, notes, metrics: [] };

  // Launch numbers from the video, and a modelled flight from them. A
  // launch angle far outside anything this club produces means the camera
  // wasn't truly face-on (the ball was also moving toward or away from it),
  // so it's reported but not used.
  for (const n of launch.notes ?? []) notes.push(n);
  if (Number.isFinite(launch.launch)) {
    if (Math.abs(launch.launch - ref.launch) <= 20) {
      out.launch = launch.launch;
      if (Number.isFinite(launch.ballSpeed)) out.ballSpeed = launch.ballSpeed;
    } else {
      notes.push(`The ball left the frame at ${Math.round(launch.launch)}° in the video, far from the ${Math.round(ref.launch)}° a ${ref.club.label.toLowerCase()} launches at. The camera was probably not square to the golfer, so the video's launch numbers are not used.`);
    }
  }
  if (Number.isFinite(out.launch) && Number.isFinite(out.ballSpeed)) {
    // Spin can't be seen in video; assume it scales with ball speed from
    // the reference (a fair rule of thumb for the same club and strike).
    const spin = ref.spin * Math.min(1.3, Math.max(0.4, out.ballSpeed / ref.ballSpeed));
    out.flight = flyBall({ ballSpeed: out.ballSpeed, launch: out.launch, spin });
    out.spinAssumed = spin;
  }

  // Contact: what the golfer said wins; otherwise what the video shows.
  const told = manual.contact && CONTACTS[manual.contact] ? manual.contact : null;
  // A ball that "stayed put" is not scored as a miss: more often the tracker
  // locked on to something else that was white and round.
  const seen = inferContact(out, ref);
  if (launch.stayed && !told) notes.push('The spot taken for the ball did not move, so either the clip ends before impact or the tracker found something other than the ball. The shot is not scored from it.');
  out.contact = told ?? seen;
  out.contactSource = told ? 'you' : seen ? 'video' : null;
  if (told && seen && told !== seen && seen !== 'solid') notes.push(`The video's ball flight looked more like a ${CONTACTS[seen].label.toLowerCase()} strike than "${CONTACTS[told].label}".`);

  // Carry: entered by the golfer (real yards) or modelled from the video.
  if (Number.isFinite(manual.carry) && manual.carry > 0) {
    out.carry = manual.carry; out.carrySource = 'you'; out.carryRef = ref.carry;
  } else if (out.flight) {
    out.carry = out.flight.carry; out.carrySource = 'video'; out.carryRef = ref.modelCarry;
  }

  const add = (key, label, unit, value, range, tol, weight, basis, sources) => {
    const def = { range, tol };
    out.metrics.push({ key, label, unit, value, range, tol, weight, basis, sources, score: metricScore(value, def), status: metricStatus(value, def), scored: weight > 0 });
  };
  const levelName = ref.level.label;
  const cite = ref.level.id === ref.level.base ? ['trackman2023'] : ['trackman2023', 'usga2019'];
  if (out.contact) {
    const c = CONTACTS[out.contact];
    // Only a strike you entered is scored: the video's guess rests on its
    // ball speed, which in turn rests on a guessed body size and the
    // slow-motion setting.
    const told = out.contactSource === 'you';
    out.metrics.push({ key: 'contact', label: 'Strike', unit: '', value: c.label, display: c.label + (told ? '' : ' (guessed from the ball flight)'), weight: told ? 2 : 0, score: c.score, status: out.contact === 'solid' ? 'ok' : 'low', scored: told, basis: `Fat, thin and topped strikes lose most of the ball speed and carry a club should give.${told ? '' : ' Guessed from the video, so shown but not scored. Pick the strike above to score it.'}`, sources: [] });
  }
  if (Number.isFinite(out.carry)) {
    const r = out.carryRef;
    const fromVideo = out.carrySource === 'video';
    add('carry', `Carry${fromVideo ? ' (estimated from launch)' : ''}`, 'yd', out.carry, [0.9 * r, 1.15 * r], 0.5 * r, fromVideo ? 0 : 2,
      `${levelName}, ${ref.club.label.toLowerCase()}: about ${Math.round(ref.carry)} yd carry.${ref.estimated ? ' Some of this reference is estimated; see the data library.' : ''}${fromVideo ? ' Modelled from the video, so shown but not scored. Enter your carry above to score it.' : ''}`, cite);
  }
  if (Number.isFinite(out.ballSpeed)) {
    add('ballSpeed', 'Ball speed (from video)', 'mph', out.ballSpeed, [0.9 * ref.ballSpeed, 1.12 * ref.ballSpeed], 0.45 * ref.ballSpeed, 0,
      `${levelName}: about ${Math.round(ref.ballSpeed)} mph. Counted through carry, so not scored twice.`, cite);
  }
  if (Number.isFinite(out.launch)) {
    const sd = Math.max(3, ref.launchSd);
    add('launch', 'Launch angle (from video)', '°', out.launch, [ref.launch - sd, ref.launch + sd], 3 * sd, 0,
      `${levelName}: about ${ref.launch.toFixed(1)}°, give or take ${ref.launchSd.toFixed(1)}°. Shown, not scored: the camera is rarely square enough to the ball's line to trust it.`, cite);
  }
  let sum = 0, wsum = 0;
  for (const m of out.metrics) if (m.scored) { sum += m.score * m.weight; wsum += m.weight; }
  out.score = wsum ? Math.round(sum / wsum) : null;
  return out;
}

/**
 * Overall score: the shot counts for more than the swing when we have it.
 * The shot is only scored from what the golfer entered (strike, carry).
 */
export function overallScore(swingScore, shotScore) {
  if (shotScore == null) return swingScore;
  if (swingScore == null) return shotScore;
  return Math.round(0.4 * swingScore + 0.6 * shotScore);
}

const STRIKE_CAUSES = {
  pelvisSwayImpact: { low: 'Your hips had not moved toward the target by impact. Tour players get about 11 to 12 cm there; staying back puts the low point of the swing behind the ball, the classic cause of fat and thin shots.' },
  spineChange: { high: 'You stood up out of your posture before impact (early extension). That changes the bottom of the arc and often leads to thin or fat contact.', low: 'You bent further over into impact, which drives the club into the ground early.' },
  headStability: {
    down: 'Your head dropped into impact, which moves the bottom of the swing down: a common cause of chunked shots.',
    up: 'Your head rose before impact, which lifts the club: a common cause of thin and topped shots.',
    forward: 'Your head got ahead of the ball by impact, which steepens the strike and moves the low point around.',
  },
};

/**
 * Compare the swing score with the shot and explain a gap.
 * Returns null when there's no shot or they agree, else
 * { kind: 'swing-better' | 'shot-better', gap, causes: [{ key, label, text }], text }.
 */
export function explainMismatch(swingScore, shot, metrics) {
  if (!shot || shot.score == null || swingScore == null) return null;
  const gap = swingScore - shot.score;
  if (Math.abs(gap) < 25) return null;
  if (gap < 0) {
    return { kind: 'shot-better', gap, causes: [], text: 'The shot came off better than the swing measures suggest. Either the camera misread part of the swing, or you are making a good compensation. The ball result is what counts.' };
  }
  const causes = [];
  for (const m of metrics) {
    const t = STRIKE_CAUSES[m.key]?.[m.status];
    if (t && m.scored) causes.push({ key: m.key, label: m.label, text: t, score: m.score });
  }
  causes.sort((a, b) => a.score - b.score);
  const contact = shot.contact && shot.contact !== 'solid' ? CONTACTS[shot.contact].label.toLowerCase() : 'poor';
  const text = causes.length
    ? `Your swing measures well overall, but the ${contact} strike comes from what happens at impact. These measures explain it:`
    : `Your body positions measure well, so the ${contact} strike most likely comes from the club itself (where it bottoms out, the face, or the path), which one camera can't see. Filming face-on in slow motion with the ball in view, or noting the carry from a launch monitor, will narrow it down.`;
  return { kind: 'swing-better', gap, causes, text };
}

export const CONTACT_TIPS = {
  fat: 'Fat (chunked): the club hit the ground before the ball. Feel your weight and hips move toward the target in the downswing so most of your pressure is on the lead foot at impact, and the low point moves ahead of the ball. Trackman measures tour low points about 4 in (10 cm) past the ball with a 6-iron.',
  thin: 'Thin: the leading edge caught the ball\'s equator. Usually from standing up (early extension) or the low point being behind the ball so the club is rising at impact. Keep your chest down and your hips moving forward through the strike.',
  topped: 'Topped: the club hit the top of the ball. Often the head and chest lift before impact. Stay in your posture until the ball is gone.',
  shank: 'Shank: the hosel hit the ball. Usually the hands move away from the body in the downswing or the weight moves to the toes. Keep your weight centred and the hands close to the body through impact.',
  whiff: 'The ball did not move in the clip. If you hit it, make sure the ball is in view, or trim the clip to include the moment after impact.',
};

/** Pixel coordinates of the ball back to normalized image coordinates. */
export const toNormalized = (p, w, h) => ({ x: p.x / w, y: p.y / h });
export { CLUB_BY_ID };
