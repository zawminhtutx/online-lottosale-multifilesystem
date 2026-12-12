import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:online_lotto_mobile/screens/russian_arrange.dart';
import 'package:online_lotto_mobile/screens/russian_table.dart';
import 'package:online_lotto_mobile/widgets/playing_card.dart';

// The ရာရှင် felt, laid out at the size of a phone on its side — which is the only size this table
// is ever drawn at (russian_table_screen.dart forces landscape).
//
// A widget test is the one place the layout can be checked without a phone: Flutter throws on an
// overflowing Row or Column, so a lane or a panel that does not fit fails here rather than on
// somebody's screen.

const _suits = ['spades', 'hearts', 'diamonds', 'clubs'];
const _ranks = ['A', 'K', 'Q', 'J', '10', '9', '8', '7', '6', '5', '4', '3', '2'];

List<RussianCard> hand({int from = 0}) => [
  for (var i = 0; i < 13; i += 1)
    {'rank': _ranks[(from + i) % 13], 'suit': _suits[(from + i) % 4]},
];

Map seat(int id, {bool submitted = false, bool bot = false, bool fouled = false, bool reveal = false}) {
  final cards = hand(from: id);
  return {
    'user_id': id, 'seat': id, 'submitted': submitted, 'bot': bot, 'auto_arranged': false,
    if (reveal) ...{
      'top': cards.sublist(0, 3), 'middle': cards.sublist(3, 8), 'bottom': cards.sublist(8, 13),
      'fouled': fouled,
      'categories': {
        'top': {'category': 'pair', 'label': 'K ကပ်'},
        'middle': {'category': 'flush', 'label': 'ဟက် ဖလပ်'},
        'bottom': {'category': 'full_house', 'label': '၉ သုံးချပ် + ၄ ကပ်'},
      },
    },
  };
}

Future<void> pumpTable(WidgetTester tester, Widget table, {Size size = const Size(740, 360)}) async {
  tester.view.physicalSize = size * 3;
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(MaterialApp(home: Scaffold(body: table)));
  await tester.pump(const Duration(milliseconds: 600));
}

