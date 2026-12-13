import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';

import '../services/api.dart';
import '../services/session.dart';
import 'game_rooms_shell.dart';
import 'russian_table_screen.dart';

// ရာရှင် (Russian / 13-card poker) tables. One list: the tables this player is sitting at and the
// tables they could walk into, since a table seats two to four and waiting for invitations would
// leave most of them never filled. Opening a table is how its owner sits down at it — the same
// arrangement as the ဘစ်ဂျူး lobby (big2_rooms_screen.dart).

class RussianRoomsScreen extends StatefulWidget {
  const RussianRoomsScreen({super.key});

  @override
  State<RussianRoomsScreen> createState() => _RussianRoomsScreenState();
}

class _RussianRoomsScreenState extends State<RussianRoomsScreen> {
  List<dynamic> rooms = [];
  Map terms = const {};
  Map rent = const {};
  bool loading = true, busy = false;
  String? error;
  Timer? _timer;

  @override
  void initState() {
    super.initState();
    _load();
    _timer = Timer.periodic(const Duration(seconds: 5), (_) {
      if (mounted && !busy && ModalRoute.of(context)?.isCurrent == true) _load(quiet: true);
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  Future<void> _load({bool quiet = false}) async {
    try {
      final features = await Api.instance.get('/russian/features') as Map;
      final list = await Api.instance.get('/russian/rooms') as List;
      if (!mounted) return;
      setState(() { terms = features['terms'] as Map; rent = features['rent'] as Map? ?? const {}; rooms = list; error = null; loading = false; });
    } catch (e) {
      if (!mounted) return;
      setState(() { error = '$e'; loading = false; });
    }
  }

  Future<void> _act(Future<dynamic> Function() action) async {
    if (busy) return;
    setState(() => busy = true);
    try {
      await action();
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
    } finally {
      if (mounted) setState(() => busy = false);
      await _load();
    }
  }

  // Opening a table: how a game at it is compared and WHAT IT IS
  // PLAYED FOR. The last of those is the player's own to set, and everybody who sits down at their
  // table settles by it — the admin's figures belong to the house's own tables and have nothing to
  // say here beyond the ceilings (GET /russian/features).
  Future<void> _create() async {
    final name = TextEditingController();
    var seats = (terms['seats'] as num?)?.toInt() ?? 4;
    var rentHours = 1;
    final rate = {
      for (final tier in ['top', 'middle', 'bottom'])
        tier: TextEditingController(text: '${asInt(terms['${tier}_rate'])}'),
    };
    final times = {
      for (final kind in ['top_trips', 'quads', 'straight_flush'])
        kind: TextEditingController(text: '${asInt(terms['${kind}_times'])}'),
    };
    final rateMax = asInt(terms['rate_max']);
    final timesMax = asInt(terms['times_max']);
    int figure(TextEditingController controller) => int.tryParse(controller.text.trim()) ?? 0;
    // The worst this table could ask of one seat, which is what a player must show to be dealt in.
    // Worked out here only so the figure is on the screen before the table is opened; the server
    // works it out again and is the one that decides (services/russian-scoring.js).
    int hold() {
      final five = [1, figure(times['quads']!), figure(times['straight_flush']!)].reduce((a, b) => a > b ? a : b);
      final perOpponent = figure(rate['top']!) * (figure(times['top_trips']!) < 1 ? 1 : figure(times['top_trips']!))
          + figure(rate['middle']!) * five + figure(rate['bottom']!) * five;
      return perOpponent * (seats - 1);
    }
    final made = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(builder: (ctx, setLocal) => AlertDialog(
        title: const Text('ရာရှင် စားပွဲ ဖွင့်မည်'),
        content: SingleChildScrollView(child: Column(mainAxisSize: MainAxisSize.min, children: [
          DropdownButtonFormField<int>(initialValue: rentHours, decoration: InputDecoration(labelText: 'အခန်းအချိန် (တစ်နာရီ ${rent['hour_price'] ?? 0} point)'),
            items: [for (var n = 1; n <= 24; n++) DropdownMenuItem(value: n, child: Text('$n နာရီ — ${n * ((rent['hour_price'] as num?)?.toInt() ?? 0)} point'))],
            onChanged: (v) => setLocal(() => rentHours = v ?? 1)),
          TextField(controller: name, maxLength: 60,
            decoration: const InputDecoration(labelText: 'စားပွဲအမည်', hintText: 'ဥပမာ သူငယ်ချင်းများ')),
          DropdownButtonFormField<int>(
            initialValue: seats,
            decoration: const InputDecoration(labelText: 'ထိုင်ခုံ'),
            items: [for (var n = 2; n <= 4; n += 1) DropdownMenuItem(value: n, child: Text('$n ဦး'))],
            onChanged: (value) { if (value != null) setLocal(() => seats = value); },
          ),
          const ListTile(
            dense: true,
            contentPadding: EdgeInsets.zero,
            leading: Icon(Icons.timer_outlined),
            title: Text('ဖဲစီချိန်'),
            trailing: Text('၁ မိနစ်'),
          ),
          const Padding(padding: EdgeInsets.only(top: 12, bottom: 2),
            child: Align(alignment: Alignment.centerLeft,
              child: Text('ငွေရှင်းစံနှုန်း', style: TextStyle(fontWeight: FontWeight.bold)))),
          const Align(alignment: Alignment.centerLeft,
            child: Text('ဖဲတန်း တစ်တန်းစီ နိုင်ရင် ရမည့် ပွိုင့်။ ဤစားပွဲဝင်သူ အားလုံး ဤနှုန်းအတိုင်း ရှင်းမည်။',
              style: TextStyle(fontSize: 12, color: Colors.black54))),
          for (final tier in const [
            ('top', 'အပေါ် ၃ ချပ်'), ('middle', 'အလယ် ၅ ချပ်'), ('bottom', 'အောက် ၅ ချပ်'),
          ])
            TextField(
              controller: rate[tier.$1],
              keyboardType: TextInputType.number,
              inputFormatters: [FilteringTextInputFormatter.digitsOnly],
              onChanged: (_) => setLocal(() {}),
              decoration: InputDecoration(labelText: '${tier.$2} (point)',
                helperText: 'အများဆုံး $rateMax'),
            ),
          const Padding(padding: EdgeInsets.only(top: 12, bottom: 2),
            child: Align(alignment: Alignment.centerLeft,
              child: Text('အဆ', style: TextStyle(fontWeight: FontWeight.bold)))),
          const Align(alignment: Alignment.centerLeft,
            child: Text('နိုင်သူ၏ ဖဲ ဤပုံစံ ဖြစ်ပါက အဆ တိုးပြီး ရမည်။ ရှုံးသူ၏ ဖဲ ကောင်းနေလည်း မတိုးပါ။',
              style: TextStyle(fontSize: 12, color: Colors.black54))),
          for (final kind in const [
            ('top_trips', 'ထိပ်သုံး (အပေါ် သုံးချပ်)'),
            ('quads', 'လေးချပ် (အလယ်/အောက်)'),
            ('straight_flush', 'စထရိတ်ဖလပ် (အလယ်/အောက်)'),
          ])
            TextField(
              controller: times[kind.$1],
              keyboardType: TextInputType.number,
              inputFormatters: [FilteringTextInputFormatter.digitsOnly],
              onChanged: (_) => setLocal(() {}),
              decoration: InputDecoration(labelText: '${kind.$2} အဆ',
                helperText: 'အများဆုံး $timesMax ဆ — မတိုးလိုပါက ၁'),
            ),
          Padding(padding: const EdgeInsets.only(top: 10), child: Container(
            padding: const EdgeInsets.all(8),
            decoration: BoxDecoration(
              color: const Color(0x22F59E0B), borderRadius: BorderRadius.circular(8)),
            child: Text('ဤစားပွဲဝင်ရန် ပွိုင့် ${hold()} လိုမည် — '
                'အဆိုးဆုံး ရှုံးနိုင်ခြေကို အရင် ထိန်းထားမည်။',
              style: const TextStyle(fontSize: 12, fontWeight: FontWeight.bold)),
          )),
        ])),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('မလုပ်တော့ပါ')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('ဖွင့်မည်')),
        ],
      )),
    );
    if (made != true || !mounted) return;
    Map? created;
    await _act(() async {
      created = await Api.instance.post('/russian/rooms', {
        if (name.text.trim().isNotEmpty) 'name': name.text.trim(),
        'seats': seats,
        'arrange_seconds': 60,
        'rent_hours': rentHours,
        'rent_price': (rent['hour_price'] as num?)?.toInt() ?? 0,
        for (final tier in ['top', 'middle', 'bottom']) '${tier}_rate': figure(rate[tier]!),
        for (final kind in ['top_trips', 'quads', 'straight_flush'])
          '${kind}_times': figure(times[kind]!) < 1 ? 1 : figure(times[kind]!),
      }) as Map;
    });
    if (mounted && created != null) {
      await GameRoomsShell.showCreatedRoomId(context, roomId: created!['id'], name: name.text.trim());
    }
  }

