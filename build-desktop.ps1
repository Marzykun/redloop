# Build and verify the native Windows app. -Install is per user and needs no admin access.
[CmdletBinding()]
param(
    [switch]$Install,
    [switch]$SkipRestore
)

$ErrorActionPreference = 'Stop'
$previousPath = $env:Path
$previousTarget = $env:CARGO_TARGET_DIR
Push-Location -LiteralPath $PSScriptRoot
try {
    $env:Path = "$HOME\.cargo\bin;$env:Path"
    $env:CARGO_TARGET_DIR = Join-Path $PSScriptRoot 'target'
    if (-not (Get-Command windres.exe -ErrorAction SilentlyContinue)) {
        $tools = Get-ChildItem -Path "$env:LOCALAPPDATA\Microsoft\WinGet\Packages\BrechtSanders.WinLibs.*\mingw64\bin\windres.exe" -File -ErrorAction SilentlyContinue |
            Select-Object -First 1
        if ($tools) { $env:Path = "$($tools.DirectoryName);$env:Path" }
    }
    $hostVersion = rustc -vV
    if ($LASTEXITCODE -ne 0 -or $hostVersion -notcontains 'host: x86_64-pc-windows-gnu') {
        throw 'This build script expects the x86_64-pc-windows-gnu Rust toolchain.'
    }
    if (-not $SkipRestore) {
        npm.cmd --prefix desktop ci --ignore-scripts --no-fund --no-audit
        if ($LASTEXITCODE -ne 0) { throw 'Cannot restore the pinned frontend dependencies.' }
    }
    npm.cmd --prefix desktop run build
    if ($LASTEXITCODE -ne 0) { throw 'Interface build failed.' }
    cargo build --locked --release --features desktop --bin redloop-desktop --bin redloop-browser -j 4
    if ($LASTEXITCODE -ne 0) { throw 'Rust build failed.' }
    node desktop/package.mjs
    if ($LASTEXITCODE -ne 0) { throw 'Packaging failed.' }

    $source = Join-Path $PSScriptRoot 'build\Redloop'
    $items = @('Redloop.exe','WebView2Loader.dll','THIRD-PARTY-NOTICES.txt','redloop-browser.exe','LICENSE','extension') |
        ForEach-Object { Join-Path $source $_ }
    $signature = Get-AuthenticodeSignature -LiteralPath $items[1]
    if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'CN=Microsoft Corporation,') {
        throw 'Cannot verify the Microsoft WebView2 loader.'
    }
    $smoke = Start-Process -FilePath $items[0] -ArgumentList '--self-test' -PassThru -WindowStyle Hidden -WorkingDirectory $source
    if (-not $smoke.WaitForExit(30000)) {
        Stop-Process -Id $smoke.Id
        throw 'Desktop launch test timed out.'
    }
    if ($smoke.ExitCode -ne 0) { throw "Desktop launch failed with code $($smoke.ExitCode)." }
    $archive = Join-Path $PSScriptRoot 'build\Redloop-Windows-x64.zip'
    Compress-Archive -LiteralPath $items -DestinationPath $archive -Force
    Write-Output "Verified Windows package at $archive"
    if ($Install) {
        $destination = Join-Path $env:LOCALAPPDATA 'Programs\Redloop'
        $exe = Join-Path $destination 'Redloop.exe'
        $link = Join-Path ([Environment]::GetFolderPath('Programs')) 'Redloop.lnk'
        $shell = New-Object -ComObject WScript.Shell
        $shortcut = $shell.CreateShortcut($link)
        if ((Test-Path -LiteralPath $link) -and $shortcut.TargetPath -ne $exe) {
            throw 'A Start menu shortcut already uses the name Redloop for a different application.'
        }
        $mark = Join-Path $destination '.redloop-installed'
        if ((Test-Path -LiteralPath $destination) -and -not (Test-Path -LiteralPath $mark)) {
            throw 'The destination is already in use by another application.'
        }
        if (Get-Process -Name Redloop -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $exe }) {
            throw 'Close the running copy of Redloop before updating it.'
        }
        New-Item -ItemType Directory -Path $destination -Force | Out-Null
        Set-Content -LiteralPath $mark -Value 'Redloop desktop' -Encoding Ascii
        Copy-Item -LiteralPath $items[0..4] -Destination $destination -Force
        $extension = Join-Path $destination 'extension'
        New-Item -ItemType Directory -Path $extension -Force | Out-Null
        Get-ChildItem -LiteralPath $items[5] -File | Copy-Item -Destination $extension -Force
        $shortcut.TargetPath = $exe
        $shortcut.WorkingDirectory = $destination
        $shortcut.IconLocation = "$exe,0"
        $shortcut.Description = 'Redloop chat, research and local security tools'
        $shortcut.Save()
        Write-Output "Installed $exe and added a Start menu shortcut."
    }
} finally {
    $env:Path = $previousPath
    $env:CARGO_TARGET_DIR = $previousTarget
    Pop-Location
}
