// The club library: reference ball flight for every club in a standard set,
// the skill levels the app can compare against, and the swing targets that
// change with the club. Every number has a source in CLUB_SOURCES; the full
// tables, with notes, are in docs/data-library.md and data/*.csv.
//
// Ball flight columns: clubSpeed and ballSpeed (mph), launch (deg), spin
// (rpm), carry (yd), attack (deg, + = up), apex (yd) and landAngle (deg).
// `est: true` marks a row that was estimated rather than measured.

import { ballSpeedForCarry, flyBall } from './flight.js';

export const CLUB_SOURCES = {
  trackman2023: { name: 'Trackman tour averages, 2023 PGA and LPGA Tour seasons (published May 2024)', url: 'https://www.trackman.com/blog/golf/introducing-updated-tour-averages' },
  trackmanClassic: { name: 'Trackman PGA and LPGA Tour averages (earlier edition: attack angle, peak height, landing angle)', url: 'https://support.trackmangolf.com/hc/en-us/article_attachments/7349801987483' },
  usga2019: { name: 'R&A/USGA R22-01: launch conditions of male and female golfers of different skill levels (2019)', url: 'https://usga.org/content/dam/usga/pdf/Equipment/R22-01%20Launch%20conditions%20of%20male%20and%20female%20golfers%20of%20different%20skill%20levels.pdf' },
  shotScopeWedges: { name: 'Shot Scope wedge distances by handicap (MyGolfSpy)', url: 'https://mygolfspy.com/news-opinion/wedge-distance-chart-whats-average-for-your-handicap/' },
  shotScopeIrons: { name: 'Shot Scope iron distances by handicap (MyGolfSpy)', url: 'https://mygolfspy.com/news-opinion/instruction/how-far-should-you-hit-each-iron-complete-iron-distance-chart-for-every-handicap/' },
  sportsboxTempo: { name: 'Sportsbox AI 3D Tour Database, tempo (MyGolfSpy, 2026)', url: 'https://mygolfspy.com/news-opinion/the-ideal-tempo-is-3-to-1-myth-or-fact-heres-what-tour-players-do/' },
  sportsboxSway: { name: 'Sportsbox AI 3D Tour Database, sway (MyGolfSpy, 2026)', url: 'https://mygolfspy.com/news-opinion/dont-sway-off-the-ball-myth-or-fact-heres-what-tour-players-do/' },
  sportsboxFacts: { name: 'Sportsbox AI tour averages (Golf Digest)', url: 'https://www.golfdigest.com/story/useful-golf-swingfacts-sportsbox-ai-graph' },
  sportsboxStrike: { name: 'Sportsbox AI: three musts for solid iron strikes (GOLF.com)', url: 'https://golf.com/instruction/three-musts-solid-ball-striking-sportbox-ai-playsmart/' },
  trackmanLowPoint: { name: 'Trackman low point by skill level, 6-iron (GolfWRX, 2015)', url: 'https://golfwrx.com/326978/low-point-can-trackmans-newest-parameter-indicate-golfer-skill-level/' },
  hackmotion: { name: 'HackMotion: driver swing vs iron swing (ball position)', url: 'https://hackmotion.com/driver-swing-vs-iron-swing/' },
};

// One row per club. `pga` / `lpga` are tour averages.
const row = (clubSpeed, ballSpeed, launch, spin, carry, attack, apex, landAngle, est = false) =>
  ({ clubSpeed, ballSpeed, launch, spin, carry, attack, apex, landAngle, est });

