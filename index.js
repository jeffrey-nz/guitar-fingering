/**
 * Left-hand fingering for guitar: for every note of a piece, the STRING, the FRET and the FINGER that plays
 * it, chosen for the whole piece at once so the hand moves as little as it can.
 *
 *   import { solve } from 'guitar-fingering';
 *   const r = solve([{ time: 0, duration: 1, pitch: 48 }, { time: 1, duration: 1, pitch: 50 }]);
 *   r.notes    [{ id, time, end, pitch, sounding, string, fret, finger, refs }]
 *   r.events   [{ time, position, notes: [{ id, string, fret, finger }], released, cut, held }]
 *   r.byEvent  one entry per input event: [{ string, fret, finger }] in the order of its pitches
 *   r.report   { ok, checks: [{ name, ok, detail }] }
 *
 * Choosing each note or chord on its own (the lowest frets, packed close) cannot see the note before or the
 * note after, so a melody can jump from the 5th position to the open strings and back, and a bass note held
 * under a melody can be given the string the melody then needs. This chooses the sequence:
 *
 *   - STATES. At each moment a new note starts, the state is every note then sounding (the new ones and those
 *     still held from before) with its string, fret and finger, and the hand's POSITION: the fret the index
 *     finger lies at. A note's candidate strings are those it can be played on at fret 0-12 (15 if it has no
 *     other way). Simultaneous notes are on different strings, the higher pitch on the thinner string
 *     (given up only for a moment no hand could hold otherwise).
 *   - A HAND. Fingers 1-4; a finger holds one fret (the index may lie across several strings: a barre; another
 *     finger across two neighbouring strings at most); a higher finger never sits at a lower fret; two fingers
 *     at the same fret put the lower one on the thicker string; neighbouring fingers stretch at most one fret
 *     beyond one-per-fret, and the hand spans at most five frets (index to little finger four frets apart);
 *     from the 7th fret up, where the frets are narrow, one more of each, at a high cost.
 *   - COSTS. Moving the hand (more for a bigger move, and twice as much when the notes come fast), a finger
 *     jumping straight from one place to another, a stretch, a barre, a note cut off by playing its string
 *     again while it should ring, letting go of a held note early, high frets, and a small price on every
 *     fretted note, so an open string is taken where it gives the same note in a low position.
 *   - SEARCH. A beam search over the states, keeping the BEAM_WIDTH cheapest histories at each moment; the
 *     cheapest at the end is the fingering. Deterministic: the same input always gets the same fingering.
 *
 * checkPlayability(result) judges a fingering by program (every chord a hand can make, no big shifts at speed).
 */

/** Open strings as sounding MIDI numbers, thickest string first (the order "EADGBE" is spelled in). */
export const TUNINGS = Object.freeze({
  standard: Object.freeze([40, 45, 50, 55, 59, 64]),      // E A D G B E
  dropD: Object.freeze([38, 45, 50, 55, 59, 64]),         // D A D G B E
  doubleDropD: Object.freeze([38, 45, 50, 55, 59, 62]),   // D A D G B D
  dadgad: Object.freeze([38, 45, 50, 55, 57, 62]),        // D A D G A D
  openD: Object.freeze([38, 45, 50, 54, 57, 62]),         // D A D F# A D
  openG: Object.freeze([38, 43, 50, 55, 59, 62]),         // D G D G B D
  halfStepDown: Object.freeze([39, 44, 49, 54, 58, 63]),  // Eb Ab Db Gb Bb Eb
});

export const MAX_FRET = 12;        // a note is looked for at frets 0-12 …
export const MAX_FRET_HARD = 15;   // … and up to 15 only if it has no other place (options.maxFret moves this)
export const BEAM_WIDTH = 160;     // histories kept at each moment
const WIDE_FROM = 7;               // from this fret up a hand may span six frets
const MAXF = MAX_FRET, BEAM = BEAM_WIDTH;

