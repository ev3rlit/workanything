# Canvas ADE 실행 화면

## 도구를 숨긴 채 값 바꾸기

- [주파수 → 함수 → 파형](wave.mp4) · 6.1초. 왼쪽 슬라이더를 끌면 가운데 식의 매개변수와 오른쪽 출력이 함께 바뀐다.
- [반지름 → 원 → 넓이](radius.mp4) · 5.7초. 허용한 React 오브젝트에서 원을 그리고 넓이는 별도 메트릭으로 보낸다.

둘 다 1280×720 개인 캔버스를 Playwright로 직접 녹화한 화면이다. [입력값과 파일 해시](../../features/canvas-ade/evidence/motion-records.json) · [사용법](../../features/canvas-ade/ux.md) · [재현 코드](../../../apps/web/tests/ade-motion.e2e.ts)

## 에이전트에 입력 전달

[작업별 기록](../../features/canvas-ade/implementation.md) · [검사 결과와 SHA-256](../../features/canvas-ade/evidence/personal-agent.json)

- [입력 검토](agent-selection.png)에서 테스트용 달빛 정원 기획서와 표를 선택했다. .wa를 연 macOS ARM64 Electron 44.9.2의 실제 화면이다.
- [결과 오브젝트](agent-result.png)에서 로컬 모델 답과 입력 연결을 확인했다. 응답의 내용에 대한 품질 승인은 별도다.

## 게임 화면

[실행 결과와 해시](../../features/canvas-ade/evidence/engines.json) · [첫 로딩 전](game-project.png). 원본 프로젝트 포스터 오른쪽 공백과 엔진 목록의 줄바꿈을 관찰해 전역 이미지·선택 상자 규칙을 도구 안에서 제한했다. 이 첫 화면은 수정 전이다.

| 엔진 | 플레이 중 성능 관측 | .wa 재열기 후 재생 |
| --- | --- | --- |
| Three.js | [실행](three-running.png) | [재생](three-replay.png) |
| Excalibur | [실행](excalibur-running.png) | [재생](excalibur-replay.png) |
| Babylon.js | [실행](babylon-running.png) | [재생](babylon-replay.png) |

## 시드 실험

[입력 조건](simulation-setup.png) → [4개 결과](simulation-results.png) → [실패 리플레이](simulation-failure.png) → [부분 채택 직전](simulation-adopt.png). [조건·원본 해시와 독립 집계](../../features/canvas-ade/evidence/simulation.json)에는 첫 실행의 화면을 연결했다.

## 버전 관리

[과거 배치](history-snapshot.png) · [줄 단위 변경 검토](history-merge.png) · [실행 기록](../../features/canvas-ade/evidence/history.json). 화면의 메모와 식별자는 격리 테스트용으로 새로 만든 자료다.

## 실행 흐름

[CSV와 수식](workflow-plot.png) · [승인된 TS 테스트](workflow-developer.png) · [통계와 내보내기](workflow-report.png) · [실행 기록](../../features/canvas-ade/evidence/workflow.json)

## 오브젝트 연결과 조작

[미리보기](channels-canvas.png) · [3 Hz 실시간 조작](channels-drag.png) · [연결 재설정](channels-wire.png) · [키보드 값 탐색](channels-keyboard.png) · [재열기](channels-reopen.png) · [실행 기록](../../features/canvas-ade/evidence/channels.json)

## 외부 확장 SDK

[상태·이벤트·명령](extension-linked.png) · [전달 승인 회수](extension-revoked.png) · [실행 기록](../../features/canvas-ade/evidence/extension.json)

## 실행 화면과 연결한 오브젝트

[선택과 도구](demo-selected.png) · [장면 전체 화면](demo-fullscreen.png) · [분리한 편집기](demo-editor.png) · [Three.js와 HP](demo-three-metric.png) · [Excalibur와 HP](demo-excalibur-metric.png) · [Babylon.js와 HP](demo-babylon-metric.png) · [기록 재생](demo-three-replay.png) · [실행 기록](../../features/canvas-ade/evidence/scene-and-probes.json)

## 오브젝트 추가와 보기 전환

