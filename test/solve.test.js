// solve(), solveVoices() and checkPlayability() on cases with a known answer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { solve, solveVoices, annotateVoices, checkPlayability, TUNINGS, COSTS } from '../index.js';

// one event a beat: a number is a note, an array a chord
const seq = (pitches, duration = 1) => pitches.map((x, i) => (Array.isArray(x) ? { time: i * duration, duration, pitches: x } : { time: i * duration, duration, pitch: x }));
const places = (r) => r.notes.map((n) => `${n.string}/${n.fret}/${n.finger}`).join(' ');
const check = (report, name) => report.checks.find((c) => c.name === name);
const open = (r) => { const n = r.tuning.length; return (string) => r.tuning[n - string] + r.capo; };
const soundsRight = (r) => r.notes.every((n) => open(r)(n.string) + n.fret === n.sounding);

const C_SCALE = [48, 50, 52, 53, 55, 57, 59, 60];

test('the six open strings are played open', () => {
  const r = solve(seq([40, 45, 50, 55, 59, 64]));
  assert.equal(places(r), '6/0/0 5/0/0 4/0/0 3/0/0 2/0/0 1/0/0');
  assert.equal(r.cost, 0);
  assert.ok(r.events.every((e) => e.position === null));
  assert.ok(r.report.ok);
});

test('a C major scale stays in first position and takes the open strings', () => {
  const r = solve(seq(C_SCALE), { bpm: 90 });
  assert.equal(places(r), '5/3/3 4/0/0 4/2/2 4/3/3 3/0/0 3/2/2 2/0/0 2/1/1');
  assert.ok(r.events.every((e) => e.position === 1));
  assert.ok(soundsRight(r));
  assert.ok(r.report.ok);
  assert.equal(check(r.report, 'shifts').detail, '0 position changes, the largest 0 frets; none too big for the time it has');
});

test('a scale with no open strings is played in one position, one finger a fret', () => {
  const r = solve(seq([57, 59, 61, 62, 64, 66, 68, 69, 71, 73, 74, 76]));   // A major, two octaves
  assert.equal(new Set(r.events.map((e) => e.position)).size, 1);
  const P = r.events[0].position;
  assert.ok(r.notes.every((n) => n.fret - P + 1 === n.finger));
  assert.ok(soundsRight(r));
  assert.ok(r.report.ok);
});

test('a chord: C major in first position', () => {
  const r = solve([{ time: 0, duration: 4, pitches: [48, 52, 55, 60, 64] }]);
  assert.equal(places(r), '5/3/3 4/2/2 3/0/0 2/1/1 1/0/0');
  assert.deepEqual(r.byEvent, [[
    { string: 5, fret: 3, finger: 3 }, { string: 4, fret: 2, finger: 2 }, { string: 3, fret: 0, finger: 0 },
    { string: 2, fret: 1, finger: 1 }, { string: 1, fret: 0, finger: 0 },
  ]]);
  assert.ok(r.report.ok);
});

test('byEvent follows the order the pitches were given in', () => {
  const r = solve([{ time: 0, duration: 1, pitches: [64, 48, 55] }, { time: 1 }, { time: 2, pitch: 52 }]);
  assert.deepEqual(r.byEvent[0].map((x) => x.string), [1, 5, 3]);
  assert.deepEqual(r.byEvent[1], []);
  assert.equal(r.byEvent[2].length, 1);
  assert.deepEqual([r.byEvent[2][0].string, r.byEvent[2][0].fret], [4, 2]);
});

test('a chord is on different strings, the higher pitch on the thinner one', () => {
  const r = solve(seq([[41, 48, 53, 57, 60, 65], [43, 47, 50, 55, 59, 67], [45, 52, 57, 61, 64]]));
  for (const e of r.events) {
    const strings = e.notes.map((x) => x.string);
    assert.equal(new Set(strings).size, strings.length);
    const byPitch = e.notes.map((x) => ({ string: x.string, pitch: r.notes[x.id].sounding })).sort((a, b) => a.pitch - b.pitch);
    for (let i = 1; i < byPitch.length; i++) assert.ok(byPitch[i].string < byPitch[i - 1].string);
  }
  assert.ok(soundsRight(r));
  assert.ok(check(r.report, 'chords').ok);
});

