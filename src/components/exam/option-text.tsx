import { splitImages } from "@/lib/exam/logic";
import { looksLikeCode } from "@/components/markdown";

/** Text of a multiple-choice option, with any question pictures drawn. */
export function OptionText({ text, style, className = "" }: { text: string; style?: React.CSSProperties; className?: string }) {
  return (
    <span className={`min-w-0 flex-1 whitespace-pre-wrap ${className}`} style={style}>
      {splitImages(text).map((p, i) =>
        p.kind === "text" ? (
          <span key={i} className={looksLikeCode(p.text) ? "font-mono" : undefined}>
            {p.text}
          </span>
        ) : (
          // eslint-disable-next-line @next/next/no-img-element -- private, per-user images
          <img key={i} src={p.src} alt={p.alt} loading="lazy" className="my-1 block h-auto max-h-64 max-w-full rounded border border-slate-200" />
        ),
      )}
    </span>
  );
}
