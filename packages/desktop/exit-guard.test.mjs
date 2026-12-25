import test from 'node:test';
import assert from 'node:assert/strict';
import { createExitGuard } from './exit-guard.mjs';

const settle = () => new Promise(resolve => setImmediate(resolve));
function fixture(work, answer) {
  const state = { quits: 0, asked: [], prevented: 0 };
  const guard = createExitGuard({ busy: () => work, ask: async (names) => { state.asked.push(names); return answer; }, quit: () => { state.quits++; } });
  return { state, guard, quit: () => guard.holds({ preventDefault: () => { state.prevented++; } }) };
}

test('nothing is asked while no AI is answering', () => {
  const f = fixture([], true);
  assert.equal(f.quit(), false);
  assert.deepEqual(f.state, { quits: 0, asked: [], prevented: 0 });
});

test('exiting while an AI answers waits for the user, and asks once', async () => {
  const f = fixture(['Chat of Claude'], true);
  assert.equal(f.quit(), true); assert.equal(f.quit(), true);
  await settle();
  assert.deepEqual(f.state, { quits: 1, asked: [['Chat of Claude']], prevented: 2 });
  assert.equal(f.quit(), false, 'the confirmed exit goes through');
});

test('staying keeps the app open and asks again next time; a shutdown is never held up', async () => {
  const f = fixture(['Chat of Claude'], false);
  f.quit(); await settle();
  assert.equal(f.state.quits, 0);
  assert.equal(f.quit(), true); await settle();
  assert.equal(f.state.asked.length, 2);
  f.guard.allow();
  assert.equal(f.quit(), false);
});
