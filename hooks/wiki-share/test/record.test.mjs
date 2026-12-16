import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { recordDecisions } from '../record.mjs';
import { closedUrl, fakeServer, runNode, tmpDir } from './helpers.mjs';

const RECORD = fileURLToPath(new URL('../record.mjs', import.meta.url));
const D = { title: '스테이지 DB 반영 시 "PMX." 접두어 확인', date: '2026-12-11', context: '맥락', decision: '결정' };
const file = (v, bom = '') => {
  const f = path.join(tmpDir(), '결정.json');
  fs.writeFileSync(f, bom + JSON.stringify(v));
  return f;
};

test('recordDecisions: 한 건이든 여러 건이든 기록자를 붙여 서버로 보낸다', async () => {
  const srv = await fakeServer();
  try {
    assert.deepEqual(await recordDecisions(file(D, '\uFEFF'), { server: srv.url }), [{ status: 'written', page: 'p0' }]);
    assert.equal(srv.state.decision[0].title, D.title);
    assert.ok(srv.state.decision[0].author.length > 0);
    assert.equal((await recordDecisions(file([D, D]), { server: srv.url })).length, 2);
  } finally {
    srv.close();
  }
});

test('recordDecisions: 서버가 꺼져 있거나 거부하면 던진다', async () => {
  await assert.rejects(recordDecisions(file(D), { server: await closedUrl() }));
  const srv = await fakeServer();
  srv.state.memoStatus = 500;
  try {
    await assert.rejects(recordDecisions(file(D), { server: srv.url }), /500/);
  } finally {
    srv.close();
  }
});

test('record.mjs: 결과를 JSON 으로 찍고, 실패하면 exit 1 과 함께 파일을 그대로 둔다', async () => {
  const srv = await fakeServer();
  const f = file(D);
  try {
    const ok = await runNode(RECORD, [f], { BGT_WIKI_SERVER: srv.url });
    assert.equal(ok.status, 0);
    assert.deepEqual(JSON.parse(ok.stdout), [{ status: 'written', page: 'p0' }]);
    const down = await runNode(RECORD, [f], { BGT_WIKI_SERVER: await closedUrl() });
    assert.equal(down.status, 1);
    assert.equal(fs.existsSync(f), true);
    assert.equal((await runNode(RECORD, [], { BGT_WIKI_SERVER: srv.url })).status, 1);
  } finally {
    srv.close();
  }
});
