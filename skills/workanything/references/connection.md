# 기존 앱과 연결

## 데스크톱 개인 작업

1. 연결 정보가 처음 필요하면 앱 메뉴의 **WorkAnything → 개인 작업의 CLI 명령 복사**로 다음 형태의 명령을 얻는다. 이미 받은 명령은 재사용한다. 일반 개인 저장소는 실행 중인 owner에 연결하며, `.wa` 파일의 GUI 없는 실행 조건은 [단일 파일 프로젝트](project-files.md)를 따른다.

```sh
'/실제/내장/wa' --local-owner '/실제/앱-데이터/server' --personal-secret-file '/실제/앱-데이터/personal-owner.key' project list
```

Windows PowerShell의 내장 실행 파일 경로에는 호출 연산자 `&`가 붙는다. 앱이 생성한 따옴표와 경로를 보존한다. 임의의 복사 문자열을 `eval`로 실행하지 않고 CLI 실행 파일·옵션·인자를 구분한다.

2. 복사한 실행 파일에 `--help`를 실행해 CLI를 확인한다. 이어서 개인 owner 옵션을 유지한 `project list`, `canvas list --project <실제-ID>`로 대상을 조회한다. 모든 명령 예시의 `wa`는 이 실행 파일과 같은 개인 연결 옵션을 뜻한다. `project list` 부분만 필요한 하위 명령으로 바꾼다.
3. 전역 `wa`가 설치돼 있더라도 같은 `--local-owner`와 `--personal-secret-file`을 붙인다. `WA_SERVER`·`WA_TOKEN`·다른 브라우저 연결을 개인 owner와 혼합하지 않는다.

개인 인증 파일은 CLI가 직접 읽는다. 파일 내용을 채팅에 복사하거나 셸 인자의 token 값으로 바꾸지 않는다. 앱의 실제 userData 경로와 포트를 확인하고 고정된 홈 경로·localhost:4780을 추측하지 않는다. 개발용 앱·다른 사용자 프로필은 서로 다른 경로를 쓴다.

owner가 종료됐거나 연결이 거부되면 대상 앱의 실행 상태를 확인한다. 다른 서버·계정으로 자동 전환하거나 SQLite를 직접 열어 수정하지 않는다. 기본 설치 경로 전체를 재귀 탐색하기보다 앱이 제공한 CLI 명령을 사용한다.

## 로컬 프로젝트 파일

파일 기반 프로젝트는 같은 개인 연결 옵션에 `--project-file /absolute/project.wa`를 추가한다. 파일 하나의 여러 캔버스를 조회·편집하며, 생성·headless owner·복사본 식별은 [단일 파일 프로젝트](project-files.md)를 따른다. 이후 캔버스·UI·IDE 절차에서도 선택한 파일 옵션을 유지한다.

## 브라우저 개인 캔버스

사용자가 **CLI 연결 → CLI 연결 파일 다운로드**에서 받은 파일을 지정하면 다음을 실행한다. 일회용 키 원문을 프롬프트로 옮기지 않는다.

```sh
wa design connect --input <연결-파일.json>
wa design status
```

`design` 명령은 명시적인 개인 owner/팀 인증 옵션이 없으면 마지막으로 연결한 브라우저 창을 사용한다. 일반 문서 조회/변경에는 `wa --browser context`와 `wa --browser apply`처럼 브라우저 연결을 명시한다. 개인 변경 권한은 현재 지원하는 UI 시안 범위에 한정되므로 실제 설치본의 도움말·오류를 따른다. 연결 파일은 만료될 수 있고 다 쓴 파일을 재사용하지 않는다. 종료 요청에는 `wa design disconnect`를 사용한다.

## 팀 문서

팀 문서를 요청한 경우에만 사용자가 지정한 서버와 이미 설정한 계정/장치 인증을 사용한다. `WA_SERVER`, `WA_TOKEN` 또는 CLI가 지원하는 저장 인증이 해당 서버용인지 확인한다. token은 비밀 환경변수나 stdin 경로를 사용하고 공유 문서·명령 인자에 원문을 남기지 않는다. 이 절차를 개인 문서의 필수 로그인으로 적용하지 않는다.

## 응답 읽기

성공 응답의 실제 데이터는 JSON envelope의 `result`에서 읽는다. 이름·버전만으로 기능을 단정하지 않고 `wa --help`, 관련 하위 명령의 `--help`, 개인/팀 연결에서 지원되는 `wa capabilities`를 확인한다. 브라우저 개인 연결은 `design status`와 design 하위 명령을 기준으로 확인하고 일반 서버 capability 조회를 요구하지 않는다. 설치된 CLI가 필요한 기능을 지원하지 않으면 그 사실과 업데이트 필요를 알린다. 앱·CLI를 설치하거나 업데이트하는 것은 해당 요청이 있을 때 수행한다.
