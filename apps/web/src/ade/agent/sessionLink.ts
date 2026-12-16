/** An external chat session is private to this user, workspace, canvas and card. */
export function sessionLink(raw: string): string | undefined {
  if (!/^https?:\/\//i.test(raw) || raw.length > 2048 || /[\s\\]/.test(raw))
    return;
  try {
    const url = new URL(raw);
    if (url.username || url.password) return;
    if (
      url.protocol === "https:" ||
      (url.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
    )
      return url.href;
  } catch {
    // Keep a partially typed address in the field only.
  }
}
