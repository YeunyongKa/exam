import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { SEB_QUIT_PATH, SEB_START_PATH } from "./paths";

/**
 * Safe Exam Browser (SEB) configuration for one examination: the .seb file
 * (an unencrypted Apple property list) and its Config Key.
 *
 * The Config Key is SHA-256 of the settings written as "SEB-JSON" (keys sorted
 * case-insensitively, no whitespace, originatorVersion left out). SEB computes
 * the same value from the file it opened and sends, with every request,
 * SHA-256(request URL + Config Key) in X-SafeExamBrowser-ConfigKeyHash (and in
 * SafeExamBrowser.security.configKey for its JavaScript API). A changed or
 * different .seb file therefore gives a different key and is refused.
 * https://safeexambrowser.org/developer/seb-config-key.html
 *
 * Pure functions (no I/O) so they are unit-tested directly.
 */

export type SebValue = string | number | boolean | SebValue[] | { [key: string]: SebValue };
export type SebSettings = { [key: string]: SebValue };

export { SEB_QUIT_PATH, SEB_START_PATH } from "./paths";

export function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/**
 * The settings of an examination's .seb file. Everything that changes the
 * Config Key comes from the arguments, so the server can compute the key of
 * the file a student uses without storing the file.
 */
export function buildSebSettings(opts: { origin: string; examId: string; quitPassword?: string | null }): SebSettings {
  const settings: SebSettings = {
    // Starting an examination (not configuring the client).
    sebConfigPurpose: 0,
    startURL: `${opts.origin}${SEB_START_PATH(opts.examId)}`,
    // Send the Config Key / Browser Exam Key hashes in HTTP headers.
    sendBrowserExamKey: true,
    // Modern web view where available: needed for SEB's JavaScript API on macOS / iOS.
    browserWindowWebView: 3,
    // Opening this page ends SEB (after a confirmation).
    quitURL: `${opts.origin}${SEB_QUIT_PATH}`,
    quitURLConfirm: true,
    allowQuit: true,
    // Fresh sign-in for every examination; nothing stays on lab computers.
    examSessionClearCookiesOnStart: true,
    examSessionClearCookiesOnEnd: true,
    // Full screen, no settings window, no spell checking or dictionary.
    browserViewMode: 1,
    allowPreferencesWindow: false,
    allowSpellCheck: false,
    allowDictionaryLookup: false,
    allowDownUploads: false,
    enablePrivateClipboard: true,
    // Reload is allowed so a student can recover from a network problem.
    browserWindowAllowReload: true,
    showReloadButton: true,
    showTaskBar: true,
    showTime: true,
    URLFilterEnable: false,
  };
  if (opts.quitPassword) settings.hashedQuitPassword = sha256Hex(opts.quitPassword);
  return settings;
}

// -----------------------------------------------------------------------------
// Config Key
// -----------------------------------------------------------------------------

function sortKeys(a: string, b: string) {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  return x < y ? -1 : x > y ? 1 : 0;
}

/** SEB-JSON: sorted keys, no whitespace, no escaping of "/" or non-ASCII, empty dicts removed. */
export function sebJson(value: SebValue): string {
  if (Array.isArray(value)) return `[${value.map(sebJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const keys = Object.keys(value)
      .filter((k) => {
        const v = value[k];
        return !(v !== null && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === 0);
      })
      .sort(sortKeys);
    return `{${keys.map((k) => `${JSON.stringify(k)}:${sebJson(value[k])}`).join(",")}}`;
  }
  if (typeof value === "string") {
    // JSON.stringify escapes backslashes; SEB-JSON does not.
    return JSON.stringify(value).replace(/\\\\/g, "\\");
  }
  return JSON.stringify(value);
}

export function computeConfigKey(settings: SebSettings): string {
  const rest = { ...settings };
  delete rest.originatorVersion;
  return sha256Hex(sebJson(rest));
}

// -----------------------------------------------------------------------------
// .seb file (XML property list)
// -----------------------------------------------------------------------------

function xmlEscape(s: string) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function plistValue(value: SebValue, indent: string): string {
  if (typeof value === "boolean") return `${indent}<${value ? "true" : "false"}/>`;
  if (typeof value === "number") return `${indent}<integer>${Math.trunc(value)}</integer>`;
  if (typeof value === "string") return `${indent}<string>${xmlEscape(value)}</string>`;
  if (Array.isArray(value)) {
    if (value.length === 0) return `${indent}<array/>`;
    return [`${indent}<array>`, ...value.map((v) => plistValue(v, `${indent}  `)), `${indent}</array>`].join("\n");
  }
  const keys = Object.keys(value).sort(sortKeys);
  return [
    `${indent}<dict>`,
    ...keys.flatMap((k) => [`${indent}  <key>${xmlEscape(k)}</key>`, plistValue(value[k], `${indent}  `)]),
    `${indent}</dict>`,
  ].join("\n");
}

export function toPlistXml(settings: SebSettings): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    plistValue(settings, ""),
    "</plist>",
    "",
  ].join("\n");
}

// -----------------------------------------------------------------------------
// Request verification
// -----------------------------------------------------------------------------

/** Drops the #fragment, which SEB leaves out of the hash. */
export function urlWithoutFragment(url: string): string {
  const i = url.indexOf("#");
  return i === -1 ? url : url.slice(0, i);
}

function sameHex(a: string, b: string) {
  const x = Buffer.from(a.toLowerCase());
  const y = Buffer.from(b.toLowerCase());
  return x.length === y.length && timingSafeEqual(x, y);
}

/** True when `hash` is SHA-256(url + key) for one of the keys. */
export function matchesKeyHash(url: string, hash: string | null | undefined, keys: readonly string[]): boolean {
  if (!hash || !/^[0-9a-f]{64}$/i.test(hash)) return false;
  const u = urlWithoutFragment(url);
  return keys.some((k) => k && sameHex(sha256Hex(u + k.toLowerCase()), hash));
}

/** 64 hex characters, lower case; anything else is dropped. */
export function parseKeyList(text: string | null | undefined): string[] {
  return Array.from(
    new Set(
      (text ?? "")
        .split(/[\s,;]+/)
        .map((s) => s.trim().toLowerCase())
        .filter((s) => /^[0-9a-f]{64}$/.test(s)),
    ),
  );
}

/**
 * Token in the link a student's SEB uses to download the .seb file. SEB
 * downloads it without the student's sign-in cookies, so the link itself
 * carries the permission. It only gives the file, which holds no secret
 * (the quit password is only stored as a hash).
 */
export function sebDownloadToken(secret: string, examId: string): string {
  return createHmac("sha256", secret).update(`seb-config:${examId}`).digest("hex").slice(0, 32);
}

export function checkSebDownloadToken(secret: string, examId: string, token: string | null): boolean {
  if (!token || !/^[0-9a-f]{32}$/.test(token)) return false;
  return sameHex(sebDownloadToken(secret, examId), token);
}
