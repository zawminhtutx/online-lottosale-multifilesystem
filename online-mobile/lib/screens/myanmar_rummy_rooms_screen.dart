import 'package:flutter/material.dart';
import '../services/api.dart';
import 'game_rooms_shell.dart';
import 'myanmar_rummy_table_screen.dart';

class MyanmarRummyRoomsScreen extends StatefulWidget {
  const MyanmarRummyRoomsScreen({super.key});
  @override
  State<MyanmarRummyRoomsScreen> createState() => _MyanmarRummyRoomsScreenState();
}

class _MyanmarRummyRoomsScreenState extends State<MyanmarRummyRoomsScreen> {
  List rooms = const [];
  Map? policy;
  Map rent = const {};
  String? error;
  bool loading = true, busy = false;

  @override
  void initState() { super.initState(); _load(); }
  Future<void> _load() async {
    try {
      final features = await Api.instance.get('/myanmar-rummy/features') as Map;
      final list = await Api.instance.get('/myanmar-rummy/rooms') as List;
      if (mounted) setState(() { policy = features['policy'] as Map; rent = features['rent'] as Map? ?? const {}; rooms = list; error = null; loading = false; });
    } catch (e) {
      if (mounted) setState(() { error = e is ApiException && e.status == 404 ? 'ပိုကာကို ဖွင့်မထားသေးပါ။' : '$e'; loading = false; });
    }
  }

