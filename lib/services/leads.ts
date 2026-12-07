import "server-only";
import { isAdminRole, scopeFor } from "@/lib/auth/roles";
import type { SessionUser } from "@/lib/auth/session";
import type { Queryable } from "@/lib/db/pool";
import { chooseAssignee } from "@/lib/db/queries/assignment";
import { diffObjects, writeAudit } from "@/lib/db/queries/audit";
import {
  findLeadByPhone,
  getLeadEditable,
  insertAssignmentHistory,
  insertIntake,
  insertLead,
  insertLeadEvent,
  insertNote,
  insertStageHistory,
  lockLead,
  lockLeads,
  setLeadAssignee,
  setLeadStage,
  updateLeadDetails,
  type DuplicateMatch,
  type LeadCore,
} from "@/lib/db/queries/leads";
import { insertNotification } from "@/lib/db/queries/notifications";
import { enqueueLeadUpserts, enqueueOutbox } from "@/lib/db/queries/outbox";
import { getStageByCode, getStageById } from "@/lib/db/queries/taxonomy";
import { leadInScope, isUniqueViolation } from "@/lib/db/sql";
import { withTransaction } from "@/lib/db/tx";
import { formatPhone } from "@/lib/domain/phone";
import { HttpError, badRequest, conflict, forbidden, notFound } from "@/lib/errors";
import { assertAssignableCaller, assertCentreAllowed } from "@/lib/services/access";
import type { CreateLeadInput, UpdateLeadInput } from "@/lib/validation/leads";

/** 409 body for a duplicate phone: enough to show "already exists → open it". */
export function duplicateError(actor: SessionUser, match: DuplicateMatch): HttpError {
  const canView = leadInScope(scopeFor(actor), match);
  return conflict(`A lead with ${formatPhone(match.phone)} already exists.`, {
    duplicate: {
      id: match.id,
      fullName: match.fullName,
      phone: match.phone,
      stageName: match.stageName,
      assigneeName: match.assigneeName,
      centreName: match.centreName,
      createdAt: match.createdAt,
      canView,
    },
  });
}

async function lockLeadInScope(tx: Queryable, actor: SessionUser, id: string): Promise<LeadCore> {
  const lead = await lockLead(tx, id);
  // Same 404 for "doesn't exist" and "not yours", so ids can't be probed.
  if (!lead || !leadInScope(scopeFor(actor), lead)) throw notFound("Lead not found.");
  return lead;
}

// ---------------------------------------------------------------------------
// Create
// ---------------------------------------------------------------------------

