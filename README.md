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

### Things that are estimates or guesses

Everything comes from a single 2D video, so treat the numbers as a guide rather than a launch monitor.

- **Target ranges** in `METRICS` (`src/analysis.js`) are broad, amateur-friendly numbers from common coaching guidance, not a validated data set. Tune them as you learn what works for you.
- **Swing positions** are found from the hand path: impact is the lowest hand point near the fastest hand speed, the top is the highest point before it. Practice swings or several swings in one clip will confuse it, so trim to one swing.
- **Rotation** (shoulder turn, hip turn, X-factor) is the least reliable figure. It is estimated from MediaPipe's depth guess and from how wide the shoulders and hips look in the frame, and is only scored face-on.
- **Centimetre figures** assume a torso (hips to shoulders) of about 50 cm.
- **The score** is a weighted average of per-metric scores (100 inside the target range, falling to 0 some way outside it).

### The Claude review

The Claude step is optional and costs a few cents per review on your own Anthropic account. Get an API key from the [Claude Console](https://platform.claude.com/), paste it into the page, and click **Get coaching notes**. The key is stored only in your browser's local storage and sent only to Anthropic's API. Because the key is used from the browser, only use this on your own computer and don't publish a build with a key baked in.

## Course yardages (the Course tab)

Open `course.html` (the **Course** tab at the top of the page). Everything here is free: no accounts, no API keys, no paid services.

1. **Find a course** by name, or tap **Courses near me**. Course maps come from [OpenStreetMap](https://www.openstreetmap.org), which covers the whole world. How complete a course is depends on whether volunteers have drawn its holes. A course loads once and is then saved in the browser, so it works with poor signal on the course.
2. **Pick a hole.** The map is drawn like a yardage book, tee at the bottom and green at the top, with bunkers, water, fairways and lay-up marks for 100, 150 and 200 to the green.
3. **Yardages**: front, centre and back of the green, distance to reach and carry each bunker or water hazard ahead, and lay-up distances. Measure from the tee (choose the tee box when several are mapped) or from **My location** for live GPS on your phone. Tap anywhere on the map to measure to that spot and from it to the green.
4. **Green read**: the overall tilt of the green and arrows showing which way each part falls, the slope of the last 30 m in front of the green, and how far the green sits above or below you, with a "plays like" distance.

### Where the data comes from

| Data | Source | Notes |
| --- | --- | --- |
| Holes, greens, tees, bunkers, water | OpenStreetMap via [Nominatim](https://nominatim.org) (search) and the [Overpass API](https://overpass-api.de) (course download) | © OpenStreetMap contributors, ODbL. Credited on the page. |
| Elevation | Natural Resources Canada [HRDEM mosaic](https://open.canada.ca/data/en/dataset/0fe65119-e96e-4a57-8bfe-9d9245fba06b), 1 m lidar bare-earth model, read straight from [AWS Open Data](https://registry.opendata.aws/canelevation-dem/) | Open Government Licence - Canada. Canada only. The browser reads only the few kilobytes around each green, so nothing needs to be prepared per course. |

### Things that are estimates or guesses

- **Yardages** are only as good as the map. Volunteers usually trace greens from aerial photos, so edges can be a few yards off. The centre is the middle of the mapped green, not today's pin. Check against the course's own markers the first time you play it.
- **Hole length** is measured along the mapped hole line, which usually starts at one tee box. Pick another tee box to measure from it.
- **Phone GPS** is usually good to 3 to 5 m in the open, worse under trees. The page shows the accuracy it gets.
- **Green slopes** come from lidar flown a few years ago, with about 5 to 10 cm of vertical error. They show the main tilt and big breaks, not subtle borrows, and greens rebuilt since the flight will be wrong. Courses outside Canada show yardages but no green read.
- **Plays like** uses the rule of thumb of one yard per yard of elevation change, before wind and temperature.
- **Hazards** are matched to a hole if they sit within about 50 m of its line. A greenside bunker of a neighbouring hole is skipped.

### If your course has no holes on the map

Some courses (for example Fox Meadow in Stratford, PEI, as of December 2026) only have bunkers mapped. The page says so and links to the OpenStreetMap editor. Adding a course takes about an hour: draw each green and tee as an area, then a line from the tee to the middle of the green tagged `golf=hole`, `ref=<hole number>` and `par=<par>`. See the [OpenStreetMap golf guide](https://wiki.openstreetmap.org/wiki/Tag:leisure%3Dgolf_course). After saving, tap **Refresh map data**.

### Using it on your phone

Live GPS needs the page to be served over HTTPS. The included GitHub Actions workflow (`.github/workflows/pages.yml`) publishes the site to GitHub Pages for free whenever `main` changes. Turn it on once in the repository's **Settings > Pages > Source: GitHub Actions**, and the site appears at `https://<your-user>.github.io/swinganalysis/course.html`. Add it to your home screen for one-tap access.

### Course files

| File | What it does |
| --- | --- |
| `src/course/osm.js` | Course search, course download from Overpass (with backup servers), and the browser cache. |
| `src/course/holes.js` | Matches each hole line to its green, tees and hazards, and computes front, centre, back, carries and lay-ups. Unit tested with real map data for Kedron Dells, Winchester and Fox Meadow. |
| `src/course/elevation.js` | Finds the lidar tile, reads the area around each green, fits slopes. |
| `src/course/slope.js` | Plane fitting and the plain-English read. Unit tested. |
| `src/course/render.js` | The hole and green drawings. |
| `src/course/main.js` | The page: search, hole picker, GPS, tap-to-measure. |

## Ideas for next steps

- Compare two swings side by side, or track a swing against your own best one.
- Detect the club shaft for club path and shaft plane.
- Save past analyses in the browser to track progress over time.
- Detect face-on vs down-the-line automatically.