export const COSTS = Object.freeze({
  fretted: 0.15,          // every fretted note (so a low open string wins a tie)
  height: 0.05,           // per fret of the index finger's position above the 4th (the low positions cost the same)
  pinky: 0.12,            // the little finger, the weakest (a position that covers the piece with 1-3 wins)
  highFret: 0.6,          // per fret over 12
  shift: 0.7,             // any move of the hand …
  shiftPerFret: 0.45,     // … and per fret moved
  fast: 0.18,             // seconds: a move with less time than this costs twice
  jump: 0.45,             // the same finger straight to another string or fret
  jumpAdjacent: 0.15,     // … to the neighbouring string at the same fret
  stretch: 0.7,           // per fret beyond one-finger-per-fret between two fingers
  span4: 0.8,             // index to little finger four frets apart
  reach: 9,               // a hand over six frets, allowed from the 7th fret up: the last thing tried
  barre: 0.9,             // the index across three or more strings
  smallBarre: 0.3,        // a finger across two strings
  cut: 1.2,               // a held note cut off by its string being played again
  release: 1.0,           // a held fretted note let go before it ends
  natural: 0.12,          // a finger off its one-finger-per-fret place in the position
  openUp: 0.35,           // an open string while the hand is up the neck (3rd position or higher): its colour and
                          // its ring break the line, so the note is better taken in the position
  disorder: 0.5,          // a held note and a new one with the higher pitch on the thicker string
});

// ── options ──────────────────────────────────────────────────────────────────────────────────────────────

function costsOf(overrides) {
  if (overrides === undefined) return COSTS;
  if (overrides === null || typeof overrides !== 'object' ||
      (Object.getPrototypeOf(overrides) !== Object.prototype && Object.getPrototypeOf(overrides) !== null)) {
    throw new TypeError('costs must be an object of cost overrides');
  }
  const costs = { ...COSTS };
  for (const key of Reflect.ownKeys(overrides)) {
    if (!Object.hasOwn(COSTS, key)) throw new TypeError(`unknown cost "${String(key)}"`);
    const value = overrides[key];
    if (!Number.isFinite(value)) throw new TypeError(`costs.${key} must be a finite number`);
    costs[key] = value;
  }
  return costs;
}

function tuningOf(tuning = 'standard') {
  const list = typeof tuning === 'string' ? TUNINGS[tuning] : tuning;
  if (!list) throw new TypeError(`unknown tuning "${tuning}" (known: ${Object.keys(TUNINGS).join(', ')}; or give the open strings as MIDI numbers, thickest first)`);
  if (!Array.isArray(list) || list.length < 1 || list.length > 12 || !list.every(Number.isInteger)) {
    throw new TypeError('tuning must be a name or an array of 1-12 whole MIDI numbers, thickest string first');
  }
  return [...list];
}

/** The instrument: { n strings, open: { 1: thinnest string's open pitch … n: thickest } } with the capo on. */
function instrument(options = {}) {
  const tuning = tuningOf(options.tuning);
  const capo = options.capo ?? 0;
  if (!Number.isInteger(capo) || capo < 0 || capo > 12) throw new TypeError('capo must be a whole number of frets, 0-12');
  const maxFret = options.maxFret ?? MAX_FRET_HARD;
  if (!Number.isInteger(maxFret) || maxFret < MAXF || maxFret > 24) throw new TypeError(`maxFret must be a whole number of frets, ${MAXF}-24`);
  const n = tuning.length;
  const open = {};
  tuning.forEach((m, i) => { open[n - i] = m + capo; });
  return { n, open, tuning, capo, maxFret };
}

function tempoOf(options = {}, fallbackBpm) {
  if (options.secondsPerBeat != null) {
    if (!(options.secondsPerBeat > 0)) throw new TypeError('secondsPerBeat must be a positive number');
    return options.secondsPerBeat;
  }
  const bpm = options.bpm ?? fallbackBpm ?? 100;
  if (!(bpm > 0)) throw new TypeError('bpm must be a positive number');
  return 60 / bpm;
}

function transposeOf(options = {}) {
  const tr = options.transpose ?? 0;
  if (!Number.isInteger(tr)) throw new TypeError('transpose must be a whole number of semitones');
  return tr;
}

