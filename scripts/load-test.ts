/**
 * LOAD TEST: many students taking one examination at the same time.
 *
 * Every simulated student goes through the real website exactly like a
 * browser does (sign-in page, Start button, examination page, auto-save,
 * "Finish examination"), so the test measures the whole chain:
 * Vercel (Next.js Server Actions) -> Supabase (Auth, PostgREST, Postgres).
 *
 *   npm run loadtest -- setup     creates a TEST course, exam and N test students
 *   npm run loadtest -- run       all students sign in, answer and hand in together
 *   npm run loadtest -- cleanup   deletes everything "setup" created
 *   npm run loadtest -- all       setup + run + cleanup
 *
 * It never touches existing courses or examinations: it only uses what
 * "setup" created (listed in loadtest-state.json) and "cleanup" deletes only
 * those rows and accounts.
 *
 * Settings (environment variables, e.g. in .env.loadtest):
 *   BASE_URL                      website to test, e.g. https://your-app.vercel.app
 *   NEXT_PUBLIC_SUPABASE_URL      Supabase project URL (same as the website uses)
 *   SUPABASE_SECRET_KEY           secret / service_role key (only for setup, verify, cleanup)
 *   SYNTHETIC_EMAIL_DOMAIN        same value as on the website (students.exam.local by default)
 *   LOADTEST_STUDENTS             number of students (default 80)
 *   LOADTEST_MINUTES              minutes of answering before everyone hands in (default 5)
 *   LOADTEST_LOGIN_SPREAD_SEC     students arrive and sign in over this many seconds (default 60; 0 = all at once)
 *   LOADTEST_START_SPREAD_SEC     everyone presses Start within this many seconds (default 10)
 *   LOADTEST_JUDGE=1              also press "Submit Answer" once per student (uses Judge0 quota!)
 *   LOADTEST_CONFIRM=yes          required when Supabase is not on this computer (a real project)
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { buildLogicQuestion, type LogicAuthoring } from "../src/lib/exam/logic";
import type { Database, Json } from "../src/types/database";

// ------------------------------------------------------------------ settings

const STATE_FILE = process.env.LOADTEST_STATE_FILE || "loadtest-state.json";
const REPORT_FILE = process.env.LOADTEST_REPORT_FILE || "loadtest-report.json";
const env = (k: string, d = "") => (process.env[k] ?? d).trim();
const num = (k: string, d: number) => {
  const v = Number(env(k, String(d)));
  return Number.isFinite(v) && v >= 0 ? v : d;
};

const SUPABASE_URL = env("NEXT_PUBLIC_SUPABASE_URL");
const SECRET_KEY = env("SUPABASE_SECRET_KEY") || env("SUPABASE_SERVICE_ROLE_KEY");
const BASE_URL = env("BASE_URL", "http://localhost:3000").replace(/\/+$/, "");
const EMAIL_DOMAIN = env("SYNTHETIC_EMAIL_DOMAIN", "students.exam.local").toLowerCase();
const STUDENTS = Math.max(1, Math.min(500, Math.floor(num("LOADTEST_STUDENTS", 80))));
const MINUTES = num("LOADTEST_MINUTES", 5);
const LOGIN_SPREAD = num("LOADTEST_LOGIN_SPREAD_SEC", 60);
const START_SPREAD = num("LOADTEST_START_SPREAD_SEC", 10);
const USE_JUDGE = env("LOADTEST_JUDGE") === "1";
const REQUEST_TIMEOUT_MS = 60_000;

const isLocal = (u: string) => /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/.test(u);

function requireAdminEnv() {
  if (!SUPABASE_URL || !SECRET_KEY) {
    fail("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SECRET_KEY (put them in .env.loadtest).");
  }
  if (!isLocal(SUPABASE_URL) && env("LOADTEST_CONFIRM") !== "yes") {
    fail(
      `Supabase is ${SUPABASE_URL}, not this computer.\n` +
        `This creates TEST accounts and a TEST course there (and "cleanup" removes them).\n` +
        `Set LOADTEST_CONFIRM=yes to go ahead.`,
    );
  }
}

function admin(): SupabaseClient<Database> {
  requireAdminEnv();
  return createClient<Database>(SUPABASE_URL, SECRET_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function fail(msg: string): never {
  console.error(`\n✗ ${msg}\n`);
  process.exit(1);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, Math.max(0, ms)));
const pad = (n: number, w = 3) => String(n).padStart(w, "0");

// ------------------------------------------------------------------ state

type Student = { id: string; studentId: string; email: string; password: string };
type State = {
  run: string;
  createdAt: string;
  supabaseUrl: string;
  teacherId: string;
  courseId: string;
  examId: string;
  questions: { code: string; choice: string; predict: string };
  choice: { correct: string; wrong: string; maxScore: number };
  predict: { correct: string; maxScore: number };
  students: Student[];
};

function readState(): State {
  if (!existsSync(STATE_FILE)) fail(`${STATE_FILE} not found. Run "setup" first.`);
  return JSON.parse(readFileSync(STATE_FILE, "utf8")) as State;
}

// ------------------------------------------------------------------ setup

async function inBatches<T, R>(items: T[], size: number, fn: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(...(await Promise.all(items.slice(i, i + size).map((it, j) => fn(it, i + j)))));
  }
  return out;
}

const logicBase: LogicAuthoring = {
  type: "multiple_choice",
  language: "Python 3",
  source: "",
  parsonsIndent: false,
  ignoreCase: false,
  ignoreWhitespace: true,
  expectedOutputs: [],
  bugLines: [],
  revealBugCount: false,
};

function buildLogic(a: Partial<LogicAuthoring>) {
  const r = buildLogicQuestion({ ...logicBase, ...a });
  if (!r.ok) throw new Error(`logic question: ${r.field} ${r.error}`);
  return { content: r.content as unknown as NonNullable<Json>, key: r.answerKey as unknown as NonNullable<Json> };
}

async function setup() {
  if (existsSync(STATE_FILE)) {
    fail(`${STATE_FILE} already exists (an earlier test). Run "cleanup" first, or delete the file.`);
  }
  const db = admin();
  const run = randomBytes(3).toString("hex").toUpperCase();
  const minutesFromNow = (m: number) => new Date(Date.now() + m * 60_000).toISOString();
  console.log(`Setting up load test ${run} on ${SUPABASE_URL} with ${STUDENTS} students...`);

  // Teacher who owns the test course (cannot sign in: random password, never shown).
  const { data: t, error: te } = await db.auth.admin.createUser({
    email: `loadtest-teacher-${run.toLowerCase()}@loadtest.invalid`,
    password: randomBytes(18).toString("base64url"),
    email_confirm: true,
    app_metadata: { role: "teacher", staff_id: `LT${run}T` },
    user_metadata: { full_name: `LOADTEST ${run} teacher` },
  });
  if (te || !t.user) throw new Error(`teacher: ${te?.message}`);
  const teacherId = t.user.id;

  // State is written early so "cleanup" can remove a half-finished setup.
  const state: State = {
    run,
    createdAt: new Date().toISOString(),
    supabaseUrl: SUPABASE_URL,
    teacherId,
    courseId: randomUUID(),
    examId: randomUUID(),
    questions: { code: randomUUID(), choice: randomUUID(), predict: randomUUID() },
    choice: { correct: "b", wrong: "a", maxScore: 2 },
    predict: { correct: "0\n2\n4", maxScore: 3 },
    students: [],
  };
  const save = () => writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
  save();

  // Students: student IDs LT<run><nnn>, signing in with the student ID like real students.
  const password = `Lt-${randomBytes(9).toString("base64url")}`;
  const wanted = Array.from({ length: STUDENTS }, (_, i) => `LT${run}${pad(i + 1)}`);
  await inBatches(wanted, 10, async (sid) => {
    const email = `${sid.toLowerCase()}@${EMAIL_DOMAIN}`;
    const { data, error } = await db.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      app_metadata: { role: "student", student_id: sid },
      user_metadata: { full_name: `LOADTEST ${run} student ${sid.slice(-3)}` },
    });
    if (error || !data.user) throw new Error(`student ${sid}: ${error?.message}`);
    state.students.push({ id: data.user.id, studentId: sid, email, password });
  });
  state.students.sort((a, b) => a.studentId.localeCompare(b.studentId));
  save();
  console.log(`  ✓ ${state.students.length} test students (password is in ${STATE_FILE})`);

  const check = (what: string, error: { message: string } | null) => {
    if (error) throw new Error(`${what}: ${error.message}`);
  };
  check(
    "course",
    (
      await db.from("courses").insert({
        id: state.courseId,
        code: `LT${run}`,
        name: `LOADTEST ${run} (test only, safe to delete)`,
        academic_year: 2569,
        semester: 2,
        description: "Created by scripts/load-test.ts. Removed by its cleanup step.",
        created_by: teacherId,
      })
    ).error,
  );
  check(
    "course teacher",
    (await db.from("course_teachers").upsert(
      { course_id: state.courseId, teacher_id: teacherId, role: "owner" },
      { onConflict: "course_id,teacher_id" },
    )).error,
  );
  check(
    "enrolments",
    (await db.from("course_enrollments").insert(
      state.students.map((s) => ({ course_id: state.courseId, student_id: s.id, enrolled_by: teacherId })),
    )).error,
  );

  check(
    "examination",
    (
      await db.from("examinations").insert({
        id: state.examId,
        course_id: state.courseId,
        title: `LOADTEST ${run}: ${STUDENTS} students at once`,
        start_at: minutesFromNow(60),
        end_at: minutesFromNow(240),
        duration_minutes: Math.max(30, Math.ceil(MINUTES) + 30),
        require_fullscreen: false,
        created_by: teacherId,
      })
    ).error,
  );
  check(
    "language",
    (await db.from("examination_languages").insert({ examination_id: state.examId, language_key: "python3" })).error,
  );

  const choice = buildLogic({ type: "multiple_choice", options: ["O(1)", "O(n)", "O(n^2)"], correctOptions: [1] });
  const predict = buildLogic({
    type: "predict_output",
    source: "for i in range(3):\n    print(i * 2)",
    expectedOutputs: [state.predict.correct],
  });
  // One insert per question: a bulk insert would send NULL for the columns a row leaves out.
  const questionRows: Database["public"]["Tables"]["examination_questions"]["Insert"][] = [
        {
          id: state.questions.code,
          examination_id: state.examId,
          position: 1,
          title: "Sum of two numbers",
          description: "Read two integers and print their sum.",
          max_score: 10,
          starter_code: { python3: "a, b = map(int, input().split())\n" },
          question_type: "code",
          content: {},
          scoring_mode: "partial",
        },
        {
          id: state.questions.choice,
          examination_id: state.examId,
          position: 2,
          title: "Complexity",
          description: "Time complexity of a single loop over n items?",
          max_score: state.choice.maxScore,
          question_type: "multiple_choice",
          content: choice.content,
          scoring_mode: "partial",
        },
        {
          id: state.questions.predict,
          examination_id: state.examId,
          position: 3,
          title: "Predict the output",
          max_score: state.predict.maxScore,
          question_type: "predict_output",
          content: predict.content,
          scoring_mode: "all_or_nothing",
        },
  ];
  for (const row of questionRows) check(`question ${row.position}`, (await db.from("examination_questions").insert(row)).error);
  check(
    "test cases",
    (await db.from("test_cases").insert([
      { question_id: state.questions.code, position: 1, input: "1 2", expected_output: "3", is_hidden: false },
      { question_id: state.questions.code, position: 2, input: "10 -4", expected_output: "6", is_hidden: true },
    ])).error,
  );
  check(
    "answer keys",
    (await db.from("question_answer_keys").insert([
      { question_id: state.questions.choice, answer_key: choice.key },
      { question_id: state.questions.predict, answer_key: predict.key },
    ])).error,
  );
  // Open it now, then publish.
  check(
    "open",
    (await db.from("examinations").update({ start_at: minutesFromNow(-2), end_at: minutesFromNow(240) }).eq("id", state.examId))
      .error,
  );
  check("publish", (await db.from("examinations").update({ status: "published" }).eq("id", state.examId)).error);
  save();

  console.log(`  ✓ test course LT${run} and a published examination with 3 questions (open for 4 hours)`);
  console.log(`\nNext: npm run loadtest -- run`);
}

// ------------------------------------------------------------------ metrics

type Sample = { ms: number; ok: boolean; error?: string };
const samples = new Map<string, Sample[]>();
function record(name: string, ms: number, ok: boolean, error?: string) {
  let list = samples.get(name);
  if (!list) samples.set(name, (list = []));
  list.push({ ms, ok, error });
}
const pct = (sorted: number[], p: number) =>
  sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] : 0;

function summary() {
  const rows = [...samples.entries()].map(([name, list]) => {
    const ms = list.map((s) => s.ms).sort((a, b) => a - b);
    const errors: Record<string, number> = {};
    for (const s of list) if (!s.ok) errors[s.error ?? "?"] = (errors[s.error ?? "?"] ?? 0) + 1;
    return {
      step: name,
      requests: list.length,
      failed: list.filter((s) => !s.ok).length,
      p50_ms: Math.round(pct(ms, 50)),
      p95_ms: Math.round(pct(ms, 95)),
      p99_ms: Math.round(pct(ms, 99)),
      max_ms: Math.round(ms[ms.length - 1] ?? 0),
      errors,
    };
  });
  return rows;
}

// ------------------------------------------------------------------ one simulated browser

class Browser {
  private jar = new Map<string, string>();

  constructor(private readonly label: string) {}

  private cookieHeader() {
    return [...this.jar.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
  }

  private storeCookies(res: Response) {
    for (const c of res.headers.getSetCookie()) {
      const [pair, ...attrs] = c.split(";");
      const eq = pair.indexOf("=");
      if (eq < 1) continue;
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      const expired = attrs.some((a) => /^\s*max-age=0\s*$/i.test(a)) || value === "";
      if (expired) this.jar.delete(name);
      else this.jar.set(name, value);
    }
  }

  /** One HTTP request, timed. A network error or timeout comes back as `error`. */
  async request(path: string, init: RequestInit = {}): Promise<{ res: Response | null; body: string; ms: number; error?: string }> {
    const t0 = performance.now();
    try {
      const res = await fetch(BASE_URL + path, {
        ...init,
        redirect: "manual",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        headers: { ...(init.headers as Record<string, string>), cookie: this.cookieHeader(), "user-agent": "exam-loadtest/1.0" },
      });
      this.storeCookies(res);
      const body = await res.text();
      return { res, body, ms: performance.now() - t0 };
    } catch (e) {
      const msg = e instanceof Error ? (e.name === "TimeoutError" ? "timeout" : e.message) : String(e);
      return { res: null, body: "", ms: performance.now() - t0, error: `network: ${msg}` };
    }
  }

  async page(step: string, path: string): Promise<string | null> {
    const { res, body, ms, error } = await this.request(path, { headers: { accept: "text/html" } });
    const ok = res?.status === 200;
    const loc = res?.headers.get("location");
    record(step, ms, ok, ok ? undefined : (error ?? `HTTP ${res?.status}${loc ? " -> " + loc : ""}`));
    return ok ? body : null;
  }

  /**
   * Calls a Server Action the way the React client does: POST to the page
   * with the Next-Action header; the reply is a React Server Components
   * stream whose row "1" holds the return value.
   */
  async action<T>(_step: string, path: string, actionId: string, body: BodyInit, contentType?: string): Promise<ActionReply<T>> {
    const headers: Record<string, string> = { "next-action": actionId, accept: "text/x-component", origin: BASE_URL };
    if (contentType) headers["content-type"] = contentType;
    const { res, body: text, ms, error } = await this.request(path, { method: "POST", headers, body });
    const redirect = res?.headers.get("x-action-redirect")?.split(";")[0] ?? null;
    const value = res && res.status < 400 ? parseActionResult<T>(text) : null;
    return { value, redirect, ms, error: error ?? (res && res.status >= 400 ? `HTTP ${res.status}` : undefined) };
  }

  /** Calls a JSON Server Action that answers { ok, error? } and records the outcome. */
  async call(step: string, path: string, actionId: string, arg: unknown): Promise<{ ok: boolean; error?: string; value: Record<string, unknown> | null }> {
    const r = await this.action<Record<string, unknown>>(step, path, actionId, JSON.stringify([arg]), "text/plain;charset=UTF-8");
    const ok = r.value?.ok === true;
    const err = ok ? undefined : (r.error ?? (typeof r.value?.error === "string" ? r.value.error : "bad reply"));
    record(step, r.ms, ok, err);
    return { ok, error: err, value: r.value };
  }

  toString() {
    return this.label;
  }
}

