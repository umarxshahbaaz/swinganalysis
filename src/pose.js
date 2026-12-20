// Runs MediaPipe Pose Landmarker over a video file, frame by frame.
import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision';

// The "full" model balances accuracy and speed. Swap for "heavy" for more
// accuracy on a fast computer, or "lite" for phones.
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task';

let landmarkerPromise = null;

export function loadLandmarker() {
  if (!landmarkerPromise) {
    landmarkerPromise = (async () => {
      const wasm = await FilesetResolver.forVisionTasks(new URL('mediapipe-wasm', document.baseURI).href);
      const options = (delegate) => ({
        baseOptions: { modelAssetPath: MODEL_URL, delegate },
        // IMAGE mode looks at every frame on its own. VIDEO mode carries
        // tracking state from frame to frame (and from one analysis to the
        // next), which made re-running the same clip give different results.
        runningMode: 'IMAGE',
        numPoses: 1,
        minPoseDetectionConfidence: 0.5,
        minPosePresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
      });
      try {
        return await PoseLandmarker.createFromOptions(wasm, options('GPU'));
      } catch (err) {
        console.warn('GPU delegate unavailable, falling back to CPU', err);
        return await PoseLandmarker.createFromOptions(wasm, options('CPU'));
      }
    })();
    landmarkerPromise.catch(() => { landmarkerPromise = null; });
  }
  return landmarkerPromise;
}

/**
 * Seek and wait until the new frame is decoded. Where the browser supports
 * requestVideoFrameCallback, also wait for the frame to be presented, but
 * never more than 250 ms after the seek (it does not fire when the frame
 * doesn't change, such as seeking to where the video already is).
 */
function seek(video, t) {
  return new Promise((resolve) => {
    let finished = false;
    const finish = () => { if (!finished) { finished = true; resolve(); } };
    video.addEventListener('seeked', () => {
      if (!video.requestVideoFrameCallback) return finish();
      setTimeout(finish, 250);
    }, { once: true });
    if (video.requestVideoFrameCallback) {
      let seeked = false;
      video.addEventListener('seeked', () => { seeked = true; }, { once: true });
      const onFrame = () => (seeked ? finish() : video.requestVideoFrameCallback(onFrame));
      video.requestVideoFrameCallback(onFrame);
    }
    video.currentTime = t;
  });
}

/**
 * The video's own frame rate, from the timestamps of frames it presents
 * while playing muted for a moment. Sampling at this rate means no frame is
 * read twice (which skews the swing timing) and none is skipped. Falls back
 * to 30 where the browser can't report frames.
 */
export async function detectFrameRate(video, { from = 0 } = {}) {
  if (!('requestVideoFrameCallback' in HTMLVideoElement.prototype)) return 30;
  const wasMuted = video.muted;
  const times = [];
  try {
    video.muted = true;
    await seek(video, from);
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, 1500);
      const onFrame = (_, meta) => {
        times.push(meta.mediaTime);
        if (times.length >= 12) { clearTimeout(timer); resolve(); } else video.requestVideoFrameCallback(onFrame);
      };
      video.requestVideoFrameCallback(onFrame);
      video.play().catch(() => { clearTimeout(timer); resolve(); });
    });
  } finally {
    video.pause();
    video.muted = wasMuted;
  }
  const gaps = times.slice(1).map((t, i) => t - times[i]).filter((d) => d > 0.002).sort((a, b) => a - b);
  if (gaps.length < 3) return 30;
  // The smallest steady gap is one frame (playback can drop frames, never add them).
  const frame = gaps[Math.floor(gaps.length * 0.25)];
  const fps = 1 / frame;
  // Snap to the usual rates (29.97 -> 30 and so on).
  const common = [24, 25, 30, 48, 50, 60, 90, 100, 120, 240];
  const near = common.reduce((a, b) => (Math.abs(b - fps) < Math.abs(a - fps) ? b : a));
  return Math.abs(near - fps) / near < 0.05 ? near : Math.round(fps);
}

/**
 * Steps through [start, end] of the video at `fps` and runs pose detection
 * on each frame. Calls onProgress(fraction) as it goes.
 * Returns [{ t, change, lm, world }] with lm/world null where no pose was
 * found; change is the mean grey-level change from the frame before (0..255).
 * The same clip and settings always sample the same frame times.
 */
export async function trackVideo(video, { start = 0, end = video.duration, fps = 30, onProgress } = {}) {
  const landmarker = await loadLandmarker();
  const frames = [];
  const step = 1 / fps;
  const total = Math.max(1, Math.floor((end - start) / step) + 1);
  // Draw each frame to a canvas first, so detection always sees exactly
  // the decoded frame at that time.
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  // A 64 x 64 grey copy of each frame, to measure how much it changed from
  // the one before (see dropRepeats in analysis.js).
  const tiny = document.createElement('canvas');
  tiny.width = tiny.height = 64;
  const tctx = tiny.getContext('2d', { willReadFrequently: true });
  let prev = null;
  for (let i = 0; i < total; i++) {
    // Round to whole milliseconds so every run asks for identical times.
    const t = Math.round(Math.min(end, start + i * step) * 1000) / 1000;
    await seek(video, t);
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    tctx.drawImage(canvas, 0, 0, 64, 64);
    const px = tctx.getImageData(0, 0, 64, 64).data;
    const grey = new Float32Array(64 * 64);
    let change = null;
    for (let k = 0, j = 0; k < grey.length; k++, j += 4) grey[k] = (px[j] * 77 + px[j + 1] * 150 + px[j + 2] * 29) / 256;
    if (prev) { change = 0; for (let k = 0; k < grey.length; k++) change += Math.abs(grey[k] - prev[k]); change /= grey.length; }
    prev = grey;
    const result = landmarker.detect(canvas);
    frames.push({ t, change, lm: result.landmarks?.[0] ?? null, world: result.worldLandmarks?.[0] ?? null });
    onProgress?.((i + 1) / total);
  }
  return frames;
}

export const POSE_CONNECTIONS = PoseLandmarker.POSE_CONNECTIONS;

/**
 * Grab grayscale copies of the video at the given times (for ball
 * tracking), at most `maxWidth` pixels wide. Frames identical to the one
 * before (asking for a time between two real frames) are dropped.
 * Returns [{ t, w, h, gray }].
 */
export async function grabGrayFrames(video, times, { maxWidth = 960, onProgress } = {}) {
  const scale = Math.min(1, maxWidth / video.videoWidth);
  const w = Math.round(video.videoWidth * scale), h = Math.round(video.videoHeight * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const out = [];
  let prev = null;
  for (let k = 0; k < times.length; k++) {
    const t = Math.round(times[k] * 1000) / 1000;
    await seek(video, t);
    ctx.drawImage(video, 0, 0, w, h);
    const { data } = ctx.getImageData(0, 0, w, h);
    const gray = new Uint8Array(w * h);
    let diff = 0;
    for (let i = 0, j = 0; i < gray.length; i++, j += 4) {
      gray[i] = (data[j] * 77 + data[j + 1] * 150 + data[j + 2] * 29) >> 8;
      if (prev && diff < 1) diff += gray[i] !== prev[i] ? 1 : 0;
    }
    if (!prev || diff) out.push({ t, w, h, gray });
    prev = gray;
    onProgress?.((k + 1) / times.length);
  }
  return out;
}
