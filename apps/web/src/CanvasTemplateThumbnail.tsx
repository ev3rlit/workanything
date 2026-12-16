import { FileText, Plus } from "lucide-react";
import type { CanvasTemplateId } from "./canvasTemplates";
import "./personal-home.css";

/** Inert illustrations respond to the card state without starting a live renderer. */
export default function CanvasTemplateThumbnail({
  template,
}: {
  template: CanvasTemplateId;
}) {
  if (
    template === "ade-channels" ||
    template === "ade-web" ||
    template === "ade-game" ||
    template === "html-threejs"
  ) {
    return (
      <div
        className="personal-template-thumbnail template-illustration"
        data-example={template}
        aria-hidden="true"
        inert
      >
        <svg viewBox="0 0 80 80" fill="none" focusable="false">
          {template === "ade-channels" ? (
            <g strokeLinecap="round">
              <path d="M13 27H67M13 53H67" stroke="#c2cfe4" strokeWidth="1.6" />
              <path d="M13 27H33" stroke="currentColor" strokeWidth="3" />
              <path
                className="template-track"
                d="M33 27H52"
                stroke="currentColor"
                strokeWidth="3"
              />
              <circle
                className="template-handle"
                cx="33"
                cy="27"
                r="5"
                fill="white"
                stroke="currentColor"
                strokeWidth="2"
              />
              <svg
                x="12"
                y="37"
                width="56"
                height="32"
                viewBox="0 0 56 32"
                overflow="hidden"
              >
                <path
                  className="template-wave"
                  d="M-14 16q7 24 14 0t14 0 14 0 14 0 14 0 14 0"
                  stroke="currentColor"
                  strokeWidth="2.3"
                  vectorEffect="non-scaling-stroke"
                />
              </svg>
            </g>
          ) : template === "ade-web" ? (
            <>
              <circle
                cx="40"
                cy="40"
                r="30"
                stroke="#a1b7da"
                strokeWidth="1.2"
                strokeDasharray="2 4"
              />
              <g className="template-radius">
                <circle cx="40" cy="40" r="18.5" fill="#5082dc" />
                <path
                  d="M40 40H58"
                  stroke="white"
                  strokeWidth="1.4"
                  strokeLinecap="round"
                />
                <circle
                  cx="58"
                  cy="40"
                  r="3"
                  fill="white"
                  stroke="#2559d6"
                  strokeWidth="1.4"
                />
              </g>
            </>
          ) : template === "ade-game" ? (
            <>
              <ellipse
                className="template-shadow"
                cx="40"
                cy="62"
                rx="15"
                ry="4.5"
                fill="#102544"
                opacity=".6"
              />
              <g className="template-sprout">
                <path
                  d="M40 35Q40 24 35 22M40 35Q41 25 46 22"
                  stroke="#85dbaf"
                  strokeWidth="3"
                />
                <path d="M39 28Q24 30 23 15Q38 15 39 28" fill="#77dcad" />
                <path d="M40 27Q40 12 58 13Q57 28 40 27" fill="#b5eda0" />
                <path
                  d="M40 29Q56 29 58 45Q62 61 40 61Q18 61 22 45Q24 29 40 29"
                  fill="#66d0b1"
                />
                <path
                  d="M27 48Q27 40 40 40T53 48Q53 56 40 56T27 48"
                  fill="#132b40"
                />
                <path
                  d="M35 46v3M45 46v3"
                  stroke="#ffef9f"
                  strokeWidth="2.7"
                  strokeLinecap="round"
                />
              </g>
              <path
                className="template-glint"
                fill="#ffe888"
                d="m65 26 1.8 5.2L72 33l-5.2 1.8L65 40l-1.8-5.2L58 33l5.2-1.8z"
              />
              <circle cx="15" cy="35" r="1.7" fill="#ffe888" />
            </>
          ) : (
            <g strokeLinejoin="round">
              <path d="M40 28 64 41V55L40 68 16 55V41Z" fill="#3862bd" />
              <path d="M16 41 40 54V68L16 55Z" fill="#5484dd" />
              <path d="M40 28 64 41 40 54 16 41Z" fill="#adc8ff" />
              <g className="template-cube">
                <path d="M40 15 64 28V39L40 52 16 39V28Z" fill="#3862bd" />
                <path d="M16 28 40 41V52L16 39Z" fill="#5484dd" />
                <path d="M40 15 64 28 40 41 16 28Z" fill="#c6daff" />
              </g>
            </g>
          )}
        </svg>
      </div>
    );
  }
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
