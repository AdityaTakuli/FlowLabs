"""The one-line installers read latest.json, which the release workflow writes with
scripts/release_manifest.py: keep the two in step."""

from __future__ import annotations

import functools
import http.server
import json
import os
import re
import shutil
import subprocess
import sys
import threading
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import release_manifest  # noqa: E402

needs_sh = pytest.mark.skipif(shutil.which("sh") is None, reason="needs a POSIX shell")


@needs_sh
def test_install_sh_reads_the_release_manifest(tmp_path):
    files = tmp_path / "assets"
    files.mkdir()
    for name in (
        "FlowLabs-9.9.9-linux-amd64.deb",
        "FlowLabs-9.9.9-linux-x86_64.tar.gz",
        "FlowLabs-9.9.9-macos-arm64.dmg",
    ):
        (files / name).write_bytes(name.encode())
    manifest = release_manifest.manifest("v9.9.9", files)
    manifest["notes"] = 'Notes that mention "name": "FlowLabs-9.9.9-linux-amd64.deb" do not confuse it.'
    written = tmp_path / "latest.json"
    written.write_text(json.dumps(manifest, indent=1))  # exactly as the workflow writes it

    script = (ROOT / "install.sh").read_text()
    helper = re.search(r"^asset_field\(\).*?^}", script, re.S | re.M)
    assert helper, "install.sh lost its asset_field function"
    (tmp_path / "helper.sh").write_text(helper.group(0))

    def field(name: str, key: str) -> str:
        command = f'. "{tmp_path / "helper.sh"}"; asset_field "{written}" "{name}" {key}'
        return subprocess.run(["sh", "-c", command], capture_output=True, text=True, check=True).stdout.strip()

    deb = next(a for a in manifest["assets"] if a["name"].endswith(".deb"))
    assert field(deb["name"], "sha256") == deb["sha256"]
    assert field(deb["name"], "url") == deb["url"]
    assert field(deb["name"], "size") == str(deb["size"])
    assert (
        field("FlowLabs-9.9.9-macos-arm64.dmg", "sha256")
        == next(a for a in manifest["assets"] if a["name"].endswith(".dmg"))["sha256"]
    )
    assert field("FlowLabs-9.9.9-windows-x64-setup.exe", "sha256") == ""

    version = subprocess.run(["sh", "-c", f"""awk -F'"' '/"version":/ {{ print $4; exit }}' "{written}" """],
                             capture_output=True, text=True, check=True).stdout.strip()  # fmt: skip
    assert version == "9.9.9"


def test_install_scripts_name_the_files_the_build_makes():
    build = (ROOT / "scripts" / "build_app.py").read_text()
    script = (ROOT / "install.sh").read_text()
    windows = (ROOT / "install.ps1").read_text()
    for suffix in ("-linux-amd64.deb", "-linux-x86_64.tar.gz", "-macos-arm64.dmg", "-macos-x86_64.dmg"):
        assert suffix in script
    assert "*-windows-x64-setup.exe" in windows and "windows-x64-setup" in build
    assert "linux-{arch}.deb" in build and "def archive_name" in build


FAKE_CURL = r"""#!/bin/sh
# Serves files from $SITE by URL (https:// dropped, ? as _), as curl -o FILE -w '%{http_code}' URL does.
out=""; url=""
while [ $# -gt 0 ]; do
    case "$1" in
        -o | -w | --connect-timeout) [ "$1" = -o ] && out="$2"; shift 2 ;;
        -*) shift ;;
        *) url="$1"; shift ;;
    esac
done
printf '%s\n' "$url" >> "$SITE/requests.log"
file="$SITE/$(printf '%s' "$url" | sed 's|^https://||; s|?|_|g')"
if [ -f "$file" ]; then cp "$file" "$out"; printf 200; else printf 'Not Found' > "$out"; printf 404; fi
"""


