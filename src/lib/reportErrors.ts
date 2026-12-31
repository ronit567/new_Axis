// What to tell someone whose report didn't go through.
//
// The report triggers (0036, 0059) refuse with a sentence written for the
// person: already reported, too many today, listing gone. Postgres sends those
// as P0001 (raise_exception). Anything else, such as a dropped connection or a
// constraint name, isn't something they can act on, so it stays generic.
const FALLBACK = "We couldn't submit your report. Please try again.";

export function reportErrorMessage(error: unknown): string {
  const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown };
  return code === 'P0001' && typeof message === 'string' && message ? message : FALLBACK;
}
