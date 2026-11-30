import { describe, expect, it } from 'vitest';

import { renderPageImageSources, readPageAnswer } from './render-page.js';
import { collectA2uiFormChanges, a2uiAnswerDataSchema } from '../../../../ui/src/components/chat/a2ui/answer.ts';
import { setByPointer } from '../../../../ui/src/components/chat/a2ui/protocol.ts';

it('accepts all edited array-group answers and notes without resubmitting oversized form definitions', () => {
  const base = { groups: Array.from({ length: 30 }, () => ({ questions: [{ detail: 'Documentation '.repeat(150) }], answers: {}, notes: {} })) };
  const edited = setByPointer(setByPointer(base, '/groups/0/answers/route', 'api'), '/groups/29/notes/route', 'Last group note');
  const answer = { action: 'submit', surfaceId: 'large-grouped', context: { answers: { route: 'api' } }, dataModelChanges: collectA2uiFormChanges(base, edited) };
  const request = { sessionId: 'session-groups', callId: 'call-groups', summary: 'Reviewed routes', data: answer };
  expect(() => readPageAnswer({ ...request, data: { ...answer, dataModel: edited } })).toThrow('limit');
  const received = readPageAnswer(JSON.parse(JSON.stringify(request))).answer;
  expect(received.answered).toBe(true);
  expect(a2uiAnswerDataSchema.parse(received.data).dataModelChanges).toEqual([
    { path: '/groups/0/answers/route', value: 'api' },
    { path: '/groups/29/notes/route', value: 'Last group note' },
  ]);
  expect(JSON.stringify(request).length).toBeLessThan(64000);
});

describe('renderPageImageSources', () => {
  it('reads a quoted path that holds a quote other than the one around it, as a folder name can', () => {
    expect(renderPageImageSources(`<img src="C:/preview/chef's/icon.png">`)).toEqual(["C:/preview/chef's/icon.png"]);
    expect(renderPageImageSources(`<script>const shot = 'C:/preview/chef"s/icon.png';</script>`)).toEqual(['C:/preview/chef"s/icon.png']);
  });

  it('needs the closing quote of the string it opened, so prose before a path is not one', () => {
    expect(renderPageImageSources("<p>Don't look at /tmp/a.png here</p>")).toEqual([]);
    expect(renderPageImageSources('<img src="/tmp/unclosed.png')).toEqual([]);
  });

  it('still reads the unquoted url() form', () => {
    expect(renderPageImageSources('<div style="background:url(/tmp/chef.png)"></div>')).toEqual(['/tmp/chef.png']);
  });
});
