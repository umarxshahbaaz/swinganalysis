// Runs the real app (built with `npm run build`) in headless Chromium on a
// list of clips and prints what it measured, so swing scores can be checked
// against what the ball actually did.
//
//   node scripts/check-clips.mjs clips.json [--model path/to/pose_landmarker_full.task] [--shots dir]
//
// clips.json: [{ "name", "file" (WebM: Playwright's Chromium can't decode
// H.264), "club", "view", "slowmo", "handed", "start", "end", "level",
// "contact", "carry" }]. Needs Playwright (`npm i -D playwright`, or a global
// install) and a static server for dist/ (this script starts `vite preview`).
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const args = process.argv.slice(2);
const opt = (name, dflt) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : dflt; };
const clips = JSON.parse(readFileSync(args[0], 'utf8'));
const model = opt('--model', null);
const shots = opt('--shots', null);
const out = opt('--out', null);
const dump = opt('--dump', null);
if (dump) mkdirSync(dump, { recursive: true });
if (shots) mkdirSync(shots, { recursive: true });

const port = 4317;
const server = spawn('npx', ['vite', 'preview', '--port', String(port), '--strictPort'], { stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 2500));

const browser = await chromium.launch();
const results = [];
try {
  for (const c of clips) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    page.on('pageerror', (e) => console.error(`[${c.name}] page error`, e.message));
    if (model) {
      await page.route('**/pose_landmarker_full.task', (route) => route.fulfill({ body: readFileSync(model), contentType: 'application/octet-stream' }));
    }
    await page.goto(`http://localhost:${port}/`);
    await page.setInputFiles('#file', c.file);
    await page.waitForFunction(() => !document.getElementById('analyze').disabled);
    await page.check(`input[name=handed][value=${c.handed ?? 'right'}]`);
    await page.check(`input[name=view][value=${c.view ?? 'down-the-line'}]`);
    await page.selectOption('#slowmo', String(c.slowmo ?? 1));
    await page.selectOption('#club', c.club ?? '7i');
    await page.selectOption('#level', c.level ?? 'pga');
    await page.selectOption('#contact', c.contact ?? '');
    if (c.carry) await page.fill('#carry', String(c.carry));
    if (c.start != null) await page.fill('#start', String(c.start));
    if (c.end != null) await page.fill('#end', String(c.end));
    const t0 = Date.now();
    await page.click('#analyze');
    const ticker = setInterval(async () => {
      try { console.error(`[${c.name}] ${await page.$eval('#progress-text', (e) => e.textContent)}`); } catch {}
    }, 15000);
    await page.waitForFunction(() => !document.getElementById('results').hidden || !document.getElementById('error').hidden, null, { timeout: 600000 });
    clearInterval(ticker);
    const err = await page.$eval('#error', (e) => (e.hidden ? null : e.textContent));
    if (err) { console.log(`${c.name}: ERROR ${err}`); results.push({ name: c.name, error: err }); await page.close(); continue; }
    const r = await page.evaluate(() => {
      const a = window.__swing.analysis;
      const t = a.ball.track;
      return {
        swing: a.score, shot: a.shot.score, overall: a.overall,
        phases: Object.fromEntries(['address', 'top', 'impact', 'finish'].map((k) => [k, +a.series[a.phases[k]].t.toFixed(3)])),
        impactFromBall: !!a.phases.impactFromBall,
        ball: t ? { found: !!t.ball, at: t.ball && { x: Math.round(t.ball.x), y: Math.round(t.ball.y), r: +t.ball.r.toFixed(1) }, left: t.leaveIndex >= 0, stayed: !!t.stayed, points: t.points.length, imageAngle: t.imageAngle && +t.imageAngle.toFixed(1), notes: t.notes } : null,
        contact: a.shot.contact, contactSource: a.shot.contactSource,
        launch: a.shot.launch, ballSpeed: a.shot.ballSpeed, carry: a.shot.carry,
        mismatch: a.mismatch && { kind: a.mismatch.kind, causes: a.mismatch.causes.map((x) => x.key) },
        metrics: Object.fromEntries(a.metrics.map((m) => [m.key, { v: +m.value.toFixed(2), s: m.score, st: m.status, scored: m.scored, conf: +m.confidence.toFixed(2) }])),
      };
    });
    if (dump) {
      // The pose track and phases, so the ball tracker can be re-run on the
      // same clip in Node without the browser.
      const d = await page.evaluate(() => {
        const a = window.__swing.analysis;
        return { options: a.options, torso: a.torso, phases: a.phases, times: a.series.map((s) => s.t), lm: a.track.map((f) => f.lm.map((p) => [+p.x.toFixed(4), +p.y.toFixed(4)])) };
      });
      writeFileSync(path.join(dump, `${c.name}.json`), JSON.stringify({ clip: c, ...d }));
    }
    r.name = c.name; r.seconds = Math.round((Date.now() - t0) / 1000);
    results.push(r);
    console.log(JSON.stringify(r));
    if (shots) await page.screenshot({ path: path.join(shots, `${c.name}.png`), fullPage: true });
    await page.close();
  }
} finally {
  await browser.close();
  server.kill();
}
if (out) writeFileSync(out, JSON.stringify(results, null, 2));
