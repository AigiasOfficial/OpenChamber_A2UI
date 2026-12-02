import React from 'react';
import { Icon } from '@/components/icon/Icon';
import { toast } from '@/components/ui';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { CognitiveMapCanvas } from '@/components/chat/a2ui/cogmap/CognitiveMapCanvas';
import type {
  CogMapLadderingIntent,
  CogMapMutationPayload,
  CogMapNode,
  CogMapPacing,
} from '@/components/chat/a2ui/cogmap/types';
import { useEffectiveDirectory } from '@/hooks/useEffectiveDirectory';
import { startCogMapSideSession } from '@/lib/cogmapSideSession';
import { useI18n } from '@/lib/i18n';
import type { Session } from '@/lib/opencode/model';
import { getCogMapOriginalSessionID, getCogMapSessionID } from '@/lib/sessionCogMapMetadata';
import { cn } from '@/lib/utils';
import { getZoneView, type ContextZone } from '@/lib/workspace/zones';
import {
  COGMAP_MAX_NODE_LIMIT,
  COGMAP_MIN_NODE_LIMIT,
  cogMapFreshKey,
  dispatchCogMapHandoff,
  dispatchCogMapLaddering,
  dispatchCogMapPrompt,
  normalizeCogMapMaxNodes,
  useCogMapStore,
} from '@/stores/useCogMapStore';
import { normalizeContextPanelDirectoryKey } from '@/stores/ui/contextTabs';
import { useUIStore } from '@/stores/useUIStore';
import { findLiveSession } from '@/sync/live-aggregate';
import { useSessionStatus } from '@/sync/session-request-hooks';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { useSyncRuntime } from '@/sync/sync-context';

interface CognitiveMapViewProps {
  visible?: boolean;
  zone?: ContextZone;
}

function useLiveSession(sessionId: string | null): Session | undefined {
  const { childStores } = useSyncRuntime();
  const getSnapshot = React.useCallback(() => {
    if (!sessionId) return undefined;
    const states = Array.from(childStores.children.values(), (store) => store.getState());
    return findLiveSession(states, sessionId);
  }, [childStores, sessionId]);
  const subscribe = React.useCallback(
    (notify: () => void) => childStores.subscribeAllSelected((state) => state.session, notify),
    [childStores],
  );
  return React.useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

function CogMapMaxNodesInput({ value, label, hint, onCommit }: {
  value: number | null;
  label: string;
  hint: string;
  onCommit: (next: number | null) => void;
}) {
  const [draft, setDraft] = React.useState(value === null ? '' : String(value));
  const commit = () => {
    const next = normalizeCogMapMaxNodes(draft);
    setDraft(next === null ? '' : String(next));
    if (next !== value) onCommit(next);
  };
  return (
    <label className="inline-flex items-center gap-1.5 typography-micro text-muted-foreground" title={hint}>
      <span className="whitespace-nowrap">{label}</span>
      <Input
        type="number"
        inputMode="numeric"
        min={COGMAP_MIN_NODE_LIMIT}
        max={COGMAP_MAX_NODE_LIMIT}
        step={1}
        value={draft}
        placeholder="∞"
        aria-label={label}
        data-cogmap-max-nodes=""
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            commit();
          }
        }}
        className="h-6 w-16 px-1.5 text-xs tabular-nums"
      />
    </label>
  );
}

/**
 * Cognitive Map panel. Maps are built in a hidden side session forked from the current
 * chat, so the main chat never sees laddering loops; "Back to chat" hands one compact
 * DSL snapshot to the main chat.
 */
