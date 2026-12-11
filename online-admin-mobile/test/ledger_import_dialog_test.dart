import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:online_lotto_admin/screens/ledger_import_dialog.dart';
import 'package:online_lotto_admin/services/ledger_import.dart';

void main() {
  testWidgets('2D ledger imports pasted positive amounts', (tester) async {
    List<LedgerImportRow>? imported;
    await tester.pumpWidget(MaterialApp(home: Builder(builder: (context) => Scaffold(
      body: TextButton(onPressed: () async {
        imported = await showDialog<List<LedgerImportRow>>(context: context,
          builder: (_) => const LedgerImportDialog(digits: 2));
      }, child: const Text('Open'))))));
    await tester.tap(find.text('Open'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const ValueKey('ledger-text')), "Lucky's\n11-12-2026 AM\n00-100|01-0\n02-100|03-100\nTotal-300(3%)");
    await tester.tap(find.text('Import'));
    await tester.pumpAndSettle();
    expect(imported!.map((r) => '${r.number}:${r.units}'), ['00:100', '02:100', '03:100']);
  });
  testWidgets('pasted split ledger returns positive entries without saving', (tester) async {
    List<LedgerImportRow>? imported;
    await tester.pumpWidget(MaterialApp(home: Builder(builder: (context) => Scaffold(
      body: TextButton(onPressed: () async {
        imported = await showDialog<List<LedgerImportRow>>(context: context,
          builder: (_) => const LedgerImportDialog(digits: 3));
      }, child: const Text('Open'))))));
    await tester.tap(find.text('Open'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const ValueKey('ledger-text')), '000-1|001-0\nPage-1\n[12/11/2026 11:45 AM] A: 002-5|003-0');
    await tester.tap(find.text('Import'));
    await tester.pumpAndSettle();
    expect(imported!.map((r) => '${r.number}:${r.units}'), ['000:1', '002:5']);
  });
  testWidgets('unit conversion multiplies or divides and rejects fractional units', (tester) async {
    List<LedgerImportRow>? imported;
    await tester.pumpWidget(MaterialApp(home: Builder(builder: (context) => Scaffold(
      body: TextButton(onPressed: () async {
        imported = await showDialog<List<LedgerImportRow>>(context: context,
          builder: (_) => const LedgerImportDialog(digits: 2));
      }, child: const Text('Open'))))));
    await tester.tap(find.text('Open')); await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const ValueKey('ledger-text')), '00-100');
    await tester.tap(find.byKey(const ValueKey('unit-change'))); await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('unit-direction'))); await tester.pumpAndSettle();
    await tester.tap(find.text('Import')); await tester.pumpAndSettle();
    expect(imported!.single.units, 4);
    await tester.tap(find.text('Open')); await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const ValueKey('ledger-text')), '00-3');
    await tester.tap(find.byKey(const ValueKey('unit-change'))); await tester.pumpAndSettle();
    await tester.tap(find.text('Import')); await tester.pumpAndSettle();
    expect(imported!.single.units, 75);
    await tester.tap(find.text('Open')); await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const ValueKey('ledger-text')), '00-26');
    await tester.tap(find.byKey(const ValueKey('unit-change'))); await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('unit-direction'))); await tester.pumpAndSettle();
    await tester.tap(find.text('Import')); await tester.pumpAndSettle();
    expect(find.textContaining('ကိန်းပြည့်မရပါ'), findsOneWidget);
  });
  testWidgets('unchecking preserves the conversion value and focuses it', (tester) async {
    await tester.pumpWidget(MaterialApp(home: Builder(builder: (context) => Scaffold(
      body: TextButton(onPressed: () => showDialog<void>(context: context,
        builder: (_) => const LedgerImportDialog(digits: 2)), child: const Text('Open'))))));
    await tester.tap(find.text('Open')); await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const ValueKey('unit-to-change')), '42');
    await tester.tap(find.byKey(const ValueKey('unit-change'))); await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('unit-change'))); await tester.pumpAndSettle();
    final field = tester.widget<TextField>(find.byKey(const ValueKey('unit-to-change')));
    expect(field.controller!.text, '42');
    expect(field.focusNode!.hasFocus, isTrue);
  });
}
