import { isLogicType } from "@/lib/exam/logic";
import { BankQuestionPage } from "../question-page";

export default async function NewBankQuestionPage({ searchParams }: PageProps<"/teacher/bank/new">) {
  const { type, c } = await searchParams;
  return (
    <BankQuestionPage
      newType={isLogicType(type) ? type : "multiple_choice"}
      newCategory={typeof c === "string" ? c : undefined}
    />
  );
}
