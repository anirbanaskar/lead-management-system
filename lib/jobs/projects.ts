import "server-only";
import { currentProjectId, withProject } from "@/lib/db/pool";
import { activeProjectIds } from "@/lib/db/queries/projects";
import { logger } from "@/lib/logger";

export { activeProjectIds, firstProjectId } from "@/lib/db/queries/projects";

/**
 * Background work runs once per project (Milestone 10): each project's reminders, WhatsApp
 * sending and Sheets backup see only that project's rows.
 */

/** Runs `fn` for every active project in turn. One project failing doesn't stop the others. */
export async function forEachProject(label: string, fn: (projectId: string) => Promise<void>): Promise<void> {
  for (const id of await activeProjectIds()) {
    await withProject(id, () => fn(id)).catch((err) =>
      logger.error(`${label} failed for a project`, { projectId: id, err: String(err) }),
    );
  }
}

/**
 * Wraps a job so it runs for the current project, at most once at a time per project
 * (overlapping calls for the same project share the run). Throws when no project is set.
 */
export function oncePerProject<A extends unknown[], T>(fn: (...args: A) => Promise<T>): (...args: A) => Promise<T> {
  const running = new Map<string, Promise<T>>();
  return async (...args: A) => {
    const projectId = await currentProjectId();
    if (!projectId) throw new Error("This job needs a project.");
    let run = running.get(projectId);
    if (!run) {
      run = withProject(projectId, () => fn(...args)).finally(() => running.delete(projectId));
      running.set(projectId, run);
    }
    return run;
  };
}
