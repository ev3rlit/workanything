# 원격 HTTP 보안 연결 안내

[실제 Linux Chromium 결과](../../design/evidence/2026-10-21-insecure-origin.json)에서 own fixture의 `http://host.docker.internal` 주소는 실제 insecure context이고 `crypto.randomUUID`를 제공하지 않았다. 제품은 로그인·편집기·오프라인 저장을 시작하기 전에 HTTPS 또는 localhost 접속 안내를 표시했다. 이 브라우저의 `/api` 요청은 0개였다. 주소 자동 변경·crypto polyfill·보안 해제 flag는 사용하지 않았다.

![보안 연결 안내](insecure-origin.png)

이 단일 검사는 OS 입력기 조합 시험이 아니다. [원본 manifest](manifest.json)의 PNG를 수정하지 않고 복사했으며, 제품의 실제 IME 검증과 별도 원본·서버/웹 hash를 기록했다.
