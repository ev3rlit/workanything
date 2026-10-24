# 최소 Electron 정상 종료 비교

[요약](../2026-10-21-desktop-quit-control.json)의 원본 네 건과 실행 소스를 보존한다. 제품의 저장·협업·native 종료 통과 근거로 집계하지 않는다.

| 실행 | 준비/실제 실행 | 결과 |
| --- | --- | --- |
| ab731307 | Framework 전체SHA 비교에서 중단, 앱0회 | setup failure 원본 보존 |
| 2ad7b529 | Framework 전체SHA 비교에서 중단, 앱0회 | setup failure 원본 보존 |
| bcb9fd51 | UUID·정규화SHA 일치 후 최소창3회 | 약2249/732/1872ms 정상 종료 |
| e878ca3f | helper호출시간 포함12초·관측helper정리검사 추가, 최소창3회 | 약1603/2196/1567ms 정상 종료 |

앞선 두 전체 Framework SHA 실패는 별도ASAR 내용과 코드 서명의 차이를 비교 조건이 고려하지 못한 준비 실패다. 이를 native 종료 실패나 앱 실행으로 세지 않는다. 후속은 실제 서명 앱을 바꾸지 않고, 분리한 비실행 .data 사본에서 공식 codesign으로 서명을 제거한 뒤 메모리 비교 버퍼에서 공식34byte ASAR digest 슬롯만 정규화했다. 실제 두 Framework의 원본SHA불변·동일UUID·정규화SHA일치를 각각 기록했다. 대형 Framework나 수정된 실행 파일을 이 근거 폴더에 배포하지 않는다.

bcb9fd51의12초 wait는AppKit helper 반환 뒤 시작했고 exitMs는helper호출직전부터측정했다. e878ca3f는호출직전부터총12초로남은시간을계산하고exitMs<=12000도확인했다. 이어서종료전에관측한정확helper PID만private bundle정체성을확인하여3초한도안에남지않음을검사했다. 재사용PID·다른앱을정리하지않는다. 두통과실행모두강제정리기록이없고전용profile/package를제거했다.

Control은data: URL의기본창과sandbox renderer만사용한다. 제품HTTP origin, persist:workanything partition, Yjs/IndexedDB 문서, shader작업량과Rust서버는실행하지않는다. 일반Chromium내부서비스까지없다는뜻은아니다. Node inspector/CDP/app.exit/GPU·sandbox비활성화/OS권한변경은사용하지않았다. 관측한시스템부하와메모리는상황자료이며원인·성능인과로단정하지않는다.

[기존 제품의 미해결 tail](../2026-10-21-desktop-scope-followup.json)과[정확 dSYM 관측](../desktop-quit-native-trace-2026-10-21/symbolication/interpretation.json)을 유지한다. 최소창의6회성공은WorkAnything종료원인이나간헐지연해결을증명하지않는다. 후속실패가없어sample분기는실행되지않았다.

각 raw/source/log는manifest의exactCopyOf와byte/SHA256이일치한다. 마지막runner는완료시sourceHashes와현재동결파일일치를먼저확인해복사했다. upstream/은사용한공식Packager설치파일과BSD-2-Clause LICENSE의원문이며제품에복사하지않았다.
