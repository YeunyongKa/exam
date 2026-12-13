/**
 * Pure role and routing rules. No I/O, so they are unit-tested directly.
 */
export const APP_ROLES = ["student", "teacher", "admin"] as const;
export type AppRole = (typeof APP_ROLES)[number];

/** Landing page for each role after sign-in. */
export const ROLE_HOME: Record<AppRole, string> = {
  student: "/student",
  teacher: "/teacher",
  admin: "/admin",
};

/**
 * Which roles may open each area of the app. Administrators can open the
 * teacher area because they manage every course.
 */
export const AREA_ROLES: Record<string, readonly AppRole[]> = {
  "/student": ["student"],
  "/teacher": ["teacher", "admin"],
  "/admin": ["admin"],
  "/account": ["student", "teacher", "admin"],
};

// /seb: Safe Exam Browser quit page and the .seb download that SEB fetches
// without the student's cookies (the download checks its own signed token).
const PUBLIC_PATHS = ["/login", "/seb", "/api/seb"];

export function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

export function isAppRole(value: unknown): value is AppRole {
  return typeof value === "string" && (APP_ROLES as readonly string[]).includes(value);
}

/** Roles allowed for a path, or null when the path is not role-restricted. */
export function rolesForPath(pathname: string): readonly AppRole[] | null {
  for (const [prefix, roles] of Object.entries(AREA_ROLES)) {
    if (pathname === prefix || pathname.startsWith(`${prefix}/`)) return roles;
  }
  return null;
}

export function canAccessPath(role: AppRole, pathname: string): boolean {
  const roles = rolesForPath(pathname);
  return roles === null || roles.includes(role);
}

/**
 * Accepts only same-origin relative paths, to prevent open redirects
 * through ?next=.
 */
export function safeNextPath(next: unknown): string | null {
  if (typeof next !== "string" || next.length === 0 || next.length > 512) return null;
  if (!next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return null;
  if (/[\u0000-\u001f]/.test(next)) return null;
  try {
    const url = new URL(next, "http://localhost");
    if (url.origin !== "http://localhost") return null;
    if (isPublicPath(url.pathname)) return null;
    return url.pathname + url.search;
  } catch {
    return null;
  }
}

/** Where to send a user after sign-in: the requested page if allowed, else home. */
export function postLoginPath(role: AppRole, next: unknown): string {
  const safe = safeNextPath(next);
  if (safe && safe !== "/" && canAccessPath(role, new URL(safe, "http://x").pathname)) {
    return safe;
  }
  return ROLE_HOME[role];
}
