import "server-only";
import { headers } from "next/headers";
import { createAdminClient } from "@/lib/supabase/admin";
import { getServerEnv } from "@/lib/env";
import { REQUEST_URL_HEADER } from "@/lib/request-url";
import {
  buildSebSettings,
  computeConfigKey,
  matchesKeyHash,
  sebDownloadToken,
  urlWithoutFragment,
} from "./config";

/** How long one successful SEB check lets the student write answers. */
export const SEB_GRANT_SECONDS = 5 * 60;

/** Values from SEB's JavaScript API (window.SafeExamBrowser.security). */
export type SebJsKeys = { url: string; configKey: string; browserExamKey?: string | null };

export function parseJsKeys(input: unknown): SebJsKeys | null {
  if (!input || typeof input !== "object") return null;
  const r = input as Record<string, unknown>;
  const str = (v: unknown, max: number) => (typeof v === "string" && v.length <= max ? v : null);
  const url = str(r.url, 2000);
  const configKey = str(r.configKey, 64);
  if (!url || !configKey) return null;
  return { url, configKey, browserExamKey: str(r.browserExamKey, 64) };
}

export type SebExamSettings = {
  quitPassword: string | null;
  extraConfigKeys: string[];
  browserExamKeys: string[];
};

export async function loadSebSettings(examId: string): Promise<SebExamSettings> {
  const { data, error } = await createAdminClient()
    .from("examination_seb_settings")
    .select("quit_password, config_key_hashes, browser_exam_keys")
    .eq("examination_id", examId)
    .maybeSingle();
  if (error) console.error("[seb] settings", error.message);
  return {
    quitPassword: data?.quit_password ?? null,
    extraConfigKeys: data?.config_key_hashes ?? [],
    browserExamKeys: data?.browser_exam_keys ?? [],
  };
}

/**
 * The URL of this request as the browser sent it (set by the proxy), plus the
 * same path on the forwarded host in case a proxy in front rewrote the host.
 */
async function requestUrls(): Promise<string[]> {
  const h = await headers();
  const raw = h.get(REQUEST_URL_HEADER);
  if (!raw) return [];
  const urls = [urlWithoutFragment(raw)];
  try {
    const u = new URL(raw);
    const host = h.get("x-forwarded-host")?.split(",")[0]?.trim();
    const proto = h.get("x-forwarded-proto")?.split(",")[0]?.trim();
    if (host && host !== u.host) {
      const alt = new URL(u.href);
      alt.host = host;
      if (proto === "http" || proto === "https") alt.protocol = `${proto}:`;
      urls.push(urlWithoutFragment(alt.href));
    }
  } catch {
    return [];
  }
  return urls;
}

/** The public origin of this request (for links and the .seb start URL). */
export async function requestOrigin(): Promise<string | null> {
  const [url] = await requestUrls();
  if (!url) return null;
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

function keysFor(examId: string, origin: string, s: SebExamSettings) {
  return [computeConfigKey(buildSebSettings({ origin, examId, quitPassword: s.quitPassword })), ...s.extraConfigKeys];
}

/**
 * Did this request come from Safe Exam Browser running this examination's
 * configuration? Checks the HTTP headers first; SEB on macOS / iOS cannot add
 * them to background requests, so the values of its JavaScript API (sent by
 * the page) are accepted too. When the teacher listed Browser Exam Keys, the
 * SEB application itself must also match one of them.
 */
export async function verifySebRequest(examId: string, js?: SebJsKeys | null): Promise<boolean> {
  const s = await loadSebSettings(examId);
  const h = await headers();

  const configKeyHash = h.get("x-safeexambrowser-configkeyhash");
  const requestHash = h.get("x-safeexambrowser-requesthash");
  for (const url of await requestUrls()) {
    let origin: string;
    try {
      origin = new URL(url).origin;
    } catch {
      continue;
    }
    if (!matchesKeyHash(url, configKeyHash, keysFor(examId, origin, s))) continue;
    if (s.browserExamKeys.length > 0 && !matchesKeyHash(url, requestHash, s.browserExamKeys)) continue;
    return true;
  }

  if (js && typeof js.url === "string" && typeof js.configKey === "string") {
    let pageUrl: URL;
    try {
      pageUrl = new URL(js.url);
    } catch {
      return false;
    }
    // Only pages of this site for this examination.
    const origins = (await requestUrls()).map((u) => new URL(u).origin);
    if (!origins.includes(pageUrl.origin) || !pageUrl.pathname.includes(examId)) return false;
    const url = urlWithoutFragment(pageUrl.href);
    if (!matchesKeyHash(url, js.configKey, keysFor(examId, pageUrl.origin, s))) return false;
    if (s.browserExamKeys.length > 0 && !matchesKeyHash(url, js.browserExamKey, s.browserExamKeys)) return false;
    return true;
  }
  return false;
}

/** Lets the student write answers for the next few minutes (service role only). */
export async function grantSeb(examId: string, studentId: string): Promise<boolean> {
  const now = Date.now();
  const { error } = await createAdminClient()
    .from("examination_seb_grants")
    .upsert(
      {
        examination_id: examId,
        student_id: studentId,
        verified_until: new Date(now + SEB_GRANT_SECONDS * 1000).toISOString(),
        last_verified_at: new Date(now).toISOString(),
      },
      { onConflict: "examination_id,student_id" },
    );
  if (error) console.error("[seb] grant", error.message);
  return !error;
}

export async function hasSebGrant(examId: string, studentId: string): Promise<boolean> {
  const { data } = await createAdminClient()
    .from("examination_seb_grants")
    .select("verified_until")
    .eq("examination_id", examId)
    .eq("student_id", studentId)
    .maybeSingle();
  return Boolean(data && new Date(data.verified_until).getTime() > Date.now());
}

/** For a session: true when its examination does not need SEB or the student holds a grant. */
export async function sessionSebAllowed(sessionId: string, studentId: string): Promise<boolean> {
  const { data } = await createAdminClient()
    .from("examination_sessions")
    .select("examination_id, examination:examinations (require_seb)")
    .eq("id", sessionId)
    .eq("student_id", studentId)
    .maybeSingle();
  if (!data) return false;
  if (!data.examination?.require_seb) return true;
  return hasSebGrant(data.examination_id, studentId);
}

export function sebDownloadPath(examId: string): string {
  const token = sebDownloadToken(getServerEnv().SUPABASE_SECRET_KEY, examId);
  return `/api/seb/config/${examId}?t=${token}`;
}
