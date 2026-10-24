const postgresTls: Record<string, string> = {
  disable: "disabled",
  require: "required",
  "verify-ca": "verifyCa",
  "verify-full": "verifyFull",
};

export function normalizeDatabaseDsn(raw: string, engine: string) {
  const dsn = raw.trim();
  let url: URL;
  try {
    url = new URL(dsn);
  } catch {
    throw new Error("DB 연결 URL 형식을 확인하세요.");
  }
  const protocols =
    engine === "postgres" ? ["postgres:", "postgresql:"] : ["mysql:"];
  if (!protocols.includes(url.protocol) || !url.hostname || url.hash)
    throw new Error(
      "선택한 DB 종류에 맞는 호스트가 포함된 연결 URL을 입력하세요.",
    );
  if (!url.search) return { dsn };
  if (
    engine !== "postgres" ||
    [...url.searchParams.keys()].some((key) => key !== "sslmode")
  )
    throw new Error(
      "URL의 추가 연결 옵션은 지원하지 않습니다. 옵션을 제거하고 TLS는 아래에서 설정하세요.",
    );
  const values = url.searchParams.getAll("sslmode");
  const tls =
    values.length === 1 && Object.hasOwn(postgresTls, values[0])
      ? postgresTls[values[0]]
      : undefined;
  if (!tls)
    throw new Error(
      "sslmode는 disable, require, verify-ca, verify-full 중 하나를 한 번만 지정하세요.",
    );
  url.search = "";
  return { dsn: url.toString(), tls };
}
