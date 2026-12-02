import { beforeEach, describe, expect, test } from 'bun:test';
import type { CogMapEdge, CogMapNode, CognitiveMap } from '@/components/chat/a2ui/cogmap/types';
import { cogMapFreshKey, normalizeCogMapMaxNodes, useCogMapStore } from './useCogMapStore';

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
    useCogMapStore.setState({ sessions: {}, freshByKey: {}, freshRevByKey: {}, freshResetByKey: {}, freshInitialByKey: {}, lastSyncedByKey: {} });
  });

  test('the initial build round shows in standard colours; later agent changes in one round add up', () => {
    useCogMapStore.getState().markFreshInitialRound('s1');
    push(map(1, [node('a'), node('b')], [edge('e1', 'a', 'b')]), 'agent');
    expect(fresh()).toEqual({ nodes: [], edges: [] });
    push(map(2, [node('a'), node('b'), node('c')], [edge('e1', 'a', 'b'), edge('e2', 'b', 'c')]), 'agent');
    expect(fresh()).toEqual({ nodes: [], edges: [] });

    useCogMapStore.getState().markFreshRoundStart('s1');
    push(map(3, [node('a'), node('b'), node('c'), node('d')], [edge('e1', 'a', 'b'), edge('e2', 'b', 'c')]), 'agent');
    expect(fresh()).toEqual({ nodes: ['d'], edges: [] });
    push(map(4, [node('a'), node('b'), node('c'), node('d')], [edge('e1', 'a', 'b'), edge('e2', 'b', 'c'), edge('e3', 'c', 'd')]), 'agent');
    expect(fresh()).toEqual({ nodes: ['d'], edges: ['e3'] });
  });

  test('a map first seen mid-way through the start round stays unmarked', () => {
    useCogMapStore.getState().markFreshInitialRound('s1');
    push(map(3, [node('a'), node('b')]), 'agent');
    push(map(4, [node('a'), node('b'), node('c')]), 'agent');
    expect(fresh()).toEqual({ nodes: [], edges: [] });
  });

  test('a map created in a later round is unmarked for the rest of that round', () => {
    push(map(1, [node('a')]), 'agent');
    push(map(2, [node('a'), node('b')]), 'agent');
    expect(fresh()).toEqual({ nodes: [], edges: [] });
  });

  test('a user edit ends the initial round', () => {
    useCogMapStore.getState().markFreshInitialRound('s1');
    push(map(1, [node('a'), node('b')]), 'agent');
    push(map(2, [node('a'), node('b'), node('u')]), 'user');
    expect(fresh()).toEqual({ nodes: ['u'], edges: [] });
    push(map(3, [node('a'), node('b'), node('u'), node('c')]), 'agent');
    expect(fresh()).toEqual({ nodes: ['c'], edges: [] });
  });

  test('a user edit ends the start round even before the agent writes', () => {
    useCogMapStore.getState().markFreshInitialRound('s1');
    push(map(1, [node('m')]), 'user');
    push(map(2, [node('m'), node('u')]), 'user');
    expect(fresh()).toEqual({ nodes: ['u'], edges: [] });
    push(map(3, [node('m'), node('u'), node('a')]), 'agent');
    expect(fresh()).toEqual({ nodes: ['a'], edges: [] });
    push(map(4, [node('m'), node('u'), node('a'), node('b')]), 'agent');
    expect(fresh()).toEqual({ nodes: ['a', 'b'], edges: [] });
  });

  test('clicking a node clears it and its links; a new round replaces the marks', () => {
    push(map(1, [node('a'), node('b')]), 'agent');
    useCogMapStore.getState().markFreshRoundStart('s1');
    push(map(2, [node('a'), node('b')], [edge('e1', 'a', 'b')]), 'agent');
    push(map(3, [node('a'), node('b'), node('x')], [edge('e1', 'a', 'b')]), 'agent');
    expect(fresh()).toEqual({ nodes: ['x'], edges: ['e1'] });
    useCogMapStore.getState().acknowledgeFreshNode('s1', 'm1', 'a');
    expect(fresh()).toEqual({ nodes: ['x'], edges: [] });

    useCogMapStore.getState().markFreshRoundStart('s1');
    push(map(4, [node('a'), node('b', 'renamed'), node('x'), node('c')], [edge('e1', 'a', 'b')]), 'agent');
    expect(fresh()).toEqual({ nodes: ['b', 'c'], edges: [] });

    push(map(5, [node('a'), node('b', 'renamed'), node('x'), node('c'), node('d')], [edge('e1', 'a', 'b')]), 'user');
    expect(fresh()).toEqual({ nodes: ['d'], edges: [] });
    // The agent's answer to a user edit starts its own round again.
    push(map(6, [node('a'), node('b', 'renamed'), node('x'), node('c'), node('d')], [edge('e1', 'a', 'b'), edge('e2', 'c', 'd')]), 'agent');
    expect(fresh()).toEqual({ nodes: [], edges: ['e2'] });
  });

  test('node limit input normalizes to a whole number in range or no limit', () => {
    expect(normalizeCogMapMaxNodes('12')).toBe(12);
    expect(normalizeCogMapMaxNodes('7.6')).toBe(8);
    expect(normalizeCogMapMaxNodes('1')).toBe(3);
    expect(normalizeCogMapMaxNodes(1000)).toBe(150);
    expect(normalizeCogMapMaxNodes('')).toBeNull();
    expect(normalizeCogMapMaxNodes('0')).toBeNull();
    expect(normalizeCogMapMaxNodes('abc')).toBeNull();
  });

  test('a revision already seen is ignored', () => {
    push(map(1, [node('a')]), 'agent');
    useCogMapStore.getState().acknowledgeFreshNode('s1', 'm1', 'a');
    push(map(1, [node('a')]), 'agent');
    expect(fresh()).toEqual({ nodes: [], edges: [] });
  });
});
