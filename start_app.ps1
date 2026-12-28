$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$BackendDir = Join-Path $Root "backend"
$FrontendDir = Join-Path $Root "frontend"
$DistIndex = Join-Path $FrontendDir "dist\index.html"

Write-Host "[1/3] 检查前端静态构建产物..." -ForegroundColor Cyan
if (-not (Test-Path $DistIndex)) {
    Write-Host "未检测到 frontend/dist，正在自动构建前端..." -ForegroundColor Yellow
    Push-Location $FrontendDir
    npm install
    npm run build
    Pop-Location
}

Write-Host "[2/3] 检查 Python 运行环境与依赖..." -ForegroundColor Cyan
python -c "import fastapi, uvicorn, openpyxl, numpy, scipy" 2>$null
if ($LASTEXITCODE -ne 0) {
    Write-Host "正在安装后端依赖（requirements.txt）..." -ForegroundColor Yellow
    python -m pip install -r (Join-Path $BackendDir "requirements.txt")
}

Write-Host "[3/3] 启动本地求解服务 http://127.0.0.1:8080 ..." -ForegroundColor Green
Start-Job -ScriptBlock {
    Start-Sleep -Seconds 2
    Start-Process "http://127.0.0.1:8080"
} | Out-Null

Push-Location $BackendDir
python -X utf8 -m uvicorn app:app --host 127.0.0.1 --port 8080
Pop-Location
