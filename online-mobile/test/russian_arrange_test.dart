import 'package:flutter_test/flutter_test.dart';
import 'package:online_lotto_mobile/screens/russian_arrange.dart';

// The arranging the app does for itself: which tier has room, what is still in the rail, and how a
// tap moves a card. No poker rules are tested here — the app does not know any; every ranking and
// every ဖဲပျက် verdict comes from the server (docs/russian-plan.md §4.3).

List<RussianCard> hand13() => [
  for (final suit in ['spades', 'hearts', 'diamonds'])
    for (final rank in ['A', 'K', 'Q', 'J', '10'])
      {'rank': rank, 'suit': suit},
].take(13).toList();

void main() {
  test('swap preserves exact positions and 3-5-5 counts', () {
    final cards = hand13();
    final a = RussianArrangement(hand: cards);
    a.place('top', cards.take(3));
    a.place('middle', cards.skip(3).take(5));
    a.place('bottom', cards.skip(8));
    expect(a.swap(cards[1], cards[11]), isTrue);
    expect(a.tiers['top']![1], cards[11]);
    expect(a.tiers['bottom']![3], cards[1]);
    expect(a.swap(cards[3], cards[6]), isTrue);
    expect(a.tiers['middle']![0], cards[6]);
    expect(a.tiers['middle']![3], cards[3]);
    expect(a.complete, isTrue);
    expect(a.rail, isEmpty);
  });
  test('a hand starts with everything in the rail and nothing placed', () {
    final cards = hand13();
    final arrangement = RussianArrangement(hand: cards);
    expect(cards.length, 13);
    expect(arrangement.rail.length, 13);
    expect(arrangement.placedCount, 0);
    expect(arrangement.complete, isFalse);
    expect(arrangement.roomIn('top'), 3);
    expect(arrangement.roomIn('middle'), 5);
    expect(arrangement.roomIn('bottom'), 5);
  });

  test('a tier takes only as many cards as it has room for', () {
    final cards = hand13();
    final arrangement = RussianArrangement(hand: cards);
    // Five cards offered to a tier of three: three go in and the rest stay in the rail.
    expect(arrangement.place('top', cards.take(5)), 3);
    expect(arrangement.tiers['top']!.length, 3);
    expect(arrangement.rail.length, 10);
    expect(arrangement.place('top', [cards[7]]), 0);
  });

  test('a card is never in two tiers at once — placing it again moves it', () {
    final cards = hand13();
    final arrangement = RussianArrangement(hand: cards);
    arrangement.place('top', cards.take(3));
    arrangement.place('middle', [cards[0]]);
    expect(arrangement.tiers['top']!.length, 2);
    expect(arrangement.tiers['middle']!.length, 1);
    expect(arrangement.tierOf(cards[0]), 'middle');
    // And the whole thing still only ever accounts for the thirteen that were dealt.
    expect(arrangement.placedCount + arrangement.rail.length, 13);
  });

  test('a card tapped in a tier goes back to the rail', () {
    final cards = hand13();
    final arrangement = RussianArrangement(hand: cards);
    arrangement.place('bottom', cards.take(5));
    expect(arrangement.lift(cards[2]), isTrue);
    expect(arrangement.tiers['bottom']!.length, 4);
    expect(arrangement.rail.any((card) => russianSameCard(card, cards[2])), isTrue);
    expect(arrangement.lift(cards[2]), isFalse);   // it is not in a tier any more
  });

  test('complete means 3 + 5 + 5, and that is what gets submitted', () {
    final cards = hand13();
    final arrangement = RussianArrangement(hand: cards);
    arrangement.place('top', cards.sublist(0, 3));
    arrangement.place('middle', cards.sublist(3, 8));
    expect(arrangement.complete, isFalse);
    arrangement.place('bottom', cards.sublist(8, 13));
    expect(arrangement.complete, isTrue);
    expect(arrangement.rail, isEmpty);

    final body = arrangement.toBody(submit: true);
    expect((body['top'] as List).length, 3);
    expect((body['middle'] as List).length, 5);
    expect((body['bottom'] as List).length, 5);
    expect(body['submit'], isTrue);
    // A draft that is not final does not say so at all, so the server keeps it as work in progress.
    expect(arrangement.toBody().containsKey('submit'), isFalse);
  });

  test('a draft from the server is restored exactly — which is what a reconnect relies on', () {
    final cards = hand13();
    final restored = RussianArrangement.fromDraft(cards, {
      'top': cards.sublist(0, 3),
      'middle': cards.sublist(3, 6),
      'bottom': const [],
    });
    expect(restored.tiers['top']!.length, 3);
    expect(restored.tiers['middle']!.length, 3);
    expect(restored.placedCount, 6);
    expect(restored.rail.length, 7);
    // And a table read with no draft at all leaves the player's hand untouched in the rail.
    expect(RussianArrangement.fromDraft(cards, null).rail.length, 13);
  });

  test('sameAs is what stops a poll snatching back a card just moved', () {
    final cards = hand13();
    final mine = RussianArrangement(hand: cards);
    mine.place('top', cards.take(3));
    final copy = mine.copy();
    expect(mine.sameAs(copy), isTrue);
    copy.lift(cards[0]);
    expect(mine.sameAs(copy), isFalse);
    // Order inside a tier counts: the player put them there in that order.
    final reordered = RussianArrangement(hand: cards, tiers: {'top': [cards[1], cards[0], cards[2]]});
    expect(mine.sameAs(reordered), isFalse);
  });

  test('ပြန်စီ empties every tier and gives the whole hand back', () {
    final cards = hand13();
    final arrangement = RussianArrangement(hand: cards);
    arrangement.place('top', cards.sublist(0, 3));
    arrangement.place('bottom', cards.sublist(3, 8));
    arrangement.clear();
    expect(arrangement.placedCount, 0);
    expect(arrangement.rail.length, 13);
  });
}
