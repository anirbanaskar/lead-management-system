import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The Sheets outbox processor (processBatch) against an in-memory spreadsheet and outbox.
 * The database and Google are mocked; grouping, retries and row placement are the real code.
 */

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db/pool", () => ({ db: {}, connect: vi.fn() }));
vi.mock("@/lib/db/tx", () => ({ withTransaction: (fn: (tx: unknown) => unknown) => fn({}) }));
vi.mock("@/lib/db/queries/audit", () => ({ writeAudit: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/integrations/sheets/client", () => ({
  getSheetsClient: vi.fn(),
  getSheetsConfig: vi.fn(),
  serviceAccountEmail: vi.fn(),
  spreadsheetUrl: vi.fn(),
}));

// In-memory stand-ins for sync_outbox and sheet_row_map.
const store = vi.hoisted(() => ({
  rowMap: new Map<string, Map<string, number>>(),
  done: [] as string[],
  retried: [] as { ids: string[]; message: string }[],
  missing: new Set<string>(),
}));

vi.mock("@/lib/db/queries/sheets", () => {
  const tab = (t: string) => {
    if (!store.rowMap.has(t)) store.rowMap.set(t, new Map());
    return store.rowMap.get(t)!;
  };
  return {
    rowsByIds: async (_entity: string, ids: string[]) =>
      new Map(ids.filter((id) => !store.missing.has(id)).map((id) => [id, { id, full_name: `Name ${id}` }])),
    getRowMap: async (t: string, ids: string[]) =>
      new Map(ids.filter((id) => tab(t).has(id)).map((id) => [id, tab(t).get(id)!])),
    allocateRows: async (t: string, ids: string[]) => {
      let max = Math.max(1, ...tab(t).values());
      for (const id of ids) if (!tab(t).has(id)) tab(t).set(id, ++max);
    },
    replaceRowMap: async (_tx: unknown, t: string, map: Map<string, number>) => {
      store.rowMap.set(t, new Map(map));
    },
    markOutboxDone: async (ids: string[]) => {
      store.done.push(...ids);
    },
    markOutboxRetry: async (ids: string[], message: string) => {
      store.retried.push({ ids, message });
    },
  };
});

const { processBatch, GlobalFailure } = await import("@/lib/services/sheets-sync");
type Client = Parameters<typeof processBatch>[0];
type Item = Parameters<typeof processBatch>[1][number];

const googleError = (status: number, message: string) =>
  Object.assign(new Error(message), { status, response: { status, data: { error: { message } } } });

/** A fake spreadsheet: per tab, column A (the ID) by row number. */
function fakeClient(sheet: Record<string, Record<number, string>> = {}) {
  const writes: { tab: string; row: number; id: unknown }[] = [];
  const appends: { tab: string; ids: unknown[] }[] = [];
  const client = {
    clientEmail: "backup@test.iam.gserviceaccount.com",
    invalidate: vi.fn(),
    ensureRows: vi.fn(async () => undefined),
    readIds: vi.fn(async (tab: { title: string }, rows: number[]) => {
      const col = sheet[tab.title] ?? {};
      return new Map(rows.map((r) => [r, col[r] ?? ""]));
    }),
    readIdColumn: vi.fn(async (tab: { title: string }) => {
      const col = sheet[tab.title] ?? {};
      const last = Math.max(1, ...Object.keys(col).map(Number));
      return Array.from({ length: last - 1 }, (_, i) => col[i + 2] ?? "");
    }),
    writeRows: vi.fn(async (tab: { title: string }, updates: { row: number; values: unknown[] }[]) => {
      for (const u of updates) writes.push({ tab: tab.title, row: u.row, id: u.values[0] });
    }),
    append: vi.fn(async (tab: { title: string }, rows: unknown[][]) => {
      appends.push({ tab: tab.title, ids: rows.map((r) => r[0]) });
    }),
  };
  return { client: client as unknown as Client, raw: client, writes, appends };
}

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
let seq = 0;
const item = (entityType: Item["entityType"], entityId: string): Item => ({
  id: `ob-${++seq}`,
  seq,
  entityType,
  entityId,
  attempts: 0,
});

beforeEach(() => {
  store.rowMap.clear();
  store.done.length = 0;
  store.retried.length = 0;
  store.missing.clear();
  seq = 0;
});

