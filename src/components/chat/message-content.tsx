import type { ComponentProps } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

type MarkdownTableProps = ComponentProps<"table"> & { node?: unknown };

function MarkdownTable({ node: _node, ...props }: MarkdownTableProps) {
  void _node;
  return (
    <div className="message-table-scroll" role="region" aria-label="数据表格" tabIndex={0}>
      <table {...props} />
    </div>
  );
}

export function MessageContent({ content }: { content: string }) {
  return (
    <div className="message-markdown">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={{ table: MarkdownTable }}>
        {content}
      </ReactMarkdown>
    </div>
  );
}
