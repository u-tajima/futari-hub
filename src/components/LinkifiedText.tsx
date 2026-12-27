import { Fragment } from 'react';
import { openExternalLink } from '../lib/liff';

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
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                openExternalLink(part);
              }}
              className="break-all text-[#0F766E] underline decoration-[#0F766E]/40 underline-offset-2"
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
