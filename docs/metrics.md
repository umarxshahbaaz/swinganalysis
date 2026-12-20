# What the swing is judged on, and why

The swing score rests on **at most five features**. Earlier versions scored
thirteen, and tour players' swings could score below club golfers'. This page
covers why that happened, how the five were chosen and where each target
comes from. The definitions live in `METRICS` in `src/analysis.js`.

## Why tour swings scored low

1. **Measures one camera can't see were scored.** Shoulder turn, hip turn,
   X-factor and lead arm bend came from MediaPipe's depth guess or from how
   wide the shoulders looked. Their error (often 15° or more) was bigger than
   the real gap between a tour player and a 20 handicap. Five of the 13
   measures were mostly noise, and noise doesn't favour better swings.
2. **Some faults were counted two or three times.** Tempo, backswing time and
   downswing time were one thing counted three ways. Shoulder turn, hip turn
   and X-factor were another, and hips at impact and hips ahead of chest a
   third. One misread could cost three scores.
3. **Being outside a tour band was treated as a fault.** Each target was
   about one standard deviation around the tour average, so about a third of
   tour players fall outside it on any one measure. Across 13 measures nearly
   every tour player is outside several, and the linear cut-off charged them
   heavily for it.
4. **Absolute times depended on the slow-motion setting.** Pro clips are often
   slow motion at an unknown rate, which threw backswing and downswing time
   out of range. Ball speed and carry from the video had the same problem,
   and they carried 60% of the overall score.
5. **The timing was too coarse for a fast swing.** A tour downswing lasts
   about 0.25 s, only 7 or 8 frames at 30 fps. Whole-frame timing plus a
   5-frame smoothing window put 10 to 25% of error into the tempo, and the
   hand-based impact search could stop 3 frames early.

## How the five were chosen

A feature had to pass all three tests:

1. **It matters.** Published 3D data separates good ball strikers from poor
   ones on it, or it directly moves the low point of the swing (fat and thin
   shots).
2. **One 2D camera can measure it.** It uses the landmarks MediaPipe finds
   best (head, hips, shoulders, hands at slow moments) and positions or
   ratios, not rotation or depth.
3. **It is independent.** No two features measure the same fault.

| # | Feature | Camera view | Target | What it catches |
| --- | --- | --- | --- | --- |
| 1 | Tempo (backswing : downswing) | both | 2.7 to 5.1 : 1 driver, 2.9 to 4.7 : 1 irons | Rushed or stalled backswing. A ratio, so the slow-motion setting doesn't change it. |
| 2 | Head position at impact | both | Up to 6 cm down, 3 cm up; face-on 10 cm back, 3 cm ahead; down the line 12 cm away from the ball, 5 cm toward it | Rising (thin, topped), dropping a lot (fat), getting ahead of the ball. |
| 3 | Hip sway at top | face-on | 0 to 5 cm | Sliding off the ball instead of turning. |
| 4 | Hips toward target at impact | face-on | 7 to 20 cm irons, 6 to 20 cm woods | Hanging back, the main cause of a low point behind the ball. |
| 5 | Posture held into impact | down the line | -5 to 5° of forward bend lost | Early extension (standing up). |

Face-on swings are judged on features 1 to 4, and down-the-line swings on 1, 2
and 5. Film both ways to cover all five.

### Scoring

- **Full marks inside the band.** Outside it, the score falls on a smooth
  curve: 61 at one sd out, 14 at two. A swing a little outside a tour band
  loses little, and only clear faults cost a lot.
- **Every feature counts the same.** None of them was weighted on a guess.
- **Not scored instead of scored low.** If the golfer wasn't detected, or the
  landmarks were unclear, in the frames around the swing positions a feature
  needs (confidence below 0.5), it is shown and marked not scored. A tempo
  outside 1.2 to 7 : 1 means a swing position was misread, so it isn't scored
  either.
- **Timing between frames.** Top is placed on a parabola through the highest
  hand frames. Impact is halfway between frames where the ball is seen
  leaving; otherwise it is when the hands come back closest to their address
  spot (measured from the feet), also on a parabola. Checked against the
  frame where the club reaches the ball on five real driver swings (two tour,
  three club golfers), that is 32 ms off on average and 73 ms at worst. The
  hands' lowest point was 58 ms off on average and 129 ms late on a tour
  swing, because down the line the hands keep dropping in the picture after
  impact. The takeaway is timed from when the hands pass 15% and 45% of a
  torso length from rest, carried back to the start on the curve of hands
  speeding up. Marks that far out ignore a forward press or a slow drift
  before the takeaway, which on one tour clip had moved the takeaway to the
  start of the clip. On a synthetic tour swing this measures tempo within 7%
  at 60 fps and 1% at 240 fps.
- **Every real frame, once.** The app reads the video's own frame rate, up
  to 60 a second. A screen recording runs at 60 fps whatever the video in it
  was (often 24 or 30), so many of its frames repeat the one before. A frame
  that changed under a quarter as much as a frame next to it is a repeat, and
  it is dropped when at least 20% of a clip's frames fit that pattern. On
  three phone clips no frame did; on three screen recordings, 46 to 59% did.
  Read twice, repeats stretch the swing timing.
