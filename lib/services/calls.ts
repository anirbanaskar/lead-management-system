import "server-only";
import { isAdminRole, scopeFor } from "@/lib/auth/roles";
import type { SessionUser } from "@/lib/auth/session";
import { diffObjects, writeAudit } from "@/lib/db/queries/audit";
import {
  applyCallToLead,
  findCallByClientId,
  getStageRef,
  getStatusForCall,
  insertCall,
  lastOpenStage,
  lockLeadForCall,
  reopenLeadRow,
  setStageOnly,
} from "@/lib/db/queries/calls";
import {
  getLeadEditable,
  insertLeadEvent,
  insertNote,
  insertStageHistory,
  updateLeadDetails,
} from "@/lib/db/queries/leads";
import { enqueueOutbox } from "@/lib/db/queries/outbox";
import { getSetting } from "@/lib/db/queries/settings";
import { leadInScope, isUniqueViolation } from "@/lib/db/sql";
import { withTransaction } from "@/lib/db/tx";
import { decideStageAfterCall } from "@/lib/domain/stage-rules";
import { badRequest, forbidden, notFound } from "@/lib/errors";
import { assertCentreAllowed } from "@/lib/services/access";
import type { LogCallInput } from "@/lib/validation/calls";

export interface LogCallResult {
  callId: string;
  duplicate: boolean;
  stageChanged: boolean;
  closed: boolean;
  consecutiveNotConnected?: number;
}

const MINUTE = 60_000;

/**
 * Log one call. Everything happens in ONE transaction:
 *   call row → lead counters / status / follow-up / open-closed → stage + stage_history (if changed)
 *   → optional inline detail edits → audit_log → sync_outbox rows.
 * Retrying with the same clientCallId returns the first result instead of logging twice.
 */
export async function logCall(
  actor: SessionUser,
  input: LogCallInput,
  meta: { ip: string | null },
): Promise<LogCallResult> {
  const now = Date.now();
  if (input.calledAt.getTime() > now + 5 * MINUTE) throw badRequest("The call time is in the future.");
  if (input.calledAt.getTime() < now - 7 * 24 * 60 * MINUTE)
    throw badRequest("Calls older than 7 days can't be logged.");
  if (input.stageId && !isAdminRole(actor.role)) throw forbidden("Only Admins can set the stage directly.");
  if (input.details?.centreId) assertCentreAllowed(actor, input.details.centreId);

  const existing = await findCallByClientId(input.clientCallId);
  if (existing) {
    if (existing.counsellorId !== actor.id) throw badRequest("This call id was already used.");
    return { callId: existing.id, duplicate: true, stageChanged: false, closed: false };
  }

  const status = await getStatusForCall(input.statusId);
  if (!status || !status.isActive) throw badRequest("Pick a valid call status.");
  const nextFollowUpAt = status.isTerminal ? null : input.nextFollowUpAt;
  if (status.requiresFollowUp && !nextFollowUpAt) {
    throw badRequest("Set the next follow-up date and time.", {
      fieldErrors: { nextFollowUpAt: ["Required for this status"] },
    });
  }
  if (nextFollowUpAt) {
    if (nextFollowUpAt.getTime() < now - 5 * MINUTE) {
      throw badRequest("The follow-up time is in the past.", {
        fieldErrors: { nextFollowUpAt: ["Pick a future time"] },
      });
    }
    if (nextFollowUpAt.getTime() > now + 366 * 24 * 60 * MINUTE) {
      throw badRequest("Follow-ups can be at most a year ahead.", {
        fieldErrors: { nextFollowUpAt: ["Too far ahead"] },
      });
    }
  }

  const [forwardOnly, contacted, override] = await Promise.all([
    getSetting("auto_stage_forward_only"),
    getStageRef({ code: "contacted" }),
    input.stageId ? getStageRef({ id: input.stageId }) : Promise.resolve(null),
  ]);
  if (input.stageId && !override) throw badRequest("Unknown stage.");

  try {
    return await withTransaction(async (tx) => {
      const lead = await lockLeadForCall(tx, input.leadId);
      if (!lead || !leadInScope(scopeFor(actor), lead)) throw notFound("Lead not found.");

      const target = decideStageAfterCall({
        current: lead.stage,
        mapped: status.mappedStage,
        contacted,
        isConnected: status.countsAsConnected,
        isTerminal: status.isTerminal,
        forwardOnly,
        override,
      });
      const stageChanged = target.id !== lead.stage.id;
      const closes = status.isTerminal || target.kind !== "open";

      const call = await insertCall(tx, {
        clientCallId: input.clientCallId,
        leadId: lead.id,
        counsellorId: actor.id,
        calledAt: input.calledAt,
        statusId: status.id,
        isConnected: status.countsAsConnected,
        durationSeconds: input.durationSeconds,
        durationIsApproximate: input.sourceOfLog === "manual" ? true : input.durationIsApproximate,
        remarks: input.remarks,
        stageBefore: lead.stage.id,
        stageAfter: target.id,
        nextFollowUpAt,
        followUpDueAt: lead.nextFollowUpAt,
        sourceOfLog: input.sourceOfLog,
        deviceMeta: input.deviceMeta ?? null,
      });

      if (stageChanged) await setStageOnly(tx, lead.id, target.id);
      await applyCallToLead(tx, {
        leadId: lead.id,
        statusId: status.id,
        remarks: input.remarks,
        calledAt: input.calledAt,
        isConnected: status.countsAsConnected,
        notConnectedCategory: status.category === "not_connected",
        nextFollowUpAt,
        closes,
        priority: input.priority,
        admitted: target.kind === "won",
      });

      let historyId: string | null = null;
      if (stageChanged) {
        const h = await insertStageHistory(tx, {
          leadId: lead.id,
          fromStageId: lead.stage.id,
          toStageId: target.id,
          changedBy: actor.id,
          reason: "call",
          callId: call.id,
        });
        historyId = h.id;
      }
      if (lead.isClosed && !closes) {
        await insertLeadEvent(tx, { leadId: lead.id, type: "reopened", actorId: actor.id, payload: { via: "call" } });
      }

      // Optional inline edits from the log sheet (centre / class / program).
      let detailDiff: Record<string, unknown> = {};
      if (input.details && Object.keys(input.details).length) {
        const changes = Object.fromEntries(Object.entries(input.details).filter(([, v]) => v !== undefined));
        const before = (await getLeadEditable(tx, lead.id)) ?? {};
        detailDiff = diffObjects(before, changes);
        if (Object.keys(detailDiff).length) {
          await updateLeadDetails(tx, lead.id, changes);
          await insertLeadEvent(tx, {
            leadId: lead.id,
            type: "updated",
            actorId: actor.id,
            payload: { fields: Object.keys(detailDiff) },
          });
        }
      }

      await writeAudit(tx, {
        actorId: actor.id,
        entityType: "call",
        entityId: call.id,
        action: "log_call",
        diff: {
          leadId: lead.id,
          statusId: status.id,
          stage: stageChanged ? [lead.stage.id, target.id] : undefined,
          nextFollowUpAt: [lead.nextFollowUpAt, nextFollowUpAt],
          ...(Object.keys(detailDiff).length ? { details: detailDiff } : {}),
        },
        ip: meta.ip,
      });
      await enqueueOutbox(tx, "call", call.id, {
        leadId: lead.id,
        counsellorId: actor.id,
        statusId: status.id,
        calledAt: input.calledAt.toISOString(),
        remarks: input.remarks,
        stageBefore: lead.stage.id,
        stageAfter: target.id,
        nextFollowUpAt: nextFollowUpAt?.toISOString() ?? null,
        durationSeconds: input.durationSeconds,
      });
      await enqueueOutbox(tx, "lead", lead.id);
      if (historyId) {
        await enqueueOutbox(tx, "stage_history", historyId, {
          leadId: lead.id,
          fromStageId: lead.stage.id,
          toStageId: target.id,
          reason: "call",
        });
      }

      return {
        callId: call.id,
        duplicate: false,
        stageChanged,
        closed: closes,
        consecutiveNotConnected: status.category === "not_connected" ? lead.consecutiveNotConnected + 1 : 0,
      };
    });
  } catch (err) {
    // Two identical requests racing: the loser returns the winner's call.
    if (isUniqueViolation(err, "calls_client_call_id_key")) {
      const again = await findCallByClientId(input.clientCallId);
      if (again) return { callId: again.id, duplicate: true, stageChanged: false, closed: false };
    }
    throw err;
  }
}

