import { describe, expect, it } from "vitest";
import { canChangeMember, canManageTeam, createWorkspaceSchema, membershipSchema } from "./validation";

const id = "1b185706-e843-4677-8608-8f833d5274ca";

describe("workspace input", () => {
  it("normalizes valid names and rejects malformed or missing identifiers", () => {
    expect(createWorkspaceSchema.parse({ name: " Bloom Media ", requestId: id }).name).toBe("Bloom Media");
    expect(createWorkspaceSchema.safeParse({ name: "A", requestId: id }).success).toBe(false);
    expect(createWorkspaceSchema.safeParse({ name: "Bloom Media", requestId: "unknown" }).success).toBe(false);
  });

  it("requires explicit finance access and rejects ownership assignments", () => {
    expect(membershipSchema.safeParse({ accountId: id, role: "viewer", financeAccess: false }).success).toBe(true);
    expect(membershipSchema.safeParse({ accountId: id, role: "owner", financeAccess: false }).success).toBe(false);
    expect(membershipSchema.safeParse({ accountId: id, role: "manager", financeAccess: "false" }).success).toBe(false);
  });
});

describe("team controls", () => {
  it("only shows management controls to owners and admins", () => {
    expect(["owner", "admin"]).toEqual(
      (["owner", "admin", "manager", "viewer"] as const).filter(canManageTeam),
    );
  });

  it("protects the owner and reserves admin and finance changes for the owner", () => {
    expect(canChangeMember("owner", "owner", false)).toBe(false);
    expect(canChangeMember("owner", "admin", true)).toBe(true);
    expect(canChangeMember("admin", "admin", false)).toBe(false);
    expect(canChangeMember("admin", "manager", true)).toBe(false);
    expect(canChangeMember("admin", "viewer", false)).toBe(true);
    expect(canChangeMember("manager", "viewer", false)).toBe(false);
  });
});
