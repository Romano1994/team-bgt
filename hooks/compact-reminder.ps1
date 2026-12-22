# Stop hook: 컨텍스트 잔여량이 임계치 이하로 떨어지면 /compact 하라고 사용자에게 알림.
# stdin 으로 훅 입력 JSON(transcript_path, session_id)을 받아 transcript 를 읽고 직접 계산한다.
# ponytail: 훅은 컨텍스트 %를 직접 안 주므로 마지막 assistant usage 로 근사.
# 기준은 '모델의 실제 컨텍스트 창'이다. autoCompactWindow(별도 설정)는 그보다 먼저 걸리는 별개의 벽이라 여기 안 쓴다.

$ErrorActionPreference = 'SilentlyContinue'

# --- 설정 ---
# 창은 기본 1M, 200K 인 구형 4.x 만 예외로 둔다. CLI 바이너리의 모델 레지스트리를 긁던 방식은
# 바이너리 형식이 바뀌자 조용히 0건이 되어 새 모델이 전부 200K 로 잡혔다(CLI 2.1.354 실측).
# /context 출력의 분모는 쓰면 안 된다 — min(모델 창, autoCompactWindow) 라서 autoCompactWindow 를
# 설정해 두면 모델과 무관하게 그 값이 나온다(실측: sonnet-5·fable-5-1·opus-5-5[1m] 전부 600k).
$OneM                            = 1000000
$RemindWhenRemainingPctAtOrBelow = 70        # 잔여 <= 70% (== 사용 >= 30%) 이면 알림. 사용 70%에서 알리려면 30.

$raw = [Console]::In.ReadToEnd()
if (-not $raw) { exit 0 }
$in  = $raw | ConvertFrom-Json
$tp  = $in.transcript_path
if (-not $tp -or -not (Test-Path -LiteralPath $tp)) { exit 0 }

# 꼬리 120줄에서 가장 최근 assistant 라인의 usage 를 정규식으로 추출.
# ponytail: PS5.1 ConvertFrom-Json 은 거대한 라인(agent_listing 등)에서 터지므로 숫자만 regex 로 뽑는다.
$used = $null
$lines = @(Get-Content -LiteralPath $tp -Tail 120)
for ($i = $lines.Count - 1; $i -ge 0; $i--) {
  $ln = $lines[$i]
  if ($ln -notmatch '"type":"assistant"' -or $ln -notmatch '"input_tokens":') { continue }
  $it = if ($ln -match '"input_tokens":(\d+)')                { [int64]$Matches[1] } else { 0 }
  $cr = if ($ln -match '"cache_read_input_tokens":(\d+)')     { [int64]$Matches[1] } else { 0 }
  $cc = if ($ln -match '"cache_creation_input_tokens":(\d+)') { [int64]$Matches[1] } else { 0 }
  $ot = if ($ln -match '"output_tokens":(\d+)')              { [int64]$Matches[1] } else { 0 }
  $used = $it + $cr + $cc + $ot
  break
}
if ($null -eq $used) { exit 0 }

# 실행중 모델 id. model 어태치먼트만 [1m] 접미사를 유지한다(message.model 은 잘린 claude-opus-5).
# 세션 앞쪽 + /model 전환 시점에 찍혀서 tail 로는 못 잡으므로 전체 스캔한다(24MB 기준 ~200ms).
$mm = [regex]::Matches((Get-Content -LiteralPath $tp -Raw), '"modelId":"([^"]+)"')
$modelId = if ($mm.Count) { $mm[$mm.Count - 1].Groups[1].Value } else { '' }

# 200K 는 opus-4-7·4-8 을 뺀 4.x 를 [1m] 접미사 없이 쓸 때뿐이다.
$win = if ($modelId -match 'claude-(opus|sonnet|haiku)-4-(?![78])' -and $modelId -notmatch '\[1m\]') { 200000 } else { $OneM }
if ($used -gt $win) { $win = $OneM }   # 안전망: 이미 200K 를 넘겨 썼으면 1M 창이다

$remainingPct = [math]::Round((($win - $used) / $win) * 100)

# 임계치 위면 조용히 종료. 이하면 매 Stop 마다 반복 알림(dedup 없음) → /compact 로 잔여가 회복될 때까지 계속.
if ($remainingPct -gt $RemindWhenRemainingPctAtOrBelow) { exit 0 }

$usedK = [math]::Round($used / 1000)
$winK  = [math]::Round($win / 1000)
# ANSI 빨강으로 감쌈(esc=0x1b). Claude Code가 ANSI 미지원이면 esc/reset 두 부분만 지우고 🔴만 남긴다.
$esc = [char]27
$msg = "${esc}[31m🔴 컨텍스트 잔여 ${remainingPct}% (사용 ${usedK}K / ${winK}K). /compact 로 대화를 정리하세요.${esc}[0m"
$json = [ordered]@{ systemMessage = $msg } | ConvertTo-Json -Compress
# raw stdout 에 UTF-8 바이트 직접 쓰기 (PS 5.1 콘솔 인코딩 우회, BOM 없음)
$bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
$out = [Console]::OpenStandardOutput()
$out.Write($bytes, 0, $bytes.Length)
$out.Flush()
exit 0
