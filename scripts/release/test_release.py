"""Release failures must stop publication before any external mutation."""
import os
import subprocess
import tarfile
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

import release


class ReleaseTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.expected = {"tag": "v1.2.3-rc.1", "version": "1.2.3-rc.1", "commit": "a" * 40}

    def artifacts(self):
        for kind, target in release.REQUIRED:
            filename = release.artifact_filename(kind, target, self.expected['version'])
            suffix = (".zip" if target == "win32-x64" else ".dmg") if kind == "desktop" else (".zip" if target == "win32-x64" else ".tar.gz")
            stem = filename.removesuffix(suffix)
            archive = self.root / filename
            archive.write_bytes(target.encode())
            release.write_json(self.root / (stem + ".json"), {
                **self.expected, "kind": kind, "target": target, "archive": archive.name,
                "bytes": archive.stat().st_size, "sha256": release.digest(archive),
            })

    def test_semver_tags(self):
        for tag in ["v0.1.0", "v1.2.3-rc.1", "v1.2.3-beta-feature.0"]:
            self.assertEqual(release.version_from_tag(tag), tag[1:])
        for tag in ["main", "v1", "1.2.3", "v01.2.3", "v1.2.3-01", "v1.2.3+build", "v1.2.3/other", "v1.2.3\n", "v1.2.3;echo bad"]:
            with self.subTest(tag=tag), self.assertRaises(ValueError):
                release.version_from_tag(tag)

    def test_cross_target_cannot_silently_package_stale_host_binaries(self):
        for key in ["CARGO_TARGET_DIR", "CARGO_BUILD_TARGET"]:
            with self.subTest(key=key), patch.dict(os.environ, {key: "other-target"}), patch.object(release, "identity") as identity:
                with self.assertRaises(ValueError):
                    release.prepare()
                identity.assert_not_called()

    def test_all_platforms_required(self):
        self.artifacts()
        self.assertEqual(len(release.validate_artifacts(self.root, self.expected)), 2 * len(release.REQUIRED))
        next(self.root.glob("*.json")).unlink()
        with self.assertRaises(ValueError):
            release.validate_artifacts(self.root, self.expected)

    def test_windows_desktop_is_required_for_publication(self):
        self.artifacts()
        (self.root / "workanything-desktop-1.2.3-rc.1-win32-x64.json").unlink()
        with self.assertRaises(ValueError):
            release.validate_artifacts(self.root, self.expected)

    def test_archive_corruption_rejected(self):
        self.artifacts()
        next(self.root.glob("*.tar.gz")).write_bytes(b"corrupt")
        with self.assertRaises(ValueError):
            release.validate_artifacts(self.root, self.expected)

    def test_desktop_cannot_substitute_for_standalone_cli(self):
        self.artifacts()
        (self.root / "workanything-cli-darwin-arm64.json").unlink()
        with self.assertRaises(ValueError):
            release.validate_artifacts(self.root, self.expected)

    def test_installer_must_match_the_tagged_source(self):
        self.artifacts()
        (self.root / "install.sh").write_text("unexpected installer")
        with patch.object(release, "OUTPUT", self.root), patch.object(release, "identity", return_value=self.expected):
            with self.assertRaises(ValueError):
                release.collect()

    def test_mixed_commits_rejected(self):
        self.artifacts()
        path = next(self.root.glob("*.json"))
        value = release.read_json(path)
        value["commit"] = "b" * 40
        release.write_json(path, value)
        with self.assertRaises(ValueError):
            release.validate_artifacts(self.root, self.expected)

    def test_archive_path_injection_rejected(self):
        self.artifacts()
        path = next(self.root.glob("*.json"))
        value = release.read_json(path)
        value["archive"] = "../private.zip"
        release.write_json(path, value)
        with self.assertRaises(ValueError):
            release.validate_artifacts(self.root, self.expected)

    def test_unexpected_file_rejected(self):
        self.artifacts()
        (self.root / "secret.txt").write_text("not a release asset")
        with self.assertRaises(ValueError):
            release.validate_artifacts(self.root, self.expected)

    @unittest.skipIf(os.name == "nt", "Unix executable modes and symlinks")
    def test_tar_preserves_symlinks_and_permissions(self):
        bundle = self.root / "WorkAnything.app"
        bundle.mkdir()
        executable = bundle / "WorkAnything"
        executable.write_bytes(b"binary fixture")
        executable.chmod(0o755)
        (bundle / "Current").symlink_to("WorkAnything")
        archive = self.root / "app.tar.gz"
        release.archive_bundle(bundle, archive, "darwin")
        with tarfile.open(archive) as opened:
            self.assertEqual(opened.getmember("WorkAnything.app/WorkAnything").mode & 0o777, 0o755)
            self.assertTrue(opened.getmember("WorkAnything.app/Current").issym())

    def test_windows_zip_contains_bundle(self):
        bundle = self.root / "WorkAnything-win32-x64"
        bundle.mkdir()
        (bundle / "WorkAnything.exe").write_bytes(b"fixture")
        archive = self.root / "app.zip"
        release.archive_bundle(bundle, archive, "win32")
        with zipfile.ZipFile(archive) as opened:
            self.assertIsNone(opened.testzip())
            self.assertEqual(opened.read(f"{bundle.name}/WorkAnything.exe"), b"fixture")

    def test_collect_checksums_cover_all_assets(self):
        self.artifacts()
        with patch.object(release, "OUTPUT", self.root), patch.object(release, "identity", return_value=self.expected):
            expected, files = release.collect()
        self.assertEqual(expected, self.expected)
        self.assertEqual(len(files), 2 * len(release.REQUIRED) + 3)
        for line in (self.root / "SHA256SUMS").read_text().splitlines():
            checksum, name = line.split("  ")
            self.assertEqual(release.digest(self.root / name), checksum)

    def test_missing_public_token_stops_before_collecting_or_publishing(self):
        with patch.dict(os.environ, {"WA_RELEASE_TOKEN": ""}), patch.object(release, "collect") as collect, patch.object(release, "run") as command:
            with self.assertRaises(ValueError):
                release.publish()
            collect.assert_not_called()
            command.assert_not_called()

    def test_remote_tag_moved_stops_publish(self):
        with patch.object(release, "collect", return_value=(self.expected, [])), patch.dict(os.environ, {"GITHUB_REPOSITORY": "owner/repo", "WA_RELEASE_TOKEN": "test-public-token"}), patch.object(release, "run", return_value="b" * 40) as command:
            with self.assertRaises(ValueError):
                release.publish()
            self.assertEqual(command.call_count, 1)
            self.assertEqual(command.call_args.args[0][:2], ["gh", "api"])

    def test_publish_prerelease_uses_public_repo_without_source_history(self):
        with patch.object(release, "collect", return_value=(self.expected, [])), patch.dict(os.environ, {"GITHUB_REPOSITORY": "owner/repo", "WA_RELEASE_TOKEN": "test-public-token"}), patch.object(release, "run", side_effect=[self.expected["commit"], None]) as command:
            release.publish()
        args = command.call_args.args[0]
        self.assertNotIn("--verify-tag", args)
        self.assertIn("ev3rlit/workanything-releases", args)
        self.assertEqual(args[args.index("--target") + 1], "main")
        self.assertEqual(command.call_args.kwargs["env"]["GH_TOKEN"], "test-public-token")
        self.assertIn("--prerelease", args)
        self.assertIn("--latest=false", args)
        self.assertNotIn("--clobber", args)

    def test_git_identity_clean_tag_and_dirty_rejection(self):
        def git(*args):
            return subprocess.run(["git", *args], cwd=self.root, check=True, capture_output=True, text=True).stdout.strip()
        git("init", "-b", "main")
        git("-c", "user.name=Release test", "-c", "user.email=release@example.invalid", "-c", "commit.gpgsign=false", "commit", "--allow-empty", "-m", "fixture")
        git("-c", "tag.gpgsign=false", "tag", "v1.2.3")
        real_run = release.run
        with patch.dict(os.environ, {"WA_RELEASE_TAG": "v1.2.3", "GITHUB_SHA": ""}), patch.object(release, "run", side_effect=lambda args, **kwargs: real_run(args, cwd=self.root, **kwargs)):
            self.assertEqual(release.identity()["commit"], git("rev-parse", "HEAD"))
            (self.root / "uncommitted.txt").write_text("changed source")
            with self.assertRaises(ValueError):
                release.identity()

    def test_annotated_event_object_is_peeled_and_other_commit_rejected(self):
        def git(*args):
            return subprocess.run(["git", "-c", "user.name=Release test", "-c", "user.email=release@example.invalid", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", *args], cwd=self.root, check=True, capture_output=True, text=True).stdout.strip()
        git("init", "-b", "main")
        git("commit", "--allow-empty", "-m", "first")
        previous = git("rev-parse", "HEAD")
        git("commit", "--allow-empty", "-m", "release")
        git("tag", "-a", "v1.2.3", "-m", "release")
        tag_object = git("rev-parse", "refs/tags/v1.2.3")
        commit = git("rev-parse", "HEAD")
        self.assertNotEqual(tag_object, commit)
        real_run = release.run
        with patch.dict(os.environ, {"WA_RELEASE_TAG": "v1.2.3", "GITHUB_SHA": tag_object}), patch.object(release, "run", side_effect=lambda args, **kwargs: real_run(args, cwd=self.root, **kwargs)):
            self.assertEqual(release.identity()["commit"], commit)
            with patch.dict(os.environ, {"GITHUB_SHA": previous}), self.assertRaises(ValueError):
                release.identity()


if __name__ == "__main__":
    unittest.main()
