import { BankQuestionPage } from "../question-page";

export default async function BankQuestionEditPage({ params }: PageProps<"/teacher/bank/[itemId]">) {
  const { itemId } = await params;
  return <BankQuestionPage itemId={itemId} />;
}
