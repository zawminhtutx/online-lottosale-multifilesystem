import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';

import '../services/api.dart';
import '../services/session.dart';
import 'game_rooms_shell.dart';
import 'private_room_actions.dart';
import 'private_room_rules_sheet.dart';
import 'russian_table_screen.dart';

class RussianRoomsScreen extends StatefulWidget {
  const RussianRoomsScreen({super.key});

  @override
  State<RussianRoomsScreen> createState() => _RussianRoomsScreenState();
}

class _RussianRoomsScreenState extends State<RussianRoomsScreen> {
  List<dynamic> rooms = [];
  Map terms = const {};
  Map rent = const {};
  bool loading = true, busy = false;
  String? error;
  Timer? _timer;
  final _name = TextEditingController();
  final _roomId = TextEditingController();
  int _rentHours = 1;
  int _seats = 4;
  Map<String, dynamic> _createRules = const {};

  @override
  void initState() {
    super.initState();
    _load();
    _timer = Timer.periodic(const Duration(seconds: 5), (_) {
      if (mounted && !busy && ModalRoute.of(context)?.isCurrent == true)
        _load(quiet: true);
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    _name.dispose();
    _roomId.dispose();
    super.dispose();
  }

  Future<void> _load({bool quiet = false}) async {
    try {
      final features = await Api.instance.get('/russian/features') as Map;
      final list = await Api.instance.get('/russian/rooms') as List;
      if (!mounted) return;
      setState(() {
        terms = features['terms'] as Map;
        rent = features['rent'] as Map? ?? const {};
        rooms = list;
        error = null;
        loading = false;
        final seats = (terms['seats'] as num?)?.toInt() ?? 4;
        if (_seats < 2 || _seats > 4) _seats = seats.clamp(2, 4);
        if (_createRules.isEmpty) {
          _createRules = {
            for (final tier in ['top', 'middle', 'bottom'])
              '${tier}_rate': asInt(terms['${tier}_rate']),
            for (final kind in ['top_trips', 'quads', 'straight_flush'])
              '${kind}_times': asInt(terms['${kind}_times']) < 1
                  ? 1
                  : asInt(terms['${kind}_times']),
          };
        }
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        error = '$e';
        loading = false;
      });
    }
  }

  Future<void> _act(Future<dynamic> Function() action) async {
    if (busy) return;
    setState(() => busy = true);
    try {
      await action();
    } catch (e) {
      if (mounted)
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text('$e')));
    } finally {
      if (mounted) setState(() => busy = false);
      await _load();
    }
  }

  Future<void> _editCreateRules() async {
    final next = await showRussianRulesSheet(
      context,
      room: _createRules,
      terms: terms,
      title: 'အခန်းဖွင့် စည်းမျဉ်း / အဆ',
    );
    if (next != null && mounted)
      setState(() => _createRules = {..._createRules, ...next});
  }

  Future<void> _create() async {
    Map? created;
    final name = _name.text.trim();
    await _act(() async {
      created =
          await Api.instance.post('/russian/rooms', {
                if (name.isNotEmpty) 'name': name,
                'seats': _seats,
                'arrange_seconds': 60,
                'rent_hours': _rentHours,
                'rent_price': (rent['hour_price'] as num?)?.toInt() ?? 0,
                for (final tier in ['top', 'middle', 'bottom'])
                  '${tier}_rate': asInt(
                    _createRules['${tier}_rate'] ?? terms['${tier}_rate'],
                  ),
                for (final kind in ['top_trips', 'quads', 'straight_flush'])
                  '${kind}_times':
                      asInt(
                            _createRules['${kind}_times'] ??
                                terms['${kind}_times'],
                          ) <
                          1
                      ? 1
                      : asInt(
                          _createRules['${kind}_times'] ??
                              terms['${kind}_times'],
                        ),
              })
              as Map;
    });
    if (mounted && created != null) {
      _name.clear();
      GameRoomsShell.announceCreatedRoom(
        context,
        roomId: created!['id'],
        name: name,
      );
    }
  }

  Future<void> _joinById() async {
    final id = int.tryParse(_roomId.text.trim());
    if (id == null || id <= 0) return;
    await _open({'id': id, 'kind': 'private', 'joined': false});
    if (mounted) _roomId.clear();
  }

