<#
.SYNOPSIS
Pushes the end-to-end test upload through a fresh backend that records every ffmpeg and ffprobe
command, then masks paths and ids so two runs compare as text.

.DESCRIPTION
The grid's refinement picks its next CRF from the VMAF it has just measured, so an identical
command log means identical measurements along the whole grid, identical derived bitrates and
identical packaging, in the same order. Run it twice on untouched code: the two normalised logs
must agree before any refactoring starts. After a refactor commit that touches anything that
builds a command, run it again and compare with the first.

The backend gets its own database and media root under checks/data/commands/, so backend/App_Data
is never touched. Takes about ten minutes for the 4 s test video.

The video is kept (API_TESTS_KEEP=1), and what the pipeline stored for it is dumped to <name>.db.docs
with ids and timestamps masked. -Compare diffs both the command log and the documents; give
-CompareDocuments when the documents' reference is a different run from the commands'.

.EXAMPLE
./checks/run-commands.ps1 run1
./checks/run-commands.ps1 run2 -Compare run1
./checks/run-commands.ps1 c4 -Compare run1 -CompareDocuments doc1
#>
param(
    [Parameter(Mandatory)][string]$Name,
    [string]$Compare,
    [string]$CompareDocuments = $Compare,
    [int]$Port = 5098
)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$dir = Join-Path $repo 'checks/data/commands'
$db = Join-Path $dir "$Name.db"
$media = Join-Path $dir "$Name-media"
$log = Join-Path $dir "$Name.log"

New-Item -ItemType Directory -Force $dir | Out-Null
foreach ($file in $db, "$db-wal", "$db-shm", "$db.docs", $log, "$log.norm") {
    if (Test-Path $file) { Remove-Item $file -Force }
}
if (Test-Path $media) { Remove-Item $media -Recurse -Force }

dotnet build (Join-Path $repo 'web-video-streaming.sln') --nologo -v q
if ($LASTEXITCODE) { throw 'Build failed' }

# The built dll rather than `dotnet run`, so the process stopped at the end is the server itself.
# Working directory backend/, so the content root and appsettings.json are the usual ones.
$saved = @{}
$environment = @{
    ConnectionStrings__DefaultConnection = "Data Source=$db"
    VIDEO_STORAGE_ROOT = $media
    PROCESS_LOG = $log
    PORT = "$Port"
    ASPNETCORE_ENVIRONMENT = 'Development'
}
foreach ($key in $environment.Keys) {
    $saved[$key] = [Environment]::GetEnvironmentVariable($key)
    [Environment]::SetEnvironmentVariable($key, $environment[$key])
}
try {
    $backend = Start-Process dotnet `
        -ArgumentList 'bin/Debug/net10.0/WebWVideoStreamingAPI.dll' `
        -WorkingDirectory (Join-Path $repo 'backend') `
        -RedirectStandardOutput (Join-Path $dir "$Name-backend.out") `
        -RedirectStandardError (Join-Path $dir "$Name-backend.err") `
        -NoNewWindow -PassThru
} finally {
    foreach ($key in $environment.Keys) { [Environment]::SetEnvironmentVariable($key, $saved[$key]) }
}

$testExit = 1
try {
    $url = "http://localhost:$Port"
    $deadline = (Get-Date).AddSeconds(60)
    while ($true) {
        try { Invoke-WebRequest "$url/api/videos" -UseBasicParsing -TimeoutSec 3 | Out-Null; break } catch {
            if ((Get-Date) -gt $deadline -or $backend.HasExited) { throw "The backend did not come up on $url" }
            Start-Sleep -Milliseconds 500
        }
    }

    $env:API_URL = $url
    $env:API_TESTS_WRITE = '1'
    $env:API_TESTS_KEEP = '1'
    Push-Location (Join-Path $repo 'frontend')
    try {
        pnpm exec vp test --project api e2e.upload
        $testExit = $LASTEXITCODE
    } finally {
        Pop-Location
        Remove-Item Env:API_URL, Env:API_TESTS_WRITE, Env:API_TESTS_KEEP -ErrorAction SilentlyContinue
    }
} finally {
    if (-not $backend.HasExited) { Stop-Process -Id $backend.Id -Force }
}

if ($testExit) { throw "The end-to-end test failed (exit $testExit); the log is incomplete: $log" }

dotnet run --no-build --project (Join-Path $repo 'checks') -- normalize $log $media
if ($LASTEXITCODE) { throw 'Normalising the log failed' }

dotnet run --no-build --project (Join-Path $repo 'checks') -- documents $db
if ($LASTEXITCODE) { throw 'Dumping the stored documents failed' }

function Compare-Run([string]$What, [string]$Reference, [string]$Current, [string]$Against) {
    if (-not (Test-Path $Reference)) {
        Write-Host "SKIPPED: no $What for $Against ($Reference)"
        return $true
    }
    $difference = Compare-Object (Get-Content $Reference) (Get-Content $Current) -SyncWindow 0
    if ($difference) {
        $difference | Select-Object -First 20 | Format-Table -AutoSize -Wrap | Out-String -Width 400 | Write-Host
        Write-Host "DIFFERENT: $Name $What against $Against ($(@($difference).Count) lines)"
        return $false
    }
    Write-Host "SAME: $Name $What match $Against"
    return $true
}

$same = $true
if ($Compare) {
    $same = (Compare-Run 'commands' (Join-Path $dir "$Compare.log.norm") "$log.norm" $Compare) -and $same
}
if ($CompareDocuments) {
    $same = (Compare-Run 'documents' (Join-Path $dir "$CompareDocuments.db.docs") "$db.docs" $CompareDocuments) -and $same
}
if (-not $same) { exit 1 }
