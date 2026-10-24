# 제목 바 없는 오브젝트 본문 클릭 선택 수정

2026-10-24 macOS ARM64의 실제 Electron 개발 창을 별도 프로필로 실행했다. 기존 개인 문서와 패키지는 사용하지 않았다. [원인·수정·검증 범위](../../design/object-chrome.md)를 함께 읽는다.

- [실행 중인 터미널 선택·입력](complete/terminal-selected-input.png): 선택 해제 후 PTY 화면을 클릭해 선택 외곽선과 이동 손잡이를 표시하고, 초점을 유지한 채 실제 셸 명령을 입력해 결과를 받았다.
- [Mermaid 확대 화면 선택](complete/mermaid-selected.png): 선택 해제 후 확대 읽기 버튼과 확대된 본문을 클릭해 선택을 복구했다.
- [격리 iframe 입력 표면](complete/iframe-selected.png): sandbox iframe fixture에 초점을 두고 부모 오브젝트 선택과 프레임 내부 입력을 확인했다. 실제 확장 패키지의 설치·전체 수명 검증은 아니다.
- [섹션 테두리 선택](complete/section-selected.png): 제목 바 없이 섹션의 보이는 아래쪽 테두리를 클릭해 선택했다. 이어서 앞에 있는 섹션 뒤의 입력 표면도 직접 선택했다.

[최종 실행 결과](../../../.analysis/object-selection/1792825293445/result.json)와 [확인 스크립트](../../../.analysis/object-selection/1792825293445/source.mjs)를 보존한다. 클릭 선택·터미널 입력 초점과 실행 결과를 확인한 증거이며 Windows/Linux·전체 협업이나 배포 패키지 검증을 뜻하지 않는다. iframe 보완 전의 [터미널](terminal-selected-input.png)·[Mermaid](mermaid-selected.png), 섹션 보완 전의 [터미널](terminal-selected-final.png)·[Mermaid](mermaid-selected-final.png)·[iframe](iframe-selected-final.png) 원본도 보존한다.
