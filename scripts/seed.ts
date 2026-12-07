/**
 * npm run seed — development / demo data. Safe to run twice (it skips if demo data exists).
 *
 * Creates:
 *   - the Super Admin, if none exists (SEED_SUPER_ADMIN_EMAIL / SEED_SUPER_ADMIN_PASSWORD, or defaults)
 *   - 2 demo centres, 1 centre-scoped Admin, 1 all-centres Admin, 4 Callers
 *   - 40 demo leads spread over the last 30 days (some unassigned)
 *
 * Refuses to run when NODE_ENV=production unless --force is passed.
 *
 * npm run seed -- --admin-only   creates just the Super Admin (no demo data). Safe for production:
 * demo leads can never be deleted, so don't seed demo data into a real database.
 */
import "./_load-env";
import { hashPassword } from "@/lib/auth/password";
import type { Role } from "@/lib/auth/roles";
import { db, getPool, withProject, type Queryable } from "@/lib/db/pool";
import { firstProjectId } from "@/lib/db/queries/projects";
import { getSuperAdmin, insertUser, setUserCentres } from "@/lib/db/queries/users";
import { withTransaction } from "@/lib/db/tx";
import { parseArgs } from "./_cli";

const DEMO_PASSWORD = "Demo@12345";

// Small deterministic PRNG so demo data is the same on every machine.
function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 2 ** 32;
    return seed / 2 ** 32;
  };
}
const rand = rng(42);
const pick = <T>(xs: T[]) => xs[Math.floor(rand() * xs.length)];

const FIRST = [
  "Aarav",
  "Vivaan",
  "Aditya",
  "Ishaan",
  "Riya",
  "Ananya",
  "Diya",
  "Saanvi",
  "Arjun",
  "Kabir",
  "Meera",
  "Priya",
  "Rohan",
  "Sneha",
  "Tanvi",
  "Yash",
  "Neha",
  "Kunal",
  "Pooja",
  "Siddharth",
];
const LAST = [
  "Sharma",
  "Verma",
  "Das",
  "Banerjee",
  "Gupta",
  "Mukherjee",
  "Singh",
  "Patel",
  "Roy",
  "Ghosh",
  "Iyer",
  "Nair",
  "Reddy",
  "Chatterjee",
  "Bose",
];
const SCHOOLS = ["DPS", "Kendriya Vidyalaya", "St. Xavier's", "Don Bosco", "South Point", "Modern High School"];

async function ids(q: Queryable, table: string): Promise<string[]> {
  const { rows } = await q.query<{ id: string }>(`SELECT id FROM ${table} WHERE is_active ORDER BY sort_order`);
  return rows.map((r) => r.id);
}

async function main() {
  const args = parseArgs();
  if (process.env.NODE_ENV === "production" && !args.force && !args["admin-only"]) {
    throw new Error("Refusing to seed demo data with NODE_ENV=production. Pass --force if you really mean it.");
  }

  let superAdmin = await getSuperAdmin();
  if (!superAdmin) {
    const email = (process.env.SEED_SUPER_ADMIN_EMAIL ?? "owner@demo.local").toLowerCase();
    const password = process.env.SEED_SUPER_ADMIN_PASSWORD ?? "ChangeMe@2026";
    const created = await withTransaction(async (tx) =>
      insertUser(tx, {
        name: "Super Admin",
        email,
        passwordHash: await hashPassword(password),
        role: "super_admin",
        createdBy: null,
      }),
    );
    superAdmin = created;
    console.log(
      `Created Super Admin ${email} / ${process.env.SEED_SUPER_ADMIN_PASSWORD ? "(password from env)" : password}`,
    );
  }
  if (args["admin-only"]) {
    console.log(`Super Admin: ${superAdmin.email}. Skipping demo data (--admin-only).`);
    return;
  }
  // Demo data goes into the first project (created by migration 011).
  const projectId = await firstProjectId();
  if (!projectId) throw new Error("No project found. Run npm run migrate first.");
  await withProject(projectId, () => seedDemo(superAdmin.id));
}