test('a position shift: low, then high, then low again', () => {
  const r = solve(seq([48, 50, 52, 53, 72, 74, 76, 77, 76, 74, 72, 53, 52, 50, 48]));
  const positions = [...new Set(r.events.map((e) => e.position))];
  assert.ok(positions.length >= 2, `positions ${positions}`);
  assert.match(check(r.report, 'shifts').detail, /^[1-9]\d* position changes/);
  assert.ok(soundsRight(r));
  assert.ok(r.report.ok);
});

test('a shift costs more when the notes come fast, so the search avoids it', () => {
  const tune = seq([40, 41, 43, 76, 77, 79, 41, 40], 0.25);
  const slow = solve(tune, { bpm: 30 });
  const fast = solve(tune, { bpm: 300 });
  assert.ok(fast.cost > slow.cost);
  assert.ok(soundsRight(slow) && soundsRight(fast));
});

test('a held bass note keeps its string while the melody moves', () => {
  const r = solve([{ time: 0, duration: 4, pitch: 40 }, ...seq([64, 67, 71, 67])]);
  assert.equal(r.notes[0].string, 6);
  assert.equal(r.events.reduce((s, e) => s + e.cut, 0), 0);
  assert.ok(r.notes.slice(1).every((n) => n.string !== 6));
  assert.ok(r.report.ok);
});

test('a unison struck by two events at one moment is one note with two refs', () => {
  const r = solve([{ time: 0, duration: 1, pitch: 52 }, { time: 0, duration: 3, pitch: 52 }]);
  assert.equal(r.notes.length, 1);
  assert.equal(r.notes[0].end, 3);
  assert.deepEqual(r.notes[0].refs, [{ event: 0, k: 0 }, { event: 1, k: 0 }]);
  assert.deepEqual(r.byEvent[0], r.byEvent[1]);
});

test('an unplayable stretch: no fingering, and the error says where', () => {
  // F on the 6th string at fret 1 with B flat a fourth above the open 1st string: five frets from the index
  assert.throws(() => solve([{ time: 2, duration: 1, pitches: [41, 70] }]), (e) => {
    assert.equal(e.code, 'UNPLAYABLE');
    assert.equal(e.time, 2);
    assert.deepEqual(e.pitches, [41, 70]);
    assert.match(e.message, /no playable fingering at beat 2 \(MIDI 41 70\)/);
    return true;
  });
  // two notes that both exist only on the 6th string
  assert.throws(() => solve([{ time: 0, pitches: [40, 41] }]), { code: 'UNPLAYABLE' });
});

test('the playability check flags a piece of five-fret stretches', () => {
  const r = solve(seq([[41, 69], [41, 69], [41, 69]]));
  assert.equal(places(r), '6/1/1 1/5/4 6/1/1 1/5/4 6/1/1 1/5/4');
  assert.equal(r.report.ok, false);
  assert.deepEqual(r.report.checks.filter((c) => !c.ok).map((c) => c.name), ['stretch']);
  assert.match(check(r.report, 'stretch').detail, /3 moments spanning five frets/);
});

test('the playability check flags a fingering no hand can make', () => {
  const r = solve(seq([48, [52, 55, 60]]));
  assert.ok(r.report.ok);
  // by hand: fret 1 with the index and fret 7 with the middle finger
  const stretched = { ...r, events: r.events.map((e, i) => (i ? { ...e, notes: [{ id: 1, string: 6, fret: 1, finger: 1 }, { id: 2, string: 1, fret: 7, finger: 2 }] } : e)) };
  const chords = check(checkPlayability(stretched), 'chords');
  assert.equal(chords.ok, false);
  assert.match(chords.detail, /1 impossible: beat 1: s6f1\(1\) s1f7\(2\)/);
  // by hand: every note of the chord on one string
  const oneString = { ...r, events: r.events.map((e, i) => (i ? { ...e, notes: e.notes.map((x) => ({ ...x, string: 1 })) } : e)) };
  assert.match(check(checkPlayability(oneString), 'chords').detail, /two notes on one string/);
});

test('the playability check flags a wrong pitch and a note left unplaced', () => {
  const r = solve(seq(C_SCALE));
  const wrong = { ...r, notes: r.notes.map((n, i) => (i === 2 ? { ...n, fret: n.fret + 1 } : n)) };
  assert.equal(check(checkPlayability(wrong), 'pitch').ok, false);
  const unplaced = { ...r, notes: r.notes.map((n, i) => (i === 2 ? { ...n, string: undefined } : n)) };
  assert.equal(check(checkPlayability(unplaced), 'placed').ok, false);
});

