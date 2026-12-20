// Pure helpers for check-clips.mjs: read the clip list, and turn results
// into a ranking report (do tour swings score above yours, and if not,
// which feature puts them in the wrong order). No browser here, so it is
// unit tested in Node.

export const FEATURES = ['tempoRatio', 'headStability', 'hipSwayTop', 'pelvisSwayImpact', 'spineChange'];

const NUMERIC = new Set(['slowmo', 'start', 'end', 'carry']);

/** Parse the clip list CSV. Blank lines and lines starting with # are skipped. */
export function parseClipsCsv(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith('#'));
  if (!lines.length) return [];
  const split = (l) => l.split(',').map((c) => c.trim());
  const head = split(lines[0]).map((h) => h.toLowerCase());
  if (!head.includes('file')) throw new Error('clips.csv needs a "file" column.');
  return lines.slice(1).map((line, i) => {
    const cells = split(line);
    const c = {};
    head.forEach((h, k) => {
      const v = cells[k] ?? '';
      if (v === '') return;
      c[h] = NUMERIC.has(h) ? Number(v) : v;
    });
    for (const k of NUMERIC) if (k in c && !Number.isFinite(c[k])) throw new Error(`Row ${i + 2}: "${k}" must be a number.`);
    c.name ??= c.file.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '');
    c.group = (c.group ?? 'mine').toLowerCase();
    return c;
  });
}

/**
 * Checks on one result that point at a wrong setting rather than a real
 * swing: a downswing far from the 0.2 to 0.45 s golfers take usually means
 * the slow-motion setting doesn't match the clip.
 */
export function clipWarnings(r) {
  const w = [];
  if (r.error) return [r.error];
  if (Number.isFinite(r.downswing) && (r.downswing < 0.18 || r.downswing > 0.5)) {
    w.push(`Downswing came out at ${r.downswing.toFixed(2)} s in real time (golfers take about 0.2 to 0.45 s): check the slowmo column.`);
  }
  for (const [k, m] of Object.entries(r.metrics ?? {})) if (!m.scored) w.push(`${k} not scored: ${m.reason}`);
  if (r.detectionRate < 0.8) w.push(`Golfer tracked in only ${Math.round(r.detectionRate * 100)}% of frames.`);
  return w;
}

const mean = (v) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : NaN);

/**
 * results: [{ name, group, view, swing, metrics: { key: { s, scored } } }].
 * Compares the "pro" group with every other clip, within each camera view
 * (the views are judged on different features, so they aren't mixed).
 */
export function rankingReport(results) {
  const ok = results.filter((r) => !r.error && r.swing != null);
  const views = [...new Set(ok.map((r) => r.view))];
  const out = { views: [] };
  for (const view of views) {
    const rows = ok.filter((r) => r.view === view);
    const pros = rows.filter((r) => r.group === 'pro');
    const mine = rows.filter((r) => r.group !== 'pro');
    const v = { view, pros: pros.length, mine: mine.length, proMean: mean(pros.map((r) => r.swing)), mineMean: mean(mine.map((r) => r.swing)), features: [] };
    // Share of (pro, yours) pairs where the pro clip scores higher; a tie counts half.
    let wins = 0, pairs = 0;
    for (const p of pros) for (const m of mine) { pairs++; wins += p.swing > m.swing ? 1 : p.swing === m.swing ? 0.5 : 0; }
    v.proWinRate = pairs ? wins / pairs : NaN;
    for (const key of FEATURES) {
      const s = (list) => list.map((r) => r.metrics?.[key]).filter((m) => m?.scored).map((m) => m.s);
      const ps = s(pros), ms = s(mine);
      if (!ps.length && !ms.length) continue;
      const f = { key, proMean: mean(ps), mineMean: mean(ms), proN: ps.length, mineN: ms.length };
      // A feature where your clips beat the pros' on average is the one
      // putting them in the wrong order.
      f.reorders = ps.length > 0 && ms.length > 0 && f.mineMean > f.proMean;
      v.features.push(f);
    }
    v.verdict = !pros.length || !mine.length ? 'Need both pro and your own clips in this view to compare.'
      : v.proWinRate >= 0.8 ? 'Pros rank above your swings: the scoring orders them correctly.'
      : v.proWinRate >= 0.5 ? 'Pros mostly rank above your swings, but not reliably.'
      : 'Your swings outscore the pros: the scoring is still ordering them wrongly.';
    out.views.push(v);
  }
  return out;
}

/** The report as plain text for the terminal. */
export function formatReport(report) {
  const n = (x) => (Number.isFinite(x) ? Math.round(x) : '-');
  const lines = [];
  for (const v of report.views) {
    lines.push('', `== ${v.view}: ${v.pros} pro clip(s), ${v.mine} of yours`);
    lines.push(`Swing score: pros ${n(v.proMean)}, yours ${n(v.mineMean)}. Pro wins ${Number.isFinite(v.proWinRate) ? Math.round(v.proWinRate * 100) + '%' : '-'} of pairs.`);
    lines.push(v.verdict);
    for (const f of v.features) {
      lines.push(`  ${f.key.padEnd(17)} pros ${String(n(f.proMean)).padStart(3)}  yours ${String(n(f.mineMean)).padStart(3)}${f.reorders ? '   <- reorders them' : ''}`);
    }
  }
  return lines.join('\n');
}

/** One row per clip, for a spreadsheet. */
export function resultsCsv(results) {
  const head = ['name', 'group', 'view', 'club', 'slowmo', 'swing', 'shot', 'overall', 'tempo', 'downswing_s', ...FEATURES.flatMap((k) => [`${k}_value`, `${k}_score`]), 'warnings'];
  const q = (v) => (v == null || v === '' ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const rows = results.map((r) => [
    r.name, r.group, r.view, r.club, r.slowmo, r.swing, r.shot, r.overall,
    r.metrics?.tempoRatio ? r.metrics.tempoRatio.v : '', Number.isFinite(r.downswing) ? r.downswing.toFixed(3) : '',
    ...FEATURES.flatMap((k) => { const m = r.metrics?.[k]; return m ? [m.v, m.scored ? m.s : 'not scored'] : ['', '']; }),
    clipWarnings(r).join(' | '),
  ].map(q).join(','));
  return [head.join(','), ...rows].join('\n') + '\n';
}
