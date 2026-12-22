# Downloads the local speech resources needed to build Mengji × YIERBUBU with voice control:
# the Vosk runtime (libvosk.dll + MinGW dependencies) and the Russian small model.
#
# Usage: powershell -ExecutionPolicy Bypass -File scripts/fetch-vosk.ps1
#
# The resources are not stored in git because they are ~140 MB of binaries.

param(
  [string]$Destination = (Join-Path $PSScriptRoot '..\src-tauri\resources\vosk')
)

$ErrorActionPreference = 'Stop'

$VoskVersion = '0.3.45'
$ModelSha256 = '961D5FF98A17F4AA6DE69864D0AA71FA5BAC682301D2B5D17A3F24C5C99A46D4'
$ModelSize = 46236750
$ModelUrls = @(
  'https://alphacephei.com/vosk/models/vosk-model-small-ru-0.22.zip',
  'https://media.githubusercontent.com/media/adeptps/scs-voice-control/main/models/vosk/vosk-model-small-ru-0.22.zip',
  'https://media.githubusercontent.com/media/x-ray-explorer-vr/x-ray-explorer-vr/main/Assets/Vosk/Assets/StreamingAssets/vosk-model-small-ru-0.22.zip',
  'https://media.githubusercontent.com/media/voffkazxc/RollHelper/master/tools/call_listener/models/vosk-model-small-ru-0.22.zip'
)
$VoskZipUrl = "https://github.com/alphacep/vosk-api/releases/download/v$VoskVersion/vosk-win64-$VoskVersion.zip"
$VoskDlls = @('libvosk.dll', 'libgcc_s_seh-1.dll', 'libstdc++-6.dll', 'libwinpthread-1.dll')

$Destination = [System.IO.Path]::GetFullPath($Destination)
$Temp = Join-Path $env:TEMP ("mengji-vosk-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $Temp -Force | Out-Null
New-Item -ItemType Directory -Path $Destination -Force | Out-Null

function Download($Url, $Path) {
  & curl.exe -sS -L --max-time 900 -o $Path $Url
  if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $Path)) {
    throw "Не удалось скачать $Url"
  }
}

try {
  # --- Russian model -------------------------------------------------------
  $ModelDir = Join-Path $Destination 'model'
  if (-not (Test-Path -LiteralPath (Join-Path $ModelDir 'am'))) {
    $ModelZip = Join-Path $Temp 'model.zip'
    $ok = $false
    foreach ($Url in $ModelUrls) {
      Write-Host "Модель: пробую $Url"
      try { Download $Url $ModelZip } catch { Write-Warning $_.Exception.Message; continue }
      $item = Get-Item -LiteralPath $ModelZip
      $hash = (Get-FileHash -LiteralPath $ModelZip -Algorithm SHA256).Hash
      if ($item.Length -eq $ModelSize -and $hash -eq $ModelSha256) {
        $ok = $true
        Write-Host "Модель скачана и проверена (SHA-256 совпал)."
        break
      }
      Write-Warning "Размер или SHA-256 не совпали ($($item.Length) байт, $hash) — пробую следующий источник."
    }
    if (-not $ok) {
      throw "Не удалось получить официальную модель vosk-model-small-ru-0.22. Скачайте $($ModelUrls[0]) вручную, распакуйте и положите содержимое в $ModelDir"
    }
    $Extract = Join-Path $Temp 'model-extract'
    Expand-Archive -LiteralPath $ModelZip -DestinationPath $Extract -Force
    $Inner = Get-ChildItem -LiteralPath $Extract -Directory | Select-Object -First 1
    if ($Inner) {
      Move-Item -LiteralPath $Inner.FullName -Destination $ModelDir -Force
    } else {
      Move-Item -LiteralPath $Extract -Destination $ModelDir -Force
    }
  } else {
    Write-Host "Модель уже на месте: $ModelDir"
  }

  # --- Vosk runtime --------------------------------------------------------
  if (-not (Test-Path -LiteralPath (Join-Path $Destination 'libvosk.dll'))) {
    $VoskZip = Join-Path $Temp 'vosk-win64.zip'
    Download $VoskZipUrl $VoskZip
    $Extract = Join-Path $Temp 'vosk-extract'
    Expand-Archive -LiteralPath $VoskZip -DestinationPath $Extract -Force
    $Inner = Get-ChildItem -LiteralPath $Extract -Directory | Select-Object -First 1
    $SourceDir = if ($Inner) { $Inner.FullName } else { $Extract }
    foreach ($Dll in $VoskDlls) {
      Copy-Item -LiteralPath (Join-Path $SourceDir $Dll) -Destination (Join-Path $Destination $Dll) -Force
    }
    Write-Host "Vosk $VoskVersion распакован в $Destination"
  } else {
    Write-Host "Vosk уже на месте: $Destination"
  }

  Write-Host ''
  Write-Host "Готово. Ресурсы: $Destination"
  Write-Host 'Vosk и русская модель распространяются по лицензии Apache 2.0 (Alpha Cephei).'
}
finally {
  if (Test-Path -LiteralPath $Temp) {
    cmd /c rmdir /s /q "$Temp"
  }
}
