// Teams 처리 기록 조회·표시 (wiki-teams 스킬이 부른다)
//   node teams.mjs cursor <chatId>   → { seenUntil, processed: [messageId…] }
//   node teams.mjs mark <파일.json>  → 파일 { chatId, processed?: [{ messageId, messageTime }], seenUntil? } 를 보낸다
// 결과를 JSON 으로 찍는다. 서버에 닿지 못했거나 거부되면 exit 1.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SERVER, TIMEOUT_MS } from './config.mjs';

async function call(url, body) {
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS * 3), ...(body && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(json?.reason ? `거부: ${json.reason}` : `서버 응답 ${res.status}`);
  return json;
}

export const cursor = (chatId, { server = SERVER } = {}) => call(`${server}/teams/cursor?chatId=${encodeURIComponent(chatId)}`);
export const mark = (file, { server = SERVER } = {}) => call(`${server}/teams/mark`, JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')));

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [cmd, arg] = process.argv.slice(2);
    if (!arg || (cmd !== 'cursor' && cmd !== 'mark')) throw new Error('사용: node teams.mjs cursor <chatId> | mark <파일.json>');
    console.log(JSON.stringify(await (cmd === 'cursor' ? cursor(arg) : mark(arg))));
  } catch (e) {
    console.error(`실패: ${e.message}`);
    process.exitCode = 1;
  }
}
