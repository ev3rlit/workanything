import { ArrowUpRight } from "lucide-react";
import { CANVAS_TEMPLATES, type CanvasTemplateId } from "../canvasTemplates";
import CanvasTemplateThumbnail from "../CanvasTemplateThumbnail";
import { isRoleTemplate, roles, type RoleId } from "./catalog";
import { scorePath } from "./score";
import garden from "./garden.jpg";
import harbor from "../ade/solstice/bridge.jpg";
import dusk from "../ade/solstice/bridge-dusk.jpg";
import "./gallery.css";

type Choice = (typeof CANVAS_TEMPLATES)[number];
type Props = {
  onChoose: (id: CanvasTemplateId) => void;
  disabled: boolean;
  busy?: CanvasTemplateId | null;
  selected?: CanvasTemplateId;
};
const examples = CANVAS_TEMPLATES.filter(
  (item) => !isRoleTemplate(item.id) && item.id !== "blank",
);
const score = scorePath();

function Preview({ id }: { id: RoleId }) {
  switch (id) {
    case "game-playtest":
      return <img className="role-stage" src={garden} alt="" />;
    case "game-lighting":
      return (
        <>
          <img src={harbor} alt="" />
          <img className="role-dusk" src={dusk} alt="" />
        </>
      );
    case "plan-release":
      return (
        <svg viewBox="0 0 340 132" fill="none">
          <g stroke="#cadaeb" strokeDasharray="3 3">
            {[38, 82, 126, 170, 214, 258, 302].map((x) => (
              <path key={x} d={`M${x} 12v108`} />
            ))}
          </g>
          <g stroke="#6185d4" strokeWidth="11" strokeLinecap="round">
            <path d="M30 24h42" stroke="#249180" />
            <path d="M84 45h89" stroke="#265acc" />
            <path d="M84 66h66" className="role-task" />
            <path d="M184 87h61" className="role-milestone" />
            <path d="M256 108h46" className="role-milestone" stroke="#265acc" />
          </g>
        </svg>
      );
    case "plan-balance":
      return (
        <svg viewBox="0 0 92 60" fill="none">
          <g stroke="#2b8776" strokeWidth="7" strokeLinecap="round">
            <path d="M17 46V30M33 46V12M49 46V24M65 46V17" />
          </g>
          <path
            className="role-target"
            d="M9 21h74"
            stroke="#11483f"
            strokeWidth="1.5"
            strokeDasharray="3 3"
          />
        </svg>
      );
    case "ui-responsive":
      return (
        <svg viewBox="0 0 340 132" fill="none">
          <g className="role-device">
            <rect x="46" y="14" width="196" height="104" rx="5" fill="#fff" />
            <path
              d="M51 14h94v104H51a5 5 0 0 1-5-5V19a5 5 0 0 1 5-5"
              fill="#2329bc"
            />
            <svg
              x="46"
              y="14"
              width="99"
              height="104"
              viewBox="0 0 512 384"
              preserveAspectRatio="xMidYMid slice"
            >
              <path d={score} stroke="#cfff81" strokeWidth="2" />
            </svg>
            <path d="M159 41h28" stroke="#272942" strokeWidth="6" />
            <path
              d="M159 53h62M159 67h36M159 74h44"
              stroke="#bec4dc"
              strokeWidth="3"
            />
            <path
              d="M159 90h18m6 0h18m6 0h18"
              stroke="#464dbc"
              strokeWidth="9"
            />
          </g>
          <g className="role-phone">
            <rect x="254" y="22" width="49" height="91" rx="6" fill="white" />
            <path
              d="M260 22h37a6 6 0 0 1 6 6v28h-49V28a6 6 0 0 1 6-6"
              fill="#2329bc"
            />
            <svg x="254" y="23" width="49" height="33" viewBox="0 0 512 384">
              <path d={score} stroke="#cfff81" strokeWidth="3" />
            </svg>
            <path d="M260 65h15" stroke="#272942" strokeWidth="4" />
            <path d="M260 73h30M260 81h23" stroke="#bec4dc" strokeWidth="2" />
            <path
              d="M260 97h10m3 0h10m3 0h10"
              stroke="#464dbc"
              strokeWidth="8"
            />
          </g>
        </svg>
      );
    case "ui-booking":
      return (
        <svg
          viewBox="0 0 512 384"
          fill="none"
          preserveAspectRatio="xMidYMid slice"
        >
          <path
            className="role-wave"
            d={score}
            stroke="#cfff81"
            strokeWidth="2.2"
          />
        </svg>
      );
  }
}

function ChoiceTile({ item, ...props }: Props & { item: Choice }) {
  const { id, title, description } = item;
  const role = isRoleTemplate(id);
  const busy = props.busy === id;
  const detail =
    id === "game-lighting" && !window.workanythingSolstice
      ? "정지 화면 비교 · 실시간 탐색은 macOS 앱에서"
      : description;
  const content = (
    <>
      {role ? (
        <span className="role-cover" data-cover={id} aria-hidden="true" inert>
          <Preview id={id} />
        </span>
      ) : (
        <CanvasTemplateThumbnail template={id} />
      )}
      <span className="personal-template-copy">
        <strong className="personal-template-title">
          {busy ? "캔버스 만드는 중…" : title}
        </strong>
        <span className="personal-template-description">{detail}</span>
      </span>
    </>
  );
  if (props.selected !== undefined)
    return (
      <label
        title={role ? undefined : detail}
        className={
          "canvas-template-choice" + (props.selected === id ? " selected" : "")
        }
      >
        <input
          type="radio"
          disabled={props.disabled}
          name="canvas-template"
          value={id}
          aria-label={title}
          aria-description={detail}
          checked={props.selected === id}
          onChange={() => props.onChoose(id)}
        />
        {content}
      </label>
    );
  return (
    <button
      type="button"
      className={role ? "role-choice" : "personal-template-tile"}
      disabled={props.disabled}
      title={role ? undefined : detail}
      aria-busy={busy}
      aria-label={role ? `${title} 캔버스 만들기` : `${title}로 시작`}
      aria-description={detail}
      onClick={() => props.onChoose(id)}
    >
      {content}
      <ArrowUpRight
        className="personal-template-arrow"
        size={17}
        aria-hidden="true"
      />
    </button>
  );
}

export function TemplateGallery(props: Props) {
  return (
    <div className="canvas-gallery">
      {props.selected !== undefined ? (
        <ChoiceTile
          {...props}
          item={CANVAS_TEMPLATES.find(({ id }) => id === "blank")!}
        />
      ) : null}
      <div className="role-groups">
        {roles.map(({ name, items }) => (
          <section key={name} aria-label={name}>
            <h3>{name}</h3>
            {items.map((item) => (
              <ChoiceTile key={item.id} {...props} item={item} />
            ))}
          </section>
        ))}
      </div>
      <section aria-label="예제">
        <h3>예제</h3>
        <div className="personal-create-grid">
          {examples.map((item) => (
            <ChoiceTile key={item.id} {...props} item={item} />
          ))}
        </div>
      </section>
    </div>
  );
}
