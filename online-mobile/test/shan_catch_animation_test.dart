import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:online_lotto_mobile/screens/shan_catch_animation.dart';

void main() {
  testWidgets('multi-player cards remain until fifteen seconds after every transfer', (tester) async {
    final batch = [
      {'id': 1, 'user_id': 7, 'outcome': 'win', 'amount': 475, 'caught': true,
        'banker_cards': [{'rank': 'A', 'suit': 'spades'}, {'rank': '2', 'suit': 'diamonds'}],
        'player_cards': [{'rank': 'K', 'suit': 'hearts'}, {'rank': '4', 'suit': 'clubs'}]},
      {'id': 2, 'user_id': 8, 'outcome': 'loss', 'amount': 500, 'caught': false,
        'banker_cards': [{'rank': 'A', 'suit': 'spades'}, {'rank': '2', 'suit': 'diamonds'}, {'rank': '3', 'suit': 'clubs'}],
        'player_cards': [{'rank': 'Q', 'suit': 'hearts'}, {'rank': '5', 'suit': 'clubs'}]},
    ];
    final event = {'id': 'batch-1', 'batch': batch};
    expect(ShanCatchAnimation.durationFor(event), const Duration(milliseconds: 23200));
    await tester.pumpWidget(MaterialApp(home: Scaffold(body: ShanCatchAnimation(event: event, userId: 7, members: const []))));
    await tester.pump(const Duration(seconds: 8));
    expect(find.text('K'), findsOneWidget);
    expect(find.text('Q'), findsOneWidget);
    expect(find.text('A'), findsOneWidget);
    await tester.pump(const Duration(milliseconds: 13900));
    expect(find.text('K'), findsOneWidget);
    expect(find.text('Q'), findsOneWidget);
    expect(find.text('A'), findsOneWidget);
    await tester.pump(const Duration(milliseconds: 1400));
    expect(find.text('K'), findsNothing);
    expect(find.text('Q'), findsNothing);
    expect(find.text('A'), findsNothing);
  });
  testWidgets('single-opponent catch keeps both hands visible for ten seconds after the transfer', (tester) async {
    final event = {
      'id': 9, 'user_id': 7, 'outcome': 'win', 'amount': 475, 'caught': true, 'single_opponent': true,
      'banker_cards': [{'rank': 'A', 'suit': 'spades'}, {'rank': '2', 'suit': 'diamonds'}],
      'player_cards': [{'rank': '3', 'suit': 'hearts'}, {'rank': '5', 'suit': 'clubs'}, {'rank': 'K', 'suit': 'clubs'}],
    };
    expect(ShanCatchAnimation.durationFor(event), const Duration(seconds: 15));
    await tester.pumpWidget(MaterialApp(home: Scaffold(body: ShanCatchAnimation(event: event, userId: 7, members: const []))));
    await tester.pump(const Duration(seconds: 4));
    expect(find.text('A'), findsOneWidget);
    expect(find.text('K'), findsOneWidget);
    expect(find.text('+475'), findsOneWidget);
    await tester.pump(const Duration(seconds: 9));
    expect(find.text('A'), findsOneWidget);
    expect(find.text('K'), findsOneWidget);
    expect(find.text('+475'), findsOneWidget);
    await tester.pump(const Duration(milliseconds: 2100));
    expect(find.text('A'), findsNothing);
    expect(find.text('K'), findsNothing);
    expect(find.text('+475'), findsNothing);
  });
  testWidgets('single-opponent ordinary settlement also holds both hands', (tester) async {
    final event = {
      'id': 10, 'user_id': 7, 'outcome': 'loss', 'amount': 500, 'caught': false, 'single_opponent': true,
      'banker_cards': [{'rank': 'A', 'suit': 'spades'}, {'rank': '2', 'suit': 'diamonds'}],
      'player_cards': [{'rank': 'K', 'suit': 'hearts'}, {'rank': '4', 'suit': 'clubs'}],
    };
    expect(ShanCatchAnimation.durationFor(event), const Duration(seconds: 15));
    await tester.pumpWidget(MaterialApp(home: Scaffold(body: ShanCatchAnimation(event: event, userId: 7, members: const []))));
    await tester.pump(const Duration(seconds: 12));
    expect(find.text('K'), findsOneWidget);
    expect(find.text('A'), findsOneWidget);
    await tester.pump(const Duration(seconds: 4));
    expect(find.text('K'), findsNothing);
  });
  for (final won in [true, false]) {
    testWidgets('caught ${won ? 'winner receives' : 'loser pays'} chips before the reveal disappears', (tester) async {
      await tester.pumpWidget(MaterialApp(home: Scaffold(body: ShanCatchAnimation(
        event: {
          'id': 1, 'user_id': 7, 'outcome': won ? 'win' : 'loss', 'amount': 475,
          'banker_cards': [{'rank': 'A', 'suit': 'spades'}, {'rank': '2', 'suit': 'diamonds'}],
        },
        userId: 7, members: const [],
      ))));
      await tester.pump(const Duration(milliseconds: 1000));
      expect(find.text('A'), findsOneWidget);
      expect(find.text(won ? '+475' : '-475'), findsNothing);
      await tester.pump(const Duration(milliseconds: 1300));
      final transfer = find.text(won ? '+475' : '-475');
      expect(transfer, findsOneWidget);
      final startY = tester.getCenter(transfer).dy;
      await tester.pump(const Duration(milliseconds: 1400));
      final endY = tester.getCenter(transfer).dy;
      expect(won ? endY > startY : endY < startY, isTrue);
      await tester.pump(const Duration(milliseconds: 1600));
      expect(find.text(won ? '+475' : '-475'), findsNothing);
    });
  }
}
