---
description: /bgt-check-scenario(페르소나 QA 3명 시나리오 점검)의 스킬 2개·에이전트 3개를 사용자 폴더(~/.claude)에 설치·갱신하고 계정 파일 예시를 깐다(멱등, 유저 scope).
allowed-tools: Bash(powershell:*)
---

플러그인이 들고 있는 `tools/check-scenario/` 를 **사용자 폴더**(`~/.claude/skills`·`~/.claude/agents`)로 복사한다.

## 왜 복사인가

- **에이전트**: 페르소나 3명은 각자 전용 Playwright 브라우저 2개를 frontmatter `mcpServers` 로 띄운다. 플러그인 `agents/` 에 두면 이 필드가 **에러 없이 무시**돼 브라우저 도구가 사라진다(공식 문서: 플러그인 서브에이전트는 `mcpServers`·`hooks`·`permissionMode` 미지원). 사용자 폴더에 둬야 동작한다.
- **스킬**: 에이전트가 공통 규칙 스킬을 bare 이름(`bgt-check-scenario-rules`)으로 미리 불러오고, 진입 스킬이 `~/.claude/skills/bgt-check-scenario-rules` 경로를 쓴다. 플러그인 스킬이 되면 이름(`team-bgt:` 접두)과 경로가 바뀌므로 함께 사용자 폴더에 둔다.
- 플러그인 로더는 `tools/` 를 읽지 않으므로 이중 등록되지 않는다.

아래 PowerShell 스크립트를 **그대로 1회 실행**하라(문구 변경 금지).

```powershell
$plugin = Join-Path $env:USERPROFILE ".claude\plugins\marketplaces\team-bgt"
$src = Join-Path $plugin "tools\check-scenario"
$dst = Join-Path $env:USERPROFILE ".claude"

if (-not (Test-Path $src)) {
  Write-Output "설치 실패: 플러그인에서 check-scenario 원본을 찾을 수 없습니다 -> $src"
  Write-Output "team-bgt 플러그인을 업데이트한 뒤 다시 실행하세요."
  return
}

$ver = "unknown"
$manifest = Join-Path $plugin ".claude-plugin\plugin.json"
if (Test-Path $manifest) { $ver = (Get-Content $manifest -Raw | ConvertFrom-Json).version }

$mode = if (Test-Path (Join-Path $dst "skills\bgt-check-scenario")) { "업데이트" } else { "설치" }

# 스킬 2개는 폴더 미러링(스테일 파일 제거), 에이전트는 bgt-check-scenario-* 3개만 덮어쓴다. 그 밖 파일은 건드리지 않는다.
$failed = $false
foreach ($s in @('bgt-check-scenario','bgt-check-scenario-rules')) {
  robocopy (Join-Path $src "skills\$s") (Join-Path $dst "skills\$s") /MIR /NFL /NDL /NJH /NJS /NP | Out-Null
  if ($LASTEXITCODE -ge 8) { $failed = $true }
}
robocopy (Join-Path $src "agents") (Join-Path $dst "agents") "bgt-check-scenario-*.md" /NFL /NDL /NJH /NJS /NP | Out-Null
if ($LASTEXITCODE -ge 8) { $failed = $true }
$global:LASTEXITCODE = 0   # robocopy 는 정상 복사에도 1을 반환한다

if ($failed) {
  Write-Output "$mode 실패: 복사 중 오류가 발생했습니다. $dst 쓰기 권한을 확인하세요."
  return
}
Write-Output "$mode 완료: 스킬 2개·에이전트 3개 -> $dst  (team-bgt v$ver)"

# 사람마다 다른 계정 파일은 없을 때만 예시를 깐다(기존 파일은 덮지 않는다)
$cfg = Join-Path $env:USERPROFILE ".bgt-qa"
$acc = Join-Path $cfg "qa-accounts.md"
if (Test-Path $acc) {
  Write-Output "계정 파일 유지: $acc"
} else {
  New-Item -ItemType Directory -Force $cfg | Out-Null
  Copy-Item (Join-Path $src "qa-accounts.example.md") $acc
  Write-Output "계정 파일 생성: $acc  <- 본인 테스트 계정·수신 연락처로 채우세요"
}

if (-not (Get-Command npx -ErrorAction SilentlyContinue)) {
  Write-Output "주의: npx(Node.js)가 없습니다. 페르소나 브라우저(@playwright/mcp)가 뜨지 않으니 Node.js 를 설치하세요."
}
```

실행 후:

- 결과 메시지를 **그대로** 사용자에게 전달한다.
- **재시작 안내를 덧붙인다**: 에이전트는 세션 시작 때 읽히므로 Claude Code 를 재시작해야 페르소나가 잡힌다.
- '계정 파일 생성'이 나왔으면 `<>` 자리(요청자·결재자 1·결재자 2 ID와 이름, 수신 이메일·휴대폰)를 채우라고 안내한다. 수신 연락처는 DEV 메일 화이트리스트에 있는 값만 된다. 비밀번호는 이 파일에 쓰지 않는다 — 첫 실행 때 물어보고 `qa-secrets.env` 로 만든다.
- 스킬 2개 폴더는 **통째 교체**된다. 사용자 폴더에서 직접 고친 내용은 사라지므로, 고칠 것은 team-bgt 레포의 `tools/check-scenario/` 에서 고쳐 PR 한다.
- 플러그인을 업데이트한 뒤에는 이 커맨드를 **다시 실행**해야 최신본이 깔린다.
- Windows 전용이다. 브라우저는 Chrome 을 쓴다.
