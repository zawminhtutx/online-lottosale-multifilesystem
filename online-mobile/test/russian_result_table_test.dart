import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:online_lotto_mobile/screens/russian_result_table.dart';

void main() {
  testWidgets('closing the result and starting another game are separate actions', (tester) async {
    var closed = 0;
    var started = 0;
    Widget page(int seconds) => MaterialApp(home: Scaffold(body: RussianResultTable(
      result: const {'id': 1, 'seats': [], 'pairs': []}, seconds: seconds,
      onClose: () => closed++, onCloseAndStart: () => started++,
    )));
    await tester.pumpWidget(page(3));
    await tester.tap(find.text('ပိတ်'));
    expect(closed, 1);
    await tester.tap(find.text('ပွဲသစ်စရန် 3 စက္ကန့်'));
    expect(started, 0);
    await tester.pumpWidget(page(0));
    await tester.tap(find.text('ပိတ်ပြီး ပွဲသစ်စ'));
    expect(started, 1);
    expect(closed, 1);
  });
}
