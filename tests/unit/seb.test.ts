import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  buildSebSettings,
  checkSebDownloadToken,
  computeConfigKey,
  matchesKeyHash,
  parseKeyList,
  sebDownloadToken,
  sebJson,
  toPlistXml,
  urlWithoutFragment,
} from "@/lib/seb/config";
import { isPublicPath } from "@/lib/auth/roles";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const EXAM = "11111111-2222-3333-4444-555555555555";
const ORIGIN = "https://exam.example.ac.th";

describe("SEB-JSON (Config Key input)", () => {
  it("sorts keys case-insensitively, recursively, without whitespace", () => {
    expect(sebJson({ b: 1, A: true, c: { z: "x", Y: [{ k: 2, J: "/a/b" }] } })).toBe(
      '{"A":true,"b":1,"c":{"Y":[{"J":"/a/b","k":2}],"z":"x"}}',
    );
  });

  it("removes empty dictionaries and does not escape backslashes or unicode", () => {
    expect(sebJson({ a: {}, b: "C:\\x", c: "ไทย" })).toBe('{"b":"C:\\x","c":"ไทย"}');
  });

  it("ignores originatorVersion in the Config Key", () => {
    const s = buildSebSettings({ origin: ORIGIN, examId: EXAM });
    expect(computeConfigKey({ ...s, originatorVersion: "SEB_Win_3.6" })).toBe(computeConfigKey(s));
    expect(computeConfigKey(s)).toBe(sha(sebJson(s)));
  });
});

describe("examination configuration", () => {
  it("starts at the examination page, sends the keys and has a quit URL", () => {
    const s = buildSebSettings({ origin: ORIGIN, examId: EXAM });
    expect(s.startURL).toBe(`${ORIGIN}/student/exams/${EXAM}`);
    expect(s.sendBrowserExamKey).toBe(true);
    expect(s.quitURL).toBe(`${ORIGIN}/seb/quit`);
    expect(s.hashedQuitPassword).toBeUndefined();
  });

  it("stores only the SHA-256 of the quit password", () => {
    const s = buildSebSettings({ origin: ORIGIN, examId: EXAM, quitPassword: "secret1" });
    expect(s.hashedQuitPassword).toBe(sha("secret1"));
    expect(toPlistXml(s)).not.toContain("secret1");
  });

  it("gives a different Config Key for another exam, site or password", () => {
    const base = computeConfigKey(buildSebSettings({ origin: ORIGIN, examId: EXAM }));
    expect(base).toMatch(/^[0-9a-f]{64}$/);
    expect(computeConfigKey(buildSebSettings({ origin: ORIGIN, examId: EXAM }))).toBe(base);
    expect(computeConfigKey(buildSebSettings({ origin: "https://other.example", examId: EXAM }))).not.toBe(base);
    expect(computeConfigKey(buildSebSettings({ origin: ORIGIN, examId: EXAM.replace("1", "9") }))).not.toBe(base);
    expect(computeConfigKey(buildSebSettings({ origin: ORIGIN, examId: EXAM, quitPassword: "abcd" }))).not.toBe(base);
  });

  it("writes a property list with every setting", () => {
    const xml = toPlistXml(buildSebSettings({ origin: ORIGIN, examId: EXAM, quitPassword: "a<b&c" }));
    expect(xml).toContain('<plist version="1.0">');
    expect(xml).toContain("<key>startURL</key>");
    expect(xml).toContain(`<string>${ORIGIN}/student/exams/${EXAM}</string>`);
    expect(xml).toContain("<key>sendBrowserExamKey</key>\n  <true/>");
    expect(xml).toContain("<key>browserViewMode</key>\n  <integer>1</integer>");
  });
});

describe("request verification", () => {
  const key = computeConfigKey(buildSebSettings({ origin: ORIGIN, examId: EXAM }));
  const url = `${ORIGIN}/student/take/${EXAM}`;

  it("accepts SHA-256(url + key) and nothing else", () => {
    expect(matchesKeyHash(url, sha(url + key), [key])).toBe(true);
    expect(matchesKeyHash(url, sha(url + key).toUpperCase(), [key])).toBe(true);
    expect(matchesKeyHash(`${url}?x=1`, sha(url + key), [key])).toBe(false);
    expect(matchesKeyHash(url, sha(url + "0".repeat(64)), [key])).toBe(false);
    expect(matchesKeyHash(url, null, [key])).toBe(false);
    expect(matchesKeyHash(url, "not-a-hash", [key])).toBe(false);
    expect(matchesKeyHash(url, sha(url + key), [])).toBe(false);
  });

  it("ignores the #fragment like SEB does", () => {
    expect(urlWithoutFragment(`${url}#q2`)).toBe(url);
    expect(matchesKeyHash(`${url}#q2`, sha(url + key), [key])).toBe(true);
  });

  it("parses key lists from teachers", () => {
    const k = "A".repeat(64);
    expect(parseKeyList(`${k}\n  ${"b".repeat(64)}, ${k}; short`)).toEqual(["a".repeat(64), "b".repeat(64)]);
    expect(parseKeyList("")).toEqual([]);
  });

  it("signs the student download link per examination", () => {
    const t = sebDownloadToken("server-secret-value", EXAM);
    expect(checkSebDownloadToken("server-secret-value", EXAM, t)).toBe(true);
    expect(checkSebDownloadToken("server-secret-value", EXAM.replace("1", "2"), t)).toBe(false);
    expect(checkSebDownloadToken("other-secret", EXAM, t)).toBe(false);
    expect(checkSebDownloadToken("server-secret-value", EXAM, null)).toBe(false);
  });

  it("lets SEB reach the quit page and the download without signing in", () => {
    expect(isPublicPath("/seb/quit")).toBe(true);
    expect(isPublicPath(`/api/seb/config/${EXAM}`)).toBe(true);
    expect(isPublicPath("/sebx")).toBe(false);
  });
});
