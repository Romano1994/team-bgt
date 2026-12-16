// 결정 기록 보내기: node record.mjs <결정.json>  (wiki-decision 스킬이 부른다)
// 파일은 결정 하나(객체)나 여럿(배열), 또는 Teams 메시지 하나에서 나온 묶음 { teams, items }. 실패하면 파일을 그대로 두고 exit 1 — 같은 명령으로 다시 보낼 수 있다.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SERVER, TIMEOUT_MS } from './config.mjs';

export async function recordDecisions(file, { server = SERVER } = {}) {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  const teams = !Array.isArray(raw) && Array.isArray(raw.items) ? raw.teams : undefined;
  const items = (teams !== undefined ? raw.items : Array.isArray(raw) ? raw : [raw]).map((d) => ({ ...d, author: os.userInfo().username }));
  const res = await fetch(`${server}/decision`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ teams, items }), signal: AbortSignal.timeout(TIMEOUT_MS * 3) });
  if (!res.ok) throw new Error(`서버 응답 ${res.status}`);
  return (await res.json()).results;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (!process.argv[2]) throw new Error('사용: node record.mjs <결정.json>');
    const results = await recordDecisions(process.argv[2]);
    console.log(JSON.stringify(results));
    if (results.some((r) => r.status === 'rejected')) process.exitCode = 1;
  } catch (e) {
    console.error(`기록 실패: ${e.message}`);
    process.exitCode = 1;
  }
}
