#!/bin/sh
# Install the FlowLabs desktop app on Linux or macOS, with one command:
#
#   curl -fsSL https://raw.githubusercontent.com/AdityaTakuli/FlowLabs/main/install.sh | sh
#
# Run it again to update: it says which version you have and installs the newest one (or nothing, when
# you have it). FlowLabs also updates itself, and `flowlabs-app update` updates it from a terminal.
#
# It finds the latest release, downloads the file for this computer, checks it against the
# release's SHA-256 checksum, and installs it:
#   Ubuntu, Debian and other apt systems   the .deb, with apt (asks for your password)
#   other Linux                            the .tar.gz, for your user only (no password)
#   macOS                                  FlowLabs.app into /Applications (or ~/Applications)
#
# Options (environment variables):
#   FLOWLABS_VERSION=0.5.6   install that version instead of the latest (even an older one)
#   FLOWLABS_DRY_RUN=1       download and check, but do not install
set -eu

REPO="AdityaTakuli/FlowLabs"

say() { printf '%s\n' "$*"; }
fail() { printf 'FlowLabs installer: %s\n' "$*" >&2; exit 1; }

# Returns 0 when the file is downloaded, 4 when the server says there is no such file, 1 otherwise.
fetch_once() { # url file [quiet]
    if command -v curl >/dev/null 2>&1; then
        if [ -n "${3:-}" ]; then
            code=$(curl -sSL --connect-timeout 20 -o "$2" -w '%{http_code}' "$1") || code=000
        else
            code=$(curl -L --progress-bar --connect-timeout 20 -o "$2" -w '%{http_code}' "$1") || code=000
        fi
        case "$code" in
            2??) return 0 ;;
            404 | 410) return 4 ;;
            *) return 1 ;;
        esac
    elif command -v wget >/dev/null 2>&1; then
        status=0
        if [ -n "${3:-}" ]; then
            wget -q --timeout=30 -O "$2" "$1" || status=$?
        else
            wget -q --show-progress --timeout=30 -O "$2" "$1" || status=$?
        fi
        case "$status" in
            0) return 0 ;;
            8) return 4 ;; # the server answered with an error
            *) return 1 ;;
        esac
    else
        fail "needs curl or wget to download FlowLabs."
    fi
}

# Downloads are retried: GitHub's file servers sometimes drop a connection mid-way.
# A missing file (404) is not retried: download returns 4 at once.
download() { # url file [quiet]
    attempt=1
    while :; do
        fetched=0
        fetch_once "$1" "$2" "${3:-}" || fetched=$?
        [ "$fetched" -eq 0 ] && return 0
        rm -f "$2"
        [ "$fetched" -eq 4 ] && return 4
        [ "$attempt" -lt 5 ] || return 1
        say "The connection dropped. Trying again ($attempt of 4)..." >&2
        sleep $((attempt * 2))
        attempt=$((attempt + 1))
    done
}

# The newest release's latest.json, from GitHub's list of releases (newest first). A release's
# files come several minutes after it appears: until then, this is the release before it.
newest_manifest_url() { # releases.json
    grep -o '"browser_download_url": *"[^"]*/latest\.json"' "$1" | head -n 1 | sed 's/.*"\(https:[^"]*\)"$/\1/'
}

sha256_of() {
    if command -v sha256sum >/dev/null 2>&1; then
        sha256sum "$1" | cut -d' ' -f1
    else
        shasum -a 256 "$1" | cut -d' ' -f1
    fi
}

# One asset's field from latest.json (name, size, sha256 and url are on their own lines, in order).
asset_field() { # manifest name field
    awk -v name="$2" -v field="$3" '
        index($0, "\"name\": \"" name "\"") { found = 1 }
        found && index($0, "\"" field "\":") {
            sub(/^[^:]*: */, ""); gsub(/[",]/, ""); print; exit
        }' "$1"
}

# Whether version $1 is newer than $2, number by number (0.5.10 is newer than 0.5.9).
version_newer() {
    awk -v a="$1" -v b="$2" 'BEGIN {
        n = split(a, x, "."); m = split(b, y, ".")
        for (i = 1; i <= (n > m ? n : m); i++) if (x[i] + 0 != y[i] + 0) exit !(x[i] + 0 > y[i] + 0)
        exit 1
    }'
}

# The version of FlowLabs installed the way this file installs it, or nothing.
installed_version() { # file name
    case "$1" in
        *.deb)
            dpkg-query -W -f='${Status}|${Version}' flowlabs 2>/dev/null | awk -F'|' '/ok installed/ { print $2 }' || true
            ;;
        *.tar.gz)
            app="$HOME/.local/share/flowlabs/flowlabs"
            if [ -x "$app" ]; then "$app" --version 2>/dev/null | awk '$1 == "flowlabs" { print $2 }' || true; fi
            ;;
        *.dmg)
            for app in /Applications/FlowLabs.app "$HOME/Applications/FlowLabs.app"; do
                if [ -d "$app" ]; then defaults read "$app/Contents/Info" CFBundleShortVersionString 2>/dev/null && return 0; fi
            done
            ;;
    esac
    return 0
}

