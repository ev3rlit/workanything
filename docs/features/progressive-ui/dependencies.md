# Progressive UI 의존성 선택·고정

확인일: 2026-10-24. [sources.md](sources.md)의 0.21.2/0.21.1은 기획 당시 조회 기록이다. 이번 구현은 공식 npm registry에서 다시 조회한 **0.21.3 실제 배포물**을 설치하고 [웹 manifest](../../../apps/web/package.json)와 [npm lock](../../../package-lock.json)에 고정했다. 이 문서는 의존성·renderer 경계를 설명하며 전체 제품의 협업·배포 완료 증거가 아니다.

## 선택한 배포물

| 패키지 | 정확한 설치 버전 | 배포물의 라이선스·peer | 선택 이유 |
| --- | --- | --- | --- |
| `@json-render/core` | 0.21.3 | Apache-2.0, Zod `^4.0.0` | SpecStream compiler와 검토한 JSON 패치 기반 재사용 |
| `@json-render/react` | 0.21.3 | Apache-2.0, React `^19.2.3`, core 0.21.3 | 실제 React renderer와 가상 입력 상태 store |
| `@json-render/shadcn` | 0.21.3 | Apache-2.0, React/React DOM 19·Tailwind 4·Zod 4 | upstream 관리 컴포넌트 사용, 임의 모듈 실행 없이 제품 registry 연결 |
| `tailwindcss` | 4.3.3 | MIT | adapter의 실제 스타일 생성 |
| `@tailwindcss/vite` | 4.3.3 | MIT, Vite `^5.2.0 \|\| ^6 \|\| ^7 \|\| ^8` | 기존 Vite 6.4.4 빌드에 연결 |
| `zod` | 4.6.7 | MIT | core·adapter의 peer 충족 |
| `esbuild` | 0.25.12 | MIT, Node 18 이상 | 기존 Vite 전이 의존성과 같은 버전을 직접 고정해 신뢰한 iframe IIFE·고지를 빌드 |

기존 React/React DOM 19.3.1과 Vite 6.4.4는 유지했다. `task deps:web:add -- ...@정확한버전`을 사용했고 npm은 103개 패키지 추가·437개 audit·0 vulnerability를 보고했다. 이 audit 메시지는 보안 감사나 Electron 실행의 대체 증거가 아니다. 정확한 설치·해시·전이 의존성은 lock이 정본이다.

