# Swing Analysis

A free, browser-based golf swing analyzer. Upload a swing video and it:

1. **Tracks your body** in every frame with [MediaPipe Pose Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker), running entirely in your browser. The video never leaves your computer.
2. **Finds the key positions**: address, top of the backswing, impact and finish.
3. **Measures the swing**: tempo, backswing and downswing time, shoulder and hip turn, X-factor, spine tilt and how much of it you keep into impact, head movement, hip sway, lead arm straightness and hand height at the top.
4. **Scores it and writes coaching notes**, with the top three things to fix first and the four key frames with the tracked skeleton drawn on.
5. **Optionally asks Claude** for a coach's review of the metrics and key frames, using your own Anthropic API key.

## Run it

You need [Node.js](https://nodejs.org) 20 or later.

```bash
npm install
npm run dev
```

Then open the address Vite prints (usually http://localhost:5173).

To build a static site you can host anywhere (GitHub Pages, Netlify, any web server):

```bash
npm run build   # output in dist/
```

Run the tests with `npm test`.

## Filming tips

- **Face-on** (camera facing you, level with your hands) is best for tempo, rotation, head movement and hip sway.
- **Down the line** (camera behind you, pointing at the target) is best for posture and spine angle. Rotation is not scored from this view because one camera can't see it reliably.
- Keep your whole body in frame, use good light, and keep the camera still (a tripod or a phone propped up).
- Trim the window to one swing. If the clip is slow motion, pick the matching speed so the times come out in real seconds.

## How it works

| File | What it does |
| --- | --- |
| `src/pose.js` | Loads MediaPipe and steps through the video at 30 frames a second, collecting 33 body landmarks per frame. |
| `src/analysis.js` | Fills tracking gaps, smooths the track, finds the swing positions from the hand path, and computes the metrics and score. Pure JavaScript, so it is unit tested in Node. |
| `src/coaching.js` | Turns metrics outside their target range into plain coaching notes, ranked by how much they cost the score. |
| `src/claude.js` | Optional Claude review (model `claude-opus-5-5`). Sends the metrics and four key frames, not the video. |
| `src/main.js` | The page: upload, options, progress, skeleton overlay, key frames, hand path chart, notes and metrics table. |

### Where the targets come from, and what is still an estimate

Each metric's target range comes from published 3D measurements of tour players and club golfers: the Sportsbox AI tour database, Myers et al. (2008), Chu, Sell & Lephart (2010) and Penn State's golf research centre. [docs/metrics.md](docs/metrics.md) lists every range, the data behind it and links to the sources. The app also shows the source under each measure.

- **Same video, same result.** Each frame is analyzed on its own (MediaPipe IMAGE mode) at fixed, rounded frame times, so re-running a clip with the same settings gives the same numbers. The optional Claude review is written fresh each time, so its wording will vary.
- **One camera, so estimates.** The published ranges were measured in labs with 3D systems. This app measures from a single 2D video, so treat your numbers as a guide.
- **Rotation** (shoulder turn, hip turn, X-factor) is the hardest to see from one camera. It is estimated from MediaPipe's depth guess and from how wide the shoulders and hips look, and is only scored face-on.
- **No published norm** was found for lead arm straightness (it counts for little) or hand height at the top (shown, not scored).
- **Swing positions** are found from the hand path, so trim the clip to one swing.
- **Centimetre figures** assume a torso (hips to shoulders) of about 50 cm.
- **The score** is a weighted average of per-metric scores: 100 inside the target range, falling to 0 some way outside it.

### The Claude review

The Claude step is optional and costs a few cents per review on your own Anthropic account. Get an API key from the [Claude Console](https://platform.claude.com/), paste it into the page, and click **Get coaching notes**. The key is stored only in your browser's local storage and sent only to Anthropic's API. Because the key is used from the browser, only use this on your own computer and don't publish a build with a key baked in.

## Ideas for next steps

- Compare two swings side by side, or track a swing against your own best one.
- Detect the club shaft for club path and shaft plane.
- Save past analyses in the browser to track progress over time.
- Detect face-on vs down-the-line automatically.
