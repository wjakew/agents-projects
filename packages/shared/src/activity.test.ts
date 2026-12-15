import { describe, expect, it } from 'vitest';
import { type ActivityTaskDto, activityNextActions, agentActivityQuerySchema } from './activity';
import type { ChangeRequestDto, NotificationDto } from './collab';

const note = (over: Partial<NotificationDto>): NotificationDto => ({
  id: '00000000-0000-0000-0000-00000000000a',
  type: 'mention',
  actor: { id: 'a', name: 'Anna Nowak', kind: 'user' } as NotificationDto['actor'],
  objectType: 'task',
  objectKey: 'WEB-1',
  title: 'Changelog',
  excerpt: '@Hermes?',
  createdAt: '2026-12-01T10:00:00.000Z',
  readAt: null,
  ...over,
});

const task = (over: Partial<ActivityTaskDto>): ActivityTaskDto =>
  ({
    id: 't',
    key: 'WEB-2',
    title: 'Logi',
    status: 'todo',
    priority: 'medium',
    dueDate: null,
    overdue: false,
    ...over,
  }) as ActivityTaskDto;

const all = { updateTasks: true, comment: () => true };
const empty = {
  mentions: [],
  notifications: [],
  tasks: [],
  reviews: [],
  proposals: { pending: [], decided: [] },
};

describe('activityNextActions', () => {
  it('zaczyna od wzmianek, potem zadania po terminie, komentarze, propozycje, nowe zadania, przeglądy', () => {
    const actions = activityNextActions(
      {
        mentions: [note({})],
        notifications: [
          note({ id: 'c', type: 'comment', objectKey: 'WEB-3' }),
          note({ id: 'x', type: 'assigned', objectKey: 'WEB-4' }),
        ],
        tasks: [task({ key: 'WEB-4' }), task({ key: 'WEB-5', overdue: true, dueDate: '2026-11-01' })],
        reviews: [task({ key: 'WEB-6', status: 'in_review' })],
        proposals: {
          pending: [],
          decided: [
            { id: 'p', status: 'rejected', summary: 'Nowe zadanie', reason: 'Nie teraz' } as ChangeRequestDto,
          ],
        },
      },
      all,
    );
    expect(actions.map((a) => a.kind)).toEqual([
      'reply_mention',
      'overdue_task',
      'reply_comment',
      'proposal_rejected',
      'start_task',
      'review_task',
      'mark_read',
    ]);
    expect(actions[0]).toMatchObject({ objectKey: 'WEB-1', notificationId: note({}).id });
    expect(actions[0]!.call).toContain('POST /api/v1/tasks/WEB-1/comments');
    expect(actions[3]!.title).toContain('Nie teraz');
    expect(actions[4]!.call).toContain('"status":"in_progress"');
    expect(actions.at(-1)!.call).toContain('"x"');
  });

  it('bez prawa edycji nie podpowiada zmiany statusu ani komentarza', () => {
    const actions = activityNextActions(
      { ...empty, mentions: [note({})], tasks: [task({})] },
      { updateTasks: false, comment: () => false },
    );
    expect(actions[0]!.call).not.toContain('POST /api/v1/tasks/WEB-1/comments');
    expect(actions[1]!.call).not.toContain('PATCH');
  });

  it('pusta skrzynka to brak kroków', () => {
    expect(activityNextActions(empty, all)).toEqual([]);
  });
});

describe('agentActivityQuerySchema', () => {
  it('rozbija sekcje i odrzuca nieznane', () => {
    expect(agentActivityQuerySchema.parse({ include: 'mentions, tasks' })).toMatchObject({
      include: ['mentions', 'tasks'],
      limit: 50,
    });
    expect(agentActivityQuerySchema.parse({ include: ['changes'], after: '12' })).toMatchObject({
      include: ['changes'],
      after: 12,
    });
    const bad = agentActivityQuerySchema.safeParse({ include: 'mentions,foo' });
    expect(bad.success).toBe(false);
    expect(bad.error?.issues[0]?.message).toContain('Nieznane sekcje: foo');
  });
});
