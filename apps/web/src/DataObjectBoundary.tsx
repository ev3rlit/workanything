import { Component, type ReactNode } from "react";
import type { CanvasObject } from "./document";

/** A malformed imported/custom payload must not take down the surrounding canvas. */
export default class DataObjectBoundary extends Component<
  { object: CanvasObject; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidUpdate(previous: { object: CanvasObject }) {
    if (this.state.failed && previous.object !== this.props.object)
      this.setState({ failed: false });
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <section role="alert">
        <strong>오브젝트 데이터 형식을 확인하세요</strong>
        <p>
          원본은 보존됩니다. 속성 패널의 JSON 데이터에서 수정할 수 있습니다.
        </p>
        <details>
          <summary>저장된 원문 보기</summary>
          <pre>{this.props.object.text}</pre>
          <pre>{JSON.stringify(this.props.object.data, null, 2)}</pre>
        </details>
      </section>
    );
  }
}
