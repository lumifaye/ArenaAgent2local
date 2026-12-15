[CmdletBinding()]
param(
  [string]$StageDirectory,
  [string]$RuntimeDirectory,
  [switch]$StageOnly,
  [switch]$InstallStaged,
  [switch]$ValidateOnly
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$RuntimeVersion = 'v0.0.21'
$RuntimeTarget = 'win32-x64'
$RuntimeAsset = 'tunnel-client-runtime-v0.0.21-windows-amd64.zip'
$RuntimeSha256 = 'd991623bd171049e2100b402d72af7ebc8edf558051ae8fc924173373d1611a8'
$RuntimeExecutable = 'tunnel-client-runtime.exe'
$MaximumArchiveBytes = 16 * 1024 * 1024
$MaximumExpandedBytes = 128 * 1024 * 1024
$ExpectedArchiveMembers = @(
  $RuntimeExecutable,
  'LICENSE',
  'NOTICE',
  'tunnel-client-runtime-v0.0.21-windows-amd64-licenses.txt',
  'tunnel-client-runtime-v0.0.21-windows-amd64.spdx.json'
)
$DownloadUrl = "https://github.com/openai/tunnel-client/releases/download/$RuntimeVersion/$RuntimeAsset"

function Get-FileSha256([string]$Path) {
  return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}

function Test-AllowedDownloadUri([Uri]$Uri) {
  if ($Uri.Scheme -ne 'https') { return $false }
  $hostName = $Uri.Host.ToLowerInvariant()
  return $hostName -eq 'github.com' -or $hostName.EndsWith('.githubusercontent.com', [StringComparison]::Ordinal)
}

function Download-PinnedArchive([string]$DestinationPath) {
  Add-Type -AssemblyName System.Net.Http
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  $handler = [System.Net.Http.HttpClientHandler]::new()
  $handler.AllowAutoRedirect = $false
  $client = [System.Net.Http.HttpClient]::new($handler)
  $client.Timeout = [TimeSpan]::FromMinutes(2)
  $client.MaxResponseContentBufferSize = $MaximumArchiveBytes
  $client.DefaultRequestHeaders.UserAgent.ParseAdd('Arena-Local-Installer')
  $client.DefaultRequestHeaders.Accept.ParseAdd('application/octet-stream')
  $response = $null
  $source = $null
  $target = $null
  try {
    $currentUri = [Uri]$DownloadUrl
    if (-not (Test-AllowedDownloadUri $currentUri)) {
      throw 'The pinned OpenAI runtime download URL is not an approved HTTPS address.'
    }

    for ($redirectCount = 0; $redirectCount -le 5; $redirectCount += 1) {
      $response = $client.GetAsync($currentUri).GetAwaiter().GetResult()
      $location = $response.Headers.Location
      if ([int]$response.StatusCode -ge 300 -and [int]$response.StatusCode -lt 400 -and $null -ne $location) {
        if ($redirectCount -eq 5) {
          throw 'The OpenAI runtime download used too many redirects.'
        }
        $nextUri = if ($location.IsAbsoluteUri) { $location } else { [Uri]::new($currentUri, $location) }
        if (-not (Test-AllowedDownloadUri $nextUri)) {
          throw 'The OpenAI runtime download redirected to an unapproved host.'
        }
        $response.Dispose()
        $response = $null
        $currentUri = $nextUri
        continue
      }
      break
    }

    if ($null -eq $response -or -not $response.IsSuccessStatusCode) {
      $status = if ($null -eq $response) { 'no response' } else { "HTTP $([int]$response.StatusCode)" }
      throw "GitHub returned $status while downloading the pinned OpenAI tunnel runtime."
    }
    if (-not (Test-AllowedDownloadUri $response.RequestMessage.RequestUri)) {
      throw 'The OpenAI runtime download finished on an unapproved host.'
    }
    $declaredLength = $response.Content.Headers.ContentLength
    if ($null -ne $declaredLength -and $declaredLength -gt $MaximumArchiveBytes) {
      throw 'The OpenAI runtime archive is larger than the 16 MB download limit.'
    }

    $source = $response.Content.ReadAsStreamAsync().GetAwaiter().GetResult()
    $target = [System.IO.File]::Open($DestinationPath, [System.IO.FileMode]::CreateNew, [System.IO.FileAccess]::Write, [System.IO.FileShare]::None)
    $buffer = New-Object byte[] 65536
    [long]$totalBytes = 0
    while (($read = $source.Read($buffer, 0, $buffer.Length)) -gt 0) {
      $totalBytes += $read
      if ($totalBytes -gt $MaximumArchiveBytes) {
        throw 'The OpenAI runtime archive is larger than the 16 MB download limit.'
      }
      $target.Write($buffer, 0, $read)
    }
    $target.Flush()
    if ($totalBytes -eq 0) {
      throw 'The OpenAI runtime download was empty.'
    }
    if ($null -ne $declaredLength -and $totalBytes -ne $declaredLength) {
      throw 'The OpenAI runtime download ended before the full archive arrived.'
    }
  } catch [System.Threading.Tasks.TaskCanceledException] {
    throw 'The OpenAI runtime download timed out. Check internet access and try setup again.'
  } catch [System.Net.Http.HttpRequestException] {
    throw "Could not download the pinned OpenAI runtime from GitHub. Check internet access and try setup again. $($_.Exception.Message)"
  } finally {
    if ($null -ne $target) { $target.Dispose() }
    if ($null -ne $source) { $source.Dispose() }
    if ($null -ne $response) { $response.Dispose() }
    $client.Dispose()
    $handler.Dispose()
  }
}

function Expand-VerifiedArchive([string]$ArchivePath, [string]$StagingDirectory) {
  Add-Type -AssemblyName System.IO.Compression
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $archive = [System.IO.Compression.ZipFile]::OpenRead($ArchivePath)
  try {
    $entries = @($archive.Entries)
    if ($entries.Count -ne $ExpectedArchiveMembers.Count) {
      throw 'The OpenAI runtime archive did not contain the exact expected file set.'
    }
    $expectedNames = [System.Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
    foreach ($name in $ExpectedArchiveMembers) { [void]$expectedNames.Add($name) }
    $seenNames = [System.Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
    [long]$totalExpandedBytes = 0

    foreach ($entry in $entries) {
      $name = $entry.FullName
      if ([string]::IsNullOrWhiteSpace($name) -or $name.IndexOf([char]0x2f) -ge 0 -or
        $name.IndexOf([char]0x5c) -ge 0 -or -not $expectedNames.Contains($name)) {
        throw 'The OpenAI runtime archive contains an unexpected or unsafe path.'
      }
      if (-not $seenNames.Add($name)) {
        throw 'The OpenAI runtime archive contains duplicate files.'
      }
      $attributes = [int]$entry.ExternalAttributes
      $unixType = ($attributes -shr 16) -band 0xF000
      if ($unixType -eq 0xA000 -or ($attributes -band 0x400) -ne 0) {
        throw "The OpenAI runtime archive contains a symbolic link or reparse point: $name"
      }
      if ($entry.Length -lt 0) {
        throw 'The OpenAI runtime archive contains an invalid file size.'
      }
      $totalExpandedBytes += $entry.Length
      if ($totalExpandedBytes -gt $MaximumExpandedBytes) {
        throw 'The OpenAI runtime archive expands beyond the 128 MB extraction limit.'
      }

      $destinationPath = Join-Path $StagingDirectory $name
      $entryStream = $entry.Open()
      $output = [System.IO.File]::Open($destinationPath, [System.IO.FileMode]::CreateNew, [System.IO.FileAccess]::Write, [System.IO.FileShare]::None)
      try {
        $buffer = New-Object byte[] 65536
        [long]$fileBytes = 0
        while (($read = $entryStream.Read($buffer, 0, $buffer.Length)) -gt 0) {
          $fileBytes += $read
          if ($fileBytes -gt $entry.Length -or $fileBytes -gt $MaximumExpandedBytes) {
            throw "The OpenAI runtime archive expanded beyond the declared size for $name."
          }
          $output.Write($buffer, 0, $read)
        }
        if ($fileBytes -ne $entry.Length) {
          throw "The OpenAI runtime archive entry was truncated: $name"
        }
        $output.Flush()
      } finally {
        $output.Dispose()
        $entryStream.Dispose()
      }
    }
    if ($seenNames.Count -ne $ExpectedArchiveMembers.Count) {
      throw 'The OpenAI runtime archive is missing required runtime or license files.'
    }
  } finally {
    $archive.Dispose()
  }
}

function Test-ExistingBundle([string]$Directory) {
  if (-not (Test-Path -LiteralPath $Directory)) { return $false }
  $directoryItem = Get-Item -LiteralPath $Directory -Force
  if (-not $directoryItem.PSIsContainer -or ($directoryItem.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) {
    throw 'The existing OpenAI runtime bundle directory is unsafe.'
  }
  $expected = @($ExpectedArchiveMembers + 'runtime-bundle.json' | Sort-Object -CaseSensitive)
  $actual = @(Get-ChildItem -LiteralPath $Directory -Force | ForEach-Object { $_.Name } | Sort-Object -CaseSensitive)
  if ($actual.Count -ne $expected.Count) { return $false }
  for ($index = 0; $index -lt $expected.Count; $index += 1) {
    if ($actual[$index] -cne $expected[$index]) { return $false }
  }
  foreach ($file in Get-ChildItem -LiteralPath $Directory -Force) {
    if ($file.PSIsContainer -or ($file.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) { return $false }
  }
  try { $manifest = Get-Content -LiteralPath (Join-Path $Directory 'runtime-bundle.json') -Raw | ConvertFrom-Json }
  catch { return $false }
  if ($null -eq $manifest) { return $false }
  $manifestFields = @($manifest.PSObject.Properties | ForEach-Object { $_.Name })
  $requiredManifestFields = @('provider', 'repository', 'version', 'flavor', 'target', 'asset', 'sha256', 'executableSha256')
  if ($requiredManifestFields | Where-Object { $_ -notin $manifestFields }) { return $false }
  if ($manifest.provider -ne 'openai' -or $manifest.repository -ne 'openai/tunnel-client' -or
    $manifest.version -ne $RuntimeVersion -or $manifest.flavor -ne 'runtime' -or
    $manifest.target -ne $RuntimeTarget -or $manifest.asset -ne $RuntimeAsset -or
    $manifest.sha256 -ne $RuntimeSha256 -or $manifest.executableSha256 -notmatch '^[a-f0-9]{64}$') {
    return $false
  }
  $actualExecutableHash = Get-FileSha256 (Join-Path $Directory $RuntimeExecutable)
  return $actualExecutableHash -eq $manifest.executableSha256
}

function Stage-PinnedRuntime([string]$DestinationDirectory) {
  $scriptDirectory = [System.IO.Path]::GetFullPath($PSScriptRoot)
  $destination = [System.IO.Path]::GetFullPath($DestinationDirectory)
  $destinationParent = [System.IO.Path]::GetFullPath([System.IO.Path]::GetDirectoryName($destination))
  if ([System.IO.Path]::GetFileName($destination) -cne 'openai-tunnel-runtime' -or
    -not $destinationParent.Equals($scriptDirectory, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'The runtime staging directory must be inside the installer temporary directory.'
  }
  if (Test-Path -LiteralPath $destination) {
    if (Test-ExistingBundle $destination) {
      Write-Output "The verified OpenAI tunnel-client $RuntimeVersion runtime is already staged."
      return
    }
    throw 'An unsafe or incomplete OpenAI runtime staging directory already exists.'
  }

  $guid = [Guid]::NewGuid().ToString('N')
  $temporaryDirectory = Join-Path ([System.IO.Path]::GetTempPath()) "ArenaLocal-OpenAI-$guid"
  $stagingDirectory = Join-Path $scriptDirectory ".openai-tunnel-runtime-$guid"
  try {
    [void](New-Item -ItemType Directory -Path $temporaryDirectory)
    [void](New-Item -ItemType Directory -Path $stagingDirectory)
    $archivePath = Join-Path $temporaryDirectory $RuntimeAsset
    Download-PinnedArchive $archivePath
    $actualArchiveSha256 = Get-FileSha256 $archivePath
    if ($actualArchiveSha256 -ne $RuntimeSha256) {
      throw "OpenAI runtime archive checksum mismatch. Expected $RuntimeSha256, received $actualArchiveSha256."
    }
    Expand-VerifiedArchive $archivePath $stagingDirectory

    $executableSha256 = Get-FileSha256 (Join-Path $stagingDirectory $RuntimeExecutable)
    $manifest = [ordered]@{
      provider = 'openai'
      repository = 'openai/tunnel-client'
      version = $RuntimeVersion
      flavor = 'runtime'
      target = $RuntimeTarget
      asset = $RuntimeAsset
      sha256 = $actualArchiveSha256
      executableSha256 = $executableSha256
    }
    $manifestJson = ConvertTo-Json -InputObject $manifest -Compress
    [System.IO.File]::WriteAllText((Join-Path $stagingDirectory 'runtime-bundle.json'), $manifestJson + "`n", [System.Text.UTF8Encoding]::new($false))
    if (-not (Test-ExistingBundle $stagingDirectory)) {
      throw 'The staged OpenAI tunnel runtime did not match its verified bundle manifest.'
    }
    Move-Item -LiteralPath $stagingDirectory -Destination $destination
    Write-Output "Downloaded and verified OpenAI tunnel-client $RuntimeVersion for Windows x64."
  } finally {
    if (Test-Path -LiteralPath $stagingDirectory) {
      Remove-Item -LiteralPath $stagingDirectory -Recurse -Force -ErrorAction SilentlyContinue
    }
    if (Test-Path -LiteralPath $temporaryDirectory) {
      Remove-Item -LiteralPath $temporaryDirectory -Recurse -Force -ErrorAction SilentlyContinue
    }
  }
}

function Install-StagedRuntime([string]$SourceDirectory, [string]$DestinationDirectory) {
  $scriptDirectory = [System.IO.Path]::GetFullPath($PSScriptRoot)
  $source = [System.IO.Path]::GetFullPath($SourceDirectory)
  $sourceParent = [System.IO.Path]::GetFullPath([System.IO.Path]::GetDirectoryName($source))
  if ([System.IO.Path]::GetFileName($source) -cne 'openai-tunnel-runtime' -or
    -not $sourceParent.Equals($scriptDirectory, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'The verified runtime staging directory is not inside the installer temporary directory.'
  }
  if (-not (Test-ExistingBundle $source)) {
    throw 'The verified OpenAI runtime staging directory is missing or has changed.'
  }

  $destination = [System.IO.Path]::GetFullPath($DestinationDirectory)
  $resourceDirectory = [System.IO.Path]::GetFullPath([System.IO.Path]::GetDirectoryName($destination))
  if ([System.IO.Path]::GetFileName($destination) -cne 'openai-tunnel-runtime' -or
    [System.IO.Path]::GetFileName($resourceDirectory) -cne 'resources') {
    throw 'The runtime destination must be the application resources/openai-tunnel-runtime directory.'
  }
  if (-not (Test-Path -LiteralPath $resourceDirectory)) {
    throw 'The application resources directory is missing; the runtime cannot be installed safely.'
  }
  $resourceItem = Get-Item -LiteralPath $resourceDirectory -Force
  if (-not $resourceItem.PSIsContainer -or ($resourceItem.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) {
    throw 'The application resources directory is unsafe; the runtime cannot be installed safely.'
  }
  if (Test-ExistingBundle $destination) {
    Write-Output "The verified OpenAI tunnel-client $RuntimeVersion runtime is already installed."
    return
  }

  $guid = [Guid]::NewGuid().ToString('N')
  $stagingDirectory = Join-Path $resourceDirectory ".openai-tunnel-runtime-$guid"
  $backupDirectory = Join-Path $resourceDirectory ".openai-tunnel-runtime-backup-$guid"
  $movedExisting = $false
  $destinationCreated = $false
  $installed = $false
  try {
    [void](New-Item -ItemType Directory -Path $stagingDirectory)
    foreach ($fileName in @($ExpectedArchiveMembers + 'runtime-bundle.json')) {
      [System.IO.File]::Copy((Join-Path $source $fileName), (Join-Path $stagingDirectory $fileName), $false)
    }
    if (-not (Test-ExistingBundle $stagingDirectory)) {
      throw 'The runtime files changed while they were being installed.'
    }

    if (Test-Path -LiteralPath $destination) {
      $existing = Get-Item -LiteralPath $destination -Force
      if (-not $existing.PSIsContainer -or ($existing.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) {
        throw 'The existing OpenAI runtime destination is unsafe and cannot be replaced.'
      }
      Move-Item -LiteralPath $destination -Destination $backupDirectory
      $movedExisting = $true
    }
    Move-Item -LiteralPath $stagingDirectory -Destination $destination
    $destinationCreated = $true
    if (-not (Test-ExistingBundle $destination)) {
      throw 'The installed OpenAI tunnel runtime did not pass its integrity check.'
    }
    $installed = $true
    if ($movedExisting -and (Test-Path -LiteralPath $backupDirectory)) {
      Remove-Item -LiteralPath $backupDirectory -Recurse -Force -ErrorAction SilentlyContinue
    }
    Write-Output "Installed verified OpenAI tunnel-client $RuntimeVersion."
  } catch {
    if ($destinationCreated -and (Test-Path -LiteralPath $destination)) {
      Remove-Item -LiteralPath $destination -Recurse -Force -ErrorAction SilentlyContinue
    }
    if ($movedExisting -and (Test-Path -LiteralPath $backupDirectory)) {
      Move-Item -LiteralPath $backupDirectory -Destination $destination -ErrorAction SilentlyContinue
    }
    throw
  } finally {
    if (Test-Path -LiteralPath $stagingDirectory) {
      Remove-Item -LiteralPath $stagingDirectory -Recurse -Force -ErrorAction SilentlyContinue
    }
    if ($installed -and (Test-Path -LiteralPath $backupDirectory)) {
      Remove-Item -LiteralPath $backupDirectory -Recurse -Force -ErrorAction SilentlyContinue
    }
  }
}

try {
  if ($RuntimeVersion -ne 'v0.0.21' -or $RuntimeTarget -ne 'win32-x64' -or
    $RuntimeSha256 -notmatch '^[a-f0-9]{64}$' -or $MaximumArchiveBytes -ne 16 * 1024 * 1024) {
    throw 'The pinned OpenAI runtime installer configuration is invalid.'
  }

  $modeCount = 0
  if ($StageOnly) { $modeCount += 1 }
  if ($InstallStaged) { $modeCount += 1 }
  if ($ValidateOnly) { $modeCount += 1 }
  if ($modeCount -gt 1) {
    throw 'Choose only one OpenAI runtime installer mode.'
  }

  if ($ValidateOnly) {
    Write-Output "Validated the pinned OpenAI tunnel-client $RuntimeVersion installer configuration for $RuntimeTarget."
    exit 0
  }
  if ($StageOnly) {
    if ([string]::IsNullOrWhiteSpace($StageDirectory)) {
      throw 'An installer staging directory is required.'
    }
    Stage-PinnedRuntime $StageDirectory
    exit 0
  }
  if ($InstallStaged) {
    if ([string]::IsNullOrWhiteSpace($StageDirectory) -or [string]::IsNullOrWhiteSpace($RuntimeDirectory)) {
      throw 'The verified staging directory and application runtime destination are required.'
    }
    Install-StagedRuntime $StageDirectory $RuntimeDirectory
    exit 0
  }
  throw 'Choose -StageOnly, -InstallStaged, or -ValidateOnly.'
} catch {
  [Console]::Error.WriteLine("OpenAI Secure MCP Tunnel runtime install failed: {0}", $_.Exception.Message)
  exit 1
}
