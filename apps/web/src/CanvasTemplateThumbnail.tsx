import { FileText, Plus, Code2 } from "lucide-react";
import type { CanvasTemplateId } from "./canvasTemplates";
import "./personal-home.css";

/** Static preview content stays outside the parent card's interaction contract. */
export default function CanvasTemplateThumbnail({
  template,
}: {
  template: CanvasTemplateId;
}) {
  if (template === "html-threejs")
    return (
      <div
        className="personal-template-thumbnail personal-template-thumbnail-html"
        aria-hidden="true"
        inert
        style={{ pointerEvents: "none" }}
      >
        <Code2 size={42} />
        <strong>Three.js</strong>
        <span>HTML · CSS · JavaScript</span>
      </div>
    );
  if (template === "blank")
    return (
      <div
        className="personal-template-thumbnail personal-template-thumbnail-blank"
        aria-hidden="true"
        inert
        style={{ pointerEvents: "none" }}
      >
        <div className="personal-blank-sheet">
          <Plus size={24} aria-hidden="true" focusable="false" />
        </div>
      </div>
    );

  return (
    <div
      className="personal-template-thumbnail personal-template-thumbnail-showcase"
      aria-hidden="true"
      inert
      style={{ pointerEvents: "none" }}
    >
      <div className="personal-showcase-sheet">
        <div className="personal-mini-header">
          <strong>작업 목록</strong>
          <span className="personal-mini-badge">검토 중</span>
        </div>
        <div className="personal-mini-input">이름을 입력하세요</div>
        <div className="personal-mini-table">
          <div className="personal-mini-row personal-mini-table-heading">
            <span>할 일</span>
            <span>상태</span>
          </div>
          <div className="personal-mini-row">
            <span>화면 구조 정리</span>
            <span>완료</span>
          </div>
          <div className="personal-mini-row">
            <span>입력 상태 확인</span>
            <span>검토 중</span>
          </div>
        </div>
        <div className="personal-mini-actions">
          <span className="personal-mini-button">시연 시작</span>
          <span className="personal-mini-button personal-mini-button-outline">
            자세히
          </span>
        </div>
      </div>
    </div>
  );
}

/** A metadata cover, without loading or claiming a captured canvas image. */
export function PersonalCanvasThumbnail({
  title,
  description,
}: {
  title: string;
  description?: string;
}) {
  return (
    <div
      className="personal-canvas-preview"
      aria-hidden="true"
      inert
      style={{ pointerEvents: "none" }}
    >
      <div className="personal-recent-sheet">
        <FileText size={15} aria-hidden="true" focusable="false" />
        <strong className="personal-preview-title">{title}</strong>
        {description ? (
          <span className="personal-preview-description">{description}</span>
        ) : null}
      </div>
    </div>
  );
}
