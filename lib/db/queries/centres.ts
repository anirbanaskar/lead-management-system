import { db, type Queryable } from "@/lib/db/pool";

export interface Centre {
  id: string;
  name: string;
  city: string | null;
  address: string | null;
  isActive: boolean;
  sortOrder: number;
}

export async function listCentres(
  opts: { ids?: string[]; activeOnly?: boolean } = {},
  q: Queryable = db,
): Promise<Centre[]> {
  const { rows } = await q.query<Centre>(
    `SELECT id, name, city, address, is_active AS "isActive", sort_order AS "sortOrder"
       FROM centres
      WHERE ($1::uuid[] IS NULL OR id = ANY($1::uuid[]))
        AND (NOT $2 OR is_active)
      ORDER BY sort_order, name`,
    [opts.ids ?? null, opts.activeOnly ?? false],
  );
  return rows;
}