  Future<void> _closeRoom(Map room) async {
    if (!await confirmDeletePrivateRoom(context, room) || !mounted) return;
    await _act(
      () => Api.instance.post('/russian/rooms/${room['id']}/close', {}),
    );
  }

  Future<void> _onPrivateRoomTap(Map room, Object? me) async {
    final mine = room['owner_id'] == me;
    if (mine) {
      final choice = await showOwnedPrivateRoomActions(
        context,
        canDelete: privateRoomPeopleCount(room) <= 1 && room['playing'] != true,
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
    if (room['joined'] != true) {
      try {
        await Api.instance.post('/russian/rooms/${room['id']}/join', {});
      } catch (e) {
        if (mounted)
          ScaffoldMessenger.of(
            context,
          ).showSnackBar(SnackBar(content: Text('$e')));
        await _load();
        return;
      }
    }
    if (!mounted) return;
    await Navigator.of(context).push(
      MaterialPageRoute(
        builder: (_) => RussianTableScreen(roomId: asInt(room['id'])),
      ),
    );
    if (mounted) {
      GameRoomsShell.lockLandscape();
      await _load();
    }
  }

  @override
  Widget build(BuildContext context) {
    final me = context.watch<Session>().user?['id'];
    final publicRooms = rooms
        .cast<Map>()
        .where((r) => r['kind'] == 'public')
        .toList();
    final privateRooms = rooms
        .cast<Map>()
        .where((r) => r['kind'] != 'public')
        .toList();
    final hourPrice = (rent['hour_price'] as num?)?.toInt() ?? 0;
    return GameRoomsShell(
      title: 'ရာရှင် (၁၃ ချပ်)',
      actions: [
        IconButton(
          onPressed: busy ? null : () => _load(),
          icon: const Icon(Icons.refresh),
          color: Colors.white,
        ),
      ],
      body: loading
          ? const Center(child: CircularProgressIndicator(color: Colors.white))
          : error != null
          ? Center(
              child: Padding(
                padding: const EdgeInsets.all(24),
                child: Text(
                  'ရာရှင် ဖွင့်မရပါ: $error',
                  textAlign: TextAlign.center,
                  style: const TextStyle(color: Colors.white70),
                ),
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
                onCreate: _create,
                onJoin: _joinById,
                extras: Row(
                  children: [
                    SizedBox(
                      width: 100,
                      child: DropdownButtonFormField<int>(
                        initialValue: _seats.clamp(2, 4),
                        dropdownColor: const Color(0xff143326),
                        style: const TextStyle(
                          color: Colors.white,
                          fontSize: 12,
                        ),
                        decoration: gameRoomFieldDecoration(label: 'ထိုင်ခုံ'),
                        items: [
                          for (var n = 2; n <= 4; n++)
                            DropdownMenuItem(value: n, child: Text('$n ဦး')),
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
                        onPressed: busy ? null : _editCreateRules,
                        summary:
                            '${asInt(_createRules['top_rate'] ?? terms['top_rate'])}/'
                            '${asInt(_createRules['middle_rate'] ?? terms['middle_rate'])}/'
                            '${asInt(_createRules['bottom_rate'] ?? terms['bottom_rate'])}',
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
    final public = room['kind'] == 'public';
    final canOpen =
        !(busy || asInt(room['seats_left']) == 0 && room['joined'] != true);
    return GameRoomGridTile(
      publicRoom: public,
      title: GameRoomsShell.roomTitle(room),
      subtitle: [
        if (public) 'အများသုံး',
        'နှုန်း ${asInt(room['top_rate'])}/${asInt(room['middle_rate'])}/${asInt(room['bottom_rate'])}',
        if (asInt(room['hold']) > 0) 'ဝင်ရန် ${asInt(room['hold'])}',
        '${asInt(room['people_count'])}/${room['seats']} ဦး',
        if (room['playing'] == true) 'ကစားနေ',
        if (room['joined'] == true) 'ထိုင်ထား',
      ].join(' · '),
      enabled: canOpen,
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
      onTap: canOpen
          ? () => public ? _open(room) : _onPrivateRoomTap(room, me)
          : null,
    );
  }
}
