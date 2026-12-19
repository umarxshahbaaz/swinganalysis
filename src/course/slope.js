// Slope maths for greens and approaches. Pure functions, unit tested.
// Points are { x, y, z } in metres, x east, y north.

// Least-squares plane z = a*x + b*y + c.
export function fitPlane(pts) {
  const n = pts.length;
  if (n < 3) return null;
  let mx = 0, my = 0, mz = 0;
  for (const p of pts) { mx += p.x; my += p.y; mz += p.z; }
  mx /= n; my /= n; mz /= n;
  let sxx = 0, sxy = 0, syy = 0, sxz = 0, syz = 0;
  for (const p of pts) {
    const dx = p.x - mx, dy = p.y - my, dz = p.z - mz;
    sxx += dx * dx; sxy += dx * dy; syy += dy * dy; sxz += dx * dz; syz += dy * dz;
  }
  const det = sxx * syy - sxy * sxy;
  if (Math.abs(det) < 1e-9) return null;
  const a = (sxz * syy - syz * sxy) / det;
  const b = (syz * sxx - sxz * sxy) / det;
  let ss = 0;
  for (const p of pts) ss += (p.z - (mz + a * (p.x - mx) + b * (p.y - my))) ** 2;
  return { a, b, c: mz - a * mx - b * my, rms: Math.sqrt(ss / n), n };
}

// Slope in percent and the compass bearing the ground falls towards.
export function tiltOf(plane) {
  const pct = Math.hypot(plane.a, plane.b) * 100;
  // Downhill is minus the gradient. Bearing: clockwise from north.
  const downhill = (Math.atan2(-plane.a, -plane.b) * 180) / Math.PI;
  return { pct, downhill: (downhill + 360) % 360 };
}

const angleDiff = (a, b) => ((a - b + 540) % 360) - 180; // -180..180

// Describe a tilt relative to the direction the golfer is playing
// (`playBearing`, e.g. from the fairway towards the green).
export function describeTilt(tilt, playBearing) {
  const rel = angleDiff(tilt.downhill, playBearing); // 0 = falls away from you, ±180 = towards you
  const r = (rel * Math.PI) / 180;
  const away = tilt.pct * Math.cos(r); // + falls front to back
  const side = tilt.pct * Math.sin(r); // + falls to the right
  if (tilt.pct < 0.5) return { text: 'Close to flat', away, side, level: 'flat', rel };
  const parts = [];
  if (Math.abs(away) >= 0.38 * tilt.pct) parts.push(away > 0 ? 'front to back' : 'back to front');
  if (Math.abs(side) >= 0.38 * tilt.pct) parts.push(side > 0 ? 'to the right' : 'to the left');
  const level = tilt.pct < 1.5 ? 'Gentle' : tilt.pct < 3 ? 'Moderate' : 'Strong';
  return { text: `${level} slope, falls ${parts.join(' and ')}`, away, side, level: level.toLowerCase(), rel };
}

// Putt advice from a tilt, for a golfer putting towards `puttBearing`.
// Positive side = ball breaks right.
export function puttRead(tilt, puttBearing) {
  if (tilt.pct < 0.5) return 'Mostly straight. Not much slope at this scale.';
  const rel = angleDiff(tilt.downhill, puttBearing);
  const r = (rel * Math.PI) / 180;
  const along = Math.cos(r) * tilt.pct; // + = downhill putt
  const side = Math.sin(r) * tilt.pct; // + = breaks right
  const pace = along > 0.5 ? 'downhill, so play it softer' : along < -0.5 ? 'uphill, so give it more pace' : 'fairly level for pace';
  const brk = Math.abs(side) < 0.5 ? 'little break' : `breaks ${side > 0 ? 'right' : 'left'}`;
  return `${brk[0].toUpperCase()}${brk.slice(1)}, ${pace}.`;
}

// Rough "plays like" adjustment: about one yard per yard of elevation
// change. A common rule of thumb, not a launch-monitor model.
export function playsLike(distYds, riseMetres) {
  const riseYds = riseMetres / 0.9144;
  return Math.round(distYds + riseYds);
}
