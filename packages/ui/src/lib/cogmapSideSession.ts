import type { Session } from '@/lib/opencode/model';
import { opencodeClient } from '@/lib/opencode/client';
import { getRuntimeKey } from '@/lib/runtime-switch';
import {
  getCogMapSessionID,
  withCogMapSessionLink,
  withCogMapSessionMarker,
  withoutCogMapSessionLink,
} from '@/lib/sessionCogMapMetadata';
import type { CogMapPacing } from '@/components/chat/a2ui/cogmap/types';
import { dispatchCogMapStart, useCogMapStore } from '@/stores/useCogMapStore';
import { Binary } from '@/sync/binary';
import * as sessionActions from '@/sync/session-actions';
import { useSelectionStore } from '@/sync/selection-store';
import { getSyncChildStores, registerSessionDirectory } from '@/sync/sync-refs';

export const cogMapSessionTitle = (parentTitle: string | null | undefined): string => {
  const base = parentTitle?.trim();
  return base ? `Cognitive Map: ${base}` : 'Cognitive Map';
};

function insertForkIntoDirectoryStore(session: Session, directory: string): void {
  // external: https://github.com/anomalyco/opencode/tree/v2.3.0/packages/core/src/session Forks publish no session.created event, so the normalized directory store needs an explicit insert.
  const store = getSyncChildStores().getChild(directory);
  if (!store) return;
  const sessions = [...store.getState().session];
  const searchResult = Binary.search(sessions, session.id, (s) => s.id);
  if (!searchResult.found) {
    sessions.splice(searchResult.index, 0, session);
    store.setState({ session: sessions });
  }
}

export type StartCogMapSideSessionInput = {
  parentSessionId: string;
  directory: string;
  pacing: CogMapPacing;
  maxNodes?: number | null;
};

/**
 * Forks the main chat at its current state into a hidden side session, switches
 * Cognitive Map Mode on for the fork only and asks its agent to build the first map.
 * The main chat's context window is untouched: every map turn runs in the fork.
 * An existing fork of the same chat is replaced.
 */
export async function startCogMapSideSession(input: StartCogMapSideSessionInput): Promise<string> {
  const { parentSessionId, directory, pacing } = input;
  const maxNodes = input.maxNodes ?? null;
  const store = useCogMapStore.getState();
  if (store.startingByParent[parentSessionId]) throw new Error('Cognitive Map session is already starting');
  const expectedRuntimeKey = getRuntimeKey();
  store.setStarting(parentSessionId, true);
  try {
    await sessionActions.waitForConnectionOrThrow();
    const parent = await opencodeClient.getSession(parentSessionId, directory);
    const previousForkId = getCogMapSessionID(parent);
    const forked = await opencodeClient.forkSession(parentSessionId, { directory });
    const sessionDirectory = forked.directory || directory;
    try {
      if (getRuntimeKey() !== expectedRuntimeKey) throw new Error('runtime changed');
      registerSessionDirectory(forked.id, sessionDirectory);
      const selections = useSelectionStore.getState();
      const model = selections.getSessionModelSelection(parentSessionId);
      if (model) selections.saveSessionModelSelection(forked.id, model.providerId, model.modelId);
      const agent = selections.getSessionAgentSelection(parentSessionId);
      if (agent) selections.saveSessionAgentSelection(forked.id, agent);

      const marked = await sessionActions.patchSessionMetadata(forked.id, sessionDirectory, (metadata) =>
        withCogMapSessionMarker(metadata, parentSessionId), expectedRuntimeKey);
      insertForkIntoDirectoryStore(marked, sessionDirectory);
      void sessionActions.updateSessionTitle(forked.id, cogMapSessionTitle(parent.title), {
        directory: sessionDirectory,
        expectedRuntimeKey,
      }).catch(() => undefined);

      await sessionActions.patchSessionMetadata(parentSessionId, directory, (metadata) =>
        withCogMapSessionLink(metadata, forked.id), expectedRuntimeKey);

      // The server writes the mode guidance for the fork before this resolves, so the
      // agent sees the modeling rules on its very first turn.
      await useCogMapStore.getState().setSessionMode(forked.id, { active: true, pacing, maxNodes, directory: sessionDirectory });
      await dispatchCogMapStart({ sessionId: forked.id, directory: sessionDirectory, pacing, maxNodes });
    } catch (error) {
      await sessionActions.patchSessionMetadata(parentSessionId, directory, (metadata) =>
        withoutCogMapSessionLink(metadata, forked.id), expectedRuntimeKey).catch(() => undefined);
      await sessionActions.deleteSession(forked.id, { expectedRuntimeKey }).catch(() => undefined);
      throw error;
    }

    if (previousForkId && previousForkId !== forked.id) {
      await sessionActions.deleteSession(previousForkId, { expectedRuntimeKey }).catch(() => undefined);
    }
    return forked.id;
  } finally {
    useCogMapStore.getState().setStarting(parentSessionId, false);
  }
}