// ── input ────────────────────────────────────────────────────────────────────────────────────────────────

/** One item per pitch per onset (a melody and a bass meeting on one note is one string), in time order. */
function mergeItems(raw, spb) {
  const key = (it) => `${it.t.toFixed(4)}|${it.midi}`;
  const by = new Map();
  for (const it of raw.sort((a, b) => a.t - b.t || a.midi - b.midi)) {
    const k = key(it);
    if (by.has(k)) { const o = by.get(k); o.end = Math.max(o.end, it.end); o.refs.push(...it.refs); } else by.set(k, it);
  }
  const items = [...by.values()];
  items.forEach((it, i) => { it.id = i; it.secs = (it.end - it.t) * spb; });
  return items;
}

function pitchesOf(e, where) {
  const ps = Array.isArray(e.pitches) ? e.pitches : (e.pitch == null ? [] : [e.pitch]);
  for (const m of ps) if (!Number.isInteger(m)) throw new TypeError(`${where}: a pitch must be a whole MIDI number, got ${JSON.stringify(m)}`);
  return ps;
}

/** Plain events: [{ time, duration, pitch | pitches }] (time and duration in beats). */
function itemsFromEvents(events, transpose, spb) {
  if (!Array.isArray(events)) throw new TypeError('events must be an array of { time, duration, pitch | pitches }');
  const raw = [];
  events.forEach((e, idx) => {
    const where = `event ${idx}`;
    if (!e || typeof e !== 'object') throw new TypeError(`${where}: not an object`);
    if (!Number.isFinite(e.time) || e.time < 0) throw new TypeError(`${where}: time must be a number of beats, 0 or more`);
    const d = e.duration ?? 1;
    if (!(Number.isFinite(d) && d > 0)) throw new TypeError(`${where}: duration must be a positive number of beats`);
    pitchesOf(e, where).forEach((m, k) => {
      raw.push({ t: e.time, end: e.time + d, midi: m + transpose, written: m, refs: [{ event: idx, k }] });
    });
  });
  return mergeItems(raw, spb);
}

/** The voices of a piece, as [name, notes] pairs: an array of voices, or an object with notes, notes2, notes3… */
function voiceList(piece) {
  if (Array.isArray(piece)) return piece.map((v, i) => [i, v]);
  if (!piece || typeof piece !== 'object') throw new TypeError('voices must be an array of voices or an object with notes, notes2…');
  return Object.keys(piece)
    .filter((k) => /^notes\d*$/.test(k) && Array.isArray(piece[k]))
    .sort((a, b) => (Number(a.slice(5)) || 1) - (Number(b.slice(5)) || 1))
    .map((k) => [k, piece[k]]);
}

/** Voices of sequential notes: every sounding pitch, ties joined, a unison in two voices played once. */
function itemsFromVoices(piece, transpose, spb) {
  const raw = [];
  for (const [v, notes] of voiceList(piece)) {
    if (!Array.isArray(notes)) throw new TypeError(`voice ${v}: not an array of notes`);
    let t = 0;
    const open = new Map();         // pitch → item still tied into the next note
    notes.forEach((n, idx) => {
      const d = n.duration || 1;
      if (!n.rest) {
        const ms = ((n.midis && n.midis.length) ? n.midis : [n.midi]).filter((m) => typeof m === 'number');
        for (const m of ms) if (!Number.isInteger(m)) throw new TypeError(`voice ${v}, note ${idx}: a pitch must be a whole MIDI number, got ${m}`);
        const next = new Map();
        ms.forEach((m, k) => {
          const tied = open.get(m);
          if (tied && Math.abs(tied.end - t) < 1e-6) {
            tied.end = t + d; tied.refs.push({ voice: v, index: idx, k, tie: true });
            if (n.tie) next.set(m, tied);
          } else {
            const it = { t, end: t + d, midi: m + transpose, written: m, refs: [{ voice: v, index: idx, k }] };
            raw.push(it);
            if (n.tie) next.set(m, it);
          }
        });
        open.clear(); for (const [m, it] of next) open.set(m, it);
      } else open.clear();
      t += d;
    });
  }
  return mergeItems(raw, spb);
}

