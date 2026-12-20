// Runs the real app in headless Chromium on a set of clips and checks the
// ranking: tour swings should score above yours. Prints which feature puts
// them in the wrong order if they don't, and writes one row per clip to
// results.csv in the clips folder.
//
//   npm run check-clips -- clips/            (reads clips/clips.csv)
//   npm run check-clips -- my-list.csv [--model pose_landmarker_full.task] [--shots dir] [--dump dir]
//
// clips.csv columns (only file is required; see clips/clips.example.csv):
//   file     video path, relative to the CSV (any format ffmpeg reads)
//   group    pro | mine
//   view     face-on | down-the-line          (default face-on)
//   slowmo   1, 2, 4 or 8: how many times slower than real life the clip plays
//   club     driver, 3w ... 7i ... lw          (default 7i)
//   handed   right | left                     (default right)
//   start, end   seconds to trim to one swing
//   contact, carry   the shot result, if known (only for your own clips)
//   name     label (default: the file name)
//
// Needs Playwright (preinstalled in cloud sessions; otherwise
// `npm i -D playwright && npx playwright install chromium`) and, for
// anything but WebM, ffmpeg: Playwright's Chromium can't decode H.264.
import { readFileSync, mkdirSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseClipsCsv, rankingReport, formatReport, resultsCsv } from './clip-report.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const args = process.argv.slice(2);
const opt = (name, dflt) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : dflt; };
let list = args[0];
if (!list || list.startsWith('--')) { console.error('Usage: npm run check-clips -- <clips folder or clips.csv>'); process.exit(1); }
if (existsSync(list) && statSync(list).isDirectory()) list = path.join(list, 'clips.csv');
if (!existsSync(list)) { console.error(`No clip list at ${list}. Copy clips/clips.example.csv to clips/clips.csv and fill it in.`); process.exit(1); }
const baseDir = path.dirname(path.resolve(list));
const clips = list.endsWith('.json') ? JSON.parse(readFileSync(list, 'utf8')) : parseClipsCsv(readFileSync(list, 'utf8'));
if (!clips.length) { console.error(`${list} lists no clips.`); process.exit(1); }
const model = opt('--model', null);
const shots = opt('--shots', null);
const dump = opt('--dump', null);
if (dump) mkdirSync(dump, { recursive: true });
if (shots) mkdirSync(shots, { recursive: true });

// Every clip as WebM, converted once and kept next to the originals.
const webmDir = path.join(baseDir, '.webm');
function asWebm(file) {
  const src = path.resolve(baseDir, file);
  if (!existsSync(src)) throw new Error(`Video not found: ${src}`);
  if (src.toLowerCase().endsWith('.webm')) return src;
  mkdirSync(webmDir, { recursive: true });
  const out = path.join(webmDir, path.basename(src).replace(/\.[^.]+$/, '') + '.webm');
  if (existsSync(out) && statSync(out).mtimeMs >= statSync(src).mtimeMs) return out;
  console.error(`Converting ${path.basename(src)} to WebM…`);
  // Keeps the frame rate and timing; drops sound.
  const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', src, '-an', '-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', '30', '-deadline', 'realtime', '-cpu-used', '8', '-row-mt', '1', out], { stdio: 'inherit' });
  if (r.error) throw new Error(`ffmpeg is needed to convert ${path.basename(src)} (Playwright's Chromium can't play H.264). Install ffmpeg or convert the clip to WebM yourself.`);
  if (r.status !== 0) throw new Error(`ffmpeg could not convert ${src}.`);
  return out;
}

// Always rebuild (under a second), so the check never runs a stale build.
console.error('Building the app…');
if (spawnSync('npm', ['run', 'build'], { cwd: root, stdio: 'ignore' }).status !== 0) { console.error('npm run build failed.'); process.exit(1); }

const port = 4317;
const server = spawn('npx', ['vite', 'preview', '--port', String(port), '--strictPort'], { cwd: root, stdio: 'ignore' });
for (let i = 0; i < 50; i++) {
  try { await fetch(`http://localhost:${port}/`); break; } catch { await new Promise((r) => setTimeout(r, 200)); }
}

