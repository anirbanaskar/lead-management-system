import { db, type Queryable } from "@/lib/db/pool";

/** Lead state needed to log a call, locked FOR UPDATE inside the transaction. */
export interface LeadForCall {
  id: string;
  fullName: string;
  assignedTo: string | null;
  centreId: string | null;
  isClosed: boolean;
  nextFollowUpAt: Date | null;
  consecutiveNotConnected: number;
  stage: { id: string; kind: "open" | "won" | "lost"; sortOrder: number; code: string | null };
}

export async function lockLeadForCall(tx: Queryable, id: string): Promise<LeadForCall | null> {
  const { rows } = await tx.query<LeadForCall>(
    `SELECT l.id, l.full_name AS "fullName", l.assigned_to AS "assignedTo", l.centre_id AS "centreId",
            l.is_closed AS "isClosed", l.next_follow_up_at AS "nextFollowUpAt",
            l.consecutive_not_connected AS "consecutiveNotConnected",
            json_build_object('id', st.id, 'kind', st.kind, 'sortOrder', st.sort_order, 'code', st.code) AS stage
       FROM leads l JOIN pipeline_stages st ON st.id = l.current_stage_id
      WHERE l.id = $1
      FOR UPDATE OF l`,
    [id],
  );
  return rows[0] ?? null;
}

export interface StatusForCall {
  id: string;
  name: string;
  code: string | null;
  category: string;
  requiresFollowUp: boolean;
  isTerminal: boolean;
  countsAsConnected: boolean;
  isActive: boolean;
  mappedStage: { id: string; kind: "open" | "won" | "lost"; sortOrder: number; code: string | null } | null;
}

export async function getStatusForCall(id: string, q: Queryable = db): Promise<StatusForCall | null> {
  const { rows } = await q.query<StatusForCall>(
    `SELECT cs.id, cs.name, cs.code, cs.category, cs.requires_follow_up AS "requiresFollowUp",
            cs.is_terminal AS "isTerminal", cs.counts_as_connected AS "countsAsConnected", cs.is_active AS "isActive",
            CASE WHEN st.id IS NULL THEN NULL
                 ELSE json_build_object('id', st.id, 'kind', st.kind, 'sortOrder', st.sort_order, 'code', st.code) END
              AS "mappedStage"
       FROM call_statuses cs LEFT JOIN pipeline_stages st ON st.id = cs.maps_to_stage_id AND st.is_active
      WHERE cs.id = $1`,
    [id],
  );
  return rows[0] ?? null;
}

export async function getStageRef(
  where: { id?: string; code?: string },
  q: Queryable = db,
): Promise<{ id: string; kind: "open" | "won" | "lost"; sortOrder: number; code: string | null } | null> {
  const { rows } = await q.query<{ id: string; kind: "open" | "won" | "lost"; sortOrder: number; code: string | null }>(
    `SELECT id, kind, sort_order AS "sortOrder", code FROM pipeline_stages
      WHERE ($1::uuid IS NOT NULL AND id = $1) OR ($2::text IS NOT NULL AND code = $2)
      LIMIT 1`,
    [where.id ?? null, where.code ?? null],
  );
  return rows[0] ?? null;
}

export interface ExistingCall {
  id: string;
  leadId: string;
  counsellorId: string;
}

/** Idempotency: the same client_call_id never creates a second call. */
export async function findCallByClientId(clientCallId: string, q: Queryable = db): Promise<ExistingCall | null> {
  const { rows } = await q.query<ExistingCall>(
    `SELECT id, lead_id AS "leadId", counsellor_id AS "counsellorId" FROM calls WHERE client_call_id = $1`,
    [clientCallId],
  );
  return rows[0] ?? null;
}

export interface InsertCallInput {
  clientCallId: string;
  leadId: string;
  counsellorId: string;
  calledAt: Date;
  statusId: string;
  isConnected: boolean;
  durationSeconds: number | null;
  durationIsApproximate: boolean;
  remarks: string;
  stageBefore: string;
  stageAfter: string;
  nextFollowUpAt: Date | null;
  followUpDueAt: Date | null;
  sourceOfLog: "manual" | "device_calllog";
  deviceMeta: Record<string, unknown> | null;
}

