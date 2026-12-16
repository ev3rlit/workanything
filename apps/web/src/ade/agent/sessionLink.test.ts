import { describe, expect, it } from "vitest";
import { sessionLink } from "./sessionLink";
describe("private ADE session target", () => {
  it("keeps the conversation and local session fragment", () => {
    expect(sessionLink("https://example.org/thread/abc#latest")).toBe(
      "https://example.org/thread/abc#latest",
    );
    for (const host of ["localhost", "127.0.0.1", "[::1]"])
      expect(sessionLink("http://" + host + ":4780/#s")).toBe(
        "http://" + host + ":4780/#s",
      );
  });
  it("does not store malformed, mixed-content, credential or script links", () => {
    for (const value of [
      "https://",
      "file:///tmp/a",
      "http://localhost.test",
      "https://u:p@host",
      "javascript:open()",
      "https://a b",
      "https://a\\b",
      "http://127.0.0.1@example.org",
    ])
      expect(sessionLink(value)).toBeUndefined();
  });
});
