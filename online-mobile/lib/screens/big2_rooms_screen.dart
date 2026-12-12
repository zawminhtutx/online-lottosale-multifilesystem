import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';

import '../services/api.dart';
import '../services/session.dart';
import 'big2_table_screen.dart';
import 'room_rules_gate.dart';

// ဘစ်ဂျူး (Big 2) tables. One list: the tables this player is sitting at and the tables they could
// walk into, since a table seats two to four and waiting for invitations would leave most of them
// never filled. Opening a table is how its owner sits down at it.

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

  // Opening a table: what it is played for, inside the ceilings the admin set (GET /big2/features).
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
    await _act(() => Api.instance.post('/big2/rooms', {
      if (name.text.trim().isNotEmpty) 'name': name.text.trim(),
      'seats': seats,
      'per_card': int.tryParse(perCard.text.trim()) ?? 0,
      'base_stake': int.tryParse(baseStake.text.trim()) ?? 0,
      'settle_all': settleAll,
      'rent_hours': rentHours,
      'rent_price': (rent['hour_price'] as num?)?.toInt() ?? 0,
    }));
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
    await Navigator.of(context).push(MaterialPageRoute(builder: (_) => Big2TableScreen(roomId: room['id'] as int)));
    if (mounted) await _load();
  }

  @override
  Widget build(BuildContext context) {
    final me = context.watch<Session>().user?['id'];
    return Scaffold(
      appBar: AppBar(title: const Text('ဘစ်ဂျူး (Big 2)'), actions: [
        IconButton(onPressed: busy ? null : () => _load(), icon: const Icon(Icons.refresh)),
      ]),
      floatingActionButton: error != null ? null : FloatingActionButton.extended(
        onPressed: busy ? null : _create,
        icon: const Icon(Icons.add),
        label: const Text('စားပွဲ ဖွင့်မည်'),
      ),
      body: loading
          ? const Center(child: CircularProgressIndicator())
          : error != null
              ? Center(child: Padding(padding: const EdgeInsets.all(24), child: Text('ဘစ်ဂျူး ဖွင့်မရပါ: $error', textAlign: TextAlign.center)))
              : ListView(padding: const EdgeInsets.all(12), children: [
                  Card(child: Padding(padding: const EdgeInsets.all(12), child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text('ကစားနည်း အတိုချုပ်', style: Theme.of(context).textTheme.titleMedium),
                      const SizedBox(height: 4),
                      const Text('ဖဲ ၁၃ ချပ်စီ။ ၃ ဒေါင့် ကိုင်သူ အရင်စ (မပါပါက အငယ်ဆုံးဖဲ ကိုင်သူ)။ '
                          'ချပ်အရေအတွက် တူညီစွာဖြင့်သာ ဖိရမည် — ၁ ချပ်၊ ၂ ချပ် (အတူ)၊ ၃ ချပ် (အတူ)၊ ၅ ချပ် (straight < flush < full house < four < straight flush)။ '
                          'ဖဲ အရင်ကုန်သူ နိုင်သည်။ ကျန်သူများ ကဒ်တစ်ချပ်စီအတွက် ပေးရမည် — ၈ ချပ်အထက် ၂ ဆ၊ ၁၀ ချပ်အထက် ၃ ဆ၊ ၁၃ ချပ် ၄ ဆ။'),
                    ],
                  ))),
                  const SizedBox(height: 8),
                  if (rooms.isEmpty) const ListTile(title: Text('စားပွဲ မရှိသေးပါ — အသစ် ဖွင့်နိုင်ပါသည်')),
                  for (final room in rooms.cast<Map>())
                    Card(child: ListTile(
                      leading: CircleAvatar(
                        backgroundColor: room['kind'] == 'public' ? const Color(0xFF7C3AED) : const Color(0xFF0E7490),
                        child: Text('${asInt(room['people_count'])}', style: const TextStyle(color: Colors.white)),
                      ),
                      title: Text('${room['name'] ?? 'စားပွဲ #${room['id']}'}'
                          '${room['kind'] == 'public' ? ' · အများသုံး' : ''}'),
                      subtitle: Text([
                        'ကဒ်တစ်ချပ် ${room['per_card']}',
                        if (asInt(room['base_stake']) > 0) 'ပွဲဝင် ${room['base_stake']}',
                        room['settle_all'] == true ? 'ပတ်လှည့်ရှင်း' : 'နိုင်သူသာ ရှင်း',
                        // Seats are counted in people; the house's bots hold the rest and give one
                        // up as each player arrives (docs/big2-rules.md).
                        'ကစားသမား ${asInt(room['people_count'])}/${room['seats']}',
                        if (asInt(room['bot_count']) > 0) 'Bot ${asInt(room['bot_count'])}',
                        if (room['playing'] == true) 'ကစားနေသည်',
                        if (room['joined'] == true) 'သင် ထိုင်ထားသည်',
                      ].join(' · ')),
                      trailing: Wrap(spacing: 4, children: [
                        if (room['owner_id'] == me && room['kind'] != 'public' && asInt(room['member_count']) <= 1)
                          IconButton(
                            tooltip: 'စားပွဲ ဖျက်မည်',
                            icon: const Icon(Icons.delete_outline),
                            onPressed: busy ? null : () => _act(() => Api.instance.post('/big2/rooms/${room['id']}/close', {})),
                          ),
                        if (room['joined'] == true)
                          IconButton(
                            tooltip: 'ထွက်မည်',
                            icon: const Icon(Icons.logout),
                            onPressed: busy ? null : () => _act(() => Api.instance.post('/big2/rooms/${room['id']}/leave', {})),
                          ),
                        const Icon(Icons.chevron_right),
                      ]),
                      onTap: busy || asInt(room['seats_left']) == 0 && room['joined'] != true ? null : () => _open(room),
                    )),
                ]),
    );
  }
}
