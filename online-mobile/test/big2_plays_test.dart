import 'package:flutter_test/flutter_test.dart';
import 'package:online_lotto_mobile/screens/big2_plays.dart';

// The ဖဲရွေး buttons: each offers the hand's cheapest play of its own size that answers the table,
// and is not offered at all when the hand cannot make one. The server checks every play again when
// it is sent, so these rules are here only to save the player the picking.

Map c(String rank, String suit) => {'rank': rank, 'suit': suit};
List<String> labels(List<Map>? cards) =>
    (cards ?? const []).map((card) => '${card['rank']}${'${card['suit']}'[0]}').toList();

void main() {
  test('cards rank 3 up to 2, and the suit separates two of a rank', () {
    expect(big2CardValue(c('3', 'diamonds')), 0);
    expect(big2CardValue(c('2', 'spades')), 51);
    expect(big2CardValue(c('2', 'diamonds')) > big2CardValue(c('A', 'spades')), isTrue);
    expect(big2CardValue(c('5', 'spades')) > big2CardValue(c('5', 'hearts')), isTrue);
  });

  test('a play is one, two, three or five cards, and the five-card hands rank in order', () {
    expect(readBig2Play([c('5', 'hearts'), c('5', 'clubs')])?.kind, 'pair');
    expect(readBig2Play([c('5', 'hearts'), c('6', 'clubs')]), isNull);
    expect(readBig2Play([c('5', 'hearts'), c('5', 'clubs'), c('5', 'spades')])?.kind, 'triple');
    final straight = readBig2Play([c('3', 'hearts'), c('4', 'clubs'), c('5', 'spades'), c('6', 'diamonds'), c('7', 'hearts')]);
    final flush = readBig2Play([c('3', 'spades'), c('5', 'spades'), c('7', 'spades'), c('9', 'spades'), c('J', 'spades')]);
    final full = readBig2Play([c('4', 'hearts'), c('4', 'clubs'), c('4', 'spades'), c('9', 'hearts'), c('9', 'clubs')]);
    final four = readBig2Play([c('6', 'hearts'), c('6', 'clubs'), c('6', 'spades'), c('6', 'diamonds'), c('K', 'hearts')]);
    final straightFlush = readBig2Play([c('3', 'clubs'), c('4', 'clubs'), c('5', 'clubs'), c('6', 'clubs'), c('7', 'clubs')]);
    expect([straight?.kind, flush?.kind, full?.kind, four?.kind, straightFlush?.kind],
        ['straight', 'flush', 'full_house', 'four_of_a_kind', 'straight_flush']);
    expect(big2Beats(straightFlush!, four), isTrue);
    expect(big2Beats(four!, full), isTrue);
    expect(big2Beats(full!, flush), isTrue);
    expect(big2Beats(flush!, straight), isTrue);
    expect(big2Beats(straight!, flush), isFalse);
    // The ၂ is no part of a straight, either wrapped round the end or past the ace.
    expect(readBig2Play([c('A', 'hearts'), c('2', 'clubs'), c('3', 'spades'), c('4', 'diamonds'), c('5', 'hearts')]), isNull);
    expect(readBig2Play([c('J', 'hearts'), c('Q', 'clubs'), c('K', 'spades'), c('A', 'diamonds'), c('2', 'hearts')]), isNull);
    // Size is the first thing asked: a pair does not answer a single.
    expect(big2Beats(readBig2Play([c('2', 'spades'), c('2', 'hearts')])!, readBig2Play([c('3', 'diamonds')])), isFalse);
  });

  test('each button picks the cheapest play of its size that answers the table', () {
    final hand = [
      c('3', 'diamonds'), c('4', 'clubs'), c('4', 'hearts'), c('4', 'spades'),
      c('9', 'hearts'), c('9', 'clubs'), c('J', 'diamonds'), c('2', 'spades'),
    ];
    // Leading: the cheapest of each size the hand can make.
    expect(labels(pickBig2Play(hand, null, 1)), ['3d']);
    expect(labels(pickBig2Play(hand, null, 2)), ['4c', '4h']);
    expect(labels(pickBig2Play(hand, null, 3)), ['4c', '4h', '4s']);
    // Five cards: this hand has no straight, flush or four of a kind, but it has a full house.
    expect(readBig2Play(pickBig2Play(hand, null, 5)!)!.kind, 'full_house');

    // Following a single: the smallest card that beats it — the nine of ညှင်း, which is lower than
    // the nine of ဟက် — and the ၂ is kept back.
    expect(labels(pickBig2Play(hand, [c('6', 'hearts')], 1)), ['9c']);
    // Following a pair of sevens: the pair of nines, the fours being too small to answer.
    expect(labels(pickBig2Play(hand, [c('7', 'hearts'), c('7', 'clubs')], 2)), ['9c', '9h']);
    // A pair of tens nothing in this hand can beat, so no button for it.
    expect(pickBig2Play(hand, [c('10', 'hearts'), c('10', 'clubs')], 2), isNull);
    // A size the table did not play is no answer at all, and so is no button.
    expect(pickBig2Play(hand, [c('6', 'hearts')], 2), isNull);
    expect(pickBig2Play(hand, [c('6', 'hearts')], 5), isNull);
    // Nothing in hand beats the ၂ of စပိတ်.
    expect(pickBig2Play(hand, [c('2', 'spades')], 1), isNull);
  });

  test('a hand that cannot make a play of that size is offered no button for it', () {
    final noPairs = [c('3', 'diamonds'), c('6', 'clubs'), c('9', 'hearts'), c('K', 'spades')];
    expect(labels(pickBig2Play(noPairs, null, 1)), ['3d']);
    expect(pickBig2Play(noPairs, null, 2), isNull);
    expect(pickBig2Play(noPairs, null, 3), isNull);
    expect(pickBig2Play(noPairs, null, 5), isNull); // four cards in hand: not five to play
  });

  test('five cards of one suit are offered as a five-card play', () {
    // Five of ဟက် among nine cards: nothing else here makes five.
    final hand = [
      c('3', 'hearts'), c('6', 'hearts'), c('9', 'hearts'), c('J', 'hearts'), c('K', 'hearts'),
      c('4', 'clubs'), c('7', 'spades'), c('10', 'diamonds'), c('2', 'clubs'),
    ];
    // Leading, the ၅ ချပ် button is there, and it lifts the flush.
    expect(labels(pickBig2Play(hand, null, 5)), ['3h', '6h', '9h', 'Jh', 'Kh']);
    // And it answers a straight or a weaker flush on the table, five cards by five.
    final straight = [c('4', 'spades'), c('5', 'clubs'), c('6', 'diamonds'), c('7', 'hearts'), c('8', 'spades')];
    expect(readBig2Play(pickBig2Play(hand, straight, 5)!)!.kind, 'flush');
    final lowFlush = [c('3', 'spades'), c('5', 'spades'), c('6', 'spades'), c('8', 'spades'), c('9', 'spades')];
    expect(labels(pickBig2Play(hand, lowFlush, 5)), ['3h', '6h', '9h', 'Jh', 'Kh']);
    // A flush it cannot beat is no button at all.
    final highFlush = [c('4', 'spades'), c('6', 'spades'), c('9', 'spades'), c('Q', 'spades'), c('A', 'spades')];
    expect(pickBig2Play(hand, highFlush, 5), isNull);
  });

  test('the weakest five-card hand that answers is the one offered', () {
    // A straight of mixed suits, and a flush of ဟက် whose highest card is lower: only the kind puts
    // the straight first, and the flush is left in the hand for a trick it alone can take.
    final hand = [
      c('6', 'clubs'), c('7', 'diamonds'), c('8', 'spades'), c('9', 'diamonds'), c('10', 'clubs'),
      c('3', 'hearts'), c('4', 'hearts'), c('5', 'hearts'), c('8', 'hearts'), c('9', 'hearts'),
    ];
    final table = [c('3', 'clubs'), c('4', 'clubs'), c('5', 'spades'), c('6', 'diamonds'), c('7', 'hearts')];
    expect(readBig2Play(pickBig2Play(hand, table, 5)!)!.kind, 'straight');
  });

  test('the opening play is picked around the three of diamonds', () {
    final hand = [c('3', 'diamonds'), c('3', 'clubs'), c('7', 'hearts'), c('7', 'spades')];
    final opening = c('3', 'diamonds');
    expect(labels(pickBig2Play(hand, null, 1, mustInclude: opening)), ['3d']);
    // A pair that opens has to be the pair of threes, since the ၃ ဒေါင့် must be in it.
    expect(labels(pickBig2Play(hand, null, 2, mustInclude: opening)), ['3d', '3c']);
    // And with no play of that size holding it, there is no button.
    expect(pickBig2Play(hand, null, 3, mustInclude: opening), isNull);
  });
}
