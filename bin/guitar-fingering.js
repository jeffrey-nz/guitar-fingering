#!/usr/bin/env node
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const USAGE = `guitar-fingering: string, fret and left-hand finger for every note of a guitar piece. JSON in, JSON out.

  guitar-fingering [file.json] [options]     reads the file, or standard input when no file is given

The input is one of:
  [ { "time": 0, "duration": 1, "pitch": 48 }, { "time": 1, "duration": 2, "pitches": [48, 52, 55] } ]
  { "events": [ ... ], "bpm": 90, "tuning": "dropD", "capo": 0, "transpose": 0 }
  { "notes": [ { "duration": 1, "midi": 48 } ], "notes2": [ ... ], "bpm": 90 }      voices of sequential notes

Time and duration are in beats, pitches are MIDI numbers (60 = middle C) at sounding pitch.

Options (they override the same fields in the input):
  --tuning <name|list>   standard, dropD, doubleDropD, dadgad, openD, openG, halfStepDown,
                         or the open strings as MIDI numbers, thickest first: 38,45,50,55,59,64
  --capo <fret>          frets in the output are counted from the capo
  --max-fret <fret>      the highest fret for a note with no place at 0-12 (default 15, up to 24)
  --transpose <n>        semitones added to every pitch (-12 for pitches as guitar music is written)
  --bpm <n>              beats per minute (default 100); decides which moves count as fast
  --compact              one line of JSON
  -h, --help             this text, and nothing else
  --version

Output: { notes, events, byEvent | byVoice, cost, secondsPerBeat, tuning, capo, report }.
Exit codes: 0 fingered and the playability report passes, 1 usage or input error,
2 no playable fingering or a note out of range, 3 fingered but the report fails a check.`;

const argv = process.argv.slice(2);
if (argv.includes('-h') || argv.includes('--help')) { console.log(USAGE); process.exit(0); }
if (argv.includes('--version')) {
  console.log(JSON.parse(fs.readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8')).version);
  process.exit(0);
}

const die = (msg, code = 1) => { console.error(`guitar-fingering: ${msg}`); process.exit(code); };

const VALUE = new Set(['--tuning', '--capo', '--max-fret', '--transpose', '--bpm']);
const FLAG = new Set(['--compact']);
const given = {};
const files = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (VALUE.has(a)) {
    if (i + 1 >= argv.length) die(`${a} needs a value (--help)`);
    given[a.slice(2)] = argv[++i];
  } else if (FLAG.has(a)) given[a.slice(2)] = true;
  else if (a.startsWith('-') && a !== '-') die(`unknown option ${a} (--help)`);
  else files.push(a);
}
if (files.length > 1) die('one input file at most (--help)');
if (!files.length && process.stdin.isTTY) { console.error(USAGE); process.exit(1); }

const num = (name) => {
  const v = Number(given[name]);
  if (!Number.isFinite(v)) die(`--${name} must be a number`);
  return v;
};

let input;
try {
  input = JSON.parse(fs.readFileSync(files.length && files[0] !== '-' ? files[0] : 0, 'utf8'));
} catch (e) {
  die(`cannot read the input as JSON: ${e.message}`);
}

const { solve, solveVoices } = await import('../index.js');

const plain = Array.isArray(input) || (input && Array.isArray(input.events));
const options = {};
if (input && !Array.isArray(input)) for (const k of ['bpm', 'secondsPerBeat', 'tuning', 'capo', 'maxFret', 'transpose']) if (input[k] != null) options[k] = input[k];
if (given.tuning != null) options.tuning = /^[\d\s,-]+$/.test(given.tuning) ? given.tuning.split(',').map((s) => Number(s.trim())) : given.tuning;
if (given.capo != null) options.capo = num('capo');
if (given['max-fret'] != null) options.maxFret = num('max-fret');
if (given.transpose != null) options.transpose = num('transpose');
if (given.bpm != null) { options.bpm = num('bpm'); delete options.secondsPerBeat; }

let result;
try {
  result = plain ? solve(Array.isArray(input) ? input : input.events, options) : solveVoices(input, options);
} catch (e) {
  die(e.message, e.code === 'UNPLAYABLE' || e.code === 'OUT_OF_RANGE' ? 2 : 1);
}
console.log(JSON.stringify(result, null, given.compact ? 0 : 2));
process.exit(result.report.ok ? 0 : 3);
