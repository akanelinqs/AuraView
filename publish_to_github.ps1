# AuraView - publish this folder to GitHub.
# Run from the project root. Requires Git and GitHub CLI (gh), and `gh auth login` done once.
param(
    [string]$RepoName = "AuraView",
    [ValidateSet("public","private")]
    [string]$Visibility = "private"
)

$ErrorActionPreference = "Stop"

# 1. Secret scan: abort if anything that looks like a key is found.
$patterns = 'AIza[0-9A-Za-z_-]{20,}|sk-[A-Za-z0-9_-]{20,}|hf_[A-Za-z0-9]{20,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}'
$files = Get-ChildItem -Recurse -File |
    Where-Object { $_.FullName -notmatch '\\node_modules\\|\\target\\|\\.git\\' -and $_.Extension -notin @('.zip','.exe','.dll','.onnx','.png','.jpg','.jpeg','.webp','.ico') }
$hits = $files | Select-String -Pattern $patterns -ErrorAction SilentlyContinue
if ($hits) {
    Write-Host "Possible secret found. Aborting. Remove it first:" -ForegroundColor Red
    $hits | ForEach-Object { Write-Host ("  " + $_.Path + ":" + $_.LineNumber) }
    exit 1
}
if (Test-Path ".env") {
    Write-Host "A .env file exists. Aborting (it must never be uploaded)." -ForegroundColor Red
    exit 1
}
Write-Host "Secret scan passed." -ForegroundColor Green

# 2. Initialise git and stage files.
if (-not (Test-Path ".git")) {
    git init -b main | Out-Null
}
git add .
$staged = @(git diff --cached --name-only)
Write-Host ("Files to commit: " + $staged.Count)

$forbidden = $staged | Where-Object { $_ -match 'DirectML\.dll$|\.env$|\.log$|\.part$|\.unverified$' }
if ($forbidden) {
    Write-Host "Forbidden files are staged. Aborting:" -ForegroundColor Red
    $forbidden | ForEach-Object { Write-Host ("  " + $_) }
    git reset | Out-Null
    exit 1
}

git commit -m "Initial commit" | Out-Null

# 3. Create the GitHub repository and push.
gh repo create $RepoName --$Visibility --source . --remote origin --push
Write-Host "Done." -ForegroundColor Green
