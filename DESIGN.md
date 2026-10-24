---
name: WorkAnything
description: 팀의 콘텐츠를 중심에 둔 협업 캔버스
colors:
  primary: "#2559d6"
  surface: "#ffffff"
  canvas: "#f6f7f9"
  text: "#202631"
  muted: "#606b7b"
  line: "#e1e5eb"
  error: "#b42318"
  success: "#177245"
typography:
  body:
    fontFamily: "Inter, -apple-system, BlinkMacSystemFont, Segoe UI, Noto Sans KR, sans-serif"
    fontSize: "13px"
    fontWeight: 400
  title:
    fontSize: "18px"
    fontWeight: 650
    lineHeight: 1.4
rounded:
  control: "6px"
  toolbar: "9px"
  dialog: "12px"
spacing:
  compact: "4px"
  control: "8px"
  section: "16px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.surface}"
    rounded: "{rounded.control}"
    padding: "8px 13px"
---

# WorkAnything UI

## Overview

**Creative North Star: "같이 쓰는 작업대"**

밝은 환경의 장시간 기획·개발 작업을 기준으로 흰 패널과 옅은 회색 캔버스를 사용한다. 콘텐츠 오브젝트 자체의 색을 유지하며 현재 선택과 주요 동작만 청색으로 강조한다.

## Colors

| 토큰 | 값 | 용도 |
| --- | --- | --- |
| surface | #ffffff | 도구·패널·기본 오브젝트 |
| canvas | #f6f7f9 | 무한 캔버스 |
| text | #202631 | 본문 |
| muted | #606b7b | 보조 설명 |
| line | #e1e5eb | 패널·입력 구분 |
| accent | #2559d6 | 선택·주요 동작 |
| error | #b42318 | 실패 |
| success | #177245 | 저장 완료 |

## Typography

글꼴은 시스템 sans-serif이며 한국어는 시스템 한글 글꼴을 따른다. 기본 13px, 오브젝트 본문 14px, 대화상자 제목 17px이다. 코드·JSON·식별자·치수에는 monospace를 사용한다.

## Layout

56px 상단 문서와 협업 상태, 232px 좌측 프로젝트·캔버스·레이어, 중앙 캔버스, 272px 우측 속성 패널이다. 캔버스 도구는 중앙 상단에 놓는다. 960px 이하에서 속성 패널, 700px 이하에서 탐색 패널을 overlay로 열며 기본 상태는 캔버스를 우선한다. 빈 캔버스는 첫 오브젝트 추가를 안내하고 로그인·연결 오류는 실제 재시도 동작을 제공한다.

## Elevation & Depth

패널은 1px 경계선으로 구분한다. 도구 모음·선택 작업·대화상자에는 약한 아래 방향 그림자를 사용한다. 일반 도형과 텍스트는 평면이고 포스트잇에는 가벼운 그림자를 둔다.

## Shapes

일반 제어는 6px, 도구 모음은 9px, 대화상자는 12px 모서리를 사용한다. 선택 오브젝트는 청색 외곽선과 오른쪽 아래 크기 조절 핸들, 치수 label을 표시한다. 섹션은 점선 경계로 묶음을 나타낸다.

## Components

아이콘은 Lucide의 1.8px stroke를 사용한다. 포커스는 2px 청색 outline이다. 버튼은 기본·hover·active·disabled·focus를 제공한다. 본문은 CodeMirror와 Y.Text에 바인딩하고 원격 커서의 색과 이름을 표시한다.

연결 중·온라인·오프라인·권한 회수·서버 저장 대기를 구분한다. 네트워크 실패 때 브라우저에 남은 변경을 삭제하지 않는다. 읽기 전용 사용자는 콘텐츠를 보고 탐색하되 문서를 변경하는 도구는 비활성화한다.

## Do's and Don'ts

- 콘텐츠의 제목·본문과 상태 문장을 우선한다.
- 아이콘만 있는 제어는 접근성 이름과 tooltip을 제공한다.
- 공유 문서와 기기 전용 연결·비밀정보를 구분한다.
- 실행하지 않은 기능이나 외부 AI 연결 성공을 UI에 표시하지 않는다.
