import "server-only";
import { z } from "zod";
import { JUDGE0_STATUS, judge0Limits, type RawExecution } from "./verdict";

/**
 * Judge0 HTTP client (server only). Student code is executed by Judge0 in its
 * own sandbox, never on the Vercel server. The API key never leaves the server.
 *
 * Works with a self-hosted Judge0 (header X-Auth-Token) and with Judge0 CE on
 * RapidAPI (headers X-RapidAPI-Key / X-RapidAPI-Host), chosen from the URL or
 * JUDGE0_AUTH_HEADER.
 */

const configSchema = z.object({
  JUDGE0_URL: z.url(),
  JUDGE0_API_KEY: z.string().optional(),
  JUDGE0_AUTH_HEADER: z.string().regex(/^[A-Za-z0-9-]+$/).optional(),
  JUDGE0_MAX_CPU_SECONDS: z.coerce.number().positive().max(60).default(15),
  JUDGE0_MAX_WALL_SECONDS: z.coerce.number().positive().max(150).default(20),
  JUDGE0_MAX_MEMORY_KB: z.coerce.number().int().positive().default(512000),
  JUDGE0_TIMEOUT_SECONDS: z.coerce.number().positive().max(280).default(60),
  JUDGE0_BATCH_SIZE: z.coerce.number().int().min(1).max(100).default(20),
});

export type Judge0Config = z.infer<typeof configSchema>;

export class Judge0Error extends Error {
  constructor(
    message: string,
    readonly kind: "not_configured" | "unavailable" | "timeout" | "rejected",
    /** HTTP status from Judge0 (or RapidAPI), when there was a response. */
    readonly status?: number,
  ) {
    super(message);
  }
}

/**
 * Values pasted into the Vercel dashboard often carry a trailing space or
 * newline, or wrapping quotes; strip those so they do not break the URL or
 * the API key header.
 */
