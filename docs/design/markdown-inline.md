# 문서 오브젝트의 즉시 Markdown 편집

**2026-11-15 미니멀 편집 후속:** 상시 서식 줄을 제거했다. 평소에는 본문만 표시하고, 빈 줄에서 `/`를 입력하면 제목 1~3·글머리/번호/체크 목록·인용·코드 블록·구분선·표·이미지·링크·강조·원문 보기를 검색한다. 한글/영문 검색과 방향키·Enter·포인터 선택을 지원한다. Escape는 열린 메뉴를 먼저 닫고 다음 Escape가 캔버스 편집을 종료한다. URL·경로·코드 안의 슬래시는 그대로 입력한다.

텍스트를 선택했을 때만 굵게·기울임·인라인 코드·링크·Raw 전환을 선택 근처에 띄운다. Raw에서는 편집 중 돌아가기 버튼을 제공하고, 연결 Markdown의 원본 저장 도구도 편집 중 유지한다. 빈 문서의 `/ 로 추가` 안내는 본문에 초점이 있을 때만 보인다. 이 변경은 아래 2026-11-01의 상시 도구 줄 설명을 대체한다. 기존 Markdown 문법 입력과 단축키·Y.Text/파일 저장 정본은 유지하며, 슬래시 삽입은 트리거 교체와 본문 삽입을 한 트랜잭션으로 적용한다. CodeMirror의 기존 autocomplete·tooltip·history 기능을 재사용하고 새 편집기나 의존성을 추가하지 않았다. [후속 화면·검증 범위](../screenshots/markdown-minimal-2026-11-15/README.md)를 따른다.

