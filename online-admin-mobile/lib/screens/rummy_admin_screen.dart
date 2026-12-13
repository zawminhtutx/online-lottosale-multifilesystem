import 'package:flutter/material.dart';
import '../widgets/closed_game_rooms.dart';
import '../services/api.dart';

const _suits = {'diamonds': '♦', 'clubs': '♣', 'hearts': '♥', 'spades': '♠'};
const _ranks = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
String _faceKey(Map face) => '${face['suit']}:${face['rank']}';
List<Map<String, String>> _faces(Set<String> selected) => [
  for (final suit in _suits.keys)
    for (final rank in _ranks)
      if (selected.contains('$suit:$rank')) {'suit': suit, 'rank': rank},
];

class RummyAdminScreen extends StatefulWidget {
  const RummyAdminScreen({super.key});
  @override
  State<RummyAdminScreen> createState() => _RummyAdminScreenState();
}

class _RummyAdminScreenState extends State<RummyAdminScreen> {
  Map? settings;
  List rooms = [];
  String? error;
  bool busy = false;
  int revision = 0;

  @override
  void initState() { super.initState(); _load(); }

  Future<void> _load() async {
    try {
      final values = await Future.wait([Api.instance.get('/myanmar-rummy/settings'), Api.instance.get('/myanmar-rummy/rooms-admin')]);
      if (mounted) setState(() { settings = values[0] as Map; rooms = values[1] as List; error = null; });
    } catch (e) { if (mounted) setState(() => error = '$e'); }
  }

