import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:online_lotto_mobile/screens/card_shuffle_animation.dart';

// The shuffle the dealer works as a player comes to either table (screens/card_shuffle_animation.dart).
// It is played with sound: false here, so the test never reaches for an audio backend it has not got.
void main() {
  testWidgets('the dealer shuffles a deck of backs and says so', (tester) async {
    await tester.pumpWidget(MaterialApp(home: Scaffold(body: Stack(
      children: [CardShuffleAnimation(sound: false, onDone: () {})],
    ))));
    await tester.pump(const Duration(milliseconds: 600));
    expect(find.text('ဒိုင် ဖဲဝှေ့နေသည်'), findsOneWidget);
    // A deck of backs, each one the diamond of the other tables' hidden cards.
    expect(find.byIcon(Icons.diamond_outlined), findsNWidgets(16));
    // Cards are peeling off both sides of the stack rather than sitting square on it.
    final offsets = tester.widgetList<Transform>(find.byType(Transform))
        .map((card) => card.transform.getTranslation().x).toList();
    expect(offsets.any((x) => x < -1), isTrue);
    expect(offsets.any((x) => x > 1), isTrue);
  });

  testWidgets('it reports back once, when its run is over', (tester) async {
    var done = 0;
    await tester.pumpWidget(MaterialApp(home: Scaffold(body: Stack(
      children: [CardShuffleAnimation(sound: false, onDone: () => done += 1)],
    ))));
    await tester.pump(CardShuffleAnimation.duration - const Duration(milliseconds: 100));
    expect(done, 0);
    await tester.pump(const Duration(milliseconds: 200));
    expect(done, 1);
    await tester.pump(const Duration(seconds: 2));
    expect(done, 1);
  });
}
