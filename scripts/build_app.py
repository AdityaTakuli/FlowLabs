"""Build the FlowLabs desktop app for this operating system.

    python scripts/build_app.py              # web app + PyInstaller bundle + an installable archive
    python scripts/build_app.py --no-web     # reuse the bundled web app
    python scripts/build_app.py --no-package # stop after the PyInstaller bundle

Output in ``dist/``:

* Linux   ``FlowLabs-<version>-linux-<arch>.deb`` (Debian/Ubuntu) and ``.tar.gz`` with ``install.sh``
* macOS   ``FlowLabs.app`` and ``FlowLabs-<version>-macos-<arch>.dmg``
* Windows ``FlowLabs-<version>-windows-<arch>.zip``, plus an installer when Inno Setup is installed
"""

from __future__ import annotations

import argparse
import os
import platform
import shutil
import subprocess
import sys
import tarfile
import time
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "dist"
BUNDLE = DIST / "FlowLabs"
sys.path.insert(0, str(ROOT / "src"))
from flowlabs import __version__ as VERSION  # noqa: E402

DESKTOP_ENTRY = """[Desktop Entry]
Type=Application
Name=FlowLabs
Comment=Visual machine learning: data to model, no code
Exec={exec}
Icon={icon}
Terminal=false
Categories=Science;ArtificialIntelligence;
StartupWMClass=FlowLabs
"""
INSTALL_SH = """#!/bin/sh
# Install FlowLabs for the current user: files in ~/.local/share/flowlabs, a menu entry, flowlabs-app.
set -e
here=$(cd "$(dirname "$0")" && pwd)
target="$HOME/.local/share/flowlabs"
rm -rf "$target"
mkdir -p "$target" "$HOME/.local/bin" "$HOME/.local/share/applications"
cp -R "$here"/* "$target"/
ln -sf "$target/flowlabs" "$HOME/.local/bin/flowlabs-app"
sed "s|{exec}|$target/flowlabs|; s|{icon}|$target/flowlabs.png|" "$here/FlowLabs.desktop.in" \\
    > "$HOME/.local/share/applications/FlowLabs.desktop"
echo "FlowLabs installed. Start it from your applications menu, or run flowlabs-app."
"""
INNO = r"""
[Setup]
AppId=FlowLabs
AppName=FlowLabs
AppVersion={#MyAppVersion}
DefaultDirName={autopf}\FlowLabs
DefaultGroupName=FlowLabs
OutputDir={#MyOutputDir}
OutputBaseFilename=FlowLabs-{#MyAppVersion}-windows-x64-setup
SetupIconFile={#MySourceDir}\..\..\packaging\icons\flowlabs.ico
Compression=lzma2
SolidCompression=yes
PrivilegesRequired=lowest
CloseApplications=yes
RestartApplications=no
ArchitecturesInstallIn64BitMode=x64compatible

[Files]
Source: "{#MySourceDir}\*"; DestDir: "{app}"; Flags: recursesubdirs

[Icons]
Name: "{group}\FlowLabs"; Filename: "{app}\FlowLabs.exe"
Name: "{userdesktop}\FlowLabs"; Filename: "{app}\FlowLabs.exe"

[Run]
Filename: "{app}\FlowLabs.exe"; Description: "Start FlowLabs"; Flags: nowait postinstall skipifsilent
; an update installs silently from inside FlowLabs, then starts it again
Filename: "{app}\FlowLabs.exe"; Flags: nowait; Check: WizardSilent
"""


def run(command: list[str], **kwargs: object) -> None:
    print("$", " ".join(command), flush=True)
    subprocess.run(command, check=True, **kwargs)  # type: ignore[arg-type]


def archive_name(suffix: str) -> Path:
    machine = {"amd64": "x64", "x86_64": "x86_64", "arm64": "arm64", "aarch64": "arm64"}.get(
        platform.machine().lower(), platform.machine().lower()
    )
    system = {"darwin": "macos", "win32": "windows"}.get(sys.platform, "linux")
    return DIST / f"FlowLabs-{VERSION}-{system}-{machine}{suffix}"


