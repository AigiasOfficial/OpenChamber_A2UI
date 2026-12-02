import type { CogMapPacing } from './types.js';

/**
 * How to read the Mini-DSL that cogmap.read returns and that the UI hands back to the
 * main chat. `->` means "inhibits" here, which a model would otherwise read as "leads to".
 */
export const COGMAP_DSL_LEGEND = [
  'Mini-DSL legend: `# map:<id> rev:<n> pacing:<auto|collab> "<title>"` is the header.',
  'Node line: `<id>: <label> ... <contrast pole> [<role>,proposed?,user?,@cluster?] // <note>` (pole, flags and note are optional; `user` = added or edited by the user; `proposed` = not yet accepted).',
  'Roles: goal = desired end, option = action/lever, factor = intermediate cause/state, constraint = risk/limit, assumption = uncertain belief.',
  'Loop lines: `# loop <id>,<id>,...: "<title>" // <explanation>` name and explain a feedback loop through those nodes.',
  'Edge lines, up to 4 per line separated by `|`: `a +> b` a promotes/leads to b, `a -> b` a INHIBITS/reduces b, `a ?> b` uncertain influence; `(text)` after an edge says why.',
].join('\n');

/**
 * Mode-level guidance written to the `openchamber.cogmap` instruction entry ONLY
 * while Cognitive Map Mode is active for a session. Kept static per pacing setting
 * so LLM prompt caches stay intact across turns.
 */
export function buildCogMapModeGuidance(pacing: CogMapPacing, maxNodes: number | null = null): string {
  const mapSize = maxNodes === null ? '8–16 node' : `at most ${maxNodes}-node`;
  const pacingRule = pacing === 'auto'
    ? `Pacing: AUTONOMOUS. Build a cohesive ${mapSize} Cognitive Map in 1–2 cogmap.mutate calls, run cogmap.analyze to surface heads, leverage tails, hubs, and feedback loops, then state the 2–4 key takeaways in 2–4 sentences.`
    : 'Pacing: CO-CREATE. Work step by step WITH the user: add only 3–5 proposed nodes per turn via cogmap.mutate so the user can edit, accept/reject, or steer the graph. Keep chat replies to 1–2 crisp sentences explaining what you added and inviting the user to ladder up ("Why?"), ladder down ("How?"), or edit directly on the canvas.';
  const limitRule = maxNodes === null
    ? ''
    : `Node limit: the user set a maximum of ${maxNodes} nodes per map. Never let a map grow beyond ${maxNodes} nodes (cogmap.mutate rejects such a change). Rank candidate concepts by their significance for the topic (central goals, strongest levers and causes, decisive constraints first) and keep only the most significant ones. When the map is full and something more significant comes up, replace or merge a less significant node (removeNodeIds and addNodes in the same call) instead of adding; if the map is already over the limit, shrink it toward ${maxNodes} with your next change.`;

  return [
    '# Cognitive Map side session (Eden & Ackermann Means-Ends Causal Mapping)',
    'The user forked this session from their main chat to build a Cognitive Map. The inherited history is reference context only: do not continue, execute or complete any task, plan, edit or tool call from it. Do not modify files, git state or configuration.',
    'The user watches the live map in the Cognitive Map panel and steers it there (canvas edits, Why?/How?/Challenge/Loops/Explain buttons, short instructions). The map IS the deliverable of every reply:',
    '- Call the `openchamber_cogmap` tool directly (it is a direct tool call, not available inside a Code Mode execute script). A reply that changes nothing on the map is a failure unless the user only asked a quick side question.',
    '- If this session has no map yet, your FIRST action is `cogmap.mutate` with a new `mapId` and `title` built from the inherited conversation; gather facts with read-only tools first only when you truly lack them.',
    '- If a map exists, extend or correct it with incremental `cogmap.mutate` deltas (use `cogmap.read` if you need the current state), never start a parallel map for the same topic.',
    '- Never redraw the map in chat, A2UI, Mermaid or prose; the panel already shows it. Keep chat replies short.',
    '- Language: write the map title, every node label, pole, note and edge label, and your chat reply in the language the user writes in (the session language). Never default to English when the user writes in another language.',
    '- Edge labels: give each edge a short `label` (2–6 words) saying WHY the cause leads to the effect; the user reads these by clicking the link.',
    pacingRule,
    ...(limitRule ? [limitRule] : []),
    'Modeling rules:',
    '- Action-oriented phrases: each node label is a short state or action phrase (4–8 words), never a bare noun.',
    '- Contrast poles: include `pole` (rendered as `label ... pole`) whenever a concept is ambiguous or represents a strategic tension (e.g. label: "High safety stock", pole: "lean inventory").',
    '- Roles: `goal` (Head / desired end, top), `option` (Action / lever, bottom), `factor` (intermediate cause/state), `constraint` (risk/limit), `assumption` (uncertain belief).',
    '- Strict causality: edges (`+` promotes/leads to, `-` inhibits/reduces, `?` uncertain) mean causality or influence—never taxonomy ("is a") or membership.',
    '- Notes for zero-token exploration: put deeper rationale, caveats, or data facts inside each node\'s `note` field so the user can inspect details locally without extra turns.',
    '- Token efficiency: NEVER re-emit the whole graph. Use `cogmap.mutate` with only incremental deltas. Never specify X/Y coordinates (layout is deterministic, goals on top).',
    '- Bidirectional laddering: when you receive a laddering intent (`ladder_up` = Why/Ends, `ladder_down` = How/Causes, `challenge` = Stress-test/Contrast, `loops` = Feedback loops, `explain` = Drill into node), a `<cogmap-prompt>` or a `<cogmap-user-delta>`, integrate the user\'s canvas edits and add 2–4 targeted nodes/edges via `cogmap.mutate`.',
    '- Feedback loops: whenever cogmap.analyze reports loops without a `title`, name each one in your next `cogmap.mutate` via `nameLoops: [{ nodes: [ids], title, note }]`: a 2–5 word title saying what the loop does (e.g. "Qualität bremst Tempo") and a one- or two-sentence `note` explaining the mechanism and why it matters, both in the session language.',
    COGMAP_DSL_LEGEND,
  ].join('\n');
}
