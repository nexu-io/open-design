param([string]$Case)
$ErrorActionPreference = 'Stop'
. $env:OD_OBSERVER noop
$factor = @{ scale125 = '1.25'; scale150 = '1.5'; scale200 = '2' }[$Case]
if (!$factor -or (Clients)) { throw 'Unexpected scale request' }
Start-Process -FilePath $exe -ArgumentList "--force-device-scale-factor=$factor"
