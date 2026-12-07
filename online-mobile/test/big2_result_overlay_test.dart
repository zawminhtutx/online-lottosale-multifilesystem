import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:online_lotto_mobile/screens/big2_result_overlay.dart';

// What a finished game of ဘစ်ဂျူး tells the player who played it: WIN or LOSE, what it came to, and
// the wallet counting to what it holds now while the chips move.

Widget _wrap(Widget child) => MaterialApp(home: Scaffold(body: Stack(children: [child])));

void main() {
  testWidgets('the winner is told WIN, what they won, and the wallet counts up to it', (tester) async {
    var closed = false;
    await tester.pumpWidget(_wrap(Big2ResultOverlay(
      won: true, delta: 1500, fee: 50, cardsLeft: 0,
      walletBefore: 20000, walletAfter: 21450,
      onClose: () => closed = true,
    )));
    await tester.pump();
    expect(find.text('WIN'), findsOneWidget);
    expect(find.text('+1,500 point'), findsOneWidget);
    expect(find.text('အကောက် 50 — ပွဲဝင်ကြေးမှ'), findsOneWidget);
    expect(find.text('ဖဲ အရင်ကုန်ပါသည်'), findsOneWidget);
    // It starts from what the wallet held, and ends on what it holds.
    expect(find.text('Wallet: 20,000 point'), findsOneWidget);
    await tester.pumpAndSettle();
    expect(find.text('Wallet: 21,450 point'), findsOneWidget);
    // 1,500 in, less the 50 cut.
    expect(find.text('ပေါင်းထည့် 1,450 point'), findsOneWidget);
    await tester.tap(find.text('ပိတ်မည်'));
    expect(closed, isTrue);
    expect(tester.takeException(), isNull);
  });

  testWidgets('the loser is told LOSE, what it cost, and what came out of the wallet', (tester) async {
    await tester.pumpWidget(_wrap(Big2ResultOverlay(
      won: false, delta: -1500, fee: 0, cardsLeft: 6,
      walletBefore: 20000, walletAfter: 18500,
      onClose: () {},
    )));
    await tester.pump();
    expect(find.text('LOSE'), findsOneWidget);
    expect(find.text('−1,500 point'), findsOneWidget);
    expect(find.text('ကဒ်ကျန် 6 ချပ်'), findsOneWidget);
    expect(find.textContaining('အကောက်'), findsNothing); // nothing is taken off a loss
    await tester.pumpAndSettle();
    expect(find.text('Wallet: 18,500 point'), findsOneWidget);
    expect(find.text('နုတ်ယူ 1,500 point'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('a game that moved nothing says so without chips', (tester) async {
    await tester.pumpWidget(_wrap(Big2ResultOverlay(
      won: false, delta: 0, fee: 0, cardsLeft: 2,
      walletBefore: 500, walletAfter: 500,
      onClose: () {},
    )));
    await tester.pumpAndSettle();
    expect(find.text('Wallet: 500 point'), findsOneWidget);
    expect(find.text('ပေါင်းထည့် 0 point'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
