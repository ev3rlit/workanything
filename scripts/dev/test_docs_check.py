#!/usr/bin/env python3
"""Clean-checkout link policy: generated evidence may be absent; source may not."""
import contextlib
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import manage


class DocsCheckTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name).resolve()
        (self.root / "docs").mkdir()
        (self.root / "reference").mkdir()
        self.lock = self.root / "reference/sources.lock.json"
        self.lock.write_text(json.dumps({"format_version": 1, "projects": []}), encoding="utf-8")
        self.patches = [patch.object(manage, "ROOT", self.root), patch.object(manage, "LOCK", self.lock)]
        for value in self.patches:
            value.start()
            self.addCleanup(value.stop)

    def check(self, targets):
        source = "\n".join(f"[원본 {index}](../{target})" for index, target in enumerate(targets)) + "\n"
        (self.root / "docs/test.md").write_text(source, encoding="utf-8")
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            manage.docs_check()
        return output.getvalue()

    def test_missing_generated_originals_are_explicit_skips(self):
        output = self.check([".analysis/raw.json", "apps/desktop/dist/app/manifest.json", "apps/rust-desktop/dist/app/manifest.json", "apps/web/dist/index.html"])
        self.assertIn("선택적 로컬 산출물 링크 4개", output)
        self.assertIn("OK: Markdown 1개", output)

    def test_present_generated_target_is_not_a_skip(self):
        target = self.root / ".analysis/raw.json"
        target.parent.mkdir()
        target.write_text("{}", encoding="utf-8")
        self.assertNotIn("SKIP:", self.check([".analysis/raw.json"]))

    def test_missing_source_and_curated_evidence_still_fail(self):
        for target in ["docs/evidence/missing.json", "apps/web/src/missing.ts", "scripts/missing.py", "deploy/missing.md"]:
            with self.subTest(target=target), self.assertRaisesRegex(ValueError, "없는 로컬 링크"):
                self.check([target])

    def test_similar_paths_are_not_optional(self):
        for target in [".analysis-backup/raw.json", "docs/.analysis/raw.json", "apps/unknown/dist/app", "apps/web/distance/index.html", "apps/web/dist-other/index.html"]:
            with self.subTest(target=target), self.assertRaisesRegex(ValueError, "없는 로컬 링크"):
                self.check([target])

    def test_normalized_traversal_cannot_expand_optional_scope(self):
        for target in [".analysis/../docs/missing.json", "apps/web/dist/%2e%2e/src/missing.ts", "../.analysis/raw.json"]:
            with self.subTest(target=target), self.assertRaisesRegex(ValueError, "없는 로컬 링크"):
                self.check([target])

    def test_symlink_escape_is_not_optional(self):
        (self.root / ".analysis").mkdir()
        (self.root / ".analysis/escape").symlink_to(self.root / "docs", target_is_directory=True)
        with self.assertRaisesRegex(ValueError, "없는 로컬 링크"):
            self.check([".analysis/escape/missing.json"])

    def test_uncloned_reference_policy_is_preserved(self):
        self.lock.write_text(json.dumps({"format_version": 1, "projects": [{"name": "fixture", "path": "reference/fixture", "commit": "a" * 40}]}), encoding="utf-8")
        output = self.check(["reference/fixture/source.rs"])
        self.assertIn("미클론 레퍼런스에 속한 링크 1개", output)
        self.assertNotIn("선택적 로컬 산출물", output)

    def test_invalid_curated_json_and_fences_are_not_skipped(self):
        (self.root / "docs/broken.json").write_text("{", encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "문서 검사 실패"):
            self.check([".analysis/raw.json"])
        (self.root / "docs/broken.json").unlink()
        (self.root / "docs/broken.md").write_text("```json\n{}\n", encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "닫히지 않은 코드 펜스"):
            self.check([".analysis/raw.json"])


if __name__ == "__main__":
    unittest.main()
