"""CI setup preserves prerequisites and stops before later side effects on failure."""
import subprocess
import unittest
from unittest.mock import call, patch

import setup


class CiSetupTests(unittest.TestCase):
    def test_linux_preserves_rust_then_seven_native_libraries(self):
        with patch.object(setup.platform, "system", return_value="Linux"), \
                patch.object(setup, "run") as run:
            setup.main(["setup"])
        self.assertEqual(run.call_args_list, [
            call(["rustup", "toolchain", "install", "1.88.0", "--profile", "minimal", "--component", "clippy,rustfmt"]),
            call(["rustup", "default", "1.88.0"]),
            call(["sudo", "apt-get", "update"]),
            call(["sudo", "apt-get", "install", "-y", "--no-install-recommends",
                  "pkg-config", "libgtk-3-dev", "libwebkit2gtk-4.1-dev", "libxkbcommon-dev",
                  "libwayland-dev", "libudev-dev", "libegl1-mesa-dev"]),
        ])

    def test_other_systems_do_not_run_apt(self):
        for system in ["Darwin", "Windows"]:
            with self.subTest(system=system), \
                    patch.object(setup.platform, "system", return_value=system), \
                    patch.object(setup, "run") as run:
                setup.main(["setup"])
                self.assertEqual(run.call_count, 2)
                self.assertTrue(all(item.args[0][0] == "rustup" for item in run.call_args_list))

    def test_browser_uses_installed_cli_with_linux_runtime_dependencies(self):
        with patch.object(setup, "run") as run:
            setup.main(["browser"])
        run.assert_called_once_with([
            "node", setup.ROOT / "node_modules/playwright/cli.js", "install", "--with-deps", "chromium",
        ])

    def test_invalid_action_cannot_install_anything(self):
        for args in [[], ["other"], ["setup", "unexpected"]]:
            with self.subTest(args=args), patch.object(setup, "run") as run:
                with self.assertRaises(ValueError):
                    setup.main(args)
                run.assert_not_called()

    def test_failed_toolchain_install_stops_default_and_apt(self):
        with patch.object(setup, "run", side_effect=subprocess.CalledProcessError(1, "rustup")) as run:
            with self.assertRaises(subprocess.CalledProcessError):
                setup.main(["setup"])
        self.assertEqual(run.call_count, 1)


if __name__ == "__main__":
    unittest.main()
