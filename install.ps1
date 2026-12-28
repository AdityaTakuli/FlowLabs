# Install the FlowLabs desktop app on Windows, with one command in PowerShell:
#
#   irm https://raw.githubusercontent.com/AdityaTakuli/FlowLabs/main/install.ps1 | iex
#
# Run it again to update: it says which version you have and installs the newest one (or nothing, when
# you have it). FlowLabs also updates itself.
#
# It finds the latest release, downloads the Windows installer, checks it against the release's
# SHA-256 checksum, installs FlowLabs for your user (no administrator rights needed) and opens it.
#
# Options (environment variables, set before running):
#   $env:FLOWLABS_VERSION = "0.5.6"   install that version instead of the latest (even an older one)
#   $env:FLOWLABS_DRY_RUN = "1"       download and check, but do not install

# The HTTP status of a failed download (404 when there is no such file), or 0 when there was none.
function Get-FlowLabsStatus($ErrorRecord) {
    $response = $ErrorRecord.Exception.Response
    if ($response -and $response.StatusCode) { return [int]$response.StatusCode }
    return 0
}

# Downloads are retried: GitHub's file servers sometimes drop a connection mid-way.
# A missing file (404) is not retried.
function Invoke-FlowLabsDownload($Uri, $OutFile) {
    for ($attempt = 1; ; $attempt++) {
        try {
            if ($OutFile) { return Invoke-WebRequest -Uri $Uri -OutFile $OutFile -UseBasicParsing }
            return Invoke-WebRequest -Uri $Uri -UseBasicParsing -TimeoutSec 60
        } catch {
            if ($OutFile) { Remove-Item $OutFile -ErrorAction SilentlyContinue }
            $status = Get-FlowLabsStatus $_
            if ($attempt -ge 5 -or $status -eq 404 -or $status -eq 410) { throw }
            Write-Host "The connection dropped. Trying again ($attempt of 4)..."
            Start-Sleep -Seconds ($attempt * 2)
        }
    }
}

# SHA-256 with .NET rather than Get-FileHash, which Windows PowerShell cannot load when it was started
# from PowerShell 7 (it then looks for its modules in PowerShell 7's folders).
function Get-FlowLabsSha256($Path) {
    $stream = [IO.File]::OpenRead($Path)
    try {
        $sha = [Security.Cryptography.SHA256]::Create()
        return ([BitConverter]::ToString($sha.ComputeHash($stream)) -replace "-", "").ToLower()
    } finally {
        $stream.Dispose()
    }
}

function Read-FlowLabsJson($Uri) {
    # GitHub serves release files as application/octet-stream, so decode and parse it ourselves
    $response = Invoke-FlowLabsDownload $Uri
    $text = if ($response.Content -is [byte[]]) { [Text.Encoding]::UTF8.GetString($response.Content) } else { [string]$response.Content }
    return $text | ConvertFrom-Json
}

# The installed FlowLabs's version, from its entry in Settings > Apps (null when there is none).
function Get-FlowLabsInstalledVersion {
    $keys = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\FlowLabs_is1",
            "HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\FlowLabs_is1",
            "HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\FlowLabs_is1"
    foreach ($key in $keys) {
        $entry = Get-ItemProperty -Path $key -ErrorAction SilentlyContinue
        if ($entry -and $entry.DisplayVersion) { return [string]$entry.DisplayVersion }
    }
    return $null
}

# Whether version $A is newer than $B (0.5.10 is newer than 0.5.9). Unreadable versions count as newer.
function Test-FlowLabsNewer($A, $B) {
    try { return [version]$A -gt [version]$B } catch { return $true }
}

