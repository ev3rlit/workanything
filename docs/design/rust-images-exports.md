# Rust 이미지와 정적 내보내기

기준일: 2026-10-22. [전환 기록](rust-transition.md)과 [기능 대응표](rust-feature-matrix.md)를 함께 읽는다. 아래 단위·소켓·독립 renderer 검증은 실제 앱의 전체 파일 선택·공동 편집 조작을 대신하지 않는다.

## 앱에서 사용

캔버스의 **파일 첨부**로 이미지·PDF·음성·동영상을 고른다. 원본은 현재 프로젝트에 인증된 요청으로 업로드하며 파일당 16MiB 이내다. 파일 종류에 맞는 오브젝트를 만들고 실제 재생 지원 여부는 [미디어 콘텐츠 엔진](rust-media.md)에서 확인한다. 업로드 중 계정·프로젝트·캔버스 또는 같은 캔버스의 열기 세대가 바뀌면 늦은 결과로 다른 문서를 수정하지 않는다. 새 객체 생성과 공유 첨부 업로드는 문서 권한을 따른다.

이미지 속성의 **이미지 주소 적용**은 공유 URL만 수정한다. **내 기기에서 이미지 불러오기**를 눌렀을 때 현재 데스크톱에서 HTTP(S) 원본을 가져온다. 계정 token·cookie를 이 요청에 붙이지 않고 URL 자격증명과 비 HTTP(S) 전환을 거부한다. 최대 5회 redirect·45초·64MiB 수신 한도를 적용하며 이미지는 원본당 16MiB·3200만 픽셀, 개인 원본 합계 64MiB로 다시 제한한다. viewer도 개인 이미지를 볼 수 있다. 이 결과를 영속 문서나 내보내기에 자동으로 넣지 않는다.

**검토한 원본을 공유 첨부로 고정**은 사용자가 확인한 바이트를 업로드한 뒤 검토 revision에 조건부 문서 변경을 요청한다. 충돌하면 공유 URL을 덮어쓰지 않는다. 원본 URL·종류·MIME·콘텐츠 버전이 바뀌거나 객체가 삭제되면 개인 캐시·확대 상태와 늦은 수신을 폐기한다. 개인 GPU 미리보기에는 명시적으로 불러온 원본을 쓸 수 있지만 정적 내보내기는 인증된 공유 첨부만 사용한다.

**원본 확대·좌표 의견**은 crop과 구분한 원본 픽셀 위치를 표시하고, 기존 웹과 같은 0~1 정규화 좌표·원본 크기·원본 URL·문서 revision·바이트 SHA-256을 기록한다. 같은 URL의 내용이 달라져도 이전 의견을 새 원본의 좌표로 오인하지 않는다. 기존 `review:null`, 다른 namespace, 해석할 수 없는 댓글 원문은 덮어쓰지 않는다. 게시 실패 시 작성 중인 의견을 유지한다. crop 적용·해제도 검토한 revision에서 조건부 명령으로 수행한다.

## renderer와 라이브러리

`wa-canvas`는 작은 영속 문서를 먼저 검증하고, 파생 표시 트리에만 큰 첨부 data URI를 결합한다. 원문 metadata와 1MiB 객체 데이터 한도를 늘리지 않는다. CSS의 첨부 URL은 기존 `cssparser` 토큰 경계를 사용하여 `/a`와 `/ab`를 잘못 치환하지 않는다. HTML과 Tailwind는 의미 있는 DOM을 유지하며 텍스트의 폰트 상속·줄바꿈·padding·자체 clip을 반영한다. SVG·PNG·JPEG·WebP·PDF와 발표 PDF는 같은 표시 계약을 사용한다.

글자 줄 배치는 `cosmic-text 0.15.0`과 resvg의 동일 fontdb/실제 팀 폰트 바이트를 사용한다. OS 기본 폰트 차이는 플랫폼별로 남으므로 모든 환경의 픽셀 일치를 주장하지 않는다. `imagesize 0.13.0`은 이미 resvg/usvg가 사용하는 MIT 라이브러리를 직접 재사용한 헤더 검사다. 추가 전이 의존성 없이 압축 이미지의 해독 전 크기를 읽으며 현재 Rust 1.88에서 빌드했다. `Rasterizer`의 매 입력은 원본 바이트 합계 64MiB·이미지당 3200만·합계 6400만 픽셀로 제한한다. 초과 시 일부 이미지를 조용히 빼는 대신 오류를 돌려준다. 임의 URL·파일을 renderer가 읽지 않는다.

