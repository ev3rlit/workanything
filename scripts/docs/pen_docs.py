#!/usr/bin/env python3
"""Archive public Pen docs for local analysis; publish provenance metadata only.

Usage: task docs:pen:fetch | task docs:pen:verify
No downloaded scripts, embedded instructions, or application code are executed.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import posixpath
import re
import sys
import time
from collections import deque
from datetime import datetime, timezone
from html.parser import HTMLParser
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import unquote, urljoin, urlsplit, urlunsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from urllib.robotparser import RobotFileParser

ROOT = Path(__file__).resolve().parents[2]
BASE = "https://docs.pen.dev/"
HOST = "docs.pen.dev"
AGENT = "WorkAnythingDocsArchive/1.0"
DESTINATION = ROOT / "docs/reference/pen-dev"
MAX_BYTES = 8 * 1024 * 1024


def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def canonical(href, base=BASE):
    """Return one HTTPS documentation URL, dropping query/hash and asset routes."""
    parts = urlsplit(urljoin(base, href.strip()))
    if parts.scheme not in {"http", "https"} or parts.hostname != HOST:
        return None
    if parts.username or parts.password or parts.port not in {None, 80, 443}:
        return None
    path = posixpath.normpath("/" + parts.path.lstrip("/")).rstrip("/") or "/"
    segments = unquote(path).lower().split("/")
    if any(segment in {"_next", "_static", "assets", "images", "fonts", "search",
                       "api", "cdn-cgi", ".git"} for segment in segments):
        return None
    suffix = Path(segments[-1]).suffix
    if suffix and suffix not in {".html", ".htm"}:
        return None
    return urlunsplit(("https", HOST, path, "", ""))


class Page(HTMLParser):
    """Extract article/main text, with body fallback, without executing HTML."""
    SKIP = {"script", "style", "svg", "nav", "footer", "aside", "noscript", "template"}
    VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link",
            "meta", "param", "source", "track", "wbr"}
    BLOCK = {"p", "div", "section", "article", "main", "h1", "h2", "h3", "h4",
             "h5", "h6", "li", "pre", "table", "tr", "blockquote", "br"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.stack, self.links, self.title = [], set(), []
        self.body, self.main, self.article = [], [], []
        self.updated = None

    def add(self, text):
        if not any(tag in self.SKIP for tag in self.stack):
            self.body.append(text)
            if "main" in self.stack:
                self.main.append(text)
            if "article" in self.stack:
                self.article.append(text)

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "a" and attrs.get("href"):
            self.links.add(attrs["href"])
        if tag == "meta" and attrs.get("property", attrs.get("name", "")) in {
            "article:modified_time", "last-modified", "dateModified"
        }:
            self.updated = attrs.get("content")
        if tag in self.BLOCK:
            self.add("\n")
        if tag not in self.VOID:
            self.stack.append(tag)

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        if tag not in self.VOID:
            self.handle_endtag(tag)

    def handle_endtag(self, tag):
        if tag in self.BLOCK:
            self.add("\n")
        if tag in self.stack:
            del self.stack[len(self.stack) - 1 - self.stack[::-1].index(tag):]

    def handle_data(self, text):
        if "title" in self.stack:
            self.title.append(text)
        elif "head" not in self.stack:
            self.add(text)

    def extracted(self):
        source, text = ("article", self.article) if self.article else (
            ("main", self.main) if self.main else ("body-fallback", self.body))
        lines = [re.sub(r"[\t\r\f\v ]+", " ", line).strip()
                 for line in "".join(text).split("\n")]
        return {"title": " ".join("".join(self.title).split()), "text_source": source,
                "text": "\n".join(line for line in lines if line),
                "site_last_updated": self.updated}


class SameHostRedirect(HTTPRedirectHandler):
    robots = None

    def redirect_request(self, request, response, code, message, headers, newurl):
        parts = urlsplit(newurl)
        if (parts.scheme != "https" or parts.hostname != HOST or parts.username or parts.password
                or parts.port not in {None, 443}):
            raise ValueError(f"Redirect outside HTTPS docs host refused: {newurl}")
        if self.robots is not None and not self.robots.can_fetch(AGENT, newurl):
            raise ValueError(f"Redirect target disallowed by robots.txt: {newurl}")
        return super().redirect_request(request, response, code, message, headers, newurl)


def read_remote(opener, url, timeout, *, html=True):
    request = Request(url, headers={"User-Agent": AGENT, "Accept": "text/html" if html else "text/plain"})
    with opener.open(request, timeout=timeout) as response:
        parts = urlsplit(response.url)
        if parts.scheme != "https" or parts.hostname != HOST:
            raise ValueError(f"Unexpected response URL: {response.url}")
        if html and response.headers.get_content_type() not in {"text/html", "application/xhtml+xml"}:
            raise ValueError(f"Not an HTML page: {response.headers.get_content_type()}")
        data = response.read(MAX_BYTES + 1)
        if len(data) > MAX_BYTES:
            raise ValueError(f"Response exceeds {MAX_BYTES} bytes")
        return data, response.url, response.status, response.headers


def write_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def verify_index(manifest):
    path = DESTINATION / "page-index.json"
    if not path.exists():
        return
    index = json.loads(path.read_text(encoding="utf-8"))
    if (index.get("format_version") != 1 or not isinstance(index.get("source_run_id"), str)
            or not index["source_run_id"]):
        raise ValueError("Unsupported page index format or missing source run provenance")
    sources = {page["url"]: page["sha256"] for page in manifest["pages"]}
    notes = index["pages"]
    urls = [note["source_url"] for note in notes]
    if len(urls) != len(set(urls)) or set(urls) != set(sources):
        raise ValueError("Page index must cover every fetched URL exactly once")
    pages_root = DESTINATION.resolve() / "pages"
    for note in notes:
        url = note["source_url"]
        if note["source_sha256"] != sources[url]:
            raise ValueError(f"Summary stale-review required: source SHA changed: {url}")
        relative = Path(note["note_path"])
        note_path = (DESTINATION / relative).resolve()
        if relative.is_absolute() or not note_path.is_relative_to(pages_root) or not note_path.is_file():
            raise ValueError(f"Summary path must be an existing file under pages/: {relative}")
        if url not in note_path.read_text(encoding="utf-8"):
            raise ValueError(f"Summary source URL missing: {relative}")
    print(f"OK Pen docs summary index: {len(notes)} pages match latest source hashes")


def fetch(args):
    run = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
    cache = ROOT / ".analysis/pen-docs" / run
    (cache / "raw").mkdir(parents=True, exist_ok=False)
    (cache / "text").mkdir()
    manifest = {"format_version": 1, "source": BASE, "run_id": run, "started_at": now(),
                "user_agent": AGENT, "scope": "same-host HTML anchor crawl; no search/assets/query/fragment",
                "raw_cache_optional": True, "raw_republication": "not included; local analysis cache only",
                "limits": {"max_pages": args.max_pages, "timeout_seconds": args.timeout,
                           "spacing_seconds": args.spacing, "max_response_bytes": MAX_BYTES},
                "robots": {}, "pages": [], "failures": [], "blocked_urls": []}
    redirects = SameHostRedirect()
    opener = build_opener(redirects)
    robots = RobotFileParser(BASE + "robots.txt")
    pending, discovered, visited = deque([BASE]), {BASE}, set()
    try:
        try:
            data, final, status, _ = read_remote(opener, robots.url, args.timeout, html=False)
            robots.parse(data.decode("utf-8-sig").splitlines())
            manifest["robots"] = {"url": robots.url, "final_url": final, "status": status,
                                  "sha256": hashlib.sha256(data).hexdigest(), "retrieved_at": now()}
        except HTTPError as error:
            if error.code not in {404, 410}:
                raise
            robots.parse([])
            manifest["robots"] = {"url": robots.url, "status": error.code, "policy": "absent; crawl allowed"}
        crawl_delay = robots.crawl_delay(AGENT) or 0
        redirects.robots = robots
        spacing = max(args.spacing, crawl_delay)
        last_request = time.monotonic()
        while pending and len(visited) < args.max_pages:
            url = pending.popleft()
            if url in visited:
                continue
            visited.add(url)
            if not robots.can_fetch(AGENT, url):
                manifest["blocked_urls"].append(url)
                continue
            time.sleep(max(0, spacing - (time.monotonic() - last_request)))
            last_request = time.monotonic()
            try:
                raw, final, status, headers = read_remote(opener, url, args.timeout)
                if not robots.can_fetch(AGENT, final):
                    raise ValueError(f"Redirect target disallowed by robots.txt: {final}")
                page = Page()
                page.feed(raw.decode(headers.get_content_charset() or "utf-8", errors="strict"))
                extracted = page.extracted()
                key = hashlib.sha256(url.encode("utf-8")).hexdigest()[:20]
                raw_path, text_path = cache / "raw" / f"{key}.html", cache / "text" / f"{key}.json"
                raw_path.write_bytes(raw)
                write_json(text_path, {"url": url, "final_url": final, **extracted})
                manifest["pages"].append({"url": url, "final_url": final, "title": extracted["title"],
                    "status": status, "retrieved_at": now(), "sha256": hashlib.sha256(raw).hexdigest(),
                    "bytes": len(raw), "last_modified": headers.get("Last-Modified"),
                    "site_last_updated": extracted["site_last_updated"],
                    "raw_cache_path": str(raw_path.relative_to(ROOT)),
                    "extracted_cache_path": str(text_path.relative_to(ROOT)),
                    "text_source": extracted["text_source"]})
                for href in sorted(page.links):
                    target = canonical(href, final)
                    if target and target not in discovered:
                        discovered.add(target)
                        pending.append(target)
                print(f"OK {status} {url}", flush=True)
            except Exception as error:
                manifest["failures"].append({"url": url, "error": str(error), "retrieved_at": now()})
                print(f"FAIL {url}: {error}", file=sys.stderr, flush=True)
    except Exception as error:
        manifest["failures"].append({"url": robots.url, "error": str(error), "retrieved_at": now()})
    manifest.update({"finished_at": now(), "discovered_urls": sorted(discovered),
                     "pending_urls": list(pending), "truncated": bool(pending),
                     "success_count": len(manifest["pages"]), "failure_count": len(manifest["failures"]),
                     "blocked_count": len(manifest["blocked_urls"])})
    manifest["complete"] = not manifest["failures"] and not pending and not manifest["blocked_urls"]
    snapshot = DESTINATION / "snapshots" / run / "manifest.json"
    write_json(snapshot, manifest)
    write_json(DESTINATION / "manifest.json", manifest)
    print(f"Saved {snapshot.relative_to(ROOT)} ({manifest['success_count']} pages; complete={manifest['complete']})")
    return 0 if manifest["complete"] else 1


def verify(_args):
    path = DESTINATION / "manifest.json"
    manifest = json.loads(path.read_text(encoding="utf-8"))
    if manifest.get("format_version") != 1 or manifest.get("source") != BASE:
        raise ValueError("Unsupported manifest format or source")
    pages, failures = manifest["pages"], manifest["failures"]
    if (manifest["success_count"] != len(pages) or manifest["failure_count"] != len(failures)
            or manifest["blocked_count"] != len(manifest["blocked_urls"])):
        raise ValueError("Manifest counts disagree")
    seen, present, absent = set(), 0, 0
    for page in pages:
        url = page["url"]
        if canonical(url) != url or url in seen or canonical(page["final_url"]) is None:
            raise ValueError(f"Invalid or duplicate source URL: {url}")
        seen.add(url)
        relative = Path(page["raw_cache_path"])
        raw_path = (ROOT / relative).resolve()
        if relative.is_absolute() or not raw_path.is_relative_to((ROOT / ".analysis/pen-docs").resolve()):
            raise ValueError(f"Cache path outside analysis cache: {relative}")
        if not re.fullmatch(r"[0-9a-f]{64}", page["sha256"]) or page["status"] != 200:
            raise ValueError(f"Invalid page hash or status: {url}")
        if raw_path.exists():
            raw = raw_path.read_bytes()
            if len(raw) != page["bytes"] or hashlib.sha256(raw).hexdigest() != page["sha256"]:
                raise ValueError(f"Raw cache hash/size mismatch: {relative}")
            present += 1
        else:
            absent += 1
    inventory = manifest["discovered_urls"]
    if len(inventory) != len(set(inventory)) or any(canonical(url) != url for url in inventory):
        raise ValueError("Invalid or duplicate discovered URL")
    if not seen.issubset(set(inventory)):
        raise ValueError("Fetched page missing from discovered inventory")
    expected_complete = not failures and not manifest["pending_urls"] and not manifest["blocked_urls"]
    if manifest["complete"] != expected_complete or manifest["truncated"] != bool(manifest["pending_urls"]):
        raise ValueError("Manifest completeness metadata disagrees")
    if absent:
        print(f"SKIP {absent} optional local raw cache files absent; provenance metadata retained")
    if not manifest.get("complete"):
        raise ValueError("Latest crawl is incomplete; inspect failures/pending_urls/blocked_urls")
    verify_index(manifest)
    print(f"OK Pen docs provenance: {len(pages)} pages, {present} cache hashes; no network")
    return 0


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    crawl = sub.add_parser("fetch", help="Fetch public docs; writes local raw cache and metadata")
    crawl.add_argument("--max-pages", type=int, default=100)
    crawl.add_argument("--timeout", type=float, default=20)
    crawl.add_argument("--spacing", type=float, default=0.3)
    sub.add_parser("verify", help="Verify latest metadata and any present local raw cache; offline")
    args = parser.parse_args()
    if args.command == "fetch" and not (1 <= args.max_pages <= 100 and 0 < args.timeout <= 60 and args.spacing >= 0):
        parser.error("max-pages must be 1..100, timeout 0..60, spacing >= 0")
    try:
        return fetch(args) if args.command == "fetch" else verify(args)
    except (ValueError, OSError, KeyError, TypeError) as error:
        print(f"ERROR: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
