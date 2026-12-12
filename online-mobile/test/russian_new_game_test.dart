import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';
import 'package:online_lotto_mobile/screens/russian_table.dart';
import 'package:online_lotto_mobile/screens/russian_table_screen.dart';
import 'package:online_lotto_mobile/services/session.dart';
import 'package:online_lotto_mobile/widgets/playing_card.dart';

List<Map<String, dynamic>> _hand(String suit) => [
  for (final rank in ['2','3','4','5','6','7','8','9','10','J','Q','K','A']) {'rank': rank, 'suit': suit},
];
Map _table(int id, String suit) => {
  'room': {'id': 1, 'name': 'Test', 'people_count': 1, 'bot_count': 0},
  'members': [], 'joined': true,
  'game': {'id': id, 'status': 'arranging', 'my_cards': _hand(suit),
    'my_draft': {'top': [], 'middle': [], 'bottom': []}, 'seats': [{'user_id': 1}]},
};

void main() {
  testWidgets('player hand opens in a fullscreen view', (tester) async {
    tester.view.physicalSize = const Size(2400, 1080);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    final session = Session()..user = {'id': 1, 'role': 'user'};
    await tester.pumpWidget(ChangeNotifierProvider<Session>.value(value: session,
      child: MaterialApp(home: RussianTableScreen(roomId: 1, loadTableForTest: () async => _table(1, 'clubs')))));
    await tester.pump();
    await tester.pump(const Duration(seconds: 2));
    final cards = _hand('spades');
    tester.widget<RussianTable>(find.byType(RussianTable)).onShowSeat!({
      'user_id': 2, 'top': cards.take(3).toList(), 'middle': cards.skip(3).take(5).toList(), 'bottom': cards.skip(8).toList(),
    });
    await tester.pumpAndSettle();
    expect(tester.getSize(find.byType(Dialog)), const Size(800, 360));
    expect(find.descendant(of: find.byType(Dialog), matching: find.byType(PlayingCardView)), findsNWidgets(13));
    final rows = ['top', 'middle', 'bottom'].map((tier) =>
      tester.getCenter(find.byKey(ValueKey('russian-result-row-$tier')))).toList();
    for (final row in rows) {
      expect(row.dx, closeTo(400, 1));
    }
    expect(rows[0].dy, lessThan(rows[1].dy));
    expect(rows[1].dy, lessThan(rows[2].dy));
    await tester.pumpWidget(const SizedBox.shrink());
    session.dispose();
  });
  testWidgets('saves execute in order when a player swaps during a slow save', (tester) async {
    tester.view.physicalSize = const Size(2400, 1080);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    final session = Session()..user = {'id': 1, 'role': 'user'};
    final first = Completer<Map>();
    final sent = <Map<String, dynamic>>[];
    await tester.pumpWidget(ChangeNotifierProvider<Session>.value(value: session,
      child: MaterialApp(home: RussianTableScreen(roomId: 1, loadTableForTest: () async => _table(1, 'clubs'),
        postDraftForTest: (_, body) { sent.add(body); return sent.length == 1 ? first.future : Future.value({'check': {}}); }))));
    await tester.pump();
    await tester.pump(const Duration(seconds: 2));
    await tester.tap(find.byKey(const ValueKey('russian-stacked-hands')));
    await tester.pump(const Duration(milliseconds: 500));
    expect(sent.length, 1);
    Finder card(String rank) => find.byWidgetPredicate((w) => w is PlayingCardView && w.card?['rank'] == rank && w.card?['suit'] == 'clubs');
    await tester.tap(card('2'));
    await tester.pump();
    await tester.tap(card('3'));
    await tester.pump(const Duration(milliseconds: 500));
    expect(sent.length, 1, reason: 'the second write must wait for the first');
    first.complete({'check': {}});
    await tester.pump();
    await tester.pump();
    expect(sent.length, 2);
    expect((sent[1]['top'] as List).map((c) => c['rank']).take(2), ['3', '2']);
    await tester.pumpWidget(const SizedBox.shrink());
    session.dispose();
  });
  testWidgets('a new game replaces an unsent old hand and ignores its late save', (tester) async {
    tester.view.physicalSize = const Size(2400, 1080);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    final session = Session()..user = {'id': 1, 'role': 'user'};
    final refresh = ValueNotifier(0);
    final oldSave = Completer<Map>();
    var data = _table(1, 'clubs');
    await tester.pumpWidget(ChangeNotifierProvider<Session>.value(value: session,
      child: MaterialApp(home: RussianTableScreen(roomId: 1, loadTableForTest: () async => data,
        postDraftForTest: (_, _) => oldSave.future, refreshForTest: refresh))));
    await tester.pump();
    await tester.pump(const Duration(seconds: 2));
    await tester.tap(find.byKey(const ValueKey('russian-stacked-hands')));
    await tester.pump(const Duration(milliseconds: 500));
    expect(tester.widget<RussianTable>(find.byType(RussianTable)).arrangement.placedCount, 13);
    data = _table(2, 'hearts');
    refresh.value++;
    await tester.pump();
    await tester.pump();
    var table = tester.widget<RussianTable>(find.byType(RussianTable));
    expect(table.game!['id'], 2);
    expect(table.arrangement.hand.every((c) => c['suit'] == 'hearts'), isTrue);
    expect(table.arrangement.placedCount, 0);
    expect(table.arrangeOpen, isFalse);
    oldSave.complete({'check': {'message': 'old game'}});
    await tester.pump();
    table = tester.widget<RussianTable>(find.byType(RussianTable));
    expect(table.arrangement.hand.every((c) => c['suit'] == 'hearts'), isTrue);
    expect(table.check, isNull);
    await tester.pumpWidget(const SizedBox.shrink());
    refresh.dispose(); session.dispose();
  });

  testWidgets('a late older table response cannot restore the previous game', (tester) async {
    tester.view.physicalSize = const Size(2400, 1080);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    final session = Session()..user = {'id': 1, 'role': 'user'};
    final refresh = ValueNotifier(0);
    final oldRead = Completer<Map>();
    var reads = 0;
    await tester.pumpWidget(ChangeNotifierProvider<Session>.value(value: session,
      child: MaterialApp(home: RussianTableScreen(roomId: 1,
        loadTableForTest: () => ++reads == 1 ? oldRead.future : Future.value(_table(2, 'hearts')),
        refreshForTest: refresh))));
    refresh.value++;
    await tester.pump();
    expect(tester.widget<RussianTable>(find.byType(RussianTable)).game!['id'], 2);
    oldRead.complete(_table(1, 'clubs'));
    await tester.pump();
    final table = tester.widget<RussianTable>(find.byType(RussianTable));
    expect(table.game!['id'], 2);
    expect(table.arrangement.hand.every((c) => c['suit'] == 'hearts'), isTrue);
    await tester.pumpWidget(const SizedBox.shrink());
    refresh.dispose(); session.dispose();
  });
}
