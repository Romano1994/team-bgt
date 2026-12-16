import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { recordDecisions } from '../record.mjs';
import { closedUrl, fakeServer, runNode, tmpDir } from './helpers.mjs';

const TEAMS = fileURLToPath(new URL('../teams.mjs', import.meta.url));
const CHAT = '19:abc@thread.v2';
const file = (v) => {
  const f = path.join(tmpDir(), '표시.json');
  fs.writeFileSync(f, JSON.stringify(v));
  return f;
};

test('recordDecisions: { teams, items } 묶음은 Teams 출처를 요청에 한 번 실어 보낸다', async () => {
  const srv = await fakeServer();
  try {
    const teams = { chatId: CHAT, messageId: '1', messageTime: '2026-12-11T04:00:00Z' };
    const r = await recordDecisions(file({ teams, items: [{ title: 'a' }, { title: 'b' }] }), { server: srv.url });
    assert.equal(r.length, 2);
    assert.deepEqual(srv.state.decisionTeams, [teams]);
    assert.ok(srv.state.decision.every((d) => d.author.length > 0));
    // 묶음이 아닌 파일은 출처 없이 간다
    await recordDecisions(file({ title: 'c' }), { server: srv.url });
    assert.equal(srv.state.decisionTeams[1], undefined);
  } finally {
    srv.close();
  }
});

test('teams.mjs: 조회·표시 결과를 JSON 으로 찍고, 거부·서버 꺼짐·인자 누락은 exit 1', async () => {
  const srv = await fakeServer();
  const env = { BGT_WIKI_SERVER: srv.url };
  try {
    const c = await runNode(TEAMS, ['cursor', CHAT], env);
    assert.deepEqual([c.status, JSON.parse(c.stdout)], [0, { seenUntil: null, processed: [CHAT] }]); // chatId 의 : @ 가 그대로 전달된다
    const body = { chatId: CHAT, seenUntil: '2026-12-11T04:00:00Z' };
    const m = await runNode(TEAMS, ['mark', file(body)], env);
    assert.deepEqual([m.status, JSON.parse(m.stdout)], [0, { status: 'ok', seenUntil: body.seenUntil }]);
    assert.deepEqual(srv.state.marks, [body]);
    assert.equal((await runNode(TEAMS, ['mark', file({ chatId: CHAT, seenUntil: 'bad' })], env)).status, 1);
    assert.equal((await runNode(TEAMS, ['cursor', CHAT], { BGT_WIKI_SERVER: await closedUrl() })).status, 1);
    assert.equal((await runNode(TEAMS, ['cursor'], env)).status, 1);
  } finally {
    srv.close();
  }
});
