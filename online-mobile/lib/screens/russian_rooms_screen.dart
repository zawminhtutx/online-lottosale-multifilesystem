import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';

import '../services/api.dart';
import '../services/session.dart';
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
      setState(() { terms = features['terms'] as Map; rooms = list; error = null; loading = false; });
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

  // Opening a table: how a game at it is compared, how long a player has to arrange, and WHAT IT IS
  // PLAYED FOR. The last of those is the player's own to set, and everybody who sits down at their
  // table settles by it — the admin's figures belong to the house's own tables and have nothing to
  // say here beyond the ceilings (GET /russian/features).
  Future<void> _create() async {
    final name = TextEditingController();
    var seats = (terms['seats'] as num?)?.toInt() ?? 4;
    var mode = '${terms['mode'] ?? 'all_pairs'}';
    var arrangeSeconds = (terms['arrange_seconds'] as num?)?.toInt() ?? 120;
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
      return perOpponent * (mode == 'vs_dealer' ? seats - 1 : seats - 1);
    }
    final made = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(builder: (ctx, setLocal) => AlertDialog(
        title: const Text('ရာရှင် စားပွဲ ဖွင့်မည်'),
        content: SingleChildScrollView(child: Column(mainAxisSize: MainAxisSize.min, children: [
          TextField(controller: name, maxLength: 60,
            decoration: const InputDecoration(labelText: 'စားပွဲအမည်', hintText: 'ဥပမာ သူငယ်ချင်းများ')),
          DropdownButtonFormField<int>(
            initialValue: seats,
            decoration: const InputDecoration(labelText: 'ထိုင်ခုံ'),
            items: [for (var n = 2; n <= 4; n += 1) DropdownMenuItem(value: n, child: Text('$n ဦး'))],
            onChanged: (value) { if (value != null) setLocal(() => seats = value); },
          ),
          DropdownButtonFormField<String>(
            initialValue: mode,
            decoration: const InputDecoration(labelText: 'နှိုင်းယှဉ်ပုံ'),
            items: const [
              DropdownMenuItem(value: 'all_pairs', child: Text('အချင်းချင်း')),
              DropdownMenuItem(value: 'vs_dealer', child: Text('ဒိုင်နှင့်သာ')),
            ],
            onChanged: (value) { if (value != null) setLocal(() => mode = value); },
          ),
          DropdownButtonFormField<int>(
            initialValue: arrangeSeconds,
            decoration: const InputDecoration(labelText: 'ဖဲစီချိန်'),
            items: const [
              DropdownMenuItem(value: 60, child: Text('၆၀ စက္ကန့်')),
              DropdownMenuItem(value: 90, child: Text('၉၀ စက္ကန့်')),
              DropdownMenuItem(value: 120, child: Text('၂ မိနစ်')),
              DropdownMenuItem(value: 180, child: Text('၃ မိနစ်')),
            ],
            onChanged: (value) { if (value != null) setLocal(() => arrangeSeconds = value); },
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
            child: Text('ဤစားပွဲဝင်ရန် ပွိုင့် ${hold()} လိုမည်'
                '${mode == 'vs_dealer' ? ' (ဒိုင်ဖြစ်ပါက ${hold() * (seats - 1)})' : ''} — '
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
    await _act(() => Api.instance.post('/russian/rooms', {
      if (name.text.trim().isNotEmpty) 'name': name.text.trim(),
      'seats': seats,
      'mode': mode,
      'arrange_seconds': arrangeSeconds,
      for (final tier in ['top', 'middle', 'bottom']) '${tier}_rate': figure(rate[tier]!),
      for (final kind in ['top_trips', 'quads', 'straight_flush'])
        '${kind}_times': figure(times[kind]!) < 1 ? 1 : figure(times[kind]!),
    }));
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
    await Navigator.of(context).push(MaterialPageRoute(builder: (_) => RussianTableScreen(roomId: room['id'] as int)));
    if (mounted) await _load();
  }

  @override
  Widget build(BuildContext context) {
    final me = context.watch<Session>().user?['id'];
    return Scaffold(
      appBar: AppBar(title: const Text('ရာရှင် (၁၃ ချပ်)'), actions: [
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
              ? Center(child: Padding(padding: const EdgeInsets.all(24),
                  child: Text('ရာရှင် ဖွင့်မရပါ: $error', textAlign: TextAlign.center)))
              : ListView(padding: const EdgeInsets.all(12), children: [
                  Card(child: Padding(padding: const EdgeInsets.all(12), child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text('ကစားနည်း အတိုချုပ်', style: Theme.of(context).textTheme.titleMedium),
                      const SizedBox(height: 4),
                      const Text('ဖဲ ၁၃ ချပ်စီ ဝေမည်။ အလှည့်ကျ ချရန် မလိုပါ — အားလုံး တစ်ပြိုင်နက် '
                          'အပေါ် ၃ ချပ်၊ အလယ် ၅ ချပ်၊ အောက် ၅ ချပ် ခွဲစီရမည်။\n\n'
                          'အပေါ် ≤ အလယ် ≤ အောက် ဖြစ်ရမည်။ မဖြစ်ပါက ဖဲပျက် (auto-lose) ဖြစ်မည်။ '
                          'အပေါ် ၃ ချပ်တွင် စထရိတ်နှင့် ဖလပ် မရှိပါ — သုံးချပ်၊ ကပ်၊ အမြင့်ဖဲ သာ ရှိသည်။\n\n'
                          'အားလုံး တင်ပြီးသည်နှင့် (သို့) ချိန်ပြည့်သည်နှင့် ဖဲအားလုံး ဖွင့်ပြမည်။',
                        style: TextStyle(height: 1.4)),
                      const SizedBox(height: 8),
                      const Text('ငွေရှင်းပုံ ၂ မျိုး — ပတ်လည်ရှင်း (အားလုံး အချင်းချင်း) နှင့် '
                          'ဒိုင်နှင့်သာ ရှင်း (ကစားသမားတိုင်း ဒိုင်နှင့်သာ)။ ဖဲတန်း ၃ တန်း တစ်တန်းစီအတွက် '
                          'နှုန်း သီးသန့် သတ်မှတ်နိုင်သည်။ ထိပ်သုံး၊ လေးချပ်၊ စထရိတ်ဖလပ် ဖြင့် နိုင်ပါက အဆ တိုးရမည်။\n\n'
                          'ဖဲပျက်သူသည် တန်း ၃ တန်း အကုန် ရှုံးမည် — ဖဲမပျက်သူ တိုင်းကို ပေးရမည်။',
                        style: TextStyle(height: 1.4)),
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
                        room['mode'] == 'vs_dealer' ? 'ဒိုင်နှင့်သာ' : 'အချင်းချင်း',
                        // What a tier is worth, front to back, and what a seat must show to be
                        // dealt in — the worst the table can ask of it.
                        'နှုန်း ${asInt(room['top_rate'])}/${asInt(room['middle_rate'])}/${asInt(room['bottom_rate'])}',
                        if (asInt(room['hold']) > 0) 'ဝင်ရန် ${asInt(room['hold'])} point',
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
                            onPressed: busy ? null : () => _act(() => Api.instance.post('/russian/rooms/${room['id']}/close', {})),
                          ),
                        if (room['joined'] == true)
                          IconButton(
                            tooltip: 'ထွက်မည်',
                            icon: const Icon(Icons.logout),
                            onPressed: busy ? null : () => _act(() => Api.instance.post('/russian/rooms/${room['id']}/leave', {})),
                          ),
                        const Icon(Icons.chevron_right),
                      ]),
                      onTap: busy || asInt(room['seats_left']) == 0 && room['joined'] != true ? null : () => _open(room),
                    )),
                ]),
    );
  }
}