void main() {
  testWidgets('arrangement offers auto arrange and direct card dragging', (tester) async {
    final cards = hand();
    final arrangement = RussianArrangement(hand: cards);
    arrangement.place('top', cards.take(2));
    var suggested = 0;
    String? droppedTier;
    bool swapped = false;
    await pumpTable(tester, RussianTable(
      game: {'id': 1, 'status': 'arranging', 'seats': [seat(7)]},
      members: const [], userId: 7, arrangement: arrangement, arrangeOpen: true, lifted: const {},
      onLiftCard: (_) {}, onPlaceTier: (_) {}, onTakeBack: (_) {},
      onSuggest: () => suggested++, onDropCard: (_, tier) => droppedTier = tier,
      onSwapCards: (_, __) => swapped = true,
    ));
    await tester.tap(find.text('ဖဲစီ'));
    expect(suggested, 1);
    final source = find.byKey(ValueKey('lane-အပေါ်-${russianCardKey(cards.first)}'));
    final destination = find.text('အလယ်');
    expect(source, findsOneWidget);
    await tester.dragFrom(tester.getCenter(source), tester.getCenter(destination) - tester.getCenter(source));
    await tester.pumpAndSettle();
    expect(droppedTier, 'middle');
    final other = find.byKey(ValueKey('lane-အပေါ်-${russianCardKey(cards[1])}'));
    await tester.dragFrom(tester.getCenter(source), tester.getCenter(other) - tester.getCenter(source));
    await tester.pumpAndSettle();
    expect(swapped, isTrue);
  });
  testWidgets('player preview stacks 3, 5 and 5 cards vertically', (tester) async {
    final cards = hand();
    final arrangement = RussianArrangement(hand: cards);
    for (final row in russianTiers) {
      final start = row.tier == 'top' ? 0 : row.tier == 'middle' ? 3 : 8;
      arrangement.place(row.tier, cards.skip(start).take(row.size));
    }
    await pumpTable(tester, RussianTable(
      game: {'id': 1, 'status': 'arranging', 'seats': [seat(7)]},
      members: const [], userId: 7, arrangement: arrangement, lifted: const {},
      onLiftCard: (_) {}, onPlaceTier: (_) {}, onTakeBack: (_) {},
    ));
    final tiers = [for (final name in ['top', 'middle', 'bottom'])
      find.byKey(ValueKey('russian-tier-$name'))];
    expect([for (final tier in tiers) find.descendant(of: tier, matching: find.byType(PlayingCardView)).evaluate().length], [3, 5, 5]);
    final rects = [for (final tier in tiers) tester.getRect(tier)];
    expect(rects[0].top, lessThan(rects[1].top));
    expect(rects[1].top, lessThan(rects[2].top));
    expect(rects[0].bottom, greaterThan(rects[1].top));
    expect(rects[1].bottom, greaterThan(rects[2].top));
    final rotated = tester.widget<Transform>(find.descendant(of: tiers.first,
      matching: find.byKey(const ValueKey('russian-fan-card-0'))));
    expect(rotated.transform.storage[1], isNot(0));
    final card = tester.widget<PlayingCardView>(find.descendant(of: tiers.first,
      matching: find.byType(PlayingCardView)).first);
    expect(card.pipAlignment, const Alignment(.9, .9));
  });
  testWidgets('the felt lays out three lanes, the rail and every other seat', (tester) async {
    final cards = hand();
    final arrangement = RussianArrangement(hand: cards);
    arrangement.place('top', cards.take(3));
    await pumpTable(tester, RussianTable(
      game: {
        'id': 1, 'status': 'arranging', 'mode': 'vs_dealer', 'dealer_user_id': 7,
        'seats': [seat(7), seat(8, submitted: true, bot: true), seat(9, bot: true), seat(10, bot: true)],
      },
      members: const [],
      userId: 7,
      arrangement: arrangement,
      arrangeOpen: true,
      lifted: const {},
      onLiftCard: (_) {},
      onPlaceTier: (_) {},
      onTakeBack: (_) {},
      check: const {
        'complete': false, 'placed': 3, 'foul': false,
        'tiers': [{'tier': 'top', 'hand_label': 'K ကပ်'}],
      },
      seconds: 94,
    ));

    // The three hands of this game, each with its own lane on the felt.
    expect(find.text('အပေါ်'), findsOneWidget);
    expect(find.text('အလယ်'), findsOneWidget);
    expect(find.text('အောက်'), findsOneWidget);
    expect(find.text('3/3'), findsOneWidget);     // the top is full
    expect(find.text('0/5'), findsNWidgets(2));   // and the other two are empty
    expect(find.text('K ကပ်'), findsOneWidget);   // the server's own label for it
    // The dealer at the head of the table, the clock, and how far along the player is.
    expect(find.text('ဖဲစီရန်'), findsOneWidget);
    expect(find.text('01:34'), findsWidgets);
    expect(find.textContaining('ဖဲ 3/13 ချပ် ထားပြီး'), findsOneWidget);
    // Three other seats, one of them finished and the other two still arranging.
    expect(find.byIcon(Icons.check), findsOneWidget);
    expect(find.byIcon(Icons.hourglass_bottom), findsNWidgets(2));
    // Their hands are backs only: thirteen a seat, and not one card face up.
    expect(find.text('13'), findsNWidgets(3));
  });

  testWidgets('a lifted card lights up only the lanes with room for it', (tester) async {
    final cards = hand();
    final arrangement = RussianArrangement(hand: cards);
    arrangement.place('top', cards.take(3));          // full: it can take no more
    String? tapped;
    await pumpTable(tester, RussianTable(
      game: {'id': 1, 'status': 'arranging', 'mode': 'all_pairs', 'dealer_user_id': null, 'seats': [seat(7)]},
      members: const [],
      userId: 7,
      arrangement: arrangement,
      arrangeOpen: true,
      lifted: {russianCardKey(cards[4]), russianCardKey(cards[5])},
      onLiftCard: (_) {},
      onPlaceTier: (tier) => tapped = tier,
      onTakeBack: (_) {},
      check: const {'complete': false, 'placed': 3, 'foul': false, 'tiers': []},
    ));
    // Two cards lifted, so the two lanes with room offer to take both; the full lane offers nothing.
    expect(find.text('+2'), findsNWidgets(2));
    // And tapping the full lane does nothing at all, rather than silently dropping a card.
    await tester.tap(find.text('အပေါ်'));
    await tester.pump();
    expect(tapped, isNull);
    await tester.tap(find.text('အောက်'));
    await tester.pump();
    expect(tapped, 'bottom');
  });

  testWidgets('a foul is shown on the felt without refusing the arrangement', (tester) async {
    final cards = hand();
    final arrangement = RussianArrangement(hand: cards);
    arrangement.place('top', cards.sublist(0, 3));
    arrangement.place('middle', cards.sublist(3, 8));
    arrangement.place('bottom', cards.sublist(8, 13));
    final foul = {
      'complete': true, 'placed': 13, 'foul': true, 'reason': 'top_beats_middle',
      'message': 'အပေါ်ဖဲသည် အလယ်ဖဲထက် ကြီးနေပါသည် — ဖဲပျက်မည်',
      'tiers': const [],
    };
    await pumpTable(tester, RussianTable(
      game: {'id': 1, 'status': 'arranging', 'mode': 'all_pairs', 'dealer_user_id': null, 'seats': [seat(7)]},
      members: const [], userId: 7, arrangement: arrangement, arrangeOpen: true, lifted: const {},
      onLiftCard: (_) {}, onPlaceTier: (_) {}, onTakeBack: (_) {},
      check: foul,
    ));
    expect(find.textContaining('ဖဲပျက်မည်'), findsOneWidget);
    expect(arrangement.rail, isEmpty);

    // The same draft with the warning switched off says only that it is finished: the toggle in the
    // drawer hides the warning, it does not change what the server decided.
    await pumpTable(tester, RussianTable(
      game: {'id': 1, 'status': 'arranging', 'mode': 'all_pairs', 'dealer_user_id': null, 'seats': [seat(7)]},
      members: const [], userId: 7, arrangement: arrangement, arrangeOpen: true, lifted: const {},
      onLiftCard: (_) {}, onPlaceTier: (_) {}, onTakeBack: (_) {},
      check: foul, showFoulWarning: false,
    ));
    expect(find.textContaining('ဖဲပျက်မည်'), findsNothing);
    expect(find.text('ဖဲမပျက်ပါ — တင်နိုင်ပါပြီ'), findsOneWidget);
  });

  testWidgets('the showdown lays every hand out face up, four seats at once', (tester) async {
    await pumpTable(tester, RussianTable(
      game: {
        'id': 2, 'status': 'showdown', 'mode': 'vs_dealer', 'dealer_user_id': 7,
        'locked_by': 7, 'lock_reason': 'dealer',
        'seats': [
          seat(7, reveal: true, submitted: true),
          seat(8, reveal: true, submitted: true, bot: true),
          seat(9, reveal: true, submitted: true, bot: true, fouled: true),
          seat(10, reveal: true, submitted: true, bot: true),
        ],
      },
      members: const [],
      userId: 7,
      arrangement: RussianArrangement(hand: hand()),
      lifted: const {},
      onLiftCard: (_) {}, onPlaceTier: (_) {}, onTakeBack: (_) {},
      seconds: 12,
    ));
    expect(find.text('ဖဲဖွင့်ပြီ'), findsOneWidget);
    // Four seats, three hands each, with the server's label on every one of the twelve.
    expect(find.text('K ကပ်'), findsNWidgets(4));
    expect(find.text('ဟက် ဖလပ်'), findsNWidgets(4));
    expect(find.text('၉ သုံးချပ် + ၄ ကပ်'), findsNWidgets(4));
    expect(find.text('ဖဲပျက်'), findsOneWidget);
    // The rail is gone: there is nothing left to arrange.
    expect(find.text('ဖဲ အကုန် ထားပြီးပါပြီ'), findsNothing);
  });

  testWidgets('revealed hands stay beside separate seats on a small phone', (tester) async {
    await pumpTable(tester, RussianTable(
      game: {'id': 2, 'status': 'showdown', 'seats': [for (var id = 7; id <= 10; id++) seat(id, reveal: true)]},
      members: const [], userId: 7, arrangement: RussianArrangement(hand: hand()), lifted: const {},
      onLiftCard: (_) {}, onPlaceTier: (_) {}, onTakeBack: (_) {},
    ), size: const Size(600, 272));
    final rects = [for (var id = 7; id <= 10; id++) tester.getRect(find.byKey(ValueKey('revealed-seat-$id')))];
    for (var i = 0; i < rects.length; i++) {
      for (var j = i + 1; j < rects.length; j++) {
        expect(rects[i].overlaps(rects[j]), isFalse, reason: 'seat $i overlaps seat $j');
      }
    }
    expect(tester.takeException(), isNull);
  });

  testWidgets('the felt fits a small phone on its side as well as a large one', (tester) async {
    final cards = hand();
    for (final size in [const Size(600, 272), const Size(640, 300), const Size(740, 360),
      const Size(840, 400), const Size(960, 440)]) {
      final arrangement = RussianArrangement(hand: cards);
      arrangement.place('top', cards.sublist(0, 3));
      arrangement.place('middle', cards.sublist(3, 8));
      await pumpTable(tester, RussianTable(
        game: {
          'id': 1, 'status': 'arranging', 'mode': 'all_pairs', 'dealer_user_id': null,
          'seats': [seat(7), seat(8, submitted: true), seat(9), seat(10)],
        },
        members: const [], userId: 7, arrangement: arrangement, arrangeOpen: true, lifted: const {},
        onLiftCard: (_) {}, onPlaceTier: (_) {}, onTakeBack: (_) {},
        check: const {'complete': false, 'placed': 8, 'foul': false, 'tiers': []},
        seconds: 60,
      ), size: size);
      // Nothing overflowed — Flutter would have thrown — and the table still reads as a table.
      final problem = tester.takeException();
      expect(problem, isNull, reason: 'the felt did not fit $size: $problem');
      expect(find.text('အောက်'), findsOneWidget);
      expect(find.text('5/5'), findsOneWidget);
    }
  });

  testWidgets('a table of two, three and four all seat their opponents round the felt', (tester) async {
    final cards = hand();
    for (final opponents in [1, 2, 3]) {
      final arrangement = RussianArrangement(hand: cards);
      await pumpTable(tester, RussianTable(
        game: {
          'id': 1, 'status': 'arranging', 'mode': 'all_pairs', 'dealer_user_id': null,
          'seats': [seat(7), for (var i = 0; i < opponents; i += 1) seat(8 + i, submitted: i == 0)],
        },
        members: const [], userId: 7, arrangement: arrangement, arrangeOpen: true, lifted: const {},
        onLiftCard: (_) {}, onPlaceTier: (_) {}, onTakeBack: (_) {},
        check: const {'complete': false, 'placed': 0, 'foul': false, 'tiers': []},
      ));
      expect(tester.takeException(), isNull, reason: 'a table of ${opponents + 1} did not fit');
      // One back fan and one name a seat, and never a card of theirs face up.
      expect(find.text('13'), findsNWidgets(opponents));
      expect(find.byIcon(Icons.check), findsOneWidget);
      if (opponents > 1) expect(find.byIcon(Icons.hourglass_bottom), findsNWidgets(opponents - 1));
      // And the player's own thirteen are all still in the rail.
      expect(find.text('0/3'), findsOneWidget);
      expect(find.text('0/5'), findsNWidgets(2));
    }
  });

  testWidgets('the showdown says what the game came to, and a free table says nothing', (tester) async {
    Map played({required bool money}) => {
      'id': 3, 'status': 'showdown', 'mode': 'all_pairs', 'dealer_user_id': null,
      'locked_by': null, 'lock_reason': 'all_submitted',
      if (money) 'rates': {'top': 100, 'middle': 200, 'bottom': 300},
      if (!money) 'rates': {'top': 0, 'middle': 0, 'bottom': 0},
      'seats': [
        {...seat(7, reveal: true, submitted: true), 'delta': money ? 2600 : 0, 'fee': money ? 260 : 0},
        {...seat(8, reveal: true, submitted: true, bot: true), 'delta': money ? -2600 : 0, 'fee': 0},
      ],
    };
    await pumpTable(tester, RussianTable(
      game: played(money: true),
      members: const [], userId: 7,
      arrangement: RussianArrangement(hand: hand()),
      lifted: const {},
      onLiftCard: (_) {}, onPlaceTier: (_) {}, onTakeBack: (_) {},
      seconds: 14,
    ));
    // What each tier is worth, on the head of the table, and what the game did to each seat.
    expect(find.text('100/200/300'), findsOneWidget);
    expect(find.text('+2,600'), findsOneWidget);
    expect(find.text('−2,600'), findsOneWidget);
    expect(find.textContaining('အကောက် 260'), findsOneWidget);

    // A table played for nothing says nothing about money at all, rather than showing a row of
    // noughts a player has to read and discard.
    await pumpTable(tester, RussianTable(
      game: played(money: false),
      members: const [], userId: 7,
      arrangement: RussianArrangement(hand: hand()),
      lifted: const {},
      onLiftCard: (_) {}, onPlaceTier: (_) {}, onTakeBack: (_) {},
      seconds: 14,
    ));
    expect(find.text('0/0/0'), findsNothing);
    expect(find.text('+0'), findsNothing);
    expect(find.text('ဖဲဖွင့်ပြီ'), findsOneWidget);
  });

  testWidgets('a table with no game waits for one, with the house dealer on the felt', (tester) async {
    await pumpTable(tester, RussianTable(
      game: null,
      members: const [],
      userId: 7,
      arrangement: RussianArrangement(hand: const []),
      lifted: const {},
      onLiftCard: (_) {}, onPlaceTier: (_) {}, onTakeBack: (_) {},
    ));
    expect(find.text('ရာရှင်'), findsOneWidget);
    expect(find.textContaining('ပွဲ စောင့်ဆိုင်းနေသည်'), findsOneWidget);
    expect(find.text('အပေါ်'), findsNothing);
  });

  testWidgets('seated players remain visible after the result is closed', (tester) async {
    const members = [
      {'id': 7, 'name': 'Myself'}, {'id': 8, 'name': 'Aung'}, {'id': 9, 'name': 'Mya'},
    ];
    await pumpTable(tester, RussianTable(
      game: null, members: members, userId: 7, arrangement: RussianArrangement(hand: const []),
      lifted: const {}, onLiftCard: (_) {}, onPlaceTier: (_) {}, onTakeBack: (_) {},
    ));
    expect(find.text('သင်'), findsOneWidget);
    expect(find.text('Aung'), findsOneWidget);
    expect(find.text('Mya'), findsOneWidget);
    expect(find.byType(PlayingCardView), findsNothing);
    expect(tester.takeException(), isNull);
  });
}
