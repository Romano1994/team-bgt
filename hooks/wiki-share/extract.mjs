// 커밋 되먹임: 새로 커밋한 코드에서 위키에 남길 업무 로직·함정을 헤드리스 claude 로 뽑아 서버에 보낸다.
// hook-post-tool.mjs 가 git commit·push 뒤에 따로 띄운다: node extract.mjs <cwd>
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { lookup } from './attach-lookup.mjs';
import { DATA, EXTRACT_MODEL, SERVER, TIMEOUT_MS } from './config.mjs';
import { queueOutbox } from './sync.mjs';

const REPOS = ['bgt-fe', 'bgt-be'];
const MAX_COMMITS = 20;
const MAX_DIFF_CHARS = 60000;
const MAX_FILES = 100;
const MAX_PAGES = 6;
const MAX_CANDIDATES = 10;
const MAX_DONE = 1000;
const MODEL_TIMEOUT_MS = 5 * 60 * 1000;
const LOCK_STALE_MS = 10 * 60 * 1000;
const KINDS = new Set(['code', 'biz']);
const REF = /`bgt-(?:fe|be)\/[^`\s#]+#[A-Za-z_$][\w$]*`/;
const BARE_REF = /(?<!`)\b(bgt-(?:fe|be)\/[^\s`#]+#[A-Za-z_$][\w$]*)(?!`)/g;

const readJson = (f, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return fallback;
  }
};
const cut = (s, n) => (s.length > n ? s.slice(0, n) : s);
const git = (dir, args) =>
  execFileSync('git', ['-c', 'core.quotepath=false', ...args], { cwd: dir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }).trim();

// 셸 도구로 git commit·push 를 했는가(잘못 걸려도 새 커밋이 없으면 아무 일도 없다)
export function isCommitCommand(toolName, toolInput) {
  if (toolName !== 'Bash' && toolName !== 'PowerShell') return false;
  return typeof toolInput?.command === 'string' && /\bgit\b[^\n;&|]*\s(commit|push)(\s|$)/.test(toolInput.command);
}

// bgt-fe·bgt-be 를 품은 작업 폴더. 아니면 null
export function workspaceRoot(cwd) {
  if (typeof cwd !== 'string' || !cwd) return null;
  const m = cwd.match(/^(.*?)[\\/]bgt-(fe|be)([\\/]|$)/);
  if (m) return m[1];
  return REPOS.some((r) => fs.existsSync(path.join(cwd, r))) ? cwd : null;
}

// last(지난번에 본 HEAD) 뒤에 내가 쓴 커밋. 기록이 없거나 모르는 해시면 방금 커밋만 본다
export function newCommits(repoDir, last) {
  const head = git(repoDir, ['rev-parse', 'HEAD']);
  if (head === last) return { head, shas: [] };
  let base = 'HEAD~1';
  if (/^[0-9a-f]{40}$/.test(last || '')) {
    try {
      git(repoDir, ['cat-file', '-e', `${last}^{commit}`]);
      base = last;
    } catch {}
  }
  let email = '';
  try {
    email = git(repoDir, ['config', 'user.email']);
  } catch {}
  // 남의 커밋(pull·머지로 들어온 것)은 그 사람 PC 가 뽑는다
  const out = git(repoDir, ['log', '--no-merges', '--format=%H', '-n', String(MAX_COMMITS), ...(email ? ['-F', `--author=${email}`] : []), `${base}..HEAD`]);
  return { head, shas: out ? out.split('\n').reverse() : [] };
}

// 커밋들의 메시지·diff 와 바뀐 소스 파일(저장소 접두어 포함). src 밖(문서·설정)은 보지 않는다
export function commitSlice(repoDir, repo, shas) {
  const files = git(repoDir, ['show', '--name-only', '--format=', ...shas, '--', 'src']).split('\n').filter(Boolean);
  const text = git(repoDir, ['show', '--no-color', '--unified=3', `--format=### ${repo} 커밋 %h%n%s%n%b`, '--abbrev=10', ...shas, '--', 'src']);
  return { files: [...new Set(files)].map((f) => `${repo}/${f}`), text };
}