공식 근거: [core 배포 metadata](https://registry.npmjs.org/@json-render%2fcore/0.21.3), [React 배포 metadata](https://registry.npmjs.org/@json-render%2freact/0.21.3), [shadcn 배포 metadata](https://registry.npmjs.org/@json-render%2fshadcn/0.21.3), [공식 adapter API](https://json-render.dev/docs/api/shadcn), [공식 스트림 API](https://json-render.dev/docs/streaming). 설치 manifest·실제 compiler/type 선언·React 실행을 따로 확인했다.

## 카탈로그·renderer 경계

제품 카탈로그는 `wa.shadcn.mockup@1.0.0`이다. Stack·Grid·Heading·Text·Card·Separator·Button·Input·Textarea·Select·Checkbox·Badge·Table·Tabs·Dialog·Skeleton의 16종만 registry에 등록한다. upstream 전체 카탈로그를 모델에 개방하지 않는다. 모델에는 primitive props·ID·자식 순서·허용된 시연 동작만 허용한다. 임의 HTML·CSS·JavaScript·동적 표현식·모듈·실제 요청·기기 실행은 이 카탈로그에 없다.

제품 숫자 gap/padding·Heading level·Button variant를 adapter 표현으로 변환하는 얇은 wrapper를 사용한다. upstream 0.21.3의 Select는 `string[]`, Table은 `string[]` 열과 `string[][]` 행을 받는다. Button adapter는 기본/secondary/danger만 직접 구별하므로 outline/ghost는 제품 wrapper 스타일로 표현하고 destructive를 danger로 연결한다.

입력 binding은 신뢰한 renderer 변환에서 `$bindState`를 만들고 json-render가 resolve한 값을 upstream 컴포넌트로 넘긴다. 이 버전의 `useBoundProp`는 binding path를 setter에 사용하며 값은 이미 resolve된 prop에서 받는다. 모델이 `$bindState`를 직접 제출할 수 있다는 뜻은 아니다. 실제 한글 입력 직후·모달·화면 이동·뒤로 가기에서 값이 유지되는지 별도로 검사했다.

`progressive-frame.tsx`는 esbuild의 production-mode IIFE로 묶고, Tailwind는 `source(none)` 뒤 adapter와 신뢰한 frame 소스만 스캔한다. 완성 CSS는 `?inline` 문자열로 opaque iframe에만 넣어 편집기 reset·테마와 분리한다. iframe은 `sandbox="allow-scripts"`이며 same-origin·preload·개인 저장·인증을 받지 않는다. CSP는 네트워크·중첩 frame·form·object를 차단하고 nonce가 있는 제품 번들만 실행한다. 메시지는 source/origin/nonce/runId/screenId와 허용 이벤트를 확인한다. 패치마다 iframe 문서를 다시 만들지 않고 React Spec만 전달한다.

재생 HTML도 동일한 고정 IIFE·CSS·검증된 화면/흐름·전체 고지를 포함한다. 외부 CDN·계정·서버 없이 동작한다. standalone에서 root Dialog가 modal을 소유하며, 다른 화면 overlay에는 별도 native dialog를 사용한다. 중첩된 native dialog 바깥으로 Radix portal이 이동해 클릭이 막히는 초기 결함을 실제 hit-test로 재현하고 수정했다. 제품 iframe의 portal은 해당 iframe document 안에 한정된다.

## 비용·고지와 재생성

첫 production build는 성공했고 ProgressivePanel chunk는 약 **1,291.63 kB / gzip 335.12 kB**였다. 이는 전체 제품이나 최종 release 크기가 아니라 전체 고지 삽입 전 한 빌드의 관찰값이다. 고정 iframe IIFE는 약 1.08 MB이며, 원문 고지 139,337 bytes도 각 독립 frame/portable HTML에 포함한다. 현재 adapter는 하나의 모듈에 여러 컴포넌트를 export하므로 선택 registry만으로 전이 Radix·Embla·Vaul 코드가 모두 제거되지는 않는다. 초기 동작·버전 재현을 우선했고, 다수 활성 iframe의 메모리·번들 최적화는 별도 측정 대상으로 남긴다.

[dependencies-lock.json](dependencies-lock.json)은 iframe 빌드가 읽은 실제 설치 패키지 88개의 버전·npm integrity·LICENSE/NOTICE SHA-256과 runtime snapshot을 기록한다. tree-shaking 전 빌드 입력의 상위 집합이므로 모두가 최종 실행된다는 뜻은 아니다. [third-party-notices.txt](third-party-notices.txt)의 원문을 iframe·재생 HTML의 숨김 pre에 넣고 esbuild legal comments도 보존한다.

다음 명령은 새 의존성 설치나 네트워크 없이, 현재 설치·lock·보존 원문으로 고지를 재생성한다.

```sh
task libraries:progressive:licenses
```

Embla 세 패키지 8.6.0과 react-remove-scroll-bar 2.3.8의 npm tarball에는 LICENSE 파일이 없었다. Embla는 배포 gitHead `0fe65834136f1aa35e4c1a4a477e5ccb4bb5ee54`의 공식 MIT 원문을 [보존](upstream-licenses/embla-carousel-LICENSE)했다. react-remove-scroll-bar의 npm gitHead는 공개 조회에서 404였으므로, 공식 upstream의 별도 고정 commit `8ca9ba5ea52de03308fe8ced94f7b159a44d28ff`의 [MIT 원문](upstream-licenses/react-remove-scroll-bar-LICENSE)을 사용했다. 후자는 설치 tarball에서 나온 파일이나 해당 gitHead 일치 증거로 표시하지 않는다. 출처와 이 한계는 dependencies-lock에도 기록한다.

React 프로젝트 소스 내보내기·임의 React의 양방향 시각 편집·상세 animation·Windows 실기는 이번 renderer 구현 결과에 포함하지 않는다.
