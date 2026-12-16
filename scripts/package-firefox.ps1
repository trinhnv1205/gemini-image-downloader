# Build the Firefox (AMO) package: dist-firefox/gemini-image-downloader-<version>.zip
# Run: npm run package:firefox
#
# The Chrome manifest (manifest.json) stays untouched — it is the one in the
# pending Chrome Web Store review. This script generates the Firefox variant
# into dist-firefox/src/ (kept on disk so it can be linted with web-ext and
# loaded via about:debugging), then zips that folder.
#
# Firefox differences vs Chrome MV3:
# - background: event page "scripts" instead of a service worker (utils.js
#   loads first; background.js guards its importScripts call)
# - sidebar_action instead of side_panel + action button. Firefox has no
#   chrome.sidePanel API, so the sidebar button is the toolbar entry point.
# - permissions: "downloads" + "scripting" (sidePanel/clipboardWrite are
#   Chrome-only names and are invalid on Firefox; scripting covers the
#   re-injection fallback in sidepanel.js together with the host permissions)
# - browser_specific_settings.gecko.id is PERMANENT. Changing it orphans the
#   install base. It must match the add-on id on AMO.
# - data_collection_permissions "none": this build must stay free of
#   analytics/network calls. AMO requires the declaration for new add-ons.
$ErrorActionPreference = 'Stop'

Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

# Keep in sync with $entries in scripts/package.ps1.
$entries = @(
  'background.js',
  'utils.js',
  'content.js',
  'sidepanel.html',
  'sidepanel.css',
  'sidepanel.js',
  'fonts/inter-latin-400-normal.woff2',
  'fonts/inter-latin-500-normal.woff2',
  'fonts/inter-latin-600-normal.woff2',
  'fonts/inter-latin-700-normal.woff2',
  'fonts/LICENSE-Inter.txt',
  'icons/icon16.png',
  'icons/icon32.png',
  'icons/icon48.png',
  'icons/icon128.png'
)

$root = Split-Path -Parent $PSScriptRoot
$distFirefox = Join-Path $root 'dist-firefox'
$staging = Join-Path $distFirefox 'src'
if (Test-Path $staging) { Remove-Item $staging -Recurse -Force }
New-Item -ItemType Directory -Force -Path $staging | Out-Null

# ---- Firefox manifest, derived from the Chrome one ----
$m = Get-Content (Join-Path $root 'manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$m.PSObject.Properties.Remove('minimum_chrome_version')
$m.PSObject.Properties.Remove('side_panel')
$m.PSObject.Properties.Remove('action')
$m.permissions = @('downloads', 'scripting')
$m.background = [PSCustomObject]@{ scripts = @('utils.js', 'background.js') }

$icons = [PSCustomObject]@{
  '16'  = 'icons/icon16.png'
  '32'  = 'icons/icon32.png'
  '48'  = 'icons/icon48.png'
  '128' = 'icons/icon128.png'
}
$m | Add-Member -NotePropertyName 'sidebar_action' -NotePropertyValue ([PSCustomObject]@{
  default_panel = 'sidepanel.html'
  default_title = '__MSG_extName__'
  default_icon  = $icons
})

$dataCollection = [PSCustomObject]@{ required = @('none') }
$m | Add-Member -NotePropertyName 'data_collection_permissions' -NotePropertyValue $dataCollection
$m | Add-Member -NotePropertyName 'browser_specific_settings' -NotePropertyValue ([PSCustomObject]@{
  gecko = [PSCustomObject]@{
    id                          = 'gemini-image-downloader@trinhnv'
    strict_min_version          = '142.0'
    data_collection_permissions = $dataCollection
  }
})

# UTF-8 without BOM: Windows PowerShell 5.1 Out-File -Encoding utf8 writes a BOM.
$json = $m | ConvertTo-Json -Depth 10
[IO.File]::WriteAllText((Join-Path $staging 'manifest.json'), $json + "`n", (New-Object Text.UTF8Encoding($false)))

# ---- Copy runtime files into staging ----
foreach ($rel in $entries) {
  $src = Join-Path $root ($rel -replace '/', [IO.Path]::DirectorySeparatorChar)
  if (-not (Test-Path $src)) { throw "Missing file: $rel" }
  $dst = Join-Path $staging ($rel -replace '/', [IO.Path]::DirectorySeparatorChar)
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $dst) | Out-Null
  Copy-Item $src $dst
}

$localeRoot = Join-Path $root '_locales'
if (-not (Test-Path $localeRoot)) { throw 'Missing folder: _locales' }
Get-ChildItem -Path $localeRoot -Recurse -File | ForEach-Object {
  $rel = $_.FullName.Substring($root.Length + 1) -replace '\\', '/'
  $entries += $rel
  $dst = Join-Path $staging ($rel -replace '/', [IO.Path]::DirectorySeparatorChar)
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $dst) | Out-Null
  Copy-Item $_.FullName $dst
}
$entries = @('manifest.json') + $entries

# ---- Zip staging (entry names with "/", like scripts/package.ps1) ----
$zip = Join-Path $distFirefox ("gemini-image-downloader-" + $m.version + ".zip")
if (Test-Path $zip) { Remove-Item $zip -Force }
$archive = [System.IO.Compression.ZipFile]::Open($zip, [System.IO.Compression.ZipArchiveMode]::Create)
try {
  foreach ($rel in $entries) {
    $src = Join-Path $staging ($rel -replace '/', [IO.Path]::DirectorySeparatorChar)
    [void][System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $src, $rel, [System.IO.Compression.CompressionLevel]::Optimal)
  }
} finally {
  $archive.Dispose()
}

$check = [System.IO.Compression.ZipFile]::OpenRead($zip)
try {
  $names = $check.Entries | ForEach-Object { $_.FullName }
  $bad = $names | Where-Object { $_ -like '*\*' }
  if ($bad) { throw "Entry contains a backslash: $($bad -join ', ')" }
  Write-Output ("Entries: " + ($names -join ', '))
} finally {
  $check.Dispose()
}

Write-Output "Created: $zip"
Write-Output "Staging (for web-ext lint): $staging"
