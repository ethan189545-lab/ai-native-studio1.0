# 构建 Linux 网页版发布包（内置 Linux Node 运行时，无需用户安装 Node）
param(
  [string]$NodeVersion = 'v22.11.0'
)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$dist = Join-Path $root 'dist'
$cache = Join-Path $dist 'node-cache'
$stageRoot = Join-Path $dist 'web-linux'
$stage = Join-Path $stageRoot 'AI-Native-Studio-1.3.0-linux-web-x64'
$sevenZip = 'C:\Program Files\7-Zip\7z.exe'
New-Item -ItemType Directory -Force -Path $cache | Out-Null

$tarXz = Join-Path $cache "node-$NodeVersion-linux-x64.tar.xz"
if (-not (Test-Path $tarXz) -or (Get-Item $tarXz).Length -lt 10MB) {
  $url = "https://nodejs.org/dist/$NodeVersion/node-$NodeVersion-linux-x64.tar.xz"
  Write-Host "下载 Node 运行时: $url"
  & curl.exe -L --fail --retry 2 -o $tarXz $url
  if ($LASTEXITCODE -ne 0) { throw "Node 下载失败: $url" }
}
$extract = Join-Path $cache 'linux-extract'
if (Test-Path $extract) { Remove-Item $extract -Recurse -Force }
New-Item -ItemType Directory -Force -Path $extract | Out-Null
& $sevenZip x $tarXz "-o$extract" -y | Out-Null
$nodeDirName = "node-$NodeVersion-linux-x64"
$tarFile = Join-Path $extract "$nodeDirName.tar"
& $sevenZip x $tarFile "-o$extract" -y | Out-Null
$nodeBinary = Join-Path $extract "$nodeDirName\bin\node"
if (-not (Test-Path $nodeBinary)) { throw "未找到 Linux node 二进制: $nodeBinary" }

if (Test-Path $stageRoot) { Remove-Item $stageRoot -Recurse -Force }
New-Item -ItemType Directory -Force -Path $stage | Out-Null

foreach ($item in @('server.mjs', 'package.json', 'start.sh', '.env.example', 'src', 'public', 'scripts', 'docs', 'README.md', 'LICENSE')) {
  $source = Join-Path $root $item
  if (Test-Path $source) { Copy-Item $source -Destination $stage -Recurse -Force }
}
New-Item -ItemType Directory -Force -Path (Join-Path $stage 'runtime') | Out-Null
Copy-Item $nodeBinary (Join-Path $stage 'runtime\node') -Force
Copy-Item (Join-Path $PSScriptRoot 'install-web-linux.sh') (Join-Path $stage 'install-web.sh') -Force

# 用 tar 打包（保留结构）；在没有 bash 的环境下用 7z 生成 tar.gz 不可行，因此调用 Git Bash
$bash = 'C:\Program Files\Git\bin\bash.exe'
if (-not (Test-Path $bash)) { throw '需要 Git Bash 来生成 tar.gz' }
$stagePosix = '/' + $stage.Replace('\', '/').Replace('C:', 'c')
$distPosix = '/' + $dist.Replace('\', '/').Replace('C:', 'c')
& $bash -lc "cd '$distPosix' && tar -czf 'AI-Native-Studio-1.3.0-linux-web-x64.tar.gz' 'web-linux/AI-Native-Studio-1.3.0-linux-web-x64' && ls -lh 'AI-Native-Studio-1.3.0-linux-web-x64.tar.gz'"
if ($LASTEXITCODE -ne 0) { throw 'tar 打包失败' }
Write-Host "DONE: $dist\AI-Native-Studio-1.3.0-linux-web-x64.tar.gz" -ForegroundColor Green