[검색과 접힌 도구](ux-palette.png) · [34% 개요](ux-overview.png) · [범위 변경](ux-settings.png) · [작은 창 안의 그래프](ux-chart-focus.png) · [실행 기록](../../features/canvas-ade/evidence/zoom-interaction.json)

## 확장의 보기 상태와 키보드

[편집을 마친 확장과 메트릭](extension-preview.png) · [실행 기록](../../features/canvas-ade/evidence/extension-editing.json)

## 검사 결과 탐색과 재열기

[검증 오브젝트와 반례](verification-counterexamples.png) · [사람에게 판단 요청](verification-review.png) · [검사 근거](verification-evidence.png) · [원본 변경과 별도 메트릭](verification-stale.png) · [실행 기록](../../features/canvas-ade/evidence/verification.json)

## 축소 상태의 시그널

[34% 개요](compact-signals.png) · [실행 기록](../../features/canvas-ade/evidence/compact-zoom.json)

## 독립 SDK 오브젝트

[분리된 변환과 수치](extension-multiplier.png) · [실행 기록](../../features/canvas-ade/evidence/extension-multiplier.json)

## 생성 도구와 편집

[경험치 도구](tools-experience.png) · [팔레트 편집](tools-palette.png) · [확률 계산기](tools-probability.png) · [실행 기록](../../features/canvas-ade/evidence/generated-tools.json)

## 프로젝트 관계와 출처

[변경 영향](explore-impact.png) · [누락과 입력 버전](explore-gaps.png) · [갱신 대상](explore-changed.png) · [실행 기록](../../features/canvas-ade/evidence/intelligence.json)

## 채널의 x축과 결과

[레벨 축 1~100](tools-metric-levels.png) · [실행 기록](../../features/canvas-ade/evidence/tool-axes.json)

## 빈 공간과 연결해 만들기

[놓은 위치에서 선택](compose-drop.png) · [별도 메트릭](compose-created.png) · [역방향 입력까지 연결](compose-reverse.png) · [실행 기록](../../features/canvas-ade/evidence/wire-compose.json)

## 실행 문서의 첫 동작 인수

[로컬 응답 검토](document-response.png) · [첫 실행과 하단 잘림](document-stage.png) · [변수를 바꿀 수 있는 그래프](document-function.png) · [실행 기록](../../features/canvas-ade/evidence/living-documents.json)

## X06 원본과 본문 동시 확인

[플레이 화면 전체](document-stage-fit.png) · [수식 조판과 계수](document-typeset.png) · [HTTP 응답](document-http.png) · [실행 기록](../../features/canvas-ade/evidence/living-documents-fit.json)

## 빈 편집 단계 없이 값 조절

[한 번에 조절](slider-direct.png) · [실행 기록](../../features/canvas-ade/evidence/direct-slider.json)

## X02 선택한 결과로만 독립 앱 만들기

[공유 대상](app-source-scope.png) · [격리 미리보기](app-sandbox.png) · [제안 전후](app-diff.png) · [별도 Chromium](app-dashboard-independent.png) · [390px 레이아웃](app-dashboard-mobile.png) · [조작 중인 게임](app-game-independent.png) · [실행 기록](../../features/canvas-ade/evidence/application.json)

## X04·D 원본과 네 개의 연결 보기

[네 보기 배치](model-assembly.png) · [모델 편집](model-workspace.png) · [UV](model-uv.png) · [관절](model-rig.png) · [동일 시점](model-light-compare.png) · [씬 선택](microscope-scene.png) · [GPU 재질](microscope-glsl.png) · [공식](microscope-equation.png) · [원본 갱신](model-synced.png) · [실행 기록](../../features/canvas-ade/evidence/model-views.json)

## D01·D02·D06 형식별 메시와 모션 매핑

[GLB](loaded-glb.png) · [glTF + BIN](loaded-gltf.png) · [FBX](loaded-fbx.png) · [OBJ](loaded-obj.png) · [USD](loaded-usd.png) · [모션 매핑](model-motion.png) · [HDR](model-hdr.png) · [외부 버퍼 거부](model-blocked-remote.png) · [실행 기록](../../features/canvas-ade/evidence/geometry.json)

## X07 · 확장 보관함