// ── the hand ─────────────────────────────────────────────────────────────────────────────────────────────

function candidates(midi, inst, high = false) {
  const out = [];
  for (let s = 1; s <= inst.n; s++) { const f = midi - inst.open[s]; if (f >= 0 && f <= MAXF) out.push({ string: s, fret: f }); }
  if (!out.length || high) for (let s = 1; s <= inst.n; s++) { const f = midi - inst.open[s]; if (f >= 0 && f <= inst.maxFret && !out.some((c) => c.string === s)) out.push({ string: s, fret: f }); }
  return out;
}

/**
 * Is this set of pressed notes one hand? [{ string, fret, finger }] (fretted only). Returns the cost and the
 * hand's position (where the index lies), or null if no hand can hold it.
 */
export function handCost(pressed) {
  return handCostWith(pressed, COSTS);
}

function handCostWith(pressed, C) {
  if (!pressed.length) return { cost: 0, position: null };
  const byF = new Map();
  for (const p of pressed) { if (!byF.has(p.finger)) byF.set(p.finger, []); byF.get(p.finger).push(p); }
  let cost = 0;
  for (const [f, ps] of byF) {
    if (new Set(ps.map((p) => p.fret)).size > 1) return null;              // one finger, one fret
    if (ps.length > 1) {
      const ss = ps.map((p) => p.string).sort((a, b) => a - b);
      if (f === 1) cost += ss.length >= 3 ? C.barre : C.smallBarre;
      else if (ps.length > 2 || ss[1] - ss[0] !== 1) return null;           // another finger: two neighbours at most
      else cost += C.smallBarre;
    }
  }
  const fs = [...byF.keys()].sort((a, b) => a - b);
  const fretOf = (f) => byF.get(f)[0].fret;
  //   the frets are narrow from the 7th up, and printed fingerings ask for six there (Tárrega's Danza odalisca)
  const wide = fretOf(fs[0]) >= WIDE_FROM ? 1 : 0;
  for (let i = 0; i < fs.length; i++) for (let j = i + 1; j < fs.length; j++) {
    const a = fs[i], b = fs[j], fa = fretOf(a), fb = fretOf(b);
    if (fb < fa) return null;                                               // a higher finger at a lower fret
    if (fb === fa) {
      //   same fret, two fingers: the lower finger on the thicker string, and the higher one not under a barre
      if (!(Math.min(...byF.get(a).map((p) => p.string)) > Math.max(...byF.get(b).map((p) => p.string)))) return null;
    }
    const over = (fb - fa) - (b - a);
    if (over > 1 + wide) return null;                                               // more than a fret's stretch
    if (over > 0) cost += C.stretch * over;
  }
  const lo = fretOf(fs[0]), hi = fretOf(fs[fs.length - 1]);
  if (hi - lo > 4 + wide) return null;
  if (hi - lo > 4) cost += C.reach;
  if (hi - lo === 4) cost += C.span4;
  const P = Math.min(...pressed.map((p) => p.fret - p.finger + 1));
  if (P < 1 && pressed.some((p) => p.fret - p.finger + 1 < 0)) return null;  // a finger behind the nut
  for (const p of pressed) if (p.fret - P + 1 !== p.finger) cost += C.natural;
  return { cost, position: Math.max(1, P) };
}

/**
 * Every way the new items can go on strings, ordered by pitch: the higher pitch on the thinner string, unless
 * `cross`. `high` offers frets over the 12th to a note that has a lower place too.
 */
function placements(newItems, inst, cross = false, high = false) {
  const asc = [...newItems].sort((a, b) => a.midi - b.midi);
  const out = [];
  const rec = (i, used, maxStr, acc) => {
    if (i === asc.length) { out.push(acc.slice()); return; }
    for (const c of candidates(asc[i].midi, inst, high)) {
      if ((!cross && c.string >= maxStr) || used.has(c.string)) continue;     // higher pitch → strictly thinner string
      used.add(c.string); acc.push({ id: asc[i].id, ...c });
      rec(i + 1, used, c.string, acc);
      acc.pop(); used.delete(c.string);
    }
  };
  rec(0, new Set(), inst.n + 1, []);
  return out;
}

