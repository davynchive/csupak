<#
.SYNOPSIS
Starts a disposable CSUPAK-TEST frontend at http://127.0.0.1:8765/.
.DESCRIPTION
Run .\scripts\start-test.ps1 in the VS Code PowerShell terminal. The first run
asks for values from the CSUPAK-TEST Supabase dashboard. Confirm the project
name and copy its Project ID from Project Settings, then copy the Project URL
and publishable key from Connect. The verified configuration is saved in
.csupak-test.local.json in the repository root and is ignored by Git.

Run the same command to serve a fresh copy of the current frontend. Press
Ctrl+C to stop and remove that copy. Use -Reset to clear the saved settings
before entering a new URL, project reference, or key on the next run.
Use -LiveServer with an existing TEST configuration to open a temporary VS Code
workspace for Live Server on port 5500. Edit in the original workspace. Press Q
in the launcher terminal after stopping Live Server to remove the temporary copy.
If the terminal blocks local scripts, use RemoteSigned in the Process scope
for that terminal, subject to any organizational PowerShell policy.
.PARAMETER Reset
Deletes the saved local TEST configuration and exits.
.PARAMETER LiveServer
Mirrors frontend edits into an isolated, TEST-only Live Server workspace.
.EXAMPLE
.\scripts\start-test.ps1
.EXAMPLE
.\scripts\start-test.ps1 -Reset
#>

[CmdletBinding()]
param([switch]$Reset, [switch]$LiveServer)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$configPath = Join-Path $repoRoot '.csupak-test.local.json'
$localUrl = 'http://127.0.0.1:8765/'
$productionConfig = Join-Path $repoRoot 'js/supabase.js'
$serverScript = Join-Path $PSScriptRoot 'test-frontend-server.py'
$expectedTestRef = 'amgybdiyqqnhrfmsnsit'
$projectUrlPattern = '\Ahttps://(?<ref>[a-z0-9]{20})\.supabase\.co/?\z'

function Get-TestPython {
    foreach ($name in @('python', 'python3', 'py')) {
        $commands = Get-Command -Name $name -CommandType Application -All -ErrorAction SilentlyContinue
        foreach ($command in $commands) {
            $prefix = @()
            if ($name -eq 'py') { $prefix = @('-3') }
            elseif ($command.Source -like '*\Microsoft\WindowsApps\*') { continue }
            try {
                $version = & $command.Source @prefix --version 2>$null
                if ($LASTEXITCODE -eq 0 -and $version -match '^Python 3\.') {
                    return @{ Path = $command.Source; Arguments = $prefix }
                }
            } catch {
                continue
            }
        }
    }
    throw 'Python 3 is required. Install it, make it available on PATH, and restart the VS Code terminal.'
}

function Assert-TestPortAvailable {
    param([int]$Port)
    $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, $Port)
    try {
        $listener.Server.ExclusiveAddressUse = $true
        $listener.Start()
    } catch {
        throw "Cannot bind 127.0.0.1:$Port. Stop the server or other process using this port and retry."
    } finally {
        $listener.Stop()
    }
}

function Get-TestProjectRef {
    param([string]$ProjectUrl)

    $match = [regex]::Match($ProjectUrl, $projectUrlPattern)
    if (!$match.Success) {
        throw 'Enter a Supabase Project URL in the form https://<20-character-project-ref>.supabase.co.'
    }
    $ref = $match.Groups['ref'].Value
    if ($ref -eq $productionRef) {
        throw 'The production Supabase project is blocked. Use the CSUPAK-TEST project URL.'
    }
    if ($ref -cne $expectedTestRef) {
        throw 'The local launcher requires the CSUPAK-TEST project. Check the saved TEST configuration.'
    }
    return $ref
}