[이름별 최신 버전](package-shelf.png) · [렌더러 정의](package-renderer-form.png) · [설치 전 권한](package-inspector.png) · [변경 승인 뒤 계측](package-controls.png) · [미설치 대체 표시](package-fallback.png) · [실행 기록](../../features/canvas-ade/evidence/shelf.json)

## TEAM · 독립 브라우저 두 개

[권한을 준 작업자](team-sender.png) · [승인하지 않은 작업자](team-receiver.png) · [오프라인 수식 편집](team-offline.png) · [접근 회수](team-revocation.png) · [새 프로필과 저장소 복원](team-restored.png) · [실행 기록](../../features/canvas-ade/evidence/team-mac.json)

## Linux 셀프호스팅과 백업 복구

[수신자와 설치한 확장](linux-receiver.png) · [복구한 새 저장소](linux-restored.png) · [실행 기록](../../features/canvas-ade/evidence/team-linux.json)

## 에이전트 입력 범위와 자료 검토

[연결된 두 입력](agent-linked-inputs.png) · [캔버스 간 범위 검토](agent-project-review.png) · [캡처된 모델과 시안 검토](agent-visual-review.png) · [실행 기록](../../features/canvas-ade/evidence/spatial-context.json)

## 입력 교체와 분석 결과 비교

[표에 대한 분석](analysis-1.png) · [다른 원본의 응답 차단](analysis-mismatch.png) · [두 번째 입력과 보고서](analysis-2.png) · [실행 기록](../../features/canvas-ade/evidence/analysis.json)

## Linux와 사용자의 로컬 모델

[독립 사용자의 로컬 분석 결과](host-model.png) · [실행 기록](../../features/canvas-ade/evidence/team-model.json)

## 실행 흐름의 결과와 부분 함수

[시안에서 생성된 3D 뷰어](workflow-rendered.png) · [값을 직접 읽는 그래프](workflow-values.png) · [내보낸 결과 미리보기](workflow-file.png) · [실행 기록](../../features/canvas-ade/evidence/workflow-live.json)

## 세 에이전트에게 같은 범위로 요청

[조건과 모델](parallel-setup.png) · [모델별 측정값](parallel-review.png) · [두 줄만 채택](parallel-parts.png) · [재열기](parallel-reopened.png) · [실행 기록](../../features/canvas-ade/evidence/parallel.json)

## 저장한 화면에서 독립적으로 실험하고 채택

[과거 캔버스](past-canvas.png) · [같은 시점과 각도의 3D](branch-models.png) · [이미지 겹침](branch-overlays.png) · [충돌 검토](branch-conflict.png) · [실행 기록](../../features/canvas-ade/evidence/branches.json)

## 2인 공동 편집과 버전별 근거

[실패 당시 조건](team-counterexample.png) · [수식만 복원](team-history.png) · [이전 값과 연결 분기](team-fork.png) · [공동으로 생성한 곡선](team-generator.png) · [동명 자료 구분](team-same-title.png) · [실행 기록](../../features/canvas-ade/evidence/team-time.json)

## 프로젝트의 두 캔버스에서 변경 추적

[캔버스 선택과 입력 해시](project-two-canvases.png) · [이전 결과 표시](project-new-version.png) · [원본으로 이동](project-jump.png) · [실행 기록](../../features/canvas-ade/evidence/cross-canvas.json)

## 채널 탐색과 9가지 생성 도구 공유

[자동 연결을 접은 목록](team-compact-links.png) · [끝점이 보이는 연결 목록](team-expanded-links.png) · [실행 기록](../../features/canvas-ade/evidence/team-tools.json)

## 수학 연구 · 첫 계산과 독립 검산

[첫 계산 기록](../../features/canvas-ade/evidence/math-study.json)

## 수학 연구 · 한 줄 도구와 재실행

[계수와 메트릭](research-linked.png) · [LaTeX](research-latex.png) · [3D 함수](research-surface.png) · [점 이동](research-geometry.png) · [기호 연산](research-algebra.png) · [조건 비교](research-sweep.png) · [실패 셀](research-cell-error.png) · [확률](research-probability.png) · [저장 조건으로 재실행](research-replay.png) · [실행 기록](../../features/canvas-ade/evidence/math-edit.json)

