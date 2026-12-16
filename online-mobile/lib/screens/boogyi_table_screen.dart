import 'dart:async';

import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../services/api.dart';
import '../services/session.dart';
import '../services/sound_service.dart';
import '../widgets/playing_card.dart';
import '../widgets/room_title_block.dart';
import '../widgets/shan/shan_action_button.dart';
import '../widgets/shan/shan_chip_stack.dart';
import '../widgets/shan/shan_palette.dart';
import 'boogyi_arrange_panel.dart';
import 'boogyi_hand_layout.dart';
import 'game_rooms_shell.dart';
import 'game_table_style.dart';
import 'player_avatars.dart';
import 'private_room_rules_sheet.dart';
import 'shan_seats.dart' show shanPlayerName, shanPlayerPoints, shanPointLabel;

class BoogyiTableScreen extends StatefulWidget {
  const BoogyiTableScreen({super.key, required this.roomId});
  final int roomId;

  @override
  State<BoogyiTableScreen> createState() => _BoogyiTableScreenState();
}

class _BoogyiTableScreenState extends State<BoogyiTableScreen>
    with WidgetsBindingObserver {
  Map? table;
  String? error;
  bool busy = false;
  bool _closed = false;
  bool _arrangeOpen = false;
  bool _dealing = false;
  int _dealPerSeat = 4;
  int _clockOffsetMs = 0;
  int _shownSeconds = -1;
  String? _fifthHiddenKey;
  bool _showResult = false;
  Map? _result;
  Map? _inspectSeat;
  List<Map> _top = [];
  List<Map> _bottom = [];
  final Set<String> _selected = {};
  int? _seenGameId;
  String? _seenStatus;
  int _betsSeen = 0;
  int? _soundedResultId;
  int? _spokenGameId;
  bool _tableSeen = false;
  Timer? _poll;
  Timer? _tick;
  Timer? _arrangeTimer;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    GameRoomsShell.enterTable();
    _load();
    _poll = Timer.periodic(
      const Duration(seconds: 1),
      (_) => _load(quiet: true),
    );
    _tick = Timer.periodic(const Duration(milliseconds: 200), (_) {
      final next = _secondsLeft();
      if (!mounted || next == _shownSeconds) return;
      setState(() => _shownSeconds = next);
    });
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _poll?.cancel();
    _tick?.cancel();
    _arrangeTimer?.cancel();
    GameRoomsShell.leaveTable();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) GameRoomsShell.enterTable();
  }

  int get _me => asInt(context.read<Session>().user?['id']);
  Map? get _game => table?['game'] as Map?;
  List get _members => (table?['members'] as List?) ?? const [];
  List get _seats => (_game?['seats'] as List?) ?? const [];

  Map? get _mySeat {
    for (final s in _seats) {
      if (s is Map && asInt(s['user_id']) == _me) return s;
    }
    return null;
  }

  int _betCount(Map? game) {
    var n = 0;
    for (final s in (game?['seats'] as List?) ?? const []) {
      if (s is Map && s['bet'] != null && asInt(s['bet']) > 0) n++;
    }
    return n;
  }

  Future<void> _load({bool quiet = false}) async {
    try {
      final data =
          await Api.instance.get('/boogyi/rooms/${widget.roomId}/table') as Map;
      if (!mounted) return;
      final seen = _tableSeen;
      _tableSeen = true;
      final game = data['game'] as Map?;
      final status = game?['status'] as String?;
      final gameId = asInt(game?['id']);
      final bets = _betCount(game);

      if (gameId > 0 && gameId != _seenGameId) {
        _seenGameId = gameId;
        _seenStatus = null;
        _betsSeen = 0;
        _soundedResultId = null;
        _spokenGameId = null;
        _arrangeOpen = false;
        _arrangeTimer?.cancel();
        _fifthHiddenKey = null;
        // A finished hand that is merely being looked at must not deal again.
        // Only a game that has just started (ဒိုင်မေး / လောင်း) plays the opening 4.
        final opening = status == 'banker_ask' || status == 'betting';
        _dealing = opening;
        _dealPerSeat = 4;
        if (opening) {
          if (seen) unawaited(SoundService.instance.dealCards());
          Future.delayed(const Duration(milliseconds: 280), () {
            if (mounted && _seenGameId == gameId)
              setState(() => _dealing = false);
          });
          _syncDraftFromSeat(game);
        }
      } else if (status == 'banker_ask' || status == 'betting') {
        if (_top.isEmpty && _bottom.isEmpty) _syncDraftFromSeat(game);
      }

      // Chip ချ — a stake landed since last poll.
      if (seen && gameId > 0 && bets > _betsSeen) {
        unawaited(SoundService.instance.chips());
      }
      _betsSeen = bets;

      if (status == 'arranging' && _seenStatus != 'arranging') {
        Map? mine;
        for (final s in (game?['seats'] as List?) ?? const []) {
          if (s is Map && asInt(s['user_id']) == _me) mine = s;
        }
        if (mine?['my_fifth_hidden'] == true && mine?['my_fifth'] is Map) {
          _fifthHiddenKey = BoogyiArrangePanel.keyOf(
            Map<String, dynamic>.from(mine!['my_fifth'] as Map),
          );
        }
        _syncDraftFromSeat(game);
        final pending =
            mine?['my_submitted'] != true && asInt(mine?['submitted']) != 1;
        // Last card lands on the seat first. Arrange opens about 2s after that flight.
        if (pending && _seenStatus == 'betting') {
          if (seen) unawaited(SoundService.instance.cardDrop());
          _dealing = true;
          _dealPerSeat = 1;
          _arrangeOpen = false;
          final arrangingGame = gameId;
          Future.delayed(const Duration(milliseconds: 900), () {
            if (mounted && _seenGameId == arrangingGame)
              setState(() => _dealing = false);
          });
          _arrangeTimer?.cancel();
          _arrangeTimer = Timer(const Duration(milliseconds: 2900), () {
            if (!mounted ||
                _seenGameId != arrangingGame ||
                _seenStatus != 'arranging')
              return;
            final seat = _mySeat;
            if (seat?['my_submitted'] == true || asInt(seat?['submitted']) == 1)
              return;
            setState(() => _arrangeOpen = true);
          });
        } else if (pending) {
          _arrangeOpen = true;
        }
      }
      if (status != null && status != 'arranging') {
        _arrangeOpen = false;
        _arrangeTimer?.cancel();
      }
      if (status == 'showdown' && _seenStatus != 'showdown') {
        final seats = (game?['seats'] as List?) ?? const [];
        if (seats.whereType<Map>().any((seat) => seat['delta'] != null)) {
          _speakShowdown(gameId, seats, asInt(game?['banker_user_id']));
        }
        _prefetchResult(gameId);
        // Let the flipped hands and chip stacks show on the felt before the ledger.
        Future<void>.delayed(const Duration(milliseconds: 2600), () {
          if (mounted && _seenStatus == 'showdown')
            setState(() => _showResult = true);
        });
      }
      if (game == null) {
        _top = [];
        _bottom = [];
        _selected.clear();
        _arrangeOpen = false;
        _dealing = false;
        _arrangeTimer?.cancel();
        _fifthHiddenKey = null;
      }
      _seenStatus = status;
      final serverNow = asInt(game?['server_now_ms']);
      if (serverNow > 0)
        _clockOffsetMs = DateTime.now().millisecondsSinceEpoch - serverNow;
      setState(() {
        table = data;
        error = null;
      });
    } catch (e) {
      if (!mounted) return;
      if (e is ApiException && e.status == 404) {
        _leaveClosedRoom();
        return;
      }
      if (!quiet) setState(() => error = '$e');
    }
  }

  void _leaveClosedRoom() {
    if (_closed || !mounted) return;
    _closed = true;
    _poll?.cancel();
    _tick?.cancel();
    ScaffoldMessenger.of(context).showSnackBar(
      const SnackBar(
        content: Text('အခန်းသက်တမ်း ကုန်သွားပါပြီ — စားပွဲ ပိတ်လိုက်ပါပြီ'),
      ),
    );
    GameRoomsShell.leaveTable();
    Navigator.of(context).pop();
  }

  void _syncDraftFromSeat(Map? game) {
    if (game == null) return;
    Map? mine;
    for (final s in (game['seats'] as List?) ?? const []) {
      if (s is Map && asInt(s['user_id']) == _me) mine = s;
    }
    if (mine == null) return;
    final draft = mine['my_draft'] as Map?;
    final top = ((draft?['top'] as List?) ?? const [])
        .whereType<Map>()
        .toList();
    final bottom = ((draft?['bottom'] as List?) ?? const [])
        .whereType<Map>()
        .toList();
    if (top.length == 2 && bottom.length == 3) {
      _top = top.map((c) => Map<String, dynamic>.from(c)).toList();
      _bottom = bottom.map((c) => Map<String, dynamic>.from(c)).toList();
      _selected.clear();
      return;
    }
    final cards = <Map>[];
    final seen = <String>{};
    void addCard(Map c) {
      final key = BoogyiArrangePanel.keyOf(c);
      if (seen.add(key)) cards.add(Map<String, dynamic>.from(c));
    }

    for (final c in (mine['my_cards'] as List?) ?? const []) {
      if (c is Map) addCard(c);
    }
    if (mine['my_fifth'] is Map) addCard(mine['my_fifth'] as Map);
    if (cards.length >= 5) {
      _autoLocal(cards.take(5).toList());
    } else if (cards.length == 4) {
      // Pre-fifth: top 1 + bottom 3 for table display only.
      _top = [cards[0]];
      _bottom = cards.sublist(1);
    }
  }

  void _autoLocal(List<Map> cards) {
    // Prefer ဖြစ် → ဘူကြီး → ဘူးလေး → highest poke.
    Map? best;
    var bestScore = -1;
    for (var i = 0; i < 5; i++) {
      for (var j = i + 1; j < 5; j++) {
        final top = [cards[i], cards[j]];
        final bottom = [
          for (var k = 0; k < 5; k++)
            if (k != i && k != j) cards[k],
        ];
        final valid = _bottomSum(bottom) % 10 == 0;
        final p = _poke(top);
        final boogyi = valid && p == 0;
        final buLay = _handSum(top, bottom) <= 11;
        final tier = !valid ? 0 : (boogyi ? 3 : (buLay ? 2 : 1));
        final score =
            (valid ? 100000 : 0) + tier * 1000 + (boogyi || buLay ? 0 : p);
        if (score > bestScore) {
          bestScore = score;
          best = {'top': top, 'bottom': bottom};
        }
      }
    }
    if (best != null) {
      _top = (best['top'] as List).cast<Map>();
      _bottom = (best['bottom'] as List).cast<Map>();
      _selected.clear();
    }
  }

  Future<void> _prefetchResult(int gameId) async {
    if (gameId <= 0) return;
    try {
      final r = await Api.instance.get('/boogyi/games/$gameId/result') as Map;
      if (!mounted) return;
      setState(() => _result = r);
      _playSettleSound(r, gameId);
    } catch (_) {}
  }

  void _playSettleSound(Map result, int gameId) {
    _speakShowdown(
      gameId,
      (result['seats'] as List?) ?? const [],
      asInt(result['banker_user_id']),
    );
    if (_soundedResultId == gameId) return;
    _soundedResultId = gameId;
    Map? mine;
    for (final s in (result['seats'] as List?) ?? const []) {
      if (s is Map && asInt(s['user_id']) == _me) {
        mine = s;
        break;
      }
    }
    final delta = asInt(mine?['delta']);
    if (delta > 0) {
      unawaited(SoundService.instance.success());
      Future.delayed(const Duration(milliseconds: 220), () {
        if (mounted) unawaited(SoundService.instance.returnChips());
      });
    } else if (delta < 0) {
      unawaited(SoundService.instance.loseChips());
    } else {
      unawaited(SoundService.instance.chips());
    }
  }

  void _speakShowdown(int gameId, List seats, int bankerId) {
    if (gameId <= 0 || _spokenGameId == gameId) return;
    final files = boogyiShowdownCalls(seats, bankerId: bankerId);
    if (files.isEmpty) return;
    _spokenGameId = gameId;
    for (var i = 0; i < files.length; i++) {
      final file = files[i];
      Future.delayed(Duration(milliseconds: 1200 * i), () {
        if (mounted) unawaited(SoundService.instance.speak(file));
      });
    }
  }

  Future<void> _act(Future<dynamic> Function() action) async {
    if (busy) return;
    setState(() => busy = true);
    try {
      await action();
      await _load();
    } catch (e) {
      if (mounted)
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text('$e')));
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  bool _confirmingLeave = false;

  Future<void> _leave() async {
    if (_closed) {
      if (mounted && Navigator.of(context).canPop())
        Navigator.of(context).pop();
      return;
    }
    if (_confirmingLeave) return;
    _confirmingLeave = true;
    final playing = _game != null;
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('စားပွဲမှ ထွက်မည်'),
        content: Text(
          playing
              ? 'ပွဲ ကစားနေဆဲ ဖြစ်သည် — ထွက်ပါက စားပွဲမှ ထွက်သွားမည်။ ပွဲကို server က ဆက်ပြီး ရှင်းပေးမည်။'
              : 'ဤဘူကြီးစားပွဲမှ ထွက်မလား?',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('မထွက်တော့ပါ'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('ထွက်မည်'),
          ),
        ],
      ),
    );
    _confirmingLeave = false;
    if (ok != true || !mounted || _closed) return;
    _closed = true;
    _poll?.cancel();
    _tick?.cancel();
    _arrangeTimer?.cancel();
    final navigator = Navigator.of(context);
    final roomId = widget.roomId;
    unawaited(() async {
      try {
        await Api.instance.post('/boogyi/rooms/$roomId/leave', {});
      } catch (_) {}
    }());
    GameRoomsShell.leaveTable();
    if (navigator.canPop()) navigator.pop();
  }

  int _secondsLeft() {
    final game = _game;
    if (game == null) return 0;
    final deadline = asInt(game['phase_deadline_ms']);
    if (deadline <= 0) return 0;
    final serverNow = DateTime.now().millisecondsSinceEpoch - _clockOffsetMs;
    return ((deadline - serverNow) / 1000).ceil().clamp(0, 999);
  }

  Future<void> _submitArrange({required bool submit}) async {
    final game = _game;
    if (game == null || _top.length != 2 || _bottom.length != 3) return;
    if (submit) unawaited(SoundService.instance.cardDrop());
    await _act(
      () => Api.instance.post('/boogyi/games/${game['id']}/arrange', {
        'top': _top,
        'bottom': _bottom,
        'submit': submit,
      }),
    );
    if (submit && mounted) setState(() => _arrangeOpen = false);
  }

  void _toggleCard(Map card) {
    final key = BoogyiArrangePanel.keyOf(card);
    // Tap another card while one is selected → swap.
    if (_selected.isNotEmpty && !_selected.contains(key)) {
      final fromKey = _selected.first;
      Map? from;
      for (final c in [..._top, ..._bottom]) {
        if (BoogyiArrangePanel.keyOf(c) == fromKey) {
          from = c;
          break;
        }
      }
      if (from != null) {
        _swapCards(from, card);
        return;
      }
    }
    setState(() {
      if (_selected.contains(key)) {
        _selected.remove(key);
      } else {
        _selected
          ..clear()
          ..add(key);
      }
    });
  }

  void _moveSelectedToTop() {
    if (_selected.isEmpty) return;
    final key = _selected.first;
    final idx = _bottom.indexWhere((c) => BoogyiArrangePanel.keyOf(c) == key);
    if (idx < 0) return; // already on top — keep selection
    setState(() {
      if (_top.length < 2) {
        _top.add(_bottom.removeAt(idx));
      } else {
        // Full hand: swap with first top card.
        final swapped = _top[0];
        _top[0] = _bottom[idx];
        _bottom[idx] = swapped;
      }
      _selected.clear();
    });
  }

  void _moveSelectedToBottom() {
    if (_selected.isEmpty) return;
    final key = _selected.first;
    final idx = _top.indexWhere((c) => BoogyiArrangePanel.keyOf(c) == key);
    if (idx < 0) return;
    setState(() {
      if (_bottom.length < 3) {
        _bottom.add(_top.removeAt(idx));
      } else {
        final swapped = _bottom[0];
        _bottom[0] = _top[idx];
        _top[idx] = swapped;
      }
      _selected.clear();
    });
  }

  void _dropToTop(Map card) {
    final key = BoogyiArrangePanel.keyOf(card);
    if (_top.any((c) => BoogyiArrangePanel.keyOf(c) == key)) return;
    final idx = _bottom.indexWhere((c) => BoogyiArrangePanel.keyOf(c) == key);
    if (idx < 0) return;
    setState(() {
      if (_top.length < 2) {
        _top.add(_bottom.removeAt(idx));
      } else {
        // Drop onto full top lane → swap with last top card.
        final swapped = _top[_top.length - 1];
        _top[_top.length - 1] = _bottom[idx];
        _bottom[idx] = swapped;
      }
      _selected.clear();
    });
  }

  void _dropToBottom(Map card) {
    final key = BoogyiArrangePanel.keyOf(card);
    if (_bottom.any((c) => BoogyiArrangePanel.keyOf(c) == key)) return;
    final idx = _top.indexWhere((c) => BoogyiArrangePanel.keyOf(c) == key);
    if (idx < 0) return;
    setState(() {
      if (_bottom.length < 3) {
        _bottom.add(_top.removeAt(idx));
      } else {
        final swapped = _bottom[_bottom.length - 1];
        _bottom[_bottom.length - 1] = _top[idx];
        _top[idx] = swapped;
      }
      _selected.clear();
    });
  }

  void _swapCards(Map from, Map to) {
    setState(() {
      final fi = _top.indexWhere(
        (c) => BoogyiArrangePanel.keyOf(c) == BoogyiArrangePanel.keyOf(from),
      );
      final ti = _top.indexWhere(
        (c) => BoogyiArrangePanel.keyOf(c) == BoogyiArrangePanel.keyOf(to),
      );
      final fbi = _bottom.indexWhere(
        (c) => BoogyiArrangePanel.keyOf(c) == BoogyiArrangePanel.keyOf(from),
      );
      final tbi = _bottom.indexWhere(
        (c) => BoogyiArrangePanel.keyOf(c) == BoogyiArrangePanel.keyOf(to),
      );
      if (fi >= 0 && ti >= 0) {
        final t = _top[fi];
        _top[fi] = _top[ti];
        _top[ti] = t;
      } else if (fbi >= 0 && tbi >= 0) {
        final t = _bottom[fbi];
        _bottom[fbi] = _bottom[tbi];
        _bottom[tbi] = t;
      } else if (fi >= 0 && tbi >= 0) {
        final a = _top[fi];
        _top[fi] = _bottom[tbi];
        _bottom[tbi] = a;
      } else if (fbi >= 0 && ti >= 0) {
        final a = _bottom[fbi];
        _bottom[fbi] = _top[ti];
        _top[ti] = a;
      }
      _selected.clear();
    });
  }

  List<Map> _opponentSeats() {
    if (_seats.isNotEmpty) {
      return _seats
          .whereType<Map>()
          .where((s) => asInt(s['user_id']) != _me)
          .toList();
    }
    return _members
        .whereType<Map>()
        .where((m) => asInt(m['id']) != _me)
        .toList();
  }

  @override
  Widget build(BuildContext context) {
    final room = table?['room'] as Map?;
    final game = _game;
    final status = game?['status'] as String?;
    final seconds = _secondsLeft();
    final bankerId = asInt(game?['banker_user_id']);

    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) _leave();
      },
      child: Scaffold(
        backgroundColor: GameTableStyle.boogyi.nightBg,
        body: SafeArea(
          child: error != null && table == null
              ? Center(
                  child: Text(
                    '$error',
                    style: const TextStyle(color: Colors.white70),
                  ),
                )
              : table == null
              ? const Center(
                  child: CircularProgressIndicator(color: Colors.white),
                )
              : Stack(
                  children: [
                    Column(
                      children: [
                        _toolbar(room, status, seconds),
                        Expanded(child: _tableBody(status, bankerId)),
                        if (!_arrangeOpen) _actionBar(status, bankerId),
                      ],
                    ),
                    if (_dealing) _dealOverlay(),
                    if (_arrangeOpen && status == 'arranging')
                      Positioned.fill(
                        child: BoogyiArrangePanel(
                          top: _top,
                          bottom: _bottom,
                          selectedKeys: _selected,
                          onToggle: _toggleCard,
                          onMoveToTop: _moveSelectedToTop,
                          onMoveToBottom: _moveSelectedToBottom,
                          onDropToTop: _dropToTop,
                          onDropToBottom: _dropToBottom,
                          onSwap: _swapCards,
                          onAuto: () {
                            final all = [..._top, ..._bottom];
                            if (all.length == 5)
                              setState(() => _autoLocal(all));
                          },
                          onDone: () => _submitArrange(submit: true),
                          seconds: seconds,
                          poke: _fifthHiddenKey == null && _top.length == 2
                              ? _poke(_top)
                              : null,
                          handLabel:
                              _fifthHiddenKey == null &&
                                  _top.length == 2 &&
                                  _bottom.length == 3
                              ? _handLabel(_top, _bottom)
                              : null,
                          doubled:
                              _fifthHiddenKey == null &&
                              _top.length == 2 &&
                              _bottom.length == 3 &&
                              _handMult(_top, _bottom) >= 2,
                          mult:
                              _fifthHiddenKey == null &&
                                  _top.length == 2 &&
                                  _bottom.length == 3
                              ? _handMult(_top, _bottom)
                              : 1,
                          validBottom: _bottom.length == 3
                              ? _bottomSum(_bottom) % 10 == 0
                              : null,
                          busy: busy,
                          faceDownKey: _fifthHiddenKey,
                          onReveal: () {
                            unawaited(SoundService.instance.flipCard());
                            setState(() => _fifthHiddenKey = null);
                          },
                        ),
                      ),
                    if (_showResult && _result != null) _resultOverlay(),
                    if (_inspectSeat != null) _inspectOverlay(_inspectSeat!),
                  ],
                ),
        ),
      ),
    );
  }

  Widget _toolbar(Map? room, String? status, int seconds) {
    final label = switch (status) {
      'banker_ask' => 'ဒိုင် မေးနေသည်',
      'betting' => 'လောင်းငွေ',
      'arranging' => 'ဖဲစီနေသည်',
      'showdown' => 'ရလဒ်',
      _ => status ?? 'စောင့်ဆိုင်း',
    };
    final private = room?['kind'] == 'private';
    return Padding(
      padding: const EdgeInsets.fromLTRB(8, 4, 10, 4),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          TextButton.icon(
            onPressed: _leave,
            icon: const Icon(Icons.logout, color: Colors.white70, size: 18),
            label: const Text(
              'ထွက်မယ်',
              style: TextStyle(color: Colors.white70),
            ),
          ),
          const SizedBox(width: 8),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                RoomTitleBlock(
                  title: '${room?['name'] ?? 'ဘူကြီး'}',
                  roomId: widget.roomId,
                  private: private,
                  timerGame: private ? 'boogyi' : null,
                ),
                Text(
                  '$label${seconds > 0 ? ' · ${seconds}s' : ''}',
                  style: const TextStyle(color: Colors.white70, fontSize: 11),
                ),
              ],
            ),
          ),
          Text(
            '${asInt(table?['my_points'])} pt',
            style: const TextStyle(color: Color(0xffffd76a)),
          ),
        ],
      ),
    );
  }

  Widget _tableBody(String? status, int bankerId) {
    return Container(
      decoration: GameTableStyle.backgroundFor(GameTableKind.boogyi),
      child: LayoutBuilder(
        builder: (context, box) {
          final others = _opponentSeats();
          Alignment cardsAt(Alignment rim, {required bool mine}) => mine
              ? const Alignment(0, .22)
              : Alignment(rim.x * .38, rim.y * .26);
          Alignment chipsAt(Alignment rim, {required bool mine}) => mine
              ? const Alignment(.34, .22)
              : Alignment(rim.x * .22, rim.y * .12);
          return Stack(
            children: [
              Positioned.fill(
                left: box.maxWidth * .10,
                right: box.maxWidth * .10,
                top: 6,
                bottom: 56,
                child: Container(
                  decoration: GameTableStyle.felt(
                    GameTableKind.boogyi,
                    box.maxWidth,
                    box.maxHeight,
                  ),
                  child: Center(child: _centerPrompt(status)),
                ),
              ),
              for (var i = 0; i < others.length; i++)
                Align(
                  alignment: boogyiSeatPosition(i, others.length),
                  child: _seatChip(
                    name: shanPlayerName(
                      _members.cast<Map>(),
                      asInt(others[i]['user_id'] ?? others[i]['id']),
                      isBot: others[i]['bot'] == true,
                      userId: _me,
                    ),
                    seat: others[i],
                    userId: others[i]['user_id'] ?? others[i]['id'],
                    isBanker:
                        bankerId > 0 && bankerId == asInt(others[i]['user_id']),
                    isMe: false,
                    status: status,
                    points: shanPlayerPoints(
                      _members,
                      others[i]['user_id'] ?? others[i]['id'],
                    ),
                  ),
                ),
              Align(
                alignment: const Alignment(0, .96),
                child: _seatChip(
                  name: 'သင်',
                  seat: _mySeat,
                  userId: _me,
                  isBanker: bankerId > 0 && bankerId == _me,
                  isMe: true,
                  status: status,
                  points: asInt(table?['my_points']),
                ),
              ),
              for (var i = 0; i < others.length; i++) ...[
                Align(
                  alignment: chipsAt(
                    boogyiSeatPosition(i, others.length),
                    mine: false,
                  ),
                  child: _feltBet(others[i]),
                ),
                Align(
                  alignment: cardsAt(
                    boogyiSeatPosition(i, others.length),
                    mine: false,
                  ),
                  child: _feltHand(
                    seat: others[i],
                    isMe: false,
                    status: status,
                  ),
                ),
              ],
              Align(
                alignment: chipsAt(Alignment.bottomCenter, mine: true),
                child: _feltBet(_mySeat),
              ),
              Align(
                alignment: cardsAt(Alignment.bottomCenter, mine: true),
                child: _feltHand(seat: _mySeat, isMe: true, status: status),
              ),
            ],
          );
        },
      ),
    );
  }

  Future<void> _editRules() async {
    final room = table?['room'] as Map? ?? const {};
    try {
      final features = await Api.instance.get('/boogyi/features') as Map;
      final terms = features['terms'] as Map? ?? const {};
      if (!mounted) return;
      final next = await showBoogyiRulesSheet(
        context,
        room: room,
        terms: terms,
        rates: room['payout_rates'] as Map? ?? features['payout_rates'] as Map?,
      );
      if (next == null || !mounted) return;
      await _act(() async {
        await Api.instance.patch('/boogyi/rooms/${widget.roomId}', next);
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(
              content: Text('စည်းမျဉ်း သိမ်းပြီး — နောက်ပွဲမှ အသက်ဝင်'),
            ),
          );
        }
      });
    } catch (e) {
      if (mounted)
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text('$e')));
    }
  }

  Widget _centerPrompt(String? status) {
    if (status == null) {
      final room = table?['room'] as Map? ?? const {};
      final me = context.read<Session>().user?['id'];
      final canEdit = room['kind'] != 'public' && room['owner_id'] == me;
      return Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          ShanActionButton(
            label: 'ပွဲစမည်',
            onPressed: busy
                ? null
                : () => _act(
                    () => Api.instance.post(
                      '/boogyi/rooms/${widget.roomId}/start',
                      {},
                    ),
                  ),
          ),
          if (canEdit) ...[
            const SizedBox(height: 8),
            ShanActionButton(
              label: 'စည်းမျဉ်း / အဆ ပြင်မည်',
              primary: false,
              onPressed: busy ? null : _editRules,
            ),
          ],
        ],
      );
    }
    if (status == 'banker_ask') {
      return const Text(
        'ဒိုင် ကိုင်မလား?',
        style: TextStyle(
          color: Colors.white,
          fontSize: 18,
          fontWeight: FontWeight.bold,
        ),
      );
    }
    if (status == 'betting') {
      return const Text(
        'လောင်းငွေ ရွေးပါ',
        style: TextStyle(
          color: ShanPalette.gold,
          fontSize: 16,
          fontWeight: FontWeight.w700,
        ),
      );
    }
    if (status == 'arranging' && !_arrangeOpen) {
      return ShanActionButton(
        label: 'ဖဲစီရန်',
        onPressed: () => setState(() => _arrangeOpen = true),
      );
    }
    if (status == 'showdown') {
      return const Text(
        'ရလဒ်',
        style: TextStyle(color: Colors.white, fontSize: 18),
      );
    }
    return const SizedBox.shrink();
  }

  Widget _seatChip({
    required String name,
    required Map? seat,
    Object? userId,
    required bool isBanker,
    required bool isMe,
    required String? status,
    int? points,
  }) {
    final showAll = status == 'showdown';
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        if (isBanker)
          Container(
            margin: const EdgeInsets.only(bottom: 4),
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 2),
            decoration: BoxDecoration(
              color: const Color(0xffd32f2f),
              borderRadius: BorderRadius.circular(10),
              border: Border.all(color: Colors.white70),
            ),
            child: const Text(
              'ဒိုင်',
              style: TextStyle(
                color: Colors.white,
                fontWeight: FontWeight.w900,
                fontSize: 11,
              ),
            ),
          ),
        PlayerAvatar(
          userId: userId ?? seat?['user_id'],
          username: seat?['username'],
          isBot: seat?['bot'] == true,
          radius: 18,
          backgroundColor: isBanker
              ? const Color(0xffffd76a)
              : const Color(0xffd0a75f),
        ),
        const SizedBox(height: 3),
        Text(
          name,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: TextStyle(
            color: isMe ? const Color(0xffffd76a) : Colors.white,
            fontSize: 11,
            fontWeight: FontWeight.w700,
          ),
        ),
        Container(
          margin: const EdgeInsets.only(top: 2),
          padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1),
          decoration: BoxDecoration(
            color: const Color(0xdd071d35),
            borderRadius: BorderRadius.circular(10),
            border: Border.all(color: const Color(0x88ffdc91)),
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                '${shanPointLabel(points ?? 0)} pt',
                style: const TextStyle(
                  color: Color(0xffffdc91),
                  fontSize: 9,
                  fontWeight: FontWeight.w800,
                ),
              ),
              if (showAll &&
                  seat?['delta'] != null &&
                  asInt(seat!['delta']) != 0)
                Text(
                  '${asInt(seat['delta']) > 0 ? '+' : '−'}${shanPointLabel(asInt(seat['delta']).abs())}',
                  style: TextStyle(
                    color: asInt(seat['delta']) > 0
                        ? const Color(0xff9effc9)
                        : const Color(0xffff8a80),
                    fontSize: 8.5,
                    fontWeight: FontWeight.bold,
                  ),
                ),
            ],
          ),
        ),
      ],
    );
  }

  /// Cards sit on the felt beside the avatar. Bets are chip stacks, not a text line.
  Widget _feltHand({
    required Map? seat,
    required bool isMe,
    required String? status,
  }) {
    final showAll = status == 'showdown';
    if (showAll && seat != null) {
      final top = (seat['top'] as List?) ?? const [];
      final bottom = (seat['bottom'] as List?) ?? const [];
      if (top.isEmpty && bottom.isEmpty) return const SizedBox.shrink();
      return BoogyiHandLayout(
        top: top,
        bottom: bottom,
        cardHeight: isMe ? 46 : 34,
        compact: true,
        poke: seat['poke'] != null ? asInt(seat['poke']) : null,
        handLabel: _seatHandLabel(seat),
        doubled: seat['doubled'] == true,
        mult: asInt(seat['mult'] ?? (seat['doubled'] == true ? 2 : 1)),
        onTap: () => setState(() => _inspectSeat = seat),
      );
    }
    if (isMe &&
        (status == 'banker_ask' ||
            status == 'betting' ||
            status == 'arranging')) {
      if (status == 'arranging' && _arrangeOpen) return const SizedBox.shrink();
      if (status == 'arranging' && (_top.isNotEmpty || _bottom.isNotEmpty)) {
        return BoogyiHandLayout(
          top: _top,
          bottom: _bottom,
          cardHeight: 46,
          compact: true,
          onTap: () => setState(() => _arrangeOpen = true),
        );
      }
      final cards = <Map>[
        for (final c in (seat?['my_cards'] as List?) ?? const [])
          if (c is Map) c,
      ];
      if (cards.isEmpty) return const SizedBox.shrink();
      return _faceFan(cards, 50);
    }
    final count = asInt(seat?['card_count']);
    if (!isMe && count > 0) return _backFan(count, 30);
    return const SizedBox.shrink();
  }

  Widget _feltBet(Map? seat) {
    final bet = asInt(seat?['bet']);
    if (bet <= 0) return const SizedBox.shrink();
    return ShanChipStack(stake: bet, size: 22);
  }

  Widget _faceFan(List<Map> cards, double height) {
    final step = height * .52;
    final width = height * .72 + (cards.length - 1) * step;
    return SizedBox(
      width: width,
      height: height,
      child: Stack(
        clipBehavior: Clip.none,
        children: [
          for (var i = 0; i < cards.length; i++)
            Positioned(
              left: i * step,
              child: PlayingCardView(card: cards[i], height: height),
            ),
        ],
      ),
    );
  }

  /// Opponents keep a short face-down stack on the felt until showdown.
  Widget _backFan(int count, double height) {
    final topN = count >= 4 ? 2 : (count >= 3 ? 1 : 0);
    final bottomN = count - topN;
    return BoogyiHandLayout(
      top: List.generate(topN, (_) => const <String, Object>{}),
      bottom: List.generate(bottomN, (_) => const <String, Object>{}),
      cardHeight: height,
      faceDown: true,
      compact: true,
    );
  }

  Widget _actionBar(String? status, int bankerId) {
    if (status == 'banker_ask') {
      final answered = _mySeat?['want_banker'] != null;
      if (answered) {
        final want = _mySeat?['want_banker'] == true;
        return Padding(
          padding: const EdgeInsets.all(10),
          child: Text(
            want
                ? 'ဒိုင် ကိုင်မည်ဟု ရွေးပြီး — အခြားသူများ စောင့်နေသည်'
                : 'မကိုင်ပါဟု ရွေးပြီး — ဒိုင် ရွေးချယ်မှု စောင့်နေသည်',
            textAlign: TextAlign.center,
            style: const TextStyle(color: Colors.white70),
          ),
        );
      }
      return Padding(
        padding: const EdgeInsets.all(10),
        child: Row(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            ShanActionButton(
              label: 'ဒိုင် ကိုင်မည်',
              onPressed: busy
                  ? null
                  : () => _act(
                      () => Api.instance.post(
                        '/boogyi/games/${_game!['id']}/banker',
                        {'want': true},
                      ),
                    ),
            ),
            ShanActionButton(
              label: 'မကိုင်ပါ',
              primary: false,
              onPressed: busy
                  ? null
                  : () => _act(
                      () => Api.instance.post(
                        '/boogyi/games/${_game!['id']}/banker',
                        {'want': false},
                      ),
                    ),
            ),
          ],
        ),
      );
    }
    if (status == 'betting') {
      final min = asInt(_game?['bet_min']);
      final max = asInt(_game?['bet_max']);
      final affordable = asInt(table?['my_points']) ~/ 2;
      final cap = affordable < max ? affordable : max;
      final chips = <int>{
        min,
        if (cap > min) (min + cap) ~/ 2,
        if (cap >= min) cap,
      }.where((v) => v >= min && v <= max && v <= affordable).toList()..sort();
      if (bankerId == _me) {
        return const Padding(
          padding: EdgeInsets.all(10),
          child: Text(
            'ဒိုင် — ကစားသမားများ လောင်းသည်ကို စောင့်ပါ',
            textAlign: TextAlign.center,
            style: TextStyle(color: Colors.white70),
          ),
        );
      }
      if (_mySeat?['bet'] != null) {
        return Padding(
          padding: const EdgeInsets.all(10),
          child: Text(
            'လောင်းပြီး ${_mySeat!['bet']} — အခြားသူများ စောင့်နေသည်',
            textAlign: TextAlign.center,
            style: const TextStyle(color: Colors.white70),
          ),
        );
      }
      if (chips.isEmpty) {
        return Padding(
          padding: const EdgeInsets.all(10),
          child: Text(
            'ပွိုင့် မလုံလောက်ပါ — အနည်းဆုံး ${min * 2} (နှစ်ဆ) လိုသည်',
            textAlign: TextAlign.center,
            style: const TextStyle(color: Colors.orangeAccent),
          ),
        );
      }
      return Padding(
        padding: const EdgeInsets.all(10),
        child: Wrap(
          spacing: 10,
          runSpacing: 8,
          alignment: WrapAlignment.center,
          children: [
            for (final chip in chips)
              InkWell(
                onTap: busy
                    ? null
                    : () {
                        unawaited(SoundService.instance.chips());
                        _act(
                          () => Api.instance.post(
                            '/boogyi/games/${_game!['id']}/bet',
                            {'bet': chip},
                          ),
                        );
                      },
                borderRadius: BorderRadius.circular(12),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    ShanChipStack(stake: chip, size: 30),
                    const SizedBox(height: 2),
                    Text(
                      '$chip',
                      style: const TextStyle(
                        color: ShanPalette.gold,
                        fontWeight: FontWeight.w800,
                        fontSize: 11,
                      ),
                    ),
                  ],
                ),
              ),
          ],
        ),
      );
    }
    return const SizedBox(height: 8);
  }

  Widget _dealOverlay() {
    final others = _opponentSeats();
    final targets = <Alignment>[
      const Alignment(0, .22),
      for (var i = 0; i < others.length; i++)
        () {
          final rim = boogyiSeatPosition(i, others.length);
          return Alignment(rim.x * .38, rim.y * .26);
        }(),
    ];
    final perSeat = _dealPerSeat.clamp(1, 4);
    return Positioned.fill(
      child: IgnorePointer(
        child: TweenAnimationBuilder<double>(
          tween: Tween(begin: 0, end: 1),
          duration: Duration(milliseconds: perSeat == 1 ? 900 : 260),
          builder: (context, t, _) {
            return Stack(
              children: [
                for (var i = 0; i < targets.length; i++)
                  for (var c = 0; c < perSeat; c++)
                    () {
                      final slots = targets.length * perSeat;
                      final start = slots <= 1
                          ? 0.0
                          : (i * perSeat + c) * (0.42 / slots);
                      final local = ((t - start) / (1 - start)).clamp(0.0, 1.0);
                      final fly = Curves.easeOutCubic.transform(local);
                      final dest = Alignment.lerp(
                        Alignment.center,
                        targets[i],
                        fly,
                      )!;
                      return Align(
                        alignment: dest,
                        child: Opacity(
                          opacity: local <= 0.02
                              ? 0
                              : (1 - fly * .15).clamp(.35, 1),
                          child: Transform.translate(
                            offset: Offset(
                              (c - 1) * 10.0 * fly,
                              -28 * (1 - fly),
                            ),
                            child: Transform.rotate(
                              angle: (1 - fly) * .4 * (c.isEven ? 1 : -1),
                              child: Transform.scale(
                                scale: .55 + .45 * fly,
                                child: PlayingCardView(card: null, height: 36),
                              ),
                            ),
                          ),
                        ),
                      );
                    }(),
              ],
            );
          },
        ),
      ),
    );
  }

  Widget _resultOverlay() {
    final seats = (_result?['seats'] as List?) ?? const [];
    final bankerId = asInt(_result?['banker_user_id']);
    return Positioned.fill(
      child: Container(
        color: Colors.black54,
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 520, maxHeight: 380),
            child: Material(
              color: const Color(0xff1a2a22),
              borderRadius: BorderRadius.circular(16),
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: Column(
                  children: [
                    const Text(
                      'စာရင်းရှင်း',
                      style: TextStyle(
                        color: Colors.white,
                        fontSize: 18,
                        fontWeight: FontWeight.bold,
                      ),
                    ),
                    const Text(
                      'ကစားသမားကို နှိပ်၍ ဖဲစစ်နိုင်သည်',
                      style: TextStyle(color: Colors.white54, fontSize: 12),
                    ),
                    const SizedBox(height: 8),
                    Expanded(
                      child: ListView(
                        children: [
                          for (final s in seats.cast<Map>())
                            ListTile(
                              onTap: () => setState(() => _inspectSeat = s),
                              dense: true,
                              leading: PlayerAvatar(
                                userId: s['user_id'],
                                username: s['username'],
                                radius: 16,
                              ),
                              title: Text(
                                '${asInt(s['user_id']) == bankerId ? 'ဒိုင် · ' : ''}${s['name'] ?? s['username']}'
                                '${_multTag(s['mult'], s['doubled'])}'
                                '${s['valid_bottom'] == false ? ' · ပျက်ဖဲ' : ''}'
                                '${_seatHandLabel(s) != null ? ' · ${_seatHandLabel(s)}' : ''}',
                                style: const TextStyle(color: Colors.white),
                              ),
                              subtitle: Text(
                                'ပေါက် ${s['poke'] ?? '-'} · လောင်း ${s['bet'] ?? 0}',
                                style: const TextStyle(color: Colors.white54),
                              ),
                              trailing: Text(
                                '${asInt(s['delta']) >= 0 ? '+' : ''}${s['delta'] ?? 0}',
                                style: TextStyle(
                                  color: asInt(s['delta']) >= 0
                                      ? Colors.lightGreenAccent
                                      : Colors.redAccent,
                                  fontWeight: FontWeight.bold,
                                ),
                              ),
                            ),
                        ],
                      ),
                    ),
                    Row(
                      children: [
                        Expanded(
                          child: OutlinedButton(
                            onPressed: () async {
                              await _act(
                                () => Api.instance.post(
                                  '/boogyi/games/${_result!['id']}/result/close',
                                  {'start_next': false},
                                ),
                              );
                              if (mounted)
                                setState(() {
                                  _showResult = false;
                                  _result = null;
                                });
                            },
                            child: const Text('ပိတ်မည်'),
                          ),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: FilledButton(
                            onPressed: () async {
                              await _act(
                                () => Api.instance.post(
                                  '/boogyi/games/${_result!['id']}/result/close',
                                  {'start_next': true},
                                ),
                              );
                              if (mounted)
                                setState(() {
                                  _showResult = false;
                                  _result = null;
                                });
                            },
                            child: const Text('ပိတ်ပြီး ပွဲသစ်'),
                          ),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _inspectOverlay(Map seat) {
    final top = (seat['top'] as List?) ?? const [];
    final bottom = (seat['bottom'] as List?) ?? const [];
    return Positioned.fill(
      child: GestureDetector(
        onTap: () => setState(() => _inspectSeat = null),
        child: Container(
          color: Colors.black87,
          child: Center(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(
                  '${seat['name'] ?? seat['username'] ?? 'ကစားသမား'}'
                  '${_multTag(seat['mult'], seat['doubled'])}'
                  '${_seatHandLabel(seat) != null ? ' · ${_seatHandLabel(seat)}' : ''}',
                  style: const TextStyle(
                    color: Colors.white,
                    fontSize: 18,
                    fontWeight: FontWeight.bold,
                  ),
                ),
                const SizedBox(height: 16),
                BoogyiHandLayout(
                  top: top,
                  bottom: bottom,
                  cardHeight: 100,
                  poke: seat['poke'] is num
                      ? (seat['poke'] as num).toInt()
                      : null,
                  handLabel: _seatHandLabel(seat),
                  doubled: seat['doubled'] == true,
                  mult: asInt(
                    seat['mult'] ?? (seat['doubled'] == true ? 2 : 1),
                  ),
                ),
                const SizedBox(height: 16),
                TextButton(
                  onPressed: () => setState(() => _inspectSeat = null),
                  child: const Text('ပိတ်မည်'),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

int _faceValue(Map card) {
  final rank = '${card['rank']}';
  if (rank == 'A') return 1;
  if (rank == '10' || rank == 'J' || rank == 'Q' || rank == 'K') return 0;
  return int.tryParse(rank) ?? 0;
}

int _bottomSum(List<Map> bottom) => bottom.fold(0, (s, c) => s + _faceValue(c));

int _handSum(List<Map> top, List<Map> bottom) =>
    _bottomSum(bottom) + _faceValue(top[0]) + _faceValue(top[1]);

int _poke(List<Map> top) => (_faceValue(top[0]) + _faceValue(top[1])) % 10;

bool _isBoogyi(List<Map> top, List<Map> bottom) =>
    _bottomSum(bottom) % 10 == 0 && _poke(top) == 0;

bool _isBuLay(List<Map> top, List<Map> bottom) => _handSum(top, bottom) <= 11;

String? _handLabel(List<Map> top, List<Map> bottom) {
  if (_bottomSum(bottom) % 10 != 0) return null;
  if (_isBoogyi(top, bottom)) return 'ဘူကြီး';
  if (_isBuLay(top, bottom)) return 'ဘူးလေး';
  return null;
}

int _handMult(List<Map> top, List<Map> bottom) {
  final topSuit = top[0]['suit'] == top[1]['suit'];
  final topPair = top[0]['rank'] == top[1]['rank'];
  final bottomFlush =
      bottom[0]['suit'] == bottom[1]['suit'] &&
      bottom[1]['suit'] == bottom[2]['suit'];
  if (topSuit && bottomFlush) return 5;
  if (topSuit || topPair) return 2;
  return 1;
}

String _multTag(Object? mult, Object? doubled) {
  final m = mult is num ? mult.toInt() : (doubled == true ? 2 : 1);
  if (m >= 5) return ' · x5';
  if (m >= 2 || doubled == true) return ' · x2';
  return '';
}

String? _seatHandLabel(Map seat) {
  if (seat['boogyi'] == true) return 'ဘူကြီး';
  if (seat['bu_lay'] == true) return 'ဘူးလေး';
  final top =
      (seat['top'] as List?)?.whereType<Map>().toList() ?? const <Map>[];
  final bottom =
      (seat['bottom'] as List?)?.whereType<Map>().toList() ?? const <Map>[];
  if (top.length == 2 && bottom.length == 3) return _handLabel(top, bottom);
  return null;
}
