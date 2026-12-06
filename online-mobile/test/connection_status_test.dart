// The line, as the player sees it. A dropped line used to look exactly like a frozen app: every
// screen keeps its last good view, so nothing on it moved and nothing said why. These lock what the
// badge over the screens says, and that a quick request never makes it flash.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:online_lotto_mobile/services/api.dart';
import 'package:online_lotto_mobile/widgets/connection_status.dart';

const offlineText = 'Internet မရှိပါ — ပြန်ချိတ်နေသည်…';
const waitingText = 'ဆာဗာကို ချိတ်နေသည်…';

Widget underTest() => const MaterialApp(
      home: Scaffold(body: ConnectionStatus(slowAfter: Duration(milliseconds: 100))),
    );

void main() {
  tearDown(() {
    Api.instance.inFlight.value = 0;
    Api.instance.offline.value = false;
  });

  testWidgets('a line that is answering says nothing at all', (tester) async {
    await tester.pumpWidget(underTest());
    expect(find.byType(CircularProgressIndicator), findsNothing);
    expect(find.text(offlineText), findsNothing);
  });

  testWidgets('a dropped line shows the circle and says so', (tester) async {
    await tester.pumpWidget(underTest());
    Api.instance.offline.value = true;
    await tester.pump();
    expect(find.text(offlineText), findsOneWidget);
    expect(find.byType(CircularProgressIndicator), findsOneWidget);

    // The first answer to arrive takes it away again.
    Api.instance.offline.value = false;
    await tester.pump();
    expect(find.text(offlineText), findsNothing);
  });

  testWidgets('a quick request never flashes the circle, a slow one shows it', (tester) async {
    await tester.pumpWidget(underTest());
    Api.instance.inFlight.value = 1;
    await tester.pump(const Duration(milliseconds: 40));
    expect(find.byType(CircularProgressIndicator), findsNothing, reason: 'answered inside slowAfter');

    Api.instance.inFlight.value = 0;
    await tester.pump(const Duration(milliseconds: 200));
    expect(find.byType(CircularProgressIndicator), findsNothing);

    Api.instance.inFlight.value = 1;
    await tester.pump(const Duration(milliseconds: 200));
    expect(find.text(waitingText), findsOneWidget);
    expect(find.byType(CircularProgressIndicator), findsOneWidget);

    Api.instance.inFlight.value = 0;
    await tester.pump();
    expect(find.text(waitingText), findsNothing);
  });
}
