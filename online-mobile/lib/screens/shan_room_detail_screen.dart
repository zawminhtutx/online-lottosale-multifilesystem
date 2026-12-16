import 'dart:async';
import 'dart:math';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';
import '../services/api.dart';
import '../services/session.dart';
import '../services/sound_service.dart';
import '../widgets/game_message.dart';
import 'game_rooms_shell.dart';
import 'player_avatars.dart';
import 'private_room_rules_sheet.dart';
import 'shan_seats.dart';
import 'shan_invite_sheet.dart';
import 'shan_table.dart';
import '../widgets/room_title_block.dart';
import '../widgets/shan/shan_action_button.dart';
import '../widgets/shan/shan_chip_stack.dart';
import '../widgets/shan/shan_palette.dart';
import 'game_table_style.dart';
import 'shan_catch_animation.dart';
import 'card_shuffle_animation.dart';
import 'qr_scan_screen.dart';

/// A room's time left, as the table and the room list both show it: h:mm:ss while there is an hour
/// to go, mm:ss after that.
String shanClock(int ms) {
  final total = ms ~/ 1000;
  final hours = total ~/ 3600;
  final minutes = (total % 3600) ~/ 60;
  final seconds = total % 60;
  String two(int value) => value.toString().padLeft(2, '0');
  return hours > 0
      ? '$hours:${two(minutes)}:${two(seconds)}'
      : '${two(minutes)}:${two(seconds)}';
}

class ShanRoomDetailScreen extends StatefulWidget {
  const ShanRoomDetailScreen({
    super.key,
    required this.roomId,
    this.onlinePublic = false,
  });
  final int roomId;
  final bool onlinePublic;
  @override
  State<ShanRoomDetailScreen> createState() => _ShanRoomDetailScreenState();
}