  Future<void> _joinById() async {
    final id = await GameRoomsShell.promptJoinByRoomId(context);
    if (id == null || !mounted) return;
    await _open({'id': id, 'kind': 'private', 'joined': false});
  }

  Future<void> _open(Map room) async {
    if (room['joined'] != true) {
      try {
        await Api.instance.post('/russian/rooms/${room['id']}/join', {});
      } catch (e) {
        if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
        await _load();
        return;
      }
    }
    if (!mounted) return;
    await Navigator.of(context).push(MaterialPageRoute(builder: (_) => RussianTableScreen(roomId: asInt(room['id']))));
    if (mounted) {
      GameRoomsShell.lockLandscape();
      await _load();
    }
  }

  @override
  Widget build(BuildContext context) {
    final me = context.watch<Session>().user?['id'];
    final publicRooms = rooms.cast<Map>().where((r) => r['kind'] == 'public').toList();
    final privateRooms = rooms.cast<Map>().where((r) => r['kind'] != 'public').toList();
    return GameRoomsShell(
      title: 'ရာရှင် (၁၃ ချပ်)',
      actions: [
        IconButton(onPressed: busy ? null : () => _load(), icon: const Icon(Icons.refresh), color: Colors.white),
      ],
      body: loading
          ? const Center(child: CircularProgressIndicator(color: Colors.white))
          : error != null
              ? Center(child: Padding(padding: const EdgeInsets.all(24),
                  child: Text('ရာရှင် ဖွင့်မရပါ: $error', textAlign: TextAlign.center, style: const TextStyle(color: Colors.white70))))
              : GameRoomLobbyScroll(
                  actions: [
                    GameRoomGridAction(
                      image: GameRoomsShell.createIcon,
                      title: 'စားပွဲ ဖွင့်မည်',
                      subtitle: 'ကိုယ်ပိုင် စားပွဲ + Room ID',
                      color: const Color(0xffc9a227),
                      enabled: !busy,
                      onTap: _create,
                    ),
                    GameRoomGridAction(
                      icon: Icons.pin_outlined,
                      title: 'Room ID ဝင်မည်',
                      subtitle: 'ဖိတ်စာ မလိုဘဲ ID ဖြင့်',
                      color: const Color(0xffad5b16),
                      enabled: !busy,
                      onTap: _joinById,
                    ),
                  ],
                  sections: [
                    ('အများသုံး အခန်းများ', [for (final room in publicRooms) _roomTile(room, me)]),
                    ('ကစားသမား စားပွဲများ', [for (final room in privateRooms) _roomTile(room, me)]),
                  ],
                ),
    );
  }

