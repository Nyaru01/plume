# Prépare le kit à envoyer : installateur + guide PDF + Lisez-moi, dans release\Plume-<version>\ et un .zip.
# Usage : powershell -File scripts\package.ps1 [-Version 1.8.0]
param([string]$Version)
$ErrorActionPreference = "Stop"
$root = Split-Path $PSScriptRoot -Parent
if (-not $Version) { $Version = (Get-Content "$root\package.json" -Raw | ConvertFrom-Json).version }
$out = "$root\release\Plume-$Version"
New-Item -ItemType Directory -Force $out | Out-Null

# 1. installateur officiel (celui de la release GitHub, signé pour les mises à jour)
$exe = "Plume_${Version}_x64-setup.exe"
Invoke-WebRequest "https://github.com/Nyaru01/plume/releases/download/v$Version/$exe" -OutFile "$out\Installer Plume $Version.exe"

# 2. guide PDF (impression du guide HTML par Chrome ou Edge sans interface)
$browser = @("$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe", "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $browser) { throw "Chrome ou Edge introuvable pour créer le PDF." }
$html = (Get-Content "$root\docs\guide.html" -Raw) -replace 'version 1\.\d+(\.\d+)?', "version $Version" -replace 'Plume_[\d.]+_x64-setup\.exe', "Installer Plume $Version.exe"
$tmp = "$root\docs\_guide-build.html"
[IO.File]::WriteAllText($tmp, $html, (New-Object Text.UTF8Encoding($false)))
$pdf = "$out\Guide Plume.pdf"
$prof = Join-Path $env:TEMP "plume-pdf-profile"
$ErrorActionPreference = "Continue"
& $browser --headless=new --disable-gpu --no-pdf-header-footer --user-data-dir="$prof" --print-to-pdf="$pdf" ("file:///" + ($tmp -replace '\\','/')) 2>$null | Out-Null
Start-Sleep 2
$ErrorActionPreference = "Stop"
Remove-Item $tmp
if (-not (Test-Path $pdf)) { throw "Le PDF n'a pas été créé." }

# 3. Lisez-moi
@"
PLUME $Version - tes notes, toujours sous la main
================================================

1. Double-clique sur « Installer Plume $Version.exe ».
2. Si Windows affiche « Windows a protégé votre ordinateur » :
   clique sur « Informations complémentaires », puis « Exécuter quand même ».
   (Plume est gratuit et n'a pas de certificat payant ; son code est public : github.com/Nyaru01/plume)
3. C'est prêt : Plume s'ouvre avec une note de bienvenue.

- Nouvelle note, n'importe où : Ctrl + Alt + N
- Toutes tes notes : Ctrl + Alt + K, ou clic sur la plume près de l'horloge
- Le reste est expliqué dans « Guide Plume.pdf ».

Gratuit, sans compte, sans pub. Tes notes restent sur ton ordinateur.
Les mises à jour s'installent toutes seules, en un clic.
"@ | Set-Content "$out\LISEZ-MOI.txt" -Encoding UTF8

# 4. zip prêt à envoyer
$zip = "$root\release\Plume-$Version.zip"
if (Test-Path $zip) { Remove-Item $zip }
Compress-Archive -Path "$out\*" -DestinationPath $zip
Get-ChildItem $out, $zip | Select-Object Name, @{n="Mo";e={[math]::Round($_.Length/1MB,2)}}
