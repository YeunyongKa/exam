import "server-only";
import { executeAll, getJudge0Config, judge0About, judge0Provider, Judge0Error, type Judge0Config } from "./client";
import { JUDGE0_STATUS } from "./verdict";

/**
 * Connection check for the admin dashboard: is Judge0 configured, does it
 * answer, does it accept the key, and does a tiny Python program run and
 * print the right answer with the configured language id. Each failure
 * names the step and a `hint` key the UI explains in plain language.
 */

export type Judge0Setup =
  | { configured: false }
  | { configured: true; provider: "rapidapi" | "self_hosted"; host: string; hasKey: boolean };

export type Judge0Hint =
  | "not_configured"
  | "bad_key"
  | "quota"
  | "unreachable"
  | "timeout"
  | "limits"
  | "language"
  | "wrong_output";

export type Judge0Check =
  | { ok: true; setup: Judge0Setup; version: string; output: string; timeMs: number | null }
  | { ok: false; setup: Judge0Setup; step: "config" | "about" | "run"; hint: Judge0Hint; detail: string };

export const SELF_TEST = { source: "n = int(input())\nprint(n * 2)\n", stdin: "21\n", expected: "42" };

export function judge0Setup(): Judge0Setup {
  let cfg: Judge0Config;
  try {
    cfg = getJudge0Config();
  } catch {
    return { configured: false };
  }
  return { configured: true, provider: judge0Provider(cfg), host: new URL(cfg.JUDGE0_URL).host, hasKey: Boolean(cfg.JUDGE0_API_KEY) };
}

export function hintFor(e: unknown): Judge0Hint {
  if (!(e instanceof Judge0Error)) return "unreachable";
  if (e.kind === "not_configured") return "not_configured";
  if (e.status === 401 || e.status === 403) return "bad_key";
  if (e.status === 429) return "quota";
  if (e.status === 422) return "limits";
  if (e.kind === "timeout") return "timeout";
  return "unreachable";
}

export async function checkJudge0(pythonLanguageId: number): Promise<Judge0Check> {
  const setup = judge0Setup();
  if (!setup.configured) {
    return { ok: false, setup, step: "config", hint: "not_configured", detail: "JUDGE0_URL is empty or not a URL" };
  }
  const cfg = getJudge0Config();

  let version = "?";
  try {
    version = (await judge0About(cfg)).version ?? "?";
  } catch (e) {
    return { ok: false, setup, step: "about", hint: hintFor(e), detail: e instanceof Error ? e.message : String(e) };
  }

  try {
    const [r] = await executeAll(
      [{ languageId: pythonLanguageId, sourceCode: SELF_TEST.source, stdin: SELF_TEST.stdin, timeLimitMs: 2000, memoryLimitKb: 128_000 }],
      { ...cfg, JUDGE0_TIMEOUT_SECONDS: Math.min(cfg.JUDGE0_TIMEOUT_SECONDS, 30) },
    );
    const output = r.stdout.trim();
    if (r.statusId === JUDGE0_STATUS.ACCEPTED && output === SELF_TEST.expected) {
      return { ok: true, setup, version, output, timeMs: r.timeMs };
    }
    // Compilation error / exec format error usually means the language id
    // points at another language on this Judge0.
    const detail = [`status ${r.statusId}`, r.compileOutput, r.stderr, r.message, output && `output: ${output}`]
      .filter(Boolean)
      .join(" | ")
      .slice(0, 500);
    const languageProblem = r.statusId !== JUDGE0_STATUS.ACCEPTED && r.statusId !== JUDGE0_STATUS.WRONG_ANSWER;
    return { ok: false, setup, step: "run", hint: languageProblem ? "language" : "wrong_output", detail };
  } catch (e) {
    const hint = hintFor(e);
    // A 422 on create usually means the language id does not exist there.
    const detail = e instanceof Error ? e.message : String(e);
    return { ok: false, setup, step: "run", hint: hint === "limits" && /language/i.test(detail) ? "language" : hint, detail };
  }
}
