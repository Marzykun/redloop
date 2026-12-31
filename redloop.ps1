# Usage: .\redloop.ps1 [-Provider name] [-Model id] [redloop arguments]
# Keys stay in your Windows user variables; never put a key in this file.
[CmdletBinding(PositionalBinding = $false)]
param(
    [ValidateSet('abliteration', 'martllm', 'sable', 'uncensoredllm', 'refuseless')]
    [string]$Provider = 'abliteration',
    [string]$Model,
    [Parameter(ValueFromRemainingArguments = $true)][string[]]$Rest
)
$providers = @{
    abliteration  = 'https://api.abliteration.ai/v1', 'abliterated-model'
    martllm       = 'https://api.martllm.com/v1', 'deepseek/deepseek-v4.1-flash-1214-unrestricted'
    sable         = 'https://sableapi.com/v1', 'deepseek-v4.1-flash-1214-uncensored'
    uncensoredllm = 'https://api.uncensoredllm.ai/v1', 'glm-5.3-flash-abliterated'
    refuseless    = 'https://api.refuseless.com/v1', 'deepseek-v4.1-flash-abliterated'
}
$exe = Join-Path $PSScriptRoot 'target\release\redloop.exe'
if ($Rest.Count -gt 0 -and $Rest[0] -in @('--lookup','--help','-h')) {
    & $exe @Rest
    exit $LASTEXITCODE
}
$keyName = "$($Provider.ToUpperInvariant())_API_KEY"
$key = [Environment]::GetEnvironmentVariable($keyName, 'User')
if (-not $key) { Write-Error "$keyName is not set in your Windows user variables."; exit 1 }

$names = @('REDLOOP_BASE_URL', 'REDLOOP_MODEL', 'REDLOOP_API_KEY') + @($providers.Keys | ForEach-Object { "$($_.ToUpperInvariant())_API_KEY" })
$old = $names | ForEach-Object { [Environment]::GetEnvironmentVariable($_, 'Process') }
try {
    # Only the selected key is needed by the chat client. Stdio servers
    # receive a separate, restricted environment from the Rust executable.
    $names | ForEach-Object { [Environment]::SetEnvironmentVariable($_, $null, 'Process') }
    $env:REDLOOP_BASE_URL = $providers[$Provider][0]
    $env:REDLOOP_MODEL = if ($Model) { $Model } else { $providers[$Provider][1] }
    $env:REDLOOP_API_KEY = $key
    & $exe @Rest
    $code = $LASTEXITCODE
} finally {
    0..($names.Count - 1) | ForEach-Object { [Environment]::SetEnvironmentVariable($names[$_], $old[$_], 'Process') }
}
exit $code
