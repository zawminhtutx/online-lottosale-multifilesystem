import 'dart:async';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../services/api.dart';
import '../services/presence.dart';
import '../services/session.dart';
import '../services/sound_service.dart';
import '../services/rummy_card_voice.dart';
import '../widgets/game_message.dart';
import '../widgets/room_title_block.dart';
import '../widgets/shan/shan_action_button.dart';
import 'card_shuffle_animation.dart';
import 'game_rooms_shell.dart';
import 'game_table_style.dart';
import 'myanmar_rummy_deal_animation.dart';
import 'myanmar_rummy_table.dart';
import 'myanmar_rummy_win_hand.dart';
import 'private_room_rules_sheet.dart';
import 'shan_seats.dart' show shanPlayerName, shanPointLabel;

class MyanmarRummyTableScreen extends StatefulWidget {
  const MyanmarRummyTableScreen({super.key, required this.roomId});
  final int roomId;
  @override
  State<MyanmarRummyTableScreen> createState() =>
      _MyanmarRummyTableScreenState();
}

class _MyanmarRummyTableScreenState extends State<MyanmarRummyTableScreen>
    with WidgetsBindingObserver {
  Map? table;
  String? error, selected;
  bool busy = false, loading = false;
  Timer? timer;
  final _presence = Presence(scope: 'game-room');
  StreamSubscription<String>? _live;
  final List<String> order = [];
  final Set<String> groupStarts = {};

  /// Cards already lifted out of the arranged hand. They fly to the discard
  /// fan immediately and are not put back into the groups while the server answers.
  List<Map> leaving = const [];
  Alignment outgoingFrom = const Alignment(0, .92);
  int? seenRound;
  int? announcedResult;
  final cardVoice = RummyCardVoice();
  bool voiceEnabled = true, voiceUnavailableReported = false;
  bool roomClosed = false;
  bool _left = false;
  bool _confirmingLeave = false;

  /// Winning melds painted on the felt for ~8s before the settlement sheet opens.
  Map? revealingWin;
  String? revealingWinner;
  Timer? revealTimer;
  bool dealing = false;

  /// Dealer riffles once as the player sits. A new round waits on matchOpen instead.
  bool shuffling = true;
  bool matchOpening = false;
  int? _matchOpenRound;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    GameRoomsShell.enterTable();
    _presence.start();
    _live = _presence.events.listen((type) {
      if (type == 'myanmar_rummy') _load(quiet: true);
    });
    _load();
    // Poll is a safety net; WebSocket myanmar_rummy notices drive the usual refresh.
    timer = Timer.periodic(const Duration(seconds: 5), (_) {
      _heartbeat();
      _load(quiet: true);
    });
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    timer?.cancel();
    revealTimer?.cancel();
    unawaited(_live?.cancel() ?? Future<void>.value());
    _presence.dispose();
    unawaited(cardVoice.stop());
    unawaited(SoundService.instance.stopMatchOpen());
    GameRoomsShell.leaveTable();
    super.dispose();
  }

  Future<void> _speakCard(Map? card) async {
    if (!voiceEnabled || card == null) return;
    final success = await cardVoice.speak(card);
    if (!success && mounted && voiceEnabled && !voiceUnavailableReported) {
      voiceUnavailableReported = true;
      GameMessages.of(context).showSnackBar(
        const SnackBar(
          content: Text(
            'မြန်မာအသံ မရရှိပါ။ ဖုန်း၏ Text-to-speech တွင် မြန်မာအသံ ထည့်သွင်းပါ။',
          ),
        ),
      );
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      GameRoomsShell.enterTable();
      _presence.start();
      _load();
    } else if (state == AppLifecycleState.paused ||
        state == AppLifecycleState.detached) {
      _presence.stop();
    }
  }

  void _draw(String source) {
    if (busy || shuffling || dealing || matchOpening) return;
    unawaited(
      source == 'stock'
          ? SoundService.instance.rummyWillDraw()
          : SoundService.instance.rummyWillEat(),
    );
    _action({'type': 'draw', 'source': source});
  }

  Future<void> _heartbeat() async {
    if (WidgetsBinding.instance.lifecycleState != AppLifecycleState.resumed)
      return;
    try {
      await Api.instance.post('/myanmar-rummy/rooms/${widget.roomId}/presence');
    } catch (_) {
      /* The next tick retries; the server remains authoritative. */
    }
  }

  Future<void> _load({bool quiet = false}) async {
    if (busy ||
        loading ||
        WidgetsBinding.instance.lifecycleState != AppLifecycleState.resumed ||
        (quiet && ModalRoute.of(context)?.isCurrent != true)) {
      return;
    }
    loading = true;
    try {
      final data =
          await Api.instance.get('/myanmar-rummy/rooms/${widget.roomId}/table')
              as Map;
      if (!mounted) return;
      final game = data['game'] as Map?;
      final current = table?['game'] as Map?;
      if (game?['id'] == current?['id'] &&
          game?['revision'] is num &&
          current?['revision'] is num &&
          (game!['revision'] as num) < (current!['revision'] as num)) {
        return;
      }
      final round = (game?['id'] as num?)?.toInt();
      if (table != null && game != null) {
        if (game['phase'] == null || game['phase'] == 'settled') {
          shuffling = false;
          dealing = false;
          if (matchOpening) {
            matchOpening = false;
            unawaited(SoundService.instance.stopMatchOpen());
          }
        } else if (current == null || game['id'] != current['id']) {
          shuffling = false;
          dealing = true;
          matchOpening = false;
          if (_matchOpenRound != round) {
            _matchOpenRound = round;
            unawaited(SoundService.instance.playMatchOpen());
          }
        } else if (game['revision'] != current['revision']) {
          // The card flight plays the flick as it leaves and the slap as it lands.
          final previousRevision = (current['revision'] as num?)?.toInt() ?? -1;
          final events =
              (game['discardEvents'] as List? ?? const [])
                  .whereType<Map>()
                  .where(
                    (event) =>
                        ((event['revision'] as num?)?.toInt() ?? -1) >
                        previousRevision,
                  )
                  .toList()
                ..sort(
                  (a, b) =>
                      (a['revision'] as num).compareTo(b['revision'] as num),
                );
          if (events.isNotEmpty) {
            for (final event in events) {
              unawaited(_speakCard(event['card'] as Map?));
            }
          } else if (game['discardEvents'] == null &&
              game['hasPlayerDiscard'] == true &&
              ((game['discardTop'] as Map?)?['id'] !=
                  (current['discardTop'] as Map?)?['id'])) {
            unawaited(_speakCard(game['discardTop'] as Map?));
          }
        }
      }
      final ids = (game?['myHand'] as List? ?? const [])
          .whereType<Map>()
          .map((card) => '${card['id']}')
          .toList();
      if (seenRound != round) {
        order.clear();
        groupStarts.clear();
        selected = null;
        leaving = const [];
        seenRound = round;
      }
      _keepArrangedOrder(ids);
      leaving = [
        for (final card in leaving)
          if (ids.contains('${card['id']}')) card,
      ];
      if (selected != null && !ids.contains(selected)) selected = null;
      setState(() {
        table = data;
        error = null;
      });
      final result = data['lastResult'] as Map?;
      final resultId = (result?['id'] as num?)?.toInt();
      if (resultId != null && resultId != announcedResult) {
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (mounted &&
              ModalRoute.of(context)?.isCurrent == true &&
              announcedResult != resultId) {
            announcedResult = resultId;
            _announceResult(result!);
          }
        });
      }
    } catch (e) {
      if (mounted && !roomClosed && e is ApiException && e.status == 404) {
        roomClosed = true;
        final route = ModalRoute.of(context);
        final navigator = Navigator.of(context);
        GameMessages.of(
          context,
        ).showSnackBar(const SnackBar(content: Text('အခန်းပိတ်လိုက်ပါပြီ')));
        if (route != null) navigator.removeRoute(route);
      } else if (mounted && !quiet) {
        setState(() => error = '$e');
      }
    } finally {
      loading = false;
    }
  }

  Future<void> _editRules() async {
    final room = table?['room'] as Map? ?? const {};
    final settings = Map<String, dynamic>.from(
      room['settings'] as Map? ?? const {},
    );
    try {
      final features = await Api.instance.get('/myanmar-rummy/features') as Map;
      final policy = features['policy'] as Map? ?? const {};
      if (!mounted) return;
      final next = await showRummyRulesSheet(
        context,
        settings: settings,
        policy: policy,
      );
      if (next == null || !mounted) return;
      setState(() => busy = true);
      await Api.instance.patch('/myanmar-rummy/rooms/${widget.roomId}', next);
      if (mounted) {
        GameMessages.of(context).showSnackBar(
          const SnackBar(
            content: Text('စည်းမျဉ်း သိမ်းပြီး — နောက်ပွဲမှ အသက်ဝင်'),
          ),
        );
      }
      await _load();
    } catch (e) {
      if (mounted)
        GameMessages.of(context).showSnackBar(SnackBar(content: Text('$e')));
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> _request(String path, [Object? body]) async {
    if (busy) return;
    setState(() => busy = true);
    try {
      await Api.instance.post(path, body);
    } catch (e) {
      if (mounted)
        GameMessages.of(
          context,
        ).showSnackBar(SnackBar(content: Text(_playError(e))));
    } finally {
      if (mounted) {
        setState(() => busy = false);
        await _load();
      }
    }
  }

  Future<void> _action(Map action) async {
    final rawGame = table?['game'] as Map?;
    final game = rawGame?['phase'] == 'settled' ? null : rawGame;
    if (game == null) return;
    if (action['type'] == 'draw' &&
        action['source'] == 'discard' &&
        game['fourCardRaiseWinOnly'] == true) {
      GameMessages.of(context).showSnackBar(
        const SnackBar(
          content: Text('လေးချပ်မြှောက် စားဖဲ — နိုင်မှသာ စားနိုင်ပါသည်'),
        ),
      );
      return;
    }
    if (action['type'] == 'draw') {
      if (busy) return;
      setState(() => busy = true);
      try {
        final result =
            await Api.instance.post(
                  '/myanmar-rummy/rounds/${game['id']}/actions',
                  {'revision': game['revision'], 'action': action},
                )
                as Map;
        if (!mounted) return;
        final view = result['view'] as Map?;
        Map? drawnCard = result['drawnCard'] as Map?;
        if (drawnCard == null && view != null) {
          final previousIds = (game['myHand'] as List? ?? const [])
              .whereType<Map>()
              .map((card) => card['id'])
              .toSet();
          final added = (view['myHand'] as List? ?? const [])
              .whereType<Map>()
              .where((card) => !previousIds.contains(card['id']));
          drawnCard = added.firstOrNull;
        }
        unawaited(_speakCard(drawnCard));
        if (view != null &&
            view['phase'] == 'turn_discard' &&
            table?['game']?['id'] == game['id']) {
          final ids = (view['myHand'] as List? ?? const [])
              .whereType<Map>()
              .map((card) => '${card['id']}')
              .toList();
          setState(() {
            table = {
              ...?table,
              'game': {'id': game['id'], ...view},
            };
            order.removeWhere((id) => !ids.contains(id));
            order.addAll(ids.where((id) => !order.contains(id)));
            groupStarts.clear();
            selected = null;
            busy = false;
          });
          await _autoArrange(automatic: true);
          return;
        }
      } catch (e) {
        if (mounted)
          GameMessages.of(context).showSnackBar(SnackBar(content: Text('$e')));
      } finally {
        if (mounted && busy) {
          setState(() => busy = false);
          await _load();
        }
      }
      return;
    }
    if (action['type'] == 'discard' || action['type'] == 'discard_pair') {
      await _throw(game, action);
      return;
    }
    await _request('/myanmar-rummy/rounds/${game['id']}/actions', {
      'revision': game['revision'],
      'action': action,
    });
  }

  /// Drop thrown cards out of the arranged hand at once, then tell the server.
  /// The flight does not wait on bot turns, and a failed throw puts the cards back.
  Future<void> _throw(Map game, Map action) async {
    if (busy) return;
    final ids = action['type'] == 'discard'
        ? <String>['${action['cardId']}']
        : (action['cardIds'] as List? ?? const []).map((id) => '$id').toList();
    final handNow = (game['myHand'] as List? ?? const [])
        .whereType<Map>()
        .toList();
    final thrown = [
      for (final id in ids) ...handNow.where((card) => '${card['id']}' == id),
    ];
    if (thrown.isEmpty) {
      await _request('/myanmar-rummy/rounds/${game['id']}/actions', {
        'revision': game['revision'],
        'action': action,
      });
      return;
    }
    final slots = {for (final id in ids) id: order.indexOf(id)};
    final count = order.length;
    final slot = slots[ids.last] ?? 0;
    final x = count <= 1
        ? 0.0
        : ((slot.clamp(0, count - 1)) / (count - 1)) * 1.4 - .7;
    setState(() {
      busy = true;
      selected = null;
      leaving = thrown;
      outgoingFrom = Alignment(x, .92);
      for (final id in ids) {
        order.remove(id);
        groupStarts.remove(id);
      }
    });
    try {
      final result =
          await Api.instance.post(
                '/myanmar-rummy/rounds/${game['id']}/actions',
                {'revision': game['revision'], 'action': action},
              )
              as Map;
      if (!mounted) return;
      final view = result['view'] as Map?;
      if (view != null) {
        final nextIds = (view['myHand'] as List? ?? const [])
            .whereType<Map>()
            .map((card) => '${card['id']}')
            .toList();
        _keepArrangedOrder(nextIds);
        setState(() {
          table = {
            ...?table,
            'game': {'id': game['id'], ...view},
          };
          leaving = [
            for (final card in leaving)
              if (nextIds.contains('${card['id']}')) card,
          ];
        });
      }
    } catch (e) {
      if (!mounted) return;
      setState(() {
        leaving = const [];
        for (final id in ids.reversed) {
          if (order.contains(id)) continue;
          final at = slots[id] ?? order.length;
          final index = at < 0 ? order.length : at.clamp(0, order.length);
          order.insert(index, id);
        }
      });
      GameMessages.of(
        context,
      ).showSnackBar(SnackBar(content: Text(_playError(e))));
    } finally {
      if (mounted) {
        setState(() => busy = false);
        await _load();
      }
    }
  }

  String _playError(Object error) {
    final text = '$error';
    if (text.contains('cannot_return_eaten_card') ||
        text.contains('cannot_feed_below')) {
      return 'စားဖဲ သို့မဟုတ် အောက်အိမ်စားထားသော ဖဲနှင့်တူသောကြောင့် တစ်ချပ်တည်း မပစ်နိုင်ပါ';
    }
    return text;
  }

  /// Keep the player's groups. A thrown card leaves; it is not sorted back in.
  void _keepArrangedOrder(List<String> ids) {
    final incoming = ids.where((id) => !order.contains(id)).toList();
    final outgoing = order.where((id) => !ids.contains(id)).toList();
    if (incoming.isNotEmpty && outgoing.isNotEmpty) groupStarts.clear();
    for (final id in outgoing) {
      groupStarts.remove(id);
    }
    order.removeWhere((id) => !ids.contains(id));
    order.addAll(
      incoming.where((id) => !leaving.any((card) => '${card['id']}' == id)),
    );
  }

  Future<void> _autoArrange({bool automatic = false}) async {
    final game = table?['game'] as Map?;
    if (game == null || busy) return;
    final id = game['id'], revision = game['revision'];
    final handIds = (game['myHand'] as List? ?? const [])
        .whereType<Map>()
        .map((c) => '${c['id']}')
        .toSet();
    setState(() => busy = true);
    try {
      final result =
          await Api.instance.post('/myanmar-rummy/rounds/$id/auto-arrange')
              as Map;
      if (!mounted) return;
      final current = table?['game'] as Map?;
      if (current?['id'] != id ||
          current?['revision'] != revision ||
          result['revision'] != revision) {
        GameMessages.of(context).showSnackBar(
          const SnackBar(content: Text('ဖဲအခြေအနေ ပြောင်းသွားပါပြီ။ ထပ်စီပါ။')),
        );
        return;
      }
      final groups = (result['groups'] as List? ?? const [])
          .whereType<Map>()
          .map((g) => (g['ids'] as List? ?? const []).map((v) => '$v').toList())
          .where((g) => g.isNotEmpty)
          .toList();
      final unmatched = (result['unmatched'] as List? ?? const [])
          .map((v) => '$v')
          .toList();
      final arranged = [...groups.expand((g) => g), ...unmatched];
      if (arranged.length != handIds.length ||
          arranged.toSet().length != handIds.length ||
          !arranged.toSet().containsAll(handIds)) {
        throw StateError('Invalid hand arrangement');
      }
      setState(() {
        order
          ..clear()
          ..addAll(arranged);
        groupStarts.clear();
        for (final group in groups.skip(1)) {
          groupStarts.add(group.first);
        }
        if (groups.isNotEmpty && unmatched.isNotEmpty)
          groupStarts.add(unmatched.first);
      });
      if (groups.isEmpty && !automatic)
        GameMessages.of(
          context,
        ).showSnackBar(const SnackBar(content: Text('ဖဲအုပ်စု မတွေ့သေးပါ')));
    } catch (e) {
      if (mounted)
        GameMessages.of(context).showSnackBar(SnackBar(content: Text('$e')));
    } finally {
      if (mounted) {
        setState(() => busy = false);
        await _load();
      }
    }
  }

  void _sortHand(List<Map> cards, {required bool bySuit}) {
    const suits = ['diamonds', 'clubs', 'hearts', 'spades'];
    const ranks = [
      '2',
      '3',
      '4',
      '5',
      '6',
      '7',
      '8',
      '9',
      '10',
      'J',
      'Q',
      'K',
      'A',
    ];
    int suit(Map card) =>
        card['joker'] == true ? suits.length : suits.indexOf('${card['suit']}');
    int rank(Map card) =>
        card['joker'] == true ? ranks.length : ranks.indexOf('${card['rank']}');
    final sorted = [...cards]
      ..sort((a, b) {
        final primary = bySuit
            ? suit(a).compareTo(suit(b))
            : rank(a).compareTo(rank(b));
        final secondary = bySuit
            ? rank(a).compareTo(rank(b))
            : suit(a).compareTo(suit(b));
        return primary != 0
            ? primary
            : secondary != 0
            ? secondary
            : '${a['id']}'.compareTo('${b['id']}');
      });
    setState(() {
      groupStarts.clear();
      order
        ..clear()
        ..addAll(sorted.map((card) => '${card['id']}'));
    });
  }

  void _selectCard(String id) {
    if (selected == null || selected == id) {
      setState(() => selected = selected == id ? null : id);
      return;
    }
    final from = order.indexOf(selected!);
    final to = order.indexOf(id);
    if (from < 0 || to < 0) {
      setState(() => selected = id);
      return;
    }
    setState(() {
      final card = order[from];
      order[from] = order[to];
      order[to] = card;
      selected = null;
      groupStarts.clear();
    });
    unawaited(SoundService.instance.cardDrop());
  }

  void _moveCard(String from, String to) {
    final fromIndex = order.indexOf(from), toIndex = order.indexOf(to);
    if (fromIndex < 0 || toIndex < 0 || fromIndex == toIndex) return;
    setState(() {
      order.removeAt(fromIndex);
      order.insert(order.indexOf(to), from);
      groupStarts.clear();
      selected = null;
    });
    unawaited(SoundService.instance.cardDrop());
  }

  String _faceName(Map card) {
    const suits = {'spades': '♠', 'hearts': '♥', 'diamonds': '♦', 'clubs': '♣'};
    return '${card['rank']}${suits[card['suit']] ?? ''}';
  }

  Future<void> _discardPair(List<Map> hand) async {
    final pairs = <List<Map>>[];
    for (var i = 0; i < hand.length; i++) {
      for (var j = i + 1; j < hand.length; j++) {
        if (hand[i]['joker'] != true &&
            hand[j]['joker'] != true &&
            hand[i]['rank'] == hand[j]['rank'] &&
            hand[i]['suit'] == hand[j]['suit']) {
          pairs.add([hand[i], hand[j]]);
        }
      }
    }
    if (pairs.isEmpty) {
      GameMessages.of(context).showSnackBar(
        const SnackBar(content: Text('နံပါတ်နှင့် အပွင့်တူ ဖဲနှစ်ချပ် မရှိပါ')),
      );
      return;
    }
    final selectedPair = await showDialog<List<Map>>(
      context: context,
      builder: (context) => SimpleDialog(
        title: const Text('တွဲပစ်မည့်ဖဲ ရွေးပါ'),
        children: [
          for (final pair in pairs)
            SimpleDialogOption(
              onPressed: () => Navigator.pop(context, pair),
              child: Text('${_faceName(pair.first)}  × ၂'),
            ),
        ],
      ),
    );
    if (!mounted || selectedPair == null) return;
    await _action({
      'type': 'discard_pair',
      'cardIds': selectedPair.map((card) => '${card['id']}').toList(),
    });
  }

  Future<void> _takePair(List<Map> choices, List members) async {
    final available = choices
        .where((choice) => choice['available'] == true && choice['card'] is Map)
        .toList();
    final choice = await showDialog<Map>(
      context: context,
      builder: (context) => SimpleDialog(
        title: const Text('စားမည့် တွဲပစ်ဖဲ ရွေးပါ'),
        children: [
          for (final item in available)
            SimpleDialogOption(
              onPressed: () => Navigator.pop(context, item),
              child: Text(
                '${_faceName(item['card'] as Map)} • ${shanPlayerName(members, item['owner'])}'
                '${item['fourCardRaise'] == true ? ' • လေးချပ်မြှောက် — နိုင်မှ စားရ' : (item['winningOnly'] == true ? ' • နိုင်မှ ချက်ချင်းစားနိုင်' : '')}',
              ),
            ),
        ],
      ),
    );
    if (!mounted || choice == null) return;
    unawaited(SoundService.instance.rummyWillEat());
    await _action({
      'type': 'draw',
      'source': 'discard',
      'discardId': (choice['card'] as Map)['id'],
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
    final yes = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('စားပွဲမှ ထွက်မလား။'),
        content: const Text(
          'ပွဲကစားနေစဉ် ထွက်လျှင် ၃ မိနစ်အတွင်း ပြန်ဝင်နိုင်သည်။ ပြန်မဝင်လျှင် ပွဲဆုံးပြီး အခြားကစားသူများကို လျော်ရမည်။',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('မထွက်သေးပါ'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('ထွက်မည်'),
          ),
        ],
      ),
    );
    _confirmingLeave = false;
    if (yes != true || !mounted || _left) return;
    _left = true;
    timer?.cancel();
    revealTimer?.cancel();
    final navigator = Navigator.of(context);
    final roomId = widget.roomId;
    unawaited(() async {
      try {
        await Api.instance.post('/myanmar-rummy/rooms/$roomId/leave');
      } catch (_) {}
    }());
    GameRoomsShell.leaveTable();
    if (navigator.canPop()) navigator.pop();
  }

  String _username(Object? id, Map result) {
    final members = table?['members'] as List? ?? const [];
    final resultPlayers = (result['players'] as List? ?? const [])
        .whereType<Map>();
    for (final player in resultPlayers) {
      if (player['id'] == id && '${player['username'] ?? ''}'.isNotEmpty)
        return '${player['username']}';
    }
    for (final member in members.whereType<Map>()) {
      if ((member['id'] ?? member['user_id']) == id &&
          '${member['username'] ?? ''}'.isNotEmpty)
        return '${member['username']}';
    }
    return shanPlayerName(members, id);
  }

  void _announceResult(Map result) {
    final me = context.read<Session>().user?['id'];
    if (result['kind'] == 'normal_win') {
      final won = result['winnerId'] == me;
      if (won) {
        unawaited(SoundService.instance.winnerFanfare());
        unawaited(SoundService.instance.crowdCheer());
        unawaited(SoundService.instance.returnChips());
      } else {
        unawaited(SoundService.instance.losingHorn());
        unawaited(SoundService.instance.loseChips());
      }
    }
    final hand = result['winningHand'];
    if (result['kind'] == 'normal_win' &&
        hand is Map &&
        MyanmarRummyWinHand.groupsOf(hand).isNotEmpty) {
      unawaited(SoundService.instance.success());
      revealTimer?.cancel();
      setState(() {
        revealingWin = hand;
        revealingWinner = _username(result['winnerId'], result);
      });
      revealTimer = Timer(const Duration(seconds: 8), () {
        if (!mounted) return;
        setState(() {
          revealingWin = null;
          revealingWinner = null;
        });
        _showResult();
      });
      return;
    }
    _showResult();
  }

  void _showResult() {
    final result = table?['lastResult'] as Map?;
    if (result == null) return;
    final balances = (result['balances'] as List? ?? const []).whereType<Map>();
    final units = (result['loneUnits'] as List? ?? const []).whereType<Map>();
    final flatFee = (result['feePerPlayer'] as num?)?.toInt() ?? 0;
    final feesByUser = result['feesByUser'] is Map
        ? result['feesByUser'] as Map
        : const {};
    final feePercent = (result['houseFeePercent'] as num?)?.toInt() ?? 5;
    final winningHand = result['winningHand'] is Map
        ? result['winningHand'] as Map
        : null;
    final winnerId = result['winnerId'];
    showDialog<void>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(
          result['kind'] == 'wrong_show'
              ? 'မှားပိတ် • စာရင်းရှင်း'
              : result['kind'] == 'abandonment'
              ? 'ကစားသူထွက်သွားသည် • စာရင်းရှင်း'
              : result['kind'] == 'no_winner'
              ? 'WIN WIN • စာရင်းရှင်း'
              : 'ပွဲပြီး စာရင်းရှင်း',
        ),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              if (result['kind'] == 'normal_win')
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text(
                    'နိုင်သူ: ${_username(winnerId, result)}',
                    style: const TextStyle(fontWeight: FontWeight.bold),
                  ),
                  subtitle: winningHand == null
                      ? null
                      : const Text('နှိပ်၍ Game win ဖဲ ကြည့်မည်'),
                  trailing: winningHand == null
                      ? null
                      : const Icon(Icons.style),
                  onTap: winningHand == null
                      ? null
                      : () => showRummyWinningHandDialog(
                          context,
                          winningHand: winningHand,
                          winnerName: _username(winnerId, result),
                        ),
                ),
              Text(
                result['kind'] == 'no_winner'
                    ? 'ဖဲအုပ်ကုန်သဖြင့် အကောက် $feePercent% သာ ကောက်ပါသည်။ လုံးဖဲ မရှင်းပါ။'
                    : 'ပွဲကြေးနှင့် လုံးဖဲ ရှင်းပြီးနောက်၊ အကောက်ပါနုတ်ထားသော ရလဒ်',
              ),
              for (final row in balances)
                Builder(
                  builder: (context) {
                    final id = row['userId'];
                    final count = units
                        .where((item) => item['userId'] == id)
                        .map((item) => item['units'])
                        .firstOrNull;
                    final fee =
                        (feesByUser['$id'] as num?)?.toInt() ??
                        (feesByUser[id] as num?)?.toInt() ??
                        flatFee;
                    final net = ((row['delta'] as num?)?.toInt() ?? 0) - fee;
                    final isWinner =
                        result['kind'] == 'normal_win' &&
                        id == winnerId &&
                        winningHand != null;
                    return ListTile(
                      dense: true,
                      title: Text(_username(id, result)),
                      subtitle: Text(
                        result['kind'] == 'no_winner'
                            ? 'အကောက် $fee'
                            : 'လုံးဖဲ ${count ?? 0} လုံး • အကောက် $fee',
                      ),
                      trailing: Text('${net > 0 ? '+' : ''}$net point'),
                      onTap: !isWinner
                          ? null
                          : () => showRummyWinningHandDialog(
                              context,
                              winningHand: winningHand,
                              winnerName: _username(id, result),
                            ),
                    );
                  },
                ),
            ],
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('ပိတ်မည်'),
          ),
        ],
      ),
    );
  }

  Future<void> _showAbout(Map? settings) async {
    final fee = (settings?['gameFee'] as num?)?.toInt();
    final lone = (settings?['loneRate'] as num?)?.toInt();
    if (!mounted) return;
    await showModalBottomSheet<void>(
      context: context,
      backgroundColor: const Color(0xff143326),
      isScrollControlled: true,
      builder: (ctx) => SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 16),
          child: SingleChildScrollView(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                const Text(
                  'ပိုကာ စည်းမျဉ်း / အဆ',
                  style: TextStyle(
                    color: Color(0xffffdc91),
                    fontWeight: FontWeight.w800,
                    fontSize: 16,
                  ),
                ),
                const SizedBox(height: 10),
                Text(
                  'ဂိမ်းကြေး ${shanPointLabel(fee ?? 0)}',
                  style: const TextStyle(color: Colors.white, fontSize: 13.5),
                ),
                Text(
                  'လုံးဖဲ ${shanPointLabel(lone ?? 0)}',
                  style: const TextStyle(color: Colors.white, fontSize: 13.5),
                ),
                const SizedBox(height: 12),
                const Text(
                  '• ကစားသူ ၃–၆ ဦး၊ တစ်ဦး ၁၃ ချပ်။\n'
                  '• ပစ်ဖဲကို ပစ်သူ၏ နောက်အိမ်တစ်ဦးတည်းသာ စားနိုင်သည်။\n'
                  '• တွဲပစ်ဖဲကို တစ်ပတ်လည်ပြီးမှ (သို့) နိုင်မှ စားနိုင်သည်။\n'
                  '• လေးချပ်မြှောက် စားဖဲကို နိုင်မှသာ စားရသည်။\n'
                  '• စားထားသော ဖဲအစစ်ကို ချက်ချင်းပြန်မပစ်ရ။\n'
                  '• ကစားသူ ၃–၅ ဦး — pure အစဉ် (Joker မပါ) မှ နိုင်သည်။\n'
                  '• ကစားသူ ၆ ဦး — ဖဲအားလုံး အုပ်စုဖြစ်လျှင် pure မပါဘဲ နိုင်သည်။',
                  style: TextStyle(
                    color: Colors.white70,
                    height: 1.45,
                    fontSize: 13,
                  ),
                ),
                const SizedBox(height: 14),
                Align(
                  alignment: Alignment.centerRight,
                  child: TextButton(
                    onPressed: () => Navigator.pop(ctx),
                    child: const Text(
                      'ပိတ်မည်',
                      style: TextStyle(color: Colors.white70),
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final rawGame = table?['game'] as Map?;
    final game = rawGame?['phase'] == 'settled' ? null : rawGame;
    final room = table?['room'] as Map?;
    final settings = room?['settings'] as Map?;
    final myId = context.watch<Session>().user?['id'];
    final myTurn = game?['turnUserId'] == myId;
    int arrangedAt(Map card) {
      final index = order.indexOf('${card['id']}');
      return index < 0 ? 1 << 20 : index;
    }

    final hand =
        (game?['myHand'] as List? ?? const [])
            .whereType<Map>()
            .where(
              (card) => !leaving.any(
                (thrown) => '${thrown['id']}' == '${card['id']}',
              ),
            )
            .toList()
          ..sort((a, b) => arrangedAt(a).compareTo(arrangedAt(b)));
    final pairChoices = (game?['pairChoices'] as List? ?? const [])
        .whereType<Map>()
        .where((item) => item['available'] == true)
        .toList();
    final deadline = (game?['deadlineMs'] as num?)?.toInt();
    final serverNow = (game?['serverNowMs'] as num?)?.toInt();
    final seconds = deadline == null || serverNow == null
        ? null
        : ((deadline - serverNow) / 1000).ceil().clamp(0, 300);
    final ceremony = dealing || matchOpening;
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) async {
        if (!didPop) unawaited(_leave());
      },
      child: Scaffold(
        backgroundColor: GameTableStyle.rummy.nightBg,
        body: Stack(
          children: [
            if (table == null)
              Center(
                child: error == null
                    ? const CircularProgressIndicator()
                    : Text(error!),
              )
            else
              MyanmarRummyTable(
                game: {...?game, 'myHand': dealing ? const <Map>[] : hand},
                members: table?['members'] as List? ?? const [],
                userId: myId ?? 0,
                selectedId: dealing ? null : selected,
                seconds: seconds,
                groupStarts: groupStarts,
                leaving: dealing ? const [] : leaving,
                outgoingFrom: outgoingFrom,
                gameFee: (settings?['gameFee'] as num?)?.toInt(),
                loneRate: (settings?['loneRate'] as num?)?.toInt(),
                onSelect: _selectCard,
                onDraw: _draw,
                onReorder: _moveCard,
              ),
            if (table != null && shuffling)
              CardShuffleAnimation(
                key: ValueKey('shuffle-${game?['id']}'),
                onDone: () {
                  if (mounted) setState(() => shuffling = false);
                },
              ),
            if (dealing && !shuffling && game != null)
              MyanmarRummyDealAnimation(
                key: ValueKey('deal-${game['id']}'),
                seatUserIds: game['players'] as List? ?? const [],
                userId: myId,
                myHand: hand,
                onDone: () {
                  if (mounted) setState(() => dealing = false);
                },
              ),
            if (revealingWin != null)
              Positioned.fill(
                child: ColoredBox(
                  color: Colors.black.withValues(alpha: .55),
                  child: Center(
                    child: SingleChildScrollView(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 24,
                        vertical: 16,
                      ),
                      child: MyanmarRummyWinHand(
                        winningHand: revealingWin!,
                        cardHeight: 70,
                        title: '${revealingWinner ?? 'နိုင်သူ'} • Game win',
                      ),
                    ),
                  ),
                ),
              ),
            Positioned(
              top: 0,
              left: 0,
              right: 0,
              child: SafeArea(
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(4, 2, 8, 0),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Expanded(
                        child: RoomTitleBlock(
                          title:
                              '${room?['name'] ?? 'ပိုကာ #${widget.roomId}'}',
                          roomId: widget.roomId,
                          private: room?['kind'] == 'private',
                          timerGame: room?['kind'] == 'private'
                              ? 'rummy'
                              : null,
                        ),
                      ),
                      Flexible(
                        child: Wrap(
                          alignment: WrapAlignment.end,
                          spacing: 5,
                          runSpacing: 4,
                          children: [
                            ShanActionButton(
                              label: 'ထွက်မည်',
                              primary: false,
                              danger: true,
                              onPressed: () {
                                unawaited(_leave());
                              },
                            ),
                            IconButton(
                              tooltip: 'စည်းမျဉ်း / အဆ',
                              color: Colors.white,
                              visualDensity: VisualDensity.compact,
                              onPressed: () => _showAbout(settings),
                              icon: const Icon(Icons.info_outline),
                            ),
                            IconButton(
                              tooltip: voiceEnabled
                                  ? 'ဖဲအသံ ပိတ်မည်'
                                  : 'ဖဲအသံ ဖွင့်မည်',
                              color: Colors.white,
                              visualDensity: VisualDensity.compact,
                              onPressed: () {
                                setState(() {
                                  voiceEnabled = !voiceEnabled;
                                  voiceUnavailableReported = false;
                                });
                                if (!voiceEnabled) unawaited(cardVoice.stop());
                              },
                              icon: Icon(
                                voiceEnabled
                                    ? Icons.record_voice_over
                                    : Icons.voice_over_off,
                              ),
                            ),
                            if (hand.isNotEmpty)
                              ShanActionButton(
                                label: 'Auto ဖဲစီမည်',
                                primary: false,
                                onPressed: busy || ceremony
                                    ? null
                                    : () => _autoArrange(),
                              ),
                            if (hand.isNotEmpty && !ceremony)
                              PopupMenuButton<String>(
                                tooltip: 'ဖဲစီရန်',
                                iconColor: Colors.white,
                                onSelected: (value) =>
                                    _sortHand(hand, bySuit: value == 'suit'),
                                itemBuilder: (_) => const [
                                  PopupMenuItem(
                                    value: 'suit',
                                    child: Text('အပွင့်အလိုက်စီမည်'),
                                  ),
                                  PopupMenuItem(
                                    value: 'rank',
                                    child: Text('နံပါတ်အလိုက်စီမည်'),
                                  ),
                                ],
                              ),
                            if (table?['lastResult'] != null)
                              ShanActionButton(
                                label: 'စာရင်းရှင်း',
                                primary: false,
                                onPressed: _showResult,
                              ),
                            if ((game == null || game['phase'] == 'settled') &&
                                room?['kind'] != 'public' &&
                                room?['owner_id'] == myId)
                              ShanActionButton(
                                label: 'စည်းမျဉ်း',
                                primary: false,
                                onPressed: busy ? null : _editRules,
                              ),
                            if (game == null || game['phase'] == 'settled')
                              ShanActionButton(
                                label: 'ပွဲစမည်',
                                onPressed: busy || ceremony
                                    ? null
                                    : () => _request(
                                        '/myanmar-rummy/rooms/${widget.roomId}/start',
                                      ),
                              ),
                            if (myTurn &&
                                game?['phase'] == 'turn_draw' &&
                                !ceremony) ...[
                              ShanActionButton(
                                label: 'ဖဲဆွဲ',
                                onPressed: busy ? null : () => _draw('stock'),
                              ),
                              if (game?['canTakeDiscard'] == true)
                                ShanActionButton(
                                  label: game?['revision'] == 0
                                      ? 'အထက်ဖဲယူမည်'
                                      : 'စားမည်',
                                  onPressed: busy
                                      ? null
                                      : () => _draw('discard'),
                                ),
                              if (game?['fourCardRaiseWinOnly'] == true)
                                const Padding(
                                  padding: EdgeInsets.symmetric(horizontal: 6),
                                  child: Text(
                                    'လေးချပ်မြှောက် — နိုင်မှ စားရ',
                                    style: TextStyle(
                                      color: Color(0xffffdc91),
                                      fontSize: 11,
                                      fontWeight: FontWeight.w700,
                                    ),
                                  ),
                                ),
                              if (pairChoices.isNotEmpty)
                                ShanActionButton(
                                  label: 'တွဲဖဲစားမည်',
                                  onPressed: busy
                                      ? null
                                      : () => _takePair(
                                          pairChoices,
                                          table?['members'] as List? ??
                                              const [],
                                        ),
                                ),
                            ],
                            if (myTurn &&
                                game?['phase'] == 'turn_discard' &&
                                !ceremony) ...[
                              ShanActionButton(
                                label: 'ပစ်မည်',
                                danger: true,
                                onPressed: busy || selected == null
                                    ? null
                                    : () => _action({
                                        'type': 'discard',
                                        'cardId': selected,
                                      }),
                              ),
                              if (game?.containsKey('pairChoices') == true)
                                ShanActionButton(
                                  label: 'တွဲပစ်မည်',
                                  primary: false,
                                  onPressed: busy
                                      ? null
                                      : () => _discardPair(hand),
                                ),
                            ],
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