test('the playability check flags an eight-fret jump in 50 ms', () => {
  const r = solve(seq(C_SCALE));
  const fast = { ...r, secondsPerBeat: 0.05, events: r.events.map((e, i) => (i === 3 ? { ...e, position: 9 } : e)) };
  const shifts = check(checkPlayability(fast), 'shifts');
  assert.equal(shifts.ok, false);
  assert.match(shifts.detail, /too fast: beat 3: 8 frets in 50 ms/);
});

test('notes out of range are refused before the search', () => {
  for (const pitch of [39, 80, 0, 127]) {
    assert.throws(() => solve([{ time: 0, pitch: 60 }, { time: 1, pitch }]), (e) => {
      assert.ok(e instanceof RangeError);
      assert.equal(e.code, 'OUT_OF_RANGE');
      assert.equal(e.time, 1);
      assert.deepEqual(e.pitches, [pitch]);
      return true;
    });
  }
  assert.equal(places(solve(seq([40, 79]))), '6/0/0 1/15/3');     // the lowest and the highest note there are
});

test('frets over 12 are used only when a note has no other place', () => {
  const r = solve(seq([76, 77, 79]));
  assert.deepEqual(r.notes.map((n) => n.fret), [12, 13, 15]);
  assert.ok(r.notes.every((n) => n.string === 1));
});

test('determinism: the same input gives the same output', () => {
  const tune = [...seq(C_SCALE, 0.5), { time: 4, duration: 2, pitches: [48, 52, 55, 60] }, { time: 4, duration: 4, pitch: 36 + 12 }];
  const a = JSON.stringify(solve(tune, { bpm: 132 }));
  for (let i = 0; i < 3; i++) assert.equal(JSON.stringify(solve(tune, { bpm: 132 })), a);
  // and another piece solved in between changes nothing
  solve(seq([57, 59, 61, 62, 64, 66, 68, 69]));
  assert.equal(JSON.stringify(solve(JSON.parse(JSON.stringify(tune)), { bpm: 132 })), a);
});

test('the input is not changed', () => {
  const tune = seq([48, [52, 55], 60]);
  const before = JSON.stringify(tune);
  solve(tune);
  assert.equal(JSON.stringify(tune), before);
});

test('drop D: the low D is the open 6th string', () => {
  const r = solve(seq([38, 45, 50, 54]), { tuning: 'dropD' });
  assert.equal(places(r), '6/0/0 5/0/0 4/0/0 4/4/1');
  assert.deepEqual(r.tuning, [...TUNINGS.dropD]);
  assert.ok(r.report.ok);
  assert.throws(() => solve(seq([38])), { code: 'OUT_OF_RANGE' });      // not there in standard tuning
});

test('a tuning given as MIDI numbers, with another number of strings', () => {
  const r = solve(seq([28, 31, 33, 35, 36, 40]), { tuning: [28, 33, 38, 43] });   // a four-string bass
  assert.equal(places(r), '4/0/0 4/3/2 3/0/0 3/2/1 3/3/2 2/2/1');
  assert.ok(soundsRight(r));
  assert.ok(r.report.ok);
});

test('a capo: frets are counted from it', () => {
  const r = solve(seq([50, 52, 54, 55, 57]), { capo: 2 });      // the C major shapes, sounding in D
  assert.equal(places(r), '5/3/2 4/0/0 4/2/1 4/3/2 3/0/0');
  assert.equal(r.capo, 2);
  assert.ok(soundsRight(r));
  assert.ok(r.report.ok);
  assert.throws(() => solve(seq([40]), { capo: 2 }), { code: 'OUT_OF_RANGE' });
});

test('transpose: pitches as guitar music is written, an octave above sounding', () => {
  const written = solve(seq(C_SCALE.map((m) => m + 12)), { transpose: -12 });
  assert.equal(places(written), places(solve(seq(C_SCALE))));
  assert.equal(written.notes[0].pitch, 60);
  assert.equal(written.notes[0].sounding, 48);
});

test('tempo: bpm and secondsPerBeat', () => {
  assert.equal(solve(seq([48])).secondsPerBeat, 0.6);
  assert.equal(solve(seq([48]), { bpm: 120 }).secondsPerBeat, 0.5);
  assert.equal(solve(seq([48]), { bpm: 120, secondsPerBeat: 1 }).secondsPerBeat, 1);
});

