import { describe, expect, test } from 'bun:test';
import type { Session } from '@/lib/opencode/model';
import { sessionHasSidebarRow } from '@/lib/sidebarSessionRows';
import {
  getCogMapOriginalSessionID,
  getCogMapSessionID,
  isCogMapSession,
  withCogMapSessionLink,
  withCogMapSessionMarker,
  withoutCogMapSessionLink,
} from './sessionCogMapMetadata';

const sessionWith = (metadata: unknown): Session => ({ id: 's', metadata }) as unknown as Session;

describe('cognitive map side session metadata', () => {
  test('the parent link keeps unrelated openchamber metadata', () => {
    const next = withCogMapSessionLink({ openchamber: { btwSessionID: 'b-1' }, other: 1 }, 'fork-1');
    expect(next).toEqual({ openchamber: { btwSessionID: 'b-1', cogmapSessionID: 'fork-1' }, other: 1 });
    expect(getCogMapSessionID(sessionWith(next))).toBe('fork-1');
  });

  test('unlinking only removes the matching fork', () => {
    const linked = withCogMapSessionLink({}, 'fork-2');
    expect(withoutCogMapSessionLink(linked, 'fork-1')).toBe(linked);
    expect(getCogMapSessionID(sessionWith(withoutCogMapSessionLink(linked, 'fork-2')))).toBeNull();
  });

  test('the fork marker replaces inherited openchamber metadata and identifies the parent', () => {
    const marked = withCogMapSessionMarker({ openchamber: { cogmapSessionID: 'old', btwSessionID: 'b' } }, 'parent-1');
    const fork = sessionWith(marked);
    expect(isCogMapSession(fork)).toBe(true);
    expect(getCogMapOriginalSessionID(fork)).toBe('parent-1');
    expect(getCogMapSessionID(fork)).toBeNull();
    expect(isCogMapSession(sessionWith({ openchamber: { kind: 'btw', originalSessionID: 'p' } }))).toBe(false);
  });

  test('side sessions never get a sidebar row', () => {
    const fork = sessionWith(withCogMapSessionMarker({}, 'parent-1'));
    const zones = { pinned: true, work: true };
    expect(sessionHasSidebarRow(fork, { isAdmitted: true, isPlaced: true, isPinned: true, zones })).toBe(false);
    expect(sessionHasSidebarRow(sessionWith({}), { isAdmitted: true, isPlaced: true, isPinned: false, zones })).toBe(true);
  });
});
