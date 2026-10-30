import { useState, type ComponentProps } from "react";
import { MessageSquare, X } from "lucide-react";
import EditorMenu from "./EditorMenu";
import { ReviewComments } from "./ReviewObjects";
import "./canvas-comments.css";

/** Keep source-specific anchor and permission checks live while presenting comments separately. */
export default function AnchoredComments({
  label = "위치 댓글",
  ...props
}: ComponentProps<typeof ReviewComments> & { label?: string }) {
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  return (
    <EditorMenu
      label={label}
      compact
      icon={<MessageSquare size={17} />}
      width={360}
      panelClassName="canvas-comments-menu"
    >
      {(close) => (
        <>
          <header className="canvas-comments-heading">
            <h2>{props.object.title}</h2>
            <button
              type="button"
              aria-label="댓글 닫기"
              title="닫기"
              onClick={close}
            >
              <X size={18} />
            </button>
          </header>
          <ReviewComments
            {...props}
            key={props.object.id}
            compact
            composeValue={drafts[props.object.id] ?? ""}
            onComposeChange={(value) =>
              setDrafts((current) => ({ ...current, [props.object.id]: value }))
            }
          />
        </>
      )}
    </EditorMenu>
  );
}
