import { authorize } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { rateLimit, LIMITS } from "@/lib/rate-limit";
import { activityBatchSchema } from "@/lib/validation/proctoring";
import type { Json } from "@/types/database";

/**
 * Behaviour log of a running examination. The browser posts small batches
 * (fetch with keepalive, or navigator.sendBeacon when the page closes). The
 * events are written by public.log_exam_activity with the student's own
 * Supabase session, so the database checks that the session is the
 * student's own and still running, and decides the severity itself.
 */
export async function POST(request: Request) {
  // Same-origin only: a page on another site must not add entries.
  const origin = request.headers.get("origin");
  if (origin) {
    const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
    let originHost = "";
    try {
      originHost = new URL(origin).host;
    } catch {
      // invalid origin
    }
    if (!host || originHost !== host) return Response.json({ ok: false, error: "forbidden" }, { status: 403 });
  }

  const user = await authorize("student");
  if (!user) return Response.json({ ok: false, error: "session" }, { status: 401 });

  let body: unknown;
  try {
    body = JSON.parse(await request.text());
  } catch {
    return Response.json({ ok: false, error: "invalid_value" }, { status: 400 });
  }
  const parsed = activityBatchSchema.safeParse(body);
  if (!parsed.success) return Response.json({ ok: false, error: "invalid_value" }, { status: 400 });

  if (!(await rateLimit(`activity:${user.id}`, LIMITS.activity.limit, LIMITS.activity.windowSeconds))) {
    return Response.json({ ok: false, error: "rate_limited" }, { status: 429 });
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("log_exam_activity", {
    p_session_id: parsed.data.sessionId,
    p_events: parsed.data.events as unknown as Json,
  });
  if (error) {
    const msg = error.message ?? "";
    if (msg.includes("ACTIVITY_CLOSED")) return Response.json({ ok: false, error: "closed" }, { status: 409 });
    if (msg.includes("ACTIVITY_NOT_FOUND") || msg.includes("ACTIVITY_FORBIDDEN")) {
      return Response.json({ ok: false, error: "session_not_found" }, { status: 403 });
    }
    console.error("[activity]", msg);
    return Response.json({ ok: false, error: "server" }, { status: 500 });
  }
  return Response.json({ ok: true, counts: data });
}