test('bad input and bad options are TypeErrors', () => {
  assert.throws(() => solve({}), TypeError);
  assert.throws(() => solve([{ time: 0, pitch: 60.5 }]), TypeError);
  assert.throws(() => solve([{ time: 0, pitches: ['C4'] }]), TypeError);
  assert.throws(() => solve([{ pitch: 60 }]), TypeError);
  assert.throws(() => solve([{ time: -1, pitch: 60 }]), TypeError);
  assert.throws(() => solve([{ time: 0, duration: 0, pitch: 60 }]), TypeError);
  assert.throws(() => solve([], { tuning: 'banjo' }), TypeError);
  assert.throws(() => solve([], { tuning: [40.5, 45] }), TypeError);
  assert.throws(() => solve([], { capo: -1 }), TypeError);
  assert.throws(() => solve([], { bpm: 0 }), TypeError);
  assert.throws(() => solve([], { transpose: 0.5 }), TypeError);
});

test('an empty piece is an empty fingering', () => {
  const r = solve([]);
  assert.deepEqual(r.notes, []);
  assert.deepEqual(r.events, []);
  assert.equal(r.cost, 0);
  assert.ok(r.report.ok);
});

test('the costs are frozen', () => {
  assert.ok(Object.isFrozen(COSTS));
  assert.ok(Object.isFrozen(TUNINGS) && Object.isFrozen(TUNINGS.standard));
});

test('a cost override can change a fingering without changing later defaults', () => {
  const events = seq([71, 64, 71]);
  const defaults = solve(events);
  const costs = Object.freeze({ fretted: 10 });
  const changed = solve(events, { costs });
  assert.equal(defaults.byEvent[1][0].fret, 5);
  assert.equal(changed.byEvent[1][0].fret, 0);
  assert.ok(soundsRight(changed));
  assert.deepEqual(solve(events), defaults);
  assert.deepEqual(solve(events, { costs: {} }), defaults);
  assert.deepEqual(costs, { fretted: 10 });
  assert.equal(COSTS.fretted, 0.15);
});

test('hand costs are isolated even when the same fingerings are memoized', () => {
  const events = seq([[41, 55]]);
  const tuning = [40, 50]; // only one placement: frets 1 and 5
  const defaults = solve(events, { tuning });
  for (const span4 of [0, 3, 0]) {
    const changed = solve(events, { tuning, costs: { span4 } });
    assert.deepEqual(changed.byEvent, defaults.byEvent);
    assert.ok(Math.abs(changed.cost - (defaults.cost - COSTS.span4 + span4)) < 1e-10);
    assert.deepEqual(changed.report, defaults.report);
    assert.deepEqual(solve(events, { tuning }), defaults);
  }
});

test('solveVoices uses the same per-call overrides as solve', () => {
  const pitches = [71, 64, 71];
  const piece = { notes: pitches.map((midi) => ({ midi, duration: 1 })) };
  const costs = { fretted: 10 };
  const expected = solve(seq(pitches), { costs });
  assert.deepEqual(solveVoices(piece, { costs }).byVoice.notes, expected.byEvent);
  assert.equal(solveVoices(piece, { costs }).cost, expected.cost);
  assert.notDeepEqual(solveVoices(piece).byVoice.notes, expected.byEvent);
});

test('invalid overrides are refused even for empty inputs', () => {
  for (const costs of [null, [], 3, 'fretted', { typo: 1 }, { toString: 1 },
    { fretted: '1' }, { fretted: null }, { fretted: undefined }, { fretted: NaN }, { fretted: Infinity }]) {
    assert.throws(() => solve([], { costs }), TypeError);
    assert.throws(() => solveVoices({ notes: [] }, { costs }), TypeError);
  }
  assert.throws(() => solve([], { costs: { typo: 1 } }), /typo/);
  assert.throws(() => solve([], { costs: { fretted: '1' } }), /fretted/);
});

test('overriding costs cannot make an impossible hand playable', () => {
  const events = seq([[41, 58]]);
  const tuning = [40, 50];
  assert.throws(() => solve(events, { tuning, costs: { stretch: 0, reach: 0, span4: 0 } }),
    { code: 'UNPLAYABLE' });
});

// ── voices of sequential notes ──

