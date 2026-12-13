import 'package:flutter/material.dart';

import '../services/api.dart';
import '../services/format.dart';
import '../widgets/common.dart';
import '../widgets/closed_game_rooms.dart';

// ဘစ်ဂျူး (Big 2) — the house's second game, arranged from here as it is from the dashboard's
// Game Room → ဘစ်ဂျူး (Big 2) page (docs/big2-rules.md).
//
// There is no banker in this game: two to four players settle with each other out of the game point
// wallet, so what the admin sets is the *rate* rather than a bankroll —
//
//   ကဒ်တစ်ချပ်     what a card still in a loser's hand costs when somebody else goes out (eight left
//                 doubles it, ten trebles it, a hand never played at all is four times over);
//   ပွဲဝင်ကြေး     entry money every player puts in, which the winner takes — either or both;
//   ပတ်လှည့်ရှင်း  whether every player settles with every other, or only the winner collects.
//
// The house's cut is of the pot the winner collects and of nothing else, so a table played for a
// rate a card alone earns it nothing (services/big2-settlement.js).
//
// The figures are the default a player is offered when they open a table of their own and the
// ceiling they cannot pass; the house's own tables are set exactly, row by row. Admin only — the
// server refuses every other role.

String settleLabel(Object? all) => all == true ? 'ပတ်လှည့်ရှင်း' : 'နိုင်သူသာ ရှင်း';

class Big2Screen extends StatefulWidget {
  const Big2Screen({super.key});
  @override
  State<Big2Screen> createState() => _Big2ScreenState();
}

class _Big2ScreenState extends State<Big2Screen> {
  final _loader = GlobalKey<LoaderState<Map<String, dynamic>>>();
  bool saving = false;
  int revision = 0;

  Future<Map<String, dynamic>> _load() async {
    final settings = Map<String, dynamic>.from(await Api.instance.get('/big2/settings') as Map);
    final rooms = await Api.instance.get('/big2/rooms-admin') as List;
    return {'settings': settings, 'rooms': rooms};
  }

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

