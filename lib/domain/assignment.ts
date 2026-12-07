/**
 * Round-robin choice. Each candidate carries the time it last received a lead; the one that
 * has waited longest (never-assigned first) gets the next lead. Ties break on who joined first,
 * then id, so the order is deterministic. Adding or deactivating a caller never skips anyone.
 */
export interface RoundRobinCandidate {
  userId: string;
  lastAssignedAt: Date | string | null;
  joinedAt: Date | string;
}

const time = (d: Date | string | null) => (d === null ? Number.NEGATIVE_INFINITY : new Date(d).getTime());

export function pickRoundRobin<T extends RoundRobinCandidate>(candidates: T[]): T | null {
  if (candidates.length === 0) return null;
  return [...candidates].sort(
    (a, b) =>
      time(a.lastAssignedAt) - time(b.lastAssignedAt) ||
      time(a.joinedAt) - time(b.joinedAt) ||
      a.userId.localeCompare(b.userId),
  )[0];
}

/**
 * Distribute `count` leads across candidates in round-robin order (bulk reassignment).
 * Returns the chosen userId per lead, and mutates nothing.
 */
export function distributeRoundRobin<T extends RoundRobinCandidate>(candidates: T[], count: number): string[] {
  const pool = candidates.map((c) => ({ ...c }));
  const out: string[] = [];
  let tick = Date.now();
  for (let i = 0; i < count; i++) {
    const next = pickRoundRobin(pool);
    if (!next) break;
    out.push(next.userId);
    next.lastAssignedAt = new Date(++tick);
  }
  return out;
}
