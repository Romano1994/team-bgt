# team-bgt

BGT 팀 공용 Claude Code / Codex 플러그인.

## 구조

```
team-bgt/
├── .claude-plugin/
│   └── plugin.json      # 매니페스트 + 의존성(superpowers, ponytail)
├── .codex-plugin/
│   └── plugin.json      # Codex CLI/Desktop용 매니페스트
├── .agents/plugins/
│   └── marketplace.json # Codex marketplace 정의
├── agents/              # 구현·검증 서브에이전트
├── commands/            # 슬래시 명령
│   ├── setup-cc         # 터미널 'cc' → claude 별칭 설치
│   ├── setup-rules      # rules/ → 프로젝트 .claude/rules/ 복사·갱신
│   ├── setup-reference-pic # tools/reference-pic 빌드·설치(시작 프로그램 등록)
│   └── setup-check-scenario # tools/check-scenario → ~/.claude 스킬·에이전트 설치
├── tools/
│   ├── reference-pic/   # 화면에 그려 입력창에 붙이는 트레이 앱 소스(복제본 — 원본은 reference-pic 레포)
│   └── check-scenario/  # /bgt-check-scenario 스킬 2개·페르소나 에이전트 3개 원본(로더 미인식 — setup-check-scenario 로 설치)
├── rules/               # 개발·UIUX 표준 배포 원본(로더 미인식 — setup-rules 로 프로젝트에 복사)
│   ├── develop/         #   00-core(상시) + A화면/B기능/C API/D워크플로 케이스
│   └── UIUX/            #   00-core(상시) + 01 토큰/02 레이아웃/03 화면패턴/04 컴포넌트
├── hooks/               # Stop 훅(fe 검증 게이트 · compact 리마인더)
└── skills/              # 슬래시 스킬
    ├── cst-feature-finder
    ├── feature-finder
    ├── migrate-asis-to-bgt
    ├── migrate-feature-asis-to-bgt
    ├── pms-screen-finder
    ├── standard-verify
    ├── standard-refactor
    ├── uiux-standard-finder
    ├── uiux-guide
    ├── grill-me
    ├── commit                  # 커밋 가드는 인라인(plain git), 하드차단 훅은 skills/commit/hooks/pre-commit
    └── team-bgt-commit         # 플러그인 레포 자체 커밋/버전올려 push(fe/be 소스 커밋 아님)
```

### agents

| 에이전트 | 역할 |
|---|---|
| `bgt-fe-implementer` / `bgt-be-implementer` | fe/be 구현(Write/Edit). 무거운 읽기를 격리 컨텍스트에 가두고 메인엔 요약·API 계약만 반환 |
| `bgt-fe-verifier` / `bgt-be-verifier` | fe/be 변경을 표준·포맷·과잉설계 관점에서 검증(읽기 전용, 턴 종료 시) |
| `uiux-verifier` | `.claude/rules/UIUX/` 표준과 정적 대조(읽기 전용) |
| `codebase-locator` | 편집 전 수정 대상 위치를 확정하는 조회 전용 에이전트 |

### skills

| 스킬 | 설명 |
|---|---|
| `cst-feature-finder` | cst 프로젝트에서 특정 기능이 구현된 화면(파일·메뉴 path)을 찾음 |
| `feature-finder` | cst·bgt 양쪽에서 기능 구현 화면(경로·url·메뉴 path)을 함께 찾음 |
| `pms-screen-finder` | PMS 메뉴 path 또는 화면 코드로 로컬 화면 패키지 경로를 찾음 |
| `migrate-asis-to-bgt` | PMS/TEMS ASIS 화면을 UI·기능 1:1로 유지하며 BGT로 이관 |
| `migrate-feature-asis-to-bgt` | ASIS 화면의 특정 기능을 기존 BGT 화면에 기능 단위로 이식(migrate 후속) |
| `standard-verify` | 화면 단위로 fe/be/uiux verifier 3종을 돌려 `docs/verifier`에 간략 표준 검사 보고서 생성(읽기 전용) |
| `standard-refactor` | `standard-verify` 보고서의 위반 항목을 implementer에 위임해 수정(ID 지정 또는 전체, 재검증 없음) |
| `uiux-standard-finder` | UI 항목이 원본 UIUX 표준 PDF의 몇 페이지·어느 섹션에 나오는지 한 줄로 짚음(위치만) |
| `uiux-guide` | UI/UX 질문에 권장안을 답하되 근거는 원본 UIUX 표준 PDF의 footer 페이지로 인용(읽기 전용 자문) |
| `grill-me` | 계획·설계를 결정 트리 단위로 끝까지 캐물어 검증 |
| `commit` | fe/be 변경을 컨벤션 한국어 메세지로 커밋(민감파일 차단·문서확인·ponytail 리뷰) |
| `team-bgt-commit` | 플러그인 레포 자체를 커밋하고, 승인 시 origin/main pull→최신 version+patch→push(무관 매뉴얼 문서는 되물음) |

