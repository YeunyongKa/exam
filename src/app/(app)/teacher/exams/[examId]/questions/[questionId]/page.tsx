import { QuestionPage } from "../question-page";

export default async function EditQuestionPage({
  params,
}: PageProps<"/teacher/exams/[examId]/questions/[questionId]">) {
  const { examId, questionId } = await params;
  return <QuestionPage examId={examId} questionId={questionId} />;
}
