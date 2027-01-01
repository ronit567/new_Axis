import { asError, errorMessage, operationCode } from '../errors';

it('preserves server copy for app and authentication errors', () => {
  const message = 'Please wait before posting another listing.';
  for (const failure of [{ code: 'P0001', message }, { code: '23514', message }, { code: 'otp_expired', message }]) {
    expect(errorMessage(failure)).toBe(message);
    expect(asError(failure).message).toBe(message);
  }
  for (const failure of [null, {}, { message: 3 }, undefined, 2, '', 'raw', new Error('detail'), { code: 'P0001', message: '{}' }]) {
    expect(errorMessage(failure, 'Try again')).toBe('Try again');
  }
});

it('keeps technical details out of messages and arbitrary values out of codes', () => {
  expect(errorMessage({ message: 'new row violates check constraint test' })).toBe('Please try again.');
  expect(operationCode({ code: 'private@example.org' })).toBe('unknown');
  expect(operationCode({ name: 'AbortError' })).toBeNull();
});

it('explains a removed listing without exposing other foreign key details', () => {
  const message = 'This listing is no longer available.';
  expect(errorMessage({ code: '23503', message })).toBe(message);
  expect(errorMessage({ code: '23503', message: 'Key (listing_id) is not present in table listings' })).toBe('Please try again.');
});

it('gives a suspended account a support contact', () => {
  expect(errorMessage({ code: 'user_banned', message: 'User is banned' })).toBe(
    'This account is suspended. Email axis.app@outlook.com if you think this is a mistake.',
  );
});

it('describes unavailable edits while keeping the server signal for the edit flow', () => {
  const failure = { code: '23514', message: 'listing_edit_requires_review' };
  const expected = 'These changes could not be saved. Open the listing to check its current details.';
  expect(errorMessage(failure)).toBe(expected);
  expect(asError(failure).message).toBe(failure.message);
  expect(errorMessage(asError(failure))).toBe(expected);
});

it('reports a server statement timeout and uses the supplied fallback', () => {
  const failure = { code: '57014', message: 'canceling statement due to statement timeout' };
  expect([errorMessage(failure, 'Try later'), operationCode(failure)]).toEqual(['Try later', '57014']);
  for (const local of [{ name: 'AbortError' }, new Error('Request timed out')]) {
    expect(errorMessage(local)).toBe('Check your connection and try again.');
    expect(operationCode(local)).toBeNull();
  }
});
