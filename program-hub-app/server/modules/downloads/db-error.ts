/** Drizzle wraps PostgreSQL errors in a query error; inspect its cause chain. */
export function isUniqueConstraintError(error: unknown): boolean {
  let current = error;
  const seen = new Set<unknown>();
  while (current !== null && typeof current === 'object' && !seen.has(current)) {
    seen.add(current);
    if ('code' in current && current.code === '23505') return true;
    current = 'cause' in current ? current.cause : undefined;
  }
  return false;
}
