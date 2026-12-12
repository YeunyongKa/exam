/**
 * Roster import columns (migration 12) against a LOCAL Supabase stack:
 * full_name_en and must_change_password are readable by the user and by staff,
 * but only the server (service role) can change them.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createUser, hasDb, service, signedIn, type Db } from "./helpers";

const run = Math.random().toString(36).slice(2, 8).toUpperCase();
const mail = (name: string) => `${name}.${run.toLowerCase()}@roster-test.local`;

describe.skipIf(!hasDb())("roster import columns", () => {
  const svc = service();
  const ids: Record<string, string> = {};
  let teacher: Db, student: Db;

  beforeAll(async () => {
    ids.teacher = await createUser(svc, { email: mail("teacher"), role: "teacher", staffId: `T${run}` });
    ids.student = await createUser(svc, { email: mail("student"), role: "student", studentId: `R${run}` });
    const { error } = await svc
      .from("profiles")
      .update({ full_name_en: "  PEERAPHON   SRIKAN ", must_change_password: true })
      .eq("id", ids.student);
    if (error) throw new Error(error.message);
    [teacher, student] = await Promise.all([signedIn(mail("teacher")), signedIn(mail("student"))]);
  });

  afterAll(async () => {
    for (const id of Object.values(ids)) await svc.auth.admin.deleteUser(id);
  });

  it("defaults to no English name and no forced change", async () => {
    const { data } = await svc.from("profiles").select("full_name_en, must_change_password").eq("id", ids.teacher).single();
    expect(data).toEqual({ full_name_en: "", must_change_password: false });
  });

  it("normalises spaces in the English name", async () => {
    const { data } = await svc.from("profiles").select("full_name_en").eq("id", ids.student).single();
    expect(data?.full_name_en).toBe("PEERAPHON SRIKAN");
  });

  it("lets the student and staff read the columns", async () => {
    const own = await student.from("profiles").select("full_name_en, must_change_password").eq("id", ids.student).single();
    expect(own.data).toEqual({ full_name_en: "PEERAPHON SRIKAN", must_change_password: true });
    const staff = await teacher.from("profiles").select("must_change_password").eq("id", ids.student).single();
    expect(staff.data?.must_change_password).toBe(true);
  });

  it("does not let a student clear the flag or change the English name", async () => {
    const a = await student.from("profiles").update({ must_change_password: false }).eq("id", ids.student);
    expect(a.error?.code).toBe("42501");
    const b = await student.from("profiles").update({ full_name_en: "SOMEONE ELSE" }).eq("id", ids.student);
    expect(b.error?.code).toBe("42501");
    const { data } = await svc.from("profiles").select("full_name_en, must_change_password").eq("id", ids.student).single();
    expect(data).toEqual({ full_name_en: "PEERAPHON SRIKAN", must_change_password: true });
  });

  it("does not let a teacher change them either", async () => {
    const r = await teacher.from("profiles").update({ must_change_password: false }).eq("id", ids.student);
    expect(r.error?.code).toBe("42501");
  });
});
