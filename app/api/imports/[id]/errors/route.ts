import { route } from "@/lib/api";
import { importErrorsCsv } from "@/lib/services/imports";

/** Skipped and failed rows with the reason, as CSV. */
export const GET = route({ auth: ["super_admin", "admin"] }, async ({ user, params }) => {
  const { fileName, csv } = await importErrorsCsv(user, String(params.id));
  return new Response(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${fileName.replace(/[^\w.\- ]/g, "_")}"`,
    },
  });
});