  Widget _roomTile(Map room, Object? me) {
    final public = room['kind'] == 'public';
    final canOpen = !(busy || asInt(room['seats_left']) == 0 && room['joined'] != true);
    return GameRoomGridTile(
      publicRoom: public,
      title: GameRoomsShell.roomTitle(room),
      subtitle: [
        if (public) 'အများသုံး',
        'နှုန်း ${asInt(room['top_rate'])}/${asInt(room['middle_rate'])}/${asInt(room['bottom_rate'])}',
        if (asInt(room['hold']) > 0) 'ဝင်ရန် ${asInt(room['hold'])}',
        '${asInt(room['people_count'])}/${room['seats']} ဦး',
        if (room['playing'] == true) 'ကစားနေ',
        if (room['joined'] == true) 'ထိုင်ထား',
      ].join(' · '),
      enabled: canOpen,
      trailing: room['owner_id'] == me && !public
          ? IconButton(
              visualDensity: VisualDensity.compact,
              padding: EdgeInsets.zero,
              constraints: const BoxConstraints(),
              tooltip: 'Room ID',
              icon: const Icon(Icons.copy, color: Colors.white70, size: 16),
              onPressed: () {
                Clipboard.setData(ClipboardData(text: '${room['id']}'));
                ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Room ID ကူးပြီးပါပြီ')));
              },
            )
          : null,
      onTap: canOpen ? () => _open(room) : null,
    );
  }
}
