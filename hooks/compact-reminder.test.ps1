$hook  = Join-Path $PSScriptRoot 'compact-reminder.ps1'
$dir   = Join-Path $env:TEMP 'cr-test'
New-Item -ItemType Directory -Force -Path $dir | Out-Null

function New-Transcript($model, $used) {
  $lines = @()
  $lines += @{ type='attachment'; attachment=@{ type='model'; identity=@{ modelId=$model } } } | ConvertTo-Json -Compress -Depth 9
  $lines += @{ type='assistant'; version='9.9.9'; message=@{ model=$model; usage=@{
      input_tokens=0; cache_read_input_tokens=$used; cache_creation_input_tokens=0; output_tokens=0 } } } |
      ConvertTo-Json -Compress -Depth 9
  $p = Join-Path $dir 't.jsonl'
  Set-Content -LiteralPath $p -Value ($lines -join "`n") -Encoding UTF8
  $p
}

$fails = 0
function Assert($name, $got, $want) {
  $ok = if ($got -like "*$want*") { 'PASS' } else { $script:fails++; 'FAIL' }
  '{0}  {1,-52} -> {2}' -f $ok, $name, $got
}
function Hook($model, $used) {
  $out = (@{ transcript_path=(New-Transcript $model $used); session_id='x'; cwd=$PWD.Path } | ConvertTo-Json -Compress) |
    powershell -NoProfile -ExecutionPolicy Bypass -File $hook
  if ($out) { ([regex]::Match($out, '[\d]+K / [\d]+K')).Value } else { '(silent)' }
}

# default is 1M; only the older 4.x models without the [1m] suffix are 200K
Assert 'opus-5-6, 112K used -> silent (200K would warn)'   (Hook 'claude-opus-5-6'            112000) '(silent)'
Assert 'sonnet-5-6, 400K used'                             (Hook 'claude-sonnet-5-6'          400000) '/ 1000K'
Assert 'opus-4-8 is 1M, 100K used -> silent'               (Hook 'claude-opus-4-8'            100000) '(silent)'
Assert 'unknown future model, 100K used -> silent'         (Hook 'claude-zz-test'             100000) '(silent)'
Assert '200K model (dated id), 80K used'                   (Hook 'claude-haiku-4-5-20251001'   80000) '/ 200K'
Assert '200K model, 80K used'                              (Hook 'claude-sonnet-4-6'           80000) '/ 200K'
Assert '200K model + [1m] suffix, 80K used -> silent'      (Hook 'claude-sonnet-4-6[1m]'       80000) '(silent)'
Assert '200K model over 200K -> 1M safety net'             (Hook 'claude-sonnet-4-6'          400000) '/ 1000K'

Remove-Item -Recurse -Force -LiteralPath $dir
if ($fails) { "`n$fails FAILED"; exit 1 } else { "`nall passed"; exit 0 }
