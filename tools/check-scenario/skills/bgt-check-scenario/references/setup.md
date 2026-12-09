# 준비 단계 — `/bgt-check-scenario "<시나리오 파일>" [범위]`의 첫 단계

PowerShell 기준이다. 경로는 모두 절대 경로로 다룬다. `$cfg = "$env:USERPROFILE\.bgt-qa"`

## 1. 입력 확인 (하나라도 어긋나면 멈추고 사용자에게 묻는다)

- 시나리오 파일이 있어야 한다.
- **실행 이름**을 먼저 정한다: `<YYYYMMDD><회차>`(회차는 6절). 결과 폴더 = `<작업공간>\__scenario\result\<실행 이름>`, 캡처 폴더 = `<작업공간>\__scenario\capture\<실행 이름>`. 작업공간은 지금 작업 폴더다.
- `$cfg\qa-accounts.md`, `$cfg\qa-secrets.env`가 있어야 한다.
  - `qa-secrets.env`가 없으면 사용자에게 비밀번호를 받아 만든다. 키는 `qa-accounts.md`의 '비밀번호 키'를 쓴다. 값은 응답에 되풀이하지 않는다.
- 프로필 `$cfg\profiles\<시나리오 파일 이름(확장자 제외)>.md`. 없으면 6절에서 만든다.

## 2. 고정본과 항목 추출

