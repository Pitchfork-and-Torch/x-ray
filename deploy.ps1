# Deploy X-Ray to Cloudflare Pages (x-ray.jonbailey.xyz)
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Public = Join-Path $Root "public"
$Dist = Join-Path $Root "dist"
$Project = "x-ray-jonbailey"

if (-not (Test-Path (Join-Path $Public "index.html"))) {
  Write-Error "Missing public/index.html"
}

Write-Host "[DEPLOY] X-Ray Pages project=$Project" -ForegroundColor Cyan
Push-Location $Root
try {
  # Build first: each release's code goes in a folder of its own, so no cache can mix releases.
  node (Join-Path $Root "scripts\build.mjs")
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

  # Run from the repository root so the /api/x/ endpoints in functions/ ship with the site.
  # Production branch is main. A feature-branch checkout otherwise lands on a preview alias.
  npx --yes wrangler pages deploy $Dist --project-name=$Project --branch main --commit-dirty=true
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
} finally {
  Pop-Location
}

Write-Host ""
Write-Host "Site:    https://x-ray.jonbailey.xyz/"
Write-Host "Preview: https://$Project.pages.dev/"
Write-Host "Signal:  https://xray-signal.jonbailey.xyz/"
Write-Host "Source:  $Root"
