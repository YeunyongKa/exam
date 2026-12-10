/**
 * Sign-in identifier handling. Students type their student ID; staff may
 * type an email or a staff ID. Pure functions, unit-tested.
 */
export const ID_PATTERN = /^[A-Za-z0-9_-]{2,32}$/;

export type LoginIdentifier =
  | { kind: "email"; email: string }
  | { kind: "id"; id: string };

export function normalizeId(value: string): string {
  return value.trim().toUpperCase();
}

export function parseLoginIdentifier(raw: string): LoginIdentifier | null {
  const value = raw.trim();
  if (value.includes("@")) {
    const email = value.toLowerCase();
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? { kind: "email", email } : null;
  }
  return ID_PATTERN.test(value) ? { kind: "id", id: normalizeId(value) } : null;
}

/**
 * Supabase Auth needs an email for password sign-in. Students who have no
 * email get a synthetic, non-deliverable one built from their student ID.
 */
export function syntheticEmail(studentId: string, domain: string): string {
  return `${normalizeId(studentId).toLowerCase()}@${domain.toLowerCase()}`;
}
