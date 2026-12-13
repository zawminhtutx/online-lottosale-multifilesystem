import 'package:flutter/material.dart';

import '../services/api.dart';
import '../services/format.dart';
import '../widgets/common.dart';
import '../widgets/closed_game_rooms.dart';

// ရာရှင် (Russian / 13-card poker) — the house's third game, arranged from here as ဘစ်ဂျူး is
// (big2_screen.dart, docs/russian-plan.md).
//
// There are no turns in this game. One deal of thirteen cards each, then every player arranges them
// into three hands — အပေါ် ၃ ချပ်, အလယ် ၅ ချပ်, အောက် ၅ ချပ် — at the same time, and the table is
// then locked and every hand turned face up. So what the admin sets here is not a stake but the
// shape of the table and its clocks:
//
//   နှိုင်းယှဉ်ပုံ      အချင်းချင်း (all_pairs) or ဒိုင်နှင့်သာ (vs_dealer), where only the ဒိုင် may
//                     call the table early — ဒိုင်ဖမ်းခြင်း;
//   ဖဲစီချိန်          how long a player has to arrange thirteen cards;
//   ဖဲဖွင့်ပြချိန်      how long every hand stays face up before the table is free again;
//   ဒိုင်ဖမ်းခွင့်ချိန်  the earliest a ဒိုင် may call the table, so a quick dealer cannot lock it on
//                     players who have not finished reading their own hand;
//   A-2-3-4-5         whether the wheel is the lowest straight or sits between K-high and A-high.
//
// THE SCORING AND THE MONEY ARE NOT WRITTEN YET: a game here costs a player nothing and pays
// nothing. There is deliberately no rate, no fee and no wallet on this page, because there is
// nothing behind them yet.

class RussianScreen extends StatefulWidget {
  const RussianScreen({super.key});
  @override
  State<RussianScreen> createState() => _RussianScreenState();
}

class _RussianScreenState extends State<RussianScreen> {
  final _loader = GlobalKey<LoaderState<Map<String, dynamic>>>();
  bool saving = false;
  int revision = 0;

