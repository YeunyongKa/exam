import { AlertTriangle, CircleAlert, CircleCheck, Info } from "lucide-react";
import type { ReactNode } from "react";

/**
 * Colour rule for the whole app: anything that warns or went wrong is red,
 * success is green, neutral information is blue. Keeping warnings red (not
 * amber) means a red box always means "read this before you go on".
 */
export type AlertTone = "error" | "warning" | "success" | "info";

const styles: Record<AlertTone, string> = {
  error: "border-red-300 border-l-red-600 bg-red-50 text-red-800",
  warning: "border-red-300 border-l-red-600 bg-red-50 text-red-800",
  success: "border-emerald-200 border-l-emerald-600 bg-emerald-50 text-emerald-800",
  info: "border-sky-200 border-l-sky-600 bg-sky-50 text-sky-900",
};

const icons = { error: CircleAlert, warning: AlertTriangle, success: CircleCheck, info: Info } as const;

export function Alert({
  tone = "error",
  className = "",
  children,
}: {
  tone?: AlertTone;
  className?: string;
  children: ReactNode;
}) {
  const Icon = icons[tone];
  const loud = tone === "error" || tone === "warning";
  return (
    <div
      role={loud ? "alert" : "status"}
      className={`flex items-start gap-2 rounded-md border border-l-4 px-3 py-2 text-sm ${loud ? "font-medium" : ""} ${styles[tone]} ${className}`}
    >
      <Icon className={`mt-0.5 size-4 shrink-0 ${loud ? "text-red-600" : ""}`} aria-hidden />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/** Classes for an inline red warning box, for places that cannot use <Alert>. */
export const WARNING_BOX = "border border-red-300 border-l-4 border-l-red-600 bg-red-50 text-red-800 font-medium";
