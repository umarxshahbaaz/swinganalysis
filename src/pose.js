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
 * Steps through [start, end] of the video at `fps` and runs pose detection
 * on each frame. Calls onProgress(fraction) as it goes.
 * Returns [{ t, lm, world }] with lm/world null where no pose was found.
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
  for (let i = 0; i < total; i++) {
    // Round to whole milliseconds so every run asks for identical times.
    const t = Math.round(Math.min(end, start + i * step) * 1000) / 1000;
    await seek(video, t);
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const result = landmarker.detect(canvas);
    frames.push({ t, lm: result.landmarks?.[0] ?? null, world: result.worldLandmarks?.[0] ?? null });
    onProgress?.((i + 1) / total);
  }
  return frames;
}

export const POSE_CONNECTIONS = PoseLandmarker.POSE_CONNECTIONS;
