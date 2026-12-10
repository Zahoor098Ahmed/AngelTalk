# Runs on the laptop: sends the backend to the VPS and starts the setup there.
#   powershell -ExecutionPolicy Bypass -File deploy\upload.ps1 <VPS IP>
param([Parameter(Mandatory = $true)][string]$Server, [string]$User = "root")
$ErrorActionPreference = "Stop"
$repo = Split-Path -Parent $PSScriptRoot
$pack = Join-Path $env:TEMP "angeltalk-backend.tgz"

# only what the server needs; never the laptop's .env
& (Join-Path $env:SystemRoot "System32/tar.exe") -czf $pack -C $repo --exclude=node_modules --exclude=dist --exclude=.data --exclude=.cache --exclude=.env --exclude=tests `
  angel-talk-backend -C (Join-Path $repo "deploy") docker-compose.yml Caddyfile setup.sh
if ($LASTEXITCODE -ne 0) { throw "Could not pack the backend." }

Write-Host "Sending to $Server (type the VPS password when asked, twice)..."
scp $pack "${User}@${Server}:/root/angeltalk-backend.tgz"
if ($LASTEXITCODE -ne 0) { throw "Upload failed. Check the IP and the password." }
ssh -t "${User}@${Server}" "mkdir -p /opt/angeltalk && cd /opt/angeltalk && rm -rf angel-talk-backend && tar -xzf /root/angeltalk-backend.tgz && rm /root/angeltalk-backend.tgz && bash setup.sh"
