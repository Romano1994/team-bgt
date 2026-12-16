import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { REMINDER, keysFromTool, lookup, renderAttach, resetSession } from '../attach-lookup.mjs';
import { serverFrom } from '../config.mjs';
import { closedUrl, runNode, tmpDir } from './helpers.mjs';

const POST = fileURLToPath(new URL('../hook-post-tool.mjs', import.meta.url));
const START = fileURLToPath(new URL('../hook-session-start.mjs', import.meta.url));
const FE_FILE = 'bgt-fe/src/pages/cm/a/index.tsx';

// pages: [{ id, path, text }], files/ids: 키 → id 배열
function fixture({ pages, files = {}, ids = {} }) {
  const data = tmpDir();
  const dir = path.join(data, 'wiki', '_attach');
  fs.mkdirSync(path.join(dir, 'p'), { recursive: true });
  const index = { files, ids, pages: {} };
  for (const p of pages) {
    index.pages[p.id] = { path: p.path, hash: p.hash || 'h1' };
    fs.writeFileSync(path.join(dir, 'p', `${p.id}.txt`), p.text);
  }
  fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify(index));
  return data;
}
const one = () => fixture({ pages: [{ id: 'aaa', path: 'bgt-fe/fe-codebase/screens/cm/a.md', text: '[위키 메모] bgt-fe/fe-codebase/screens/cm/a.md\n### 함정\n- 함정 하나' }], files: { [FE_FILE]: ['aaa'] }, ids: { PKG_BGT_X: ['aaa'] } });
const readInput = (file_path, extra = {}) => JSON.stringify({ session_id: 's1', tool_name: 'Read', tool_input: { file_path }, ...extra });

test('keysFromTool', () => {
  assert.deepEqual(keysFromTool('Read', { file_path: 'D:\\work\\bgt\\bgt-fe\\src\\pages\\cm\\a\\index.tsx' }).files, [FE_FILE]);
  assert.deepEqual(keysFromTool('Edit', { file_path: 'C:/x/.claude/worktrees/wiki-develop/bgt-be/src/main/java/A.java' }).files, ['bgt-be/src/main/java/A.java']);
  assert.ok(keysFromTool('Grep', { pattern: 'PKG_BGT_X\\.SP_Y' }).ids.includes('PKG_BGT_X'));
  assert.ok(keysFromTool('Bash', { command: 'rg TB_BGT_Y bgt-be' }).ids.includes('TB_BGT_Y'));
  assert.ok(keysFromTool('PowerShell', { command: 'Select-String TB_BGT_Y' }).ids.includes('TB_BGT_Y'));
  assert.deepEqual(keysFromTool('Read', {}), { files: [], ids: [] });
  assert.deepEqual(keysFromTool('Read', { file_path: 'C:/other/project/src/a.ts' }), { files: [], ids: [] });
  assert.deepEqual(keysFromTool('Read', null), { files: [], ids: [] });
  assert.deepEqual(keysFromTool('Bash', { command: 123 }), { files: [], ids: [] });
});

test('lookup 은 파일 경로와 DB 이름으로 페이지를 찾는다', () => {
  const data = one();
  assert.deepEqual(lookup(data, { files: [FE_FILE], ids: [] }), [{ id: 'aaa', path: 'bgt-fe/fe-codebase/screens/cm/a.md', hash: 'h1' }]);
  assert.equal(lookup(data, { files: [], ids: ['PKG_BGT_X', 'NOPE_NOPE'] }).length, 1);
  assert.deepEqual(lookup(data, { files: ['bgt-fe/src/none.ts'], ids: [] }), []);
  assert.deepEqual(lookup(tmpDir(), { files: [FE_FILE], ids: [] }), []); // 사본이 없어도 던지지 않는다
});