- **Tracking glitches are dropped.** A frame whose feet sit more than 0.3
  torso lengths from where they are in the frames around it is a bad fit of
  the whole body, not movement, and it is filled in from its neighbours. On
  one real clip a 3-frame glitch like this had been taken for the downswing.
- **Positions are measured from the feet.** Head and hip movement are taken
  relative to the ankles, which stay planted, so a handheld phone that drifts
  or pans doesn't read as the golfer moving. On one real clip the camera's
  tilt had made a 7 cm head drop read as 32 cm.
- **The shot counts only when you enter it.** Strike and carry you enter make
  up 60% of the overall score. What the video estimates (strike guessed from
  launch, modelled carry, launch angle) is shown but not scored, because it
  rests on a guessed body size and the slow-motion setting.

## Where the targets come from

- **Tempo.** Tour average 3.7 to 3.9 : 1. Two thirds of men with a driver
  are 2.7 to 5.1, and with a mid-iron 2.9 to 4.7 (Sportsbox).
- **Head.** No published tour head data was found, so the band is set from
  the chest and torso data. Torso height at impact is 1 in lower to 2 in
  higher than at address (Penn State). The tour chest drops about 2 in in the
  downswing and rises about 1 in through impact. It also stays a few cm behind
  its address spot, since the pelvis leads it by more than 6.5 in (Sportsbox).
  The head moves a little more than the chest, so the band is a little wider.
  This is the least well sourced of the five targets. Down the line, both
  tour swings checked (McIlroy, Dufner) moved the head 8 to 11 cm away from
  the ball by impact, so that side of the band is 12 cm and the
  toward-the-ball side 5 cm.
- **Hip sway at top.** Tour pelvis is -1.7 to +0.5 in from address at the top
  for men with a driver, about 2 in at its deepest (Sportsbox), and about ±1 in
  at the top (Penn State).
- **Hips at impact.** Tour pelvis is 4.5 in (driver) to 4.8 in (mid-iron)
  toward the target at impact for men, and about 3.5 in for women (Sportsbox).
- **Posture.** Tour forward bend is about 30° at both setup and impact
  (Sportsbox). Club golfers were 22.0° at the top and 22.6° at impact
  (Chu 2010).

### Sources

- **Sportsbox AI 3D Tour Database**: 100 players in each of four groups (PGA Tour and LPGA, driver and mid-iron).
  - Tempo and timing: [MyGolfSpy, "The ideal tempo is 3 to 1: myth or fact?"](https://mygolfspy.com/news-opinion/the-ideal-tempo-is-3-to-1-myth-or-fact-heres-what-tour-players-do/)
  - Sway: [MyGolfSpy, "Don't sway off the ball: myth or fact?"](https://mygolfspy.com/news-opinion/dont-sway-off-the-ball-myth-or-fact-heres-what-tour-players-do/)
  - Turn, bend and lift averages: [Golf Digest, useful swing facts from Sportsbox AI](https://www.golfdigest.com/story/useful-golf-swingfacts-sportsbox-ai-graph)
- **Chu, Sell & Lephart (2010)**, "The relationship between biomechanical variables and driving performance during the golf swing", *Journal of Sports Sciences*. 308 golfers, mean handicap 8.4. [PDF](https://people.stfx.ca:443/smackenz/Courses/HK396/Handouts/Chu%202010%20The%20relationship%20between%20biomechanical%20variables%20and%20driving%20performance.pdf)
- **Penn State Golf Teaching & Research Center**, typical linear motions from 3D data. [Page](https://golf.psu.edu/biomechanics-of-golf/biomechanical-assessment-of-3d-data/linear-motions)

## What was dropped

| Dropped | Why |
| --- | --- |
| Shoulder turn, hip turn, X-factor | One camera can't measure rotation to better than about 15°, which is bigger than the gap between skill levels. |
| Lead arm straightness | The elbow is hidden at the top, and no published norm was found. |
| Backswing and downswing time | They depend on the slow-motion setting, and tempo already covers them. Both are still shown alongside the tempo. |
| Head shift at top, head height at impact | Folded into the one head feature, measured at impact where it affects the strike. |
| Hips ahead of chest | Overlapped hips at impact. |
| Spine tilt at address | A setup preference with a wide range of good values, not a fault. |
| Ball position, hands ahead at impact | Need the ball's spot and the wrists at impact, which blur at normal frame rates. Ball position was instruction guidance, not measured data. |
| Hand height at top | No published norm, and it was never scored. |

## Checking it on real swings

The test that matters is ranking: tour swings should score above club
golfers'. `tests/analysis.test.mjs` checks this on synthetic swings. To check
it on real clips, run `npm run check-clips -- clips/` (see the README) on a set that
mixes tour and club swings filmed the same way. Tour clips should come out on
top, and a feature that reorders them is the one to look at. Use real-time
60 fps or slow motion with the matching setting, and film each view
separately.

Clips from the internet need checking first. Leave out any that zoom, cut or
change speed mid-swing (common in Shorts and highlight edits), and any filmed
from an angle between face-on and down the line. Screen recordings are fine:
repeated frames are dropped.
