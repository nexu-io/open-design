# Exercise the actual removal and reinstall decision on a disposable filesystem.
# Substitute the registry with an absent file, and stub only Windows-specific
# side effects. No actual installer, user folders or HKCU access.
param([string]$Scratch)
$ErrorActionPreference = 'Stop'
if (![IO.Directory]::Exists($Scratch) -or [IO.Directory]::GetFileSystemEntries($Scratch).Length) { throw 'Empty scratch required' }
$stage = Join-Path $PSScriptRoot '../../../../../../packaging/rehearsal'
foreach ($script in 'setup-files.ps1','transaction.ps1') {
    $ast = [Management.Automation.Language.Parser]::ParseFile((Join-Path $stage $script),[ref]$null,[ref]$null)
    foreach ($fn in $ast.FindAll({ param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] },$true)) {
        if ($fn.Name -in 'Install-Beta','Get-UpgradeBase','Complete-Removal','Get-Digest') {
            . ([scriptblock]::Create($fn.Extent.Text))
        }
    }
}
$root = Join-Path $Scratch 'app'
[void][IO.Directory]::CreateDirectory($root)
$key = Join-Path $Scratch 'record'
$journal = Join-Path $Scratch 'journal'
$receipt = Join-Path $root 'receipt'
$uninstall = Join-Path $root 'uninstaller'
$user = Join-Path $root 'my notes.txt'
foreach ($path in $key,$journal,$receipt,$uninstall,$user) { [IO.File]::WriteAllText($path,'unchanged') }
$identity = @{fixture=$false}
function Get-DirectoryId { 'same' }
function Set-Phase {}
function Set-InstalledActivation {}
function Unregister-Beta { [IO.File]::Delete($key) }
function Remove-VerifiedFile($path,$hash) {
    if ($path -notin $receipt,$uninstall -or (Get-Digest $path) -ne $hash) { throw 'Unexpected removal' }
    [IO.File]::Delete($path)
    return $true
}
Complete-Removal @{directory='same';phase='unregister';version='1.0.0-beta.4';digest=(Get-Digest $receipt);uninstaller=(Get-Digest $uninstall)}
if ([IO.File]::ReadAllText($user) -cne 'unchanged' -or [IO.File]::Exists($key)) { throw 'Unexpected removal state' }
try { Install-Beta $null }
catch {
    if ($_.CategoryInfo.Category -eq 'ObjectNotFound' -and $_.InvocationInfo.MyCommand.Name -eq 'Get-ItemProperty' -and
        $_.TargetObject -eq $key) { Write-Output 'Reinstall rejected at Get-UpgradeBase: missing record after preserving user document'; exit 1 }
    throw
}
