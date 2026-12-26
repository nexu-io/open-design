# The scheduled task is unprivileged and local-only (S4U). No password,
# interactive logon, profile reuse or account data is required.
param([string]$Child)
$ErrorActionPreference = 'Stop'
trap {
    [Console]::Error.WriteLine("Profile stage $($_.InvocationInfo.ScriptLineNumber) HRESULT=$($_.Exception.HResult)")
    exit 76
}
if ($Child) {
    if ($Child -notmatch '^OD [\u4e00-\u9fff]{2} [a-f0-9]{8}$' -or $env:USERNAME -cne $Child -or
        [IO.Path]::GetFileName($env:USERPROFILE) -cne $Child) { exit 70 }
    $name = 'OpenDesign Next Test'
    $root = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) "Programs\$name"
    $key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\io.open-design.desktop.next.test'
    if ((Test-Path -LiteralPath $root) -or (Test-Path -LiteralPath $key)) { exit 71 }
    $exe = Join-Path $PSScriptRoot 'OpenDesign-Setup.exe'
    if ((Get-FileHash -LiteralPath $exe).Hash -cne (Get-Content -LiteralPath (Join-Path $PSScriptRoot 'digest'))) { exit 72 }
    [IO.File]::WriteAllText((Join-Path $PSScriptRoot 'started'),'yes')
    $p = Start-Process -FilePath $exe -ArgumentList '/S' -Wait -PassThru
    if ($p.ExitCode) { exit 11 }
    if ((Get-ItemProperty -LiteralPath $key).InstallLocation -ine $root -or
        !(Test-Path -LiteralPath (Join-Path $root "$name.exe"))) { exit 12 }
    $remove = Join-Path $PSScriptRoot 'remove.exe'
    [IO.File]::Copy((Join-Path $root "Uninstall $name.exe"),$remove)
    $p = Start-Process -FilePath $remove -ArgumentList "/S _?=$root" -Wait -PassThru
    if ($p.ExitCode -or (Test-Path -LiteralPath $root) -or (Test-Path -LiteralPath $key)) { exit 13 }
    exit 0
}
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') { throw 'Hosted only' }
$dir = [IO.Path]::GetFullPath($env:EDGE_ACCOUNT)
if (![IO.Path]::GetDirectoryName($dir).Equals([IO.Path]::GetFullPath($env:RUNNER_TEMP).TrimEnd('\'),[StringComparison]::OrdinalIgnoreCase) -or
    [IO.Path]::GetFileName($dir) -notmatch '^edge-[A-Za-z0-9]{6}$' -or
    ([IO.File]::GetAttributes($dir) -band [IO.FileAttributes]::ReparsePoint)) { throw 'Unsafe directory' }
$account = 'OD ' + [char]0x6D4B + [char]0x8BD5 + ' ' + [guid]::NewGuid().ToString('N').Substring(0,8)
$task = 'edge-' + [guid]::NewGuid().ToString('N')
$exe = Join-Path $dir 'OpenDesign-Setup.exe'
$script = Join-Path $dir 'account.ps1'
[IO.File]::Copy($PSCommandPath,$script)
[IO.File]::WriteAllText((Join-Path $dir 'digest'),(Get-FileHash -LiteralPath $exe).Hash)
try {
    $user = New-LocalUser -Name $account -NoPassword -AccountExpires (Get-Date).AddHours(1)
    Add-LocalGroupMember -SID 'S-1-5-32-545' -Member $user
    $acl = Get-Acl -LiteralPath $dir
    $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($user.SID,'Modify','ContainerInherit, ObjectInherit','None','Allow'))
    Set-Acl -LiteralPath $dir -AclObject $acl
    $action = New-ScheduledTaskAction -Execute (Join-Path $PSHOME 'powershell.exe') -Argument ('-NoProfile -NonInteractive -File "' + $script + '" -Child "' + $account + '"')
    $principal = New-ScheduledTaskPrincipal -UserId ("$env:COMPUTERNAME\$account") -LogonType S4U -RunLevel Limited
    $created = Register-ScheduledTask -TaskName $task -Action $action -Principal $principal
    Start-ScheduledTask -TaskName $task
    $until = [DateTime]::UtcNow.AddSeconds(70)
    do {
        Start-Sleep -Milliseconds 500
        $info = Get-ScheduledTaskInfo -TaskName $task
        if ($info.LastRunTime.Year -gt 2020 -and (Get-ScheduledTask -TaskName $task).State -eq 'Ready') {
            if (!(Test-Path -LiteralPath (Join-Path $dir 'started'))) {
                [Console]::Error.WriteLine("S4U result $($info.LastTaskResult)")
                exit 74
            }
            exit $info.LastTaskResult
        }
    } while ([DateTime]::UtcNow -lt $until)
    exit 75
} finally {
    if ($created) {
        if ((Get-ScheduledTask -TaskName $task).State -eq 'Running') { Stop-ScheduledTask -TaskName $task }
        Unregister-ScheduledTask -TaskName $task -Confirm:$false
    }
    if ($user) { Remove-LocalUser -SID $user.SID }
}
