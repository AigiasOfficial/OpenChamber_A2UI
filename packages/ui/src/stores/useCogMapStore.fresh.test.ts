import { beforeEach, describe, expect, test } from 'bun:test';
import type { CogMapEdge, CogMapNode, CognitiveMap } from '@/components/chat/a2ui/cogmap/types';
import { cogMapFreshKey, useCogMapStore } from './useCogMapStore';

const node = (id: string, label = id): CogMapNode => ({ id, label, role: 'factor', author: 'agent', status: 'agreed' });
const edge = (id: string, from: string, to: string): CogMapEdge => ({ id, from, to, sign: '+' });
const map = (rev: number, nodes: CogMapNode[], edges: CogMapEdge[] = []): CognitiveMap => ({
  id: 'm1', sessionId: 's1', title: 'T', pacing: 'collab', rev, createdAt: 0, updatedAt: 0, focusNodeId: null, nodes, edges,
});
const push = (next: CognitiveMap, author: 'agent' | 'user') =>
  useCogMapStore.getState().applyServerUpdate({ sessionId: 's1', directory: null, map: next, author, modeActive: true, pacing: 'collab' });
const fresh = () => useCogMapStore.getState().freshByKey[cogMapFreshKey('s1', 'm1')];

describe('cognitive map "new" marks', () => {
  beforeEach(() => {
    useCogMapStore.setState({ sessions: {}, freshByKey: {}, freshRevByKey: {}, freshResetByKey: {}, lastSyncedByKey: {} });
  });

  test('a new map is new as a whole; agent changes in one round add up', () => {
    push(map(1, [node('a'), node('b')], [edge('e1', 'a', 'b')]), 'agent');
    expect(fresh()).toEqual({ nodes: ['a', 'b'], edges: ['e1'] });
    push(map(2, [node('a'), node('b'), node('c')], [edge('e1', 'a', 'b'), edge('e2', 'b', 'c')]), 'agent');
    expect(fresh()).toEqual({ nodes: ['a', 'b', 'c'], edges: ['e1', 'e2'] });
  });

  test('clicking a node clears it and its links; a new round replaces the marks', () => {
    push(map(1, [node('a'), node('b')], [edge('e1', 'a', 'b')]), 'agent');
    useCogMapStore.getState().acknowledgeFreshNode('s1', 'm1', 'a');
    expect(fresh()).toEqual({ nodes: ['b'], edges: [] });

    useCogMapStore.getState().markFreshRoundStart('s1');
    push(map(2, [node('a'), node('b', 'renamed'), node('c')], [edge('e1', 'a', 'b')]), 'agent');
    expect(fresh()).toEqual({ nodes: ['b', 'c'], edges: [] });

    push(map(3, [node('a'), node('b', 'renamed'), node('c'), node('d')], [edge('e1', 'a', 'b')]), 'user');
    expect(fresh()).toEqual({ nodes: ['d'], edges: [] });
    // The agent's answer to a user edit starts its own round again.
    push(map(4, [node('a'), node('b', 'renamed'), node('c'), node('d')], [edge('e1', 'a', 'b'), edge('e2', 'c', 'd')]), 'agent');
    expect(fresh()).toEqual({ nodes: [], edges: ['e2'] });
  });

  test('a revision already seen is ignored', () => {
    push(map(1, [node('a')]), 'agent');
    useCogMapStore.getState().acknowledgeFreshNode('s1', 'm1', 'a');
    push(map(1, [node('a')]), 'agent');
    expect(fresh()).toEqual({ nodes: [], edges: [] });
  });
});
