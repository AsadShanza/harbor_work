import React, { useState } from 'react';
import ReactMarkdown, { defaultUrlTransform } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Check, Copy } from 'lucide-react';

function extractNodeText(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(extractNodeText).join('');
  }
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractNodeText(node.props.children);
  }
  return '';
}

function extractCodeLanguage(node: React.ReactNode): string {
  if (React.isValidElement<{ className?: string }>(node)) {
    const cls = node.props.className || '';
    const match = cls.match(/language-([a-zA-Z0-9_+\-]+)/);
    if (match?.[1]) return match[1];
  }
  return 'code';
}

function MarkdownCodeBlock({
  children,
  onCopy,
}: {
  children: React.ReactNode;
  onCopy: (codeText: string) => void;
}) {
  const [copied, setCopied] = useState(false);
  const lang = extractCodeLanguage(children);
  const rawCode = extractNodeText(children).replace(/\n$/, '');

  const handleCopy = () => {
    onCopy(rawCode);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="my-3 rounded-xl overflow-hidden border border-[#424656] bg-[#060D24]">
      <div className="flex items-center justify-between gap-2 px-3 py-1.5 bg-[#141A32] border-b border-[#424656]/80">
        <span className="font-mono-studio text-[11px] font-semibold uppercase tracking-wider text-[#8C90A1]">
          {lang}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#181E36] border border-[#424656] hover:border-[#B3C5FF] text-[11px] font-semibold text-[#B3C5FF]"
        >
          {copied ? (
            <>
              <Check className="w-3 h-3 text-[#22C55E]" />
              <span className="text-[#7CE8A8]">Copied</span>
            </>
          ) : (
            <>
              <Copy className="w-3 h-3" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <pre className="w-full overflow-x-auto p-3.5 font-mono-studio text-[13px] leading-[1.6] text-[#DCE1FF] select-text">
        {children}
      </pre>
    </div>
  );
}

export function ProviderMarkdown({
  content,
  onCopyCode,
}: {
  content: string;
  onCopyCode: (codeText: string) => void;
}) {
  return (
    <div className="text-sm leading-[1.65] text-[#DCE1FF] break-words">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        skipHtml={true}
        urlTransform={(url) => defaultUrlTransform(url)}
        components={{
          h1: ({ children }) => (
            <h1 className="font-display font-bold text-lg text-[#F8F7FF] mt-3 mb-2 first:mt-0">
              {children}
            </h1>
          ),
          h2: ({ children }) => (
            <h2 className="font-display font-bold text-base text-[#F8F7FF] mt-3 mb-1.5 first:mt-0">
              {children}
            </h2>
          ),
          h3: ({ children }) => (
            <h3 className="font-display font-semibold text-sm text-[#DCE1FF] mt-2.5 mb-1 first:mt-0">
              {children}
            </h3>
          ),
          p: ({ children }) => (
            <p className="my-2 first:mt-0 last:mb-0 text-[#DCE1FF] select-text">
              {children}
            </p>
          ),
          strong: ({ children }) => (
            <strong className="font-semibold text-[#F8F7FF]">{children}</strong>
          ),
          em: ({ children }) => (
            <em className="italic text-[#DCE1FF]">{children}</em>
          ),
          a: ({ href, children }) => (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#B3C5FF] underline underline-offset-2 hover:text-[#F8F7FF] break-words"
            >
              {children}
            </a>
          ),
          ul: ({ children }) => (
            <ul className="my-2 pl-5 list-disc space-y-1 text-[#DCE1FF]">
              {children}
            </ul>
          ),
          ol: ({ children }) => (
            <ol className="my-2 pl-5 list-decimal space-y-1 text-[#DCE1FF]">
              {children}
            </ol>
          ),
          li: ({ children }) => (
            <li className="marker:text-[#FFBC7C] select-text">{children}</li>
          ),
          blockquote: ({ children }) => (
            <blockquote className="my-2.5 rounded-lg border border-[#424656] bg-[#060D24]/80 px-3 py-2 text-[#C2C6D8] italic select-text">
              {children}
            </blockquote>
          ),
          hr: () => <hr className="my-3 border-t border-[#424656]/80" />,
          table: ({ children }) => (
            <div className="my-3 w-full overflow-x-auto rounded-lg border border-[#424656]">
              <table className="w-full border-collapse text-left text-xs">
                {children}
              </table>
            </div>
          ),
          thead: ({ children }) => (
            <thead className="bg-[#060D24] border-b border-[#424656] text-[#FFBC7C]">
              {children}
            </thead>
          ),
          tbody: ({ children }) => <tbody>{children}</tbody>,
          tr: ({ children }) => (
            <tr className="border-b last:border-b-0 border-[#424656]/50">
              {children}
            </tr>
          ),
          th: ({ children }) => (
            <th className="px-2.5 py-1.5 font-semibold whitespace-nowrap border-r last:border-r-0 border-[#424656]/60">
              {children}
            </th>
          ),
          td: ({ children }) => (
            <td className="px-2.5 py-1.5 text-[#DCE1FF] align-top border-r last:border-r-0 border-[#424656]/40">
              {children}
            </td>
          ),
          pre: ({ children }) => (
            <MarkdownCodeBlock onCopy={onCopyCode}>{children}</MarkdownCodeBlock>
          ),
          code: ({ children }) => (
            <code className="font-mono-studio text-[#FFBC7C] bg-[#060D24] px-1.5 py-0.5 rounded text-[0.88em] [pre_&]:bg-transparent [pre_&]:p-0 [pre_&]:text-[#DCE1FF] [pre_&]:text-[1em] [pre_&]:rounded-none select-text">
              {children}
            </code>
          ),
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
