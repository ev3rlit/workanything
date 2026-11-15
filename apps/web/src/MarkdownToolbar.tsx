import { Bold, Code, Italic, Link2, FileText, Braces } from "lucide-react";
import type { ReactNode } from "react";
import type { MarkdownAction } from "./markdownCommands";

const actions = [
  ["bold", "굵게", Bold],
  ["italic", "기울임", Italic],
  ["code", "코드", Code],
  ["link", "링크", Link2],
] as const;

export function MarkdownToolbar({
  onAction,
  raw = false,
  onToggleRaw,
  readOnly = false,
  accessory,
  formatting = true,
}: {
  onAction: (action: MarkdownAction) => void;
  raw?: boolean;
  onToggleRaw?: () => void;
  readOnly?: boolean;
  accessory?: ReactNode;
  formatting?: boolean;
}) {
  return (
    <div className="markdown-toolbar" role="toolbar" aria-label="문서 서식">
      {!raw &&
        !readOnly &&
        formatting &&
        actions.map(([action, label, Icon]) => (
          <button
            type="button"
            key={action}
            aria-label={label}
            title={label}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onAction(action)}
          >
            <Icon size={16} aria-hidden="true" />
          </button>
        ))}
      {accessory}
      {onToggleRaw && (
        <button
          type="button"
          title={raw ? "위지윅 보기" : "Raw 원문 보기"}
          aria-label="Markdown Raw 모드"
          aria-pressed={raw}
          onMouseDown={(event) => event.preventDefault()}
          onClick={onToggleRaw}
        >
          {raw ? (
            <FileText size={16} aria-hidden="true" />
          ) : (
            <Braces size={16} aria-hidden="true" />
          )}
        </button>
      )}
    </div>
  );
}
