import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:online_lotto_mobile/widgets/game_message.dart';

void main() {
  testWidgets('table message floats, replaces the previous message and disappears', (tester) async {
    await tester.pumpWidget(MaterialApp(home: Scaffold(body: Builder(builder: (context) => Column(children: [
      TextButton(onPressed: () => GameMessages.of(context).showSnackBar(const SnackBar(content: Text('first'))), child: const Text('one')),
      TextButton(onPressed: () => GameMessages.of(context).showSnackBar(const SnackBar(content: Text('second'))), child: const Text('two')),
    ])))));
    await tester.tap(find.text('one'));
    await tester.pump();
    expect(find.text('first'), findsOneWidget);
    expect(find.byType(SnackBar), findsNothing);
    await tester.tap(find.text('two'));
    await tester.pump();
    expect(find.text('first'), findsNothing);
    expect(find.text('second'), findsOneWidget);
    await tester.pump(const Duration(seconds: 5));
    expect(find.text('second'), findsNothing);
  });
}
