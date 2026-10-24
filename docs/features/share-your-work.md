# Share your work — 버전·자산 업로드와 링크 접근

대상: Pen 1.2.18의 renderer 공유 client와 번들 API schema. [공통 분석 기준](README.md)에 따른 정적 분석이다. 링크를 생성하거나 실제 서버·identity provider·object storage에 요청하지 않았다.

## 핵심 구현과 확인 경계

공유는 문서의 JSON과 필요한 library·이미지·폰트·script·shader·선택적 browser preview를 snapshot으로 모은 뒤, 내용 해시를 기준으로 서버에 부족한 객체만 업로드하는 흐름이다. API 계약에는 불변 버전인 `snapshot`과 자동 게시용 `live` 모드가 있다. Renderer에도 `LiveShareSync`의 게시 경로가 존재한다.

이는 최신 버전 링크 게시를 설명하는 근거다. 여러 편집자의 operation을 병합하는 동기화 프로토콜, 사용자별 undo, offline merge, 서버 권한 강제와 셀프호스팅 가능성은 이 client 코드만으로 확인할 수 없다.

## 데이터 계약

`node_modules/@ha/api/src/share.ts`의 중요한 범위는 다음과 같다.

| 위치 | 계약 |
| --- | --- |
| 4–38 | 최대 500개 파일, view/comment/download/copy/edit capability, anyone/email/domain/organization/workspace rule |
| 64–97 | 접근 상태, inherit/explicit policy, identity provider 종류 |
| 104–136 | 경로·SHA-256·크기·MIME, preview, snapshot/live 모드 |
| 142–210 | `/api/share/start`, draft/version 생성과 missing 객체·signed upload 정보 |
| 216–281 | `/api/share/sign`, `/api/share/finish` |
| 311–355 | `/s/<token>/manifest`의 rootPath·파일 ID·capability |
| 376 이후 | status, access 변경, draft 생성, disable/revoke/delete/delete-version |

줄 범위는 endpoint와 symbol을 함께 확인하는 탐색 기준이다. `edit` capability가 schema에 있다고 해서 모든 viewer manifest·편집 서버 경로에서 강제되는 구현을 확인한 것은 아니다. 제공된 manifest capability 목록과 관리 API의 필드는 완전히 같지 않다.

## 문서와 자산 수집

Renderer `out/editor/assets/index.js` byte **3730798** 이후 `draftSnapshot`은 저장용 serializer를 재사용한다. 이미지·폰트·script·shader·library·browser preview의 원본 URI와 ZIP 내부 URI map을 만든다. 문서와 library는 URI를 바꾼 JSON byte로 보관한다.

Byte **6351191** 부근 `$at`은 root 문서, library와 나머지 자산의 `getBytes` 목록을 만든다. `Uat`은 파일을 읽고 `.pen` JSON 계열을 `NOn`으로 압축해 MIME `application/zstd`로 설정한 뒤 `Dbe`로 SHA-256을 계산한다. 이 때 해시는 압축된 전송 byte에 대응한다. 일반 로컬 `.pen`이 모두 압축 파일이라는 뜻은 아니다.

`Dbe`는 `crypto.subtle.digest("SHA-256", ...)`를 쓰며 byte 객체별 결과를 WeakMap으로 캐시한다. 해시 계산 worker pool은 최대 8, 업로드 pool은 최대 6으로 설정돼 있다. 압축기 내부 구현과 실제 압축률은 조사하지 않았다.

## 게시 transaction

Renderer byte **6344387**의 `Dat`이 공통 게시 함수다.

1. 파일 목록이 비었는지, 500개를 초과하는지, root 경로가 실제 목록에 있는지 확인한다.
2. 파일 해시 metadata와 선택적 PNG preview를 준비한다.
3. 인증 token·backend URL로 `share/start`를 호출하고 schema로 응답을 검사한다.
4. 서버의 `missing` 해시에 대응하는 파일만 업로드 대상으로 고른다.
5. 응답에 signed URL이 없으면 `share/sign`으로 URL과 header를 받는다.
6. `XMLHttpRequest PUT`으로 객체를 전송하며 progress와 timeout을 처리한다.
7. `share/finish`를 호출해 버전을 확정하고 완료 상태·링크를 갱신한다.

