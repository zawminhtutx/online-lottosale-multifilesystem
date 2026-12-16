import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';
import '../services/api.dart';
import '../services/session.dart';
import '../widgets/shan/shan_palette.dart';
import 'game_rooms_shell.dart';
import 'private_room_rules_sheet.dart';
import 'shan_invite_sheet.dart';
import 'shan_room_detail_screen.dart';

class ShanRoomsScreen extends StatefulWidget {
  const ShanRoomsScreen({super.key});
  @override
  State<ShanRoomsScreen> createState() => _ShanRoomsScreenState();
}

class _ShanRoomsScreenState extends State<ShanRoomsScreen> {
  List<dynamic> rooms = [], invites = [], players = [];
  List<dynamic> lobby = [];
  List<dynamic> privateLobby = [];
  bool loading = true;
  String? error;
  Timer? _timer;
  final Map<int, int> _roomEndsAtMs = {};
  Timer? _tick;
  bool _acting = false;
  bool onlinePublic = false;
  Map<String, dynamic> roomRent = const {};
  Map<String, dynamic> _payoutRates = const {};
  Map<String, dynamic> _payoutBounds = const {};
  bool gameAvailable = false;
  int _revision = 0;
  final _name = TextEditingController();
  final _roomId = TextEditingController();
  int _rentHours = 1;