@pytest.fixture
def site(tmp_path):
    """A fake GitHub: v9.9.8 is finished, v9.9.9 is published and still being built (no latest.json)."""
    root = tmp_path / "site"
    folder = tmp_path / "assets"
    folder.mkdir()
    for name in ("FlowLabs-9.9.8-linux-amd64.deb", "FlowLabs-9.9.8-linux-x86_64.tar.gz", "FlowLabs-9.9.8-macos-arm64.dmg",
                 "FlowLabs-9.9.8-macos-x86_64.dmg", "FlowLabs-9.9.8-windows-x64-setup.exe"):  # fmt: skip
        (folder / name).write_bytes(name.encode() * 50)
    manifest = release_manifest.manifest("v9.9.8", folder)
    old = root / f"github.com/{release_manifest.REPO}/releases/download/v9.9.8"
    old.mkdir(parents=True)
    (old / "latest.json").write_text(json.dumps(manifest, indent=1))
    for p in folder.iterdir():
        shutil.copy(p, old / p.name)
    api = root / f"api.github.com/repos/{release_manifest.REPO}"
    api.mkdir(parents=True)
    newest = {"tag_name": "v9.9.9", "assets": [{"name": "flowlabs-9.9.9.tar.gz", "browser_download_url":
              f"https://github.com/{release_manifest.REPO}/releases/download/v9.9.9/flowlabs-9.9.9.tar.gz"}]}  # fmt: skip
    finished = {"tag_name": "v9.9.8", "assets": [{"name": "latest.json", "browser_download_url":
                f"https://github.com/{release_manifest.REPO}/releases/download/v9.9.8/latest.json"}]}  # fmt: skip
    (api / "releases_per_page=10").write_text(json.dumps([newest, finished], indent=2))
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    (bin_dir / "curl").write_text(FAKE_CURL)
    (bin_dir / "uname").write_text('#!/bin/sh\n[ "$1" = -m ] && echo x86_64 || echo Linux\n')
    (bin_dir / "sleep").write_text("#!/bin/sh\n")
    # an apt system where $INSTALLED is the installed FlowLabs (none when it is empty)
    (bin_dir / "apt-get").write_text("#!/bin/sh\necho 'apt-get must not run in a dry run' >&2\nexit 1\n")
    (bin_dir / "dpkg-query").write_text(
        '#!/bin/sh\n[ -n "$INSTALLED" ] || { echo "dpkg-query: no packages found" >&2; exit 1; }\n'
        'printf "install ok installed|%s" "$INSTALLED"\n'
    )
    for tool in bin_dir.iterdir():
        tool.chmod(0o755)
    return root, bin_dir


def run_installer(site, **env):
    root, bin_dir = site
    environment = {"PATH": f"{bin_dir}:/usr/bin:/bin", "HOME": str(root.parent), "SITE": str(root),
                   "FLOWLABS_DRY_RUN": "1", **env}  # fmt: skip
    done = subprocess.run(["sh", str(ROOT / "install.sh")], capture_output=True, text=True, env=environment, timeout=60)
    requests = (root / "requests.log").read_text().split() if (root / "requests.log").exists() else []
    return done, requests


needs_unix = pytest.mark.skipif(
    sys.platform == "win32" or shutil.which("sh") is None, reason="runs install.sh with a fake curl"
)


@needs_unix
def test_install_sh_takes_the_release_before_one_still_being_built(site):
    done, requests = run_installer(site)
    assert done.returncode == 0, done.stderr
    assert "still being built" in done.stdout and "FlowLabs 9.9.8" in done.stdout and "Download checked." in done.stdout
    assert "connection dropped" not in done.stdout + done.stderr  # a 404 is not retried
    assert requests[0].endswith("/releases/latest/download/latest.json") and requests.count(requests[0]) == 1
    assert requests[1].startswith("https://api.github.com/") and requests[2].endswith("/v9.9.8/latest.json")


@needs_unix
def test_install_sh_installs_the_latest_release(site):
    root, _ = site
    latest = root / f"github.com/{release_manifest.REPO}/releases/latest/download"
    latest.mkdir(parents=True)
    shutil.copy(root / f"github.com/{release_manifest.REPO}/releases/download/v9.9.8/latest.json", latest)
    done, requests = run_installer(site)
    assert done.returncode == 0, done.stderr
    assert "still being built" not in done.stdout and "FlowLabs 9.9.8" in done.stdout
    assert not any("api.github.com" in r for r in requests)


