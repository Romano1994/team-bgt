# md → html (브라우저로 보기용 사본). 폴더 안 *.md 마다 같은 이름 .html 을 만든다. 외부 패키지 없음.
# 처리 문법: 제목(# ~ ######), 문단(줄바꿈 유지), 목록(- * 1. / 들여쓰기 중첩 / 이어지는 줄), 표(| 머리 | + 구분선),
#           ``` 코드 블록, > 인용, ---, `코드`, **굵게**, [글](주소)
# 사용: powershell -NoProfile -File md2html.ps1 -Dir "<폴더>"
# ponytail: 이 스킬 문서가 쓰는 문법만 처리(이미지·각주·HTML 직접 쓰기 없음) — 필요해지면 그때 추가
param([Parameter(Mandatory)][string]$Dir)

$utf8 = New-Object System.Text.UTF8Encoding($false)
$sepRe = '^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$'
$css = @'
body{margin:0;background:#f3f5f8;color:#1d2433;font:14px/1.65 Pretendard,"Malgun Gothic","맑은 고딕",system-ui,sans-serif;word-break:keep-all;overflow-wrap:break-word}
main{max-width:1280px;margin:24px auto;background:#fff;border:1px solid #e2e6ec;border-radius:10px;padding:24px 32px}
h1{font-size:22px;margin:0 0 12px}h2{font-size:18px;margin:28px 0 8px;padding-bottom:4px;border-bottom:1px solid #e2e6ec}h3{font-size:15px;margin:20px 0 6px}h4{font-size:14px}
p{margin:6px 0}ul,ol{margin:4px 0;padding-left:22px}li{margin:2px 0}
code{font:12.5px/1.4 Consolas,D2Coding,monospace;background:#eff1f4;border-radius:4px;padding:1px 5px}
pre{background:#f6f8fa;border:1px solid #e2e6ec;border-radius:6px;padding:10px 14px;overflow-x:auto}pre code{background:none;padding:0}
table{border-collapse:collapse;display:block;overflow-x:auto;margin:8px 0;font-size:13px}th,td{border:1px solid #e2e6ec;padding:5px 9px;vertical-align:top;text-align:left}th{background:#f3f5f8}
blockquote{margin:8px 0;padding:6px 14px;border-left:4px solid #037af2;background:#f2f7fe}
hr{border:0;border-top:1px solid #e2e6ec;margin:18px 0}a{color:#0062cc}
'@

function ConvertTo-InlineHtml([string]$text) {
  $parts = [Net.WebUtility]::HtmlEncode($text) -split '`'
  if ($parts.Count % 2 -eq 0) { $parts = @($parts -join '`') }   # 짝이 안 맞는 ` 는 글자 그대로 둔다
  for ($k = 0; $k -lt $parts.Count; $k++) {
    if ($k % 2) { $parts[$k] = "<code>$($parts[$k])</code>" }
    else { $parts[$k] = $parts[$k] -replace '\*\*(.+?)\*\*', '<strong>$1</strong>' -replace '\[([^\]]+)\]\(([^)\s]+)\)', '<a href="$2">$1</a>' }
  }
  -join $parts
}

function Split-TableRow([string]$line) {
  $s = $line.Trim()
  if ($s.StartsWith('|')) { $s = $s.Substring(1) }
  if ($s.EndsWith('|') -and -not $s.EndsWith('\|')) { $s = $s.Substring(0, $s.Length - 1) }
  $cells = @(); $cur = ''; $inCode = $false
  for ($k = 0; $k -lt $s.Length; $k++) {
    $ch = [string]$s[$k]
    if ($ch -eq '\' -and $k + 1 -lt $s.Length -and $s[$k + 1] -eq '|') { $cur += '|'; $k++; continue }
    if ($ch -eq '`') { $inCode = -not $inCode }
    if ($ch -eq '|' -and -not $inCode) { $cells += $cur.Trim(); $cur = ''; continue }
    $cur += $ch
  }
  $cells + $cur.Trim()
}

function ConvertTo-HtmlBody([string[]]$lines) {
  $sb = New-Object Text.StringBuilder
  $para = New-Object Collections.Generic.List[string]
  $lists = New-Object Collections.Generic.List[object]   # 열린 목록: @{Indent; Tag}, 각 단계의 마지막 <li> 는 열려 있다
  function Out-Para { if ($para.Count) { [void]$sb.Append('<p>' + (($para | ForEach-Object { ConvertTo-InlineHtml $_ }) -join '<br>') + "</p>`n"); $para.Clear() } }
  function Close-Lists([int]$minIndent) {
    while ($lists.Count -and $lists[$lists.Count - 1].Indent -ge $minIndent) {
      [void]$sb.Append("</li></$($lists[$lists.Count - 1].Tag)>`n"); $lists.RemoveAt($lists.Count - 1)
    }
  }
  $i = 0
  while ($i -lt $lines.Count) {
    $line = $lines[$i]; $trim = $line.Trim(); $indent = $line.Length - $line.TrimStart().Length
    if ($trim.StartsWith('```')) {
      Out-Para
      if ($indent -eq 0) { Close-Lists 0 }
      $code = New-Object Collections.Generic.List[string]; $i++
      while ($i -lt $lines.Count -and -not $lines[$i].Trim().StartsWith('```')) {
        $l = $lines[$i]; $code.Add($l.Substring([Math]::Min($indent, $l.Length - $l.TrimStart().Length))); $i++
      }
      [void]$sb.Append('<pre><code>' + [Net.WebUtility]::HtmlEncode($code -join "`n") + "</code></pre>`n"); $i++; continue
    }
    if ($trim -eq '') { Out-Para; $i++; continue }
    if ($line -match '^(\s*)([-*]|\d+\.)\s+(.*)$') {
      Out-Para
      $ind = $Matches[1].Length; $text = $Matches[3]; $tag = if ($Matches[2] -match '\d') { 'ol' } else { 'ul' }
      Close-Lists ($ind + 1)
      if ($lists.Count -and $lists[$lists.Count - 1].Indent -eq $ind -and $lists[$lists.Count - 1].Tag -eq $tag) { [void]$sb.Append("</li>`n<li>") }
      else {
        if ($lists.Count -and $lists[$lists.Count - 1].Indent -eq $ind) { Close-Lists $ind }
        [void]$sb.Append("<$tag>`n<li>"); $lists.Add(@{ Indent = $ind; Tag = $tag })
      }
      [void]$sb.Append((ConvertTo-InlineHtml $text)); $i++; continue
    }
    if ($lists.Count -and $indent -gt 0) { [void]$sb.Append('<br>' + (ConvertTo-InlineHtml $trim)); $i++; continue }
    Close-Lists 0
    if ($line -match '^(#{1,6})\s+(.*)$') {
      Out-Para; $n = $Matches[1].Length
      [void]$sb.Append("<h$n>" + (ConvertTo-InlineHtml $Matches[2]) + "</h$n>`n"); $i++; continue
    }
    if ($trim -match '^(-{3,}|\*{3,})$') { Out-Para; [void]$sb.Append("<hr>`n"); $i++; continue }
    if ($trim.StartsWith('|') -and $i + 1 -lt $lines.Count -and $lines[$i + 1] -match $sepRe) {
      Out-Para
      $head = (Split-TableRow $line | ForEach-Object { '<th>' + (ConvertTo-InlineHtml $_) + '</th>' }) -join ''
      [void]$sb.Append("<table><thead><tr>$head</tr></thead><tbody>`n"); $i += 2
      while ($i -lt $lines.Count -and $lines[$i].Trim().StartsWith('|')) {
        $row = (Split-TableRow $lines[$i] | ForEach-Object { '<td>' + (ConvertTo-InlineHtml $_) + '</td>' }) -join ''
        [void]$sb.Append("<tr>$row</tr>`n"); $i++
      }
      [void]$sb.Append("</tbody></table>`n"); continue
    }
    if ($trim.StartsWith('>')) {
      Out-Para; $quote = @()
      while ($i -lt $lines.Count -and $lines[$i].Trim().StartsWith('>')) { $quote += ConvertTo-InlineHtml ($lines[$i].Trim() -replace '^>\s?', ''); $i++ }
      [void]$sb.Append('<blockquote>' + ($quote -join '<br>') + "</blockquote>`n"); continue
    }
    $para.Add($trim); $i++
  }
  Out-Para; Close-Lists 0
  $sb.ToString()
}

foreach ($file in Get-ChildItem -LiteralPath $Dir -Filter *.md -File) {
  $lines = [IO.File]::ReadAllLines($file.FullName, $utf8)
  $body = ConvertTo-HtmlBody $lines
  $h1 = $lines | Where-Object { $_ -match '^#\s+' } | Select-Object -First 1
  $title = [Net.WebUtility]::HtmlEncode($(if ($h1) { $h1 -replace '^#\s+', '' } else { $file.BaseName }))
  $html = "<!DOCTYPE html>`n<html lang=""ko"">`n<head>`n<meta charset=""utf-8"">`n<meta name=""viewport"" content=""width=device-width, initial-scale=1"">`n<title>$title</title>`n<style>`n$css</style>`n</head>`n<body><main>`n$body</main></body>`n</html>`n"
  $out = [IO.Path]::ChangeExtension($file.FullName, '.html')
  [IO.File]::WriteAllText($out, $html, $utf8)
  $want = @($lines | Where-Object { $_.Contains('|') -and $_ -match $sepRe }).Count
  $got = ([regex]::Matches($body, '<table>')).Count
  if ($want -ne $got) { "주의: $($file.Name) — 표 $want 개 중 $got 개만 표로 바뀜" } else { "$($file.Name) → $([IO.Path]::GetFileName($out)) (표 $got)" }
}
