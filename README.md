# Swing Analysis

A free, browser-based golf swing analyzer. Pick the club you hit, upload a swing video and it:

1. **Tracks your body** in every frame with [MediaPipe Pose Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker), running entirely in your browser. The video never leaves your computer.
2. **Finds the key positions**: address, top of the backswing, impact and finish.
3. **Judges the swing on five key features**, chosen because they separate good ball strikers from poor ones and one camera can measure them: tempo, head position at impact, hip sway at the top, hips toward the target at impact (face-on) and posture held into impact (down the line). See [docs/metrics.md](docs/metrics.md) for why these five and what was dropped.
4. **Skips what it can't see**: a feature the tracking didn't see clearly is shown but not scored, instead of dragging the score down.
5. **Tracks the ball**: finds it at address, sees the frame it leaves (which pins down impact exactly) and follows it. Filmed face-on, it estimates launch angle and ball speed and flies the shot in a ball-flight model.
6. **Scores the shot against the club** you chose, using Trackman tour averages for every club or launch data for your handicap group. Only the strike (solid, fat, thin...) and carry you enter are scored. The video's estimates are shown but not scored, because they rest on a guessed body size and the slow-motion setting.
7. **Explains a gap** between a good swing score and a bad shot, pointing at the strike measure most likely to blame.
8. **Writes coaching notes**, with the top three things to fix first and the four key frames with the tracked skeleton and ball drawn on.
9. **Optionally asks Claude** for a coach's review of the metrics and key frames, using your own Anthropic API key.

The overall score is 60% shot and 40% swing when you enter a shot result, so a chunked shot can't hide behind a pretty backswing.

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

### Check the scoring on your own clips

This runs the real app in a headless browser on a set of clips and checks the one thing that matters: do tour swings score above yours? If they don't, it names the feature that puts them in the wrong order.

1. Put the videos in `clips/` (any format; anything but WebM is converted with [ffmpeg](https://ffmpeg.org), which you need installed).
2. Copy `clips/clips.example.csv` to `clips/clips.csv` and add one row per video. Mark tour swings `pro` and yours `mine`, and set `view` and `slowmo` (how many times slower than real life the clip plays) for each.
3. Run:

```bash
npm run check-clips -- clips/
```

It prints the ranking for each camera view and writes `clips/results.csv` with one row per clip: the score, each feature's value and score, and warnings. A downswing that comes out far from 0.2 to 0.45 s means that clip's `slowmo` is wrong. It needs Playwright (`npm i -D playwright && npx playwright install chromium`) and takes one to three minutes per clip. Compare like with like: the same view and, if you can, the same club.

## Filming tips

- **Face-on** (camera facing you, level with your hands) is best for tempo, rotation, head movement, hip sway, the strike measures and the ball's launch.
- **Keep the ball in view** and the clip running until a second after impact. Slow motion (120 or 240 fps) lets the app measure ball speed.
- **Down the line** (camera behind you, pointing at the target) is best for posture. Film both views to cover all five features.
- Keep your whole body in frame, use good light, and keep the camera still (a tripod or a phone propped up).
- Trim the window to one swing. Film real time at 60 fps or more, or in slow motion with the matching speed picked: a tour downswing is only about 0.25 s.

## How it works

| File | What it does |
| --- | --- |
| `src/pose.js` | Loads MediaPipe, reads the video's own frame rate and steps through every frame (up to 60 a second), collecting 33 body landmarks per frame. |
| `src/clubs.js` | The club library: tour ball flight for 16 clubs, 10 comparison levels (PGA, LPGA and handicap groups) and the swing targets that change by club. |
| `src/flight.js` | Ball-flight model (drag and lift), fitted to Trackman tour averages. |
| `src/ball.js` | Finds and follows the ball in grayscale frames. Pure JavaScript, unit tested in Node. |
| `src/shot.js` | Turns the tracked ball and your input into a shot score, guesses the strike from the launch, and explains swing vs shot gaps. |
| `src/analysis.js` | Fills tracking gaps, smooths the track, finds the swing positions from the hand path, times them between frames, and computes the five features and the score. Pure JavaScript, so it is unit tested in Node. |
| `src/coaching.js` | Turns features outside their target band into plain coaching notes, ranked by how much they cost the score. |
| `src/claude.js` | Optional Claude review (model `claude-opus-5-5`). Sends the metrics and four key frames, not the video. |
| `src/main.js` | The page: upload, options, progress, skeleton overlay, key frames, hand path chart, notes and metrics table. |

### Where the targets come from, and what is still an estimate

The club and ball-flight data, what is and isn't published about pro swings by club, and the flight model's accuracy are in [docs/data-library.md](docs/data-library.md), with the tables as CSV files in [data/](data/).

Each feature's target band comes from published 3D measurements of tour players and club golfers: the Sportsbox AI tour database, Chu, Sell & Lephart (2010) and Penn State's golf research centre. [docs/metrics.md](docs/metrics.md) explains why these five, lists every band and the data behind it, and links to the sources. The app also shows the source under each measure.

- **Same video, same result.** Each frame is analyzed on its own (MediaPipe IMAGE mode) at fixed, rounded frame times, so re-running a clip with the same settings gives the same numbers. The optional Claude review is written fresh each time, so its wording will vary.
- **One camera, so estimates.** The published ranges were measured in labs with 3D systems. This app measures from a single 2D video, so treat your numbers as a guide.
- **Rotation is not measured.** One camera can't see shoulder or hip turn well enough to tell skill levels apart.
- **The head band is the least sourced.** No tour head data was found, so it is set from published chest and torso movement.
- **Swing positions** are found from the hand path, so trim the clip to one swing.
- **Centimetre figures** assume a torso (hips to shoulders) of about 50 cm.
- **The score** is the plain average of the scored features: 100 inside the target band, 61 one sd outside it, 14 two sd outside.

### The Claude review

The Claude step is optional and costs a few cents per review on your own Anthropic account. Get an API key from the [Claude Console](https://platform.claude.com/), paste it into the page, and click **Get coaching notes**. The key is stored only in your browser's local storage and sent only to Anthropic's API. Because the key is used from the browser, only use this on your own computer and don't publish a build with a key baked in.

## Ideas for next steps

- Compare two swings side by side, or track a swing against your own best one.
- Detect the club shaft for club path and shaft plane.
- Save past analyses in the browser to track progress over time.
- Detect face-on vs down-the-line automatically.
