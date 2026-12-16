// 테스트 공용: 가짜 위키 서버와 임시 데이터 폴더
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

export const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'wikiclient-'));
const h = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 12);

// files: { 상대경로: 내용 } 를 바꾸면 manifest 도 따라 바뀐다
export async function fakeServer(files = {}) {
  const state = { files, memo: [], decision: [], decisionTeams: [], marks: [], fileRequests: [], requests: 0, memoStatus: 200, extraManifest: {} };
  const manifest = () => {
    const f = Object.fromEntries(Object.entries(state.files).map(([k, v]) => [k, h(v)]));
    Object.assign(f, state.extraManifest);
    return { rev: h(JSON.stringify(f)), files: f };
  };
  const server = http.createServer((req, res) => {
    state.requests++;
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const json = (status, obj) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(obj === undefined ? '' : JSON.stringify(obj));
      };
      if (req.url === '/manifest') {
        const m = manifest();
        return req.headers['if-none-match'] === m.rev ? json(304) : json(200, m);
      }
      // 실제 서버처럼 JSON 이 아닌 POST 는 거부한다
      if (req.method === 'POST' && !/^application\/json/.test(req.headers['content-type'] || '')) return json(415, {});
      if (req.url === '/files') {
        const { paths } = JSON.parse(body);
        state.fileRequests.push(paths);
        const extra = { '../evil.md': 'evil' };
        return json(200, { files: Object.fromEntries(paths.filter((p) => p in state.files || p in extra).map((p) => [p, state.files[p] ?? extra[p]])) });
      }
      if (req.url === '/memo') {
        if (state.memoStatus !== 200) return json(state.memoStatus, {});
        const { items } = JSON.parse(body);
        state.memo.push(...items);
        return json(200, { results: items.map(() => ({ status: 'written' })) });
      }
      if (req.url === '/decision') {
        if (state.memoStatus !== 200) return json(state.memoStatus, {});
        const { items, teams } = JSON.parse(body);
        state.decisionTeams.push(teams);
        state.decision.push(...items);
        return json(200, { results: items.map((_, i) => ({ status: 'written', page: `p${i}` })) });
      }
      if (req.url === '/teams/mark') {
        const b = JSON.parse(body);
        state.marks.push(b);
        return b.seenUntil === 'bad' ? json(400, { status: 'rejected', reason: 'seenUntil' }) : json(200, { status: 'ok', seenUntil: b.seenUntil ?? null });
      }
      if (req.url.startsWith('/teams/cursor?')) return json(200, { seenUntil: null, processed: [new URL(req.url, 'http://x').searchParams.get('chatId')] });
      json(404, {});
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { state, url: `http://127.0.0.1:${server.address().port}`, close: () => (server.closeAllConnections(), server.close()) };
}

// 닫힌 포트의 주소
export async function closedUrl() {
  const s = http.createServer();
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${s.address().port}`;
  await new Promise((r) => s.close(r));
  return url;
}

// node 스크립트를 비동기로 돌려 { status, stdout, ms } 를 돌려준다
export function runNode(script, args = [], env = {}, input = '') {
  return new Promise((resolve) => {
    const t = Date.now();
    const child = spawn(process.execPath, [script, ...args], { env: { ...process.env, ...env } });
    let stdout = '';
    child.stdout.on('data', (c) => (stdout += c));
    child.on('close', (status) => resolve({ status, stdout, ms: Date.now() - t }));
    child.stdin.end(input);
  });
}
