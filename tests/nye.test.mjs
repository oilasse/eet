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

test('links to posts on X', () => {
  for (const l of ['https://x.com/someone/status/1548602399862013953?s=46&t=5hAbC', 'https://twitter.com/someone/status/1548602399862013953', 'https://fixupx.com/someone/status/1548602399862013953', 'https://x.com/i/status/1548602399862013953', 'https://mobile.twitter.com/i/web/status/1548602399862013953', 'https://d.fxtwitter.com/a/status/1548602399862013953.mp4']) {
    assert.deepEqual(N.parseVideo(`${l} 0:42`), { post: '1548602399862013953', n: 1, at: 42, start: false }, l);
  }
  assert.equal(N.parseVideo('https://x.com/a/status/20/video/2 0:42 start').n, 2);
  assert.ok(N.parseVideo('https://x.com/a/status/20?t=5').error, 'the t in an X link is not a time');
  assert.ok(N.parseVideo('https://notx.com/a/status/20 0:42').error);
});

test('which file of a post', () => {
  const f = (w, h, bitrate) => ({ container: 'mp4', bitrate, url: `https://video.twimg.com/ext_tw_video/1/pu/vid/${w}x${h}/a.mp4?tag=14` });
  const v = { type: 'video', duration: 60, url: f(1080, 1920, 9e6).url, formats: [{ container: 'm3u8', url: 'https://video.twimg.com/x.m3u8' }, f(320, 568, 6e5), f(1080, 1920, 9e6), f(720, 1280, 2e6)] };
  const post = { text: 'hi', author: { screen_name: 'a' }, media: { videos: [v] } };
  assert.equal(N.pickVideo({ status: post }).url, 'https://video.twimg.com/ext_tw_video/1/pu/vid/720x1280/a.mp4', '720 lines, tag removed');
  assert.equal(N.pickVideo({ tweet: post }).name, '@a: hi');
  assert.equal(N.pickVideo({ status: { text: 'q', quote: post } }).duration, 60, 'the quoted post counts');
  assert.equal(N.pickVideo({ status: { ...post, media: { videos: [{ type: 'gif', url: 'https://video.twimg.com/t/a.mp4' }] } } }).silent, true);
  assert.equal(N.pickVideo({ status: { text: 'no video' } }), null);
  assert.equal(N.pickVideo(null), null);
});
