// Guards the clearImmediate wrapper in jest.setup.ts. Without it, on Node 20,
// the second immediate below never runs and neither does any later one in the
// same worker, so unrelated suites time out.
it('keeps running immediates after a leftover fake one is cleared', async () => {
  jest.useFakeTimers();
  const leftover = setImmediate(() => {});
  jest.useRealTimers();

  clearImmediate(leftover);

  const ran = await Promise.race([
    new Promise((resolve) => setImmediate(() => resolve(true))),
    new Promise((resolve) => setTimeout(() => resolve(false), 500)),
  ]);
  expect(ran).toBe(true);
});

it('still cancels a real immediate', async () => {
  const cancelled = jest.fn();
  clearImmediate(setImmediate(cancelled));

  await new Promise((resolve) => setImmediate(resolve));
  expect(cancelled).not.toHaveBeenCalled();
});