## 형식 증명과 의존 관계

[증명 결과](research-proof.png) · [실패 진단](research-proof-error.png) · [미완성 진단](research-incomplete.png) · [의존 관계](research-proof-links.png) · [독립 검사](research-verify-lean.png) · [실행 기록](../../features/canvas-ade/evidence/math-proof.json)

## 논문 · 페이지 좌표와 역방향 탐색

[쪽 주석과 확대](research-paper.png) · [인용과 실험](research-citations.png) · [재열기 직후 원래 표식](research-reader.png) · [실행 기록](../../features/canvas-ade/evidence/math-paper.json)

## 기획 · 요구사항을 여러 보기에서 편집

[요구사항과 선행 작업](plan-requirement.png) · [사용자 여정](plan-journey.png) · [칸반](plan-kanban.png) · [마인드맵](plan-mind.png) · [서비스 흐름](plan-flow.png) · [아키텍처](plan-architecture.png) · [일정과 조건 비교](plan-schedule.png) · [실행 기록](../../features/canvas-ade/evidence/product-plan.json)

## 기획 · 화면과 코드에서 독립 검사까지

[관련 자료 모아 보기](plan-trace.png) · [시안 모의 테스트](plan-prototype.png) · [일반 문서 발표](plan-slide.png) · [시안 발표와 조작](plan-slide-try.png) · [코드 조건과 원본 변경](plan-difference.png) · [실행 기록](../../features/canvas-ade/evidence/product-trace.json)

## 기획 · API와 데이터베이스

[테이블과 키](plan-tables.png) · [상태와 본문 불일치](plan-response.png) · [실행 기록](../../features/canvas-ade/evidence/product-data.json)

## 연구 · 리더 주석 조정

[본문을 가리지 않는 페이지 표시](reader-highlight.png) · [실행 기록](../../features/canvas-ade/evidence/paper-note.json)

## C04 · SQLite 사본과 열 연결

[쿼리와 데이터](database-copy.png) · [전체 화면](database-focus.png) · [축소 결과](database-overview.png) · [발행한 열](database-channel.png) · [실행 기록](../../features/canvas-ade/evidence/live-database.json)

## C04 · GLSL

[전체 화면에서 실시간 GLSL 편집](shader-editor.png) · [실행 기록](../../features/canvas-ade/evidence/live-shader.json)

## C04 · API

[선택한 응답과 별도 상태 코드](request-metric.png) · [실행 기록](../../features/canvas-ade/evidence/live-http.json)

## C04 · 터미널

[복귀 후 같은 셸에서 확인한 결과](terminal-return.png) · [실행 기록](../../features/canvas-ade/evidence/live-terminal.json)

## C04 · 웹 서비스

[웹 화면](browser-preview.png) · [전체 화면에서 실서비스 입력](browser-input.png) · [실행 기록](../../features/canvas-ade/evidence/live-web-service.json)

## C04 · 외부 창 지원 경계

[macOS에서 지원 경계와 대안 표시](window-unsupported.png) · [실행 기록](../../features/canvas-ade/evidence/live-window-mac.json)

## Linux · 단일 창 등록과 회수

[등록 창 입력과 독립 출력](window-linux.png) · [실행 기록](../../features/canvas-ade/evidence/live-window-linux.json)

## HTML · React 오브젝트와 별도 입력·결과

[선택 도구](react-selected.png) · [연결별 권한](react-permissions.png) · [반지름과 면적](react-linked.png) · [코드 수정](react-editor.png) · [전체 화면](react-focus.png) · [실행 기록](../../features/canvas-ade/evidence/react-channels.json)

## 협업 · 두 검토자와 판단 기준

[두 의견이 나뉜 목록](team-review-conflict.png) · [판단 근거](team-review-decisions.png) · [실행 기록](../../features/canvas-ade/evidence/team-review.json)

## 프로파일러 · 실행 화면과 별도 측정

[나란히 측정](profile-live.png) · [정지 상태](profile-paused.png) · [프레임 탐색](profile-focus.png) · [기록](profile-saved.png) · [예산 검사](profile-budget.png) · [실행 기록](../../features/canvas-ade/evidence/profile.json)

