import { afterAll, describe, expect, mock, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
// Load React DOM after the browser globals so its input event support is detected correctly.

mock.module('@/hooks/useEffectiveDirectory', () => ({ useEffectiveDirectory: () => '/repo' }));
mock.module('../MarkdownRenderer', () => ({
  MarkdownContent: ({ content }: { content: string }) => <span>{content}</span>,
}));

const realFetch = globalThis.fetch;
globalThis.fetch = async () => new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
const browser = new Window({ url: 'http://localhost/' });
browser.document.write('<!doctype html><html><head></head><body></body></html>');
Object.assign(globalThis, {
  window: browser,
  document: browser.document,
  navigator: browser.navigator,
  localStorage: browser.localStorage,
  sessionStorage: browser.sessionStorage,
  HTMLElement: browser.HTMLElement,
  Element: browser.Element,
  Node: browser.Node,
  Text: browser.Text,
  SVGElement: browser.SVGElement,
  customElements: browser.customElements,
  MutationObserver: browser.MutationObserver,
  DOMParser: browser.DOMParser,
  CustomEvent: browser.CustomEvent,
  Event: browser.Event,
  ResizeObserver: browser.ResizeObserver,
  IntersectionObserver: browser.IntersectionObserver,
  requestAnimationFrame: browser.requestAnimationFrame,
  cancelAnimationFrame: browser.cancelAnimationFrame,
});
Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });

const { createRoot } = await import('react-dom/client');
const { A2uiSurface } = await import('./A2uiSurface');
const { A2uiPageFrame } = await import('../message/parts/A2uiPageFrame');
const { I18nProvider } = await import('@/lib/i18n');
const { ThemeSystemContext } = await import('@/contexts/theme-system-context');
const { getDefaultTheme } = await import('@/lib/theme/themes');

const host = document.createElement('div');
document.body.append(host);
const root = createRoot(host);
afterAll(async () => {
  await act(() => root.unmount());
  browser.happyDOM.abort();
  globalThis.fetch = realFetch;
});

const themeSystem = { currentTheme: getDefaultTheme(false) } as React.ContextType<typeof ThemeSystemContext>;
let renderSeq = 0;

const renderSurface = (source: string, surfaceHost: React.ComponentProps<typeof A2uiSurface>['host'], draft?: React.ComponentProps<typeof A2uiSurface>['draft']) => {
  const key = ++renderSeq;
  return act(() =>
    root.render(
      <I18nProvider>
        <ThemeSystemContext.Provider value={themeSystem}>
          <A2uiSurface key={key} source={source} complete host={surfaceHost} draft={draft} />
        </ThemeSystemContext.Provider>
      </I18nProvider>,
    ),
  );
};