**2026-11-01 구문 강조:** 코드 오브젝트·연결 파일·IDE와 공통으로 [CodeMirror 언어 목록](https://github.com/codemirror/language-data)의 `@codemirror/language-data` 6.5.2(MIT)를 사용한다. 파서는 필요한 언어만 로컬 번들에서 지연 로딩한다. Markdown은 코드 펜스의 언어명/별칭(예: `python`, `py`, `ts`, `csharp`)을 사용하며 위지윅에서는 코드 영역만 색칠하고 Raw에서는 Markdown 문법도 강조한다. 파일은 확장자를 사용하고 알 수 없는 언어/일반 텍스트에는 임의 언어를 추측하지 않는다. 새 문서·색상 토큰·정규식 파서를 만들지 않으며 기존 LF/CRLF 위치 보존 처리를 유지한다. [공식 언어 지원 API](https://codemirror.net/docs/ref/#language.LanguageDescription)와 [Markdown의 codeLanguages](https://codemirror.net/docs/ref/#lang-markdown.markdown)를 따른다.

**2026-11-01 후속:** 서식 도구 오른쪽의 Raw/위지윅 전환을 추가했다. 아래의 초기 모드 버튼 생략 방향을 이 결정으로 대체한다. 내부 문서와 [로컬 연결 Markdown](../features/project-folders/README.md)은 같은 편집기·서식 도구·기본 크기를 사용하며, 정본 저장만 기존 Y.Text 또는 실제 파일로 구분한다. 모드 전환은 표시 확장만 교체하고 본문·커서·undo를 유지한다. 연결 파일은 같은 도구 줄에 원본 위치 아이콘과 저장 버튼을 표시하고 별도 Markdown 편집기를 두지 않는다.

기준일: 2026-10-24. React/Electron의 `markdown` 오브젝트에 대한 후속 변경이다. 기존 Rust 문서 편집기와 검증 기록은 유지한다.

## 동작과 선택

문서 본문을 한 번 클릭해 바로 작성한다. 제목·강조·목록을 같은 입력 화면에서 서식으로 표시하고, 상단의 제목·굵게·기울임·목록·인용·코드·링크 버튼은 선택 범위에 Markdown 문법을 적용한다. 새 문서는 640×460으로 생성하며 기존 오브젝트 크기는 변경하지 않는다.

`# 제목`, `**굵게**`, `*기울임*`, `- 목록`, `- [ ] 할 일`, `> 인용`을 입력하면 즉시 서식으로 표시한다. `⌘/Ctrl+B`, `⌘/Ctrl+I`와 상단 버튼으로 선택 범위를 꾸밀 수 있고, 체크박스를 눌러 완료 여부를 바꾼다. 코드 fence·취소선·GFM 표·첨부 이미지도 같은 문서 안에서 표시한다.

링크의 표시 문구를 클릭하거나 이미지·표에 진입하면 해당 부분의 원문을 편집한다. 편집 중 링크 열기는 `⌘/Ctrl+클릭`이며 읽기 전용에서는 일반 클릭으로 연다. 표의 셀을 독립적인 rich-text 데이터로 저장하거나 원문에 없는 Markdown을 자동 재작성하지 않는다. 원시 HTML은 실행하지 않으며 지원하지 않는 문법도 삭제하지 않는다. 외부 링크·이미지의 URL 허용 범위는 HTTP(S)와 기존 인증 첨부 경계를 따른다.

저장 정본은 기존 `objects[id].text`의 Markdown `Y.Text`다. CodeMirror의 공식 Markdown parser와 decoration을 사용해 표시만 바꾸며 HTML이나 별도의 rich-text JSON을 정본으로 추가하지 않는다. 버튼도 CodeMirror의 부분 변경을 통해 같은 y-codemirror binding·세션 undoManager·개인 저장·팀 동기화를 사용한다. 원문 전체의 재직렬화나 새 Y.Text 교체를 하지 않는다. 기존 native composition 보류·종료 처리를 그대로 사용한다.

CodeMirror의 줄 구분자를 LF로 명시해 가져온 CRLF의 CR 문자도 유지한다. 따라서 CM의 UTF-16 위치와 원본 Y.Text 위치가 같으며, 한글·이모지 뒤의 부분 입력과 undo가 다른 위치를 바꾸지 않는다. 브라우저 표시를 위한 `blob:` 이미지 URL은 위젯 수명에만 속하며 저장 원문에 넣지 않는다.

공식 Lezer Markdown parser의 `ranges`로 CRLF의 CR만 파싱에서 제외하고 라이브러리 자체의 원문 위치 복원을 사용한다. 이것은 저장 문자열의 줄바꿈 정규화가 아니며, CRLF 표의 표시를 위해 자체 Markdown parser나 Tree 좌표 매핑을 추가하지 않는다. 기존 micromark의 문자열 디코딩·참조 ID 정규화 유틸리티도 재사용해 이스케이프·엔티티·참조 링크/이미지의 기존 표현을 보존한다.

기반은 고정된 `@codemirror/lang-markdown 6.5.0`, 기존 전이 의존성에서 직접 선언한 `@codemirror/language 6.13.1`이다. 공식 [decoration API 예제](https://codemirror.net/examples/decoration/)와 [Markdown 소스](https://github.com/codemirror/lang-markdown)를 확인했다. 설치된 배포의 MIT 고지는 [배포 고지](../../deploy/notices/README.md)에 보존했다. 직접 Markdown parser를 작성하지 않는다.

소스 비교 범위는 FigCraft `594dc8c6cf50a03b6d88abce877794f286f759b9`의 `crates/engine/src/textedit.rs`, Desigma `db4a3cdcac0a2445d2d5ee06c79ef5451c2405ab`의 `crates/desigma-app/src/{richtext.rs,canvas/textsession.rs}`, OpenPencil `d155cd08c09cdb79f4c0a2c733dc5f9376765abd`의 `crates/op-editor-ui/src/widgets/design_md_panel.rs`다. 목록 단축 입력과 범위별 서식은 참고했지만 각 프로젝트의 문자열/스타일·로컬 undo 모델을 복사하지 않았다. 이 비교는 정적 소스 검토이며 레퍼런스 앱 실행 검증이 아니다.

## 검증

최종 실행은 2026-10-24의 [검증 manifest와 화면](../screenshots/markdown-inline-2026-10-24/README.md)에 보관했다. 기존 오브젝트 평가나 Rust Markdown 검증 결과를 이번 편집기의 통과 근거로 사용하지 않았다. 웹과 macOS arm64 Electron이 같은 웹 빌드 `307846e6dbf24721612480647a83e2618edb62e858a9994b46bb66a2c54e1f9a`를 사용한다.

| 검사 | 결과와 범위 |
| --- | --- |
| 정적·단위 | 타입 검사, 26파일 190개 단위 테스트, 생산 웹 빌드 통과. 기존 Vite 큰 chunk·혼합 import 경고는 남아 있다. |
| 웹 개인 작업 | 11단계 통과. 실제 키/포인터 입력, 9종 서식 버튼과 undo, 체크박스 직전 입력 보존, 이미지 표시, 참조 링크·엔티티·이스케이프·구분선, CRLF 표, 한글·이모지 부분 입력, 개인 첨부, 프로필 재열기, 390px 창·320px 문서, 읽기 전용을 확인했다. |
| 두 사용자 | 5단계 통과. 별도 계정·브라우저의 동시 변경과 원문/표시 수렴, 작성자 undo의 상대 변경 보존, 재접속, viewer 권한, 기존 Markdown 표현의 공동 저장을 확인했다. |
| Electron | 새 macOS arm64 패키지에서 개인 11단계 통과. 페이지 오류 0건. 팀 협업은 위 웹 실행과 구분하며 native에서 반복했다고 주장하지 않는다. |
| 화면 검토 | 제목·강조·목록·체크박스·인용·링크·이미지·표의 실제 화면을 확인했다. Impeccable의 새 toolbar/CSS/표시 모듈 대상 detector 결과는 빈 목록이다. |

개발 중 숨긴 표식의 한쪽만 삭제되던 문제, inline 시작/끝 Enter, 링크 클릭 시점, 체크박스와 직전 입력의 undo 혼합을 재현해 수정했다. CRLF 표가 원문 pipe로 남던 [실패 원본](../screenshots/markdown-inline-2026-10-24/crlf-table-red.json)도 보존하며 최종 실행에서는 실제 표 머리글 `A/B`와 셀 `1/2`를 검사했다. Electron 테스트의 가상 HTTPS route 이미지 실패는 소유한 실제 localhost HTTP fixture로 바꾸어 재검증했으며 제품 보안 정책을 완화하지 않았다.

2026-10-24 사용자 요청으로 이 검증의 전용 태스크와 실행 자동화를 제거했다. 위 결과는 당시 새 프로필·전용 저장소에서 실행한 기록으로 보존하며, 현재 반복 실행 태스크를 제공한다는 뜻이 아니다.

## 실행과 평가 캔버스 열기

일반 작업은 기존 앱을 종료한 뒤 루트에서 `task desktop:run`으로 최신 완료 패키지를 실행한다. 캔버스의 `문서`를 추가하거나 기존 문서 본문을 클릭한다.

검증 원본과 분리한 평가 프로필 사본을 `.analysis/markdown-inline/review-profile-final`에 준비했다. 아래 명령은 일반 사용자 프로필 대신 그 사본을 연다. `문서`, `보존 원문 Markdown` 오브젝트를 레이어에서 선택해 입력·서식·CRLF 표를 확인할 수 있다.

```sh
WA_DESKTOP_TEST_MODE=1 WA_DESKTOP_TEST_PROFILE="$PWD/.analysis/markdown-inline/review-profile-final" task desktop:run
```

전용 평가 환경 생성·검증 태스크는 제거했다. 보존된 결과 폴더의 `personal-profile`을 별도 폴더로 복사하면 위의 `desktop:run` 방식으로 기존 평가 캔버스를 열 수 있다.

## 남은 경계

실제 OS 한글 IME, Windows 실기, Electron에서 OS 외부 브라우저 확인창을 승인하는 동작은 이번에 실행하지 않았다. 한글·이모지는 실제 editor에 `keyboard.insertText`와 키/포인터로 넣었으며 IME 조합 실기로 표현하지 않는다. 표·링크 주소·이미지 대상은 해당 원문을 드러내 수정하는 live Markdown 방식이다. 개인 문서 ID로 강제 보기 링크를 연 테스트에는 기존 팀 로그인 안내도 함께 나타나며, 일반 개인 편집 및 별도 팀 viewer 검증과 구분한다. 이번 수정은 Rust 앱·서버·CLI의 저장 계약과 실행 명령을 바꾸지 않는다.
