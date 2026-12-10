import type { Dictionary } from "@/lib/i18n/dictionaries";

export type UserFormLabels = Dictionary["users"] & {
  roles: Dictionary["roles"];
  hint: string;
};
