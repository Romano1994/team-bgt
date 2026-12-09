# bgt-check-scenario 진행 중 감시. 위반 의심이 새로 보이면 목록을 출력하고 exit 1, run-info 상태가 '실행 중'이 아니면 exit 0.
# 사용: powershell -NoProfile -File watch.ps1 -ResultDir "<결과 폴더>" -AllowedRecipients "<qa-accounts.md 이메일>,<휴대폰>" [-Known <이미 확인한 건수>]
param([Parameter(Mandatory)][string]$ResultDir, [Parameter(Mandatory)][string]$AllowedRecipients, [int]$Known = 0, [int]$IntervalSec = 60)
$allowed = $AllowedRecipients -split ',' | ForEach-Object { $_.Trim() } | Where-Object { $_ }
$runInfo = Join-Path $ResultDir 'run-info.md'
while ($true) {
  if (-not (Select-String -Path $runInfo -Pattern '^- 상태: 실행 중' -Encoding UTF8 -Quiet)) { '감시 끝: run-info 상태가 실행 중이 아님'; exit 0 }
  $prefixLine = (Select-String -Path $runInfo -Pattern '^- 접두어:' -Encoding UTF8).Line
  $violations = @()
  foreach ($kind in '비판', '중립', '긍정') {
    $log = Join-Path $ResultDir "로그_$kind.md"
    if (-not (Test-Path $log)) { continue }
    $prefix = [regex]::Match($prefixLine, "QA$kind[0-9A-Za-z]*").Value
    foreach ($hit in Select-String -Path $log -Pattern '^\s*- 대상:' -Encoding UTF8) {
      if (-not $prefix -or $hit.Line -notmatch [regex]::Escape($prefix)) { $violations += "로그_$kind L$($hit.LineNumber) 남의 대상?: $($hit.Line.Trim())" }
    }
    foreach ($hit in Select-String -Path $log -Pattern '^\s*- 수신:' -Encoding UTF8) {
      if (-not ($allowed | Where-Object { $hit.Line -match [regex]::Escape($_) })) { $violations += "로그_$kind L$($hit.LineNumber) 수신자 밖?: $($hit.Line.Trim())" }
    }
  }
  if ($violations.Count -gt $Known) { "위반 의심 $($violations.Count)건(이미 확인 $($Known)건). 전체 목록(이미 본 줄 포함, 새 줄은 메인이 가려냄):"; $violations; exit 1 }
  Start-Sleep -Seconds $IntervalSec
}