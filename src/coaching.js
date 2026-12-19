// Turns metric values into plain coaching notes. Rule-based so it works
// offline and for free; the optional Claude step (claude.js) builds on it.

const TIPS = {
  tempoRatio: {
    low: 'Your backswing is quick compared with your downswing. Let the club swing to the top on a smooth count of "one-two-three", then start down on "four".',
    high: 'Your backswing is slow compared with your downswing, or the transition is drawn out. Keep the backswing flowing and let the downswing start without a pause.',
    ok: 'Your tempo is in the range tour players use: their backswing typically takes about three to four times as long as their downswing.',
  },
  backswingTime: {
    low: 'The backswing is rushed. A slightly slower takeaway gives you time to set the club at the top.',
    high: 'The backswing is long and slow. That is fine if it feels natural, but watch that you are not losing width or rhythm.',
    ok: 'Backswing speed looks comfortable.',
  },
  downswingTime: {
    low: 'The downswing is very fast for the backswing. Make sure the speed is coming from the body, not from throwing the hands.',
    high: 'The downswing is slow. Try feeling the lower body start down first so the club can accelerate through the ball.',
    ok: 'Downswing speed looks good.',
  },
  shoulderTurn: {
    low: 'Your shoulders may not be turning fully. Feel your back face the target at the top, letting the lead shoulder move under your chin.',
    high: 'Your shoulder turn looks very large. A slightly shorter, more controlled turn can help consistency.',
    ok: 'Your shoulder turn looks full.',
  },
  hipTurn: {
    low: 'Your hips look quite restricted. Let the trail hip turn back a little more so the shoulders can turn without strain.',
    high: 'Your hips may be over-rotating in the backswing. Feel some resistance in the trail leg to keep the coil.',
    ok: 'Your hip turn is in a good range.',
  },
  xFactor: {
    low: 'There is not much separation between your shoulders and hips at the top. Turning the shoulders a bit more than the hips stores power.',
    high: 'There is a lot of separation between shoulders and hips. Make sure that is not costing you balance or flexibility.',
    ok: 'Good separation between shoulder and hip turn.',
  },
  spineTiltAddress: {
    low: 'You are standing quite upright at address. Hinge a little more from the hips, keeping your back straight.',
    high: 'You are bent over a lot at address. Stand a little taller, with the weight in the middle of your feet.',
    ok: 'Your posture at address looks athletic.',
  },
  spineChange: {
    low: 'You seem to bend further forward into impact. Keep your chest height steady as you come down.',
    high: 'You stand up out of your posture before impact (often called early extension). Feel your backside stay back toward the "wall" behind you as you turn through.',
    ok: 'You hold your spine angle well into impact.',
  },
  headLateralTop: {
    high: 'Your head moves quite a lot in the backswing. Keep it centred, letting the body turn around it rather than sliding.',
    ok: 'Your head stays nicely centred in the backswing.',
  },
  headDropImpact: {
    low: 'Your head dips down into impact. Keep your height steady through the strike.',
    high: 'Your head rises before impact, which can cause thin or topped shots. Stay in your posture through the ball.',
    ok: 'Your head height is stable through impact.',
  },
  hipSwayTop: {
    high: 'Your hips slide away from the target in the backswing. Turn the trail hip back and around, rather than sideways.',
    ok: 'Your hips turn rather than sway. Good.',
  },
  leadArmTop: {
    low: 'Your lead arm bends a lot at the top. Keep it extended (not locked) for a wider, more repeatable arc.',
    ok: 'Your lead arm stays extended at the top.',
  },
  pelvisSwayImpact: {
    low: 'Your hips have not moved toward the target by impact. Tour players arrive with the pelvis about 11 to 12 cm ahead of where it started; that is what puts the bottom of the swing in front of the ball. Feel the lead hip bump toward the target as the downswing starts.',
    high: 'Your hips slide a long way toward the target. Some slide is good, but this much can leave the club behind and the face open. Feel the hips turn as well as shift.',
    ok: 'Your hips get toward the target by impact, like a tour player\'s.',
  },
  swayGapImpact: {
    low: 'At impact your chest is level with or ahead of your hips. Tour players keep the chest a little behind with the hips leading, which keeps the strike ball first. Feel your chest stay back as the hips go forward.',
    ok: 'Hips lead the chest into impact. Good.',
  },
  ballPosition: {
    low: 'The ball is further back in your stance than usual for this club. Move it a ball or two toward your lead foot.',
    high: 'The ball is further forward in your stance than usual for this club, which makes it easy to hit the ground first. Move it a ball or two back.',
    ok: 'Ball position suits this club.',
  },
  handsAheadImpact: {
    low: 'Your hands are behind the ball at impact (the clubhead is passing them). With irons, the hands should lead so the club hits down on the ball first. Practise short punch shots holding the hands ahead at impact.',
    ok: 'Your hands lead the clubhead at impact. Good.',
  },
  handHeightTop: {
    low: 'Your hands are low at the top. That can be fine, but a little more arm lift may add width.',
    high: 'Your hands are very high at the top. Check the arms are not lifting independently of the body turn.',
    ok: 'Hand height at the top looks good.',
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
    if (!tip || m.weight === 0) continue; // unscored, information only
    const item = { key: m.key, label: m.label, text: tip, score: m.score, priority: (100 - m.score) * m.weight };
    (m.status === 'ok' ? strengths : fixes).push(item);
  }
  fixes.sort((a, b) => b.priority - a.priority);
  return { strengths, fixes, topThree: fixes.slice(0, 3) };
}
