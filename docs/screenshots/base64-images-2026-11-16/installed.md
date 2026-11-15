# Base64 이미지 설치 앱 검증 — 2026-11-16

사용자 요청으로 저장 완료 상태의 기존 앱을 정상 종료하고 `task desktop:install`을 실행해 `/Applications/WorkAnything.app`에 Base64 이미지 지원을 반영했다. release 서버/CLI·production 웹·패키징·ad-hoc 서명·설치가 통과했다. 이번 manifest는 `.analysis/desktop-install/1794756589630-4f19f7ae/desktop-build.json`, 설치 결과는 같은 폴더의 `install.json`, 전체 로그는 `.analysis/base64-installed-20261116/install.log`다.

설치 웹 726개 파일과 서버/CLI 해시가 manifest와 일치하며, 설치된 sourcemap의 `imageInput.ts`·`document.ts`·`content.tsx`가 현재 소스와 일치함을 확인했다. 새로 설치된 실제 실행파일을 별도 테스트 프로필로 실행하고 사용자 `.wa`의 읽기 전용 SQLite backup을 열었다. native UI의 하이어라키에서 2족·6족·캐터필러·호버·무기 분해 청사진·미사일/플레어 이미지 6개를 각각 선택해 정상 표시를 직접 관찰·캡처했다. 개발 Electron이나 Chromium에서 설치 파일만 사용한 검사를 대신 기록한 것이 아니다.

검사 전후 사용자 원본과 사본의 SHA-256이 각각 동일했다. 이미지 자동 변환이나 캔버스 내용 편집은 하지 않았다. [설치 파일 일치 결과](../../../.analysis/base64-installed-20261116/installed-files.json)와 [이미지별 화면·원본 보존 결과](../../../.analysis/base64-installed-20261116/result.json)를 남겼다. 사용자 자료를 포함한 캡처는 해당 로컬 실행 폴더에만 보관한다. 검사 후 앱 창은 읽기 전용 사본을 표시하는 별도 프로필이다. 설치 검사 당시 커밋·푸시·외부 게시는 하지 않았다.
