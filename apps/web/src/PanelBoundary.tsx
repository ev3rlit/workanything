import { Component, Suspense, type ReactNode, type SuspenseProps } from "react";

/** A missing optional chunk must never tear down a live document session. */
export class PanelBoundary extends Component<
  { children: ReactNode; className?: string },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (this.state.failed)
      return (
        <section
          className={`panel-load-error ${this.props.className ?? ""}`}
          role="alert"
        >
          <strong>이 기능을 불러오지 못했습니다</strong>
          <p>
            현재 캔버스의 내용은 유지됩니다. 창을 닫고 작업을 계속하거나 온라인
            연결에서 앱을 다시 열어 이 기능을 준비하세요.
          </p>
        </section>
      );
    return this.props.children;
  }
}
export default function PanelSuspense(props: SuspenseProps) {
  return (
    <PanelBoundary>
      <Suspense {...props} />
    </PanelBoundary>
  );
}
