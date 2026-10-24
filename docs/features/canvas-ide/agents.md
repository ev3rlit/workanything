# IDE 파일의 CLI·기존 모델·skill·확장 연결

확인일: 2026-10-25. 범위: 관리형 파일의 조회·제안·검토·공통 writer 적용. 기기 실행이나 checkout 쓰기의 자동 승인을 추가하지 않는다. [현재 구현](implementation.md)·[전체 검증](validation.md)과 구분해 읽는다.

## 실제 계약

`ide-file.text`가 정본이며 code/table/document 보기는 이를 참조한다. `wa context`와 서버/개인 owner의 agent 문맥이 같은 `wa_core::scoped_context`를 사용한다. 소스 보기 선택은 파일 정본·project entry/profile·lock을 읽기 전용 의존성으로 추가한다. 실행 보기는 entry HTML을 참조한다. 프로젝트를 명시적으로 선택하면 그 프로젝트의 활성 파일을 읽기 전용 문맥으로 포함한다.

의존성 조회가 편집 권한을 넓히지는 않는다. 앱의 **IDE 파일 변경 제안 범위**에서 canonical file ID를 직접 고르거나 CLI의 `--ids`에 허용한 file ID를 명시해야 해당 원문을 모델의 수정 범위에 넣는다. 원래 프로젝트/캔버스 ACL도 그대로 적용한다. binary·tombstone을 텍스트 사본으로 바꾸지 않고, 파일 위치·실행·장치 비밀은 공유 문맥에 추가하지 않는다.

기존 사용자의 external 도구, local/remote HTTP, 명시적으로 승인한 stdio·확장 어댑터와 skill 등록을 재사용한다. WorkAnything 전용 AI 구독·크레딧·토큰 중개 경로는 없다. 실제 모델 호출은 선택이며 사용자 제공자의 구독/API 요금·한도와 장치 실행 비용은 별개다. 읽기·일반 편집·저장에는 모델을 연결할 필요가 없다. MCP는 추가하지 않았다.

## 편집 제안 CLI

루트 Taskfile의 `task cli -- <인자>` 또는 배포한 `wa`를 사용한다. 개인 owner의 전역 옵션은 [연결 안내](../../../skills/README.md)를 따른다. DB를 직접 열거나 죽은 owner를 자동 시작하지 않는다.

```sh
wa ide inspect --canvas <canvas-id> --project <ide-project-id>
wa ide read --canvas <canvas-id> --file <file-id>
wa ide search --canvas <canvas-id> --project <ide-project-id> --query <문자열>
wa ide plan-edit --canvas <canvas-id> --file <file-id> --input <새-UTF8-원문> --expected-revision <문서-revision> --expected-sha256 <원문-SHA256> --output <새-command.json>
```

`plan-edit`는 현재 원문 SHA-256과 문서 revision을 확인해 최소 UTF-16 text 연산의 **Command만 생성**한다. 문서를 변경하거나 실행하지 않는다. `--output`은 기존 파일을 덮지 않는 0600 파일이다. 한글·emoji·BOM·줄바꿈을 임의 정규화하지 않으며 binary/삭제한 파일·한도 초과·다른 원문을 거부한다. 현재 검색은 대소문자를 구분하는 본문 위치 검색이다.

제안을 검토한 뒤 `wa apply --canvas <canvas-id> --input <command.json>`로 원래 common writer에 적용한다. 성공 여부가 불명확하면 **같은 저장 Command**를 재시도한다. 새 revision에서 연산을 다시 계산해 같은 key로 보내지 않는다. 다른 참여자의 편집으로 revision이 바뀌면 conflict로 멈추고 기존 제안·원문을 보존한다.

외부 도구의 모델 출력은 `wa agent propose`로 제출하고 앱/CLI의 preview·그룹·revision·previewHash·명시 confirm을 거친다. `{edits:[{id,field:"text",value}]}`도 같은 UTF-16 최소 splice로 바꾸며 독립 표나 view.text에 복사하지 않는다. 공통 undo·권한·idempotency 계약을 우회하는 별도 IDE writer는 없다.

[실제 edit-ide-files skill](../../../skills/edit-ide-files/SKILL.md)은 정본 선택과 제안 경계를 안내한다. 등록은 장치 설정에 경로를 저장할 뿐 외부 도구의 skill 폴더에 자동 설치하거나 실행 권한을 늘리지 않는다.

## 새 실행 결과

`WA_IDE_AGENT_MODELS=1 task test:web:e2e -- canvas-ide-agents.e2e.ts`: **2개 통과**. 원본 `.analysis/product-tests/runs/2026-10-24T14-59-14-855Z-58153-23e11e47/`에 CLI/서버 고정 binary SHA·Chromium 156·저장소·주소·원본 결과가 있다. 같은 기기 loopback이며 인위적 지연을 넣지 않았다.

- 첫 검사는 실제 서버·두 Chromium·새 CLI로 readonly view 의존성과 명시 file 선택, UTF-16 emoji 검색 위치, private Command 생성·검토 전 원문 불변, 적용/같은 payload 재시도, peer 후속 변경의 stale 거부를 확인했다. 문맥 UI를 표시한 profile은 **호출하지 않은 fixture**이며 모델 추론 성공으로 집계하지 않았다.
- 두 번째는 기존 캐시의 Qwen2.5-Coder-0.5B-Instruct Q4_K_M·llama.cpp build 11669를 실제 호출했다. GGUF SHA-256은 `1d9614638d18024d0fbb36575a15f1302a3adf044df10345688ec4f6e1c4ff32`로 고정했다. 모델 다운로드·다른 provider·유료 fallback은 없었다.
- 기존 외부 도구가 새 IDE skill을 읽고 canonical file을 조회해 실제 모델의 `const price = 17;` 제안을 제출했다. 적용 전 원문은 유지됐고 앱의 실제 diff/confirm 후 peer CodeMirror에 반영됐다.
- 기존 Node bridge plugin을 새 fixture package ID로 설치하고 skill/adapter template을 등록했다. 명시 `--allow-process`와 private endpoint로 같은 실제 모델을 호출해 `const price = 23;` 제안을 만들고 preview/confirm 뒤 같은 파일에 반영했다. 사용자 프로젝트 코드는 실행하지 않았다.

테스트가 시작한 모델 PID만 종료했다. 다른 사용자 프로세스·모델·설정은 종료하거나 덮어쓰지 않았다. 현재 증거는 이 두 기존 전송과 작은 JS 파일의 실제 연결이며, 모든 제공자·모든 구독의 API 포함 범위나 모델 품질을 보장하는 결과가 아니다. 별도 OS 설치·실제 외부 유료 계정은 이 검사의 범위 밖이다.
