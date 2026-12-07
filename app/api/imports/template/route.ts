import { z } from "zod";
import { route } from "@/lib/api";
import { templateCsv, templateXlsx } from "@/lib/import/template";
import { getRefLists } from "@/lib/services/intake";

const Query = z.object({ format: z.enum(["csv", "xlsx"]).default("xlsx") });

export const GET = route({ auth: ["super_admin", "admin"], query: Query }, async ({ query }) => {
  const refs = await getRefLists();
  if (query.format === "csv") {
    return new Response(templateCsv(refs), {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": 'attachment; filename="leads-import-template.csv"',
      },
    });
  }
  const buf = await templateXlsx(refs);
  return new Response(new Uint8Array(buf), {
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": 'attachment; filename="leads-import-template.xlsx"',
    },
  });
});