## 셰이더 그래프 · 연결 변경과 모델 반영

[기본 크기](field-small.png) · [직접 연결과 GLSL](field-workspace.png) · [입력 변경](field-linked.png) · [실행 기록](../../features/canvas-ade/evidence/shader-graph.json)

## 조건과 상태 변경 채널

[기본 배치](rules-default.png) · [값과 변화 횟수](rules-live.png) · [조건 편집](rules-editor.png) · [실행 기록](../../features/canvas-ade/evidence/decisions.json)

## 실행 화면과 연결된 편집기

[동시 배치](layout-author.png) · [대화 분기](branch-lines.png) · [현재 전이](current-transition.png) · [행동 경로](active-rule.png) · [에셋과 원본](asset-search.png) · [실행 기록](../../features/canvas-ade/evidence/authoring.json)

[편집 화면과 씬 계층을 함께 열기](editor-hierarchy.png) · [세 엔진 인수](../../features/canvas-ade/evidence/focus-paired.json). 원본 파일명은 demo-editor.png로, 이전 캡처와 구분했다.

## 원본 보존과 드로잉

[나란히 보기](art-pair.png) · [이미지 안에서 비교](image-compare.png) · [선택 영역](paint-mask.png) · [레이어 순서](paint-layers.png) · [실행 기록](../../features/canvas-ade/evidence/drawings.json)

## 시트와 스타일 검사

[캐릭터 시트](art-character.png) · [스프라이트](art-strip.png) · [등록할 가이드](art-style.png) · [기준과 다른 이미지](style-delta.png) · [색조와 밝기](image-channel.png) · [실행 기록](../../features/canvas-ade/evidence/art-style.json)

## 실행 기기와 Blender

[승인한 기기](device-pair.png) · [프레임별 배정](device-assignment.png) · [분할 실험](device-simulation.png) · [원본 변경 거부](device-refusal.png) · [다른 시점의 프레임](device-compare.png) · [채널 입력과 출력 분리](device-probe.png) · [재연결과 결과 회수](device-recovered.png) · [실행 기록](../../features/canvas-ade/evidence/devices.json)

## 프로젝트 스타일 기준과 실제 생성

[다른 캔버스에서 가져오기](image-library.png) · [저장 전 혼합 결과](image-comfy.png) · [생성 조건](image-criteria.png) · [텍스트 생성 결과](image-generated.png) · [얼굴을 유지한 변형](image-variation.png) · [두 결과의 독립 판정](image-evaluation.png) · [재열기 이력](image-provenance.png) · [실행 기록](../../features/canvas-ade/evidence/generated-art.json)

## 실행 중단과 재배정

[macOS·Linux 작업 배분](cluster-assigned.png) · [Linux 중단 기록](cluster-interrupted.png) · [Mac에서 이어받기](cluster-resumed.png) · [중력 입력과 독립 측정](device-gravity.png) · [실행 기록](../../features/canvas-ade/evidence/cluster.json)

## 장면과 파형 편집

[스토리보드](timeline-board.png) · [파형 구간 선택](timeline-wave.png) · [편곡 A/B](timeline-mix.png) · [전체화면 재생](timeline-live.png) · [재생과 개별 계측](timeline-connected.png) · [실행 기록](../../features/canvas-ade/evidence/timeline.json)

## SDK 숫자 입력

[독립 입력과 적용값](probe-values.png) · [범위 거부와 측정 해제](probe-refused.png) · [실행 기록](../../features/canvas-ade/evidence/numeric-probes.json)

## 표와 분석식에서 재현 가능한 보고서까지

[예외 행](science-exceptions.png) · [검사](science-accepted.png) · [데이터 연결](science-bound.png) · [저장한 입력](science-history.png) · [독립 검증](science-independent.png) · [실행 기록](../../features/canvas-ade/evidence/data-reproduction.json)

## 추가 도구 탐색

[기본 묶음](directory.png) · [미디어 선택과 키보드 포커스](directory-media.png) · [실행](../../features/canvas-ade/evidence/directory.json). 각각 ux-palette.png와 ux-media-folder.png의 보존 사본.

