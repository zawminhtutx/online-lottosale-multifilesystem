import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';

import '../services/api.dart';
import '../services/presence.dart';
import '../services/session.dart';
import 'game_rooms_shell.dart';
import 'myanmar_rummy_table_screen.dart';
import 'private_room_actions.dart';
import 'private_room_rules_sheet.dart';

class MyanmarRummyRoomsScreen extends StatefulWidget {
  const MyanmarRummyRoomsScreen({super.key});
  @override
  State<MyanmarRummyRoomsScreen> createState() =>
      _MyanmarRummyRoomsScreenState();
}

class _MyanmarRummyRoomsScreenState extends State<MyanmarRummyRoomsScreen> {
  List rooms = const [];
  Map? policy;
  Map rent = const {};
  String? error;
  bool loading = true, busy = false;
  Timer? _timer;
  final _presence = Presence(scope: 'game-room');
  StreamSubscription<String>? _live;
  final _name = TextEditingController();
  final _roomId = TextEditingController();
  int _rentHours = 1;
  int _seats = 3;
  Map<String, dynamic> _createSettings = const {};

  @override
  void initState() {
    super.initState();
    _presence.start();
    _live = _presence.events.listen((type) {
      if (type == 'myanmar_rummy') _load(quiet: true);
    });
    _load();
    _timer = Timer.periodic(const Duration(seconds: 5), (_) {
      if (mounted && !busy && ModalRoute.of(context)?.isCurrent == true)
        _load(quiet: true);
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    unawaited(_live?.cancel() ?? Future<void>.value());
    _presence.dispose();
    _name.dispose();
    _roomId.dispose();
    super.dispose();
  }

  Future<void> _load({bool quiet = false}) async {
    try {
      final features = await Api.instance.get('/myanmar-rummy/features') as Map;
      final list = await Api.instance.get('/myanmar-rummy/rooms') as List;
      if (mounted)
        setState(() {
          policy = features['policy'] as Map;
          rent = features['rent'] as Map? ?? const {};
          rooms = list;
          error = null;
          loading = false;
          if (_createSettings.isEmpty && policy != null) {
            final allowed =
                ((policy?['loneCards'] as Map?)?['allowedFaces'] as List? ??
                        const [])
                    .whereType<Map>()
                    .toList();
            _createSettings = {
              'gameFee': 0,
              'loneRate': 0,
              'loneCards': {
                'faces': allowed,
                'includeJokers':
                    (policy?['loneCards'] as Map?)?['allowJokers'] == true,
              },
              'requirePure': true,
              'allowAllJokers': false,
              'maxJokersPerMeld': 1,
              'minPureRuns': 1,
              'wrongShowContinues': true,
              'allowDiscardDrawn': true,
            };
          }
        });
    } catch (e) {
      if (mounted)
        setState(() {
          error = e is ApiException && e.status == 404
              ? 'ပိုကာကို ဖွင့်မထားသေးပါ။'
              : '$e';
          loading = false;
        });
      if (!quiet) return;
    }
  }

  Future<void> _joinById() async {
    final id = int.tryParse(_roomId.text.trim());
    if (id == null || id <= 0) return;
    await _open({'id': id, 'joined': false, 'kind': 'private'});
    if (mounted) _roomId.clear();
  }

  Future<void> _closeRoom(Map room) async {
    if (!await confirmDeletePrivateRoom(context, room) || !mounted) return;
    if (busy) return;
    setState(() => busy = true);
    try {
      // Owner leave closes an empty private rummy table (no dedicated /close route).
      if (room['joined'] != true) {
        await Api.instance.post('/myanmar-rummy/rooms/${room['id']}/join');
      }
      await Api.instance.post('/myanmar-rummy/rooms/${room['id']}/leave');
    } catch (e) {
      if (mounted)
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text('$e')));
    } finally {
      if (mounted) {
        setState(() => busy = false);
        await _load();
      }
    }
  }

  Future<void> _onPrivateRoomTap(Map room, Object? me) async {
    final mine = room['owner_id'] == me;
    if (mine) {
      final choice = await showOwnedPrivateRoomActions(
        context,
        canDelete: privateRoomPeopleCount(room) <= 1,
      );
      if (!mounted) return;
      if (choice == 'invite') {
        await invitePrivateRoomBySharingId(context, roomId: room['id']);
        return;
      }
      if (choice == 'close') {
        await _closeRoom(room);
        return;
      }
      if (choice != 'enter') return;
    }
    await _open(room);
  }