function Install-FlowLabs {
    $ErrorActionPreference = "Stop"
    $ProgressPreference = "SilentlyContinue"   # much faster downloads in Windows PowerShell 5.1
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

    $repo = "AdityaTakuli/FlowLabs"
    if (-not [Environment]::Is64BitOperatingSystem) { throw "FlowLabs needs 64-bit Windows." }
    if ($env:FLOWLABS_VERSION) {
        $manifestUrl = "https://github.com/$repo/releases/download/v$($env:FLOWLABS_VERSION.TrimStart('v'))/latest.json"
    } else {
        $manifestUrl = "https://github.com/$repo/releases/latest/download/latest.json"
    }

    Write-Host "Finding the latest FlowLabs release..."
    $manifest = $null
    try { $manifest = Read-FlowLabsJson $manifestUrl }
    catch {
        if ((Get-FlowLabsStatus $_) -ne 404) { throw "Could not reach GitHub. Check your internet connection and run the command again." }
        if ($env:FLOWLABS_VERSION) {
            throw "There is no FlowLabs $($env:FLOWLABS_VERSION.TrimStart('v')) to download. Check the version at https://github.com/$repo/releases (a release published minutes ago is still being built)."
        }
    }
    if (-not $manifest) {
        # the newest release is still being built: install the one before it, which then updates itself
        try {
            $releases = Read-FlowLabsJson "https://api.github.com/repos/$repo/releases?per_page=10"
            $url = $releases | ForEach-Object { $_.assets } | Where-Object { $_.name -eq "latest.json" } |
                Select-Object -First 1 -ExpandProperty browser_download_url
            if ($url) {
                Write-Host "The newest release is still being built. Installing the one before it: FlowLabs updates itself when the new one is ready."
                $manifest = Read-FlowLabsJson $url
            }
        } catch {
            throw "Could not reach GitHub. Check your internet connection and run the command again."
        }
        if (-not $manifest) { throw "GitHub has no FlowLabs release to download yet. Try again in a few minutes, or see https://github.com/$repo/releases" }
    }
    $asset = $manifest.assets | Where-Object { $_.name -like "*-windows-x64-setup.exe" } | Select-Object -First 1
    if (-not $asset) { throw "FlowLabs $($manifest.version) has no Windows installer yet. It may still be building: try again in a few minutes." }

    $current = Get-FlowLabsInstalledVersion
    $doneWord = "installed"
    if ($current -and -not $env:FLOWLABS_VERSION -and -not (Test-FlowLabsNewer $manifest.version $current)) {
        Write-Host "FlowLabs $current is installed and up to date."
        return
    }
    if ($current -and $current -ne $manifest.version) {
        Write-Host "FlowLabs $current is installed. Updating it to $($manifest.version)."
        $doneWord = "updated"
    }

    $file = Join-Path $env:TEMP $asset.name
    Write-Host "Downloading FlowLabs $($manifest.version) ($([math]::Round($asset.size / 1MB)) MB)..."
    try { Invoke-FlowLabsDownload $asset.url $file | Out-Null }
    catch { throw "The download kept failing. Check your internet connection and run the command again." }
    $hash = Get-FlowLabsSha256 $file
    if ($hash -ne $asset.sha256) {
        Remove-Item $file -ErrorAction SilentlyContinue
        throw "The download does not match the release's checksum. Nothing was installed."
    }
    Write-Host "Download checked."

    if ($env:FLOWLABS_DRY_RUN) {
        Write-Host "FLOWLABS_DRY_RUN is set: $file is downloaded and checked, and not installed."
        return
    }

    Write-Host "Installing (FlowLabs closes first if it is open)..."
    $setup = Start-Process -FilePath $file -ArgumentList "/SILENT", "/SUPPRESSMSGBOXES", "/NORESTART", "/CLOSEAPPLICATIONS" -Wait -PassThru
    Remove-Item $file -ErrorAction SilentlyContinue
    if ($setup.ExitCode -ne 0) { throw "The installer stopped with code $($setup.ExitCode)." }
    Write-Host ""
    Write-Host "FlowLabs $($manifest.version) is $doneWord and opening. It is in the Start menu and on your desktop."
    Write-Host "Your projects are kept in $env:USERPROFILE\FlowLabs. From now on FlowLabs updates itself; to update it yourself, run this command again."
}

Install-FlowLabs
