# 반응형 배치와 사용자 시안 스타일

2026-10-24 후속 구현. UI 시안의 스타일은 WorkAnything 앱 테마와 독립된 문서 데이터다. 앱의 DESIGN.md를 시안에 적용하지 않는다. `wa.shadcn.mockup@1.1.0`은 기존 16종에 Image를 추가하며, 1.0.0 문서도 기존 속성으로 계속 읽고 재생한다. 새 표현 필드를 쓰려면 1.1.0을 명시한다. 임의 버전은 기존처럼 원문 보존·실행 차단 대상으로 남는다.

## 문서 계약

- `viewport: {width, height}`: 기준 화면 크기. Play는 원본 크기, 320/390/768/1200px, 창 너비에 맞춤을 제공한다. 고정 너비는 자동으로 늘리지 않으며 작은 호스트에서는 바깥 영역을 스크롤한다. 이전 문서의 Play는 캔버스 오브젝트 크기를 사용한다.
- `design`: 화면별 색상, sans/serif/mono 글꼴 계열, 기본 글자 크기·줄 높이·모서리·바깥 여백. 색상 키는 `background`, `foreground`, `card`, `primary`, `primaryForeground`, `secondary`, `muted`, `border`다. 지정하지 않은 값만 카탈로그의 밝은/어두운 기본값을 사용한다. 앱 테마를 구독하지 않는다.
- 요소 `props.style`: 크기와 최소·최대 크기, grow/shrink/basis, 정렬, 줄바꿈, 열 수, 간격·여백, 색상·테두리·모서리, 타이포·이미지 비율, sticky 위치와 제한된 그림자. 허용 속성과 값 범위의 정본은 [공통 규칙](../../../crates/wa-core/src/ui-presentation-rules.json)이다. TypeScript와 Rust가 같은 파일을 읽는다.
- 요소 `props.responsive`: `xs` 360px, `sm` 480px, `md` 768px, `lg` 1024px 이상에서 덮어쓸 style. iframe 콘텐츠의 실제 폭을 기준으로 CSS media query를 적용한다. 기본 속성부터 넓은 구간 순서로 합성한다. Grid의 모바일 열 수를 전역으로 1열에 고정하지 않는다.
- `images`: ID별 `{src, alt}`. Image 요소는 `assetId`, `fit: cover|contain`, 선택적 alt를 사용한다. PNG/JPEG/WebP의 내장 data URL만 받고, 이미지별 240,000자와 화면 전체 900,000바이트 한도를 적용한다. 파일 입력은 175KB 이하를 받는다. 원격 URL·SVG·실행 가능한 이미지 형식은 열지 않는다. 읽기 실패는 대체 설명으로 표시한다.

```json
{
  "type": "Grid",
  "props": {
    "columns": 1,
    "gap": 12,
    "style": { "padding": 16, "backgroundColor": "#f8f9f5" },
    "responsive": {
      "xs": { "columns": 2 },
      "md": { "columns": 3, "gap": 20 }
    }
  },
  "children": ["tomato", "eggs", "pantry"]
}
```

스타일 편집은 속성 패널의 ‘시안 스타일·반응형·이미지’와 요소 속성 JSON, 전체 UI Spec JSON에서 제공한다. CLI도 같은 문서·revision·검증을 사용한다. 정식 문서의 자식 순서는 기존 childOrder map을 유지한다. Spec·portable bundle·독립 재생 HTML에 색상·배치·이미지 데이터가 함께 남고, 외부 CDN이나 이미지 서버를 필요로 하지 않는다. 이 변경은 임의 HTML/JavaScript/CSS 실행을 개방하지 않는다.

## 수정한 원인

기존 Play의 공통 640px 영역이 390px 모바일 화면을 늘렸고, 모든 요소의 width 100%와 가로 Stack의 wrap이 가격·버튼 행을 밀었다. 이를 오브젝트/화면의 기준 폭과 사용자 선택 폭으로 바꾸고, 기본 행을 nowrap으로 유지하며 개별 크기·grow를 선언하게 했다. 이미지·색상·정렬·타이포가 빠진 작은 카탈로그만으로 고품질 화면을 표현했다고 보지 않는다.

숫자와 버튼의 크기는 외곽 배치와 실제 제어 모두에 적용한다. 화면 이동 때 스크롤을 맨 위로 되돌리며 Select의 표시 문구를 접근성 이름에 연결한다. 렌더러는 shadcn 컴포넌트를 재사용하고 검증한 선언을 화면 안 CSS로 변환한다. 외부 레이아웃 엔진이나 추가 의존성은 도입하지 않았다.

FigCraft `594dc8c6`의 `crates/doc/src/node.rs`에서 layout·child_layout·styles의 분리, Desigma `db4a3cdc`의 `crates/desigma-doc/src/node.rs`에서 wrap·alignment·grow·min/max sizing의 명시적 모델을 비교했다. OpenPencil `d155cd08`의 `op-editor-core/src/state.rs`는 편집기 상태와 파생 layout scene 경계를 참고했다. 기존 [레퍼런스 안내](../../../reference/README.md)의 고정 checkout을 읽은 범위이며 소스를 복사하거나 해당 앱의 실행 성공을 주장하지 않는다. WorkAnything의 상호작용 프레임은 브라우저 CSS의 반응형 배치를 재사용한다.

## 하루장 예제와 시각 방향

Mode: Operate. 사용자 요청은 식품·장보기이며 앱 UI와 다른, 사용자가 지정할 수 있는 시안 스타일이 핵심이다.

- THESIS: 상품을 보고 상세 옵션을 확인한 뒤 장바구니로 이동한다.
- OWN-WORLD: 하루장 예제는 초록 `#235b42`, 본문 `#17372b`, 바탕 `#f8f9f5`, 부드러운 16px 모서리와 신선식품 사진을 사용한다. 이 값은 예제 JSON에만 있고 renderer의 브랜드 preset이 아니다.
- STORY: 좁은 화면에서 상품을 읽고, 넓은 화면에서는 상세와 주문 요약을 나란히 비교한다.
- FIRST VIEWPORT: 로고·배송지·검색·분류 다음에 제철 상품과 사진을 보여 준다. 320px 상품 1열, 390px 2열, 768px 이상 3열. 상세·장바구니는 768px부터 2열이다.
- FORM: 표준 쇼핑 앱 탐색과 shadcn 제어를 확장한다. seed: none (사용자가 지정한 기존 화면 개선).
- FINISH: 네 폭의 실제 Chromium 렌더·가로 행·이미지·다른 사용자 테마·화면 이동과 열린 Electron 캔버스의 저장·재열기를 구분해 기록한다.

[예제 Spec](examples/harujang-screens.json)은 실제 render 테스트와 CLI 갱신에 사용한다. 토마토·달걀 사진은 내장 이미지 생성 도구로 만든 시안 자료이며 실제 판매 상품의 증거가 아니다. [이미지 출처와 프롬프트](examples/README.md)를 보존한다. 주문·결제·장바구니 합계 계산은 연결하지 않았다.

## 검증 범위

웹 단위 회귀, Rust 표현/문서 검증, 실제 Chromium의 320·390·768·1200px 배치·이미지·입력·이동, 다른 사용자 색상/serif 테마, 기존 카탈로그·모달·격리·복구·독립 HTML을 검사한다. 자동 캡처와 후속 실기·사용자 평가를 구분한다. 모바일 실기 Safari·Android, 새로운 스타일 필드에 대한 별도 다인 협업과 재설치 검증은 이번 결과로 완료 처리하지 않는다. 구체적인 실행 ID와 화면은 [후속 실행 기록](presentation-validation.md)에 남긴다.
