import { Checkbox, CheckboxIndicator } from "@ui-sdk/react/checkbox";
import { Fragment, type ReactNode } from "react";
import { Icon } from "../shell/icons.tsx";
import {
  type MarkdownBlock,
  type MarkdownInline,
  parseMarkdownBlocks,
} from "./task-markdown-parse.ts";
import "./task-markdown.css";

function plainInlineText(nodes: readonly MarkdownInline[]): string {
  return nodes
    .map((node) =>
      node.kind === "text" || node.kind === "code"
        ? node.value
        : plainInlineText(node.children),
    )
    .join("");
}

function renderInlineNode(
  node: MarkdownInline,
  onOpenLink?: (url: string) => void,
): ReactNode {
  switch (node.kind) {
    case "text":
      return <Fragment key={node.id}>{node.value}</Fragment>;
    case "code":
      return (
        <code key={node.id} className="task-md-code">
          {node.value}
        </code>
      );
    case "strong":
      return (
        <strong key={node.id}>{renderInline(node.children, onOpenLink)}</strong>
      );
    case "em":
      return <em key={node.id}>{renderInline(node.children, onOpenLink)}</em>;
    case "del":
      return <del key={node.id}>{renderInline(node.children, onOpenLink)}</del>;
    case "link":
      return (
        <a
          key={node.id}
          className="task-md-link"
          href={node.href}
          title={node.href}
          rel="noreferrer noopener"
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            onOpenLink?.(node.href);
          }}
        >
          {renderInline(node.children, onOpenLink)}
        </a>
      );
  }
}

function renderInline(
  nodes: readonly MarkdownInline[],
  onOpenLink?: (url: string) => void,
): ReactNode[] {
  return nodes.map((node) => renderInlineNode(node, onOpenLink));
}

function renderHeading(
  level: 1 | 2 | 3 | 4 | 5 | 6,
  key: string,
  children: ReactNode,
) {
  const props = { className: "task-md-heading", "data-level": level };
  if (level === 1) {
    return (
      <h3 key={key} {...props}>
        {children}
      </h3>
    );
  }
  if (level === 2) {
    return (
      <h4 key={key} {...props}>
        {children}
      </h4>
    );
  }
  if (level === 3) {
    return (
      <h5 key={key} {...props}>
        {children}
      </h5>
    );
  }
  return (
    <h6 key={key} {...props}>
      {children}
    </h6>
  );
}

type RenderOptions = {
  readonly locked: boolean;
  readonly onOpenLink?: (url: string) => void;
  readonly onToggleCheckbox?: (
    lineIndex: number,
    event: Event | undefined,
  ) => void;
};

function renderBlock(block: MarkdownBlock, options: RenderOptions): ReactNode {
  switch (block.kind) {
    case "heading":
      return renderHeading(
        block.level,
        block.id,
        renderInline(block.inline, options.onOpenLink),
      );
    case "code":
      return (
        <pre
          key={block.id}
          className="task-md-pre"
          data-language={block.language || undefined}
        >
          <code>{block.code}</code>
        </pre>
      );
    case "blockquote":
      return (
        <blockquote key={block.id} className="task-md-quote">
          {block.blocks.map((child) => renderBlock(child, options))}
        </blockquote>
      );
    case "hr":
      return <hr key={block.id} className="task-md-hr" />;
    case "table":
      return (
        <div key={block.id} className="task-md-table-wrap">
          <table className="task-md-table">
            <thead>
              <tr>
                {block.headers.map((cell) => (
                  <th key={cell.id} data-align={cell.align ?? undefined}>
                    {renderInline(cell.inline, options.onOpenLink)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row) => (
                <tr key={`${block.id}-r${row.lineIndex}`}>
                  {row.cells.map((cell) => (
                    <td key={cell.id} data-align={cell.align ?? undefined}>
                      {renderInline(cell.inline, options.onOpenLink)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case "list": {
      const hasTasks = block.items.some((item) => item.checked !== undefined);
      const items = block.items.map((item) => {
        const itemKey = `${block.id}-i${item.lineIndex}`;
        if (item.checked !== undefined) {
          const label = plainInlineText(item.inline) || "Checklist item";
          return (
            <li
              key={itemKey}
              className="task-md-task-item"
              data-checked={item.checked || undefined}
            >
              <span className="task-md-task-check">
                <Checkbox
                  checked={item.checked}
                  disabled={options.locked || !options.onToggleCheckbox}
                  aria-label={label}
                  onCheckedChange={(_next, details) => {
                    options.onToggleCheckbox?.(item.lineIndex, details.event);
                  }}
                >
                  <CheckboxIndicator>
                    <Icon name="check" />
                  </CheckboxIndicator>
                </Checkbox>
              </span>
              <span className="task-md-task-text">
                {renderInline(item.inline, options.onOpenLink)}
              </span>
            </li>
          );
        }
        return (
          <li key={itemKey}>{renderInline(item.inline, options.onOpenLink)}</li>
        );
      });
      if (block.ordered) {
        return (
          <ol
            key={block.id}
            className="task-md-list"
            start={block.start !== 1 ? block.start : undefined}
          >
            {items}
          </ol>
        );
      }
      return (
        <ul
          key={block.id}
          className="task-md-list"
          data-task-list={hasTasks || undefined}
        >
          {items}
        </ul>
      );
    }
    case "paragraph":
      return (
        <p key={block.id} className="task-md-paragraph">
          {block.lines.map((line, lineIdx) => (
            <Fragment key={`${block.id}-l${line.lineIndex}`}>
              {lineIdx > 0 && <br />}
              {renderInline(line.inline, options.onOpenLink)}
            </Fragment>
          ))}
        </p>
      );
  }
}

export function TaskMarkdown({
  content,
  locked = false,
  onOpenLink,
  onToggleCheckbox,
}: {
  readonly content: string;
  readonly locked?: boolean;
  readonly onOpenLink?: (url: string) => void;
  readonly onToggleCheckbox?: (
    lineIndex: number,
    event: Event | undefined,
  ) => void;
}) {
  const blocks = parseMarkdownBlocks(content);
  if (blocks.length === 0) return null;
  const options: RenderOptions = {
    locked,
    ...(onOpenLink ? { onOpenLink } : {}),
    ...(onToggleCheckbox ? { onToggleCheckbox } : {}),
  };
  return (
    <div className="task-md">
      {blocks.map((block) => renderBlock(block, options))}
    </div>
  );
}
