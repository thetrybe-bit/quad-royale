#requires -Version 5.1
param(
  [ValidateSet('Release', 'Debug')]
  [string]$Config = 'Release',
  [switch]$Clean,
  [switch]$SmokeTest,
  [switch]$Package
)

$ErrorActionPreference = 'Stop'
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$repoRoot = Split-Path -Parent (Split-Path -Parent $scriptDir)
$buildDir = Join-Path $scriptDir 'build'

if ($Clean -and (Test-Path $buildDir)) {
  Remove-Item -Recurse -Force $buildDir
}

# 1. Locate Visual Studio installation via vswhere.exe
$vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
if (-not (Test-Path $vswhere)) {
  throw "vswhere.exe not found at $vswhere. Please install Visual Studio with Desktop C++ workload."
}

$vsPath = (& $vswhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath | Select-Object -First 1).Trim()
if (-not $vsPath) {
  $vsPath = (& $vswhere -latest -products * -property installationPath | Select-Object -First 1).Trim()
}
if (-not $vsPath) {
  throw "Visual Studio installation not found."
}

$vcvars = Join-Path $vsPath 'VC\Auxiliary\Build\vcvars64.bat'
if (-not (Test-Path $vcvars)) {
  throw "vcvars64.bat not found at $vcvars"
}

Write-Host "[build.ps1] Using Visual Studio: $vsPath"

# 2. Import x64 MSVC + CMake/Ninja environment from vcvars64.bat
$cmakeBin = Join-Path $vsPath 'Common7\IDE\CommonExtensions\Microsoft\CMake\CMake\bin'
$ninjaBin = Join-Path $vsPath 'Common7\IDE\CommonExtensions\Microsoft\CMake\Ninja'

$sw = [System.Diagnostics.Stopwatch]::StartNew()
$cmdScript = @(
  "@echo off"
  "call `"$vcvars`" >nul"
  "if errorlevel 1 exit /b %errorlevel%"
  "set `"PATH=$cmakeBin;$ninjaBin;%PATH%`""
  "cmake -S `"$scriptDir`" -B `"$buildDir`" -G Ninja -DCMAKE_BUILD_TYPE=$Config"
  "if errorlevel 1 exit /b %errorlevel%"
  "cmake --build `"$buildDir`" --config $Config"
  "if errorlevel 1 exit /b %errorlevel%"
) -join "`r`n"

$tmpBat = Join-Path ([System.IO.Path]::GetTempPath()) ("qr_build_{0}.cmd" -f $PID)
Set-Content -Path $tmpBat -Value $cmdScript -Encoding ASCII
try {
  & cmd.exe /c "`"$tmpBat`""
  if ($LASTEXITCODE -ne 0) {
    throw "Build failed with exit code $LASTEXITCODE"
  }
} finally {
  Remove-Item -Path $tmpBat -Force -ErrorAction SilentlyContinue
}
$sw.Stop()

$exePath = Join-Path $buildDir 'QuadRoyale.exe'
if (-not (Test-Path $exePath)) {
  $exePath = Join-Path $buildDir "$Config\QuadRoyale.exe"
}
$sizeKb = [Math]::Round((Get-Item $exePath).Length / 1024.0, 1)
Write-Host ("[build.ps1] Build succeeded in {0:F2}s -> {1} ({2} KB)" -f $sw.Elapsed.TotalSeconds, $exePath, $sizeKb)

if ($SmokeTest) {
  Write-Host "[build.ps1] Running --smoke-test..."
  & $exePath --smoke-test | ForEach-Object { Write-Host $_ }
  if ($LASTEXITCODE -ne 0) {
    throw "Smoke test failed with exit code $LASTEXITCODE"
  }
}

if ($Package) {
  $portableDir = Join-Path $buildDir 'QuadRoyale-Portable'
  if (Test-Path $portableDir) {
    Remove-Item -Recurse -Force $portableDir
  }
  New-Item -ItemType Directory -Path $portableDir | Out-Null
  Copy-Item -Path $exePath -Destination (Join-Path $portableDir 'QuadRoyale.exe')

  $publicSrc = Join-Path $repoRoot 'public'
  if (-not (Test-Path $publicSrc)) {
    throw "public/ assets directory not found at $publicSrc"
  }
  Copy-Item -Path $publicSrc -Destination (Join-Path $portableDir 'public') -Recurse

  $launcher = "@echo off`r`ncd /d `"%~dp0`"`r`nstart `"`" `"%~dp0QuadRoyale.exe`" --assets `"%~dp0public`" %*`r`n"
  Set-Content -Path (Join-Path $portableDir 'Launch-QuadRoyale.bat') -Value $launcher -Encoding ASCII

  $totalMb = [Math]::Round(((Get-ChildItem -Path $portableDir -Recurse -File | Measure-Object -Property Length -Sum).Sum) / 1MB, 2)
  Write-Host "[build.ps1] Portable bundle created -> $portableDir ($totalMb MB)"
}
