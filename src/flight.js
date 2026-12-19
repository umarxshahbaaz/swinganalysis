// Golf ball flight model: a point mass with drag and Magnus lift, flown in
// 2D (downrange and height) in still air at sea level.
//
// The form of the drag and lift coefficients follows wind-tunnel and
// light-gate work on spinning golf balls (drag falls with speed, lift grows
// non-linearly with the spin factor S = spin x radius / speed; Lyu et al.
// 2018). The constants in FLIGHT_PARAMS were fitted so the model reproduces
// Trackman's PGA Tour averages for every club from driver to pitching wedge
// (carry, peak height and landing angle). See docs/data-library.md for the
// fit and its error per club.

const MASS = 0.04593;            // kg, the maximum the Rules allow
const RADIUS = 0.04267 / 2;      // m, the minimum diameter the Rules allow
const AREA = Math.PI * RADIUS * RADIUS;
const RHO = 1.194;               // kg/m^3, air at about 22 °C at sea level
const G = 9.81;

export const MPH = 0.44704;      // m/s per mph
export const YARD = 0.9144;      // m per yard

/** [cd0, cdSpin, cl0, clSpin, spinDecay, cdSpeed, clMax], fitted (see header). */
export const FLIGHT_PARAMS = [0.209, 0.0862, 0.0168, 0.5244, 0.0556, 0.0638, 0.3147];

/**
 * Fly a ball. Inputs in golf units: ball speed (mph), launch angle (deg),
 * backspin (rpm). Returns carry (yd), apex (yd), landing angle (deg), flight
 * time (s) and the path as [{x, y}] in yards, sampled every 0.05 s.
 */
export function flyBall({ ballSpeed, launch, spin }, params = FLIGHT_PARAMS) {
  const [cd0, cdSpin, cl0, clSpin, decay, cdSpeed, clMax] = params;
  const v0 = ballSpeed * MPH;
  const th = (launch * Math.PI) / 180;
  let vx = v0 * Math.cos(th), vy = v0 * Math.sin(th);
  let x = 0, y = 0, t = 0, w = (spin * 2 * Math.PI) / 60, apex = 0;
  const dt = 0.004;
  const path = [{ x: 0, y: 0 }];
  let nextSample = 0.05;
  if (!(v0 > 0)) return { carry: 0, apex: 0, landAngle: 0, time: 0, path };
  for (let step = 0; step < 100000; step++) {
    const s = Math.hypot(vx, vy);
    const S = (w * RADIUS) / s;
    const cd = cd0 + cdSpin * S + cdSpeed * (40 / s) ** 2;
    const cl = Math.min(clMax, cl0 + clSpin * Math.sqrt(Math.max(0, S)));
    const k = (0.5 * RHO * AREA * s) / MASS;
    const ax = -k * (cd * vx + cl * vy);
    const ay = -G + k * (cl * vx - cd * vy);
    const px = x, py = y;
    vx += ax * dt; vy += ay * dt;
    x += vx * dt; y += vy * dt; t += dt;
    w *= Math.exp(-decay * dt);
    if (y > apex) apex = y;
    if (t >= nextSample) { path.push({ x: x / YARD, y: Math.max(0, y) / YARD }); nextSample += 0.05; }
    if (y < 0 && t > 0.05) {
      const f = py / (py - y);
      const cx = px + (x - px) * f;
      path.push({ x: cx / YARD, y: 0 });
      return { carry: cx / YARD, apex: apex / YARD, landAngle: (Math.atan2(-vy, vx) * 180) / Math.PI, time: t, path };
    }
  }
  return { carry: x / YARD, apex: apex / YARD, landAngle: 0, time: t, path };
}

/** Ball speed (mph) that carries `carry` yards at this launch and spin. */
export function ballSpeedForCarry(carry, launch, spin) {
  let lo = 10, hi = 250;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (flyBall({ ballSpeed: mid, launch, spin }).carry < carry) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}
