"""Command resolution keeps Windows npm wrappers and arguments explicit."""
import subprocess
import unittest
from unittest.mock import patch

import product


class ProductCommandTests(unittest.TestCase):
    def test_windows_npm_wrapper_is_resolved_without_shell_or_argument_rewriting(self):
        command = ["npm", "run", "build", "--", "literal & value"]
        resolved = r"C:\Program Files\nodejs\npm.cmd"
        with patch.object(product.shutil, "which", return_value=resolved) as which, \
                patch.object(product, "environment", return_value={"fixture": "only"}), \
                patch.object(product.subprocess, "run") as run:
            product.run(command, cwd=product.WEB, echo=False)
        which.assert_called_once_with("npm")
        run.assert_called_once_with(
            [resolved, *command[1:]], cwd=product.WEB,
            env={"fixture": "only"}, check=True, shell=False,
        )
        self.assertEqual(command[0], "npm", "Do not mutate caller arguments")

    def test_unresolved_command_preserves_missing_executable_failure(self):
        with patch.object(product.shutil, "which", return_value=None), \
                patch.object(product.subprocess, "run", side_effect=FileNotFoundError) as run:
            with self.assertRaises(FileNotFoundError):
                product.run(["missing-fixture"], echo=False)
        self.assertEqual(run.call_args.args[0], ["missing-fixture"])
        self.assertFalse(run.call_args.kwargs["shell"])

    def test_nonzero_exit_is_propagated(self):
        with patch.object(product.shutil, "which", return_value="/fixture/npm"), \
                patch.object(product.subprocess, "run", side_effect=subprocess.CalledProcessError(7, "npm")):
            with self.assertRaises(subprocess.CalledProcessError) as error:
                product.run(["npm", "run", "build"], echo=False)
        self.assertEqual(error.exception.returncode, 7)


if __name__ == "__main__":
    unittest.main()
