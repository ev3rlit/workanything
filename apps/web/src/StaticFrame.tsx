import { useEffect, useRef, useState } from "react";
/** Fits frozen, script-disabled HTML without reading or scripting its opaque iframe. */
export default function StaticFrame({
  html,
  title,
  width,
  height,
}: {
  html: string;
  title: string;
  width: number;
  height: number;
}) {
  const ref = useRef<HTMLDivElement>(null),
    [size, setSize] = useState({ width: 1, height: 1 });
  useEffect(() => {
    if (!ref.current) return;
    const observer = new ResizeObserver((entries) => {
      const b = entries[0]?.contentRect;
      if (b) setSize({ width: b.width, height: b.height });
    });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  const scale = Math.max(
    0.001,
    Math.min(size.width / width, size.height / height),
  );
  return (
    <div ref={ref} className="static-frame">
      <iframe
        title={title}
        sandbox=""
        srcDoc={html}
        tabIndex={-1}
        style={{
          position: "absolute",
          width,
          height,
          left: (size.width - width * scale) / 2,
          top: (size.height - height * scale) / 2,
          transform: `scale(${scale})`,
          transformOrigin: "top left",
          pointerEvents: "none",
          border: 0,
        }}
      />
    </div>
  );
}