describe('A2uiSurface component rendering', () => {
  test('a waiting tool canvas restores selections and notes after leaving and reopening it', async () => {
    const source = JSON.stringify({
      surfaceId: 'draft-regression',
      components: [
        { id: 'root', component: 'Column', children: ['mode', 'comment'] },
        { id: 'mode', component: 'ChoicePicker', value: { path: '/mode' }, options: [{ label: 'API', value: 'api' }, { label: 'Databricks', value: 'db' }] },
        { id: 'comment', component: 'TextField', label: 'Source note', value: { path: '/comment' } },
      ],
      data: { mode: 'db', comment: '' },
    });
    const part = {
      id: 'part-draft-regression', messageID: 'message-draft-regression', sessionID: 'session-draft-regression',
      type: 'tool' as const, tool: 'openchamber_render', callID: 'call-draft-regression',
      state: { status: 'running' as const, input: {}, time: { start: 1 } },
    };
    const show = () => act(() => root.render(
      <I18nProvider>
        <ThemeSystemContext.Provider value={themeSystem}>
          <A2uiPageFrame part={part} source={source} ask={{ kind: 'waiting' }} />
        </ThemeSystemContext.Provider>
      </I18nProvider>,
    ));
    await show();
    // This is the user's route: change a prefilled source, type a note, navigate away, return.
    await act(() => host.querySelector<HTMLButtonElement>('button[aria-label="API"]')!.click());
    const field = host.querySelector<HTMLInputElement>('input')!;
    await act(() => {
      Object.getOwnPropertyDescriptor(browser.HTMLInputElement.prototype, 'value')!.set!.call(field, 'Reuse the existing PPAP reader');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(field.value).toBe('Reuse the existing PPAP reader');
    await act(() => root.render(null));
    sessionStorage.clear(); // A fresh tab must not depend on the previous tab's sessionStorage.
    await show();
    expect(host.querySelector('button[aria-label="API"]')?.getAttribute('aria-checked')).toBe('true');
    expect(host.querySelector<HTMLInputElement>('input')?.value).toBe('Reuse the existing PPAP reader');
  });
  test('submitting a tab returns edits and notes from every group and restores the whole answered form', async () => {
    const source = JSON.stringify({
      surfaceId: 'grouped-review',
      components: [
        { id: 'root', component: 'Tabs', tabs: [{ title: 'IQS', child: 'iqs' }, { title: 'IFL', child: 'ifl' }] },
        { id: 'iqs', component: 'QuestionBatch', items: { path: '/iqs/questions' }, answersPath: '/iqs/answers', notesPath: '/iqs/notes' },
        { id: 'ifl', component: 'QuestionBatch', items: { path: '/ifl/questions' }, answersPath: '/ifl/answers', notesPath: '/ifl/notes' },
      ],
      data: {
        iqs: { questions: [{ id: 'route', question: 'IQS route', detail: 'Long source documentation '.repeat(800), allowNote: true, options: [{ label: 'API', value: 'api' }, { label: 'SQL', value: 'sql' }] }], answers: { route: 'sql' }, notes: {} },
        ifl: { questions: [{ id: 'route', question: 'IFL route', detail: 'Long source documentation '.repeat(800), options: [{ label: 'API', value: 'api' }, { label: 'SQL', value: 'sql' }] }], answers: {}, notes: {} },
        unreviewed: { priority: 3 },
      },
    });
    const submitted: import('./answer').A2uiPageSubmission[] = [];
    await renderSurface(source, { kind: 'page', answered: null, submit: async (value) => { submitted.push(value); } });
    const click = async (text: string) => {
      const button = [...host.querySelectorAll('button')].find((element) => element.textContent?.trim() === text);
      expect(button).toBeDefined();
      await act(async () => button!.click());
    };
    await click('Change');
    const api = [...host.querySelectorAll('span')].find((element) => element.textContent === 'API');
    await act(() => api!.click());
    await click('Change');
    await click('Add note');
    const field = host.querySelector<HTMLTextAreaElement>('textarea')!;
    await act(() => {
      Object.getOwnPropertyDescriptor(browser.HTMLTextAreaElement.prototype, 'value')!.set!.call(field, 'Reuse the PPAP reader');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click('IFL');
    const sql = [...host.querySelectorAll('span')].find((element) => element.textContent === 'SQL');
    await act(() => sql!.click());
    await click('Submit selections (1/1)');
    expect(submitted).toHaveLength(1);
    const answer = submitted[0].data;
    expect(answer.context.answers).toEqual({ route: 'sql' });
    expect(source.length).toBeGreaterThan(32000);
    expect(JSON.stringify({ sessionId: 'session-grouped', callId: 'call-grouped', ...submitted[0] }).length).toBeLessThan(64000);
    const { a2uiAnswerDataSchema, describeA2uiReplyAnswer, restoreA2uiFormChanges } = await import('./answer');
    const restored = a2uiAnswerDataSchema.parse(JSON.parse(JSON.stringify(answer)));
    expect(restoreA2uiFormChanges(JSON.parse(source).data, restored.dataModelChanges!)).toMatchObject({
      iqs: { answers: { route: 'api' }, notes: { route: 'Reuse the PPAP reader' } },
      ifl: { answers: { route: 'sql' } },
      unreviewed: { priority: 3 },
    });
    expect(describeA2uiReplyAnswer(restored)).toContain('Reuse the PPAP reader');
    await renderSurface(source, { kind: 'page', answered: restored, submit: null });
    expect(host.textContent).toContain('Reuse the PPAP reader');
    expect(host.textContent).toContain('API');
    await click('IFL');
    expect(host.textContent).toContain('1 / 1 answered');
  });
  test('renders a 30-question QuestionBatch, expands local details, applies recommended, and submits in one payload', async () => {
    const questions = Array.from({ length: 30 }, (_, idx) => ({
      id: `q${idx + 1}`,
      question: `Decision ${idx + 1}`,
      detail: `Extra rationale for decision ${idx + 1}`,
      recommended: 'opt-b',
      options: [
        { label: 'Option A', value: 'opt-a', description: 'First choice' },
        { label: 'Option B', value: 'opt-b', description: 'Second choice' },
        { label: 'Option C', value: 'opt-c', description: 'Third choice' },
      ],
    }));

    const jsonl = [
      JSON.stringify({ createSurface: { surfaceId: 'batch-30' } }),
      JSON.stringify({
        updateComponents: {
          surfaceId: 'batch-30',
          components: [
            { id: 'root', component: 'Column', children: ['batch'] },
            { id: 'batch', component: 'QuestionBatch', title: '30 Decisions', items: { path: '/questions' }, pageSize: 5 },
          ],
        },
      }),
      JSON.stringify({ updateDataModel: { surfaceId: 'batch-30', value: { questions, answers: {}, notes: {} } } }),
    ].join('\n');

    const submitted: Array<{ summary: string; data: unknown }> = [];
    await renderSurface(jsonl, {
      kind: 'page',
      answered: null,
      submit: async (submission) => {
        submitted.push(submission);
      },
    });

    // Progress starts at 0 / 30 and page 1 shows first 5 questions
    expect(host.textContent).toContain('0 / 30 answered');
    expect(host.textContent).toContain('Decision 1');
    expect(host.textContent).not.toContain('Decision 6');

    // Expand client-side detail on Decision 1 without calling any model
    const detailBtn = [...host.querySelectorAll('button')].find((b) => b.textContent?.includes('Details'));
    expect(detailBtn).toBeDefined();
    await act(async () => detailBtn!.click());
    expect(host.textContent).toContain('Extra rationale for decision 1');

    // Manually pick Option A for Decision 1
    const firstOptionA = [...host.querySelectorAll('span')].find((el) => el.textContent === 'Option A');
    expect(firstOptionA).toBeDefined();
    await act(async () => firstOptionA!.click());
    expect(host.textContent).toContain('1 / 30 answered');

    // Apply recommended for the remaining 29 questions
    const applyRecBtn = [...host.querySelectorAll('button')].find((b) => b.textContent?.includes('Apply recommended (29)'));
    expect(applyRecBtn).toBeDefined();
    await act(async () => applyRecBtn!.click());
    expect(host.textContent).toContain('30 / 30 answered (100%)');

    // Submit once — manual pick for q1 stays opt-a, remaining 29 get opt-b
    const submitBtn = [...host.querySelectorAll('button')].find((b) => b.textContent?.includes('Submit selections (30/30)'));
    expect(submitBtn).toBeDefined();
    await act(async () => submitBtn!.click());

    expect(submitted).toHaveLength(1);
    expect(submitted[0].summary).toContain('Answered 30 of 30');
    const answers = (submitted[0].data as { context: { answers: Record<string, string> } }).context.answers;
    expect(answers.q1).toBe('opt-a');
    expect(answers.q2).toBe('opt-b');
    expect(answers.q30).toBe('opt-b');
    expect(Object.keys(answers)).toHaveLength(30);
  });

  test('preserves note-only drafts after failed submission and clears them only after success', async () => {
    const { createA2uiPageDraftStorage } = await import('./draftStorage');
    const draft = createA2uiPageDraftStorage('test', 'notes-only', 'call');
    const source = JSON.stringify({ surfaceId: 'notes', components: [
      { id: 'root', component: 'Column', children: ['send'] },
      { id: 'send', component: 'Button', label: 'Send draft', action: { name: 'submit', context: {} } },
    ], data: {} });
    let fail = true;
    const surfaceHost = { kind: 'page' as const, answered: null, submit: async () => { if (fail) throw new Error('Offline'); } };
    await renderSurface(source, surfaceHost, draft);
    await act(() => [...host.querySelectorAll('button')].find(b => b.textContent === 'Add a note')!.click());
    const field = host.querySelector<HTMLTextAreaElement>('textarea')!;
    await act(() => {
      Object.getOwnPropertyDescriptor(browser.HTMLTextAreaElement.prototype, 'value')!.set!.call(field, 'Verify the SQL source');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(draft.load()?.note).toBe('Verify the SQL source');
    await act(() => {
      Object.getOwnPropertyDescriptor(browser.HTMLTextAreaElement.prototype, 'value')!.set!.call(field, '');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(draft.load()?.note).toBe('');
    await act(() => {
      Object.getOwnPropertyDescriptor(browser.HTMLTextAreaElement.prototype, 'value')!.set!.call(field, 'Verify the SQL source');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { [...host.querySelectorAll('button')].find(b => b.textContent === 'Send draft')!.click(); });
    expect(draft.load()?.note).toBe('Verify the SQL source');
    await renderSurface(source, surfaceHost, draft);
    expect(host.querySelector<HTMLTextAreaElement>('textarea')?.value).toBe('Verify the SQL source');
    const restored = host.querySelector<HTMLTextAreaElement>('textarea')!;
    await act(() => {
      Object.getOwnPropertyDescriptor(browser.HTMLTextAreaElement.prototype, 'value')!.set!.call(restored, '');
      restored.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(draft.load()?.note).toBe('');
    await renderSurface(source, surfaceHost, draft);
    expect(host.querySelector<HTMLTextAreaElement>('textarea')).toBeNull();
    fail = false;
    await act(async () => { [...host.querySelectorAll('button')].find(b => b.textContent === 'Send draft')!.click(); });
    expect(draft.load()).toBeUndefined();
  });

  test('shows storage failures instead of claiming that edits are protected', async () => {
    const source = JSON.stringify({ surfaceId: 'storage-failed', components: [{ id: 'root', component: 'Text', text: 'Still visible' }], data: {} });
    await renderSurface(source, { kind: 'page', answered: null, submit: async () => {} }, {
      load: () => { throw new Error('Storage unavailable'); },
      save: () => { throw new Error('Storage unavailable'); },
    });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Canvas draft could not be saved or restored');
    expect(host.textContent).toContain('Still visible');
  });

  test('evaluates reactive visibleWhen locally when ChoicePicker selection changes', async () => {
    const jsonl = [
      JSON.stringify({ createSurface: { surfaceId: 'react-1' } }),
      JSON.stringify({
        updateComponents: {
          surfaceId: 'react-1',
          components: [
            { id: 'root', component: 'Column', children: ['picker', 'cloud_note'] },
            {
              id: 'picker',
              component: 'ChoicePicker',
              label: 'Mode',
              value: { path: '/mode' },
              options: [
                { label: 'Local', value: 'local' },
                { label: 'Cloud', value: 'cloud' },
              ],
            },
            {
              id: 'cloud_note',
              component: 'Callout',
              title: 'Cloud selected',
              text: 'TLS required',
              visibleWhen: { call: 'equals', args: { left: { path: '/mode' }, right: 'cloud' } },
            },
          ],
        },
      }),
      JSON.stringify({ updateDataModel: { surfaceId: 'react-1', value: { mode: 'local' } } }),
    ].join('\n');

    await renderSurface(jsonl, { kind: 'demo', answered: null, submit: async () => {} });
    expect(host.textContent).not.toContain('Cloud selected');

    const cloudOpt = [...host.querySelectorAll('span')].find((el) => el.textContent === 'Cloud');
    await act(async () => cloudOpt!.click());
    expect(host.textContent).toContain('Cloud selected');
    expect(host.textContent).toContain('TLS required');
  });

  test('renders CognitiveMap from inline DSL and dispatches laddering action when clicked', async () => {
    const jsonl = [
      JSON.stringify({ createSurface: { surfaceId: 'cm-demo' } }),
      JSON.stringify({
        updateComponents: {
          surfaceId: 'cm-demo',
          components: [
            {
              id: 'root',
              component: 'CognitiveMap',
              title: 'Migration Strategy',
              focus: 'n2',
              dsl: [
                'n1: Zero-downtime cutover ... risky big-bang outage [goal]',
                'n2: Dual-write shadow traffic ... switch cold [option]',
                'n2 +> n1',
              ].join('\n'),
            },
          ],
        },
      }),
    ].join('\n');

    const submitted: Array<{ action: string; context: Record<string, unknown> }> = [];
    await renderSurface(jsonl, {
      kind: 'demo',
      answered: null,
      submit: async (answer) => {
        submitted.push({ action: answer.action, context: answer.context });
      },
    });

    expect(host.textContent).toContain('Migration Strategy');
    expect(host.textContent).toContain('Zero-downtime cutover');
    expect(host.textContent).toContain('Dual-write shadow traffic');

    const ladderUpBtn = [...host.querySelectorAll('button')].find((b) => b.textContent?.includes('Why?'));
    expect(ladderUpBtn).toBeDefined();
    await act(async () => ladderUpBtn!.click());

    expect(submitted).toHaveLength(1);
    expect(submitted[0].action).toBe('ladder_up');
    expect(submitted[0].context.nodeId).toBe('n2');
  });

  test('renders standalone single-component CognitiveMap shorthand without createSurface envelope', async () => {
    const shorthand = JSON.stringify({
      id: 'cm',
      component: 'CognitiveMap',
      title: 'Shorthand Map',
      dsl: 'n1: Keep baseline [option]\nn2: Believable interviews [goal]\nn1 +> n2',
    });

    await renderSurface(shorthand, { kind: 'demo', answered: null, submit: async () => {} });
    expect(host.textContent).toContain('Shorthand Map');
    expect(host.textContent).toContain('Keep baseline');
    expect(host.textContent).toContain('Believable interviews');
  });
});