type ActionReply<T> = { value: T | null; redirect: string | null; ms: number; error?: string };

function parseActionResult<T>(text: string): T | null {
  const rows = new Map<string, string>();
  for (const line of text.split("\n")) {
    const m = /^([0-9a-f]+):(.*)$/.exec(line);
    if (m) rows.set(m[1], m[2]);
  }
  const head = rows.get("0");
  let ref = "1";
  if (head) {
    try {
      const a = (JSON.parse(head) as { a?: string }).a;
      if (typeof a === "string" && a.startsWith("$@")) ref = a.slice(2);
    } catch {
      /* keep "1" */
    }
  }
  const raw = rows.get(ref);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

/**
 * Encodes (prevState, FormData) the way React's encodeReply does for
 * useActionState forms: the form fields as "_1_<name>", then the argument
 * list in field "0". The order matters: the server reads "0" last.
 */
function formActionBody(fields: Record<string, string>) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(`_1_${k}`, v);
  fd.append("0", JSON.stringify([{}, "$K1"]));
  return fd;
}

/** Finds Server Action ids by their names in the page's JavaScript files. */
async function findActionIds(html: string, names: string[], ids: Record<string, string>) {
  const scripts = [...new Set([...html.matchAll(/<script[^>]+src="([^"]+\.js[^"]*)"/g)].map((m) => m[1]))];
  const re = /"([0-9a-f]{40,})",\s*[\w$.]+\.callServer,\s*void 0,\s*[\w$.]+\.findSourceMapURL,\s*"(\w+)"/g;
  await Promise.all(
    scripts.map(async (src) => {
      const res = await fetch(new URL(src, BASE_URL));
      if (!res.ok) return;
      for (const m of (await res.text()).matchAll(re)) if (names.includes(m[2])) ids[m[2]] = m[1];
    }),
  );
  const missing = names.filter((n) => !ids[n]);
  if (missing.length) throw new Error(`could not find Server Actions ${missing.join(", ")} on ${BASE_URL}`);
}

