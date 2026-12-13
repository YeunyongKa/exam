"use client";

import { useRef, useState } from "react";
import { ImagePlus, Loader2 } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { imageMarkdown } from "@/lib/exam/logic";
import { MAX_IMAGE_BYTES, QUESTION_IMAGE_BUCKET, newImagePath } from "@/lib/exam/images";

export type ImageUploadLabels = {
  add: string;
  uploading: string;
  tooBig: string;
  badType: string;
  failed: string;
};

/**
 * Uploads a picture straight from the browser to Storage (the Storage access
 * rules allow only teachers of the examination) and hands back the Markdown
 * that shows it. With `targetId`, the Markdown is inserted at the cursor of
 * that textarea instead.
 */
export function ImageUploadButton({
  examId,
  labels: L,
  targetId,
  onInsert,
  disabled,
  compact = false,
}: {
  examId: string;
  labels: ImageUploadLabels;
  targetId?: string;
  onInsert?: (markdown: string) => void;
  disabled?: boolean;
  compact?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function upload(file: File) {
    setError(null);
    if (file.size > MAX_IMAGE_BYTES) return setError(L.tooBig);
    const path = newImagePath(examId, file.type, crypto.randomUUID());
    if (!path) return setError(L.badType);
    setBusy(true);
    try {
      const { error: e } = await createClient()
        .storage.from(QUESTION_IMAGE_BUCKET)
        .upload(path, file, { contentType: file.type, upsert: false, cacheControl: "86400" });
      if (e) {
        console.error("[image upload]", e.message);
        return setError(L.failed);
      }
      const md = imageMarkdown(path, file.name.replace(/\.[^.]*$/, "") || "image");
      if (onInsert) onInsert(md);
      if (targetId) insertAtCursor(targetId, md);
    } catch {
      setError(L.failed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={() => input.current?.click()}
        disabled={disabled || busy}
        className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        title={L.add}
        data-testid="image-upload"
      >
        {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <ImagePlus className="size-3.5" aria-hidden />}
        {compact ? null : busy ? L.uploading : L.add}
      </button>
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/gif,image/webp"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void upload(f);
        }}
      />
      {error ? (
        <span className="text-xs text-red-700" role="alert">
          {error}
        </span>
      ) : null}
    </span>
  );
}

/** Puts text at the cursor of an uncontrolled textarea, on its own line. */
function insertAtCursor(id: string, text: string) {
  const el = document.getElementById(id);
  if (!(el instanceof HTMLTextAreaElement)) return;
  const start = el.selectionStart ?? el.value.length;
  const end = el.selectionEnd ?? start;
  const before = el.value.slice(0, start);
  const piece = `${before && !before.endsWith("\n") ? "\n" : ""}${text}\n`;
  el.setRangeText(piece, start, end, "end");
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.focus();
}
