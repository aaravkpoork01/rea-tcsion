// Built-in Windows shortcut installers for the candidate and admin web apps.
//
// Chrome and Edge can install each PWA directly through `beforeinstallprompt`.
// Firefox and other desktop browsers cannot. For those users the download hub
// offers this small ZIP: it creates a Desktop and Start-menu shortcut that
// launches the app URL in Chrome/Edge's `--app` window, with the app icon.
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { config } from "../../config/index.mjs";
import { createZip } from "../core/zip.mjs";

export const WINDOWS_INSTALLER_FILE = "Exam-Intelligence-Windows.zip";
export const WINDOWS_INSTALLER_VERSION = "1.0";
export const WINDOWS_INSTALLER_NOTES =
  "Creates a Desktop and Start-menu shortcut that opens the app in its own window. Requires Google Chrome or Microsoft Edge.";
export const CANDIDATE_WEB_APP_FILE = "Exam-Intelligence-Candidate-Web-App.zip";
export const ADMIN_WEB_APP_FILE = "Exam-Intelligence-Admin-Web-App.zip";

const FALLBACK_ORIGIN = "https://examintelligence.vercel.app";
const cache = new Map();

const CANDIDATE_APP = Object.freeze({
  key: "candidate",
  appName: "Exam Intelligence",
  slug: "Exam-Intelligence",
  appPath: "/dashboard.html?source=pwa",
  description: "Exam Intelligence Assessment Platform",
  accountNote: "The app uses the same candidate account and session as the website.",
});

const ADMIN_APP = Object.freeze({
  key: "admin",
  appName: "Exam Intelligence Admin",
  slug: "Exam-Intelligence-Admin",
  appPath: "/admin/",
  description: "Exam Intelligence Admin Console",
  accountNote: "Sign in with an administrator account. Candidates cannot open the admin console.",
});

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

function installScript(app, appUrl) {
  return crlf(`$ErrorActionPreference = 'Stop'
$AppName = '${psQuote(app.appName)}'
$AppUrl = '${psQuote(appUrl)}'
$IconPath = Join-Path $PSScriptRoot '${psQuote(app.appName)}.ico'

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

$installDir = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) $AppName
New-Item -ItemType Directory -Force -Path $installDir | Out-Null
$installedIcon = Join-Path $installDir (Split-Path -Leaf $IconPath)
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
  $shortcut.Description = '${psQuote(app.description)}'
  $shortcut.Save()
}

Write-Host ''
Write-Host "Installed $AppName." -ForegroundColor Green
Write-Host 'Shortcuts were added to the Desktop and the Start menu.'
Write-Host ''
Start-Process -FilePath $browser -ArgumentList ('--app="' + $AppUrl + '"')
`);
}

function uninstallScript(app) {
  return crlf(`$ErrorActionPreference = 'Stop'
$AppName = '${psQuote(app.appName)}'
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

$installDir = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) $AppName
if (Test-Path -LiteralPath $installDir) {
  Remove-Item -LiteralPath $installDir -Recurse -Force
}

Write-Host ''
if ($removed -gt 0) {
  Write-Host "Removed $removed $AppName shortcut(s)." -ForegroundColor Green
} else {
  Write-Host "No $AppName shortcuts were found."
}
Write-Host 'Nothing else was changed.'
`);
}

function installCmd(app) {
  return crlf(`@echo off
setlocal
title ${app.appName} - Install
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Install-${app.slug}.ps1"
echo.
echo You can close this window.
pause
`);
}

function uninstallCmd(app) {
  return crlf(`@echo off
setlocal
title ${app.appName} - Uninstall
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Uninstall-${app.slug}.ps1"
echo.
echo You can close this window.
pause
`);
}

function readme(app, appUrl) {
  return crlf(`${app.appName} - Windows shortcut installer
${"=".repeat(`${app.appName} - Windows shortcut installer`.length)}

This ZIP creates a Desktop shortcut and a Start-menu entry for
${app.appName}. The shortcut opens the app in its own
Chrome or Microsoft Edge window, the same way the installable web app does.

How to install
--------------
1. Extract this ZIP to a folder.
2. Double-click "Install ${app.appName}.cmd".
3. The app opens in a new window and the shortcuts are created.

The installer needs Google Chrome or Microsoft Edge. It uses whichever one
is already installed. If neither is installed:
  Chrome: https://www.google.com/chrome/
  Edge:   https://www.microsoft.com/edge

The shortcut opens:
  ${appUrl}

${app.accountNote}

How to uninstall
----------------
Double-click "Uninstall ${app.appName}.cmd". This removes the
shortcuts and the copied app icon. It does not delete any browser data,
bookmarks or assessment answers.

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

async function buildShortcutInstaller(origin, app) {
  const safeOrigin = normaliseOrigin(origin);
  const appUrl = `${safeOrigin}${app.appPath}`;
  const cacheKey = `${app.key}|${safeOrigin}`;
  const cached = cache.get(cacheKey);
  if (cached) return cached;

  const icon = await readIcon();
  const files = [
    { name: `Install ${app.appName}.cmd`, data: installCmd(app) },
    { name: `Install-${app.slug}.ps1`, data: installScript(app, appUrl) },
    { name: `Uninstall ${app.appName}.cmd`, data: uninstallCmd(app) },
    { name: `Uninstall-${app.slug}.ps1`, data: uninstallScript(app) },
    { name: "README.txt", data: readme(app, appUrl) },
  ];
  if (icon) files.push({ name: `${app.appName}.ico`, data: icon });

  const zip = createZip(files, { date: new Date("2026-12-04T00:00:00Z") });
  if (cache.size >= 8) cache.clear();
  cache.set(cacheKey, zip);
  return zip;
}

/** Build (and cache) the generated candidate Windows shortcut installer ZIP. */
export async function buildWindowsInstaller(origin) {
  return buildShortcutInstaller(origin, CANDIDATE_APP);
}

/** Build (and cache) the generated administrator Windows shortcut installer ZIP. */
export async function buildAdminInstaller(origin) {
  return buildShortcutInstaller(origin, ADMIN_APP);
}

export function windowsInstallerInfo() {
  return {
    fileName: WINDOWS_INSTALLER_FILE,
    version: WINDOWS_INSTALLER_VERSION,
    notes: WINDOWS_INSTALLER_NOTES,
  };
}

export function candidateWebAppInfo() {
  return {
    fileName: CANDIDATE_WEB_APP_FILE,
    version: WINDOWS_INSTALLER_VERSION,
    notes: WINDOWS_INSTALLER_NOTES,
  };
}

export function adminWebAppInfo() {
  return {
    fileName: ADMIN_WEB_APP_FILE,
    version: WINDOWS_INSTALLER_VERSION,
    notes: "Creates a Desktop and Start-menu shortcut that opens the admin console in its own window. Only administrators can download this package.",
  };
}
