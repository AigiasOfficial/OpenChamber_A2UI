import { create } from 'zustand';
import { opencodeClient } from '@/lib/opencode/client';
import { ascendingId } from '@/lib/opencode/ids';
import { runtimeFetch } from '@/lib/runtime-fetch';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { COGMAP_DSL_LEGEND, formatCogMapDeltaDsl, serializeCogMapDsl } from '@/components/chat/a2ui/cogmap/graph';
import type {
  CogMapAuthor,
  CogMapLadderingIntent,
  CogMapMutationPayload,
  CogMapNode,
  CogMapPacing,
  CogMapSessionState,
  CognitiveMap,
} from '@/components/chat/a2ui/cogmap/types';

export interface CogMapUpdatedPayload {
  sessionId: string;
  directory: string | null;
  map: CognitiveMap;
  author: CogMapAuthor;
  modeActive: boolean;
  pacing: CogMapPacing;
}

export interface CogMapModePayload {
  sessionId: string;
  directory: string | null;
  active: boolean;
  pacing: CogMapPacing;
  maxNodes?: number | null;
}

interface CogMapStoreState {
  sessions: Record<string, CogMapSessionState>;
  loadingBySession: Record<string, boolean>;
  // Snapshot of each map at the last point the agent saw it, used to compute minimal user deltas.
  lastSyncedByKey: Record<string, CognitiveMap>;
  selectedMapIdBySession: Record<string, string | null>;
  // Main chat id -> true while its Cognitive Map side session is being forked.
  startingByParent: Record<string, boolean>;
  // Pacing chosen in the panel before a side session exists.
  startPacing: CogMapPacing;
  startMaxNodes: number | null;
  // "New" marks per map, the last revision they were computed for, and whether the next
  // change starts a new round (after a user edit or an instruction to the agent).
  freshByKey: Record<string, CogMapFreshMarks>;
  freshRevByKey: Record<string, number>;
  freshResetByKey: Record<string, boolean>;
  freshInitialByKey: Record<string, boolean>;

  setStarting: (parentSessionId: string, starting: boolean) => void;
  setStartPacing: (pacing: CogMapPacing) => void;
  setStartMaxNodes: (maxNodes: number | null) => void;
  markFreshRoundStart: (sessionId: string) => void;
  markFreshInitialRound: (sessionId: string) => void;
  acknowledgeFreshNode: (sessionId: string, mapId: string, nodeId: string) => void;
  acknowledgeFreshEdge: (sessionId: string, mapId: string, edgeId: string) => void;
  setSelectedMapId: (sessionId: string, mapId: string | null) => void;

  fetchSessionMaps: (sessionId: string) => Promise<CogMapSessionState | null>;
  mutateMap: (sessionId: string, payload: CogMapMutationPayload, directory?: string | null) => Promise<CognitiveMap | null>;
  setSessionMode: (
    sessionId: string,
    options: {
      active?: boolean;
      pacing?: CogMapPacing;
      activeMapId?: string | null;
      maxNodes?: number | null;
      directory?: string | null;
    },
  ) => Promise<CogMapSessionState | null>;
  deleteMap: (sessionId: string, mapId: string) => Promise<void>;

  applyServerUpdate: (event: CogMapUpdatedPayload) => void;
  applyModeEvent: (event: CogMapModePayload) => void;
  consumeUserDelta: (sessionId: string, mapId: string) => string;
  consumeSessionUserDeltas: (sessionId: string) => string;
}

const syncKey = (sessionId: string, mapId: string) => `${sessionId}\u0000${mapId}`;
export const cogMapFreshKey = syncKey;

/** Nodes and edges added or changed by the latest change round, shown with a gold glow until clicked. */
export interface CogMapFreshMarks {
  nodes: string[];
  edges: string[];
}

const EMPTY_FRESH: CogMapFreshMarks = { nodes: [], edges: [] };

export const COGMAP_MIN_NODE_LIMIT = 3;
export const COGMAP_MAX_NODE_LIMIT = 150;
const START_MAX_NODES_STORAGE_KEY = 'openchamber.cogmap.maxNodes';

