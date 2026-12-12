import { requireUser } from "@/lib/auth/dal";
import { getDictionary } from "@/lib/i18n/server";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge, ROLE_TONE } from "@/components/ui/badge";
import { Alert } from "@/components/ui/alert";
import { PasswordForm, ProfileForm } from "./forms";

export default async function AccountPage() {
  const user = await requireUser();
  const { dict } = await getDictionary();

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <h1 className="text-2xl font-semibold">{dict.account.title}</h1>
      {user.mustChangePassword ? (
        <>
          <Alert>{dict.account.mustChange}</Alert>
          <Card>
            <CardHeader title={dict.account.changePassword} />
            <div className="p-5">
              <PasswordForm labels={dict.account} errors={dict.errors} />
            </div>
          </Card>
        </>
      ) : null}
      <Card>
        <CardHeader title={dict.account.profile} action={<Badge tone={ROLE_TONE[user.role]}>{dict.roles[user.role]}</Badge>} />
        <dl className="grid grid-cols-3 gap-2 border-b border-slate-100 px-5 py-4 text-sm">
          {user.studentId ? (
            <>
              <dt className="text-slate-500">{dict.users.studentId}</dt>
              <dd className="col-span-2 font-mono">{user.studentId}</dd>
            </>
          ) : null}
          {user.staffId ? (
            <>
              <dt className="text-slate-500">{dict.users.staffId}</dt>
              <dd className="col-span-2 font-mono">{user.staffId}</dd>
            </>
          ) : null}
          <dt className="text-slate-500">{dict.users.email}</dt>
          <dd className="col-span-2">{user.email}</dd>
        </dl>
        <div className="p-5">
          <ProfileForm
            fullName={user.fullName}
            locale={user.preferredLocale}
            labels={{
              name: dict.users.name,
              language: dict.account.language,
              save: dict.account.save,
              saved: dict.account.saved,
            }}
            errors={dict.errors}
          />
        </div>
      </Card>
      {!user.mustChangePassword ? (
        <Card>
          <CardHeader title={dict.account.changePassword} />
          <div className="p-5">
            <PasswordForm labels={dict.account} errors={dict.errors} />
          </div>
        </Card>
      ) : null}
    </div>
  );
}
