# Sobe o CuidaiMed sem Docker (PostgreSQL portátil em .local, backend no venv, frontend com Node).
# Uso:  powershell -ExecutionPolicy Bypass -File .\run-local.ps1          (sobe tudo)
#       powershell -ExecutionPolicy Bypass -File .\run-local.ps1 -Stop    (para tudo)
# O banco local escuta só em localhost:5438 e não exige senha (somente desenvolvimento).
param([switch]$Stop)
$ErrorActionPreference = "Stop"
$root = $PSScriptRoot
$pgBin = Join-Path $root ".local\pgsql\bin"
$pgData = Join-Path $root ".local\pgdata"
$logs = Join-Path $root ".local\logs"
New-Item -ItemType Directory -Force $logs | Out-Null

function Stop-Port([int]$port) {
  Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue |
    ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }
}

Stop-Port 8007
Stop-Port 3008
if ($Stop) {
  & "$pgBin\pg_ctl.exe" -D $pgData stop -m fast
  return
}

# 1) Banco
& "$pgBin\pg_ctl.exe" -D $pgData status *> $null
if ($LASTEXITCODE -ne 0) {
  & "$pgBin\pg_ctl.exe" -D $pgData -l "$logs\postgres.log" -o "-p 5438 -c listen_addresses=localhost" -w start
}

# 2) Variáveis do .env para os processos filhos
Get-Content (Join-Path $root ".env") | Where-Object { $_ -match '^\s*([A-Z_]+)=(.*)$' } |
  ForEach-Object { [Environment]::SetEnvironmentVariable($Matches[1], $Matches[2].Trim(), "Process") }
$env:DATABASE_URL = "postgresql://cuidaimed@localhost:5438/cuidaimed"
$env:TEST_DATABASE_URL = "postgresql://cuidaimed@localhost:5438/cuidaimed_test"
$env:BACKEND_INTERNAL_URL = "http://localhost:8007"
# O gerador do Prisma (Python) grava o schema com a codificação padrão do Windows; força UTF-8.
$env:PYTHONUTF8 = "1"

# 3) Backend: migrações, dados demo e API
$backend = Join-Path $root "backend"
$venv = Join-Path $backend ".venv\Scripts"
$env:PATH = "$venv;$env:PATH"
Push-Location $backend
try {
  & "$venv\prisma.exe" generate --schema prisma/schema.prisma | Out-Null
  & "$venv\prisma.exe" migrate deploy --schema prisma/schema.prisma
  if ($env:SEED_DEMO -eq "true") { & "$venv\python.exe" -m app.seed_demo }
} finally { Pop-Location }
Start-Process -FilePath "$venv\python.exe" -WorkingDirectory $backend -WindowStyle Hidden `
  -ArgumentList "-m uvicorn app.main:app --host 127.0.0.1 --port 8007" `
  -RedirectStandardOutput "$logs\backend.log" -RedirectStandardError "$logs\backend.err.log"

# 4) Frontend (modo desenvolvimento, porta 3008)
$frontend = Join-Path $root "frontend"
Start-Process -FilePath "cmd.exe" -WorkingDirectory $frontend -WindowStyle Hidden `
  -ArgumentList "/c npm run dev" `
  -RedirectStandardOutput "$logs\frontend.log" -RedirectStandardError "$logs\frontend.err.log"

Write-Host "Backend:  http://localhost:8007/api/docs"
Write-Host "Frontend: http://localhost:3008  (logs em .local\logs)"