export function normalizeCogMapMaxNodes(input: number | string | null | undefined): number | null {
  const value = Number(input ?? 0);
  if (!Number.isFinite(value) || value <= 0) return null;
  return Math.min(COGMAP_MAX_NODE_LIMIT, Math.max(COGMAP_MIN_NODE_LIMIT, Math.round(value)));
}

function readStoredStartMaxNodes(): number | null {
  try {
    return normalizeCogMapMaxNodes(window.localStorage.getItem(START_MAX_NODES_STORAGE_KEY));
  } catch {
    return null;
  }
}

function storeStartMaxNodes(maxNodes: number | null): void {
  try {
    if (maxNodes === null) window.localStorage.removeItem(START_MAX_NODES_STORAGE_KEY);
    else window.localStorage.setItem(START_MAX_NODES_STORAGE_KEY, String(maxNodes));
  } catch {
    return;
  }
}

function diffFresh(prev: CognitiveMap | undefined, next: CognitiveMap): CogMapFreshMarks {
  if (!prev) {
    // A brand-new map is new as a whole; a map we simply had not loaded yet is not.
    return next.rev === 1
      ? { nodes: next.nodes.map((node) => node.id), edges: next.edges.map((edge) => edge.id) }
      : EMPTY_FRESH;
  }
  const prevNodes = new Map(prev.nodes.map((node) => [node.id, node]));
  const prevEdges = new Map(prev.edges.map((edge) => [edge.id, edge]));
  const nodes = next.nodes.filter((node) => {
    const before = prevNodes.get(node.id);
    return !before || before.label !== node.label || before.pole !== node.pole || before.role !== node.role || before.note !== node.note;
  }).map((node) => node.id);
  const edges = next.edges.filter((edge) => {
    const before = prevEdges.get(edge.id);
    return !before || before.from !== edge.from || before.to !== edge.to || before.sign !== edge.sign || before.label !== edge.label;
  }).map((edge) => edge.id);
  return { nodes, edges };
}

const cloneMap = (map: CognitiveMap): CognitiveMap => ({
  ...map,
  nodes: map.nodes.map((node) => ({ ...node })),
  edges: map.edges.map((edge) => ({ ...edge })),
});

/**
 * Folds one map revision into the "new" marks. A user edit, or the first agent change after
 * a user edit or instruction, starts a new round (marks replaced); further agent changes in
 * the same round add to the marks.
 */
function foldFresh(
  state: CogMapStoreState,
  sessionId: string,
  prev: CognitiveMap | undefined,
  next: CognitiveMap,
  author: CogMapAuthor,
): Partial<CogMapStoreState> {
  const key = syncKey(sessionId, next.id);
  if ((state.freshRevByKey[key] ?? 0) >= next.rev) return {};
  const wildcard = syncKey(sessionId, '*');
  const reset = author === 'user' || state.freshResetByKey[key] !== false || state.freshResetByKey[wildcard] === true;
  const created = !prev && next.rev === 1;
  const initial = created || (author !== 'user' && (reset
    ? state.freshInitialByKey[wildcard] === true
    : state.freshInitialByKey[key] === true));
  const diff = initial ? EMPTY_FRESH : diffFresh(prev, next);
  const current = reset || initial ? EMPTY_FRESH : (state.freshByKey[key] ?? EMPTY_FRESH);
  const liveNodes = new Set(next.nodes.map((node) => node.id));
  const liveEdges = new Set(next.edges.map((edge) => edge.id));
  const marks: CogMapFreshMarks = {
    nodes: [...new Set([...current.nodes, ...diff.nodes])].filter((id) => liveNodes.has(id)),
    edges: [...new Set([...current.edges, ...diff.edges])].filter((id) => liveEdges.has(id)),
  };
  const resetFlags = { ...state.freshResetByKey, [key]: author === 'user' };
  const initialFlags = { ...state.freshInitialByKey, [key]: initial && author !== 'user' };
  if (author !== 'user') {
    delete resetFlags[wildcard];
    delete initialFlags[wildcard];
  }
  return {
    freshByKey: { ...state.freshByKey, [key]: marks },
    freshRevByKey: { ...state.freshRevByKey, [key]: next.rev },
    freshResetByKey: resetFlags,
    freshInitialByKey: initialFlags,
  };
}