  Future<void> _open(Map room) async {
    if (busy) return;
    setState(() => busy = true);
    try {
      if (room['joined'] != true)
        await Api.instance.post('/myanmar-rummy/rooms/${room['id']}/join');
      if (mounted)
        await Navigator.push(
          context,
          MaterialPageRoute(
            builder: (_) => MyanmarRummyTableScreen(roomId: asInt(room['id'])),
          ),
        );
      if (mounted) GameRoomsShell.lockLandscape();
    } catch (e) {
      if (mounted)
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text('$e')));
    } finally {
      if (mounted) {
        setState(() => busy = false);
        await _load();
      }
    }
  }

  Future<void> _editCreateRules() async {
    if (policy == null) return;
    final next = await showRummyRulesSheet(
      context,
      settings: _createSettings,
      policy: policy!,
      title: 'အခန်းဖွင့် စည်းမျဉ်း / အဆ',
    );
    if (next != null && mounted) {
      setState(
        () => _createSettings = {
          ..._createSettings,
          ...Map<String, dynamic>.from(next['settings'] as Map? ?? const {}),
        },
      );
    }
  }

  Future<void> _create() async {
    if (policy == null || busy || _createSettings.isEmpty) return;
    final name = _name.text.trim();
    if (name.isEmpty) {
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(const SnackBar(content: Text('စားပွဲအမည် ထည့်ပါ')));
      return;
    }
    setState(() => busy = true);
    try {
      final room =
          await Api.instance.post('/myanmar-rummy/rooms', {
                'name': name,
                'seats': _seats,
                'rent_hours': _rentHours,
                'rent_price': (rent['hour_price'] as num?)?.toInt() ?? 0,
                'settings': _createSettings,
              })
              as Map;
      if (!mounted) return;
      _name.clear();
      GameRoomsShell.announceCreatedRoom(
        context,
        roomId: room['id'],
        name: name,
      );
      await _open({...room, 'joined': true});
    } catch (e) {
      if (mounted)
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text('$e')));
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final me = context.watch<Session>().user?['id'];
    final publicRooms = rooms
        .whereType<Map>()
        .where((r) => r['kind'] == 'public')
        .toList();
    final privateRooms = rooms
        .whereType<Map>()
        .where((r) => r['kind'] != 'public')
        .toList();
    final hourPrice = (rent['hour_price'] as num?)?.toInt() ?? 0;
    return GameRoomsShell(
      title: 'ပိုကာ စားပွဲများ',
      actions: [
        IconButton(
          onPressed: _load,
          icon: const Icon(Icons.refresh),
          color: Colors.white,
        ),
      ],
      body: loading
          ? const Center(child: CircularProgressIndicator(color: Colors.white))
          : error != null
          ? Center(
              child: Text(
                error!,
                style: const TextStyle(color: Colors.white70),
              ),
            )
          : GameRoomLobbyScroll(
              header: GameRoomInlineForms(
                nameController: _name,
                roomIdController: _roomId,
                rentHours: _rentHours,
                onHoursChanged: (v) => setState(() => _rentHours = v),
                hourPrice: hourPrice,
                busy: busy,
                requireName: true,
                onCreate: policy == null ? null : _create,
                onJoin: _joinById,
                extras: Row(
                  children: [
                    SizedBox(
                      width: 100,
                      child: DropdownButtonFormField<int>(
                        initialValue: _seats,
                        dropdownColor: const Color(0xff143326),
                        style: const TextStyle(
                          color: Colors.white,
                          fontSize: 12,
                        ),
                        decoration: gameRoomFieldDecoration(label: 'ကစားအိမ်'),
                        items: [
                          for (final n in [3, 4, 5, 6])
                            DropdownMenuItem(value: n, child: Text('$n')),
                        ],
                        onChanged: busy
                            ? null
                            : (v) {
                                if (v != null) setState(() => _seats = v);
                              },
                      ),
                    ),
                    const SizedBox(width: 8),
                    Flexible(
                      child: gameRulesCreateButton(
                        onPressed:
                            busy || policy == null || _createSettings.isEmpty
                            ? null
                            : _editCreateRules,
                        summary:
                            'ကြေး ${asInt(_createSettings['gameFee'])} · လုံး ${asInt(_createSettings['loneRate'])}',
                      ),
                    ),
                  ],
                ),
              ),
              sections: [
                (
                  'အများသုံး အခန်းများ',
                  [for (final room in publicRooms) _roomTile(room, me)],
                ),
                (
                  'ကစားသမား စားပွဲများ',
                  [for (final room in privateRooms) _roomTile(room, me)],
                ),
              ],
            ),
    );
  }

  Widget _roomTile(Map room, Object? me) {
    final settings = room['settings'] as Map? ?? const {};
    final public = room['kind'] == 'public';
    return GameRoomGridTile(
      publicRoom: public,
      title: GameRoomsShell.roomTitle(room),
      subtitle: [
        if (public) 'အများသုံး',
        '${room['player_count']}/${room['seats']} ဦး',
        'ကြေး ${settings['gameFee']}',
        'လုံး ${settings['loneRate']}',
      ].join(' · '),
      trailing: room['owner_id'] == me && !public
          ? IconButton(
              visualDensity: VisualDensity.compact,
              padding: EdgeInsets.zero,
              constraints: const BoxConstraints(),
              tooltip: 'Room ID',
              icon: const Icon(Icons.copy, color: Colors.white70, size: 16),
              onPressed: () {
                Clipboard.setData(ClipboardData(text: '${room['id']}'));
                ScaffoldMessenger.of(context).showSnackBar(
                  const SnackBar(content: Text('Room ID ကူးပြီးပါပြီ')),
                );
              },
            )
          : null,
      onTap: busy
          ? null
          : () => public ? _open(room) : _onPrivateRoomTap(room, me),
    );
  }
}