const _fmemo = new Map();
function fingerings(placed, heldPressed, C, memo) {
  const key = placed.map((p) => `${p.string}.${p.fret}`).join(',') + '|' + heldPressed.map((p) => `${p.string}.${p.fret}.${p.finger}`).join(',');
  let res = memo.get(key);
  if (!res) {
    res = fingeringsOf(placed, heldPressed, C);
    if (memo.size > 200000) memo.clear();
    memo.set(key, res);
  }
  //   the memo is keyed by places, not notes: put this call's note ids back on
  const fr = placed.filter((p) => p.fret > 0);
  return res.map((r) => ({ hand: r.hand, fingers: r.fingers.map((q, i) => ({ ...q, id: fr[i].id })) }));
}
function fingeringsOf(placed, heldPressed, C) {
  //   fingers for the new fretted notes, with the held ones fixed
  const fr = placed.filter((p) => p.fret > 0);
  const out = [];
  const rec = (i, acc) => {
    if (i === fr.length) {
      const pressed = [...heldPressed, ...acc];
      const h = handCostWith(pressed, C);
      if (h) out.push({ fingers: acc.slice(), hand: h });
      return;
    }
    for (let f = 1; f <= 4; f++) { acc.push({ ...fr[i], finger: f }); rec(i + 1, acc); acc.pop(); }
  };
  rec(0, []);
  return out;
}

const PASSES = [[false, false], [true, false], [false, true], [true, true]];   // [cross, high]

// ── the search ───────────────────────────────────────────────────────────────────────────────────────────

function fail(code, message, extra) {
  const e = new (code === 'OUT_OF_RANGE' ? RangeError : Error)(message);
  e.code = code;
  return Object.assign(e, extra);
}

