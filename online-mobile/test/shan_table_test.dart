import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:online_lotto_mobile/screens/shan_table.dart';
import 'package:online_lotto_mobile/widgets/playing_card.dart';

void main() {
  testWidgets('human banker sees own cards and the do badge above the status bar', (tester) async {
    tester.view.physicalSize = const Size(2400, 1080);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(MaterialApp(home: Scaffold(body: ShanTable(
      userId: 1, members: const [], game: const {
        'turn': {'banker_is_bot': false, 'banker_user_id': 1, 'hands_played': 0},
        'hand': {'id': 7, 'number': 1, 'status': 'playing', 'own_do': true,
          'own_cards': [{'rank': '4', 'suit': 'spades'}, {'rank': '4', 'suit': 'hearts'}],
          'players': [], 'bets': [], 'available_actions': []},
      },
    ))));
    await tester.pump(const Duration(milliseconds: 900));
    expect(find.text('ဒိုပြီ'), findsOneWidget);
    expect(find.text('ဒိုင် • သင့်ဖဲ'), findsOneWidget);
    expect(find.byWidgetPredicate((widget) => widget is PlayingCardView && widget.card?['rank'] == '4' && widget.card?['suit'] == 'spades'), findsOneWidget);
    expect(find.byWidgetPredicate((widget) => widget is PlayingCardView && widget.card?['rank'] == '4' && widget.card?['suit'] == 'hearts'), findsOneWidget);
    expect(tester.getBottomRight(find.text('ဒိုင် • သင့်ဖဲ')).dy, lessThan(290));
    expect(tester.takeException(), isNull);
  });

  // What the banker has left to pay with, shown for the bot's bankroll and a player's alike.
  for (final banker in [
    ('bot', {'banker_is_bot': true, 'hands_played': 2, 'remaining_bankroll': 24500}),
    ('player', {'banker_is_bot': false, 'banker_user_id': 2, 'hands_played': 2, 'remaining_bankroll': 24500}),
  ]) {
    testWidgets('the table shows a ${banker.$1} banker remaining bankroll', (tester) async {
      tester.view.physicalSize = const Size(2400, 1080);
      tester.view.devicePixelRatio = 3;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      await tester.pumpWidget(MaterialApp(home: Scaffold(body: ShanTable(
        userId: 1, members: const [], game: {
          'turn': banker.$2,
          'hand': const {'id': 9, 'number': 3, 'status': 'betting', 'players': [], 'bets': [], 'available_actions': []},
        },
      ))));
      await tester.pump(const Duration(milliseconds: 900));
      expect(find.text('မတည်ကျန် 24,500'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });
  }
}
