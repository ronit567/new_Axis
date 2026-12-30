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
