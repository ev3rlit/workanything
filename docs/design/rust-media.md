# Rust 미디어 보기와 위치 의견

새 앱에서 PDF·영상·오디오 오브젝트를 선택하고 **콘텐츠 보기 열기**를 누르면 인증된 첨부를 Rust가 가져와 콘텐츠 전용 Wry에 전달한다. URL 미디어도 명시적으로 열 때 참여자 기기에서 가져오며 협업 인증 헤더를 외부 서버에 보내지 않는다. 수신 중 계정·문서·원본·요청 순서가 달라지면 늦게 도착한 결과를 폐기한다.

페이지·시간 이동, 재생 제어, 위치 선택, 의견 목록과 게시 UI는 Rust `media_review.rs`에 있다. PDF는 실제 페이지 수 안에서, 영상·오디오는 실제 길이 안에서 이동하고 현재 위치 또는 선택 구간에 의견을 붙인다. 의견은 원본 URL 또는 assetId·제목·열었을 때의 문서 revision과 실제 bytes SHA256를 보존하고 같은 공통 CAS 명령을 사용한다. URI가 같아도 MIME·kind·assetId가 바뀌면 늦은 다운로드와 기존 창을 폐기한다. 다른 원본에 붙인 의견은 새 미디어의 위치로 자동 이동하지 않는다. viewer는 미디어를 볼 수 있지만 의견 게시 권한은 문서 편집 권한을 따른다. 기존 null/외래 review 값은 자동 변환하지 않고 원문을 보존한다. 이전 문서에 review 또는 comments/votes 맵이 없으면 댓글 게시가 맵을 자동 생성하지 않으며 공통 속성의 명시적인 `InitializeReview` 준비를 먼저 요구한다. 잘못된 기존 맵은 대체하지 않는다.