export const CLUBS = [
  { id: 'driver', label: 'Driver', category: 'driver', loft: 10.5,
    pga: row(115, 171, 10.4, 2545, 282, -1.3, 32, 38), lpga: row(96, 143, 12.6, 2506, 223, 3.0, 25, 37) },
  { id: '3w', label: '3-wood', category: 'wood', loft: 15,
    pga: row(110, 162, 9.3, 3663, 249, -2.9, 30, 43), lpga: row(92, 135, 11.6, 2595, 200, -0.9, 23, 39) },
  { id: '5w', label: '5-wood', category: 'wood', loft: 18,
    pga: row(106, 156, 9.7, 4322, 236, -3.3, 31, 47), lpga: row(90, 130, 12.3, 4320, 189, -1.8, 26, 43) },
  { id: '7w', label: '7-wood', category: 'wood', loft: 21,
    pga: row(104, 148, 10.0, 4400, 227, -3.4, 32, 44, true), lpga: row(85, 123, 12.7, 4693, 174, -3.0, 25, 46) },
  { id: 'hybrid', label: 'Hybrid (3 or 4)', category: 'hybrid', loft: 21,
    pga: row(102, 149, 10.2, 4587, 231, -3.5, 29, 47), lpga: row(87, 125, 13.9, 4504, 178, null, null, null) },
  { id: '3i', label: '3-iron', category: 'long-iron', loft: 20,
    pga: row(100, 145, 10.3, 4404, 218, -3.1, 27, 46), lpga: row(null, 119, 14.0, 4700, 172, null, 24, 41, true) },
  { id: '4i', label: '4-iron', category: 'long-iron', loft: 22,
    pga: row(98, 140, 10.8, 4782, 209, -3.4, 28, 48), lpga: row(82, 118, 13.9, 4608, 175, -1.7, 24, 43) },
  { id: '5i', label: '5-iron', category: 'long-iron', loft: 25,
    pga: row(96, 135, 11.9, 5280, 199, -3.7, 31, 49), lpga: row(81, 114, 14.6, 4966, 166, -1.9, 23, 45) },
  { id: '6i', label: '6-iron', category: 'mid-iron', loft: 28,
    pga: row(94, 130, 14.0, 6204, 188, -4.1, 30, 50), lpga: row(80, 111, 16.7, 5904, 155, -2.3, 25, 46) },
  { id: '7i', label: '7-iron', category: 'mid-iron', loft: 32,
    pga: row(92, 123, 16.1, 7124, 176, -4.3, 32, 50), lpga: row(78, 106, 18.5, 6630, 143, -2.3, 26, 47) },
  { id: '8i', label: '8-iron', category: 'mid-iron', loft: 36,
    pga: row(89, 118, 17.8, 8078, 164, -4.5, 31, 50), lpga: row(76, 102, 20.8, 7413, 133, -3.1, 25, 47) },
  { id: '9i', label: '9-iron', category: 'short-iron', loft: 41,
    pga: row(87, 112, 20.0, 8793, 152, -4.7, 30, 51), lpga: row(74, 95, 23.5, 7605, 123, -3.1, 26, 47) },
  { id: 'pw', label: 'Pitching wedge', category: 'short-iron', loft: 46,
    pga: row(84, 104, 23.7, 9316, 142, -5.0, 29, 52), lpga: row(72, 88, 25.2, 8465, 111, -2.8, 23, 48) },
  { id: 'gw', label: 'Gap wedge (50°)', category: 'wedge', loft: 50,
    pga: row(null, 100, 27.0, 9600, 126, null, 32, 55, true), lpga: row(null, 84, 28.0, 8600, 99, null, 22, 50, true) },
  { id: 'sw', label: 'Sand wedge (56°)', category: 'wedge', loft: 56,
    pga: row(null, 89, 30.5, 10000, 105, null, 28, 55, true), lpga: row(null, 75, 31.0, 8800, 82, null, 19, 51, true) },
  { id: 'lw', label: 'Lob wedge (60°)', category: 'wedge', loft: 60,
    pga: row(null, 79, 33.5, 10200, 86, null, 23, 55, true), lpga: row(null, 67, 34.0, 9000, 67, null, 17, 52, true) },
];

export const CLUB_BY_ID = Object.fromEntries(CLUBS.map((c) => [c.id, c]));
export const isWood = (club) => club.category === 'driver' || club.category === 'wood';

/**
 * Skill levels to compare a shot against. Amateur levels are the tour row
 * scaled by how far each handicap category carries the ball relative to
 * professionals in the R&A/USGA study (driver ratio for woods, 6-iron ratio
 * for everything else). CONGU categories: 1 = 0-5, 2 = 6-12, 3 = 13-20,
 * 4 = 21-28. Each ratio list is [carry, ball speed, spin] relative to the
 * professionals in the same study; `launchSd` is the launch-angle spread
 * (deg) in that group, [woods, irons].
 */
function level(id, label, base, wood, iron, sd) {
  const r = ([carry, speed, spin]) => ({ carry, speed, spin });
  return { id, label, base, wood: r(wood), iron: r(iron), launchSd: { wood: sd[0], iron: sd[1] } };
}

export const LEVELS = [
  level('pga', 'PGA Tour average', 'pga', [1, 1, 1], [1, 1, 1], [2.3, 2.4]),
  level('m1', 'Men, 0 to 5 handicap', 'pga', [215.1 / 262.2, 143.8 / 169.0, 3274 / 2259], [164.4 / 176.4, 120.2 / 125.0, 5171 / 6097], [2.8, 3.0]),
  level('m2', 'Men, 6 to 12 handicap', 'pga', [183.6 / 262.2, 130.6 / 169.0, 3313 / 2259], [145.5 / 176.4, 112.2 / 125.0, 4835 / 6097], [3.6, 4.0]),
  level('m3', 'Men, 13 to 20 handicap', 'pga', [163.3 / 262.2, 121.9 / 169.0, 3202 / 2259], [129.9 / 176.4, 105.9 / 125.0, 4354 / 6097], [4.9, 4.7]),
  level('m4', 'Men, 21 to 28 handicap', 'pga', [163.1 / 262.2, 125.6 / 169.0, 3839 / 2259], [119.2 / 176.4, 103.8 / 125.0, 4942 / 6097], [4.8, 5.1]),
  level('lpga', 'LPGA Tour average', 'lpga', [1, 1, 1], [1, 1, 1], [2.7, 1.8]),
  level('w1', 'Women, 0 to 5 handicap', 'lpga', [173.6 / 216.7, 122.2 / 127.6, 3067 / 2872], [132.0 / 155.5, 102.8 / 112.9, 4685 / 5217], [2.9, 2.9]),
  level('w2', 'Women, 6 to 12 handicap', 'lpga', [135.8 / 216.7, 109.6 / 127.6, 2784 / 2872], [106.7 / 155.5, 90.5 / 112.9, 4096 / 5217], [4.6, 3.2]),
  level('w3', 'Women, 13 to 20 handicap', 'lpga', [100.1 / 216.7, 97.0 / 127.6, 2671 / 2872], [75.1 / 155.5, 77.6 / 112.9, 3712 / 5217], [3.9, 5.2]),
  level('w4', 'Women, 21 to 28 handicap', 'lpga', [76.5 / 216.7, 86.8 / 127.6, 3095 / 2872], [64.5 / 155.5, 71.2 / 112.9, 3460 / 5217], [5.1, 4.9]),
];
export const LEVEL_BY_ID = Object.fromEntries(LEVELS.map((l) => [l.id, l]));

