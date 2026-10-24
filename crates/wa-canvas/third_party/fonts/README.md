# 작은 폰트 회귀 fixture

`demo.ttf`는 ttf-parser 0.25.1의 `tests/fonts/demo.ttf` 원본(400바이트)이다. 해당 패키지의 MIT·Apache-2.0 고지 원본을 함께 보존한다. 출처·파일 크기·SHA-256은 `source-lock.json`에 고정했다.

`demo.woff`와 `demo.woff2`는 같은 테이블을 각각 WOFF1 zlib·WOFF2 Brotli의 null transform 컨테이너로 포장한 파생 fixture다. `task rust:font:fixtures`로 재생성한다. 재생성 도구만 Python 표준 라이브러리와 로컬 `brotli` CLI를 사용한다. 제품의 폰트 변환과 자동 회귀 테스트는 이 CLI에 의존하지 않는다.

이 fixture는 실제 압축 해제·TTF 파싱·glyph 매핑과 metrics 왕복을 검증한다. 모든 글리프·복잡한 shaping·CJK·상용 폰트의 검증 근거로 사용하지 않는다.
