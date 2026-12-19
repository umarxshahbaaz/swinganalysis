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
        runningMode: 'VIDEO',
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

function seek(video, t) {
  return new Promise((resolve) => {
    const done = () => { video.removeEventListener('seeked', done); resolve(); };
    video.addEventListener('seeked', done);
    video.currentTime = t;
  });
}

/**
 * Steps through [start, end] of the video at `fps` and runs pose detection
 * on each frame. Calls onProgress(fraction) as it goes.
 * Returns [{ t, lm, world }] with lm/world null where no pose was found.
 */
export async function trackVideo(video, { start = 0, end = video.duration, fps = 30, onProgress } = {}) {
  const landmarker = await loadLandmarker();
  const frames = [];
  const step = 1 / fps;
  const total = Math.max(1, Math.floor((end - start) / step) + 1);
  // MediaPipe needs strictly increasing timestamps across calls, even across
  // separate analyses, so offset by the time already used.
  const base = (trackVideo.lastTimestamp ?? 0) + 1000;
  for (let i = 0; i < total; i++) {
    const t = Math.min(end, start + i * step);
    await seek(video, t);
    const ts = base + Math.round((t - start) * 1000);
    const result = landmarker.detectForVideo(video, ts);
    trackVideo.lastTimestamp = ts;
    frames.push({ t, lm: result.landmarks?.[0] ?? null, world: result.worldLandmarks?.[0] ?? null });
    onProgress?.((i + 1) / total);
  }
  return frames;
}

export const POSE_CONNECTIONS = PoseLandmarker.POSE_CONNECTIONS;
