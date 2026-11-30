import { describe, expect, test } from 'bun:test';
import { collectA2uiFormChanges, restoreA2uiFormChanges, a2uiAnswerDataSchema, describeA2uiReplyAnswer } from './answer';
import { parseA2uiMessages, setByPointer } from './protocol';

describe('complete A2UI form edits', () => {
  test('array-backed groups submit every edited value without repeating question definitions', () => {
    const data = {
      groups: Array.from({ length: 30 }, (_, index) => ({
        questions: [{ id: 'route', question: `Route ${index}`, detail: 'Source documentation '.repeat(100), options: [{ label: 'API', value: 'api' }] }],
        answers: {},
        notes: {},
      })),
    };
    const source = JSON.stringify({
      surfaceId: 'array-groups',
      components: [
        { id: 'root', component: 'Column', children: { template: 'batch', dataBinding: '/groups' } },
        { id: 'batch', component: 'QuestionBatch', items: { path: 'questions' }, answersPath: 'answers', notesPath: 'notes' },
      ],
      data,
    });
    expect(parseA2uiMessages(source, true).kind).toBe('ready');
    const edited = setByPointer(setByPointer(data, '/groups/0/answers/route', 'api'), '/groups/29/notes/route', 'Last group note');
    const changes = collectA2uiFormChanges(data, edited);
    expect(changes).toEqual([
      { path: '/groups/0/answers/route', value: 'api' },
      { path: '/groups/29/notes/route', value: 'Last group note' },
    ]);
    const answer = a2uiAnswerDataSchema.parse({ action: 'submit', surfaceId: 'array-groups', context: {}, dataModelChanges: changes });
    const request = { sessionId: 'session-array', callId: 'call-array', summary: 'Reviewed routes', data: answer };
    expect(JSON.stringify(edited).length).toBeGreaterThan(32000);
    expect(JSON.stringify(request).length).toBeLessThan(1000);
    expect(restoreA2uiFormChanges(data, changes)).toEqual(edited);
    expect(describeA2uiReplyAnswer(answer)).toContain('Last group note');
  });

  test('resetting an answer object removes old selections and preserves cleared notes', () => {
    const data = { iqs: { answers: { route: 'sql', priority: 'high' }, notes: { route: 'Old note' } } };
    const edited = setByPointer(setByPointer(data, '/iqs/answers', {}), '/iqs/notes/route', '');
    const changes = collectA2uiFormChanges(data, edited);
    expect(changes).toEqual([
      { path: '/iqs/answers', value: {} },
      { path: '/iqs/notes/route', value: '' },
    ]);
    expect(restoreA2uiFormChanges(data, changes)).toEqual(edited);
    expect(data.iqs.answers).toEqual({ route: 'sql', priority: 'high' });
  });

  test('changed array structure and escaped question IDs round-trip', () => {
    const data = { choices: ['sql', 'api'], answers: { 'route/~': 'sql' } };
    const edited = setByPointer(setByPointer(data, '/choices', []), '/answers/route~1~0', null);
    expect(restoreA2uiFormChanges(data, collectA2uiFormChanges(data, edited))).toEqual(edited);
    expect(collectA2uiFormChanges(data, data)).toEqual([]);
    expect(a2uiAnswerDataSchema.parse({ action: 'submit', surfaceId: 'old', context: {} }).dataModelChanges).toBeUndefined();
  });
});