function search(items, inst, spb, C) {
  //   memoized hand costs depend on the weights; share only the default-cost memo between calls
  const memo = C === COSTS ? _fmemo : new Map();
  for (const it of items) {
    if (!candidates(it.midi, inst).length) {
      const lo = Math.min(...Object.values(inst.open)), hi = Math.max(...Object.values(inst.open)) + inst.maxFret;
      throw fail('OUT_OF_RANGE', `pitch ${it.written} at beat ${it.t} is out of range: no string plays it at fret 0-${inst.maxFret} (this tuning sounds MIDI ${lo}-${hi})`, { time: it.t, pitches: [it.written] });
    }
  }
  const times = [...new Set(items.map((it) => +it.t.toFixed(4)))].sort((a, b) => a - b);
  const startAt = new Map(times.map((t) => [t, []]));
  for (const it of items) startAt.get(+it.t.toFixed(4)).push(it);
  //   a history: { cost, P, ring: Map(id → { string, fret, finger, end }), last: [pressed of the last event], parent, choice }
  let beam = [{ cost: 0, P: null, ring: new Map(), last: [], parent: null, choice: null, t: -1 }];
  for (const t of times) {
    const fresh = startAt.get(t);
    const next = [];
    //   the usual places first; only when no hand holds the moment, a lower note on a thinner string (an open B
    //   under a stopped D: Sor's Op. 13 No. 6), then frets over the 12th for a note that has a lower place too
    //   (Tárrega's Prelude No. 4: G#5 B5 E6 at 13 12 12), then both
    for (const [cross, high] of PASSES) {
      if (next.length) break;
      const pl = placements(fresh, inst, cross, high);
      for (const h of beam) {
        //   what still rings at t
        const ringing = [...h.ring.entries()].filter(([, r]) => r.end > t + 1e-6);
        for (const p of pl) {
          const newStrings = new Set(p.map((x) => x.string));
          let extra = 0, cuts = 0;
          const keep = [];
          for (const [id, r] of ringing) {
            if (newStrings.has(r.string)) { extra += C.cut; cuts++; continue; }   // its string is played again: it stops
            keep.push([id, r]);
          }
          //   order: a held note and a new one keep the higher pitch on the thinner string
          const allPitch = [...keep.map(([, r]) => ({ midi: inst.open[r.string] + r.fret, string: r.string })), ...p.map((x) => ({ midi: inst.open[x.string] + x.fret, string: x.string }))];
          allPitch.sort((a, b) => a.midi - b.midi);
          let ordered = true;
          for (let i = 1; i < allPitch.length; i++) if (allPitch[i].midi > allPitch[i - 1].midi && allPitch[i].string > allPitch[i - 1].string) ordered = false;
          //   held fretted notes the hand keeps: try keeping all, then letting go of all of them
          const heldFretted = keep.filter(([, r]) => r.fret > 0);
          const options = heldFretted.length ? [heldFretted, []] : [[]];
          for (const held of options) {
            const released = heldFretted.length - held.length;
            const heldPressed = held.map(([, r]) => ({ string: r.string, fret: r.fret, finger: r.finger }));
            for (const fg of fingerings(p, heldPressed, C, memo)) {
              const pressedNew = fg.fingers;
              const handP = fg.hand.position;
              let cost = h.cost + extra + released * C.release + fg.hand.cost + (ordered ? 0 : C.disorder);
              for (const x of p) cost += x.fret > 0 ? C.fretted : (h.P != null && h.P >= 3 && handP == null ? C.openUp : 0);
              for (const x of p) if (x.fret > MAXF) cost += C.highFret * (x.fret - MAXF);
              let P = handP;
              if (P == null) P = h.P;                                             // open strings: the hand stays
              if (P != null) cost += C.height * Math.max(0, P - 4);
              for (const n of pressedNew) if (n.finger === 4) cost += C.pinky;
              const gap = h.t >= 0 ? (t - h.t) * spb : 1;
              if (handP != null && h.P != null && handP !== h.P) {
                const d = Math.abs(handP - h.P);
                cost += (C.shift + C.shiftPerFret * d) * (gap < C.fast ? 2 : 1);
              }
              for (const n of pressedNew) {
                const was = h.last.find((q) => q.finger === n.finger);
                if (was && (was.string !== n.string || was.fret !== n.fret)) cost += (was.fret === n.fret && Math.abs(was.string - n.string) === 1) ? C.jumpAdjacent : C.jump;
              }
              const ring = new Map(keep.filter(([, r]) => r.fret === 0 || held.some(([hid]) => hid === r.id)).map(([id, r]) => [id, r]));
              for (const x of p) {
                const it = items[x.id];
                const fi = x.fret > 0 ? pressedNew.find((q) => q.id === x.id).finger : 0;
                ring.set(x.id, { id: x.id, string: x.string, fret: x.fret, finger: fi, end: it.end });
              }
              next.push({ cost, P, ring, last: pressedNew.length ? pressedNew : h.last, parent: h, t,
                choice: { time: t, position: P, notes: p.map((x) => ({ id: x.id, string: x.string, fret: x.fret, finger: x.fret > 0 ? pressedNew.find((q) => q.id === x.id).finger : 0 })), released, cut: cuts, held: held.length } });
            }
          }
        }
      }
    }
    if (!next.length) {
      const ps = fresh.map((x) => x.written);
      throw fail('UNPLAYABLE', `no playable fingering at beat ${t} (MIDI ${ps.join(' ')}): no hand holds these notes together`, { time: t, pitches: ps });
    }
    next.sort((a, b) => a.cost - b.cost);
    //   keep the cheapest, but not BEAM copies of one placement differing only in what is held
    const seen = new Set();
    beam = [];
    for (const s of next) {
      const k = `${s.P}|${[...s.ring.values()].map((r) => `${r.id}:${r.string}:${r.fret}:${r.finger}`).join(',')}`;
      if (seen.has(k)) continue;
      seen.add(k); beam.push(s);
      if (beam.length >= BEAM) break;
    }
  }
  const best = beam[0];
  const events = [];
  for (let h = best; h && h.choice; h = h.parent) events.push(h.choice);
  events.reverse();
  for (const c of events) for (const x of c.notes) Object.assign(items[x.id], { string: x.string, fret: x.fret, finger: x.finger });
  const notes = items.map((it) => ({ id: it.id, time: it.t, end: it.end, pitch: it.written, sounding: it.midi, string: it.string, fret: it.fret, finger: it.finger, refs: it.refs }));
  const result = { notes, events, cost: best.cost, secondsPerBeat: spb, tuning: inst.tuning, capo: inst.capo };
  result.report = checkPlayability(result);
  return result;
}

