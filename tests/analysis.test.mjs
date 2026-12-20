import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeSwing, metricScore, angleDiff, jointAngle, LM, METRICS, dropRepeats } from '../src/analysis.js';
import { coachingNotes } from '../src/coaching.js';

// Builds a synthetic swing at `fps` samples a second:
// 0.5 s still at address, then backswing, downswing, a 0.4 s
// follow-through and 0.5 s still at finish. The torso (hips to shoulders)
// is 0.25 of the frame high, so 1 cm is 0.005 of the frame.
// hipShift: cm the hips move toward the target by impact.
// hipSway: cm the hips slide away from the target by the top.
// headRise: cm the head rises by impact; headAhead: cm it moves toward the target.
const CM = 0.005;
function syntheticSwing({ fps = 30, back = 0.9, down = 0.3, hipShift = 11, hipSway = 0, headRise = 0, headAhead = 0, visibility = 1 } = {}) {
  const frames = [];
  const tAddr = 0.5, tTop = tAddr + back, tImp = tTop + down, tFin = tImp + 0.4, tEnd = tFin + 0.5;
  const ease = (u) => 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, Math.max(0, u)));
  for (let i = 0; i * (1 / fps) <= tEnd; i++) {
    const t = i / fps;
    let handY, hipX, headX, headY;
    if (t < tAddr) { handY = 0.75; hipX = 0; headX = 0; headY = 0; }
    else if (t < tTop) { const u = ease((t - tAddr) / back); handY = 0.75 - 0.5 * u; hipX = -hipSway * u; headX = 0; headY = 0; }
    else if (t < tImp) {
      // Hands speed up all the way down, as they do in a real downswing.
      const lin = (t - tTop) / down, u = ease(lin);
      handY = 0.25 + 0.5 * lin * lin; hipX = -hipSway + (hipSway + hipShift) * u; headX = headAhead * u; headY = headRise * u;
    } else if (t < tFin) { const u = ease((t - tImp) / 0.4); handY = 0.75 - 0.55 * u; hipX = hipShift; headX = headAhead; headY = headRise; }
    else { handY = 0.2; hipX = hipShift; headX = headAhead; headY = headRise; }

    const v = visibility;
    const lm = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: v }));
    lm[LM.NOSE] = { x: 0.5 + headX * CM, y: 0.2 - headY * CM, z: 0, visibility: v };
    lm[LM.L_SHOULDER] = { x: 0.56, y: 0.35, z: 0, visibility: v };
    lm[LM.R_SHOULDER] = { x: 0.44, y: 0.35, z: 0, visibility: v };
    lm[LM.L_HIP] = { x: 0.54 + hipX * CM, y: 0.6, z: 0, visibility: v };
    lm[LM.R_HIP] = { x: 0.46 + hipX * CM, y: 0.6, z: 0, visibility: v };
    lm[LM.L_WRIST] = { x: 0.5, y: handY, z: 0, visibility: v };
    lm[LM.R_WRIST] = { x: 0.5, y: handY, z: 0, visibility: v };
    frames.push({ t, lm, world: null });
  }
  return { frames, tAddr, tTop, tImp, tFin };
}

const byKey = (metrics) => Object.fromEntries(metrics.map((m) => [m.key, m]));

test('finds the four swing positions', () => {
  const { frames, tAddr, tTop, tImp } = syntheticSwing();
  const r = analyzeSwing(frames);
  const t = (i) => r.series[i].t;
  assert.ok(Math.abs(t(r.phases.address) - tAddr) < 0.15, `address at ${t(r.phases.address)}`);
  assert.ok(Math.abs(t(r.phases.top) - tTop) < 0.1, `top at ${t(r.phases.top)}`);
  assert.ok(Math.abs(t(r.phases.impact) - tImp) < 0.1, `impact at ${t(r.phases.impact)}`);
  assert.ok(r.phases.finish > r.phases.impact);
});

test('times the swing between frames', () => {
  // A tour-speed 0.25 s downswing is only 15 frames at 60 fps; whole-frame
  // timing would put the tempo out by 10% or more.
  const { frames, tAddr, tTop, tImp } = syntheticSwing({ fps: 60, back: 0.85, down: 0.25 });
  const { times } = analyzeSwing(frames).phases;
  assert.ok(Math.abs(times.address - tAddr) < 0.03, `address ${times.address}`);
  assert.ok(Math.abs(times.top - tTop) < 0.02, `top ${times.top}`);
  assert.ok(Math.abs(times.impact - tImp) < 0.03, `impact ${times.impact}`);
});

