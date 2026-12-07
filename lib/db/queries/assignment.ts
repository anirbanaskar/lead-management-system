import { pickRoundRobin } from "@/lib/domain/assignment";
import { db, type Queryable } from "@/lib/db/pool";

/**
 * Who gets the next lead. Call inside a transaction: candidate rows are locked FOR UPDATE,
 * so two leads arriving at once for the same centre can't both go to the same person.
 * clock_timestamp() (not now()) so successive picks in one transaction keep rotating.
 *
 * Order: first matching active assignment rule (by priority, then most specific) →
 *        active Callers of the lead's centre → nobody (Unassigned queue).
 */
export interface AssigneeChoice {
  userId: string;
  reason: "auto_rule" | "auto_round_robin";
}

interface Candidate {
  rowId: string;
  userId: string;
  lastAssignedAt: Date | null;
  joinedAt: Date;
}

export async function chooseAssignee(
  tx: Queryable,
  lead: { centreId: string | null; programId: string | null; sourceId: string | null },
  opts: { excludeUserIds?: string[] } = {},
): Promise<AssigneeChoice | null> {
  const exclude = opts.excludeUserIds ?? [];

  const { rows: rules } = await tx.query<{ id: string }>(
    `SELECT id FROM assignment_rules
      WHERE is_active
        AND (centre_id IS NULL OR centre_id = $1)
        AND (program_id IS NULL OR program_id = $2)
        AND (source_id IS NULL OR source_id = $3)
      ORDER BY priority,
               (centre_id IS NOT NULL)::int + (program_id IS NOT NULL)::int + (source_id IS NOT NULL)::int DESC,
               created_at`,
    [lead.centreId, lead.programId, lead.sourceId],
  );

  for (const rule of rules) {
    const { rows } = await tx.query<Candidate>(
      `SELECT m.id AS "rowId", m.user_id AS "userId", m.last_assigned_at AS "lastAssignedAt", u.created_at AS "joinedAt"
         FROM assignment_rule_members m
         JOIN users u ON u.id = m.user_id AND u.is_active AND u.role = 'caller'
        WHERE m.rule_id = $1 AND NOT (m.user_id = ANY($2::uuid[]))
        FOR UPDATE OF m`,
      [rule.id, exclude],
    );
    const pick = pickRoundRobin(rows);
    if (pick) {
      await tx.query(`UPDATE assignment_rule_members SET last_assigned_at = clock_timestamp() WHERE id = $1`, [
        pick.rowId,
      ]);
      return { userId: pick.userId, reason: "auto_rule" };
    }
  }

  if (!lead.centreId) return null;
  const { rows } = await tx.query<Candidate>(
    `SELECT uc.id AS "rowId", uc.user_id AS "userId", uc.last_assigned_at AS "lastAssignedAt", u.created_at AS "joinedAt"
       FROM user_centres uc
       JOIN users u ON u.id = uc.user_id AND u.is_active AND u.role = 'caller'
      WHERE uc.centre_id = $1 AND NOT (uc.user_id = ANY($2::uuid[]))
      FOR UPDATE OF uc`,
    [lead.centreId, exclude],
  );
  const pick = pickRoundRobin(rows);
  if (!pick) return null;
  await tx.query(`UPDATE user_centres SET last_assigned_at = clock_timestamp() WHERE id = $1`, [pick.rowId]);
  return { userId: pick.userId, reason: "auto_round_robin" };
}

// ---------------------------------------------------------------------------
// Assignment rules (settings)
// ---------------------------------------------------------------------------

export interface AssignmentRule {
  id: string;
  name: string;
  centreId: string | null;
  centreName: string | null;
  programId: string | null;
  programName: string | null;
  sourceId: string | null;
  sourceName: string | null;
  priority: number;
  isActive: boolean;
  members: { userId: string; name: string; isActive: boolean }[];
}

export async function listAssignmentRules(q: Queryable = db): Promise<AssignmentRule[]> {
  const { rows } = await q.query<AssignmentRule>(
    `SELECT r.id, r.name, r.centre_id AS "centreId", c.name AS "centreName", r.program_id AS "programId",
            p.name AS "programName", r.source_id AS "sourceId", s.name AS "sourceName", r.priority,
            r.is_active AS "isActive",
            COALESCE((SELECT json_agg(json_build_object('userId', u.id, 'name', u.name, 'isActive', u.is_active) ORDER BY u.name)
                        FROM assignment_rule_members m JOIN users u ON u.id = m.user_id
                       WHERE m.rule_id = r.id), '[]') AS members
       FROM assignment_rules r
       LEFT JOIN centres c ON c.id = r.centre_id
       LEFT JOIN programs p ON p.id = r.program_id
       LEFT JOIN lead_sources s ON s.id = r.source_id
      ORDER BY r.is_active DESC, r.priority, r.name`,
  );
  return rows;
}

export interface RuleInput {
  name: string;
  centreId: string | null;
  programId: string | null;
  sourceId: string | null;
  priority: number;
  isActive: boolean;
  memberIds: string[];
}

export async function upsertAssignmentRule(
  tx: Queryable,
  id: string | null,
  r: RuleInput,
  by: string,
): Promise<string> {
  let ruleId = id;
  if (ruleId) {
    await tx.query(
      `UPDATE assignment_rules SET name=$2, centre_id=$3, program_id=$4, source_id=$5, priority=$6, is_active=$7 WHERE id=$1`,
      [ruleId, r.name, r.centreId, r.programId, r.sourceId, r.priority, r.isActive],
    );
  } else {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO assignment_rules (name, centre_id, program_id, source_id, priority, is_active, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [r.name, r.centreId, r.programId, r.sourceId, r.priority, r.isActive, by],
    );
    ruleId = rows[0].id;
  }
  // Keep existing members (and their rotation position); add new; drop removed.
  await tx.query(`DELETE FROM assignment_rule_members WHERE rule_id = $1 AND NOT (user_id = ANY($2::uuid[]))`, [
    ruleId,
    r.memberIds,
  ]);
  await tx.query(
    `INSERT INTO assignment_rule_members (rule_id, user_id) SELECT $1, unnest($2::uuid[])
     ON CONFLICT (rule_id, user_id) DO NOTHING`,
    [ruleId, r.memberIds],
  );
  return ruleId;
}
