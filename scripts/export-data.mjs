// Writes the club library in src/clubs.js out as CSV files in data/, so the
// numbers can be opened in a spreadsheet. Run: node scripts/export-data.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { CLUBS, LEVELS, referenceShot, clubSwingTargets } from '../src/clubs.js';
import { METRICS, SOURCES } from '../src/analysis.js';
import { flyBall } from '../src/flight.js';

mkdirSync('data', { recursive: true });
const csv = (rows) => rows.map((r) => r.map((v) => {
  const s = v == null ? '' : typeof v === 'number' ? String(+v.toFixed(2)) : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}).join(',')).join('\n') + '\n';

// 1. Tour ball flight by club.
const tour = [['tour', 'club', 'typical_loft_deg', 'club_speed_mph', 'ball_speed_mph', 'launch_deg', 'spin_rpm', 'carry_yd', 'attack_angle_deg', 'peak_height_yd', 'land_angle_deg', 'estimated', 'model_carry_yd', 'model_error_pct']];
for (const c of CLUBS) for (const t of ['pga', 'lpga']) {
  const r = c[t];
  const m = flyBall({ ballSpeed: r.ballSpeed, launch: r.launch, spin: r.spin });
  tour.push([t.toUpperCase(), c.label, c.loft, r.clubSpeed, r.ballSpeed, r.launch, r.spin, r.carry, r.attack, r.apex, r.landAngle, r.est ? 'yes' : 'no', m.carry, 100 * (m.carry / r.carry - 1)]);
}
writeFileSync('data/tour-ball-flight.csv', csv(tour));

// 2. Reference shot for every club at every level.
const lv = [['level', 'club', 'carry_yd', 'ball_speed_mph', 'launch_deg', 'launch_sd_deg', 'spin_rpm', 'model_peak_height_yd', 'model_land_angle_deg', 'estimated']];
for (const l of LEVELS) for (const c of CLUBS) {
  const r = referenceShot(c.id, l.id);
  lv.push([l.label, c.label, r.carry, r.ballSpeed, r.launch, r.launchSd, r.spin, r.apex, r.landAngle, r.estimated ? 'yes' : 'no']);
}
writeFileSync('data/reference-shots-by-level.csv', csv(lv));

// 3. Skill-level ratios (R&A/USGA 2019).
const ratios = [['level', 'base_tour', 'woods_carry_ratio', 'woods_ball_speed_ratio', 'woods_spin_ratio', 'irons_carry_ratio', 'irons_ball_speed_ratio', 'irons_spin_ratio', 'launch_sd_woods_deg', 'launch_sd_irons_deg']];
for (const l of LEVELS) ratios.push([l.label, l.base.toUpperCase(), l.wood.carry, l.wood.speed, l.wood.spin, l.iron.carry, l.iron.speed, l.iron.spin, l.launchSd.wood, l.launchSd.iron]);
writeFileSync('data/skill-level-ratios.csv', csv(ratios));

// 4. Swing targets per club.
const sw = [['club', 'metric', 'unit', 'target_low', 'target_high', 'weight', 'camera_views', 'basis', 'sources']];
for (const c of CLUBS) {
  const t = clubSwingTargets(c.id);
  for (const [key, base] of Object.entries(METRICS)) {
    if (base.irons && (c.category === 'driver' || c.category === 'wood')) continue;
    const d = { ...base, ...(t[key] ?? {}) };
    sw.push([c.label, d.label, d.unit, d.range[0], d.range[1], d.weight, d.views.join(' / '), d.basis, d.sources.map((s) => SOURCES[s]?.name ?? s).join('; ')]);
  }
}
writeFileSync('data/swing-targets-by-club.csv', csv(sw));

// 5. Sources.
writeFileSync('data/sources.csv', csv([['key', 'source', 'url'], ...Object.entries(SOURCES).map(([k, s]) => [k, s.name, s.url])]));
console.log('Wrote data/*.csv');