function Assert-TestProjectConnection {
    param([string]$ProjectUrl, [string]$PublishableKey)

    $projectHost = ([uri]$ProjectUrl).Host
    try {
        $addresses = [Net.Dns]::GetHostAddresses($projectHost)
        if ($addresses.Length -eq 0) { throw 'No addresses returned.' }
    } catch {
        throw "Cannot resolve $projectHost. Check the CSUPAK-TEST project reference and your DNS connection."
    }

    try {
        $request = @{
            Uri = "$ProjectUrl/auth/v1/health"
            Method = 'Get'
            UseBasicParsing = $true
            Headers = @{ apikey = $PublishableKey }
            MaximumRedirection = 0
            TimeoutSec = 15
            Verbose = $false
            Debug = $false
        }
        Invoke-WebRequest @request | Out-Null
    } catch {
        $status = if ($_.Exception.Response) { [int]$_.Exception.Response.StatusCode }
        if ($status -in @(401, 403)) {
            throw 'CSUPAK-TEST did not authorize the publishable key. Check the Project URL and key in the TEST dashboard. Use -Reset to clear saved settings.'
        }
        throw "Could not verify Supabase Auth on $projectHost. Check connectivity and the TEST project's status."
    }
}

function Get-TestClientSource {
    $client = [IO.File]::ReadAllText($productionConfig)
    foreach ($entry in @(
        @{ Name = 'supabaseUrl'; Value = $testUrl },
        @{ Name = 'supabaseEnvironment'; Value = 'test' },
        @{ Name = 'supabaseKey'; Value = $config.publishableKey }
    )) {
        $declaration = [regex]::new('(?m)^const\s+' + $entry.Name + '\s*=\s*["''][^"''\r\n]+["''];')
        if ($declaration.Matches($client).Count -ne 1) {
            throw 'Could not replace the frontend configuration safely. TEST startup was stopped.'
        }
        $client = $declaration.Replace($client, ('const {0} = "{1}";' -f $entry.Name, $entry.Value), 1)
    }
    return $client
}

function Sync-LiveFrontend {
    param([hashtable]$Previous)
    $current = @{}
    $files = foreach ($item in $siteItems) {
        $source = Join-Path $repoRoot $item
        if (Test-Path -LiteralPath $source -PathType Leaf) { Get-Item -LiteralPath $source }
        elseif (Test-Path -LiteralPath $source -PathType Container) { Get-ChildItem -LiteralPath $source -File -Recurse }
    }
    foreach ($file in $files) {
        if ($file.Extension -notin @('.html', '.css', '.js', '.mjs', '.svg', '.png', '.jpg', '.jpeg', '.webp', '.ico', '.woff', '.woff2')) { continue }
        # OneDrive files can be reparse points without being filesystem links.
        if ($file.LinkType -in @('SymbolicLink', 'Junction')) { continue }
        $relative = $file.FullName.Substring($repoRoot.Length + 1)
        $stamp = "$($file.LastWriteTimeUtc.Ticks):$($file.Length)"
        $current[$relative] = $stamp
        if ($Previous[$relative] -ceq $stamp) { continue }
        $destination = Join-Path $siteRoot $relative
        [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($destination)) | Out-Null
        if ($relative -eq (Join-Path 'js' 'supabase.js')) {
            # Never copy the repository's client configuration into the served workspace.
            $safeSource = Get-TestClientSource
            if (!(Test-Path -LiteralPath $destination) -or [IO.File]::ReadAllText($destination) -cne $safeSource) {
                [IO.File]::WriteAllText($destination, $safeSource)
            }
        } else {
            [IO.File]::Copy($file.FullName, $destination, $true)
        }
    }
    foreach ($relative in $Previous.Keys) {
        if (!$current.ContainsKey($relative)) { [IO.File]::Delete((Join-Path $siteRoot $relative)) }
    }
    return $current
}