  @override
  void initState() {
    super.initState();
    _reload();
    _timer = Timer.periodic(const Duration(seconds: 5), (_) {
      if (mounted &&
          !_acting &&
          ModalRoute.of(context)?.isCurrent == true &&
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
    _name.dispose();
    _roomId.dispose();
    super.dispose();
  }

  Future<void> _reload() async {
    final revision = ++_revision;
    try {
      final features = await Api.instance.get('/shan/features') as Map;
      final available =
          const bool.fromEnvironment('SHAN_LOCAL_GAME') ||
          features['online_public_room'] == true;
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
        Api.instance.get('/shan/private-rooms').catchError((_) => <dynamic>[]),
      ]);
      if (!mounted || revision != _revision) return;
      final now = DateTime.now().millisecondsSinceEpoch;
      _roomEndsAtMs
        ..clear()
        ..addEntries(
          (result[0] as List).map((room) {
            final left = (room['time_left_ms'] as num?)?.toInt();
            return left == null
                ? null
                : MapEntry(room['id'] as int, now + left);
          }).whereType<MapEntry<int, int>>(),
        )
        ..addEntries(
          (result[4] as List).map((room) {
            final left = (room['time_left_ms'] as num?)?.toInt();
            return left == null
                ? null
                : MapEntry(asInt(room['id']), now + left);
          }).whereType<MapEntry<int, int>>(),
        );
      setState(() {
        rooms = result[0] as List;
        invites = result[1] as List;
        players = result[2] as List;
        lobby = result[3] as List;
        privateLobby = result[4] as List;
        gameAvailable = true;
        onlinePublic = features['online_public_room'] == true;
        roomRent = Map<String, dynamic>.from(
          features['room_rent'] as Map? ?? const {},
        );
        _payoutRates = Map<String, dynamic>.from(
          features['payout_rates'] as Map? ??
              const {'pair_times': 2, 'three_suit_times': 3, 'trips_times': 5},
        );
        if (_payoutRates.isEmpty) {
          _payoutRates = {
            'pair_times': 2,
            'three_suit_times': 3,
            'trips_times': 5,
          };
        }
        _payoutBounds = Map<String, dynamic>.from(
          features['payout_bounds'] as Map? ??
              const {
                'pair_times': [1, 20],
                'three_suit_times': [1, 20],
                'trips_times': [1, 20],
              },
        );
        final options = (roomRent['options'] as List? ?? const []).cast<Map>();
        if (options.isNotEmpty) {
          final first = (options.first['hours'] as num?)?.toInt();
          if (first != null && first > 0) _rentHours = first;
        }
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

  Future<void> _editCreateRates() async {
    final next = await showShanRatesSheet(
      context,
      rates: _payoutRates.isEmpty
          ? const {'pair_times': 2, 'three_suit_times': 3, 'trips_times': 5}
          : _payoutRates,
      bounds: _payoutBounds,
      title: 'အခန်းဖွင့် စည်းမျဉ်း / အဆ',
      subtitle:
          'ဤအဆများဖြင့် Room ဖွင့်မည် — နောက်မှ စားပွဲထဲတွင်လည်း ပြင်နိုင်သည်',
    );
    if (next != null && mounted)
      setState(() => _payoutRates = {..._payoutRates, ...next});
  }

  Future<void> _createRoom() async {
    final name = _name.text.trim();
    if (name.isEmpty) {
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(const SnackBar(content: Text('Room အမည် ထည့်ပါ')));
      return;
    }
    Map? room;
    await _action(() async {
      room =
          await Api.instance.post('/shan/rooms', {
                'name': name,
                'hours': _rentHours,
                'pair_times': asInt(_payoutRates['pair_times'] ?? 2),
                'three_suit_times': asInt(
                  _payoutRates['three_suit_times'] ?? 3,
                ),
                'trips_times': asInt(_payoutRates['trips_times'] ?? 5),
              })
              as Map;
    });
    if (mounted && room != null) {
      _name.clear();
      GameRoomsShell.announceCreatedRoom(
        context,
        roomId: room!['id'],
        name: name,
      );
    }
  }

  Future<void> _joinById() async {
    final id = int.tryParse(_roomId.text.trim());
    if (id == null || id <= 0) return;
    final navigator = Navigator.of(context);
    final messenger = ScaffoldMessenger.of(context);
    await _action(() async {
      final joined = await Api.instance.post('/shan/rooms/$id/join', {}) as Map;
      if (!mounted) return;
      if (joined['wait_for_next_hand'] == true) {
        messenger.showSnackBar(
          const SnackBar(
            duration: Duration(seconds: 4),
            content: Text(
              'ကစားနေဆဲ လက်တစ်လက် ရှိသည် — ယင်းပြီးဆုံးပြီး နောက်လက်မှ ပါဝင်ကစားနိုင်ပါမည်',
            ),
          ),
        );
      }
      _roomId.clear();
      await navigator.push(
        MaterialPageRoute(
          builder: (_) =>
              ShanRoomDetailScreen(roomId: id, onlinePublic: onlinePublic),
        ),
      );
      if (mounted) GameRoomsShell.lockLandscape();
    });
  }

  Future<void> _enterLobbyRoom(Map room) async {
    final navigator = Navigator.of(context);
    final messenger = ScaffoldMessenger.of(context);
    await _action(() async {
      final joined =
          await Api.instance.post('/shan/lobby/${room['id']}/join', {}) as Map;
      if (!mounted) return;
      if (joined['wait_for_next_hand'] == true) {
        messenger.showSnackBar(
          const SnackBar(
            duration: Duration(seconds: 4),
            content: Text(
              'ကစားနေဆဲ လက်တစ်လက် ရှိသည် — ယင်းပြီးဆုံးပြီး နောက်လက်မှ ပါဝင်ကစားနိုင်ပါမည်',
            ),
          ),
        );
      }
      await navigator.push(
        MaterialPageRoute(
          builder: (_) => ShanRoomDetailScreen(
            roomId: asInt(room['id']),
            onlinePublic: true,
          ),
        ),
      );
      if (mounted) GameRoomsShell.lockLandscape();
    });
  }

  Future<void> _enterPrivateRoom(Map room) async {
    final navigator = Navigator.of(context);
    final messenger = ScaffoldMessenger.of(context);
    final seated = room['joined'] == true || room['joined'] == 1;
    await _action(() async {
      if (!seated) {
        final joined =
            await Api.instance.post('/shan/rooms/${room['id']}/join', {})
                as Map;
        if (!mounted) return;
        if (joined['wait_for_next_hand'] == true) {
          messenger.showSnackBar(
            const SnackBar(
              duration: Duration(seconds: 4),
              content: Text(
                'ကစားနေဆဲ လက်တစ်လက် ရှိသည် — ယင်းပြီးဆုံးပြီး နောက်လက်မှ ပါဝင်ကစားနိုင်ပါမည်',
              ),
            ),
          );
        }
      }
      await navigator.push(
        MaterialPageRoute(
          builder: (_) => ShanRoomDetailScreen(
            roomId: asInt(room['id']),
            onlinePublic: onlinePublic,
          ),
        ),
      );
      if (mounted) GameRoomsShell.lockLandscape();
    });
  }

  String _lobbyLine(Map room) {
    final normal = room['room_type'] == 'normal';
    final seats = (room['seats'] as num?)?.toInt() ?? 6;
    final taken = (room['member_count'] as num?)?.toInt() ?? 0;
    final stake =
        'ဒိုင်တည်ငွေ ${(room['banker_bankroll'] as num?)?.toInt() ?? 0} point';
    return '${normal ? 'ရိုးရိုး' : 'VIP'} · $stake · ကစားသမား $taken/$seats';
  }

  Future<void> _closeRoom(Map room) async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Room ဖျက်မည်'),
        content: Text(
          '${GameRoomsShell.roomTitle(room, fallback: 'Room')} ကို ဖျက်မလား။',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('ပယ်ဖျက်'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('ဖျက်မည်'),
          ),
        ],
      ),
    );
    if (confirmed == true && mounted)
      await _action(
        () => Api.instance.post('/shan/rooms/${room['id']}/close', {}),
      );
  }

  Future<void> _invite(dynamic room) async {
    final target = await pickShanInvitee(context, online: players);
    if (target == null || !mounted) return;
    await _action(
      () => Api.instance.post('/shan/rooms/${room['id']}/invites', target.body),
    );
  }

  Future<void> _joinLocalPublic() async {
    final navigator = Navigator.of(context);
    final messenger = ScaffoldMessenger.of(context);
    await _action(() async {
      final local = const bool.fromEnvironment('SHAN_LOCAL_GAME');
      final room =
          await Api.instance.post(
                local
                    ? '/shan/local/public-room/join'
                    : '/shan/public-room/join',
                {},
              )
              as Map;
      if (!mounted) return;
      if (room['wait_for_next_hand'] == true) {
        messenger.showSnackBar(
          const SnackBar(
            duration: Duration(seconds: 4),
            content: Text(
              'ကစားနေဆဲ လက်တစ်လက် ရှိသည် — ယင်းပြီးဆုံးပြီး နောက်လက်မှ ပါဝင်ကစားနိုင်ပါမည်',
            ),
          ),
        );
      }
      await navigator.push(
        MaterialPageRoute(
          builder: (_) => ShanRoomDetailScreen(
            roomId: asInt(room['id']),
            onlinePublic: !local,
          ),
        ),
      );
      if (mounted) GameRoomsShell.lockLandscape();
    });
  }

  @override
  Widget build(BuildContext context) {
    final me = context.watch<Session>().user?['id'];
    final myIds = rooms.map((r) => asInt((r as Map)['id'])).toSet();
    final othersPrivate = privateLobby
        .whereType<Map>()
        .where((r) => !myIds.contains(asInt(r['id'])))
        .toList();

    return GameRoomsShell(
      title: 'ရှမ်းကိုးမီး Room',
      actions: [
        IconButton(
          onPressed: _reload,
          icon: const Icon(Icons.refresh),
          color: Colors.white,
        ),
      ],
      body: loading
          ? const Center(child: CircularProgressIndicator(color: Colors.white))
          : error != null
          ? Center(
              child: TextButton(
                onPressed: _reload,
                child: Text(
                  '$error — ပြန်စမ်းမည်',
                  style: const TextStyle(color: Colors.white),
                ),
              ),
            )
          : !gameAvailable
          ? const Center(
              child: Text(
                'Game Room ကို ဖွင့်မထားသေးပါ။ Admin ထံ ဆက်သွယ်ပါ။',
                style: TextStyle(color: Colors.white70),
              ),
            )
          : GameRoomLobbyScroll(
              header: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  if (const bool.fromEnvironment('SHAN_LOCAL_GAME')) ...[
                    Align(
                      alignment: Alignment.centerLeft,
                      child: TextButton.icon(
                        onPressed: _acting ? null : _joinLocalPublic,
                        icon: const Icon(
                          Icons.public,
                          color: Colors.white70,
                          size: 18,
                        ),
                        label: const Text(
                          'အများသုံး Room ဝင်မည်',
                          style: TextStyle(color: Colors.white),
                        ),
                      ),
                    ),
                    const SizedBox(height: 4),
                  ],
                  GameRoomInlineForms(
                    nameController: _name,
                    roomIdController: _roomId,
                    rentHours: _rentHours,
                    onHoursChanged: (v) => setState(() => _rentHours = v),
                    hourPrice: (roomRent['hour_price'] as num?)?.toInt() ?? 0,
                    busy: _acting,
                    requireName: true,
                    onCreate: _createRoom,
                    onJoin: _joinById,
                    extras: gameRulesCreateButton(
                      onPressed: _acting ? null : _editCreateRates,
                      summary:
                          '${asInt(_payoutRates['pair_times'] ?? 2)}/'
                          '${asInt(_payoutRates['three_suit_times'] ?? 3)}/'
                          '${asInt(_payoutRates['trips_times'] ?? 5)}',
                    ),
                  ),
                ],
              ),
              sections: [
                if (!const bool.fromEnvironment('SHAN_LOCAL_GAME'))
                  (
                    'အများသုံး ကစားခန်းများ',
                    [
                      for (final room in lobby)
                        () {
                          final full =
                              ((room as Map)['seats_left'] as num?)?.toInt() ==
                              0;
                          return GameRoomGridTile(
                            publicRoom: true,
                            tint: ShanPalette.feltMid,
                            title: GameRoomsShell.roomTitle(
                              room,
                              fallback: 'အများသုံး Room',
                            ),
                            subtitle: full
                                ? '${_lobbyLine(room)} · ပြည့်'
                                : _lobbyLine(room),
                            enabled: !full,
                            onTap: full ? null : () => _enterLobbyRoom(room),
                          );
                        }(),
                    ],
                  ),
                if (invites.isNotEmpty)
                  (
                    'ဖိတ်စာများ',
                    [
                      for (final i in invites)
                        GameRoomGridTile(
                          tint: ShanPalette.feltMid,
                          privateAccent: ShanPalette.rail,
                          pulsePeople: true,
                          title: GameRoomsShell.roomTitle({
                            'name': i['room_name'],
                          }, fallback: 'Room'),
                          subtitle: '${i['inviter_username']} က ဖိတ်ထားသည်',
                          trailing: Wrap(
                            spacing: 2,
                            children: [
                              TextButton(
                                style: TextButton.styleFrom(
                                  visualDensity: VisualDensity.compact,
                                  foregroundColor: Colors.white,
                                ),
                                onPressed: () => _action(
                                  () => Api.instance.post(
                                    '/shan/invites/${i['id']}/respond',
                                    {'accept': true},
                                  ),
                                ),
                                child: const Text(
                                  'ဝင်',
                                  style: TextStyle(fontSize: 11),
                                ),
                              ),
                              TextButton(
                                style: TextButton.styleFrom(
                                  visualDensity: VisualDensity.compact,
                                  foregroundColor: Colors.white70,
                                ),
                                onPressed: () => _action(
                                  () => Api.instance.post(
                                    '/shan/invites/${i['id']}/respond',
                                    {'accept': false},
                                  ),
                                ),
                                child: const Text(
                                  'ငြင်း',
                                  style: TextStyle(fontSize: 11),
                                ),
                              ),
                            ],
                          ),
                        ),
                    ],
                  ),
                (
                  'ကျွန်ုပ်၏ Room များ',
                  [
                    for (final r in rooms)
                      () {
                        final room = r as Map;
                        final mine = room['owner_id'] == me;
                        final seated =
                            room['joined'] == true || room['joined'] == 1;
                        final endsAt = _roomEndsAtMs[asInt(room['id'])];
                        final left = endsAt == null
                            ? null
                            : endsAt - DateTime.now().millisecondsSinceEpoch;
                        return GameRoomGridTile(
                          tint: ShanPalette.feltMid,
                          privateAccent: ShanPalette.rail,
                          pulsePeople: true,
                          title: GameRoomsShell.roomTitle(
                            room,
                            fallback: 'Room',
                          ),
                          subtitle: [
                            left == null
                                ? 'အချိန်ကန့်သတ်မရှိ'
                                : left <= 0
                                ? 'ချိန်ပြည့်'
                                : 'ကျန် ${shanClock(left)}',
                            mine ? 'သင်ဖွင့်' : 'ဖိတ်ခံ',
                            if (!seated) 'ထဲမရှိ',
                          ].join(' · '),
                          trailing: mine
                              ? IconButton(
                                  visualDensity: VisualDensity.compact,
                                  padding: EdgeInsets.zero,
                                  constraints: const BoxConstraints(),
                                  tooltip: 'Room ID',
                                  icon: const Icon(
                                    Icons.copy,
                                    color: Colors.white70,
                                    size: 16,
                                  ),
                                  onPressed: () {
                                    Clipboard.setData(
                                      ClipboardData(text: '${room['id']}'),
                                    );
                                    ScaffoldMessenger.of(context).showSnackBar(
                                      const SnackBar(
                                        content: Text('Room ID ကူးပြီးပါပြီ'),
                                      ),
                                    );
                                  },
                                )
                              : null,
                          onTap: () async {
                            if (mine) {
                              final choice = await showModalBottomSheet<String>(
                                context: context,
                                backgroundColor: const Color(0xff143326),
                                builder: (ctx) => SafeArea(
                                  child: Column(
                                    mainAxisSize: MainAxisSize.min,
                                    children: [
                                      ListTile(
                                        title: const Text(
                                          'Room ဝင်မည်',
                                          style: TextStyle(color: Colors.white),
                                        ),
                                        onTap: () =>
                                            Navigator.pop(ctx, 'enter'),
                                      ),
                                      ListTile(
                                        title: const Text(
                                          'ဖိတ်မည်',
                                          style: TextStyle(color: Colors.white),
                                        ),
                                        onTap: () =>
                                            Navigator.pop(ctx, 'invite'),
                                      ),
                                      if (asInt(room['member_count']) <= 1)
                                        ListTile(
                                          title: const Text(
                                            'Room ဖျက်မည်',
                                            style: TextStyle(
                                              color: Colors.redAccent,
                                            ),
                                          ),
                                          onTap: () =>
                                              Navigator.pop(ctx, 'close'),
                                        ),
                                    ],
                                  ),
                                ),
                              );
                              if (choice == 'invite') {
                                await _invite(room);
                                return;
                              }
                              if (choice == 'close') {
                                await _closeRoom(room);
                                return;
                              }
                              if (choice != 'enter') return;
                            }
                            await _enterPrivateRoom(room);
                          },
                        );
                      }(),
                  ],
                ),
                (
                  'ကစားသမား စားပွဲများ',
                  [
                    for (final room in othersPrivate)
                      () {
                        final full =
                            asInt(room['seats_left']) == 0 &&
                            room['joined'] != true;
                        final endsAt = _roomEndsAtMs[asInt(room['id'])];
                        final left = endsAt == null
                            ? null
                            : endsAt - DateTime.now().millisecondsSinceEpoch;
                        return GameRoomGridTile(
                          tint: ShanPalette.feltMid,
                          privateAccent: ShanPalette.rail,
                          pulsePeople: true,
                          title: GameRoomsShell.roomTitle(
                            room,
                            fallback: 'စားပွဲ',
                          ),
                          subtitle: [
                            '${asInt(room['member_count'])}/6 ဦး',
                            if (left != null)
                              left <= 0
                                  ? 'ချိန်ပြည့်'
                                  : 'ကျန် ${shanClock(left)}',
                            if (full) 'ပြည့်',
                          ].join(' · '),
                          enabled: !full,
                          onTap: full ? null : () => _enterPrivateRoom(room),
                        );
                      }(),
                  ],
                ),
              ],
            ),
    );
  }
}
