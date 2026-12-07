import { describe, expect, it } from "vitest";
import { canManageRole, canManageTaxonomy, creatableRoles, homePathFor, scopeFor } from "@/lib/auth/roles";

describe("role hierarchy", () => {
  it("Super Admin manages Admins and Callers, never another Super Admin", () => {
    expect(creatableRoles("super_admin")).toEqual(["admin", "caller"]);
    expect(canManageRole("super_admin", "super_admin")).toBe(false);
  });

  it("Admin manages Callers only", () => {
    expect(creatableRoles("admin")).toEqual(["caller"]);
    expect(canManageRole("admin", "admin")).toBe(false);
  });

  it("Caller manages nobody", () => {
    expect(creatableRoles("caller")).toEqual([]);
  });

  it("taxonomy edits for Admins follow the setting", () => {
    expect(canManageTaxonomy("admin", true)).toBe(true);
    expect(canManageTaxonomy("admin", false)).toBe(false);
    expect(canManageTaxonomy("super_admin", false)).toBe(true);
    expect(canManageTaxonomy("caller", true)).toBe(false);
  });
});

describe("scopeFor", () => {
  it("Caller sees only own leads", () => {
    expect(scopeFor({ id: "u1", role: "caller", centreIds: ["c1"] })).toEqual({ kind: "own", userId: "u1" });
  });
  it("Admin without centres sees all; with centres is limited", () => {
    expect(scopeFor({ id: "a", role: "admin", centreIds: [] })).toEqual({ kind: "all" });
    expect(scopeFor({ id: "a", role: "admin", centreIds: ["c1"] })).toEqual({ kind: "centres", centreIds: ["c1"] });
  });
  it("Super Admin always sees all", () => {
    expect(scopeFor({ id: "s", role: "super_admin", centreIds: ["c1"] })).toEqual({ kind: "all" });
  });
});

it("home page per role", () => {
  expect(homePathFor("caller")).toBe("/my-day");
  expect(homePathFor("admin")).toBe("/dashboard");
});