## TypeScript 원본과 기기 전용 변경안

[Git 이력](code-commits.png) · [실패한 사례](code-failed.png) · [변경 검토](code-before-write.png) · [원본 충돌](code-conflict.png) · [재검사](code-tested.png) · [실행 기록](../../features/canvas-ade/evidence/software.json)

## 로컬 프로젝트와 연결한 파일

[여러 캔버스](local-file-canvases.png) · [읽기 전용](local-file-readonly.png) · [충돌](local-links-conflict.png) · [재열기](local-links-reopened.png) · [실행](../../features/canvas-ade/evidence/local-files.json)

## 회로와 연결한 분석 오브젝트

[저항과 파형, 평균, 시정수](rc-linked.png) · [변경 전 파형 겹치기](rc-compare.png) · [방전 전체 화면](rc-full.png) · [축소](rc-overview.png) · [월별 현금 흐름](cashflow.png) · [확률 분포](probability-samples.png) · [실행 기록](../../features/canvas-ade/evidence/circuit.json)

## 실행 오브젝트의 보기 단계

[모델 전체 화면](levels-model-full.png) · [모델 정지 화면](levels-model-poster.png) · [노트북 전체 화면](levels-notebook-full.png) · [실행 결과만 표시](levels-notebook-summary.png) · [장면 정지 화면](levels-scene-poster.png) · [실행 기록](../../features/canvas-ade/evidence/levels.json)

## Linux의 외부 앱 입력

[연결한 창의 전체 화면](window-browser.png) · [실행 정보](../../features/canvas-ade/evidence/live-application.json). 격리 Xvfb에 띄운 xterm의 로컬 에코, tee 표준 출력이 각각 보인다. 별도 파일에는 입력마다 한 줄만 저장했다.


## 같은 평면을 공유하는 공간 모델

[평면과 3D](floor-connected.png) · [선택한 방의 도구](floor-split.png) · [기준안 및 변경안 동일 시점](floor-comparison.png) · [별도 입력·수치](floor-ports.png) · [축소 상태](floor-overview.png) · [실행 기록](../../features/canvas-ade/evidence/architecture.json)

## 응답 검토와 메트릭 연결

[수정할 줄만 비교](answer-change.png) · [동시 수정 차단](answer-stale.png) · [키보드로 필드 선택](answer-fields.png) · [선택한 값만 공개](answer-meter.png) · [실행 기록](../../features/canvas-ade/evidence/agent-outputs.json)

## 이미지 응답과 시안 선택

[원본과 시안 세 장](response-compare.png) · [선택 조건](response-chosen.png) · [시안별 아트](response-art.png) · [실행 기록](../../features/canvas-ade/evidence/image-handoff.json)

## 연결 직후 가시성 문제

[기존 간격으로 편집기만 보인 실패 사례](failure.png) · [실행 기록](../../features/canvas-ade/evidence/paired-layout-before.json)

## 도구별 상태 검사에서 발견한 문제

 · [실행 기록](../../features/canvas-ade/evidence/ux-audit-before.json)

## 같은 프로젝트에서 오브젝트 연결과 변경 이력 추적

[모델·셰이더](journey-inspection.png) · [권한을 받은 코드 변경 제안](journey-review.png) · [플레이 입력](journey-stage.png) · [별도 편집기·HP 계측](journey-live.png) · [에이전트가 제안한 조건](journey-conditions.png) · [같은 시드 비교](journey-trials.png) · [실제 실패 재생](journey-loss.png) · [결정과 이유](journey-adoption.png) · [재열기·동일 조건](journey-reopened.png) · [실행 기록](../../features/canvas-ade/evidence/linked-journey.json)

## ADE 확대 단계와 입력 대상 점검

[기록 범위](audit-history.png) · [실행 문서](audit-document.png) · [자료별 권한](audit-agent.png) · [실행 흐름](audit-workflow.png) · [검사 선택](audit-verification.png) · [실험 조건](audit-simulation.png) · [함수](audit-formula.png) · [앱 내보내기](audit-application.png) · [영상과 소리](audit-timeline.png) · [기획](audit-planning.png) · [데이터](audit-laboratory.png) · [공간](audit-architecture.png) · [기기](audit-devices.png) · [확장 보관함](audit-marketplace.png) · [실행 기록](../../features/canvas-ade/evidence/ux-27.json)

