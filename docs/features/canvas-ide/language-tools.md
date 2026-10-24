# 관리형 JS/TS 언어 도구

확인일: 2026-10-24. 범위: **JS/TS 관리형 파일의 선택적 브라우저 언어 도구 구현·실제 worker 검사**. [IDE 명세](README.md)의 DEV-01 구현이며 TypeScript 실행 프로필·디버거·Git·전체 IDE 완료와 구분한다.

## 선정과 공급

설치된 `typescript@7.0.2`는 native CLI 패키지이며 기존 `createLanguageService` JavaScript API와 `lib.es2022.full.d.ts`를 제공하지 않았다. [Microsoft의 6.0 발표](https://devblogs.microsoft.com/typescript/announcing-typescript-6-0/)는 6.0을 JavaScript 코드 기반의 마지막 세대로 구분한다. 브라우저에서 기존 검증된 API를 사용하기 위해 [공식 6.0.3 배포](https://github.com/microsoft/TypeScript/releases/tag/v6.0.3)를 `typescript-language-service: npm:typescript@6.0.3` alias로 정확히 고정했다. 원래 native 7.0.2 패키지를 교체하거나 불안정 native API를 browser shim으로 흉내 내지 않았다.

두 패키지는 역할이 다르다. 제품의 build/lint는 `node ../../node_modules/typescript/bin/tsc -b`로 native 7.0.2를 명시한다. npm alias의 `tsc` bin 이름 충돌이 공통 Taskfile의 컴파일러 선택을 바꾸지 않도록 한 것이다. 선택적 언어 worker만 6.0.3 API를 사용하며 버전을 UI에 표시한다.

[LanguageServiceHost 공식 설명](https://github.com/microsoft/TypeScript/wiki/Using-the-Language-Service-API)에 따라 파일 접근을 메모리 host로 한정했다. `getScriptSnapshot`·`fileExists`·`readFile`은 관리형 파일과 고정 기본 선언만 읽는다. `tsconfig` 플러그인·프로젝트 package scripts·자동 typings 설치·파일 시스템·외부 CDN은 실행하거나 요청하지 않는다. 같은 역할의 자체 compiler·언어 서버는 만들지 않았다.

- API: TypeScript 6.0.3, Apache-2.0, 설치 원본 compiler 9,144,216바이트.
- 기본 선언: `lib.es2022.full.d.ts`의 고정 reference 집합 63개, 2,832,724바이트. [Vite 플러그인](../../../apps/web/ideLanguageAssets.ts)이 선택한 배포본에서 읽어 worker에 넣는다. 사용자의 프로젝트 파일 집합과 구분한다.
- 편집기: 설치된 CodeMirror 6과 `@codemirror/autocomplete@6.20.4`. [공식 async completion source API](https://codemirror.net/examples/autocompletion/)를 사용하고 기존 y-codemirror 바인딩으로 변경한다.
- [공급·파일 SHA-256 lock](language-dependencies-lock.json), [원본 package.json](dependencies/typescript-language-service-package.json), 배포 자원의 [Apache-2.0 원문](../../../apps/web/public/licenses/typescript-language-service-6.0.3-LICENSE.txt)·[제3자 고지](../../../apps/web/public/licenses/typescript-language-service-6.0.3-NOTICE.txt)를 보존한다. 동적 프로젝트 소스는 빌드 자산에 넣지 않는다.

## 구현 범위

관리형 UTF-8 `.js`·`.mjs`·`.cjs`·`.ts`·`.mts`·`.cts` 파일의 자동완성, 같은 프로젝트의 정의/참조, 구문·의미 진단, 식별자 이름 변경 검토를 제공한다. 상대 모듈과 ES2022/DOM 기본 선언을 대상으로 한다. JSX/TSX UI·React package types·npm 유형 자동 설치·프로젝트 플러그인·라이브러리 선언의 별도 편집은 이 첫 지원 범위에 포함하지 않는다. 관리형 `.ts`를 분석할 수 있다는 것이 정적 브라우저 프로필에서 TypeScript를 직접 실행할 수 있다는 뜻은 아니다.

코드 보기에서 **언어 도구 켜기**를 눌러 시작한다. 기본 캔버스·파일 열기는 compiler worker를 시작하지 않는다. 입력 또는 Ctrl+Space로 실제 TypeScript 속성/심벌 제안을 받는다. 코드 커서 위치를 focus/blur 경계에서도 보존해 도구 버튼으로 이동해도 정확한 심벌을 조회한다. 정의·참조·진단은 file ID·UTF-16 위치·조회 당시 원문을 갖고, 원문이 바뀌면 해당 결과를 적용하거나 옛 위치로 이동하지 않는다.

파일 전체를 동기적으로 캡처하고 SHA-256 revision을 계산한 뒤 같은 세대인지 다시 확인한다. Worker 응답의 request/revision과 현재 project/file/path/text를 대조한다. 새 worker로 재시작한 뒤 이전 요청을 새 worker에 자동 전달하지 않는다. compiler 응답에서 반복 원문은 제거하고 부모에 이미 있는 입력 snapshot으로 다시 연결해 진단/참조 수만큼 큰 파일이 복제되지 않게 했다.

이름 변경은 TypeScript가 계산한 범위를 먼저 보여 준다. import에서 로컬 별칭을 선택하면 로컬 별칭을, 원래 export 선언에서 선택하면 참조하는 파일을 함께 변경할 수 있다. 문자열과 주석은 자동 치환하지 않는다. 적용 직전에 모든 원문·대상·범위·겹침·파일 한도를 검사한 뒤 단일 Yjs transaction으로 적용한다. 검토 이후 다른 사용자가 수정했으면 기존 파일을 유지하고 다시 검토하도록 안내한다. 한 번의 사용자 undo로 변경 파일 전체를 되돌리며 그 사이의 peer 변경을 덮어쓰지 않는다.

## 자원과 수명

한 창에서 worker 최대 2개, 프로젝트 입력 128파일·합계 4MiB·파일당 1,000,000바이트, 대기 요청 8개, 요청 제한 8초다. 한도를 넘거나 시간이 초과하면 원문을 보존하고 도구를 종료하거나 요청을 거부한다. 8초는 애플리케이션의 타이머 정책이며 OS의 hard memory/CPU 제한은 아니다.

자동완성은 최대 300개·이름 256자, 위치 조회는 500곳, 진단은 100개·메시지 2,000자, 이름 변경은 1,000곳으로 제한한다. 생략된 위치/진단은 UI에 표시한다. worker의 source host는 읽기 전용이며 실제 수정은 기존 문서 편집·권한·undo 경계에서 수행한다.

명시 끄기, 현재 문서의 viewer/접근 회수, 비활성 캔버스, 앱 숨김, 마지막 코드 보기 닫기에서 worker를 종료한다. 같은 파일을 전환할 때는 짧은 수명 유예로 service를 재사용한다. 파일 저장·팀 동기화·private 복구 원문은 종료하지 않는다. Worker 하나의 크기는 입력과 compiler cache에 따라 달라지므로 worker 수 제한을 전체 프로세스 메모리 한도라고 표시하지 않는다.

## 새 실행 근거

- `task lint:web`: native TypeScript 7.0.2 경로의 타입 검사 통과.
- `task test:web`: 신규 실제 TypeScript engine 검사 포함 현재 전체 웹 회귀 통과. JS JSDoc·상대 JS 모듈, TS 속성 자동완성, 한글/emoji/CRLF 이후 정의·진단, cross-file rename의 단일 undo와 stale 거부, 응답 원문 중복 방지·위치 한도를 확인했다.
- `task test:web:e2e -- canvas-ide-language.e2e.ts`: 실제 Chromium·Vite·새 IndexedDB·실제 WebWorker로 자동완성 선택, 정의/참조 이동과 CodeMirror 실제 UTF-16 커서, TS2322 진단, 실제 stale worker 응답, 검토 뒤 원문 변경, 이름 변경/단일 undo, worker 2개 예산·마지막 보기 종료·서버 viewer/접근 회수를 확인했다. 서버 권한 검사에는 새 Rust 서버·두 계정을 사용했고 원문을 보존했다.

최종 개발 원본은 `.analysis/product-tests/runs/2026-10-24T14-30-52-003Z-47796-e22ce65c/ide-language/`다. **브라우저 3개 검사 통과**, `worker-result.json`, `worker-lifetime-result.json`, `authority-result.json`에 소스/lock SHA·Node/Chromium·주소·저장소·측정 조건을 기록한다. 2026-10-24 실행은 macOS ARM64·Node 22.16.0·Chromium 156.0.8078.4·1440×1000, 같은 기기 loopback, 인위적 지연 없음이다. DOM을 조작하는 실제 compiler worker이며 가짜 응답이나 별도 파일 사본으로 대체하지 않았다.

실제 두 인증 actor의 undo 보존도 후속으로 검사했다. peer 브라우저가 worker의 cross-file 이름 변경을 적용한 뒤 owner가 공통 REST 명령으로 본문에 추가하고, peer의 단일 undo가 이름 변경만 되돌리면서 owner의 후속 문자를 유지했다. 서버 재조회로 두 파일을 확인했다. 같은 검사에서 viewer·접근 회수 시 worker 종료와 원문 보존을 재확인했다. `.analysis/product-tests/runs/2026-10-24T14-50-45-411Z-54933-47f674fb/ide-language/authority-result.json`에서 **후속 1개 통과**했으며, owner는 두 번째 브라우저가 아닌 실제 다른 계정의 명령 API를 사용했다.

`task build:web`와 `task test:web:e2e -- canvas-ide-language-production.e2e.ts`도 실행했다. 완료된 production 앱 UI에서 새 개인 캔버스·관리형 TS 파일을 만들고 자동완성/진단·cross-file 이름 변경 검토/한 번의 undo·저장/재열기를 수행했다. 활성화 전 worker 0개와 최초 자원 캐시 이후 Chromium offline에서 worker 재시작·진단도 확인했다. production worker는 6,464,370바이트이며 기본 앱에서 자동으로 시작하지 않는다. [생산 화면·결과 JSON](../../screenshots/canvas-ide-language-2026-10-24/README.md)에 버전·완료 build marker·worker SHA와 조건을 보존했다.

첫 production 화면 검토에서 도구 영역이 작은 canvas 객체의 바깥을 96px 스크롤시켜 원문과 검토 내용을 자르는 결함을 발견했다. 도구를 실제 객체 높이 안에서 줄이고 내부 스크롤을 사용하도록 수정했다. 수정 후 실제 휠 입력·도구/부모 bounding box·적용 버튼의 viewport 교차를 검사했고 바깥 scroll 0·내부 scroll 203px로 원문과 변경 위치를 함께 볼 수 있었다. 최신 원본 `.analysis/product-tests/runs/2026-10-24T14-44-04-638Z-52464-c1642213/ide-language-production/`에서 **1개 통과**했다.

첫 활성화 전에 자원을 전혀 받지 않은 오프라인 사용, 실제 OS IME, Electron 언어 도구·별도 설치 검사는 이 범위에 포함하지 않는다. TypeScript 실행·디버거·Git·AI 에이전트 기능이 완성됐다는 증거로 사용하지 않는다.

언어 UI의 scoped Impeccable 기계 검사도 실행했다. 차단 항목은 없었고 기존 `canvas-ide.css`와 맞춘 11px 보조 문자·4px 제어 모서리·색조가 DESIGN.md의 단순 ramp 밖이라는 advisory를 남겼다. 전체 디자인 시스템을 이 기능 때문에 바꾸지 않았으며, 실제 production 사진과 키보드/휠·focus·clipping 결과를 함께 판단했다. 이 결과를 전체 접근성/사용자 UX 평가 완료로 확대하지 않는다.

첫 실제 CDP 표본의 분석 worker는 `Runtime.getHeapUsage`의 usedSize 49,545,400바이트·totalSize 77,168,640바이트였다. main page heap과 worker isolate를 따로 조회했고 강제 GC는 사용하지 않았다. native heap·OS RSS·GPU는 측정하지 않았으며 이 숫자를 전체 메모리나 성능 보장으로 쓰지 않는다. 표본 원본은 `.analysis/product-tests/runs/2026-10-24T14-20-57-038Z-43962-f881a39a/ide-language/worker-result.json`이다. 최종 재검사 경로와 production 여부는 상위 [검증 기록](validation.md)을 따른다.
