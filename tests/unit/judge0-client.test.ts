import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { executeAll, getJudge0Config, judge0Provider, Judge0Error } from "@/lib/judge0/client";
import { checkJudge0, hintFor } from "@/lib/judge0/self-test";

const b64 = (s: string) => Buffer.from(s).toString("base64");
const ENV = ["JUDGE0_URL", "JUDGE0_API_KEY", "JUDGE0_AUTH_HEADER"];

type Call = { url: string; method: string; headers: Record<string, string>; body?: unknown };

/** A tiny fake Judge0: accepts batches, finishes on the second poll, doubles the stdin number. */
function fakeJudge0(opts: { status?: number; body?: string; statusId?: number } = {}) {
  const calls: Call[] = [];
  const subs = new Map<string, { stdin: string; polls: number }>();
  vi.stubGlobal("fetch", async (input: URL | string, init: RequestInit) => {
    const url = String(input);
    calls.push({ url, method: init.method ?? "GET", headers: init.headers as Record<string, string>, body: init.body && JSON.parse(String(init.body)) });
    if (opts.status) return new Response(opts.body ?? "", { status: opts.status });
    const u = new URL(url);
    if (u.pathname.endsWith("/about")) return Response.json({ version: "1.13.1" });
    if (init.method === "POST") {
      const { submissions } = JSON.parse(String(init.body)) as { submissions: { stdin: string }[] };
      return Response.json(
        submissions.map((s, i) => {
          const token = `tok${subs.size + i}`;
          subs.set(token, { stdin: Buffer.from(s.stdin, "base64").toString(), polls: 0 });
          return { token };
        }),
      );
    }
    const tokens = u.searchParams.get("tokens")!.split(",");
    return Response.json({
      submissions: tokens.map((token) => {
        const s = subs.get(token)!;
        s.polls += 1;
        if (s.polls < 2) return { token, status: { id: 2 } };
        return { token, status: { id: opts.statusId ?? 3 }, stdout: b64(`${Number(s.stdin) * 2}\n`), time: "0.012", memory: 3000 };
      }),
    });
  });
  return calls;
}

beforeEach(() => ENV.forEach((k) => delete process.env[k]));
afterEach(() => {
  vi.unstubAllGlobals();
  ENV.forEach((k) => delete process.env[k]);
});

describe("Judge0 config", () => {
  it("is not configured without JUDGE0_URL", () => {
    expect(() => getJudge0Config()).toThrow(Judge0Error);
  });

  it("cleans values pasted into the Vercel dashboard", () => {
    process.env.JUDGE0_URL = '  "judge0-ce.p.rapidapi.com/"\n';
    process.env.JUDGE0_API_KEY = " abc123 \n";
    const cfg = getJudge0Config();
    expect(cfg.JUDGE0_URL).toBe("https://judge0-ce.p.rapidapi.com");
    expect(cfg.JUDGE0_API_KEY).toBe("abc123");
    expect(judge0Provider(cfg)).toBe("rapidapi");
  });
});

describe("Judge0 client", () => {
  const req = { languageId: 71, sourceCode: "print(int(input())*2)", stdin: "21", timeLimitMs: 2000, memoryLimitKb: 128000 };

  it("uses the RapidAPI headers for judge0-ce.p.rapidapi.com", async () => {
    process.env.JUDGE0_URL = "https://judge0-ce.p.rapidapi.com";
    process.env.JUDGE0_API_KEY = "rapid-key";
    const calls = fakeJudge0();
    const [r] = await executeAll([req]);
    expect(r).toMatchObject({ statusId: 3, stdout: "42\n", timeMs: 12, memoryKb: 3000 });
    expect(calls[0].url).toBe("https://judge0-ce.p.rapidapi.com/submissions/batch?base64_encoded=true");
    for (const c of calls) {
      expect(c.headers["X-RapidAPI-Key"]).toBe("rapid-key");
      expect(c.headers["X-RapidAPI-Host"]).toBe("judge0-ce.p.rapidapi.com");
      expect(c.headers["X-Auth-Token"]).toBeUndefined();
    }
  });

  it("uses X-Auth-Token for a self-hosted Judge0 under a sub-path", async () => {
    process.env.JUDGE0_URL = "https://lab.example.ac.th/judge0/";
    process.env.JUDGE0_API_KEY = "secret";
    const calls = fakeJudge0();
    const results = await executeAll([req, { ...req, stdin: "5" }]);
    expect(results.map((r) => r.stdout.trim())).toEqual(["42", "10"]);
    expect(calls[0].url).toBe("https://lab.example.ac.th/judge0/submissions/batch?base64_encoded=true");
    expect(calls[0].headers["X-Auth-Token"]).toBe("secret");
    expect(calls[0].headers["X-RapidAPI-Key"]).toBeUndefined();
  });

  it("reports a refused key and an exhausted quota with their status", async () => {
    process.env.JUDGE0_URL = "https://judge0-ce.p.rapidapi.com";
    process.env.JUDGE0_API_KEY = "bad";
    fakeJudge0({ status: 403, body: '{"message":"You are not subscribed to this API."}' });
    const e = await executeAll([req]).catch((x) => x);
    expect(e).toBeInstanceOf(Judge0Error);
    expect(e).toMatchObject({ kind: "rejected", status: 403 });
    expect(e.message).toContain("not subscribed");
    expect(hintFor(e)).toBe("bad_key");

    vi.unstubAllGlobals();
    fakeJudge0({ status: 429 });
    const q = await executeAll([req]).catch((x) => x);
    expect(q).toMatchObject({ kind: "unavailable", status: 429 });
    expect(hintFor(q)).toBe("quota");
  });
});

describe("Admin Judge0 self-test", () => {
  it("explains a missing configuration", async () => {
    expect(await checkJudge0(71)).toMatchObject({ ok: false, step: "config", hint: "not_configured" });
  });

  it("passes when the test program prints 42", async () => {
    process.env.JUDGE0_URL = "https://judge0-ce.p.rapidapi.com";
    process.env.JUDGE0_API_KEY = "k";
    fakeJudge0();
    expect(await checkJudge0(71)).toMatchObject({ ok: true, version: "1.13.1", output: "42", setup: { provider: "rapidapi" } });
  });

  it("points at the language id when Python does not run", async () => {
    process.env.JUDGE0_URL = "https://judge0.example.com";
    fakeJudge0({ statusId: 6 });
    expect(await checkJudge0(999)).toMatchObject({ ok: false, step: "run", hint: "language", setup: { provider: "self_hosted", hasKey: false } });
  });
});
