import { authorize } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { isUuid } from "@/lib/actions/helpers";
import { QUESTION_IMAGE_BUCKET, imageContentType } from "@/lib/exam/images";

/**
 * An image of a question (Supabase Storage, private bucket). Downloaded with
 * the caller's own client, so the Storage access rules decide: teachers of a
 * question that uses it, and students who have started an examination that
 * uses it. Served from this site, so it works inside Safe Exam Browser and
 * the link never expires.
 */
export async function GET(_request: Request, ctx: RouteContext<"/api/exam-image/[examId]/[file]">) {
  const { examId, file } = await ctx.params;
  const type = imageContentType(file);
  if (!isUuid(examId) || !type) return new Response("Not found", { status: 404 });
  const user = await authorize("student", "teacher", "admin");
  if (!user) return new Response("Forbidden", { status: 403 });

  const supabase = await createClient();
  const { data, error } = await supabase.storage.from(QUESTION_IMAGE_BUCKET).download(`${examId}/${file}`);
  if (error || !data) return new Response("Not found", { status: 404 });

  return new Response(data, {
    headers: {
      "Content-Type": type,
      // File names are random and never reused, so the browser may keep it.
      "Cache-Control": "private, max-age=86400, immutable",
      "Content-Disposition": "inline",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
    },
  });
}
