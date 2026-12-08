# Package the extension as dist/gemini-image-downloader-<version>.zip
# Run: npm run package
# Uses ZipArchive so entry names always use "/". Compress-Archive in Windows PowerShell 5.1 writes "\", which the Chrome Web Store rejects.
$ErrorActionPreference = 'Stop'

Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$root = Split-Path -Parent $PSScriptRoot
$manifest = Get-Content (Join-Path $root 'manifest.json') -Raw | ConvertFrom-Json
$dist = Join-Path $root 'dist'
New-Item -ItemType Directory -Force -Path $dist | Out-Null

$zip = Join-Path $dist ("gemini-image-downloader-" + $manifest.version + ".zip")
if (Test-Path $zip) { Remove-Item $zip -Force }

# Include only the files that run in the extension. No tests, scripts, docs or dist.
$entries = @(
  'manifest.json',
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

# Every locale file under _locales/ (one messages.json per language). Required by default_locale.
$localeRoot = Join-Path $root '_locales'
if (-not (Test-Path $localeRoot)) { throw 'Missing folder: _locales' }
Get-ChildItem -Path $localeRoot -Recurse -File | ForEach-Object {
  $rel = $_.FullName.Substring($root.Length + 1) -replace '\\', '/'
  $entries += $rel
}

$archive = [System.IO.Compression.ZipFile]::Open($zip, [System.IO.Compression.ZipArchiveMode]::Create)
try {
  foreach ($rel in $entries) {
    $src = Join-Path $root ($rel -replace '/', [IO.Path]::DirectorySeparatorChar)
    if (-not (Test-Path $src)) { throw "Missing file: $rel" }
    [void][System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $src, $rel, [System.IO.Compression.CompressionLevel]::Optimal)
  }
} finally {
  $archive.Dispose()
}

# Verify: no backslashes in entry names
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
