import 'dart:async';

import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../services/api.dart';
import '../services/session.dart';
import '../widgets/playing_card.dart';
import 'game_rooms_shell.dart';
import 'game_table_style.dart';
import 'player_avatars.dart';
import 'shan_seats.dart' show shanPlayerName, shanPlayerPoints, shanPointLabel, shanSeatPosition;

class BoogyiTableScreen extends StatefulWidget {
  const BoogyiTableScreen({super.key, required this.roomId});
  final int roomId;

  @override
  State<BoogyiTableScreen> createState() => _BoogyiTableScreenState();
}

class _BoogyiTableScreenState extends State<BoogyiTableScreen> with WidgetsBindingObserver {
  Map? table;
  String? error;
  bool busy = false;
  bool _fifthFlipped = false;
  bool _showResult = false;
  Map? _result;
  List<Map> _draftCards = [];
  final Set<int> _topIdx = {};
  Timer? _poll;
  Timer? _tick;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    GameRoomsShell.lockLandscape();
    _load();
    _poll = Timer.periodic(const Duration(seconds: 1), (_) => _load(quiet: true));
    _tick = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted) setState(() {});
    });
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _poll?.cancel();
    _tick?.cancel();
    GameRoomsShell.lockPortrait();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) GameRoomsShell.lockLandscape();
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

  Future<void> _load({bool quiet = false}) async {
    try {
      final data = await Api.instance.get('/boogyi/rooms/${widget.roomId}/table') as Map;
      if (!mounted) return;
      final game = data['game'] as Map?;
      final status = game?['status'] as String?;
      final prevStatus = _game?['status'] as String?;
      if (status == 'arranging' && prevStatus != 'arranging') {
        _fifthFlipped = false;
        _syncDraftFromSeat(game);
      }
      if (status == 'showdown' && prevStatus != 'showdown') {
        _prefetchResult(asInt(game?['id']));
        _showResult = true;
      }
      if (game == null) {
        _fifthFlipped = false;
        _draftCards = [];
        _topIdx.clear();
      }
      setState(() { table = data; error = null; });
    } catch (e) {
      if (!mounted) return;
      if (!quiet) setState(() => error = '$e');
    }
  }

  void _syncDraftFromSeat(Map? game) {
    if (game == null) return;
    final seats = (game['seats'] as List?) ?? const [];
    Map? mine;
    for (final s in seats) {
      if (s is Map && asInt(s['user_id']) == _me) mine = s;
    }
    if (mine == null) return;
    final draft = mine['my_draft'] as Map?;
    final top = ((draft?['top'] as List?) ?? const []).cast<Map>();
    final bottom = ((draft?['bottom'] as List?) ?? const []).cast<Map>();
    if (top.length == 2 && bottom.length == 3) {
      _draftCards = [...top, ...bottom];
      _topIdx
        ..clear()
        ..add(0)
        ..add(1);
      return;
    }
    final cards = <Map>[];
    final known = (mine['my_cards'] as List?) ?? const [];
    for (final c in known) {
      if (c is Map) cards.add(Map<String, dynamic>.from(c));
    }
    if (mine['my_fifth'] is Map) cards.add(Map<String, dynamic>.from(mine['my_fifth'] as Map));
    if (cards.length == 5) {
      _draftCards = cards;
      _topIdx
        ..clear()
        ..add(0)
        ..add(1);
    }
  }

  Future<void> _prefetchResult(int gameId) async {
    if (gameId <= 0) return;
    try {
      final r = await Api.instance.get('/boogyi/games/$gameId/result') as Map;
      if (mounted) setState(() => _result = r);
    } catch (_) {}
  }

  Future<void> _act(Future<dynamic> Function() action) async {
    if (busy) return;
    setState(() => busy = true);
    try {
      await action();
      await _load();
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> _leave() async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('ထွက်မည်'),
        content: const Text('စားပွဲမှ ထွက်မလား?'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('မလုပ်တော့ပါ')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('ထွက်မည်')),
        ],
      ),
    );
    if (ok != true || !mounted) return;
    try {
      if (_game == null) await Api.instance.post('/boogyi/rooms/${widget.roomId}/leave', {});
    } catch (_) {}
    if (mounted) {
      GameRoomsShell.lockPortrait();
      Navigator.of(context).pop();
    }
  }

  int _secondsLeft() {
    final game = _game;
    if (game == null) return 0;
    final deadline = asInt(game['phase_deadline_ms']);
    final now = asInt(game['server_now_ms']);
    if (deadline <= 0 || now <= 0) return 0;
    final localSkew = DateTime.now().millisecondsSinceEpoch - now;
    final left = deadline - (DateTime.now().millisecondsSinceEpoch - localSkew);
    return (left / 1000).ceil().clamp(0, 999);
  }

  List<Map> get _topCards {
    final out = <Map>[];
    for (final i in _topIdx.toList()..sort()) {
      if (i >= 0 && i < _draftCards.length) out.add(_draftCards[i]);
    }
    return out;
  }

  List<Map> get _bottomCards {
    final out = <Map>[];
    for (var i = 0; i < _draftCards.length; i++) {
      if (!_topIdx.contains(i)) out.add(_draftCards[i]);
    }
    return out;
  }

  Future<void> _submitArrange({required bool submit}) async {
    final game = _game;
    if (game == null) return;
    if (_topCards.length != 2 || _bottomCards.length != 3) {
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('အပေါ် ၂ချပ် ရွေးပါ')));
      return;
    }
    await _act(() => Api.instance.post('/boogyi/games/${game['id']}/arrange', {
      'top': _topCards,
      'bottom': _bottomCards,
      'submit': submit,
    }));
  }

  Future<void> _flipFifth() async {
    final fifth = _mySeat?['my_fifth'] as Map?;
    if (fifth == null) return;
    await showGeneralDialog(
      context: context,
      barrierDismissible: true,
      barrierLabel: 'flip',
      barrierColor: Colors.black87,
      pageBuilder: (ctx, a1, a2) => Center(
        child: TweenAnimationBuilder<double>(
          tween: Tween(begin: 0, end: 1),
          duration: const Duration(milliseconds: 600),
          builder: (context, t, child) {
            final showFace = t > 0.5;
            return Transform(
              alignment: Alignment.center,
              transform: Matrix4.identity()
                ..setEntry(3, 2, 0.001)
                ..rotateY(t * 3.14159),
              child: showFace
                  ? Transform(
                      alignment: Alignment.center,
                      transform: Matrix4.identity()..rotateY(3.14159),
                      child: PlayingCardView(card: fifth, height: 220),
                    )
                  : PlayingCardView(card: null, height: 220),
            );
          },
        ),
      ),
    );
    if (!mounted) return;
    setState(() {
      _fifthFlipped = true;
      _syncDraftFromSeat(_game);
    });
  }

  @override
  Widget build(BuildContext context) {
    final room = table?['room'] as Map?;
    final game = _game;
    final status = game?['status'] as String?;
    final seconds = _secondsLeft();

    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) _leave();
      },
      child: Scaffold(
        backgroundColor: const Color(0xff0d3d2e),
        body: SafeArea(
          child: error != null && table == null
              ? Center(child: Text('$error', style: const TextStyle(color: Colors.white70)))
              : table == null
                  ? const Center(child: CircularProgressIndicator(color: Colors.white))
                  : Stack(children: [
                      Column(children: [
                        _toolbar(room, status, seconds),
                        Expanded(child: _tableBody(status)),
                        _actionBar(status),
                      ]),
                      if (_showResult && _result != null) _resultOverlay(),
                    ]),
        ),
      ),
    );
  }

  Widget _toolbar(Map? room, String? status, int seconds) {
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
      child: Row(children: [
        TextButton.icon(
          onPressed: _leave,
          icon: const Icon(Icons.arrow_back, color: Colors.white70, size: 18),
          label: const Text('ထွက်ရန်', style: TextStyle(color: Colors.white70)),
        ),
        const Spacer(),
        Text(
          '${room?['name'] ?? 'ဘူကြီး'} · လောင်း ${room?['bet_min'] ?? ''}-${room?['bet_max'] ?? ''}'
          '${status != null ? ' · $status' : ''}'
          '${seconds > 0 ? ' · ${seconds}s' : ''}',
          style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w600),
        ),
        const Spacer(),
        Text('${asInt(table?['my_points'])} pt', style: const TextStyle(color: Color(0xffffd76a))),
      ]),
    );
  }

  Widget _tableBody(String? status) {
    return Container(
      decoration: GameTableStyle.background,
      child: LayoutBuilder(builder: (context, box) {
        final others = _opponentSeats();
        return Stack(children: [
          Positioned.fill(
            left: box.maxWidth * .12,
            right: box.maxWidth * .12,
            top: 8,
            bottom: status == 'arranging' && _fifthFlipped ? 118 : 52,
            child: Container(
              decoration: GameTableStyle.felt(box.maxWidth, box.maxHeight),
              child: Center(child: _centerPrompt(status)),
            ),
          ),
          for (var i = 0; i < others.length && i < 6; i++)
            Align(
              alignment: shanSeatPosition(i),
              child: _seatChip(
                name: shanPlayerName(
                  _members.cast<Map>(),
                  asInt(others[i]['user_id'] ?? others[i]['id']),
                  isBot: others[i]['bot'] == true,
                  userId: _me,
                ),
                seat: others[i],
                userId: others[i]['user_id'] ?? others[i]['id'],
                isBanker: asInt(_game?['banker_user_id']) == asInt(others[i]['user_id']),
                isMe: false,
                status: status,
                points: shanPlayerPoints(_members, others[i]['user_id'] ?? others[i]['id']),
              ),
            ),
          Align(
            alignment: const Alignment(0, 0.92),
            child: _seatChip(
              name: 'သင်',
              seat: _mySeat,
              userId: _me,
              isBanker: asInt(_game?['banker_user_id']) == _me,
              isMe: true,
              status: status,
              points: asInt(table?['my_points']),
            ),
          ),
          if (status == 'arranging' && _fifthFlipped)
            Positioned(left: 12, right: 12, bottom: 4, child: _arrangePanel()),
        ]);
      }),
    );
  }

  /// Opponents around the felt (everyone except the viewer), stable seat order.
  List<Map> _opponentSeats() {
    if (_seats.isNotEmpty) {
      return _seats.whereType<Map>().where((s) => asInt(s['user_id']) != _me).toList();
    }
    return _members.whereType<Map>().where((m) => asInt(m['id']) != _me).toList();
  }

  Widget _centerPrompt(String? status) {
    if (status == null) {
      return FilledButton(
        onPressed: busy ? null : () => _act(() => Api.instance.post('/boogyi/rooms/${widget.roomId}/start', {})),
        child: const Text('ပွဲစမည်'),
      );
    }
    if (status == 'banker_ask') {
      return const Text('ဒိုင် ကိုင်မလား?', style: TextStyle(color: Colors.white, fontSize: 18));
    }
    if (status == 'betting') {
      return const Text('လောင်းငွေ ရွေးပါ', style: TextStyle(color: Colors.white, fontSize: 18));
    }
    if (status == 'arranging' && !_fifthFlipped) {
      return Column(mainAxisSize: MainAxisSize.min, children: [
        const Text('၅ ချပ်မြောက် — နှိပ်၍ ဖွင့်ပါ', style: TextStyle(color: Colors.white70)),
        const SizedBox(height: 8),
        GestureDetector(
          onTap: _flipFifth,
          child: PlayingCardView(card: null, height: 90),
        ),
      ]);
    }
    if (status == 'showdown') {
      return const Text('ရလဒ်', style: TextStyle(color: Colors.white, fontSize: 18));
    }
    return Text(status, style: const TextStyle(color: Colors.white70));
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
    final cards = <Widget>[];
    if (status == 'showdown' && seat != null) {
      final top = (seat['top'] as List?) ?? const [];
      final bottom = (seat['bottom'] as List?) ?? const [];
      for (final c in [...top, ...bottom]) {
        if (c is Map) {
          cards.add(Padding(
            padding: const EdgeInsets.only(right: 2),
            child: PlayingCardView(card: c, height: 36),
          ));
        }
      }
    } else if (isMe && seat != null && status != null && status != 'showdown') {
      final known = (seat['my_cards'] as List?) ?? const [];
      for (final c in known) {
        if (c is Map) {
          cards.add(Padding(
            padding: const EdgeInsets.only(right: 2),
            child: PlayingCardView(card: c, height: 44),
          ));
        }
      }
      if (seat['my_fifth_hidden'] == true && !_fifthFlipped) {
        cards.add(Padding(
          padding: const EdgeInsets.only(right: 2),
          child: GestureDetector(
            onTap: status == 'arranging' ? _flipFifth : null,
            child: PlayingCardView(card: null, height: 44),
          ),
        ));
      } else if (_fifthFlipped && seat['my_fifth'] is Map && status == 'arranging') {
        // shown in arrange panel
      }
    } else if (seat != null) {
      final count = asInt(seat['card_count']);
      for (var i = 0; i < count && i < 5; i++) {
        cards.add(Padding(
          padding: const EdgeInsets.only(right: 2),
          child: PlayingCardView(card: null, height: 28),
        ));
      }
    }

    return Container(
      constraints: const BoxConstraints(minWidth: 88, maxWidth: 150),
      padding: const EdgeInsets.all(6),
      decoration: BoxDecoration(
        color: Colors.black54,
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: isBanker ? const Color(0xffffd76a) : Colors.white24),
      ),
      child: Column(mainAxisSize: MainAxisSize.min, children: [
        PlayerAvatar(
          userId: userId ?? seat?['user_id'] ?? seat?['id'],
          username: seat?['username'],
          isBot: seat?['bot'] == true || seat?['is_bot'] == true,
          radius: 16,
          backgroundColor: isBanker ? const Color(0xffffd76a) : const Color(0xffd0a75f),
        ),
        const SizedBox(height: 4),
        Text(
          '${isBanker ? 'ဒိုင် · ' : ''}$name',
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: TextStyle(color: isMe ? const Color(0xffffd76a) : Colors.white, fontSize: 11, fontWeight: FontWeight.w700),
        ),
        if (points != null)
          Text(shanPointLabel(points), style: const TextStyle(color: Color(0xffffdc91), fontSize: 10)),
        if (seat?['bet'] != null)
          Text('လောင်း ${seat!['bet']}', style: const TextStyle(color: Colors.white70, fontSize: 10)),
        if (cards.isNotEmpty) ...[
          const SizedBox(height: 4),
          SingleChildScrollView(scrollDirection: Axis.horizontal, child: Row(children: cards)),
        ],
        if (status == 'showdown' && seat?['delta'] != null)
          Text('${asInt(seat!['delta']) >= 0 ? '+' : ''}${seat['delta']}',
              style: TextStyle(color: asInt(seat['delta']) >= 0 ? Colors.lightGreenAccent : Colors.redAccent, fontSize: 12)),
      ]),
    );
  }

  Widget _arrangePanel() {
    return Container(
      padding: const EdgeInsets.all(8),
      decoration: BoxDecoration(color: Colors.black54, borderRadius: BorderRadius.circular(12)),
      child: Column(mainAxisSize: MainAxisSize.min, children: [
        const Text('အပေါ် ၂ချပ် နှိပ်ရွေး · အောက် ၃ချပ်', style: TextStyle(color: Colors.white70, fontSize: 12)),
        const SizedBox(height: 6),
        Row(mainAxisAlignment: MainAxisAlignment.center, children: [
          for (var i = 0; i < _draftCards.length; i++)
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 3),
              child: GestureDetector(
                onTap: () {
                  setState(() {
                    if (_topIdx.contains(i)) {
                      _topIdx.remove(i);
                    } else if (_topIdx.length < 2) {
                      _topIdx.add(i);
                    }
                  });
                },
                child: PlayingCardView(
                  card: _draftCards[i],
                  height: 70,
                  lifted: _topIdx.contains(i),
                ),
              ),
            ),
        ]),
        const SizedBox(height: 6),
        Row(mainAxisAlignment: MainAxisAlignment.center, children: [
          FilledButton(
            onPressed: busy ? null : () => _submitArrange(submit: true),
            child: const Text('တင်မည်'),
          ),
        ]),
      ]),
    );
  }

  Widget _actionBar(String? status) {
    if (status == 'banker_ask') {
      return Padding(
        padding: const EdgeInsets.all(10),
        child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [
          FilledButton(
            onPressed: busy ? null : () => _act(() => Api.instance.post('/boogyi/games/${_game!['id']}/banker', {'want': true})),
            child: const Text('ဒိုင် ကိုင်မည်'),
          ),
          const SizedBox(width: 12),
          OutlinedButton(
            onPressed: busy ? null : () => _act(() => Api.instance.post('/boogyi/games/${_game!['id']}/banker', {'want': false})),
            child: const Text('မကိုင်ပါ'),
          ),
        ]),
      );
    }
    if (status == 'betting') {
      final min = asInt(_game?['bet_min']);
      final max = asInt(_game?['bet_max']);
      // Can only stake what covers a 2× loss from current balance.
      final affordable = asInt(table?['my_points']) ~/ 2;
      final cap = affordable < max ? affordable : max;
      final chips = <int>{
        min,
        if (cap > min) (min + cap) ~/ 2,
        if (cap >= min) cap,
      }.where((v) => v >= min && v <= max && v <= affordable).toList()
        ..sort();
      final isBanker = asInt(_game?['banker_user_id']) == _me;
      if (isBanker) {
        return const Padding(
          padding: EdgeInsets.all(10),
          child: Text('ဒိုင် — စောင့်နေသည်', textAlign: TextAlign.center, style: TextStyle(color: Colors.white70)),
        );
      }
      if (chips.isEmpty) {
        return Padding(
          padding: const EdgeInsets.all(10),
          child: Text('ပွိုင့် မလုံလောက်ပါ — အနည်းဆုံး ${min * 2} (နှစ်ဆ) လိုသည်',
              textAlign: TextAlign.center, style: const TextStyle(color: Colors.orangeAccent)),
        );
      }
      return Padding(
        padding: const EdgeInsets.all(10),
        child: Wrap(spacing: 8, alignment: WrapAlignment.center, children: [
          for (final chip in chips)
            FilledButton(
              onPressed: busy ? null : () => _act(() => Api.instance.post('/boogyi/games/${_game!['id']}/bet', {'bet': chip})),
              child: Text('$chip'),
            ),
        ]),
      );
    }
    return const SizedBox(height: 8);
  }

  Widget _resultOverlay() {
    final seats = (_result?['seats'] as List?) ?? const [];
    final bankerId = asInt(_result?['banker_user_id']);
    return Positioned.fill(
      child: Container(
        color: Colors.black54,
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 480, maxHeight: 360),
            child: Material(
              color: const Color(0xff1a2a22),
              borderRadius: BorderRadius.circular(16),
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: Column(children: [
                  const Text('ပွဲရလဒ်', style: TextStyle(color: Colors.white, fontSize: 18, fontWeight: FontWeight.bold)),
                  const SizedBox(height: 8),
                  Expanded(
                    child: ListView(children: [
                      for (final s in seats.cast<Map>())
                        ListTile(
                          dense: true,
                          title: Text(
                            '${asInt(s['user_id']) == bankerId ? 'ဒိုင် · ' : ''}${s['name'] ?? s['username']}'
                            '${s['doubled'] == true ? ' · နှစ်ဆ' : ''}'
                            '${s['valid_bottom'] == false ? ' · ပျက်ဖဲ' : ''}',
                            style: const TextStyle(color: Colors.white),
                          ),
                          subtitle: Text('ပေါက် ${s['poke'] ?? '-'} · လောင်း ${s['bet'] ?? 0}',
                              style: const TextStyle(color: Colors.white54)),
                          trailing: Text(
                            '${asInt(s['delta']) >= 0 ? '+' : ''}${s['delta'] ?? 0}',
                            style: TextStyle(
                              color: asInt(s['delta']) >= 0 ? Colors.lightGreenAccent : Colors.redAccent,
                              fontWeight: FontWeight.bold,
                            ),
                          ),
                        ),
                    ]),
                  ),
                  Row(children: [
                    Expanded(
                      child: OutlinedButton(
                        onPressed: () async {
                          await _act(() => Api.instance.post('/boogyi/games/${_result!['id']}/result/close', {'start_next': false}));
                          if (mounted) setState(() { _showResult = false; _result = null; });
                        },
                        child: const Text('ပိတ်မည်'),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: FilledButton(
                        onPressed: () async {
                          await _act(() => Api.instance.post('/boogyi/games/${_result!['id']}/result/close', {'start_next': true}));
                          if (mounted) setState(() { _showResult = false; _result = null; _fifthFlipped = false; });
                        },
                        child: const Text('ပိတ်ပြီး ပွဲသစ်'),
                      ),
                    ),
                  ]),
                ]),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
