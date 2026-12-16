import { useRef, useState } from "react";
import { Check } from "lucide-react";

type Props = {
  options: { id: string; title: string }[];
  ids: string[];
  choose: (ids: string[]) => void;
};

/** Use the keyboard model of the canvas layer list. A long list still has
 * one Tab stop and filtering never silently deselects a chosen object. */
export function Scope({ options, ids, choose }: Props) {
  const [filter, search] = useState("");
  const [cursor, move] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const matches = options.filter((o) =>
    o.title.toLowerCase().includes(filter.trim().toLowerCase()),
  );
  const selected = new Set(ids);
  const current =
    matches.find((o) => o.id === cursor) ??
    matches.find((o) => selected.has(o.id)) ??
    matches[0];
  function toggle(id: string) {
    choose(selected.has(id) ? ids.filter((i) => i !== id) : [...ids, id]);
  }
  const focus = (target: string, index = 0) => {
    const root = list.current;
    if (!root) return;
    const items = [...root.querySelectorAll<HTMLElement>('[role="option"]')];
    if (!items.length) return;
    const columns = items.findIndex(
      (item) => item.offsetTop !== items[0].offsetTop,
    );
    const stride = columns < 0 ? items.length : columns;
    const next: Record<string, number> = {
      Home: 0,
      End: items.length - 1,
      ArrowLeft: index - 1,
      ArrowRight: index + 1,
      ArrowUp: index - stride,
      ArrowDown: index + stride,
    };
    items[Math.max(0, Math.min(next[target], items.length - 1))].focus();
  };
  return (
    <>
      <input
        type="search"
        value={filter}
        placeholder="오브젝트 검색"
        aria-label="기록할 오브젝트 검색"
        onChange={(e) => search(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || !matches.length) return;
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            focus(e.key === "ArrowDown" ? "Home" : "End");
          }
        }}
      />
      {!matches.length ? (
        <small role="status">
          {filter.trim() ? "검색 결과 없음" : "기록할 오브젝트 없음"}
        </small>
      ) : (
        <div
          className="ade-past-picks"
          ref={list}
          role="listbox"
          aria-multiselectable="true"
          aria-label="기록할 오브젝트"
        >
          {matches.map(({ id, title }, i) => (
            <div
              role="option"
              key={id}
              title={title}
              aria-selected={selected.has(id)}
              tabIndex={id === current?.id ? 0 : -1}
              onFocus={() => move(id)}
              onClick={(e) => {
                e.currentTarget.focus();
                toggle(id);
              }}
              onKeyDown={(e) => {
                if (
                  e.nativeEvent.isComposing ||
                  e.metaKey ||
                  e.ctrlKey ||
                  e.altKey
                )
                  return;
                if (
                  [
                    "Home",
                    "End",
                    "ArrowUp",
                    "ArrowDown",
                    "ArrowLeft",
                    "ArrowRight",
                  ].includes(e.key)
                ) {
                  e.preventDefault();
                  focus(e.key, i);
                } else if (e.key === " " || e.key === "Enter") {
                  e.preventDefault();
                  if (!e.repeat) toggle(id);
                }
              }}
            >
              <span>{title}</span>
              <Check size={15} aria-hidden="true" />
            </div>
          ))}
        </div>
      )}
    </>
  );
}
