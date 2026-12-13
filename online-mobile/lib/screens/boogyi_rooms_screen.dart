import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';

import '../services/api.dart';
import '../services/session.dart';
import 'boogyi_table_screen.dart';
import 'game_rooms_shell.dart';
import 'room_rules_gate.dart';

class BoogyiRoomsScreen extends StatefulWidget {
  const BoogyiRoomsScreen({super.key});

  @override
  State<BoogyiRoomsScreen> createState() => _BoogyiRoomsScreenState();
}

class _BoogyiRoomsScreenState extends State<BoogyiRoomsScreen> {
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
      final features = await Api.instance.get('/boogyi/features') as Map;
      final list = await Api.instance.get('/boogyi/rooms') as List;
      if (!mounted) return;
      setState(() {
        terms = features['terms'] as Map;
        rent = features['rent'] as Map? ?? const {};
        rooms = list;
        error = null;
        loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() { error = '$e'; loading = false; });
      if (!quiet) return;
    }
  }

  Future<void> _act(Future<dynamic> Function() action) async {
    if (busy) return;
    setState(() => busy = true);
    final session = context.read<Session>();
    try {
      await action();
      await session.refresh();
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
    } finally {
      if (mounted) setState(() => busy = false);
      await _load();
    }
  }

  Future<void> _create() async {
    final name = TextEditingController();
    final betMin = TextEditingController(text: '${terms['bet_min'] ?? 100}');
    final betMax = TextEditingController(text: '${terms['bet_max'] ?? 10000}');
    var seats = (terms['seats'] as num?)?.toInt() ?? 6;
    var rentHours = 1;
    final made = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(builder: (ctx, setLocal) => AlertDialog(
        title: const Text('ဘူကြီး စားပွဲ ဖွင့်မည်'),
        content: SingleChildScrollView(child: Column(mainAxisSize: MainAxisSize.min, children: [
          DropdownButtonFormField<int>(
            initialValue: rentHours,
            decoration: InputDecoration(labelText: 'အခန်းအချိန် (တစ်နာရီ ${rent['hour_price'] ?? 0} point)'),
            items: [for (var n = 1; n <= 24; n++) DropdownMenuItem(value: n, child: Text('$n နာရီ — ${n * ((rent['hour_price'] as num?)?.toInt() ?? 0)} point'))],
            onChanged: (v) => setLocal(() => rentHours = v ?? 1),
          ),
          TextField(controller: name, maxLength: 60, decoration: const InputDecoration(labelText: 'စားပွဲအမည်')),
          DropdownButtonFormField<int>(
            initialValue: seats,
            decoration: const InputDecoration(labelText: 'ထိုင်ခုံ'),
            items: [for (var n = 2; n <= 6; n += 1) DropdownMenuItem(value: n, child: Text('$n ဦး'))],
            onChanged: (value) { if (value != null) setLocal(() => seats = value); },
          ),
          TextField(
            controller: betMin,
            keyboardType: TextInputType.number,
            inputFormatters: [FilteringTextInputFormatter.digitsOnly],
            decoration: InputDecoration(labelText: 'လောင်းငွေ အနည်းဆုံး', helperText: 'admin max ${terms['bet_max'] ?? 0}'),
          ),
          TextField(
            controller: betMax,
            keyboardType: TextInputType.number,
            inputFormatters: [FilteringTextInputFormatter.digitsOnly],
            decoration: InputDecoration(labelText: 'လောင်းငွေ အများဆုံး', helperText: 'admin max ${terms['bet_max'] ?? 0}'),
          ),
        ])),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('မလုပ်တော့ပါ')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('ဖွင့်မည်')),
        ],
      )),
    );
    if (made != true || !mounted) return;
    await _act(() => Api.instance.post('/boogyi/rooms', {
      if (name.text.trim().isNotEmpty) 'name': name.text.trim(),
      'seats': seats,
      'bet_min': int.tryParse(betMin.text.trim()) ?? 100,
      'bet_max': int.tryParse(betMax.text.trim()) ?? 10000,
      'rent_hours': rentHours,
      'rent_price': (rent['hour_price'] as num?)?.toInt() ?? 0,
    }));
  }

  Future<void> _open(Map room) async {
    if (room['kind'] == 'public') {
      final accepted = await Navigator.of(context).push<bool>(MaterialPageRoute(
        builder: (_) => const RoomRulesGate(game: 'ဘူကြီး'),
      ));
      if (accepted != true || !mounted) return;
    }
    if (room['joined'] != true) {
      try {
        await Api.instance.post('/boogyi/rooms/${room['id']}/join', {});
      } catch (e) {
        if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
        await _load();
        return;
      }
    }
    if (!mounted) return;
    await Navigator.of(context).push(MaterialPageRoute(builder: (_) => BoogyiTableScreen(roomId: room['id'] as int)));
    if (mounted) {
      GameRoomsShell.lockPortrait();
      await _load();
    }
  }

  @override
  Widget build(BuildContext context) {
    final me = context.watch<Session>().user?['id'];
    final publicRooms = rooms.cast<Map>().where((r) => r['kind'] == 'public').toList();
    final privateRooms = rooms.cast<Map>().where((r) => r['kind'] != 'public').toList();
    return GameRoomsShell(
      title: 'ဘူကြီး',
      actions: [
        IconButton(onPressed: busy ? null : () => _load(), icon: const Icon(Icons.refresh), color: Colors.white),
      ],
      body: loading
          ? const Center(child: CircularProgressIndicator(color: Colors.white))
          : error != null
              ? Center(child: Padding(
                  padding: const EdgeInsets.all(24),
                  child: Text('ဘူကြီး ဖွင့်မရပါ: $error', textAlign: TextAlign.center, style: const TextStyle(color: Colors.white70)),
                ))
              : ListView(padding: const EdgeInsets.fromLTRB(12, 8, 12, 24), children: [
                  GameRoomActionTile(
                    image: GameRoomsShell.createIcon,
                    title: 'စားပွဲ ဖွင့်မည်',
                    subtitle: 'ကိုယ်ပိုင် ဘူကြီး စားပွဲ ဖန်တီးမည်',
                    color: const Color(0xffc9a227),
                    enabled: !busy,
                    onTap: _create,
                  ),
                  const GameRoomSectionTitle('အများသုံး အခန်းများ'),
                  if (publicRooms.isEmpty)
                    const GameRoomListCard(title: 'အများသုံး စားပွဲ မရှိသေးပါ', subtitle: 'Admin က ဖွင့်မှ ပေါ်မည်', image: GameRoomsShell.publicIcon),
                  for (final room in publicRooms) _roomCard(room, me),
                  const GameRoomSectionTitle('ဖန်တီးထားသော စားပွဲများ'),
                  if (privateRooms.isEmpty)
                    const GameRoomListCard(title: 'စားပွဲ မရှိသေးပါ', subtitle: 'အပေါ်က စားပွဲ ဖွင့်မည် ကို နှိပ်ပါ', image: GameRoomsShell.createIcon),
                  for (final room in privateRooms) _roomCard(room, me),
                ]),
    );
  }

  Widget _roomCard(Map room, Object? me) {
    final public = room['kind'] == 'public';
    return GameRoomListCard(
      image: public ? GameRoomsShell.publicIcon : GameRoomsShell.createIcon,
      title: '${room['name'] ?? 'စားပွဲ #${room['id']}'}'
          '${public ? ' · အများသုံး' : ''}',
      subtitle: [
        'လောင်း ${room['bet_min']}–${room['bet_max']}',
        'ကစားသမား ${asInt(room['people_count'])}/${room['seats']}',
        if (asInt(room['bot_count']) > 0) 'Bot ${asInt(room['bot_count'])}',
        if (room['playing'] == true) 'ကစားနေသည်',
        if (room['joined'] == true) 'သင် ထိုင်ထားသည်',
      ].join(' · '),
      trailing: Wrap(spacing: 4, children: [
        if (room['owner_id'] == me && !public && asInt(room['member_count']) <= 1)
          IconButton(
            tooltip: 'စားပွဲ ဖျက်မည်',
            icon: const Icon(Icons.delete_outline, color: Colors.white70),
            onPressed: busy ? null : () => _act(() => Api.instance.post('/boogyi/rooms/${room['id']}/close', {})),
          ),
        if (room['joined'] == true)
          IconButton(
            tooltip: 'ထွက်မည်',
            icon: const Icon(Icons.logout, color: Colors.white70),
            onPressed: busy ? null : () => _act(() => Api.instance.post('/boogyi/rooms/${room['id']}/leave', {})),
          ),
        const Icon(Icons.chevron_right, color: Colors.white70),
      ]),
      onTap: busy || asInt(room['seats_left']) == 0 && room['joined'] != true ? null : () => _open(room),
    );
  }
}
