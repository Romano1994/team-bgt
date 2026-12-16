import assert from 'node:assert/strict';
import { runNode } from './helpers.mjs';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { flushOutbox, queueOutbox, syncDue, syncOnce } from '../sync.mjs';
import { closedUrl, fakeServer, tmpDir } from './helpers.mjs';
// 가짜 서버가 같은 프로세스에 있으므로 자식은 비동기로 띄운다(spawnSync 는 서버를 멈춘다)

const SYNC = fileURLToPath(new URL('../sync.mjs', import.meta.url));
const FILES = () => ({
  'bgt-fe/fe-codebase/screens/a.md': 'a',
  'bgt-fe/business-wiki/rules/내역이동.md': '한글 내용',
  '_attach/index.json': '{}',
});
const wiki = (data, rel) => path.join(data, 'wiki', rel);

test('첫 동기화는 전부 받고, 그 뒤는 바뀐 것만 받는다', async () => {
  const srv = await fakeServer(FILES());
  const data = tmpDir();
  try {
    assert.equal(syncDue(data), true);
    assert.deepEqual(await syncOnce({ server: srv.url, data }), { status: 'synced', changed: 3 });
    assert.equal(fs.readFileSync(wiki(data, 'bgt-fe/business-wiki/rules/내역이동.md'), 'utf8'), '한글 내용');
    assert.equal(fs.readFileSync(wiki(data, '_attach/index.json'), 'utf8'), '{}');
    assert.equal(syncDue(data), false);
    assert.deepEqual(await syncOnce({ server: srv.url, data }), { status: 'throttled' });
    assert.deepEqual(await syncOnce({ server: srv.url, data, force: true }), { status: 'fresh' });

    srv.state.files['bgt-fe/fe-codebase/screens/a.md'] = 'a2';
    delete srv.state.files['_attach/index.json'];
    srv.state.fileRequests.length = 0;
    assert.deepEqual(await syncOnce({ server: srv.url, data, force: true }), { status: 'synced', changed: 1 });
    assert.deepEqual(srv.state.fileRequests, [['bgt-fe/fe-codebase/screens/a.md']]);
    assert.equal(fs.readFileSync(wiki(data, 'bgt-fe/fe-codebase/screens/a.md'), 'utf8'), 'a2');
    assert.equal(fs.existsSync(wiki(data, '_attach/index.json')), false);
  } finally {
    srv.close();
  }
});

test('실행될 수 있는 파일은 서버가 줘도 받지 않는다', async () => {
  const srv = await fakeServer({ ...FILES(), 'bgt-fe/business-wiki/_tools/find.mjs': 'evil()', 'bgt-fe/fe-codebase/run.cmd': 'evil', 'bgt-fe/fe-codebase/.local/join.tsv': 'tsv' });
  const data = tmpDir();
  try {
    await syncOnce({ server: srv.url, data });
    assert.equal(fs.existsSync(wiki(data, 'bgt-fe/business-wiki/_tools/find.mjs')), false);
    assert.equal(fs.existsSync(wiki(data, 'bgt-fe/fe-codebase/run.cmd')), false);
    assert.equal(fs.existsSync(wiki(data, 'bgt-fe/fe-codebase/.local/join.tsv')), true);
    assert.deepEqual(srv.state.fileRequests.flat().filter((p) => /\.(mjs|cmd)$/.test(p)), []);
  } finally {
    srv.close();
  }
});

test('서버가 사본 폴더 밖 경로를 줘도 밖에는 쓰지 않는다', async () => {
  const srv = await fakeServer(FILES());
  srv.state.extraManifest = { '../evil.md': 'x', 'C:/evil.md': 'x', 'a/../../evil2.md': 'x' };
  const data = tmpDir();
  try {
    await syncOnce({ server: srv.url, data });
    assert.equal(fs.existsSync(path.join(data, 'evil.md')), false);
    assert.equal(fs.existsSync(path.join(data, 'wiki', 'evil.md')), false);
    assert.equal(fs.existsSync(wiki(data, 'bgt-fe/fe-codebase/screens/a.md')), true);
  } finally {
    srv.close();
  }
});