```powershell
$src = '<시나리오 파일>'; $out = '<결과 폴더>'
New-Item -ItemType Directory -Force $out | Out-Null
Copy-Item $src "$out\시나리오_고정본.html"
$hash = (Get-FileHash $src -Algorithm SHA256).Hash
$mtime = (Get-Item $src).LastWriteTime.ToString('yyyy-MM-dd HH:mm:ss')
$html = Get-Content $src -Raw -Encoding UTF8
$text = $html -replace '(?s)<style.*?</style>','' -replace '(?s)<script.*?</script>','' `
  -replace '<br\s*/?>',"`n" -replace '</t[dh]>',' | ' -replace '</(div|p|h\d|li|tr|section)>',"`n" -replace '<[^>]+>',' ' `
  -replace '&nbsp;',' ' -replace '&gt;','>' -replace '&lt;','<' -replace '&quot;','"' -replace '&#x27;',"'" -replace '&amp;','&'
$lines = $text -split "`n" | ForEach-Object { ($_ -replace '\s+',' ').Trim() } | Where-Object { $_ }
$utf8 = New-Object System.Text.UTF8Encoding($false)
[IO.File]::WriteAllLines("$out\시나리오_항목.md", [string[]](@("# 시나리오 항목 (고정본 $($hash.Substring(0,12)), 원본 수정 $mtime)", '') + $lines), $utf8)
$ids = $lines | ForEach-Object { if ($_ -match '^([0-9A-Za-z]+-\d+)\s') { $Matches[1] } }
```

- 항목 줄 형식은 `<ID> | <구분> | <점검 항목> | <따라하기> | <정상이면> |`이다. 구간 머리글(메뉴 경로·처리 순서)도 항목 줄 앞에 그대로 남는다. 항목 수(`$ids.Count`)를 사용자에게 알린다.
- 항목 수가 0이거나 문서에 적힌 총 항목 수와 다르면, 추출이 틀린 것이다. 멈추고 알린다.

## 3. 범위 확인

- 범위의 첫·끝 ID가 `$ids`에 있어야 한다. 범위 = 고정본 순서에서 첫 ID부터 끝 ID까지다.
- 범위 안의 프로필 '공용 구간'·'제외' 항목을 뽑아 둔다. run-info에 적고, 실행 프롬프트로 넘긴다.

## 4. 프로필과 비교 (시작 전에 원본이 바뀌었는지)

- 프로필 '지난 고정본 지문'이 비어 있으면 첫 진행이다. 비교하지 않는다.
- 지문이 같으면 넘어간다.
- 다르면 지난 '항목 파일'과 ID별로 비교해 표를 만들어 사용자에게 보여 준다.
  - 표 칸: 추가된 ID / 삭제된 ID / 같은 ID인데 줄 내용(따라하기·정상이면)이 바뀐 ID
  - 지난 항목 파일이 없으면 ID 차이만 보여 준다.
- 추가된 항목은 '각자 / 공용 / 제외' 중 무엇인지 사용자에게 확인받아 프로필을 고친다. 확인 전에는 실행하지 않는다.

## 5. run-info.md

```
# run-info
- 상태: 준비 완료
- 시나리오 원본: <경로>
- 원본 수정 시각: <mtime>
- 원본 SHA-256: <hash>
- 고정본: 시나리오_고정본.html / 항목: 시나리오_항목.md (항목 <n>개)
- 범위: <첫 ID>~<끝 ID> (<n>개)
- 범위 안 공용 구간: <ID들 또는 없음> / 범위 안 제외: <ID들 또는 없음>
- 시작일(MMDD): <MMDD> / 회차: <없음 또는 b, c…>
- 접두어: QA비판<MMDD><회차> / QA중립<MMDD><회차> / QA긍정<MMDD><회차>
- 설정 폴더: <$cfg 절대 경로>
- 규칙 파일: <$env:USERPROFILE\.claude\skills\bgt-check-scenario-rules\SKILL.md 절대 경로>
- 업로드 파일: <8절 파일들의 절대 경로, 쉼표로 구분, 없으면 없음>
- 실행 이름: <실행 이름>
- 캡처 폴더: __scenario/capture/<실행 이름>/{critical|neutral|positive}
- 페르소나 agent ID: (실행 때 채움)
- 이어하기 예약 ID: (없음)
- 원본 변경 감지: (없음)
```

## 6. 프로필 갱신

- 첫 진행이고 프로필이 없으면, 사용자에게 공용 구간·제외 항목·대조할 이전 결과를 물어 새로 만든다. 자동으로 분류하지 않는다.
- '지난 고정본'에 이번 지문·수정 시각·`<결과 폴더>\시나리오_항목.md` 경로를 적는다.
- '진행 이력'에 `<MMDD> <회차> <결과 폴더>` 한 줄을 더한다.
  - **회차**: 이력에 같은 MMDD가 있거나 `__scenario\result\<YYYYMMDD>`(+회차) 폴더가 이미 있으면, b, c… 중 둘 다에서 안 쓰인 첫 값을 붙인다. 같은 날 시험 운전 데이터를 본 진행 페르소나가 자기 것으로 보지 않게 하려는 것이다.
  - 1절에서 실행 이름을 정할 때 함께 정한다.

## 7. 시작 전 상태 (원복 기준)

- `qa-accounts.md`의 계정들의 서버 사용자 환경(견적프로젝트 선택)을 조회한다. 이 작업공간에서는 다음 명령을 쓴다(읽기 전용).
  ```
  _migration\query.cmd "SELECT USER_ID, PRJ_NO, PRJ_REV_NO, BZDVSN_CD, DISC_CD, DISC_REV_NO FROM TB_BGT_ESTM_USER_ENVR_STNG WHERE USER_ID IN ('<id1>','<id2>','<id3>')" tgt
  ```
- 결과를 `시작전_상태.md`에 표로 적는다. 행이 없는 계정은 '없음'으로 적는다.
- 조회 도구가 없는 환경이면 '조회 불가'로 적고, 원복 때 화면으로 확인한다고 적는다.

## 8. 업로드 파일·캡처 폴더

- 캡처 폴더 `__scenario/capture/<실행 이름>/{critical,neutral,positive}`와 `__scenario/capture/_mcp/`를 만든다.
- 업로드 파일은 `__scenario/capture/<실행 이름>/files/`에 둔다. Playwright MCP는 작업공간 안 파일만 올릴 수 있다.
  - 범위에 첨부 항목이 있고 PDF가 없으면, 아래로 시험용 PDF 2개(`QA시험_첨부1.pdf`, `QA시험_첨부2.pdf`)를 만든다.
  - 범위에 물량 산출 .xlsx처럼 업무 양식 파일이 필요한 항목이 있으면, 사용자에게 파일을 받아 이 폴더에 둔다. 만들어 내지 않는다.
  ```powershell
  function New-TestPdf([string]$path, [string]$label) {
    $objs = @('<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>',
      '<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 120]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>',
      $null, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>')
    $stream = "BT /F1 14 Tf 20 60 Td ($label) Tj ET"
    $objs[3] = "<</Length $($stream.Length)>>`nstream`n$stream`nendstream"
    $sb = New-Object System.Text.StringBuilder; [void]$sb.Append("%PDF-1.4`n"); $offsets = @()
    for ($n = 0; $n -lt $objs.Count; $n++) { $offsets += $sb.Length; [void]$sb.Append("$($n+1) 0 obj`n$($objs[$n])`nendobj`n") }
    $xref = $sb.Length; [void]$sb.Append("xref`n0 $($objs.Count+1)`n0000000000 65535 f `n")
    foreach ($offset in $offsets) { [void]$sb.Append(('{0:D10} 00000 n ' -f $offset) + "`n") }
    [void]$sb.Append("trailer<</Size $($objs.Count+1)/Root 1 0 R>>`nstartxref`n$xref`n%%EOF`n")
    [IO.File]::WriteAllText($path, $sb.ToString(), [Text.Encoding]::ASCII)
  }
  ```

## 9. 끝

`run-info.md` 상태를 '준비 완료'로 두고, 다음을 사용자에게 짧게 보고한다.
- 항목 수, 범위
- 원본 변경 여부(첫 진행 / 같음 / 바뀜 → 확인 결과)
- 시작 전 상태
- 업로드 파일

보고하고 기다리지 않고 바로 `실행`(run.md)으로 넘어간다.