  Future<Map<String, dynamic>> _load() async {
    final settings = Map<String, dynamic>.from(await Api.instance.get('/russian/settings') as Map);
    final rooms = await Api.instance.get('/russian/rooms-admin') as List;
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

  static String modeLabel(Object? mode) => mode == 'vs_dealer' ? 'ဒိုင်နှင့်သာ' : 'အချင်းချင်း';
  static String wheelLabel(Object? wheel) =>
      wheel == 'low' ? 'A-2-3-4-5 အငယ်ဆုံး' : 'A-2-3-4-5 ဒုတိယအကြီးဆုံး';

  Future<void> _editSettings(Map settings) async {
    var enabled = settings['enabled'] == true;
    var mode = '${settings['mode'] ?? 'all_pairs'}';
    var wheel = '${settings['wheel'] ?? 'second_highest'}';
    var seats = asInt(settings['seats']) == 0 ? 4 : asInt(settings['seats']);
    final arrangeSeconds = TextEditingController(text: '${asInt(settings['arrange_seconds'])}');
    final showdownSeconds = TextEditingController(text: '${asInt(settings['showdown_seconds'])}');
    final lockAfterSeconds = TextEditingController(text: '${asInt(settings['lock_after_seconds'])}');
    final field = {
      for (final key in [
        'top_rate', 'middle_rate', 'bottom_rate',
        'top_trips_times', 'quads_times', 'straight_flush_times',
        'fee_percent', 'rate_max', 'times_max',
      ]) key: TextEditingController(text: '${asInt(settings[key])}'),
    };
    int figure(String key, int fallback) => int.tryParse(field[key]!.text.trim()) ?? fallback;
    final save = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(builder: (ctx, setLocal) => AlertDialog(
        title: const Text('ရာရှင် Settings'),
        content: SingleChildScrollView(child: Column(mainAxisSize: MainAxisSize.min, children: [
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            value: enabled,
            onChanged: (value) => setLocal(() => enabled = value),
            title: const Text('ကစားသမားများအတွက် ဖွင့်မည်'),
            subtitle: const Text('ပိတ်ထားပါက user app တွင် ရာရှင် စားပွဲများ မပေါ်ပါ'),
          ),
          DropdownButtonFormField<String>(
            initialValue: mode,
            decoration: const InputDecoration(labelText: 'နှိုင်းယှဉ်ပုံ (default)'),
            items: const [
              DropdownMenuItem(value: 'all_pairs', child: Text('အချင်းချင်း')),
              DropdownMenuItem(value: 'vs_dealer', child: Text('ဒိုင်နှင့်သာ')),
            ],
            onChanged: (value) { if (value != null) { setLocal(() => mode = value); } },
          ),
          DropdownButtonFormField<int>(
            initialValue: seats,
            decoration: const InputDecoration(labelText: 'ထိုင်ခုံ (default)'),
            items: const [
              DropdownMenuItem(value: 2, child: Text('၂ ဦး')),
              DropdownMenuItem(value: 3, child: Text('၃ ဦး')),
              DropdownMenuItem(value: 4, child: Text('၄ ဦး')),
            ],
            onChanged: (value) { if (value != null) { setLocal(() => seats = value); } },
          ),
          TextField(controller: arrangeSeconds, keyboardType: TextInputType.number,
            decoration: const InputDecoration(labelText: 'ဖဲစီချိန် (စက္ကန့်)',
              helperText: '၃၀ မှ ၃၀၀ — ဖဲ ၁၃ ချပ် စီရသဖြင့် အခြားဂိမ်းများထက် ရှည်သည်')),
          TextField(controller: showdownSeconds, keyboardType: TextInputType.number,
            decoration: const InputDecoration(labelText: 'ဖဲဖွင့်ပြချိန် (စက္ကန့်)', helperText: '၅ မှ ၁၂၀')),
          TextField(controller: lockAfterSeconds, keyboardType: TextInputType.number,
            decoration: const InputDecoration(labelText: 'ဒိုင်ဖမ်းခွင့် ရမည့်အချိန် (စက္ကန့်)',
              helperText: 'ဒိုင်နှင့်သာ စားပွဲတွင် ဒိုင်က ဤအချိန် ကျော်မှ ဖမ်းနိုင်မည်')),
          DropdownButtonFormField<String>(
            initialValue: wheel,
            decoration: const InputDecoration(labelText: 'A-2-3-4-5 အဆင့်'),
            items: const [
              DropdownMenuItem(value: 'second_highest', child: Text('ဒုတိယအကြီးဆုံး စထရိတ်')),
              DropdownMenuItem(value: 'low', child: Text('အငယ်ဆုံး စထရိတ်')),
            ],
            onChanged: (value) { if (value != null) { setLocal(() => wheel = value); } },
          ),
          const Padding(padding: EdgeInsets.only(top: 14, bottom: 2), child: Align(
            alignment: Alignment.centerLeft,
            child: Text('ငွေရှင်းစံနှုန်း — အများသုံး စားပွဲများအတွက်',
              style: TextStyle(fontWeight: FontWeight.w800)))),
          const Align(alignment: Alignment.centerLeft, child: Text(
            'ဖဲတန်း တစ်တန်းစီ နိုင်သူ ရမည့် ပွိုင့်။ ကစားသမား ဖွင့်ထားသော စားပွဲများကို မသက်ဆိုင်ပာ။',
            style: TextStyle(fontSize: 12, color: Colors.black54))),
          for (final tier in const [
            ('top_rate', 'အပော် ၃ ချပ်'),
            ('middle_rate', 'အလယ် ၅ ချပ်'),
            ('bottom_rate', 'အောက် ၅ ချပ်'),
          ])
            TextField(controller: field[tier.$1], keyboardType: TextInputType.number,
              decoration: InputDecoration(labelText: '${tier.$2} (point)')),
          const Padding(padding: EdgeInsets.only(top: 14, bottom: 2), child: Align(
            alignment: Alignment.centerLeft,
            child: Text('အဆ', style: TextStyle(fontWeight: FontWeight.w800)))),
          const Align(alignment: Alignment.centerLeft, child: Text(
            'နိုင်သူ၏ ဖဲ ဤပုံစံ ဖြစ်ပာက အဆ တိုးပြီး ရမည်။ ရှုံးသူ၏ ဖဲ ကောင်းနေလည်း မတိုးပာ။',
            style: TextStyle(fontSize: 12, color: Colors.black54))),
          for (final kind in const [
            ('top_trips_times', 'ထိပ်သုံး'),
            ('quads_times', 'လေးချပ်'),
            ('straight_flush_times', 'စထရိတ်ဖလပ်'),
          ])
            TextField(controller: field[kind.$1], keyboardType: TextInputType.number,
              decoration: InputDecoration(labelText: '${kind.$2} အဆ',
                helperText: 'မတိုးလိုပာက ၁')),
          const Padding(padding: EdgeInsets.only(top: 14, bottom: 2), child: Align(
            alignment: Alignment.centerLeft,
            child: Text('ကစားသမား စားပွဲအတွက် အများဆုံး',
              style: TextStyle(fontWeight: FontWeight.w800)))),
          const Align(alignment: Alignment.centerLeft, child: Text(
            'ကစားသမား ကိုပိုင် စားပွဲ ဖွင့်ရာတွင် သတ်မှတ်နိုင်သော အမြင့်ဆုံး — နှုန်းကို သူတို့ကမှ သတ်မှတ်မည်။',
            style: TextStyle(fontSize: 12, color: Colors.black54))),
          TextField(controller: field['rate_max'], keyboardType: TextInputType.number,
            decoration: const InputDecoration(labelText: 'နှုန်း အများဆုံး (point)')),
          TextField(controller: field['times_max'], keyboardType: TextInputType.number,
            decoration: const InputDecoration(labelText: 'အဆ အများဆုံး')),
          TextField(controller: field['fee_percent'], keyboardType: TextInputType.number,
            decoration: const InputDecoration(labelText: 'အကောက် (%)', suffixText: '%',
              helperText: 'နိုင်ငွေမှ သာ ကောက်မည် — House wallet ဖွင့်ထားမှ')),
        ])),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('မလုပ်တော့ပါ')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('သိမ်းမည်')),
        ],
      )),
    );
    if (save != true) return;
    await _run(() => Api.instance.put('/russian/settings', {
      'enabled': enabled,
      'mode': mode,
      'seats': seats,
      'arrange_seconds': int.tryParse(arrangeSeconds.text.trim()) ?? 120,
      'showdown_seconds': int.tryParse(showdownSeconds.text.trim()) ?? 20,
      'lock_after_seconds': int.tryParse(lockAfterSeconds.text.trim()) ?? 30,
      'wheel': wheel,
      'top_rate': figure('top_rate', 100),
      'middle_rate': figure('middle_rate', 100),
      'bottom_rate': figure('bottom_rate', 200),
      'top_trips_times': figure('top_trips_times', 1) < 1 ? 1 : figure('top_trips_times', 1),
      'quads_times': figure('quads_times', 1) < 1 ? 1 : figure('quads_times', 1),
      'straight_flush_times': figure('straight_flush_times', 1) < 1 ? 1 : figure('straight_flush_times', 1),
      'rate_max': figure('rate_max', 10000),
      'times_max': figure('times_max', 1) < 1 ? 1 : figure('times_max', 1),
      'fee_percent': figure('fee_percent', 0),
    }), 'ရာရှင် settings သိမ်းပြီး — အများသုံးတွင် နောက်ပွဲမှ အသက်ဝင်မည်');
  }

  // The one form behind both buttons: opening a house table and changing one.
  Future<Map<String, Object?>?> _ask(Map? room, Map settings) async {
    final name = TextEditingController(text: '${room?['name'] ?? ''}');
    var seats = room == null ? (asInt(settings['seats']) == 0 ? 4 : asInt(settings['seats'])) : asInt(room['seats']);
    var mode = '${room?['mode'] ?? settings['mode'] ?? 'all_pairs'}';
    final arrangeSeconds = TextEditingController(
      text: '${asInt(room?['arrange_seconds'] ?? settings['arrange_seconds'])}');
    final roomField = {
      for (final key in [
        'top_rate', 'middle_rate', 'bottom_rate',
        'top_trips_times', 'quads_times', 'straight_flush_times',
      ]) key: TextEditingController(text: '${asInt(room?[key] ?? settings[key])}'),
    };
    int roomFigure(String key, int least) {
      final value = int.tryParse(roomField[key]!.text.trim()) ?? least;
      return value < least ? least : value;
    }
    return showDialog<Map<String, Object?>>(
      context: context,
      builder: (ctx) => StatefulBuilder(builder: (ctx, setLocal) => AlertDialog(
        title: Text(room == null ? 'အများသုံး စားပွဲ ဖွင့်မည်' : 'စားပွဲ #${room['id']} ပြင်မည်'),
        content: SingleChildScrollView(child: Column(mainAxisSize: MainAxisSize.min, children: [
          TextField(controller: name, maxLength: 60,
            decoration: const InputDecoration(labelText: 'စားပွဲအမည်', hintText: 'ဥပမာ: ရာရှင် ၁')),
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
          DropdownButtonFormField<String>(
            initialValue: mode,
            decoration: const InputDecoration(labelText: 'နှိုင်းယှဉ်ပုံ'),
            items: const [
              DropdownMenuItem(value: 'all_pairs', child: Text('အချင်းချင်း')),
              DropdownMenuItem(value: 'vs_dealer', child: Text('ဒိုင်နှင့်သာ')),
            ],
            onChanged: (value) { if (value != null) { setLocal(() => mode = value); } },
          ),
          TextField(controller: arrangeSeconds, keyboardType: TextInputType.number,
            decoration: const InputDecoration(labelText: 'ဖဲစီချိန် (စက္ကန့်)', helperText: '၃၀ မှ ၃၀၀')),
          for (final tier in const [
            ('top_rate', 'အပော် ၃ ချပ်'),
            ('middle_rate', 'အလယ် ၅ ချပ်'),
            ('bottom_rate', 'အောက် ၅ ချပ်'),
          ])
            TextField(controller: roomField[tier.$1], keyboardType: TextInputType.number,
              decoration: InputDecoration(labelText: '${tier.$2} (point)')),
          for (final kind in const [
            ('top_trips_times', 'ထိပ်သုံး'),
            ('quads_times', 'လေးချပ်'),
            ('straight_flush_times', 'စထရိတ်ဖလပ်'),
          ])
            TextField(controller: roomField[kind.$1], keyboardType: TextInputType.number,
              decoration: InputDecoration(labelText: '${kind.$2} အဆ')),
        ])),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('မလုပ်တော့ပါ')),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, <String, Object?>{
              'seats': seats,
              'mode': mode,
              'arrange_seconds': int.tryParse(arrangeSeconds.text.trim()) ?? 120,
              for (final tier in ['top_rate', 'middle_rate', 'bottom_rate']) tier: roomFigure(tier, 0),
              for (final kind in ['top_trips_times', 'quads_times', 'straight_flush_times'])
                kind: roomFigure(kind, 1),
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
    await _run(() => Api.instance.post('/russian/rooms-admin', payload), 'စားပွဲ ဖွင့်ပြီးပါပြီ');
  }

  // Changing a table: refused by the server while a game is being played there, because its players
  // were dealt in on the terms they were shown.
  Future<void> _edit(Map room, Map settings) async {
    final payload = await _ask(room, settings);
    if (payload == null) return;
    await _run(() => Api.instance.patch('/russian/rooms-admin/${room['id']}', payload), 'စားပွဲ သိမ်းပြီးပါပြီ');
  }

  Future<void> _delete(Map room) async {
    final name = '#${room['id']} ${room['name'] ?? ''}'.trim();
    if (!await confirm(context, 'စားပွဲ ပိတ်မည်',
      message: '$name ကို ပိတ်မလား? ထိုင်ထားသူများ ထွက်ရမည်ဖြစ်ပြီး စားပွဲ ပြန်မပေါ်တော့ပါ။',
      ok: 'ပိတ်မည်', danger: true)) {
      return;
    }
    await _run(() => Api.instance.post('/russian/rooms-admin/${room['id']}/close', {}), 'စားပွဲ ပိတ်ပြီးပါပြီ');
  }

  Widget _roomCard(Map room, Map settings, {required bool house}) => SectionCard(children: [
    Row(children: [
      Expanded(child: Text('#${room['id']} ${room['name'] ?? ''}'.trim(),
        style: const TextStyle(fontWeight: FontWeight.w800))),
      StatusChip(house ? 'အများသုံး' : 'ကစားသမား၏',
        house ? const Color(0xFF7C3AED) : const Color(0xFF0E7490)),
    ]),
    const SizedBox(height: 4),
    Text('${modeLabel(room['mode'])} · ဖဲစီချိန် ${asInt(room['arrange_seconds'])}s'),
    Text('နှုန်း ${asInt(room['top_rate'])}/${asInt(room['middle_rate'])}/${asInt(room['bottom_rate'])}'
      ' · အဆ ${asInt(room['top_trips_times'])}/${asInt(room['quads_times'])}/${asInt(room['straight_flush_times'])}'),
    Text('၁ ကော် ၁င်ရန် ${asInt(room['hold'])} point'
      '${room['mode'] == 'vs_dealer' ? ' · ဒိုင် ${asInt(room['dealer_hold'])} point' : ''}',
      style: TextStyle(color: Colors.grey[700], fontSize: 12.5)),
    Text('ထိုင်ခုံ ${asInt(room['people_count'])}/${asInt(room['seats'])}'
      '${asInt(room['bot_count']) == 0 ? '' : ' · Bot ${asInt(room['bot_count'])}'}'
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
    appBar: AppBar(title: const Text('ရာရှင် (၁၃ ချပ်)')),
    body: Loader<Map<String, dynamic>>(
      key: _loader,
      load: _load,
      builder: (context, data, reload) {
        final settings = data['settings'] as Map;
        final rooms = (data['rooms'] as List).cast<Map>();
        final house = rooms.where((room) => room['kind'] == 'public').toList();
        final players = rooms.where((room) => room['kind'] != 'public').toList();
        return ListView(padding: const EdgeInsets.all(12), children: [
          // Said plainly at the top, because an admin opening a table has to know what their
          // players are and are not playing for.
          Container(
            margin: const EdgeInsets.only(bottom: 10),
            padding: const EdgeInsets.all(10),
            decoration: BoxDecoration(
              color: const Color(0x220E7490),
              borderRadius: BorderRadius.circular(8),
              border: Border.all(color: const Color(0x550E7490)),
            ),
            child: const Text('ဤနှုန်းများအားလုံးသည် အများသုံး စားပွဲများအတွက်သာ သက်ဆိုင်သည်။ '
                'ကစားသမား ကိုယ်ပိုင် စားပွဲများမှာ ဖွင့်သူ သတ်မှတ်သည့် နှုန်းအတိုင်း ရှင်းမည် — '
                'အောက်ပိုင်းရှိ အများဆုံး နှုန်း/အဆ ကိုသာ သူတို့အတွက် သတ်မှတ်နိုင်သည်။',
              style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.bold)),
          ),
          SectionCard(children: [
            Row(children: [
              const Expanded(child: Text('ဂိမ်း Settings', style: TextStyle(fontWeight: FontWeight.w800))),
              StatusChip(settings['enabled'] == true ? 'ဖွင့်ထားသည်' : 'ပိတ်ထားသည်',
                settings['enabled'] == true ? const Color(0xFF059669) : Colors.grey),
            ]),
            const SizedBox(height: 4),
            Text('${modeLabel(settings['mode'])} · ထိုင်ခုံ ${asInt(settings['seats'])} ဦး'),
            Text('ဖဲစီချိန် ${asInt(settings['arrange_seconds'])}s'
              ' · ဖဲဖွင့်ပြ ${asInt(settings['showdown_seconds'])}s'
              ' · ဒိုင်ဖမ်းခွင့် ${asInt(settings['lock_after_seconds'])}s'),
            Text(wheelLabel(settings['wheel'])),
            Text('နှုန်း ${asInt(settings['top_rate'])}/${asInt(settings['middle_rate'])}/${asInt(settings['bottom_rate'])}'
              ' · အဆ ${asInt(settings['top_trips_times'])}/${asInt(settings['quads_times'])}/${asInt(settings['straight_flush_times'])}'),
            Text('အကောက် ${asInt(settings['fee_percent'])}%'
              ' · ကစားသမားစားပွဲ အများဆုံး: နှုန်း ${asInt(settings['rate_max'])} · အဆ ${asInt(settings['times_max'])}'),
            const SizedBox(height: 6),
            OutlinedButton.icon(onPressed: saving ? null : () => _editSettings(settings),
              icon: const Icon(Icons.tune, size: 18), label: const Text('Settings ပြင်မည်')),
          ]),
          const Padding(padding: EdgeInsets.fromLTRB(4, 12, 4, 6), child: Text(
            'အလှည့်ကျ ချရန် မလိုသော ကစားနည်း — ဖဲ ၁၃ ချပ်စီ ဝေပြီး အားလုံး တစ်ပြိုင်နက် '
            'အပေါ် ၃ ချပ် / အလယ် ၅ ချပ် / အောက် ၅ ချပ် ခွဲစီရသည်။ အပေါ် ≤ အလယ် ≤ အောက် မဖြစ်ပါက ဖဲပျက်မည်။ '
            'အပေါ် ၃ ချပ်တွင် စထရိတ်နှင့် ဖလပ် မရှိပါ။ မတင်ရသေးသူကို ချိန်ပြည့်လျှင် ကွန်ပျူတာက စီပေးမည်။',
            style: TextStyle(fontSize: 12.5))),
          Row(children: [
            const Expanded(child: Text('အများသုံး စားပွဲများ', style: TextStyle(fontWeight: FontWeight.w800))),
            FilledButton.icon(onPressed: saving ? null : () => _open(settings),
              icon: const Icon(Icons.add, size: 18), label: const Text('စားပွဲအသစ်')),
          ]),
          const SizedBox(height: 6),
          if (house.isEmpty) const Padding(padding: EdgeInsets.only(bottom: 8),
            child: Text('အများသုံး စားပွဲ မရှိသေးပါ — "စားပွဲအသစ်" ကို နှိပ်ပါ။ '
                'အများသုံး စားပွဲတွင် Bot များ ထိုင်ပေးထားမည်ဖြစ်သဖြင့် ကစားသမား တစ်ဦးတည်း ဝင်လည်း ကစားနိုင်သည်။')),
          for (final room in house) _roomCard(room, settings, house: true),
          const Padding(padding: EdgeInsets.fromLTRB(4, 12, 4, 6),
            child: Text('ကစားသမား ဖွင့်ထားသော စားပွဲများ', style: TextStyle(fontWeight: FontWeight.w800))),
          if (players.isEmpty) const Text('ကစားသမား ဖွင့်ထားသော စားပွဲ မရှိပါ'),
          for (final room in players) _roomCard(room, settings, house: false),
          ClosedGameRooms(game: 'russian', revision: revision),
        ]);
      },
    ),
  );
}