/**
 * Reopen a closed lead (junk marked by mistake, a lost lead that came back…).
 * Restores the last open stage it was in, puts it back in the Unattended queue, keeps all history.
 * Admins, and the Caller who owns the lead.
 */
export async function reopenLead(actor: SessionUser, leadId: string, note: string | null, meta: { ip: string | null }) {
  return withTransaction(async (tx) => {
    const lead = await lockLeadForCall(tx, leadId);
    if (!lead || !leadInScope(scopeFor(actor), lead)) throw notFound("Lead not found.");
    if (!lead.isClosed) return { reopened: false };

    const restoreId = (await lastOpenStage(tx, leadId)) ?? (await getStageRef({ code: "contacted" }, tx))?.id;
    if (!restoreId) throw new Error("No open stage to restore");
    await reopenLeadRow(tx, leadId, restoreId);
    let historyId: string | null = null;
    if (restoreId !== lead.stage.id) {
      historyId = (
        await insertStageHistory(tx, {
          leadId,
          fromStageId: lead.stage.id,
          toStageId: restoreId,
          changedBy: actor.id,
          reason: "reopen",
        })
      ).id;
    }
    await insertLeadEvent(tx, { leadId, type: "reopened", actorId: actor.id, payload: { via: "manual", note } });
    if (note) await insertNote(tx, leadId, actor.id, note);
    await writeAudit(tx, { actorId: actor.id, entityType: "lead", entityId: leadId, action: "reopen", ip: meta.ip });
    await enqueueOutbox(tx, "lead", leadId);
    if (historyId) {
      await enqueueOutbox(tx, "stage_history", historyId, {
        leadId,
        fromStageId: lead.stage.id,
        toStageId: restoreId,
        reason: "reopen",
      });
    }
    return { reopened: true };
  });
}