### commands

| 명령 | 설명 |
|---|---|
| `/setup-cc` | 터미널에서 `cc`만 입력하면 `claude`가 실행되도록 PowerShell 프로필($PROFILE, 유저 scope)에 별칭을 설치(멱등). 팀원이 1회 실행. Windows/PowerShell 전용. |
| `/setup-rules` | `rules/`(개발·UIUX 표준)를 **현재 프로젝트**의 `.claude/rules/` 로 복사·갱신(멱등, 덮어쓰기). 프로젝트마다 1회 + 플러그인 업데이트 후 재실행. |
| `/setup-reference-pic` | `tools/reference-pic` 를 빌드해 `%LOCALAPPDATA%\reference-pic` 에 설치하고 시작 프로그램에 등록(멱등, 로그인 시 자동 실행). 플러그인 업데이트 후 재실행해야 새 버전 반영. `uninstall` 인자로 해제. Windows 전용. |
| `/setup-check-scenario` | `tools/check-scenario`(시나리오 점검 스킬 2개·페르소나 에이전트 3개)를 `~/.claude/skills`·`~/.claude/agents` 로 설치·갱신하고, `~/.bgt-qa/qa-accounts.md` 가 없으면 예시를 깐다(멱등). 에이전트의 `mcpServers` 가 플러그인에선 무시돼 사용자 폴더 설치가 필요. 플러그인 업데이트 후 재실행. Windows 전용. |

> `tools/reference-pic/` 는 reference-pic 레포의 **복제본**이다. 여기서 고치지 말고 원본에서 고친 뒤 다시 복사해 PR 한다.

### rules

`rules/develop/`(개발 표준) · `rules/UIUX/`(UI/UX 표준)의 **배포 원본**이다. 플러그인 로더는 이 폴더를 읽지 않는다 — rules 자동 주입은 **프로젝트 디렉터리 전용 빌트인**이라 플러그인 컴포넌트로 존재하지 않는다.

`/setup-rules` 로 프로젝트에 복사해야 원래 동작이 그대로 산다:

- `paths:` frontmatter **없음**(`develop/00-core`·`UIUX/00-core`·`d-workflow/*`·README) → 세션 시작 시 상시 로드
- `paths:` **있음**(A/B/C 케이스·UIUX 01~04) → 매칭 파일을 도구가 건드릴 때 tool result 뒤에 **세션당 1회** 주입

> 훅으로 대신 주입하면 상시 층은 흉내내도 **글롭 조건부 주입은 재현되지 않는다**(훅에 그 트리거가 없다). 그래서 복사 방식을 쓴다.
> 설치·갱신 후에는 `/clear` 또는 재시작이 필요하다 — 룰 인덱스는 세션 시작 시점에 잡히므로 도중에 심은 룰은 그 세션에 주입되지 않는다.

### hooks

`hooks/bgt-fe-verify-gate.js` — Stop 훅. 대규모 fe 변경이 있으면 응답 직전 fe 검증 게이트를 자동 실행한다.

`hooks/compact-reminder.ps1` — Stop 훅. 컨텍스트 잔여량이 70% 이하로 떨어지면 응답 직전 `/compact` 를 권하는 알림을 띄운다(Windows/PowerShell 전용, 자동 compact는 아님).

`commit` 스킬은 민감파일 차단·문서확인을 SKILL.md 내 plain git으로 직접 수행한다(번들 스크립트 경로 의존 없음). 수동 커밋까지 하드 차단하려면 `skills/commit/hooks/pre-commit` 을 fe/be `.git/hooks` 에 설치한다(SKILL.md Setup 참고).

