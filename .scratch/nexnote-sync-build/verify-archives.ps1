param([Parameter(Mandatory)][string]$Directory, [Parameter(Mandatory)][string]$Manifest)
$ErrorActionPreference = 'Stop'
$run = Get-Content -LiteralPath $Manifest -Raw | ConvertFrom-Json
$bindings = @{}
# GitHub retains previous attempt digests. Bind only the newest archive for
# each name. Never choose by outcome or fall back to a passing older result.
$latest = $run.artifacts | Group-Object name | ForEach-Object {
    $_.Group | Sort-Object id -Descending | Select-Object -First 1
}
foreach ($artifact in $latest) {
    if ($artifact.name -notmatch '^[a-zA-Z0-9._-]+$' -or $artifact.id -notmatch '^\d+$') { throw 'Invalid artifact' }
    $file = Join-Path $Directory "$($artifact.id).zip"
    $digest = 'sha256:' + (Get-FileHash -LiteralPath $file).Hash.ToLowerInvariant()
    if ($digest -cne $artifact.digest) { throw "Wrong archive digest $file" }
    $zip = [System.IO.Compression.ZipFile]::OpenRead($file)
    try {
        foreach ($entry in $zip.Entries) {
            if ($entry.FullName -notmatch '^[a-zA-Z0-9._-]+\.jsonl?$') { throw 'Unexpected archive entry' }
            $key = $artifact.name + '/' + $entry.FullName
            if ($bindings.ContainsKey($key)) { throw "Duplicate evidence $key" }
            $stream = $entry.Open()
            try {
                $hash = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($stream)).ToLowerInvariant()
            } finally { $stream.Dispose() }
            $bindings[$key] = $hash
        }
    } finally { $zip.Dispose() }
}
$bindings | ConvertTo-Json -Compress
