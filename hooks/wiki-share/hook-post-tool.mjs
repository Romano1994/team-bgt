// PostToolUse 훅: 읽은 파일·찾은 DB 이름에 해당하는 위키 함정 메모를 맥락에 붙이고, 커밋 뒤에는 되먹임 추출을 띄운다.
import fs from 'node:fs';
import path from 'node:path';
import { keysFromTool, lookup, renderAttach } from './attach-lookup.mjs';
import { DATA, IS_EXTRACT_RUN } from './config.mjs';
import { isCommitCommand, workspaceRoot } from './extract.mjs';
import { detach, readHookInput } from './hook-util.mjs';
import { syncDue } from './sync.mjs';

const started = Date.now();
try {
  const input = IS_EXTRACT_RUN ? null : readHookInput();
  if (input) {
    const keys = keysFromTool(input.tool_name, input.tool_input);
    if (keys.files.length || keys.ids.length) {
      const pages = lookup(DATA, keys);
      const text = pages.length ? renderAttach(DATA, input.session_id || 'nosession', pages) : '';
      if (text) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: text } }));
      if (pages.length) {
        const logDir = path.join(DATA, 'log');
        fs.mkdirSync(logDir, { recursive: true });
        const attached = text ? text.split('[위키 메모] ').length - 1 : 0;
        fs.appendFileSync(path.join(logDir, 'attach.jsonl'), JSON.stringify({ ts: new Date().toISOString(), ms: Date.now() - started, tool: input.tool_name, attached }) + '\n');
      }
    }
    // 세션을 오래 열어 둬도 최신화되게, 도구를 쓸 때도 동기화를 따로 띄운다(1분에 한 번)
    if (syncDue(DATA)) detach('./sync.mjs');
    // 커밋·푸시한 코드에서 업무 로직을 뽑는다(따로 띄우고 기다리지 않는다)
    if (isCommitCommand(input.tool_name, input.tool_input) && workspaceRoot(input.cwd)) detach('./extract.mjs', [String(input.cwd)]);
  }
} catch {
  // 훅은 어떤 경우에도 세션을 방해하지 않는다
}
