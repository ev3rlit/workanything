import { useEffect, useState } from "react";

// Accept either a validated calculator expression or user-authored, untrusted TeX.
export function Equation({
  source,
  tex = false,
  prefix = "f(x)=",
  className = "signal-equation",
  onError,
}: {
  source: string;
  tex?: boolean;
  prefix?: string;
  className?: string;
  onError?: (reason: string) => void;
}) {
  const [render, set] = useState<{ key: string; html: string }>();
  const key = JSON.stringify([source, tex, prefix]);
  useEffect(() => {
    let mounted = true;
    void Promise.all([
      import("katex"),
      import("katex/dist/katex.min.css"),
      tex ? undefined : import("./expression"),
    ])
      .then(([katex, , math]) => {
        if (!mounted) return;
        if (source.length > 5000) throw Error("수식은 5,000자까지 표시합니다.");
        const html = katex.default.renderToString(
          prefix + (math ? math.expression(source).latex : source),
          {
            trust: false,
            strict: "error",
            throwOnError: true,
            output: "htmlAndMathml",
            maxExpand: 500,
            maxSize: 12,
          },
        );
        set({ key, html });
        onError?.("");
      })
      .catch((reason) => {
        if (mounted) {
          set(undefined);
          onError?.(reason instanceof Error ? reason.message : String(reason));
        }
      });
    return () => {
      mounted = false;
    };
  }, [source, prefix, tex, key, onError]);
  return render?.key === key ? (
    <div
      className={className}
      dangerouslySetInnerHTML={{ __html: render.html }}
    />
  ) : (
    <code>{source}</code>
  );
}
