# 실행 단계 — 준비 다음 자동 / 다시 들어올 때 `/bgt-check-scenario 실행 [실행 이름] [이어하기]` · 원복

결과 폴더 = `<작업공간>\__scenario\result\<실행 이름>`(SKILL.md '저장 위치').

먼저 `<결과 폴더>/run-info.md`를 읽는다. 설정 폴더·범위·공용·제외·접두어는 모두 여기서 가져온다.

## 1. 처음 실행

1. 원본 지문을 다시 구한다(`Get-FileHash`). run-info와 다르면 3절 (가)를 따른다.
2. **한 메시지에서** Agent 도구를 세 번 불러 동시에 띄운다.
   - subagent_type: `bgt-check-scenario-critical`, `-neutral`, `-positive`
   - 백그라운드로 실행한다.
   - 프롬프트는 셋이 같고, 아래 틀을 채운다.
   ```
   설정 폴더: <run-info 설정 폴더>
   결과 폴더: <결과 폴더 절대 경로>
   규칙 파일: <run-info 규칙 파일>
   범위: <run-info 범위>
   이어하기: 아니오
   업로드 파일: <run-info 업로드 파일>
   공용 구간 항목(지금 하지 말 것): <run-info 범위 안 공용 구간 또는 없음>
     → 진행 기록에 '공용 구간 대기'로만 적는다. 메인이 따로 부르면 그때 한다.
   제외 항목: <run-info 범위 안 제외 또는 없음> → '미실행(제외)'로 적는다.
   공통 규칙(bgt-check-scenario-rules)과 네 성격대로 진행하고, 끝나면 규칙 7절 형식으로 짧게 보고해.
   ```
3. 돌아온 agent ID 3개와 시작 시각을 run-info '페르소나 agent ID'에 적는다(내부용, 이어하기·공용 구간·보류 확정의 SendMessage 대상. 중재·원복은 새 에이전트). 상태를 '실행 중'으로 바꾼다.
4. 감시 스크립트를 백그라운드로 띄운다(모델을 쓰지 않음, 60초 간격).
   ```
   powershell -NoProfile -File "<이 스킬 폴더>\references\watch.ps1" -ResultDir "<결과 폴더>" -AllowedRecipients "<qa-accounts 이메일>,<qa-accounts 휴대폰>" [-Known <이미 확인한 건수>]
   ```

## 2. 감시

- **진행 중**
  - 감시 스크립트가 끝나면(exit 1) 출력된 줄을 본다. 위반 의심이 걸린 셈이다.
  - 그 줄이 실제 위반이면 해당 페르소나를 멈추고(TaskStop) 사용자에게 보고한다. 예: 남의 데이터에 저장, 수신 연락처 밖 발송.
  - 오탐이면 감시를 다시 띄운다. 이때 `-Known`에 지금까지 확인한 건수를 넘긴다. 예: 번호만 보이는 자기 줄.
- **사용자가 진행 상황을 물으면**: 세 로그의 '재개 지점' 줄만 읽어 답한다.
- **페르소나 하나가 끝날 때마다**: 그 로그 전체를 읽어 제외 항목을 실행했는지, 결재 '대상:'이 자기 문서였는지 사후 점검한다.
- 종료 보고에 `중단: …`이 있으면 이유를 사용자에게 알리고 지시를 받는다. `중단: 동시접속`이면 결재 시각을 나누는 방법을 제안한다.

## 3. 사용량 한도와 이어하기

- **한도 알림이 오면**
  - CronCreate(지연 로딩 도구는 ToolSearch로 불러옴)로 20분 간격 자동 이어하기를 예약한다.
  - 예약 문구: `/bgt-check-scenario 실행 <실행 이름> 이어하기`
  - 예약 ID를 run-info에 적는다. 사용자가 자리에 없어도 이어서 하는 것이 허용돼 있다.
- **이어하기**
  1. run-info를 읽고 원본 지문을 다시 구한다.
     - 다르면 (가): 이번 진행은 고정본으로 끝까지 한다. run-info '원본 변경 감지'에 시각과 바뀐 항목 ID를 적고, 사용자에게 알린다(setup.md 4절 비교 방식).
  2. 페르소나별로 로그 '재개 지점'을 범위 끝과 비교한다.
     - **멈춘 페르소나에만 보낸다.** 멈췄다는 것은 완료·실패 알림을 받았고, 그 뒤 다시 보낸 적이 없다는 뜻이다. 아직 돌고 있는 페르소나에게 보내면 다시 로그인하고 항목을 다시 해서 데이터가 중복된다.
     - 멈췄고 안 끝났으면 SendMessage(to: 그 agent ID): `이어하기: 예. 브라우저가 새로 떴으면 다시 로그인하고, 로그 재개 지점부터 계속해(규칙 R4 '다시 하기 전 확인').`
     - agent ID로 보낼 수 없으면 1절 프롬프트에 `이어하기: 예`를 넣어 새로 띄우고, 새 ID를 적는다.
  3. 셋 다 범위를 끝내면 예약을 지우고(CronDelete), run-info 예약 ID를 '(없음)'으로 바꾼다.

## 4. 공용 구간

- 범위에 공용 구간 항목이 있으면, 각자 구간을 **먼저 끝낸 페르소나부터 한 명씩** SendMessage로 시킨다.
  - 문구: `공용 구간: <ID들>. 지금은 너 혼자 이 화면을 쓴다. 앞사람이 남긴 데이터가 보이는 것은 정상이다.`
