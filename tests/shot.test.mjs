import { test } from 'node:test';
import assert from 'node:assert/strict';
import { flyBall, ballSpeedForCarry } from '../src/flight.js';
import { CLUBS, LEVELS, referenceShot, clubSwingTargets } from '../src/clubs.js';
import { trackBall, findBall } from '../src/ball.js';
import { evaluateShot, explainMismatch, inferContact, overallScore } from '../src/shot.js';

// ------------------------------------------------------------ flight model

test('flight model reproduces Trackman PGA Tour carries', () => {
  // Driver is the hardest (low spin); every other club is within 5%.
  for (const c of CLUBS) {
    const r = c.pga;
    if (r.est) continue;
    const carry = flyBall({ ballSpeed: r.ballSpeed, launch: r.launch, spin: r.spin }).carry;
    const err = Math.abs(carry / r.carry - 1);
    assert.ok(err < (c.id === 'driver' ? 0.09 : 0.05), `${c.label}: model ${carry.toFixed(0)} vs ${r.carry}`);
  }
});

test('flight model: peak heights and landing angles are tour-like', () => {
  const seven = flyBall({ ballSpeed: 120, launch: 16.3, spin: 7097 });
  assert.ok(Math.abs(seven.apex - 32) < 4, `7-iron apex ${seven.apex}`);
  assert.ok(Math.abs(seven.landAngle - 50) < 4, `7-iron land ${seven.landAngle}`);
});

test('ballSpeedForCarry inverts the model', () => {
  const v = ballSpeedForCarry(150, 18, 7000);
  assert.ok(Math.abs(flyBall({ ballSpeed: v, launch: 18, spin: 7000 }).carry - 150) < 0.5);
});

// ------------------------------------------------------------ club library

test('the club library covers a full set and every level', () => {
  const ids = CLUBS.map((c) => c.id);
  for (const id of ['driver', '3w', '5w', 'hybrid', '4i', '5i', '6i', '7i', '8i', '9i', 'pw', 'gw', 'sw', 'lw']) assert.ok(ids.includes(id), id);
  for (const l of LEVELS) for (const c of CLUBS) {
    const r = referenceShot(c.id, l.id);
    assert.ok(r.carry > 20 && r.carry < 300, `${l.id} ${c.id} carry ${r.carry}`);
    assert.ok(r.ballSpeed > 40 && r.ballSpeed < 180);
  }
});

test('longer clubs carry further at every level', () => {
  const order = ['driver', '3w', '5w', '4i', '5i', '6i', '7i', '8i', '9i', 'pw', 'gw', 'sw', 'lw'];
  for (const l of LEVELS) {
    const carries = order.map((id) => referenceShot(id, l.id).carry);
    for (let i = 1; i < carries.length; i++) assert.ok(carries[i] <= carries[i - 1] * 1.01, `${l.id}: ${order[i]} ${carries[i]} >= ${order[i - 1]} ${carries[i - 1]}`);
  }
});

test('higher handicaps carry less than tour players', () => {
  const pga = referenceShot('7i', 'pga').carry;
  const m1 = referenceShot('7i', 'm1').carry, m4 = referenceShot('7i', 'm4').carry;
  assert.ok(pga > m1 && m1 > m4);
});

test('swing targets change with the club where the data says so', () => {
  assert.deepEqual(clubSwingTargets('driver').tempoRatio.range, [2.7, 5.1]);
  assert.deepEqual(clubSwingTargets('7i').tempoRatio.range, [2.9, 4.7]);
  assert.ok(clubSwingTargets('driver').pelvisSwayImpact.range[0] < clubSwingTargets('7i').pelvisSwayImpact.range[0]);
});

// ------------------------------------------------------------ ball tracker

/** Synthetic scene: green grass, a white ball that sits still, then flies. */
function scene({ w = 320, h = 180, n = 40, leave = 20, r = 3, start = { x: 160, y: 150 }, v = { x: 9, y: -6 }, ballMoves = true, shadowAt = null } = {}) {
  const frames = [];
  for (let i = 0; i < n; i++) {
    const gray = new Uint8Array(w * h).fill(90);
    // Some texture so it isn't trivially flat.
    for (let k = 0; k < gray.length; k += 7) gray[k] = 80 + ((k * 31) % 20);
    let p = start;
    if (ballMoves && i >= leave) p = { x: start.x + v.x * (i - leave + 1), y: start.y + v.y * (i - leave + 1) };
    if (shadowAt != null && i >= shadowAt && i < shadowAt + 3) {
      // A dark shadow passes over the resting ball.
      for (let y = start.y - 8; y < start.y + 8; y++) for (let x = start.x - 30; x < start.x + 30; x++) gray[y * w + x] = 40;
    }
    const drawBall = !(shadowAt != null && i >= shadowAt && i < shadowAt + 3);
    if (drawBall && p.x > r && p.x < w - r && p.y > r && p.y < h - r) {
      for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) if (x * x + y * y <= r * r) gray[Math.round(p.y + y) * w + Math.round(p.x + x)] = 235;
    }
    frames.push({ t: i / 30, w, h, gray });
  }
  return frames;
}
const roi = { x0: 100, y0: 120, x1: 220, y1: 175 };

test('finds the ball at address', () => {
  const b = findBall(scene()[0], roi, 3);
  assert.ok(b && Math.abs(b.x - 160) <= 1 && Math.abs(b.y - 150) <= 1, JSON.stringify(b));
});

