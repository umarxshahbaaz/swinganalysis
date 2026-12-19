// Ball tracking from video frames. Pure functions on grayscale frames, so
// this runs in Node for tests as well as in the browser.
//
// A frame is { t: seconds, w, h, gray: Uint8Array(w*h) }.
//
// What it does:
//  1. Finds the ball at address: the brightest small round spot near the
//     golfer's feet, about the size a 42.7 mm ball should be given the
//     golfer's size in the frame.
//  2. Finds the frame where the ball leaves that spot (and stays gone).
//  3. Follows the ball for as long as it can in the frames after that, using
//     frame-to-frame change and a straight-line motion model.
//
// What it can't do: a ball at full speed moves 2 to 3 m between frames of a
// normal 30 fps video, so it is often a faint streak or missing entirely.
// Slow-motion video (120 or 240 fps) gives several clean positions.

/** Summed-area table, (w+1) x (h+1). */
export function integralImage({ w, h, gray }) {
  const ii = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += gray[y * w + x];
      ii[(y + 1) * (w + 1) + x + 1] = ii[y * (w + 1) + x + 1] + row;
    }
  }
  return ii;
}

function boxSum(ii, w, x0, y0, x1, y1) {
  // Inclusive-exclusive box [x0, x1) x [y0, y1), already clamped.
  const W = w + 1;
  return ii[y1 * W + x1] - ii[y0 * W + x1] - ii[y1 * W + x0] + ii[y0 * W + x0];
}

/**
 * Contrast of a bright round spot at (cx, cy) with radius r: mean of the
 * inner square minus mean of the surrounding ring. Positive = brighter
 * than its surroundings.
 */
export function spotContrast(ii, w, h, cx, cy, r) {
  const a = Math.max(1, Math.round(0.75 * r));
  const b = Math.max(a + 2, Math.round(2.2 * r));
  const cl = (v, hi) => Math.max(0, Math.min(hi, v));
  const xi0 = cl(Math.round(cx) - a, w), xi1 = cl(Math.round(cx) + a + 1, w);
  const yi0 = cl(Math.round(cy) - a, h), yi1 = cl(Math.round(cy) + a + 1, h);
  const xo0 = cl(Math.round(cx) - b, w), xo1 = cl(Math.round(cx) + b + 1, w);
  const yo0 = cl(Math.round(cy) - b, h), yo1 = cl(Math.round(cy) + b + 1, h);
  const ai = (xi1 - xi0) * (yi1 - yi0), ao = (xo1 - xo0) * (yo1 - yo0);
  if (ai <= 0 || ao <= ai) return 0;
  const si = boxSum(ii, w, xi0, yi0, xi1, yi1), so = boxSum(ii, w, xo0, yo0, xo1, yo1);
  return si / ai - (so - si) / (ao - ai);
}

/**
 * Like spotContrast, but against each side separately (left, right, above)
 * and returning the weakest. A ball is darker all round; the bright end of
 * a white shoe or a line is not. Below is left out: the tee is white too.
 */
export function spotIsolation(ii, w, h, cx, cy, r) {
  const a = Math.max(1, Math.round(0.75 * r));
  const b = Math.max(a + 2, Math.round(2.2 * r));
  const X = Math.round(cx), Y = Math.round(cy);
  const cl = (v, hi) => Math.max(0, Math.min(hi, v));
  const mean = (x0, y0, x1, y1) => {
    x0 = cl(x0, w); x1 = cl(x1, w); y0 = cl(y0, h); y1 = cl(y1, h);
    const area = (x1 - x0) * (y1 - y0);
    return area > 0 ? boxSum(ii, w, x0, y0, x1, y1) / area : NaN;
  };
  const inner = mean(X - a, Y - a, X + a + 1, Y + a + 1);
  const sides = [
    mean(X - b, Y - a, X - a - 1, Y + a + 1), // left
    mean(X + a + 2, Y - a, X + b + 1, Y + a + 1), // right
    mean(X - a, Y - b, X + a + 1, Y - a - 1), // above
  ].filter(Number.isFinite);
  return sides.length ? Math.min(...sides.map((v) => inner - v)) : 0;
}

