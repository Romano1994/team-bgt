// SessionStart 훅: 위키 안내를 넣고 동기화를 띄운다. 압축 뒤(source=compact)에도 다시 불린다.
import { REMINDER, resetSession } from './attach-lookup.mjs';
import { DATA, IS_EXTRACT_RUN, WIKI } from './config.mjs';
import { workspaceRoot } from './extract.mjs';
import { detach, readHookInput } from './hook-util.mjs';

try {
  const input = IS_EXTRACT_RUN ? null : readHookInput();
  // 플러그인 훅은 모든 프로젝트에서 불리므로 BGT 작업 폴더에서만 안내한다
  if (input && workspaceRoot(input.cwd)) {
    detach('./sync.mjs', ['--force']);
    // 압축되면 붙였던 메모가 대화에서 사라지므로 다시 붙게 기록을 지운다
    if (input.source === 'compact' && input.session_id) resetSession(DATA, input.session_id);
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: REMINDER(WIKI) } }));
  }
} catch {
  // 훅은 어떤 경우에도 세션을 방해하지 않는다
}
