/** One thing that starts at a moment: a note, or several notes struck together. */
export interface NoteEvent {
  /** When it starts, in beats from the start of the piece. */
  time: number;
  /** How long it sounds, in beats. Default 1. */
  duration?: number;
  /** One MIDI pitch (60 = middle C). */
  pitch?: number;
  /** Several MIDI pitches struck together. Used instead of `pitch` when present. */
  pitches?: number[];
  /** Anything else (a voice name, an id) is ignored. */
  [key: string]: unknown;
}

/** A note in a voice of sequential notes: each starts where the one before it ends. */
export interface VoiceNote {
  /** In beats. Default 1. */
  duration?: number;
  midi?: number;
  /** A chord. Used instead of `midi` when present and not empty. */
  midis?: number[];
  rest?: boolean;
  /** Tied into the next note of the same pitch: the two are played as one note. */
  tie?: boolean;
  [key: string]: unknown;
}

/** Voices as an array, or as an object with `notes`, `notes2`, `notes3`… and optionally `bpm`. */
export type Voices = VoiceNote[][] | { bpm?: number; notes?: VoiceNote[]; [key: string]: unknown };

export type TuningName = 'standard' | 'dropD' | 'doubleDropD' | 'dadgad' | 'openD' | 'openG' | 'halfStepDown';

export interface Options {
  /** A name from TUNINGS, or the open strings as MIDI numbers, thickest string first. Default 'standard'. */
  tuning?: TuningName | number[];
  /** Capo fret, 0-12. Frets in the result are counted from the capo. Default 0. */
  capo?: number;
  /** The highest fret a note may be sent to when it has no place at fret 0-12: 12 to 24. Default 15. */
  maxFret?: number;
  /** Semitones added to every pitch to get the sounding pitch (-12 for guitar notation). Default 0. */
  transpose?: number;
  /** Beats per minute. Default 100 (or the voices object's own `bpm`). */
  bpm?: number;
  /** Seconds in a beat; wins over `bpm`. Use 1 if your times are in seconds. */
  secondsPerBeat?: number;
  /** Finite numeric overrides merged over COSTS for this call only. */
  costs?: Partial<Record<keyof typeof COSTS, number>>;
}

/** Where one pitch is played. String 1 is the thinnest; fret 0 and finger 0 are an open string. */
export interface Place {
  string: number;
  fret: number;
  /** 0 open, 1 index, 2 middle, 3 ring, 4 little finger. */
  finger: 0 | 1 | 2 | 3 | 4;
}

export interface EventRef { event: number; k: number }
export interface VoiceRef { voice: string | number; index: number; k: number; tie?: true }

/** One sounding note. A unison struck by two events at one moment is one note with two refs. */
export interface FingeredNote<R = EventRef | VoiceRef> extends Place {
  id: number;
  time: number;
  end: number;
  /** The pitch as given. */
  pitch: number;
  /** The pitch after `transpose`. */
  sounding: number;
  /** Where the note came from in the input: the event (or voice and index) and which of its pitches. */
  refs: R[];
}

/** One moment at which notes start. */
export interface Moment {
  time: number;
  /** The fret the index finger lies at; null while only open strings have been played. */
  position: number | null;
  notes: Array<Place & { id: number }>;
  /** Held fretted notes let go at this moment before they ended. */
  released: number;
  /** Ringing notes stopped because their string is played again. */
  cut: number;
  /** Fretted notes kept held under the new ones. */
  held: number;
}

export interface Check {
  name: 'placed' | 'pitch' | 'chords' | 'stretch' | 'shifts' | 'held notes' | 'summary';
  ok: boolean;
  detail: string;
}
export interface Report { ok: boolean; checks: Check[] }

export interface Result<R = EventRef | VoiceRef> {
  notes: FingeredNote<R>[];
  events: Moment[];
  /** The total cost of the chosen fingering (lower is easier). */
  cost: number;
  secondsPerBeat: number;
  /** Open strings, thickest first, without the capo. */
  tuning: number[];
  capo: number;
  report: Report;
}

export interface EventResult extends Result<EventRef> {
  /** One entry per input event, one Place per pitch in the order given. Empty for an event without pitches. */
  byEvent: Place[][];
}

export interface VoiceResult extends Result<VoiceRef> {
  /** Per voice (same keys as the input), one entry per note, one Place per pitch. Empty for a rest. */
  byVoice: Record<string, Array<Array<Place & { tie?: true }>>> | Array<Array<Array<Place & { tie?: true }>>>;
}

/** Thrown when a moment has no fingering. `code` is 'UNPLAYABLE', or 'OUT_OF_RANGE' (a RangeError). */
export interface FingeringError extends Error {
  code: 'UNPLAYABLE' | 'OUT_OF_RANGE';
  time: number;
  pitches: number[];
}

export const TUNINGS: Readonly<Record<TuningName, readonly number[]>>;
export const COSTS: Readonly<Record<
  'fretted' | 'height' | 'pinky' | 'highFret' | 'shift' | 'shiftPerFret' | 'fast' | 'jump' | 'jumpAdjacent' |
  'stretch' | 'span4' | 'reach' | 'barre' | 'smallBarre' | 'cut' | 'release' | 'natural' | 'openUp' | 'disorder', number>>;
export const MAX_FRET: 12;
export const MAX_FRET_HARD: 15;
export const BEAM_WIDTH: 160;

/** The fingering for a list of events. Throws a FingeringError if some moment cannot be played. */
export function solve(events: NoteEvent[], options?: Options): EventResult;

/** The fingering for voices of sequential notes (ties joined). */
export function solveVoices(piece: Voices, options?: Options): VoiceResult;

/** A deep copy of the voices with `fingering` (one Place per pitch) on every sounding note. */
export function annotateVoices<T extends Voices>(piece: T, result: VoiceResult): T;

/** Judge a fingering: yours, edited, or made elsewhere. Reads notes, events, secondsPerBeat, tuning, capo. */
export function checkPlayability(result: Pick<Result, 'notes' | 'events'> & Partial<Pick<Result, 'secondsPerBeat' | 'tuning' | 'capo'>>): Report;

/** Can one hand hold these fretted notes? The cost and the hand's position, or null. */
export function handCost(pressed: Array<{ string: number; fret: number; finger: number }>): { cost: number; position: number | null } | null;
