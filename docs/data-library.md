# Data library: what a good swing and a good shot look like, by club

This is the reference data behind club selection, the shot score and the
"strike" measures. The numbers live in `src/clubs.js` (ball flight, skill
levels, per-club swing targets) and `src/analysis.js` (swing targets). The
same tables are in `data/*.csv` for opening in a spreadsheet. Regenerate
them with `node scripts/export-data.mjs` after changing the code.

| File | What's in it |
| --- | --- |
| [data/tour-ball-flight.csv](../data/tour-ball-flight.csv) | PGA and LPGA Tour ball flight for all 16 clubs, and how close the flight model gets |
| [data/reference-shots-by-level.csv](../data/reference-shots-by-level.csv) | The reference shot for every club at all 10 comparison levels |
| [data/skill-level-ratios.csv](../data/skill-level-ratios.csv) | How each handicap group compares with tour players (carry, ball speed, spin, launch spread) |
| [data/swing-targets-by-club.csv](../data/swing-targets-by-club.csv) | Every swing measure's target for every club, with its basis and source |
| [data/sources.csv](../data/sources.csv) | Every source, with links |

## Why a good swing score can come with a bad shot

The first version scored the body at address and at the top of the
backswing, plus tempo. Those are what the published 3D research measures
most, and a chunked shot can have a textbook backswing. What decides
whether the club meets the ball or the ground first happens at impact:

- **Where the low point is.** Trackman measured the low point of a 6-iron
  swing about 4 to 5 in (10 to 13 cm) *past* the ball for tour players
  (GolfWRX, 2015). A fat shot is a low point behind the ball.
- **Where the body is at impact.** In the Sportsbox AI tour database the
  pelvis is about 4.5 in (11 cm) toward the target at impact with a driver
  and 4.8 in (12 cm) with a mid-iron, and every tour player has the hips
  ahead of the chest and the hands ahead of the ball with an iron. GEARS 3D
  data (GOLF.com) shows that amateurs who hit fat shots re-centre over the
  ball late, often not until the downswing starts.
- **What the ball did.** Ball speed, launch and carry are the result. The
  shot now counts for 60% of the overall score.

So the app now measures **strike** positions at impact (hips toward the
target, hips ahead of the chest, ball position, hands ahead of the ball),
tracks the ball, and compares the shot with what the chosen club should do.
When the swing scores well but the shot doesn't, it says which strike
measure explains the gap, or that the cause is likely at the club (face,
path or low point), which one camera can't see.

## What exists, and what doesn't

You asked for skeleton mappings of professional golfers for each club. Here
is what I found:

- **Per-club 3D tour skeletons are not public.** The large tour motion
  databases (Sportsbox AI, GEARS, TPI, K-Motion) are commercial. What they
  publish are averages for a driver and a mid-iron, not joint positions for
  every club.
- **Tour bodies move almost the same with every club.** Sportsbox's tour
  data shows tempo and timing "look almost the same" with a driver and a
  mid-iron (driver 2.7 to 5.1 : 1, mid-iron 2.9 to 4.7 : 1), and pelvis sway
  differs by 0.3 in. What changes by club is mostly setup (ball position,
  posture, distance from the ball) and the ball flight.
- **GolfDB** (McNally et al., 2019) has 1,400 swing videos of tour players
  with the eight swing events labelled, but no club labels, no 3D data and
  the videos are YouTube clips, so it can't serve as a per-club reference.
- **Per-club ball flight is public and detailed**: Trackman publishes PGA
  and LPGA Tour averages for every club from driver to pitching wedge, and
  the R&A/USGA published launch data by handicap group.

So the app compares your body with tour averages (adjusted by club where the
data shows a difference) and your ball with per-club tour or handicap data.
A next step, if you want it, is to build our own per-club pro reference by
running the tracker on licensed pro swing videos for each club.

## Ball flight by club (PGA Tour)

Trackman 2023 season averages for speed, launch, spin and carry; attack
angle, peak height and landing angle from Trackman's earlier tour table.
Rows marked *est* have no tour measurement: see the notes below.

