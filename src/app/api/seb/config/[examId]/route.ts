import type { NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth/dal";
import { createAdminClient } from "@/lib/supabase/admin";
import { getServerEnv } from "@/lib/env";
import { isUuid } from "@/lib/actions/helpers";
import { buildSebSettings, checkSebDownloadToken, toPlistXml } from "@/lib/seb/config";
import { loadSebSettings, requestOrigin } from "@/lib/seb/server";

/**
 * Downloads the Safe Exam Browser configuration (.seb) of an examination.
 *
 *  - A teacher of the course (or an administrator) downloads it from the
 *    examination page, signed in as usual.
 *  - A student's SEB downloads it through the sebs:// link on the
 *    examination page. SEB does not send the student's cookies, so that link
 *    carries a signed token instead. The file holds no secret.
 */
export async function GET(request: NextRequest, ctx: RouteContext<"/api/seb/config/[examId]">) {
  const { examId } = await ctx.params;
  if (!isUuid(examId)) return new Response("Not found", { status: 404 });

  const admin = createAdminClient();
  const { data: exam } = await admin
    .from("examinations")
    .select("id, course_id, require_seb, title")
    .eq("id", examId)
    .maybeSingle();
  if (!exam) return new Response("Not found", { status: 404 });

  const token = request.nextUrl.searchParams.get("t");
  let allowed = exam.require_seb && checkSebDownloadToken(getServerEnv().SUPABASE_SECRET_KEY, examId, token);
  if (!allowed) {
    const user = await getCurrentUser();
    if (user?.role === "admin") allowed = true;
    else if (user?.role === "teacher") {
      const { data: ct } = await admin
        .from("course_teachers")
        .select("course_id")
        .eq("course_id", exam.course_id)
        .eq("teacher_id", user.id)
        .maybeSingle();
      allowed = Boolean(ct);
    }
  }
  if (!allowed) return new Response("Forbidden", { status: 403 });

  const origin = (await requestOrigin()) ?? request.nextUrl.origin;
  const settings = await loadSebSettings(examId);
  const xml = toPlistXml(buildSebSettings({ origin, examId, quitPassword: settings.quitPassword }));
  return new Response(xml, {
    headers: {
      "Content-Type": "application/seb",
      "Content-Disposition": `attachment; filename="exam-${examId.slice(0, 8)}.seb"`,
      "Cache-Control": "no-store",
    },
  });
}
