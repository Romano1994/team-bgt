// 훅 진입점 공용: stdin 읽기, 스크립트를 따로 띄우기
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

// 훅 입력(JSON). 비었거나 깨졌으면 null
export function readHookInput() {
  try {
    const v = JSON.parse(fs.readFileSync(0, 'utf8').replace(/^﻿/, '')); // 일부 셸은 입력 앞에 BOM 을 붙인다
    return v && typeof v === 'object' ? v : null;
  } catch {
    return null;
  }
}

// 같은 폴더의 스크립트를 훅과 분리해 띄운다(훅은 기다리지 않는다)
export function detach(script, args = []) {
  const file = fileURLToPath(new URL(script, import.meta.url));
  spawn(process.execPath, [file, ...args], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
}