| Club | Club speed (mph) | Ball speed (mph) | Launch (°) | Spin (rpm) | Carry (yd) | Attack (°) | Peak (yd) | Land (°) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Driver | 115 | 171 | 10.4 | 2,545 | 282 | -1.3 | 32 | 38 |
| 3-wood | 110 | 162 | 9.3 | 3,663 | 249 | -2.9 | 30 | 43 |
| 5-wood | 106 | 156 | 9.7 | 4,322 | 236 | -3.3 | 31 | 47 |
| 7-wood *est* | 104 | 148 | 10.0 | 4,400 | 227 | -3.4 | 32 | 44 |
| Hybrid | 102 | 149 | 10.2 | 4,587 | 231 | -3.5 | 29 | 47 |
| 3-iron | 100 | 145 | 10.3 | 4,404 | 218 | -3.1 | 27 | 46 |
| 4-iron | 98 | 140 | 10.8 | 4,782 | 209 | -3.4 | 28 | 48 |
| 5-iron | 96 | 135 | 11.9 | 5,280 | 199 | -3.7 | 31 | 49 |
| 6-iron | 94 | 130 | 14.0 | 6,204 | 188 | -4.1 | 30 | 50 |
| 7-iron | 92 | 123 | 16.1 | 7,124 | 176 | -4.3 | 32 | 50 |
| 8-iron | 89 | 118 | 17.8 | 8,078 | 164 | -4.5 | 31 | 50 |
| 9-iron | 87 | 112 | 20.0 | 8,793 | 152 | -4.7 | 30 | 51 |
| Pitching wedge | 84 | 104 | 23.7 | 9,316 | 142 | -5.0 | 29 | 52 |
| Gap wedge (50°) *est* | | 100 | 27.0 | 9,600 | 126 | | 32 | 55 |
| Sand wedge (56°) *est* | | 89 | 30.5 | 10,000 | 105 | | 28 | 55 |
| Lob wedge (60°) *est* | | 79 | 33.5 | 10,200 | 86 | | 23 | 55 |

The LPGA table is in `data/tour-ball-flight.csv` (driver 143 mph ball speed,
12.6° launch, 223 yd carry; 7-iron 106 mph, 18.5°, 143 yd).

**Estimated rows.** Trackman's tour table stops at the pitching wedge. Wedge
carries come from Shot Scope's scratch-golfer data (gap 126, sand 105, lob
86 yd), which matches tour carry for the pitching wedge (141 vs 142 yd).
Launch and spin continue the trend from the 8-iron to the pitching wedge,
and ball speed is whatever gives that carry in the flight model. The men's
7-wood sits between the 5-wood and hybrid. LPGA wedges are the PGA rows
scaled by the LPGA-to-PGA pitching wedge ratio.

## Comparing with your level

Tour numbers are a tough yardstick for most golfers, so the shot can be
compared with a handicap group instead. The R&A/USGA study pooled launch
monitor data by CONGU handicap category (1 = 0 to 5, 2 = 6 to 12, 3 = 13 to
20, 4 = 21 to 28), for the driver and the 6-iron:

| Group | Driver ball speed (mph) | Driver carry (yd) | 6-iron ball speed (mph) | 6-iron carry (yd) |
| --- | --- | --- | --- | --- |
| Men, professional | 169.0 | 262 | 125.0 | 176 |
| Men, 0 to 5 | 143.8 | 215 | 120.2 | 164 |
| Men, 6 to 12 | 130.6 | 184 | 112.2 | 146 |
| Men, 13 to 20 | 121.9 | 163 | 105.9 | 130 |
| Men, 21 to 28 | 125.6 | 163 | 103.8 | 119 |
| Women, professional | 127.6 | 217 | 112.9 | 156 |
| Women, 0 to 5 | 122.2 | 174 | 102.8 | 132 |
| Women, 6 to 12 | 109.6 | 136 | 90.5 | 107 |
| Women, 13 to 20 | 97.0 | 100 | 77.6 | 75 |
| Women, 21 to 28 | 86.8 | 77 | 71.2 | 65 |

