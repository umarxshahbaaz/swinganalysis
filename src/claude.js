// Optional: asks Claude for coaching notes using the measured metrics and
// the four key frames. Runs from the browser with the user's own API key,
// which main.js keeps only in this browser's localStorage.
import Anthropic from '@anthropic-ai/sdk';

const MODEL = 'claude-opus-5-5';

const SYSTEM = `You are an experienced, encouraging golf coach reviewing one swing.
You get swing metrics measured by pose tracking from a single phone video, plus
images of four key positions (address, top, impact, finish) with the tracked
skeleton drawn on. The swing is judged on at most five features chosen because
one 2D camera can measure them reliably and they separate good ball strikers
from poor ones. They are still estimates. Rotation is deliberately not measured;
judge it only from the images if at all, and say it is a visual read. Use the images to confirm
or question the numbers, and say so when they disagree. You also get the club,
the shot result (from the golfer and/or ball tracking) and a comparison with
reference ball flight for that club. The shot result matters most: when the
swing numbers look good but the shot was poor, focus on what happened at
impact (the "strike" measures) to explain the gap.

Write in plain language for an amateur golfer. Use Markdown with these sections:
## Swing summary (2-3 sentences)
## What you do well (2-3 bullets)
## Coaching notes (one short paragraph per issue you can see, referring to the key frame)
## Top three things to fix first (numbered, each with one simple drill)
Keep it under 450 words. Do not invent measurements that were not given.`;

/**
 * analysis: result of analyzeSwing; keyFrames: [{ name, dataUrl }] (JPEG).
 * Returns the Markdown text of Claude's notes.
 */
export async function askClaude({ apiKey, analysis, keyFrames }) {
  const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true });

  const metrics = analysis.metrics.map((m) => ({
    metric: m.label,
    value: m.display ?? `${m.value.toFixed(m.unit === ': 1' ? 2 : 1)}${m.unit === ': 1' ? ' : 1' : ' ' + m.unit}`,
    ...(m.detail ? { detail: m.detail } : {}),
    ...(m.strike ? { group: 'strike (body at impact)' } : {}),
    target: m.target ?? `${m.range[0]} to ${m.range[1]} ${m.unit === ': 1' ? '' : m.unit}`.trim(),
    status: m.scored ? m.status : `not scored: ${m.unscoredReason}`,
    targetBasis: m.basis,
  }));

  const content = [];
  for (const f of keyFrames) {
    content.push({ type: 'text', text: `Key frame: ${f.name}` });
    content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: f.dataUrl.split(',')[1] } });
  }
  content.push({
    type: 'text',
    text: [
      `Golfer: ${analysis.options.handed}-handed. Camera view: ${analysis.options.view}. Clip speed: ${analysis.options.slowMotion === 1 ? 'real time' : `${analysis.options.slowMotion}x slow motion (times already converted to real seconds)`}.`,
      `Club: ${analysis.shot?.ref.club.label ?? 'not given'}. Shot compared with: ${analysis.shot?.ref.level.label ?? 'n/a'}.`,
      `Scores from the analyzer: swing ${analysis.score ?? 'n/a'}/100, shot ${analysis.shot?.score ?? 'n/a'}/100, overall ${analysis.overall ?? analysis.score}/100.`,
      `Shot: ${JSON.stringify(analysis.shot ? { strike: analysis.shot.contact ?? 'unknown', strikeFrom: analysis.shot.contactSource, carryYards: analysis.shot.carry ? Math.round(analysis.shot.carry) : null, carryFrom: analysis.shot.carrySource, referenceCarryYards: Math.round(analysis.shot.ref.carry), launchDeg: analysis.shot.launch ?? null, ballSpeedMph: analysis.shot.ballSpeed ? Math.round(analysis.shot.ballSpeed) : null, referenceLaunchDeg: analysis.shot.ref.launch } : null)}`,
      analysis.mismatch ? `Swing vs shot: ${analysis.mismatch.text} ${analysis.mismatch.causes.map((c) => c.label).join(', ')}` : '',
      `Metrics:\n${JSON.stringify(metrics, null, 2)}`,
      'Please give me your coaching notes.',
    ].join('\n\n'),
  });

  const response = await client.beta.messages.create({
    model: MODEL,
    max_tokens: 16000,
    system: SYSTEM,
    output_config: { effort: 'medium' },
    // If a safety classifier declines, let the API retry on a suitable model.
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    messages: [{ role: 'user', content }],
  });

  if (response.stop_reason === 'refusal') {
    throw new Error('Claude declined to review this swing. The built-in notes above still apply.');
  }
  return response.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
}
