import { describe, expect, it } from "vitest";
import { parseLoginIdentifier, syntheticEmail } from "@/lib/auth/identifier";

describe("parseLoginIdentifier", () => {
  it("parses student IDs and normalises case/whitespace", () => {
    expect(parseLoginIdentifier(" 65012345 ")).toEqual({ kind: "id", id: "65012345" });
    expect(parseLoginIdentifier("b6501-x")).toEqual({ kind: "id", id: "B6501-X" });
  });

  it("parses emails in lower case", () => {
    expect(parseLoginIdentifier("Teacher@Uni.AC.TH")).toEqual({
      kind: "email",
      email: "teacher@uni.ac.th",
    });
  });

  it("rejects malformed or injection-like input", () => {
    expect(parseLoginIdentifier("")).toBeNull();
    expect(parseLoginIdentifier("a")).toBeNull();
    expect(parseLoginIdentifier("6501,student_id.neq.x")).toBeNull();
    expect(parseLoginIdentifier("65 01")).toBeNull();
    expect(parseLoginIdentifier("x".repeat(40))).toBeNull();
    expect(parseLoginIdentifier("no@tld")).toBeNull();
  });
});

describe("syntheticEmail", () => {
  it("builds a lower-case address from the student ID", () => {
    expect(syntheticEmail(" b6501 ", "Students.Exam.Local")).toBe("b6501@students.exam.local");
  });
});
