const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
function endpoint(value) {
  const url = new URL(String(value));
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !["", "/"].includes(url.pathname)
  )
    throw new Error(
      "계정정보·query·하위 경로가 없는 서버 기본 URL이 필요합니다.",
    );
  if (url.protocol === "http:" && !LOCAL_HOSTS.has(url.hostname))
    throw new Error(
      "원격 서버는 HTTPS URL을 사용하세요. HTTP는 loopback에서만 허용합니다.",
    );
  return url.origin;
}
function navigable(value) {
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" ||
      (url.protocol === "http:" && LOCAL_HOSTS.has(url.hostname))
    );
  } catch {
    return false;
  }
}
function quote(value) {
  return process.platform === "win32"
    ? `'${String(value).replaceAll("'", "''")}'`
    : `'${String(value).replaceAll("'", "'\\''")}'`;
}
function cliCommand(binary, url) {
  return `${process.platform === "win32" ? "& " : ""}${quote(binary)} --server ${quote(endpoint(url))} project list`;
}
function personalCliCommand(binary, dataDir, keyFile) {
  return `${process.platform === "win32" ? "& " : ""}${quote(binary)} --local-owner ${quote(dataDir)} --personal-secret-file ${quote(keyFile)} project list`;
}
module.exports = { endpoint, navigable, cliCommand, personalCliCommand };
