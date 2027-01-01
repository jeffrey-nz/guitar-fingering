# guitar-fingering

**String, fret and left-hand finger for every note of a guitar piece, chosen for the whole
piece at once.**

A pitch can be played in up to six places on a guitar. The usual way to turn notes into
tab is to give each note or chord its lowest frets, one at a time. That cannot see the
note before or the note after, so a melody jumps from the 5th position to the open
strings and back, and a bass note that should ring under a melody is given the string the
melody needs next.

`guitar-fingering` chooses the sequence. It searches over hand states (where the index
finger lies, which finger holds which string and fret, which notes are still ringing) and
returns the cheapest path through the whole piece: a string, a fret and a finger for each
note, and a playability report that says whether a hand can make every moment of it.

It is for tab generators, MusicXML-to-tab and MIDI-to-tab converters, and teaching apps
that need finger numbers. No dependencies. Node 18+. The same input always gives the same
output.

## Quick start

```
npm install guitar-fingering
```

```js
import { solve } from 'guitar-fingering';

// The first phrase of the Ode to Joy in C, a note a beat. Pitches are MIDI numbers.
const tune = [64, 64, 65, 67, 67, 65, 64, 62, 60, 60, 62, 64, 64, 62, 62];
const events = tune.map((pitch, time) => ({ time, duration: 1, pitch }));

const result = solve(events, { bpm: 120 });

console.log(result.byEvent.map(([n]) => `${n.string}/${n.fret}/${n.finger}`).join(' '));
// 1/0/0 1/0/0 1/1/1 1/3/3 1/3/3 1/1/1 1/0/0 2/3/3 2/1/1 2/1/1 2/3/3 1/0/0 1/0/0 2/3/3 2/3/3

console.log(result.report.ok);
// true
```

Each triple is string/fret/finger. String 1 is the thinnest. Fret 0 with finger 0 is an
open string, and fingers 1 to 4 run from the index to the little finger.

From a shell, JSON in and JSON out:

```
echo '[{"time":0,"duration":1,"pitch":48},{"time":1,"duration":1,"pitches":[52,55]}]' | npx guitar-fingering
```

## Input

`solve(events, options)` takes an array of events. An event is something that starts at
one moment: a note, or several notes struck together.

| Field | Meaning |
|---|---|
| `time` | When it starts, in beats from the start of the piece. Required. |
| `duration` | How long it sounds, in beats. Default 1. |
| `pitch` | One MIDI number (60 is middle C, 40 the open low E string). |
| `pitches` | Several MIDI numbers struck together. Used instead of `pitch`. |

Any other field is ignored, so you can leave your own ids and voice names on the events.
Events need not be in order and may overlap: several voices are simply events that sound
at the same time. A bass note under a melody is one long event and four short ones:

```js
solve([
  { time: 0, duration: 4, pitch: 40 },          // the bass rings for four beats
  { time: 0, duration: 1, pitch: 64 },
  { time: 1, duration: 1, pitch: 67 },
  { time: 2, duration: 1, pitch: 71 },
  { time: 3, duration: 1, pitch: 67 },
]);
```

The durations matter. A note that is still sounding keeps its string and, if it is
fretted, its finger, and the search pays to cut it short. Give real durations, not a
fixed 1, if you want notes to ring.

Pitches are the sounding pitches. Guitar music is written an octave above where it sounds,
so if your numbers come from notation, pass `transpose: -12`. If your times are in seconds
and not beats, pass `secondsPerBeat: 1`.

Two events that strike the same pitch at the same moment (a melody and a bass meeting on
one note) are played as one note.

### Voices of sequential notes

Some score formats keep each voice as a list of notes with durations and rests and no
start times. `solveVoices(piece, options)` reads that shape directly: an array of voices,
or an object with `notes`, `notes2`, `notes3` and so on, and optionally `bpm`.