test('finds when the ball leaves and follows its flight', () => {
  const r = trackBall(scene(), { roi, expectedR: 3, address: 2, impact: 19 });
  assert.equal(r.found, true);
  assert.equal(r.leaveIndex, 20);
  assert.ok(r.points.length >= 4, `points ${r.points.length}`);
  // Launch in the image: atan(6/9) = 33.7 degrees, speed sqrt(81+36)*30 px/s.
  assert.ok(Math.abs(r.imageAngle - 33.7) < 3, `angle ${r.imageAngle}`);
  assert.ok(Math.abs(r.imageSpeed - Math.hypot(9, 6) * 30) < 25, `speed ${r.imageSpeed}`);
});

test('a shadow over the ball before impact is not taken as impact', () => {
  const r = trackBall(scene({ shadowAt: 12 }), { roi, expectedR: 3, address: 2, impact: 19 });
  assert.equal(r.leaveIndex, 20);
});

test('a ball that never moves is reported as staying put', () => {
  const r = trackBall(scene({ ballMoves: false }), { roi, expectedR: 3, address: 2, impact: 19 });
  assert.equal(r.found, false);
  assert.equal(r.stayed, true);
});

test('no ball in view', () => {
  const frames = scene({ start: { x: 10, y: 10 } });
  const r = trackBall(frames, { roi, expectedR: 3, address: 2, impact: 19 });
  assert.equal(r.ball, null);
});

// ------------------------------------------------------------ shot scoring

test('the video reads the strike but only what you enter is scored', () => {
  // Video ball speed rests on a guessed body size and the slow-motion
  // setting, so it can describe the shot but not score it.
  const good = evaluateShot({ clubId: '7i', levelId: 'pga', launch: { launch: 16, ballSpeed: 122 } });
  assert.equal(good.contact, 'solid');
  assert.equal(good.score, null);
  const fat = evaluateShot({ clubId: '7i', levelId: 'pga', launch: { launch: 17, ballSpeed: 75 } });
  assert.equal(fat.contact, 'fat');
  assert.equal(fat.score, null);
  assert.ok(fat.metrics.length && fat.metrics.every((m) => !m.scored));
  const told = evaluateShot({ clubId: '7i', levelId: 'pga', manual: { contact: 'solid', carry: 172 } });
  assert.ok(told.score >= 90, `told ${told.score}`);
});

test('what the golfer reports beats the video', () => {
  const s = evaluateShot({ clubId: '7i', levelId: 'm2', launch: { launch: 16, ballSpeed: 110 }, manual: { contact: 'fat', carry: 95 } });
  assert.equal(s.contact, 'fat');
  assert.equal(s.contactSource, 'you');
  assert.equal(s.carrySource, 'you');
  assert.ok(s.score < 60, `score ${s.score}`);
});

test('contact guesses from launch', () => {
  const ref = referenceShot('7i', 'pga');
  assert.equal(inferContact({ launch: 2, ballSpeed: 80 }, ref), 'topped');
  assert.equal(inferContact({ launch: 6, ballSpeed: 110 }, ref), 'thin');
  assert.equal(inferContact({ launch: 18, ballSpeed: 70 }, ref), 'fat');
  assert.equal(inferContact({ launch: 16, ballSpeed: 121 }, ref), 'solid');
});

test('nothing to score without a result', () => {
  const s = evaluateShot({ clubId: 'driver', levelId: 'pga' });
  assert.equal(s.score, null);
  assert.equal(overallScore(77, s.score), 77);
});

test('a high swing score with a chunked shot is flagged and explained', () => {
  const shot = evaluateShot({ clubId: '7i', levelId: 'm2', manual: { contact: 'fat', carry: 70 } });
  const metrics = [
    { key: 'tempoRatio', label: 'Tempo', status: 'ok', score: 100, scored: true },
    { key: 'pelvisSwayImpact', label: 'Hips toward target at impact', status: 'low', score: 20, scored: true },
  ];
  const m = explainMismatch(88, shot, metrics);
  assert.equal(m.kind, 'swing-better');
  assert.deepEqual(m.causes.map((c) => c.key), ['pelvisSwayImpact']);
  assert.ok(overallScore(88, shot.score) < 60, 'overall drops with a bad shot');
  // Nothing at impact looks off: say the camera can't see the cause.
  const m2 = explainMismatch(88, shot, [metrics[0]]);
  assert.equal(m2.causes.length, 0);
  assert.match(m2.text, /club itself/);
});

test('launch numbers are not trusted when the ball flies the wrong way or at an impossible angle', async () => {
  const { measureLaunch } = await import('../src/shot.js');
  const track = { found: true, points: [{}, {}, {}], direction: -1, imageAngle: 15, imageSpeed: 1000 };
  const wrong = measureLaunch(track, { view: 'face-on', pxPerM: 100, handed: 'right' });
  assert.equal(wrong.wrongWay, true);
  assert.equal(wrong.launch, undefined);
  const ok = measureLaunch({ ...track, direction: 1 }, { view: 'face-on', pxPerM: 100, handed: 'right' });
  assert.equal(ok.launch, 15);
  const s = evaluateShot({ clubId: '7i', levelId: 'pga', launch: { launch: 54, ballSpeed: 65 } });
  assert.equal(s.launch, undefined, 'a 54° 7-iron launch means the camera was not face-on');
  assert.equal(s.contact, null, 'no strike guessed from bad launch numbers');
  // Down the line: nothing measured.
  assert.equal(measureLaunch({ ...track, direction: 1 }, { view: 'down-the-line', pxPerM: 100 }).launch, undefined);
});