test('한 세션에 한 번, 메모가 바뀌면 다시, 초기화하면 다시', () => {
  const data = one();
  const keys = { files: [FE_FILE], ids: [] };
  assert.match(renderAttach(data, 's1', lookup(data, keys)), /^\[위키 메모\]/);
  assert.equal(renderAttach(data, 's1', lookup(data, keys)), '');
  assert.match(renderAttach(data, 's2', lookup(data, keys)), /^\[위키 메모\]/); // 다른 세션은 따로
  const idx = path.join(data, 'wiki', '_attach', 'index.json');
  fs.writeFileSync(idx, fs.readFileSync(idx, 'utf8').replace('"h1"', '"h2"'));
  assert.notEqual(renderAttach(data, 's1', lookup(data, keys)), '');
  assert.equal(renderAttach(data, 's1', lookup(data, keys)), '');
  resetSession(data, 's1');
  assert.notEqual(renderAttach(data, 's1', lookup(data, keys)), '');
});

test('한 번에 2페이지, 합쳐 9,000자까지', () => {
  const big = (id) => ({ id, path: `bgt-fe/fe-codebase/screens/${id}.md`, text: `[위키 메모] ${id}\n` + '가'.repeat(6000) });
  const data = fixture({ pages: [big('p1'), big('p2'), big('p3')], files: { [FE_FILE]: ['p1', 'p2', 'p3'] } });
  const out = renderAttach(data, 's1', lookup(data, { files: [FE_FILE], ids: [] }));
  assert.ok(out.length <= 9000, String(out.length));
  assert.ok(out.includes('[위키 메모] p1') && out.includes('[위키 메모] p2') && !out.includes('[위키 메모] p3'));
  assert.ok(out.includes('… (전체: bgt-fe/fe-codebase/screens/p1.md)'));
  // 못 붙인 세 번째는 다음 호출 때 붙는다
  assert.ok(renderAttach(data, 's1', lookup(data, { files: [FE_FILE], ids: [] })).includes('[위키 메모] p3'));
});