```js
import { solveVoices, annotateVoices } from 'guitar-fingering';

const piece = {
  bpm: 80,
  notes:  [{ duration: 1, rest: true }, { duration: 1, midi: 59 }, { duration: 1, midi: 64, tie: true }, { duration: 1, midi: 64 }],
  notes2: [{ duration: 4, midi: 40 }],
};
const result = solveVoices(piece);
const fingered = annotateVoices(piece, result);   // a copy, with `fingering` on every sounding note
```

A note is `{ duration, midi }` or `{ duration, midis: [...] }` for a chord, `rest: true`
for a rest, and `tie: true` when it is tied into the next note of the same pitch. A tied
pair is played once and held. The result has `byVoice` in place of `byEvent`: the same
keys as the input, one entry per note.

## Output

```js
const result = solve([
  { time: 0, duration: 2, pitch: 48 },
  { time: 1, duration: 1, pitches: [55, 64] },
]);
```

`result.byEvent` lines up with your input: one entry per event, and in it one place per
pitch, in the order you gave the pitches.

```json
[[{"string":5,"fret":3,"finger":1}],[{"string":3,"fret":0,"finger":0},{"string":1,"fret":0,"finger":0}]]
```

`result.notes` has one entry per sounding note, in time order. `refs` says which input
event and which of its pitches the note came from.

```json
{"id":1,"time":1,"end":2,"pitch":55,"sounding":55,"string":3,"fret":0,"finger":0,"refs":[{"event":1,"k":0}]}
```

`result.events` has one entry per moment at which notes start. `position` is the fret the
index finger lies at (null until a fretted note has been played). `held` counts fretted
notes kept down under the new ones, `released` those let go before they ended, and `cut`
ringing notes stopped because their string was played again.

```json
{"time":1,"position":3,"notes":[{"id":1,"string":3,"fret":0,"finger":0},{"id":2,"string":1,"fret":0,"finger":0}],"released":0,"cut":0,"held":1}
```

The rest: `cost` (the total, lower is easier), `secondsPerBeat`, `tuning`, `capo` and
`report`.

If some moment cannot be played at all, `solve` throws. The error has `code`, `time` and
`pitches`:

```
OUT_OF_RANGE  pitch 30 at beat 0 is out of range: no string plays it at fret 0-15 (this tuning sounds MIDI 40-79)
UNPLAYABLE    no playable fingering at beat 0 (MIDI 41 70): no hand holds these notes together
```

## How the search decides

**Where a note can go.** Every string that plays the pitch at frets 0 to 12. Frets 13 to
15 are offered only to a note that has no place below them. Notes that start together go
on different strings, the higher pitch on the thinner string. Only when no hand could hold
the moment is a lower note tried on a thinner string, or a note moved above the 12th fret.

**What a hand can hold.** Four fingers. A finger holds one fret. The index may lie across
any number of strings (a barre), and another finger across two neighbouring strings at
most. A higher-numbered finger never sits at a lower fret. Two fingers at the same fret
put the lower-numbered one on the thicker string. Two fingers stretch at most one fret
beyond one finger per fret, and the whole hand spans at most five frets (from the 7th fret up, where
the frets are narrow, six). Anything else is
not a hand and is never chosen.

**What it costs.** Every way of playing the next moment is priced, and the price is added
to the history it follows. These are the numbers in the code (`COSTS` is exported,
frozen):

