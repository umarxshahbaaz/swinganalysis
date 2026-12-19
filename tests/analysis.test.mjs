import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeSwing, metricScore, angleDiff, jointAngle, LM } from '../src/analysis.js';
import { coachingNotes } from '../src/coaching.js';

// Builds a synthetic face-on swing at 30 fps:
// 0.5 s still at address, 0.9 s backswing, 0.3 s downswing,
// 0.4 s follow-through, 0.5 s still at finish.
function syntheticSwing({ fps = 30, back = 0.9, down = 0.3, shoulderTurn = 90, hipTurn = 45, headShift = 0 } = {}) {
  const frames = [];
  const tAddr = 0.5, tTop = tAddr + back, tImp = tTop + down, tFin = tImp + 0.4, tEnd = tFin + 0.5;
  const ease = (u) => 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, Math.max(0, u)));
  for (let i = 0; i * (1 / fps) <= tEnd; i++) {
    const t = i / fps;
    let handY, turn;
    if (t < tAddr) { handY = 0.75; turn = 0; }
    else if (t < tTop) { const u = ease((t - tAddr) / back); handY = 0.75 - 0.5 * u; turn = u; }
    else if (t < tImp) { const u = ease((t - tTop) / down); handY = 0.25 + 0.5 * u; turn = 1 - u; }
    else if (t < tFin) { const u = ease((t - tImp) / 0.4); handY = 0.75 - 0.55 * u; turn = -u; }
    else { handY = 0.2; turn = -1; }

    const headX = 0.5 + (t >= tAddr && t <= tTop ? headShift * ease((t - tAddr) / back) : 0);
    const lm = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 1 }));
    lm[LM.NOSE] = { x: headX, y: 0.2, z: 0, visibility: 1 };
    lm[LM.L_SHOULDER] = { x: 0.56, y: 0.35, z: 0, visibility: 1 };
    lm[LM.R_SHOULDER] = { x: 0.44, y: 0.35, z: 0, visibility: 1 };
    lm[LM.L_HIP] = { x: 0.54, y: 0.6, z: 0, visibility: 1 };
    lm[LM.R_HIP] = { x: 0.46, y: 0.6, z: 0, visibility: 1 };
    lm[LM.L_WRIST] = { x: 0.5, y: handY, z: 0, visibility: 1 };
    lm[LM.R_WRIST] = { x: 0.5, y: handY, z: 0, visibility: 1 };

    const rot = (deg, r) => { const a = (deg * Math.PI) / 180; return { x: r * Math.cos(a), z: r * Math.sin(a) }; };
    const world = Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0 }));
    const s = rot(shoulderTurn * turn, 0.2), h = rot(hipTurn * turn, 0.15);
    world[LM.L_SHOULDER] = { x: s.x, y: -0.5, z: s.z };
    world[LM.R_SHOULDER] = { x: -s.x, y: -0.5, z: -s.z };
    world[LM.L_HIP] = { x: h.x, y: 0, z: h.z };
    world[LM.R_HIP] = { x: -h.x, y: 0, z: -h.z };
    // Straight lead arm.
    world[LM.L_ELBOW] = { x: s.x, y: -0.25, z: s.z };
    world[LM.L_WRIST] = { x: s.x, y: 0, z: s.z };
    frames.push({ t, lm, world });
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

test('measures tempo and rotation of a textbook swing', () => {
  const r = analyzeSwing(syntheticSwing().frames);
  const m = byKey(r.metrics);
  assert.ok(m.tempoRatio.value > 2.4 && m.tempoRatio.value < 3.6, `tempo ${m.tempoRatio.value}`);
  assert.ok(Math.abs(m.shoulderTurn.value - 90) < 8, `shoulders ${m.shoulderTurn.value}`);
  assert.ok(Math.abs(m.hipTurn.value - 45) < 8, `hips ${m.hipTurn.value}`);
  assert.ok(m.leadArmTop.value > 170);
  assert.ok(r.score >= 85, `score ${r.score}`);
});

test('flags a rushed backswing and a short turn', () => {
  const r = analyzeSwing(syntheticSwing({ back: 0.45, down: 0.3, shoulderTurn: 55 }).frames);
  const m = byKey(r.metrics);
  assert.equal(m.tempoRatio.status, 'low');
  assert.equal(m.shoulderTurn.status, 'low');
  const notes = coachingNotes(r.metrics);
  const keys = notes.topThree.map((n) => n.key);
  assert.ok(keys.includes('tempoRatio'));
  assert.ok(keys.includes('shoulderTurn'));
});

test('flags head movement', () => {
  const r = analyzeSwing(syntheticSwing({ headShift: 0.08 }).frames);
  assert.equal(byKey(r.metrics).headLateralTop.status, 'high');
});

test('fills gaps where no pose was detected', () => {
  const { frames } = syntheticSwing();
  for (let i = 5; i < frames.length; i += 7) { frames[i].lm = null; frames[i].world = null; }
  const r = analyzeSwing(frames);
  assert.ok(r.detectionRate < 1);
  assert.ok(r.metrics.length > 5);
});

test('only reports metrics that fit the camera view', () => {
  const { frames } = syntheticSwing();
  const faceOn = byKey(analyzeSwing(frames, { view: 'face-on' }).metrics);
  const dtl = byKey(analyzeSwing(frames, { view: 'down-the-line' }).metrics);
  assert.ok(faceOn.hipSwayTop && !faceOn.spineChange);
  assert.ok(dtl.spineChange && !dtl.hipSwayTop);
  assert.ok(faceOn.shoulderTurn && !dtl.shoulderTurn, 'rotation is only scored face-on');
});

test('helpers', () => {
  assert.equal(metricScore(3, { range: [2.5, 3.5], tol: 1 }), 100);
  assert.equal(metricScore(4, { range: [2.5, 3.5], tol: 1 }), 50);
  assert.equal(metricScore(9, { range: [2.5, 3.5], tol: 1 }), 0);
  assert.equal(angleDiff(170, -170), 20);
  assert.ok(Math.abs(jointAngle({ x: 1, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 1 }) - 90) < 1e-9);
  assert.throws(() => analyzeSwing([{ t: 0, lm: null }]), /No golfer/);
});
