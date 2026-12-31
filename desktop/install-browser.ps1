# Optional per-user browser. Uses an existing, trusted Chrome for Testing
# download. Never changes another browser's extensions, policies or profile.
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$ChromePath
)
$ErrorActionPreference = 'Stop'
$root = Join-Path $env:LOCALAPPDATA 'Programs\Redloop'
$extension = Join-Path $root 'extension'
$helper = Join-Path $root 'redloop-browser.exe'
$profile = Join-Path $env:LOCALAPPDATA 'Redloop\ResearchProfile'
$browser = Join-Path $root 'browser'
$runtime = Join-Path $browser 'chrome-win64'
$exe = Join-Path $runtime 'chrome.exe'
$mark = Join-Path $browser '.redloop-browser'
$source = Get-Item -LiteralPath $ChromePath
if ($source.Name -ne 'chrome.exe' -or $source.VersionInfo.ProductName -ne 'Google Chrome for Testing') {
    throw 'Select chrome.exe from the trusted Windows x64 Chrome for Testing distribution.'
}
foreach ($file in @('.redloop-installed','Redloop.exe','redloop-browser.exe','extension\manifest.json','extension\setup.html','extension\setup.js')) {
    if (-not (Test-Path -LiteralPath (Join-Path $root $file) -PathType Leaf)) {
        throw 'Install the current version of Redloop before adding the optional browser.'
    }
}
if ((Test-Path -LiteralPath $browser) -and -not (Test-Path -LiteralPath $mark -PathType Leaf)) {
    throw 'The browser destination is already in use.'
}
if ($browser.StartsWith($source.DirectoryName + '\', [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Choose a separate Chrome for Testing download folder.'
}
$lnk = Join-Path ([Environment]::GetFolderPath('Programs')) 'Redloop Browser.lnk'
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($lnk)
if ((Test-Path -LiteralPath $lnk) -and $shortcut.TargetPath -ne $exe) {
    throw 'Another application owns the Redloop Browser shortcut.'
}
if (Get-Process -Name chrome -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $exe }) {
    throw 'Close the separate Redloop Browser before updating its runtime.'
}
New-Item -ItemType Directory -Path $runtime -Force | Out-Null
Set-Content -LiteralPath $mark -Value 'Redloop Browser' -Encoding Ascii
if ($source.FullName -ne $exe) {
    Get-ChildItem -LiteralPath $source.DirectoryName -Force | Copy-Item -Destination $runtime -Recurse -Force
}
if ((Get-FileHash -LiteralPath $exe).Hash -ne (Get-FileHash -LiteralPath $source.FullName).Hash) {
    throw 'Could not verify the browser executable.'
}
& $helper --register
if ($LASTEXITCODE -ne 0) { throw 'Tab Link registration failed.' }
$shortcut.TargetPath = $exe
$shortcut.WorkingDirectory = $runtime
$shortcut.IconLocation = (Join-Path $root 'Redloop.exe') + ',0'
$shortcut.Arguments = '--user-data-dir="' + $profile + '" --load-extension="' + $extension + '" --no-first-run --no-default-browser-check --new-window chrome-extension://imibgnopidhblblopfhmfokeoehcpeaa/setup.html'
$shortcut.Description = 'Separate Chrome for Testing profile with Redloop Tab Link'
$shortcut.Save()
Write-Output "Installed Redloop Browser with Chrome for Testing $($source.VersionInfo.ProductVersion)."
Write-Output 'Open Redloop and then Redloop Browser from Start. Update this separate runtime manually.'