@needs_unix
def test_install_sh_names_a_version_that_does_not_exist(site):
    done, requests = run_installer(site, FLOWLABS_VERSION="1.2.3")
    assert done.returncode == 1
    assert "no FlowLabs 1.2.3 to download" in done.stderr and "connection" not in done.stderr
    assert requests == [f"https://github.com/{release_manifest.REPO}/releases/download/v1.2.3/latest.json"]


# install.ps1 against a local web server holding the same fake GitHub: Invoke-WebRequest is wrapped to
# send each https URL there, so 404s come back as the real cmdlet reports them (Windows PowerShell 5.1
# and PowerShell 7 report them differently).
POWERSHELLS = [shell for shell in ("pwsh", "powershell") if shutil.which(shell)]
WRAP = r"""
$ErrorActionPreference = "Stop"  # any error fails the run, with its whole message
function Invoke-WebRequest {
    param([string]$Uri, [string]$OutFile, [switch]$UseBasicParsing, [int]$TimeoutSec = 60)
    Add-Content -Path $env:REQUESTS_LOG -Value $Uri
    $local = ($Uri -replace '^https://', "http://127.0.0.1:$($env:SITE_PORT)/") -replace '\?', '_'
    if ($OutFile) { return Microsoft.PowerShell.Utility\Invoke-WebRequest -Uri $local -OutFile $OutFile -UseBasicParsing }
    return Microsoft.PowerShell.Utility\Invoke-WebRequest -Uri $local -UseBasicParsing -TimeoutSec $TimeoutSec
}
function Start-Sleep { }
$script = Get-Content -Raw $env:INSTALLER
if ($env:INSTALLED) {
    # $INSTALLED is the installed FlowLabs, instead of the one in the registry
    function Get-FlowLabsInstalledVersion { return $env:INSTALLED }
    $script = $script -replace 'function Get-FlowLabsInstalledVersion\b', 'function Get-FlowLabsInstalledVersionFromRegistry'
}
$script | Invoke-Expression
"""


@pytest.fixture
def served(site, tmp_path):
    root, _ = site
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(root))
    handler.log_message = lambda *args: None  # type: ignore[attr-defined]
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield root, server.server_address[1]
    server.shutdown()


def run_ps_installer(shell, served, tmp_path, **env):
    _, port = served
    log = tmp_path / "ps-requests.log"
    log.write_text("")
    (tmp_path / "wrap.ps1").write_text(WRAP)
    environment = {k: v for k, v in os.environ.items() if k != "FLOWLABS_VERSION"}
    environment.update(SITE_PORT=str(port), REQUESTS_LOG=str(log), TEMP=str(tmp_path), INSTALLER=str(ROOT / "install.ps1"),
                       FLOWLABS_DRY_RUN="1", **env)  # fmt: skip
    done = subprocess.run([shell, "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", str(tmp_path / "wrap.ps1")],
                          capture_output=True, text=True, env=environment, timeout=120)  # fmt: skip
    return done, log.read_text().split()


@pytest.mark.parametrize("shell", POWERSHELLS or [pytest.param("pwsh", marks=pytest.mark.skip(reason="no PowerShell"))])
def test_install_ps1_takes_the_release_before_one_still_being_built(shell, served, tmp_path):
    done, requests = run_ps_installer(shell, served, tmp_path)
    assert done.returncode == 0, done.stdout + done.stderr
    assert "still being built" in done.stdout and "FlowLabs 9.9.8" in done.stdout and "Download checked." in done.stdout
    assert "connection dropped" not in done.stdout
    assert requests[0].endswith("/releases/latest/download/latest.json") and requests.count(requests[0]) == 1
    assert requests[1].startswith("https://api.github.com/") and requests[2].endswith("/v9.9.8/latest.json")
    assert requests[3].endswith("/FlowLabs-9.9.8-windows-x64-setup.exe")