| Term | Cost | Charged for |
|---|---|---|
| `fretted` | 0.15 | Every fretted note, so an open string wins a tie. |
| `openUp` | 0.35 | An open string played while the hand is at the 3rd position or higher. |
| `height` | 0.05 | Each fret of the hand's position above the 4th. Positions 1 to 4 cost the same. |
| `highFret` | 0.6 | Each fret above the 12th. |
| `pinky` | 0.12 | Every note taken with the little finger. |
| `natural` | 0.12 | A finger that is not at its one-finger-per-fret place in the position. |
| `stretch` | 0.7 | Each fret two fingers are spread beyond one finger per fret. |
| `span4` | 0.8 | The index and the little finger four frets apart. |
| `reach` | 9 | A hand over six frets, allowed from the 7th fret up. |
| `barre` | 0.9 | The index across three or more strings. |
| `smallBarre` | 0.3 | Any finger across two strings. |
| `shift` | 0.7 | Any move of the hand to another position. |
| `shiftPerFret` | 0.45 | Each fret of that move. |
| `fast` | 0.18 s | Not a cost: a move with less time than this since the last moment costs double. |
| `jump` | 0.45 | A finger that goes straight from one string or fret to another. |
| `jumpAdjacent` | 0.15 | The same, to the neighbouring string at the same fret. |
| `cut` | 1.2 | A note that is still sounding and is stopped because its string is played again. |
| `release` | 1.0 | A held fretted note let go before it ends. |
| `disorder` | 0.5 | A held note and a new one with the higher pitch on the thicker string. |

**The search.** A beam search. At each moment every surviving history is extended by
every placement of the new notes on strings, every assignment of fingers to them, and the
choice of keeping the held fretted notes down or letting them all go. The 160 cheapest
distinct histories survive. At the end the cheapest one is the fingering. There is no
randomness, and ties are broken by a fixed order.

A piece of a thousand notes takes about a second.

## The playability check

`result.report` is `{ ok, checks }`. `checkPlayability(result)` makes it again from
`notes`, `events`, `secondsPerBeat`, `tuning` and `capo`, so it can also judge a fingering
you have edited or one that came from somewhere else.

| Check | Fails when |
|---|---|
| `placed` | A note has no string. |
| `pitch` | A string and fret do not sound the note asked for. |
| `chords` | The notes that start at one moment need two notes on one string, or a hand that is not a hand by the rules above. |
| `stretch` | More moments span five frets than 3% of the piece (two are always allowed). |
| `shifts` | The hand moves 5 frets or more in under 0.2 s, or 3 or more in under 0.1 s. |
| `held notes` | More notes are cut short by their own string than 2% of the piece (three are always allowed). |
| `summary` | Never. It counts the notes each finger plays and lists the positions used. |

The search never returns a chord a hand cannot make, so on its own output `chords` passes.
What the report tells you about a solved piece is whether it is hard: three chords in a
row that need the index at fret 1 and the little finger at fret 5 can be played, and are
flagged.

```
ok   placed     6/6 notes on a string and fret
ok   pitch      every string and fret sounds the note asked for
ok   chords     3 moments, every one a hand can make (one finger a fret, fingers in order, within five frets, six from the 7th up)
FAIL stretch    3 one-fret stretches between neighbouring fingers, 3 moments spanning five frets or more, 0 barres
ok   shifts     0 position changes, the largest 0 frets; none too big for the time it has
ok   held notes 0 notes cut short by their own string, 0 held notes let go early
ok   summary    open 0, fingers 1-4: 3/0/0/3; positions used 1
```

`handCost(pressed)` is the rule itself, for your own checks. It takes fretted notes as
`{ string, fret, finger }` and returns `{ cost, position }`, or `null` if no hand holds
them.

## Options

| Option | Default | Meaning |
|---|---|---|
| `tuning` | `'standard'` | A name from `TUNINGS` (`standard`, `dropD`, `doubleDropD`, `dadgad`, `openD`, `openG`, `halfStepDown`), or the open strings as MIDI numbers, thickest string first: `[38, 45, 50, 55, 59, 64]`. |
| `capo` | `0` | The capo's fret, 0 to 12. Frets and positions in the result are counted from the capo, as tab is written. |
| `maxFret` | `15` | The highest fret a note may be sent to when it has no place at frets 0 to 12. From 12 to 24. |
| `transpose` | `0` | Semitones added to every pitch to get the sounding pitch. `-12` for pitches as guitar music is written. |
| `bpm` | `100` | Beats per minute. It decides which hand moves count as fast. `solveVoices` uses the piece's own `bpm` when there is one. |
| `secondsPerBeat` | | The same thing the other way round; it wins over `bpm`. |
| `costs` | `COSTS` | An object of cost overrides, merged over the defaults for this call only. |