/**
 * The fingering for a list of events: [{ time, duration, pitch | pitches }], time and duration in beats,
 * pitches as MIDI numbers. Events may overlap (several voices are just events that sound together).
 * Options: tuning, capo, transpose, maxFret, bpm | secondsPerBeat, costs.
 */
export function solve(events, options = {}) {
  const inst = instrument(options);
  const spb = tempoOf(options);
  const result = search(itemsFromEvents(events, transposeOf(options), spb), inst, spb, costsOf(options.costs));
  result.byEvent = events.map(() => []);
  for (const n of result.notes) for (const r of n.refs) result.byEvent[r.event][r.k] = { string: n.string, fret: n.fret, finger: n.finger };
  return result;
}

/**
 * The same for a piece written as voices of sequential notes: an array of voices, or an object with `notes`,
 * `notes2`, `notes3`… Each note is { duration, midi | midis, rest, tie } (duration in beats, default 1; a
 * note tied into the next one of the same pitch is played once). The object's own `bpm` is used unless
 * options give a tempo.
 */
export function solveVoices(piece, options = {}) {
  const inst = instrument(options);
  const spb = tempoOf(options, piece && !Array.isArray(piece) ? piece.bpm : undefined);
  const result = search(itemsFromVoices(piece, transposeOf(options), spb), inst, spb, costsOf(options.costs));
  const byVoice = Array.isArray(piece) ? [] : {};
  for (const [v, notes] of voiceList(piece)) byVoice[v] = notes.map(() => []);
  for (const n of result.notes) {
    for (const r of n.refs) byVoice[r.voice][r.index][r.k] = { string: n.string, fret: n.fret, finger: n.finger, ...(r.tie ? { tie: true } : {}) };
  }
  result.byVoice = byVoice;
  return result;
}

/**
 * A copy of the voices with the fingering written in: each sounding note gets `fingering`, one
 * { string, fret, finger } per pitch in the order of its pitches (finger 0 = open; tie: a tied continuation).
 */
export function annotateVoices(piece, result) {
  const out = JSON.parse(JSON.stringify(piece));
  for (const [v, notes] of voiceList(out)) {
    notes.forEach((n, i) => { const f = result.byVoice[v][i]; if (f.length) n.fingering = f; });
  }
  return out;
}

// ── the playability check ────────────────────────────────────────────────────────────────────────────────

/**
 * A fingering judged by program: { ok, checks: [{ name, ok, detail }] }.
 *   - placed: every note on a string and fret;
 *   - pitch: every string and fret sounds the note asked for;
 *   - chords: no moment needs two notes on one string, a finger at two frets, a higher finger behind a lower
 *     one, or a span over five frets, six from the 7th fret up (handCost, re-run on what was chosen);
 *   - stretch: five-fret spans, failing only past a share of the piece;
 *   - shifts: no big shift at speed: a hand move of 5+ frets with under 0.2 s to make it, or 3+ under 0.1 s;
 *   - held notes: notes cut short by their own string, failing only past a share of the piece;
 *   - summary: how many notes each finger plays and the positions used (never fails).
 * It reads result.notes, result.events, result.secondsPerBeat, result.tuning and result.capo, so it can judge
 * a fingering edited by hand or made elsewhere.
 */
