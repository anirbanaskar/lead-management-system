import type { Scope } from "@/lib/auth/roles";

/**
 * Collects positional parameters while building a query, so values are never concatenated
 * into SQL text:  const p = new SqlParams(); where.push(`l.centre_id = ${p.add(id)}`)
 * Only fixed, whitelisted identifiers (column names from code) are ever interpolated.
 */
export class SqlParams {
  readonly values: unknown[] = [];
  add(value: unknown): string {
    this.values.push(value);
    return `$${this.values.length}`;
  }
}

/** Row-level visibility for leads (alias `l` by default). Every lead query must AND this in. */
export function leadScopeSql(scope: Scope, p: SqlParams, alias = "l"): string {
  switch (scope.kind) {
    case "all":
      return "TRUE";
    case "centres":
      return `${alias}.centre_id = ANY(${p.add(scope.centreIds)}::uuid[])`;
    case "own":
      return `${alias}.assigned_to = ${p.add(scope.userId)}`;
  }
}

/** JS-side twin of leadScopeSql, for a lead already loaded. */
export function leadInScope(scope: Scope, lead: { assignedTo: string | null; centreId: string | null }): boolean {
  switch (scope.kind) {
    case "all":
      return true;
    case "centres":
      return lead.centreId !== null && scope.centreIds.includes(lead.centreId);
    case "own":
      return lead.assignedTo === scope.userId;
  }
}

/** Postgres error helpers. */
export const isUniqueViolation = (err: unknown, constraint?: string) =>
  typeof err === "object" &&
  err !== null &&
  (err as { code?: string }).code === "23505" &&
  (!constraint || (err as { constraint?: string }).constraint === constraint);

export const isForeignKeyViolation = (err: unknown) =>
  typeof err === "object" && err !== null && (err as { code?: string }).code === "23503";
