import 'dart:async';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../services/api.dart';
import '../services/session.dart';
import '../services/sound_service.dart';
import '../widgets/game_message.dart';
import '../widgets/room_title_block.dart';
import '../widgets/shan/shan_action_button.dart';
import '../widgets/shan/shan_palette.dart';
import 'big2_plays.dart';
import 'big2_result_overlay.dart';
import 'big2_table.dart';
import 'card_shuffle_animation.dart';
import 'game_rooms_shell.dart';
import 'game_table_style.dart';
import 'private_room_rules_sheet.dart';
import 'shan_seats.dart' show shanPlayerName, shanPointLabel;

// ဘစ်ဂျူး (Big 2) at the table. There is no banker here: two to four players put the worst the game
// can cost into it, play their cards out, and whoever empties their hand first collects from the
// rest (docs/big2-rules.md).
//
// The felt itself is drawn by Big2Table, in the same green and gold as the ရှမ်းကိုးမီး table, so the
// two games look like two tables of one house. This screen reads the table, plays, passes and keeps
// the drawer of figures — the same split as the other game (shan_table.dart with its own screen).
//
// Everything it knows comes from GET /big2/rooms/:id/table, which shows this player their own
// thirteen cards and nothing but the count of everybody else's.

class Big2TableScreen extends StatefulWidget {
  const Big2TableScreen({super.key, required this.roomId});
  final int roomId;

  @override
  State<Big2TableScreen> createState() => _Big2TableScreenState();
}