const refCache = new Map();

/**
 * The reference shot for a club at a skill level: launch, spin, carry,
 * the ball speed that gives that carry in the flight model, and the
 * modelled flight (apex, landing angle, path) for drawing.
 */
export function referenceShot(clubId, levelId = 'pga') {
  const key = `${clubId}|${levelId}`;
  if (refCache.has(key)) return refCache.get(key);
  const club = CLUB_BY_ID[clubId];
  const level = LEVEL_BY_ID[levelId];
  if (!club || !level) throw new Error(`Unknown club or level: ${clubId}, ${levelId}`);
  const base = club[level.base];
  // Driver uses the driver ratios and irons the iron ratios. Fairway woods
  // sit between the two in the data's absence (amateurs lose more with the
  // driver than with the 6-iron, and a 5-wood is in between).
  const mixR = (a, b) => ({ carry: (a.carry + b.carry) / 2, speed: (a.speed + b.speed) / 2, spin: (a.spin + b.spin) / 2 });
  const ratio = club.category === 'driver' ? level.wood : club.category === 'wood' ? mixR(level.wood, level.iron) : level.iron;
  const carry = base.carry * ratio.carry;
  const launch = base.launch;
  const spin = base.spin * ratio.spin;
  const ballSpeed = base.ballSpeed * ratio.speed;
  // The model is fitted to tour data but not exact (it under-reads low-spin
  // drivers by about 7%), so shots are compared model-to-model: the user's
  // modelled carry against the reference's modelled carry.
  const modelled = flyBall({ ballSpeed, launch, spin });
  const ref = {
    club, level, carry, launch, spin, ballSpeed,
    launchSd: isWood(club) ? level.launchSd.wood : level.launchSd.iron,
    modelCarry: modelled.carry, apex: modelled.apex, landAngle: modelled.landAngle, path: modelled.path,
    estimated: !!base.est || level.id !== level.base,
  };
  refCache.set(key, ref);
  return ref;
}

/**
 * Swing targets that change with the club. Keys match METRICS in
 * analysis.js; each value replaces that metric's range (and basis).
 * Sportsbox found tour bodies move almost the same with a driver and a
 * mid-iron, so only a few targets differ.
 */
export function clubSwingTargets(clubId) {
  const club = CLUB_BY_ID[clubId];
  if (!club) return {};
  const wood = isWood(club);
  const t = {};
  t.tempoRatio = wood
    ? { range: [2.7, 5.1], basis: 'Tour men with a driver: two thirds fall between 2.7 and 5.1 : 1 (average 3.7 to 3.9).', sources: ['sportsboxTempo'] }
    : { range: [2.9, 4.7], basis: 'Tour men with a mid-iron: two thirds fall between 2.9 and 4.7 : 1 (average 3.7 to 3.9).', sources: ['sportsboxTempo'] };
  t.pelvisSwayImpact = wood
    ? { range: [6, 20], basis: 'Tour pelvis is about 4.5 in (11 cm) toward the target at impact with a driver (men; women 3.4 in).', sources: ['sportsboxSway'] }
    : { range: [7, 20], basis: 'Tour pelvis is about 4.8 in (12 cm) toward the target at impact with a mid-iron (men; women 3.7 in). Getting there is what moves the low point ahead of the ball.', sources: ['sportsboxSway', 'sportsboxStrike', 'trackmanLowPoint'] };
  const pos = {
    driver: [0.6, 1.25], wood: [0.35, 1.0], hybrid: [0.2, 0.8], 'long-iron': [0.15, 0.7],
    'mid-iron': [-0.15, 0.45], 'short-iron': [-0.3, 0.3], wedge: [-0.35, 0.3],
  }[club.category];
  t.ballPosition = { range: pos, basis: `Instruction guideline for a ${club.label.toLowerCase()}: ${wood ? 'forward, about inside the lead heel for a driver' : club.category === 'long-iron' || club.category === 'hybrid' ? 'between centre and the lead heel' : 'about the middle of the stance'}. Not measured tour data, so it counts for little.`, sources: ['hackmotion'] };
  return t;
}
