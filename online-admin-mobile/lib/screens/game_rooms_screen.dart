import 'package:flutter/material.dart';

import '../services/api.dart';
import '../services/format.dart';
import '../widgets/common.dart';
import '../widgets/closed_game_rooms.dart';

// The house's own rooms. Anybody walks into one, with no invitation and no rent: that is what makes
// them the house's rather than a player's, whose room is private and invitation-only and is never
// arranged from here (docs/shan-rules.md, "Two kinds of room").
//
//   ရိုးရိုး  the admin's bankroll figure, exactly, for every banker who takes the chair — the house
//          bot included, so one room means one size of game and one minimum bet (a tenth of it).
//   VIP    whoever sits down names their own, as at a player's table.
//
// The same page as the dashboard's Game Room → ကစားခန်းများ: the list first, one button above it to
// open a room, and ပြင် / ဖျက် on each row. Admin only — the server refuses every other role.

String roomTypeLabel(Object? type) => type == 'normal' ? 'ရိုးရိုး' : 'VIP';

// Who banks the room, the admin's choice when they open it: the chair going round the players, or
// the house bot banking every game here (db/migrations/041).
String bankerModeLabel(Object? mode) => mode == 'bot_only' ? 'Bot တစ်ဦးတည်း ဒိုင်' : 'အလှည့်ကျ ဒိုင်';

// What the room's own turn says, if it has one: bot or player, how far through its five hands, and
// what it has left to pay winners with. The rotation turns on that last figure reaching nought.
String bankerLine(Map room) {
  final isBot = room['banker_is_bot'];
  if (isBot == null) return 'ဒိုင် မရှိသေး';
  final who = isBot == true || isBot == 1 ? 'Bot ဒိုင်' : 'လူဒိုင်';
  return '$who · လက် ${asInt(room['hands_played'])}/၅ · မတည်ကျန် ${asInt(room['remaining_bankroll'])} point';
}

class GameRoomsScreen extends StatefulWidget {
  const GameRoomsScreen({super.key});
  @override
  State<GameRoomsScreen> createState() => _GameRoomsScreenState();
}

class _GameRoomsScreenState extends State<GameRoomsScreen> {
  final _loader = GlobalKey<LoaderState<List<dynamic>>>();
  bool saving = false;
  int revision = 0;

  Future<List<dynamic>> _load() async => await Api.instance.get('/shan/rooms-admin') as List;