`complete` 응답이면 이미 확정된 것으로 처리해 업로드·finish를 생략하는 분기도 있다. 요청 timeout은 60초, storage PUT timeout은 3분으로 설정돼 있다. Preview는 별도 제한 시간 안에 생성되지 않으면 생략할 수 있다.

UI 상태는 `creating → uploading → finalizing → complete/error`다. 기본 `awaitCompletion:false` 경로는 업로드 완료 전에 링크 metadata를 반환하고 나머지를 background Promise로 진행한다. 따라서 URL을 받았다는 사실과 게시가 완료됐다는 사실을 분리해야 한다.

근거: renderer byte **6343500–6352500**. 수동 게시 hook은 **6397829** 부근에서 세션 token을 받아 `Dat`을 호출한다.

## 최신 버전과 live 게시

`LiveShareSync` 경로 byte **6393286** 부근은 현재 snapshot을 만들고 파일 경로·해시를 정렬한 fingerprint로 직전 게시와 비교한다. 변경이 없고 preview 갱신도 필요 없으면 게시를 생략한다. 세션 token이 없으면 `waiting-for-sign-in` 상태로 대기한다.

Live 경로는 `Dat(mode:"live", awaitCompletion:true)`를 사용하고, 완료 후 share metadata와 fingerprint를 저장한다. API schema 주석은 live 모드의 A/B slot·mutable root, snapshot 모드의 immutable version을 설명한다. A/B slot의 실제 저장소 교체와 동시 요청 충돌 처리는 서버 코드가 없어 확인하지 못했다.

따라서 auto-publish는 client snapshot을 최신 링크에 게시하는 코드로 확인된다. 다른 사용자의 변경을 수신·변환·병합하는 경로가 확인됐다는 뜻은 아니다.

## 접근 제어·회수와 셀프호스팅

API에는 anyone/restricted와 email/domain/organization/workspace rule, capability별 상속·명시 policy, 만료·다운로드 제한, disable/revoke/delete가 있다. Zod schema는 anyone과 다른 view rule의 혼용, explicit policy에 rule 누락 등을 검사한다. 이는 요청 계약의 검증이며 서버의 authorization 구현에 대한 증거는 아니다.

Viewer manifest는 경로를 객체 ID·MIME·선택적 SHA와 연결하고, 별도 signed URL 응답도 정의한다. `node_modules/@ha/api/src/gcp-share-exporter.ts`에는 bucket·objectKey를 사용해 ZIP을 만드는 서비스 계약이 있다. 이 GCP 관련 타입만으로 모든 저장이 GCP에 고정돼 있다고 단정하지 않지만, 운영자 환경에서 전체 공유 경로를 대체해 실행했다는 증거도 없다.

`node_modules/@ha/shared/src/share-pen-bytes.ts:36–83`은 Zstd 해제를 streaming 방식으로 누적하며 기본 해제 크기를 **512 MiB**로 제한한다. 이 helper의 존재를 모든 viewer·exporter 호출에서 제한이 반드시 적용된다는 결론으로 확대하지 않는다.

## 미확인과 실행 검증 시나리오

- 기존 링크에 두 snapshot을 올려 기본 최신 버전과 명시 버전 조회를 비교한다.
- Live 자동 게시에서 편집 중 추가 변경, 끊김, 재인증, 중복 업로드를 확인한다.
- upload·finish 실패 시 URL과 viewer가 미완료 draft를 어떻게 처리하는지 확인한다.
- viewer/editor별 접근·권한 회수·signed URL 만료·캐시 잔존을 실제 서버에서 확인한다.
- 선택 자산·누락 library·500개 경계·큰 압축 문서의 동작을 확인한다.
- 두 사용자의 동시 편집·수렴·재접속·개인별 undo를 별도 시나리오로 검증한다.

위 작업은 모두 미실행이다. 서버 저장·인증·권한·동기화·백업·복원은 미확인 범위다.

## WorkAnything에 적용할 설계 제안

문서 snapshot·내용 주소 기반 자산·게시 상태를 나누는 구조는 참고할 수 있다. 다만 핵심 공동 편집은 별도 변경 log와 권한 계약으로 구현하고, 자체 서버·자체 인증·자산 저장·백업 복원까지 외부 SaaS 없이 동작해야 한다. 공유 링크의 최신 게시 성공으로 실시간 공동 편집이나 셀프호스팅 완료를 대신하지 않는다.