test('scores at most five features, and a textbook swing well', () => {
  assert.ok(Object.keys(METRICS).length <= 5);
  const r = analyzeSwing(syntheticSwing().frames);
  const m = byKey(r.metrics);
  assert.deepEqual(Object.keys(m).sort(), ['headStability', 'hipSwayTop', 'pelvisSwayImpact', 'tempoRatio']);
  assert.ok(m.tempoRatio.value > 2.4 && m.tempoRatio.value < 3.6, `tempo ${m.tempoRatio.value}`);
  assert.ok(Math.abs(m.pelvisSwayImpact.value - 11) < 1.5, `hips ${m.pelvisSwayImpact.value}`);
  assert.equal(m.headStability.status, 'ok');
  assert.ok(r.score >= 90, `score ${r.score}`);
});

test('a tour-like swing outscores one with typical amateur faults', () => {
  const tour = analyzeSwing(syntheticSwing({ back: 0.85, down: 0.25, hipShift: 11 }).frames);
  const amateur = analyzeSwing(syntheticSwing({ back: 0.6, down: 0.4, hipShift: 0, hipSway: 9, headRise: 6, headAhead: 5 }).frames);
  assert.ok(tour.score - amateur.score >= 30, `tour ${tour.score}, amateur ${amateur.score}`);
});

test('being a little outside a tour band costs little', () => {
  // One sd outside: 61. Inside: 100. Two sd: 14.
  const def = { range: [7, 20], sd: 5 };
  assert.equal(metricScore(10, def), 100);
  assert.equal(metricScore(2, def), 61);
  assert.equal(metricScore(-3, def), 14);
  const r = analyzeSwing(syntheticSwing({ hipShift: 5 }).frames);
  assert.ok(byKey(r.metrics).pelvisSwayImpact.score > 80);
});

test('flags a rushed backswing, hanging back and a rising head', () => {
  const r = analyzeSwing(syntheticSwing({ back: 0.5, down: 0.3, hipShift: -2, headRise: 8 }).frames);
  const m = byKey(r.metrics);
  assert.equal(m.tempoRatio.status, 'low');
  assert.equal(m.pelvisSwayImpact.status, 'low');
  assert.equal(m.headStability.status, 'up');
  const keys = coachingNotes(r.metrics).topThree.map((n) => n.key);
  assert.deepEqual(keys.sort(), ['headStability', 'pelvisSwayImpact', 'tempoRatio']);
});

test('a head that stays back and dips a little is not a fault', () => {
  const r = analyzeSwing(syntheticSwing({ headRise: -4, headAhead: -6 }).frames);
  assert.equal(byKey(r.metrics).headStability.score, 100);
  const ahead = analyzeSwing(syntheticSwing({ headAhead: 9 }).frames);
  assert.equal(byKey(ahead.metrics).headStability.status, 'forward');
});

test('does not score what the tracking could not see', () => {
  const r = analyzeSwing(syntheticSwing({ visibility: 0.3 }).frames);
  assert.ok(r.metrics.length > 0 && r.metrics.every((m) => !m.scored && m.unscoredReason));
  assert.equal(r.score, null);
  assert.deepEqual(coachingNotes(r.metrics).fixes, []);
});

test('fills gaps where no pose was detected', () => {
  const { frames } = syntheticSwing();
  for (let i = 5; i < frames.length; i += 7) { frames[i].lm = null; frames[i].world = null; }
  const r = analyzeSwing(frames);
  assert.ok(r.detectionRate < 1);
  assert.equal(r.metrics.length, 4);
  assert.ok(r.metrics.every((m) => m.scored));
});

test('only reports features that fit the camera view', () => {
  const { frames } = syntheticSwing();
  const faceOn = byKey(analyzeSwing(frames, { view: 'face-on' }).metrics);
  const dtl = byKey(analyzeSwing(frames, { view: 'down-the-line' }).metrics);
  assert.ok(faceOn.hipSwayTop && faceOn.pelvisSwayImpact && !faceOn.spineChange);
  assert.ok(dtl.spineChange && !dtl.hipSwayTop && !dtl.pelvisSwayImpact);
  assert.ok(faceOn.tempoRatio && dtl.tempoRatio && faceOn.headStability && dtl.headStability);
});

test('helpers', () => {
  assert.equal(metricScore(3, { range: [2.5, 3.5], tol: 1 }), 100);
  assert.equal(metricScore(4, { range: [2.5, 3.5], tol: 1 }), 50);
  assert.equal(metricScore(9, { range: [2.5, 3.5], tol: 1 }), 0);
  assert.equal(angleDiff(170, -170), 20);
  assert.ok(Math.abs(jointAngle({ x: 1, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 1 }) - 90) < 1e-9);
  assert.throws(() => analyzeSwing([{ t: 0, lm: null }]), /No golfer/);
});