class _ShanRoomDetailScreenState extends State<ShanRoomDetailScreen>
    with WidgetsBindingObserver {
  static const localTest = bool.fromEnvironment('SHAN_LOCAL_GAME');
  late Future<dynamic> _room;
  late Future<dynamic> _game;
  Map? _latestGame;
  bool _busy = false;
  bool _left = false;
  bool _confirmingLeave = false;
  String? _pendingBetId;
  int? _pendingBetHand, _pendingBetStake;

  /// On-table draft stake while betting (no dialog). Reset when the hand changes.
  int _draftStake = 0;
  int? _draftStakeHandId;
  Timer? _timer;
  Timer? _countdownTimer;
  int _serverOffsetMs = 0;
  bool _polling = false;
  int _revision = 0;
  bool _soundEnabled = true;
  // The table's sounds are worked out by comparing one read of the game with the last: these hold
  // what the last read showed. See _cue().
  Object? _cueHand;
  int _cueCards = 0;
  bool _cuePrompt = false;
  String? _cueStatus;
  int _cueBets = 0;
  bool _cueDo = false;
  Object? _cueSettled;
  bool _settleSeen = false;
  int? _cueBankroll;

  /// ၂ဆ / ၃ဆ already called for this hand, so settlement does not say it again.
  int? _spokenOdds;
  // The dealer is working the deck: shown once, as the player comes to the table.
  bool _shuffling = true;
  final Set<Object> _seenCatches = {};
  final List<Map> _catchQueue = [];
  bool _catchEventsInitialized = false;
  Object? _lastBankerId;
  Map? _activeCatch;
  Timer? _catchTimer;
  int _roomDialogs = 0;
  // When the room's rented time runs out, on this phone's clock. Null: the room never expires.
  int? _roomEndsAtMs;
  Map? _lastTimedRoom;
  String? _warnedExpiry;
  final Set<int> _warnedMinutes = {};
  bool _renewPromptOpen = false;
  bool _roomClosed = false;
  // A hand is being bet on or played: at a shared table nobody should wait five seconds to see
  // another player's stake or move, so the table is read every second while one is live.
  bool _tableLive = false;
  String? _cashoutRequestId;
  int? _cashoutPoints;
  String? _purchaseRequestId;
  int? _purchasePoints;
  String? _cardRequestId, _cardRequestCode;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    GameRoomsShell.enterTable();
    _room = _load();
    _game = _loadGame();
    _timer = Timer.periodic(const Duration(seconds: 5), (_) => _poll());
    _countdownTimer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (!mounted) return;
      _checkRoomRenewal();
      // The room's own clock has run down: ask at once rather than on the five-second tick, so that
      // a room closing itself takes its players out of the table within the second.
      final ends = _roomEndsAtMs;
      if (ends != null &&
          !_roomClosed &&
          DateTime.now().millisecondsSinceEpoch >= ends) {
        _poll();
        return;
      }
      // The hand, every second — including the gap before the next one starts. A five-second
      // tick left the table looking unstarted after the server had already dealt.
      _poll(full: false);
    });
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _timer?.cancel();
    _countdownTimer?.cancel();
    _catchTimer?.cancel();
    GameRoomsShell.leaveTable();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) GameRoomsShell.enterTable();
  }

  // What a live hand costs the line. The table changes by the second — cards, stakes, whose turn it
  // is — so it is read every second. The room's own list (who is seated, their points, how long the
  // room has left) and the lottery wallet change at a human pace, so they ride the five-second tick
  // instead: one request a second at a live table rather than four.
  Future<void> _poll({bool full = true}) async {
    if (!mounted ||
        _busy ||
        _polling ||
        (ModalRoute.of(context)?.isCurrent != true && _roomDialogs == 0) ||
        WidgetsBinding.instance.lifecycleState != AppLifecycleState.resumed) {
      return;
    }
    _polling = true;
    final revision = _revision;
    try {
      final values = await Future.wait([_loadGame(), if (full) _load()]);
      final game = values[0];
      final room = values.length > 1 ? values[1] : null;
      if (full && mounted && _activeCatch == null && _catchQueue.isEmpty)
        await context.read<Session>().refresh();
      if (mounted &&
          !_busy &&
          revision == _revision &&
          ModalRoute.of(context)?.isCurrent == true) {
        setState(() {
          _game = Future.value(game);
          if (room != null) _room = Future.value(room);
        });
      }
    } catch (error) {
      // A room that has run out of time is no longer served to its players: leave rather than sit
      // on a dead table. Anything else keeps the last view for the next poll.
      if (error is ApiException && error.status == 404) _leaveClosedRoom();
    } finally {
      _polling = false;
    }
  }

  Future<dynamic> _load() async {
    final room = await Api.instance.get('/shan/rooms/${widget.roomId}') as Map;
    _lastTimedRoom = room;
    final left = (room['time_left_ms'] as num?)?.toInt();
    _roomEndsAtMs = left == null
        ? null
        : DateTime.now().millisecondsSinceEpoch + left;
    return room;
  }

  void _checkRoomRenewal() {
    final room = _lastTimedRoom;
    final expiry = room?['expires_at'] as String?;
    final ends = _roomEndsAtMs;
    if (room == null ||
        room['kind'] != 'private' ||
        expiry == null ||
        ends == null)
      return;
    if (_warnedExpiry != expiry) {
      _warnedExpiry = expiry;
      _warnedMinutes.clear();
    }
    final left = ends - DateTime.now().millisecondsSinceEpoch;
    final warning = left > 0 && left <= 5 * 60000
        ? 5
        : left > 0 && left <= 10 * 60000
        ? 10
        : 0;
    if (warning == 0 ||
        _warnedMinutes.contains(warning) ||
        _renewPromptOpen ||
        _busy ||
        _roomDialogs > 0 ||
        ModalRoute.of(context)?.isCurrent != true)
      return;
    _warnedMinutes.add(warning);
    _renewPromptOpen = true;
    unawaited(SystemSound.play(SystemSoundType.alert));
    unawaited(_offerRoomRenewal(expiry, warning));
  }

  Future<void> _offerRoomRenewal(String expiry, int minutes) async {
    try {
      final features = await Api.instance.get('/shan/features') as Map;
      final rent = features['room_rent'] as Map;
      final price = (rent['hour_price'] as num).toInt();
      final options = (rent['options'] as List).cast<Map>();
      if (!mounted || options.isEmpty) return;
      final hours = await _showRoomDialog<int>(
        (ctx) => SimpleDialog(
          title: Text('အခန်းအချိန် $minutes မိနစ်ခန့် ကျန်ပါသည်'),
          children: [
            const Padding(
              padding: EdgeInsets.fromLTRB(24, 0, 24, 8),
              child: Text(
                'အခန်းဆက်ယူမှာလား?\n'
                'player တစ်ဦးဦး ဆက်ယူနိုင်သည်။ ဆက်ယူသူ၏ point မှ အခန်းခ နုတ်ပြီး နာရီ ထပ်ပေါင်းမည်။\n'
                'မယူရင် နာရီပြည့်တာနဲ့ အခန်း ပိတ်မည်။',
              ),
            ),
            for (final option in options)
              SimpleDialogOption(
                onPressed: () =>
                    Navigator.pop(ctx, (option['hours'] as num).toInt()),
                child: Text(
                  'ဆက်ယူမည် — ${option['hours']} နာရီ (${option['points']} point)',
                ),
              ),
            SimpleDialogOption(
              onPressed: () => Navigator.pop(ctx),
              child: const Text(
                'မယူပါ — အခန်းပိတ်မည်',
                style: TextStyle(color: Colors.redAccent),
              ),
            ),
          ],
        ),
      );
      if (hours == null || !mounted) return;
      await Api.instance.post('/shan/rooms/${widget.roomId}/renew', {
        'hours': hours,
        'expected_expires_at': expiry,
        'expected_price': price,
      });
      if (!mounted) return;
      GameMessages.of(context).showSnackBar(
        const SnackBar(content: Text('အခန်းအချိန် ဆက်ယူပြီးပါပြီ')),
      );
      await _poll();
    } catch (e) {
      if (mounted)
        GameMessages.of(context).showSnackBar(SnackBar(content: Text('$e')));
    } finally {
      _renewPromptOpen = false;
    }
  }

  // The room closes itself when its hours are up, and its owner may shut it; either way the server
  // stops serving it to the players in it, and nobody is left sitting on a dead table.
  //
  // Everything opened over the table goes with it — a dialog or a sheet on top used to take the pop
  // meant for the table and leave the player on a screen that could no longer be read.
  void _leaveClosedRoom() {
    if (_roomClosed || !mounted) return;
    _roomClosed = true;
    final navigator = Navigator.of(context);
    final table = ModalRoute.of(context);
    GameMessages.of(
      context,
    ).showSnackBar(const SnackBar(content: Text('Room ပိတ်လိုက်ပါပြီ')));
    navigator.popUntil((route) => route == table || route.isFirst);
    if (navigator.canPop()) navigator.pop();
  }

  // Points back to money, at 100 Ks a point less the fee the admin set. The fee is on the screen
  // before the player confirms, and again in what comes back.
  Future<void> _cashout(int available, int feePercent) async {
    final controller = TextEditingController();
    final confirmed = await showDialog<int>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, refresh) {
          final points = int.tryParse(controller.text.trim()) ?? 0;
          final gross = points * 100;
          final fee = gross * feePercent ~/ 100;
          return AlertDialog(
            title: const Text('ပွိုင့် → ငွေ ပြန်လဲမည်'),
            content: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('သုံးနိုင်သော ပွိုင့်: $available'),
                  const Text('ပွိုင့် ၁ = ၁၀၀ ကျပ်'),
                  Text(
                    'ငွေအဖြစ် ပြန်ပြောင်းပါက ပြောင်းရွှေ့ခ $feePercent% ကို ပြန်လည်ရယူမည် ဖြစ်ပါသည်။',
                    style: const TextStyle(fontWeight: FontWeight.bold),
                  ),
                  TextField(
                    controller: controller,
                    autofocus: true,
                    keyboardType: TextInputType.number,
                    onChanged: (_) => refresh(() {}),
                    decoration: const InputDecoration(
                      labelText: 'ပြန်လဲမည့် ပွိုင့်',
                    ),
                  ),
                  if (points > 0)
                    Padding(
                      padding: const EdgeInsets.only(top: 8),
                      child: Text(
                        'ကျပ် $gross — ပြောင်းရွှေ့ခ $fee = လက်ခံရမည် ${gross - fee} ကျပ်',
                        style: const TextStyle(fontWeight: FontWeight.bold),
                      ),
                    ),
                ],
              ),
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(ctx),
                child: const Text('မလုပ်တော့'),
              ),
              FilledButton(
                onPressed: points > 0 && points <= available
                    ? () => Navigator.pop(ctx, points)
                    : null,
                child: const Text('ပြန်လဲမည်'),
              ),
            ],
          );
        },
      ),
    );
    if (confirmed == null || !mounted) return;
    if (_cashoutPoints != confirmed) {
      final random = Random.secure();
      _cashoutRequestId =
          'cashout_${List.generate(32, (_) => random.nextInt(16).toRadixString(16)).join()}';
      _cashoutPoints = confirmed;
    }
    setState(() => _busy = true);
    try {
      final result =
          await Api.instance.post('/game-wallet/cashout', {
                'points': confirmed,
                'request_id': _cashoutRequestId,
              })
              as Map;
      _cashoutRequestId = null;
      _cashoutPoints = null;
      if (!mounted) return;
      await context.read<Session>().refresh();
      if (!mounted) return;
      setState(() {
        _revision++;
        _room = _load();
        _game = _loadGame();
      });
      GameMessages.of(context).showSnackBar(
        SnackBar(
          content: Text(
            'ပွိုင့် ${result['points']} → ${result['credited']} ကျပ် ထည့်ပြီးပါပြီ (ပြောင်းရွှေ့ခ ${result['fee']} ကျပ်)',
          ),
        ),
      );
    } catch (e) {
      if (mounted)
        GameMessages.of(context).showSnackBar(SnackBar(content: Text('$e')));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  // Money into points, at the table. A player who runs dry mid-game buys here instead of walking
  // back out to the wallet screen and losing their seat: 100 Ks a point, the rate the wallet screen
  // quotes, with the cost on the screen before they confirm. Lottery credit is never spendable on
  // points — the server refuses a purchase the wallet itself cannot cover — so the button goes dead
  // once the cost passes the balance rather than failing at the server.
  Future<void> _buyPoints(int walletKyats) async {
    final session = context.read<Session>();
    final controller = TextEditingController();
    final confirmed = await showDialog<int>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, refresh) {
          final points = int.tryParse(controller.text.trim()) ?? 0;
          final cost = points * 100;
          final tooMuch = cost > walletKyats;
          return AlertDialog(
            title: const Text('ငွေ → ပွိုင့် ဝယ်မည်'),
            content: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('2D/3D wallet: ${session.money(walletKyats)} ကျပ်'),
                  const Text('ကျပ် ၁၀၀ = ၁ ပွိုင့်'),
                  TextField(
                    controller: controller,
                    autofocus: true,
                    keyboardType: TextInputType.number,
                    inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                    onChanged: (_) => refresh(() {}),
                    decoration: const InputDecoration(
                      labelText: 'ဝယ်မည့် ပွိုင့်',
                    ),
                  ),
                  if (points > 0)
                    Padding(
                      padding: const EdgeInsets.only(top: 8),
                      child: Text(
                        tooMuch
                            ? 'ကုန်ကျမည့်ငွေ ${session.money(cost)} ကျပ် — wallet ငွေ မလုံလောက်ပါ'
                            : 'wallet မှ ဖြတ်မည့်ငွေ: ${session.money(cost)} ကျပ်',
                        style: TextStyle(
                          fontWeight: FontWeight.bold,
                          color: tooMuch
                              ? Theme.of(ctx).colorScheme.error
                              : null,
                        ),
                      ),
                    ),
                ],
              ),
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(ctx),
                child: const Text('မလုပ်တော့'),
              ),
              FilledButton(
                onPressed: points > 0 && !tooMuch
                    ? () => Navigator.pop(ctx, points)
                    : null,
                child: const Text('ဝယ်မည်'),
              ),
            ],
          );
        },
      ),
    );
    if (confirmed == null || !mounted) return;
    // One id per amount, so a tap that times out and is tried again buys the points once.
    if (_purchasePoints != confirmed) {
      final random = Random.secure();
      _purchaseRequestId =
          'points_${List.generate(32, (_) => random.nextInt(16).toRadixString(16)).join()}';
      _purchasePoints = confirmed;
    }
    setState(() => _busy = true);
    try {
      final result =
          await Api.instance.post('/game-wallet/purchase', {
                'points': confirmed,
                'request_id': _purchaseRequestId,
              })
              as Map;
      _purchaseRequestId = null;
      _purchasePoints = null;
      if (!mounted) return;
      await context.read<Session>().refresh();
      if (!mounted) return;
      setState(() {
        _revision++;
        _room = _load();
        _game = _loadGame();
      });
      GameMessages.of(context).showSnackBar(
        SnackBar(
          content: Text(
            'ပွိုင့် ${result['points']} ဝယ်ပြီးပါပြီ — လက်ကျန် ${result['balance']} point',
          ),
        ),
      );
    } catch (e) {
      if (mounted)
        GameMessages.of(context).showSnackBar(SnackBar(content: Text('$e')));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  // A printed card, loaded at the table. The QR on the card holds the code and nothing else, so it
  // is read with the camera or out of a picture of the card (a screenshot, or what the seller sent
  // in a chat) and goes straight in; typing the code by hand still works. The request id is kept
  // per code, so a tap that times out and is tried again loads the card once, never twice.
  Future<void> _redeemCard() async {
    final controller = TextEditingController();
    final code = await showDialog<String>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, refresh) {
          final typed = controller.text.trim().toUpperCase();
          Future<void> scan() async {
            final scanned = await Navigator.of(ctx).push<String>(
              MaterialPageRoute(builder: (_) => const QrScanScreen()),
            );
            final found = (scanned ?? '').trim().toUpperCase();
            if (found.isEmpty || !ctx.mounted) return;
            Navigator.pop(ctx, found);
          }

          return AlertDialog(
            title: const Text('ကဒ်ဖြင့် ပွိုင့်ဖြည့်မည်'),
            content: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Text(
                    'ကဒ်ပေါ်ပါ QR ကို ကင်မရာဖြင့် (သို့) ဖုန်းထဲရှိ ကဒ်ပုံမှ ဖတ်နိုင်သည်။',
                  ),
                  const SizedBox(height: 8),
                  SizedBox(
                    width: double.infinity,
                    child: OutlinedButton.icon(
                      onPressed: scan,
                      icon: const Icon(Icons.qr_code_scanner),
                      label: const Text('QR ဖတ်မည် (ကင်မရာ / ပုံ)'),
                    ),
                  ),
                  const SizedBox(height: 8),
                  TextField(
                    controller: controller,
                    textCapitalization: TextCapitalization.characters,
                    onChanged: (_) => refresh(() {}),
                    decoration: const InputDecoration(
                      labelText: 'ကဒ် ကုဒ်',
                      hintText: 'GP-XXXX-XXXX-XXXX',
                    ),
                  ),
                ],
              ),
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(ctx),
                child: const Text('မလုပ်တော့'),
              ),
              FilledButton(
                onPressed: typed.length >= 6
                    ? () => Navigator.pop(ctx, typed)
                    : null,
                child: const Text('ပွိုင့်ဖြည့်မည်'),
              ),
            ],
          );
        },
      ),
    );
    if (code == null || !mounted) return;
    if (_cardRequestCode != code) {
      final random = Random.secure();
      _cardRequestId =
          'card_${List.generate(32, (_) => random.nextInt(16).toRadixString(16)).join()}';
      _cardRequestCode = code;
    }
    setState(() => _busy = true);
    try {
      final result =
          await Api.instance.post('/game-wallet/redeem', {
                'code': code,
                'request_id': _cardRequestId,
              })
              as Map;
      _cardRequestId = null;
      _cardRequestCode = null;
      if (!mounted) return;
      await context.read<Session>().refresh();
      if (!mounted) return;
      setState(() {
        _revision++;
        _room = _load();
        _game = _loadGame();
      });
      GameMessages.of(context).showSnackBar(
        SnackBar(
          content: Text('ကဒ်မှ ${result['points']} point ဖြည့်ပြီးပါပြီ'),
        ),
      );
    } catch (e) {
      if (mounted)
        GameMessages.of(context).showSnackBar(SnackBar(content: Text('$e')));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<dynamic> _loadGame() async {
    final game =
        await Api.instance.get('/shan/rooms/${widget.roomId}/game') as Map;
    // The table carries the viewer's own purse, and what cashing points back out keeps, so the room
    // can say so before the player confirms. A server too old to send it is asked for the wallet,
    // as this screen used to on every poll.
    if (game['game_point_balance'] == null) {
      final wallet = await Api.instance.get('/game-wallet') as Map;
      game['game_point_balance'] = wallet['balance'];
      game['cashout_fee_percent'] = wallet['cashout_fee_percent'] ?? 5;
    }
    game['cashout_fee_percent'] ??= 5;
    final hand = game['hand'] as Map?;
    _tableLive = hand?['status'] == 'betting' || hand?['status'] == 'playing';
    if (hand?['server_now_ms'] is num)
      _serverOffsetMs =
          (hand!['server_now_ms'] as num).toInt() -
          DateTime.now().millisecondsSinceEpoch;
    if (!mounted) return game;
    final turn = game['turn'] as Map?;
    if (turn != null)
      _lastBankerId = turn['banker_is_bot'] == true
          ? null
          : turn['banker_user_id'];
    _observeCatches(game['catch_events'] as List? ?? const []);
    _cue(game, hand, game['turn'] as Map?);
    return game;
  }

  // What the table has to say for itself since it was last read — cards going out, chips going down,
  // ဒို, and the money at the end of a hand (services/sound_service.dart). Nothing is announced the
  // first time a hand is seen, so walking in on a hand already under way is silent and only what
  // happens from then on is heard.
  void _cue(Map game, Map? hand, Map? turn) {
    final handId = hand?['id'];
    final status = hand?['status'] as String?;
    final cards = (hand?['own_cards'] as List? ?? const []).length;
    final prompt = (hand?['available_actions'] as List? ?? const []).contains(
      'draw',
    );
    final held = (hand?['bets'] as List? ?? const [])
        .where((bet) => bet['status'] == 'held')
        .length;
    final myBet = hand?['my_bet'] as Map?;
    final lastResult = game['last_result'] as Map?;
    final settled = myBet?['status'] == 'settled' ? myBet : lastResult;
    final settledHand = myBet?['status'] == 'settled'
        ? handId
        : lastResult?['hand_id'];
    // ဒိုပြီ, whoever is showing it: this reader's own two cards, or the banker's.
    final showingDo =
        hand?['own_do'] == true ||
        hand?['banker_do'] == true ||
        myBet?['banker_do'] == true;
    final bankroll = (turn?['remaining_bankroll'] as num?)?.toInt();
    final isBanker =
        turn != null &&
        turn['banker_is_bot'] != true &&
        turn['banker_user_id'] == context.read<Session>().user?['id'];
    final fresh = _cueHand != handId;

    if (fresh) _spokenOdds = null;
    if (_soundEnabled && !fresh) {
      // Chips on the felt: one more stake than there was, this reader's own or anybody else's — a
      // player's or a bot's, which is why it is counted off the table rather than off the tap.
      if (held > _cueBets) unawaited(SoundService.instance.chips());
      if (status == 'playing' && _cueStatus == 'betting') {
        // ဖဲဝေသည်: the hand has gone from betting to playing — the cards are going out to the seats.
        unawaited(SoundService.instance.dealCards());
      } else if (cards > _cueCards) {
        // ဖဲဆွဲသည်: one more card in this reader's own hand after the deal — theirs or the banker's.
        unawaited(SoundService.instance.flipCard());
      }
      if (prompt && !_cuePrompt) unawaited(SoundService.instance.shanPrompt());
      final times = shanSpokenTimes(hand?['own_cards'] as List? ?? const []);
      if (times != null && times != _spokenOdds) {
        _spokenOdds = times;
        unawaited(SoundService.instance.shanTimes(times));
      }
      if (showingDo && !_cueDo) {
        unawaited(SoundService.instance.success());
        unawaited(SoundService.instance.crowdCheer());
      }
      // What the hand did to this reader's money. A player hears it from their own bet; the banker
      // is not among the bets, so for them it is the bankroll as it stood before the hand settled —
      // more than that and the table paid them, less and they paid it out.
      if (isBanker) {
        if (status == 'settled' &&
            _cueStatus != 'settled' &&
            bankroll != null &&
            _cueBankroll != null &&
            bankroll != _cueBankroll) {
          final won = bankroll > _cueBankroll!;
          unawaited(
            won
                ? SoundService.instance.returnChips()
                : SoundService.instance.loseChips(),
          );
          unawaited(
            won
                ? SoundService.instance.winnerFanfare()
                : SoundService.instance.losingHorn(),
          );
          if (won) unawaited(SoundService.instance.crowdCheer());
          _speakSettledOdds(lastResult);
        }
      } else if (_settleSeen &&
          settled != null &&
          settledHand != null &&
          settledHand != _cueSettled) {
        final won = settled['outcome'] == 'win';
        unawaited(
          won
              ? SoundService.instance.returnChips()
              : SoundService.instance.loseChips(),
        );
        unawaited(
          won
              ? SoundService.instance.winnerFanfare()
              : SoundService.instance.losingHorn(),
        );
        if (won) unawaited(SoundService.instance.crowdCheer());
        _speakSettledOdds(settled);
      }
    }

    _cueHand = handId;
    _cueStatus = status;
    _cueCards = cards;
    _cuePrompt = prompt;
    _cueBets = held;
    _cueDo = showingDo;
    _cueSettled = settledHand;
    _settleSeen = true;
    // A settlement is judged against the bankroll from before it: once the hand is settled the
    // figure has already moved, and the next hand brings its own.
    if (status != 'settled') _cueBankroll = bankroll;
    _latestGame = game;
  }

  void _speakSettledOdds(Map? settled) {
    final mult = (settled?['multiplier'] as num?)?.toInt();
    if ((mult != 2 && mult != 3) || _spokenOdds == mult) return;
    _spokenOdds = mult;
    unawaited(SoundService.instance.shanTimes(mult!));
  }

  void _observeCatches(List events) {
    final batches = <Object, List<Map>>{};
    for (final raw in events) {
      if (raw is! Map || raw['id'] == null) continue;
      final isNew = _seenCatches.add(raw['id']);
      if (!_catchEventsInitialized || !isNew) continue;
      if ((raw['batch_size'] as num? ?? 1) > 1 && raw['hand_id'] != null) {
        final handId = raw['hand_id'] as Object;
        final batch = batches.putIfAbsent(handId, () {
          final entries = <Map>[];
          _catchQueue.add({'id': 'batch-$handId', 'batch': entries});
          return entries;
        });
        batch.add(Map.of(raw));
      } else {
        _catchQueue.add(Map.of(raw));
      }
    }
    _catchEventsInitialized = true;
    if (_activeCatch == null && _catchQueue.isNotEmpty) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) _showNextCatch();
      });
    }
  }

  void _showNextCatch() {
    if (_roomDialogs > 0 || _activeCatch != null || _catchQueue.isEmpty) return;
    setState(() => _activeCatch = _catchQueue.removeAt(0));
    _catchTimer = Timer(ShanCatchAnimation.durationFor(_activeCatch!), () {
      if (!mounted) return;
      setState(() => _activeCatch = null);
      _showNextCatch();
      if (_activeCatch == null && _catchQueue.isEmpty)
        unawaited(context.read<Session>().refresh());
    });
  }

  Object? _replayBanker(Map event) {
    final batch = event['batch'];
    final first = batch is List && batch.isNotEmpty && batch.first is Map
        ? batch.first as Map
        : event;
    return first.containsKey('banker_user_id')
        ? first['banker_user_id']
        : _lastBankerId;
  }

  Widget _resultTile(Map result, {bool previous = false}) {
    final won = result['outcome'] == 'win';
    final bankerCards = result['banker_cards'] as List? ?? [];
    final playerCards = result['player_cards'] as List? ?? [];
    String cards(List values) =>
        values.map((card) => '${card['rank']} ${card['suit']}').join(', ');
    final amount = won
        ? 'အနိုင်ငွေ: ${result['payout']} · အကောက်: ${result['fee']} point'
        : 'ရှုံးငွေ: ${(result['stake'] as int) * (result['multiplier'] as int)} point';
    return ListTile(
      title: Text(
        '${previous ? 'ယခင်လက် — ' : ''}${won ? 'နိုင်သည်' : 'ရှုံးသည်'}',
      ),
      subtitle: Text(
        'အဆ: ${result['multiplier']} · $amount\nကိုယ့်ဖဲ: ${cards(playerCards)}\nဒိုင်ဖဲ: ${cards(bankerCards)}',
      ),
      isThreeLine: true,
    );
  }

  bool _ownsPrivateRoom(Map room) =>
      room['owner_id'] == context.read<Session>().user?['id'] &&
      room['kind'] != 'public' &&
      !widget.onlinePublic;

  Future<void> _editPayoutRates(Map room) async {
    try {
      final features = await Api.instance.get('/shan/features') as Map;
      final current = Map<String, dynamic>.from(
        room['payout_rates'] as Map? ??
            features['payout_rates'] as Map? ??
            const {},
      );
      final bounds = Map<String, dynamic>.from(
        features['payout_bounds'] as Map? ?? const {},
      );
      if (!mounted) return;
      final next = await showShanRatesSheet(
        context,
        rates: current,
        bounds: bounds,
        title: 'စည်းမျဉ်း / အဆ',
        subtitle:
            'ကစားနေဆဲ ဒိုင်အလှည့်ကို မထိပါ — ဒိုင် ၅ လှည့်ပြီး နောက်ဒိုင်မှ အသက်ဝင်မည်',
      );
      if (next == null || !mounted) return;
      setState(() => _busy = true);
      await Api.instance.patch('/shan/rooms/${widget.roomId}', next);
      if (!mounted) return;
      GameMessages.of(context).showSnackBar(
        const SnackBar(
          content: Text(
            'အဆ သိမ်းပြီး — ဒိုင် ၅ လှည့်ပြီး နောက်ဒိုင်အလှည့်မှ အသက်ဝင်ပါမည်',
          ),
        ),
      );
      setState(() {
        _revision++;
        _room = _load();
        _game = _loadGame();
      });
    } catch (e) {
      if (mounted)
        GameMessages.of(context).showSnackBar(SnackBar(content: Text('$e')));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _perform(
    String path, [
    Map<String, dynamic> body = const {},
  ]) async {
    if (_busy || _activeCatch != null) return;
    final drawing = path.endsWith('/draw') || path.endsWith('/banker-draw');
    _revision++;
    if (drawing && _soundEnabled)
      unawaited(SoundService.instance.rummyWillDraw());
    setState(() => _busy = true);
    if (drawing) _peekDrawnCard();
    try {
      final result = await Api.instance.post(path, body);
      if (!mounted) return;
      if (drawing) _applyDrawnCards(result);
      final game = await _loadGame();
      if (mounted)
        setState(() {
          _game = Future.value(game);
        });
      if (mounted && _activeCatch == null && _catchQueue.isEmpty)
        unawaited(context.read<Session>().refresh());
    } catch (e) {
      if (mounted) {
        GameMessages.of(context).showSnackBar(SnackBar(content: Text('$e')));
        if (drawing)
          setState(() {
            _game = _loadGame();
          });
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  // The drawn card is on the felt before the request returns, face down, so one
  // tap is enough and a second tap is not what makes the card appear.
  void _peekDrawnCard() {
    final game = _latestGame;
    final hand = game?['hand'];
    if (game == null || hand is! Map) return;
    final cards = [
      for (final card in (hand['own_cards'] as List? ?? const [])) card,
    ];
    if (cards.isNotEmpty &&
        cards.last is Map &&
        (cards.last as Map)['pending'] == true)
      return;
    cards.add(const {'pending': true});
    _replaceHand(game, hand, {'own_cards': cards});
  }

  void _applyDrawnCards(dynamic result) {
    if (result is! Map || result['cards'] is! List) return;
    final game = _latestGame;
    final hand = game?['hand'];
    if (game == null || hand is! Map) return;
    final actions = [
      for (final action in (hand['available_actions'] as List? ?? const []))
        action,
    ];
    actions.remove('draw');
    _replaceHand(game, hand, {
      'own_cards': result['cards'],
      'available_actions': actions,
      'banker_can_draw': false,
    });
  }

  void _replaceHand(Map game, Map hand, Map<String, dynamic> patch) {
    final nextHand = Map<String, dynamic>.from(hand)..addAll(patch);
    final next = Map<String, dynamic>.from(game);
    next['hand'] = nextHand;
    _latestGame = next;
    setState(() {
      _game = Future.value(next);
    });
  }

  Future<T?> _showRoomDialog<T>(WidgetBuilder builder) async {
    _roomDialogs++;
    try {
      return await showDialog<T>(context: context, builder: builder);
    } finally {
      _roomDialogs--;
      if (mounted && _roomDialogs == 0 && _catchQueue.isNotEmpty) {
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (mounted) _showNextCatch();
        });
      }
    }
  }

  Future<int?> _amount(
    String title, {
    int? minimum,
    bool isBet = false,
    int? balance,
  }) async {
    return _showRoomDialog<int>(
      (_) => _AmountDialog(
        title: title,
        minimum: minimum,
        isBet: isBet,
        balance: balance,
      ),
    );
  }

  Future<void> _showRules(Map game) async {
    Map rates;
    try {
      rates = await Api.instance.get('/shan/fees') as Map;
    } catch (e) {
      if (mounted)
        GameMessages.of(context).showSnackBar(SnackBar(content: Text('$e')));
      return;
    }
    Map? room;
    try {
      final loaded = await _room;
      if (loaded is Map) room = loaded;
    } catch (_) {}
    final payout = room?['payout_rates'] as Map?;
    final canEdit = room != null && _ownsPrivateRoom(room);
    if (!mounted) return;
    final edit = await _showRoomDialog<bool>(
      (ctx) => AlertDialog(
        title: const Text('ကစားပွဲ စည်းကမ်းများ'),
        content: SingleChildScrollView(
          child: Text(
            'ဒိုင်တစ်ဦး အများဆုံး ၅ လက် ကစားမည်။ ၅ လက် မပြည့်ခင် ဒိုင်၏ မတည်ကျန် ၀ ဖြစ်သွားပါက ဒိုင်အလှည့် ပြောင်းမည်။ '
            'အနိုင်ငွေကို ဒိုင်၏ လက်ရှိမတည်ငွေ လောက်သလောက်သာ လျော်ပါမည်။\n\n'
            '${payout == null ? '' : 'လျော်ငွေ အဆ — ကပ် ${payout['pair_times']} · အပွင့်တူ ${payout['three_suit_times']} · တူဂဏန်း ${payout['trips_times']}။ '
                      'Room ရှင်က ကစားနေစဉ် ပြင်နိုင်သည်။ ပြင်ထားသော အဆသည် ဒိုင် ၅ လှည့်ပြီး နောက်ဒိုင်မှ အသက်ဝင်မည်။\n\n'}'
            '${localTest || widget.onlinePublic ? 'ထိုးသား အားလုံး လောင်းကြေး ထည့်ပြီး ၂ စက္ကန့်အကြာ ဖဲဝေမည်။ မထည့်သူ ရှိပါက လောင်းချိန် ကုန်သည်အထိ စောင့်ပြီး ချန်လွတ်မည်။ ဖဲသိမ်းပြီး ၂ စက္ကန့်အကြာ နောက်လက် စမည်။\n\nဖဲဝေပြီး ထိုးသား offline ဖြစ်ကြောင်း သိရှိပါက ၁၅ စက္ကန့်စောင့်မည်။ ပြန်မလာပါက ရပ်ခွင့်ရှိလျှင် ရပ်ပြီး၊ မဖြစ်မနေ ဆွဲရမည့်ဖဲကို ဆွဲမည်။\n\n' : ''}'
            'Player အနိုင်ငွေ၏ ${rates['player_win_fee_percent']}% နှင့် ဒိုင်အလှည့်ပြီး အမြတ်၏ ${rates['banker_profit_fee_percent']}% ကောက်မည်။'
            '${localTest || widget.onlinePublic ? '\n\nလူဒိုင် offline ဖြစ်ကြောင်း သိပြီး ၁၅ စက္ကန့်အတွင်း ပြန်မလာပါက လက်ရှိပွဲကို အလိုအလျောက် ရှင်းပြီး ဒိုင်အလှည့် အဆုံးသတ်မည်။ ကျန်မတည်ငွေကို သတ်မှတ်ထားသော အမြတ်ခ နုတ်ပြီး ပြန်ပေးမည်။' : ''}',
          ),
        ),
        actions: [
          if (canEdit)
            FilledButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: const Text('စည်းမျဉ်း / အဆ ပြင်မည်'),
            ),
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('ပိတ်မည်'),
          ),
        ],
      ),
    );
    if (edit == true && mounted && room != null) await _editPayoutRates(room);
  }

  Future<void> _startBanker() async {
    Map fees;
    int? fixedBankroll;
    try {
      fees = await Api.instance.get('/shan/fees') as Map;
      // A ရိုးရိုး room has the bankroll the admin set, the same for every banker: there is nothing
      // to type, so it is shown in the rules and taken as it stands (src/services/shan-public-rooms.js).
      final room = await _room;
      fixedBankroll = room is Map
          ? (room['banker_bankroll'] as num?)?.toInt()
          : null;
    } catch (e) {
      if (mounted)
        GameMessages.of(context).showSnackBar(SnackBar(content: Text('$e')));
      return;
    }
    if (!mounted) return;
    final accepted = await _showRoomDialog<bool>(
      (ctx) => AlertDialog(
        title: const Text('ဒိုင်စည်းကမ်းများ'),
        content: SingleChildScrollView(
          child: Text(
            'ဒိုင်တစ်ကြိမ်လျှင် အများဆုံး ၅ လက် ကစားမည်။ မတည်ငွေကုန်ပါက ဒိုင်အလှည့်ပြီးမည်။ '
            'Player အနိုင်ငွေ၏ ${fees['player_win_fee_percent']}% နှင့် ဒိုင်အလှည့်ပြီး အမြတ်၏ ${fees['banker_profit_fee_percent']}% ကောက်မည်။\n\n'
            'လူဒိုင် offline ဖြစ်ကြောင်း သိပြီး ၁၅ စက္ကန့်အတွင်း ပြန်မလာလျှင် '
            'လက်ရှိပွဲကို အလိုအလျောက် ရှင်း၍ ဒိုင်အလှည့် အဆုံးသတ်မည်။ ကျန်မတည်ငွေကို သတ်မှတ်ထားသော အမြတ်ခ နုတ်ပြီး ပြန်ပေးမည်။ '
            '${localTest
                ? 'ဤလုပ်ဆောင်ချက်ကို local test mode တွင်သာ စမ်းသပ်နိုင်သည်။'
                : widget.onlinePublic
                ? ''
                : 'ဤလုပ်ဆောင်ချက်ကို ယခု room တွင် မဖွင့်ရသေးပါ။'}'
            '${fixedBankroll != null ? '\n\nဤကစားခန်းတွင် ဒိုင်တည်ငွေ $fixedBankroll point အတိအကျ ထည့်ရမည်။' : ''}',
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('မလက်ခံပါ'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('ဖတ်ပြီး လက်ခံသည်'),
          ),
        ],
      ),
    );
    if (accepted != true || !mounted) return;
    int? amount = fixedBankroll;
    if (amount == null) {
      try {
        final wallet = await Api.instance.get('/game-wallet') as Map;
        if (!mounted) return;
        amount = await _amount(
          'ဒိုင်မတည်ငွေ',
          minimum: 50,
          balance: (wallet['balance'] as num).toInt(),
        );
      } catch (e) {
        if (mounted)
          GameMessages.of(context).showSnackBar(SnackBar(content: Text('$e')));
        return;
      }
    }
    if (amount != null && mounted)
      await _perform('${_gameBase()}/rooms/${widget.roomId}/banker', {
        'bankroll': amount,
        'accept_rules': true,
        'expected_fees': fees,
      });
  }

  // More onto the bankroll, mid-turn. The server refuses it in a ရိုးရိုး room where the house
  // fixes the figure (POST /shan/turns/:id/bankroll).
  Future<void> _topUp(Map turn) async {
    try {
      final wallet = await Api.instance.get('/game-wallet') as Map;
      if (!mounted) return;
      final points = await _amount(
        'မတည်ငွေ ထပ်ထည့်မည်',
        minimum: 50,
        balance: (wallet['balance'] as num).toInt(),
      );
      if (points == null || !mounted) return;
      await _perform('${_gameBase()}/turns/${turn['id']}/bankroll', {
        'points': points,
      });
    } catch (e) {
      if (mounted)
        GameMessages.of(context).showSnackBar(SnackBar(content: Text('$e')));
    }
  }

  static const _betSteps = [5, 10, 50, 100];

  void _syncDraftHand(int? handId) {
    if (handId != _draftStakeHandId) {
      _draftStakeHandId = handId;
      _draftStake = 0;
    }
  }

  Future<void> _overPointsPopup(int balance) async {
    if (!mounted) return;
    await showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('ပွိုင့် မလုံလောက်ပါ'),
        content: Text(
          'သင့်တွင် ${shanPointLabel(balance)} point သာ ရှိပါသည်။ ဤပမာဏထက် ပိုယူ၍ မရပါ။',
        ),
        actions: [
          FilledButton(
            onPressed: () => Navigator.pop(ctx),
            child: const Text('နားလည်ပါပြီ'),
          ),
        ],
      ),
    );
  }

  void _adjustDraftStake(int delta, int balance) {
    final next = _draftStake + delta;
    if (next < 0) {
      setState(() => _draftStake = 0);
      return;
    }
    if (delta > 0 && next > balance) {
      unawaited(_overPointsPopup(balance));
      return;
    }
    setState(() => _draftStake = next);
  }

  /// Places the on-table draft stake (or retries a pending network bet). No amount dialog.
  Future<void> _bet(int handId, int minimum, int balance) async {
    if (_busy || _activeCatch != null) return;
    final stake =
        (_pendingBetId != null && _pendingBetHand == handId
            ? _pendingBetStake
            : null) ??
        _draftStake;
    if (stake < minimum) {
      GameMessages.of(context).showSnackBar(
        SnackBar(
          content: Text(
            'အနည်းဆုံး ${shanPointLabel(minimum)} point လောင်းရပါမည်',
          ),
        ),
      );
      return;
    }
    if (stake > balance) {
      await _overPointsPopup(balance);
      return;
    }
    if (stake * 5 > balance) {
      GameMessages.of(context).showSnackBar(
        SnackBar(
          content: Text(
            'လောင်းကြေးအဆအတွက် ${shanPointLabel(stake * 5)} point လိုပါသည်',
          ),
        ),
      );
      return;
    }
    _revision++;
    if (_pendingBetHand != handId || _pendingBetId == null) {
      final random = Random.secure();
      _pendingBetId = List.generate(
        24,
        (_) => random.nextInt(16).toRadixString(16),
      ).join();
      _pendingBetHand = handId;
      _pendingBetStake = stake;
    }
    _showStakeNow(handId, stake);
    setState(() => _busy = true);
    try {
      await Api.instance.post('${_gameBase()}/hands/$handId/bets', {
        'stake': stake,
        'request_id': _pendingBetId,
      });
      final game = await _loadGame();
      _pendingBetId = null;
      _draftStake = 0;
      if (mounted)
        setState(() {
          _game = Future.value(game);
        });
      if (mounted && _activeCatch == null && _catchQueue.isEmpty)
        unawaited(context.read<Session>().refresh());
    } catch (e) {
      // Preserve the same request ID on uncertain network errors so retry cannot double debit.
      if (e is ApiException && e.status >= 400 && e.status < 500)
        _pendingBetId = null;
      if (mounted) {
        GameMessages.of(context).showSnackBar(SnackBar(content: Text('$e')));
        setState(() {
          _game = _loadGame();
        });
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  // The chip leaves the seat as အတည်ပြု is pressed. Waiting for the wallet
  // refresh left it sitting in the air.
  void _showStakeNow(int handId, int stake) {
    final game = _latestGame;
    final hand = game?['hand'];
    if (game == null || hand is! Map || hand['id'] != handId) return;
    final me = context.read<Session>().user?['id'];
    final bets = [
      for (final bet in (hand['bets'] as List? ?? const []))
        if (bet is Map) Map<String, dynamic>.from(bet),
    ];
    if (bets.any((bet) => bet['user_id'] == me && bet['status'] == 'held'))
      return;
    bets.add({
      'user_id': me,
      'stake': stake,
      'status': 'held',
      'is_bot': false,
    });
    final held = bets.where((bet) => bet['status'] == 'held').length;
    _cueBets = held;
    if (_soundEnabled) unawaited(SoundService.instance.chips());
    _replaceHand(game, hand, {
      'bets': bets,
      'my_bet': {'user_id': me, 'stake': stake, 'status': 'held'},
    });
  }

  Future<void> _leave() async {
    if (_left) {
      if (mounted && Navigator.of(context).canPop())
        Navigator.of(context).pop();
      return;
    }
    if (_confirmingLeave) return;
    _confirmingLeave = true;
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Room မှ ထွက်မည်လား?'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('မထွက်ပါ'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('ထွက်မည်'),
          ),
        ],
      ),
    );
    _confirmingLeave = false;
    if (confirmed != true || !mounted || _left) return;
    _left = true;
    _revision++;
    _timer?.cancel();
    _countdownTimer?.cancel();
    _catchTimer?.cancel();
    final navigator = Navigator.of(context);
    final roomId = widget.roomId;
    unawaited(() async {
      try {
        await Api.instance.post('/shan/rooms/$roomId/leave', {});
      } catch (_) {}
    }());
    GameRoomsShell.leaveTable();
    if (navigator.canPop()) navigator.pop();
  }

  String _gameBase() => localTest ? '/shan/local' : '/shan';

  bool _showBetPanel(Map game, Object? userId) {
    final turn = game['turn'] as Map?;
    final hand = game['hand'] as Map?;
    if (turn == null || hand == null || hand['status'] != 'betting')
      return false;
    if (hand['wait_for_next_hand'] == true) return false;
    if (hand['my_bet'] != null) return false;
    if (turn['banker_is_bot'] != true && turn['banker_user_id'] == userId)
      return false;
    return true;
  }

  Widget _onTableBetPanel({
    required int handId,
    required int minimum,
    required int balance,
  }) {
    _syncDraftHand(handId);
    final pendingRetry = _pendingBetId != null && _pendingBetHand == handId;
    final stake = pendingRetry
        ? (_pendingBetStake ?? _draftStake)
        : _draftStake;
    final disabled = _busy || _activeCatch != null;
    return Padding(
      padding: const EdgeInsets.only(bottom: 6),
      child: SingleChildScrollView(
        scrollDirection: Axis.horizontal,
        child: Row(
          children: [
            Padding(
              padding: const EdgeInsets.only(right: 8),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  ShanChipStack(stake: stake > 0 ? stake : minimum, size: 30),
                  Text(
                    stake > 0 ? shanPointLabel(stake) : '—',
                    style: TextStyle(
                      color: stake > 0
                          ? ShanPalette.gold
                          : ShanPalette.cream.withValues(alpha: .5),
                      fontWeight: FontWeight.w800,
                      fontSize: 11,
                    ),
                  ),
                ],
              ),
            ),
            for (final step in _betSteps) ...[
              _QuickChip(
                label: '+${shanPointLabel(step)}',
                stake: step,
                onTap: disabled
                    ? () {}
                    : () => _adjustDraftStake(step, balance),
              ),
              const SizedBox(width: 6),
            ],
            for (final step in _betSteps) ...[
              _QuickChip(
                label: '−${shanPointLabel(step)}',
                stake: step,
                subtract: true,
                onTap: disabled
                    ? () {}
                    : () => _adjustDraftStake(-step, balance),
              ),
              const SizedBox(width: 6),
            ],
            ShanActionButton(
              label: 'Clear',
              primary: false,
              onPressed: disabled
                  ? null
                  : () => setState(() => _draftStake = 0),
            ),
            ShanActionButton(
              label: pendingRetry ? 'ပြန်ပို့မည်' : 'အတည်ပြု',
              onPressed: disabled ? null : () => _bet(handId, minimum, balance),
            ),
          ],
        ),
      ),
    );
  }

  List<Widget> _quickActions(Map room, Map game, Object? userId) {
    final turn = game['turn'] as Map?;
    final hand = game['hand'] as Map?;
    final owner = room['owner_id'] == userId;
    final base = _gameBase();
    final button = <Widget>[];
    final disabled = _busy || _activeCatch != null;
    void add(
      String label,
      VoidCallback action, {
      bool primary = true,
      bool danger = false,
    }) => button.add(
      ShanActionButton(
        label: label,
        primary: primary,
        danger: danger,
        onPressed: disabled ? null : action,
      ),
    );
    void addRules() {
      if (room['kind'] == 'public' || widget.onlinePublic || !owner) return;
      button.add(
        ShanActionButton(
          label: 'စည်းမျဉ်း / အဆ',
          primary: false,
          onPressed: () => _editPayoutRates(room),
        ),
      );
    }

    if (turn == null) {
      final next = game['next_banker'] as Map?;
      if (next == null || (next['is_bot'] != true && next['user_id'] == userId))
        add('ဒိုင်လုပ်မည်', _startBanker);
      if (localTest && owner && (next == null || next['is_bot'] == true))
        add(
          'Bot ဒိုင်',
          () => _perform('/shan/local/rooms/${widget.roomId}/bot'),
          primary: false,
        );
      addRules();
      return button;
    }
    final isBanker =
        turn['banker_is_bot'] != true && turn['banker_user_id'] == userId;
    final botOwner = localTest && turn['banker_is_bot'] == true && owner;
    final handId = hand?['id'];
    final status = hand?['status'];
    final actions = hand?['available_actions'] as List? ?? [];
    // မတည်ငွေ ထပ်ထည့်: the banker puts more behind the table without leaving the chair — only where
    // the room lets the banker name their own stake, which the server works out (turn.can_top_up).
    if (isBanker && turn['can_top_up'] == true)
      add('မတည်ထပ်ထည့်', () => _topUp(turn), primary: false);
    if (hand == null || status == 'settled') {
      if (isBanker)
        add('လက်သစ်', () => _perform('$base/turns/${turn['id']}/hands'));
      if (botOwner)
        add(
          'လက်သစ်',
          () => _perform('/shan/local/turns/${turn['id']}/bot/next'),
        );
    } else if (status == 'betting') {
      // Player stake chips live on the table itself — no လောင်းမည် dialog button here.
      if (isBanker) add('ဖဲဝေမည်', () => _perform('$base/hands/$handId/deal'));
      if (botOwner &&
          hand['auto_deal_at'] == null &&
          (hand['bets'] as List? ?? []).isNotEmpty)
        add('ဖဲဝေမည်', () => _perform('/shan/local/hands/$handId/bot/deal'));
    } else if (status == 'playing') {
      if (actions.contains('draw'))
        add('ဖဲဆွဲမည်', () => _perform('$base/hands/$handId/draw'));
      if (actions.contains('stand'))
        add(
          'ရပ်မည်',
          () => _perform('$base/hands/$handId/stand'),
          primary: false,
        );
      if (isBanker) {
        if (hand['banker_can_draw'] == true)
          add('ဒိုင်ဖဲဆွဲ', () => _perform('$base/hands/$handId/banker-draw'));
        add(
          'လက်ရှင်းမည်',
          () => _perform('$base/hands/$handId/finish'),
          danger: true,
        );
      }
    }
    addRules();
    return button;
  }

  // Asking somebody to the table, from the table. The room is the owner's, so only they may invite
  // (src/routes/shan-rooms.js refuses anyone else), and a public room needs no invitation at all —
  // the button is theirs alone and is not shown otherwise. The list is whoever is online and not
  // already sitting here.
  bool _canInvite(Map room) =>
      room['kind'] != 'public' &&
      room['owner_id'] == context.read<Session>().user?['id'];

  Future<void> _invite(Map room) async {
    if (_busy) return;
    setState(() => _busy = true);
    List<dynamic> online;
    try {
      online = await Api.instance.get('/shan/online') as List;
    } catch (e) {
      if (mounted)
        GameMessages.of(context).showSnackBar(SnackBar(content: Text('$e')));
      return;
    } finally {
      if (mounted) setState(() => _busy = false);
    }
    if (!mounted) return;
    final seated = ((room['members'] as List?) ?? const [])
        .map((member) => member['id'])
        .toSet();
    final target = await pickShanInvitee(
      context,
      online: online,
      seated: seated,
    );
    if (target != null && mounted) await _sendInvite(target);
  }

  Future<void> _sendInvite(InviteTarget target) async {
    setState(() => _busy = true);
    try {
      await Api.instance.post(
        '/shan/rooms/${widget.roomId}/invites',
        target.body,
      );
      if (mounted)
        GameMessages.of(context).showSnackBar(
          SnackBar(content: Text('${target.who} ကို ဖိတ်ပြီးပါပြီ')),
        );
    } catch (e) {
      if (mounted)
        GameMessages.of(context).showSnackBar(SnackBar(content: Text('$e')));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    backgroundColor: GameTableStyle.shan.nightBg,
    body: FutureBuilder<dynamic>(
      future: _room,
      builder: (context, roomSnapshot) {
        if (!roomSnapshot.hasData)
          return const Center(child: CircularProgressIndicator());
        return FutureBuilder<dynamic>(
          future: _game,
          builder: (context, gameSnapshot) {
            if (!gameSnapshot.hasData)
              return const Center(child: CircularProgressIndicator());
            final room = roomSnapshot.data as Map;
            final game = gameSnapshot.data as Map;
            final hand = game['hand'] as Map?;
            final bet = hand?['my_bet'] as Map?;
            final heldStake = bet?['status'] == 'held'
                ? (bet?['stake'] as num? ?? 0)
                : 0;
            final availablePoints = (game['game_point_balance'] as num?) ?? 0;
            final session = context.watch<Session>();
            final name = session.name;
            final result = bet?['status'] == 'settled' ? bet : null;
            return Stack(
              fit: StackFit.expand,
              children: [
                Positioned.fill(
                  child: ShanTable(
                    game: game,
                    userId: session.user?['id'],
                    members: room['members'] as List? ?? const [],
                    hideSettlementCards: _activeCatch?['batch'] is List,
                    showCaughtCards:
                        _activeCatch?['user_id'] == session.user?['id'] &&
                        _activeCatch?['hand_id'] == hand?['id'],
                  ),
                ),
                // The dealer working the deck as the player comes to the table. It sits over the felt but
                // under the bar of buttons, so nobody is held on the table while it plays.
                if (_shuffling)
                  CardShuffleAnimation(
                    sound: _soundEnabled,
                    onDone: () {
                      if (mounted) setState(() => _shuffling = false);
                    },
                  ),
                if (_activeCatch != null)
                  Positioned.fill(
                    child: ShanCatchAnimation(
                      key: ValueKey(_activeCatch!['id']),
                      event: _activeCatch!,
                      userId: session.user?['id'],
                      members: room['members'] as List? ?? const [],
                      bankerId: _replayBanker(_activeCatch!),
                    ),
                  ),
                if (hand?['wait_for_next_hand'] == true)
                  Positioned(
                    left: 0,
                    right: 0,
                    top: 96,
                    child: IgnorePointer(
                      child: Center(
                        child: Container(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 14,
                            vertical: 7,
                          ),
                          decoration: BoxDecoration(
                            color: const Color(0xee2a3a1c),
                            borderRadius: BorderRadius.circular(14),
                            border: Border.all(color: const Color(0x88ffdc91)),
                          ),
                          child: Column(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              const Text(
                                'ယခုလက် ပြီးဆုံးသည်အထိ စောင့်ပါ',
                                style: TextStyle(
                                  color: Color(0xffffdc91),
                                  fontWeight: FontWeight.bold,
                                ),
                              ),
                              Text(
                                'နောက်လက် (လက် ${(hand?['number'] as num? ?? 0).toInt() + 1}) မှ စတင်ကစားနိုင်ပါမည်',
                                style: const TextStyle(
                                  color: Colors.white70,
                                  fontSize: 11,
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                    ),
                  ),
                SafeArea(
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(12, 4, 8, 0),
                    child: Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              RoomTitleBlock(
                                title:
                                    '${room['name'] ?? 'ROOM #${widget.roomId}'}',
                                roomId: widget.roomId,
                                private:
                                    room['kind'] != 'public' &&
                                    !widget.onlinePublic,
                                titleStyle: const TextStyle(
                                  color: Color(0xffffdc91),
                                  fontWeight: FontWeight.bold,
                                  fontSize: 14,
                                ),
                                idStyle: const TextStyle(
                                  color: Colors.white,
                                  fontWeight: FontWeight.w800,
                                  fontSize: 13,
                                  letterSpacing: .4,
                                ),
                              ),
                              if (_roomEndsAtMs != null)
                                Padding(
                                  padding: const EdgeInsets.only(top: 4),
                                  child: _EachSecond(
                                    builder: () {
                                      final left =
                                          _roomEndsAtMs! -
                                          DateTime.now().millisecondsSinceEpoch;
                                      final ending = left <= 5 * 60 * 1000;
                                      return Container(
                                        padding: const EdgeInsets.symmetric(
                                          horizontal: 8,
                                          vertical: 3,
                                        ),
                                        decoration: BoxDecoration(
                                          color: ending
                                              ? const Color(0xcc5b1a1a)
                                              : const Color(0xcc14262a),
                                          borderRadius: BorderRadius.circular(
                                            10,
                                          ),
                                          border: Border.all(
                                            color: ending
                                                ? const Color(0xaaff8a80)
                                                : const Color(0x66ffdc91),
                                          ),
                                        ),
                                        child: Row(
                                          mainAxisSize: MainAxisSize.min,
                                          children: [
                                            Icon(
                                              Icons.timer_outlined,
                                              size: 13,
                                              color: ending
                                                  ? const Color(0xffffb4a9)
                                                  : const Color(0xffffdc91),
                                            ),
                                            const SizedBox(width: 4),
                                            Text(
                                              left <= 0
                                                  ? 'ချိန်ပြည့်'
                                                  : shanClock(left),
                                              style: TextStyle(
                                                color: ending
                                                    ? const Color(0xffffb4a9)
                                                    : const Color(0xffffdc91),
                                                fontSize: 12,
                                                fontWeight: FontWeight.bold,
                                              ),
                                            ),
                                          ],
                                        ),
                                      );
                                    },
                                  ),
                                ),
                              if (hand?['action_deadline_ms'] != null &&
                                  hand?['action_turn_user_id'] ==
                                      session.user?['id'])
                                Padding(
                                  padding: const EdgeInsets.only(top: 4),
                                  child: _EachSecond(
                                    builder: () {
                                      final deadline =
                                          (hand?['action_deadline_ms'] as num?)
                                              ?.toInt();
                                      final seconds = deadline == null
                                          ? 0
                                          : max(
                                              0,
                                              ((deadline -
                                                          DateTime.now()
                                                              .millisecondsSinceEpoch -
                                                          _serverOffsetMs) /
                                                      1000)
                                                  .ceil(),
                                            );
                                      return Text(
                                        'ဖဲရွေးချိန် $seconds စက္ကန့်',
                                        style: const TextStyle(
                                          color: Color(0xffffdc91),
                                          fontWeight: FontWeight.bold,
                                          fontSize: 12,
                                        ),
                                      );
                                    },
                                  ),
                                ),
                              if (result != null)
                                Padding(
                                  padding: const EdgeInsets.only(top: 4),
                                  child: Text(
                                    result['outcome'] == 'win'
                                        ? 'နိုင်သည်  +${result['payout']} (အကောက် ${result['fee']})'
                                        : 'ရှုံးသည်  -${(result['stake'] as int) * (result['multiplier'] as int)}',
                                    style: const TextStyle(
                                      color: Colors.white,
                                      fontWeight: FontWeight.bold,
                                      fontSize: 12,
                                    ),
                                  ),
                                ),
                            ],
                          ),
                        ),
                        const SizedBox(width: 8),
                        Column(
                          crossAxisAlignment: CrossAxisAlignment.end,
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                IconButton(
                                  visualDensity: VisualDensity.compact,
                                  padding: EdgeInsets.zero,
                                  constraints: const BoxConstraints(
                                    minWidth: 36,
                                    minHeight: 36,
                                  ),
                                  onPressed: () => setState(() {
                                    _soundEnabled = !_soundEnabled;
                                  }),
                                  icon: Icon(
                                    _soundEnabled
                                        ? Icons.volume_up
                                        : Icons.volume_off,
                                    color: Colors.white,
                                    size: 22,
                                  ),
                                  tooltip: _soundEnabled
                                      ? 'အသံပိတ်မည်'
                                      : 'အသံဖွင့်မည်',
                                ),
                                if (_canInvite(room))
                                  IconButton(
                                    visualDensity: VisualDensity.compact,
                                    padding: EdgeInsets.zero,
                                    constraints: const BoxConstraints(
                                      minWidth: 36,
                                      minHeight: 36,
                                    ),
                                    onPressed: _busy
                                        ? null
                                        : () => _invite(room),
                                    icon: const Icon(
                                      Icons.person_add_alt,
                                      color: Colors.white,
                                      size: 22,
                                    ),
                                    tooltip: 'ကစားသမား ဖိတ်မည်',
                                  ),
                                IconButton(
                                  visualDensity: VisualDensity.compact,
                                  padding: EdgeInsets.zero,
                                  constraints: const BoxConstraints(
                                    minWidth: 36,
                                    minHeight: 36,
                                  ),
                                  onPressed: _activeCatch == null
                                      ? () => _showRules(game)
                                      : null,
                                  icon: const Icon(
                                    Icons.info_outline,
                                    color: Colors.white,
                                    size: 22,
                                  ),
                                  tooltip: 'ကစားပွဲ စည်းကမ်းများ',
                                ),
                                if (room['owner_id'] == session.user?['id'] &&
                                    room['kind'] != 'public' &&
                                    !widget.onlinePublic)
                                  IconButton(
                                    visualDensity: VisualDensity.compact,
                                    padding: EdgeInsets.zero,
                                    constraints: const BoxConstraints(
                                      minWidth: 36,
                                      minHeight: 36,
                                    ),
                                    onPressed: _busy
                                        ? null
                                        : () => _editPayoutRates(room),
                                    icon: const Icon(
                                      Icons.tune,
                                      color: Colors.white,
                                      size: 22,
                                    ),
                                    tooltip: 'အဆ ပြင်မည်',
                                  ),
                                IconButton(
                                  visualDensity: VisualDensity.compact,
                                  padding: EdgeInsets.zero,
                                  constraints: const BoxConstraints(
                                    minWidth: 36,
                                    minHeight: 36,
                                  ),
                                  onPressed: () => setState(() {
                                    _revision++;
                                    _room = _load();
                                    _game = _loadGame();
                                  }),
                                  icon: const Icon(
                                    Icons.refresh,
                                    color: Colors.white,
                                    size: 22,
                                  ),
                                  tooltip: 'ပြန်စစ်မည်',
                                ),
                                Builder(
                                  builder: (ctx) => IconButton(
                                    visualDensity: VisualDensity.compact,
                                    padding: EdgeInsets.zero,
                                    constraints: const BoxConstraints(
                                      minWidth: 36,
                                      minHeight: 36,
                                    ),
                                    onPressed: () =>
                                        Scaffold.of(ctx).openEndDrawer(),
                                    icon: const Icon(
                                      Icons.menu,
                                      color: Colors.white,
                                      size: 22,
                                    ),
                                    tooltip: 'အသေးစိတ်',
                                  ),
                                ),
                                IconButton(
                                  visualDensity: VisualDensity.compact,
                                  padding: EdgeInsets.zero,
                                  constraints: const BoxConstraints(
                                    minWidth: 36,
                                    minHeight: 36,
                                  ),
                                  onPressed: _leave,
                                  icon: const Icon(
                                    Icons.exit_to_app,
                                    color: Colors.white,
                                    size: 22,
                                  ),
                                  tooltip: 'Room မှထွက်မည်',
                                ),
                              ],
                            ),
                            const SizedBox(height: 4),
                            Container(
                              padding: const EdgeInsets.symmetric(
                                horizontal: 10,
                                vertical: 6,
                              ),
                              decoration: BoxDecoration(
                                color: const Color(0xcc14262a),
                                borderRadius: BorderRadius.circular(12),
                              ),
                              child: Row(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  PlayerAvatar(
                                    userId: session.user?['id'],
                                    username: session.user?['username'],
                                    radius: 14,
                                  ),
                                  const SizedBox(width: 8),
                                  Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    mainAxisSize: MainAxisSize.min,
                                    children: [
                                      Text(
                                        name,
                                        style: const TextStyle(
                                          color: Colors.white,
                                          fontWeight: FontWeight.bold,
                                          fontSize: 12,
                                        ),
                                      ),
                                      Text(
                                        'Wallet ${session.money(availablePoints + heldStake * 2)} point',
                                        style: const TextStyle(
                                          color: Color(0xffffdc91),
                                          fontSize: 11,
                                        ),
                                      ),
                                      if (heldStake > 0)
                                        Text(
                                          'သုံးမရသေး ${session.money(heldStake * 2)} • သုံးနိုင် ${session.money(availablePoints)}',
                                          style: const TextStyle(
                                            color: Colors.white70,
                                            fontSize: 10,
                                          ),
                                        ),
                                    ],
                                  ),
                                ],
                              ),
                            ),
                          ],
                        ),
                      ],
                    ),
                  ),
                ),
                Positioned(
                  left: 0,
                  right: 0,
                  bottom: 0,
                  child: SafeArea(
                    top: false,
                    child: Padding(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 10,
                        vertical: 6,
                      ),
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          if (_showBetPanel(game, session.user?['id']))
                            _onTableBetPanel(
                              handId: hand!['id'] as int,
                              minimum:
                                  (game['turn'] as Map)['minimum_bet'] as int,
                              balance: availablePoints.toInt(),
                            ),
                          Row(
                            children: [
                              const Spacer(),
                              Flexible(
                                child: SingleChildScrollView(
                                  scrollDirection: Axis.horizontal,
                                  child: Row(
                                    children: _quickActions(
                                      room,
                                      game,
                                      session.user?['id'],
                                    ),
                                  ),
                                ),
                              ),
                            ],
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              ],
            );
          },
        );
      },
    ),
    endDrawer: Drawer(
      width: 380,
      child: SafeArea(
        child: FutureBuilder<dynamic>(
          future: _room,
          builder: (context, snapshot) {
            if (snapshot.connectionState != ConnectionState.done &&
                !snapshot.hasData)
              return const Center(child: CircularProgressIndicator());
            if (snapshot.hasError)
              return const Center(child: Text('Room စာရင်း ရယူ၍မရပါ'));
            final room = snapshot.data as Map;
            final members = room['members'] as List;
            final myUserId = context.read<Session>().user?['id'];
            return ListView(
              children: [
                FutureBuilder<dynamic>(
                  future: _game,
                  builder: (context, gameSnapshot) {
                    if (gameSnapshot.connectionState != ConnectionState.done &&
                        !gameSnapshot.hasData)
                      return const ListTile(
                        title: Text('ဖဲပွဲကို စစ်ဆေးနေသည်...'),
                      );
                    if (gameSnapshot.hasError)
                      return const ListTile(
                        title: Text('ဖဲပွဲအခြေအနေ ရယူ၍မရပါ'),
                      );
                    final game = gameSnapshot.data as Map;
                    final turn = game['turn'] as Map?;
                    final hand = game['hand'] as Map?;
                    final lastResult = game['last_result'] as Map?;
                    final myId = context.read<Session>().user?['id'];
                    final isOwner = room['owner_id'] == myId;
                    if (turn == null) {
                      final next = game['next_banker'] as Map?;
                      final canBeBanker =
                          next == null ||
                          (next['is_bot'] != true && next['user_id'] == myId);
                      final canStartBot =
                          next == null || next['is_bot'] == true;
                      return Column(
                        children: [
                          const ListTile(title: Text('ဒိုင်အလှည့် မစရသေးပါ')),
                          if (lastResult != null)
                            _resultTile(lastResult, previous: true),
                          if (next != null)
                            ListTile(
                              title: Text(
                                'နောက်ဒိုင်: ${shanPlayerName(members, next['user_id'], isBot: next['is_bot'] == true, userId: myId)}',
                              ),
                              subtitle:
                                  next['is_bot'] == true ||
                                      shanPlayerPoints(
                                            members,
                                            next['user_id'],
                                          ) ==
                                          null
                                  ? null
                                  : Text(
                                      '${shanPointLabel(shanPlayerPoints(members, next['user_id'])!)} point',
                                    ),
                            ),
                          if (canBeBanker)
                            TextButton(
                              onPressed: _busy ? null : _startBanker,
                              child: const Text('ဒိုင်လုပ်မည်'),
                            ),
                          if (localTest && isOwner && canStartBot)
                            TextButton(
                              onPressed: _busy
                                  ? null
                                  : () => _perform(
                                      '/shan/local/rooms/${widget.roomId}/bot',
                                    ),
                              child: const Text('Bot ဒိုင်ဖြင့် စမ်းမည်'),
                            ),
                          if (isOwner &&
                              room['kind'] != 'public' &&
                              !widget.onlinePublic)
                            TextButton(
                              onPressed: _busy
                                  ? null
                                  : () => _editPayoutRates(room),
                              child: const Text('လျော်ငွေ အဆ ပြင်မည်'),
                            ),
                        ],
                      );
                    }
                    final myBet = hand?['my_bet'] as Map?;
                    final actions = hand?['available_actions'] as List? ?? [];
                    final isBanker =
                        turn['banker_is_bot'] != true &&
                        turn['banker_user_id'] == myId;
                    final controlsBot =
                        turn['banker_is_bot'] == true && isOwner;
                    final handId = hand?['id'] as int?;
                    final status = hand?['status'];
                    return Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        ListTile(
                          dense: true,
                          title: Text(
                            'ဒိုင်: ${shanPlayerName(members, turn['banker_user_id'], isBot: turn['banker_is_bot'] == true, userId: myId)}',
                          ),
                          subtitle: Text(
                            'လက် ${hand?['number'] ?? '-'}  •  ပြီးသောလက် ${turn['hands_played']} / ၅'
                            '${turn['banker_is_bot'] != true && shanPlayerPoints(members, turn['banker_user_id']) != null ? '  •  ${shanPointLabel(shanPlayerPoints(members, turn['banker_user_id'])!)} point' : ''}',
                          ),
                        ),
                        if (isOwner &&
                            room['kind'] != 'public' &&
                            !widget.onlinePublic)
                          TextButton(
                            onPressed: _busy
                                ? null
                                : () => _editPayoutRates(room),
                            child: const Text('လျော်ငွေ အဆ ပြင်မည်'),
                          ),
                        if (turn['player_win_target'] != null)
                          ListTile(
                            dense: true,
                            title: Text(
                              'Bot နိုင်နှုန်းရည်မှန်းချက်: player ${turn['player_win_target']}%',
                            ),
                            subtitle: const Text(
                              'Bot ၏ ဆွဲ/ရပ်ပုံကို ချိန်ညှိထားသည်။ အမှန်တကယ်နိုင်နှုန်း အာမမခံပါ။',
                            ),
                          ),
                        if (turn['remaining_bankroll'] is num)
                          ListTile(
                            dense: true,
                            title: Text(
                              'ဒိုင် မတည်ကျန်: ${shanPointLabel(turn['remaining_bankroll'] as num)} point',
                            ),
                            subtitle: const Text(
                              'ဒိုင်၏ လက်ကျန် မတည်ငွေ — အနည်းဆုံးလောင်းကြေး မလောက်တော့ပါက ဒိုင်အလှည့် ပြီးဆုံးမည်',
                            ),
                          ),
                        if (turn['initial_bankroll'] != null)
                          ListTile(
                            dense: true,
                            title: Text(
                              'စတင်မတည်ငွေ: ${turn['initial_bankroll']} point',
                            ),
                          ),
                        if (((turn['topped_up'] as num?)?.toInt() ?? 0) > 0)
                          ListTile(
                            dense: true,
                            title: Text(
                              'ထပ်ထည့်ထားငွေ: ${shanPointLabel(turn['topped_up'] as num)} point',
                            ),
                            subtitle: const Text(
                              'ဒိုင်အလှည့် အတွင်း ထပ်ထည့်ထားသော မတည်ငွေ — အမြတ်ခ ကောက်ရာတွင် မပါဝင်ပါ',
                            ),
                          ),
                        if (turn['minimum_bet'] != null)
                          ListTile(
                            dense: true,
                            title: Text(
                              'အနည်းဆုံး: ${turn['minimum_bet']} point',
                            ),
                            subtitle: const Text(
                              'လောင်းကြေး၏ ၅ ဆကို ယာယီထိန်းထားမည် — ဒိုင် မတည်ငွေ ထပ်ထည့်လည်း ဤပမာဏ မပြောင်းပါ',
                            ),
                          ),
                        if (hand?['wait_for_next_hand'] == true)
                          const ListTile(
                            dense: true,
                            title: Text('လက်ရှိလက်ပြီးမှ စတင်ကစားနိုင်ပါမည်'),
                          ),
                        if (((hand?['players'] as List?) ?? []).any(
                              (player) =>
                                  player['user_id'] == myId &&
                                  player['caught'] == true,
                            ) &&
                            status == 'playing')
                          const ListTile(
                            dense: true,
                            title: Text(
                              'ဒိုင်ဖမ်းထားသည်။ အခြားအိမ်များပြီးမှ ငွေရှင်းပါမည်။',
                            ),
                          ),
                        // A banker showing ဒို ends the hand: no draw, no stand, and whoever is not ဒို has lost.
                        if (hand?['banker_do'] == true && status == 'playing')
                          ListTile(
                            dense: true,
                            title: const Text(
                              'ဒိုင် ဒိုဖဲ ဖြစ်သည် — ဖဲဆွဲစရာ မလိုပါ',
                            ),
                            subtitle: Text(
                              isBanker
                                  ? 'မဒိုသော ထိုးသားများ ရှုံးပြီး — လက်ရှင်းနိုင်ပါပြီ'
                                  : 'မဒိုပါက ရှုံးမည် — ဒိုင် လက်ရှင်းသည်အထိ စောင့်ပါ',
                            ),
                          ),
                        if (myBet != null && myBet['status'] == 'held')
                          ListTile(
                            dense: true,
                            title: Text(
                              'လောင်းထားငွေ: ${myBet['stake']} point',
                            ),
                          ),
                        Padding(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 12,
                            vertical: 4,
                          ),
                          child: Wrap(
                            spacing: 8,
                            children: [
                              if (isBanker &&
                                  (hand == null || status == 'settled'))
                                OutlinedButton(
                                  onPressed: _busy
                                      ? null
                                      : () => _perform(
                                          '${_gameBase()}/turns/${turn['id']}/hands',
                                        ),
                                  child: const Text('လက်သစ်ဖွင့်'),
                                ),
                              if (isBanker && turn['can_top_up'] == true)
                                OutlinedButton(
                                  onPressed: _busy ? null : () => _topUp(turn),
                                  child: const Text('မတည်ငွေ ထပ်ထည့်'),
                                ),
                              if (controlsBot &&
                                  (hand == null || status == 'settled'))
                                OutlinedButton(
                                  onPressed: _busy
                                      ? null
                                      : () => _perform(
                                          '/shan/local/turns/${turn['id']}/bot/next',
                                        ),
                                  child: const Text('Bot လက်သစ်'),
                                ),
                              if (!isBanker &&
                                  handId != null &&
                                  status == 'betting' &&
                                  myBet == null &&
                                  hand?['wait_for_next_hand'] != true)
                                OutlinedButton(
                                  onPressed: _busy
                                      ? null
                                      : () => _bet(
                                          handId,
                                          turn['minimum_bet'] as int,
                                          (game['game_point_balance'] as num?)
                                                  ?.toInt() ??
                                              0,
                                        ),
                                  child: Text(
                                    _pendingBetId != null &&
                                            _pendingBetHand == handId
                                        ? 'လောင်းကြေး ပြန်ပို့'
                                        : 'စားပွဲပေါ်မှ အတည်ပြု',
                                  ),
                                ),
                              if (isBanker &&
                                  handId != null &&
                                  status == 'betting')
                                OutlinedButton(
                                  onPressed: _busy
                                      ? null
                                      : () => _perform(
                                          '${_gameBase()}/hands/$handId/deal',
                                        ),
                                  child: const Text('ဖဲဝေမည်'),
                                ),
                              if (controlsBot &&
                                  handId != null &&
                                  status == 'betting' &&
                                  hand?['auto_deal_at'] == null)
                                OutlinedButton(
                                  onPressed: _busy
                                      ? null
                                      : () => _perform(
                                          '/shan/local/hands/$handId/bot/deal',
                                        ),
                                  child: const Text('Bot ဖဲဝေ'),
                                ),
                              if (!isBanker &&
                                  handId != null &&
                                  status == 'playing') ...[
                                if (actions.contains('draw'))
                                  OutlinedButton(
                                    onPressed: _busy
                                        ? null
                                        : () => _perform(
                                            '${_gameBase()}/hands/$handId/draw',
                                          ),
                                    child: const Text('ဖဲဆွဲမည်'),
                                  ),
                                if (actions.contains('stand'))
                                  OutlinedButton(
                                    onPressed: _busy
                                        ? null
                                        : () => _perform(
                                            '${_gameBase()}/hands/$handId/stand',
                                          ),
                                    child: const Text('ရပ်မည်'),
                                  ),
                              ],
                              if (isBanker &&
                                  handId != null &&
                                  status == 'playing') ...[
                                if (hand?['banker_can_draw'] == true)
                                  OutlinedButton(
                                    onPressed: _busy
                                        ? null
                                        : () => _perform(
                                            '${_gameBase()}/hands/$handId/banker-draw',
                                          ),
                                    child: const Text('ဒိုင်ဖဲဆွဲ'),
                                  ),
                                OutlinedButton(
                                  onPressed: _busy
                                      ? null
                                      : () => _perform(
                                          '${_gameBase()}/hands/$handId/finish',
                                        ),
                                  child: const Text('လက်ရှင်းမည်'),
                                ),
                                ...((hand?['players'] as List?) ?? [])
                                    .where(
                                      (player) =>
                                          player['card_count'] == 3 &&
                                          player['caught'] != true,
                                    )
                                    .map(
                                      (player) => OutlinedButton(
                                        onPressed: _busy
                                            ? null
                                            : () => _perform(
                                                '${_gameBase()}/hands/$handId/catch',
                                                {'user_id': player['user_id']},
                                              ),
                                        child: Text(
                                          'ဖမ်း: ${shanPlayerName(members, player['user_id'], isBot: player['is_bot'] == true, userId: myId)}',
                                        ),
                                      ),
                                    ),
                              ],
                            ],
                          ),
                        ),
                        if (myBet != null && myBet['status'] == 'settled')
                          _resultTile(myBet),
                        if (lastResult != null &&
                            lastResult['hand_id'] != hand?['id'])
                          _resultTile(lastResult, previous: true),
                      ],
                    );
                  },
                ),
                // ငွေ ↔ ပွိုင့်, both ways, inside the room: buying points and cashing a win out are the two
                // halves of one exchange, so they sit together here and neither costs the player their seat.
                FutureBuilder<dynamic>(
                  future: _game,
                  builder: (context, walletSnapshot) {
                    final game = walletSnapshot.data as Map?;
                    final available =
                        (game?['game_point_balance'] as num?)?.toInt() ?? 0;
                    final feePercent =
                        (game?['cashout_fee_percent'] as num?)?.toInt() ?? 5;
                    final session = context.watch<Session>();
                    return Column(
                      children: [
                        const Divider(height: 1),
                        const ListTile(
                          dense: true,
                          title: Text(
                            'ဂိမ်းပွိုင့် လဲလှယ်မှု',
                            style: TextStyle(fontWeight: FontWeight.bold),
                          ),
                        ),
                        ListTile(
                          leading: const Icon(Icons.add_card),
                          title: const Text('ငွေ → ပွိုင့် ဝယ်မည်'),
                          subtitle: Text(
                            '2D/3D wallet ${session.money(session.balance)} ကျပ် · ကျပ် ၁၀၀ = ၁ ပွိုင့်',
                          ),
                          onTap: _busy
                              ? null
                              : () => _buyPoints(session.balance),
                        ),
                        ListTile(
                          leading: const Icon(Icons.qr_code_scanner),
                          title: const Text('ကဒ်ဖြင့် ပွိုင့်ဖြည့်မည်'),
                          subtitle: const Text(
                            'ဂိမ်းပွိုင့် ကဒ်ပေါ်ပါ QR ကို ကင်မရာ (သို့) ကဒ်ပုံမှ ဖတ်ပြီး ဖြည့်မည်',
                          ),
                          onTap: _busy ? null : _redeemCard,
                        ),
                        ListTile(
                          leading: const Icon(Icons.currency_exchange),
                          title: const Text('ပွိုင့် → ငွေ ပြန်လဲမည်'),
                          subtitle: Text(
                            'သုံးနိုင် $available point · ပွိုင့် ၁ = ၁၀၀ ကျပ် · ပြောင်းရွှေ့ခ $feePercent% ပြန်လည်ရယူမည်',
                          ),
                          onTap: _busy || available <= 0
                              ? null
                              : () => _cashout(available, feePercent),
                        ),
                        const Divider(height: 1),
                      ],
                    );
                  },
                ),
                if (_canInvite(room))
                  ListTile(
                    leading: const Icon(Icons.person_add_alt),
                    title: const Text('ကစားသမား ဖိတ်မည်'),
                    subtitle: const Text(
                      'Online ရှိသူများထဲမှ ဖိတ်ပါ — ဤကစားခန်းသည် သင် ဖွင့်ထားသဖြင့် သင်သာ ဖိတ်နိုင်သည်',
                    ),
                    onTap: _busy
                        ? null
                        : () {
                            Navigator.pop(context);
                            _invite(room);
                          },
                  ),
                ExpansionTile(
                  title: Text('Room ကစားသူများ (${members.length})'),
                  children: [
                    ...members.map(
                      (member) => ListTile(
                        dense: true,
                        leading: PlayerAvatar(
                          userId: member['id'] ?? member['user_id'],
                          username: member['username'],
                          isBot: member['is_bot'] == true,
                          radius: 18,
                        ),
                        title: Text(
                          member['is_bot'] == true
                              ? 'Bot'
                              : '${member['name_mm'] ?? member['name'] ?? member['username']}',
                        ),
                        subtitle: Text(
                          '@${member['username']}'
                          '${member['points'] is num ? '  •  ${shanPointLabel(member['points'] as num)} point' : ''}'
                          '${member['id'] == myUserId ? '  •  သင်' : ''}',
                        ),
                        trailing: member['id'] == room['owner_id']
                            ? const Text('Room ဦးဆောင်သူ')
                            : null,
                      ),
                    ),
                  ],
                ),
              ],
            );
          },
        ),
      ),
    ),
  );
}

