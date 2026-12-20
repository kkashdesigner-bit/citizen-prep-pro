// Minimal offline assertions for Deno unit tests (no remote or node: imports).
export function is<T>(actual: T, expected: T, msg = ''): void {
  if (!Object.is(actual, expected)) {
    throw new Error(`${msg ? msg + ': ' : ''}expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

function canonical(v: unknown): string {
  return JSON.stringify(v, (_k, val) =>
    val && typeof val === 'object' && !Array.isArray(val)
      ? Object.fromEntries(Object.entries(val as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)))
      : val);
}

export function eq(actual: unknown, expected: unknown, msg = ''): void {
  const a = canonical(actual), e = canonical(expected);
  if (a !== e) throw new Error(`${msg ? msg + ': ' : ''}expected ${e}, got ${a}`);
}
