import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:online_lotto_mobile/widgets/playing_card.dart';

void main() {
  testWidgets('rummy jokers use the reference artwork and distinguish their colours', (tester) async {
    await tester.pumpWidget(const MaterialApp(home: Scaffold(body: Row(children: [
      PlayingCardView(card: {'joker': true, 'color': 'red'}, height: 100, rummyJokerArtwork: true),
      PlayingCardView(card: {'joker': true, 'color': 'black'}, height: 100, rummyJokerArtwork: true),
    ]))));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('rummy-red-joker')), findsOneWidget);
    expect(find.byKey(const ValueKey('rummy-black-joker')), findsOneWidget);
    expect(find.byType(Image), findsNWidgets(2));
    expect(find.byType(ColorFiltered), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