```js
solve(events, { tuning: 'dropD' });   // D2 A2 D3 F#3 comes out as 6/0/0 5/0/0 4/0/0 4/4/1
solve(events, { capo: 2 });           // D3 E3 F#3 G3 A3 comes out as 5/3/2 4/0/0 4/2/1 4/3/2 3/0/0
```

Pass a partial `costs` object to `solve` or `solveVoices` to change the search weights
without changing the frozen defaults or later calls. For example, a larger
`fretted` penalty favours open strings more strongly:

```js
solve([{ time: 0, pitch: 71 }, { time: 1, pitch: 64 }, { time: 2, pitch: 71 }],
      { costs: { fretted: 10 } });
```

Every override must name a term in `COSTS` and have a finite numeric value (zero is
allowed); an unknown term or invalid value throws a `TypeError`. This changes the
search's scoring, not the physical hand rules or the independent playability report.
The exported `handCost` continues to use the default weights.

The fret limits (12, and `maxFret` for a note with no other place) and the beam width
(160) remain fixed as before. They are exported as `MAX_FRET`, `MAX_FRET_HARD` and
`BEAM_WIDTH`.

## The command line

```
guitar-fingering [file.json] [--tuning dropD] [--capo 2] [--max-fret 19] [--transpose -12] [--bpm 90] [--compact]
```

It reads the file, or standard input, and prints the result as JSON. The input is an
array of events, an object `{ "events": [...], "bpm": 90, "tuning": "dropD" }`, or a
voices object. `--help` prints the usage and does nothing else.

Exit codes: 0 fingered and the report passes, 1 a usage or input error, 2 no playable
fingering or a note out of range, 3 fingered but the report fails a check.

## Limits

What it does not model, so you know when to look at the result yourself.

- **The left hand only.** No right-hand fingering, no picking direction, no strumming.
- **No techniques.** Hammer-ons, pull-offs, slides, bends, harmonics and the left-hand
  thumb are unknown to it. A slur does not keep two notes on one string.
- **The costs were set by hand.** They are not learned from a corpus of fingered music,
  but callers can override the default weights through the API. The defaults were written
  for fingerstyle and classical pieces in the lower positions, where they have been used.
- **Frets stop at 15** unless `maxFret` says otherwise, and a note is only sent above the 12th when it has no other
  place. Lead playing high on the neck is out of its range.
- **Chord shapes are not looked up.** A chord is fingered from the hand rules alone, so a
  common chord can come out with an unusual fingering, and a full barre chord in
  particular may be given two small barres where a player would lay the index across all
  six strings. The barre rule also does not check that the strings under a barre are free
  to sound.
- **Positions 1 to 4 cost the same.** A lone fretted note among open strings can be given
  the index finger where a player in first position would use the finger of that fret.
- **Held notes are all or nothing.** At each moment the hand keeps every held fretted
  note or lets all of them go, never some.
- **The `chords` check looks at the notes that start together.** Notes still held from
  earlier moments are part of the search, but the report does not re-judge them.
- **A beam search is not exhaustive.** It keeps 160 histories, so on a long piece the
  result is a very good fingering and not a proven best one.
- **Other instruments work by accident, not design.** Any tuning of 1 to 12 strings is
  accepted and a four-string bass gives sensible results, but the hand rules are a
  guitarist's, and a tuning whose strings do not rise in pitch from thick to thin (a
  ukulele's high fourth string) fits the string-order rule badly.
- **Capo frets are relative.** With a capo the limits of 12 and 15 frets are counted from
  the capo, not from the nut.
- **Timing is by beat and one tempo.** Tempo changes inside a piece are not known; the
  tempo only decides which shifts count as fast.

## Licence

MIT
