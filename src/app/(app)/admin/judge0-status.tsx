"use client";

import { useState, useTransition } from "react";
import { CircleAlert, CircleCheck, PlayCircle, Server } from "lucide-react";
import { testJudge0 } from "@/lib/actions/judge";
import type { Judge0Check, Judge0Setup } from "@/lib/judge0/self-test";
import type { Dictionary } from "@/lib/i18n/dictionaries";
import { t } from "@/lib/i18n/dictionaries";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";

type L = Dictionary["judge0Admin"];

/** Admin dashboard card: how Judge0 is configured, and a button to test it for real. */
export function Judge0Status({ setup, L, errors }: { setup: Judge0Setup; L: L; errors: Record<string, string> }) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<Judge0Check | { error: string } | null>(null);

  const run = () =>
    start(async () => {
      try {
        setResult(await testJudge0());
      } catch {
        setResult({ error: "network" });
      }
    });

  const shown = result && "ok" in result ? result.setup : setup;

  return (
    <Card>
      <CardHeader
        title={L.title}
        action={
          <Button variant="secondary" onClick={run} disabled={pending} data-testid="judge0-test">
            <PlayCircle className={`size-4 ${pending ? "animate-pulse" : ""}`} aria-hidden />
            {pending ? L.testing : L.test}
          </Button>
        }
      />
      <div className="space-y-3 px-5 py-4 text-sm">
        <p className="text-slate-600">{L.intro}</p>
        {shown.configured ? (
          <p className="flex flex-wrap items-center gap-2 text-slate-800">
            <Server className="size-4 text-slate-500" aria-hidden />
            <span className="font-medium">{shown.provider === "rapidapi" ? L.providerRapid : L.providerSelf}</span>
            <span className="text-slate-500">·</span>
            <span>
              {L.server}: <code className="font-mono text-xs">{shown.host}</code>
            </span>
            {!shown.hasKey ? <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-900">{L.noKey}</span> : null}
          </p>
        ) : (
          <div role="alert" className="flex items-start gap-2 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-red-800">
            <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>{L.notConfigured}</span>
          </div>
        )}
        <p className="text-xs text-slate-500">{L.testNote}</p>
        <Outcome result={result} L={L} errors={errors} />
      </div>
    </Card>
  );
}

function Outcome({ result, L, errors }: { result: Judge0Check | { error: string } | null; L: L; errors: Record<string, string> }) {
  if (!result) return null;
  if ("error" in result) {
    return (
      <p role="alert" className="font-medium text-red-700">
        {errors[result.error] ?? errors.server}
      </p>
    );
  }
  if (result.ok) {
    return (
      <div role="status" data-testid="judge0-ok" className="flex items-start gap-2 rounded-md border border-emerald-300 bg-emerald-50 px-3 py-2 text-emerald-900">
        <CircleCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span>{t(L.ok, { version: result.version, ms: result.timeMs ?? "?" })}</span>
      </div>
    );
  }
  const url = result.setup.configured ? `https://${result.setup.host}` : "JUDGE0_URL";
  return (
    <div role="alert" data-testid="judge0-failed" className="space-y-1 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-red-800">
      <p className="flex items-start gap-2 font-medium">
        <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span>
          {L.failed}: {t(L[`hint_${result.hint}`], { url })}
        </span>
      </p>
      <details className="text-xs text-red-900/80">
        <summary className="cursor-pointer">{L.detail}</summary>
        <code className="mt-1 block whitespace-pre-wrap break-all font-mono">{result.detail}</code>
      </details>
    </div>
  );
}
