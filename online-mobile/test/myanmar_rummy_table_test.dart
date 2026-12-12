import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:online_lotto_mobile/screens/myanmar_rummy_table.dart';
import 'package:online_lotto_mobile/screens/myanmar_rummy_table_screen.dart';
import 'package:online_lotto_mobile/screens/myanmar_rummy_rooms_screen.dart';
import 'package:online_lotto_mobile/screens/myanmar_rummy_declare_dialog.dart';
import 'package:online_lotto_mobile/widgets/playing_card.dart';

void main() {
  testWidgets('empty table waits without showing cards or draw piles', (tester) async {
    tester.view.physicalSize = const Size(2400, 1080);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(MaterialApp(home: Scaffold(body: MyanmarRummyTable(
      game: const {}, members: const [], userId: 1, selectedId: null,
      onSelect: (_) {}, onDraw: (_) {}, onReorder: (_, _) {},
    ))));
    expect(find.text('ပွဲစရန် စောင့်နေသည်'), findsOneWidget);
    expect(find.byKey(const ValueKey('pile-ဖဲအုပ် 0')), findsNothing);
    expect(find.byType(PlayingCardView), findsNothing);
  });
  test('room and table screens can be constructed', () {
    expect(const MyanmarRummyRoomsScreen(), isA<Widget>());
    expect(const MyanmarRummyTableScreen(roomId: 1), isA<Widget>());
  });
  testWidgets('manual show requires exactly one discard and thirteen grouped cards', (tester) async {
    tester.view.physicalSize = const Size(1200, 1000);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final cards = List.generate(14, (i) => {'id': 'card$i', 'rank': '${i + 1}', 'suit': 'spades'});
    await tester.pumpWidget(MaterialApp(home: Scaffold(body: MyanmarRummyDeclareDialog(cards: cards))));
    expect(tester.widget<FilledButton>(find.byKey(const ValueKey('meld-submit'))).onPressed, isNull);
    await tester.tap(find.byKey(const ValueKey('meld-card-card0')));
    for (var group = 0, card = 1; group < 4; group++) {
      await tester.tap(find.byKey(ValueKey('meld-target-$group')));
      await tester.pump();
      final size = group == 0 ? 4 : 3;
      for (var n = 0; n < size; n++, card++) {
        await tester.tap(find.byKey(ValueKey('meld-card-card$card')));
        await tester.pump();
      }
    }
    expect(tester.widget<FilledButton>(find.byKey(const ValueKey('meld-submit'))).onPressed, isNotNull);
    await tester.tap(find.byKey(const ValueKey('meld-submit')));
    await tester.pumpAndSettle();
    expect(find.textContaining('မှားပိတ်လျှင် ပွဲဆုံးပြီး'), findsWidgets);
    expect(tester.takeException(), isNull);
  });
  testWidgets('shows private hand, opponent counts and turn-gated draw piles', (tester) async {
    tester.view.physicalSize = const Size(2400, 1080);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final draws = <String>[];
    final selections = <String>[];
    const game = {
      'players': [1, 2, 3], 'turnUserId': 1, 'phase': 'turn_draw', 'revision': 0,
      'myHand': [{'id': 'd0:spades:A', 'rank': 'A', 'suit': 'spades'}, {'id': 'joker:0', 'joker': true, 'color': 'red'}],
      'handCounts': {'1': 13, '2': 13, '3': 13}, 'stockCount': 68,
      'discardTop': {'id': 'd0:hearts:4', 'rank': '4', 'suit': 'hearts'},
      'indicators': {'upper': {'id': 'd0:spades:7', 'rank': '7', 'suit': 'spades'},
        'lower': {'id': 'd0:hearts:9', 'rank': '9', 'suit': 'hearts'}},
    };
    await tester.pumpWidget(MaterialApp(home: Scaffold(body: MyanmarRummyTable(
      game: game, userId: 1, members: const [{'id': 2, 'name': 'Ko Ko'}, {'id': 3, 'name': 'Mya'}],
      selectedId: null, onSelect: selections.add, onDraw: draws.add, onReorder: (_, _) {},
      gameFee: 10, loneRate: 1, seconds: 20,
    ))));
    expect(find.text('ဂိမ်းကြေး 10'), findsOneWidget);
    expect(find.text('Ko Ko'), findsOneWidget);
    expect(find.text('13 ချပ်'), findsNWidgets(2));
    expect(find.byWidgetPredicate((w) => w is PlayingCardView && w.card?['id'] == 'd0:spades:A'), findsOneWidget);
    expect(find.text('JOKER'), findsOneWidget);
    expect(find.text('အထက်ဖဲ'), findsOneWidget);
    expect(find.text('အောက်ဖဲ'), findsOneWidget);
    expect(find.byWidgetPredicate((w) => w is PlayingCardView && w.card?['id'] == 'd0:spades:7'), findsOneWidget);
    expect(find.byWidgetPredicate((w) => w is PlayingCardView && w.card?['id'] == 'd0:hearts:9'), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('pile-ဖဲအုပ် 68')));
    await tester.tap(find.byKey(const ValueKey('card-d0:spades:A')));
    expect(draws, ['stock']);
    expect(selections, ['d0:spades:A']);
    expect(tester.takeException(), isNull);
  });

  testWidgets('next player can take the latest discarded card', (tester) async {
    tester.view.physicalSize = const Size(2400, 1080);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final draws = <String>[];
    await tester.pumpWidget(MaterialApp(home: Scaffold(body: MyanmarRummyTable(
      game: const {'players': [1, 2, 3], 'turnUserId': 2, 'phase': 'turn_draw', 'revision': 2, 'hasPlayerDiscard': true, 'canTakeDiscard': true, 'lastDiscardBy': 1,
        'myHand': [], 'stockCount': 60, 'discardTop': {'id': 'd0:hearts:4', 'rank': '4', 'suit': 'hearts'}},
      userId: 2, members: const [], selectedId: null, onSelect: (_) {}, onDraw: draws.add, onReorder: (_, _) {},
    ))));
    await tester.tap(find.byKey(const ValueKey('pile-ပစ်ဖဲ')));
    await tester.tap(find.byKey(const ValueKey('pile-ဖဲအုပ် 60')));
    expect(draws, ['discard', 'stock']);
    expect(tester.takeException(), isNull);
  });

  testWidgets('opening player can tap the upper card to take it', (tester) async {
    tester.view.physicalSize = const Size(2400, 1080);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final draws = <String>[];
    await tester.pumpWidget(MaterialApp(home: Scaffold(body: MyanmarRummyTable(
      game: const {'players': [1, 2, 3], 'turnUserId': 1, 'phase': 'turn_draw', 'revision': 0,
        'canTakeDiscard': true, 'stockCount': 67, 'discardTop': {'id': 'a', 'rank': '7', 'suit': 'spades'},
        'indicators': {'upper': {'id': 'a', 'rank': '7', 'suit': 'spades'}, 'lower': {'id': 'b', 'rank': '9', 'suit': 'hearts'}}},
      members: const [], userId: 1, selectedId: null, onSelect: (_) {}, onDraw: draws.add, onReorder: (_, _) {},
    ))));
    await tester.tap(find.byKey(const ValueKey('indicator-အထက်ဖဲ')));
    expect(draws, ['discard']);
  });

  testWidgets('cards can be dragged directly to another card', (tester) async {
    tester.view.physicalSize = const Size(2400, 1080);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final moves = <String>[];
    await tester.pumpWidget(MaterialApp(home: Scaffold(body: MyanmarRummyTable(
      game: const {'players': [1, 2, 3], 'myHand': [
        {'id': 'a', 'rank': 'A', 'suit': 'spades'},
        {'id': 'b', 'rank': '2', 'suit': 'hearts'}]},
      members: const [], userId: 1, selectedId: null, onSelect: (_) {}, onDraw: (_) {},
      onReorder: (from, to) => moves.add('$from:$to'),
    ))));
    final gesture = await tester.startGesture(tester.getCenter(find.byKey(const ValueKey('card-a'))));
    await gesture.moveTo(tester.getCenter(find.byKey(const ValueKey('card-b'))));
    await tester.pump();
    await gesture.up();
    await tester.pumpAndSettle();
    expect(moves, ['a:b']);
  });
  testWidgets('discards appear by their players and only the latest can be taken', (tester) async {
    tester.view.physicalSize = const Size(2400, 1080);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final draws = <String>[];
    await tester.pumpWidget(MaterialApp(home: Scaffold(body: MyanmarRummyTable(
      game: const {'players': [1, 2, 3], 'turnUserId': 1, 'phase': 'turn_draw',
        'hasPlayerDiscard': true, 'canTakeDiscard': true, 'lastDiscardBy': 3,
        'discardTop': {'id': 'b', 'rank': '2', 'suit': 'hearts'},
        'playerDiscards': {'2': {'id': 'a', 'rank': 'A', 'suit': 'spades'},
          '3': {'id': 'b', 'rank': '2', 'suit': 'hearts'}}},
      members: const [], userId: 1, selectedId: null, onSelect: (_) {}, onDraw: draws.add, onReorder: (_, _) {},
    ))));
    expect(find.byKey(const ValueKey('discard-owner-2')), findsOneWidget);
    expect(find.byKey(const ValueKey('discard-owner-3')), findsOneWidget);
    expect(tester.widget<InkWell>(find.byKey(const ValueKey('pile-ပစ်ဖဲ-2'))).onTap, isNull);
    await tester.tap(find.byKey(const ValueKey('pile-ပစ်ဖဲ')));
    expect(draws, ['discard']);
  });
}
