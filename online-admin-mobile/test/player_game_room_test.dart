import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';
import 'package:online_lotto_admin/screens/player_game_room_screen.dart';
import 'package:online_lotto_admin/services/session.dart';

void main() {
  testWidgets('master and agent open the same five player tables', (tester) async {
    for (final role in ['master', 'agent']) {
      final session = Session()..user = {'id': 1, 'role': role, 'username': 'test'};
      await tester.pumpWidget(ChangeNotifierProvider<Session>.value(value: session,
        child: const MaterialApp(home: PlayerGameRoomScreen())));
      await tester.pump();
      expect(find.text('Game Room'), findsOneWidget);
      expect(find.text('ရှမ်းကိုးမီး'), findsOneWidget);
      expect(find.text('ဘူကြီး'), findsOneWidget);
      expect(find.text('ဘစ်ဂျူး'), findsOneWidget);
      expect(find.text('ရာရှင်'), findsOneWidget);
      expect(find.text('ပိုကာ'), findsOneWidget);
      await tester.pumpWidget(const SizedBox.shrink());
      session.dispose();
    }
  });
}
