---
name: bgt-menu-db
description: ASIS(PMS/TEMS/MPOST) 화면 레지스트리와 PMX(cst·bgt) 메뉴를 개발 DB에서 직접 조회해 화면 코드·화면 url·메뉴 path를 돌려준다. docs/ASIS_메뉴.md·docs/PMX_메뉴.md 스냅샷을 대신한다. Use when another skill or the user needs an ASIS screen code/URL from a menu name·breadcrumb, a PMX menu url/mnuId/메뉴 path from a 화면 폴더·메뉴명, or "이 메뉴 url 뭐야", "화면 코드로 메뉴 path 찾아줘".
---

# 메뉴·화면 DB 조회 (bgt-menu-db)

`docs/ASIS_메뉴.md`·`docs/PMX_메뉴.md` 는 오래된 스냅샷이라 쓰지 않는다. 같은 원본 테이블을 개발 DB에서 직접 읽는다(SELECT 전용).

## 실행

```bash
bash "${CLAUDE_SKILL_DIR}/menu-db.sh" asis <키워드>   # ASIS 화면 (PMSPLUS.HJPTL005)
bash "${CLAUDE_SKILL_DIR}/menu-db.sh" pmx  <키워드>   # PMX 메뉴 (PMX.TB_COM_MENU_M + TB_COM_PRGM_MST)
```

- 키워드는 부분일치(대소문자 무시). 공백이 들어가도 된다(`asis 도급내역 집계표`).
  - `asis`: `SCREEN_ID`·`TLIST_ID`·`SCREEN_NM`·`SCREEN_URL` 중 하나에 걸리면 반환.
  - `pmx`: `MNU_ID`·`MNU_NM`·`URL`·`PRGM_ID` 중 하나에 걸리면 반환(`SYS_CD='PMX'` 만).
- 메뉴 breadcrumb(`PMS > 도급 관리 > 도급내역 집계표`)는 **마지막 화면명**으로 조회하고, 결과의 `MENU_PATH` 로 상위 경로가 맞는 행을 고른다.
- 결과는 최대 100건. 100건이 나오면 키워드를 좁혀 다시 조회한다.

## 출력 컬럼

| 모드 | 컬럼 |
| --- | --- |
| asis | `TLIST_ID`, `SYSTEM_ID`, `SCREEN_ID`(화면 코드 = PMS 소스 폴더명), `PSCREEN_ID`, `SCREEN_NM`, `SCREEN_URL`(웹 화면 경로, WinForms 는 빈 값), `CLASSNAME`(MPOST WinForms 클래스), `USE_YN`, `MENU_PATH` |
| pmx | `MNU_ID`(mnuId), `MNU_NM`, `URL`(화면 url, 예 `bgt/cm/cntrct-ctrt/cntrct-ctrt-lst`·`cst/at/attendance-cwms`), `USE_YN`, `UPPR_MNU_ID`, `PRGM_ID`, `MENU_PATH`(루트 제외) |

- PMX `URL` 은 `TB_COM_PRGM_MST.URL` 우선, 없으면 `TB_COM_MENU_M.MNU_URL`(bgt 화면은 MNU_URL 이 null 이다).
- 결과 0건이면 "메뉴 미등록"으로 본다. 메뉴명에는 `(SP2)`·`#`·`[ ]` 같은 개발 접두어가 붙어 있을 수 있다.

## 처음 쓸 때 (접속정보)

접속정보는 공개 레포에 두지 않고 사람마다 `~/.claude/bgt-key.properties` 에 둔다. 파일이 없으면 스크립트가 형식을 안내하고 종료한다(exit 3) — 그때는 사용자에게 아래 파일을 만들어 달라고 요청한다(값은 팀 내부 공유본 사용).

```properties
url=jdbc:oracle:thin:@<host>:<port>/<service>
asis.user=
asis.password=
pmx.user=
pmx.password=
```

- `*.password` 값은 평문 대신 `ENC(...)` 로 둘 수 있다(공유본은 암호화본). 복호화 키는 파일·레포 밖 **사용자 환경변수 `BGT_DB_KEY`**(팀 패스프레이즈, 메신저가 아닌 경로로 전달)이고 스크립트가 알아서 푼다. `NO_KEY`(환경변수 없음)·`BAD_KEY`(키 불일치)로 끝나면(exit 3) DB 접속을 시도하지 않은 것이다 — 재시도하지 말고 사용자에게 키 등록을 요청한다(등록 후 터미널·Claude Code 재시작).
- 평문 값을 암호화: `powershell -File bgt-db-crypt.ps1`(파일의 평문 `*.password` 를 제자리에서 `ENC(...)` 로 바꾼다). 다른 스크립트에서 값이 필요하면 `-Get <키>` 로 받아 변수·환경변수로만 넘기고 출력하지 않는다.

- java 는 `JAVA_HOME` → PATH → `~/.jdks/*` 순으로 찾는다(JDK 11+). ojdbc 는 bgt-be gradle 캐시(`~/.gradle/caches/.../com.oracle.database.jdbc`)에서 찾는다 — 없으면 bgt-be 를 한 번 빌드한다.
- 쓰기(INSERT/UPDATE/DELETE 등) 쿼리는 이 스킬로 실행하지 않는다.