test('a panning or tilting camera does not read as body movement', () => {
  const still = byKey(analyzeSwing(syntheticSwing().frames).metrics);
  // Shift every landmark across and down the frame through the swing, as a
  // handheld phone drifting does.
  const { frames } = syntheticSwing();
  for (const f of frames) {
    const dx = 0.15 * f.t, dy = 0.05 * f.t;
    f.lm = f.lm.map((p) => ({ ...p, x: p.x + dx, y: p.y + dy }));
  }
  const moved = byKey(analyzeSwing(frames).metrics);
  for (const k of ['headStability', 'hipSwayTop', 'pelvisSwayImpact']) {
    assert.ok(Math.abs(moved[k].value - still[k].value) < 0.5, `${k}: ${still[k].value} vs ${moved[k].value}`);
  }
});

test('a few frames where the whole body is mis-fitted are dropped', () => {
  const { frames } = syntheticSwing();
  const clean = analyzeSwing(frames);
  // Three frames in the follow-through where MediaPipe puts the whole body
  // (feet included) somewhere else, with the hands low.
  const at = clean.phases.impact + 6;
  for (const i of [at, at + 1, at + 2]) {
    frames[i].lm = frames[i].lm.map((p) => ({ ...p, y: p.y + 0.2 }));
  }
  const r = analyzeSwing(frames);
  assert.equal(r.glitches, 3);
  assert.equal(r.phases.impact, clean.phases.impact);
});

test('a screen recording of a 30 fps video is read at 30 fps, not 60', () => {
  const real = syntheticSwing({ fps: 30, back: 0.85, down: 0.25 }).frames;
  // What a 60 fps screen recording of it holds: every frame twice, the
  // repeat changed only by re-encoding (well under 0.1 grey levels).
  const recorded = [];
  real.forEach((f, i) => {
    // New frames change a lot while moving, a little while still.
    recorded.push({ ...f, change: i === 0 ? null : 1.2 });
    recorded.push({ ...f, t: +(f.t + 1 / 60).toFixed(4), change: i % 4 ? 0.03 : 0.17 });
  });
  const r = analyzeSwing(recorded);
  assert.equal(r.repeats, real.length);
  assert.ok(Math.abs(r.contentFps - 30) < 0.5, `fps ${r.contentFps}`);
  const tempo = (a) => a.metrics.find((m) => m.key === 'tempoRatio').value;
  assert.ok(Math.abs(tempo(r) - tempo(analyzeSwing(real))) < 0.01);
});

test('a camera clip keeps every frame, even standing still', () => {
  // Sensor noise and smooth motion: no frame is far below its neighbours.
  const frames = syntheticSwing().frames.map((f, i) => ({ ...f, change: i ? 0.35 + (i % 3) * 0.2 + Math.abs(Math.sin(i / 8)) * 3 : null }));
  assert.equal(dropRepeats(frames).repeats, 0);
});

test('a screen recording of a 24 fps video (two repeats in a row) is read at 24 fps', () => {
  const real = syntheticSwing({ fps: 24, back: 0.85, down: 0.25 }).frames;
  const recorded = [];
  real.forEach((f, i) => {
    // 3:2 pulldown into 60: each frame shown 3 or 2 times.
    const n = i % 2 ? 2 : 3;
    for (let k = 0; k < n; k++) recorded.push({ ...f, t: +(f.t + k / 60).toFixed(4), change: k ? 0.05 : i ? 1.5 : null });
  });
  const r = analyzeSwing(recorded);
  assert.equal(r.repeats, recorded.length - real.length);
  assert.ok(Math.abs(r.contentFps - 24) < 0.5, `fps ${r.contentFps}`);
});

test('the ball sets impact face-on only', async () => {
  const { remeasureWithBall } = await import('../src/analysis.js');
  const fo = analyzeSwing(syntheticSwing().frames, { view: 'face-on' });
  const dtl = analyzeSwing(syntheticSwing().frames, { view: 'down-the-line' });
  const early = fo.phases.impact - 3;
  assert.equal(remeasureWithBall(fo, { impactIndex: early }).phases.impact, early);
  // Down the line the clubhead hides the ball before impact.
  assert.equal(remeasureWithBall(dtl, { impactIndex: early }).phases.impact, dtl.phases.impact);
});
