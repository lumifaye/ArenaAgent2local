$ErrorActionPreference = 'Stop'

$compiler = Get-Command cl.exe -ErrorAction SilentlyContinue
if (-not $compiler) {
  throw 'MSVC cl.exe is required. Run from a Visual Studio Developer PowerShell or use the Windows release workflow.'
}

$output = Join-Path $PSScriptRoot 'ArenaLocalBeta.exe'
$objectFile = Join-Path $PSScriptRoot 'ArenaLocalBeta.obj'
New-Item -ItemType Directory -Force -Path $PSScriptRoot | Out-Null

& $compiler.Source `
  /nologo `
  /std:c++20 `
  /EHsc `
  /O2 `
  /DUNICODE `
  /D_UNICODE `
  /D_WIN32_WINNT=0x0A00 `
  (Join-Path $PSScriptRoot 'ArenaLocalBeta.cpp') `
  "/Fo:$objectFile" `
  "/Fe:$output" `
  /link `
  /SUBSYSTEM:WINDOWS `
  /ENTRY:wWinMainCRTStartup `
  user32.lib `
  gdi32.lib `
  comctl32.lib `
  shell32.lib `
  ole32.lib

if ($LASTEXITCODE -ne 0) {
  throw "C++ beta build failed with exit code $LASTEXITCODE."
}

Write-Host "Built $output"