/**
 * Search a region for the ball. roi = { x0, y0, x1, y1 } in pixels.
 * Returns { x, y, r, contrast } or null.
 */
export function findBall(frame, roi, expectedR, { ii = integralImage(frame), minContrast = 18, avoid = [], prefer = null } = {}) {
  const { w, h } = frame;
  const x0 = Math.max(2, Math.floor(roi.x0)), x1 = Math.min(w - 3, Math.ceil(roi.x1));
  const y0 = Math.max(2, Math.floor(roi.y0)), y1 = Math.min(h - 3, Math.ceil(roi.y1));
  let best = null;
  const radii = [0.6, 0.8, 1, 1.25, 1.6].map((k) => Math.max(1.2, k * expectedR));
  for (const r of radii) {
    const step = Math.max(1, Math.floor(r / 2));
    for (let y = y0; y <= y1; y += step) {
      for (let x = x0; x <= x1; x += step) {
        if (avoid.length && avoid.some((a) => (a.r ? Math.hypot(x - a.x, y - a.y) < a.r : x >= a.x0 && x <= a.x1 && y >= a.y0 && y <= a.y1))) continue;
        let c = spotContrast(ii, w, h, x, y, r);
        if (c < minContrast) continue;
        c = Math.min(c, 1.5 * spotIsolation(ii, w, h, x, y, r));
        // Prefer the expected size a little, so a big white patch (a tee
        // box marker, a shoe) doesn't beat a ball.
        let s = c * (1 - 0.15 * Math.abs(Math.log(r / expectedR)));
        // Prefer spots near where the ball should be (other white things in
        // a wide search box: lines, signs, clouds at the horizon).
        if (prefer) s /= 1 + ((x - prefer.x) / prefer.sx) ** 2 + ((y - prefer.y) / prefer.sy) ** 2;
        if (!best || s > best.s) best = { x, y, r, contrast: c, s };
      }
    }
  }
  if (!best || best.contrast < minContrast) return null;
  // Refine to single pixels around the best hit.
  let ref = best;
  for (let y = best.y - 2; y <= best.y + 2; y++) {
    for (let x = best.x - 2; x <= best.x + 2; x++) {
      const c = spotContrast(ii, w, h, x, y, best.r);
      if (c > ref.contrast) ref = { ...ref, x, y, contrast: c };
    }
  }
  return { x: ref.x, y: ref.y, r: ref.r, contrast: ref.contrast };
}

/** Connected components of a boolean mask (Uint8Array), 8-connected. */
function components(mask, w, h, x0, y0, x1, y1, maxArea) {
  const seen = new Uint8Array(w * h);
  const out = [];
  const stack = [];
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = y * w + x;
      if (!mask[i] || seen[i]) continue;
      let n = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
      stack.push(i); seen[i] = 1;
      while (stack.length) {
        const j = stack.pop();
        const jx = j % w, jy = (j - jx) / w;
        n++; sx += jx; sy += jy; sxx += jx * jx; syy += jy * jy; sxy += jx * jy;
        if (n > maxArea) continue;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const qx = jx + dx, qy = jy + dy;
          if (qx < x0 || qy < y0 || qx >= x1 || qy >= y1) continue;
          const q = qy * w + qx;
          if (mask[q] && !seen[q]) { seen[q] = 1; stack.push(q); }
        }
      }
      if (n > maxArea) continue;
      const mx = sx / n, my = sy / n;
      const cxx = sxx / n - mx * mx, cyy = syy / n - my * my, cxy = sxy / n - mx * my;
      // Principal axis, for streaks.
      const angle = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
      const tr = cxx + cyy, det = cxx * cyy - cxy * cxy;
      const l1 = tr / 2 + Math.sqrt(Math.max(0, (tr * tr) / 4 - det));
      out.push({ x: mx, y: my, area: n, angle, length: 4 * Math.sqrt(Math.max(0, l1)) });
    }
  }
  return out;
}

