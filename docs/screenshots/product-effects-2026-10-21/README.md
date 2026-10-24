# 그라디언트·Shader·기본 효과 실제 화면

[실행 보고서](../../design/evidence/2026-10-21-effects.json)의 두 경로와 대응한다. 모든 이미지는 격리 테스트의 실제 생산 웹/macOS 앱 원본 복사이며 원본 경로·SHA-256은 [manifest](manifest.json)에 기록했다. 기존 화면·실패 근거는 덮어쓰지 않았다.

- [macOS 앱의 5종 paint와 기본 스타일](native-paints-and-styles.png): 실제 동일 문서·다른 참여자와 paint 픽셀 비교.
- [두 사용자 Shader/원문](two-users-shader.png): 공유 source와 장치별 preview를 구분한다.
- [스크립트 없는 정적 HTML](finite-html-export.png): 유한 PNG와 과거 캡처 고지를 포함한다.
- [실제 인증 첨부·폰트와 작업 상한](authenticated-assets-and-budget.png): Inter 글자·인증 이미지·상속 theme와 9번째 고급 fill 거부. 고정 300×65 텍스트 상자의 다음 줄은 clip되므로 전체 문구 가시성을 주장하지 않는다.
- [명시적으로 저장한 전체 오브젝트 PNG](explicit-authenticated-frame.png): 외부 자산을 embedding한 회전 전 오브젝트 bounds 내부 캡처.
- [outside stroke native 합성](outside-stroke-native.png): 실제 16px margin의 화면 표본이며 무한 visual bounds 계산을 뜻하지 않는다.

화면 QA에서 원문·속성/오류 안내의 가독성과 paint 표시를 확인했다. Windows/Linux native·물리 OS IME·모든 GPU 색 관리·전체 디자인 renderer 동등성은 이 캡처로 검증하지 않는다.