// ------------------------------------------------------------------ run

type Outcome = {
  studentId: string;
  phase: string;
  ok: boolean;
  error?: string;
  sessionId?: string;
  lastCode?: string;
  choice?: string;
  predict?: string;
  codeSaves: number;
  finished: boolean;
  judged?: boolean;
};

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/;

async function run() {
  const state = readState();
  const db = admin();
  const examId = state.examId;
  const students = state.students.slice(0, STUDENTS);
  const ids: Record<string, string> = {};

  console.log(`Load test ${state.run}: ${students.length} students against ${BASE_URL}`);
  console.log(
    `  sign-in spread ${LOGIN_SPREAD}s, Start within ${START_SPREAD}s, ${MINUTES} min of answering, then everyone hands in together` +
      (USE_JUDGE ? ", with Judge0 Submit" : ""),
  );

  // Action ids of the sign-in page now; the examination page's after the first student opens it.
  const loginHtml = await (await fetch(BASE_URL + "/login")).text();
  await findActionIds(loginHtml, ["signIn"], ids);

  const t0 = Date.now();
  const startAt = t0 + LOGIN_SPREAD * 1000 + 15_000; // the "teacher says start" moment
  const finishAt = startAt + START_SPREAD * 1000 + MINUTES * 60_000; // everyone hands in
  let takeIdsPromise: Promise<void> | null = null;
  const progress = { signedIn: 0, started: 0, finished: 0 };
  const ticker = setInterval(() => {
    const sec = Math.round((Date.now() - t0) / 1000);
    const saves = samples.get("save code (auto-save)")?.length ?? 0;
    console.log(
      `  [${sec}s] signed in ${progress.signedIn}/${students.length}, started ${progress.started}, ` +
        `code saves ${saves}, handed in ${progress.finished}`,
    );
  }, 15_000);

  const simulate = async (s: Student, index: number): Promise<Outcome> => {
    const out: Outcome = { studentId: s.studentId, phase: "sign-in", ok: false, codeSaves: 0, finished: false };
    const b = new Browser(s.studentId);
    const takePath = `/student/take/${examId}`;
    try {
      // 1. Arrive and sign in.
      await sleep((LOGIN_SPREAD * 1000 * index) / Math.max(1, students.length - 1 || 1));
      await b.page("open sign-in page", "/login");
      const login = await b.action<{ error?: string }>(
        "sign in",
        "/login",
        ids.signIn,
        formActionBody({ identifier: s.studentId, password: s.password, next: "" }),
      );
      record("sign in", login.ms, Boolean(login.redirect), login.redirect ? undefined : (login.error ?? login.value?.error ?? "no redirect"));
      if (!login.redirect) throw new Error(`sign in: ${login.error ?? login.value?.error ?? "no redirect"}`);
      progress.signedIn++;
      await b.page("open student home", login.redirect.startsWith("/") ? login.redirect : "/student");

      // 2. Wait on the examination page for the start, then press Start.
      out.phase = "start";
      await b.page("open examination page", `/student/exams/${examId}`);
      await sleep(startAt - Date.now() + Math.random() * START_SPREAD * 1000);
      if (!ids.startExam) {
        const html = await b.page("open examination page", `/student/exams/${examId}`);
        if (html && !ids.startExam) await findActionIds(html, ["startExam"], ids).catch(() => {});
      }
      if (!ids.startExam) throw new Error("startExam action not found");
      const start = await b.action<{ error?: string }>("press Start", `/student/exams/${examId}`, ids.startExam, formActionBody({ examId }));
      record("press Start", start.ms, Boolean(start.redirect), start.redirect ? undefined : (start.error ?? start.value?.error ?? "no redirect"));
      if (!start.redirect) throw new Error(`start: ${start.error ?? start.value?.error ?? "no redirect"}`);
      const takeHtml = await b.page("open examination workspace", takePath);
      if (!takeHtml) throw new Error("examination workspace did not open");
      if (!ids.saveAnswer) {
        takeIdsPromise ??= findActionIds(takeHtml, ["saveAnswer", "saveLogicAnswer", "finishExam", "getSessionTiming", "submitAnswer"], ids);
        await takeIdsPromise;
      }
      // The session id is in the page data; ask the database if the markup changed.
      out.sessionId = /"session":\{[^}]*?"id":"([0-9a-f-]{36})"/.exec(takeHtml.replace(/\\"/g, '"'))?.[1];
      if (!out.sessionId || !UUID_RE.test(out.sessionId)) {
        const { data } = await db
          .from("examination_sessions")
          .select("id")
          .eq("examination_id", examId)
          .eq("student_id", s.id)
          .maybeSingle();
        out.sessionId = data?.id;
      }
      if (!out.sessionId) throw new Error("no examination session");
      progress.started++;

      // 3. Answer: type code (auto-save every 3-6 s), pick a choice, write an output.
      out.phase = "answering";
      const sessionId = out.sessionId;
      const correct = index % 2 === 0; // half answer the logic questions correctly
      out.choice = correct ? state.choice.correct : state.choice.wrong;
      out.predict = correct ? state.predict.correct : "0\n1\n2";
      let lines = ["a, b = map(int, input().split())"];
      const saveCode = async (step: string) => {
        const code = lines.join("\n") + "\n";
        const r = await b.call(step, takePath, ids.saveAnswer, {
          sessionId,
          questionId: state.questions.code,
          languageKey: "python3",
          sourceCode: code,
        });
        if (r.ok) {
          out.lastCode = code;
          out.codeSaves++;
        }
        return r.ok;
      };
      const saveLogic = (questionId: string, answer: Record<string, unknown>) =>
        b.call("save choice/output answer", takePath, ids.saveLogicAnswer, { sessionId, questionId, answer });
      const timing = () => b.call("check time left (every 30 s)", takePath, ids.getSessionTiming, { sessionId });
      const activity = async () => {
        const { res, ms, error } = await b.request("/api/exam/activity", {
          method: "POST",
          headers: { "content-type": "text/plain;charset=UTF-8", origin: BASE_URL },
          body: JSON.stringify({ sessionId, events: [{ type: "window_focus", at: new Date().toISOString() }] }),
        });
        record("behaviour log", ms, Boolean(res?.ok), res?.ok ? undefined : (error ?? `HTTP ${res?.status}`));
      };

      await activity();
      let nextTiming = Date.now() + 30_000;
      let logicDone = false;
      const logicAt = Date.now() + Math.random() * Math.max(10_000, MINUTES * 30_000);
      while (Date.now() < finishAt - 4_000) {
        await sleep(3_000 + Math.random() * 3_000);
        if (Date.now() >= finishAt - 4_000) break;
        lines.push(`print(a + b)  # line ${lines.length} by ${s.studentId}`);
        if (lines.length > 60) lines = lines.slice(0, 1).concat(lines.slice(-40));
        await saveCode("save code (auto-save)");
        if (!logicDone && Date.now() >= logicAt) {
          logicDone = true;
          await saveLogic(state.questions.choice, { selected: [correct ? state.choice.wrong : state.choice.correct] });
          await saveLogic(state.questions.predict, { output: "draft" });
          await saveLogic(state.questions.choice, { selected: [out.choice] }); // changed their mind
          await saveLogic(state.questions.predict, { output: out.predict });
        }
        if (Date.now() >= nextTiming) {
          nextTiming += 30_000;
          await timing();
        }
      }
      if (!logicDone) {
        await saveLogic(state.questions.choice, { selected: [out.choice] });
        await saveLogic(state.questions.predict, { output: out.predict });
      }

      // 4. Everyone hands in at the same moment: last save, (Submit Answer), Finish.
      out.phase = "hand in";
      await sleep(finishAt - Date.now());
      lines = ["a, b = map(int, input().split())", `# final ${s.studentId}`, "print(a + b)"];
      await saveCode("final save (everyone at once)");
      if (USE_JUDGE) {
        const r = await b.call("Submit Answer (Judge0)", takePath, ids.submitAnswer, {
          sessionId,
          questionId: state.questions.code,
          languageKey: "python3",
          sourceCode: out.lastCode ?? "",
        });
        out.judged = r.ok;
      }
      const fin = await b.call("finish examination (everyone at once)", takePath, ids.finishExam, { sessionId });
      out.finished = fin.ok;
      if (!fin.ok) throw new Error(`finish: ${fin.error}`);
      progress.finished++;
      out.phase = "done";
      out.ok = true;
    } catch (e) {
      out.error = e instanceof Error ? e.message : String(e);
    }
    return out;
  };

  const outcomes = await Promise.all(students.map((s, i) => simulate(s, i)));
  clearInterval(ticker);
  const wallSec = Math.round((Date.now() - t0) / 1000);

  // ---- verify in the database
  console.log("\nChecking the database...");
  const verify = await verifyRun(db, state, outcomes);

  const steps = summary();
  console.log("\nResponse times per step (ms):");
  console.table(
    steps.map((r) => ({
      step: r.step,
      requests: r.requests,
      failed: r.failed,
      p50: r.p50_ms,
      p95: r.p95_ms,
      p99: r.p99_ms,
      max: r.max_ms,
    })),
  );
  for (const r of steps) {
    if (r.failed) console.log(`  ${r.step}: ${Object.entries(r.errors).map(([k, v]) => `${v}× ${k}`).join(", ")}`);
  }
  const failedStudents = outcomes.filter((o) => !o.ok);
  for (const o of failedStudents.slice(0, 20)) console.log(`  ✗ ${o.studentId} stopped at "${o.phase}": ${o.error}`);
  if (failedStudents.length > 20) console.log(`  ... and ${failedStudents.length - 20} more`);

  const total = steps.reduce((n, r) => n + r.requests, 0);
  const totalFailed = steps.reduce((n, r) => n + r.failed, 0);
  console.log("\nResult:");
  console.log(`  students who finished the whole exam : ${outcomes.length - failedStudents.length}/${outcomes.length}`);
  console.log(`  requests                             : ${total} (${totalFailed} failed, ${((100 * totalFailed) / Math.max(1, total)).toFixed(2)}%)`);
  for (const line of verify.lines) console.log(`  ${line}`);
  const passed = failedStudents.length === 0 && verify.ok;
  console.log(`\n${passed ? "✓ PASS" : "✗ FAIL"}: ${outcomes.length} students, ${wallSec}s\n`);

  writeFileSync(
    REPORT_FILE,
    JSON.stringify(
      {
        run: state.run,
        baseUrl: BASE_URL,
        students: outcomes.length,
        settings: { MINUTES, LOGIN_SPREAD, START_SPREAD, USE_JUDGE },
        wallSeconds: wallSec,
        passed,
        steps,
        verify,
        failedStudents,
      },
      null,
      2,
    ),
  );
  console.log(`Full report: ${REPORT_FILE}`);
  return passed;
}

async function verifyRun(db: SupabaseClient<Database>, state: State, outcomes: Outcome[]) {
  const lines: string[] = [];
  let ok = true;
  const byStudent = new Map(state.students.map((s) => [s.id, s.studentId]));
  const outcomeBySid = new Map(outcomes.map((o) => [o.studentId, o]));

  const { data: sessions, error } = await db
    .from("examination_sessions")
    .select("id, student_id, status")
    .eq("examination_id", state.examId);
  if (error) return { ok: false, lines: [`database check failed: ${error.message}`] };
  const submitted = (sessions ?? []).filter((s) => s.status === "submitted").length;
  lines.push(`sessions handed in (database)         : ${submitted}/${outcomes.length}`);
  if (submitted !== outcomes.length) ok = false;

  const sessionIds = (sessions ?? []).map((s) => s.id);
  const sidOfSession = new Map((sessions ?? []).map((s) => [s.id, byStudent.get(s.student_id) ?? "?"]));
  const answers: { session_id: string; question_id: string; source_code: string | null; answer: Json | null; revision: number }[] = [];
  const subs: { session_id: string; question_id: string; status: string; auto_score: number | null; is_final: boolean }[] = [];
  for (let i = 0; i < sessionIds.length; i += 50) {
    const chunk = sessionIds.slice(i, i + 50);
    const a = await db.from("student_answers").select("session_id, question_id, source_code, answer, revision").in("session_id", chunk);
    const s = await db.from("submissions").select("session_id, question_id, status, auto_score, is_final").in("session_id", chunk);
    if (a.error || s.error) return { ok: false, lines: [...lines, `database check failed: ${(a.error ?? s.error)!.message}`] };
    answers.push(...(a.data as typeof answers));
    subs.push(...(s.data as unknown as typeof subs));
  }

  // Code: the last code each student saved is exactly what is stored.
  let codeOk = 0;
  let saves = 0;
  const mismatched: string[] = [];
  for (const o of outcomes) {
    if (!o.sessionId) continue;
    const row = answers.find((r) => r.session_id === o.sessionId && r.question_id === state.questions.code);
    saves += o.codeSaves;
    if (row && o.lastCode !== undefined && row.source_code === o.lastCode && row.revision >= o.codeSaves) codeOk++;
    else mismatched.push(o.studentId);
  }
  lines.push(`latest code stored correctly          : ${codeOk}/${outcomes.length} (${saves} successful saves)`);
  if (codeOk !== outcomes.length) {
    ok = false;
    if (mismatched.length) lines.push(`  not matching: ${mismatched.slice(0, 15).join(", ")}${mismatched.length > 15 ? " ..." : ""}`);
  }

  // Logic questions: graded by the database on save; check the score of the final answer.
  let graded = 0;
  const wrongScore: string[] = [];
  for (const sid of sessionIds) {
    const studentId = sidOfSession.get(sid) ?? "?";
    const o = outcomeBySid.get(studentId);
    if (!o) continue;
    const choice = subs.find((x) => x.session_id === sid && x.question_id === state.questions.choice && x.is_final);
    const predict = subs.find((x) => x.session_id === sid && x.question_id === state.questions.predict && x.is_final);
    const expChoice = o.choice === state.choice.correct ? state.choice.maxScore : 0;
    const expPredict = o.predict === state.predict.correct ? state.predict.maxScore : 0;
    if (
      choice?.status === "graded" &&
      predict?.status === "graded" &&
      Number(choice.auto_score) === expChoice &&
      Number(predict.auto_score) === expPredict
    ) {
      graded++;
    } else wrongScore.push(studentId);
  }
  lines.push(`choice + output answers graded right  : ${graded}/${outcomes.length}`);
  if (graded !== outcomes.length) {
    ok = false;
    if (wrongScore.length) lines.push(`  not matching: ${wrongScore.slice(0, 15).join(", ")}${wrongScore.length > 15 ? " ..." : ""}`);
  }

  if (USE_JUDGE) {
    const codeSubs = subs.filter((x) => x.question_id === state.questions.code && x.is_final);
    const done = codeSubs.filter((x) => x.status === "graded").length;
    lines.push(`code graded by Judge0                 : ${done}/${outcomes.length}`);
    if (done !== outcomes.length) ok = false;
  }
  return { ok, lines };
}

// ------------------------------------------------------------------ cleanup

async function cleanup() {
  if (!existsSync(STATE_FILE)) {
    console.log(`${STATE_FILE} not found: nothing to clean up.`);
    return;
  }
  const state = readState();
  const db = admin();
  if (state.supabaseUrl !== SUPABASE_URL) {
    fail(`${STATE_FILE} belongs to ${state.supabaseUrl}, but NEXT_PUBLIC_SUPABASE_URL is ${SUPABASE_URL}.`);
  }
  console.log(`Removing load test ${state.run} (course LT${state.run}, ${state.students.length} test students)...`);
  const step = async (what: string, p: PromiseLike<{ error: { message: string } | null }>) => {
    const { error } = await p;
    if (error) console.log(`  ! ${what}: ${error.message}`);
  };
  await step("examination", db.from("examinations").delete().eq("id", state.examId).eq("course_id", state.courseId));
  await step("course", db.from("courses").delete().eq("id", state.courseId));
  let removed = 0;
  await inBatches([...state.students.map((s) => s.id), state.teacherId], 10, async (id) => {
    const { error } = await db.auth.admin.deleteUser(id);
    if (!error || /not.?found/i.test(error.message)) removed++;
    else console.log(`  ! account ${id}: ${error.message}`);
  });
  const { count } = await db.from("examinations").select("id", { count: "exact", head: true }).eq("id", state.examId);
  if ((count ?? 0) === 0 && removed === state.students.length + 1) {
    unlinkSync(STATE_FILE);
    console.log(`  ✓ removed the examination, the course and ${removed} test accounts`);
  } else {
    console.log(`  Some items were not removed; ${STATE_FILE} is kept so you can run cleanup again.`);
    process.exitCode = 1;
  }
}

// ------------------------------------------------------------------ main

async function main(cmd: string | undefined) {
  try {
    if (cmd === "setup") await setup();
    else if (cmd === "run") process.exitCode = (await run()) ? 0 : 1;
    else if (cmd === "cleanup") await cleanup();
    else if (cmd === "all") {
      await setup();
      const passed = await run();
      await cleanup();
      process.exitCode = passed ? 0 : 1;
    } else {
      console.log("Usage: npm run loadtest -- setup | run | cleanup | all   (settings: see the top of scripts/load-test.ts)");
      process.exitCode = 1;
    }
  } catch (e) {
    console.error(`\n✗ ${e instanceof Error ? e.message : String(e)}`);
    console.error(`  If setup stopped half-way, run: npm run loadtest -- cleanup\n`);
    process.exitCode = 1;
  }
}

void main(process.argv[2]);
