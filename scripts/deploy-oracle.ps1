param(
  [Parameter(Mandatory=$true)][string]$HostName,
  [Parameter(Mandatory=$true)][string]$SshUser,
  [Parameter(Mandatory=$true)][string]$PrivateKeyPath,
  [Parameter(Mandatory=$true)][string]$Revision
)
$ErrorActionPreference='Stop'
$key=(Resolve-Path -LiteralPath $PrivateKeyPath).Path
if(-not (Test-Path -LiteralPath $key -PathType Leaf)){throw 'Private key file was not found'}
if($Revision -notmatch '^[A-Za-z0-9._/-]{1,200}$'){throw 'Revision contains unsupported characters'}
& ssh -o BatchMode=yes -o IdentitiesOnly=yes -i $key "$SshUser@$HostName" -- bash /opt/clip-app/repo/scripts/deploy-oracle-server.sh $Revision
if($LASTEXITCODE -ne 0){exit $LASTEXITCODE}
