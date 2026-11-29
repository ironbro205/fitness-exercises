// 골든 심볼 다시 쓰기 — 하네스로 앱을 읽어 지금의 전역 함수·데이터객체 목록을
// tests/golden-symbols.json 에 그 모양 그대로({functionCount, functions, objects}) 적는다.
// 전역 함수를 더하거나 지운 뒤에 돌리고, `git diff tests/golden-symbols.json` 으로
// 빠진 이름이 전부 의도한 것인지 확인한다.
//   node scripts/update-golden-symbols.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadApp } from '../tests/_harness.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'tests', 'golden-symbols.json');

const app = loadApp();
const names = app.__APP_GLOBALS__;
// characterization.test.mjs 의 골든 시험과 같은 규칙으로 고른다.
const functions = names.filter((n) => typeof app[n] === 'function').sort();
const objects = names.filter((n) => app[n] !== null && typeof app[n] === 'object').sort();

const golden = { functionCount: functions.length, functions, objects };
fs.writeFileSync(OUT, JSON.stringify(golden, null, 2) + '\n');
console.log(`functions ${functions.length}, objects ${objects.length} → ${path.relative(ROOT, OUT)}`);