export function buildPrompt({ root, commits, files, pages, today }) {
  const pageText = pages.length
    ? pages.map((p) => `### ${p.path}\n섹션: ${p.sections.join(', ')}\n${p.excerpt}`).join('\n\n')
    : '없음';
  return `너는 BGT 프로젝트 팀 위키의 기록 담당이다. 아래 "이번 커밋"으로 코드에 들어간 내용 가운데, 다른 팀원이 나중에 알아야 할 사실만 뽑아라.
오늘 날짜: ${today}
코드 저장소 위치: ${root} (근거 경로 bgt-fe/…·bgt-be/… 는 이 폴더 아래다)

사실의 원천은 코드다. 커밋 메시지는 어디를 볼지 알려 주는 힌트일 뿐 근거가 아니다.

뽑을 것:
- code: 화면·API 하나에 속한 함정·규칙. 코드를 읽어도 바로 알기 어려운 것만(조용히 실패하는 조건, 순서 의존, 이름과 다른 동작 등).
- biz: 코드에 구현된 업무 로직 — 계산식, 검증·판정 조건, 상태가 바뀌는 조건, 화면을 가로지르는 업무 흐름. 업무 말로 쓴다(무엇이 언제 막히고, 어떻게 계산되는지).

뽑지 말 것: 무엇을 고쳤는지(변경 이력), 이름 변경·정리·포맷, 추측, 아래 "이미 있는 메모"에 있는 내용, 특정 날짜 기준의 데이터 상태, 코드로 확인할 수 없는 내용(DB 안의 값, 프로시저 본문, 회의에서 정한 것).
비밀번호·접속정보·내부 IP·메일 주소·개인 이름은 쓰지 마라.

모든 후보는 반드시 Read 도구로 근거 파일을 열어 그 심볼이 있고 지금 코드가 문장과 맞는지 확인해라. diff 만 보고 쓰지 마라. 확인하지 못했으면 내지 마라.
page 고르기: code 는 아래 관련 페이지 경로 중 맞는 것. 목록에 맞는 페이지가 없으면 null 로 내라(서버가 근거로 페이지를 찾는다). biz 는 발췌 끝의 "관련 업무 페이지"에 나온 경로 중 맞는 것, 없으면 null.

출력은 JSON 배열 하나만. 뽑을 것이 없으면 [] 만 출력해라. 각 항목:
{"kind":"code|biz","page":"<경로 또는 null>","section":"<code: 그 페이지의 섹션 이름 중 하나 · biz: null>","text":"<한 문장, 500자 이내, 한 줄>","evidence":"<백틱으로 감싼 \`bgt-fe/경로#심볼\` 또는 \`bgt-be/경로#심볼\`. 여러 개면 공백으로 띄운다>"}

## 이번 커밋에서 바뀐 파일
${files.length ? files.join('\n') : '없음'}

## 관련 페이지와 이미 있는 메모
${pageText}

## 이번 커밋
${commits}`;
}

// 모델 출력에서 JSON 배열을 꺼내, 코드 근거(\`저장소/경로#심볼\`)가 있는 것만 남긴다
export function parseCandidates(resultText) {
  if (typeof resultText !== 'string') return [];
  const fenced = resultText.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fenced ? fenced[1] : resultText;
  const a = body.indexOf('[');
  const b = body.lastIndexOf(']');
  if (a < 0 || b <= a) return [];
  let arr;
  try {
    arr = JSON.parse(body.slice(a, b + 1));
  } catch {
    return [];
  }
  if (!Array.isArray(arr)) return [];
  const str = (v) => typeof v === 'string' && v.trim().length > 0;
  return arr
    .filter((c) => c && typeof c === 'object' && KINDS.has(c.kind) && str(c.text) && str(c.evidence))
    // 모델이 백틱을 빼먹으면 서버가 근거로 읽지 못한다
    .map((c) => ({ kind: c.kind, page: str(c.page) ? c.page : null, section: str(c.section) ? c.section : null, text: c.text.trim(), evidence: c.evidence.trim().replace(BARE_REF, '`$1`') }))
    .filter((c) => REF.test(c.evidence))
    .slice(0, MAX_CANDIDATES);
}

// 헤드리스 claude 인자. 프로젝트 CLAUDE.md·사용자 설정·플러그인·MCP 를 싣지 않는다
// (실측: 다 실으면 호출당 입력 10만 토큰, 이렇게 하면 3천 토큰). shell:true 라 경로는 직접 따옴표로 감싼다.
export function claudeArgs(settingsPath, workspace) {
  if (/"/.test(settingsPath) || /"/.test(workspace)) throw new Error('경로에 따옴표가 있다');
  return [
    '-p', '--model', EXTRACT_MODEL, '--output-format', 'json', '--tools', '"Read,Grep,Glob"', '--no-session-persistence',
    '--setting-sources', 'local', '--strict-mcp-config', '--no-chrome',
    '--settings', `"${settingsPath}"`, '--add-dir', `"${workspace}"`,
    '--system-prompt', '"You are the record keeper of a team wiki. Follow the prompt exactly and output only what it asks for."',
  ];
}

// 헤드리스 claude 실행. 읽기 전용 도구만 주고, 훅을 끄고(재귀 방지), 세션을 남기지 않는다
export function runClaude(prompt, workspace, data = DATA) {
  return new Promise((resolve, reject) => {
    const settings = path.join(data, 'extract-settings.json');
    const neutral = path.join(data, 'extract', 'cwd'); // 빈 폴더에서 띄워 프로젝트 지침이 실리지 않게 한다
    fs.mkdirSync(neutral, { recursive: true });
    fs.writeFileSync(settings, JSON.stringify({ disableAllHooks: true }));
    // Windows 에서 claude 는 .cmd 라 셸을 거친다
    const child = spawn('claude', claudeArgs(settings, workspace), { cwd: neutral, shell: true, windowsHide: true, env: { ...process.env, BGT_WIKI_EXTRACT: '1' } });
    let stdout = '';
    const timer = setTimeout(() => child.kill(), MODEL_TIMEOUT_MS);
    child.stdout.on('data', (c) => (stdout += c));
    child.on('error', (e) => (clearTimeout(timer), reject(e)));
    child.on('close', (code) => {
      clearTimeout(timer);
      try {
        const j = JSON.parse(stdout);
        if (j.is_error) return reject(new Error(String(j.result).slice(0, 200)));
        resolve({ text: j.result, usage: { ...j.usage, cost_usd: j.total_cost_usd, turns: j.num_turns } });
      } catch {
        reject(new Error(`claude exit ${code}: ${stdout.slice(0, 200)}`));
      }
    });
    child.stdin.end(prompt);
  });
}

