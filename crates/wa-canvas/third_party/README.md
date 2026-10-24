# 보존한 제3자 소스와 라이선스

`cssparser` 0.35.0은 MPL-2.0 라이선스다. CSS Syntax 파서를 수정 없이 Cargo 의존성으로 사용한다. 원본 패키지와 라이선스를 이 디렉터리에 보존한다.

- 원본: https://crates.io/api/v1/crates/cssparser/0.35.0/download
- 소스 저장소: https://github.com/servo/rust-cssparser
- 패키지: `cssparser-0.35.0.crate`
- 패키지 SHA-256: `4e901edd733a1472f944a45116df3f846f54d37e67e68640ac8bb69689aca2aa`
- 라이선스 원문: `cssparser-MPL-2.0.txt`
- 제품 코드로 복사하거나 변경한 cssparser 소스 파일: 없음

제품 바이너리를 재배포할 때 이 고지·라이선스와 같은 버전의 소스 제공 경로를 포함한다. WorkAnything 자체 Rust 소스와 다른 의존성 전체가 MPL로 바뀐다는 뜻은 아니다. 실제 패키징 포함 여부는 배포 검증에서 따로 확인한다.

함께 채택한 `csscolorparser` 0.9.0은 MIT OR Apache-2.0(MSRV1.85), `rquickjs` 0.9.0은 MIT(MSRV1.81)다. QuickJS는 사용자 문서의 JavaScript를 제한된 별도 worker에서 계산하는 엔진으로만 연결하며, std/os·module loader·동적 native library·파일·네트워크·기기 IPC를 제공하지 않는다. 잠긴 package·QuickJS 원본과 개별 라이선스는 Cargo.lock 및 다운로드한 crate archive의 원본을 따른다.
