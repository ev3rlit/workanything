# Built-in design skills — 가이드·스타일·사용자 스킬

대상: Pen 1.2.18에 포함된 문서와 host/renderer/MCP 코드. [공통 분석 기준](README.md)에 따른 정적 분석이다. 번들 스킬을 이 작업의 지침으로 실행하거나 원격 스킬을 설치하지 않았다.

## 핵심 구현

“디자인 스킬”에는 서로 다른 세 경로가 있다.

| 경로 | 실제 구현 |
| --- | --- |
| 번들 `pen-dev` 가이드 | Markdown·schema·execute 설명을 `read_skill`로 읽기 |
| 스타일 archetype | `get_style`이 폰트·색·이미지 참조 값을 텍스트로 생성 |
| 외부·custom 스킬 | `SkillsManager`가 설치 폴더와 사용자가 등록한 `SKILL.md`를 목록화 |

즉 디자인 품질을 보장하는 렌더링 알고리즘 하나가 아니라, 에이전트가 읽는 지침·매개변수화된 참조·스킬 선택 UI의 조합이다. 실제 결과의 디자인 품질은 이번 정적 분석으로 측정할 수 없다.

## 번들 가이드와 read_skill

번들 위치는 `Pen.app/Contents/Resources/app.asar.unpacked/out/skills/pen-dev/`다. `SKILL.md:11–27`은 schema, execute, generate, components, shader, whiteboard, code, design system, landing page, mobile app, slides, table, Tailwind, web app 가이드로 연결한다.

MCP 계약 `node_modules/@ha/mcp/dist/schemas-C0urehXZ.mjs:166–183`은 `read_skill()`에 path가 없으면 SKILL.md, path가 있으면 참조 파일을 읽는다고 설명한다. Renderer `out/editor/assets/index.js` byte **4713567** 부근은 `read-skill` 요청을 `$bn`으로 전달하고 성공/오류 응답을 만든다.

Host의 `out/desktop-resource-device.js:1240–1247`은 번들 skill root와 상대 경로를 resolve하고 UTF-8 텍스트를 읽는다. 경로 prefix 검사 코드가 있다는 관찰이며, 모든 경로 공격을 막는다는 보안 검증은 아니다.

같은 파일 `1248–1268`의 `getSkills(names, includeInternal)`은 내부 문서 포함 여부에 따라 `SKILL.md`, `execute.md`, `pen-schema.md`를 텍스트 첨부로 만들고 선택된 외부 스킬 내용을 합친다. 외부 선택 목록과 내부 가이드 포함 여부는 구분돼 있다.

## get_style의 매개변수 처리

MCP schema `schemas-C0urehXZ.mjs:140–164`에 name과 params가 정의돼 있다. 계약은 스타일을 참조 값으로 제공하며 변수를 저장하지 않는다고 명시한다.

Renderer byte **4699044**의 `Bbn`은 다음처럼 동작한다.

1. name이 없으면 `one` registry의 사용 가능한 스타일 목록을 만든다.
2. name을 registry에서 찾지 못하면 유효한 이름 목록과 함께 오류를 낸다.
3. 스타일에 parameters가 있고 params가 없으면 `jbn(Mbn(...))`으로 필수 인자 선택지를 반환한다.
4. params가 있거나 필수 인자가 없는 스타일이면 `Nbn`을 통해 해당 스타일 안내를 생성한다.

`jbn`은 폰트에서 오는 매개변수와 다른 매개변수를 나누어 선택지를 출력한다. 결과는 design-token 변경 transaction이 아니라 가이드 텍스트다. 실제 변수 생성·노드 삽입은 후속 `execute` 등의 변경 요청이 담당한다.

Renderer byte **4713567** 부근 `get-style` handler는 요청을 기록하고 `style-requested` event를 내보낸 뒤 `Bbn` 결과를 응답한다. 이 경로를 실제 MCP client로 호출하지 않았다.

## SkillsManager의 설치·발견·캐시

`out/skills-manager.js`에서 관찰한 경로는 다음과 같다.