DUCKDB_EXTENSIONS = ("httpfs", "azure", "aws")


def fetch_duckdb_extensions() -> None:
    """DuckDB's cloud storage extensions for this system, bundled so S3, Azure and Google Cloud
    Storage work without a download on first use (the spec picks up build/duckdb_extensions)."""
    import duckdb

    folder = ROOT / "build" / "duckdb_extensions"
    shutil.rmtree(folder, ignore_errors=True)
    folder.mkdir(parents=True)
    connection = duckdb.connect()
    connection.execute(f"SET extension_directory = '{folder.as_posix()}'")
    for name in DUCKDB_EXTENSIONS:
        connection.execute(f"INSTALL {name}")
    connection.close()
    # Shipped gzipped: DuckDB appends metadata after the Mach-O code, so macOS codesign rejects the
    # raw files when PyInstaller signs binaries it finds among the data. The app unpacks them on use.
    import gzip

    for extension in folder.rglob("*.duckdb_extension"):
        with extension.open("rb") as raw, gzip.open(f"{extension}.gz", "wb", compresslevel=6) as packed:
            shutil.copyfileobj(raw, packed)
        extension.unlink()
    print("DuckDB extensions:", ", ".join(sorted(p.name for p in folder.rglob("*.duckdb_extension.gz"))), flush=True)


def build_bundle(web: bool) -> None:
    if web:
        run([sys.executable, str(ROOT / "scripts" / "bundle_web.py")])
    fetch_duckdb_extensions()
    shutil.rmtree(BUNDLE, ignore_errors=True)
    shutil.rmtree(DIST / "FlowLabs.app", ignore_errors=True)
    run(
        [sys.executable, "-m", "PyInstaller", "--noconfirm", "--clean", str(ROOT / "packaging" / "flowlabs.spec")],
        cwd=ROOT,
    )


def package_linux() -> Path:
    shutil.copy(ROOT / "packaging" / "icons" / "flowlabs.png", BUNDLE / "flowlabs.png")
    (BUNDLE / "FlowLabs.desktop.in").write_text(DESKTOP_ENTRY, encoding="utf-8")
    installer = BUNDLE / "install.sh"
    installer.write_text(INSTALL_SH, encoding="utf-8")
    installer.chmod(0o755)
    target = archive_name(".tar.gz")
    target.unlink(missing_ok=True)
    with tarfile.open(target, "w:gz") as archive:
        archive.add(BUNDLE, arcname="FlowLabs")
    return target


DEB_CONTROL = """Package: flowlabs
Version: {version}
Section: science
Priority: optional
Architecture: {arch}
Maintainer: FlowLabs <https://github.com/AdityaTakuli/FlowLabs>
Homepage: https://github.com/AdityaTakuli/FlowLabs
Depends: libgtk-3-0t64 | libgtk-3-0, libwebkit2gtk-4.1-0
Description: Visual machine learning: data to model, no code
 FlowLabs takes a table or a folder of images, cleans it, trains and compares
 models (classic machine learning and neural networks) and exports the best one.
"""


