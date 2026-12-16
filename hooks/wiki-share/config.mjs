// BGT 위키 공유 클라이언트 설정. 환경변수로 덮어쓸 수 있다.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// 서버 주소는 공개 레포에 두지 않는다: 환경변수 → 접속정보 파일의 wiki.server → 이 PC
export const serverFrom = (text) => text.match(/^[ \t]*wiki\.server[ \t]*=[ \t]*(\S+)/m)?.[1];
function keyFile() {
  try {
    return fs.readFileSync(path.join(os.homedir(), '.claude', 'bgt-key.properties'), 'utf8');
  } catch {
    return '';
  }
}
export const SERVER = (process.env.BGT_WIKI_SERVER || serverFrom(keyFile()) || 'http://127.0.0.1:18730').replace(/\/+$/, '');
// 스킬 문서가 이 경로를 그대로 가리키므로 플러그인 데이터 폴더를 쓰지 않는다
export const DATA = process.env.BGT_WIKI_DATA || path.join(os.homedir(), '.claude', 'wiki-share-data');
export const WIKI = path.join(DATA, 'wiki');

export const SYNC_MIN_MS = 60000; // 동기화는 1분에 한 번
export const TIMEOUT_MS = 3000; // 서버 응답 대기
export const EXTRACT_MODEL = process.env.BGT_WIKI_EXTRACT_MODEL || 'haiku'; // 커밋 추출 모델
export const ATTACH_MAX_PAGES = 2;
export const ATTACH_MAX_CHARS = 9000; // 훅 additionalContext 상한 10,000자 아래

// 커밋 되먹임 추출용 claude -p 안에서는 모든 훅이 아무것도 하지 않는다(재귀 방지)
export const IS_EXTRACT_RUN = process.env.BGT_WIKI_EXTRACT === '1';
