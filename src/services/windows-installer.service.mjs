// Built-in Windows shortcut installer.
//
// Chrome and Edge can install the PWA directly through `beforeinstallprompt`.
// Firefox and other desktop browsers cannot. For those users the download hub
// offers this small ZIP: it creates a Desktop and Start-menu shortcut that
// launches the same app URL in Chrome/Edge's `--app` window, with the app icon.
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { config } from "../../config/index.mjs";
import { createZip } from "../core/zip.mjs";

export const WINDOWS_INSTALLER_FILE = "Exam-Intelligence-Windows.zip";
export const WINDOWS_INSTALLER_VERSION = "1.0";
export const WINDOWS_INSTALLER_NOTES =
  "Creates a Desktop and Start-menu shortcut that opens the app in its own window. Requires Google Chrome or Microsoft Edge.";

const FALLBACK_ORIGIN = "https://examintelligence.vercel.app";
const cache = new Map();

function normaliseOrigin(value) {
  try {
    const url = new URL(String(value || "").trim());
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname.toLowerCase());
    if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) return FALLBACK_ORIGIN;
    return url.origin;
  } catch {
    return FALLBACK_ORIGIN;
  }
}

const psQuote = (value) => String(value).replace(/'/g, "''");
const crlf = (value) => String(value).replace(/\r?\n/g, "\r\n");

function installScript(appUrl) {
  return crlf(`$ErrorActionPreference = 'Stop'
$AppName = 'Exam Intelligence'
$AppUrl = '${psQuote(appUrl)}'
$IconPath = Join-Path $PSScriptRoot 'Exam Intelligence.ico'

function Find-Browser {
  $programFiles = [Environment]::GetFolderPath('ProgramFiles')
  $programFilesX86 = [Environment]::GetFolderPath('ProgramFilesX86')
  $localAppData = [Environment]::GetFolderPath('LocalApplicationData')

  $candidates = @()
  foreach ($root in @($programFiles, $programFilesX86, $localAppData)) {
    if (-not $root) { continue }
    $candidates += (Join-Path $root 'Google\\Chrome\\Application\\chrome.exe')
    $candidates += (Join-Path $root 'Microsoft\\Edge\\Application\\msedge.exe')
  }

  foreach ($path in $candidates) {
    if ($path -and (Test-Path -LiteralPath $path)) { return $path }
  }

  $registryKeys = @(
    'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\chrome.exe',
    'HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\App Paths\\chrome.exe',
    'HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\chrome.exe',
    'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\msedge.exe',
    'HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\App Paths\\msedge.exe',
    'HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\msedge.exe'
  )
  foreach ($key in $registryKeys) {
    try {
      $value = (Get-ItemProperty -Path $key -ErrorAction Stop).'(default)'
      if ($value -and (Test-Path -LiteralPath $value)) { return $value }
    } catch { }
  }

  foreach ($name in @('chrome.exe', 'msedge.exe')) {
    try {
      $command = Get-Command $name -ErrorAction Stop
      if ($command.Source -and (Test-Path -LiteralPath $command.Source)) { return $command.Source }
    } catch { }
  }
  return $null
}

$browser = Find-Browser
if (-not $browser) {
  Write-Host ''
  Write-Host 'Google Chrome or Microsoft Edge is required to install the app.' -ForegroundColor Yellow
  Write-Host 'Install Chrome: https://www.google.com/chrome/'
  Write-Host 'Install Edge:   https://www.microsoft.com/edge'
  Write-Host ''
  Write-Host 'After installing a supported browser, run this installer again.'
  exit 1
}

$installDir = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Exam Intelligence'
New-Item -ItemType Directory -Force -Path $installDir | Out-Null
$installedIcon = Join-Path $installDir 'Exam Intelligence.ico'
$iconToUse = $null
if (Test-Path -LiteralPath $IconPath) {
  Copy-Item -LiteralPath $IconPath -Destination $installedIcon -Force
  $iconToUse = $installedIcon
}

$shell = New-Object -ComObject WScript.Shell
$shortcutPaths = New-Object System.Collections.Generic.List[string]

$desktop = [Environment]::GetFolderPath('Desktop')
if ($desktop) {
  $shortcutPaths.Add((Join-Path $desktop "$AppName.lnk"))
}

$programs = [Environment]::GetFolderPath('Programs')
if ($programs) {
  $menuDir = Join-Path $programs $AppName
  New-Item -ItemType Directory -Force -Path $menuDir | Out-Null
  $shortcutPaths.Add((Join-Path $menuDir "$AppName.lnk"))
}

foreach ($shortcutPath in $shortcutPaths) {
  $shortcut = $shell.CreateShortcut($shortcutPath)
  $shortcut.TargetPath = $browser
  $shortcut.Arguments = '--app="' + $AppUrl + '"'
  $shortcut.WorkingDirectory = Split-Path -Parent $browser
  if ($iconToUse) { $shortcut.IconLocation = "$iconToUse,0" }
  $shortcut.Description = 'Exam Intelligence Assessment Platform'
  $shortcut.Save()
}

Write-Host ''
Write-Host "Installed $AppName." -ForegroundColor Green
Write-Host 'Shortcuts were added to the Desktop and the Start menu.'
Write-Host ''
Start-Process -FilePath $browser -ArgumentList ('--app="' + $AppUrl + '"')
`);
}

function uninstallScript() {
  return crlf(`$ErrorActionPreference = 'Stop'
$AppName = 'Exam Intelligence'
$removed = 0

$desktop = [Environment]::GetFolderPath('Desktop')
if ($desktop) {
  $path = Join-Path $desktop "$AppName.lnk"
  if (Test-Path -LiteralPath $path) {
    Remove-Item -LiteralPath $path -Force
    $removed += 1
  }
}

$programs = [Environment]::GetFolderPath('Programs')
if ($programs) {
  $menuDir = Join-Path $programs $AppName
  $path = Join-Path $menuDir "$AppName.lnk"
  if (Test-Path -LiteralPath $path) {
    Remove-Item -LiteralPath $path -Force
    $removed += 1
  }
  if ((Test-Path -LiteralPath $menuDir) -and -not (Get-ChildItem -LiteralPath $menuDir -Force)) {
    Remove-Item -LiteralPath $menuDir -Force
  }
}

$installDir = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Exam Intelligence'
if (Test-Path -LiteralPath $installDir) {
  Remove-Item -LiteralPath $installDir -Recurse -Force
}

Write-Host ''
if ($removed -gt 0) {
  Write-Host "Removed $removed $AppName shortcut(s)." -ForegroundColor Green
} else {
  Write-Host 'No Exam Intelligence shortcuts were found.'
}
Write-Host 'Nothing else was changed.'
`);
}

function installCmd() {
  return crlf(`@echo off
setlocal
title Exam Intelligence - Install
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Install-Exam-Intelligence.ps1"
echo.
echo You can close this window.
pause
`);
}

function uninstallCmd() {
  return crlf(`@echo off
setlocal
title Exam Intelligence - Uninstall
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Uninstall-Exam-Intelligence.ps1"
echo.
echo You can close this window.
pause
`);
}

function readme(appUrl) {
  return crlf(`Exam Intelligence - Windows shortcut installer
==============================================

This ZIP creates a Desktop shortcut and a Start-menu entry for the Exam
Intelligence assessment platform. The shortcut opens the app in its own
Chrome or Microsoft Edge window, the same way the installable web app does.

How to install
--------------
1. Extract this ZIP to a folder.
2. Double-click "Install Exam Intelligence.cmd".
3. The app opens in a new window and the shortcuts are created.

The installer needs Google Chrome or Microsoft Edge. It uses whichever one
is already installed. If neither is installed:
  Chrome: https://www.google.com/chrome/
  Edge:   https://www.microsoft.com/edge

The shortcut opens:
  ${appUrl}

How to uninstall
----------------
Double-click "Uninstall Exam Intelligence.cmd". This removes the shortcuts
and the copied app icon. It does not delete any browser data, bookmarks or
assessment answers.

Notes
-----
- The shortcut always loads the current website, so updates arrive
  automatically.
- Your sign-in stays in the browser and is shared with the website.
- Windows may show a SmartScreen prompt because the helper is not signed.
  Choose "More info" then "Run anyway" if you trust this download.
`);
}

async function readIcon() {
  const candidates = [
    join(config.paths.mirror, "images", "app-icon.ico"),
    join(config.paths.root, "public", "images", "app-icon.ico"),
  ];
  for (const path of candidates) {
    try {
      const data = await readFile(path);
      if (data.length) return data;
    } catch {
      // Try the next location; the installer still works without an icon.
    }
  }
  return null;
}

/** Build (and cache) the generated Windows shortcut installer ZIP. */
export async function buildWindowsInstaller(origin) {
  const safeOrigin = normaliseOrigin(origin);
  const cached = cache.get(safeOrigin);
  if (cached) return cached;

  const appUrl = `${safeOrigin}/dashboard.html?source=pwa`;
  const icon = await readIcon();
  const files = [
    { name: "Install Exam Intelligence.cmd", data: installCmd() },
    { name: "Install-Exam-Intelligence.ps1", data: installScript(appUrl) },
    { name: "Uninstall Exam Intelligence.cmd", data: uninstallCmd() },
    { name: "Uninstall-Exam-Intelligence.ps1", data: uninstallScript() },
    { name: "README.txt", data: readme(appUrl) },
  ];
  if (icon) files.push({ name: "Exam Intelligence.ico", data: icon });

  const zip = createZip(files, { date: new Date("2026-12-04T00:00:00Z") });
  if (cache.size >= 8) cache.clear();
  cache.set(safeOrigin, zip);
  return zip;
}

export function windowsInstallerInfo() {
  return {
    fileName: WINDOWS_INSTALLER_FILE,
    version: WINDOWS_INSTALLER_VERSION,
    notes: WINDOWS_INSTALLER_NOTES,
  };
}
