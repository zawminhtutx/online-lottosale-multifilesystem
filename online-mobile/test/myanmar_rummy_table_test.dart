import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:online_lotto_mobile/screens/myanmar_rummy_table.dart';
import 'package:online_lotto_mobile/screens/myanmar_rummy_table_screen.dart';
import 'package:online_lotto_mobile/screens/myanmar_rummy_rooms_screen.dart';
import 'package:online_lotto_mobile/screens/myanmar_rummy_declare_dialog.dart';
import 'package:online_lotto_mobile/widgets/playing_card.dart';

void main() {
  test('each player sees the preceding turn on the left', () {
    for (var count = 3; count <= 5; count++) {
      final players = List.generate(count, (index) => index + 1);
      for (var index = 0; index < count; index++) {
        final opponents = rummyOpponentOrder(players, players[index]);
        expect(opponents.first, players[(index - 1 + count) % count]);
        expect(opponents[1], players[(index + 1) % count]);
        expect(rummyOpponentPosition(0, opponents.length).x, lessThan(0));
      }
    }
  });
  testWidgets('waiting and settled tables show only current room members', (tester) async {
    tester.view.physicalSize = const Size(2400, 1080);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    const members = [{'id': 1, 'name': 'Me'}, {'id': 2, 'name': 'Aung'}, {'id': 3, 'name': 'Mya'}];
    Widget table(Map game, List people) => MaterialApp(home: Scaffold(body: MyanmarRummyTable(
      game: game, members: people, userId: 1, selectedId: null,
      onSelect: (_) {}, onDraw: (_) {}, onReorder: (_, _) {},
    )));
    await tester.pumpWidget(table(const {}, members));
    expect(find.text('သင်'), findsOneWidget);
    expect(find.text('Aung'), findsOneWidget);
    expect(find.text('Mya'), findsOneWidget);
    expect(find.byType(PlayingCardView), findsNothing);
    await tester.pumpWidget(table(const {'phase': 'settled', 'players': [1, 2, 4]}, members));
    await tester.pump();
    expect(find.text('Aung'), findsOneWidget);
    expect(find.text('Mya'), findsOneWidget);
    expect(find.text('4'), findsNothing);
    expect(tester.takeException(), isNull);
  });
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
    expect(find.textContaining('သင့်အလှည့်'), findsOneWidget);
    expect(find.text('Ko Ko'), findsOneWidget);
    expect(find.text('13 ချပ်'), findsNWidgets(2));
    expect(find.byWidgetPredicate((w) => w is PlayingCardView && w.card?['id'] == 'd0:spades:A'), findsOneWidget);
    expect(find.byKey(const ValueKey('rummy-red-joker')), findsOneWidget);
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
    await tester.tap(find.byKey(const ValueKey('pile-live-discard')));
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
        'seatDiscards': {'2': [{'id': 'a', 'rank': 'A', 'suit': 'spades'}],
          '3': [{'id': 'b', 'rank': '2', 'suit': 'hearts'}]}},
      members: const [], userId: 1, selectedId: null, onSelect: (_) {}, onDraw: draws.add, onReorder: (_, _) {},
    ))));
    expect(find.byKey(const ValueKey('discard-owner-2')), findsOneWidget);
    expect(find.byKey(const ValueKey('discard-owner-3')), findsOneWidget);
    expect(tester.widget<InkWell>(find.byKey(const ValueKey('discard-owner-2'))).onTap, isNull);
    await tester.tap(find.byKey(const ValueKey('pile-live-discard')));
    expect(draws, ['discard']);
  });

  testWidgets('confirmed draws and discards animate and hand reordering moves cards', (tester) async {
    tester.view.physicalSize = const Size(2400, 1080);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    const a = {'id': 'a', 'rank': 'A', 'suit': 'spades'};
    const b = {'id': 'b', 'rank': '2', 'suit': 'hearts'};
    var game = <String, dynamic>{'id': 1, 'revision': 0, 'players': [1, 2, 3], 'myHand': [a]};
    late StateSetter update;
    await tester.pumpWidget(MaterialApp(home: Scaffold(body: StatefulBuilder(builder: (context, setState) {
      update = setState;
      return MyanmarRummyTable(game: game, members: const [], userId: 1, selectedId: null,
        onSelect: (_) {}, onDraw: (_) {}, onReorder: (_, _) {});
    }))));
    update(() => game = {...game, 'revision': 1, 'myHand': [a, b]});
    await tester.pump();
    expect(find.byKey(const ValueKey('card-flight')), findsOneWidget);
    expect(find.byKey(const ValueKey('card-b')), findsNothing);
    await tester.pump(const Duration(milliseconds: 200));
    final flying = tester.widget<PlayingCardView>(
      find.descendant(of: find.byKey(const ValueKey('card-flight')), matching: find.byType(PlayingCardView)),
    );
    expect(flying.card, isNull);
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('card-b')), findsOneWidget);
    final before = tester.getTopLeft(find.byKey(const ValueKey('card-a'))).dx;
    update(() => game = {...game, 'myHand': [b, a]});
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 130));
    final middle = tester.getTopLeft(find.byKey(const ValueKey('card-a'))).dx;
    await tester.pumpAndSettle();
    final after = tester.getTopLeft(find.byKey(const ValueKey('card-a'))).dx;
    expect(middle, greaterThan(before));
    expect(middle, lessThan(after));
    update(() => game = {...game, 'revision': 2, 'myHand': [b], 'hasPlayerDiscard': true,
      'lastDiscardBy': 1, 'discardTop': a, 'playerDiscards': {'1': a}});
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 200));
    expect(find.byKey(const ValueKey('card-flight')), findsOneWidget);
    expect(tester.takeException(), isNull);
    await tester.pumpAndSettle();
  });

  testWidgets('opponent draw animation never reveals a private card', (tester) async {
    tester.view.physicalSize = const Size(2400, 1080);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    var game = <String, dynamic>{'id': 1, 'revision': 4, 'players': [1, 2, 3], 'myHand': [], 'handCounts': {'2': 13}};
    late StateSetter update;
    await tester.pumpWidget(MaterialApp(home: Scaffold(body: StatefulBuilder(builder: (context, setState) {
      update = setState;
      return MyanmarRummyTable(game: game, members: const [], userId: 1, selectedId: null,
        onSelect: (_) {}, onDraw: (_) {}, onReorder: (_, _) {});
    }))));
    update(() => game = {...game, 'revision': 5, 'handCounts': {'2': 14}});
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 200));
    final flight = find.byKey(const ValueKey('card-flight'));
    final card = tester.widget<PlayingCardView>(find.descendant(of: flight, matching: find.byType(PlayingCardView)));
    expect(card.card, isNull);
    await tester.pumpAndSettle();
  });
  testWidgets('a thrown card leaves the arranged hand before the server answers', (tester) async {
    tester.view.physicalSize = const Size(2400, 1080);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    const a = {'id': 'a', 'rank': 'A', 'suit': 'spades'};
    const b = {'id': 'b', 'rank': '2', 'suit': 'hearts'};
    var leaving = const <Map>[];
    late StateSetter update;
    await tester.pumpWidget(MaterialApp(home: Scaffold(body: StatefulBuilder(builder: (context, setState) {
      update = setState;
      return MyanmarRummyTable(
        game: const {'id': 1, 'revision': 3, 'phase': 'turn_discard', 'players': [1, 2], 'myHand': [a, b]},
        members: const [], userId: 1, selectedId: null, onSelect: (_) {}, onDraw: (_) {}, onReorder: (_, _) {},
        leaving: leaving, outgoingFrom: const Alignment(-.4, .92),
      );
    }))));
    expect(find.byKey(const ValueKey('card-a')), findsOneWidget);
    update(() => leaving = const [a]);
    await tester.pump();
    expect(find.byKey(const ValueKey('card-a')), findsNothing);
    expect(find.byKey(const ValueKey('card-b')), findsOneWidget);
    expect(find.byKey(const ValueKey('card-flight')), findsOneWidget);
    await tester.pump(const Duration(milliseconds: 120));
    final flying = tester.widget<PlayingCardView>(
      find.descendant(of: find.byKey(const ValueKey('card-flight')), matching: find.byType(PlayingCardView)),
    );
    expect(flying.card?['id'], 'a');
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('discard-owner-1')), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('opening indicator cards are not shown as a bot discard', (tester) async {
    tester.view.physicalSize = const Size(2400, 1080);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    const upper = {'id': 'u', 'rank': '7', 'suit': 'spades'};
    const lower = {'id': 'l', 'rank': '9', 'suit': 'hearts'};
    await tester.pumpWidget(MaterialApp(home: Scaffold(body: MyanmarRummyTable(
      game: const {
        'players': [1, 2], 'turnUserId': 1, 'phase': 'turn_draw', 'revision': 0,
        'myHand': [], 'stockCount': 67, 'discardEvents': [],
        'seatDiscards': {'2': [upper, lower]},
        'indicators': {'upper': upper, 'lower': lower},
        'discardTop': upper,
      },
      members: const [{'id': 2, 'name': 'Bot'}], userId: 1, selectedId: null,
      onSelect: (_) {}, onDraw: (_) {}, onReorder: (_, _) {},
    ))));
    expect(find.byKey(const ValueKey('discard-owner-2')), findsNothing);
    expect(find.text('အထက်ဖဲ'), findsOneWidget);
    expect(find.text('အောက်ဖဲ'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('five-player table fits a small landscape screen', (tester) async {
    tester.view.physicalSize = const Size(640, 320);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final cards = List.generate(13, (i) => {'id': 'card$i', 'rank': '2', 'suit': 'spades'});
    await tester.pumpWidget(MaterialApp(home: Scaffold(body: MyanmarRummyTable(
      game: {'id': 1, 'revision': 0, 'phase': 'turn_draw', 'players': [1, 2, 3, 4, 5],
        'turnUserId': 1, 'myHand': cards, 'stockCount': 41,
        'handCounts': {'2': 13, '3': 13, '4': 13, '5': 13}},
      members: const [], userId: 1, selectedId: null, onSelect: (_) {}, onDraw: (_) {}, onReorder: (_, _) {},
    ))));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    expect(find.byKey(const ValueKey('card-card0')), findsOneWidget);
  });
}
