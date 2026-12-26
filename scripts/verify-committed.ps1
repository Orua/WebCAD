#requires -Version 7.0
<#
.SYNOPSIS
Build and test a fresh local clone of the committed branch with the installed
dependencies. The new directory is retained as a verification receipt.
#>
[CmdletBinding()]
param([Parameter(Mandatory=$true)][string]$OutputRoot)
$ErrorActionPreference='Stop'
$repo=Split-Path $PSScriptRoot
$out=[IO.Path]::GetFullPath($OutputRoot)
if(Test-Path -LiteralPath $out){throw 'Choose a new verification directory'}
if($out.StartsWith($repo+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)){
  throw 'Keep the isolated build outside the source checkout'
}
function Invoke-Checked([string]$Program,[string[]]$Arguments){
  & $Program @Arguments
  if($LASTEXITCODE){throw "$Program failed ($LASTEXITCODE)"}
}
$oldDist=$env:WEBCAD_DIST_DIR
$oldStage=$env:WEBCAD_BUILD_STAGING_DIR
Push-Location $repo
try {
  Invoke-Checked node @('scripts/accepted-capabilities.mjs','--committed')
  $head=(git rev-parse HEAD).Trim()
  $branch=(git branch --show-current).Trim()
  if(!$branch){throw 'Run from the branch to verify'}
  # The provenance gate rejects a local filesystem path in the source
  # manifest. Verify the caller's upstream without copying credentials.
  $origin=(git remote get-url origin).Trim() -replace '^(https://)[^/@]+@','$1'
  if($origin -cnotmatch '^(git@github\.com:|https://github\.com/)Orua/WebCAD(\.git)?$'){
    throw 'Verify the canonical source repository before building'
  }
  New-Item -ItemType Directory -Path $out | Out-Null
  $source=Join-Path $out 'checkout'
  Invoke-Checked git @('clone','--quiet','--shared','--no-tags','--single-branch','-c','core.autocrlf=false','--branch',$branch,$repo,$source)
  Set-Location -LiteralPath $source
  if((git rev-parse HEAD).Trim() -ne $head -or (git status --porcelain)){throw 'Unexpected clone revision or content'}
  Invoke-Checked git @('remote','set-url','--push','origin','disabled://local-verification')
  Invoke-Checked git @('remote','set-url','origin',$origin)
  # Only dependencies are shared. No source, fixture or generated discovery
  # file is copied from the calling checkout.
  foreach($path in @('node_modules','vendor/replicad-opencascadejs/dist')){
    $target=Join-Path $repo $path
    if(!(Test-Path -LiteralPath $target -PathType Container)){throw "Install dependency first: $path"}
    New-Item -ItemType Junction -Path (Join-Path $source $path) -Target $target | Out-Null
  }
  $env:WEBCAD_DIST_DIR=Join-Path $out 'dist'
  $env:WEBCAD_BUILD_STAGING_DIR=Join-Path $out 'staging'
  Invoke-Checked npm.cmd @('run','build')
  Invoke-Checked node @('scripts/check-contracts.mjs')
  Invoke-Checked npm.cmd @('run','test:accepted')
  Invoke-Checked node @('scripts/accepted-capabilities.mjs','--committed')
  $manifest=Get-Content -Raw "$out/dist/automation/manifest.json"|ConvertFrom-Json
  if(!$manifest.buildId.StartsWith($head+'-') -or $manifest.buildId.EndsWith('-working')){throw 'Uncommitted build identity'}
  @{commit=$head;buildId=$manifest.buildId;catalogHash=$manifest.catalogHash;docsHash=$manifest.docsHash;
    installedDependencies=$true;verified=$true} | ConvertTo-Json | Set-Content -Encoding utf8 "$out/verified.json"
} finally {
  $env:WEBCAD_DIST_DIR=$oldDist
  $env:WEBCAD_BUILD_STAGING_DIR=$oldStage
  Pop-Location
}