export async function insertCall(tx: Queryable, c: InsertCallInput): Promise<{ id: string; loggedAt: Date }> {
  const { rows } = await tx.query<{ id: string; loggedAt: Date }>(
    `INSERT INTO calls (client_call_id, lead_id, counsellor_id, called_at, status_id, is_connected, duration_seconds,
                        duration_is_approximate, remarks, stage_before, stage_after, next_follow_up_at,
                        follow_up_due_at, source_of_log, device_meta)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
     RETURNING id, logged_at AS "loggedAt"`,
    [
      c.clientCallId,
      c.leadId,
      c.counsellorId,
      c.calledAt,
      c.statusId,
      c.isConnected,
      c.durationSeconds,
      c.durationIsApproximate,
      c.remarks,
      c.stageBefore,
      c.stageAfter,
      c.nextFollowUpAt,
      c.followUpDueAt,
      c.sourceOfLog,
      c.deviceMeta ? JSON.stringify(c.deviceMeta) : null,
    ],
  );
  return rows[0];
}

/**
 * Lead bookkeeping after a call: status, remark, follow-up, counters, open/closed,
 * clears "unattended". Stage is set separately (with history) when it changes.
 */
export async function applyCallToLead(
  tx: Queryable,
  u: {
    leadId: string;
    statusId: string;
    remarks: string;
    calledAt: Date;
    isConnected: boolean;
    notConnectedCategory: boolean;
    nextFollowUpAt: Date | null;
    closes: boolean;
    priority: "hot" | "warm" | "cold" | null;
    admitted: boolean;
  },
): Promise<void> {
  await tx.query(
    `UPDATE leads SET
        last_status_id = $2,
        last_remarks = $3,
        next_follow_up_at = $4,
        total_calls = total_calls + 1,
        connected_calls = connected_calls + CASE WHEN $5 THEN 1 ELSE 0 END,
        consecutive_not_connected = CASE WHEN $6 THEN consecutive_not_connected + 1 ELSE 0 END,
        first_called_at = COALESCE(first_called_at, $7),
        last_called_at = GREATEST(COALESCE(last_called_at, $7), $7),
        last_contacted_at = CASE WHEN $5 THEN GREATEST(COALESCE(last_contacted_at, $7), $7) ELSE last_contacted_at END,
        needs_attention_since = NULL,
        is_closed = $8,
        closed_at = CASE WHEN $8 THEN COALESCE(closed_at, now()) ELSE NULL END,
        priority = COALESCE($9, priority),
        admission_date = CASE WHEN $10 THEN COALESCE(admission_date, ($7::timestamptz AT TIME ZONE 'Asia/Kolkata')::date)
                              ELSE admission_date END
      WHERE id = $1`,
    [
      u.leadId,
      u.statusId,
      u.remarks,
      u.nextFollowUpAt,
      u.isConnected,
      u.notConnectedCategory,
      u.calledAt,
      u.closes,
      u.priority,
      u.admitted,
    ],
  );
}

/** Stage only (history is written by the caller). */
export async function setStageOnly(tx: Queryable, leadId: string, stageId: string): Promise<void> {
  await tx.query(`UPDATE leads SET current_stage_id = $2, stage_changed_at = now() WHERE id = $1`, [leadId, stageId]);
}

/** Last open stage the lead was in before it closed (for "Reopen"). */
export async function lastOpenStage(tx: Queryable, leadId: string): Promise<string | null> {
  const { rows } = await tx.query<{ id: string }>(
    `SELECT sh.to_stage_id AS id
       FROM stage_history sh JOIN pipeline_stages st ON st.id = sh.to_stage_id
      WHERE sh.lead_id = $1 AND st.kind = 'open' AND st.is_active
      ORDER BY sh.changed_at DESC LIMIT 1`,
    [leadId],
  );
  return rows[0]?.id ?? null;
}

/** Reopen: back to an open stage and into the Unattended queue. */
export async function reopenLeadRow(tx: Queryable, leadId: string, stageId: string): Promise<void> {
  await tx.query(
    `UPDATE leads SET is_closed = false, closed_at = NULL, needs_attention_since = now(),
            stage_changed_at = CASE WHEN current_stage_id <> $2 THEN now() ELSE stage_changed_at END,
            current_stage_id = $2
      WHERE id = $1`,
    [leadId, stageId],
  );
}
