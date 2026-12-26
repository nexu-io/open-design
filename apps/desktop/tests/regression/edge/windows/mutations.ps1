# Execute the product functions from disk. Only Windows Shell/COM calls are
# stand-ins. Mutants live in memory and never reach a packaged executable.
param([string]$Root, [ValidateSet('clean','owner','encoding','collision')]$Mutation)
$ErrorActionPreference = 'Stop'
if (!(Test-Path -LiteralPath $Root -PathType Container) -or
    [IO.Directory]::GetFileSystemEntries($Root).Length) { throw 'Empty scratch required' }
$stage = Join-Path $PSScriptRoot '../../../../../../packaging/rehearsal'
foreach ($script in 'setup-files.ps1','registration.ps1') {
    $ast = [Management.Automation.Language.Parser]::ParseFile((Join-Path $stage $script),[ref]$null,[ref]$null)
    foreach ($fn in $ast.FindAll({ param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] },$true)) {
        if ($fn.Name -notin 'Install-Links','Remove-OwnedLink','Expand-Payload','Confirm-Directory') { continue }
        $code = $fn.Extent.Text
        # Keep the real owner decision on either side of the native helper
        # refactor. Replace only the final handle-based test operations.
        $code = $code.Replace('[SetupDirectory]::LinkStamp($stream)', '(Get-LinkStamp $stream)')
        switch ($Mutation) {
            owner { $code = $code.Replace('if (!(Test-BetaLink $path)) { return }','') }
            encoding { $code = $code.Replace('$path = Join-Path $target $relative',
                '$path = Join-Path $target ([Text.Encoding]::ASCII.GetString([Text.Encoding]::ASCII.GetBytes($relative)).Replace(''?'',''_''))') }
            collision { $code = $code.Replace('while ($occupied -or','while ($false -or') }
        }
        . ([scriptblock]::Create($code))
    }
}
function Test-BetaLink { return $false }
function Get-LinkStamp { return 'fixture' }
function Remove-StampedLink($path) {
    if ($path -cne $foreign) { throw 'Unexpected path' }
    [IO.File]::Delete($path)
}
function Remove-VerifiedFile($path) { Remove-StampedLink $path }
function Get-OwnedLinks {}
function Add-BetaLink($path) { [IO.File]::WriteAllText($path,'new') }
function Set-Phase {}
$foreign = Join-Path $Root 'OpenDesign.lnk'
[IO.File]::WriteAllText($foreign,'legacy')
Remove-OwnedLink $foreign
if (![IO.File]::Exists($foreign)) { throw 'ORACLE-owner' }
$links = @($foreign)
Install-Links
if ([IO.File]::ReadAllText($foreign) -cne 'legacy' -or
    ![IO.File]::Exists((Join-Path $Root 'OpenDesign (Desktop).lnk'))) { throw 'ORACLE-collision' }
$entries = @(([char]0x4E2D).ToString() + '.txt')
$identity = @{offset=0}
$Source = Join-Path $Root 'payload'
[IO.File]::WriteAllBytes($Source,[byte[]](1,0,0,0,65))
Expand-Payload $Root
$expected = Join-Path $Root $entries[0]
if (![IO.File]::Exists($expected) -or [IO.File]::ReadAllText($expected) -cne 'A') { throw 'ORACLE-encoding' }
