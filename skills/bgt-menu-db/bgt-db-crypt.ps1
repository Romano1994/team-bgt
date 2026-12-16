# Encrypt the *.password values of ~/.claude/bgt-key.properties in place, or decrypt one value for another script.
# ASCII only on purpose: Windows PowerShell 5.1 reads a BOM-less .ps1 as ANSI and garbles Korean.
#   .\bgt-db-crypt.ps1                      plain *.password values -> ENC(...) (already encrypted ones are kept)
#   $pw = .\bgt-db-crypt.ps1 -Get pmx.password    decrypted value on stdout: capture it, never print it
# Key = user env var BGT_DB_KEY (team passphrase, kept out of the file and the repo).
# Format: ENC(base64(salt16 | iv16 | ciphertext | hmac32)), PBKDF2-SHA256 x200000 -> AES-256-CBC + HMAC-SHA256.
param(
  [string]$Get,
  [string]$File = (Join-Path $HOME '.claude\bgt-key.properties')
)
$ErrorActionPreference = 'Stop'
$C = [Security.Cryptography.HashAlgorithmName]::SHA256
$key = $env:BGT_DB_KEY; if (-not $key) { $key = [Environment]::GetEnvironmentVariable('BGT_DB_KEY', 'User') }
if (-not $key) { Write-Host 'NO_KEY: env BGT_DB_KEY is not set'; exit 3 }
$keyBytes = [Text.Encoding]::UTF8.GetBytes($key)
function Keys([byte[]]$salt) { [Security.Cryptography.Rfc2898DeriveBytes]::new($keyBytes, $salt, 200000, $C).GetBytes(64) }
function Hmac([byte[]]$k, [byte[]]$data, $len) { (New-Object Security.Cryptography.HMACSHA256 (, [byte[]]$k[32..63])).ComputeHash($data, 0, $len) }

function Enc($plain) {
  $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
  $salt = New-Object byte[] 16; $rng.GetBytes($salt)
  $aes = [Security.Cryptography.Aes]::Create(); $k = Keys $salt; $aes.Key = [byte[]]$k[0..31]
  $p = [Text.Encoding]::UTF8.GetBytes($plain)
  $body = [byte[]]($salt + $aes.IV + $aes.CreateEncryptor().TransformFinalBlock($p, 0, $p.Length))
  'ENC(' + [Convert]::ToBase64String([byte[]]($body + (Hmac $k $body $body.Length))) + ')'
}
function Dec($v) {
  if ($v -notmatch '^ENC\((.+)\)$') { return $v }
  $b = [Convert]::FromBase64String($Matches[1]); $n = $b.Length; $k = Keys ([byte[]]$b[0..15])
  if ([Convert]::ToBase64String((Hmac $k $b ($n - 32))) -ne [Convert]::ToBase64String($b, $n - 32, 32)) {
    Write-Host 'BAD_KEY: BGT_DB_KEY does not match the key the file was encrypted with'; exit 3
  }
  $aes = [Security.Cryptography.Aes]::Create(); $aes.Key = [byte[]]$k[0..31]; $aes.IV = [byte[]]$b[16..31]
  [Text.Encoding]::UTF8.GetString($aes.CreateDecryptor().TransformFinalBlock($b, 32, $n - 64))
}

$lines = [IO.File]::ReadAllLines($File)
if ($Get) {
  $hit = $lines | Where-Object { $_ -match ('^\s*' + [regex]::Escape($Get) + '\s*=(.*)$') } | Select-Object -First 1
  if (-not $hit) { Write-Host "NO_CONFIG: $Get is not in $File"; exit 3 }
  return (Dec (($hit -split '=', 2)[1].Trim()))
}
$done = 0
$new = foreach ($l in $lines) {
  if ($l -match '^(\s*[^#=\s]*password\s*=)\s*(.+?)\s*$' -and $Matches[2] -notmatch '^ENC\(.+\)$') {
    $head = $Matches[1]; $plain = $Matches[2]; $e = Enc $plain
    # self-check before the plain text is overwritten
    if ((Dec $e) -cne $plain) { throw "round-trip failed: $head" }
    $done++; $head + $e
  } else { $l }
}
# no BOM: java.util.Properties would read a BOM into the first key
if ($done) { [IO.File]::WriteAllLines($File, [string[]]$new, (New-Object Text.UTF8Encoding $false)) }
Write-Host "ENCRYPTED: $done value(s) in $File"
