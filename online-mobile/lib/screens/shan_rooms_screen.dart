import 'dart:async';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../services/api.dart';
import '../services/session.dart';
import 'shan_invite_sheet.dart';
import 'shan_room_detail_screen.dart';

class ShanRoomsScreen extends StatefulWidget {
  const ShanRoomsScreen({super.key});
  @override
  State<ShanRoomsScreen> createState() => _ShanRoomsScreenState();
}

class _ShanRoomsScreenState extends State<ShanRoomsScreen> {
  List<dynamic> rooms = [], invites = [], players = [];
  // The rooms the house keeps open: anybody walks in, no invitation (GET /shan/lobby).
  List<dynamic> lobby = [];
  bool loading = true;
  String? error;
  Timer? _timer;
  // Each of the player's own rooms counts down: the hours were paid for up front and the room shuts
  // itself when they run out. Held as "when it ends" by the phone's clock, worked out from the
  // server's time left, so a phone set to the wrong time still counts down the right number of
  // seconds. A free room (hour price 0) has no clock and is not in here. [_tick] redraws it.
  final Map<int, int> _roomEndsAtMs = {};
  Timer? _tick;
  bool _acting = false;
  bool onlinePublic = false;
  // What opening a room costs: points an hour and the hours on offer (empty while rooms are free).
  Map<String, dynamic> roomRent = const {};
  bool gameAvailable = false;
  int _revision = 0;