class _Big2TableScreenState extends State<Big2TableScreen>
    with WidgetsBindingObserver {
  Map? table;
  String? error;
  bool busy = false;
  bool _closed = false;
  bool _confirmingLeave = false;
  // The cards the player has lifted out of their hand, by value so the set survives a reload.
  final Set<int> picked = {};
  // How many plays this trick had when the table was last read: one more of them means a card has
  // landed, whoever put it there, and that is what the sound is for.
  int _playsSeen = 0;
  int? _gameSeen;
  // The table has been read at least once. Until it has there is nothing to compare this read
  // against, so a game already under way when the player sits down is silent and only what happens
  // from then on is heard.
  bool _tableSeen = false;
  // The dealer is working the deck: shown once, as the player comes to the table.
  bool _shuffling = true;
  // The settled game this player has already been shown the result of, and the wallet as it stood
  // before that game paid out — the overlay counts from the one to the other.
  int? _resultShown;
  int? _walletBefore;
  Map? _result;
  Timer? _poll;
  Timer? _tick;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    // Thirteen cards in a hand want the long side of the phone, as the other game's table does.
    GameRoomsShell.enterTable();
    _load();
    // A play can come from any seat, and the house's bots answer as soon as the table is read.
    _poll = Timer.periodic(
      const Duration(milliseconds: 1500),
      (_) => _load(quiet: true),
    );
    _tick = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted) setState(() {});
    });
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _poll?.cancel();
    _tick?.cancel();
    GameRoomsShell.leaveTable();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) GameRoomsShell.enterTable();
  }

  Future<void> _load({bool quiet = false}) async {
    if (busy || (quiet && ModalRoute.of(context)?.isCurrent != true)) return;
    try {
      final data =
          await Api.instance.get('/big2/rooms/${widget.roomId}/table') as Map;
      if (!mounted) return;
      // Whether this table had been read before this read: what follows is the difference between
      // the two, and there is no difference to announce on the first one.
      final seen = _tableSeen;
      _tableSeen = true;
      final game = data['game'] as Map?;
      final gameId = (game?['id'] as num?)?.toInt();
      final plays = (game?['plays'] as List? ?? const []).length;
      if (seen && gameId != null) {
        if (gameId == _gameSeen) {
          // A card has gone down on the table since this screen last looked: the slap of it, once,
          // however many plays arrived together (services/sound_service.dart).
          if (plays > _playsSeen) unawaited(SoundService.instance.cardDrop());
        } else {
          // A game has just been dealt. Where the table is played for an entry fee, every seat's
          // chips go into the middle first, and then thirteen cards go out to each of them.
          final stake =
              ((data['room'] as Map?)?['base_stake'] as num?)?.toInt() ?? 0;
          if (stake > 0) unawaited(SoundService.instance.chips());
          unawaited(SoundService.instance.dealCards());
        }
      }
      _gameSeen = gameId;
      _playsSeen = plays;
      // A game this player was in has just settled: WIN or LOSE, what it came to, and the chips
      // going into or out of their wallet (big2_result_overlay.dart).
      final settled = data['last_result'] as Map?;
      final settledId = (settled?['id'] as num?)?.toInt();
      if (game == null &&
          settled != null &&
          settledId != null &&
          settledId != _resultShown) {
        final me = context.read<Session>().user?['id'];
        final seat = (settled['seats'] as List? ?? const [])
            .cast<Map>()
            .where((row) => row['user_id'] == me)
            .firstOrNull;
        if (seat != null) {
          final wallet = (data['my_points'] as num?)?.toInt() ?? 0;
          final moved =
              ((seat['delta'] as num?)?.toInt() ?? 0) -
              ((seat['fee'] as num?)?.toInt() ?? 0);
          _resultShown = settledId;
          _walletBefore = wallet - moved;
          _result = seat;
          // The money moving: chips coming back to this player, or the table taking theirs.
          if (seen) {
            unawaited(
              ((seat['cards_left'] as num?)?.toInt() ?? 1) == 0 || moved > 0
                  ? SoundService.instance.returnChips()
                  : SoundService.instance.loseChips(),
            );
          }
        }
      }
      setState(() {
        table = data;
        error = null;
        // A card no longer in hand cannot stay lifted.
        final mine = ((data['game'] as Map?)?['my_cards'] as List? ?? const [])
            .map((card) => big2CardValue(card as Map))
            .toSet();
        picked.removeWhere((value) => !mine.contains(value));
      });
    } catch (e) {
      if (!mounted) return;
      // The table is gone — shut, or this player is no longer at it: leave rather than sit on it.
      if (e is ApiException && e.status == 404) {
        _leaveClosedTable();
        return;
      }
      setState(() => error = '$e');
    }
  }

  // Everything opened over the table goes with it, so a dialog on top cannot take the pop meant for
  // the table and leave the player on a screen that can no longer be read.
  void _leaveClosedTable() {
    if (_closed || !mounted) return;
    _closed = true;
    final navigator = Navigator.of(context);
    final route = ModalRoute.of(context);
    GameMessages.of(
      context,
    ).showSnackBar(const SnackBar(content: Text('စားပွဲ ပိတ်လိုက်ပါပြီ')));
    navigator.popUntil((entry) => entry == route || entry.isFirst);
    if (navigator.canPop()) navigator.pop();
  }

  Future<void> _editRules(Map room) async {
    try {
      final features = await Api.instance.get('/big2/features') as Map;
      final terms = features['terms'] as Map? ?? const {};
      if (!mounted) return;
      final next = await showBig2RulesSheet(context, room: room, terms: terms);
      if (next == null || !mounted) return;
      await _act(
        () => Api.instance.patch('/big2/rooms/${widget.roomId}', next),
        done: 'စည်းမျဉ်း သိမ်းပြီး — နောက်ပွဲမှ အသက်ဝင်',
      );
    } catch (e) {
      if (mounted)
        GameMessages.of(context).showSnackBar(SnackBar(content: Text('$e')));
    }
  }

  // Out of the table: the seat is given up at once, so the player is no longer among its players
  // and nothing waits on them. A game being played is finished by a bot standing in for them, and
  // their own stake and result are still theirs (services/big2-rooms.js).
  Future<void> _leave() async {
    if (_closed) {
      if (mounted && Navigator.of(context).canPop())
        Navigator.of(context).pop();
      return;
    }
    final playing = (table?['game'] as Map?) != null;
    if (playing) {
      if (_confirmingLeave) return;
      _confirmingLeave = true;
      final go = await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: const Text('စားပွဲမှ ထွက်မည်'),
          content: const Text(
            'ပွဲ ကစားနေဆဲ ဖြစ်သည် — ထွက်ပါက Bot က သင့်ကိုယ်စား ဖဲကို ဆက်ချပေးမည်။ '
            'ပွဲပြီးပါက အရှုံးအနိုင်ကို သင့်ပွိုင့်တွင် ရှင်းမည်။',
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
      if (go != true || !mounted || _closed) return;
    }
    _closed = true;
    _poll?.cancel();
    _tick?.cancel();
    final navigator = Navigator.of(context);
    final roomId = widget.roomId;
    unawaited(() async {
      try {
        await Api.instance.post('/big2/rooms/$roomId/leave', {});
      } catch (_) {}
    }());
    GameRoomsShell.leaveTable();
    if (navigator.canPop()) navigator.pop();
  }

  Future<void> _act(Future<dynamic> Function() action, {String? done}) async {
    if (busy) return;
    final session = context.read<Session>();
    final messenger = GameMessages.of(context);
    setState(() => busy = true);
    try {
      await action();
      picked.clear();
      await session.refresh();
      if (done != null) messenger.showSnackBar(SnackBar(content: Text(done)));
    } catch (e) {
      final stale =
          e is ApiException &&
          (e.status == 404 ||
              e.message.contains('Game not found') ||
              e.message.contains('ပြီးသွား'));
      if (!stale) messenger.showSnackBar(SnackBar(content: Text('$e')));
    } finally {
      if (mounted) setState(() => busy = false);
      await _load();
    }
  }

  List<Map> get _pickedCards {
    final mine = ((table?['game'] as Map?)?['my_cards'] as List? ?? const [])
        .cast<Map>();
    return mine.where((card) => picked.contains(big2CardValue(card))).toList();
  }

  // The hand's cheapest play of `size` cards that answers what is on the table, or null when it has
  // none — which is how the ဖဲရွေး buttons know which of them to offer. The server checks every play
  // again when it is sent, so this only ever saves the player the picking (big2_plays.dart).
  List<Map>? _pick(int size) {
    final game = table?['game'] as Map?;
    if (game == null || game['my_turn'] != true) return null;
    final mine = (game['my_cards'] as List? ?? const []).cast<Map>();
    final onTable = (game['table'] as Map?)?['cards'] as List?;
    return pickBig2Play(
      mine,
      onTable?.cast<Map>(),
      size,
      mustInclude: game['must_include'] as Map?,
    );
  }

  // The window the player has to move, counted from the gap the server reported rather than from
  // the phone's own clock, which may be anywhere.
  int? get _seconds {
    final game = table?['game'] as Map?;
    final deadline = (game?['turn_deadline_ms'] as num?)?.toInt();
    final serverNow = (game?['server_now_ms'] as num?)?.toInt();
    if (deadline == null || serverNow == null) return null;
    return ((deadline - serverNow) / 1000).ceil().clamp(0, 999);
  }

  @override
  Widget build(BuildContext context) {
    if (table == null) {
      return Scaffold(
        backgroundColor: GameTableStyle.big2.nightBg,
        body: Center(
          child: error == null
              ? const CircularProgressIndicator()
              : Text(
                  'ရယူ၍မရပါ: $error',
                  style: const TextStyle(color: Colors.white70),
                ),
        ),
      );
    }
    final room = table!['room'] as Map;
    final game = table!['game'] as Map?;
    final members = (table!['members'] as List? ?? const []);
    final me = context.watch<Session>().user?['id'];
    final mine = (game?['my_cards'] as List? ?? const []).cast<Map>();
    final onTable = game?['table'] as Map?;
    final myTurn = game?['my_turn'] == true;
    final iAmOwner = room['owner_id'] == me;
    final atTable =
        ((room['people_count'] as num?)?.toInt() ?? 0) +
        ((room['bot_count'] as num?)?.toInt() ?? 0);
    // A player's own table is dealt by whoever opened it; at the house's table anybody seated may,
    // since the bots hold the other seats and there is nobody to wait for.
    final canStart =
        game == null && atTable >= 2 && (iAmOwner || room['kind'] == 'public');

    final body = PopScope(
      // The phone's own back gesture is the same thing as the button: leave the table, not just the
      // screen, so a player is never left seated at a table they think they have walked out of.
      canPop: false,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop && !busy) _leave();
      },
      child: Scaffold(
        backgroundColor: GameTableStyle.big2.nightBg,
        endDrawer: _drawer(room, members, me),
        // The table above, the buttons below it: nothing is laid over the player's own cards, which
        // is where they have to be able to see and tap every one of thirteen.
        body: Column(
          children: [
            Expanded(
              child: Stack(
                children: [
                  Positioned.fill(
                    child: Big2Table(
                      room: room,
                      game: game,
                      members: members,
                      userId: me,
                      selected: picked,
                      onToggle: (card) => setState(() {
                        final value = big2CardValue(card);
                        if (!picked.remove(value)) picked.add(value);
                      }),
                      lastResult: table!['last_result'] as Map?,
                      seconds: _seconds,
                      myPoints: (table!['my_points'] as num?)?.toInt(),
                    ),
                  ),
                  // Leave + room title/ID/timer on the left; refresh/about stay clear on the right.
                  Positioned(
                    top: 0,
                    left: 0,
                    right: 0,
                    child: SafeArea(
                      child: Padding(
                        padding: const EdgeInsets.fromLTRB(8, 2, 4, 0),
                        child: Row(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            OutlinedButton.icon(
                              onPressed: _leave,
                              icon: const Icon(Icons.logout, size: 16),
                              label: const Text('ထွက်မည်'),
                              style: OutlinedButton.styleFrom(
                                foregroundColor: const Color(0xffffc9a3),
                                side: const BorderSide(
                                  color: Color(0x66ffc9a3),
                                ),
                                padding: const EdgeInsets.symmetric(
                                  horizontal: 10,
                                  vertical: 2,
                                ),
                                minimumSize: Size.zero,
                                visualDensity: VisualDensity.compact,
                                tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                              ),
                            ),
                            const SizedBox(width: 8),
                            Expanded(
                              child: RoomTitleBlock(
                                title:
                                    '${room['name'] ?? 'ဘစ်ဂျူး #${widget.roomId}'}',
                                roomId: widget.roomId,
                                private: room['kind'] == 'private',
                                timerGame: room['kind'] == 'private'
                                    ? 'big2'
                                    : null,
                              ),
                            ),
                            if (error != null)
                              const Padding(
                                padding: EdgeInsets.only(top: 4),
                                child: Icon(
                                  Icons.cloud_off,
                                  color: Colors.orangeAccent,
                                  size: 18,
                                ),
                              ),
                            IconButton(
                              visualDensity: VisualDensity.compact,
                              onPressed: busy ? null : () => _load(),
                              icon: const Icon(
                                Icons.refresh,
                                color: Colors.white,
                              ),
                            ),
                            Builder(
                              builder: (context) => IconButton(
                                visualDensity: VisualDensity.compact,
                                onPressed: () =>
                                    Scaffold.of(context).openEndDrawer(),
                                icon: const Icon(
                                  Icons.info_outline,
                                  color: Colors.white,
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
                  // The dealer working the deck as the player comes to the table. Over the felt but inside
                  // it, so the bar of buttons below is never covered.
                  if (_shuffling)
                    CardShuffleAnimation(
                      onDone: () {
                        if (mounted) setState(() => _shuffling = false);
                      },
                    ),
                ],
              ),
            ),
            _bar(
              room,
              game,
              mine,
              myTurn: myTurn,
              onTable: onTable,
              canStart: canStart,
              iAmOwner: iAmOwner,
            ),
          ],
        ),
      ),
    );
    final seat = _result;
    if (seat == null) return body;
    // Over everything, until it is tapped away: what the game that has just finished did.
    return Stack(
      children: [
        body,
        Big2ResultOverlay(
          won: ((seat['cards_left'] as num?)?.toInt() ?? 1) == 0,
          delta: (seat['delta'] as num?)?.toInt() ?? 0,
          fee: (seat['fee'] as num?)?.toInt() ?? 0,
          cardsLeft: (seat['cards_left'] as num?)?.toInt() ?? 0,
          walletBefore: _walletBefore ?? 0,
          walletAfter: (table!['my_points'] as num?)?.toInt() ?? 0,
          onClose: () => setState(() => _result = null),
        ),
      ],
    );
  }

  // What there is to do, under the cards rather than over them: the ဖဲရွေး buttons for the sizes
  // this hand can actually answer with, then Pass and ချမည်.
  Widget _bar(
    Map room,
    Map? game,
    List<Map> mine, {
    required bool myTurn,
    required Map? onTable,
    required bool canStart,
    required bool iAmOwner,
  }) {
    final sizes = game == null || !myTurn
        ? const <int>[]
        : [
            for (final size in big2PlaySizes)
              if (_pick(size) != null) size,
          ];
    return Container(
      width: double.infinity,
      color: ShanPalette.nightMid,
      padding: const EdgeInsets.fromLTRB(10, 6, 10, 6),
      child: SafeArea(
        top: false,
        child: Row(
          children: [
            // On the left, what the table is waiting for or what is being played for the player.
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                children: [
                  if (game == null)
                    Text(
                      canStart
                          ? 'ပွဲစနိုင်ပါပြီ'
                          : room['kind'] == 'public'
                          ? 'ကစားသမား စောင့်ဆိုင်းနေသည်'
                          : 'ကစားခန်း ဖွင့်ထားသူ ပွဲစသည်အထိ စောင့်ပါ',
                      style: const TextStyle(
                        color: Colors.white70,
                        fontSize: 12,
                      ),
                    )
                  else if (game['my_seat_bot_played'] == true)
                    Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        const Text(
                          'သင့်ကိုယ်စား Bot ကစားပေးနေသည်',
                          style: TextStyle(
                            color: ShanPalette.gold,
                            fontSize: 11,
                            fontWeight: FontWeight.bold,
                          ),
                        ),
                        ShanActionButton(
                          label: 'ပြန်ကစားမည်',
                          onPressed: busy
                              ? null
                              : () => _act(
                                  () => Api.instance.post(
                                    '/big2/games/${game['id']}/resume',
                                    {},
                                  ),
                                  done: 'သင့်အလှည့် ပြန်ရပါပြီ',
                                ),
                        ),
                      ],
                    )
                  else if (!myTurn)
                    const Text(
                      'အခြားသူ၏ အလှည့်',
                      style: TextStyle(color: Colors.white54, fontSize: 12),
                    )
                  else if (sizes.isEmpty && onTable != null)
                    const Text(
                      'ဖိနိုင်သော ဖဲ မရှိပါ — Pass',
                      style: TextStyle(color: Color(0xffffc9a3), fontSize: 12),
                    )
                  else
                    Text(
                      _pickedCards.isEmpty
                          ? 'ဖဲရွေးပါ (သို့) အောက်မှ အရေအတွက် နှိပ်ပါ'
                          : 'ရွေးထား ${_pickedCards.length} ချပ်',
                      style: const TextStyle(
                        color: Colors.white70,
                        fontSize: 12,
                      ),
                    ),
                  if (sizes.isNotEmpty)
                    Padding(
                      padding: const EdgeInsets.only(top: 4),
                      child: Wrap(
                        spacing: 4,
                        children: [
                          for (final size in sizes)
                            ShanActionButton(
                              label: '$size ချပ်',
                              primary: false,
                              onPressed: busy
                                  ? null
                                  : () => setState(() {
                                      picked
                                        ..clear()
                                        ..addAll(
                                          _pick(size)!.map(big2CardValue),
                                        );
                                    }),
                            ),
                        ],
                      ),
                    ),
                ],
              ),
            ),
            const SizedBox(width: 8),
            if (canStart && iAmOwner && room['kind'] != 'public')
              ShanActionButton(
                label: 'စည်းမျဉ်း',
                primary: false,
                onPressed: busy ? null : () => _editRules(room),
              ),
            if (canStart)
              ShanActionButton(
                label: 'ပွဲစမည်',
                onPressed: busy
                    ? null
                    : () => _act(
                        () => Api.instance.post(
                          '/big2/rooms/${widget.roomId}/start',
                          {},
                        ),
                      ),
              ),
            if (game != null && mine.isNotEmpty) ...[
              ShanActionButton(
                label: 'Pass',
                primary: false,
                onPressed: busy || !myTurn || onTable == null
                    ? null
                    : () => _act(
                        () => Api.instance.post(
                          '/big2/games/${game['id']}/pass',
                          {},
                        ),
                        done: 'Pass လုပ်ပြီးပါပြီ',
                      ),
              ),
              ShanActionButton(
                label: _pickedCards.isEmpty
                    ? 'ချမည်'
                    : 'ချမည် (${_pickedCards.length})',
                onPressed: busy || !myTurn || _pickedCards.isEmpty
                    ? null
                    : () => _act(
                        () => Api.instance.post(
                          '/big2/games/${game['id']}/play',
                          {'cards': _pickedCards},
                        ),
                      ),
              ),
            ],
          ],
        ),
      ),
    );
  }

  // The figures that do not belong on the felt: what the table is played for, who is at it, this
  // player's own points, what the last game did, and the way out of the table.
  Widget _drawer(Map room, List members, Object? me) => Drawer(
    width: 330,
    child: SafeArea(
      child: ListView(
        children: [
          ListTile(
            title: Text(
              '${room['name'] ?? 'ဘစ်ဂျူး #${widget.roomId}'}',
              style: const TextStyle(fontWeight: FontWeight.w800),
            ),
            subtitle: Text(
              [
                if (room['kind'] != 'public') 'Room ID: ${widget.roomId}',
                room['kind'] == 'public'
                    ? 'အများသုံး စားပွဲ'
                    : 'ကိုယ်ပိုင် စားပွဲ',
                'ကစားသမား ${room['people_count']}/${room['seats']}',
                if (((room['bot_count'] as num?)?.toInt() ?? 0) > 0)
                  'Bot ${room['bot_count']}',
              ].join(' · '),
            ),
          ),
          const Divider(height: 1),
          ListTile(
            dense: true,
            title: Text(
              'ကဒ်တစ်ချပ်: ${shanPointLabel((room['per_card'] as num?) ?? 0)} point',
            ),
            subtitle: const Text(
              'ရှုံးသူ၏ လက်ထဲ ကျန်ခဲ့သော ကဒ်တစ်ချပ်စီအတွက်။ ၈ ချပ်အထက် ၂ ဆ၊ ၁၀ ချပ်အထက် ၃ ဆ၊ ၁၃ ချပ် ၄ ဆ',
            ),
          ),
          if (((room['base_stake'] as num?)?.toInt() ?? 0) > 0)
            ListTile(
              dense: true,
              title: Text(
                'ပွဲဝင်ကြေး: ${shanPointLabel(room['base_stake'] as num)} point',
              ),
              subtitle: const Text(
                'ကစားသမားတိုင်း ထည့်ရမည် — နိုင်သူ အကုန်ယူမည် (အကောက် ဖြတ်ပြီး)',
              ),
            ),
          ListTile(
            dense: true,
            title: Text(
              room['settle_all'] == true ? 'ပတ်လှည့်ရှင်း' : 'နိုင်သူသာ ရှင်း',
            ),
            subtitle: Text(
              room['settle_all'] == true
                  ? 'ကစားသမားအားလုံး အချင်းချင်း ကဒ်ကျန်ကွာဟမှုအလိုက် ရှင်းမည်'
                  : 'ရှုံးသူတိုင်း မိမိကဒ်အတွက် နိုင်သူကို ပေးမည်',
            ),
          ),
          if (room['owner_id'] == me &&
              room['kind'] != 'public' &&
              (table?['game'] as Map?) == null)
            ListTile(
              leading: const Icon(Icons.tune),
              title: const Text('စည်းမျဉ်း / အလျော်အဆ ပြင်မည်'),
              subtitle: const Text('ပွဲမစမီ — နောက်တစ်ပွဲမှ အသက်ဝင်'),
              onTap: busy
                  ? null
                  : () async {
                      Navigator.of(context).pop();
                      await _editRules(room);
                    },
            ),
          const Divider(height: 1),
          ListTile(
            dense: true,
            title: Text(
              'ကိုယ်ပိုင် ပွိုင့်: ${shanPointLabel((table?['my_points'] as num?) ?? 0)}',
              style: const TextStyle(fontWeight: FontWeight.bold),
            ),
          ),
          for (final member in members.cast<Map>())
            ListTile(
              dense: true,
              leading: const Icon(Icons.person_outline),
              title: Text(shanPlayerName(members, member['id'], userId: me)),
              trailing: Text(
                '${shanPointLabel((member['points'] as num?) ?? 0)} point',
              ),
            ),
          const Divider(height: 1),
          if ((table?['last_result'] as Map?) != null) ...[
            const ListTile(
              dense: true,
              title: Text(
                'ပြီးခဲ့သော ပွဲ',
                style: TextStyle(fontWeight: FontWeight.bold),
              ),
            ),
            for (final seat
                in ((table!['last_result'] as Map)['seats'] as List? ??
                        const [])
                    .cast<Map>())
              ListTile(
                dense: true,
                title: Text(
                  '${seat['name_mm'] ?? seat['name'] ?? seat['username']}'
                  '${((seat['cards_left'] as num?)?.toInt() ?? 1) == 0 ? ' — နိုင်' : ''}',
                ),
                subtitle: Text(
                  'ကဒ်ကျန် ${seat['cards_left']} · အရှုံးအနိုင် ${seat['delta']}'
                  '${((seat['fee'] as num?)?.toInt() ?? 0) == 0 ? '' : ' (အကောက် ${seat['fee']})'}',
                ),
              ),
            const Divider(height: 1),
          ],
          ListTile(
            leading: const Icon(Icons.logout),
            title: const Text('စားပွဲမှ ထွက်မည်'),
            onTap: () {
              Navigator.of(context).pop();
              unawaited(_leave());
            },
          ),
          if (room['owner_id'] == me && room['kind'] != 'public')
            ListTile(
              leading: const Icon(Icons.delete_outline, color: Colors.red),
              title: const Text(
                'စားပွဲ ဖျက်မည်',
                style: TextStyle(color: Colors.red),
              ),
              onTap: busy
                  ? null
                  : () async {
                      final navigator = Navigator.of(context);
                      navigator.pop();
                      await _act(
                        () => Api.instance.post(
                          '/big2/rooms/${widget.roomId}/close',
                          {},
                        ),
                      );
                      if (mounted) navigator.maybePop();
                    },
            ),
        ],
      ),
    ),
  );
}
