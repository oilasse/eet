// New Year's Eve media: links, times and when things start.
import test from 'node:test';
import assert from 'node:assert/strict';
import { app, fakeLocalStorage } from './helpers.mjs';

fakeLocalStorage();
const N = await app('nye'), H = await app('holidays');

test('links and moments', () => {
  const id = 'dQw4w9WgXcQ';
  for (const l of [`https://youtu.be/${id}?si=abc`, `https://www.youtube.com/watch?v=${id}&list=x`, `https://m.youtube.com/watch?app=m&v=${id}`, `https://youtube.com/shorts/${id}?feature=share`, `https://www.youtube.com/live/${id}`, id]) {
    assert.deepEqual(N.parseVideo(`${l} 2:35`), { id, at: 155, start: false }, l);
  }
  assert.deepEqual(N.parseVideo(`https://youtu.be/${id} 1:02:03.5 START`), { id, at: 3723.5, start: true });
  assert.equal(N.parseVideo(`https://youtu.be/${id}?t=95`).at, 95);
  assert.equal(N.parseVideo(`https://youtu.be/${id}?t=1m35s`).at, 95);
  for (const bad of ['', 'https://example.com/x 1:00', `https://youtu.be/${id}`, `https://youtu.be/${id} soon`]) assert.ok(N.parseVideo(bad).error, bad);
  assert.equal(N.parseTime('0:07'), 7);
  assert.equal(N.fmtPos(155), '2:35');
  assert.equal(N.fmtPos(3723.5), '1:02:03.5');
});

test('when to begin', () => {
  const mid = 1e12;
  assert.deepEqual(N.plan({ at: 155 }, mid), { startAt: mid - 155e3, from: 0 });
  assert.deepEqual(N.plan({ at: 155, start: true }, mid), { startAt: mid, from: 155 });
  assert.deepEqual(N.plan({ at: 1000 }, mid), { startAt: mid - 300e3, from: 700 }, 'five minutes ahead at most');
  assert.equal(N.posAt({ at: 155 }, mid, mid - 30e3), 125);
});

test('time to the new year', () => {
  assert.equal(H.newYearIn(Date.UTC(2026, 11, 31, 23, 59, 50)), 10e3);
  assert.equal(H.newYearIn(Date.UTC(2027, 0, 1, 0, 0, 5)), -5e3);
  assert.equal(H.newYearIn(Date.UTC(2027, 0, 1, 3)), null);
  assert.equal(H.newYearIn(Date.UTC(2026, 11, 30, 23)), null);
});