async function seedDemo(ownerId: string) {
  const { rows: existing } = await db.query(`SELECT 1 FROM centres WHERE name = 'Demo Centre — North'`);
  if (existing.length > 0) {
    console.log("Demo data already present; nothing to do.");
    return;
  }

  const demoHash = await hashPassword(DEMO_PASSWORD);

  await withTransaction(async (tx) => {
    const { rows: centres } = await tx.query<{ id: string; name: string }>(
      `INSERT INTO centres (name, city, address, sort_order) VALUES
         ('Demo Centre — North', 'Kolkata', '12 Park Street', 10),
         ('Demo Centre — South', 'Kolkata', '45 Gariahat Road', 20)
       RETURNING id, name`,
    );
    const [north, south] = centres;

    const mk = (name: string, email: string, role: Role, createdBy: string) =>
      insertUser(tx, { name, email, passwordHash: demoHash, role, createdBy });

    const adminAll = await mk("Demo Admin (all centres)", "admin@demo.local", "admin", ownerId);
    const adminNorth = await mk("Demo Admin (North)", "admin.north@demo.local", "admin", ownerId);
    await setUserCentres(tx, adminNorth.id, [north.id]);

    const callers = [
      { user: await mk("Caller One", "caller1@demo.local", "caller", adminAll.id), centre: north.id },
      { user: await mk("Caller Two", "caller2@demo.local", "caller", adminAll.id), centre: north.id },
      { user: await mk("Caller Three", "caller3@demo.local", "caller", adminAll.id), centre: south.id },
      { user: await mk("Caller Four", "caller4@demo.local", "caller", adminNorth.id), centre: south.id },
    ];
    for (const c of callers) await setUserCentres(tx, c.user.id, [c.centre]);

    const classIds = await ids(tx, "classes");
    const programIds = await ids(tx, "programs");
    const { rows: sources } = await tx.query<{ id: string; code: string }>(
      `SELECT id, code FROM lead_sources WHERE code IN ('website', 'meta', 'google_ads', 'walk_in', 'referral')`,
    );
    const { rows: newStage } = await tx.query<{ id: string }>(`SELECT id FROM pipeline_stages WHERE code = 'new'`);
    const newStageId = newStage[0].id;

    const rr: Record<string, number> = { [north.id]: 0, [south.id]: 0 };
    for (let i = 0; i < 40; i++) {
      const centreId = rand() < 0.55 ? north.id : south.id;
      const pool = callers.filter((c) => c.centre === centreId);
      // ~15% stay unassigned to populate the Admin "Unassigned" queue.
      const assignee = rand() < 0.15 ? null : pool[rr[centreId]++ % pool.length].user.id;
      const createdAt = new Date(Date.now() - Math.floor(rand() * 30 * 24 * 60) * 60_000);
      const source = pick(sources);
      const name = `${pick(FIRST)} ${pick(LAST)}`;
      const phone = `+9198${String(30000000 + i * 7919).padStart(8, "0")}`;

      const { rows } = await tx.query<{ id: string }>(
        `INSERT INTO leads (full_name, phone, email, city, state, centre_id, class_id, program_id, school_name,
                            board, medium, parent_name, parent_phone, source_id, assigned_to, assigned_at,
                            current_stage_id, stage_changed_at, priority, needs_attention_since,
                            last_enquiry_at, created_by, created_at)
         VALUES ($1, $2, $3, 'Kolkata', 'West Bengal', $4, $5, $6, $7, $8, 'English', $9, $10, $11, $12,
                 CASE WHEN $12::uuid IS NULL THEN NULL ELSE $13::timestamptz END,
                 $14, $13, $15, $13, $13, $16, $13)
         RETURNING id`,
        [
          name,
          phone,
          `${name.toLowerCase().replace(/\s+/g, ".")}${i}@example.com`,
          centreId,
          pick(classIds),
          pick(programIds),
          pick(SCHOOLS),
          pick(["CBSE", "ICSE", "WBBSE"]),
          `Parent of ${name.split(" ")[0]}`,
          `+9197${String(40000000 + i * 104729).slice(-8)}`,
          source.id,
          assignee,
          createdAt,
          newStageId,
          pick(["hot", "warm", "warm", "cold"]),
          source.code === "walk_in" ? adminAll.id : null,
        ],
      );
      const leadId = rows[0].id;
      await tx.query(
        `INSERT INTO stage_history (lead_id, from_stage_id, to_stage_id, reason, changed_at) VALUES ($1, NULL, $2, 'created', $3)`,
        [leadId, newStageId, createdAt],
      );
      await tx.query(`INSERT INTO lead_events (lead_id, type, payload, occurred_at) VALUES ($1, 'created', $2, $3)`, [
        leadId,
        JSON.stringify({ source: source.code, demo: true }),
        createdAt,
      ]);
      if (assignee) {
        await tx.query(
          `INSERT INTO assignment_history (lead_id, to_user_id, reason, created_at) VALUES ($1, $2, 'auto_round_robin', $3)`,
          [leadId, assignee, createdAt],
        );
      }
    }
  });

  console.log(`Demo data created. Every demo user's password is ${DEMO_PASSWORD}:
  admin@demo.local         Admin, all centres
  admin.north@demo.local   Admin, North centre only
  caller1..4@demo.local    Callers (1–2 North, 3–4 South)`);
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => getPool().end());
