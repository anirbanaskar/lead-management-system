import "server-only";
import { safeEqual } from "@/lib/crypto";
import { asPlatform, db } from "@/lib/db/pool";
import { firstProjectId } from "@/lib/jobs/projects";

/**
 * Webhooks arrive without a session: these find which (active) project they belong to.
 * Lookups run across projects; everything after them runs inside withProject().
 */

/** Meta Lead Ads: the project that connected this Facebook Page. */
export async function projectForMetaPage(pageId: string): Promise<string | null> {
  const { rows } = await asPlatform(() =>
    db.query<{ projectId: string }>(
      `SELECT m.project_id AS "projectId" FROM meta_pages m JOIN projects p ON p.id = m.project_id
        WHERE m.page_id = $1 AND p.is_active`,
      [pageId],
    ),
  );
  return rows[0]?.projectId ?? null;
}

/** Google Ads lead forms: the project whose form has this key. */
export async function projectForGoogleKey(key: string): Promise<string | null> {
  const { rows } = await asPlatform(() =>
    db.query<{ projectId: string; googleKey: string }>(
      `SELECT f.project_id AS "projectId", f.google_key AS "googleKey"
         FROM integration_forms f JOIN projects p ON p.id = f.project_id
        WHERE f.platform = 'google_ads' AND f.google_key IS NOT NULL AND p.is_active`,
    ),
  );
  return rows.find((r) => safeEqual(r.googleKey, key))?.projectId ?? null;
}

/**
 * WhatsApp: the projects whose number is on this WhatsApp Business Account. Usually one; when
 * several numbers share an account each project keeps only its own number's messages.
 */
export async function projectsForWaba(wabaId: string): Promise<string[]> {
  const { rows } = await asPlatform(() =>
    db.query<{ projectId: string }>(
      `SELECT a.project_id AS "projectId" FROM wa_account a JOIN projects p ON p.id = a.project_id
        WHERE a.waba_id = $1 AND a.phone_number_id IS NOT NULL AND p.is_active`,
      [wabaId],
    ),
  );
  return rows.map((r) => r.projectId);
}

/** The website webhook's secret is in the server file and belongs to the first project (until 10b). */
export async function projectForWebsiteWebhook(): Promise<string | null> {
  const id = await firstProjectId();
  if (!id) return null;
  const { rows } = await asPlatform(() =>
    db.query<{ ok: boolean }>(`SELECT is_active AS ok FROM projects WHERE id = $1`, [id]),
  );
  return rows[0]?.ok ? id : null;
}
