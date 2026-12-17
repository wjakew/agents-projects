import { describe, expect, it } from 'vitest';
import { chatSlug, createChatChannelSchema, createChatMessageSchema, findChatRefs } from './chat';

describe('odnośniki #KLUCZ w czacie', () => {
  it('rozpoznaje projekty, zadania, notatki, diagramy i artefakty', () => {
    expect(findChatRefs('Zobacz #WEB, #WEB-12, #T-3, #N-8, #D-4 i #A-5.')).toEqual([
      { type: 'project', key: 'WEB' },
      { type: 'task', key: 'WEB-12' },
      { type: 'task', key: 'T-3' },
      { type: 'note', key: 'N-8' },
      { type: 'diagram', key: 'D-4' },
      { type: 'artifact', key: 'A-5' },
    ]);
  });
  it('pomija małe litery, kod, adresy i powtórzenia', () => {
    expect(findChatRefs('#web-1 `#WEB-2` x.pl/#WEB-3 a#WEB-4 #WEB-5 #WEB-5 #WEB-6x')).toEqual([
      { type: 'task', key: 'WEB-5' },
    ]);
    expect(findChatRefs('```\n#WEB-7\n```\n# Nagłówek')).toEqual([]);
  });
  it('pomija jednoliterowy „projekt” i ogranicza liczbę', () => {
    expect(findChatRefs('#A to nie klucz')).toEqual([]);
    expect(findChatRefs('#WEB-1 #WEB-2 #WEB-3', 2)).toHaveLength(2);
  });
});

describe('kanały i wiadomości', () => {
  it('robi adres kanału z polskiej nazwy', () => {
    expect(chatSlug('Ogólny')).toBe('ogolny');
    expect(chatSlug('  Release 2.4 — łatki! ')).toBe('release-2-4-latki');
  });
  it('odrzuca nazwę bez liter i cyfr', () => {
    expect(createChatChannelSchema.safeParse({ name: '!!!' }).success).toBe(false);
  });
  it('przycina treść i zamienia pusty tytuł na null', () => {
    expect(createChatMessageSchema.parse({ body: ' cześć ', title: ' ' })).toEqual({
      body: 'cześć',
      title: null,
    });
    expect(createChatMessageSchema.safeParse({ body: '   ' }).success).toBe(false);
  });
});