export const useCogMapStore = create<CogMapStoreState>((set, get) => ({
  sessions: {},
  loadingBySession: {},
  lastSyncedByKey: {},
  selectedMapIdBySession: {},
  startingByParent: {},
  startPacing: 'collab',
  startMaxNodes: readStoredStartMaxNodes(),
  freshByKey: {},
  freshRevByKey: {},
  freshResetByKey: {},
  freshInitialByKey: {},

  setStarting: (parentSessionId, starting) =>
    set((state) => {
      const next = { ...state.startingByParent };
      if (starting) next[parentSessionId] = true;
      else delete next[parentSessionId];
      return { startingByParent: next };
    }),

  setStartPacing: (pacing) => set({ startPacing: pacing }),

  setStartMaxNodes: (maxNodes) => {
    const next = normalizeCogMapMaxNodes(maxNodes);
    storeStartMaxNodes(next);
    set({ startMaxNodes: next });
  },

  markFreshRoundStart: (sessionId) =>
    set((state) => {
      const maps = state.sessions[sessionId]?.maps ?? {};
      const next = { ...state.freshResetByKey };
      const initial = { ...state.freshInitialByKey };
      for (const mapId of Object.keys(maps)) {
        next[syncKey(sessionId, mapId)] = true;
        delete initial[syncKey(sessionId, mapId)];
      }
      next[syncKey(sessionId, '*')] = true;
      delete initial[syncKey(sessionId, '*')];
      return { freshResetByKey: next, freshInitialByKey: initial };
    }),

  markFreshInitialRound: (sessionId) =>
    set((state) => {
      const maps = state.sessions[sessionId]?.maps ?? {};
      const next = { ...state.freshResetByKey };
      const initial = { ...state.freshInitialByKey };
      for (const mapId of Object.keys(maps)) {
        next[syncKey(sessionId, mapId)] = true;
        initial[syncKey(sessionId, mapId)] = true;
      }
      next[syncKey(sessionId, '*')] = true;
      initial[syncKey(sessionId, '*')] = true;
      return { freshResetByKey: next, freshInitialByKey: initial };
    }),

  acknowledgeFreshNode: (sessionId, mapId, nodeId) =>
    set((state) => {
      const key = syncKey(sessionId, mapId);
      const marks = state.freshByKey[key];
      if (!marks) return state;
      const map = state.sessions[sessionId]?.maps[mapId];
      const incident = new Set((map?.edges ?? []).filter((edge) => edge.from === nodeId || edge.to === nodeId).map((edge) => edge.id));
      if (!marks.nodes.includes(nodeId) && !marks.edges.some((id) => incident.has(id))) return state;
      return {
        freshByKey: {
          ...state.freshByKey,
          [key]: { nodes: marks.nodes.filter((id) => id !== nodeId), edges: marks.edges.filter((id) => !incident.has(id)) },
        },
      };
    }),

  acknowledgeFreshEdge: (sessionId, mapId, edgeId) =>
    set((state) => {
      const key = syncKey(sessionId, mapId);
      const marks = state.freshByKey[key];
      if (!marks?.edges.includes(edgeId)) return state;
      return { freshByKey: { ...state.freshByKey, [key]: { ...marks, edges: marks.edges.filter((id) => id !== edgeId) } } };
    }),

  setSelectedMapId: (sessionId, mapId) =>
    set((state) => ({
      selectedMapIdBySession: { ...state.selectedMapIdBySession, [sessionId]: mapId },
    })),

  fetchSessionMaps: async (sessionId) => {
    const cleanId = sessionId.trim();
    if (!cleanId) return null;
    set((state) => ({ loadingBySession: { ...state.loadingBySession, [cleanId]: true } }));
    try {
      const response = await runtimeFetch(`/api/openchamber/cogmap/${encodeURIComponent(cleanId)}`, {
        credentials: 'include',
      });
      if (!response.ok) return null;
      const data = (await response.json()) as CogMapSessionState;
      set((state) => {
        const nextSynced = { ...state.lastSyncedByKey };
        for (const map of Object.values(data.maps ?? {})) {
          const key = syncKey(cleanId, map.id);
          if (!nextSynced[key]) {
            nextSynced[key] = cloneMap(map);
          }
        }
        return {
          sessions: { ...state.sessions, [cleanId]: data },
          lastSyncedByKey: nextSynced,
          loadingBySession: { ...state.loadingBySession, [cleanId]: false },
        };
      });
      return data;
    } catch {
      set((state) => ({ loadingBySession: { ...state.loadingBySession, [cleanId]: false } }));
      return null;
    }
  },

  mutateMap: async (sessionId, payload, directory) => {
    const cleanId = sessionId.trim();
    if (!cleanId) return null;
    try {
      const response = await runtimeFetch(`/api/openchamber/cogmap/${encodeURIComponent(cleanId)}/mutate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ ...payload, ...(directory ? { directory } : {}) }),
      });
      if (!response.ok) return null;
      const result = (await response.json()) as { map: CognitiveMap; state: CogMapSessionState };
      if (result?.state && result?.map) {
        set((state) => ({
          ...foldFresh(state, cleanId, state.sessions[cleanId]?.maps[result.map.id], result.map, 'user'),
          sessions: { ...state.sessions, [cleanId]: result.state },
          selectedMapIdBySession: { ...state.selectedMapIdBySession, [cleanId]: result.map.id },
        }));
        return result.map;
      }
      return null;
    } catch {
      return null;
    }
  },

  setSessionMode: async (sessionId, options) => {
    const cleanId = sessionId.trim();
    if (!cleanId) return null;
    try {
      const response = await runtimeFetch(`/api/openchamber/cogmap/${encodeURIComponent(cleanId)}/mode`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(options),
      });
      if (!response.ok) return null;
      const next = (await response.json()) as CogMapSessionState;
      set((state) => ({
        sessions: { ...state.sessions, [cleanId]: next },
      }));
      return next;
    } catch {
      return null;
    }
  },

  deleteMap: async (sessionId, mapId) => {
    const cleanId = sessionId.trim();
    if (!cleanId || !mapId) return;
    try {
      const response = await runtimeFetch(
        `/api/openchamber/cogmap/${encodeURIComponent(cleanId)}/${encodeURIComponent(mapId)}`,
        { method: 'DELETE', credentials: 'include' },
      );
      if (!response.ok) return;
      const next = (await response.json()) as CogMapSessionState;
      set((state) => {
        const nextSynced = { ...state.lastSyncedByKey };
        delete nextSynced[syncKey(cleanId, mapId)];
        return {
          sessions: { ...state.sessions, [cleanId]: next },
          lastSyncedByKey: nextSynced,
        };
      });
    } catch {
      // Ignore network errors cleanly.
    }
  },

  applyServerUpdate: (event) => {
    set((state) => {
      const existing = state.sessions[event.sessionId] ?? {
        sessionId: event.sessionId,
        modeActive: event.modeActive,
        pacing: event.pacing,
        activeMapId: event.map.id,
        maps: {},
      };
      const nextSession: CogMapSessionState = {
        ...existing,
        modeActive: event.modeActive,
        pacing: event.pacing,
        activeMapId: event.map.id,
        maps: {
          ...existing.maps,
          [event.map.id]: event.map,
        },
      };
      const nextSynced = { ...state.lastSyncedByKey };
      // When the agent writes, this revision becomes the new synced baseline.
      if (event.author === 'agent') {
        nextSynced[syncKey(event.sessionId, event.map.id)] = cloneMap(event.map);
      }
      return {
        ...foldFresh(state, event.sessionId, existing.maps[event.map.id], event.map, event.author),
        sessions: { ...state.sessions, [event.sessionId]: nextSession },
        lastSyncedByKey: nextSynced,
      };
    });
  },

  applyModeEvent: (event) => {
    set((state) => {
      const existing = state.sessions[event.sessionId] ?? {
        sessionId: event.sessionId,
        modeActive: event.active,
        pacing: event.pacing,
        activeMapId: null,
        maps: {},
      };
      return {
        sessions: {
          ...state.sessions,
          [event.sessionId]: {
            ...existing,
            modeActive: event.active,
            pacing: event.pacing,
            maxNodes: event.maxNodes === undefined ? existing.maxNodes : event.maxNodes,
          },
        },
      };
    });
  },

  consumeUserDelta: (sessionId, mapId) => {
    const state = get();
    const map = state.sessions[sessionId]?.maps[mapId];
    if (!map) return '';
    const key = syncKey(sessionId, mapId);
    const baseline = state.lastSyncedByKey[key] ?? null;
    if (baseline && baseline.rev === map.rev) return '';
    const delta = formatCogMapDeltaDsl(baseline, map);
    set((prev) => ({
      lastSyncedByKey: { ...prev.lastSyncedByKey, [key]: cloneMap(map) },
    }));
    return delta;
  },

  consumeSessionUserDeltas: (sessionId) => {
    const session = get().sessions[sessionId];
    if (!session) return '';
    const deltas: string[] = [];
    for (const mapId of Object.keys(session.maps)) {
      const delta = get().consumeUserDelta(sessionId, mapId);
      if (delta) deltas.push(delta);
    }
    return deltas.join('\n');
  },
}));

const INTENT_INSTRUCTIONS: Record<CogMapLadderingIntent, string> = {
  ladder_up: 'Ladder UP (Why / Wozu?): add 2–3 higher-level goals/consequences that this node leads to or inhibits via cogmap.mutate.',
  ladder_down: 'Ladder DOWN (How / Root Cause?): add 2–3 concrete actions, levers, or root causes driving this node via cogmap.mutate.',
  challenge: 'Challenge / Stress-test: refine contrast poles, surface hidden constraints or counter-assumptions connected to this node via cogmap.mutate.',
  loops: 'Explore Feedback Loops: identify any reinforcing or balancing causal loops involving this node and add missing feedback edges/nodes via cogmap.mutate.',
  explain: 'Drill down: enrich this node\'s `note` (or add 1–2 clarifying factors) so the user can understand the mechanism concisely.',
};

/**
 * Asks the side session's agent to build the first map right away from the forked
 * conversation. The mode guidance (written server-side before this runs) carries the
 * modeling rules, so this stays a tiny one-shot nudge.
 */
export async function dispatchCogMapStart(params: {
  sessionId: string;
  directory: string;
  pacing: CogMapPacing;
  maxNodes?: number | null;
}): Promise<void> {
  const { sessionId, directory, pacing } = params;
  const maxNodes = normalizeCogMapMaxNodes(params.maxNodes);
  const text = [
    `<cogmap-start pacing="${pacing}"${maxNodes !== null ? ` maxNodes="${maxNodes}"` : ''}>`,
    'The user opened a Cognitive Map side session on the conversation above. Build the cognitive map for it now with openchamber_cogmap (cogmap.mutate), then cogmap.analyze.',
    pacing === 'auto'
      ? 'Map the whole scenario discussed so far in one go.'
      : 'Start with the 3–5 most important concepts so the user can steer.',
    ...(maxNodes !== null
      ? [`Use at most ${maxNodes} nodes: keep the concepts most significant for the topic and leave out the rest.`]
      : []),
    'Use the language of this conversation for the map and your reply.',
    '</cogmap-start>',
  ].join('\n');
  useCogMapStore.getState().markFreshInitialRound(sessionId);
  await opencodeClient.resumeWithSyntheticInput({
    runtimeKey: getRuntimeKey(),
    id: ascendingId('msg'),
    sessionId,
    directory,
    text,
    metadata: {
      openchamberCogMapIntent: { intent: 'start', pacing },
    },
  });
}

/**
 * Dispatches a minimal-token bidirectional laddering intent (plus any unsynced
 * user canvas edits as a tiny delta) to the active session.
 */
export async function dispatchCogMapLaddering(params: {
  sessionId: string;
  directory: string;
  mapId: string;
  node: CogMapNode;
  intent: CogMapLadderingIntent;
}): Promise<void> {
  const { sessionId, directory, mapId, node, intent } = params;
  const userDelta = useCogMapStore.getState().consumeUserDelta(sessionId, mapId);
  const lines = [
    `<cogmap-intent mapId="${mapId}" intent="${intent}" nodeId="${node.id}">`,
    `Target node ${node.id}: "${node.label}"${node.pole ? ` ... "${node.pole}"` : ''} [${node.role}]`,
    INTENT_INSTRUCTIONS[intent],
    'Use the language of this conversation for new nodes and your reply.',
    '</cogmap-intent>',
  ];
  if (userDelta) lines.unshift(userDelta);

  useCogMapStore.getState().markFreshRoundStart(sessionId);
  await opencodeClient.resumeWithSyntheticInput({
    runtimeKey: getRuntimeKey(),
    id: ascendingId('msg'),
    sessionId,
    directory,
    text: lines.join('\n'),
    metadata: {
      openchamberCogMapIntent: { mapId, intent, nodeId: node.id },
    },
  });
}

/**
 * Sends a free-form instruction typed in the Cognitive Map panel to the side session,
 * together with any canvas edits the agent has not seen yet.
 */
export async function dispatchCogMapPrompt(params: {
  sessionId: string;
  directory: string;
  mapId: string | null;
  text: string;
}): Promise<void> {
  const { sessionId, directory, mapId, text } = params;
  const userDelta = mapId ? useCogMapStore.getState().consumeUserDelta(sessionId, mapId) : '';
  const lines = [
    `<cogmap-prompt${mapId ? ` mapId="${mapId}"` : ''}>`,
    text.trim(),
    'Apply this to the map with openchamber_cogmap (cogmap.mutate) and reply in 1–2 sentences.',
    '</cogmap-prompt>',
  ];
  if (userDelta) lines.unshift(userDelta);
  useCogMapStore.getState().markFreshRoundStart(sessionId);
  await opencodeClient.resumeWithSyntheticInput({
    runtimeKey: getRuntimeKey(),
    id: ascendingId('msg'),
    sessionId,
    directory,
    text: lines.join('\n'),
    metadata: {
      openchamberCogMapIntent: { intent: 'prompt', ...(mapId ? { mapId } : {}) },
    },
  });
}

/**
 * Builds the message that returns a finished map to the main chat: the full Mini-DSL
 * with notes, the legend needed to read it, and a short instruction on how to use it.
 */
export function buildCogMapHandoffText(map: CognitiveMap): string {
  return [
    `<cogmap-handoff mapId="${map.id}" rev="${map.rev}">`,
    'The user worked out the Cognitive Map below with an assistant in a separate side session forked from this chat. It is their current understanding of the problem: where it conflicts with earlier assumptions in this chat, the map wins.',
    'Use it as structured context for the rest of this session (goals, levers, constraints, assumptions and causal links), not as a task list. Reply with 2–4 short bullets naming the insights that change or sharpen the work here, then continue with the user\'s work. Do not redraw the map and do not call openchamber_cogmap in this chat.',
    COGMAP_DSL_LEGEND,
    '<dsl>',
    serializeCogMapDsl(map, { includeNotes: true }),
    '</dsl>',
    '</cogmap-handoff>',
  ].join('\n');
}

/** Sends the current map back into the main chat as one compact message. */
export async function dispatchCogMapHandoff(params: {
  parentSessionId: string;
  directory: string;
  map: CognitiveMap;
}): Promise<void> {
  const { parentSessionId, directory, map } = params;
  await opencodeClient.resumeWithSyntheticInput({
    runtimeKey: getRuntimeKey(),
    id: ascendingId('msg'),
    sessionId: parentSessionId,
    directory,
    text: buildCogMapHandoffText(map),
    metadata: {
      openchamberCogMapIntent: { intent: 'handoff', mapId: map.id, rev: map.rev },
    },
  });
}