  // The game's own settings, in one sheet: what it costs, how it is settled, and the house's cut.
  Future<void> _editSettings(Map settings) async {
    final perCard = TextEditingController(text: '${asInt(settings['per_card'])}');
    final perCardMax = TextEditingController(text: '${asInt(settings['per_card_max'])}');
    final baseStake = TextEditingController(text: '${asInt(settings['base_stake'])}');
    final baseStakeMax = TextEditingController(text: '${asInt(settings['base_stake_max'])}');
    final feePercent = TextEditingController(text: '${asInt(settings['fee_percent'])}');
    final turnSeconds = TextEditingController(text: '${asInt(settings['turn_seconds'])}');
    var enabled = settings['enabled'] == true;
    var settleAll = settings['settle_all'] == true;
    final save = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(builder: (ctx, setLocal) => AlertDialog(
        title: const Text('ဘစ်ဂျူး Settings'),
        content: SingleChildScrollView(child: Column(mainAxisSize: MainAxisSize.min, children: [
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            value: enabled,
            onChanged: (value) => setLocal(() => enabled = value),
            title: const Text('ကစားသမားများအတွက် ဖွင့်မည်'),
            subtitle: const Text('ပိတ်ထားပါက user app တွင် ဘစ်ဂျူး စားပွဲများ မပေါ်ပါ'),
          ),
          TextField(controller: perCard, keyboardType: TextInputType.number,
            decoration: const InputDecoration(labelText: 'ကဒ်တစ်ချပ် (point)', helperText: 'ကစားသမား စားပွဲဖွင့်ရာ default')),
          TextField(controller: perCardMax, keyboardType: TextInputType.number,
            decoration: const InputDecoration(labelText: 'ကဒ်တစ်ချပ် အများဆုံး')),
          TextField(controller: baseStake, keyboardType: TextInputType.number,
            decoration: const InputDecoration(labelText: 'ပွဲဝင်ကြေး (point)', helperText: 'မလိုပါက ၀')),
          TextField(controller: baseStakeMax, keyboardType: TextInputType.number,
            decoration: const InputDecoration(labelText: 'ပွဲဝင်ကြေး အများဆုံး')),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            value: settleAll,
            onChanged: (value) => setLocal(() => settleAll = value),
            title: const Text('ပတ်လှည့်ရှင်း'),
            subtitle: const Text('ကစားသမားအားလုံး အချင်းချင်း ရှင်းမည် — ပိတ်ထားပါက နိုင်သူသာ ရှင်းယူမည်'),
          ),
          TextField(controller: feePercent, keyboardType: TextInputType.number,
            decoration: const InputDecoration(labelText: 'အကောက် (%)',
              helperText: 'ပွဲဝင်ကြေး ပြေမှသာ ကောက်မည်', suffixText: '%')),
          TextField(controller: turnSeconds, keyboardType: TextInputType.number,
            decoration: const InputDecoration(labelText: 'အလှည့် အချိန် (စက္ကန့်)', helperText: '၅ မှ ၁၈၀')),
        ])),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('မလုပ်တော့ပါ')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('သိမ်းမည်')),
        ],
      )),
    );
    if (save != true) return;
    await _run(() => Api.instance.put('/big2/settings', {
      'enabled': enabled,
      'per_card': int.tryParse(perCard.text.trim()) ?? 0,
      'per_card_max': int.tryParse(perCardMax.text.trim()) ?? 0,
      'base_stake': int.tryParse(baseStake.text.trim()) ?? 0,
      'base_stake_max': int.tryParse(baseStakeMax.text.trim()) ?? 0,
      'settle_all': settleAll,
      'fee_percent': int.tryParse(feePercent.text.trim()) ?? 0,
      'turn_seconds': int.tryParse(turnSeconds.text.trim()) ?? 30,
    }), 'ဘစ်ဂျူး settings သိမ်းပြီး — အများသုံးတွင် နောက်ပွဲမှ အသက်ဝင်မည်');
  }

  // The one form behind both buttons: opening a house table and changing one.
  Future<Map<String, Object?>?> _ask(Map? room, Map settings) async {
    final name = TextEditingController(text: '${room?['name'] ?? ''}');
    final perCard = TextEditingController(text: '${asInt(room?['per_card'] ?? settings['per_card'])}');
    final baseStake = TextEditingController(text: '${asInt(room?['base_stake'] ?? settings['base_stake'])}');
    var seats = room == null ? 4 : asInt(room['seats']);
    var settleAll = room == null ? settings['settle_all'] == true : room['settle_all'] == true;
    return showDialog<Map<String, Object?>>(
      context: context,
      builder: (ctx) => StatefulBuilder(builder: (ctx, setLocal) => AlertDialog(
        title: Text(room == null ? 'အများသုံး စားပွဲ ဖွင့်မည်' : 'စားပွဲ #${room['id']} ပြင်မည်'),
        content: SingleChildScrollView(child: Column(mainAxisSize: MainAxisSize.min, children: [
          TextField(controller: name, maxLength: 60,
            decoration: const InputDecoration(labelText: 'စားပွဲအမည်', hintText: 'ဥပမာ: ဘစ်ဂျူး ၁')),
          DropdownButtonFormField<int>(
            initialValue: seats,
            decoration: const InputDecoration(labelText: 'ထိုင်ခုံ'),
            items: const [
              DropdownMenuItem(value: 2, child: Text('၂ ဦး')),
              DropdownMenuItem(value: 3, child: Text('၃ ဦး')),
              DropdownMenuItem(value: 4, child: Text('၄ ဦး')),
            ],
            onChanged: (value) { if (value != null) { setLocal(() => seats = value); } },
          ),
          TextField(controller: perCard, keyboardType: TextInputType.number,
            decoration: InputDecoration(labelText: 'ကဒ်တစ်ချပ် (point)',
              helperText: 'အများဆုံး ${asInt(settings['per_card_max'])} — ၀ ထားပါက ပွဲဝင်ကြေးသာ')),
          TextField(controller: baseStake, keyboardType: TextInputType.number,
            decoration: InputDecoration(labelText: 'ပွဲဝင်ကြေး (point)',
              helperText: 'အများဆုံး ${asInt(settings['base_stake_max'])} — မလိုပါက ၀')),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            value: settleAll,
            onChanged: (value) => setLocal(() => settleAll = value),
            title: const Text('ပတ်လှည့်ရှင်း'),
            subtitle: const Text('ပိတ်ထားပါက နိုင်သူသာ ရှင်းယူမည်'),
          ),
        ])),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('မလုပ်တော့ပါ')),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, <String, Object?>{
              'seats': seats,
              'per_card': int.tryParse(perCard.text.trim()) ?? 0,
              'base_stake': int.tryParse(baseStake.text.trim()) ?? 0,
              'settle_all': settleAll,
              // Opening a table with no name leaves it unnamed; editing one can clear the name.
              if (room != null || name.text.trim().isNotEmpty) 'name': name.text.trim(),
            }),
            child: Text(room == null ? 'ဖွင့်မည်' : 'သိမ်းမည်'),
          ),
        ],
      )),
    );
  }

  Future<void> _open(Map settings) async {
    final payload = await _ask(null, settings);
    if (payload == null) return;
    await _run(() => Api.instance.post('/big2/rooms-admin', payload), 'စားပွဲ ဖွင့်ပြီးပါပြီ');
  }

  // Changing what a table is played for: refused by the server while a game is being played there,
  // because its players were dealt in on the figures they were shown.
  Future<void> _edit(Map room, Map settings) async {
    final payload = await _ask(room, settings);
    if (payload == null) return;
    await _run(() => Api.instance.patch('/big2/rooms-admin/${room['id']}', payload), 'စားပွဲ သိမ်းပြီးပါပြီ');
  }

  Future<void> _delete(Map room) async {
    final name = '#${room['id']} ${room['name'] ?? ''}'.trim();
    if (!await confirm(context, 'စားပွဲ ပိတ်မည်',
      message: '$name ကို ပိတ်မလား? ထိုင်ထားသူများ ထွက်ရမည်ဖြစ်ပြီး စားပွဲ ပြန်မပေါ်တော့ပါ။',
      ok: 'ပိတ်မည်', danger: true)) {
      return;
    }
    await _run(() => Api.instance.post('/big2/rooms-admin/${room['id']}/close', {}), 'စားပွဲ ပိတ်ပြီးပါပြီ');
  }

  Widget _roomCard(Map room, Map settings, {required bool house}) => SectionCard(children: [
    Row(children: [
      Expanded(child: Text('#${room['id']} ${room['name'] ?? ''}'.trim(),
        style: const TextStyle(fontWeight: FontWeight.w800))),
      StatusChip(house ? 'အများသုံး' : 'ကစားသမား၏',
        house ? const Color(0xFF7C3AED) : const Color(0xFF0E7490)),
    ]),
    const SizedBox(height: 4),
    Text('ကဒ်တစ်ချပ် ${asInt(room['per_card'])} point'
      '${asInt(room['base_stake']) == 0 ? '' : ' · ပွဲဝင်ကြေး ${asInt(room['base_stake'])}'}'
      ' · ${settleLabel(room['settle_all'])}'),
    Text('ထိုင်ခုံ ${asInt(room['member_count'])}/${asInt(room['seats'])}'
      ' · ${room['playing'] == true ? 'ကစားနေသည်' : 'အလွတ်'}',
      style: TextStyle(color: Colors.grey[700], fontSize: 12.5)),
    Text('ဖွင့်သည့်အချိန် ${dateTime(room['created_at'])}',
      style: TextStyle(color: Colors.grey[600], fontSize: 12)),
    ...[
      const SizedBox(height: 6),
      Row(children: [
        if (house) ...[OutlinedButton.icon(onPressed: saving ? null : () => _edit(room, settings),
          icon: const Icon(Icons.edit_outlined, size: 18), label: const Text('ပြင်မည်')), const SizedBox(width: 8)],
        OutlinedButton.icon(
          onPressed: saving ? null : () => _delete(room),
          icon: const Icon(Icons.close, size: 18),
          label: const Text('ပိတ်မည်'),
          style: OutlinedButton.styleFrom(foregroundColor: Colors.red),
        ),
      ]),
    ],
  ]);

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('ဘစ်ဂျူး (Big 2)')),
    body: Loader<Map<String, dynamic>>(
      key: _loader,
      load: _load,
      builder: (context, data, reload) {
        final settings = data['settings'] as Map;
        final rooms = (data['rooms'] as List).cast<Map>();
        final house = rooms.where((room) => room['kind'] == 'public').toList();
        final players = rooms.where((room) => room['kind'] != 'public').toList();
        return ListView(padding: const EdgeInsets.all(12), children: [
          SectionCard(children: [
            Row(children: [
              const Expanded(child: Text('ဂိမ်း Settings', style: TextStyle(fontWeight: FontWeight.w800))),
              StatusChip(settings['enabled'] == true ? 'ဖွင့်ထားသည်' : 'ပိတ်ထားသည်',
                settings['enabled'] == true ? const Color(0xFF059669) : Colors.grey),
            ]),
            const SizedBox(height: 4),
            Text('ကဒ်တစ်ချပ် ${asInt(settings['per_card'])} (အများဆုံး ${asInt(settings['per_card_max'])})'),
            Text('ပွဲဝင်ကြေး ${asInt(settings['base_stake'])} (အများဆုံး ${asInt(settings['base_stake_max'])})'),
            Text('${settleLabel(settings['settle_all'])} · အကောက် ${asInt(settings['fee_percent'])}%'
              ' · အလှည့် ${asInt(settings['turn_seconds'])}s'),
            const SizedBox(height: 6),
            OutlinedButton.icon(onPressed: saving ? null : () => _editSettings(settings),
              icon: const Icon(Icons.tune, size: 18), label: const Text('Settings ပြင်မည်')),
          ]),
          const Padding(padding: EdgeInsets.fromLTRB(4, 12, 4, 6), child: Text(
            'ဒိုင်မရှိသော ကစားနည်း — ကစားသမား ၂ မှ ၄ ဦး အချင်းချင်း ရှင်းသည်။ ဖဲ ၁၃ ချပ်စီ၊ အရင်ကုန်သူ နိုင်သည်။ '
            'ကဒ်ကျန် ၈ ချပ်အထက် ၂ ဆ၊ ၁၀ ချပ်အထက် ၃ ဆ၊ ၁၃ ချပ် ၄ ဆ။',
            style: TextStyle(fontSize: 12.5))),
          Row(children: [
            const Expanded(child: Text('အများသုံး စားပွဲများ', style: TextStyle(fontWeight: FontWeight.w800))),
            FilledButton.icon(onPressed: saving ? null : () => _open(settings),
              icon: const Icon(Icons.add, size: 18), label: const Text('စားပွဲအသစ်')),
          ]),
          const SizedBox(height: 6),
          if (house.isEmpty) const Padding(padding: EdgeInsets.only(bottom: 8),
            child: Text('အများသုံး စားပွဲ မရှိသေးပါ — "စားပွဲအသစ်" ကို နှိပ်ပါ။')),
          for (final room in house) _roomCard(room, settings, house: true),
          const Padding(padding: EdgeInsets.fromLTRB(4, 12, 4, 6),
            child: Text('ကစားသမား ဖွင့်ထားသော စားပွဲများ', style: TextStyle(fontWeight: FontWeight.w800))),
          if (players.isEmpty) const Text('ကစားသမား ဖွင့်ထားသော စားပွဲ မရှိပါ'),
          for (final room in players) _roomCard(room, settings, house: false),
          ClosedGameRooms(game: 'big2', revision: revision),
        ]);
      },
    ),
  );
}
