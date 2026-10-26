import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

/**
 * Markdown без dangerouslySetInnerHTML: react-markdown экранирует HTML,
 * поэтому XSS из комментариев невозможен.
 */
export function Markdown({ children, className }: { children: string; className?: string }) {
  return (
    <div className={`prose-task ${className ?? ''}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children: content }) => (
            <a href={href} target="_blank" rel="noreferrer noopener">
              {content}
            </a>
          ),
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}

/** Подсветка результатов поиска: сервер отдаёт маркеры [[[ ]]] вместо HTML. */
export function Highlighted({ text }: { text: string }) {
  const parts = text.split(/(\[\[\[|\]\]\])/g);
  let open = false;
  return (
    <span>
      {parts.map((part, index) => {
        if (part === '[[[') {
          open = true;
          return null;
        }
        if (part === ']]]') {
          open = false;
          return null;
        }
        return open ? (
          <mark key={index}>{part}</mark>
        ) : (
          <span key={index}>{part}</span>
        );
      })}
    </span>
  );
}
