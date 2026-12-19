# Where the target ranges come from

Each metric's target range is set to roughly one standard deviation around
averages measured on tour players or skilled club golfers with 3D motion
capture. Where this app's single 2D camera measures less precisely, the range
is widened a little. The ranges live in `METRICS` in `src/analysis.js`.

Lab systems use markers or many cameras. This app uses one phone video and
MediaPipe pose tracking, so the same swing measured both ways won't give
identical numbers. Use the ranges as a guide, and watch how your own numbers
change from swing to swing.

## Sources

- **Sportsbox AI 3D Tour Database**: 100 players in each of four groups (PGA Tour and LPGA, driver and mid-iron).
  - Tempo and timing: [MyGolfSpy, "The ideal tempo is 3 to 1: myth or fact?"](https://mygolfspy.com/news-opinion/the-ideal-tempo-is-3-to-1-myth-or-fact-heres-what-tour-players-do/)
  - Sway: [MyGolfSpy, "Don't sway off the ball: myth or fact?"](https://mygolfspy.com/news-opinion/dont-sway-off-the-ball-myth-or-fact-heres-what-tour-players-do/)
  - Turn, bend and lift averages: [Golf Digest, useful swing facts from Sportsbox AI](https://www.golfdigest.com/story/useful-golf-swingfacts-sportsbox-ai-graph)
- **Myers et al. (2008)**, "Role of upper torso and pelvis rotation in driving performance during the golf swing". 100 recreational golfers, 8-camera 3D motion capture. [PDF](https://chs.uky.edu/sites/default/files/2023-12/Myers_2008_Role%20of%20upper%20torso%20and%20pelvis%20during%20golf%20swing.pdf)
- **Chu, Sell & Lephart (2010)**, "The relationship between biomechanical variables and driving performance during the golf swing", *Journal of Sports Sciences*. 308 golfers, mean handicap 8.4. [PDF](https://people.stfx.ca:443/smackenz/Courses/HK396/Handouts/Chu%202010%20The%20relationship%20between%20biomechanical%20variables%20and%20driving%20performance.pdf)
- **Penn State Golf Teaching & Research Center**, typical linear motions from 3D data. [Page](https://golf.psu.edu/biomechanics-of-golf/biomechanical-assessment-of-3d-data/linear-motions)

## Metric by metric

| Metric | Target | Published data |
| --- | --- | --- |
| Tempo (backswing : downswing) | 2.7 to 4.8 : 1 | Tour average 3.7 to 3.9 : 1. Two thirds of men with a driver are 2.7 to 5.1, and women with a driver 3.0 to 4.8 (Sportsbox). The well-known "3 : 1" is at the quick end of the tour range. |
| Backswing time | 0.70 to 1.15 s | Tour average 0.87 s (men, driver), about 1 s overall (Sportsbox). |
| Downswing time | 0.22 to 0.36 s | Tour average 0.23 to 0.25 s (Sportsbox). Club golfers 0.30 ± 0.06 s (Chu 2010). |
| Shoulder turn at top | 84 to 112° | Tour chest turn 98° (men) and 102° (women) (Sportsbox). Club golfers 94 to 104°, SD 10 to 20° (Myers 2008), and 98 ± 14° (Chu 2010). |
| Hip turn at top | 35 to 60° | Tour pelvis about 40° (Sportsbox). Club golfers 45 to 50°, SD 10 to 17° (Myers 2008), and 49 ± 12° (Chu 2010). |
| X-factor | 38 to 61° | Club golfers 44 to 50° on average. The high ball-speed group averaged 59 ± 8°, and separation was the factor most linked to ball speed (Myers 2008). 49 ± 12° (Chu 2010). |
| Spine tilt at address | 22 to 38° | Tour chest forward bend about 30° at setup (Sportsbox). Trunk tilt 22 ± 7° (Chu 2010). |
| Spine angle lost by impact | -5 to 5° | Tour forward bend is about the same at setup and impact (Sportsbox). Club golfers 22.0° at the top and 22.6° at impact (Chu 2010). |
| Head shift at top | 0 to 7 cm | No head data was found. The chest moves 1.3 to 2.5 in (3 to 6 cm) away from the target at its deepest (Sportsbox), and about ±1 in at the top (Penn State). So some head movement is normal, and "keep your head perfectly still" isn't what tour players do. |
| Head height change at impact | -4 to 5 cm | Torso height at impact is typically 1 in lower to 2 in higher than at address (Penn State). Tour chest drops about 2 in in the downswing, then rises about 1 in through impact (Sportsbox). |
| Hip sway at top | 0 to 5 cm | Tour pelvis at the top is -1.7 to +0.5 in for men with a driver, and about 2 in away at the deepest point (Sportsbox). Penn State gives about ±1 in at the top. |
| Lead arm straightness at top | 150 to 180° | No published elbow-angle norm was found. Counts for little in the score. |
| Hand height at top | (not scored) | No published norm was found. Shown for information only. |

## What isn't covered yet

- These ranges are for full swings with a driver or mid-iron. Wedges and short shots are shorter and slower.
- The tour data is about what tour players do, not proof that matching it will make any one golfer better. A golfer can be outside a range and still swing well.
