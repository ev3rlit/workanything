const RELEASES_URL =
  "https://github.com/ev3rlit/workanything-releases/releases";
const API_URL =
  "https://api.github.com/repos/ev3rlit/workanything-releases/releases/latest";

function parseVersion(value) {
  const match =
    /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.exec(
      value,
    );
  return (
    match && { parts: match.slice(1, 4).map(BigInt), prerelease: !!match[4] }
  );
}

function newerStable(current, latest) {
  const a = parseVersion(current),
    b = parseVersion(latest);
  if (!a || !b || b.prerelease) return false;
  for (let i = 0; i < 3; i++) {
    if (a.parts[i] !== b.parts[i]) return b.parts[i] > a.parts[i];
  }
  return a.prerelease;
}

async function checkForUpdate(current, request = fetch) {
  const response = await request(API_URL, {
    headers: { Accept: "application/vnd.github+json" },
    signal: AbortSignal.timeout(10000),
    redirect: "error",
  });
  if (response.status === 404) return null; // No stable release yet.
  if (!response.ok)
    throw new Error("업데이트를 확인하지 못했습니다. 잠시 후 다시 시도하세요.");
  const release = await response.json();
  if (
    release.draft ||
    release.prerelease ||
    typeof release.tag_name !== "string" ||
    !newerStable(current, release.tag_name)
  )
    return null;
  return {
    version: release.tag_name.replace(/^v/, ""),
    url: `${RELEASES_URL}/tag/${encodeURIComponent(release.tag_name)}`,
  };
}

module.exports = { RELEASES_URL, newerStable, checkForUpdate };