test('voices: a scale then a chord, written an octave above sounding', () => {
  const piece = { bpm: 90, notes: [...C_SCALE.map((m) => ({ duration: 1, midi: m + 12 })), { duration: 2, midis: [60, 64, 67, 72] }] };
  const r = solveVoices(piece, { transpose: -12 });
  assert.ok(soundsRight(r));
  assert.equal(r.notes.slice(0, 8).map((n) => `${n.string}/${n.fret}`).join(' '), '5/3 4/0 4/2 4/3 3/0 3/2 2/0 2/1');
  assert.ok(r.report.ok);
  assert.equal(r.secondsPerBeat, 60 / 90);
  const a = annotateVoices(piece, r);
  assert.ok(a.notes.every((n) => Array.isArray(n.fingering) && n.fingering.length === ((n.midis && n.midis.length) || 1)));
  assert.equal(piece.notes[0].fingering, undefined);
});

test('voices: a tied pair is one note', () => {
  const piece = { bpm: 90, notes: [{ duration: 1, midi: 69, tie: true }, { duration: 1, midi: 69 }] };
  const r = solveVoices(piece);
  assert.equal(r.notes.length, 1);
  assert.equal(r.notes[0].end, 2);
  assert.equal(r.notes[0].refs.length, 2);
  assert.equal(r.notes[0].refs[1].tie, true);
  assert.equal(r.byVoice.notes[1][0].tie, true);
  assert.equal(annotateVoices(piece, r).notes[1].fingering[0].tie, true);
});

test('voices: a rest breaks a tie and takes its time', () => {
  const r = solveVoices([[{ duration: 1, midi: 60, tie: true }, { duration: 2, rest: true }, { duration: 1, midi: 60 }]]);
  assert.deepEqual(r.notes.map((n) => [n.time, n.end]), [[0, 1], [3, 4]]);
  assert.deepEqual(r.byVoice[0][1], []);
});

test('voices: a melody over a bass gives the same fingering as the same notes as events', () => {
  const piece = {
    notes: [{ duration: 1, rest: true }, { duration: 1, midi: 59 }, { duration: 1, midi: 64 }, { duration: 1, midi: 59 }],
    notes2: [{ duration: 4, midi: 40 }],
  };
  const v = solveVoices(piece, { bpm: 80 });
  const e = solve([{ time: 1, pitch: 59 }, { time: 2, pitch: 64 }, { time: 3, pitch: 59 }, { time: 0, duration: 4, pitch: 40 }], { bpm: 80 });
  assert.equal(places(v), places(e));
  assert.equal(v.cost, e.cost);
  assert.deepEqual(Object.keys(v.byVoice), ['notes', 'notes2']);
  assert.deepEqual(v.byVoice.notes2, [[{ string: 6, fret: 0, finger: 0 }]]);
});

test('maxFret lets a note with no other place go higher up the neck', () => {
  assert.throws(() => solve(seq([83])), { code: 'OUT_OF_RANGE' });
  assert.deepEqual(solve(seq([83]), { maxFret: 19 }).notes.map((n) => [n.string, n.fret]), [[1, 19]]);
  assert.throws(() => solve(seq([84]), { maxFret: 19 }), /fret 0-19 \(this tuning sounds MIDI 40-83\)/);
  assert.throws(() => solve(seq([77]), { maxFret: 12 }), { code: 'OUT_OF_RANGE' });
  // it only adds places for notes that had none: everything else is fingered the same
  const scale = seq([...C_SCALE, 76, 79]);
  assert.equal(places(solve(scale, { maxFret: 24 })), places(solve(scale)));
  for (const maxFret of [11, 25, 15.5, '19', NaN]) assert.throws(() => solve(seq([40]), { maxFret }), /maxFret must be/);
});

test('an open string under a stopped higher note, when nothing else can be held (Sor, Op. 13 No. 6)', () => {
  const r = solve([{ time: 0, duration: 1, pitches: [40, 52, 56, 59, 62, 71] }]);
  assert.deepEqual(r.byEvent[0].map((p) => `${p.string}/${p.fret}`), ['6/0', '5/7', '4/6', '2/0', '3/7', '1/7']);
  assert.ok(check(r.report, 'chords').ok);
});

test('a fret over the 12th when the chord has no other place (Tárrega, Prelude No. 4)', () => {
  const r = solve([{ time: 0, duration: 1, pitches: [68, 71, 76] }]);
  assert.deepEqual(r.byEvent[0].map((p) => `${p.string}/${p.fret}`), ['3/13', '2/12', '1/12']);
});

test('six frets are a hand from the 7th fret up (Tárrega, Danza odalisca)', () => {
  const r = solve([{ time: 0, duration: 1, pitches: [47, 59, 68, 76] }]);
  assert.ok(soundsRight(r));
  assert.ok(check(r.report, 'chords').ok);
});
