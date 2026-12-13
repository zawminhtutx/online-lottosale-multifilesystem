import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';

import '../services/api.dart';
import '../services/session.dart';
import 'big2_table_screen.dart';
import 'game_rooms_shell.dart';
import 'room_rules_gate.dart';

class Big2RoomsScreen extends StatefulWidget {
  const Big2RoomsScreen({super.key});

  @override
  State<Big2RoomsScreen> createState() => _Big2RoomsScreenState();
}

class _Big2RoomsScreenState extends State<Big2RoomsScreen> {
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
      final features = await Api.instance.get('/big2/features') as Map;
      final list = await Api.instance.get('/big2/rooms') as List;
      if (!mounted) return;
      setState(() { terms = features['terms'] as Map; rent = features['rent'] as Map? ?? const {}; rooms = list; error = null; loading = false; });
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
    final perCard = TextEditingController(text: '${terms['per_card'] ?? 100}');
    final baseStake = TextEditingController(text: '${terms['base_stake'] ?? 0}');
    var seats = 4;
    var rentHours = 1;
    var settleAll = terms['settle_all'] == true;
    final made = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(builder: (ctx, setLocal) => AlertDialog(
        title: const Text('ဘစ်ဂျူး စားပွဲ ဖွင့်မည်'),
        content: SingleChildScrollView(child: Column(mainAxisSize: MainAxisSize.min, children: [
          DropdownButtonFormField<int>(initialValue: rentHours, decoration: InputDecoration(labelText: 'အခန်းအချိန် (တစ်နာရီ ${rent['hour_price'] ?? 0} point)'),
            items: [for (var n = 1; n <= 24; n++) DropdownMenuItem(value: n, child: Text('$n နာရီ — ${n * ((rent['hour_price'] as num?)?.toInt() ?? 0)} point'))],
            onChanged: (v) => setLocal(() => rentHours = v ?? 1)),
          TextField(controller: name, maxLength: 60, decoration: const InputDecoration(labelText: 'စားပွဲအမည်', hintText: 'ဥပမာ သူငယ်ချင်းများ')),
          DropdownButtonFormField<int>(
            initialValue: seats,
            decoration: const InputDecoration(labelText: 'ထိုင်ခုံ'),
            items: [for (var n = 2; n <= 4; n += 1) DropdownMenuItem(value: n, child: Text('$n ဦး'))],
            onChanged: (value) { if (value != null) setLocal(() => seats = value); },
          ),
          TextField(controller: perCard, keyboardType: TextInputType.number,
            inputFormatters: [FilteringTextInputFormatter.digitsOnly],
            decoration: InputDecoration(labelText: 'ကဒ်တစ်ချပ် (point)', helperText: 'အများဆုံး ${terms['per_card_max'] ?? 0}')),
          TextField(controller: baseStake, keyboardType: TextInputType.number,
            inputFormatters: [FilteringTextInputFormatter.digitsOnly],
            decoration: InputDecoration(labelText: 'ပွဲဝင်ကြေး (point)', helperText: 'အများဆုံး ${terms['base_stake_max'] ?? 0} — မလိုပါက ၀')),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            value: settleAll,
            onChanged: (value) => setLocal(() => settleAll = value),
            title: const Text('ပတ်လှည့်ရှင်း'),
            subtitle: const Text('ကစားသမားအားလုံး အချင်းချင်း ရှင်းမည် — ပိတ်ထားပါက နိုင်သူသာ ရှင်းယူမည်'),
          ),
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
      created = await Api.instance.post('/big2/rooms', {
        if (name.text.trim().isNotEmpty) 'name': name.text.trim(),
        'seats': seats,
        'per_card': int.tryParse(perCard.text.trim()) ?? 0,
        'base_stake': int.tryParse(baseStake.text.trim()) ?? 0,
        'settle_all': settleAll,
        'rent_hours': rentHours,
        'rent_price': (rent['hour_price'] as num?)?.toInt() ?? 0,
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
    if (room['kind'] == 'public') {
      final accepted = await Navigator.of(context).push<bool>(MaterialPageRoute(
        builder: (_) => const RoomRulesGate(game: 'ဘစ်ဂျူး (Big 2)'),
      ));
      if (accepted != true || !mounted) return;
    }
    if (room['joined'] != true) {
      try {
        await Api.instance.post('/big2/rooms/${room['id']}/join', {});
      } catch (e) {
        if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
        await _load();
        return;
      }
    }
    if (!mounted) return;
    await Navigator.of(context).push(MaterialPageRoute(builder: (_) => Big2TableScreen(roomId: asInt(room['id']))));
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
      title: 'ဘစ်ဂျူး (Big 2)',
      actions: [
        IconButton(onPressed: busy ? null : () => _load(), icon: const Icon(Icons.refresh), color: Colors.white),
      ],
      body: loading
          ? const Center(child: CircularProgressIndicator(color: Colors.white))
          : error != null
              ? Center(child: Padding(padding: const EdgeInsets.all(24), child: Text('ဘစ်ဂျူး ဖွင့်မရပါ: $error', textAlign: TextAlign.center, style: const TextStyle(color: Colors.white70))))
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
                      color: const Color(0xff0f766e),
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
        'ကဒ် ${room['per_card']}',
        if (asInt(room['base_stake']) > 0) 'ဝင်ကြေး ${room['base_stake']}',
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
