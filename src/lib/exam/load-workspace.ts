import "server-only";
import { createClient } from "@/lib/supabase/server";
import type { LanguageOption } from "@/lib/exam/workspace";
import { isLogicType, parseContent } from "@/lib/exam/logic";
import type { WorkspaceQuestion } from "@/components/exam/exam-workspace";
import { orderForSession } from "@/lib/exam/randomize";

/**
 * Loads an examination for the workspace through the caller's own Supabase
 * client, so Row Level Security decides what is returned: students get
 * questions only after the start time and public test cases only. Hidden
 * test cases are also filtered here, so a teacher preview never shows them.
 *
 * With a session, the questions come in that student's own order (and, for
 * an examination that gives each student their own questions, RLS returns
 * only theirs).
 */
export async function loadWorkspaceExam(examId: string, sessionId?: string) {
  const supabase = await createClient();
  const { data: exam, error } = await supabase
    .from("examinations")
    .select(
      `id, title, status, start_at, end_at,
       course:courses (code, name),
       examination_languages (
         language:programming_languages (key, name, monaco_language, default_template, sort_order)
       ),
       examination_questions (
         id, position, title, description, max_score, time_limit_ms, memory_limit_kb, starter_code,
         question_type, content,
         test_cases (position, input, expected_output, is_hidden)
       )`,
    )
    .eq("id", examId)
    .maybeSingle();
  if (error) console.error("[loadWorkspaceExam]", error.message);
  if (!exam) return null;

  const languages: LanguageOption[] = exam.examination_languages
    .map((l) => l.language)
    .filter((l): l is NonNullable<typeof l> => Boolean(l))
    .sort((a, b) => a.sort_order - b.sort_order)
    .map((l) => ({ key: l.key, name: l.name, monaco: l.monaco_language, template: l.default_template }));

  const { data: sessionOrder } = sessionId
    ? await supabase.from("examination_session_questions").select("question_id, position").eq("session_id", sessionId)
    : { data: null };

  const questions: WorkspaceQuestion[] = orderForSession(exam.examination_questions, sessionOrder)
    .map((q) => ({
      id: q.id,
      position: q.position,
      title: q.title,
      description: q.description,
      maxScore: Number(q.max_score),
      timeLimitMs: q.time_limit_ms,
      memoryLimitKb: q.memory_limit_kb,
      starterCode: q.starter_code,
      examples: [...q.test_cases]
        .filter((tc) => !tc.is_hidden)
        .sort((a, b) => a.position - b.position)
        .map((tc) => ({ input: tc.input, output: tc.expected_output })),
      type: q.question_type,
      content: isLogicType(q.question_type) ? parseContent(q.question_type, q.content) : null,
    }));

  const { data: serverNow } = await supabase.rpc("examination_server_time");

  return {
    exam: {
      id: exam.id,
      title: exam.title,
      status: exam.status,
      startAt: exam.start_at,
      endAt: exam.end_at,
      courseCode: exam.course?.code ?? "",
      courseName: exam.course?.name ?? "",
    },
    languages,
    questions,
    // Fall back to this server's clock if the RPC is unavailable.
    serverNow: typeof serverNow === "string" ? serverNow : new Date().toISOString(),
  };
}
