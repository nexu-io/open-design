$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'publisher.ps1')
Confirm-Publisher 'Fixture Publisher' 'Fixture Publisher'
foreach ($wrong in 'Different Publisher', 'fixture publisher', '') {
    $rejected = $false
    try { Confirm-Publisher $wrong 'Fixture Publisher' }
    catch { $rejected = $true }
    if (!$rejected) { throw 'Unexpected certificate publisher accepted' }
}