## 한 번의 Tab으로 버전 범위에 진입

[검색과 다중 선택](history-scope.png) · [실행 기록](../../features/canvas-ade/evidence/history-scope.json)

## 채널 전달과 동작 줄이기

[동작을 줄인 상태의 그래프](motion-reduced.png) · [실행 기록](../../features/canvas-ade/evidence/delivery-motion.json)

## 기존 선의 한쪽만 바꾸기

[입력을 옮기는 중](rewire-preview.png) · [새 출력 선택](rewire-keyboard.png) · [옮긴 선과 새 그래프](rewire-result.png) · [실행 기록](../../features/canvas-ade/evidence/rewire.json)

## 연결 수정과 개인 권한

[다른 사용자가 본 새 원본과 승인 대기](team-rewired.png) · [실행 기록](../../features/canvas-ade/evidence/team-rewire.json)

## 좁은 작업 공간과 키보드

[함수 입력](field-390.png) · [목표와 자료](narrow-agent.png) · [자료별 읽기 허용](narrow-permissions.png) · [슬래시 메뉴](narrow-commands.png) · [굵게 서식](narrow-bold.png) · [한글 입력](narrow-writing.png) · [기록 선택](narrow-history.png) · [함수 그래프](narrow-math.png) · [3D 보기](narrow-model.png) · [도면 조작](narrow-architecture.png) · [요구사항](narrow-planning.png) · [영상 편집](narrow-timeline.png) · [강제 대비](graph-1024.png) · [터치 확장](graph-390.png) · [기본 배율](viewport-1440.png) · [실행 기록](../../features/canvas-ade/evidence/responsive.json)

## 작업 중 화면 크기 변경

[가로 창의 자료 선택](rotate-agent-844.png) · [가로 창에서 입력](rotate-document-844.png) · [세로 창으로 복귀](rotate-document-390.png) · [실행 기록](../../features/canvas-ade/evidence/rotation.json)

## 301개 오브젝트와 201개 연결

[입력과 수신](density-near.png) · [반대편 측정기](density-far.png) · [실행 기록](../../features/canvas-ade/evidence/dense-canvas.json)

## 일반 3D 오브젝트에서 내 파일로 시작

[새 3D 공간](model-new.png) · [모델 중복 거부](model-drop-error.png) · [glTF와 BIN](model-first-drop.png) · [실행 기록](../../features/canvas-ade/evidence/model-import.json)

## 이미지 가져오기와 원본 보존

[이미지 두 장 드롭 시 변경 거부](art-first-drop.png) · [실행 기록](../../features/canvas-ade/evidence/art-import.json)

## 명령 검색과 권한 변경

[보기 전용일 때의 검색 결과](viewer-commands.png) · [실행 기록](../../features/canvas-ade/evidence/command-viewer.json)

[같은 사유가 반복되던 화면](viewer-commands-before.png) · [도구 위치 개선 전](tools-position-before.png) · [강제 색상 경계 개선 전](tools-contrast-before.png)

## 오브젝트 추가 메뉴의 위치와 강제 색상

[1440px](tools-1440.png) · [1024px 강제 색상](tools-1024.png) · [390px 터치](tools-390.png) · [고대비에서 방향키로 두 번째 항목 선택](contrast-commands.png) · [실행 기록](../../features/canvas-ade/evidence/responsive-tools.json)

## 연결 중 터치 취소와 원위치 복귀

[좁은 캔버스 끝으로 연결점 이동](touch-edge.png) · [실행 기록](../../features/canvas-ade/evidence/touch-recovery.json)

## 확장 인스펙터의 조작 권한과 포커스

[독립 인스펙터와 원래 매개변수](inspector-command.png) · [명시적 승인 뒤 두 관측 경로](inspector-granted.png) · [실행 기록](../../features/canvas-ade/evidence/inspector-command.json)

## 두 검색 진입점과 작업 위치 복귀

