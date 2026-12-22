$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$runtime = Join-Path $root 'node_modules\electron\dist'
$output = Join-Path $root 'build\windows\TEMPU'
if (!(Test-Path (Join-Path $runtime 'electron.exe'))) {
  throw 'Run npm.cmd install and npm.cmd run smoke first to install the Electron runtime.'
}
if (Test-Path $output) {
  throw "Output already exists at $output. Move it aside before building again."
}
New-Item -ItemType Directory -Path (Split-Path -Parent $output) -Force | Out-Null
Copy-Item -LiteralPath $runtime -Destination $output -Recurse
Move-Item -LiteralPath (Join-Path $output 'electron.exe') -Destination (Join-Path $output 'TEMPU.exe')
$app = Join-Path $output 'resources\app'
New-Item -ItemType Directory -Path $app | Out-Null
Copy-Item -LiteralPath (Join-Path $root 'Web') -Destination $app -Recurse
Copy-Item -LiteralPath (Join-Path $root 'Windows') -Destination $app -Recurse
Copy-Item -LiteralPath (Join-Path $root 'package.json') -Destination $app
Copy-Item -LiteralPath (Join-Path $root 'studio_link.py') -Destination $app
Copy-Item -LiteralPath (Join-Path $root 'separate.py') -Destination $app
Copy-Item -LiteralPath (Join-Path $root 'LICENSE') -Destination $app
$ff = Join-Path $app 'node_modules\ffmpeg-static'
New-Item -ItemType Directory -Path $ff -Force | Out-Null
foreach ($name in @('index.js','package.json','ffmpeg.exe','ffmpeg.exe.LICENSE')) {
  Copy-Item -LiteralPath (Join-Path $root "node_modules\ffmpeg-static\$name") -Destination $ff
}
Write-Host "Built $output\TEMPU.exe"
