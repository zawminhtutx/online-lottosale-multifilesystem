import 'package:flutter/material.dart';

import '../services/api.dart';
import '../services/format.dart';
import '../widgets/common.dart';
import '../widgets/closed_game_rooms.dart';

/// ဘူကြီး admin: enable game, set ထိုးကြေး min/max, open/edit public rooms.
class BoogyiScreen extends StatefulWidget {
  const BoogyiScreen({super.key});
  @override
  State<BoogyiScreen> createState() => _BoogyiScreenState();
}

class _BoogyiScreenState extends State<BoogyiScreen> {
  final _loader = GlobalKey<LoaderState<Map<String, dynamic>>>();
  bool saving = false;
  int revision = 0;

  Future<Map<String, dynamic>> _load() async {
    final settings = Map<String, dynamic>.from(await Api.instance.get('/boogyi/settings') as Map);
    final rooms = await Api.instance.get('/boogyi/rooms-admin') as List;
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

  Future<void> _editSettings(Map settings) async {
    final betMin = TextEditingController(text: '${asInt(settings['bet_min'])}');
    final betMax = TextEditingController(text: '${asInt(settings['bet_max'])}');
    final seats = TextEditingController(text: '${asInt(settings['seats'])}');
    final arrangeSeconds = TextEditingController(text: '${asInt(settings['arrange_seconds'])}');
    final bankerAskSeconds = TextEditingController(text: '${asInt(settings['banker_ask_seconds'])}');
    final bettingSeconds = TextEditingController(text: '${asInt(settings['betting_seconds'])}');
    final showdownSeconds = TextEditingController(text: '${asInt(settings['showdown_seconds'])}');
    final feePercent = TextEditingController(text: '${asInt(settings['fee_percent'] ?? 5)}');
    final suitOrPair = TextEditingController(text: '${asInt(settings['suit_or_pair_times'] ?? 2)}');
    final suitedFive = TextEditingController(text: '${asInt(settings['suited_five_times'] ?? 5)}');
    final buLay = TextEditingController(text: '${asInt(settings['bu_lay_times'] ?? 3)}');
    final boogyiTimes = TextEditingController(text: '${asInt(settings['boogyi_times'] ?? 5)}');
    var enabled = settings['enabled'] == true;
    final save = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(builder: (ctx, setLocal) => AlertDialog(
        title: const Text('ဘူကြီး Settings'),
        content: SingleChildScrollView(child: Column(mainAxisSize: MainAxisSize.min, children: [
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            value: enabled,
            onChanged: (value) => setLocal(() => enabled = value),
            title: const Text('ကစားသမားများအတွက် ဖွင့်မည်'),
            subtitle: const Text('ပိတ်ထားပါက user app တွင် ဘူကြီး စားပွဲများ မပေါ်ပါ'),
          ),
          TextField(controller: seats, keyboardType: TextInputType.number,
            decoration: const InputDecoration(labelText: 'ပုံမှန် ထိုင်ခုံ (၂–၆)')),
          TextField(controller: betMin, keyboardType: TextInputType.number,
            decoration: const InputDecoration(labelText: 'ထိုးကြေး အနည်းဆုံး (point)')),
          TextField(controller: betMax, keyboardType: TextInputType.number,
            decoration: const InputDecoration(labelText: 'ထိုးကြေး အများဆုံး (point)',
              helperText: 'ကစားသမား chip ရွေးရာ ဤအပိုင်းအခြားအတွင်း')),
          TextField(controller: arrangeSeconds, keyboardType: TextInputType.number,
            decoration: const InputDecoration(labelText: 'ဖဲစီချိန် (စက္ကန့်)')),
          TextField(controller: bankerAskSeconds, keyboardType: TextInputType.number,
            decoration: const InputDecoration(labelText: 'ဒိုင်မေးချိန် (စက္ကန့်)')),
          TextField(controller: bettingSeconds, keyboardType: TextInputType.number,
            decoration: const InputDecoration(labelText: 'လောင်းချိန် (စက္ကန့်)')),
          TextField(controller: showdownSeconds, keyboardType: TextInputType.number,
            decoration: const InputDecoration(labelText: 'ရလဒ်ပြချိန် (စက္ကန့်)')),
          TextField(controller: feePercent, keyboardType: TextInputType.number,
            decoration: const InputDecoration(
              labelText: 'အကောက် (%)',
              suffixText: '%',
              helperText: 'နိုင်သူ၏ အနိုင်ငွေမှ ကောက်မည် — ပုံမှန် ၅%',
            )),
          const SizedBox(height: 8),
          const Align(alignment: Alignment.centerLeft, child: Text('လျော်ငွေ အဆ',
            style: TextStyle(fontWeight: FontWeight.w700))),
          const Text('ပြောင်းလဲမှုသည် ပွဲအသစ်မှ စ၍ သက်ရောက်မည်။',
            style: TextStyle(color: Colors.black54, fontSize: 12.5)),
          TextField(controller: suitOrPair, keyboardType: TextInputType.number,
            decoration: const InputDecoration(labelText: 'အပွင့်တူ အပေါ်၂ / ကပ် အဆ', helperText: 'ပုံမှန် ၂ ဆ')),
          TextField(controller: suitedFive, keyboardType: TextInputType.number,
            decoration: const InputDecoration(labelText: 'အပွင့်တူ အပေါ်၂+အောက်၃ အဆ', helperText: 'ပုံမှန် ၅ ဆ')),
          TextField(controller: buLay, keyboardType: TextInputType.number,
            decoration: const InputDecoration(labelText: 'ဘူးလေး အဆ', helperText: 'ပုံမှန် ၃ ဆ')),
          TextField(controller: boogyiTimes, keyboardType: TextInputType.number,
            decoration: const InputDecoration(labelText: 'ဘူကြီး အဆ', helperText: 'ပုံမှန် ၅ ဆ')),
        ])),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('မလုပ်တော့ပါ')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('သိမ်းမည်')),
        ],
      )),
    );
    if (save != true) return;
    await _run(() => Api.instance.put('/boogyi/settings', {
      'enabled': enabled,
      'seats': int.tryParse(seats.text.trim()) ?? 6,
      'bet_min': int.tryParse(betMin.text.trim()) ?? 100,
      'bet_max': int.tryParse(betMax.text.trim()) ?? 10000,
      'arrange_seconds': int.tryParse(arrangeSeconds.text.trim()) ?? 30,
      'banker_ask_seconds': int.tryParse(bankerAskSeconds.text.trim()) ?? 15,
      'betting_seconds': int.tryParse(bettingSeconds.text.trim()) ?? 20,
      'showdown_seconds': int.tryParse(showdownSeconds.text.trim()) ?? 8,
      'fee_percent': int.tryParse(feePercent.text.trim()) ?? 5,
      'suit_or_pair_times': int.tryParse(suitOrPair.text.trim()) ?? 2,
      'suited_five_times': int.tryParse(suitedFive.text.trim()) ?? 5,
      'bu_lay_times': int.tryParse(buLay.text.trim()) ?? 3,
      'boogyi_times': int.tryParse(boogyiTimes.text.trim()) ?? 5,
    }), 'ဘူကြီး settings သိမ်းပြီး — အများသုံးတွင် နောက်ပွဲမှ အသက်ဝင်မည်');
  }

  Future<Map<String, Object?>?> _ask(Map? room, Map settings) async {
    final name = TextEditingController(text: '${room?['name'] ?? ''}');
    final betMin = TextEditingController(text: '${asInt(room?['bet_min'] ?? settings['bet_min'])}');
    final betMax = TextEditingController(text: '${asInt(room?['bet_max'] ?? settings['bet_max'])}');
    var seats = room == null ? asInt(settings['seats']) : asInt(room['seats']);
    if (seats < 2 || seats > 6) seats = 6;
    return showDialog<Map<String, Object?>>(
      context: context,
      builder: (ctx) => StatefulBuilder(builder: (ctx, setLocal) => AlertDialog(
        title: Text(room == null ? 'အများသုံး စားပွဲ ဖွင့်မည်' : 'စားပွဲ #${room['id']} ပြင်မည်'),
        content: SingleChildScrollView(child: Column(mainAxisSize: MainAxisSize.min, children: [
          TextField(controller: name, maxLength: 60,
            decoration: const InputDecoration(labelText: 'စားပွဲအမည်', hintText: 'ဥပမာ: ဘူကြီး ၁')),
          DropdownButtonFormField<int>(
            initialValue: seats,
            decoration: const InputDecoration(labelText: 'ထိုင်ခုံ'),
            items: [for (var n = 2; n <= 6; n++) DropdownMenuItem(value: n, child: Text('$n ဦး'))],
            onChanged: (value) { if (value != null) setLocal(() => seats = value); },
          ),
          TextField(controller: betMin, keyboardType: TextInputType.number,
            decoration: InputDecoration(labelText: 'ထိုးကြေး အနည်းဆုံး',
              helperText: 'admin ceiling ${asInt(settings['bet_max'])}')),
          TextField(controller: betMax, keyboardType: TextInputType.number,
            decoration: InputDecoration(labelText: 'ထိုးကြေး အများဆုံး',
              helperText: 'admin ceiling ${asInt(settings['bet_max'])}')),
        ])),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('မလုပ်တော့ပါ')),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, <String, Object?>{
              'seats': seats,
              'bet_min': int.tryParse(betMin.text.trim()) ?? 100,
              'bet_max': int.tryParse(betMax.text.trim()) ?? 10000,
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
    await _run(() => Api.instance.post('/boogyi/rooms-admin', payload), 'စားပွဲ ဖွင့်ပြီးပါပြီ');
  }

  Future<void> _edit(Map room, Map settings) async {
    final payload = await _ask(room, settings);
    if (payload == null) return;
    await _run(() => Api.instance.patch('/boogyi/rooms-admin/${room['id']}', payload), 'စားပွဲ သိမ်းပြီးပါပြီ');
  }

  Future<void> _delete(Map room) async {
    final name = '#${room['id']} ${room['name'] ?? ''}'.trim();
    if (!await confirm(context, 'စားပွဲ ပိတ်မည်',
      message: '$name ကို ပိတ်မလား? ထိုင်ထားသူများ ထွက်ရမည်ဖြစ်ပြီး စားပွဲ ပြန်မပေါ်တော့ပါ။',
      ok: 'ပိတ်မည်', danger: true)) {
      return;
    }
    await _run(() => Api.instance.post('/boogyi/rooms-admin/${room['id']}/close', {}), 'စားပွဲ ပိတ်ပြီးပါပြီ');
  }

  Widget _roomCard(Map room, Map settings, {required bool house}) => SectionCard(children: [
    Row(children: [
      Expanded(child: Text('#${room['id']} ${room['name'] ?? ''}'.trim(),
        style: const TextStyle(fontWeight: FontWeight.w800))),
      StatusChip(house ? 'အများသုံး' : 'ကစားသမား၏',
        house ? const Color(0xFF7C3AED) : const Color(0xFF0E7490)),
    ]),
    const SizedBox(height: 4),
    Text('ထိုးကြေး ${asInt(room['bet_min'])}–${asInt(room['bet_max'])} point'),
    Text('ထိုင်ခုံ ${asInt(room['people_count'])}/${asInt(room['seats'])}'
      '${asInt(room['bot_count']) > 0 ? ' · Bot ${asInt(room['bot_count'])}' : ''}'
      ' · ${room['playing'] == true ? 'ကစားနေသည်' : 'အလွတ်'}',
      style: TextStyle(color: Colors.grey[700], fontSize: 12.5)),
    Text('ဖွင့်သည့်အချိန် ${dateTime(room['created_at'])}',
      style: TextStyle(color: Colors.grey[600], fontSize: 12)),
    const SizedBox(height: 6),
    Row(children: [
      if (house) ...[
        OutlinedButton.icon(onPressed: saving ? null : () => _edit(room, settings),
          icon: const Icon(Icons.edit_outlined, size: 18), label: const Text('ပြင်မည်')),
        const SizedBox(width: 8),
      ],
      OutlinedButton.icon(
        onPressed: saving ? null : () => _delete(room),
        icon: const Icon(Icons.close, size: 18),
        label: const Text('ပိတ်မည်'),
        style: OutlinedButton.styleFrom(foregroundColor: Colors.red),
      ),
    ]),
  ]);

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('ဘူကြီး')),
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
            Text('ထိုးကြေး ${asInt(settings['bet_min'])}–${asInt(settings['bet_max'])} point'),
            Text('ထိုင်ခုံ ${asInt(settings['seats'])} · ဖဲစီ ${asInt(settings['arrange_seconds'])}s'
              ' · ဒိုင်မေး ${asInt(settings['banker_ask_seconds'])}s'
              ' · လောင်း ${asInt(settings['betting_seconds'])}s'),
            const SizedBox(height: 6),
            OutlinedButton.icon(onPressed: saving ? null : () => _editSettings(settings),
              icon: const Icon(Icons.tune, size: 18), label: const Text('Settings / ထိုးကြေး ပြင်မည်')),
          ]),
          const Padding(padding: EdgeInsets.fromLTRB(4, 12, 4, 6), child: Text(
            'ဒိုင်နှင့်ယှဉ်သော ၅ချပ် ကစားနည်း — ထိုင်ခုံ ၂–၆ သည် real player အတွက်။ '
            'လူတစ်ဦးတည်းဆို bot ဒိုင်၊ လူနှစ်ဦး+ ဆို bot ထွက်ပြီး auto ဒိုင်ရွေးကာ အလျော်အစားလုပ်သည်။ '
            'ထိုးကြေးကို ကစားသမား chip ရွေးသည်၊ admin က min/max သတ်မှတ်သည်။',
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
          ClosedGameRooms(game: 'boogyi', revision: revision),
        ]);
      },
    ),
  );
}