  Future<void> _open(Map room) async {
    if (busy) return;
    setState(() => busy = true);
    try {
      if (room['joined'] != true) await Api.instance.post('/myanmar-rummy/rooms/${room['id']}/join');
      if (mounted) await Navigator.push(context, MaterialPageRoute(builder: (_) => MyanmarRummyTableScreen(roomId: (room['id'] as num).toInt())));
      if (mounted) GameRoomsShell.lockPortrait();
    } catch (e) { if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e'))); }
    finally { if (mounted) { setState(() => busy = false); await _load(); } }
  }

  Future<void> _create() async {
    final name = TextEditingController();
    final fee = TextEditingController(text: '0');
    final rate = TextEditingController(text: '0');
    final allowed = ((policy?['loneCards'] as Map?)?['allowedFaces'] as List? ?? const []).whereType<Map>().toList();
    final selected = <int>{for (var i = 0; i < allowed.length; i++) i};
    var jokers = (policy?['loneCards'] as Map?)?['allowJokers'] == true;
    var seats = 3;
    var rentHours = 1;
    var pure = true, allowAllJokers = false;
    var jokerLimit = 2;
    final result = await showDialog<Map>(context: context, builder: (context) => StatefulBuilder(builder: (context, update) => AlertDialog(
      title: const Text('ပိုကာ စားပွဲဖွင့်မည်'),
      content: SingleChildScrollView(child: Column(mainAxisSize: MainAxisSize.min, children: [
        DropdownButtonFormField<int>(initialValue: rentHours, decoration: InputDecoration(labelText: 'အခန်းအချိန် (တစ်နာရီ ${rent['hour_price'] ?? 0} point)'),
          items: [for (var n = 1; n <= 24; n++) DropdownMenuItem(value: n, child: Text('$n နာရီ — ${n * ((rent['hour_price'] as num?)?.toInt() ?? 0)} point'))],
          onChanged: (v) => update(() => rentHours = v ?? 1)),
        TextField(controller: name, decoration: const InputDecoration(labelText: 'စားပွဲအမည်')),
        TextField(controller: fee, keyboardType: TextInputType.number, decoration: InputDecoration(labelText: 'ဂိမ်းကြေး (အများဆုံး ${policy?['maxGameFee']})')),
        TextField(controller: rate, keyboardType: TextInputType.number, decoration: InputDecoration(labelText: 'လုံးဖဲတစ်လုံးနှုန်း (အများဆုံး ${policy?['maxLoneRate']})')),
        DropdownButtonFormField<int>(initialValue: seats, decoration: const InputDecoration(labelText: 'ကစားအိမ်'),
          items: [for (final n in [3, 4, 5]) DropdownMenuItem(value: n, child: Text('$n'))], onChanged: (v) => update(() => seats = v ?? 3)),
        DropdownButtonFormField<int>(initialValue: jokerLimit, decoration: const InputDecoration(labelText: 'ဖဲအုပ်တစ်အုပ်ရှိ Joker အများဆုံး'),
          items: [for (final n in [0, 1, 2, 3, 4]) DropdownMenuItem(value: n, child: Text('$n'))], onChanged: (v) => update(() => jokerLimit = v ?? 2)),
        SwitchListTile(dense: true, title: const Text('Pure sequence လိုအပ်သည်'), value: pure, onChanged: (v) => update(() => pure = v)),
        SwitchListTile(dense: true, title: const Text('Joker သာပါသော ဖဲအုပ်ခွင့်ပြုသည်'), value: allowAllJokers, onChanged: (v) => update(() => allowAllJokers = v)),
        const Text('စားဖဲနှင့် အောက်အိမ်စားဖဲတူကို စည်းကမ်းအတိုင်း စစ်ဆေးပါမည်။'),
        for (var i = 0; i < allowed.length; i++) CheckboxListTile(dense: true, value: selected.contains(i),
          title: Text('${allowed[i]['rank']} ${allowed[i]['suit']}'), onChanged: (value) => update(() { if (value == true) { selected.add(i); } else { selected.remove(i); } })),
        if ((policy?['loneCards'] as Map?)?['allowJokers'] == true)
          CheckboxListTile(dense: true, value: jokers, title: const Text('Joker လုံးဖဲ'), onChanged: (value) => update(() => jokers = value == true)),
      ])),
      actions: [TextButton(onPressed: () => Navigator.pop(context), child: const Text('မလုပ်တော့ပါ')),
        FilledButton(onPressed: () {
          final amount = int.tryParse(fee.text), loneRate = int.tryParse(rate.text);
          if (name.text.trim().isEmpty || amount == null || loneRate == null || amount < 0 || loneRate < 0 ||
              amount > (policy?['maxGameFee'] as num? ?? 0) || loneRate > (policy?['maxLoneRate'] as num? ?? 0)) { return; }
          Navigator.pop(context, {'name': name.text.trim(), 'seats': seats, 'rent_hours': rentHours,
            'rent_price': (rent['hour_price'] as num?)?.toInt() ?? 0, 'settings': {
            'gameFee': amount, 'loneRate': loneRate, 'loneCards': {'faces': selected.map((i) => allowed[i]).toList(), 'includeJokers': jokers},
            'requirePure': pure, 'allowAllJokers': allowAllJokers,
            'maxJokersPerMeld': jokerLimit, 'allowDiscardDrawn': false,
          }});
        }, child: const Text('ဖွင့်မည်'))],
    )));
    name.dispose(); fee.dispose(); rate.dispose();
    if (result == null || !mounted) return;
    try {
      final room = await Api.instance.post('/myanmar-rummy/rooms', result) as Map;
      await _open({...room, 'joined': true});
    } catch (e) { if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e'))); }
  }

  @override
  Widget build(BuildContext context) {
    final publicRooms = rooms.whereType<Map>().where((r) => r['kind'] == 'public').toList();
    final privateRooms = rooms.whereType<Map>().where((r) => r['kind'] != 'public').toList();
    return GameRoomsShell(
      title: 'ပိုကာ စားပွဲများ',
      actions: [IconButton(onPressed: _load, icon: const Icon(Icons.refresh), color: Colors.white)],
      body: loading
          ? const Center(child: CircularProgressIndicator(color: Colors.white))
          : error != null
              ? Center(child: Text(error!, style: const TextStyle(color: Colors.white70)))
              : ListView(
                  padding: const EdgeInsets.fromLTRB(12, 8, 12, 24),
                  children: [
                    if (policy != null)
                      GameRoomActionTile(
                        image: GameRoomsShell.createIcon,
                        title: 'စားပွဲဖွင့်မည်',
                        subtitle: 'ကိုယ်ပိုင် ပိုကာ စားပွဲ ဖန်တီးမည်',
                        color: const Color(0xffc9a227),
                        enabled: !busy,
                        onTap: _create,
                      ),
                    const GameRoomSectionTitle('အများသုံး အခန်းများ'),
                    if (publicRooms.isEmpty)
                      const GameRoomListCard(title: 'အများသုံး စားပွဲ မရှိသေးပါ', subtitle: 'Admin က ဖွင့်မှ ပေါ်မည်', image: GameRoomsShell.publicIcon),
                    for (final room in publicRooms) _roomCard(room),
                    const GameRoomSectionTitle('ဖန်တီးထားသော စားပွဲများ'),
                    if (privateRooms.isEmpty)
                      const GameRoomListCard(title: 'စားပွဲ မရှိသေးပါ', subtitle: 'အပေါ်က စားပွဲဖွင့်မည် ကို နှိပ်ပါ', image: GameRoomsShell.createIcon),
                    for (final room in privateRooms) _roomCard(room),
                  ],
                ),
    );
  }

  Widget _roomCard(Map room) {
    final settings = room['settings'] as Map? ?? const {};
    final public = room['kind'] == 'public';
    return GameRoomListCard(
      image: public ? GameRoomsShell.publicIcon : GameRoomsShell.createIcon,
      title: '${room['name']}',
      subtitle: '${room['player_count']}/${room['seats']} ဦး • ဂိမ်းကြေး ${settings['gameFee']} • လုံးဖဲ ${settings['loneRate']}',
      trailing: const Icon(Icons.chevron_right, color: Colors.white70),
      onTap: () => _open(room),
    );
  }
}
