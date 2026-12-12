import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:online_lotto_admin/widgets/closed_game_rooms.dart';

void main() {
  testWidgets('closed room removal asks for confirmation and refreshes the list', (tester) async {
    final rows = <Map>[{'id': 42, 'name': 'Room 42', 'kind': 'private', 'created_at': '2026-01-01 00:00:00'}];
    int? deleted;
    await tester.pumpWidget(MaterialApp(home: Scaffold(body: SingleChildScrollView(child: ClosedGameRooms(
      game: 'shan', revision: 0,
      loadRooms: () async => List.of(rows),
      deleteRoom: (id) async { deleted = id; rows.clear(); },
    )))));
    await tester.pumpAndSettle();
    expect(find.textContaining('Room 42'), findsOneWidget);
    await tester.tap(find.byTooltip('စာရင်းမှ ဖျက်မည်'));
    await tester.pumpAndSettle();
    expect(find.textContaining('ငွေစာရင်းနှင့် ပွဲမှတ်တမ်း'), findsOneWidget);
    expect(deleted, isNull);
    await tester.tap(find.text('ဖျက်မည်').last);
    await tester.pumpAndSettle();
    expect(deleted, 42);
    expect(find.text('ပိတ်ပြီး room မရှိပါ'), findsOneWidget);
  });
}
