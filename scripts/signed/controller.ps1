$ErrorActionPreference = 'Stop'
$work = 'C:\ODWin'
$out = "$env:RUNNER_TEMP\win-results"
$private = "$env:RUNNER_TEMP\win-private"
$version = if ((Get-Content "$out\receive.jsonl" -First 1 | ConvertFrom-Json).signed) { 4 } else { 3 }
function Record($data) {
    $line = ConvertTo-Json $data -Compress
    Add-Content "$out\controller.jsonl" $line
    Write-Host $line
}
function Set-Network($mode, $user) {
    if ($script:blockedAt) {
        $events = @(Get-WinEvent -FilterHashtable @{LogName='Security'; Id=5157; StartTime=$script:blockedAt} -ErrorAction SilentlyContinue |
            Where-Object { $_.Properties[1].Value -like '*\Programs\OpenDesign Next Test\OpenDesign Next Test.exe' })
        Record @{ mode=$script:blockMode; wfp5157=$events.Count }
        $script:blockedAt = $null
    }
    Restore-Network
    if ($mode -in 'offline','draft') {
        $script:blockMode = $mode
        $policy = New-Object -ComObject HNetCfg.FwPolicy2
        $block = New-Object -ComObject HNetCfg.FWRule
        $block.Name = $rule
        $block.ApplicationName = "C:\Users\$user\AppData\Local\Programs\OpenDesign Next Test\OpenDesign Next Test.exe"
        $block.Direction = 2
        $block.Action = 0
        $block.Enabled = $true
        $script:blockedAt = Get-Date
        $policy.Rules.Add($block)
        if (!$policy.Rules.Item($rule).Enabled) { throw 'rule' }
    } elseif ($mode -eq 'refused') {
        Copy-Item $hostsPath $backup
        [IO.File]::AppendAllText($hostsPath,"`r`n127.0.0.1 open-design.ai`r`n",[Text.Encoding]::ASCII)
        Clear-DnsClientCache
        $client = [Net.Sockets.TcpClient]::new()
        try { $client.Connect('open-design.ai',443); throw 'listener' }
        catch [Net.Sockets.SocketException] {
            if ($_.Exception.NativeErrorCode -ne 10061) { throw }
            Record @{ tcp = 10061; mode = $mode }
        } finally { $client.Dispose() }
    }
}
function Invoke-Desktop($user, $scenario, $seconds) {
    $stage = 'user'
    $proc = $null
    $observer = $null
    try {
        $password = ConvertTo-SecureString ('Za9!' + [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(24))) -AsPlainText -Force
        $account = New-LocalUser -Name $user -Password $password
        New-Item "$work\$user.created" -ItemType File | Out-Null
        Add-LocalGroupMember -SID 'S-1-5-32-545' -Member $account
        $stage = 'acl'
        $channel = "$work\$scenario"
        New-Item $channel -ItemType Directory | Out-Null
        & icacls $channel /grant "*$($account.SID.Value):(OI)(CI)M" | Out-Null
        if ($LASTEXITCODE) { throw 'acl' }
        if ($scenario -eq 'progress') {
            New-Item "$work\frames" -ItemType Directory | Out-Null
            $observer = Start-Process -FilePath "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -WindowStyle Hidden -PassThru -ArgumentList "-NoProfile -STA -File $work\observer.ps1"
        }
        $stage = 'interactive-logon'
        $cred = [PSCredential]::new("$env:COMPUTERNAME\$user",$password)
        $proc = Start-Process -FilePath "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -Credential $cred -LoadUserProfile -WorkingDirectory $work -WindowStyle Hidden -PassThru -ArgumentList "-NoProfile -STA -File $work\desktop.ps1 $scenario $version $([Diagnostics.Process]::GetCurrentProcess().SessionId)"
        $password.Dispose()
        $stage = 'desktop'
        $until = [DateTime]::UtcNow.AddSeconds($seconds)
        while (!$proc.WaitForExit(100)) {
            if ([DateTime]::UtcNow -gt $until) { throw 'timeout' }
            foreach ($mode in 'online','offline','draft','refused') {
                if ([IO.File]::Exists("$channel\$mode")) {
                    $stage = $mode
                    Set-Network $mode $user
                    Remove-Item "$channel\$mode"
                    $stage = 'desktop'
                }
            }
        }
        Record @{ scenario=$scenario; code=$proc.ExitCode }
        return $proc.ExitCode
    } catch {
        Record @{ scenario=$scenario; failed=$stage; line=$_.InvocationInfo.ScriptLineNumber; error=$_.Exception.GetType().Name; hresult=$_.Exception.HResult }
        return 99
    } finally {
        if ($observer -and !$observer.HasExited) { $observer.Kill($true) }
        if ($proc -and !$proc.HasExited) { $proc.Kill($true) }
        Restore-Network
        if (Test-Path "$work\$scenario\checks.jsonl") { Copy-Item "$work\$scenario\checks.jsonl" "$out\$scenario.jsonl" }
    }
}
try {
    New-Item $work -ItemType Directory | Out-Null
    & icacls $work /inheritance:r /grant:r '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-545:(OI)(CI)RX' | Out-Null
    if ($LASTEXITCODE) { throw 'permissions' }
    Copy-Item "$PSScriptRoot\desktop.ps1","$PSScriptRoot\restore.ps1","$PSScriptRoot\ui.cs",'packaging/rehearsal/link.cs' $work
    $fx = "$env:SystemRoot\Microsoft.NET\Framework64\v4.0.30319"
    & "$fx\csc.exe" /nologo /target:library "/out:$work\ui.dll" "/r:$fx\WPF\UIAutomationClient.dll" "/r:$fx\WPF\UIAutomationTypes.dll" "/r:$fx\WPF\WindowsBase.dll" /r:System.Windows.Forms.dll /codepage:65001 "$work\ui.cs" "$work\link.cs"
    if ($LASTEXITCODE) { throw 'compile' }
    foreach ($file in 'base.exe','target.exe') { Copy-Item "$private\$file" $work; Remove-Item "$private\$file" }
    . "$work\restore.ps1"
    $task = New-ScheduledTaskAction -Execute "$PSHOME\pwsh.exe" -Argument "-NoProfile -File $work\restore.ps1"
    $trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(34)
    Register-ScheduledTask -TaskName ODWinRestore -Action $task -Trigger $trigger -User SYSTEM -RunLevel Highest | Out-Null
    Record @{ watchdog=$true; session=[Diagnostics.Process]::GetCurrentProcess().SessionId; version=$version }
    & auditpol.exe /backup "/file:$work\audit.csv" | Out-Null
    if ($LASTEXITCODE) { throw 'audit backup' }
    & auditpol.exe /set '/subcategory:{0CCE9226-69AE-11D9-BED3-505054503030}' /failure:enable | Out-Null
    if ($LASTEXITCODE) { throw 'audit enable' }
    $policy = New-Object -ComObject HNetCfg.FwPolicy2
    foreach ($kind in 1,2,4) {
        if ($kind -band $policy.CurrentProfileTypes) {
            Record @{ profile=$kind; firewall=$policy.FirewallEnabled($kind); outbound=$policy.DefaultOutboundAction($kind) }
            if (!$policy.FirewallEnabled($kind)) {
                if ($policy.DefaultOutboundAction($kind) -ne 1) { throw 'outbound' }
                New-Item "$work\restore-$kind" -ItemType File | Out-Null
                $profileName = @{1='Domain';2='Private';4='Public'}[$kind]
                Set-NetFirewallProfile -Profile $profileName -Enabled True
            }
        }
    }
    $fresh = Invoke-Desktop '验收新装' fresh 150
    $upgrade = Invoke-Desktop '验收升级' upgrade 240
    $standard = Invoke-Desktop ODStandard standard 240
    $network = Invoke-Desktop ODNetwork network 1000
    # Compile and run the optional observation independently, after all exit
    # checks. No proxy setting is applied to the runner or other accounts.
    try {
        Copy-Item "$PSScriptRoot\progress.ps1","$PSScriptRoot\progress.cs","$PSScriptRoot\observer.ps1" $work
        & "$fx\csc.exe" /nologo /target:library "/out:$work\progress.dll" "/r:$work\ui.dll" "/r:$fx\WPF\UIAutomationClient.dll" "/r:$fx\WPF\UIAutomationTypes.dll" "/r:$fx\WPF\WindowsBase.dll" /r:System.Windows.Forms.dll /r:System.Drawing.dll /codepage:65001 "$work\progress.cs"
        if ($LASTEXITCODE) { throw 'progress helper' }
        $progressCode = Invoke-Desktop ODProgress progress 260
        if ($progressCode -eq 0) {
            foreach ($frame in 'before','during1','during2','during3','after') {
                $source = "$work\frames\$frame.png"
                if (Test-Path $source) { Copy-Item $source "$out\icon-$frame.png" }
            }
        }
    } catch {
        Record @{ scenario='progress'; failed='optional'; line=$_.InvocationInfo.ScriptLineNumber; error=$_.Exception.GetType().Name }
    }
    if ($network -or $standard -or ($version -eq 4 -and ($fresh -or $upgrade))) { exit 1 }
    exit 0
} catch {
    Record @{ failed='controller'; line=$_.InvocationInfo.ScriptLineNumber; error=$_.Exception.GetType().Name; hresult=$_.Exception.HResult }
    exit 1
}
