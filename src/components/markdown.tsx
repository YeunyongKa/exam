import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { fenceCode } from "@/lib/markdown/code-blocks";

/**
 * Renders teacher-written Markdown (question descriptions, instructions).
 * Raw HTML in the text is shown as text, never rendered, and unsafe link
 * protocols (javascript:...) are removed by react-markdown. Images are the
 * question pictures served by /api/exam-image (or any https picture).
 * Program code written as plain lines (e.g. imported from Moodle) is shown
 * as a code block with its indentation (see fenceCode).
 */
export function Markdown({
  children,
  className = "",
  fontSize,
}: {
  children: string;
  className?: string;
  /** Text size in px; headings and code scale with it. Default: 14. */
  fontSize?: number;
}) {
  return (
    <div className={`markdown ${className}`} style={fontSize ? { fontSize } : undefined}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        skipHtml
        components={{
          a: ({ href, children: c }) => (
            <a href={href} target="_blank" rel="noopener noreferrer">
              {c}
            </a>
          ),
          img: ({ src, alt }) =>
            typeof src === "string" && src ? (
              // eslint-disable-next-line @next/next/no-img-element -- private, per-user images
              <img src={src} alt={alt ?? ""} loading="lazy" className="my-2 h-auto max-w-full rounded border border-slate-200" />
            ) : null,
        }}
      >
        {fenceCode(children)}
      </ReactMarkdown>
    </div>
  );
}

/** Code-looking text keeps a fixed-width font; prose does not. */
export function looksLikeCode(text: string): boolean {
  return text.includes("\n") || /[{}();=[\]<>]|^\s{2,}/.test(text);
}