Each group's carry, ball speed and spin is taken as a ratio of the
professionals in the same study, then applied to the tour row for each club:
driver ratios for the driver, 6-iron ratios for hybrids, irons and wedges,
and the average of the two for fairway woods. Launch angle barely changes
with handicap in this data (about 11° driver and 12 to 13° 6-iron for every
men's group), but its spread grows from about 2.4° for pros to about 5° for
higher handicaps, so the launch target widens with it.

Shot Scope's carry-by-handicap data for irons and wedges is a useful
cross-check (7-iron: scratch 178, 10 handicap 161, 20 handicap 146 yd).

## The flight model

`src/flight.js` flies the ball as a point mass with drag and Magnus lift,
the form used in golf-ball aerodynamics research (drag falls with speed,
lift rises non-linearly with spin; Lyu et al., 2018). Its seven constants
were fitted to the Trackman PGA and LPGA tables (carry, peak height and
landing angle for every club). Carry error against the PGA table:

| Driver | 3-wood | 5-wood | Hybrid | 3-iron | 5-iron | 7-iron | 9-iron | PW |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| -7.7% | +0.1% | +2.0% | -1.1% | +1.5% | +1.9% | +0.3% | +0.5% | -4.1% |

The low-spin driver is the hardest case. To keep that error out of the
score, a tracked shot is compared model to model: your modelled carry
against the reference's modelled carry.

## Swing targets that change by club

| Measure | Driver and woods | Hybrids, irons, wedges | Source |
| --- | --- | --- | --- |
| Tempo | 2.7 to 5.1 : 1 | 2.9 to 4.7 : 1 | Sportsbox tour database |
| Hips toward target at impact | 6 to 20 cm (tour 11 cm) | 7 to 20 cm (tour 12 cm) | Sportsbox tour database |
| Ball position (0 = centre, 1 = lead foot) | Driver 0.6 to 1.25, woods 0.35 to 1.0 | Long irons 0.15 to 0.7, mid-irons -0.15 to 0.45, short irons and wedges -0.3 to 0.3 | Instruction guideline (HackMotion), low weight |
| Hands ahead of ball at impact | Not scored | 0 to 25 cm | Sportsbox (every tour player has forward shaft lean with irons) |

Everything else (turn, posture, head and hip movement, spine angle) uses the
same tour targets for every club, because the published data doesn't show a
difference. Hips ahead of chest at impact (more than 16 cm for male tour
pros, Sportsbox) also applies to every club.

## What the ball tracker can and can't see

- It finds the ball at address near your feet, sees the exact frame it
  leaves (which also fixes the impact frame for the swing timing), and
  follows it while it stays in frame.
- **Face-on** is the only view where launch angle and ball speed can be
  measured, because down the line the ball flies away from the camera.
- At 30 fps a full-speed ball moves 2 to 3 m between frames, so it is
  often a faint streak or missing. **Slow motion (120 or 240 fps) is what
  makes ball speed measurable.**
- Spin, face angle and club path can't be seen. Spin is assumed from the
  club's reference, scaled by ball speed.
- What you enter (strike and carry) always wins over what the video shows.

## Sources

- Trackman, [2023 PGA and LPGA Tour averages](https://www.trackman.com/blog/golf/introducing-updated-tour-averages) (published May 2024), and the [earlier tour averages table](https://support.trackmangolf.com/hc/en-us/article_attachments/7349801987483) for attack angle, peak height and landing angle.
- R&A/USGA, [R22-01: Launch conditions of male and female golfers of different skill levels](https://usga.org/content/dam/usga/pdf/Equipment/R22-01%20Launch%20conditions%20of%20male%20and%20female%20golfers%20of%20different%20skill%20levels.pdf) (2019).
- Shot Scope via MyGolfSpy: [wedge distances by handicap](https://mygolfspy.com/news-opinion/wedge-distance-chart-whats-average-for-your-handicap/) and [iron distances by handicap](https://mygolfspy.com/news-opinion/instruction/how-far-should-you-hit-each-iron-complete-iron-distance-chart-for-every-handicap/).
- Sportsbox AI 3D tour database via MyGolfSpy: [tempo](https://mygolfspy.com/news-opinion/the-ideal-tempo-is-3-to-1-myth-or-fact-heres-what-tour-players-do/) and [sway](https://mygolfspy.com/news-opinion/dont-sway-off-the-ball-myth-or-fact-heres-what-tour-players-do/); via Golf Digest: [tour averages](https://www.golfdigest.com/story/useful-golf-swingfacts-sportsbox-ai-graph); via GOLF.com: [three musts for solid ball striking](https://golf.com/instruction/three-musts-solid-ball-striking-sportbox-ai-playsmart/).
- GEARS 3D via GOLF.com: [the real cause of fat shots](https://golf.com/?p=15310931).
- Tom Stickney, [Low point: can Trackman's newest parameter indicate golfer skill level?](https://golfwrx.com/326978/low-point-can-trackmans-newest-parameter-indicate-golfer-skill-level/) (GolfWRX, 2015).
- HackMotion, [Driver swing vs iron swing](https://hackmotion.com/driver-swing-vs-iron-swing/) (ball position).
- Lyu, Kensrud, Smith and Tosaya, [Aerodynamics of golf balls in still air](https://www.mdpi.com/2504-3900/2/6/238) (2018).
- McNally et al., [GolfDB: a video database for golf swing sequencing](https://github.com/wmcnally/golfdb) (2019).

## First tests: pro swing videos, swing score vs actual shot

Run with `scripts/check-clips.mjs` in headless Chromium on the real app,
19 December 2026. The clips are public tour and teaching clips from GitHub
repositories (not committed here). Every pro shot was a normal, solid strike
in the video, so "solid" was entered as the shot result and the question was
whether the swing score agreed.

| Clip | View | Club | Ball found, impact frame from ball | Ball followed | Swing | Shot | Overall | Gap flagged |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Tour pro A, broadcast slow motion | Down the line | Driver | Yes, yes | 3 frames | 71 | 100 | 88 | Shot better than swing |
| Tour pro B, broadcast slow motion | Down the line | Driver | Yes, yes | 2 frames | 61 | 100 | 84 | Shot better than swing |
| GolfDB test clip (tour pro, slow motion) | Down the line | Driver | Yes, yes | 9 frames | 68 | 100 | 87 | Shot better than swing |
| Teaching pro, rear view, slow motion | Behind | Driver | Yes, yes | 3 frames | 85 | 100 | 94 | No |
| Same clip, entered as fat, 120 yd carry | Behind | Driver | Yes, yes | 3 frames | 85 | 34 | 54 | Good swing, poor shot |
| Amateur, 7-iron | Down the line | 7-iron | Yes, yes | 2 frames | 89 | (none entered) | 89 | n/a |
| Pro, iron, angled camera set as face-on | Angled | 7-iron | Yes, no | 2 frames | 57 | (none) | 57 | n/a |

What this showed:

- **The ball tracker found the ball and the exact impact frame in every
  clip** (impact from the ball replaced the hand-path guess in 6 of 7 runs),
  after fixing five real-world problems the clips exposed: white shoes, sky
  showing between the legs, the club hovering over the ball during a waggle,
  the shaft's shadow passing over the ball before impact, and a camera that
  drifts while the golfer sets up.
- **Tour swings scored only 61 to 71 while the shots were tour quality.**
  The swing score is the inconsistent side here, for two reasons:
  1. Broadcast clips are slowed down, often only for the downswing. That
     breaks backswing time, downswing time and tempo (tempo measured 1.4 to
     2.1 : 1 where tour players average 3.7 to 3.9). Your own clips are fine
     as long as the slow-motion setting matches the video.
  2. Three of the four pro clips dipped the head 4 to 8 cm by impact, below
     the -4 to +5 cm target, which was built from chest and torso data (no
     head data was published). With more pro clips this target should
     probably widen; it hasn't been changed on four clips' evidence.
- **The chunk case behaves as intended**: entering a fat strike and a short
  carry drops the overall score from 85 to 54 and flags "good swing, poor
  shot". From down the line none of the strike measures can be seen, so it
  points to the club and low point and suggests filming face-on.
- **A bad camera angle no longer causes a false "fat" verdict.** The angled
  iron clip produced a 54° launch from the video. The first version read
  that as a chunk; now a launch more than 20° from the club's norm is
  reported and ignored.
- **Not yet tested on a real clip: launch angle and ball speed.** None of
  the pro clips was a true face-on view with the ball in flight, so those
  are only tested on synthetic frames. Your chunked clip, filmed face-on,
  is the most useful next test.
