import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  autoArrange, compareHands, faceValue, isDoubled, isValidBottom, poke, readHand, settleVsBanker,
} from '../src/services/boogyi-hands.js';

const c = (rank, suit) => ({ rank, suit });

describe('boogyi face values', () => {
  it('A=1, 2-9 face, 10/J/Q/K=0', () => {
    assert.equal(faceValue(c('A', 'spades')), 1);
    assert.equal(faceValue(c('8', 'hearts')), 8);
    assert.equal(faceValue(c('10', 'clubs')), 0);
    assert.equal(faceValue(c('J', 'diamonds')), 0);
    assert.equal(faceValue(c('Q', 'spades')), 0);
    assert.equal(faceValue(c('K', 'hearts')), 0);
  });
});

describe('boogyi ဖြစ်/ပျက်', () => {
  it('bottom sum % 10 === 0 is ဖြစ်ဖဲ', () => {
    assert.equal(isValidBottom([c('A', 'spades'), c('2', 'hearts'), c('7', 'diamonds')]), true);
    assert.equal(isValidBottom([c('3', 'spades'), c('3', 'hearts'), c('4', 'diamonds')]), true);
    assert.equal(isValidBottom([c('K', 'spades'), c('Q', 'hearts'), c('J', 'diamonds')]), true); // 0
    assert.equal(isValidBottom([c('5', 'spades'), c('3', 'hearts'), c('4', 'diamonds')]), false); // 12
  });

  it('5+3+2 = 10 is valid', () => {
    assert.equal(isValidBottom([c('5', 'spades'), c('3', 'hearts'), c('2', 'clubs')]), true);
  });

  it('5+3+3 = 11 is ပျက်', () => {
    assert.equal(isValidBottom([c('5', 'spades'), c('3', 'hearts'), c('3', 'clubs')]), false);
  });
});

describe('boogyi poke and compare', () => {
  it('A+J = 1 poke', () => {
    assert.equal(poke([c('A', 'spades'), c('J', 'hearts')]), 1);
  });

  it('A+8 = 9 and J+9 = 9 but A+8 wins', () => {
    const a = { top: [c('A', 'spades'), c('8', 'hearts')], bottom: [c('2', 'clubs'), c('3', 'diamonds'), c('5', 'spades')] };
    const b = { top: [c('J', 'clubs'), c('9', 'diamonds')], bottom: [c('2', 'hearts'), c('3', 'spades'), c('5', 'hearts')] };
    assert.equal(poke(a.top), 9);
    assert.equal(poke(b.top), 9);
    assert.ok(isValidBottom(a.bottom));
    assert.ok(isValidBottom(b.bottom));
    assert.ok(compareHands(a, b) > 0);
  });

  it('ဖြစ် beats ပျက်', () => {
    const good = {
      top: [c('2', 'spades'), c('3', 'hearts')],
      bottom: [c('A', 'clubs'), c('4', 'diamonds'), c('5', 'spades')], // 10
    };
    const bad = {
      top: [c('A', 'spades'), c('8', 'hearts')], // 9 poke but foul bottom
      bottom: [c('2', 'clubs'), c('3', 'diamonds'), c('4', 'spades')], // 9
    };
    assert.ok(isValidBottom(good.bottom));
    assert.equal(isValidBottom(bad.bottom), false);
    assert.ok(compareHands(good, bad) > 0);
  });
});

describe('boogyi double', () => {
  it('same suit or pair doubles', () => {
    assert.equal(isDoubled([c('4', 'spades'), c('4', 'hearts')]), true);
    assert.equal(isDoubled([c('A', 'spades'), c('8', 'spades')]), true);
    assert.equal(isDoubled([c('A', 'spades'), c('8', 'hearts')]), false);
  });

  it('winner with suit pair collects 2x', () => {
    const player = {
      top: [c('A', 'spades'), c('8', 'spades')],
      bottom: [c('2', 'clubs'), c('3', 'diamonds'), c('5', 'hearts')],
    };
    const banker = {
      top: [c('J', 'clubs'), c('9', 'diamonds')],
      bottom: [c('2', 'hearts'), c('3', 'spades'), c('5', 'clubs')],
    };
    const result = settleVsBanker(player, banker, 100);
    assert.equal(result.winner, 'player');
    assert.equal(result.mult, 2);
    assert.equal(result.amount, 200);
  });

  it('push pays nothing', () => {
    const hand = {
      top: [c('A', 'spades'), c('8', 'hearts')],
      bottom: [c('2', 'clubs'), c('3', 'diamonds'), c('5', 'spades')],
    };
    const result = settleVsBanker(hand, {
      top: [c('A', 'clubs'), c('8', 'diamonds')],
      bottom: [c('2', 'hearts'), c('3', 'spades'), c('5', 'hearts')],
    }, 100);
    assert.equal(result.winner, 'push');
    assert.equal(result.amount, 0);
  });
});

describe('boogyi autoArrange', () => {
  it('prefers ဖြစ်ဖဲ', () => {
    const cards = [
      c('A', 'spades'), c('9', 'hearts'),
      c('2', 'clubs'), c('3', 'diamonds'), c('5', 'spades'),
    ];
    const arranged = autoArrange(cards);
    assert.equal(arranged.valid, true);
    assert.equal(arranged.top.length, 2);
    assert.equal(arranged.bottom.length, 3);
  });
});

describe('boogyi readHand', () => {
  it('exposes poke and doubled', () => {
    const read = readHand([c('4', 'spades'), c('4', 'hearts')], [c('K', 'clubs'), c('Q', 'diamonds'), c('J', 'spades')]);
    assert.equal(read.poke, 8);
    assert.equal(read.doubled, true);
    assert.equal(read.valid, true);
  });
});