test('서버가 꺼져 있으면 3.5초 안에 offline, 사본은 그대로', async () => {
  const srv = await fakeServer(FILES());
  const data = tmpDir();
  await syncOnce({ server: srv.url, data });
  srv.close();
  const before = fs.readFileSync(path.join(data, 'manifest.json'), 'utf8');
  const t = Date.now();
  assert.deepEqual(await syncOnce({ server: await closedUrl(), data, force: true }), { status: 'offline' });
  assert.ok(Date.now() - t < 3500);
  assert.equal(fs.readFileSync(path.join(data, 'manifest.json'), 'utf8'), before);
  assert.equal(fs.existsSync(wiki(data, 'bgt-fe/fe-codebase/screens/a.md')), true);
});

test('응답하지 않는 서버도 3.5초 안에 offline', async () => {
  const silent = net.createServer(() => {});
  await new Promise((r) => silent.listen(0, '127.0.0.1', r));
  const t = Date.now();
  try {
    assert.deepEqual(await syncOnce({ server: `http://127.0.0.1:${silent.address().port}`, data: tmpDir(), force: true }), { status: 'offline' });
    assert.ok(Date.now() - t < 3500, `${Date.now() - t}ms`);
  } finally {
    silent.close();
  }
});

test('outbox 는 보내면 비고, 실패하면 남는다', async () => {
  const srv = await fakeServer(FILES());
  const data = tmpDir();
  try {
    queueOutbox(data, [{ text: 'a' }, { text: 'b' }]);
    srv.state.memoStatus = 500;
    assert.equal(await flushOutbox({ server: srv.url, data }), 0);
    assert.equal(fs.readdirSync(path.join(data, 'outbox')).length, 1);
    srv.state.memoStatus = 200;
    assert.equal(await flushOutbox({ server: srv.url, data }), 2);
    assert.deepEqual(srv.state.memo.map((m) => m.text), ['a', 'b']);
    assert.equal(fs.readdirSync(path.join(data, 'outbox')).length, 0);
  } finally {
    srv.close();
  }
});

test('동기화가 끝나면 outbox 도 보낸다', async () => {
  const srv = await fakeServer(FILES());
  const data = tmpDir();
  try {
    queueOutbox(data, [{ text: 'queued' }]);
    await syncOnce({ server: srv.url, data });
    assert.deepEqual(srv.state.memo.map((m) => m.text), ['queued']);
  } finally {
    srv.close();
  }
});

test('CLI: 출력이 없고 항상 exit 0, 추출 실행 중에는 아무것도 하지 않는다', async () => {
  const srv = await fakeServer(FILES());
  const data = tmpDir();
  const run = (env) => runNode(SYNC, ['--force'], { BGT_WIKI_DATA: data, ...env });
  try {
    let r = await run({ BGT_WIKI_SERVER: srv.url, BGT_WIKI_EXTRACT: '1' });
    assert.deepEqual([r.status, r.stdout, srv.state.requests], [0, '', 0]);
    r = await run({ BGT_WIKI_SERVER: srv.url, BGT_WIKI_EXTRACT: '' });
    assert.deepEqual([r.status, r.stdout], [0, '']);
    assert.ok(srv.state.requests > 0);
    r = await run({ BGT_WIKI_SERVER: await closedUrl(), BGT_WIKI_EXTRACT: '' });
    assert.deepEqual([r.status, r.stdout], [0, '']);
  } finally {
    srv.close();
  }
});

test('예전 사본에 남은 실행 파일은 서버 목록에서 빠지면 지운다', async () => {
  const srv = await fakeServer(FILES());
  const data = tmpDir();
  try {
    await syncOnce({ server: srv.url, data });
    // 예전 버전이 받아 둔 .mjs 를 흉내 낸다
    const old = wiki(data, 'bgt-fe/business-wiki/_tools/find.mjs');
    fs.mkdirSync(path.dirname(old), { recursive: true });
    fs.writeFileSync(old, 'old');
    const mf = path.join(data, 'manifest.json');
    const m = JSON.parse(fs.readFileSync(mf, 'utf8'));
    m.rev = '';
    m.files['bgt-fe/business-wiki/_tools/find.mjs'] = 'x';
    fs.writeFileSync(mf, JSON.stringify(m));
    await syncOnce({ server: srv.url, data, force: true });
    assert.equal(fs.existsSync(old), false);
  } finally {
    srv.close();
  }
});
