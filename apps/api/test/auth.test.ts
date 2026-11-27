import { describe, expect, it } from "vitest";
import { identityFromClaims } from "../src/auth";

describe("Clerk claims", () => {
  it("reads the v2 nested organisation claim", () => {
    expect(identityFromClaims({ sub: "user_1", o: { id: "org_1", rol: "admin" } })).toEqual({
      orgId: "org_1",
      userId: "user_1",
      orgRole: "org:admin",
    });
  });
  it("reads the v1 flat organisation claims", () => {
    expect(identityFromClaims({ sub: "user_1", org_id: "org_2", org_role: "org:member" })).toEqual({
      orgId: "org_2",
      userId: "user_1",
      orgRole: "org:member",
    });
  });
  it("refuses a session with no active organisation", () => {
    expect(() => identityFromClaims({ sub: "user_1" })).toThrow(/organisation/);
  });
  it("refuses a token with no subject", () => {
    expect(() => identityFromClaims({ o: { id: "org_1" } })).toThrow(/Sign in/);
  });
});