class _AmountDialog extends StatefulWidget {
  const _AmountDialog({
    required this.title,
    this.minimum,
    this.isBet = false,
    this.balance,
  });
  final String title;
  final int? minimum;
  final bool isBet;
  final int? balance;

  @override
  State<_AmountDialog> createState() => _AmountDialogState();
}

class _AmountDialogState extends State<_AmountDialog> {
  // Stake / bankroll starts at 0; chips accumulate. Confirm enforces the minimum.
  int _value = 0;
  String? _error;

  // Bet chips stay small; bankroll chips cover private-room banker stakes.
  List<int> get _steps => widget.isBet
      ? const [5, 10, 50, 100, 200, 500]
      : const [50, 100, 200, 500, 1000, 5000, 10000];

  Future<void> _overPointsPopup(int balance) async {
    await showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('ပွိုင့် မလုံလောက်ပါ'),
        content: Text(
          'သင့်တွင် ${shanPointLabel(balance)} point သာ ရှိပါသည်။ ဤပမာဏထက် ပိုယူ၍ မရပါ။',
        ),
        actions: [
          FilledButton(
            onPressed: () => Navigator.pop(ctx),
            child: const Text('နားလည်ပါပြီ'),
          ),
        ],
      ),
    );
  }

  void _adjust(int delta) {
    HapticFeedback.lightImpact();
    final next = _value + delta;
    if (next < 0) {
      setState(() {
        _value = 0;
        _error = null;
      });
      return;
    }
    final balance = widget.balance;
    if (delta > 0 && balance != null && next > balance) {
      unawaited(_overPointsPopup(balance));
      return;
    }
    if (next > 9007199254740991) return;
    setState(() {
      _value = next;
      _error = null;
    });
  }

  void _clear() {
    HapticFeedback.selectionClick();
    setState(() {
      _value = 0;
      _error = null;
    });
  }

  void _submit() {
    if (_value <= 0 || (widget.minimum != null && _value < widget.minimum!)) {
      setState(
        () => _error = widget.minimum == null
            ? 'ပမာဏ ရွေးပါ'
            : 'အနည်းဆုံး ${shanPointLabel(widget.minimum!)} point လိုပါသည်',
      );
      return;
    }
    final balance = widget.balance;
    if (balance != null && _value > balance) {
      unawaited(_overPointsPopup(balance));
      return;
    }
    // Bets hold stake × max အဆ (default 5). Refuse here so the player sees why before the post.
    if (widget.isBet && balance != null && _value * 5 > balance) {
      setState(
        () => _error =
            'လောင်းကြေးအဆအတွက် ${shanPointLabel(_value * 5)} point လိုပါသည် (လက်ရှိ ${shanPointLabel(balance)})',
      );
      return;
    }
    HapticFeedback.mediumImpact();
    Navigator.pop(context, _value);
  }

  @override
  Widget build(BuildContext context) {
    final amount = _value;
    final balance = widget.balance;
    return Dialog(
      backgroundColor: Colors.transparent,
      insetPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 440),
        child: DecoratedBox(
          decoration: BoxDecoration(
            gradient: const LinearGradient(
              begin: Alignment.topCenter,
              end: Alignment.bottomCenter,
              colors: [
                ShanPalette.nightMid,
                ShanPalette.nightBg,
                Color(0xff030605),
              ],
            ),
            borderRadius: BorderRadius.circular(18),
            border: Border.all(color: ShanPalette.rail, width: 2.4),
            boxShadow: const [
              BoxShadow(
                color: Colors.black87,
                blurRadius: 28,
                offset: Offset(0, 12),
              ),
              BoxShadow(color: Color(0x55c9a227), blurRadius: 18),
            ],
          ),
          child: ClipRRect(
            borderRadius: BorderRadius.circular(16),
            child: SingleChildScrollView(
              padding: const EdgeInsets.fromLTRB(14, 14, 14, 12),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Row(
                    children: [
                      ShanChipStack(
                        stake: amount > 0 ? amount : (widget.minimum ?? 100),
                        size: 28,
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Text(
                          widget.title,
                          style: const TextStyle(
                            color: ShanPalette.gold,
                            fontWeight: FontWeight.w800,
                            fontSize: 17,
                            letterSpacing: .3,
                          ),
                        ),
                      ),
                      IconButton(
                        visualDensity: VisualDensity.compact,
                        onPressed: () => Navigator.pop(context),
                        icon: const Icon(
                          Icons.close,
                          color: ShanPalette.cream,
                          size: 20,
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 10),
                  Container(
                    width: double.infinity,
                    padding: const EdgeInsets.symmetric(
                      horizontal: 14,
                      vertical: 12,
                    ),
                    decoration: BoxDecoration(
                      color: const Color(0xff06140c),
                      borderRadius: BorderRadius.circular(12),
                      border: Border.all(
                        color: ShanPalette.goldSoft.withValues(alpha: .55),
                      ),
                      boxShadow: const [
                        BoxShadow(
                          color: Colors.black54,
                          blurRadius: 8,
                          offset: Offset(0, 3),
                        ),
                      ],
                    ),
                    child: Column(
                      children: [
                        Text(
                          amount > 0 ? shanPointLabel(amount) : '—',
                          style: TextStyle(
                            color: amount > 0
                                ? ShanPalette.gold
                                : ShanPalette.cream.withValues(alpha: .45),
                            fontSize: 32,
                            fontWeight: FontWeight.w900,
                            letterSpacing: 1.2,
                            height: 1.05,
                            fontFeatures: const [FontFeature.tabularFigures()],
                          ),
                        ),
                        const SizedBox(height: 2),
                        Text(
                          'POINT',
                          style: TextStyle(
                            color: ShanPalette.cream.withValues(alpha: .55),
                            fontSize: 11,
                            fontWeight: FontWeight.w700,
                            letterSpacing: 2,
                          ),
                        ),
                        if (_error != null) ...[
                          const SizedBox(height: 6),
                          Text(
                            _error!,
                            textAlign: TextAlign.center,
                            style: const TextStyle(
                              color: Color(0xffff8a80),
                              fontSize: 12,
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                        ],
                      ],
                    ),
                  ),
                  if (balance != null) ...[
                    const SizedBox(height: 8),
                    _walletStrip(amount, balance),
                  ],
                  if (widget.minimum != null)
                    Padding(
                      padding: const EdgeInsets.only(top: 8),
                      child: Text(
                        'အနည်းဆုံး ${shanPointLabel(widget.minimum!)} point',
                        style: TextStyle(
                          color: ShanPalette.cream.withValues(alpha: .7),
                          fontSize: 12,
                        ),
                      ),
                    ),
                  const SizedBox(height: 12),
                  Align(
                    alignment: Alignment.centerLeft,
                    child: Text(
                      'ပေါင်းထည့်မည်',
                      style: TextStyle(
                        color: ShanPalette.cream.withValues(alpha: .65),
                        fontSize: 11,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ),
                  const SizedBox(height: 6),
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    alignment: WrapAlignment.center,
                    children: [
                      for (final step in _steps)
                        _QuickChip(
                          label: '+${shanPointLabel(step)}',
                          stake: step,
                          onTap: () => _adjust(step),
                        ),
                    ],
                  ),
                  const SizedBox(height: 12),
                  Align(
                    alignment: Alignment.centerLeft,
                    child: Text(
                      'လျှော့မည်',
                      style: TextStyle(
                        color: ShanPalette.cream.withValues(alpha: .65),
                        fontSize: 11,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ),
                  const SizedBox(height: 6),
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    alignment: WrapAlignment.center,
                    children: [
                      for (final step in _steps)
                        _QuickChip(
                          label: '−${shanPointLabel(step)}',
                          stake: step,
                          subtract: true,
                          onTap: () => _adjust(-step),
                        ),
                    ],
                  ),
                  const SizedBox(height: 14),
                  Row(
                    children: [
                      Expanded(
                        child: ShanActionButton(
                          label: 'Clear',
                          primary: false,
                          onPressed: _clear,
                        ),
                      ),
                      Expanded(
                        child: ShanActionButton(
                          label: 'အတည်ပြု',
                          onPressed: _submit,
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
    );
  }

  Widget _walletStrip(int amount, int balance) {
    TextStyle style([Color? c]) => TextStyle(
      color: c ?? ShanPalette.cream.withValues(alpha: .78),
      fontSize: 11,
      height: 1.35,
    );
    final left = balance - amount;
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
      decoration: BoxDecoration(
        color: Colors.black.withValues(alpha: .28),
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: ShanPalette.feltLight.withValues(alpha: .35)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            'လက်ရှိ ပွိုင့်: ${shanPointLabel(balance)}',
            style: style(ShanPalette.goldSoft),
          ),
          Text(
            'ရွေးပြီးလက်ကျန်: ${shanPointLabel(left)} point',
            style: style(
              left < 0
                  ? const Color(0xffff8a80)
                  : ShanPalette.cream.withValues(alpha: .78),
            ),
          ),
          if (widget.isBet && amount > 0)
            Text(
              'လောင်းကြေးအဆ ထိန်းမည်: ${shanPointLabel(amount * 5)} point (အများဆုံး အဆ ၅)',
              style: style(
                amount * 5 > balance ? const Color(0xffff8a80) : null,
              ),
            ),
        ],
      ),
    );
  }
}

class _QuickChip extends StatelessWidget {
  const _QuickChip({
    required this.label,
    required this.stake,
    required this.onTap,
    this.subtract = false,
  });
  final String label;
  final int stake;
  final VoidCallback onTap;
  final bool subtract;

  @override
  Widget build(BuildContext context) {
    final color = subtract
        ? const Color(0xff8b3a3a)
        : ShanChipStack.colorForStake(stake);
    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(20),
        child: Ink(
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(20),
            gradient: LinearGradient(
              begin: Alignment.topCenter,
              end: Alignment.bottomCenter,
              colors: [
                color.withValues(alpha: .95),
                Color.lerp(color, Colors.black, .35)!,
              ],
            ),
            border: Border.all(
              color: (subtract ? const Color(0xffff8a80) : ShanPalette.gold)
                  .withValues(alpha: .45),
            ),
            boxShadow: const [
              BoxShadow(
                color: Colors.black54,
                blurRadius: 4,
                offset: Offset(0, 2),
              ),
            ],
          ),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
            child: Text(
              label,
              style: const TextStyle(
                color: Colors.white,
                fontWeight: FontWeight.w800,
                fontSize: 12,
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// Ticks once a second without rebuilding the table, so a tap on ဖဲဆွဲ is not
/// dropped by the clock.
class _EachSecond extends StatefulWidget {
  const _EachSecond({required this.builder});
  final Widget Function() builder;

  @override
  State<_EachSecond> createState() => _EachSecondState();
}

class _EachSecondState extends State<_EachSecond> {
  Timer? _timer;

  @override
  void initState() {
    super.initState();
    _timer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted) setState(() {});
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => widget.builder();
}