main() {
    system=$(uname -s)
    machine=$(uname -m)
    case "$system" in
        Linux)
            [ "$machine" = "x86_64" ] || [ "$machine" = "amd64" ] ||
                fail "there is no FlowLabs app for Linux on $machine yet. Use the browser version, or the Python package: https://github.com/$REPO#for-developers"
            if command -v apt-get >/dev/null 2>&1; then pattern="-linux-amd64.deb"; else pattern="-linux-x86_64.tar.gz"; fi
            ;;
        Darwin)
            case "$machine" in
                arm64) pattern="-macos-arm64.dmg" ;;
                x86_64) pattern="-macos-x86_64.dmg" ;;
                *) fail "unknown Mac processor: $machine" ;;
            esac
            ;;
        *) fail "this installer is for Linux and macOS. On Windows, run in PowerShell: irm https://raw.githubusercontent.com/$REPO/main/install.ps1 | iex" ;;
    esac

    if [ -n "${FLOWLABS_VERSION:-}" ]; then
        manifest_url="https://github.com/$REPO/releases/download/v${FLOWLABS_VERSION#v}/latest.json"
    else
        manifest_url="https://github.com/$REPO/releases/latest/download/latest.json"
    fi

    work=$(mktemp -d 2>/dev/null || mktemp -d -t flowlabs)
    trap 'rm -rf "$work"' EXIT INT TERM

    say "Finding the latest FlowLabs release..."
    got=0
    download "$manifest_url" "$work/latest.json" quiet || got=$?
    if [ "$got" -eq 4 ] && [ -n "${FLOWLABS_VERSION:-}" ]; then
        fail "there is no FlowLabs ${FLOWLABS_VERSION#v} to download. Check the version at https://github.com/$REPO/releases (a release published minutes ago is still being built)."
    fi
    if [ "$got" -eq 4 ]; then
        # the newest release is still being built: install the one before it, which then updates itself
        got=0
        download "https://api.github.com/repos/$REPO/releases?per_page=10" "$work/releases.json" quiet || got=$?
        if [ "$got" -eq 0 ]; then
            manifest_url=$(newest_manifest_url "$work/releases.json")
            if [ -n "$manifest_url" ]; then
                say "The newest release is still being built. Installing the one before it: FlowLabs updates itself when the new one is ready."
                download "$manifest_url" "$work/latest.json" quiet || got=$?
            else
                got=4
            fi
        fi
    fi
    [ "$got" -ne 4 ] || fail "GitHub has no FlowLabs release to download yet. Try again in a few minutes, or see https://github.com/$REPO/releases"
    [ "$got" -eq 0 ] || fail "could not reach GitHub. Check your internet connection and run the command again."
    version=$(awk -F'"' '/"version":/ { print $4; exit }' "$work/latest.json")
    name="FlowLabs-$version$pattern"
    url=$(asset_field "$work/latest.json" "$name" url)
    expected=$(asset_field "$work/latest.json" "$name" sha256)
    size=$(asset_field "$work/latest.json" "$name" size)
    [ -n "$url" ] && [ -n "$expected" ] || fail "FlowLabs $version has no $name. It may still be building: try again in a few minutes."

    current=$(installed_version "$name")
    done_word="installed"
    if [ -n "$current" ] && [ -z "${FLOWLABS_VERSION:-}" ] && ! version_newer "$version" "$current"; then
        say "FlowLabs $current is installed and up to date."
        return 0
    fi
    if [ -n "$current" ] && [ "$current" != "$version" ]; then
        say "FlowLabs $current is installed. Updating it to $version."
        done_word="updated"
    fi

    say "Downloading FlowLabs $version for this computer ($(( ${size:-0} / 1048576 )) MB)..."
    download "$url" "$work/$name" || fail "the download kept failing. Check your internet connection and run the command again."
    [ "$(sha256_of "$work/$name")" = "$expected" ] || fail "the download does not match the release's checksum. Nothing was installed."
    say "Download checked."

    if [ -n "${FLOWLABS_DRY_RUN:-}" ]; then
        say "FLOWLABS_DRY_RUN is set: $name is downloaded and checked, and not installed."
        return 0
    fi

    case "$name" in
        *.deb)
            say "Installing with apt (it may ask for your password)..."
            if [ "$(id -u)" -eq 0 ]; then apt-get install -y "$work/$name"; else sudo apt-get install -y "$work/$name"; fi
            say ""
            say "FlowLabs $version is $done_word. Open it from your applications menu, or run: flowlabs-app"
            ;;
        *.tar.gz)
            say "Installing for your user..."
            tar -xzf "$work/$name" -C "$work"
            sh "$work/FlowLabs/install.sh"
            say ""
            say "FlowLabs $version is $done_word. For its own window (instead of a browser tab), install your"
            say "distribution's WebKitGTK 4.1 package: webkit2gtk4.1 on Fedora, webkit2gtk-4.1 on Arch."
            case ":$PATH:" in *":$HOME/.local/bin:"*) ;; *) say "To run flowlabs-app from a terminal, add ~/.local/bin to your PATH." ;; esac
            ;;
        *.dmg)
            target="/Applications"
            [ -w "$target" ] || { target="$HOME/Applications"; mkdir -p "$target"; }
            say "Installing FlowLabs.app into $target..."
            mount="$work/mount"
            mkdir -p "$mount"
            hdiutil attach -nobrowse -readonly -quiet -mountpoint "$mount" "$work/$name"
            rm -rf "$target/FlowLabs.app"
            ditto "$mount/FlowLabs.app" "$target/FlowLabs.app"
            hdiutil detach -quiet "$mount"
            say ""
            say "FlowLabs $version is $done_word in $target. Open it from Launchpad, or run: open -a FlowLabs"
            ;;
    esac
    say "Your projects are kept in ~/FlowLabs. From now on FlowLabs updates itself; to update it yourself, run this command again."
}

main "$@"