export function checkPlayability(result) {
  const { open } = instrument({ tuning: result.tuning, capo: result.capo });
  const spb = result.secondsPerBeat ?? 0.6;
  const checks = [];
  const add = (name, ok, detail) => checks.push({ name, ok: !!ok, detail });
  const unplaced = result.notes.filter((it) => it.string == null);
  add('placed', !unplaced.length, `${result.notes.length - unplaced.length}/${result.notes.length} notes on a string and fret`);
  const wrong = result.notes.filter((it) => it.string != null && open[it.string] + it.fret !== it.sounding);
  add('pitch', !wrong.length, wrong.length ? `${wrong.length} notes sound another pitch on the string chosen` : 'every string and fret sounds the note asked for');
  let impossible = 0, stretches = 0, barres = 0, span4 = 0;
  const bad = [];
  //   re-judge every moment's hand: the fretted notes that start at it
  for (const e of result.events) {
    const pressed = e.notes.filter((x) => x.fret > 0).map((x) => ({ string: x.string, fret: x.fret, finger: x.finger }));
    const strs = e.notes.map((x) => x.string);
    if (new Set(strs).size !== strs.length) { impossible++; bad.push(`beat ${e.time}: two notes on one string`); continue; }
    const h = handCost(pressed);
    if (!h) { impossible++; bad.push(`beat ${e.time}: ${pressed.map((p) => `s${p.string}f${p.fret}(${p.finger})`).join(' ')}`); continue; }
    const fs = pressed.map((p) => p.fret);
    if (fs.length && Math.max(...fs) - Math.min(...fs) >= 4) span4++;
    if (pressed.length >= 3 && new Set(pressed.filter((p) => p.finger === 1).map((p) => p.fret)).size === 1 && pressed.filter((p) => p.finger === 1).length >= 3) barres++;
    const byF = {}; for (const p of pressed) byF[p.finger] = p.fret;
    const ks = Object.keys(byF).map(Number).sort();
    for (let i = 0; i + 1 < ks.length; i++) if (byF[ks[i + 1]] - byF[ks[i]] > ks[i + 1] - ks[i]) stretches++;
  }
  add('chords', !impossible, impossible ? `${impossible} impossible: ${bad.slice(0, 3).join('; ')}` : `${result.events.length} moments, every one a hand can make (one finger a fret, fingers in order, within five frets, six from the 7th up)`);
  add('stretch', span4 <= Math.max(2, result.events.length * 0.03), `${stretches} one-fret stretches between neighbouring fingers, ${span4} moments spanning five frets or more, ${barres} barres`);
  let fastBig = 0, shifts = 0, maxShift = 0;
  const why = [];
  let prev = null;
  for (const e of result.events) {
    const hasF = e.notes.some((x) => x.fret > 0);
    if (hasF && prev && prev.position != null && e.position != null && e.position !== prev.position) {
      const d = Math.abs(e.position - prev.position), gap = (e.time - prev.time) * spb;
      shifts++; maxShift = Math.max(maxShift, d);
      if ((d >= 5 && gap < 0.2) || (d >= 3 && gap < 0.1)) { fastBig++; why.push(`beat ${e.time}: ${d} frets in ${(gap * 1000).toFixed(0)} ms`); }
    }
    if (hasF) prev = e;
  }
  add('shifts', !fastBig, `${shifts} position changes, the largest ${maxShift} frets` + (fastBig ? `; too fast: ${why.slice(0, 3).join('; ')}` : '; none too big for the time it has'));
  const cut = result.events.reduce((s, e) => s + (e.cut || 0), 0), released = result.events.reduce((s, e) => s + (e.released || 0), 0);
  add('held notes', cut <= Math.max(3, result.notes.length * 0.02), `${cut} notes cut short by their own string, ${released} held notes let go early`);
  const fingers = [0, 0, 0, 0, 0]; for (const it of result.notes) if (it.finger != null) fingers[it.finger]++;
  const pos = [...new Set(result.events.map((e) => e.position).filter((p) => p != null))].sort((a, b) => a - b);
  add('summary', true, `open ${fingers[0]}, fingers 1-4: ${fingers.slice(1).join('/')}; positions used ${pos.join(', ')}`);
  return { ok: checks.every((c) => c.ok), checks };
}