function envValue(name: string): string | undefined {
  const v = process.env[name]?.trim().replace(/^(["'])(.*)\1$/, "$2").trim();
  return v ? v : undefined;
}

export function getJudge0Config(): Judge0Config {
  const raw = envValue("JUDGE0_URL");
  const parsed = configSchema.safeParse({
    // Accept "judge0.example.com" without the scheme, and drop a trailing slash.
    JUDGE0_URL: raw ? (/^https?:\/\//i.test(raw) ? raw : `https://${raw}`).replace(/\/+$/, "") : undefined,
    JUDGE0_API_KEY: envValue("JUDGE0_API_KEY"),
    JUDGE0_AUTH_HEADER: envValue("JUDGE0_AUTH_HEADER"),
    JUDGE0_MAX_CPU_SECONDS: envValue("JUDGE0_MAX_CPU_SECONDS"),
    JUDGE0_MAX_WALL_SECONDS: envValue("JUDGE0_MAX_WALL_SECONDS"),
    JUDGE0_MAX_MEMORY_KB: envValue("JUDGE0_MAX_MEMORY_KB"),
    JUDGE0_TIMEOUT_SECONDS: envValue("JUDGE0_TIMEOUT_SECONDS"),
    JUDGE0_BATCH_SIZE: envValue("JUDGE0_BATCH_SIZE"),
  });
  if (!parsed.success) throw new Judge0Error("Judge0 is not configured (JUDGE0_URL)", "not_configured");
  return parsed.data;
}

/** RapidAPI-hosted Judge0 CE (judge0-ce.p.rapidapi.com) or a self-hosted instance. */
export function judge0Provider(cfg: Judge0Config): "rapidapi" | "self_hosted" {
  return new URL(cfg.JUDGE0_URL).host.endsWith("rapidapi.com") ? "rapidapi" : "self_hosted";
}

function headers(cfg: Judge0Config): Record<string, string> {
  const h: Record<string, string> = { "Content-Type": "application/json", Accept: "application/json" };
  if (!cfg.JUDGE0_API_KEY) return h;
  const host = new URL(cfg.JUDGE0_URL).host;
  const rapid = judge0Provider(cfg) === "rapidapi";
  const name = cfg.JUDGE0_AUTH_HEADER ?? (rapid ? "X-RapidAPI-Key" : "X-Auth-Token");
  h[name] = cfg.JUDGE0_API_KEY;
  if (rapid) h["X-RapidAPI-Host"] = host;
  return h;
}

function b64(s: string): string {
  return Buffer.from(s, "utf8").toString("base64");
}
function unb64(s: string | null | undefined): string {
  return s ? Buffer.from(s, "base64").toString("utf8") : "";
}

export type ExecutionRequest = {
  languageId: number;
  sourceCode: string;
  stdin: string;
  timeLimitMs: number;
  memoryLimitKb: number;
};

export type ExecutionResult = RawExecution & {
  token: string;
  timeMs: number | null;
  message: string;
};

type Judge0Submission = {
  token: string;
  status?: { id: number; description?: string };
  stdout?: string | null;
  stderr?: string | null;
  compile_output?: string | null;
  message?: string | null;
  time?: string | null;
  memory?: number | null;
};

const MAX_OUTPUT = 65_536;
const FIELDS = "token,status,stdout,stderr,compile_output,message,time,memory";

async function call(cfg: Judge0Config, path: string, init: RequestInit, deadline: number): Promise<unknown> {
  const left = deadline - Date.now();
  if (left <= 0) throw new Judge0Error("Judge0 timed out", "timeout");
  let res: Response;
  try {
    res = await fetch(new URL(path, cfg.JUDGE0_URL.replace(/\/?$/, "/")), {
      ...init,
      headers: headers(cfg),
      cache: "no-store",
      signal: AbortSignal.timeout(Math.min(left, 30_000)),
    });
  } catch (e) {
    const timeout = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
    throw new Judge0Error(`Judge0 request failed: ${e instanceof Error ? e.message : e}`, timeout ? "timeout" : "unavailable");
  }
  if (res.status === 401 || res.status === 403) {
    // RapidAPI explains why (wrong key, not subscribed to the API) in the body.
    const why = (await res.text().catch(() => "")).slice(0, 300);
    throw new Judge0Error(`Judge0 refused the API key (${res.status})${why ? `: ${why}` : ""}`, "rejected", res.status);
  }
  if (res.status === 422) throw new Judge0Error(`Judge0 rejected the request: ${await res.text()}`, "rejected", res.status);
  if (res.status === 429) {
    throw new Judge0Error("Judge0 request limit reached (429): quota or rate limit of the plan", "unavailable", 429);
  }
  if (res.status === 503) throw new Judge0Error("Judge0 is busy (503)", "unavailable", 503);
  if (!res.ok) throw new Judge0Error(`Judge0 HTTP ${res.status}`, "unavailable", res.status);
  return res.json();
}

/**
 * Runs every request on Judge0 (batched, then polled until all finish) and
 * returns the results in the same order. Throws Judge0Error when Judge0
 * cannot be reached or does not finish in JUDGE0_TIMEOUT_SECONDS.
 */
export async function executeAll(requests: ExecutionRequest[], cfg = getJudge0Config()): Promise<ExecutionResult[]> {
  if (requests.length === 0) return [];
  const deadline = Date.now() + cfg.JUDGE0_TIMEOUT_SECONDS * 1000;
  const max = { cpuSeconds: cfg.JUDGE0_MAX_CPU_SECONDS, wallSeconds: cfg.JUDGE0_MAX_WALL_SECONDS, memoryKb: cfg.JUDGE0_MAX_MEMORY_KB };

  // 1. Create submissions (in batches).
  const tokens: string[] = [];
  for (let i = 0; i < requests.length; i += cfg.JUDGE0_BATCH_SIZE) {
    const chunk = requests.slice(i, i + cfg.JUDGE0_BATCH_SIZE).map((r) => ({
      language_id: r.languageId,
      source_code: b64(r.sourceCode),
      stdin: b64(r.stdin),
      ...judge0Limits(r.timeLimitMs, r.memoryLimitKb, max),
      redirect_stderr_to_stdout: false,
    }));
    const created = (await call(
      cfg,
      "submissions/batch?base64_encoded=true",
      { method: "POST", body: JSON.stringify({ submissions: chunk }) },
      deadline,
    )) as ({ token?: string; error?: string } | Record<string, unknown>)[];
    if (!Array.isArray(created) || created.length !== chunk.length) {
      throw new Judge0Error("Judge0 returned an unexpected batch response", "unavailable");
    }
    for (const c of created) {
      const token = typeof c.token === "string" ? c.token : null;
      if (!token) throw new Judge0Error(`Judge0 rejected a submission: ${JSON.stringify(c).slice(0, 300)}`, "rejected");
      tokens.push(token);
    }
  }

  // 2. Poll until every submission has left the queue.
  const done = new Map<string, Judge0Submission>();
  let wait = 300;
  while (done.size < tokens.length) {
    await new Promise((r) => setTimeout(r, wait));
    wait = Math.min(1500, Math.round(wait * 1.4));
    const pending = tokens.filter((t) => !done.has(t));
    for (let i = 0; i < pending.length; i += cfg.JUDGE0_BATCH_SIZE) {
      const part = pending.slice(i, i + cfg.JUDGE0_BATCH_SIZE);
      const res = (await call(
        cfg,
        `submissions/batch?tokens=${part.join(",")}&base64_encoded=true&fields=${FIELDS}`,
        { method: "GET" },
        deadline,
      )) as { submissions?: (Judge0Submission | null)[] };
      for (const s of res.submissions ?? []) {
        if (!s?.token || !s.status) continue;
        if (s.status.id !== JUDGE0_STATUS.IN_QUEUE && s.status.id !== JUDGE0_STATUS.PROCESSING) done.set(s.token, s);
      }
    }
    if (done.size < tokens.length && Date.now() >= deadline) throw new Judge0Error("Judge0 timed out", "timeout");
  }

  return tokens.map((token) => {
    const s = done.get(token)!;
    const time = s.time != null ? Number.parseFloat(s.time) : NaN;
    return {
      token,
      statusId: s.status!.id,
      stdout: unb64(s.stdout).slice(0, MAX_OUTPUT),
      stderr: unb64(s.stderr).slice(0, MAX_OUTPUT),
      compileOutput: unb64(s.compile_output).slice(0, MAX_OUTPUT),
      message: unb64(s.message).slice(0, 2000),
      timeMs: Number.isFinite(time) ? Math.round(time * 1000) : null,
      memoryKb: typeof s.memory === "number" ? s.memory : null,
    };
  });
}

/** Lightweight health check for the admin/teacher UI and the README steps. */
export async function judge0About(cfg = getJudge0Config()): Promise<{ version?: string }> {
  return (await call(cfg, "about", { method: "GET" }, Date.now() + 10_000)) as { version?: string };
}
