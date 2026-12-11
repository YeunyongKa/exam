import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

/**
 * Renders teacher-written Markdown (question descriptions, instructions).
 * Raw HTML in the text is shown as text, never rendered, and unsafe link
 * protocols (javascript:...) are removed by react-markdown.
 */
export function Markdown({ children, className = "" }: { children: string; className?: string }) {
  return (
    <div className={`markdown ${className}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        skipHtml
        components={{
          a: ({ href, children: c }) => (
            <a href={href} target="_blank" rel="noopener noreferrer">
              {c}
            </a>
          ),
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}
