import { Fragment } from 'react';

const URL_REGEX = /(https?:\/\/[^\s]+)/g;

export function LinkifiedText({ text, className = '' }: { text: string; className?: string }) {
  const parts = text.split(URL_REGEX);
  return (
    <span className={className}>
      {parts.map((part, idx) => {
        if (/^https?:\/\//.test(part)) {
          return (
            <a
              key={idx}
              href={part}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
              className="underline decoration-emerald-600/50 underline-offset-2 text-emerald-800 hover:text-emerald-950 break-all"
            >
              {part}
            </a>
          );
        }
        return <Fragment key={idx}>{part}</Fragment>;
      })}
    </span>
  );
}
