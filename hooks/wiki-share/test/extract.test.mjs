import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildPrompt, commitSlice, isCommitCommand, newCommits, parseCandidates, runExtract, workspaceRoot } from '../extract.mjs';
import { closedUrl, fakeServer, runNode, tmpDir } from './helpers.mjs';

const POST = fileURLToPath(new URL('../hook-post-tool.mjs', import.meta.url));
const SRC = 'src/pages/cm/a/index.tsx';
const FE_FILE = `bgt-fe/${SRC}`;
const J = JSON.stringify;
const OTHER = 'other <other@x.test>';

// 임시 git 저장소. commit(파일, 내용, 메시지, 작성자) 는 커밋 해시를 돌려준다
function gitRepo(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const g = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  if (!fs.existsSync(path.join(dir, '.git'))) {
    g('init', '-q');
    g('config', 'user.email', 'me@x.test');
    g('config', 'user.name', 'me');
    g('config', 'commit.gpgsign', 'false');
  }
  const commit = (file, body, msg, author) => {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), body);
    g('add', '-A');
    g('commit', '-q', '-m', msg, ...(author ? ['--author', author] : []));
    return g('rev-parse', 'HEAD');
  };
  return { g, commit };
}

// BGT 작업 폴더(bgt-fe 저장소: 남의 커밋 1 + 내 커밋 1)와 위키 사본을 갖춘 임시 환경
function env() {
  const data = tmpDir();
  const root = tmpDir();
  const fe = path.join(root, 'bgt-fe');
  const repo = gitRepo(fe);
  const base = repo.commit(SRC, 'export const a = 1;\n', '처음', OTHER);
  const mine = repo.commit(SRC, 'export const a = 1;\nexport function save() { /* 삭제행 포함 */ }\n', '저장에 삭제행 포함');
  const dir = path.join(data, 'wiki', '_attach');
  fs.mkdirSync(path.join(dir, 'p'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'index.json'), J({ files: { [FE_FILE]: ['aaa'] }, ids: {}, pages: { aaa: { path: 'bgt-fe/fe-codebase/screens/cm/a.md', hash: 'h' } } }));
  fs.writeFileSync(path.join(dir, 'p', 'aaa.txt'), '[위키 메모] bgt-fe/fe-codebase/screens/cm/a.md\n### 화면 규칙\n- 규칙\n### 함정\n- 이미 있는 함정');
  return { data, cwd: root, fe, repo, base, mine };
}
const CAND = { kind: 'code', page: 'bgt-fe/fe-codebase/screens/cm/a.md', section: '함정', text: '저장은 삭제행을 포함해야 한다', evidence: '`bgt-fe/src/pages/cm/a/index.tsx#save`' };
const logLines = (data) => fs.readFileSync(path.join(data, 'log', 'extract.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const stateFile = (data) => path.join(data, 'extract', 'commits.json');

test('isCommitCommand: 셸 도구의 git commit·push 만 고른다', () => {
  for (const c of ['git commit -m "x"', 'cd bgt-fe && git commit -m x', 'git -C bgt-be push origin HEAD', 'git add -A; git commit -m x', 'git push'])
    assert.equal(isCommitCommand('Bash', { command: c }), true, c);
  assert.equal(isCommitCommand('PowerShell', { command: 'git commit -m x' }), true);
  for (const c of ['git status', 'git log --oneline', 'echo commit', 'npm run push', 'git diff; echo push'])
    assert.equal(isCommitCommand('Bash', { command: c }), false, c);
  assert.equal(isCommitCommand('Read', { command: 'git commit' }), false);
  assert.equal(isCommitCommand('Bash', {}), false);
  assert.equal(isCommitCommand('Bash', null), false);
});

test('workspaceRoot: bgt-fe·bgt-be 를 품은 폴더를 찾는다', () => {
  const { cwd } = env();
  assert.equal(workspaceRoot(cwd), cwd);
  assert.equal(workspaceRoot(path.join(cwd, 'bgt-fe', 'src')), cwd);
  assert.equal(workspaceRoot('D:\\work\\bgt\\bgt-be'), 'D:\\work\\bgt');
  assert.equal(workspaceRoot(tmpDir()), null);
  assert.equal(workspaceRoot(undefined), null);
});

test('newCommits: 기록이 없으면 방금 커밋만, 있으면 그 뒤의 내 커밋만(남의 커밋 제외) 오래된 순으로', () => {
  const e = env();
  assert.deepEqual(newCommits(e.fe), { head: e.mine, shas: [e.mine] });
  assert.deepEqual(newCommits(e.fe, e.mine), { head: e.mine, shas: [] });
  const theirs = e.repo.commit('src/b.ts', 'b', '남의 커밋', OTHER);
  assert.deepEqual(newCommits(e.fe, e.mine), { head: theirs, shas: [] });
  const second = e.repo.commit('src/c.ts', 'c', '둘째');
  const third = e.repo.commit('src/d.ts', 'd', '셋째');
  assert.deepEqual(newCommits(e.fe, e.mine), { head: third, shas: [second, third] });
  assert.deepEqual(newCommits(e.fe, '0'.repeat(40)).shas, [third]); // 모르는 해시면 방금 커밋만
});

test('commitSlice: 커밋 메시지·diff 와 src 아래 바뀐 파일을 저장소 접두어와 함께 준다', () => {
  const e = env();
  const doc = e.repo.commit('docs/메모.md', '문서', '문서만');
  const s = commitSlice(e.fe, 'bgt-fe', [e.mine, doc]);
  assert.deepEqual(s.files, [FE_FILE]);
  assert.ok(s.text.includes('저장에 삭제행 포함'));
  assert.ok(s.text.includes('+export function save()'));
  assert.ok(s.text.includes(`bgt-fe 커밋 ${e.mine.slice(0, 10)}`));
  assert.ok(!s.text.includes('메모.md'));
});

test('buildPrompt 는 날짜·저장소 위치·바뀐 파일·관련 페이지·커밋을 넣는다', () => {
  const p = buildPrompt({ root: 'D:/work/bgt', commits: '커밋본문ZZ', files: [FE_FILE], today: '2026-12-11', pages: [{ path: 'bgt-fe/fe-codebase/screens/cm/a.md', sections: ['화면 규칙', '함정'], excerpt: '발췌본문YY' }] });
  for (const s of ['오늘 날짜: 2026-12-11', 'D:/work/bgt', FE_FILE, 'bgt-fe/fe-codebase/screens/cm/a.md', '화면 규칙, 함정', '발췌본문YY', '커밋본문ZZ', '출력은 JSON 배열 하나만',
    '사실의 원천은 코드다', 'Read 도구로', '서버가 근거로 페이지를 찾는다', 'biz 는 발췌 끝의 "관련 업무 페이지"에 나온 경로 중 맞는 것', '특정 날짜 기준', '비밀번호·접속정보·내부 IP·메일 주소·개인 이름은 쓰지 마라'])
    assert.ok(p.includes(s), s);
  assert.ok(buildPrompt({ root: 'r', commits: 'c', files: [], today: '2026-12-11', pages: [] }).includes('## 관련 페이지와 이미 있는 메모\n없음'));
});

test('parseCandidates 는 코드 근거가 있는 code·biz 만 남기고, 빠진 백틱을 채운다', () => {
  const bare = { kind: 'biz', page: null, section: null, text: '업무 규칙', evidence: 'bgt-be/src/main/java/A.java#run 과 `bgt-fe/src/a.ts#save`' };
  const out = parseCandidates('설명…\n```json\n' + J([CAND, bare, { kind: 'db', text: 't', evidence: '`bgt-be/src/x.xml#sel`' }, { kind: 'biz', text: '결정', evidence: '대화에서 정함' }, { kind: 'code', text: '', evidence: 'e' }, 'x']) + '\n```\n끝');
  assert.deepEqual(out, [CAND, { ...bare, evidence: '`bgt-be/src/main/java/A.java#run` 과 `bgt-fe/src/a.ts#save`' }]);
  assert.deepEqual(parseCandidates('없음'), []);
  assert.deepEqual(parseCandidates('[]'), []);
  assert.deepEqual(parseCandidates('[{"kind":'), []);
  assert.deepEqual(parseCandidates(undefined), []);
});

test('runExtract: 새 커밋의 후보를 서버로 보내고, 새 커밋이 없으면 모델을 부르지 않는다', async () => {
  const srv = await fakeServer();
  const e = env();
  let calls = 0;
  let seen = '';
  let seenDir = '';
  const runModel = async (prompt, dir) => (calls++, (seen = prompt), (seenDir = dir), { text: J([CAND]), usage: { input_tokens: 10 } });
  const opts = { cwd: path.join(e.cwd, 'bgt-fe'), data: e.data, server: srv.url, runModel };
  try {
    assert.deepEqual(await runExtract(opts), { status: 'done', candidates: 1 });
    assert.equal(calls, 1);
    assert.equal(seenDir, e.cwd);
    assert.ok(seen.includes('이미 있는 함정') && seen.includes('+export function save()') && seen.includes(FE_FILE));
    const got = srv.state.memo[0];
    assert.equal(got.text, CAND.text);
    assert.equal(got.session, `commit:${e.mine.slice(0, 10)}`);
    assert.match(got.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(got.author.length > 0);
    assert.deepEqual((await runExtract(opts)).status, 'nothing'); // push 처럼 HEAD 가 그대로일 때
    assert.equal(calls, 1);
    e.repo.commit('src/b.ts', 'b', '남의 커밋', OTHER);
    assert.deepEqual((await runExtract(opts)).status, 'nothing');
    e.repo.commit(SRC, 'export const a = 2;\n', '둘째');
    assert.equal((await runExtract(opts)).status, 'done');
    assert.equal(calls, 2);
    assert.ok(seen.includes('둘째') && !seen.includes('저장에 삭제행 포함')); // 새 커밋만 본다
    const log = logLines(e.data);
    assert.equal(log.length, 2);
    assert.equal(log[0].candidates, 1);
    assert.deepEqual(log[0].commits, [e.mine.slice(0, 10)]);
    assert.deepEqual(log[0].usage, { input_tokens: 10 });
  } finally {
    srv.close();
  }
});

test('runExtract: 이미 본 커밋은 브랜치를 오가도 다시 보지 않는다', async () => {
  const e = env();
  let calls = 0;
  const opts = { cwd: e.cwd, data: e.data, server: await closedUrl(), runModel: async () => (calls++, { text: '[]' }) };
  await runExtract(opts);
  const st = JSON.parse(fs.readFileSync(stateFile(e.data), 'utf8'));
  fs.writeFileSync(stateFile(e.data), J({ ...st, heads: {} })); // 다른 브랜치에 다녀온 것처럼 기준점을 잃는다
  assert.equal((await runExtract(opts)).status, 'nothing');
  assert.equal(calls, 1);
});

test('runExtract: src 밖만 바꾼 커밋은 모델을 부르지 않는다', async () => {
  const e = env();
  let calls = 0;
  const opts = { cwd: e.cwd, data: e.data, server: await closedUrl(), runModel: async () => (calls++, { text: '[]' }) };
  await runExtract(opts);
  e.repo.commit('README.md', '문서', '문서만');
  assert.equal((await runExtract(opts)).status, 'nothing');
  assert.equal(calls, 1);
});

test('runExtract: 잠겨 있으면 건너뛰고 기록을 건드리지 않는다', async () => {
  const e = env();
  fs.mkdirSync(path.join(e.data, 'extract'), { recursive: true });
  fs.writeFileSync(path.join(e.data, 'extract', 'commit.lock'), '');
  let calls = 0;
  const r = await runExtract({ cwd: e.cwd, data: e.data, server: await closedUrl(), runModel: async () => (calls++, { text: '[]' }) });
  assert.deepEqual([r.status, calls], ['busy', 0]);
  assert.equal(fs.existsSync(stateFile(e.data)), false);
});

test('runExtract: 서버가 꺼져 있으면 outbox 에 쌓는다', async () => {
  const e = env();
  const r = await runExtract({ cwd: e.cwd, data: e.data, server: await closedUrl(), runModel: async () => ({ text: J([CAND]) }) });
  assert.equal(r.status, 'done');
  const files = fs.readdirSync(path.join(e.data, 'outbox'));
  assert.equal(files.length, 1);
  assert.equal(JSON.parse(fs.readFileSync(path.join(e.data, 'outbox', files[0]), 'utf8')).items[0].text, CAND.text);
});

test('runExtract: 모델이 실패해도 던지지 않고 잠금을 풀며, 다음에 같은 커밋을 다시 본다', async () => {
  const e = env();
  const base = { cwd: e.cwd, data: e.data, server: await closedUrl() };
  const r = await runExtract({ ...base, runModel: async () => { throw new Error('boom'); } });
  assert.equal(r.status, 'error');
  assert.equal(fs.existsSync(path.join(e.data, 'extract', 'commit.lock')), false);
  let calls = 0;
  await runExtract({ ...base, runModel: async () => (calls++, { text: '[]' }) });
  assert.equal(calls, 1);
});

test('runExtract: BGT 작업 폴더가 아니면 모델을 부르지 않는다', async () => {
  const e = env();
  let calls = 0;
  const r = await runExtract({ cwd: tmpDir(), data: e.data, server: await closedUrl(), runModel: async () => (calls++, { text: '[]' }) });
  assert.deepEqual([r.status, calls], ['skipped', 0]);
});

test('hook-post-tool: git commit 뒤에만 추출을 띄운다', async () => {
  // 남의 커밋만 있는 저장소라, 띄워진 추출은 모델을 부르지 않고 기록 파일만 남긴다
  const data = tmpDir();
  const root = tmpDir();
  const repo = gitRepo(path.join(root, 'bgt-fe'));
  repo.commit(SRC, 'a', '처음', OTHER);
  repo.commit('src/b.ts', 'b', '둘째', OTHER);
  const envv = { BGT_WIKI_DATA: data, BGT_WIKI_SERVER: await closedUrl(), BGT_WIKI_EXTRACT: '' };
  const input = (command, cwd = root) => J({ session_id: 's1', cwd, tool_name: 'Bash', tool_input: { command } });
  const wait = async (ms) => {
    for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) if (fs.existsSync(stateFile(data))) return true;
    return false;
  };
  for (const [extra, inp] of [[{}, input('git status')], [{}, input('git commit -m x', tmpDir())], [{ BGT_WIKI_EXTRACT: '1' }, input('git commit -m x')]]) {
    const r = await runNode(POST, [], { ...envv, ...extra }, inp);
    assert.deepEqual([r.status, r.stdout], [0, '']);
  }
  assert.equal(await wait(1500), false);
  const r = await runNode(POST, [], envv, input('git commit -m x'));
  assert.deepEqual([r.status, r.stdout], [0, '']);
  assert.equal(await wait(8000), true);
});

test('claudeArgs: 프로젝트 설정·플러그인·MCP 를 싣지 않고 작업 폴더만 읽게 한다', async () => {
  const { claudeArgs } = await import('../extract.mjs');
  const a = claudeArgs('C:/data dir/extract-settings.json', 'C:/work space/bgt');
  const joined = a.join(' ');
  for (const s of ['-p', '--model haiku', '--output-format json', '--tools "Read,Grep,Glob"', '--no-session-persistence', '--setting-sources local', '--strict-mcp-config', '--no-chrome',
    '--settings "C:/data dir/extract-settings.json"', '--add-dir "C:/work space/bgt"', '--system-prompt "'])
    assert.ok(joined.includes(s), s);
  assert.ok(/^[\x20-\x7e]+$/.test(joined), '명령줄 인자는 ASCII 만(Windows 코드페이지)');
  assert.throws(() => claudeArgs('s.json', 'C:/a"b'));
});
