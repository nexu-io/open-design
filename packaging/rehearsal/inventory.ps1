function Confirm-Inventory([string]$Stage, [string]$Root) {
    $expected = Get-Content -LiteralPath (Join-Path $Stage files.json) -Raw | ConvertFrom-Json -AsHashtable
    $entries = @(Get-ChildItem -LiteralPath $Root -Force -Recurse -ErrorAction Stop)
    foreach ($entry in $entries) {
        if ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Installed reparse point' }
        if ($entry.PSIsContainer) { continue }
        $name = [IO.Path]::GetRelativePath($Root, $entry.FullName).Replace('\', '/')
        if (!$expected.ContainsKey($name) -or (Get-FileHash -LiteralPath $entry.FullName -Algorithm SHA256).Hash -ne $expected[$name]) {
            throw "Unexpected or modified installed file $name"
        }
        $expected.Remove($name)
    }
    if ($expected.Count) { throw 'Missing installed files' }
}
