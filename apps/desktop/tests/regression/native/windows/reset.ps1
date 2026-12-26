# Only after a recorded failure on a clean, isolated, disposable VM.
$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted') { throw 'Hosted only' }
. $env:OD_OBSERVER noop
foreach ($client in @(Clients)) {
    if (!$client.HasExited -and $client.Path -eq $exe) { $client.Kill() }
}
Start-Sleep -Seconds 1
if (Clients) { throw 'Client did not exit' }
