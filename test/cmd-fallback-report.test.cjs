'use strict';

/**
 * The cmd.exe fallback report from a real spawn (issue 781): when a Windows
 * agent with a multi-line argument has to go through cmd.exe, the spawn itself
 * reports it with the shim decoder's reason, and a spawn with nothing to lose
 * reports nothing. node-pty is faked, so this runs on every host.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const fs = require('node:fs');
const cp = require('node:child_process');
const loadTs = require('./load-ts.cjs');

const spawned = [];
const fakePty = {
  spawn: (file, args) => {
    spawned.push({ file, args });
    return { pid: 1, onData: () => ({ dispose() {} }), onExit: () => ({ dispose() {} }), write() {}, resize() {}, kill() {} };
  }
};
const origLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === 'node-pty') return fakePty;
  return origLoad.call(this, request, ...rest);
};
const { PtyManager } = loadTs('src/main/pty.ts');
Module._load = origLoad;

test('a Windows spawn that falls back to cmd.exe with a multi-line argument reports why, as a fixed word (issue 781)', () => {
  // Value: protects=the report a Windows owner sends names why the shim could not be read, from the spawn itself; fails_when=the spawn stops reporting, reports a spawn with nothing to lose, or sends anything but multiline:<reason>; why_new=the reason was pinned only as source text; seam=node-pty (faked), process.platform, fs and spawnSync
  const DIR = 'C:\\Users\\Sam\\AppData\\Roaming\\npm';
  const SHIM = `${DIR}\\tool.cmd`;
  const CWD = 'C:\\Users\\Sam\\office';
  const files = { [SHIM]: '"%dp0%\\node_modules\\pkg\\bin\\tool.exe"   %*\r\n', [CWD]: '' };
  const real = { platform: Object.getOwnPropertyDescriptor(process, 'platform'), exists: fs.existsSync, stat: fs.statSync, read: fs.readFileSync, spawn: cp.spawnSync };
  const env = ['APPDATA', 'LOCALAPPDATA', 'USERPROFILE', 'ProgramFiles'].map((k) => [k, process.env[k]]);
  const warn = console.warn;
  Object.defineProperty(process, 'platform', { value: 'win32' });
  for (const [k] of env) process.env[k] = 'C:\\nowhere';
  fs.existsSync = (p) => p in files;
  fs.statSync = (p) => ({ isFile: () => p !== CWD, isDirectory: () => p === CWD, size: (files[p] ?? '').length });
  fs.readFileSync = (p) => files[p];
  cp.spawnSync = () => ({ stdout: '', status: 0 });
  console.warn = () => {};
  try {
    const reports = [];
    const m = new PtyManager();
    m.onFailure = (kind, detail) => reports.push([kind, detail]);
    const r = m.spawn({ id: 'a1', cwd: CWD, command: SHIM, args: ['--append-system-prompt', 'line one\nline two'] });
    assert.equal(r.ok, true, r.error);
    assert.equal(spawned.length, 1, 'still started');
    assert.deepEqual(reports, [['cmd-fallback', 'multiline:target-missing']], 'the exe the shim names is not there');
    const quiet = new PtyManager();
    quiet.onFailure = (kind, detail) => reports.push([kind, detail]);
    assert.equal(quiet.spawn({ id: 'a2', cwd: CWD, command: SHIM, args: ['--version'] }).ok, true);
    assert.equal(reports.length, 1, 'nothing to lose: no report');
  } finally {
    console.warn = warn;
    Object.defineProperty(process, 'platform', real.platform);
    for (const [k, v] of env) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    Object.assign(fs, { existsSync: real.exists, statSync: real.stat, readFileSync: real.read });
    cp.spawnSync = real.spawn;
  }
});
