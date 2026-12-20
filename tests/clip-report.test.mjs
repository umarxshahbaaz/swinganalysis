import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseClipsCsv, rankingReport, clipWarnings, resultsCsv } from '../scripts/clip-report.mjs';

test('reads the clip list', () => {
  const clips = parseClipsCsv('# note\nfile,group,view,slowmo,start\npros/adam.mp4,PRO,face-on,4,0.5\nme.mov,,,,\n');
  assert.equal(clips.length, 2);
  assert.deepEqual(clips[0], { file: 'pros/adam.mp4', group: 'pro', view: 'face-on', slowmo: 4, start: 0.5, name: 'adam' });
  assert.equal(clips[1].group, 'mine');
  assert.throws(() => parseClipsCsv('file,slowmo\na.mp4,fast\n'), /number/);
  assert.throws(() => parseClipsCsv('name\nx\n'), /file/);
});

const clip = (name, group, view, swing, feats) => ({
  name, group, view, swing,
  metrics: Object.fromEntries(Object.entries(feats).map(([k, s]) => [k, { v: 0, s, scored: true }])),
});

test('says whether pros rank above your swings, and which feature reorders them', () => {
  const report = rankingReport([
    clip('p1', 'pro', 'face-on', 90, { tempoRatio: 100, headStability: 60 }),
    clip('p2', 'pro', 'face-on', 85, { tempoRatio: 100, headStability: 70 }),
    clip('m1', 'mine', 'face-on', 70, { tempoRatio: 40, headStability: 100 }),
    clip('m2', 'mine', 'face-on', 88, { tempoRatio: 76, headStability: 100 }),
    clip('d1', 'mine', 'down-the-line', 60, { tempoRatio: 50 }),
    { name: 'bad', group: 'pro', view: 'face-on', error: 'No golfer' },
  ]);
  const fo = report.views.find((v) => v.view === 'face-on');
  assert.equal(fo.pros, 2);
  assert.equal(fo.proWinRate, 0.75);
  assert.match(fo.verdict, /mostly/);
  const byKey = Object.fromEntries(fo.features.map((f) => [f.key, f]));
  assert.equal(byKey.tempoRatio.reorders, false);
  assert.equal(byKey.headStability.reorders, true);
  assert.match(report.views.find((v) => v.view === 'down-the-line').verdict, /Need both/);
});

test('flags a slow-motion setting that does not match the clip', () => {
  assert.match(clipWarnings({ downswing: 0.06, metrics: {} })[0], /slowmo/);
  assert.deepEqual(clipWarnings({ downswing: 0.27, detectionRate: 1, metrics: {} }), []);
  const csv = resultsCsv([{ name: 'a', group: 'pro', view: 'face-on', swing: 80, downswing: 0.27, detectionRate: 1, metrics: { tempoRatio: { v: 3.4, s: 100, scored: true } } }]);
  assert.match(csv.split('\n')[1], /^a,pro,face-on,,,80,,,3.4,0.270,3.4,100,/);
});
