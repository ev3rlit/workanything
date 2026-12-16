# 캔버스 직접 조작과 빠른 생성

[인수표](../../features/canvas-ade/acceptance.md) · [제품 동작](../../features/canvas-ade/ux.md)

2026-12-16 KST. macOS의 독립 루프백 서버에서 새 개인 작업을 열어 Playwright Chromium으로 입력했다. 실행별 화면과 입력 근거를 구분한다.

## 천문항 · C++ 3D 레벨

[실행과 조작](../../features/canvas-ade/solstice.md) · [43초 영상](solstice.mp4) · [세 캔버스가 담긴 .wa](../../../examples/solstice/Solstice.wa)

[개인 캔버스 재열기](solstice-canvas.png) · [다리 위 걷기](solstice-bridge.png) · [천구의 야경](solstice-orrery.png) · [조명과 측정값](solstice-study.png) · [네 시점 동시 실행](solstice-four.png)

다섯 이미지는 별도 프로필의 [macOS arm64 패키지](../../features/canvas-ade/evidence/solstice-packaged.json)에서 실시간 Metal 텍스처를 Electron이 합성한 화면이다. [4K 원본](solstice-native-4k.jpg)은 C++ 렌더러에서 출력한 한 장이다. [오프라인 미리보기](solstice-offline.png)는 Chromium에서 네트워크를 끄고 재열기한 정지 화면이다.

[영상 기록](../../features/canvas-ade/evidence/solstice-video.json)은 예제 한 창만 대상으로 했다. 캔버스 이동과 확대, 전체 화면에서 비행, 야경과 등대, 상공과 해협, 캔버스 복귀와 네 시점 동시 재생 순으로 실제 구간을 잘라 연결했다. 1440×810, 30fps, H.264, 1,298프레임이다. 선택한 원본 구간에서 인접 프레임의 가장 긴 간격은 49.09ms였다. 성능은 녹화하지 않은 별도 실행에서 측정했다.

## 연결선과 이동

[이전 화면](signals-before.png) · [기본 보기](signals-rest.png) · [호버](signals-hover.png) · [관련 선만 보기](signals-related.png) · [실행 결과](../../features/canvas-ade/evidence/direct-manipulation.json)

주파수에서 파동을 거쳐 파형으로 연결한 같은 템플릿이다. 마우스를 대면 이동점과 연결점이 보인다. 마지막 화면에도 채널 두 개가 존재한다. 선택·호버하지 않은 동안 선을 숨기는 설정으로 촬영했다. 화면은 개발 서버 실행 결과이며 패키징된 앱의 화면과 구분한다.
## 생성과 직접 조작

[검색](find-value.png) · [숫자·범위·함수·그래프·색](values.png) · [1440px 템플릿](template-wide.png) · [390px 템플릿](template-narrow.png) · [3D 회전](model-rotate.png)

[생성 검사](../../features/canvas-ade/evidence/creation-entry.json)에서 도구를 선택하기 전과 실제 입력 결과를, [뷰포트 검사](../../features/canvas-ade/evidence/focus-viewports.json)에서 예제 모델의 수평 회전과 Esc 복구를 확인했다. 이 화면은 선택 설정과 첫 화면 여백을 추가 조정하기 전의 비교 기준이다.

## 빈 캔버스에서 만들기

[22초 조작 영상](connect.mp4) · [완성 화면](connected.png) · [입력과 파일 해시](../../features/canvas-ade/evidence/connect-video.json) · [첫 회의 화면](from-blank.png)과 [검사](../../features/canvas-ade/evidence/capture-entry.json)

제품 빌드 3d466f56. 1440×900 Chromium에서 `0.5..4`와 `y = sin(a*x)`를 차례로 입력했다. 출력점을 그래프의 입력 a에 연결하고 도구를 숨긴 다음 드래그와 실행 취소를 기록했다. Playwright가 동영상에 포인터를 표시한다. 첫 녹화는 추적 기능과 영상 입력 크기가 달라 여백이 생겼다. 같은 동작을 추적 기능을 끄고 다시 촬영해 60fps H.264로 인코딩했다. 녹화 프레임률로 제품의 렌더링 성능을 판단하지 않는다.

[도형 검색](find-circle.png) · [값과 범위](parameter-options.png) · [연결 그래프](quick-graph.png) · [데스크톱 숫자](desktop-number.png) · [데스크톱 단위 설정](desktop-unit.png) · [원본 검색](source-asset.png)

앞 두 개는 [개발 빌드](../../features/canvas-ade/evidence/compact-controls.json), 그래프는 [제품 웹](../../features/canvas-ade/evidence/browser-storage-entry.json)이다. 마지막 세 개는 [개인 프로젝트의 숫자](../../features/canvas-ade/evidence/electron-direct-entry.json)와 [이미지 원본](../../features/canvas-ade/evidence/original-image-roundtrip.json)을 확인한 Electron에서 찍었다.

## 실제 콘텐츠와 연결선 배치

[표 본문 변경 후](template-light.png) · [세로 배치의 선 겹침](template-collisions.png) · [경로 변경 후](template-routed.png) · [1440px](wide-creator.png) · [390px](narrow-creator.png)

마지막 두 화면은 새 게임 개발 템플릿이다. 캔버스의 기획서·표·제작자·실험실·코드와 별개로 게임 오브젝트 안에는 실행 장면이 보인다. 기기 크기에 따라 최초 배치만 정한다. 이 화면은 [편집 전 크기 및 가림 검사](../../features/canvas-ade/evidence/browser-storage-entry.json)의 자료다.

## 편집기의 위치와 확대

[1440px 제자리 편집](inline-agent.png) · [390px 창 안에서 확대](phone-agent.png) · [1024px 검색 후 개별 편집](inline-simulation.png)

[같은 검사를 두 번씩 실행](../../features/canvas-ade/evidence/opening-search.json)했다. 큰 화면에서는 에이전트가 옆의 기획서와 표를 유지한다. 작은 화면에서는 편집한 뒤 Esc로 원래 배율에 돌아온다. 실험실의 임시 편집 크기를 .wa에 저장하지 않는다.

## C++·Metal 장면을 실제 캔버스에 표시

[한 개](metal-single.png) · [1080p 네 개](metal-four.png) · [이동·확대·축소와 동시 재생 영상](metal-canvas.mp4) · [실행 조건과 측정 결과](../../features/canvas-ade/metal-canvas.md)

테스트용 개인 프로젝트를 연 Electron 창에서 직접 녹화했다. 1376×856, 30 FPS, 400프레임, 13.33초 H.264다. 녹화는 성능 시험과 분리했고 시연 영상의 프레임 수로 성능을 계산하지 않았다.