  Future<void> _run(Future<dynamic> Function() action, [String done = 'သိမ်းပြီးပါပြီ']) async {
    if (busy) return;
    setState(() => busy = true);
    try {
      await action();
      if (mounted) setState(() => revision++);
      await _load();
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(done)));
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
    } finally { if (mounted) setState(() => busy = false); }
  }

  Future<void> _editSettings() async {
    final current = settings!;
    final policy = current['policy'] as Map;
    final lone = policy['loneCards'] as Map;
    var enabled = current['enabled'] == true;
    var jokers = lone['allowJokers'] == true;
    final selected = ((lone['allowedFaces'] as List).cast<Map>()).map(_faceKey).toSet();
    final fee = TextEditingController(text: '${policy['maxGameFee']}');
    final rate = TextEditingController(text: '${policy['maxLoneRate']}');
    final houseFee = TextEditingController(text: '${(current['house_fee_percent'] as num?)?.toInt() ?? 5}');
    final result = await showDialog<Map<String, dynamic>>(context: context, builder: (ctx) => StatefulBuilder(
      builder: (ctx, update) => AlertDialog(
        title: const Text('ပိုကာ Settings'),
        content: SingleChildScrollView(child: Column(mainAxisSize: MainAxisSize.min, children: [
          const Align(alignment: Alignment.centerLeft, child: Text(
            'အကောက် ပြောင်းလဲမှုသည် နောက်ပွဲမှ အသက်ဝင်မည်။ လက်ရှိတွင် ငွေသုံးကစားခြင်းကို wallet gate ဖြင့် ထိန်းချုပ်ထားသည်။',
            style: TextStyle(fontSize: 12, color: Colors.black54))),
          SwitchListTile(title: const Text('ပိုကာ ဖွင့်မည်'), value: enabled, onChanged: (v) => update(() => enabled = v)),
          TextField(controller: houseFee, keyboardType: TextInputType.number, decoration: const InputDecoration(
            labelText: 'အကောက် (%)',
            suffixText: '%',
            helperText: 'နိုင်သူ၏ အနိုင်ငွေမှ ကောက်မည် — ပုံမှန် ၅% (admin သာ)',
          )),
          TextField(controller: fee, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'ဂိမ်းကြေး အများဆုံး')),
          TextField(controller: rate, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'လုံးဖဲနှုန်း အများဆုံး')),
          SwitchListTile(title: const Text('Joker လုံးဖဲ ခွင့်ပြုမည်'), value: jokers, onChanged: (v) => update(() => jokers = v)),
          const Text('ရွေးချယ်ခွင့်ရှိသည့် လုံးဖဲများ'),
          Wrap(spacing: 4, children: [for (final suit in _suits.keys) for (final rank in _ranks)
            FilterChip(label: Text('$rank${_suits[suit]}'), selected: selected.contains('$suit:$rank'),
              onSelected: (v) => update(() { if (v) { selected.add('$suit:$rank'); } else { selected.remove('$suit:$rank'); } }))]),
        ])),
        actions: [TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('ပယ်ဖျက်')),
          FilledButton(onPressed: () {
            final a = int.tryParse(fee.text); final b = int.tryParse(rate.text);
            final h = int.tryParse(houseFee.text);
            if (a == null || b == null || a < 0 || b < 0 || a > 10000000 || b > 10000000) {
              ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('နှုန်းထားကို ၀ မှ ၁၀,၀၀၀,၀၀၀ အတွင်း ထည့်ပါ'))); return;
            }
            if (h == null || h < 0 || h > 100) {
              ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('အကောက်ကို ၀ မှ ၁၀၀ % အတွင်း ထည့်ပါ'))); return;
            }
            Navigator.pop(ctx, {'enabled': enabled, 'house_fee_percent': h, 'policy': {'maxGameFee': a, 'maxLoneRate': b,
              'loneCards': {'allowedFaces': _faces(selected), 'allowJokers': jokers}}});
          }, child: const Text('သိမ်းမည်'))],
      )));
    fee.dispose(); rate.dispose(); houseFee.dispose();
    if (result != null && mounted) {
      await _run(() => Api.instance.put('/myanmar-rummy/settings', result),
          'ပိုကာ settings သိမ်းပြီး — အကောက်သည် နောက်ပွဲမှ အသက်ဝင်မည်');
    }
  }

  Future<void> _newRoom() async {
    final policy = settings!['policy'] as Map;
    final lone = policy['loneCards'] as Map;
    final selected = ((lone['allowedFaces'] as List).cast<Map>()).map(_faceKey).toSet();
    var seats = 4, maxJokers = 1, minPureRuns = 1;
    var allJokers = false, wrongShowContinues = true, includeJokers = lone['allowJokers'] == true;
    final name = TextEditingController(); final fee = TextEditingController(text: '0'); final rate = TextEditingController(text: '0');
    final result = await showDialog<Map<String, dynamic>>(context: context, builder: (ctx) => StatefulBuilder(
      builder: (ctx, update) => AlertDialog(
        title: const Text('ပိုကာ စားပွဲအသစ်'),
        content: SingleChildScrollView(child: Column(mainAxisSize: MainAxisSize.min, children: [
          TextField(controller: name, maxLength: 60, decoration: const InputDecoration(labelText: 'စားပွဲအမည်')),
          DropdownButtonFormField<int>(initialValue: seats, decoration: const InputDecoration(labelText: 'ကစားသမားအရေအတွက်'),
            items: [for (final n in [3, 4, 5, 6]) DropdownMenuItem(value: n, child: Text('$n'))], onChanged: (v) => update(() => seats = v!)),
          TextField(controller: fee, keyboardType: TextInputType.number, decoration: InputDecoration(labelText: 'ဂိမ်းကြေး (အများဆုံး ${policy['maxGameFee']})')),
          TextField(controller: rate, keyboardType: TextInputType.number, decoration: InputDecoration(labelText: 'လုံးဖဲနှုန်း (အများဆုံး ${policy['maxLoneRate']})')),
          DropdownButtonFormField<int>(initialValue: maxJokers, decoration: const InputDecoration(labelText: 'တစ်အုပ်ရှိ Joker အများဆုံး'),
            items: [for (final n in [0, 1, 2, 3, 4]) DropdownMenuItem(value: n, child: Text('$n'))], onChanged: (v) => update(() => maxJokers = v!)),
          DropdownButtonFormField<int>(initialValue: minPureRuns, decoration: const InputDecoration(labelText: 'Pure sequence အရေအတွက်'),
            items: const [DropdownMenuItem(value: 1, child: Text('၁ ခု')), DropdownMenuItem(value: 2, child: Text('၂ ခု'))],
            onChanged: (v) => update(() => minPureRuns = v!)),
          SwitchListTile(title: const Text('Joker သာပါသောအုပ် ခွင့်ပြုမည်'), value: allJokers, onChanged: (v) => update(() => allJokers = v)),
          SwitchListTile(title: const Text('မှားပိတ်သူချန်ပြီး ဆက်ကစား'), value: wrongShowContinues, onChanged: (v) => update(() => wrongShowContinues = v)),
          const Text('Pure sequence မဖြစ်မနေ လိုအပ်သည်။ အောက်အိမ်စားဖဲနှင့် နံပါတ်တူဖဲများကို စည်းကမ်းအတိုင်း စစ်ဆေးပါမည်။'),
          SwitchListTile(title: const Text('Joker လုံးဖဲ'), value: includeJokers, onChanged: lone['allowJokers'] == true ? (v) => update(() => includeJokers = v) : null),
          const Text('ဤစားပွဲရှိ လုံးဖဲများ'),
          Wrap(spacing: 4, children: [for (final face in (lone['allowedFaces'] as List).cast<Map>())
            FilterChip(label: Text('${face['rank']}${_suits[face['suit']]}'), selected: selected.contains(_faceKey(face)),
              onSelected: (v) => update(() { if (v) { selected.add(_faceKey(face)); } else { selected.remove(_faceKey(face)); } }))]),
        ])),
        actions: [TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('ပယ်ဖျက်')),
          FilledButton(onPressed: () {
            final a = int.tryParse(fee.text); final b = int.tryParse(rate.text);
            if (name.text.trim().isEmpty || a == null || b == null || a < 0 || b < 0 || a > (policy['maxGameFee'] as num) || b > (policy['maxLoneRate'] as num)) {
              ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('အမည်နှင့် နှုန်းထားများကို မှန်ကန်စွာ ထည့်ပါ'))); return;
            }
            Navigator.pop(ctx, {'name': name.text.trim(), 'seats': seats, 'settings': {'gameFee': a, 'loneRate': b,
              'loneCards': {'faces': _faces(selected), 'includeJokers': includeJokers}, 'requirePure': true,
              'allowAllJokers': allJokers, 'maxJokersPerMeld': maxJokers, 'minPureRuns': minPureRuns,
              'wrongShowContinues': wrongShowContinues, 'allowDiscardDrawn': true}});
          }, child: const Text('ဖွင့်မည်'))],
      )));
    name.dispose(); fee.dispose(); rate.dispose();
    if (result != null && mounted) await _run(() => Api.instance.post('/myanmar-rummy/rooms-admin', result));
  }

  Future<void> _close(Map room) async {
    final ok = await showDialog<bool>(context: context, builder: (ctx) => AlertDialog(
      title: const Text('စားပွဲပိတ်မည်'), content: Text('${room['name']} ကို ပိတ်မလား?'),
      actions: [TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('မပိတ်ပါ')),
        FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('ပိတ်မည်'))]));
    if (ok == true && mounted) await _run(() => Api.instance.post('/myanmar-rummy/rooms-admin/${room['id']}/close', {}));
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('ပိုကာ'), actions: [IconButton(onPressed: busy || settings == null ? null : _editSettings, icon: const Icon(Icons.settings), tooltip: 'Settings')]),
    floatingActionButton: FloatingActionButton.extended(onPressed: busy || settings == null ? null : _newRoom, icon: const Icon(Icons.add), label: const Text('စားပွဲအသစ်')),
    body: settings == null ? Center(child: error == null ? const CircularProgressIndicator() : TextButton(onPressed: _load, child: Text('$error — ပြန်စမ်းမည်')))
      : RefreshIndicator(onRefresh: _load, child: ListView(padding: const EdgeInsets.fromLTRB(16, 12, 16, 90), children: [
          ListTile(title: const Text('ပိုကာ Settings'), subtitle: Text(settings!['enabled'] == true ? 'ဖွင့်ထားသည်' : 'ပိတ်ထားသည်'),
            trailing: const Icon(Icons.chevron_right), onTap: busy ? null : _editSettings),
          for (final kind in ['public', 'private']) ...[
            Padding(padding: const EdgeInsets.only(top: 16, bottom: 8), child: Text(kind == 'public' ? 'အများသုံး စားပွဲများ' : 'ကစားသမား စားပွဲများ', style: Theme.of(context).textTheme.titleMedium)),
            if (!rooms.any((r) => r['kind'] == kind)) const Text('စားပွဲ မရှိသေးပါ'),
            for (final room in rooms.where((r) => r['kind'] == kind)) Card(child: ListTile(
              title: Text('${room['name']} (#${room['id']})'),
              subtitle: Text('${room['player_count']}/${room['seats']} ဦး · ဂိမ်းကြေး ${room['settings']['gameFee']} · လုံးဖဲ ${room['settings']['loneRate']}\n${room['playing'] == 1 || room['playing'] == true ? 'ကစားနေသည်' : 'စောင့်ဆိုင်းနေသည်'}'),
              trailing: IconButton(icon: const Icon(Icons.close), tooltip: 'စားပွဲပိတ်မည်', onPressed: busy ? null : () => _close(room as Map)),
            )),
          ],
          ClosedGameRooms(game: 'rummy', revision: revision),
        ])),
  );
}