@pytest.mark.parametrize("shell", POWERSHELLS or [pytest.param("pwsh", marks=pytest.mark.skip(reason="no PowerShell"))])
def test_install_ps1_names_a_version_that_does_not_exist(shell, served, tmp_path):
    done, requests = run_ps_installer(shell, served, tmp_path, FLOWLABS_VERSION="1.2.3")
    assert done.returncode != 0
    assert "no FlowLabs 1.2.3 to download" in done.stdout + done.stderr and "connection dropped" not in done.stdout
    assert requests == [f"https://github.com/{release_manifest.REPO}/releases/download/v1.2.3/latest.json"]


def publish_latest(site):
    """The release has finished building: latest.json is on it."""
    root, _ = site
    latest = root / f"github.com/{release_manifest.REPO}/releases/latest/download"
    latest.mkdir(parents=True)
    shutil.copy(root / f"github.com/{release_manifest.REPO}/releases/download/v9.9.8/latest.json", latest)


@needs_unix
def test_install_sh_updates_an_older_flowlabs(site):
    publish_latest(site)
    done, requests = run_installer(site, INSTALLED="9.9.7")
    assert done.returncode == 0, done.stderr
    assert "FlowLabs 9.9.7 is installed. Updating it to 9.9.8." in done.stdout and "Download checked." in done.stdout
    assert requests[-1].endswith("/FlowLabs-9.9.8-linux-amd64.deb")


@needs_unix
def test_install_sh_does_nothing_when_flowlabs_is_up_to_date(site):
    publish_latest(site)
    for installed in ("9.9.8", "9.10.0"):  # the same, or newer than the latest release
        done, requests = run_installer(site, INSTALLED=installed)
        assert done.returncode == 0, done.stderr
        assert f"FlowLabs {installed} is installed and up to date." in done.stdout and "Downloading" not in done.stdout
        assert not any(r.endswith(".deb") for r in requests)
    done, _ = run_installer(site, INSTALLED="9.9.8", FLOWLABS_VERSION="9.9.8")  # asked for: installed again
    assert done.returncode == 0 and "Download checked." in done.stdout and "Updating" not in done.stdout


@pytest.mark.parametrize("shell", POWERSHELLS or [pytest.param("pwsh", marks=pytest.mark.skip(reason="no PowerShell"))])
def test_install_ps1_updates_or_says_it_is_up_to_date(shell, site, served, tmp_path):
    publish_latest(site)
    done, requests = run_ps_installer(shell, served, tmp_path, INSTALLED="9.9.7")
    assert done.returncode == 0, done.stdout + done.stderr
    assert "FlowLabs 9.9.7 is installed. Updating it to 9.9.8." in done.stdout and "Download checked." in done.stdout
    done, requests = run_ps_installer(shell, served, tmp_path, INSTALLED="9.9.8")
    assert done.returncode == 0, done.stdout + done.stderr
    assert "FlowLabs 9.9.8 is installed and up to date." in done.stdout and "Downloading" not in done.stdout
    assert not any(r.endswith(".exe") for r in requests)


def test_the_mac_disk_image_is_retried_when_hdiutil_is_busy(tmp_path, monkeypatch):
    """hdiutil sometimes says "Resource busy" on CI's Macs (v0.5.12's Intel build failed on it)."""
    import build_app

    (tmp_path / "FlowLabs.app").mkdir()
    monkeypatch.setattr(build_app, "DIST", tmp_path)
    monkeypatch.setattr(build_app.shutil, "which", lambda name: f"/usr/bin/{name}")
    monkeypatch.setattr(build_app.time, "sleep", lambda seconds: None)
    calls: list[list[str]] = []

    def run(command, **kwargs):
        calls.append(command)
        if len(calls) < 3:
            raise subprocess.CalledProcessError(1, command)

    monkeypatch.setattr(build_app, "run", run)
    assert build_app.package_macos().suffix == ".dmg"
    assert len(calls) == 3 and calls[0][:2] == ["hdiutil", "create"]
