# 제품 배포 고지

`micromark-util-decode-string-2.0.1/`, `micromark-util-normalize-identifier-2.0.1/`는 기존 Markdown 의존성에 설치되어 있던 MIT 유틸리티의 라이선스 원문이다. 이스케이프·문자 엔티티·참조 링크 이름을 기존 CommonMark 의미대로 표시하기 위해 같은 버전을 직접 의존성으로 선언했다. 원문 Y.Text를 디코딩한 값으로 덮어쓰지 않으며 표시층에서만 사용한다.

`codemirror-lang-markdown-6.5.0/`, `codemirror-language-6.13.1/`, `codemirror-lang-html-6.4.12/`, `codemirror-lang-css-6.3.1/`, `lezer-markdown-1.8.1/`, `lezer-html-1.3.13/`, `lezer-css-1.3.9/`는 2026-10-24 문서의 즉시 Markdown 편집에 사용한 직접 의존성 및 새 전이 의존성의 MIT LICENSE 원문이다. 실제 설치 파일에서 수정 없이 보관했으며 package-lock에 버전·integrity를 고정한다. [구현 선택과 실행 근거](../../docs/design/markdown-inline.md)를 함께 확인한다.

`percent-encoding-2.3.2/`는 MIT 또는 Apache-2.0의 원문 고지다. 이미 Rust workspace에 고정된 2.3.2(MSRV 1.51)를 서버의 직접 의존성으로 선언해 개인 확장 URI의 UTF-8 오브젝트 ID를 해석한다. 직접 percent decoder를 작성하지 않으며 정상 URI 문자열을 기존 공통 ID로 복원한다.

`ajv-8.20.0/`, `ajv-formats-3.0.1/`, `fast-deep-equal-3.1.3/`, `json-schema-traverse-1.0.0/`, `require-from-string-2.0.2/`는 MIT, `fast-uri-3.1.9/`는 BSD-3-Clause 고지다. 2026-10-23 개인 문서의 로컬 JSON Schema 검증에 추가한 잠긴 npm 의존성과 그 직접 전이 의존성의 실제 LICENSE를 수정 없이 보관한다. [Ajv 공식 지원 문서](https://ajv.js.org/json-schema.html)와 설치된 manifest를 확인했다. 검증은 별도 Web Worker에서 제한 시간·크기·외부 참조 금지를 적용하며 라이선스 보관만으로 실행 검증을 대체하지 않는다.

`object_store-0.14.2/`는 Cargo.lock에 고정한 Apache Arrow Object Store 0.14.2 배포의 LICENSE.txt·NOTICE.txt 원문이다. [원본 태그](https://github.com/apache/arrow-rs-object-store/tree/v0.14.2), [공식 manifest](https://github.com/apache/arrow-rs-object-store/blob/v0.14.2/Cargo.toml)를 확인했으며 설치된 crate의 해당 파일을 수정 없이 복사했다. runtime image와 후속 desktop package의 고지 폴더에 포함한다.

`postcss-8.5.31/`, `postcss-value-parser-4.2.0/`, `svgpath-2.6.0/`는 실제 설치한 npm package의 MIT LICENSE 원문이다. HTML/CSS 가져오기에는 PostCSS AST와 value-parser를 사용하며 외부 플러그인을 실행하지 않는다. SVG에는 기존 svgpath의 변환·shorthand·arc 해석을 재사용한다. [PostCSS](https://github.com/postcss/postcss), [value-parser](https://github.com/postcss/postcss-value-parser), [svgpath](https://github.com/fontello/svgpath)의 공식 API와 로컬 manifest·고지를 확인했다. 브라우저 빌드 호환성과 실제 가져오기 동작의 검증은 해당 실행 결과와 구분한다.

이 폴더의 존재를 모든 전이 의존성·웹 자산의 라이선스 검토가 끝났다는 뜻으로 해석하지 않는다. 웹 번들의 자체 고지와 Electron/Chromium 고지는 각 배포 경로를 유지한다. 별도 `deploy/testing/minio.Dockerfile`의 MinIO/mc는 AGPL-3.0 source로 만든 격리 검증 fixture이며 제품 runtime에 링크하거나 포함하지 않는다.

`image-0.25.10/`, `roxmltree-0.21.1/`와 선택한 PNG·WebP·JPEG decoder의 고지는 설치한 crate 원문이다. `image`는 기본 feature를 끄고 PNG/JPEG/WebP만, `roxmltree`는 `std`만 사용한다. image는 Rust 1.88, roxmltree는 1.60 이상이며 제품 workspace의 최소 Rust 1.88에서 빌드한다. MIT 또는 Apache-2.0 선택 조건과 zune의 원래 MIT/Apache/Zlib 파일을 보존한다.

`url-2.5.8/`은 기존 HTTP dependency lock에 있던 URL parser의 MIT/Apache-2.0 원문이다. 코드 참조의 공유 HTTPS URL 검증에 같은 버전을 core 직접 의존성으로 재사용했으며 별도 URL parser를 구현하지 않았다.

`rembg-2.0.80/`(MIT), `vtracer-0.6.12/`(MIT 또는 Apache-2.0), `onnxruntime-1.31.0/`(MIT 및 ThirdPartyNotices), `scikit-image-0.26.0/`(파일별 BSD/MIT 고지)는 선택 설치한 CPU 도구의 원문이다. Python·ONNX runtime·가중치는 서버/데스크톱 기본 배포에 포함하지 않는다. `scripts/media/requirements.lock`은 실제 Python 3.13 macOS arm64 환경의 30개 전이 버전과 배포 파일 hash를 고정한다. 이 고정은 다른 플랫폼에서 실제 실행했다는 근거가 아니다. U2Netp 가중치의 출처·검증 hash와 설치 경계는 운영 문서의 선택 미디어 절을 따른다. 재수집용 `scripts/media/notices.py`는 2026-10-24 미사용 도구 정리에서 제거했다. 보관된 원문 고지를 유지하며 전체 Python 환경의 재배포 감사 완료를 뜻하지 않는다.

`semver-7.8.5/`는 ISC, `lib0-0.2.119/`와 개발용 `types-semver-7.8.0/`는 MIT LICENSE 원문이다. 기존 lock/설치에 있던 SemVer parser·비교와 Yjs 생태계의 SHA-256을 개인 확장 registry의 정확한 버전 선택·원문 리비전 경계에 재사용하고 웹 직접 의존성으로 고정했다. 새로운 버전 parser나 암호학적 hash 구현을 제품에서 직접 작성하지 않았다. schema 검증은 기존 Ajv Worker, migration은 기존 fast-json-patch를 재사용한다.