  @override
  void initState() {
    super.initState();
    _reload();
    _timer = Timer.periodic(const Duration(seconds: 5), (_) {
      if (mounted && !_acting && ModalRoute.of(context)?.isCurrent == true &&
          WidgetsBinding.instance.lifecycleState == AppLifecycleState.resumed) {
        _reload();
      }
    });
    _tick = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted && _roomEndsAtMs.isNotEmpty) setState(() {});
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    _tick?.cancel();
    super.dispose();
  }

  Future<void> _reload() async {
    final revision = ++_revision;
    try {
      final features = await Api.instance.get('/shan/features') as Map;
      final available = const bool.fromEnvironment('SHAN_LOCAL_GAME') || features['online_public_room'] == true;
      if (!mounted || revision != _revision) return;
      if (!available) {
        setState(() {
          gameAvailable = false;
          onlinePublic = false;
          error = null;
          loading = false;
        });
        return;
      }
      final result = await Future.wait([
        Api.instance.get('/shan/rooms'),
        Api.instance.get('/shan/invites'),
        Api.instance.get('/shan/online'),
        Api.instance.get('/shan/lobby').catchError((_) => <dynamic>[]),
      ]);
      if (!mounted || revision != _revision) return;
      final now = DateTime.now().millisecondsSinceEpoch;
      _roomEndsAtMs
        ..clear()
        ..addEntries((result[0] as List).map((room) {
          final left = (room['time_left_ms'] as num?)?.toInt();
          return left == null ? null : MapEntry(room['id'] as int, now + left);
        }).whereType<MapEntry<int, int>>());
      setState(() {
        rooms = result[0] as List;
        invites = result[1] as List;
        players = result[2] as List;
        lobby = result[3] as List;
        gameAvailable = true;
        onlinePublic = features['online_public_room'] == true;
        roomRent = Map<String, dynamic>.from(features['room_rent'] as Map? ?? const {});
        error = null;
        loading = false;
      });
    } catch (e) {
      if (mounted && revision == _revision) {
        setState(() {
          error = e is ApiException ? e.message : 'စာရင်းရယူ၍မရပါ';
          loading = false;
        });
      }
    }
  }

  Future<void> _action(Future<dynamic> Function() action) async {
    if (_acting) return;
    _acting = true;
    _revision++;
    try {
      await action();
      await _reload();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text('$e')));
      }
    } finally {
      _acting = false;
    }
  }

  // A room is rented by the hour: the points come out of the opener's wallet up front and the room
  // closes itself when the time is up. While the price is zero there is nothing to choose.
  Future<void> _createRoom() async {
    final controller = TextEditingController();
    final price = (roomRent['hour_price'] as num?)?.toInt() ?? 0;
    final options = (roomRent['options'] as List? ?? const []).cast<Map>();
    var hours = options.isEmpty ? 1 : (options.first['hours'] as num).toInt();
    final created = await showDialog<Map<String, Object>>(context: context, builder: (ctx) => StatefulBuilder(builder: (ctx, refresh) => AlertDialog(
      title: const Text('Room ဖွဲ့မည်'),
      content: SingleChildScrollView(child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
        TextField(controller: controller, autofocus: true, maxLength: 60, decoration: const InputDecoration(labelText: 'Room အမည်', hintText: 'Room အမည် ထည့်ပါ')),
        if (price > 0) ...[
          const Text('ဖွင့်ချိန် ရွေးပါ — ပွိုင့်ကို ကြိုတင် ဖြတ်မည်။ နာရီပြည့်ပါက room အလိုအလျောက် ပိတ်ပါမည်။'),
          const SizedBox(height: 8),
          Wrap(spacing: 8, children: [
            for (final option in options)
              ChoiceChip(
                label: Text('${(option['hours'] as num).toInt()} နာရီ · ${(option['points'] as num).toInt()} point'),
                selected: hours == (option['hours'] as num).toInt(),
                onSelected: (_) => refresh(() => hours = (option['hours'] as num).toInt()),
              ),
          ]),
        ] else
          const Text('Room ဖွင့်ခ မရှိပါ — အချိန်ကန့်သတ်ချက်လည်း မရှိပါ။'),
      ])),
      actions: [
        TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('ပယ်ဖျက်')),
        FilledButton(
          onPressed: () {
            final value = controller.text.trim();
            if (value.isEmpty) return;
            Navigator.pop(ctx, {'name': value, if (price > 0) 'hours': hours});
          },
          child: Text(price > 0 ? 'ဖွင့်မည် (${price * hours} point)' : 'ဖွဲ့မည်'),
        ),
      ],
    )));
    if (created != null && mounted) await _action(() => Api.instance.post('/shan/rooms', created));
  }

  // Walking into one of the house's rooms: no invitation, and a hand already in play is watched out.
  Future<void> _enterLobbyRoom(Map room) async {
    final navigator = Navigator.of(context);
    final messenger = ScaffoldMessenger.of(context);
    await _action(() async {
      final joined = await Api.instance.post('/shan/lobby/${room['id']}/join', {}) as Map;
      if (!mounted) return;
      if (joined['wait_for_next_hand'] == true) {
        messenger.showSnackBar(const SnackBar(
          duration: Duration(seconds: 4),
          content: Text('ကစားနေဆဲ လက်တစ်လက် ရှိသည် — ယင်းပြီးဆုံးပြီး နောက်လက်မှ ပါဝင်ကစားနိုင်ပါမည်')));
      }
      await navigator.push(MaterialPageRoute(builder: (_) => ShanRoomDetailScreen(roomId: room['id'] as int, onlinePublic: true)));
    });
  }

  // What a room is, in one line: its type, what the banker has to put up, and the seats left.
  String _lobbyLine(Map room) {
    final normal = room['room_type'] == 'normal';
    final seats = (room['seats'] as num?)?.toInt() ?? 6;
    final taken = (room['member_count'] as num?)?.toInt() ?? 0;
    final stake = normal
        ? 'ဒိုင်တည်ငွေ ${(room['banker_bankroll'] as num?)?.toInt() ?? 0} point'
        : 'ဒိုင်တည်ငွေ — ဒိုင်လုပ်သူ စိတ်ကြိုက်';
    return '${normal ? 'ရိုးရိုး' : 'VIP'} · $stake · ကစားသမား $taken/$seats';
  }

  Future<void> _closeRoom(Map room) async {
    final confirmed = await showDialog<bool>(context: context, builder: (ctx) => AlertDialog(
      title: const Text('Room ဖျက်မည်'), content: Text('${room['name'] ?? 'Room #${room['id']}'} ကို ဖျက်မလား။'),
      actions: [TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('ပယ်ဖျက်')),
        FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('ဖျက်မည်'))],
    ));
    if (confirmed == true && mounted) await _action(() => Api.instance.post('/shan/rooms/${room['id']}/close', {}));
  }

  // ဖိတ်မည်: a username typed in, or one of the players online now (screens/shan_invite_sheet.dart).
  // The online list is the one this screen already reloads every five seconds.
  Future<void> _invite(dynamic room) async {
    final target = await pickShanInvitee(context, online: players);
    if (target == null || !mounted) return;
    await _action(() => Api.instance.post('/shan/rooms/${room['id']}/invites', target.body));
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: const Text('ရှမ်းကိုးမီး Room'),
      actions: [
        IconButton(onPressed: _reload, icon: const Icon(Icons.refresh)),
      ],
    ),
    floatingActionButton: !gameAvailable || error != null ? null : FloatingActionButton.extended(
      onPressed: _createRoom,
      icon: const Icon(Icons.add),
      label: const Text('Room ဖွဲ့မည်'),
    ),
    body: loading
        ? const Center(child: CircularProgressIndicator())
        : error != null
        ? Center(
            child: TextButton(
              onPressed: _reload,
              child: Text('$error — ပြန်စမ်းမည်'),
            ),
          )
        : !gameAvailable
        ? const Center(child: Text('Game Room ကို ဖွင့်မထားသေးပါ။ Admin ထံ ဆက်သွယ်ပါ။'))
        : ListView(
            padding: const EdgeInsets.only(bottom: 90),
            children: [
              if (const bool.fromEnvironment('SHAN_LOCAL_GAME')) ListTile(
                leading: const CircleAvatar(child: Icon(Icons.groups)),
                title: const Text('အများသုံး Room'),
                subtitle: const Text('ဝင်ပြီး ကစားမည်'),
                trailing: const Icon(Icons.chevron_right),
                onTap: () {
                  final navigator = Navigator.of(context);
                  final messenger = ScaffoldMessenger.of(context);
                  _action(() async {
                    final local = const bool.fromEnvironment('SHAN_LOCAL_GAME');
                    final room = await Api.instance.post(local ? '/shan/local/public-room/join' : '/shan/public-room/join', {}) as Map;
                    if (!mounted) return;
                    if (room['wait_for_next_hand'] == true) {
                      messenger.showSnackBar(const SnackBar(
                        duration: Duration(seconds: 4),
                        content: Text('ကစားနေဆဲ လက်တစ်လက် ရှိသည် — ယင်းပြီးဆုံးပြီး နောက်လက်မှ ပါဝင်ကစားနိုင်ပါမည်')));
                    }
                    await navigator.push(MaterialPageRoute(builder: (_) => ShanRoomDetailScreen(roomId: room['id'] as int, onlinePublic: !local)));
                  });
                },
              ),
              if (!const bool.fromEnvironment('SHAN_LOCAL_GAME')) ...[
                const ListTile(title: Text('အများသုံး ကစားခန်းများ'),
                  subtitle: Text('ဖိတ်စာ မလိုဘဲ ဝင်ကစားနိုင်သည်')),
                if (lobby.isEmpty) const ListTile(title: Text('ဖွင့်ထားသော ကစားခန်း မရှိသေးပါ')),
                ...lobby.map((room) {
                  final full = ((room as Map)['seats_left'] as num?)?.toInt() == 0;
                  return ListTile(
                    leading: CircleAvatar(child: Icon(room['room_type'] == 'normal' ? Icons.groups : Icons.workspace_premium)),
                    title: Text('${room['name'] ?? 'အများသုံး Room #${room['id']}'}'),
                    subtitle: Text(full ? '${_lobbyLine(room)} · ပြည့်နေပါသည်' : _lobbyLine(room)),
                    trailing: full ? const Text('ပြည့်') : const Icon(Icons.chevron_right),
                    onTap: full ? null : () => _enterLobbyRoom(room),
                  );
                }),
                const Divider(),
              ],
              const ListTile(title: Text('ကျွန်ုပ်၏ Room များ')),
              // A room somebody has asked this player into stands in the same list as their own:
              // the point of an invitation is a room to walk into, so it is shown as one, with the
              // two answers on it. There is nothing to say when nobody has invited them.
              ...invites.map(
                (i) => ListTile(
                  leading: const CircleAvatar(child: Icon(Icons.mail_outline)),
                  title: Text('${i['room_name'] ?? 'Room #${i['room_id']}'}'),
                  subtitle: Text('${i['inviter_username']} က ဖိတ်ထားသည်'),
                  trailing: Wrap(spacing: 4, children: [
                    TextButton(
                      onPressed: () => _action(
                        () => Api.instance.post('/shan/invites/${i['id']}/respond', {'accept': true}),
                      ),
                      child: const Text('ဝင်မည်'),
                    ),
                    TextButton(
                      onPressed: () => _action(
                        () => Api.instance.post('/shan/invites/${i['id']}/respond', {'accept': false}),
                      ),
                      child: const Text('ငြင်းမည်'),
                    ),
                  ]),
                ),
              ),
              if (rooms.isEmpty && invites.isEmpty) const ListTile(title: Text('Room မရှိသေးပါ')),
              ...rooms.map((r) {
                // The room is somebody's: only they invite into it (src/routes/shan-rooms.js), and
                // the row says which of the two this is rather than hiding a missing button.
                final mine = r['owner_id'] == context.read<Session>().user?['id'];
                // A room stands for the hours it was paid for even while nobody is sitting in it,
                // so a row can be one the player is not at the moment seated at (`joined`): walking
                // in takes the seat back (POST /shan/rooms/:id/join).
                final seated = r['joined'] == true || r['joined'] == 1;
                final endsAt = _roomEndsAtMs[r['id'] as int];
                final left = endsAt == null ? null : endsAt - DateTime.now().millisecondsSinceEpoch;
                final ending = left != null && left <= 5 * 60 * 1000;
                return ListTile(
                  title: Text('${r['name'] ?? 'Room #${r['id']}'}'),
                  subtitle: Text(
                    '${left == null ? 'အချိန် ကန့်သတ်မရှိ' : left <= 0 ? 'ချိန်ပြည့် — ကစားနေသောလက် ပြီးလျှင် ပိတ်မည်' : 'ကျန်ချိန် ${shanClock(left)}'}'
                    ' · ${mine ? 'သင် ဖွင့်ထားသည် — ဖိတ်ကြားနိုင်သည်' : 'ဖိတ်ကြားခံရ၍ ဝင်ထားသည်'}'
                    '${seated ? '' : ' · ထဲတွင် မရှိပါ — ဝင်ရန် နှိပ်ပါ'}',
                    style: TextStyle(color: ending ? Theme.of(context).colorScheme.error : null),
                  ),
                  onTap: () async {
                    final navigator = Navigator.of(context);
                    final messenger = ScaffoldMessenger.of(context);
                    if (!seated) {
                      try {
                        await Api.instance.post('/shan/rooms/${r['id']}/join', {});
                      } catch (error) {
                        messenger.showSnackBar(SnackBar(content: Text('$error')));
                        if (mounted) _reload();
                        return;
                      }
                    }
                    await navigator.push(MaterialPageRoute(builder: (_) => ShanRoomDetailScreen(roomId: r['id'] as int, onlinePublic: onlinePublic)));
                    if (mounted) _reload();
                  },
                  trailing: Wrap(spacing: 4, children: [
                    if (mine) TextButton(onPressed: () => _invite(r), child: const Text('ဖိတ်မည်')),
                    if (mine && r['member_count'] == 1)
                      IconButton(onPressed: () => _closeRoom(r as Map), icon: const Icon(Icons.delete_outline), tooltip: 'Room ဖျက်မည်'),
                  ]),
                );
              }),
            ],
          ),
  );
}
