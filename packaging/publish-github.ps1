# Publish this repository to GitHub + create a Release with the Windows installer.
# Usage:
#   powershell -NoProfile -ExecutionPolicy Bypass -File packaging\publish-github.ps1 `
#     -Username <your-github-username> -Token <personal-access-token> [-RepoName ai-native-studio]
# Requires: PAT (classic) with "repo" scope, git, and dist\AI-Native-Studio-1.0.0-win-x64.zip
param(
  [Parameter(Mandatory = $true)][string]$Username,
  [Parameter(Mandatory = $true)][string]$Token,
  [string]$RepoName = 'ai-native-studio',
  [string]$Version = '1.0.0',
  [string]$Branch = 'main'
)

$ErrorActionPreference = 'Continue'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$zip = Join-Path $root "dist\AI-Native-Studio-$Version-win-x64.zip"
if (-not (Test-Path $zip)) { throw "Installer not found: $zip (run packaging\build-portable.ps1 first)" }

$api = 'https://api.github.com'
$headers = @{
  Authorization = "token $Token"
  Accept = 'application/vnd.github+json'
  'User-Agent' = 'AI-Native-Studio-Publisher'
}

# JSON must be sent as UTF-8 bytes, otherwise Chinese text breaks JSON parsing on Windows PowerShell 5.1
function Invoke-GitHubJson {
  param([string]$Method, [string]$Uri, $BodyObject)
  $json = if ($BodyObject -is [string]) { $BodyObject } else { $BodyObject | ConvertTo-Json -Depth 8 }
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
  return Invoke-RestMethod -Method $Method -Uri $Uri -Headers $headers -Body $bytes -ContentType 'application/json; charset=utf-8'
}

Write-Host "[1/5] Create repository $Username/$RepoName (public)"
$repoBody = @{
  name = $RepoName
  description = 'AI Native Studio - local-first, zero-dependency, multi-model AI Native company cockpit'
  private = $false
  has_issues = $true
  has_projects = $false
  has_wiki = $false
  auto_init = $false
}
try {
  Invoke-GitHubJson -Method Post -Uri "$api/user/repos" -BodyObject $repoBody | Out-Null
  Write-Host '  repository created'
} catch {
  $msg = $_.Exception.Message
  if ($msg -match '422') { Write-Host '  repository already exists, continue' -ForegroundColor Yellow }
  else { throw }
}

Write-Host "[2/5] Push branch $Branch"
Push-Location $root
try {
  $b64 = [Convert]::ToBase64String([Text.Encoding]::ASCII.GetBytes("x-access-token:$Token"))
  $remotes = @(git remote 2>$null)
  if ($remotes -contains 'origin') { git remote remove origin 2>$null | Out-Null }
  git remote add origin "https://github.com/$Username/$RepoName.git" 2>$null | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "git remote add failed ($LASTEXITCODE)" }
  git -c "http.extraheader=AUTHORIZATION: Basic $b64" push -u origin "master:$Branch"
  if ($LASTEXITCODE -ne 0) { throw "git push failed ($LASTEXITCODE)" }
} finally {
  Pop-Location
}

Write-Host '[3/5] Set repository topics'
$topics = @{ names = @('ai-native', 'ai-agent', 'multi-agent', 'llm', 'openai', 'rag', 'nodejs', 'zero-dependency', 'local-first') }
try {
  Invoke-GitHubJson -Method Put -Uri "$api/repos/$Username/$RepoName/topics" -BodyObject $topics | Out-Null
} catch { Write-Host "  topics skipped: $($_.Exception.Message)" -ForegroundColor Yellow }

Write-Host "[4/5] Create release v$Version"
$notesFile = Join-Path $root ".github\RELEASE_NOTES_v$Version.md"
$notes = if (Test-Path $notesFile) { Get-Content $notesFile -Raw -Encoding UTF8 } else { "AI Native Studio v$Version" }
$releaseBody = @{
  tag_name = "v$Version"
  name = "AI Native Studio v$Version"
  body = $notes
  draft = $false
  prerelease = $false
}
$release = $null
try {
  $release = Invoke-GitHubJson -Method Post -Uri "$api/repos/$Username/$RepoName/releases" -BodyObject $releaseBody
} catch {
  if ($_.Exception.Message -match '422') {
    Write-Host '  release already exists, fetching' -ForegroundColor Yellow
    $release = Invoke-GitHubJson -Method Get -Uri "$api/repos/$Username/$RepoName/releases/tags/v$Version"
  } else { throw }
}
if (-not $release) { throw 'release creation failed' }
Write-Host "  release: $($release.html_url)"

Write-Host '[5/5] Upload installer asset'
$assetName = "AI-Native-Studio-$Version-win-x64.zip"
$uploadHeaders = @{
  Authorization = "token $Token"
  Accept = 'application/vnd.github+json'
  'User-Agent' = 'AI-Native-Studio-Publisher'
  'Content-Type' = 'application/zip'
}
$bytes = [System.IO.File]::ReadAllBytes($zip)
$asset = Invoke-RestMethod -Method Post -Uri "https://uploads.github.com/repos/$Username/$RepoName/releases/$($release.id)/assets?name=$assetName" -Headers $uploadHeaders -Body $bytes -ContentType 'application/zip' -TimeoutSec 300
Write-Host "  asset: $($asset.browser_download_url)"

Write-Host ''
Write-Host '==============================================' -ForegroundColor Green
Write-Host "Repository: https://github.com/$Username/$RepoName" -ForegroundColor Green
Write-Host "Release:    $($release.html_url)" -ForegroundColor Green
Write-Host "Installer:  $($asset.browser_download_url)" -ForegroundColor Green
Write-Host '==============================================' -ForegroundColor Green