  void _say(String message) {
    if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(message)));
  }

  Future<void> _run(Future<void> Function() action, String done) async {
    if (saving) return;
    setState(() => saving = true);
    try {
      await action();
      if (mounted) setState(() => revision++);
      await _loader.currentState?.reload();
      _say(done);
    } catch (e) {
      _say('$e');
    } finally {
      if (mounted) setState(() => saving = false);
    }
  }

  // The one form behind both buttons: opening a room and changing one ask for the same things.
  // A VIP room has no figure to ask for, so that field goes away with the type.
  Future<Map<String, Object?>?> _ask(Map? room) async {
    final name = TextEditingController(text: '${room?['name'] ?? ''}');
    final bankroll = TextEditingController(text: '${asInt(room?['banker_bankroll']) < 50 ? 5000 : asInt(room?['banker_bankroll'])}');
    var type = '${room?['room_type'] ?? 'normal'}';
    var bankerMode = '${room?['banker_mode'] ?? 'rotation'}';
    return showDialog<Map<String, Object?>>(
      context: context,
      builder: (ctx) => StatefulBuilder(builder: (ctx, setLocal) => AlertDialog(
        title: Text(room == null ? 'ကစားခန်း အသစ်' : 'ကစားခန်း #${room['id']} ပြင်မည်'),
        content: SingleChildScrollView(child: Column(mainAxisSize: MainAxisSize.min, children: [
          TextField(controller: name, maxLength: 60,
            decoration: const InputDecoration(labelText: 'ခန်းအမည်', hintText: 'ဥပမာ: ရိုးရိုး ၁')),
          DropdownButtonFormField<String>(
            initialValue: type,
            decoration: const InputDecoration(labelText: 'အမျိုးအစား'),
            items: const [
              DropdownMenuItem(value: 'normal', child: Text('ရိုးရိုး — ဒိုင်တည်ငွေ သတ်မှတ်')),
              DropdownMenuItem(value: 'vip', child: Text('VIP — ဒိုင်တည်ငွေ သတ်မှတ်')),
            ],
            onChanged: (value) { if (value != null) { setLocal(() => type = value); } },
          ),
          DropdownButtonFormField<String>(
            initialValue: bankerMode,
            decoration: const InputDecoration(labelText: 'ဒိုင်စနစ်'),
            items: const [
              DropdownMenuItem(value: 'rotation', child: Text('အလှည့်ကျ ဒိုင် — ကစားသမားများ အလှည့်ကျ')),
              DropdownMenuItem(value: 'bot_only', child: Text('Bot တစ်ဦးတည်း ဒိုင် — bot သာ ဒိုင်လုပ်မည်')),
            ],
            onChanged: (value) { if (value != null) { setLocal(() => bankerMode = value); } },
          ),
          const Padding(padding: EdgeInsets.only(top: 8), child: Text(
            'အလှည့်ကျ — ကစားသမား ၃ ဦးအောက်တွင်သာ bot ဒိုင်ဝင်မည်။ Bot တစ်ဦးတည်း — ကစားသမား ၃ ဦးထက် ပိုနေလျှင်လည်း bot သာ ဒိုင်လုပ်မည်။',
            style: TextStyle(fontSize: 12))),
          ...[
            TextField(controller: bankroll, keyboardType: TextInputType.number,
              decoration: const InputDecoration(labelText: 'ဒိုင်တည်ငွေ (point)')),
            const Padding(padding: EdgeInsets.only(top: 8), child: Text(
              'ဒိုင်လုပ်သူတိုင်း — bot အပါအဝင် — ဤတည်ငွေအတိအကျ ထည့်ရမည်။ အနည်းဆုံးလောင်းကြေးသည် ဤတည်ငွေ၏ ၁၀% ဖြစ်သည်။',
              style: TextStyle(fontSize: 12))),
          ],
        ])),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('မလုပ်တော့ပါ')),
          FilledButton(
            onPressed: () {
              final figure = int.tryParse(bankroll.text.trim());
              if (figure == null || figure < 50) return;
              Navigator.pop(ctx, <String, Object?>{
                'room_type': type,
                'banker_mode': bankerMode,
                'banker_bankroll': figure,
                // Opening a room with no name leaves it unnamed; editing one can clear the name.
                if (room != null || name.text.trim().isNotEmpty) 'name': name.text.trim(),
              });
            },
            child: Text(room == null ? 'ဖွင့်မည်' : 'သိမ်းမည်'),
          ),
        ],
      )),
    );
  }

  Future<void> _editPrivateRent() async {
    const games = [
      ('russian', 'ရာရှင်'),
      ('rummy', 'ပိုကာ'),
      ('big2', 'ဘစ်ဂျူး'),
      ('boogyi', 'ဘူကြီး'),
    ];
    try {
      final current = await Future.wait([
        for (final g in games) Api.instance.get('/private-room-rent/${g.$1}/terms'),
      ]);
      if (!mounted) return;
      final controllers = {
        for (var i = 0; i < games.length; i++)
          games[i].$1: TextEditingController(
            text: '${asInt((current[i] as Map)['hour_price'])}',
          ),
      };
      final save = await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: const Text('Private room အခန်းခ'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Align(
                  alignment: Alignment.centerLeft,
                  child: Text('တစ်နာရီ ဖွင့်ခ (point) — ရှမ်း မပါ',
                    style: TextStyle(fontSize: 12, color: Colors.black54)),
                ),
                for (final g in games)
                  TextField(
                    controller: controllers[g.$1],
                    keyboardType: TextInputType.number,
                    decoration: InputDecoration(labelText: g.$2, suffixText: 'point/နာရီ'),
                  ),
              ],
            ),
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('မလုပ်တော့ပါ')),
            FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('သိမ်းမည်')),
          ],
        ),
      );
      if (save == true) {
        await _run(() async {
          for (final g in games) {
            final price = int.tryParse(controllers[g.$1]!.text.trim()) ?? 0;
            await Api.instance.put('/private-room-rent/${g.$1}/terms', {'hour_price': price});
          }
        }, 'အခန်းခ သိမ်းပြီးပါပြီ');
      }
      for (final c in controllers.values) {
        c.dispose();
      }
    } catch (e) {
      _say('အခန်းခ ဖတ်မရပါ: $e');
    }
  }

  Future<void> _open() async {
    final payload = await _ask(null);
    if (payload == null) return;
    await _run(() => Api.instance.post('/shan/public-rooms', payload), 'အများသုံး ကစားခန်း ဖွင့်ပြီးပါပြီ');
  }

  // Retyping, repricing or renaming: refused by the server while a turn is being played, because
  // the players sat down on the figures they were shown. Its message is shown as it came.
  Future<void> _edit(Map room) async {
    final payload = await _ask(room);
    if (payload == null) return;
    await _run(() => Api.instance.patch('/shan/public-rooms/${room['id']}', payload), 'ကစားခန်း သိမ်းပြီးပါပြီ');
  }

  // Shutting a room takes it out of the lobby for good. It waits for a hand in play, so no stake is
  // lost, and a bot's turn is closed so the house gets its bankroll back.
  Future<void> _delete(Map room) async {
    final name = '#${room['id']} ${room['name'] ?? ''}'.trim();
    if (!await confirm(context, 'ကစားခန်း ပိတ်မည်',
      message: '$name ကို ပိတ်မလား? လက်ရှိပွဲရှိလျှင် ငွေရှင်းပြီးမှ ပိတ်နိုင်ပါမည်။',
      ok: 'ပိတ်မည်', danger: true)) {
      return;
    }
    await _run(() => Api.instance.post('/shan/rooms-admin/${room['id']}/close', {}), 'ကစားခန်း ပိတ်ပြီးပါပြီ');
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('ရှမ်းကိုးမီး ကစားခန်းများ'), actions: [
      IconButton(
        onPressed: saving ? null : _editPrivateRent,
        icon: const Icon(Icons.payments_outlined),
        tooltip: 'Private room အခန်းခ',
      ),
      IconButton(onPressed: saving ? null : _open, icon: const Icon(Icons.add), tooltip: 'ခန်းအသစ်'),
    ]),
    body: Loader<List<dynamic>>(
      key: _loader,
      load: _load,
      builder: (context, rooms, reload) => ListView(padding: const EdgeInsets.all(12), children: [
            const Padding(padding: EdgeInsets.only(bottom: 10), child: Text(
              'အများသုံးနှင့် player ဖွင့်ထားသော room များကို ကြည့်ရှု၍ ပိတ်နိုင်သည်။ '
              'ရာရှင် / ပိုကာ / ဘစ်ဂျူး / ဘူကြီး private room အခန်းခကို အပေါ်ဘား ငွေခလုတ်မှ ပြင်နိုင်သည်။',
              style: TextStyle(fontSize: 12.5))),
            OutlinedButton.icon(
              onPressed: saving ? null : _editPrivateRent,
              icon: const Icon(Icons.payments_outlined, size: 18),
              label: const Text('Private room အခန်းခ သတ်မှတ်မည်'),
            ),
            const SizedBox(height: 10),
            if (rooms.isEmpty) const Text('ဖွင့်ထားသော room မရှိပါ'),
            for (final room in rooms.cast<Map>())
              SectionCard(children: [
                Row(children: [
                  Expanded(child: Text('#${room['id']} ${room['name'] ?? ''}'.trim(),
                    style: const TextStyle(fontWeight: FontWeight.w800))),
                  StatusChip(asInt(room['is_public']) == 1 ? roomTypeLabel(room['room_type']) : 'Player room',
                    room['room_type'] == 'normal' ? const Color(0xFF2563EB) : const Color(0xFF7C3AED)),
                ]),
                const SizedBox(height: 4),
                if (asInt(room['is_public']) == 1) Text('ဒိုင်တည်ငွေ ${asInt(room['banker_bankroll'])} point'),
                Text('${bankerModeLabel(room['banker_mode'])} · ကစားသမား ${asInt(room['member_count'])}/6 · ${bankerLine(room)}',
                  style: TextStyle(color: Colors.grey[700], fontSize: 12.5)),
                Text('ဖွင့်သည့်အချိန် ${dateTime(room['created_at'])}',
                  style: TextStyle(color: Colors.grey[600], fontSize: 12)),
                const SizedBox(height: 6),
                Row(children: [
                  if (room['kind'] == 'public') ...[OutlinedButton.icon(onPressed: saving ? null : () => _edit(room),
                    icon: const Icon(Icons.edit_outlined, size: 18), label: const Text('ပြင်မည်')), const SizedBox(width: 8)],
                  TextButton.icon(
                    style: TextButton.styleFrom(foregroundColor: Colors.red),
                    onPressed: saving ? null : () => _delete(room),
                    icon: const Icon(Icons.close, size: 18), label: const Text('ပိတ်မည်')),
                ]),
              ]),
            ClosedGameRooms(game: 'shan', revision: revision),
          ]),
    ),
  );
}