화면의 인증된 첨부 캐시는 원본 합계 64MiB·512항목으로 제한한다. 오래 사용하지 않은 바이트와 파생 URI를 폐기하며 다시 보이는 객체는 현재 인증으로 재요청한다. 이 메모리 제한은 서버에 저장된 첨부를 삭제하지 않는다.

## 새 검증

원문/sidecar 분리 후 [새 실행 결과](evidence/2026-10-22-rust-render-opaque.json)를 다시 생성했다. 현재 source/binary hash로 독립 HTML·PDF 검사를 통과했고, 4개 PNG는 아래에 보관한 시각 확인 원본과 바이트가 같다. 이전 source의 결과 파일을 새 실행 결과로 재사용하지 않았다.

후속 원문 보존 검사에서는 사용자 확장이 `__materializedEffect`나 `__nativeTextSpec`처럼 내부 표시와 같은 이름의 필드를 가진 경우도 확인했다. 이 이름은 공통 문서의 예약 필드가 아니므로 원문을 먼저 검증하고 JSON·SVG·HTML metadata에 그대로 보존한다. 렌더링용 복사본에서만 이 값들을 무시하고 명시적인 visual sidecar를 해석한다. 잘못된 PNG처럼 보이는 사용자 문자열을 실행·해독하지 않으며, 큰 원문을 제거해서 1MiB 데이터 검증을 우회하지도 않는다. 이 후속 canvas 55개·renderer 12개 회귀와 Mac/Linux GPU 실제 회귀를 최초 출력 근거와 구분한다.

기존 문서에 공동 의견 맵이 없으면 속성의 **공동 의견 준비**를 먼저 실행한다. 초기화 전 CRDT·revision을 별도 감사 기록에 보존하고, 첫 댓글과 초기화를 개인 undo에서 분리한다. 새 이미지 좌표 의견 역시 임의로 맵을 만들지 않고 이 공통 경계를 따른다.

- `task rust:test -- private_image_tests -- --nocapture`: 실제 1MiB 초과 PNG의 개인 캐시→native 표시 결합, 원문 무변경, 원본 변경 후 폐기, 공유 첨부 cache 한도·재요청 허용 2개 통과.
- `task rust:test -- source_point_comment -- --nocapture`: 원본 지문과 알 수 없는 필드 보존, null/다른 namespace 거부 1개 통과.
- `task rust:test -- remote_asset_tests -- --nocapture`: 별도 로컬 HTTP 두 endpoint의 실제 redirect, 자격증명/cookie 미전송, 비 HTTP 주소·큰 Content-Length 거부, 첨부 종류 구분 1개 통과.
- `task rust:test:package -- -p wa-canvas -p wa-render --lib`: 실행 당시 canvas 54개와 renderer 11개 통과. 별도 실제 Chromium 글자 비교 1개는 일반 명령에서 ignore이며 [별도 근거](evidence/2026-10-22-rust-text-wrap.json)를 따른다. 이미지 해독 개별·누적 한도와 다음 입력 예산 초기화도 포함한다.
- `task verify:rust-render`: [새 소스·바이너리와 출력 근거](evidence/2026-10-22-rust-render.json). CSS·Tailwind HTML을 별도 Chromium에서 렌더링해 실제 DOM의 좌표·폰트·clip·색·외부 요청 0을 검사했다. 두 HTML screenshot은 byte가 같고 한글·영문을 시각 확인했다. `pdfinfo` 2페이지와 `pdftoppm`으로 변환한 발표 화면도 확인했다.

최초 HTML 화면에서는 글자와 배경이 같은 색인 오류가 관찰됐다. 해당 실패는 `.analysis/task-runs/rust-render-20261021T231659Z-e14eb3/visual-review.json`에 보존했고, 암묵적인 text 배경을 제거한 뒤 새 출력으로 확인했다. DOM 문자열·크기 검사만으로 시각 결과가 맞다고 결론 내리지 않는다. 최종 원시 출력은 `.analysis/task-runs/rust-render-20261021T232038Z-7023fd/`에 있다.
