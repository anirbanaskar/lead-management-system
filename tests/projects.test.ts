import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/logger", () => ({ logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
process.env.DATABASE_URL ??= "postgres://u:p@localhost/db";

const { asPlatform, currentScope, scopePreamble, withoutProject, withProject } = await import("@/lib/db/pool");
const { oncePerProject } = await import("@/lib/jobs/projects");

const A = "0a1b2c3d-1111-4222-8333-999988887777";
const B = "6b1f0c1e-1111-4222-8333-444455556666";

describe("project scope (Milestone 10)", () => {
  it("runs every statement as the app role, with the project for the transaction only", () => {
    expect(scopePreamble({ projectId: A })).toBe(
      `SET LOCAL ROLE crm_app; SET LOCAL TIME ZONE 'UTC'; SET LOCAL app.project_id = '${A}'`,
    );
    expect(scopePreamble({ platform: true })).toContain("SET LOCAL app.platform = 'on'");
    // No project: project tables look empty and refuse writes.
    expect(scopePreamble(null)).toBe("SET LOCAL ROLE crm_app; SET LOCAL TIME ZONE 'UTC'");
    expect(scopePreamble({ none: true })).not.toContain("app.");
  });

  it("never puts anything but a UUID into the SQL", () => {
    expect(() => scopePreamble({ projectId: "x'; DROP TABLE leads; --" })).toThrow();
    expect(() => withProject("not-a-uuid", async () => 1)).toThrow();
  });

  it("keeps the scope through awaits and nests correctly", async () => {
    await withProject(A, async () => {
      await Promise.resolve();
      expect(await currentScope()).toEqual({ projectId: A });
      await withProject(B, async () => expect(await currentScope()).toEqual({ projectId: B }));
      await asPlatform(async () => expect(await currentScope()).toEqual({ platform: true }));
      await withoutProject(async () => expect(await currentScope()).toEqual({ none: true }));
      expect(await currentScope()).toEqual({ projectId: A });
    });
  });

  it("runs a job once at a time per project, and never without one", async () => {
    let calls = 0;
    const job = oncePerProject(async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 10));
      return calls;
    });
    await expect(job()).rejects.toThrow(/needs a project/);
    const [a1, a2, b1] = await Promise.all([
      withProject(A, () => job()),
      withProject(A, () => job()), // shares A's run
      withProject(B, () => job()),
    ]);
    expect(a1).toBe(a2);
    expect(calls).toBe(2);
    expect(b1).toBeGreaterThan(0);
  });
});
