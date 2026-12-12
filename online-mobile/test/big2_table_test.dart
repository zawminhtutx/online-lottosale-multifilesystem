import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:online_lotto_mobile/screens/big2_table.dart';
import 'package:online_lotto_mobile/widgets/playing_card.dart';

Finder card(String rank, String suit) => find.byWidgetPredicate((widget) => widget is PlayingCardView &&
  widget.card?['rank'] == rank && widget.card?['suit'] == suit);

// The ဘစ်ဂျူး table renders only what the player's own view of the game gave it: their thirteen
// cards, everybody else's count, and the play that has to be beaten. Nobody else's cards are in
// that view at all, so there is nothing here that could show them.

const _me = 1;
const _members = [
  {'id': 1, 'username': 'player', 'name': 'Player', 'points': 20000},
  {'id': 2, 'username': 'big2_bot_1', 'name': 'Bot 1', 'points': 0},
];
const _room = {
  'id': 5, 'name': 'ဘစ်ဂျူး ၁', 'kind': 'public', 'seats': 4, 'per_card': 100, 'base_stake': 500,
  'settle_all': true, 'people_count': 1, 'bot_count': 3, 'owner_id': 9,
};

Widget _wrap(Widget child) => MaterialApp(home: Scaffold(body: child));

void main() {
  Future<void> landscape(WidgetTester tester) async {
    tester.view.physicalSize = const Size(2400, 1080);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
  }

  testWidgets('the table shows the stakes, the play to beat and the hand', (tester) async {
    await landscape(tester);
    await tester.pumpWidget(_wrap(Big2Table(
      room: _room,
      members: _members,
      userId: _me,
      selected: const {},
      onToggle: (_) {},
      seconds: 21,
      game: const {
        'id': 11,
        'turn_user_id': _me,
        'my_turn': true,
        'table': {'user_id': 2, 'cards': [{'rank': '7', 'suit': 'hearts'}]},
        'trick': [
          {'user_id': 1, 'cards': [{'rank': '5', 'suit': 'clubs'}]},
          {'user_id': 2, 'cards': [{'rank': '7', 'suit': 'hearts'}]},
        ],
        'players': [
          {'user_id': 1, 'cards_left': 2, 'passed': false},
          {'user_id': 2, 'cards_left': 9, 'passed': true},
        ],
        'my_cards': [{'rank': '9', 'suit': 'spades'}, {'rank': '2', 'suit': 'clubs'}],
      },
    )));
    await tester.pumpAndSettle();
    // What the table is played for, and the clock on the move.
    expect(find.text('ကဒ်တစ်ချပ် 100'), findsOneWidget);
    expect(find.text('ပွဲဝင် 500'), findsOneWidget);
    expect(find.text('ပတ်လှည့်ရှင်း'), findsOneWidget);
    expect(find.text('သင့်အလှည့် 21s'), findsOneWidget);
    // The play that has to be beaten, and who put it there.
    expect(find.text('Bot 1 ချထားသည်'), findsOneWidget);
    expect(card('7', 'hearts'), findsOneWidget);
    // And the play before it is still on the table, beside it rather than under it.
    expect(card('5', 'clubs'), findsOneWidget);
    final earlier = tester.getCenter(card('5', 'clubs'));
    final latest = tester.getCenter(card('7', 'hearts'));
    expect(earlier.dx, lessThan(latest.dx), reason: 'the plays lie in the order they were made');
    // The player's own hand, and the other seat as a count rather than cards.
    expect(card('9', 'spades'), findsOneWidget);
    expect(card('2', 'clubs'), findsOneWidget);
    expect(find.text('Pass ထားသည်'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('a lifted card is the one that was tapped', (tester) async {
    await landscape(tester);
    final tapped = <String>[];
    await tester.pumpWidget(_wrap(Big2Table(
      room: _room,
      members: _members,
      userId: _me,
      // ၄ of ညှင်း is rank index 1, suit index 1: 1 * 4 + 1 = 5.
      selected: const {5},
      onToggle: (card) => tapped.add('${card['rank']}${card['suit']}'),
      game: const {
        'id': 11, 'turn_user_id': _me, 'my_turn': true, 'table': null,
        'players': [{'user_id': 1, 'cards_left': 2, 'passed': false}],
        'my_cards': [{'rank': '4', 'suit': 'clubs'}, {'rank': 'K', 'suit': 'hearts'}],
      },
    )));
    await tester.pump();
    expect(find.text('စားပွဲပေါ် ဖဲမရှိ — ဘာမဆို ချနိုင်သည်'), findsOneWidget);
    await tester.tap(card('K', 'hearts'));
    expect(tapped, ['Khearts']);
    expect(tester.takeException(), isNull);
  });

  testWidgets('between games the table shows what the last one did', (tester) async {
    await landscape(tester);
    await tester.pumpWidget(_wrap(Big2Table(
      room: _room,
      members: _members,
      userId: _me,
      selected: const {},
      onToggle: (_) {},
      game: null,
      lastResult: const {
        'id': 11,
        'seats': [
          {'user_id': 1, 'cards_left': 0, 'delta': 1500, 'fee': 50},
          {'user_id': 2, 'cards_left': 6, 'delta': -1500, 'fee': 0},
        ],
      },
    )));
    await tester.pump();
    expect(find.text('ပြီးခဲ့သော ပွဲ'), findsOneWidget);
    expect(find.text('သင် · ကျန် 0 · +1,500'), findsOneWidget);
    expect(find.text('Bot 1 · ကျန် 6 · -1,500'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('with no game and nothing played yet, the table says what it is waiting for', (tester) async {
    await landscape(tester);
    await tester.pumpWidget(_wrap(Big2Table(
      room: _room, members: _members, userId: _me, selected: const {}, onToggle: (_) {}, game: null,
    )));
    await tester.pump();
    expect(find.text('ပွဲ စောင့်ဆိုင်းနေသည် — ပွဲစမည် ကို နှိပ်ပါ'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
