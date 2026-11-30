import { a2uiReplyDraftSchema } from './answer';
import type { A2uiDraftStorage } from './A2uiSurface';

export function createA2uiPageDraftStorage(runtimeKey: string, sessionId: string, callId: string): A2uiDraftStorage {
  const key = `oc.a2ui.page-draft.v1:${JSON.stringify([runtimeKey, sessionId, callId])}`;
  let readable = true;
  return {
    load: () => {
      try {
        const raw = localStorage.getItem(key);
        return raw === null ? undefined : a2uiReplyDraftSchema.parse(JSON.parse(raw));
      } catch (error) {
        readable = false;
        throw error;
      }
    },
    save: (draft) => {
      if (!readable && draft !== null) throw new Error('A2UI draft is unreadable');
      if (draft === null) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify(draft));
    },
  };
}
