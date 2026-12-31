// Accept compact Western course codes and common separators, then store one
// spelling. Null represents an optional field left empty (or cleared).
export function normalizeCourseCode(input: string): string | null {
  const match = /^([a-z]{2,12})[\s-]*([0-9]{4}[a-z]{0,2})$/i.exec(input.trim());
  return match ? `${match[1].toUpperCase()} ${match[2].toUpperCase()}` : null;
}
