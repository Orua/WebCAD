param([Parameter(Mandatory=$true)][string]$OutputRoot,[string]$ReleaseId=('iis-dll-'+(Get-Date -Format 'yyyyMMdd-HHmmss')),[Parameter(Mandatory=$true)][string]$BuildRoot,[Parameter(Mandatory=$true)][string]$FrontendRoot,[Parameter(Mandatory=$true)][string]$NativeWorker,[Parameter(Mandatory=$true)][string]$NativeAcceptance,[string]$LogoWorkerRoot,[switch]$ParentApplication,[switch]$VersionedNative)
$ErrorActionPreference='Stop'
if([IO.Path]::GetFullPath($OutputRoot) -notmatch '^G:[\\/]' -or $ReleaseId -notmatch '^[A-Za-z0-9_-]{1,80}$'){throw 'Use G: output and a valid release name'}
$root=Join-Path $OutputRoot $ReleaseId
if(Test-Path -LiteralPath $root){throw 'Choose a fresh immutable package name'}
if(!$LogoWorkerRoot){$LogoWorkerRoot=if($ParentApplication){Join-Path $BuildRoot 'worker/bin/LogoVector.Worker/Release/net48'}else{Join-Path $BuildRoot 'bin/LogoVector.Worker/Release/net48'}}
$proofHash=(Get-FileHash -LiteralPath $NativeAcceptance -Algorithm SHA256).Hash.ToLowerInvariant()
$proof=Get-Content -LiteralPath $NativeAcceptance -Encoding UTF8 -Raw|ConvertFrom-Json
$nativeHash=(Get-FileHash -LiteralPath $NativeWorker -Algorithm SHA256).Hash.ToLowerInvariant()
if($proof.status -ne 'passed' -or $proof.producerKernelBuildId -ne ('native-occt@7.8.1:sha256:'+$nativeHash)){throw 'Native binary lacks matching accepted evidence'}
$gatewayRoot=Join-Path $BuildRoot 'bin/WebCADServices.Gateway/Release/net48'
function Assert-ParentManagedAssembly([string]$Path){
 # ERP parent applications may run in either bitness. Reject x64-only and
 # x86-required managed DLLs before creating any package files.
 $bytes=[IO.File]::ReadAllBytes($Path)
 try{
  $pe=[BitConverter]::ToInt32($bytes,60)
  if([BitConverter]::ToUInt32($bytes,$pe) -ne 0x4550 -or [BitConverter]::ToUInt16($bytes,$pe+4) -ne 0x14c){throw 'machine'}
  $optional=$pe+24
  if([BitConverter]::ToUInt16($bytes,$optional) -ne 0x10b){throw 'PE32'}
  $cliRva=[BitConverter]::ToUInt32($bytes,$optional+96+14*8)
  $section=$optional+[BitConverter]::ToUInt16($bytes,$pe+20)
  $flags=$null
  for($i=0;$i -lt [BitConverter]::ToUInt16($bytes,$pe+6);$i++){
   $s=$section+40*$i;$rva=[BitConverter]::ToUInt32($bytes,$s+12)
   $size=[Math]::Max([BitConverter]::ToUInt32($bytes,$s+8),[BitConverter]::ToUInt32($bytes,$s+16))
   if($cliRva -ge $rva -and $cliRva -lt $rva+$size){
    $raw=[BitConverter]::ToUInt32($bytes,$s+20)+$cliRva-$rva
    $flags=[BitConverter]::ToUInt32($bytes,$raw+16);break
   }
  }
  if($null -eq $flags -or ($flags -band 1) -eq 0 -or ($flags -band 0x12) -ne 0){throw 'CLR flags'}
 }catch{throw "Parent application requires an AnyCPU managed DLL: $Path. Rebuild with -p:PlatformTarget=AnyCPU; keep native workers in their separate runtime folder."}
}
if($ParentApplication){
 foreach($required in @('WebCADServices.Contracts.dll','WebCADServices.Gateway.dll','WebCADServices.Logo.dll','WebCADServices.Runtime.dll','LogoVector.Contracts.dll','LogoVector.Geometry.dll','Newtonsoft.Json.dll','System.Data.SQLite.dll','x64/SQLite.Interop.dll','x86/SQLite.Interop.dll')){
  if(!(Test-Path -LiteralPath (Join-Path $gatewayRoot $required) -PathType Leaf)){throw "Parent application dependency is missing: $required"}
 }
 foreach($managed in Get-ChildItem -LiteralPath $gatewayRoot -File -Filter '*.dll'){
  Assert-ParentManagedAssembly $managed.FullName
 }
}
function Copy-Programs([string]$Source,[string]$Target){
 if(!(Test-Path -LiteralPath $Source -PathType Container)){throw 'Required program folder is missing'}
 foreach($file in Get-ChildItem -LiteralPath $Source -Recurse -File){if($file.Extension -eq '.pdb'){continue};$relative=$file.FullName.Substring([IO.Path]::GetFullPath($Source).TrimEnd('\','/').Length+1);$destination=Join-Path $Target $relative;New-Item -ItemType Directory -Path (Split-Path $destination) -Force|Out-Null;Copy-Item -LiteralPath $file.FullName -Destination $destination}
}
Copy-Programs $FrontendRoot "$root/frontend"
if($ParentApplication){
 New-Item -ItemType Directory -Path "$root/bin" -Force|Out-Null
 $dependencies=@(foreach($file in Get-ChildItem -LiteralPath $gatewayRoot -File -Recurse){
  if($file.Extension -eq '.pdb'){continue}
  $relative=$file.FullName.Substring([IO.Path]::GetFullPath($gatewayRoot).TrimEnd('\','/').Length+1).Replace('\','/')
  $owned=$relative -match '^WebCADServices\.[A-Za-z]+\.dll$'
  $packagePath=if($owned){"bin/$relative"}else{"parent-dependencies/bin/$relative"}
  $destination=Join-Path $root $packagePath
  New-Item -ItemType Directory -Path (Split-Path $destination) -Force|Out-Null
  Copy-Item -LiteralPath $file.FullName -Destination $destination
  $assembly=$null
  try{$assembly=[Reflection.AssemblyName]::GetAssemblyName($file.FullName).FullName}catch [BadImageFormatException]{}
  @{packagePath=$packagePath;requiredDestination="bin/$relative";assemblyIdentity=$assembly;fileVersion=$file.VersionInfo.FileVersion;sha256=(Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant();placement=if($owned){'application-bin'}else{'review-before-bin'}}
 })
 @{format='webcad-parent-application-dependencies-v1';automaticSharedDependencyOverwrite=$false;framework='net48';managedArchitecture='AnyCPU';requiredFiles=$dependencies}|ConvertTo-Json -Depth 6|Set-Content "$root/parent-application-dependencies.json" -Encoding UTF8
 Copy-Item -LiteralPath "$PSScriptRoot/../services/WebCADServices/deploy/PARENT-APPLICATION-INSTALL.md" -Destination "$root/PARENT-APPLICATION-INSTALL.md"
}else{Copy-Programs $gatewayRoot "$root/cadservices/bin"}
Copy-Programs $LogoWorkerRoot "$root/cadservices/runtime/logo"
# For upgrades, stage the program and its evidence outside the live site.
# The two appSettings paths must be changed together after verification.
$nativeRoot=if($VersionedNative){"native-releases/$ReleaseId"}else{'cadservices/runtime'}
$program=Split-Path $NativeWorker -Leaf
$nativeExe="$nativeRoot/occt/$program"
$nativeProof="$nativeRoot/kernel-pair.json"
Copy-Programs (Split-Path ([IO.Path]::GetFullPath($NativeWorker))) "$root/$nativeRoot/occt"
Copy-Item -LiteralPath $NativeAcceptance -Destination "$root/$nativeProof"
if((Get-FileHash -LiteralPath "$root/$nativeExe").Hash -ne $nativeHash -or
   (Get-FileHash -LiteralPath "$root/$nativeProof").Hash -ne $proofHash){
 throw 'Native files changed during packaging. Discard this package.'
}
Copy-Item -LiteralPath "$PSScriptRoot/../services/WebCADServices/deploy/api.ashx" -Destination "$root/cadservices/api.ashx"
New-Item -ItemType Directory -Path "$root/host/AI/WebCAD" -Force|Out-Null
Copy-Item -LiteralPath "$PSScriptRoot/../services/WebCADServices/deploy/workspace-compute.ashx" -Destination "$root/host/AI/WebCAD/WebCADCompute.ashx"
if(!$ParentApplication){Copy-Item -LiteralPath "$PSScriptRoot/../services/WebCADServices/deploy/web.config" -Destination "$root/cadservices/web.config"}
$runtimeDll=if($ParentApplication){"$root/bin/WebCADServices.Runtime.dll"}else{"$root/cadservices/bin/WebCADServices.Runtime.dll"}
if((Get-Content "$root/cadservices/api.ashx" -Encoding UTF8 -Raw) -notmatch 'Gateway.IisHandler' -or !(Test-Path $runtimeDll)){throw 'ASHX/DLL entry is missing'}
$index=Get-Content "$FrontendRoot/automation/index.json" -Encoding UTF8 -Raw|ConvertFrom-Json
$release=@{format='webcad-ashx-dll-v1';releaseId=$ReleaseId;frontendBuildId=$index.metadata.buildId;pageApiVersion=$index.metadata.pageApiVersion;transport='iis-ashx-dll-v1';hostServiceRequired=$false;parentApplication=[bool]$ParentApplication;sharedDependencyReviewRequired=[bool]$ParentApplication;nativeBinarySha256=$nativeHash;dataIncluded=$false;credentialsIncluded=$false}
if($VersionedNative){
 $release.nativeSlot=@{worker=$nativeExe;acceptance=$nativeProof;acceptanceSha256=$proofHash}
}
$release|ConvertTo-Json -Depth 4|Set-Content "$root/release-manifest.json" -Encoding UTF8
$entries=@(Get-ChildItem -LiteralPath $root -Recurse -File|ForEach-Object {@{path=$_.FullName.Substring($root.Length+1).Replace('\','/');bytes=$_.Length;sha256=(Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant()}})
@{format='webcad-package-hashes-v1';releaseId=$ReleaseId;files=$entries}|ConvertTo-Json -Depth 5|Set-Content "$root/package-hashes.json" -Encoding UTF8
Write-Output "ASHX + DLL package: $root; no Host service executable or installation is included"
