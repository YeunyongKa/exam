import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth/dal";
import { ROLE_HOME } from "@/lib/auth/roles";

/** "/" sends each signed-in user to their own dashboard. */
export default async function Home() {
  const user = await requireUser();
  redirect(ROLE_HOME[user.role]);
}
