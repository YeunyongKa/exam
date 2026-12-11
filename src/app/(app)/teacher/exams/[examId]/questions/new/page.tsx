import { QuestionPage } from "../question-page";

export default async function NewQuestionPage({ params }: PageProps<"/teacher/exams/[examId]/questions/new">) {
  const { examId } = await params;
  return <QuestionPage examId={examId} />;
}
