// 마지막 판정 결함 — 토스트가 아래 주 동작 영역을 비키는지 · 종목 교체 조사 · 기록 묶음 줄바꿈
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadApp } from './_harness.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

test('토스트 위치 — 기본 자리에 걸치는 data-toast-avoid 영역의 윗변 12px 위로 올린다', () => {
  const a = loadApp();
  const H = 844;
  // 미리보기 시작 단추 줄(윗변 696) — 기본 자리(아래 100px)와 겹친다 → 844-696+12
  assert.equal(a.toastBottomAvoiding([{ top: 696, bottom: 752, height: 56 }], H), 160);
  // 운동 중 「지금 세트」 면(윗변 560) — 화면 아래에 붙은 큰 면
  assert.equal(a.toastBottomAvoiding([{ top: 560, bottom: 844, height: 284 }], H), 296);
  // 여러 개면 가장 높은 윗변 기준
  assert.equal(a.toastBottomAvoiding([{ top: 700, bottom: 760, height: 60 }, { top: 600, bottom: 844, height: 244 }], H), 256);
  // 화면 위쪽에 있는 영역(기본 자리보다 위) · 숨은 영역 · 화면 밖 영역은 무시
  assert.equal(a.toastBottomAvoiding([{ top: 200, bottom: 256, height: 56 }], H), null);
  assert.equal(a.toastBottomAvoiding([{ top: 0, bottom: 0, height: 0 }], H), null);
  assert.equal(a.toastBottomAvoiding([{ top: 900, bottom: 956, height: 56 }], H), null);
  assert.equal(a.toastBottomAvoiding([], H), null);
  // 기본 자리보다 아래로는 내리지 않고, 화면 위 72px 보다 높이 올리지도 않는다
  assert.equal(a.toastBottomAvoiding([{ top: 800, bottom: 844, height: 44 }], H), 100);
  assert.equal(a.toastBottomAvoiding([{ top: 10, bottom: 844, height: 834 }], H), H - 72);
});

test('토스트 위치 — 아래 주 동작 영역에 data-toast-avoid 표시가 있고, showToast 가 그것을 본다', () => {
  assert.match(read('js/screen-workout.js'), /class="pv-cta" data-toast-avoid/);
  assert.equal((read('js/screen-session.js').match(/class="ws-now" data-toast-avoid/g) || []).length, 3);
  assert.match(read('js/screen-cardio.js'), /cd-start" data-toast-avoid/);
  assert.match(read('js/screen-mobility.js'), /class="mobility-actions" data-toast-avoid/);
  const core = read('js/core.js');
  const body = core.slice(core.indexOf('function showToast('), core.indexOf('function makeDialogShell('));
  assert.ok(body.includes("'[data-toast-avoid]'") && body.includes('toastBottomAvoiding('), 'showToast 가 표시를 안 본다');
  assert.ok(!body.includes("'.ws-now'"), '옛 .ws-now 전용 분기가 남아 있다');
  // 폭 — 좌우 16px 여백, left:50% 로 절반 폭이 되지 않게
  const css = read('css/base.css');
  const toast = css.slice(css.indexOf('.toast {'), css.indexOf('}', css.indexOf('.toast {')));
  assert.match(toast, /left: 16px;/);
  assert.match(toast, /right: 16px;/);
  assert.ok(!/left: 50%/.test(toast) && !/translateX/.test(toast), '반쪽 폭 배치가 남아 있다');
});

test('조사 — 종목 교체 토스트는 받침 따라 「으로/로」(ㄹ 받침은 「로」)', () => {
  const a = loadApp();
  const msg = (n) => n + a.josa(n, '으로', '로') + ' 바꿨어요';
  assert.equal(msg('덤벨 싱글 레그 데드리프트'), '덤벨 싱글 레그 데드리프트로 바꿨어요');
  assert.equal(msg('레그 컬'), '레그 컬로 바꿨어요');
  assert.equal(msg('랫 풀 다운'), '랫 풀 다운으로 바꿨어요');
  const src = read('js/screen-session.js');
  assert.ok(!src.includes("' 으로 바꿨어요'"), '고정 조사 「 으로」 가 남아 있다');
});

test('조사 — 화면 문자열에 이름 뒤 고정 조사를 띄어 붙인 곳이 없다', () => {
  const files = fs.readdirSync(path.join(ROOT, 'js')).filter((f) => f.endsWith('.js'));
  const bad = [];
  for (const f of files) {
    read('js/' + f).split('\n').forEach((line, i) => {
      if (/^\s*\/\//.test(line)) return;
      if (/\+ *'\s*(으로|로|을|를|이|가|은|는|와|과) /.test(line) || /\+ *'\s*(으로|로|을|를|이|가|은|는|와|과)'/.test(line)) bad.push(f + ':' + (i + 1));
    });
  }
  assert.deepEqual(bad, []);
});

test('기록 줄바꿈 — 무게 × 횟수 묶음은 nowrap 덩어리, 「 / 」 에서만 줄이 바뀐다', () => {
  const a = loadApp();
  assert.equal(a.setsSummaryHtml('60kg × 8, 8, 8회 / 45kg × 10회 / 35kg × 10회'),
    '<span class="nowrap">60kg × 8, 8, 8회</span> / <span class="nowrap">45kg × 10회</span> / <span class="nowrap">35kg × 10회</span>');
  assert.equal(a.setsSummaryHtml(''), '');
  assert.equal(a.setsSummaryHtml('<b>'), '<span class="nowrap">&lt;b&gt;</span>');
  // 글자 판은 그대로
  assert.equal(a.formatSetsSummary([{ weight: 40, reps: 4 }, { weight: 30, reps: 10 }]), '40kg × 4회 / 30kg × 10회');
  assert.match(read('css/base.css'), /\.nowrap \{ white-space: nowrap; \}/);
});
