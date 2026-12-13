import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { compareHands, settleVsBanker } from '../src/services/boogyi-hands.js';

const c = (rank, suit) => ({ rank, suit });

describe('boogyi settle vs banker matrix', () => {
  const validBottom = [c('2', 'clubs'), c('3', 'diamonds'), c('5', 'hearts')]; // 10

  it('banker wins → player pays bet', () => {
    const player = { top: [c('2', 'spades'), c('3', 'hearts')], bottom: validBottom }; // poke 5
    const banker = { top: [c('A', 'clubs'), c('8', 'diamonds')], bottom: validBottom }; // poke 9
    const r = settleVsBanker(player, banker, 100);
    assert.equal(r.winner, 'banker');
    assert.equal(r.amount, -100);
  });

  it('pair on banker doubles loss', () => {
    const player = { top: [c('2', 'spades'), c('3', 'hearts')], bottom: validBottom };
    const banker = { top: [c('9', 'spades'), c('9', 'hearts')], bottom: validBottom }; // poke 8, doubled
    // player poke 5 < 8
    const r = settleVsBanker(player, banker, 50);
    assert.equal(r.winner, 'banker');
    assert.equal(r.mult, 2);
    assert.equal(r.amount, -100);
  });

  it('both ပျက် still compare poke', () => {
    const foul = [c('2', 'clubs'), c('3', 'diamonds'), c('4', 'hearts')]; // 9
    const a = { top: [c('A', 'spades'), c('8', 'hearts')], bottom: foul };
    const b = { top: [c('J', 'clubs'), c('9', 'diamonds')], bottom: foul };
    assert.ok(compareHands(a, b) > 0);
  });
});
