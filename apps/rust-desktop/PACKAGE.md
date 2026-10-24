# WorkAnything Rust 로컬 빌드

기존 React/Electron 앱과 별도로 실행하는 egui 데스크톱입니다. 이 패키지는 로컬 검증용이며 배포용 공증은 아직 적용하지 않았습니다.

## 접속

운영 중인 자체 협업 서버가 있으면 앱의 **협업 서버**에 그 HTTPS 주소를 입력하고 로그인합니다. 이 앱을 여는 것만으로 개인 명령이나 DB 연결이 실행되지는 않습니다.

새 로컬 서버를 실행하려면 패키지의 `wa-server`를 별도 터미널에서 시작합니다. macOS 실행파일은 `WorkAnything Rust.app/Contents/MacOS/`, Linux 실행파일은 `bin/`에 있습니다.

```sh
./wa-server --bind 127.0.0.1:4780 --data-dir /absolute/private/server-data
```

관리자 계정 생성·TLS·원격 공개·백업·복원은 소스 배포본의 `deploy/README.md` 절차를 사용합니다. 서버 데이터 폴더를 기존 앱의 데이터로 임의 교체하지 마세요.

앱 실행 시 `--server https://your-server.example --profile /absolute/private/client-profile`을 지정할 수 있습니다. 두 참여자 또는 두 인스턴스는 서로 다른 프로필을 사용합니다. 문서 사본·개인 설정·복구 기록은 프로필에 저장하고 로그인 토큰·DB 암호는 앱 종료 후 저장하지 않습니다.

## 개인 기기 실행

로그인 후 캔버스를 열고 **내 기기 연결**에서 작업 폴더를 지정해 실행 서비스를 켭니다. 터미널·파일·Git·코드·브라우저는 이 컴퓨터에서 동작합니다. MySQL/PostgreSQL 연결에는 작업 폴더가 필요 없습니다. DB 탭에서 엔진·주소·계정·TLS를 지정하고 연결·탐색·행 조회·읽기 전용 SQL을 사용합니다.

viewer도 자신의 기기를 사용할 수 있습니다. 문서 수정과 결과 게시에는 별도 문서 편집 권한이 필요하며 다른 사람의 live 세션은 소유자의 명시적 공유가 필요합니다. 사용자·서버·프로젝트가 바뀌거나 연결을 해제하면 이전 기기 세션을 정리합니다.

앱과 함께 제공된 `wa-server`, `wa`, `wa-script-worker`, `wa-material-worker`를 같은 실행파일 폴더에 유지하세요. 일반 사용에는 React/Electron/Node가 필요하지 않습니다. 콘텐츠용 WebView는 macOS의 WebKit, Linux에서는 GTK3·WebKitGTK 4.1과 X11을 사용합니다. 선택 Chromium 세션·외부 언어 실행·모델은 사용자가 별도로 설치·연결하는 도구입니다.

`Contents/Resources` 또는 `share`의 라이선스·원본 고지를 함께 보존하세요. 실제 지원·검증 범위와 Windows 후속 검증은 소스 배포본 `docs/design/rust-transition.md`에 기록합니다.

PDF·영상·오디오는 오브젝트를 선택한 뒤 **콘텐츠 보기 열기**에서 페이지·시간을 이동하고 위치 의견을 남깁니다. PDF 페이지용 PDF.js 엔진은 바이너리에 포함되며 별도 npm/Node 실행이 필요 없습니다. 영상·음성 코덱 지원은 OS WebView의 코덱 구성에 따르고 미지원 형식은 오류로 표시합니다.