describe("outbox processor", () => {
  it("writes each lead once, appends calls and stage changes, and finishes notes without a write", async () => {
    const A = uuid(1);
    const items = [
      item("lead", A),
      item("note", uuid(9)),
      item("call", uuid(2)),
      item("lead", A),
      item("stage_history", uuid(3)),
      item("assignment", uuid(8)),
      item("lead", A),
      item("user", uuid(4)),
    ];
    const claimed = new Set(items.map((i) => i.id));
    const { client, writes, appends } = fakeClient();

    const res = await processBatch(client, items, claimed);

    expect(res).toEqual({ done: 8, retried: 0, error: undefined });
    expect(writes).toEqual([
      { tab: "Leads", row: 2, id: A },
      { tab: "Users", row: 2, id: uuid(4) },
    ]);
    expect(appends).toEqual([
      { tab: "Calls", ids: [uuid(2)] },
      { tab: "Stage_History", ids: [uuid(3)] },
    ]);
    expect(store.done.sort()).toEqual(items.map((i) => i.id).sort());
    expect(claimed.size).toBe(0);
  });

  it("gives new leads the next free rows and updates existing ones in place", async () => {
    store.rowMap.set("Leads", new Map([[uuid(1), 2]]));
    const { client, writes } = fakeClient({ Leads: { 2: uuid(1) } });

    await processBatch(client, [item("lead", uuid(1)), item("lead", uuid(5)), item("lead", uuid(6))], new Set());

    expect(writes.map((w) => [w.row, w.id])).toEqual([
      [2, uuid(1)],
      [3, uuid(5)],
      [4, uuid(6)],
    ]);
  });

  it("re-reads the sheet when someone sorted it, so it never overwrites another lead's row", async () => {
    const [A, B] = [uuid(1), uuid(2)];
    store.rowMap.set(
      "Leads",
      new Map([
        [A, 2],
        [B, 3],
      ]),
    );
    // Sorted Z→A by hand: B is now on row 2, A on row 3.
    const { client, raw, writes } = fakeClient({ Leads: { 2: B, 3: A } });

    await processBatch(client, [item("lead", A), item("lead", B)], new Set());

    expect(raw.readIdColumn).toHaveBeenCalledTimes(1);
    expect(writes.map((w) => [w.row, w.id]).sort()).toEqual([
      [2, B],
      [3, A],
    ]);
    expect(store.rowMap.get("Leads")).toEqual(
      new Map([
        [B, 2],
        [A, 3],
      ]),
    );
  });

  it("retries only the group Google rejected; the rest of the batch completes", async () => {
    const { client, raw, appends } = fakeClient();
    raw.append.mockImplementation(async (tab: { title: string }, rows: unknown[][]) => {
      if (tab.title === "Calls")
        throw googleError(400, "Your input contains more than the maximum of 50000 characters");
      appends.push({ tab: tab.title, ids: rows.map((r) => r[0]) });
    });
    const items = [item("lead", uuid(1)), item("call", uuid(2)), item("call", uuid(3)), item("stage_history", uuid(4))];
    const claimed = new Set(items.map((i) => i.id));

    const res = await processBatch(client, items, claimed);

    expect(res.done).toBe(2);
    expect(res.retried).toBe(2);
    expect(res.error).toContain("50000");
    expect(store.retried).toEqual([{ ids: [items[1].id, items[2].id], message: expect.stringContaining("50000") }]);
    expect(raw.invalidate).toHaveBeenCalled();
    expect(appends).toEqual([{ tab: "Stage_History", ids: [uuid(4)] }]);
    expect(claimed.size).toBe(0);
  });

  it("stops on a spreadsheet-wide error without using up any attempts", async () => {
    const { client, raw } = fakeClient();
    raw.writeRows.mockRejectedValue(googleError(403, "The caller does not have permission"));
    const items = [item("note", uuid(9)), item("lead", uuid(1)), item("call", uuid(2))];
    const claimed = new Set(items.map((i) => i.id));

    await expect(processBatch(client, items, claimed)).rejects.toBeInstanceOf(GlobalFailure);

    expect(store.retried).toEqual([]);
    expect(store.done).toEqual([items[0].id]); // the note needed no write
    // Still claimed: the caller releases these for the next run.
    expect([...claimed].sort()).toEqual([items[1].id, items[2].id].sort());
    expect(raw.append).not.toHaveBeenCalled();
  });

  it("marks changes for records that no longer exist as done without writing", async () => {
    store.missing.add(uuid(7));
    const { client, writes } = fakeClient();
    const res = await processBatch(client, [item("lead", uuid(7))], new Set());
    expect(res.done).toBe(1);
    expect(writes).toEqual([]);
  });
});
