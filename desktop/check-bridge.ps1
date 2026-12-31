# Exercise the packaged native messaging relay without touching real browser
# registrations, user profiles or the Redloop workspace.
[CmdletBinding()]
param([string]$Executable)
if (-not $Executable) { $Executable = Join-Path $PSScriptRoot '..\build\Redloop\redloop-browser.exe' }
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
$exe = (Resolve-Path -LiteralPath $Executable).Path
$testRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot 'test-out'))
$dir = Join-Path $testRoot ('bridge-' + [Guid]::NewGuid().ToString('N'))
$vault = Join-Path $dir 'Redloop\TabLink'
New-Item -ItemType Directory -Path $vault -Force | Out-Null
$pipeName = 'redloop-' + [Guid]::NewGuid().ToString('N') + [Guid]::NewGuid().ToString('N').Substring(0,16)
$record = @{pipe = '\\.\pipe\' + $pipeName} | ConvertTo-Json -Compress
$bytes = [Text.Encoding]::UTF8.GetBytes($record)
$sealed = [Security.Cryptography.ProtectedData]::Protect($bytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)
[IO.File]::WriteAllBytes((Join-Path $vault 'workspace.bin'),$sealed)
$pipe = [IO.Pipes.NamedPipeServerStream]::new($pipeName,[IO.Pipes.PipeDirection]::InOut,1,
    [IO.Pipes.PipeTransmissionMode]::Byte,[IO.Pipes.PipeOptions]::Asynchronous)
function Start-RedloopTestHelper([string]$Origin) {
    $info = [Diagnostics.ProcessStartInfo]::new()
    $info.FileName = $exe
    $info.Arguments = $Origin
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.WindowStyle = [Diagnostics.ProcessWindowStyle]::Hidden
    $info.RedirectStandardInput = $true
    $info.RedirectStandardOutput = $true
    $info.EnvironmentVariables['LOCALAPPDATA'] = $dir
    return [Diagnostics.Process]::Start($info)
}
function Test-RedloopFrame([IO.Stream]$Writer, [IO.Stream]$Reader, [string]$Json) {
    $body = [Text.Encoding]::UTF8.GetBytes($Json)
    $raw = [byte[]]([BitConverter]::GetBytes([int]$body.Length) + $body)
    $Writer.Write($raw, 0, $raw.Length)
    $Writer.Flush()
    $received = [byte[]]::new($raw.Length)
    $offset = 0
    while ($offset -lt $raw.Length) {
        $read = $Reader.ReadAsync($received, $offset, $received.Length - $offset)
        if (-not $read.Wait(5000)) { throw 'Native message transfer timed out.' }
        if ($read.Result -le 0) { throw 'Unexpected end of native message stream.' }
        $offset += $read.Result
    }
    if ([Convert]::ToBase64String($raw) -ne [Convert]::ToBase64String($received)) { throw 'Relay corrupted message.' }
}
try {
    $bad = Start-RedloopTestHelper 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/'
    if (-not $bad.WaitForExit(5000) -or $bad.ExitCode -eq 0) { throw 'Unexpected extension accepted.' }
    $helper = Start-RedloopTestHelper 'chrome-extension://imibgnopidhblblopfhmfokeoehcpeaa/'
    if (-not $pipe.WaitForConnectionAsync().Wait(5000)) { throw 'No local helper connection.' }
    Test-RedloopFrame $helper.StandardInput.BaseStream $pipe '{"type":"hello","origin":"https://example.invalid"}'
    Test-RedloopFrame $pipe $helper.StandardOutput.BaseStream '{"type":"ready"}'
    Test-RedloopFrame $pipe $helper.StandardOutput.BaseStream '{"type":"read","view":"headings","id":1}'
    Test-RedloopFrame $helper.StandardInput.BaseStream $pipe '{"type":"result","id":1,"text":"Example"}'
    $pipe.Disconnect()
    if (-not $helper.WaitForExit(5000)) { throw 'Helper remained open after disconnect.' }
    Write-Output 'Packaged helper origin check, current-user DPAPI, duplex framing and disconnect passed.'
} finally {
    foreach ($process in @($bad,$helper)) {
        if ($process) {
            if (-not $process.HasExited) { $process.Kill() }
            $process.Dispose()
        }
    }
    $pipe.Dispose()
    $absolute = (Resolve-Path -LiteralPath $dir).Path
    if ((Split-Path -Parent $absolute) -eq $testRoot -and (Split-Path -Leaf $absolute) -match '^bridge-[0-9a-f]{32}$') {
        Remove-Item -LiteralPath $absolute -Force -Recurse
    }
}