/**
 * Track the ball through a swing.
 *
 * options:
 *   roi          where to look for the ball at address (pixels)
 *   expectedR    expected ball radius in pixels
 *   address      index of the address frame (the ball is searched there)
 *   impact       index of the pose-detected impact (the search for the
 *                ball leaving starts a little before it)
 *   avoid        optional: circles [{x, y, r}] or boxes [{x0, y0, x1, y1}]
 *                to skip when looking for the ball at address (the
 *                golfer's shoes are often white; gaps between the legs show
 *                bright sky)
 *   prefer       optional: { x, y, sx, sy } where the ball is most likely,
 *                and how far either way (pixels) before that counts against it
 *   exclude(i)   optional: returns a box {x0,y0,x1,y1} to ignore in frame i
 *                (the golfer's body), apart from the ball's own spot
 *   maxSpeedPx   most pixels the ball can move between frames
 *
 * Returns { found, ball, leaveIndex, points: [{ t, x, y, streak }], ... }.
 */
export function trackBall(frames, { roi, expectedR, address = 0, impact = null, exclude = null, avoid = [], prefer = null, maxSpeedPx = Infinity } = {}) {
  const n = frames.length;
  const result = { found: false, ball: null, leaveIndex: -1, points: [], notes: [] };
  if (!n) return result;
  const { w, h } = frames[0];
  const iiCache = new Map();
  const II = (i) => { if (!iiCache.has(i)) iiCache.set(i, integralImage(frames[i])); return iiCache.get(i); };

  // 1. Ball at address. The ball sits still while the golfer waggles and
  //    sets up, so take the median of each pixel over the frames around
  //    address: anything that moved (club, hands, legs) fades out, the ball
  //    stays. Then confirm it in the frames themselves.
  const near = [];
  for (let i = 0; i < n; i++) if (Math.abs(frames[i].t - frames[address].t) <= 0.25) near.push(i);
  const still = medianImage(near.map((i) => frames[i].gray), w * h);
  const fromStill = findBall({ w, h, gray: still }, roi, expectedR, { avoid, prefer });
  if (!fromStill) { result.notes.push('No ball was found near the golfer\'s feet at address.'); return result; }
  const win0 = 2 * fromStill.r + 2;
  const hits = near.map((i) => findBall(frames[i], { x0: fromStill.x - win0, y0: fromStill.y - win0, x1: fromStill.x + win0, y1: fromStill.y + win0 }, fromStill.r, { ii: II(i) })).filter(Boolean);
  if (hits.length < Math.max(2, 0.6 * near.length)) { result.notes.push('The ball spot at address was not stable from frame to frame.'); return result; }
  const med = (a) => a.slice().sort((p, q) => p - q)[Math.floor(a.length / 2)];
  const ai = near.reduce((b, i) => (Math.abs(i - address) < Math.abs(b - address) ? i : b), near[0]);
  const atA = findBall(frames[ai], { x0: fromStill.x - win0, y0: fromStill.y - win0, x1: fromStill.x + win0, y1: fromStill.y + win0 }, fromStill.r, { ii: II(ai) }) ?? hits[0];
  const ball = { x: atA.x, y: atA.y, r: med(hits.map((b) => b.r)), contrast: med(hits.map((b) => b.contrast)) };
  result.ball = ball;

  // 2. When does the ball leave? Follow the resting ball frame by frame in
  //    a small window (the camera may drift), and call it present while its
  //    contrast is at least 45% of the address contrast. It has left once
  //    it's absent for 3 frames in a row and doesn't come back to its spot
  //    within the next second (a shadow or the club can hide it for a few
  //    frames before impact).
  const spots = new Array(n).fill(null);
  let cur = { x: ball.x, y: ball.y };
  const look = (i) => {
    if (spots[i] !== null) return spots[i];
    // A resting ball only drifts slowly (camera shake or zoom); anything
    // that moved further between two frames has been hit.
    const win = Math.max(2, 0.75 * ball.r);
    const b = findBall(frames[i], { x0: cur.x - win, y0: cur.y - win, x1: cur.x + win, y1: cur.y + win }, ball.r, { ii: II(i), minContrast: 0.45 * ball.contrast });
    spots[i] = b && Math.abs(Math.log(b.r / ball.r)) < 0.5 && Math.hypot(b.x - cur.x, b.y - cur.y) <= win ? b : false;
    return spots[i];
  };
  for (let i = Math.max(0, address - 2); i < n; i++) {
    const b = look(i);
    if (b) cur = { x: b.x, y: b.y };
    if (i >= address + 3) break;
  }
  const from = Math.max(address + 3, impact != null ? impact - Math.max(6, Math.round(0.1 * n)) : address + 3);
  for (let i = address + 3; i < from; i++) { const b = look(i); if (b) cur = { x: b.x, y: b.y }; }
  const present = (i) => !!look(i);
  let leave = -1;
  for (let i = from; i < n - 2; i++) {
    if (present(i)) { cur = { x: spots[i].x, y: spots[i].y }; continue; }
    if (present(i + 1) || present(i + 2)) continue;
    let back = false;
    for (let j = i + 3; j < n - 1 && frames[j].t - frames[i].t < 1.0; j++) {
      if (present(j) && present(j + 1)) { back = true; break; }
    }
    if (!back) { leave = i; break; }
  }
  ball.x = cur.x; ball.y = cur.y; // where it was last seen at rest
  // Release the cache for frames we won't need.
  for (const k of [...iiCache.keys()]) if (k < from) iiCache.delete(k);
  if (leave < 0) {
    result.notes.push('The ball never left its spot in this clip (a whiff, or the clip ends too early).');
    result.stayed = true;
    return result;
  }
  result.leaveIndex = leave;
  result.found = true;

  // 3. Follow it. Look for blobs that changed brightness since the frame
  //    before, are about ball sized (or a streak) and fit a moving point.
  const ballArea = Math.PI * ball.r * ball.r;
  const maxArea = Math.max(60, ballArea * 60);
  const thr = Math.max(14, 0.5 * ball.contrast);
  const points = [];
  let misses = 0;
  const p0 = { x: ball.x, y: ball.y };
  for (let i = leave; i < n && misses < 3 && points.length < 12; i++) {
    const a = frames[i - 1].gray, b = frames[i].gray;
    // Search window: around the prediction once we have one, otherwise a
    // box around the start spot growing with time.
    const last = points[points.length - 1];
    let pred, rad;
    if (points.length >= 2) {
      const q = points[points.length - 2];
      const steps = (i - last.i) / Math.max(1, last.i - q.i);
      pred = { x: last.x + (last.x - q.x) * steps, y: last.y + (last.y - q.y) * steps };
      rad = Math.max(6 * ball.r, 0.6 * Math.hypot(last.x - q.x, last.y - q.y) * steps);
    } else {
      pred = last ?? p0;
      rad = Math.min(Math.max(w, h), Math.min(maxSpeedPx, Math.max(w, h)) * (i - (last ? last.i : leave - 1)) + 4 * ball.r);
    }
    const bx0 = Math.max(1, Math.floor(pred.x - rad)), bx1 = Math.min(w - 1, Math.ceil(pred.x + rad));
    const by0 = Math.max(1, Math.floor(pred.y - rad)), by1 = Math.min(h - 1, Math.ceil(pred.y + rad));
    const mask = new Uint8Array(w * h);
    const ex = exclude?.(i);
    for (let y = by0; y < by1; y++) {
      for (let x = bx0; x < bx1; x++) {
        const k = y * w + x;
        if (b[k] - a[k] < thr) continue; // must have got brighter (a white ball arriving)
        if (ex && x >= ex.x0 && x <= ex.x1 && y >= ex.y0 && y <= ex.y1 && Math.hypot(x - p0.x, y - p0.y) > 3 * ball.r) continue;
        mask[k] = 1;
      }
    }
    const blobs = components(mask, w, h, bx0, by0, bx1, by1, maxArea)
      .filter((c) => c.area >= Math.max(2, 0.25 * ballArea));
    let pick = null;
    const iiB = integralImage(frames[i]);
    for (const c of blobs) {
      // A ball is brighter than what's around it in this frame. Background
      // uncovered by the club also gets brighter, but only back to the
      // level of its surroundings.
      if (spotContrast(iiB, w, h, c.x, c.y, Math.max(1.2, Math.min(ball.r, Math.sqrt(c.area / Math.PI)))) < 0.4 * thr) continue;
      const d0 = Math.hypot(c.x - p0.x, c.y - p0.y);
      if (d0 < 1.5 * ball.r) continue; // still at the tee: that's the club or the tee
      // The ball goes up or along the ground, never down into it. The
      // clubhead sweeps along the ground past the tee, so the first point
      // must not be below the ball's starting height.
      if (c.y > p0.y + (points.length ? 2 : 0.5) * ball.r) continue;
      let cost;
      if (points.length >= 1) {
        cost = Math.hypot(c.x - pred.x, c.y - pred.y);
        if (cost > rad) continue;
        // Keep moving away from the start.
        if (d0 <= Math.hypot(last.x - p0.x, last.y - p0.y)) continue;
      } else {
        if (d0 > rad) continue;
        // Prefer compact, ball-like blobs over big ragged ones (the club).
        cost = d0 * (1 + Math.abs(Math.log(c.area / ballArea)) * 0.3);
      }
      if (!pick || cost < pick.cost) pick = { ...c, cost };
    }
    if (pick) {
      points.push({ i, t: frames[i].t, x: pick.x, y: pick.y, streak: pick.length > 3 * ball.r ? { angle: pick.angle, length: pick.length } : null });
      misses = 0;
    } else if (points.length) misses++;
    else if (i - leave > 3) break; // never picked it up
  }
  result.points = points;
  if (!points.length) result.notes.push('The ball left its spot, but its flight could not be followed (too fast for the frame rate, or lost against the background).');

  // 4. Summarise the motion in the image: direction and speed.
  if (points.length) {
    const fit = fitLine([{ t: frames[leave - 1].t, x: p0.x, y: p0.y }, ...points].slice(points.length >= 3 ? 1 : 0));
    result.imageVelocity = fit; // px/s, with y growing downward
    result.imageAngle = (Math.atan2(-fit.vy, Math.abs(fit.vx)) * 180) / Math.PI; // above horizontal
    result.imageSpeed = Math.hypot(fit.vx, fit.vy);
    result.direction = Math.sign(fit.vx);
    if (points.length === 1 && points[0].streak) {
      // One streak: its axis gives the direction better than one centroid.
      const a = points[0].streak.angle;
      const dx = Math.cos(a), dy = Math.sin(a);
      result.imageAngle = (Math.atan2(-Math.sign(-dy || 1) * Math.abs(dy), Math.abs(dx)) * 180) / Math.PI;
      result.imageAngle = Math.abs(result.imageAngle) * (points[0].y < p0.y ? 1 : -1);
    }
  }
  return result;
}