| 코드 위치 | 동작 |
| --- | --- |
| 50–56 | 설정 폴더의 skills·staging·old·manifest 경로, 원격 latest URL |
| 61–94 | dev에서는 refresh 생략; manifest fetch, 최소 앱 버전과 설치 버전 비교 |
| 95–106 | 목록 metadata 조회와 이름으로 스킬 찾기 |
| 107–127 | custom 경로 등록/해제, SKILL.md 존재 검사, 캐시 무효화 |
| 128–160 | dev 재읽기와 production Promise 캐시, built-in/custom 병합 |
| 161–183 | ZIP download → staging 추출 → 폴더 rename 교체 → 임시 폴더 정리 |
| 201–218, 230–248 | root 선택·UTF-8 문서 읽기·YAML frontmatter의 description·author 추출 |

Built-in 목록의 production root는 설정 폴더의 설치된 skills다. 번들 내부 `pen-dev` 문서 읽기와 원격 skills bundle 설치가 같은 저장 위치라고 설명하면 잘못이다. 원격 설치가 없을 때 모든 디자인 가이드를 사용할 수 없다는 결론도 내리지 않는다.

다만 `readAllSkills`는 설치 root가 없으면 custom 경로를 읽기 전에 빈 배열을 반환한다(141–144행). Custom 경로 등록만으로 목록에 반드시 노출된다고 단정할 수 없으며, 설치 root가 없는 환경은 별도 확인 대상이다.

최소 버전을 읽을 수 없으면 설치하지 않는 비교 경로가 있다. Offline fetch 실패를 처리하는 코드도 있다. ZIP 교체의 모든 crash 상황·무결성·서명·복구를 검증한 것은 아니므로 “안전한 원자적 업데이트”라고 포괄적으로 평가하지 않는다.

## UI와 등록 흐름

Renderer byte **8463189**의 composer는 스킬 입력 문맥에서 `skills-list` IPC를 보내 목록을 갱신한다. `out/app.js:521–540`은 목록 조회와 파일/폴더 선택 대화상자 → `addSkill`을 연결한다. `skills-remove`는 등록을 해제하며 폴더·SKILL.md를 삭제하지 않는다고 대화상자에 표시한다.

이 UI 등록은 스킬을 모든 외부 에이전트의 전역 설정에 자동 설치한다는 의미가 아니다. 에이전트별 첨부와 파일 접근은 추가 경계를 가진다. 예를 들어 `node_modules/@ha/agent/src/claude/index.ts:149,834–839`에는 Claude SDK skill 설정과 skill root 판정이 따로 있다.

## 문서와 실제 구현을 구분할 지점

- 번들 가이드는 권장 순서·스타일·검토 항목을 담으며 코드가 강제하는 schema validation과 다르다.
- `get_style`은 변수·컴포넌트 저장이 아니다. [Variables](variables.md)와 [Components](components.md)의 변경 경로가 따로 있다.
- 가이드의 multiplayer 설명은 두 사용자의 동시 변경·수렴·권한·재접속이 검증됐다는 근거가 아니다.
- 번들 가이드의 버전 차이나 cross-file component 설명은 [UI libraries](ui-libraries.md)에서 실제 코드와 대조한다.

## 미실행 검증 시나리오

1. `read_skill`의 기본·참조·없는 경로를 호출하고 실제 반환 문서를 비교한다.
2. `get_style`의 목록·필수 매개변수·잘못된 name·완성된 params를 비교한다.
3. Custom 스킬을 등록·해제하고 파일 보존, 목록 갱신, 실제 프롬프트 첨부를 확인한다. 설치 root가 없는 환경도 포함한다.
4. 네트워크 없이 번들 가이드와 기존 설치 스킬을 읽고 refresh 실패를 확인한다.
5. 원격 bundle 버전·최소 앱 버전·손상 ZIP·교체 중 종료의 복구를 확인한다.

## WorkAnything에 적용할 설계 제안

문서 구조·공동 편집·검증 계약을 설명하는 로컬 스킬을 GUI·CLI·agent가 함께 사용하도록 할 수 있다. 가이드는 자체 배포에 포함하고 원격 catalog와 모델 호출은 선택 기능으로 둬야 한다. 스킬 텍스트가 권한·transaction 검증을 대신하지 않으며, 여러 사용자의 변경을 보존하는 규칙은 공통 코어와 서버가 적용해야 한다.
