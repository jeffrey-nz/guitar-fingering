// The CLI, spawned: JSON in, JSON out.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { solve } from '../index.js';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const BIN = path.join(ROOT, 'bin', 'guitar-fingering.js');
const run = (args, input = '') => spawnSync(process.execPath, [BIN, ...args], { input, encoding: 'utf8' });

const SCALE = [48, 50, 52, 53, 55, 57, 59, 60].map((pitch, time) => ({ time, duration: 1, pitch }));

test('--help prints the usage and does nothing else', () => {
  for (const flag of ['--help', '-h']) {
    const r = run([flag, 'no-such-file.json', '--tuning', 'banjo']);
    assert.equal(r.status, 0);
    assert.match(r.stdout, /^guitar-fingering: /);
    assert.match(r.stdout, /--tuning/);
    assert.equal(r.stderr, '');
  }
});

test('--version prints the version in package.json', () => {
  const r = run(['--version']);
  assert.equal(r.stdout.trim(), JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version);
});

test('events on standard input: the same result as solve()', () => {
  const r = run(['--compact'], JSON.stringify(SCALE));
  assert.equal(r.status, 0);
  assert.equal(r.stdout.trim(), JSON.stringify(solve(SCALE)));
});

test('a file, with options in it and on the command line', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guitar-fingering-'));
  try {
    const file = path.join(dir, 'in.json');
    fs.writeFileSync(file, JSON.stringify({ events: [{ time: 0, pitch: 38 }], bpm: 60, tuning: 'standard' }));
    const r = run([file, '--tuning', 'dropD']);
    assert.equal(r.status, 0);
    const out = JSON.parse(r.stdout);
    assert.equal(out.secondsPerBeat, 1);
    assert.deepEqual(out.byEvent, [[{ string: 6, fret: 0, finger: 0 }]]);
    const listed = run([file, '--tuning', '38,45,50,55,59,64', '--bpm', '120']);
    assert.equal(JSON.parse(listed.stdout).secondsPerBeat, 0.5);
    assert.equal(run([file]).status, 2);                  // 38 is out of range in standard tuning
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('voices on standard input', () => {
  const r = run(['--transpose', '-12'], JSON.stringify({ bpm: 90, notes: [{ duration: 1, midi: 60 }, { duration: 1, midis: [64, 67] }] }));
  assert.equal(r.status, 0);
  assert.deepEqual(JSON.parse(r.stdout).byVoice.notes[0], [{ string: 5, fret: 3, finger: 2 }]);
});

test('exit codes: 1 bad input, 2 no fingering, 3 the report fails', () => {
  assert.equal(run([], 'not json').status, 1);
  assert.equal(run(['--frets', '24'], '[]').status, 1);
  assert.equal(run(['--capo'], '[]').status, 1);
  assert.equal(run([], JSON.stringify([{ time: 0, pitch: 'C' }])).status, 1);
  const none = run([], JSON.stringify([{ time: 0, pitches: [41, 70] }]));
  assert.equal(none.status, 2);
  assert.match(none.stderr, /no playable fingering at beat 0/);
  assert.equal(none.stdout, '');
  const wide = run([], JSON.stringify([0, 1, 2].map((time) => ({ time, pitches: [41, 69] }))));
  assert.equal(wide.status, 3);
  assert.equal(JSON.parse(wide.stdout).report.ok, false);
});

test('--max-fret, and maxFret in the input', () => {
  const high = [{ time: 0, duration: 1, pitch: 83 }];
  assert.equal(run([], JSON.stringify(high)).status, 2);
  assert.equal(JSON.parse(run(['--max-fret', '19'], JSON.stringify(high)).stdout).notes[0].fret, 19);
  assert.equal(JSON.parse(run([], JSON.stringify({ events: high, maxFret: 19 })).stdout).notes[0].fret, 19);
});
