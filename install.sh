#!/bin/sh
# External CLI installer. Requires curl, tar and sha256sum or shasum; no Task/Node/Rust.
main() (
  set -eu
  version=''
  bin_dir="${HOME:?HOME is required}/.local/bin"
  modify_path=1
  force=0
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --version) [ "$#" -ge 2 ] || { echo 'Missing --version value' >&2; exit 1; }; version=$2; shift 2 ;;
      --bin-dir) [ "$#" -ge 2 ] || { echo 'Missing --bin-dir value' >&2; exit 1; }; bin_dir=$2; shift 2 ;;
      --no-modify-path) modify_path=0; shift ;;
      --force) force=1; shift ;;
      --help) echo 'Usage: install.sh [--version v1.2.3] [--bin-dir /absolute/path] [--no-modify-path] [--force]'; exit 0 ;;
      *) echo "Unknown option: $1" >&2; exit 1 ;;
    esac
  done
  case "$bin_dir" in /*) ;; *) echo '--bin-dir must be absolute' >&2; exit 1 ;; esac
  if printf '%s' "$bin_dir" | LC_ALL=C grep -q '[[:cntrl:]]'; then echo 'Invalid install directory' >&2; exit 1; fi
  if [ -n "$version" ] && ! printf '%s\n' "$version" | grep -Eq '^v[0-9]+\.[0-9]+\.[0-9]+(-[A-Za-z0-9.-]+)?$'; then
    echo 'Use --version v1.2.3 or v1.2.3-rc.1' >&2; exit 1
  fi
  case "$(uname -s):$(uname -m)" in
    Darwin:arm64|Darwin:aarch64) target=darwin-arm64 ;;
    Darwin:x86_64) target=darwin-x64 ;;
    Linux:x86_64|Linux:amd64) target=linux-x64 ;;
    *) echo 'Supported: macOS ARM64/Intel and Linux x64. Windows users should run install.ps1.' >&2; exit 1 ;;
  esac
  for tool in curl tar awk; do command -v "$tool" >/dev/null 2>&1 || { echo "Required tool: $tool" >&2; exit 1; }; done
  if command -v sha256sum >/dev/null 2>&1; then checksum_tool=sha256sum
  elif command -v shasum >/dev/null 2>&1; then checksum_tool=shasum
  else echo 'Required tool: sha256sum or shasum' >&2; exit 1; fi
  archive="workanything-cli-$target.tar.gz"
  base='https://github.com/ev3rlit/workanything/releases'
  if [ -n "$version" ]; then base="$base/download/$version"; else base="$base/latest/download"; fi
  temporary=$(mktemp -d)
  staged=''
  trap 'rm -rf "$temporary"; if [ -n "$staged" ]; then rm -rf "$staged"; fi' EXIT HUP INT TERM
  download() { curl --proto '=https' --proto-redir '=https' --tlsv1.2 -fsSL --retry 3 "$base/$1" -o "$temporary/$1"; }
  if ! download "$archive" || ! download SHA256SUMS; then
    echo 'Download failed. The current repository is private; anonymous installation requires public release assets. This installer does not request GitHub credentials.' >&2
    exit 1
  fi
  expected=$(awk -v name="$archive" '$2 == name {print $1}' "$temporary/SHA256SUMS")
  case "$expected" in ''|*[!0-9a-f]*) echo 'Missing or invalid SHA256SUMS entry' >&2; exit 1 ;; esac
  [ "${#expected}" -eq 64 ] || { echo 'Invalid SHA256SUMS entry' >&2; exit 1; }
  if [ "$checksum_tool" = sha256sum ]; then actual=$(sha256sum "$temporary/$archive" | awk '{print $1}')
  else actual=$(shasum -a 256 "$temporary/$archive" | awk '{print $1}'); fi
  [ "$actual" = "$expected" ] || { echo 'CLI checksum mismatch; existing installation was preserved' >&2; exit 1; }
  tar -tzf "$temporary/$archive" > "$temporary/members"
  while IFS= read -r entry; do
    case "$entry" in /*|*\\*|..|../*|*/../*|*/..) echo 'Invalid archive path' >&2; exit 1 ;; esac
    case "$entry" in wa|VERSION|notices|notices/*) ;; *) echo "Unexpected archive entry: $entry" >&2; exit 1 ;; esac
  done < "$temporary/members"
  mkdir "$temporary/package"
  tar -xzf "$temporary/$archive" -C "$temporary/package"
  [ -f "$temporary/package/wa" ] && [ ! -L "$temporary/package/wa" ] || { echo 'CLI executable is missing' >&2; exit 1; }
  installed_version=$(cat "$temporary/package/VERSION")
  if [ -n "$version" ] && [ "$installed_version" != "$version" ]; then echo 'CLI version mismatch' >&2; exit 1; fi
  chmod 755 "$temporary/package/wa"
  "$temporary/package/wa" --help >/dev/null
  if [ -e "$bin_dir/wa" ] || [ -L "$bin_dir/wa" ]; then
    if [ ! -f "$bin_dir/.workanything-cli/VERSION" ] && [ "$force" -ne 1 ]; then
      echo "Refusing to replace an existing $bin_dir/wa. Choose --bin-dir or explicitly use --force." >&2; exit 1
    fi
  fi
  mkdir -p "$bin_dir/.workanything-cli"
  staged=$(mktemp -d "$bin_dir/.wa-install.XXXXXX")
  cp "$temporary/package/wa" "$staged/wa"
  chmod 755 "$staged/wa"
  if [ -d "$temporary/package/notices" ]; then cp -R "$temporary/package/notices" "$bin_dir/.workanything-cli/"; fi
  cp "$temporary/package/VERSION" "$staged/VERSION"
  mv -f "$staged/wa" "$bin_dir/wa"
  mv -f "$staged/VERSION" "$bin_dir/.workanything-cli/VERSION"
  if [ "$modify_path" -eq 1 ]; then
    case ":${PATH:-}:" in
      *:"$bin_dir":*) ;;
      *)
        case "${SHELL:-}" in
          */zsh) profile="${ZDOTDIR:-$HOME}/.zshrc" ;;
          */bash) if [ "$(uname -s)" = Darwin ]; then profile="$HOME/.bash_profile"; else profile="$HOME/.bashrc"; fi ;;
          *) profile="$HOME/.profile" ;;
        esac
        quoted=$(printf '%s' "$bin_dir" | sed "s/'/'\\\\''/g")
        line="export PATH='$quoted':\$PATH"
        if [ ! -f "$profile" ] || ! grep -Fqx "$line" "$profile"; then printf '\n%s\n' "$line" >> "$profile"; fi
        ;;
    esac
  fi
  printf 'Installed WorkAnything CLI %s: %s/wa\n' "$installed_version" "$bin_dir"
  printf 'Open a new terminal and run: wa --help\n'
)
main "$@"