[빠른 명령에서 함수 검색](command-find.png) · [오브젝트 추가에서 같은 검색](command-add.png) · [3D 편집기의 파일 열기 초점](command-result.png) · [실행 기록](../../features/canvas-ade/evidence/command-search.json)

## 연결을 놓기 전과 포트 선택 대기

[새 연결을 끌어 화면 밖 대상 찾기](reach-connection.png) · [놓은 지점의 입력 두 가지](reach-options.png) · [원래 연결이 유지되는 끝점 이동](reach-rewire.png) · [실행 기록](../../features/canvas-ade/evidence/edge-pan.json)

[첫 실행의 대상과 멀리 떨어진 선택 메뉴](reach-options-before.png) · [당시 실패](../../features/canvas-ade/evidence/reach-options-before.json) · [인스펙터 권한과 확장 아홉 종류](../../features/canvas-ade/evidence/catalog-final.json)

[시간축을 축소할 때의 실제 미리보기](levels-timeline-overview.png) · [원래 파일명과 해시](../../features/canvas-ade/evidence/levels-timeline.json)

## 고대비 및 터치 화면 재확인

[강제 색상 모드의 손잡이와 선](contrast-rail.png) · [실행 기록](../../features/canvas-ade/evidence/contrast-recovery.json)

## 순환이 될 경로와 정상적인 연결

[새 선의 순환 경고](cycle-draft.png) · [끝점 교체 중 순환 경고](cycle-rewire.png) · [수정 가능한 두 입력](cycle-recovery.png) · [실행 기록](../../features/canvas-ade/evidence/cycle-picker.json)

## 값 전달을 유지하는 동작 설정

[장치별 동작 줄이기 상태](motion-device.png) · [실행 기록](../../features/canvas-ade/evidence/motion-preference.json)

[트랙이 사라졌던 원본](contrast-rail-before.png) · [이전 환경과 원본 해시](../../features/canvas-ade/evidence/touch-recovery.json) · [수정한 화면](contrast-rail.png)

## 동작 설정과 메트릭을 분리한 게임 화면

[장치 설정을 켠 대기 화면](idle-reduced.png) · [실행 기록](../../features/canvas-ade/evidence/playback-preference.json)

## 작업 공간을 넓히고 제자리로 돌아오기

[기본 도구 3개](compact-tools.png) · [도구 숨김](canvas-only.png) · [값 조절](canvas-adjust.png) · [패널 복귀](canvas-return.png) · [실행 기록](../../features/canvas-ade/evidence/quiet-workspace.json)

## 새 캔버스에서 데이터 연결하기

- [390px 최초 화면의 잘림](first-390-before.png), [768px 불필요한 사이드바](first-768-before.png), [화면 축소 후 가림](first-sidebar-before.png), [문서함의 가림](first-home-before.png), [이름보다 앞선 연결선](first-search-before.png), [선의 이전 위치](first-path-before.png). [실패 입력과 좌표](../../features/canvas-ade/evidence/first-use-before.json).
- [360](first-360.png) · [390](first-390.png) · [두 끝점](first-wire-390.png) · [도구 숨김](first-only-390.png) · [768](first-768.png) · [1024](first-1024.png) · [1440](first-1440.png). [같은 이름의 연결선 찾기](first-path.png) · [저장한 사이드바](first-sidebar-wide.png) · [좁아진 창](first-sidebar-limited.png).
- [반지름과 넓이](first-react.png) → [이번 실행의 전달 방향 선택](first-react-review.png) → [별도 메트릭](first-react-value.png). [가로 검토](first-review-1440.png) · [결과](first-value-1440.png). [36건과 화면 SHA-256](../../features/canvas-ade/evidence/first-use.json).


## 팀 메트릭의 연결 방향 검토

[개별 데이터 연결 허용](team-review-data.png) · [실행 기록](../../features/canvas-ade/evidence/navigator-and-grants.json)

## 템플릿 선택

[중복 제목과 어두운 배경](template-before.png) · [터치 너비](template-phone.png) · [넓은 창](template-desktop.png) · [키보드와 움직임 줄이기 검사](../../features/canvas-ade/evidence/template-preview.json). 활성 게임이나 HTML을 열지 않은 개인 캔버스 목록이다.
