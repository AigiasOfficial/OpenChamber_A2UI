# A2UI Surfaces

## Ownership

This module owns OpenChamber's lightweight native renderer for the A2UI (Agent-to-User Interface) v0.9/v0.10 wire protocol: JSONL and JSON-array envelope parsing (`protocol.ts`), reactive JSON-Pointer data model binding, OpenChamber's theme-matched React component catalog (`A2uiSurface.tsx`, `A2uiCharts.tsx`, `A2uiQuestionBatch.tsx`), and synthetic reply delivery (`answer.ts`, `replyAnswer.ts`, `ReplyA2uiBlock.tsx`).

The Markdown renderer routes ```` ```a2ui ```` fences through `MarkdownA2uiBlock.tsx`, registered in `markdown/markdownComponents.ts` (shared by the Streamdown renderer and the native transcript engine, which draws `a2ui` fences as islands in `engine/native/markdown/nativeMarkdown.ts`; `MarkdownCode.tsx` treats them as a custom renderer for export); `openchamber_render` tool calls with `a2ui` route through `message/parts/A2uiPageFrame.tsx`. On-demand schema delivery lives on the server in `packages/web/server/lib/openchamber-control/a2ui-schema.ts`.

## Invariants

- Zero external renderer dependencies: uses React, Zod v4, and OpenChamber's own UI primitives and `visualKit.ts` tokens so themes stay consistent and Zod v3 / Lit never enter the bundle.
- Streaming & LLM-slip resilience: while `complete` is false, an incomplete trailing JSONL line is ignored without blanking earlier parsed envelopes; once complete, `protocol.ts` applies deterministic recovery for trailing commas, minor unbalanced trailing delimiters, shorthand single-object surfaces, merged multi-key envelopes (`{ updateComponents, updateDataModel }`), and stray top-level component objects before re-validating strictly with Zod v4, showing diagnostics and reporting `notDrawn` for unrecoverable payloads.
- Client-side reactivity never runs arbitrary code: dynamic values resolve only JSON Pointers, `${path}` templates, and a small allowlisted set of pure functions (`equals`, `notEquals`, `not`, `and`, `or`, `isEmpty`, `nonEmpty`, `count`, `countAnswered`, `gt`/`gte`/`lt`/`lte`, `formatString`).
- Tool-page canvases persist unsent data-model edits and notes in `localStorage`, keyed by runtime, session and call. Committed edits are saved before paint and restored after remount, reload or reopening the same browser/app profile. There is no expiry or capacity eviction. Successful submission or an authoritative saved answer clears that page's draft; failed submission, idle/archived session state and navigation retain it. Draft storage failures are visible and unreadable records are preserved. Drafts do not synchronize between devices or profiles, and clearing browser data removes them.
- Every submission includes `dataModelChanges`, the complete set of form edits relative to the original data model as JSON Pointer paths and values, including inactive tabs, pagination pages, nested answer paths and per-question notes. `context` retains the clicked action or batch's payload. Unchanged prefills in other groups are not automatically confirmed. Page answers carry the changes as structured data, inline replies also serialize them into the model-visible message, and answered surfaces apply them to the original form. Older answers without changes retain the existing context-based restoration.
- Inline reply blocks retain their existing `sessionStorage` drafts and submit once via `opencodeClient.resumeWithSyntheticInput` with an idempotent message ID.
- On-demand schema delivery preserves LLM prompt caches: `openchamber.guidance` carries only a compact static pointer (~144 tokens) instead of the previous ~1,100-token `UI_BLOCKS_GUIDANCE`, and the full or topic-filtered A2UI catalog (`charts` | `forms` | `all`) loads via `openchamber_render` (`action: "render.schema"`) as a normal tool result when needed.

## Decisions

### Why submissions include edits from the entire form

A batch's submit action describes only its own items. Several batches in tabs can share answer paths or use separate nested paths, so that action alone drops edits from other groups. JSON Pointer changes preserve edits from the entire form without guessing component scope or collapsing duplicate local question IDs. Copying the full data model also copies question and option definitions, which can exceed the server's 32,000-character answer limit even for 30 questions; changes carry only edited values. Keeping the action context separate preserves existing consumers and identifies the submitted group without treating untouched defaults as confirmed.

### Why tool-page drafts use persistent browser storage

The React view can unmount when the user changes sessions or the timeline moves a page. Keeping drafts in the view loses edits while the question is still open; `sessionStorage` also loses them when the tab closes. Versioned `localStorage` records preserve edits in the current profile without submitting answers or starting a session. The server still decides whether a page accepts an answer.

### Why a native renderer in `packages/ui` and not `@a2ui/react` + `@a2ui/web_core`

OpenChamber runs on Zod v4 (patched in workspace root) and maintains its own Radix/Base-UI + `visualKit.ts` design language. `@a2ui/react` and `@a2ui/web_core` currently depend on Zod v3, Lit, and `@preact/signals-core`, and require custom catalog overrides for OpenChamber's visual theme and charts anyway. Implementing the A2UI wire protocol directly over OpenChamber's components keeps the bundle small, avoids Zod version conflicts, and unifies charts and batch questionnaires with the app theme.

### Why `QuestionBatch` is a first-class catalog component alongside `List` templates

Generic `List` templates work for arbitrary repeating cards, but 20–50 decision questionnaires need live progress tracking, answered/unanswered filtering, collapsible answered summaries, pagination, per-option expandable details, and bulk-recommended selection without forcing the agent to wire dozens of state nodes. `QuestionBatch` encapsulates those mechanics behind a single compact JSON data array in `updateDataModel`.

### Why Cognitive Maps are not an A2UI chat component

Cognitive Maps live only in the Cognitive Map side panel. The panel forks the current chat into a hidden side session, builds the map there with `openchamber_cogmap`, and keeps laddering loops out of the main chat's context window. "Back to chat" sends one compact Mini-DSL snapshot plus a short legend to the main chat. The `cogmap/` folder holds the shared canvas, the deterministic layered layout (`cogmap/layout.ts`) and the DSL helpers used by that panel.

### Why the first build of a map shows no "new" glow

Each change round marks the nodes and links it added or changed with a gold glow, because a new node can reflow the whole layout and the user would otherwise lose track of what changed. The round that creates a map is different: everything on it is new and the layout is still forming, so marking it carries no information. The start of a side session (`markFreshInitialRound`) and any change that brings a map to rev 1 open an initial round; its agent changes keep standard colours. The next instruction to the agent (laddering, panel prompt) or a user edit on the canvas ends that round, and marks apply from then on. A map the panel first sees mid-way through the start round is treated the same way.

### Why the node limit is enforced on the server

The panel's "Max nodes" field sets a per-side-session limit (`maxNodes`, 3–150, empty for none) through the mode endpoint. The limit reaches the agent three ways: the mode guidance tells it to rank concepts by significance and keep only the most significant ones, the start nudge repeats the number, and `cogmap.mutate` rejects an agent change that would grow a map past the limit, with a message telling it to merge or replace less important nodes in the same call. Guidance alone is not reliable with smaller models, so the store is the source of truth. The limit binds the agent only: user edits on the canvas may exceed it, and a map already over the limit (the user lowered it) may shrink or stay level but not grow. The last value is kept in `localStorage` so new maps start with it.
