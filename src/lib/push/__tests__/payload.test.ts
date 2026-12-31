import { parsePushPayload } from '../payload';

const MESSAGE = '11111111-1111-4111-8111-111111111111';
const RECIPIENT = '22222222-2222-4222-8222-222222222222';

const valid = { v: 1, type: 'message', message_id: MESSAGE, recipient_id: RECIPIENT };

describe('parsePushPayload', () => {
  it('accepts exactly the shape the worker sends', () => {
    expect(parsePushPayload(valid)).toEqual({
      type: 'message',
      messageId: MESSAGE,
      recipientId: RECIPIENT,
    });
  });

  it('accepts the same payload delivered as a JSON string', () => {
    expect(parsePushPayload(JSON.stringify(valid))).toMatchObject({ messageId: MESSAGE });
  });

  it('normalises id case so the account comparison is exact', () => {
    expect(
      parsePushPayload({ ...valid, recipient_id: RECIPIENT.toUpperCase() })?.recipientId,
    ).toBe(RECIPIENT);
  });

  it.each([
    ['null', null],
    ['an array', [valid]],
    ['a non-JSON string', '{not json'],
    ['an unknown version', { ...valid, v: 2 }],
    ['a missing version', { type: 'message', message_id: MESSAGE, recipient_id: RECIPIENT }],
    ['another type', { ...valid, type: 'listing_saved' }],
    ['a non-uuid message id', { ...valid, message_id: 'abc' }],
    ['a missing recipient', { v: 1, type: 'message', message_id: MESSAGE }],
    ['an injected path as id', { ...valid, message_id: `${MESSAGE}/../x` }],
  ])('rejects %s', (_label, data) => {
    expect(parsePushPayload(data)).toBeNull();
  });
});
