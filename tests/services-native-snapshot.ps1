# Exercise the actual net48 runtime, always against disposable copies.
param([Parameter(Mandatory=$true)][string]$BuildRoot,
      [Parameter(Mandatory=$true)][string]$DataRoot,
      [Parameter(Mandatory=$true)][string]$NativeWorker,
      [Parameter(Mandatory=$true)][string]$NativeAcceptance)
$ErrorActionPreference='Stop'
$bin=Join-Path $BuildRoot 'bin/WebCADServices.Host/Release/net48'
foreach($name in 'Newtonsoft.Json','WebCADServices.Contracts','WebCADServices.Runtime'){
    [void][Reflection.Assembly]::LoadFrom((Join-Path $bin "$name.dll"))
}
$dir=Join-Path $DataRoot ('pair-'+[guid]::NewGuid().ToString('N').Substring(0,8))
[void][IO.Directory]::CreateDirectory($dir)
$worker=Join-Path $dir 'worker.exe'
$proof=Join-Path $dir 'proof.json'
Copy-Item -LiteralPath $NativeWorker -Destination $worker
Copy-Item -LiteralPath $NativeAcceptance -Destination $proof
$bytes=[IO.File]::ReadAllBytes($proof)
$initial=[IO.File]::GetLastWriteTimeUtc($proof)
$credential=[guid]::NewGuid().ToString('N')
$logo=Join-Path $BuildRoot 'bin/LogoVector.Worker/Release/net48/LogoVector.Worker.exe'
[WebCADServices.Runtime.NativeAdapter]::Configure($worker,$proof)
$service=[WebCADServices.Runtime.ServiceRuntime]::new($dir,$logo,$credential,$true,'iis-dll')
function Read-TestRoute([string]$Route,[int]$Status){
    $request=[WebCADServices.Contracts.WireRequest]::new()
    $request.Method='GET'
    $request.Credential=$credential
    $request.Route='/v1/'+$Route
    $response=$service.Handle($request)
    if($response.Status -ne $Status){throw "$Route expected $Status, got $($response.Status)"}
    $text=[Text.Encoding]::UTF8.GetString($response.Body)
    if($text.Contains('worker.exe') -or $text.Contains('proof.json') -or $text.Contains($credential)){throw 'Private data in response'}
    return $text|ConvertFrom-Json
}
function Assert-Unavailable([string]$Reason){
    foreach($route in 'health','capabilities'){
        $response=Read-TestRoute $route 503
        if($response.code -ne 'NATIVE_ACCEPTANCE_INVALID' -or $response.diagnosticsRef -ne $Reason -or
           $response.nativeStatus -ne $Reason -or $response.nativeAccepted -ne $false -or
           $response.status -ne 'degraded' -or $response.operations){throw "Unexpected rejection for $Reason"}
    }
}
function Read-Operations {
    $result=Read-TestRoute 'capabilities' 200
    $pair=@($result.geometryExchange.testedKernelPairs)
    if($pair.Count -ne 1 -or $result.geometryExchange.blockers.Count -ne 0){throw 'Inconsistent codec'}
    $rows=@($result.operations|Where-Object {$_.kernelBuildId -like 'native-occt@*'})
    if(!$rows.Count -or @($rows|Where-Object {$_.kernelBuildId -ne $pair[0].producerKernelBuildId}).Count){throw 'Mixed builds'}
    return $rows|ForEach-Object {$_.operation+'/'+$_.semanticVersion}
}
try {
    [WebCADServices.Runtime.NativeAdapter]::RequireAcceptedPair()
    $first=@(Read-Operations)
    $unauthorized=[WebCADServices.Contracts.WireRequest]::new()
    $unauthorized.Method='GET'
    $unauthorized.Route='/v1/capabilities'
    if($service.Handle($unauthorized).Status -ne 401){throw 'Discovery accepted an unauthenticated request'}
    # Count actual file I/O on this test process. The extra traffic includes
    # managed assemblies and the independent logo renderer, measured without
    # native support in a separate console instance below.
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class PairReadCount {
    [StructLayout(LayoutKind.Sequential)]
    struct IO { public ulong readOps, writeOps, otherOps, readBytes, writeBytes, otherBytes; }
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool GetProcessIoCounters(IntPtr process, out IO result);
    public static long ReadBytes() {
        IO io;
        if(!GetProcessIoCounters(new IntPtr(-1), out io)) throw new System.ComponentModel.Win32Exception();
        return (long)io.readBytes;
    }
}
'@
    $request=[WebCADServices.Contracts.WireRequest]::new()
    $request.Method='GET'
    $request.Credential=$credential
    $request.Route='/v1/capabilities'
    $console=[WebCADServices.Runtime.ServiceRuntime]::new((Join-Path $dir 'console'),$logo,$credential)
    try{
        [WebCADServices.Runtime.NativeAdapter]::Configure($worker,(Join-Path $dir 'absent.json'))
        $null=$console.Handle($request)
        $before=[PairReadCount]::ReadBytes()
        $noPair=$console.Handle($request)
        $noise=[PairReadCount]::ReadBytes()-$before
        if($noPair.Status -ne 200){throw 'Console must remain usable without native support'}
        [WebCADServices.Runtime.NativeAdapter]::Configure($worker,$proof)
        $before=[PairReadCount]::ReadBytes()
        $complete=$console.Handle($request)
        $read=[PairReadCount]::ReadBytes()-$before-$noise
        $size=(Get-Item -LiteralPath $worker).Length
        if($complete.Status -ne 200 -or $read -lt ($size-1048576) -or $read -gt ($size+1048576)){
            throw "Expected one worker read. Worker=$size bytes, additional reads=$read bytes"
        }
        Write-Output "PASS capability discovery reads one worker ($size bytes, net I/O $read bytes)"
    }finally{$console.Dispose()}
    foreach($file in $worker,$proof){
        $lock=[IO.File]::Open($file,'Open','Read','None')
        try{
            if($file -eq $proof){Assert-Unavailable 'proof-busy'}else{Assert-Unavailable 'worker-busy'}
        }finally{$lock.Dispose()}
        if(Compare-Object $first @(Read-Operations)){throw 'Partial list after unlock'}
    }
    # Replace bytes without changing file length or mtime. A path/stat cache
    # must never authorize an old build or return an old operation list.
    $stamp=[IO.File]::GetLastWriteTimeUtc($worker)
    $stream=[IO.File]::Open($worker,'Open','ReadWrite','None')
    try{$original=$stream.ReadByte();$stream.Position=0;$stream.WriteByte($original -bxor 1)}finally{$stream.Dispose()}
    [IO.File]::SetLastWriteTimeUtc($worker,$stamp)
    Assert-Unavailable 'worker-hash-mismatch'
    [IO.File]::Copy($NativeWorker,$worker,$true)
    [IO.File]::WriteAllText($proof,'{')
    Assert-Unavailable 'proof-invalid'
    $bad=[Text.Encoding]::UTF8.GetString($bytes).TrimStart([char]0xfeff)|ConvertFrom-Json
    $bad.codec='unsupported'
    [IO.File]::WriteAllText($proof,($bad|ConvertTo-Json -Compress -Depth 20))
    Assert-Unavailable 'codec-mismatch'
    [WebCADServices.Runtime.NativeAdapter]::Configure($dir,$NativeAcceptance)
    Assert-Unavailable 'worker-access-denied'
    [IO.File]::WriteAllBytes($proof,$bytes)
    [IO.File]::SetLastWriteTimeUtc($proof,$initial)
    [WebCADServices.Runtime.NativeAdapter]::Configure((Join-Path $dir 'absent.exe'),$proof)
    Assert-Unavailable 'worker-missing'
    [WebCADServices.Runtime.NativeAdapter]::Configure($worker,(Join-Path $dir 'absent.json'))
    Assert-Unavailable 'proof-missing'
    [WebCADServices.Runtime.NativeAdapter]::Configure($worker,$proof)
    if(Compare-Object $first @(Read-Operations)){throw 'Stale or partial list after recovery'}
    if(!(Read-TestRoute 'health' 200).nativeAccepted){throw 'Pair did not recover'}
    Write-Output "PASS native snapshot: $($first.Count) operations, locks, equal-size replacement, malformed/missing pair, recovery"
}finally{$service.Dispose()}