test('hook-post-tool: 메모가 있으면 additionalContext 로 내고, 서버가 꺼져 있어도 1초 안에 끝난다', async () => {
  const data = one();
  const env = { BGT_WIKI_DATA: data, BGT_WIKI_SERVER: await closedUrl(), BGT_WIKI_EXTRACT: '' };
  const r = await runNode(POST, [], env, readInput(`C:/workspace/bgt/${FE_FILE}`));
  assert.equal(r.status, 0);
  const out = JSON.parse(r.stdout);
  assert.equal(out.hookSpecificOutput.hookEventName, 'PostToolUse');
  assert.match(out.hookSpecificOutput.additionalContext, /^\[위키 메모\] bgt-fe\/fe-codebase\/screens\/cm\/a\.md/);
  assert.ok(r.ms < 1000, `${r.ms}ms`);
  const log = fs.readFileSync(path.join(data, 'log', 'attach.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(log[0].attached, 1);
  assert.equal(typeof log[0].ms, 'number');
});

test('hook-post-tool: 붙일 것이 없거나 입력이 이상하면 출력 없이 exit 0', async () => {
  const data = one();
  const env = { BGT_WIKI_DATA: data, BGT_WIKI_SERVER: await closedUrl(), BGT_WIKI_EXTRACT: '' };
  for (const input of [readInput('C:/workspace/bgt/bgt-fe/src/none.ts'), '', 'not json', '{"tool_name":"Read"}', 'null']) {
    const r = await runNode(POST, [], env, input);
    assert.deepEqual([r.status, r.stdout], [0, ''], JSON.stringify(input));
  }
  const noCopy = await runNode(POST, [], { ...env, BGT_WIKI_DATA: tmpDir() }, readInput(`C:/workspace/bgt/${FE_FILE}`));
  assert.deepEqual([noCopy.status, noCopy.stdout], [0, '']);
});

test('hook-session-start: 안내를 내고, compact 면 첨부 기록을 지운다', async () => {
  const data = one();
  const env = { BGT_WIKI_DATA: data, BGT_WIKI_SERVER: await closedUrl(), BGT_WIKI_EXTRACT: '' };
  renderAttach(data, 's1', lookup(data, { files: [FE_FILE], ids: [] }));
  const rec = path.join(data, 'sessions', 's1.json');
  assert.equal(fs.existsSync(rec), true);

  // BGT 작업 폴더가 아니면 아무것도 하지 않는다
  let r = await runNode(START, [], env, JSON.stringify({ session_id: 's1', source: 'compact', cwd: tmpDir() }));
  assert.deepEqual([r.status, r.stdout, fs.existsSync(rec)], [0, '', true]);

  r = await runNode(START, [], env, JSON.stringify({ session_id: 's1', source: 'startup', cwd: 'C:/x/bgt-fe' }));
  let out = JSON.parse(r.stdout);
  assert.equal(out.hookSpecificOutput.hookEventName, 'SessionStart');
  assert.equal(out.hookSpecificOutput.additionalContext, REMINDER(path.join(data, 'wiki')));
  assert.equal(fs.existsSync(rec), true);

  r = await runNode(START, [], env, JSON.stringify({ session_id: 's1', source: 'compact', cwd: 'C:/x/bgt-fe' }));
  out = JSON.parse(r.stdout);
  assert.match(out.hookSpecificOutput.additionalContext, /^\[BGT 위키\]/);
  assert.equal(fs.existsSync(rec), false);
  assert.ok(r.ms < 1000, `${r.ms}ms`);
});

test('추출 실행 중에는 두 훅 모두 아무것도 하지 않는다', async () => {
  const data = one();
  const env = { BGT_WIKI_DATA: data, BGT_WIKI_SERVER: await closedUrl(), BGT_WIKI_EXTRACT: '1' };
  const a = await runNode(POST, [], env, readInput(`C:/workspace/bgt/${FE_FILE}`));
  const b = await runNode(START, [], env, JSON.stringify({ session_id: 's1', source: 'compact' }));
  assert.deepEqual([a.status, a.stdout, b.status, b.stdout], [0, '', 0, '']);
  assert.equal(fs.existsSync(path.join(data, 'sessions')), false);
});

test('serverFrom: 접속정보 파일의 wiki.server 줄만 읽는다', () => {
  assert.equal(serverFrom('pmx.password=ENC(x)\r\n wiki.server = http://host:18730\r\n'), 'http://host:18730');
  assert.equal(serverFrom('#wiki.server=http://a\nurl=jdbc\n'), undefined);
  assert.equal(serverFrom(''), undefined);
});

test('REMINDER 는 사본 경로와 찾는 법을 담는다', () => {
  const t = REMINDER('D:/data/wiki');
  assert.ok(t.startsWith('[BGT 위키] 팀 공유 위키 사본이 D:/data/wiki 에 있다(자동 최신화).'));
  assert.ok(t.includes('"D:/data/wiki/bgt-fe/business-wiki/.local/index.md"'));
  assert.ok(t.includes('"D:/data/wiki/bgt-fe/business-wiki/decisions"'));
  assert.ok(!t.includes('.mjs')); // 받은 코드를 실행하라고 안내하지 않는다
  assert.ok(t.includes('"D:/data/wiki/bgt-fe/fe-codebase/.local/join.tsv"'));
});

test('hook-post-tool: 입력 앞에 BOM 이 있어도 읽는다', async () => {
  const data = one();
  const env = { BGT_WIKI_DATA: data, BGT_WIKI_SERVER: await closedUrl(), BGT_WIKI_EXTRACT: '' };
  const r = await runNode(POST, [], env, '\uFEFF' + readInput(`C:/workspace/bgt/${FE_FILE}`));
  assert.match(JSON.parse(r.stdout).hookSpecificOutput.additionalContext, /^\[위키 메모\]/);
});