- 앞사람이 끝나야 다음 사람을 부른다.

## 5. 다운로드 내용 넘기기

- 각 페르소나 output-dir(`__scenario/capture/_mcp/<p>`, `<p>-appr`)에 이번 진행 중 떨어진 다운로드 파일을 `__scenario/capture/<실행 이름>/<p>/`로 옮긴다.
- xlsx는 아래로 글자로 바꿔 `<결과 폴더>/다운로드_<p>_<파일 이름>.txt`로 둔다.
- 그다음 SendMessage로 알린다: `보류 항목 <ID>: 내용 파일 <경로>. 화면에서 본 것과 비교해 판정을 확정하고 로그를 고쳐.`

```powershell
function Convert-XlsxToText([string]$xlsx, [string]$outTxt) {
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $zip = [IO.Compression.ZipFile]::OpenRead($xlsx)
  try {
    $readXml = { param($name) $entry = $zip.Entries | Where-Object FullName -eq $name
      if ($entry) { $reader = New-Object IO.StreamReader($entry.Open()); try { [xml]$reader.ReadToEnd() } finally { $reader.Close() } } }
    $shared = @(); $sst = & $readXml 'xl/sharedStrings.xml'
    if ($sst) { foreach ($item in $sst.sst.si) { $shared += (($item.SelectNodes('.//*[local-name()="t"]') | ForEach-Object { $_.InnerText }) -join '') } }
    $lines = New-Object System.Collections.Generic.List[string]
    foreach ($sheetEntry in ($zip.Entries | Where-Object FullName -like 'xl/worksheets/sheet*.xml' | Sort-Object FullName)) {
      $lines.Add("## $($sheetEntry.Name)")
      foreach ($row in (& $readXml $sheetEntry.FullName).worksheet.sheetData.row) {
        $cells = foreach ($cell in $row.c) {
          $value = $cell.v
          if ($cell.t -eq 's') { $value = $shared[[int]$value] } elseif ($cell.t -eq 'inlineStr') { $value = $cell.is.InnerText }
          "$($cell.r)=$value" }
        $lines.Add(($cells -join ' | ')) } }
    [IO.File]::WriteAllLines($outTxt, $lines, (New-Object Text.UTF8Encoding($false)))
  } finally { $zip.Dispose() }
}
```

셋 다 범위·공용 구간·보류 확정까지 끝나면 run-info 상태를 '실행 완료'로 바꾸고 `중재`로 넘어간다.

## 원복 — 결과 보고 뒤 사용자가 원복하라고 하면 / `/bgt-check-scenario 원복 [실행 이름]`

화면 조작이 필요한 원복은 실행 때의 페르소나를 SendMessage로 재개하지 않고, **같은 subagent_type을 새로 띄워** 맡긴다(중재와 같은 이유 — review.md 3절). 원복 대상 데이터를 남긴 페르소나의 유형으로 띄운다(규칙 R1: 자기 데이터만). 같은 화면의 공용 자원(업로드 임시테이블 등)을 쓰면 한 명씩, 앞사람이 끝난 뒤 띄운다.

```
원복 단계: <비판|중립|긍정>
설정 폴더: <run-info 설정 폴더>
결과 폴더: <결과 폴더 절대 경로> / 자기 로그: 로그_<비판|중립|긍정>.md
할 일: <되돌릴 것 — 화면·대상·시작 값(시작전_상태.md 또는 로그 '남긴 데이터'의 전 값)·쓸 파일 절대 경로>
확인: <되돌린 뒤 화면에서 볼 값>
맞지 않으면 저장하지 말고 멈춰서 본 그대로 보고해.
```

1. **서버 사용자 환경**
   - `시작전_상태.md`와 같은 쿼리로 지금 값을 조회해 비교한다.
   - 다르면 위 틀로 새 에이전트(중립형 우선)를 띄워 맡긴다. 그 계정으로 로그인해 견적프로젝트 조회에서 시작 값(프로젝트·Rev·공종)을 다시 고르게 한다.
   - 다시 조회해 같아졌는지 확인한다.
   - 시작 값이 '없음'이었던 계정은 화면으로 지울 수 없으면 그대로 두고 결과 보고에 적는다.
2. **계정 단위 목록**: 로그 '남긴 데이터'에 '등록된 프로젝트'(견적프로젝트 조회 팝업) 추가가 있으면, 그 줄을 남긴 페르소나 유형의 새 에이전트에게 그 줄만 지우게 한다.
3. **비밀 파일**: 테스트가 끝났으면 `Remove-Item "$env:USERPROFILE\.bgt-qa\qa-secrets.env"` 후 `Test-Path`가 False인지 확인한다. 같은 날 본 진행을 이어서 할 예정이라도, 사용자가 "남겨 둬"라고 하지 않는 한 지운다.
4. **캡처**
   - 지우지 않는다. `__scenario/capture/<실행 이름>/`은 날짜별로 보관한다.
   - 사용자가 정리를 요청하면 그 실행 이름 폴더만 지운다. `_mcp`는 여러 진행이 같이 쓰므로 이번 진행에서 생긴 파일을 이름으로 확인해 지운다.
   - 다른 폴더나 다른 세션 폴더는 건드리지 않는다.
5. run-info 상태를 '원복 완료'로 바꾼다.
