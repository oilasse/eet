// The files themselves: every script parses, every import exists and carries the current
// version tag, and the offline cache lists everything the app loads.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { ROOT, VERSION, read } from './helpers.mjs';

const appFiles = readdirSync(ROOT + 'js').filter(f => f.endsWith('.js')).map(f => `js/${f}`);
const workerFiles = readdirSync(ROOT + 'worker/src').filter(f => f.endsWith('.js')).map(f => `worker/src/${f}`);

test('every script parses as a module', () => {
  for (const f of [...appFiles, ...workerFiles]) {
    try { execFileSync(process.execPath, ['--input-type=module', '--check'], { input: read(f), stdio: ['pipe', 'pipe', 'pipe'] }); } catch (e) { assert.fail(`${f}\n${e.stderr}`); }
  }
});

test('imports point at real files with the current version tag', () => {
  for (const f of [...appFiles, ...workerFiles]) {
    for (const [, spec] of read(f).matchAll(/(?:from|import)\s*\(?\s*'(\.[^']+)'/g)) {
      const [path, v] = spec.split('?v=');
      assert.ok(existsSync(join(ROOT, dirname(f), path)), `${f} imports missing ${spec}`);
      if (f.startsWith('js/')) assert.equal(v, VERSION, `${f} imports ${spec}, expected ?v=${VERSION}`);
    }
  }
});

test('the offline cache lists every script, at the current version', () => {
  const sw = read('sw.js');
  for (const f of appFiles) assert.ok(sw.includes(`'./${f}?v=${VERSION}'`), `sw.js is missing ${f}`);
  for (const [, path] of sw.matchAll(/^\s+'\.\/([^'?]+)(?:\?v=\d+)?',/gm)) assert.ok(existsSync(ROOT + path), `sw.js lists missing ${path}`);
});

test('the push server deploys when any app file it bundles changes', () => {
  const yml = read('.github/workflows/push-server.yml');
  for (const f of workerFiles) for (const [, lib] of read(f).matchAll(/from '\.\.\/\.\.\/(js\/[^'?]+)'/g)) assert.ok(yml.includes(`'${lib}'`), `${lib} is not in push-server.yml paths`);
});