const browser = await chromium.launch();
const results = [];
try {
  for (const c of clips) {
    const base = { name: c.name, group: c.group ?? 'mine', view: c.view ?? 'face-on', club: c.club ?? '7i', slowmo: c.slowmo ?? 1 };
    let file;
    try { file = asWebm(c.file); } catch (e) { console.log(`${c.name}: ERROR ${e.message}`); results.push({ ...base, error: e.message }); continue; }
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    page.on('pageerror', (e) => console.error(`[${c.name}] page error`, e.message));
    if (model) {
      await page.route('**/pose_landmarker_full.task', (route) => route.fulfill({ body: readFileSync(model), contentType: 'application/octet-stream' }));
    }
    await page.goto(`http://localhost:${port}/`);
    await page.setInputFiles('#file', file);
    await page.waitForFunction(() => !document.getElementById('analyze').disabled);
    await page.check(`input[name=handed][value=${c.handed ?? 'right'}]`);
    await page.check(`input[name=view][value=${base.view}]`);
    await page.selectOption('#slowmo', String(base.slowmo));
    await page.selectOption('#club', base.club);
    if (c.level) await page.selectOption('#level', c.level);
    await page.selectOption('#contact', c.contact ?? '');
    if (c.carry) await page.fill('#carry', String(c.carry));
    if (c.start != null) await page.fill('#start', String(c.start));
    if (c.end != null) await page.fill('#end', String(c.end));
    const t0 = Date.now();
    await page.click('#analyze');
    const ticker = setInterval(async () => {
      try { console.error(`[${c.name}] ${await page.$eval('#progress-text', (e) => e.textContent)}`); } catch {}
    }, 15000);
    try {
      await page.waitForFunction(() => !document.getElementById('results').hidden || !document.getElementById('error').hidden, null, { timeout: 600000 });
    } finally { clearInterval(ticker); }
    const err = await page.$eval('#error', (e) => (e.hidden ? null : e.textContent));
    if (err) { console.log(`${c.name}: ERROR ${err}`); results.push({ ...base, error: err }); await page.close(); continue; }
    const r = await page.evaluate(() => {
      const a = window.__swing.analysis;
      const t = a.ball.track;
      const times = a.phases.times ?? {};
      return {
        swing: a.score, shot: a.shot.score, overall: a.overall,
        detectionRate: +a.detectionRate.toFixed(2), sampleFps: a.sampleFps, contentFps: +a.contentFps.toFixed(1), repeats: a.repeats, glitches: a.glitches,
        downswing: (times.impact - times.top) / a.options.slowMotion,
        phases: Object.fromEntries(['address', 'top', 'impact'].map((k) => [k, +(times[k] ?? a.series[a.phases[k]].t).toFixed(3)])),
        impactFromBall: !!a.phases.impactFromBall,
        ball: t ? { found: !!t.ball, left: t.leaveIndex >= 0, points: t.points.length } : null,
        mismatch: a.mismatch && { kind: a.mismatch.kind, causes: a.mismatch.causes.map((x) => x.key) },
        metrics: Object.fromEntries(a.metrics.map((m) => [m.key, { v: +m.value.toFixed(2), s: m.score, st: m.status, scored: m.scored, conf: +m.confidence.toFixed(2), reason: m.unscoredReason }])),
      };
    });
    if (dump) {
      const d = await page.evaluate(() => {
        const a = window.__swing.analysis;
        // The raw frames as MediaPipe returned them (before any cleaning),
        // so the analysis can be replayed exactly in Node.
        const r4 = (v) => Math.round(v * 1e4) / 1e4;
        return {
          options: a.options, phases: a.phases,
          frames: window.__swing.frames.map((f) => ({ t: f.t, change: f.change == null ? null : r4(f.change), lm: f.lm ? f.lm.map((p) => [r4(p.x), r4(p.y), r4(p.z ?? 0), r4(p.visibility ?? 1)]) : null })),
        };
      });
      writeFileSync(path.join(dump, `${c.name}.json`), JSON.stringify({ clip: c, ...d }));
    }
    Object.assign(r, base, { seconds: Math.round((Date.now() - t0) / 1000) });
    results.push(r);
    console.log(`${c.name} (${base.group}, ${base.view}): swing ${r.swing ?? 'n/a'}, tempo ${r.metrics.tempoRatio?.v ?? '-'} : 1, read at ${r.sampleFps} fps${r.repeats ? ` (${r.repeats} repeated frames dropped: really ${r.contentFps} fps)` : ''}, ${r.seconds} s`);
    if (shots) await page.screenshot({ path: path.join(shots, `${c.name}.png`), fullPage: true });
    await page.close();
  }
} finally {
  await browser.close();
  server.kill();
}

const csvOut = path.join(baseDir, 'results.csv');
writeFileSync(csvOut, resultsCsv(results));
console.log(formatReport(rankingReport(results)));
console.log(`\nOne row per clip, with warnings: ${csvOut}`);