PDF 페이지 엔진은 기존 프로젝트가 잠근 [PDF.js 6.4.299](https://github.com/mozilla/pdf.js/releases/tag/v6.4.299)의 legacy 빌드를 재사용한다. 제품 UI·정책·협업을 이 엔진에 위임하지 않는다. React/Electron/Node 실행 없이 Rust 바이너리에 고정 엔진·CMap·폰트·코덱 자원을 포함한다. [PDF.js API](https://mozilla.github.io/pdf.js/api/draft/module-pdfjsLib.html)에 따라 사용자 PDF JavaScript·XFA·외부 네트워크를 사용하지 않는 페이지 렌더링만 연결한다. 별도 QuickJS PDF scripting 엔진은 포함하지 않는다. 암호가 필요한 PDF는 명시 오류를 표시하고 원본을 보존한다.

`crates/wa-webview/third_party/pdfjs/source-lock.json`은 npm tarball integrity와 선택한 200개 파일의 SHA-256을 고정한다. Apache-2.0과 CMap·폰트·코덱의 개별 고지는 같은 폴더에 보존한다. `task libraries:native-pdf`는 원본 파일을 복사하며 upstream 코드를 실행하지 않고, `task libraries:verify`는 잠금·고지 바이트를 확인한다. 패키지는 해당 고지를 함께 배포한다.

Wry의 미디어 IPC는 nonce에 묶인 읽기 상태와 Rust의 타입 있는 페이지·시간·재생 명령만 다룬다. 문서 변경·계정 토큰·DB·파일·프로세스 기능은 노출하지 않는다. 콘텐츠는 최대 64MiB, PDF 한 페이지는 800만 표시 픽셀, 한 변 4096px로 제한한다. 미디어 Range 요청과 suffix range를 처리하며 창을 닫으면 엔진·메모리·재생 수명을 함께 종료한다. 재열기는 1페이지·0초·정지 상태에서 시작한다. 신뢰한 미디어 어댑터에만 Wry의 autoplay 허용을 켜지만, 어댑터는 자동 재생 속성이나 호출을 사용하지 않는다. Rust의 명시적인 재생 명령에만 재생한다. 외부 웹·플러그인 콘텐츠의 autoplay 정책은 계속 차단한다.

오디오·영상은 native custom protocol의 제한된 bytes를 메모리 Blob으로 읽어 WebKit 디코더에 전달한다. 외부 스트리밍이나 별도 HTTP 서비스가 아니다. 이 방식은 Linux GStreamer가 custom protocol URI를 직접 읽을 때 발생한 FormatError를 피하며, 닫기 시 재생을 멈추고 Blob URL을 회수한다. CSP는 이 미디어 어댑터에만 `media-src 'self' blob:`을 허용한다.

현재 `wa-webview` 단위 9개는 콘텐츠 권한·미디어 범위·형식·IPC 검사를 통과했다. `task verify:rust-media`는 자체 eframe/Wry 창에서 실제 PDF 2페이지 이동, WAV·MP4 시간 이동, 종료·재열기를 검사하고 `.analysis/task-runs/rust-media-*/`에 source/binary hash와 결과를 남긴다. 이 테스트의 실행 여부와 결과는 해당 artifact를 기준으로 판단한다. 자동 엔진 상태 검증은 사람이 조작한 새 앱의 시각·IME·댓글 협업 검증을 대신하지 않는다.

[실제 댓글·첨부 API17경로](evidence/2026-10-22-rust-media-review.json)는 인증된 PDF/WAV 첨부·두 Rust DocumentSession·WS CAS·anchor bytes 지문·viewer/충돌·원문 보존을 검증했다. review 키가 없는 오브젝트를 앱과 같은 `execute(Create)`로 만들고 공식 review map이 초기화된 API/CRDT 결과를 확인한 뒤 A 댓글→B 댓글→A undo가 B와 geometry를 보존함을 검사했다. 실제 asset GET의 WAV·alias Content-Type과 viewer 다운로드, 잘못된 WAV MIME를 주장한 HTML의 download-only 유지·native 거부, 구서버를 재현한 binary MIME를 직접 입력한 실제 WAV typed opener도 통과했다. 별도 구버전 서버 프로세스를 실행한 시험은 아니다. 이 시험의 player 상태는 주입한 bounded fixture이며 실제 decoder를 통과했다는 뜻은 아니다.

서버와 새 앱은 `wa-core::media_mime`의 순수 분류기를 공유한다. PDF·WAV·MP3·MP4/M4A·QuickTime·Ogg·WebM·FLAC의 제한된 형식 서명과 MIME를 함께 보고 alias를 정규화한다. MIME와 형식이 다르면 native 보기를 거부하고 서버에서는 첨부 다운로드로 돌린다. 구버전 서버가 WAV를 `application/octet-stream`으로 보낸 경우에도 실제 bytes가 알려진 미디어일 때만 복원한다. HTML·SVG를 미디어로 자동 승격하지 않으며 기존 안전한 SVG subset 정책은 별도로 유지한다. 서명 검사는 완전한 container/codec 검증이 아니므로 최종 디코더가 지원하지 않거나 손상된 파일은 명시 오류를 표시한다.

Linux X11 child에는 Wry의 `x11` feature가 필요하다. 이를 끈 초기 소스는 실제 창 생성에서 UnsupportedWindowHandle로 실패했다. 활성화에 필요한 gdkx11/gdkx11-sys0.18.2는 MIT·MSRV1.70, x112.21.0은 MIT로 고정했다. 별도 검증 이미지에는 실제 UID/GID의 passwd 항목과 libxkbcommon-x11 런타임도 필요하다. 초기 UID·키보드 라이브러리·child 생성·디코더 실패는 `.analysis/task-runs/rust-media-linux-*/`에 보존한다.

[Linux Xvfb 실제 엔진 검증](evidence/2026-10-22-rust-media-linux.json)은 고정 image `wa-rust-media:f52668c7`에서 5.858초 동안 13개 상태를 확인했다. PDF 1→2페이지, WAV·MP4의 실제 decoded current data와 시간 이동, 재생 시 시계 증가, 정지 후 상태 재조회에서 시계 유지, PDF·영상·오디오 재열기 초기화를 모두 통과했다. WebKitGTK 2.50.6·GStreamer 1.22 및 바이너리·고정 소스 해시와 Cargo lock 대응을 결과에 기록했다. 이 결과는 별도 Linux X11 eframe/Wry 엔진 창의 검증이며 실제 음향 출력·시각적 화면 비교·사람이 조작한 전체 앱·macOS·Windows 통과를 뜻하지 않는다. macOS 실행은 잠긴 사용자 세션에서 empty log timeout으로 실패한 상태를 유지한다.