def package_deb() -> Path | None:
    """A .deb for Debian and Ubuntu: installs to /opt/flowlabs with a menu entry and `flowlabs-app`."""
    if not shutil.which("dpkg-deb"):
        print("dpkg-deb not found: skipping the .deb")
        return None
    arch = {"x86_64": "amd64", "aarch64": "arm64"}.get(platform.machine().lower(), platform.machine().lower())
    root = DIST / "deb"
    shutil.rmtree(root, ignore_errors=True)
    shutil.copytree(BUNDLE, root / "opt" / "flowlabs", symlinks=True,
                    ignore=shutil.ignore_patterns("install.sh", "FlowLabs.desktop.in"))  # fmt: skip
    (root / "usr" / "bin").mkdir(parents=True)
    (root / "usr" / "bin" / "flowlabs-app").symlink_to("/opt/flowlabs/flowlabs")
    icon = root / "usr" / "share" / "icons" / "hicolor" / "256x256" / "apps"
    icon.mkdir(parents=True)
    shutil.copy(ROOT / "packaging" / "icons" / "flowlabs-256.png", icon / "flowlabs.png")
    scalable = root / "usr" / "share" / "icons" / "hicolor" / "scalable" / "apps"
    scalable.mkdir(parents=True)
    shutil.copy(ROOT / "packaging" / "icons" / "flowlabs.svg", scalable / "flowlabs.svg")
    applications = root / "usr" / "share" / "applications"
    applications.mkdir(parents=True)
    (applications / "flowlabs.desktop").write_text(DESKTOP_ENTRY.format(exec="/opt/flowlabs/flowlabs", icon="flowlabs"))
    (root / "DEBIAN").mkdir()
    (root / "DEBIAN" / "control").write_text(DEB_CONTROL.format(version=VERSION, arch=arch), encoding="utf-8")
    for path in [root, *root.rglob("*")]:  # system files: writable by root only
        if not path.is_symlink():
            path.chmod(0o755 if path.is_dir() or path.stat().st_mode & 0o111 else 0o644)
    target = DIST / f"FlowLabs-{VERSION}-linux-{arch}.deb"
    target.unlink(missing_ok=True)
    run(["dpkg-deb", "--root-owner-group", "-Zgzip", "--build", str(root), str(target)])
    shutil.rmtree(root)
    return target


def package_macos() -> Path:
    app = DIST / "FlowLabs.app"
    if not app.is_dir():
        raise SystemExit("PyInstaller did not produce FlowLabs.app")
    target = archive_name(".dmg")
    target.unlink(missing_ok=True)
    if shutil.which("hdiutil"):
        # hdiutil sometimes fails with "Resource busy" while macOS still looks at the new app
        # (Spotlight, XProtect): wait and try again rather than fail the release
        command = ["hdiutil", "create", "-volname", "FlowLabs", "-srcfolder", str(app), "-ov", "-format", "UDZO"]
        for attempt in range(1, 6):
            try:
                run([*command, str(target)])
                return target
            except subprocess.CalledProcessError:
                if attempt == 5:
                    raise
                print(f"hdiutil failed (attempt {attempt} of 5), trying again", flush=True)
                target.unlink(missing_ok=True)
                time.sleep(attempt * 10)
    fallback = archive_name(".zip")
    run(["ditto", "-c", "-k", "--keepParent", str(app), str(fallback)])
    return fallback


def package_windows() -> Path:
    target = archive_name(".zip")
    target.unlink(missing_ok=True)
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as archive:
        for path in BUNDLE.rglob("*"):
            if path.is_file():
                archive.write(path, Path("FlowLabs") / path.relative_to(BUNDLE))
    inno = shutil.which("iscc")
    if inno:
        script = DIST / "flowlabs.iss"
        script.write_text(INNO, encoding="utf-8")
        run([inno, f"/DMyAppVersion={VERSION}", f"/DMySourceDir={BUNDLE}", f"/DMyOutputDir={DIST}", str(script)])
    return target


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--no-web", action="store_true", help="reuse the bundled web app")
    parser.add_argument("--no-package", action="store_true", help="stop after the PyInstaller bundle")
    arguments = parser.parse_args(argv)
    build_bundle(web=not arguments.no_web)
    if arguments.no_package:
        print(f"bundle: {BUNDLE}")
        return 0
    package = {"darwin": package_macos, "win32": package_windows}.get(sys.platform, package_linux)()
    if sys.platform.startswith("linux"):
        deb = package_deb()
        if deb:
            print(f"package: {deb} ({deb.stat().st_size / 1e6:.0f} MB)")
    size = sum(f.stat().st_size for f in BUNDLE.rglob("*") if f.is_file()) if BUNDLE.is_dir() else 0
    print(f"bundle: {BUNDLE} ({size / 1e6:.0f} MB)")
    print(f"package: {package} ({package.stat().st_size / 1e6:.0f} MB)")
    return 0


if __name__ == "__main__":
    os.environ.setdefault("PYTHONHASHSEED", "0")
    sys.exit(main())