async function postCandidates(server, items) {
  const results = [];
  for (let i = 0; i < items.length; i += 20) {
    const res = await fetch(`${server}/memo`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ items: items.slice(i, i + 20) }), signal: AbortSignal.timeout(TIMEOUT_MS * 3) });
    if (!res.ok) throw new Error(`memo ${res.status}`);
    results.push(...(await res.json()).results.map((r) => r.status));
  }
  return results;
}

export async function runExtract({ cwd, data = DATA, server = SERVER, runModel = (p, d) => runClaude(p, d, data) }) {
  const root = workspaceRoot(cwd);
  if (!root) return { status: 'skipped' };
  const dir = path.join(data, 'extract');
  const lock = path.join(dir, 'commit.lock');
  const stateFile = path.join(dir, 'commits.json');
  const started = Date.now();
  // 한 번에 하나만. 도는 중에 온 커밋은 다음 커밋·푸시 때 함께 본다
  try {
    if (Date.now() - fs.statSync(lock).mtimeMs < LOCK_STALE_MS) return { status: 'busy' };
  } catch {}
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(lock, '');
  const log = (entry) => {
    const logDir = path.join(data, 'log');
    fs.mkdirSync(logDir, { recursive: true });
    fs.appendFileSync(path.join(logDir, 'extract.jsonl'), JSON.stringify({ ts: new Date().toISOString(), ms: Date.now() - started, ...entry }) + '\n');
  };
  let commits = [];
  try {
    // heads: 저장소별로 지난번에 본 HEAD · done: 이미 본 커밋(브랜치를 오가도 다시 보지 않게)
    const state = readJson(stateFile, {});
    const heads = { ...state.heads };
    const done = new Set(state.done || []);
    const texts = [];
    const files = [];
    const seen = [];
    for (const repo of REPOS) {
      const repoDir = path.join(root, repo);
      if (!fs.existsSync(path.join(repoDir, '.git'))) continue;
      const n = newCommits(repoDir, heads[repoDir]);
      heads[repoDir] = n.head;
      const shas = n.shas.filter((s) => !done.has(s));
      if (!shas.length) continue;
      seen.push(...shas);
      const s = commitSlice(repoDir, repo, shas);
      if (!s.files.length) continue;
      texts.push(s.text);
      files.push(...s.files);
      commits.push(...shas.map((x) => x.slice(0, 10)));
    }
    const save = () => fs.writeFileSync(stateFile, JSON.stringify({ heads, done: [...done, ...seen].slice(-MAX_DONE) }));
    if (!files.length) {
      save();
      return { status: 'nothing' };
    }
    const pages = lookup(data, { files, ids: [] }).slice(0, MAX_PAGES).flatMap((p) => {
      try {
        const excerpt = fs.readFileSync(path.join(data, 'wiki', '_attach', 'p', `${p.id}.txt`), 'utf8');
        return [{ path: p.path, sections: [...excerpt.matchAll(/^### (.+)$/gm)].map((m) => m[1]), excerpt }];
      } catch {
        return [];
      }
    });

    const today = new Date().toLocaleDateString('sv-SE'); // YYYY-MM-DD
    const prompt = buildPrompt({ root, commits: cut(texts.join('\n\n'), MAX_DIFF_CHARS), files: files.slice(0, MAX_FILES), pages, today });
    const { text, usage } = await runModel(prompt, root);
    const cands = parseCandidates(text).map((c) => ({ ...c, date: today, author: os.userInfo().username, session: `commit:${commits.join(',')}`.slice(0, 200) }));
    let results = [];
    if (cands.length) {
      try {
        results = await postCandidates(server, cands);
      } catch {
        queueOutbox(data, cands); // 서버가 꺼져 있으면 쌓아 두었다가 다음 동기화 때 보낸다
        results = cands.map(() => 'queued');
      }
    }
    save();
    log({ commits, chars: prompt.length, candidates: cands.length, results, usage });
    return { status: 'done', candidates: cands.length };
  } catch (e) {
    log({ commits, error: String(e?.message || e).slice(0, 300) });
    return { status: 'error' };
  } finally {
    fs.rmSync(lock, { force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cwd] = process.argv.slice(2);
  if (cwd && process.env.BGT_WIKI_EXTRACT !== '1') await runExtract({ cwd }).catch(() => {});
}
