# 캔버스 IDE 예제의 고정 의존성

확인일: 2026-10-24. 범위: 공식 배포본 확인·정적 번들 생성·파일 무결성 기록. 이 문서는 실제 게임 실행·IDE 협업·셀프호스팅 통과 기록이 아니다.

| 패키지 | 선택한 버전·라이선스 | 사용하는 범위 |
| --- | --- | --- |
| [Three.js](https://github.com/mrdoob/three.js/releases/tag/r186) | npm `three@0.186.1`, MIT | 대표 시연의 브라우저 WebGLRenderer·기본 장면·도형·재질·조명. 제품 공통 코어에는 포함하지 않는다. |
| [Papa Parse](https://www.papaparse.com/docs) | 저장소 lock의 `papaparse@5.7.0`, MIT | 두 예제의 CSV 구문 처리. 게임 데이터 의미와 상품 계산은 각 예제 소스가 맡는다. |
| [esbuild](https://esbuild.github.io/api/) | 저장소에 설치된 `0.25.12`, MIT | 사전 번들 생성에만 사용. 예제 실행 때 Node·esbuild·CDN 접속은 필요하지 않다. |

현재 버전 확인은 공식 npm 메타데이터와 [Three.js 공식 r186 릴리즈](https://github.com/mrdoob/three.js/releases/tag/r186)를 사용했다. 설치 후보를 일괄 추가하지 않았으며 루트 package.json·package-lock.json을 이 예제 때문에 변경하지 않았다.

## 공급과 해시

정확한 npm tarball URL·SRI·SHA-256, upstream 입력 파일과 생성 번들의 바이트 수·SHA-256은 [dependencies-lock.json](dependencies-lock.json)에 있다. 원본 [Three.js LICENSE](dependencies/three-LICENSE.txt)·[package.json](dependencies/three-package.json), [Papa Parse LICENSE](dependencies/papaparse-LICENSE.txt)·[package.json](dependencies/papaparse-package.json)을 보존했다. upstream package.json의 scripts는 보존 자료이며 실행하지 않았다.

Three.js는 npm tarball을 `npm pack three@0.186.1 --ignore-scripts`로 임시 폴더에 받은 뒤 SRI를 재계산해 대조했다. 필요한 `build/three.module.js`·`build/three.core.js`와 LICENSE·package.json만 추출했다. 소스를 WorkAnything 코어로 복사하지 않고 MIT 재배포 조건에 따라 예제의 vendor 자산으로 제공한다. Three.js의 다른 예제·모델·폰트·브랜드 자산은 가져오지 않았다.

esbuild의 `bundle: true`, `format: "esm"`, `platform: "browser"`, `target: "es2022"`, `minify: true`, `treeShaking: true`, `legalComments: "eof"`, `charset: "utf8"`로 번들을 만들었다. Three.js의 필요한 공개 export 목록은 lock에 고정했다. Papa Parse는 package.json의 browser 진입점 `papaparse.min.js`를 사용한다. Node용 `papaparse.js`의 선택적 `stream` 의존성을 브라우저에 흉내 내는 shim은 추가하지 않았다.

| 생성 파일 | 크기 | 제공 방식 |
| --- | ---: | --- |
| `vendor/three.js` | 540,881 bytes | 필요한 공개 export만 담은 ESM 번들 |
| `vendor/papaparse.js` | 19,019 bytes | 브라우저 배포본을 ESM으로 감싼 번들 |

모두 IDE의 텍스트 파일당 1,000,000바이트 제한 안에 있다. 실행 중 패키지를 설치하거나 외부 CDN을 요청하지 않는다. 이 사실은 별도 설치·백업/복구의 실제 인수 검사를 대신하지 않는다.

## 예제 파일과 원본 식별

정적 원본은 `apps/web/public/ide-examples/`에 있다. `index.json`에는 예제별 파일 경로·MIME·크기·SHA-256을 기록했다. [로더](../../../apps/web/src/canvasIdeExamples.ts)는 사용자가 예제 가져오기를 요청한 때만 이 목록을 읽고 모든 파일의 크기·SHA-256·UTF-8을 확인한다. 가져오기는 코드 실행이나 의존성 설치가 아니다.

가져온 프로젝트에도 다음 파일을 넣는다.

- `package.json`·`package-lock.json`: 정확한 패키지 버전과 npm 공급 식별. vendor 파일만으로 실행 가능하므로 설치가 선행 조건은 아니다.
- `dependencies.lock.json`: 입력·번들·원본 LICENSE/package.json 해시와 변환 조건.
- `source.lock.json`: 템플릿을 만들 당시 소스·자산·의존성 파일의 SHA-256. 이후 사용자가 편집한 내용의 최신성은 호스트 실행 snapshot이 판단한다.
- `workanything.project.json`: 예제의 두 HTML entry와 web-static profile 설명. 제품 코어의 장치 권한이나 실행 서비스를 자동 승인하는 파일은 아니다.

Three.js 예제의 게임·별도 HUD entry는 같은 CSV·CSS·자산을 사용한다. 일반 웹은 `index.html`과 중첩 `pages/catalog.html`에서 같은 상품 CSV·CSS·모듈·자산을 읽는다. 두 예제 모두 외부 이미지·웹폰트·유료 서비스를 쓰지 않는다. `route-mark.svg`와 `still-life.svg`는 이 예제를 위해 직접 작성한 단순 도형이다.

브라우저 입력·WebGL·캡처·최신 snapshot·중지/재시작·복원·실제 두 사용자 결과는 별도 실행 근거에 기록한다. 여기서는 공급 식별과 정적 파일 구성을 확인했다.
