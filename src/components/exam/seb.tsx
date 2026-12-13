"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2, LogOut, RefreshCw, ShieldAlert, ShieldCheck } from "lucide-react";
import { refreshSebAccess } from "@/lib/actions/seb";
import { SEB_QUIT_PATH } from "@/lib/seb/paths";

type SebSecurity = {
  configKey?: string;
  browserExamKey?: string;
  updateKeys?: (callback: () => void) => void;
};

declare global {
  interface Window {
    SafeExamBrowser?: { security?: SebSecurity; version?: string };
  }
}

export type SebKeys = { url: string; configKey: string; browserExamKey: string | null };

/**
 * Values of SEB's JavaScript API: SHA-256(page URL + Config Key / Browser
 * Exam Key). SEB on macOS / iOS cannot add its HTTP headers to background
 * requests, so the page sends these instead. Null outside SEB.
 */
export async function readSebKeys(): Promise<SebKeys | null> {
  if (typeof window === "undefined") return null;
  const security = window.SafeExamBrowser?.security;
  if (!security) return null;
  if (typeof security.updateKeys === "function") {
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 1500);
      try {
        security.updateKeys!(() => {
          clearTimeout(timer);
          resolve();
        });
      } catch {
        clearTimeout(timer);
        resolve();
      }
    });
  }
  const configKey = window.SafeExamBrowser?.security?.configKey;
  if (!configKey) return null;
  return {
    url: window.location.href.split("#")[0],
    configKey,
    browserExamKey: window.SafeExamBrowser?.security?.browserExamKey ?? null,
  };
}

export function isSebBrowser(): boolean {
  if (typeof window === "undefined") return false;
  return Boolean(window.SafeExamBrowser) || /\bSEB\b|SafeExamBrowser/i.test(navigator.userAgent);
}

/** JS API keys as hidden form fields (for the Start button's form). */
export function SebKeyFields() {
  const [keys, setKeys] = useState<SebKeys | null>(null);
  useEffect(() => {
    let alive = true;
    readSebKeys().then((k) => alive && setKeys(k));
    return () => {
      alive = false;
    };
  }, []);
  if (!keys) return null;
  return (
    <>
      <input type="hidden" name="sebUrl" value={keys.url} />
      <input type="hidden" name="sebConfigKey" value={keys.configKey} />
      {keys.browserExamKey ? <input type="hidden" name="sebBrowserExamKey" value={keys.browserExamKey} /> : null}
    </>
  );
}

/**
 * Renews the student's SEB permission every minute while the examination is
 * open. When SEB is no longer detected, a red banner says so (answers would be
 * refused by the server).
 */
export function SebKeepAlive({ examId, lostLabel }: { examId: string; lostLabel: string }) {
  const [lost, setLost] = useState(false);
  useEffect(() => {
    let alive = true;
    const tick = async () => {
      const res = await refreshSebAccess({ examId, keys: await readSebKeys() }).catch(() => null);
      if (!alive || !res) return;
      setLost(!res.ok && res.error === "seb_required");
    };
    void tick();
    const id = setInterval(tick, 60_000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [examId]);
  if (!lost) return null;
  return (
    <div
      role="alert"
      className="fixed inset-x-0 top-0 z-50 flex items-center justify-center gap-2 bg-red-600 px-4 py-2 text-sm font-semibold text-white shadow"
      data-testid="seb-lost"
    >
      <ShieldAlert className="size-4 shrink-0" aria-hidden />
      {lostLabel}
    </div>
  );
}

/**
 * Shown instead of the examination when the server has not seen SEB yet.
 * Inside SEB it verifies through the JavaScript API and reloads the page.
 */
export function SebGate({
  examId,
  backHref,
  labels,
}: {
  examId: string;
  backHref: string;
  labels: { gateTitle: string; gateChecking: string; gateBody: string; retry: string; back: string };
}) {
  const router = useRouter();
  const [checking, setChecking] = useState(true);
  const tried = useRef(false);

  const check = useCallback(async () => {
    setChecking(true);
    const res = await refreshSebAccess({ examId, keys: await readSebKeys() }).catch(() => null);
    if (res?.ok) {
      router.refresh();
      return;
    }
    setChecking(false);
  }, [examId, router]);

  useEffect(() => {
    if (tried.current) return;
    tried.current = true;
    void check();
  }, [check]);

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
      <div className="w-full max-w-lg rounded-lg border-2 border-red-300 bg-white p-6 shadow-sm">
        {checking ? (
          <p className="flex items-center gap-2 text-slate-700">
            <Loader2 className="size-5 animate-spin" aria-hidden />
            {labels.gateChecking}
          </p>
        ) : (
          <div className="space-y-4" data-testid="seb-gate">
            <h1 className="flex items-center gap-2 text-lg font-semibold text-red-700">
              <ShieldAlert className="size-6 shrink-0" aria-hidden />
              {labels.gateTitle}
            </h1>
            <p className="text-sm text-slate-700">{labels.gateBody}</p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void check()}
                className="inline-flex items-center gap-2 rounded-md bg-brand-700 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-800"
              >
                <RefreshCw className="size-4" aria-hidden />
                {labels.retry}
              </button>
              <Link
                href={backHref}
                className="inline-flex items-center rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50"
              >
                {labels.back}
              </Link>
            </div>
          </div>
        )}
      </div>
    </main>
  );
}

const noSubscribe = () => () => {};

/** "You are in SEB" note and the quit button, only inside SEB. */
export function SebQuitButton({ label, inSebLabel, prominent }: { label: string; inSebLabel: string; prominent?: boolean }) {
  const inSeb = useSyncExternalStore(noSubscribe, isSebBrowser, () => false);
  if (!inSeb) return null;
  return (
    <div className="flex flex-wrap items-center gap-3">
      <span className="inline-flex items-center gap-1 text-sm font-medium text-emerald-700">
        <ShieldCheck className="size-4" aria-hidden />
        {inSebLabel}
      </span>
      <a
        href={SEB_QUIT_PATH}
        className={`inline-flex items-center gap-2 rounded-md px-4 py-2 text-sm font-semibold ${
          prominent ? "bg-red-600 text-white hover:bg-red-700" : "border border-red-300 bg-white text-red-700 hover:bg-red-50"
        }`}
        data-testid="seb-quit"
      >
        <LogOut className="size-4" aria-hidden />
        {label}
      </a>
    </div>
  );
}
