import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { createA2uiPageDraftStorage } from './draftStorage';

const browser = new Window({ url: 'http://localhost/' });
const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: browser.localStorage });
afterEach(() => browser.localStorage.clear());
afterAll(() => {
  if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
  else Reflect.deleteProperty(globalThis, 'localStorage');
  browser.happyDOM.abort();
});

const value = { dataModel: { answers: { source: 'api' }, notes: { source: 'Use the existing reader' } }, note: 'Verify first' };

describe('persistent A2UI tool-page drafts', () => {
  test('restores from a new view and isolates server, session and call identities', () => {
    createA2uiPageDraftStorage('server-a', 'session-a', 'call-a').save(value);
    expect(createA2uiPageDraftStorage('server-a', 'session-a', 'call-a').load()).toEqual(value);
    for (const identity of [['server-b', 'session-a', 'call-a'], ['server-a', 'session-b', 'call-a'], ['server-a', 'session-a', 'call-b']]) {
      expect(createA2uiPageDraftStorage(identity[0], identity[1], identity[2]).load()).toBeUndefined();
    }
  });

  test('retains a malformed stored draft instead of silently replacing it', () => {
    const draft = createA2uiPageDraftStorage('server', 'session', 'call');
    draft.save(value);
    const key = browser.localStorage.key(0)!;
    browser.localStorage.setItem(key, '{broken');
    expect(() => draft.load()).toThrow();
    expect(() => draft.save(value)).toThrow();
    expect(browser.localStorage.getItem(key)).toBe('{broken');
  });

  test('clears only the answered page, keeping other unsent drafts', () => {
    const answered = createA2uiPageDraftStorage('server', 'session', 'answered');
    const open = createA2uiPageDraftStorage('server', 'session', 'open');
    answered.save(value);
    open.save(value);
    answered.save(null);
    expect(answered.load()).toBeUndefined();
    expect(open.load()).toEqual(value);
  });
});
