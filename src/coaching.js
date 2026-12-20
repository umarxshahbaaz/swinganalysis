// Turns metric values into plain coaching notes. Rule-based so it works
// offline and for free; the optional Claude step (claude.js) builds on it.

const TIPS = {
  tempoRatio: {
    low: 'Your backswing is quick compared with your downswing. Let the club swing to the top on a smooth count of "one-two-three", then start down on "four".',
    high: 'Your backswing is slow compared with your downswing, or the transition is drawn out. Keep the backswing flowing and let the downswing start without a pause.',
    ok: 'Your tempo is in the range tour players use: their backswing typically takes about three to four times as long as their downswing.',
  },
  // Head: keyed by which way it left the tour band.
  headStability: {
    up: 'Your head rose before impact, which lifts the bottom of the swing: a common cause of thin and topped shots. Stay in your posture until the ball has gone.',
    down: 'Your head dropped a long way into impact, which drives the bottom of the swing into the ground: a common cause of chunked shots. Keep your chest height steady as you turn through.',
    forward: 'Your head moved toward the target before impact, ahead of the ball. Tour players keep the head a few cm behind where it started. Feel the hips move forward while the head stays back.',
    back: 'Your head moved a long way back from where it started. A little is normal; this much usually means the upper body is swaying. Turn around a steadier centre.',
    ok: 'Your head stays where tour players keep it at impact: steady, and level with or behind its starting spot.',
  },
  hipSwayTop: {
    high: 'Your hips slide away from the target in the backswing. Turn the trail hip back and around, rather than sideways.',
    ok: 'Your hips turn rather than sway. Good.',
  },
  pelvisSwayImpact: {
    low: 'Your hips have not moved toward the target by impact. Tour players arrive with the pelvis about 11 to 12 cm ahead of where it started; that is what puts the bottom of the swing in front of the ball. Feel the lead hip bump toward the target as the downswing starts.',
    high: 'Your hips slide a long way toward the target. Some slide is good, but this much can leave the club behind and the face open. Feel the hips turn as well as shift.',
    ok: 'Your hips get toward the target by impact, like a tour player\'s.',
  },
  spineChange: {
    low: 'You bend further forward into impact. Keep your chest height steady as you come down.',
    high: 'You stand up out of your posture before impact (often called early extension). Feel your backside stay back toward the "wall" behind you as you turn through.',
    ok: 'You hold your posture into impact.',
  },
};

/**
 * Returns { strengths, fixes, topThree } where each item is
 * { key, label, text, score }. Fixes are sorted with the biggest gain first.
 */
export function coachingNotes(metrics) {
  const strengths = [];
  const fixes = [];
  for (const m of metrics) {
    const tip = TIPS[m.key]?.[m.status];
    if (!tip || !m.scored) continue; // not measured clearly enough to coach on
    const item = { key: m.key, label: m.label, text: tip, score: m.score, priority: (100 - m.score) * m.weight };
    (m.status === 'ok' ? strengths : fixes).push(item);
  }
  fixes.sort((a, b) => b.priority - a.priority);
  return { strengths, fixes, topThree: fixes.slice(0, 3) };
}