export const CognitiveMapView: React.FC<CognitiveMapViewProps> = ({ visible = true, zone = 'right' }) => {
  const { t } = useI18n();
  const currentSessionId = useSessionUIStore((state) => state.currentSessionId);
  const setCurrentSession = useSessionUIStore((state) => state.setCurrentSession);
  const effectiveDirectory = useEffectiveDirectory() ?? '';
  const currentSession = useLiveSession(currentSessionId);

  // Viewing the side session itself (via "Side chat") keeps the same panel working.
  const viewingSideSession = Boolean(getCogMapOriginalSessionID(currentSession));
  const parentSessionId = viewingSideSession ? getCogMapOriginalSessionID(currentSession) : currentSessionId;
  const linkedSideSessionId = viewingSideSession ? currentSessionId : getCogMapSessionID(currentSession);

  const sideSessionId = linkedSideSessionId;
  const sideState = useCogMapStore((state) => (sideSessionId ? state.sessions[sideSessionId] : undefined));
  const parentState = useCogMapStore((state) => (parentSessionId ? state.sessions[parentSessionId] : undefined));
  const selectedMapId = useCogMapStore((state) => (sideSessionId ? state.selectedMapIdBySession[sideSessionId] : null));
  const lastSyncedByKey = useCogMapStore((state) => state.lastSyncedByKey);
  const starting = useCogMapStore((state) => (parentSessionId ? Boolean(state.startingByParent[parentSessionId]) : false));
  const startPacing = useCogMapStore((state) => state.startPacing);
  const setStartPacing = useCogMapStore((state) => state.setStartPacing);
  const startMaxNodes = useCogMapStore((state) => state.startMaxNodes);
  const setStartMaxNodes = useCogMapStore((state) => state.setStartMaxNodes);
  const fetchSessionMaps = useCogMapStore((state) => state.fetchSessionMaps);
  const mutateMap = useCogMapStore((state) => state.mutateMap);
  const setSessionMode = useCogMapStore((state) => state.setSessionMode);
  const setSelectedMapId = useCogMapStore((state) => state.setSelectedMapId);
  const freshByKey = useCogMapStore((state) => state.freshByKey);
  const acknowledgeFreshNode = useCogMapStore((state) => state.acknowledgeFreshNode);
  const acknowledgeFreshEdge = useCogMapStore((state) => state.acknowledgeFreshEdge);
  const sideStatus = useSessionStatus(sideSessionId ?? '');
  const agentBusy = sideStatus?.type === 'busy' || sideStatus?.type === 'retry';

  const directoryKey = React.useMemo(
    () => (effectiveDirectory ? normalizeContextPanelDirectoryKey(effectiveDirectory) : ''),
    [effectiveDirectory],
  );
  const expanded = useUIStore((state) => {
    const panel = directoryKey ? state.contextPanelByDirectory[directoryKey] : undefined;
    return panel ? getZoneView(panel, zone).expanded : false;
  });
  const toggleContextPanelExpanded = useUIStore((state) => state.toggleContextPanelExpanded);

  const [creating, setCreating] = React.useState(false);
  const [newMapTitle, setNewMapTitle] = React.useState('');
  const [prompt, setPrompt] = React.useState('');
  const [handoffSent, setHandoffSent] = React.useState(false);

  React.useEffect(() => {
    if (!visible || !sideSessionId) return;
    void fetchSessionMaps(sideSessionId);
  }, [fetchSessionMaps, sideSessionId, visible]);

  // Cognitive Map Mode belongs to side sessions only. A main chat that still carries the
  // mode from the old composer toggle gets it switched off so its guidance entry goes away.
  React.useEffect(() => {
    if (!visible || !parentSessionId || viewingSideSession) return;
    void fetchSessionMaps(parentSessionId);
  }, [fetchSessionMaps, parentSessionId, viewingSideSession, visible]);
  React.useEffect(() => {
    if (!parentSessionId || !parentState?.modeActive) return;
    void setSessionMode(parentSessionId, { active: false, directory: effectiveDirectory || null });
  }, [effectiveDirectory, parentSessionId, parentState?.modeActive, setSessionMode]);

  // Full width means the whole window: the session sidebar folds away while the map is
  // expanded and comes back when it collapses.
  const foldedSidebarRef = React.useRef(false);
  React.useEffect(() => {
    if (!visible) return;
    const ui = useUIStore.getState();
    if (expanded && ui.isSidebarOpen) {
      foldedSidebarRef.current = true;
      ui.setSidebarOpen(false);
    } else if (!expanded && foldedSidebarRef.current) {
      foldedSidebarRef.current = false;
      ui.setSidebarOpen(true);
    }
  }, [expanded, visible]);

  const maps = React.useMemo(() => {
    const record = sideState?.maps ?? {};
    return Object.values(record).sort((a, b) => b.updatedAt - a.updatedAt);
  }, [sideState?.maps]);

  const activeMap = React.useMemo(() => {
    if (maps.length === 0) return null;
    if (selectedMapId && sideState?.maps[selectedMapId]) return sideState.maps[selectedMapId];
    if (sideState?.activeMapId && sideState.maps[sideState.activeMapId]) {
      return sideState.maps[sideState.activeMapId];
    }
    return maps[0] ?? null;
  }, [maps, selectedMapId, sideState?.activeMapId, sideState?.maps]);

  React.useEffect(() => {
    setHandoffSent(false);
  }, [activeMap?.rev]);

  const hasUnsyncedEdits = React.useMemo(() => {
    if (!sideSessionId || !activeMap) return false;
    const synced = lastSyncedByKey[`${sideSessionId}\u0000${activeMap.id}`];
    if (!synced) return false;
    return synced.rev !== activeMap.rev;
  }, [activeMap, lastSyncedByKey, sideSessionId]);

  const pacing: CogMapPacing = sideState?.pacing ?? startPacing;
  const maxNodes: number | null = sideState ? (sideState.maxNodes ?? null) : startMaxNodes;

  const handleStart = React.useCallback(async (options?: { replace?: boolean }) => {
    if (!parentSessionId || !effectiveDirectory) return;
    if (options?.replace && !window.confirm(t('chat.cogmap.view.restartConfirm'))) return;
    try {
      await startCogMapSideSession({ parentSessionId, directory: effectiveDirectory, pacing: startPacing, maxNodes });
      if (viewingSideSession) void setCurrentSession(parentSessionId);
    } catch (error) {
      console.error('[cogmap] failed to start side session', error);
      toast.error(t('chat.cogmap.view.startFailed'));
    }
  }, [effectiveDirectory, maxNodes, parentSessionId, setCurrentSession, startPacing, t, viewingSideSession]);

  const commitMaxNodes = React.useCallback((next: number | null) => {
    setStartMaxNodes(next);
    if (!sideSessionId || next === maxNodes) return;
    void setSessionMode(sideSessionId, {
      active: true,
      maxNodes: next,
      activeMapId: activeMap?.id ?? null,
      directory: effectiveDirectory || null,
    });
  }, [activeMap?.id, effectiveDirectory, maxNodes, setSessionMode, setStartMaxNodes, sideSessionId]);

  const handleCreateMap = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!sideSessionId) return;
    const title = newMapTitle.trim() || 'Cognitive Map';
    const created = await mutateMap(
      sideSessionId,
      { title, pacing, addNodes: [{ label: title, role: 'goal' }] },
      effectiveDirectory || null,
    );
    if (created) {
      setSelectedMapId(sideSessionId, created.id);
      setNewMapTitle('');
      setCreating(false);
    }
  };

  const handleMutate = React.useCallback(
    async (payload: CogMapMutationPayload) => {
      if (!sideSessionId || !activeMap) return;
      await mutateMap(sideSessionId, { ...payload, mapId: activeMap.id }, effectiveDirectory || null);
    },
    [activeMap, effectiveDirectory, mutateMap, sideSessionId],
  );

  const handleLadder = React.useCallback(
    async (intent: CogMapLadderingIntent, node: CogMapNode) => {
      if (!sideSessionId || !effectiveDirectory || !activeMap) return;
      await dispatchCogMapLaddering({
        sessionId: sideSessionId,
        directory: effectiveDirectory,
        mapId: activeMap.id,
        node,
        intent,
      }).catch(() => toast.error(t('chat.cogmap.view.sendFailed')));
    },
    [activeMap, effectiveDirectory, sideSessionId, t],
  );

  const handlePacingChange = React.useCallback(
    (nextPacing: CogMapPacing) => {
      setStartPacing(nextPacing);
      if (!sideSessionId) return;
      void setSessionMode(sideSessionId, {
        active: true,
        pacing: nextPacing,
        activeMapId: activeMap?.id ?? null,
        directory: effectiveDirectory || null,
      });
    },
    [activeMap?.id, effectiveDirectory, setSessionMode, setStartPacing, sideSessionId],
  );

  const handlePrompt = async (event: React.FormEvent) => {
    event.preventDefault();
    const text = prompt.trim();
    if (!text || !sideSessionId || !effectiveDirectory) return;
    setPrompt('');
    await dispatchCogMapPrompt({
      sessionId: sideSessionId,
      directory: effectiveDirectory,
      mapId: activeMap?.id ?? null,
      text,
    }).catch(() => {
      setPrompt(text);
      toast.error(t('chat.cogmap.view.sendFailed'));
    });
  };

  const handleBackToChat = React.useCallback(async () => {
    if (!parentSessionId || !effectiveDirectory || !activeMap) return;
    try {
      await dispatchCogMapHandoff({ parentSessionId, directory: effectiveDirectory, map: activeMap });
      setHandoffSent(true);
    } catch (error) {
      console.error('[cogmap] hand-off to main chat failed', error);
      toast.error(t('chat.cogmap.view.sendFailed'));
      return;
    }
    if (viewingSideSession) void setCurrentSession(parentSessionId);
    if (expanded && directoryKey) toggleContextPanelExpanded(directoryKey, zone);
  }, [activeMap, directoryKey, effectiveDirectory, expanded, parentSessionId, setCurrentSession, t, toggleContextPanelExpanded, viewingSideSession, zone]);

  const handleToggleExpanded = React.useCallback(() => {
    if (directoryKey) toggleContextPanelExpanded(directoryKey, zone);
  }, [directoryKey, toggleContextPanelExpanded, zone]);

  const handleToggleSideChat = React.useCallback(() => {
    if (viewingSideSession) {
      if (parentSessionId) void setCurrentSession(parentSessionId);
    } else if (sideSessionId) {
      void setCurrentSession(sideSessionId);
    }
  }, [parentSessionId, setCurrentSession, sideSessionId, viewingSideSession]);

  const pacingToggle = (
    <div className="inline-flex items-center rounded-md border border-border bg-background p-0.5 typography-micro">
      {(['auto', 'collab'] as const).map((value) => (
        <button
          key={value}
          type="button"
          aria-pressed={pacing === value}
          onClick={() => handlePacingChange(value)}
          className={cn(
            'rounded px-2 py-0.5 transition-colors',
            pacing === value ? 'bg-[var(--primary)]/15 font-medium text-foreground' : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {value === 'auto' ? t('chat.cogmap.pacing.auto') : t('chat.cogmap.pacing.collab')}
        </button>
      ))}
    </div>
  );

  const maxNodesInput = (
    <CogMapMaxNodesInput
      key={maxNodes ?? 'none'}
      value={maxNodes}
      label={t('chat.cogmap.view.maxNodesLabel')}
      hint={t('chat.cogmap.view.maxNodesHint')}
      onCommit={commitMaxNodes}
    />
  );

  if (!sideSessionId) {
    return (
      <div className="flex h-full min-h-0 flex-col items-center justify-center gap-4 bg-background p-6 text-center">
        <Icon name="brain" className="size-10 text-muted-foreground/50" />
        <div className="typography-ui-header text-foreground">{t('chat.cogmap.view.startTitle')}</div>
        <p className="max-w-sm typography-micro text-muted-foreground">{t('chat.cogmap.view.startDescription')}</p>
        {parentSessionId ? (
          <>
            <div className="flex items-center gap-2 typography-micro text-muted-foreground">
              <span>{t('chat.cogmap.view.pacingLabel')}</span>
              {pacingToggle}
            </div>
            {maxNodesInput}
            <Button type="button" size="sm" disabled={starting || !effectiveDirectory} onClick={() => void handleStart()}>
              <Icon name={starting ? 'loader-4' : 'brain'} className={cn('size-3.5', starting && 'animate-spin')} />
              {starting ? t('chat.cogmap.view.starting') : t('chat.cogmap.view.start')}
            </Button>
          </>
        ) : (
          <p className="typography-micro text-muted-foreground">{t('chat.cogmap.view.noSession')}</p>
        )}
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      {/* Top strip: map switcher and side-session controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2">
        <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto">
          {maps.map((map) => {
            const isSelected = activeMap?.id === map.id;
            return (
              <button
                key={map.id}
                type="button"
                onClick={() => setSelectedMapId(sideSessionId, map.id)}
                className={cn(
                  'shrink-0 rounded-md border px-2 py-1 typography-micro font-medium transition-colors',
                  isSelected
                    ? 'border-[var(--primary-base)] bg-[var(--primary-base)]/10 text-foreground'
                    : 'border-border text-muted-foreground hover:text-foreground',
                )}
              >
                {map.title}
                <span className="ms-1.5 opacity-60 tabular-nums">{map.nodes.length}</span>
              </button>
            );
          })}
          {!creating && (
            <Button type="button" size="xs" variant="ghost" className="shrink-0" onClick={() => setCreating(true)}>
              <Icon name="add" className="size-3.5" />
              {t('chat.cogmap.view.newMap')}
            </Button>
          )}
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {maxNodesInput}
          {hasUnsyncedEdits && (
            <span
              className="inline-flex items-center gap-1 rounded-full bg-[var(--status-info-background)] px-2 py-0.5 typography-micro text-[var(--status-info)]"
              title={t('chat.cogmap.view.unsyncedEdits')}
            >
              <span className="size-1.5 rounded-full bg-current" />
              Delta
            </span>
          )}
          {agentBusy && <Icon name="loader-4" className="size-3.5 animate-spin text-muted-foreground" aria-hidden="true" />}
          <Button
            type="button"
            size="xs"
            variant={viewingSideSession ? 'default' : 'ghost'}
            onClick={handleToggleSideChat}
            title={t('chat.cogmap.view.openSideChatHint')}
          >
            <Icon name="chat-3" className="size-3.5" />
            {t('chat.cogmap.view.openSideChat')}
          </Button>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={starting}
            onClick={() => void handleStart({ replace: true })}
            title={t('chat.cogmap.view.restartHint')}
          >
            <Icon name={starting ? 'loader-4' : 'refresh'} className={cn('size-3.5', starting && 'animate-spin')} />
            {t('chat.cogmap.view.restart')}
          </Button>
          <Button
            type="button"
            size="xs"
            disabled={!activeMap || activeMap.nodes.length === 0}
            onClick={() => void handleBackToChat()}
            title={t('chat.cogmap.view.backToChatHint')}
          >
            <Icon name={handoffSent ? 'check' : 'corner-down-left'} className="size-3.5" />
            {handoffSent ? t('chat.cogmap.view.sent') : t('chat.cogmap.view.backToChat')}
          </Button>
        </div>
      </div>

      {creating && (
        <form onSubmit={handleCreateMap} className="flex items-center gap-2 border-b border-border bg-muted/20 px-3 py-2">
          <Input
            value={newMapTitle}
            onChange={(event) => setNewMapTitle(event.target.value)}
            placeholder={t('chat.cogmap.view.titlePlaceholder')}
            className="h-7 flex-1 text-xs"
            autoFocus
          />
          <Button type="submit" size="xs">{t('chat.cogmap.view.create')}</Button>
          <Button type="button" size="xs" variant="ghost" onClick={() => setCreating(false)}>
            {t('chat.cogmap.view.cancel')}
          </Button>
        </form>
      )}

      {activeMap ? (
        <div className="min-h-0 flex-1 overflow-hidden p-2">
          <CognitiveMapCanvas
            title={activeMap.title}
            mapId={activeMap.id}
            rev={activeMap.rev}
            pacing={pacing}
            nodes={activeMap.nodes}
            edges={activeMap.edges}
            focusNodeId={activeMap.focusNodeId ?? null}
            loopTitles={activeMap.loopTitles}
            loopNotes={activeMap.loopNotes}
            freshNodeIds={freshByKey[cogMapFreshKey(sideSessionId, activeMap.id)]?.nodes}
            freshEdgeIds={freshByKey[cogMapFreshKey(sideSessionId, activeMap.id)]?.edges}
            onAcknowledgeNode={(nodeId) => acknowledgeFreshNode(sideSessionId, activeMap.id, nodeId)}
            onAcknowledgeEdge={(edgeId) => acknowledgeFreshEdge(sideSessionId, activeMap.id, edgeId)}
            editable
            onMutate={handleMutate}
            onLadder={handleLadder}
            onPacingChange={handlePacingChange}
            expanded={expanded}
            onToggleExpanded={directoryKey ? handleToggleExpanded : undefined}
          />
        </div>
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
          <Icon name="loader-4" className="size-8 animate-spin text-muted-foreground/60" />
          <p className="max-w-sm typography-micro text-muted-foreground">{t('chat.cogmap.view.building')}</p>
        </div>
      )}

      <form onSubmit={(event) => void handlePrompt(event)} className="flex items-center gap-2 border-t border-border px-3 py-2">
        <Input
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          placeholder={t('chat.cogmap.view.promptPlaceholder')}
          className="h-8 flex-1 text-xs"
        />
        <Button type="submit" size="xs" disabled={!prompt.trim()}>
          <Icon name="send-plane" className="size-3.5" />
          {t('chat.cogmap.view.send')}
        </Button>
      </form>
    </div>
  );
};