export async function createLead(
  actor: SessionUser,
  input: CreateLeadInput,
  meta: { ip: string | null },
): Promise<{ id: string; assignedTo: string | null }> {
  assertCentreAllowed(actor, input.centreId);

  const existing = await findLeadByPhone(input.phone);
  if (existing) throw duplicateError(actor, existing);

  // Decide the owner before the transaction where it needs no lock.
  let fixedAssignee: string | null | undefined; // undefined = auto inside the transaction
  let reason: "manual" | "auto_round_robin" | "auto_rule" = "manual";
  if (actor.role === "caller") fixedAssignee = actor.id;
  else if (input.assignTo === "unassigned") fixedAssignee = null;
  else if (input.assignTo !== "auto") fixedAssignee = (await assertAssignableCaller(actor, input.assignTo)).id;

  try {
    return await withTransaction(async (tx) => {
      const stage = await getStageByCode("new", tx);
      if (!stage) throw new Error("Pipeline stage 'new' is missing");

      let assignedTo = fixedAssignee ?? null;
      if (fixedAssignee === undefined) {
        const choice = await chooseAssignee(tx, {
          centreId: input.centreId,
          programId: input.programId,
          sourceId: input.sourceId,
        });
        assignedTo = choice?.userId ?? null;
        if (choice) reason = choice.reason;
      }

      const lead = await insertLead(tx, {
        fullName: input.fullName,
        phone: input.phone,
        altPhone: input.altPhone,
        email: input.email,
        city: input.city,
        state: input.state,
        centreId: input.centreId,
        classId: input.classId,
        programId: input.programId,
        schoolName: input.schoolName,
        board: input.board,
        medium: input.medium,
        marksPercentage: input.marksPercentage,
        parentName: input.parentName,
        parentPhone: input.parentPhone,
        sourceId: input.sourceId,
        priority: input.priority,
        currentStageId: stage.id,
        assignedTo,
        createdBy: actor.id,
      });

      const history = await insertStageHistory(tx, {
        leadId: lead.id,
        fromStageId: null,
        toStageId: stage.id,
        changedBy: actor.id,
        reason: "created",
      });
      const intakeId = await insertIntake(tx, {
        channel: "manual",
        leadId: lead.id,
        outcome: "created",
        payload: { createdBy: actor.id },
      });
      await insertLeadEvent(tx, {
        leadId: lead.id,
        type: "created",
        actorId: actor.id,
        intakeId,
        payload: { channel: "manual" },
      });

      if (assignedTo) {
        await insertAssignmentHistory(tx, {
          leadId: lead.id,
          fromUserId: null,
          toUserId: assignedTo,
          assignedBy: actor.id,
          reason,
        });
        if (assignedTo !== actor.id) {
          await insertNotification(tx, {
            userId: assignedTo,
            type: "lead_assigned",
            leadId: lead.id,
            title: `New lead: ${input.fullName}`,
            body: `Assigned by ${actor.name}`,
          });
        }
      }
      if (input.remarks) await insertNote(tx, lead.id, actor.id, input.remarks);

      await writeAudit(tx, { actorId: actor.id, entityType: "lead", entityId: lead.id, action: "create", ip: meta.ip });
      await enqueueOutbox(tx, "lead", lead.id);
      await enqueueOutbox(tx, "stage_history", history.id, { leadId: lead.id, toStageId: stage.id, reason: "created" });
      return { id: lead.id, assignedTo };
    });
  } catch (err) {
    if (isUniqueViolation(err, "leads_phone_uq")) {
      const match = await findLeadByPhone(input.phone);
      if (match) throw duplicateError(actor, match);
    }
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Update details
// ---------------------------------------------------------------------------

export async function updateLead(
  actor: SessionUser,
  id: string,
  changes: UpdateLeadInput,
  meta: { ip: string | null },
): Promise<{ changed: string[] }> {
  if (changes.centreId !== undefined) assertCentreAllowed(actor, changes.centreId);
  if (changes.sourceId !== undefined && !isAdminRole(actor.role)) delete changes.sourceId;

  try {
    return await withTransaction(async (tx) => {
      const lead = await lockLeadInScope(tx, actor, id);
      if (changes.phone && changes.phone !== lead.phone) {
        const other = await findLeadByPhone(changes.phone, tx);
        if (other && other.id !== id) throw duplicateError(actor, other);
      }

      const before = (await getLeadEditable(tx, id)) ?? {};
      if (before.marksPercentage != null) before.marksPercentage = Number(before.marksPercentage);
      const diff = diffObjects(before, changes as Record<string, unknown>);
      const changed = Object.keys(diff);
      if (changed.length === 0) return { changed };

      await updateLeadDetails(tx, id, changes);
      await insertLeadEvent(tx, { leadId: id, type: "updated", actorId: actor.id, payload: { fields: changed } });
      await writeAudit(tx, {
        actorId: actor.id,
        entityType: "lead",
        entityId: id,
        action: "update",
        diff,
        ip: meta.ip,
      });
      await enqueueOutbox(tx, "lead", id);
      return { changed };
    });
  } catch (err) {
    if (isUniqueViolation(err, "leads_phone_uq") && changes.phone) {
      const match = await findLeadByPhone(changes.phone);
      if (match) throw duplicateError(actor, match);
    }
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Stage (Admins; Callers move stages only through call statuses in Milestone 3)
// ---------------------------------------------------------------------------

async function applyStage(
  tx: Queryable,
  actor: SessionUser,
  lead: LeadCore,
  stage: { id: string; kind: string },
  reason: "manual" | "bulk",
  note: string | null,
): Promise<boolean> {
  if (lead.currentStageId === stage.id) return false;
  await setLeadStage(tx, lead.id, stage.id, stage.kind);
  const h = await insertStageHistory(tx, {
    leadId: lead.id,
    fromStageId: lead.currentStageId,
    toStageId: stage.id,
    changedBy: actor.id,
    reason,
  });
  if (lead.isClosed && stage.kind === "open") {
    await insertLeadEvent(tx, { leadId: lead.id, type: "reopened", actorId: actor.id, payload: { via: "stage" } });
  }
  if (note) await insertNote(tx, lead.id, actor.id, note);
  await enqueueOutbox(tx, "stage_history", h.id, {
    leadId: lead.id,
    fromStageId: lead.currentStageId,
    toStageId: stage.id,
    reason,
  });
  return true;
}

export async function changeLeadStage(
  actor: SessionUser,
  id: string,
  stageId: string,
  note: string | null,
  meta: { ip: string | null },
): Promise<{ changed: boolean }> {
  if (!isAdminRole(actor.role)) throw forbidden("Only Admins can change the stage directly.");
  const stage = await getStageById(stageId);
  if (!stage) throw badRequest("Unknown stage.");
  return withTransaction(async (tx) => {
    const lead = await lockLeadInScope(tx, actor, id);
    const changed = await applyStage(tx, actor, lead, stage, "manual", note);
    if (changed) {
      await writeAudit(tx, {
        actorId: actor.id,
        entityType: "lead",
        entityId: id,
        action: "stage_change",
        diff: { stage: [lead.currentStageId, stage.id] },
        ip: meta.ip,
      });
      await enqueueOutbox(tx, "lead", id);
    }
    return { changed };
  });
}

export async function bulkChangeStage(
  actor: SessionUser,
  leadIds: string[],
  stageId: string,
  meta: { ip: string | null },
): Promise<{ updated: number }> {
  if (!isAdminRole(actor.role)) throw forbidden();
  const stage = await getStageById(stageId);
  if (!stage) throw badRequest("Unknown stage.");
  return withTransaction(async (tx) => {
    const leads = await lockLeadsInScope(tx, actor, leadIds);
    const changedIds: string[] = [];
    for (const lead of leads) if (await applyStage(tx, actor, lead, stage, "bulk", null)) changedIds.push(lead.id);
    await enqueueLeadUpserts(tx, changedIds);
    await writeAudit(tx, {
      actorId: actor.id,
      entityType: "lead",
      action: "bulk_stage_change",
      diff: { stageId, leadIds: changedIds },
      ip: meta.ip,
    });
    return { updated: changedIds.length };
  });
}

// ---------------------------------------------------------------------------
// Assignment
// ---------------------------------------------------------------------------

async function lockLeadsInScope(tx: Queryable, actor: SessionUser, ids: string[]): Promise<LeadCore[]> {
  const unique = [...new Set(ids)];
  const leads = await lockLeads(tx, unique);
  const scope = scopeFor(actor);
  if (leads.length !== unique.length || leads.some((l) => !leadInScope(scope, l))) {
    throw notFound("Some of the selected leads were not found or are outside your centres.");
  }
  return leads;
}

export type AssignMode = { mode: "user"; userId: string } | { mode: "round_robin" } | { mode: "unassign" };

/**
 * Assign / reassign leads. Used for single, bulk and deactivation reassignment.
 * Round-robin picks per lead from its own centre (and rules), skipping `excludeUserIds`.
 */
export async function assignLeadsTx(
  tx: Queryable,
  actor: SessionUser,
  leads: Pick<LeadCore, "id" | "fullName" | "centreId" | "programId" | "sourceId" | "assignedTo">[],
  how: AssignMode,
  reason: "manual" | "bulk" | "deactivation",
  opts: { excludeUserIds?: string[] } = {},
): Promise<{ updated: number; leftUnassigned: number }> {
  const byTarget = new Map<string | null, typeof leads>();
  let leftUnassigned = 0;
  for (const lead of leads) {
    let target: string | null;
    if (how.mode === "user") target = how.userId;
    else if (how.mode === "unassign") target = null;
    else {
      const choice = await chooseAssignee(tx, lead, { excludeUserIds: opts.excludeUserIds });
      target = choice?.userId ?? null;
      if (!target) leftUnassigned++;
    }
    if (target === lead.assignedTo) continue;
    byTarget.set(target, [...(byTarget.get(target) ?? []), lead]);
  }

  let updated = 0;
  for (const [target, group] of byTarget) {
    const ids = group.map((l) => l.id);
    await setLeadAssignee(tx, ids, target);
    for (const lead of group) {
      await insertAssignmentHistory(tx, {
        leadId: lead.id,
        fromUserId: lead.assignedTo,
        toUserId: target,
        assignedBy: actor.id,
        reason,
      });
    }
    if (target && target !== actor.id) {
      await insertNotification(tx, {
        userId: target,
        type: "lead_assigned",
        leadId: group.length === 1 ? group[0].id : null,
        title: group.length === 1 ? `Lead assigned: ${group[0].fullName}` : `${group.length} leads assigned to you`,
        body: `By ${actor.name}`,
      });
    }
    await enqueueLeadUpserts(tx, ids);
    updated += ids.length;
  }
  return { updated, leftUnassigned };
}

export async function assignLeads(
  actor: SessionUser,
  leadIds: string[],
  how: AssignMode,
  meta: { ip: string | null },
): Promise<{ updated: number; leftUnassigned: number }> {
  if (!isAdminRole(actor.role)) throw forbidden("Only Admins can assign leads.");
  if (how.mode === "user") await assertAssignableCaller(actor, how.userId);
  return withTransaction(async (tx) => {
    const leads = await lockLeadsInScope(tx, actor, leadIds);
    const result = await assignLeadsTx(tx, actor, leads, how, leadIds.length > 1 ? "bulk" : "manual");
    await writeAudit(tx, {
      actorId: actor.id,
      entityType: "lead",
      entityId: leadIds.length === 1 ? leadIds[0] : null,
      action: leadIds.length > 1 ? "bulk_assign" : "assign",
      diff: { ...how, count: result.updated },
      ip: meta.ip,
    });
    return result;
  });
}

// ---------------------------------------------------------------------------
// Notes
// ---------------------------------------------------------------------------

export async function addNote(actor: SessionUser, leadId: string, body: string): Promise<{ id: string }> {
  return withTransaction(async (tx) => {
    await lockLeadInScope(tx, actor, leadId);
    const id = await insertNote(tx, leadId, actor.id, body);
    return { id };
  });
}

/** Scope check for reads (detail page, timeline). */
export async function assertLeadVisible(
  actor: SessionUser,
  lead: { assignedTo: string | null; centreId: string | null } | null,
) {
  if (!lead || !leadInScope(scopeFor(actor), lead)) throw notFound("Lead not found.");
}
