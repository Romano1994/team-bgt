// 위키 사본을 서버와 맞춘다. 훅에서 불리므로 출력이 없고 실패해도 조용히 끝난다.
// 수동 실행: node sync.mjs --force
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DATA, IS_EXTRACT_RUN, SERVER, SYNC_MIN_MS, TIMEOUT_MS } from './config.mjs';

const BATCH = 300;
const FILE_TIMEOUT_MS = 30000;
const LOCK_STALE_MS = 120000;
const MEMO_BATCH = 20;

const readJson = (f, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return fallback;
  }
};

// 마지막 시도 뒤 SYNC_MIN_MS 가 지났는가
export function syncDue(data = DATA) {
  try {
    return Date.now() - fs.statSync(path.join(data, 'sync.stamp')).mtimeMs >= SYNC_MIN_MS;
  } catch {
    return true;
  }
}

const JSON_H = { 'content-type': 'application/json' };
// 사본에는 읽기만 하는 자료만 둔다. 서버가 주더라도 실행될 수 있는 파일은 받지 않는다
const DATA_EXT = /\.(md|tsv|txt|json)$/i;

// 받아서 쓸 자리. 자료 파일이 아니면 null
const target = (wikiDir, rel) => (typeof rel === 'string' && DATA_EXT.test(rel) ? inside(wikiDir, rel) : null);

// 사본 폴더 안의 절대경로. 밖을 가리키면 null
function inside(wikiDir, rel) {
  if (typeof rel !== 'string' || !rel || /[\\\0:~]/.test(rel) || rel.startsWith('/')) return null;
  if (rel.split('/').some((x) => x === '' || x === '.' || x === '..')) return null;
  const abs = path.join(wikiDir, rel);
  return abs.startsWith(wikiDir + path.sep) ? abs : null;
}

function takeLock(dir) {
  try {
    fs.mkdirSync(dir);
    return true;
  } catch {
    try {
      // 2분 넘은 잠금은 죽은 실행으로 보고 치운다
      if (Date.now() - fs.statSync(dir).mtimeMs > LOCK_STALE_MS) fs.rmdirSync(dir);
    } catch {}
    return false;
  }
}

export function queueOutbox(data, items) {
  const dir = path.join(data, 'outbox');
  fs.mkdirSync(dir, { recursive: true });
  for (let i = 0; i < items.length; i += MEMO_BATCH) {
    const name = `${Date.now()}-${process.pid}-${i}.json`;
    fs.writeFileSync(path.join(dir, name), JSON.stringify({ items: items.slice(i, i + MEMO_BATCH) }));
  }
}

// 쌓아 둔 메모 후보를 보낸다. 보낸 건수를 돌려주고, 실패하면 남겨 둔다
export async function flushOutbox({ server = SERVER, data = DATA } = {}) {
  const dir = path.join(data, 'outbox');
  let sent = 0;
  let names = [];
  try {
    names = fs.readdirSync(dir).filter((n) => n.endsWith('.json')).sort();
  } catch {
    return 0;
  }
  for (const name of names) {
    const file = path.join(dir, name);
    const body = readJson(file, null);
    if (!body?.items?.length) {
      fs.rmSync(file, { force: true });
      continue;
    }
    try {
      const res = await fetch(`${server}/memo`, { method: 'POST', headers: JSON_H, body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT_MS * 3) });
      if (!res.ok) break;
    } catch {
      break;
    }
    fs.rmSync(file, { force: true });
    sent += body.items.length;
  }
  return sent;
}

export async function syncOnce({ force = false, server = SERVER, data = DATA } = {}) {
  if (!force && !syncDue(data)) return { status: 'throttled' };
  const wikiDir = path.join(data, 'wiki');
  const manifestFile = path.join(data, 'manifest.json');
  const lock = path.join(data, 'sync.lock');
  fs.mkdirSync(wikiDir, { recursive: true });
  fs.writeFileSync(path.join(data, 'sync.stamp'), ''); // 실패해도 1분 안에는 다시 시도하지 않는다
  if (!takeLock(lock)) return { status: 'skipped' };
  try {
    const local = readJson(manifestFile, { rev: '', files: {} });
    const res = await fetch(`${server}/manifest`, { headers: { 'if-none-match': local.rev || '' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    let result;
    if (res.status === 304) result = { status: 'fresh' };
    else {
      if (!res.ok) return { status: 'offline' };
      const remote = await res.json();
      const want = Object.keys(remote.files).filter((rel) => local.files[rel] !== remote.files[rel] && target(wikiDir, rel));
      const saved = { ...local.files };
      let changed = 0;
      for (let i = 0; i < want.length; i += BATCH) {
        const r = await fetch(`${server}/files`, { method: 'POST', headers: JSON_H, body: JSON.stringify({ paths: want.slice(i, i + BATCH) }), signal: AbortSignal.timeout(FILE_TIMEOUT_MS) });
        if (!r.ok) throw new Error(`files ${r.status}`);
        for (const [rel, text] of Object.entries((await r.json()).files || {})) {
          const abs = target(wikiDir, rel);
          if (!abs || !(rel in remote.files)) continue;
          fs.mkdirSync(path.dirname(abs), { recursive: true });
          fs.writeFileSync(abs, text);
          saved[rel] = remote.files[rel];
          changed++;
        }
      }
      for (const rel of Object.keys(local.files)) {
        if (rel in remote.files) continue;
        const abs = inside(wikiDir, rel); // 예전에 받은 것은 종류와 상관없이 지운다
        if (abs) fs.rmSync(abs, { force: true });
        delete saved[rel];
      }
      // 못 받은 파일이 있으면 rev 를 비워 다음에 다시 받게 한다
      const complete = want.every((rel) => saved[rel] === remote.files[rel]);
      fs.writeFileSync(manifestFile, JSON.stringify({ rev: complete ? remote.rev : '', files: saved }));
      result = { status: 'synced', changed };
    }
    await flushOutbox({ server, data });
    return result;
  } catch {
    return { status: 'offline' };
  } finally {
    try {
      fs.rmdirSync(lock);
    } catch {}
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!IS_EXTRACT_RUN) await syncOnce({ force: process.argv.includes('--force') }).catch(() => {});
}
