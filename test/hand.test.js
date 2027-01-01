// handCost: which sets of pressed notes one left hand can hold.
import test from 'node:test';
import assert from 'node:assert/strict';
import { handCost, COSTS } from '../index.js';

const p = (string, fret, finger) => ({ string, fret, finger });

test('an empty hand costs nothing and has no position', () => {
  assert.deepEqual(handCost([]), { cost: 0, position: null });
});

test('C major in first position is a hand', () => {
  assert.deepEqual(handCost([p(5, 3, 3), p(4, 2, 2), p(2, 1, 1)]), { cost: 0, position: 1 });
});

test('E major: two fingers at fret 2, the lower finger on the thicker string', () => {
  assert.notEqual(handCost([p(5, 2, 2), p(4, 2, 3), p(3, 1, 1)]), null);
});

test('refused: same fret, the lower finger on the thinner string', () => {
  assert.equal(handCost([p(5, 2, 3), p(4, 2, 2)]), null);
});

test('refused: a higher finger at a lower fret', () => {
  assert.equal(handCost([p(3, 2, 3), p(2, 1, 4)]), null);
});

test('refused: six frets apart', () => {
  assert.equal(handCost([p(2, 1, 1), p(1, 7, 4)]), null);
});

test('refused: one finger at two frets', () => {
  assert.equal(handCost([p(3, 2, 2), p(2, 3, 2)]), null);
});

test('a barre with the index costs a barre', () => {
  assert.deepEqual(handCost([p(6, 1, 1), p(2, 1, 1), p(1, 1, 1)]), { cost: COSTS.barre, position: 1 });
});

test('refused: a finger other than the index across strings that are not neighbours', () => {
  assert.equal(handCost([p(6, 3, 3), p(1, 3, 3)]), null);
});

test('another finger may lie across two neighbouring strings', () => {
  assert.deepEqual(handCost([p(4, 7, 3), p(3, 7, 3)]), { cost: COSTS.smallBarre, position: 5 });
});

test('index to little finger four frets apart: a stretch, a five-fret span and a finger off its place', () => {
  assert.deepEqual(handCost([p(6, 1, 1), p(1, 5, 4)]), { cost: COSTS.stretch + COSTS.span4 + COSTS.natural, position: 1 });
});

test('refused: two neighbouring fingers three frets apart', () => {
  assert.equal(handCost([p(6, 1, 1), p(5, 4, 2)]), null);
});

test('refused: a finger behind the nut', () => {
  assert.equal(handCost([p(3, 1, 3)]), null);
});

test('the position is where the index lies', () => {
  assert.equal(handCost([p(2, 8, 4)]).position, 5);
  assert.equal(handCost([p(2, 8, 1)]).position, 8);
});

test('six frets: allowed from the 7th fret up at a high cost, refused below', () => {
  const at = (fret) => handCost([p(6, fret, 1), p(1, fret + 5, 4)]);
  assert.equal(at(2), null);
  assert.equal(at(6), null);
  assert.ok(at(7).cost >= COSTS.reach);
});
