import type { Request } from "./context";
import { relations } from "../model";
export default function Review({
  packet,
  caption,
}: {
  packet: Request;
  caption: (canvas: string, id: string, fallback: string) => string;
}) {
  return (
    <div className="agent-summary">
      <strong>{packet.goal}</strong>
      <small>
        {packet.role} · {packet.model}
      </small>
      <dl>
        <dt>유효 기한</dt>
        <dd>{new Date(packet.expiresAt).toLocaleString()}</dd>
        <dt>비용 한도</dt>
        <dd>{packet.budget} USD</dd>
        {[
          ["완료 조건", packet.criteria],
          ["지침", packet.instructions],
          ["스킬", packet.skills],
          ["공유 메모리", packet.memory],
        ].map(([name, value]) =>
          value ? (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{value}</dd>
            </div>
          ) : null,
        )}
      </dl>
      {packet.inputs.map((item) => {
        const image = packet.illustrations?.find(
          (o) => o.id === item.id && o.canvas === item.canvas,
        );
        return (
          <details key={item.canvas + ":" + item.id} open={!!image}>
            <summary>
              {caption(item.canvas, item.id, item.title)}
              <small>
                {[
                  "읽기",
                  item.write ? "수정 제안" : "",
                  item.execute ? "실행 요청" : "",
                  image ? "화면 포함" : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </small>
            </summary>
            {image ? (
              <img
                aria-label={item.title + " 화면"}
                src={"data:image/webp;base64," + image.base64}
                width={image.width}
                height={image.height}
                alt={item.title}
              />
            ) : null}
            <pre>{item.text}</pre>
          </details>
        );
      })}
      {packet.edges.length ? (
        <details>
          <summary>연결 {packet.edges.length}</summary>
          {packet.edges.map((e, i) => {
            const name = (id: string) =>
              caption(
                e.canvas,
                id,
                packet.inputs.find((o) => o.canvas === e.canvas && o.id === id)
                  ?.title ?? "",
              );
            return (
              <p key={i}>
                {name(e.from)} → {name(e.to)} · {relations[e.relation]}
              </p>
            );
          })}
        </details>
      ) : null}
      <details>
        <summary>요청 JSON</summary>
        <pre className="ade-packet" tabIndex={0}>
          {JSON.stringify(packet, null, 2)}
        </pre>
      </details>
    </div>
  );
}
