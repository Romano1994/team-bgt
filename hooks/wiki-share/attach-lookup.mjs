// 도구 호출에서 위키 페이지를 찾아 붙일 메모 텍스트를 만든다. 사본(_attach)만 읽는다.
import fs from 'node:fs';
import path from 'node:path';
import { ATTACH_MAX_CHARS, ATTACH_MAX_PAGES } from './config.mjs';

const FILE_TOOLS = new Set(['Read', 'Edit', 'Write']);
const readJson = (f, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return fallback;
  }
};
const sessionFile = (data, sessionId) => path.join(data, 'sessions', `${String(sessionId).replace(/[^\w-]/g, '_')}.json`);

// 파일 도구는 bgt-fe/·bgt-be/ 뒤 경로, 검색·명령 도구는 대문자 식별자(PKG_*, TB_* 등)를 뽑는다
export function keysFromTool(toolName, toolInput) {
  const out = { files: [], ids: [] };
  if (!toolInput || typeof toolInput !== 'object') return out;
  if (FILE_TOOLS.has(toolName)) {
    if (typeof toolInput.file_path !== 'string') return out;
    const p = toolInput.file_path.replace(/\\/g, '/');
    const i = Math.max(p.lastIndexOf('/bgt-fe/'), p.lastIndexOf('/bgt-be/'));
    if (i >= 0) out.files.push(p.slice(i + 1));
  } else {
    const text = toolName === 'Grep' ? toolInput.pattern : toolInput.command;
    if (typeof text === 'string') out.ids = [...new Set(text.match(/[A-Z][A-Z0-9_]{5,}/g) || [])];
  }
  return out;
}

export function lookup(data, keys) {
  const index = readJson(path.join(data, 'wiki', '_attach', 'index.json'), null);
  if (!index) return [];
  const ids = [...keys.files.flatMap((f) => index.files?.[f] || []), ...keys.ids.flatMap((n) => index.ids?.[n] || [])];
  return [...new Set(ids)].filter((id) => index.pages?.[id]).map((id) => ({ id, ...index.pages[id] }));
}

// 이 세션에 아직 안 붙였거나 메모가 바뀐 페이지만 붙이고, 붙인 것을 기록한다
export function renderAttach(data, sessionId, pages, maxChars = ATTACH_MAX_CHARS) {
  const file = sessionFile(data, sessionId);
  const seen = readJson(file, {});
  const fresh = pages.filter((p) => seen[p.id] !== p.hash).slice(0, ATTACH_MAX_PAGES);
  const parts = [];
  for (const p of fresh) {
    let text;
    try {
      text = fs.readFileSync(path.join(data, 'wiki', '_attach', 'p', `${p.id}.txt`), 'utf8');
    } catch {
      continue;
    }
    parts.push({ p, text });
  }
  if (!parts.length) return '';
  const sep = '\n\n';
  const total = parts.reduce((n, x) => n + x.text.length, 0) + sep.length * (parts.length - 1);
  if (total > maxChars) {
    const cap = Math.floor((maxChars - sep.length * (parts.length - 1)) / parts.length);
    for (const x of parts) {
      if (x.text.length <= cap) continue;
      const tail = `\n… (전체: ${x.p.path})`;
      x.text = x.text.slice(0, cap - tail.length) + tail;
    }
  }
  for (const x of parts) seen[x.p.id] = x.p.hash;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(seen));
  return parts.map((x) => x.text).join(sep);
}

export function resetSession(data, sessionId) {
  fs.rmSync(sessionFile(data, sessionId), { force: true });
}

export const REMINDER = (wikiDir) => `[BGT 위키] 팀 공유 위키 사본이 ${wikiDir} 에 있다(자동 최신화). 코드에 없는 함정·규칙·업무 결정이 들어 있다.
- 식별자·한글명으로 찾기: Grep 도구나 rg -l "<키>" "${wikiDir}"
- 업무 질문: "${wikiDir}/bgt-fe/business-wiki" 를 용어로 검색하거나, 전 페이지 한 줄 목록 "${wikiDir}/bgt-fe/business-wiki/.local/index.md" 에서 고른다
- 코드에 없는 팀 결정·주의(날짜·맥락 포함): "${wikiDir}/bgt-fe/business-wiki/decisions" 를 용어로 검색한다
- 메뉴명↔SP·테이블(계층 횡단): "${wikiDir}/bgt-fe/fe-codebase/.local/join.tsv"
bgt-fe·bgt-be 파일을 읽으면 그 페이지의 함정 메모가 자동으로 붙는다. 커밋한 코드의 업무 로직·함정은 develop 에 머지되면 자동으로 위키에 반영된다.`;
