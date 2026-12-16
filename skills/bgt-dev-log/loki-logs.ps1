# Download server logs from Grafana(Loki) for a time range into one file (read-only).
# ASCII only on purpose: Windows PowerShell 5.1 reads a BOM-less .ps1 as ANSI and garbles Korean.
#   .\loki-logs.ps1 -From 13:00 -To 13:30 -OutDir <dir>
#   .\loki-logs.ps1 -From '2026-12-14 00:00' -To '2026-12-15 00:00' -Regex ' (ERROR|WARN) ' -OutDir <dir> -Name errors.log
param(
  [Parameter(Mandatory)][string]$From,   # local(KST) time; date omitted = today
  [Parameter(Mandatory)][string]$To,
  [string]$Service,                       # Loki "service" label; default = <Prefix>.service
  [string]$Filter,                        # keep lines containing this text (case-sensitive)
  [string]$Regex,                         # keep lines matching this RE2 regex (no backtick allowed)
  [string]$OutDir = '.',
  [string]$Name,                          # file name; default <service>-yyyyMMdd-HHmm-HHmm.log
  [switch]$Raw,                           # keep the menu access-log call (PROC_AP_ACCESS_LOG_NEW) noise
  [string]$Prefix = 'grafana'                # key prefix in bgt-key.properties (dev skill passes grafana.dev)
)
$ErrorActionPreference = 'Stop'
# host, datasource and account live in a per-user file, never in the plugin repo
$cfgFile = Join-Path $HOME '.claude\bgt-key.properties'
$cfg = @{}
if (Test-Path $cfgFile) { Get-Content $cfgFile | ForEach-Object { $k, $v = $_ -split '=', 2; if ($v) { $cfg[$k.Trim()] = $v.Trim() } } }
$missing = @('url', 'datasource', 'service', 'user', 'password') | ForEach-Object { "$Prefix.$_" } | Where-Object { -not $cfg[$_] }
if ($missing) { Write-Host "NO_CONFIG: $cfgFile is missing: $($missing -join ', ')"; exit 3 }
if (-not $Service) { $Service = $cfg["$Prefix.service"] }
# ENC(base64(salt16|iv16|ciphertext|hmac32)) -> plain text, anything else is returned as is.
# Key = user env var BGT_DB_KEY (kept out of the file and the repo); encrypt with bgt-menu-db/bgt-db-crypt.ps1.
function Dec($v) {
  if ($v -notmatch '^ENC\((.+)\)$') { return $v }
  $key = $env:BGT_DB_KEY; if (-not $key) { $key = [Environment]::GetEnvironmentVariable('BGT_DB_KEY', 'User') }
  if (-not $key) { Write-Host 'NO_KEY: env BGT_DB_KEY is not set'; exit 3 }
  $b = [Convert]::FromBase64String($Matches[1]); $n = $b.Length
  $k = [Security.Cryptography.Rfc2898DeriveBytes]::new([Text.Encoding]::UTF8.GetBytes($key), [byte[]]$b[0..15], 200000, [Security.Cryptography.HashAlgorithmName]::SHA256).GetBytes(64)
  $mac = (New-Object Security.Cryptography.HMACSHA256 (, [byte[]]$k[32..63])).ComputeHash($b, 0, $n - 32)
  if ([Convert]::ToBase64String($mac) -ne [Convert]::ToBase64String($b, $n - 32, 32)) { Write-Host 'BAD_KEY: BGT_DB_KEY does not match the key the file was encrypted with'; exit 3 }
  $aes = [Security.Cryptography.Aes]::Create(); $aes.Key = [byte[]]$k[0..31]; $aes.IV = [byte[]]$b[16..31]
  [Text.Encoding]::UTF8.GetString($aes.CreateDecryptor().TransformFinalBlock($b, 32, $n - 64))
}
$Auth = $cfg["$Prefix.user"] + ':' + (Dec $cfg["$Prefix.password"])
[Net.ServicePointManager]::SecurityProtocol = 'Tls12'
Add-Type -AssemblyName System.Web.Extensions
# ConvertFrom-Json fails over 2MB on PS 5.1, so parse directly
$ser = New-Object System.Web.Script.Serialization.JavaScriptSerializer
$ser.MaxJsonLength = [int]::MaxValue

$f = [datetime]::Parse($From); $t = [datetime]::Parse($To)
function Ns($d) { ([DateTimeOffset]$d).ToUnixTimeMilliseconds() * 1000000 }

$q = '{service="' + $Service + '"}'
if ($Filter) { $q += ' |= "' + $Filter.Replace('\', '\\').Replace('"', '\"') + '"' }
if ($Regex) { $q += ' |~ `' + $Regex + '`' }
if (-not $Name) { $Name = '{0}-{1:yyyyMMdd-HHmm}-{2:HHmm}.log' -f $Service, $f, $t }
$OutDir = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutDir)
[void][IO.Directory]::CreateDirectory($OutDir)
$Out = Join-Path $OutDir $Name

$base = '{0}/api/datasources/proxy/uid/{1}/loki/api/v1/query_range' -f $cfg["$Prefix.url"].TrimEnd('/'), $cfg["$Prefix.datasource"]
$wc = New-Object Net.WebClient
$wc.Encoding = [Text.Encoding]::UTF8
$start = Ns $f; $end = Ns $t; $limit = 5000; $total = 0; $written = 0; $inBlock = $false; $conns = @{}
$sw = New-Object IO.StreamWriter($Out, $false, [Text.Encoding]::UTF8)
try {
  while ($true) {
    $wc.Headers['Authorization'] = 'Basic ' + [Convert]::ToBase64String([Text.Encoding]::ASCII.GetBytes($Auth))
    $url = '{0}?query={1}&start={2}&end={3}&limit={4}&direction=forward' -f $base, [uri]::EscapeDataString($q), $start, $end, $limit
    $r = $ser.DeserializeObject($wc.DownloadString($url))
    # streams are split per container: merge and sort by time
    $rows = @(foreach ($s in $r['data']['result']) { foreach ($v in $s['values']) { [pscustomobject]@{ T = [long]$v[0]; L = $v[1] } } }) | Sort-Object T
    $rows = @($rows)
    foreach ($row in $rows) {
      if (-not $Raw) {
        # drop the access-log SP call: its SQL blocks (header + undated continuation lines)
        # and the jdbc.audit lines of the same connection number up to commit/rollback
        if ($row.L -match '^\d{4}-\d\d-\d\d ') {
          $inBlock = $row.L -match 'callGsApAccessLog|PROC_AP_ACCESS_LOG_NEW'
          if ($row.L -match ' jdbc\.audit (\d+)\. ') {
            $c = $Matches[1]
            if ($inBlock) { $conns[$c] = 1 }
            elseif ($conns[$c]) { if ($row.L -match 'Connection\.(commit|rollback)\(\)') { $conns.Remove($c) }; continue }
          }
        }
        if ($inBlock) { continue }
      }
      $written++
      $ts = [DateTimeOffset]::FromUnixTimeMilliseconds([long][math]::Floor($row.T / 1000000)).ToLocalTime().ToString('HH:mm:ss.fff')
      $sw.WriteLine("$ts $($row.L)")
    }
    $total += $rows.Count
    if ($rows.Count -lt $limit) { break }
    # shortcut: lines sharing one nanosecond across a page boundary are dropped, dedupe if exact counts matter
    $start = $rows[-1].T + 1
  }
} finally { $sw.Close() }
if ($written -eq 0) { Remove-Item -LiteralPath $Out; Write-Host 'LINES: 0'; exit 0 }
Write-Host "LINES: $written"
Write-Host "SAVED: $Out"