function Remove-TestSite {
    if (!$siteRoot -or !(Test-Path -LiteralPath $siteRoot -PathType Container)) { return }
    $resolved = Get-Item -LiteralPath $siteRoot
    if ($resolved.FullName -ne $siteRoot -or $resolved.Parent.FullName -ne $tempParent -or
        ($resolved.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'The temporary frontend path could not be verified for cleanup.'
    }
    Remove-Item -LiteralPath $resolved.FullName -Recurse -Force
}

$siteRoot = $null
$tempParent = $null
$workspacePath = $null
try {
    if ($Reset) {
        if (Test-Path -LiteralPath $configPath -PathType Leaf) {
            Remove-Item -LiteralPath $configPath
        }
        Write-Host 'Local TEST configuration cleared. Run the script again to set it up.'
        return
    }

    $siteItems = @('index.html', 'style.css', 'js', 'pages', 'src', 'css')
    if (!$LiveServer -and !(Test-Path -LiteralPath $serverScript -PathType Leaf)) {
        throw 'Missing TEST server source file: scripts/test-frontend-server.py.'
    }
    $requiredFiles = @(
        'index.html', 'style.css', 'js/supabase.js', 'js/login.js', 'js/auth.js',
        'js/settings.js', 'js/settings-security.js', 'pages/dashboard.html',
        'pages/settings.html', 'pages/account-setup.html', 'js/account-setup.mjs',
        'js/account-setup-flow.mjs', 'js/recovery-shared.mjs', 'js/forgot-password.mjs',
        'js/password-recovery-flow.mjs', 'js/reset-password.mjs', 'pages/reset-password.html', 'src/output.css',
        'js/record-writes.js', 'js/record-submissions.js', 'css/record-writes.css',
        'js/notifications.js', 'css/notifications.css',
        'css/app-ui.css',
        'js/semesters.js', 'js/settings-semesters.js', 'css/semesters.css',
        'js/interview-tracking.js', 'css/interview-tracking.css',
        'js/user-management.mjs', 'js/user-management-model.mjs', 'css/user-management.css'
    )
    foreach ($file in $requiredFiles) {
        if (!(Test-Path -LiteralPath (Join-Path $repoRoot $file) -PathType Leaf)) {
            throw "Missing frontend source file: $file."
        }
    }

    $productionUrl = [regex]::Match(
        [IO.File]::ReadAllText($productionConfig),
        'const\s+supabaseUrl\s*=\s*["'']([^"'']+)["'']'
    ).Groups[1].Value
    $productionRef = [regex]::Match($productionUrl, $projectUrlPattern).Groups['ref'].Value
    if (!$productionRef) {
        throw 'Could not identify production from js/supabase.js. TEST startup was stopped.'
    }

    $saved = Test-Path -LiteralPath $configPath -PathType Leaf
    if ($LiveServer) {
        if (!$saved) { throw 'Missing local TEST configuration. Run .\scripts\start-test.ps1 once to set it up, then stop it.' }
        $code = Get-Command code -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
        if (!$code) { throw 'VS Code command `code` is unavailable. Add it to PATH and restart the terminal.' }
        Assert-TestPortAvailable 5500
    } else {
        $python = Get-TestPython
        Assert-TestPortAvailable 8765
    }
    if ($saved) {
        try {
            $config = [IO.File]::ReadAllText($configPath) | ConvertFrom-Json
            if ($config.projectUrl -isnot [string] -or $config.projectRef -isnot [string] -or
                $config.publishableKey -isnot [string]) {
                throw 'Required configuration fields are missing.'
            }
        } catch {
            throw 'Invalid local TEST configuration. Run .\scripts\start-test.ps1 -Reset and set it up again.'
        }
        $projectRef = Get-TestProjectRef $config.projectUrl
    } else {
        Write-Host 'Open the Supabase dashboard for CSUPAK-TEST before entering these values.'
        $projectRef = Get-TestProjectRef (Read-Host 'CSUPAK-TEST Project URL').Trim()
        $dashboardRef = (Read-Host 'Project ID shown in CSUPAK-TEST Project Settings').Trim()
        if ($dashboardRef -cne $projectRef) {
            throw 'The URL does not match the Project ID from CSUPAK-TEST Project Settings.'
        }
        $secureKey = Read-Host 'CSUPAK-TEST publishable key' -AsSecureString
        try {
            $key = [Net.NetworkCredential]::new('', $secureKey).Password.Trim()
        } finally {
            $secureKey.Dispose()
        }
        $config = [pscustomobject]@{
            projectUrl = "https://$projectRef.supabase.co"
            projectRef = $dashboardRef
            publishableKey = $key
        }
    }

    if ($config.projectRef -cne $projectRef) {
        throw 'The saved URL does not match the saved CSUPAK-TEST Project ID. Use -Reset to reconfigure.'
    }
    if ($config.publishableKey -cnotmatch '\Asb_publishable_[A-Za-z0-9_-]+\z') {
        throw 'Use an sb_publishable_ key from CSUPAK-TEST. Secret and legacy JWT keys are rejected.'
    }
    $testUrl = "https://$projectRef.supabase.co"
    Assert-TestProjectConnection $testUrl $config.publishableKey
    if (!$saved) {
        [IO.File]::WriteAllText($configPath, ($config | ConvertTo-Json))
    }

    $tempParent = (Resolve-Path -LiteralPath ([IO.Path]::GetTempPath())).Path.TrimEnd('\')
    $siteRoot = Join-Path $tempParent ('csupak-test-' + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $siteRoot | Out-Null
    if ($LiveServer) {
        $snapshot = Sync-LiveFrontend @{}
        foreach ($file in $requiredFiles) {
            if (!(Test-Path -LiteralPath (Join-Path $siteRoot $file) -PathType Leaf)) {
                throw "The Live Server workspace is missing $file. Make the source available locally and restart the launcher."
            }
        }
        $workspacePath = "$siteRoot.code-workspace"
        $workspace = @{
            folders = @(@{ path = $siteRoot; name = 'CSUPAK-TEST Live Server (read-only copy)' })
            settings = @{
                'liveServer.settings.root' = '/'
                'liveServer.settings.host' = '127.0.0.1'
                'liveServer.settings.port' = 5500
                'liveServer.settings.useLocalIp' = $false
                'liveServer.settings.multiRootWorkspaceName' = 'CSUPAK-TEST Live Server (read-only copy)'
            }
        }
        [IO.File]::WriteAllText($workspacePath, ($workspace | ConvertTo-Json -Depth 4))
        Write-Host 'CSUPAK-TEST Live Server mode. Click Go Live in the temporary VS Code window.'
        Write-Host "Temporary workspace: $workspacePath"
        Write-Host 'Edit files in your original VS Code window. Close the temporary window, then press Q here to remove the copy.'
        Write-Host 'Local website: http://127.0.0.1:5500/ or http://localhost:5500/'
        & $code.Source --new-window $workspacePath
        if ($LASTEXITCODE -ne 0) { throw 'Could not open the temporary VS Code workspace.' }
        while ($true) {
            if (![Console]::IsInputRedirected -and [Console]::KeyAvailable -and [Console]::ReadKey($true).Key -eq 'Q') {
                try {
                    Remove-TestSite
                    break
                } catch {
                    Write-Warning "Close the temporary VS Code window, then press Q again. The temporary folder is still open at $siteRoot."
                }
            }
            Start-Sleep -Milliseconds 700
            $snapshot = Sync-LiveFrontend $snapshot
        }
        return
    }
    foreach ($item in $siteItems) {
        Copy-Item -LiteralPath (Join-Path $repoRoot $item) -Destination $siteRoot -Recurse
    }
    foreach ($file in $requiredFiles) {
        $sourceHash = (Get-FileHash -LiteralPath (Join-Path $repoRoot $file)).Hash
        $snapshotHash = (Get-FileHash -LiteralPath (Join-Path $siteRoot $file)).Hash
        if ($sourceHash -cne $snapshotHash) {
            throw "The TEST copy does not match the workspace for $file. Restart the launcher."
        }
    }
    $testConfigPath = Join-Path $siteRoot 'js/supabase.js'
    [IO.File]::WriteAllText($testConfigPath, (Get-TestClientSource))

    Write-Host 'CSUPAK-TEST mode'
    Write-Host "Supabase project: $testUrl"
    Write-Host "Local website:    $localUrl"
    Write-Host 'Press Ctrl+C to stop.'
    $arguments = $python.Arguments + @($serverScript, '--directory', $siteRoot)
    & $python.Path @arguments
    if ($LASTEXITCODE -ne 0) {
        throw 'The local HTTP server exited with an error. Check whether another process is using port 8765.'
    }
} catch {
    Write-Error -Message $_.Exception.Message -ErrorAction Continue
    exit 1
} finally {
    if ($workspacePath -and (Test-Path -LiteralPath $workspacePath -PathType Leaf)) {
        Remove-Item -LiteralPath $workspacePath -Force -ErrorAction Continue
    }
    try { Remove-TestSite } catch { Write-Warning "Could not clean up $siteRoot. Close the temporary workspace and remove that folder." }
}
