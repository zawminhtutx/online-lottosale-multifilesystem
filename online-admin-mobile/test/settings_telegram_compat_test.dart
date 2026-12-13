import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:online_lotto_admin/screens/settings_screen.dart';
import 'package:online_lotto_admin/services/api.dart';

void main() {
  testWidgets('a server without Telegram endpoint still opens the other settings', (tester) async {
    await tester.pumpWidget(MaterialApp(home: SettingsScreen(getForTest: (path) async {
      if (path == '/master-settings') return {'email_auto_send': true};
      throw ApiException('Not Found', 404);
    })));
    await tester.pumpAndSettle();
    expect(find.text('Printer Settings'), findsOneWidget);
    await tester.scrollUntilVisible(find.textContaining('Telegram bot setting အတွက် server'), 300,
      scrollable: find.byType(Scrollable).first);
    expect(find.textContaining('Telegram bot setting အတွက် server'), findsOneWidget);
    final telegram = tester.widget<SwitchListTile>(find.widgetWithText(SwitchListTile, 'Telegram Auto-Send'));
    expect(telegram.onChanged, isNull);
    final email = tester.widget<SwitchListTile>(find.widgetWithText(SwitchListTile, 'Email Auto-Send'));
    expect(email.value, isTrue);
    expect(email.onChanged, isNotNull);
  });

  testWidgets('a supported server displays the configured Telegram group', (tester) async {
    await tester.pumpWidget(MaterialApp(home: SettingsScreen(getForTest: (path) async =>
      path == '/master-settings' ? <String, dynamic>{} : {'configured': true, 'group_id': '-100123'})));
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(find.text('Bot ဖြုတ်မည်'), 300, scrollable: find.byType(Scrollable).first);
    expect(find.text('Bot ဖြုတ်မည်'), findsOneWidget);
    expect(find.text('-100123'), findsOneWidget);
  });
}
