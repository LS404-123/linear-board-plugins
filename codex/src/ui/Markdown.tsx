import React, { useState } from 'react';
import { Check, Copy, Image as ImageIcon } from 'lucide-react';

interface MarkdownProps {
  text: string;
  onOpenLink?: (url: string) => void;
}

function renderInline(
  text: string,
  onOpenLink?: (url: string) => void,
): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const tokenRegex =
    /(`[^`]+`|\*\*[^*]+\*\*|__[^_]+__|~~[^~]+~~|\*[^*]+\*|!\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<)]+))/g;

  let lastIdx = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIdx) {
      nodes.push(text.slice(lastIdx, match.index));
    }

    const token = match[0];
    if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code key={key++} className="md-inline-code">
          {token.slice(1, -1)}
        </code>,
      );
    } else if (
      (token.startsWith('**') && token.endsWith('**')) ||
      (token.startsWith('__') && token.endsWith('__'))
    ) {
      nodes.push(<strong key={key++}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith('~~') && token.endsWith('~~')) {
      nodes.push(<del key={key++}>{token.slice(2, -2)}</del>);
    } else if (token.startsWith('*') && token.endsWith('*')) {
      nodes.push(<em key={key++}>{token.slice(1, -1)}</em>);
    } else if (match[3]) {
      // Image markdown: external URLs are blocked by default CSP, so render a clickable pill
      const alt = match[2] || 'Image attachment';
      const href = match[3];
      nodes.push(
        <a
          key={key++}
          href={href}
          className="md-img-pill"
          onClick={(e) => {
            if (onOpenLink) {
              e.preventDefault();
              onOpenLink(href);
            }
          }}
          target="_blank"
          rel="noreferrer"
        >
          <ImageIcon size={12} />
          <span>{alt}</span>
        </a>,
      );
    } else if (match[4] && match[5]) {
      const label = match[4];
      const href = match[5];
      nodes.push(
        <a
          key={key++}
          href={href}
          className="md-link"
          onClick={(e) => {
            if (onOpenLink) {
              e.preventDefault();
              onOpenLink(href);
            }
          }}
          target="_blank"
          rel="noreferrer"
        >
          {label}
        </a>,
      );
    } else if (match[6]) {
      const href = match[6];
      nodes.push(
        <a
          key={key++}
          href={href}
          className="md-link"
          onClick={(e) => {
            if (onOpenLink) {
              e.preventDefault();
              onOpenLink(href);
            }
          }}
          target="_blank"
          rel="noreferrer"
        >
          {href}
        </a>,
      );
    }

    lastIdx = tokenRegex.lastIndex;
  }

  if (lastIdx < text.length) {
    nodes.push(text.slice(lastIdx));
  }

  return nodes;
}

function CodeBlock({ code, lang }: { code: string; lang?: string }) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    } catch {
      // ignore clipboard denial in sandboxed frames
    }
  }

  return (
    <div className="md-code-wrap">
      <div className="md-code-bar">
        <span className="md-code-lang">{lang || 'code'}</span>
        <button
          type="button"
          className="md-code-copy"
          onClick={handleCopy}
          title="Copy code"
          aria-label="Copy code"
        >
          {copied ? <Check size={11} /> : <Copy size={11} />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre className="md-pre">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function parseTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((c) => c.trim());
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|')) return false;
  const cells = parseTableRow(trimmed);
  return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

export const Markdown = React.memo(function Markdown({
  text,
  onOpenLink,
}: MarkdownProps) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;
  let key = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Linear collapsible block: +++ Title ... +++
    const collapseMatch = line.match(/^\+\+\+\s+(.+)$/);
    if (collapseMatch) {
      const summary = collapseMatch[1].trim();
      const innerLines: string[] = [];
      i++;
      while (i < lines.length && lines[i].trim() !== '+++') {
        innerLines.push(lines[i]);
        i++;
      }
      if (i < lines.length && lines[i].trim() === '+++') i++;
      blocks.push(
        <details key={key++} className="md-details">
          <summary>{summary}</summary>
          <div className="md-details-body">
            <Markdown text={innerLines.join('\n')} onOpenLink={onOpenLink} />
          </div>
        </details>,
      );
      continue;
    }

    // Fenced code block
    const fenceMatch = line.trim().match(/^```(.*)$/);
    if (fenceMatch) {
      const lang = fenceMatch[1].trim();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push(
        <CodeBlock key={key++} code={codeLines.join('\n')} lang={lang} />,
      );
      continue;
    }

    // Markdown table
    if (
      line.includes('|') &&
      i + 1 < lines.length &&
      isTableSeparator(lines[i + 1])
    ) {
      const headers = parseTableRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim() !== '') {
        rows.push(parseTableRow(lines[i]));
        i++;
      }
      blocks.push(
        <div key={key++} className="md-table-wrap">
          <table className="md-table">
            <thead>
              <tr>
                {headers.map((h, hIdx) => (
                  <th key={hIdx}>{renderInline(h, onOpenLink)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, rIdx) => (
                <tr key={rIdx}>
                  {headers.map((_, cIdx) => (
                    <td key={cIdx}>
                      {renderInline(row[cIdx] ?? '', onOpenLink)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(line.trim())) {
      blocks.push(<hr key={key++} className="md-hr" />);
      i++;
      continue;
    }

    // Headings
    const headingMatch = line.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const content = renderInline(headingMatch[2], onOpenLink);
      const cls = `md-h md-h${level}`;
      if (level === 1) blocks.push(<h1 key={key++} className={cls}>{content}</h1>);
      else if (level === 2) blocks.push(<h2 key={key++} className={cls}>{content}</h2>);
      else blocks.push(<h3 key={key++} className={cls}>{content}</h3>);
      i++;
      continue;
    }

    // Blockquote
    if (line.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].startsWith('>')) {
        quoteLines.push(lines[i].replace(/^>\s?/, ''));
        i++;
      }
      blocks.push(
        <blockquote key={key++} className="md-quote">
          {renderInline(quoteLines.join(' '), onOpenLink)}
        </blockquote>,
      );
      continue;
    }

    // Unordered or task list (preserves shallow indentation depth)
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: React.ReactNode[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        const indentMatch = lines[i].match(/^(\s*)[-*+]\s+(.*)$/);
        const indentSpaces = indentMatch?.[1].length ?? 0;
        const depth = Math.min(2, Math.floor(indentSpaces / 2));
        const rawItem = indentMatch?.[2] ?? lines[i].replace(/^\s*[-*+]\s+/, '');
        const taskMatch = rawItem.match(/^\[( |x|X)\]\s+(.*)$/);
        const style = depth > 0 ? { marginLeft: depth * 18 } : undefined;

        if (taskMatch) {
          const checked = taskMatch[1].toLowerCase() === 'x';
          items.push(
            <li key={items.length} className="md-task-item" style={style}>
              <span
                className={`md-checkbox ${checked ? 'is-checked' : ''}`}
                aria-hidden="true"
              >
                {checked ? '✓' : ''}
              </span>
              <span className={checked ? 'md-task-done' : ''}>
                {renderInline(taskMatch[2], onOpenLink)}
              </span>
            </li>,
          );
        } else {
          items.push(
            <li key={items.length} style={style}>
              {renderInline(rawItem, onOpenLink)}
            </li>,
          );
        }
        i++;
      }
      blocks.push(
        <ul key={key++} className="md-list">
          {items}
        </ul>,
      );
      continue;
    }

    // Ordered list
    const olStartMatch = line.match(/^\s*(\d+)\.\s+/);
    if (olStartMatch) {
      const startNum = Number(olStartMatch[1]);
      const items: React.ReactNode[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        const rawItem = lines[i].replace(/^\s*\d+\.\s+/, '');
        items.push(<li key={items.length}>{renderInline(rawItem, onOpenLink)}</li>);
        i++;
      }
      blocks.push(
        <ol
          key={key++}
          className="md-list md-ol"
          start={startNum !== 1 ? startNum : undefined}
        >
          {items}
        </ol>,
      );
      continue;
    }

    // Blank line
    if (!line.trim()) {
      i++;
      continue;
    }

    // Paragraph
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !lines[i].trim().startsWith('```') &&
      !(lines[i].includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) &&
      !/^#{1,4}\s+/.test(lines[i]) &&
      !lines[i].startsWith('>') &&
      !/^\s*[-*+]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i]) &&
      !/^\+\+\+\s+/.test(lines[i]) &&
      !/^(-{3,}|\*{3,}|_{3,})$/.test(lines[i].trim())
    ) {
      paraLines.push(lines[i]);
      i++;
    }
    if (paraLines.length > 0) {
      blocks.push(
        <p key={key++} className="md-p">
          {paraLines.map((pLine, idx) => (
            <React.Fragment key={idx}>
              {idx > 0 && <br />}
              {renderInline(pLine, onOpenLink)}
            </React.Fragment>
          ))}
        </p>,
      );
    }
  }

  return <div className="md-root">{blocks}</div>;
});
