import React from 'react';
import { useBlockDelivery } from '@/components/chat/uiBlocks/useBlockDelivery';
import { restoreA2uiFormChanges, type A2uiAnswerData, type A2uiReplyDraft } from '@/components/chat/a2ui/answer';
import { isPlainObject, setByPointer, type A2uiJson, type A2uiObject } from '@/components/chat/a2ui/protocol';
import type { A2uiDraftStorage } from '@/components/chat/a2ui/A2uiSurface';

export function useA2uiFormState(baseDataModel: A2uiJson, answered: A2uiAnswerData | null, draft?: A2uiDraftStorage) {
  const [initialDraft] = React.useState<{ value: A2uiReplyDraft | undefined; failed: boolean }>(() => {
    try {
      return { value: answered ? undefined : draft?.load(), failed: false };
    } catch {
      return { value: undefined, failed: true };
    }
  });
  const [draftFailed, setDraftFailed] = React.useState(initialDraft.failed);
  const [userOverrides, setUserOverrides] = React.useState<A2uiJson | null>(() => initialDraft.value?.dataModel ?? null);
  const [note, setNote] = React.useState(() => initialDraft.value?.note ?? answered?.note ?? '');
  const clearDraft = React.useCallback(() => {
    try {
      draft?.save(null);
    } catch {
      setDraftFailed(true);
    }
  }, [draft]);
  const { sending, sent, setSent, failed, deliver } = useBlockDelivery(answered !== null, clearDraft);

  const [shownAnswer, setShownAnswer] = React.useState(answered);
  if (answered !== shownAnswer) {
    setShownAnswer(answered);
    if (answered) {
      setNote(answered.note ?? '');
      setSent(true);
    }
  }

  const dataModel: A2uiJson = React.useMemo(() => {
    if (answered?.dataModelChanges) return restoreA2uiFormChanges(baseDataModel, answered.dataModelChanges);
    if (userOverrides !== null) return userOverrides;
    if (answered && isPlainObject(baseDataModel)) {
      const merged: A2uiObject = { ...baseDataModel };
      if (isPlainObject(answered.context.answers)) merged.answers = answered.context.answers;
      if (isPlainObject(answered.context.notes)) merged.notes = answered.context.notes;
      return merged;
    }
    return baseDataModel;
  }, [baseDataModel, answered, userOverrides]);

  const draftEdited = React.useRef(false);
  React.useLayoutEffect(() => {
    if (!draft || sent || answered !== null) return;
    if (userOverrides !== null || note !== (initialDraft.value?.note ?? '')) draftEdited.current = true;
    if (!draftEdited.current) return;
    try {
      draft.save({ dataModel, note });
      setDraftFailed(false);
    } catch {
      setDraftFailed(true);
    }
  }, [dataModel, draft, answered, initialDraft, note, sent, userOverrides]);

  React.useEffect(() => {
    if (answered !== null) clearDraft();
  }, [clearDraft, answered]);

  const setPath = React.useCallback(
    (path: string, value: A2uiJson, scope = '') => {
      setUserOverrides((previous) => setByPointer(previous ?? baseDataModel, path, value, scope));
    },
    [baseDataModel],
  );

  return { dataModel, setPath, note, setNote, draftFailed, sending, sent, failed, deliver };
}
