import { describe, expect, it } from "vitest";
import {
  canAccessPath,
  isAppRole,
  isPublicPath,
  postLoginPath,
  rolesForPath,
  safeNextPath,
} from "@/lib/auth/roles";

describe("role routing", () => {
  it("recognises roles", () => {
    expect(isAppRole("student")).toBe(true);
    expect(isAppRole("teacher")).toBe(true);
    expect(isAppRole("admin")).toBe(true);
    expect(isAppRole("superuser")).toBe(false);
    expect(isAppRole(undefined)).toBe(false);
  });

  it("restricts areas by role", () => {
    expect(canAccessPath("student", "/student")).toBe(true);
    expect(canAccessPath("student", "/teacher")).toBe(false);
    expect(canAccessPath("student", "/admin/users")).toBe(false);
    expect(canAccessPath("teacher", "/teacher/courses/1")).toBe(true);
    expect(canAccessPath("teacher", "/admin")).toBe(false);
    expect(canAccessPath("teacher", "/student")).toBe(false);
    expect(canAccessPath("admin", "/teacher")).toBe(true);
    expect(canAccessPath("admin", "/admin/users")).toBe(true);
    expect(canAccessPath("admin", "/account")).toBe(true);
  });

  it("does not treat lookalike prefixes as the area", () => {
    expect(rolesForPath("/administrator")).toBeNull();
    expect(rolesForPath("/admin")).toEqual(["admin"]);
  });

  it("knows public paths", () => {
    expect(isPublicPath("/login")).toBe(true);
    expect(isPublicPath("/login/")).toBe(true);
    expect(isPublicPath("/loginx")).toBe(false);
    expect(isPublicPath("/admin")).toBe(false);
  });
});

describe("safeNextPath (open-redirect protection)", () => {
  it.each([
    ["/teacher", "/teacher"],
    ["/admin/users?q=a", "/admin/users?q=a"],
  ])("accepts %s", (input, expected) => {
    expect(safeNextPath(input)).toBe(expected);
  });

  it.each([
    "https://evil.example",
    "//evil.example",
    "/\\evil.example",
    "javascript:alert(1)",
    "teacher",
    "",
    "/login",
    "/\u0000x",
    "/" + "a".repeat(600),
  ])("rejects %s", (input) => {
    expect(safeNextPath(input)).toBeNull();
  });

  it("rejects non-strings", () => {
    expect(safeNextPath(42)).toBeNull();
    expect(safeNextPath(null)).toBeNull();
  });
});

describe("postLoginPath", () => {
  it("goes to the role home by default", () => {
    expect(postLoginPath("student", undefined)).toBe("/student");
    expect(postLoginPath("teacher", "")).toBe("/teacher");
    expect(postLoginPath("admin", "/")).toBe("/admin");
  });

  it("honours an allowed next path", () => {
    expect(postLoginPath("admin", "/admin/users")).toBe("/admin/users");
    expect(postLoginPath("student", "/account")).toBe("/account");
  });

  it("ignores a next path the role cannot open", () => {
    expect(postLoginPath("student", "/admin/users")).toBe("/student");
    expect(postLoginPath("teacher", "//evil.example")).toBe("/teacher");
  });
});
