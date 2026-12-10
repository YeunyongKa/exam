import { describe, expect, it } from "vitest";
import { changePasswordSchema, loginSchema, passwordSchema } from "@/lib/validation/auth";
import { createUserSchema, fieldErrors, updateUserSchema, userListQuerySchema } from "@/lib/validation/users";

describe("passwordSchema", () => {
  it("requires 8+ chars with a letter and a digit", () => {
    expect(passwordSchema.safeParse("abc12345").success).toBe(true);
    expect(passwordSchema.safeParse("abc1234").success).toBe(false);
    expect(passwordSchema.safeParse("abcdefgh").success).toBe(false);
    expect(passwordSchema.safeParse("12345678").success).toBe(false);
    expect(passwordSchema.safeParse("a1".repeat(40)).success).toBe(false);
  });
});

describe("loginSchema", () => {
  it("trims the identifier", () => {
    const r = loginSchema.parse({ identifier: "  6501  ", password: "x" });
    expect(r.identifier).toBe("6501");
  });
  it("requires a password", () => {
    expect(loginSchema.safeParse({ identifier: "6501", password: "" }).success).toBe(false);
  });
});

describe("changePasswordSchema", () => {
  it("requires matching confirmation and a new value", () => {
    const mismatch = changePasswordSchema.safeParse({
      currentPassword: "old12345",
      newPassword: "new12345",
      confirmPassword: "new12346",
    });
    expect(mismatch.success).toBe(false);
    if (!mismatch.success) expect(fieldErrors(mismatch.error).confirmPassword).toBe("password_mismatch");

    const same = changePasswordSchema.safeParse({
      currentPassword: "same1234",
      newPassword: "same1234",
      confirmPassword: "same1234",
    });
    expect(same.success).toBe(false);
  });
});

describe("createUserSchema", () => {
  const base = { fullName: " Somchai ", password: "abc12345", email: "", staffId: "" };

  it("requires a student ID for students and normalises it", () => {
    const missing = createUserSchema.safeParse({ ...base, role: "student", studentId: "" });
    expect(missing.success).toBe(false);
    if (!missing.success) expect(fieldErrors(missing.error).studentId).toBe("student_id_required");

    const ok = createUserSchema.parse({ ...base, role: "student", studentId: " b65012 " });
    expect(ok.studentId).toBe("B65012");
    expect(ok.fullName).toBe("Somchai");
    expect(ok.email).toBeUndefined();
  });

  it("requires an email for staff", () => {
    const r = createUserSchema.safeParse({ ...base, role: "teacher", studentId: "" });
    expect(r.success).toBe(false);
    if (!r.success) expect(fieldErrors(r.error).email).toBe("email_required_for_staff");

    const ok = createUserSchema.parse({ ...base, role: "teacher", studentId: "", email: " T@Uni.ac.th " });
    expect(ok.email).toBe("t@uni.ac.th");
  });

  it("rejects bad IDs, emails and roles", () => {
    expect(createUserSchema.safeParse({ ...base, role: "student", studentId: "65 01" }).success).toBe(false);
    expect(createUserSchema.safeParse({ ...base, role: "teacher", studentId: "", email: "nope" }).success).toBe(false);
    expect(createUserSchema.safeParse({ ...base, role: "root", studentId: "6501" }).success).toBe(false);
  });
});

describe("updateUserSchema", () => {
  it("accepts an empty new password and requires a UUID", () => {
    const ok = updateUserSchema.parse({
      userId: "6f1c1f8e-8a7f-4c1e-9a43-2a4b5f1c9d10",
      role: "teacher",
      fullName: "A",
      studentId: "",
      staffId: "t01",
      isActive: true,
      newPassword: "",
    });
    expect(ok.newPassword).toBeUndefined();
    expect(ok.staffId).toBe("T01");
    expect(updateUserSchema.safeParse({ ...ok, userId: "1" }).success).toBe(false);
  });
});

describe("userListQuerySchema", () => {
  it("falls back to safe defaults for junk input", () => {
    expect(userListQuerySchema.parse({ role: "root", page: "-3" })).toEqual({ q: undefined, role: undefined, page: 1 });
    expect(userListQuerySchema.parse({ role: "teacher", page: "2" }).page).toBe(2);
  });
});
