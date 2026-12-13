import { isLogicType } from "@/lib/exam/logic";
import { QuestionPage } from "../question-page";

export default async function NewQuestionPage({
  params,
  searchParams,
}: PageProps<"/teacher/exams/[examId]/questions/new">) {
  const { examId } = await params;
  const { type } = await searchParams;
  const newType = type === "code" ? "code" : isLogicType(type) ? type : "multiple_choice";
  return <QuestionPage examId={examId} newType={newType} />;
}