/** Per-pixel median of several grayscale images. */
export function medianImage(grays, size) {
  const out = new Uint8Array(size);
  const m = grays.length;
  if (m === 1) { out.set(grays[0]); return out; }
  const v = new Uint8Array(m);
  for (let k = 0; k < size; k++) {
    for (let j = 0; j < m; j++) {
      // Insertion sort: m is small (a dozen frames).
      let x = grays[j][k], p = j - 1;
      while (p >= 0 && v[p] > x) { v[p + 1] = v[p]; p--; }
      v[p + 1] = x;
    }
    out[k] = v[m >> 1];
  }
  return out;
}

/** Least-squares velocity through points [{t, x, y}]. */
export function fitLine(pts) {
  if (pts.length < 2) return { vx: 0, vy: 0 };
  const n = pts.length;
  const mt = pts.reduce((s, p) => s + p.t, 0) / n;
  const mx = pts.reduce((s, p) => s + p.x, 0) / n;
  const my = pts.reduce((s, p) => s + p.y, 0) / n;
  let stt = 0, stx = 0, sty = 0;
  for (const p of pts) { stt += (p.t - mt) ** 2; stx += (p.t - mt) * (p.x - mx); sty += (p.t - mt) * (p.y - my); }
  return stt > 0 ? { vx: stx / stt, vy: sty / stt } : { vx: 0, vy: 0 };
}