설치 시 `superpowers`(claude-plugins-official), `ponytail`(ponytail 마켓)이 함께 설치된다.
ponytail은 서드파티 마켓이므로 팀 배포 시 `ponytail` 마켓플레이스 등록이 선행돼야 한다.

## Codex 지원 범위

Codex CLI/Desktop은 `.codex-plugin/plugin.json`을 통해 `skills/`를 로드한다.

- 지원: `skills/*/SKILL.md` 기반 워크플로우
- Claude 전용: `.claude-plugin` dependencies, `agents/`, `commands/`, `hooks/`
- 의존 플러그인: Codex는 Claude의 `.claude-plugin/plugin.json` `dependencies`를 자동 설치하지 않는다. `superpowers`, `ponytail`은 Codex에서 별도 설치해야 한다.
- 주의: 일부 스킬 본문에 Claude 전용 툴명(예: `ponytail:ponytail-review`, AskUserQuestion, 서브에이전트명)이 남아 있다. Codex에서는 사용 가능한 도구 기준으로 대체 수행하거나 해당 단계가 제약될 수 있다.

## Claude 로컬 테스트

```
claude --plugin-dir ./team-bgt
```

## Claude 팀 설치 (마켓플레이스 배포 후)

```
/plugin marketplace add Romano1994/team-bgt
/plugin install team-bgt@team-bgt
```

자동 업데이트는 서드파티 마켓이라 기본 꺼짐이다. `/plugin` → Marketplaces → `team-bgt` → **Enable auto-update** 로 켜거나, settings.json 에 `team-settings.example.json` 처럼 `"autoUpdate": true` 를 넣는다. 세션 첫 메시지 후 백그라운드로 받고, 다음 세션(또는 `/reload-plugins`)부터 적용된다.

메뉴에 **Enable auto-update** 가 없으면 Claude Code 자체 자동 업데이트가 꺼진 상태다(`~/.claude.json` 의 `"autoUpdates": false` 또는 `DISABLE_AUTOUPDATER` 등 — `/doctor` 에 이유가 나온다). 이때는 플러그인 자동 업데이트도 통째로 꺼지고 `"autoUpdate": true` 도 무시되므로, settings.json `env` 에 `"FORCE_AUTOUPDATE_PLUGINS": "1"` 을 함께 넣는다(Claude Code 업데이트는 꺼진 채 플러그인만 켜짐).

## Codex CLI 설치

GitHub repo를 Codex marketplace로 등록한 뒤 플러그인을 설치한다. 이 repo의 `.agents/plugins/marketplace.json`이 `team-bgt` marketplace를 정의한다.

```
codex plugin marketplace add Romano1994/team-bgt --ref main
codex plugin add team-bgt@team-bgt
```

로컬 repo로 테스트할 때는 이 디렉토리를 marketplace로 등록한다.

```
codex plugin marketplace add C:\workspace\team-bgt
codex plugin add team-bgt@team-bgt
```

설치된 marketplace 이름은 `codex plugin marketplace list`로 확인한다. 플러그인 수정 후 Codex가 새 내용을 다시 읽게 하려면 version의 `+codex.*` suffix를 갱신한 뒤 다시 설치하고 새 스레드에서 테스트한다.

### Codex 의존 플러그인

`team-bgt` 설치만으로 `superpowers`, `ponytail`은 자동 설치되지 않는다.

`superpowers`가 Codex marketplace에 보이면 별도로 설치한다.

```
codex plugin add superpowers@openai-curated
```

`codex plugin list`에서 `superpowers@personal`처럼 다른 marketplace에만 보이면 해당 marketplace 이름으로 설치한다.

```
codex plugin add superpowers@personal
```

`ponytail`은 Claude marketplace 의존성으로만 선언돼 있다. Codex에서 같은 리뷰 단계를 쓰려면 `ponytail`을 Codex plugin marketplace로 별도 등록/포팅한 뒤 설치해야 한다. 설치 전에는 `commit` 스킬의 `ponytail:ponytail-review` 단계가 Codex에서 자동 실행되지 않는다.

## Codex Desktop 설치

Codex Desktop도 같은 플러그인 시스템을 사용한다. CLI에서 위 명령으로 marketplace와 플러그인을 설치하면 Desktop의 새 스레드에서 `team-bgt` 스킬을 사용할 수 있다.

