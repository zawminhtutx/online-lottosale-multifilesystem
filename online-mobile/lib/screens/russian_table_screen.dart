import 'dart:async';

import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../services/api.dart';
import '../services/session.dart';
import '../services/sound_service.dart';
import '../widgets/playing_card.dart';
import '../widgets/game_message.dart';
import '../widgets/room_title_block.dart';
import '../widgets/shan/shan_action_button.dart';
import '../widgets/shan/shan_palette.dart';
import 'card_shuffle_animation.dart';
import 'game_rooms_shell.dart';
import 'game_table_style.dart';
import 'russian_deal_animation.dart';
import 'russian_arrange.dart';
import 'russian_table.dart';
import 'russian_result_table.dart';
import 'private_room_rules_sheet.dart';
import 'russian_rules.dart';
import 'shan_seats.dart' show shanPlayerName, shanPointLabel;

// ရာရှင် (Russian / 13-card poker) at the table — the only thing in this game that talks to the
// server.
//
// There are no turns here. One deal, then every seat arranges its own thirteen cards at the same
// time, then the table is locked and every hand is turned face up. So the table is read every three
// seconds while people are arranging (the only thing that changes is who has finished) and every
// second during the showdown, instead of Big 2's second and a half throughout.
//
// Every ranking and every ဖဲပျက် verdict on screen came from the server: the draft is sent to
// POST /arrange shortly after the last card is placed, and what comes back is what is drawn. That
// keeps one set of rules in one place, and it saves the player's work as a side effect — a phone
// that dies mid-arrange gets its cards back where they were (docs/russian-plan.md §4).
//
// Settlement and the result table use the server's recorded amounts.

class RussianTableScreen extends StatefulWidget {
  const RussianTableScreen({
    super.key,
    required this.roomId,
    this.loadTableForTest,
    this.postDraftForTest,
    this.refreshForTest,
  });
  final int roomId;
  @visibleForTesting
  final Future<Map> Function()? loadTableForTest;
  @visibleForTesting
  final Future<Map> Function(int gameId, Map<String, dynamic> body)?
  postDraftForTest;
  @visibleForTesting
  final Listenable? refreshForTest;

  @override
  State<RussianTableScreen> createState() => _RussianTableScreenState();
}

class _RussianTableScreenState extends State<RussianTableScreen>
    with WidgetsBindingObserver {
  Map? table;
  String? error;
  bool busy = false;
  bool _closed = false;
  bool _confirmingLeave = false;
  bool _shuffling = true;
  int? _dealingGameId;
  bool _soundEnabled = true;
  bool _warnFoul = true;
  bool _arrangeOpen = false;

  /// What this seat is building, and what the server last confirmed of it.
  RussianArrangement? _draft;
  RussianArrangement? _sent;
  Map? _check;
  Map? _suggested;
  int? _suggestedFor;
  Future<Map?>? _suggestInflight;
  bool _suggesting = false;

  /// Bumped on every local edit so a table read that started earlier cannot put the old layout back.
  int _draftEpoch = 0;
  List<RussianCard>? _railOrder;
  int? _orderGame;
  final Set<String> _lifted = {};
  Timer? _poll, _tick, _debounce;
  int? _gameSeen;
  String? _statusSeen;
  Map? _result;
  bool _showResult = false;
  int _revealThrough = 3;
  int? _loadingResult;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    // Thirteen cards into three hands wants the long side of the phone, as both other tables do.
    GameRoomsShell.enterTable();
    _load();
    widget.refreshForTest?.addListener(_refreshForTest);
    _poll = Timer.periodic(const Duration(seconds: 1), (_) {
      // Three seconds while arranging, one during the showdown: see the note above.
      final showdown = (table?['game'] as Map?)?['status'] == 'showdown';
      if (showdown || DateTime.now().second % 3 == 0) _load(quiet: true);
    });
    _tick = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted) setState(() {});
    });
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _poll?.cancel();
    _tick?.cancel();
    _debounce?.cancel();
    widget.refreshForTest?.removeListener(_refreshForTest);
    GameRoomsShell.leaveTable();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) GameRoomsShell.enterTable();
  }

  Map? get _game => table?['game'] as Map?;
  List get _members => (table?['members'] as List?) ?? const [];

  // The window left, counted off the gap the server reported rather than off this phone's clock,
  // which may be anywhere.
  int? get _seconds {
    final game = _game;
    if (game == null) return null;
    final until = game['status'] == 'arranging'
        ? game['arrange_deadline_ms']
        : game['showdown_until_ms'];
    final now = game['server_now_ms'];
    if (until is! num || now is! num) return null;
    // The server's figure, less however long this screen has had it.
    final drift =
        DateTime.now().millisecondsSinceEpoch -
        (_readAtMs ?? DateTime.now().millisecondsSinceEpoch);
    return (((until - now - drift) / 1000).ceil()).clamp(0, 999);
  }

  int? _readAtMs;
  int _loadsIssued = 0, _loadsApplied = 0;
  int _draftRequest = 0;
  Future<void>? _draftPostTail;

  void _refreshForTest() => _load();

  Future<void> _load({bool quiet = false}) async {
    if (busy || (quiet && ModalRoute.of(context)?.isCurrent != true)) return;
    final request = ++_loadsIssued;
    final epochAtStart = _draftEpoch;
    try {
      final data = widget.loadTableForTest != null
          ? await widget.loadTableForTest!()
          : await Api.instance.get('/russian/rooms/${widget.roomId}/table')
                as Map;
      if (!mounted || request < _loadsApplied) return;
      _loadsApplied = request;
      _readAtMs = DateTime.now().millisecondsSinceEpoch;
      final game = data['game'] as Map?;
      final currentId = (game?['id'] as num?)?.toInt();
      final resultId = game?['status'] == 'showdown'
          ? (game?['id'] as num?)?.toInt()
          : null;
      if (resultId != null &&
          _result?['id'] != resultId &&
          _loadingResult != resultId) {
        unawaited(_loadResult(resultId));
      }
      _cue(game);
      setState(() {
        table = data;
        if (_dealingGameId != null && _dealingGameId != currentId)
          _dealingGameId = null;
        if (resultId == null || _result?['id'] != resultId) _result = null;
        if (resultId == null) _showResult = false;
        error = null;
        // Lock / showdown: drop in-flight arrange posts so they do not toast "Game not found".
        if (game == null || game['status'] != 'arranging') {
          _debounce?.cancel();
          _draftRequest++;
          _draftPostTail = null;
          _arrangeOpen = false;
        }
        if (game == null) {
          _railOrder = null;
          _orderGame = null;
          _suggested = null;
          _suggestedFor = null;
          _suggestInflight = null;
          _draft = null;
          _sent = null;
          _check = null;
          _lifted.clear();
        } else {
          final hand = (game['my_cards'] as List? ?? const [])
              .cast<RussianCard>()
              .toList();
          if (_orderGame != currentId) {
            _debounce?.cancel();
            _draftRequest++;
            _draftPostTail = null;
            _orderGame = currentId;
            _arrangeOpen = false;
            _railOrder = [...hand];
            _suggested = null;
            _suggestedFor = null;
            _suggestInflight = null;
            _draft = null;
            _sent = null;
            _check = null;
            _lifted.clear();
          }
          // The server's copy of the draft is the one that counts. It is only taken over the
          // player's own work when they have not touched anything since the last send, so a card
          // moved a moment ago is never snatched back by a poll.
          final theirs = RussianArrangement.fromDraft(
            hand,
            game['my_draft'] as Map?,
          );
          // A read that started before the player moved a card, or before this arrange was
          // confirmed, must not paint the previous layout back over the one on screen.
          final untouched =
              _draft == null || (_sent != null && _draft!.sameAs(_sent!));
          if (epochAtStart == _draftEpoch && untouched) {
            _draft = theirs;
            _sent = theirs.copy();
            _check = game['my_check'] as Map?;
            _lifted.removeWhere(
              (key) => !hand.any((card) => russianCardKey(card) == key),
            );
          }
        }
      });
      final arrangingId = game?['status'] == 'arranging' ? currentId : null;
      if (arrangingId != null) _prefetchSuggest(arrangingId);
    } catch (e) {
      if (!mounted || request < _loadsApplied) return;
      if (e is ApiException && e.status == 404) {
        _leaveClosedTable();
        return;
      }
      setState(() => error = '$e');
    }
  }

  Future<void> _loadResult(int gameId) async {
    _loadingResult = gameId;
    try {
      final result =
          await Api.instance.get('/russian/games/$gameId/result') as Map;
      if (mounted && _game?['id'] == gameId && _game?['status'] == 'showdown') {
        setState(() => _result = result);
      }
    } catch (_) {
      // The next table poll retries, without hiding a result on a transient network error.
    } finally {
      _loadingResult = null;
    }
  }

  Future<void> _closeResult({bool startNext = true}) async {
    final id = _game?['id'];
    if (id == null || busy) return;
    await _act(() async {
      final reply =
          await Api.instance.post('/russian/games/$id/result/close', {
                'start_next': startNext,
              })
              as Map;
      if (reply['closed'] == true && mounted)
        setState(() => _showResult = false);
      if (startNext &&
          reply['started'] != true &&
          reply['message'] != null &&
          mounted) {
        GameMessages.of(context).showSnackBar(
          SnackBar(content: Text('နောက်ပွဲ မစနိုင်ပါ: ${reply['message']}')),
        );
      }
    });
  }

  void _showHand(Map seat) {
    showDialog<void>(
      context: context,
      builder: (context) => Dialog.fullscreen(
        child: Scaffold(
          appBar: AppBar(
            title: Text(
              shanPlayerName(
                _members,
                seat['user_id'],
                userId: context.read<Session>().user?['id'],
              ),
            ),
          ),
          body: SafeArea(
            child: LayoutBuilder(
              builder: (context, box) => SingleChildScrollView(
                child: ConstrainedBox(
                  constraints: BoxConstraints(
                    minWidth: box.maxWidth,
                    minHeight: box.maxHeight,
                  ),
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    mainAxisAlignment: MainAxisAlignment.center,
                    crossAxisAlignment: CrossAxisAlignment.center,
                    children: [
                      for (final row in russianTiers) ...[
                        Text(
                          row.label,
                          style: const TextStyle(fontWeight: FontWeight.bold),
                        ),
                        Wrap(
                          key: ValueKey('russian-result-row-${row.tier}'),
                          alignment: WrapAlignment.center,
                          spacing: 5,
                          runSpacing: 5,
                          children: ((seat[row.tier] as List?) ?? const [])
                              .cast<Map>()
                              .map(
                                (card) => PlayingCardView(
                                  card: card,
                                  height: (box.maxHeight / 4).clamp(
                                    40.0,
                                    130.0,
                                  ),
                                ),
                              )
                              .toList(),
                        ),
                        const SizedBox(height: 10),
                      ],
                    ],
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  // The table's sounds, from the difference between this read and the last.
  void _cue(Map? game) {
    final id = (game?['id'] as num?)?.toInt();
    final status = game?['status'] as String?;
    if (id != null && id != _gameSeen) {
      _dealingGameId = id;
      _shuffling = false;
    }
    if (!_soundEnabled) {
      _gameSeen = id;
      _statusSeen = status;
      return;
    }
    // Deal flicks play inside RussianDealAnimation while cards fly.
    if (id != null && status == 'showdown' && _statusSeen == 'arranging') {
      _revealThrough = 0;
      unawaited(_speakCompare());
    } else if (status != 'showdown') {
      _revealThrough = 3;
    }
    _gameSeen = id;
    _statusSeen = status;
  }

  /// နှိုင်းယှဉ်မယ်, then အပေါ် ၃, အလယ် ၅, အောက် ၅ — one row opens with each call.
  Future<void> _speakCompare() async {
    const files = [
      'နှိုင်းယှဉ်မယ်.wav',
      'အပေါ်ကဒ်ယှဉ်မယ်.wav',
      'အလယ်ကဒ်ယှဉ်မယ်.wav',
      'အောက်ဆုံးကဒ်ယှဉ်မယ်.wav',
    ];
    for (var i = 0; i < files.length; i++) {
      await Future<void>.delayed(Duration(milliseconds: i == 0 ? 0 : 1700));
      if (!mounted || _game?['status'] != 'showdown') return;
      unawaited(SoundService.instance.speak(files[i]));
      if (i > 0) setState(() => _revealThrough = i);
    }
  }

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

  Future<void> _act(Future<dynamic> Function() action, {String? done}) async {
    if (busy) return;
    final messenger = GameMessages.of(context);
    setState(() => busy = true);
    try {
      await action();
      if (done != null) messenger.showSnackBar(SnackBar(content: Text(done)));
    } catch (e) {
      final stale =
          e is ApiException &&
          (e.status == 404 ||
              e.message.contains('Game not found') ||
              e.message.contains('ဖဲစီချိန်'));
      if (!stale) messenger.showSnackBar(SnackBar(content: Text('$e')));
    } finally {
      if (mounted) setState(() => busy = false);
      await _load();
    }
  }

  // ---------------------------------------------------------------- arranging

  // A card tapped in the rail lifts, or puts itself back down. Several may be lifted at once, so a
  // player can pick five and drop them into အောက် with one more tap.
  void _lift(RussianCard card) {
    setState(() {
      final key = russianCardKey(card);
      if (!_lifted.remove(key)) _lifted.add(key);
    });
  }

  // A tier tapped takes whatever is lifted, as far as it has room.
  void _place(String tier) {
    final draft = _draft;
    if (draft == null || _lifted.isEmpty) return;
    final selectedPlaced = draft.placed
        .where((card) => _lifted.contains(russianCardKey(card)))
        .toList();
    if (selectedPlaced.length == 1) {
      final card = selectedPlaced.single;
      final from = draft.tierOf(card)!;
      if (from != tier) {
        setState(() {
          if (draft.roomIn(tier) == 0) {
            // Tapping a full destination row swaps the selected card with its first card.
            final displaced = draft.tiers[tier]!.first;
            draft.lift(card);
            draft.lift(displaced);
            draft.place(tier, [card]);
            draft.place(from, [displaced]);
          } else {
            draft.lift(card);
            draft.place(tier, [card]);
          }
          _lifted.clear();
          _suggested = null;
        });
        if (_soundEnabled) unawaited(SoundService.instance.cardDrop());
        _sendDraft();
      }
      return;
    }
    if (selectedPlaced.length > 1) {
      GameMessages.of(context).showSnackBar(
        const SnackBar(content: Text('ဖဲတန်းပြောင်းရန် တစ်ချပ်စီရွေးပါ')),
      );
      return;
    }
    final cards = draft.rail
        .where((card) => _lifted.contains(russianCardKey(card)))
        .toList();
    setState(() {
      final moved = draft.place(tier, cards);
      if (moved > 0) _suggested = null;
      for (final card in cards.take(moved)) {
        _lifted.remove(russianCardKey(card));
      }
    });
    if (_soundEnabled) unawaited(SoundService.instance.cardDrop());
    _sendDraft();
  }

  void _takeBack(RussianCard card) {
    final draft = _draft;
    if (draft == null) return;
    final key = russianCardKey(card);
    final selected = draft.placed
        .where((item) => _lifted.contains(russianCardKey(item)))
        .toList();
    if (selected.isEmpty) {
      setState(() {
        _lifted.clear();
        _lifted.add(key);
      });
      return;
    }
    if (russianSameCard(selected.first, card)) {
      setState(() => _lifted.clear());
      return;
    }
    setState(() {
      draft.swap(selected.first, card);
      _lifted.clear();
      _suggested = null;
    });
    if (_soundEnabled) unawaited(SoundService.instance.cardDrop());
    _sendDraft();
  }

  void _dropCard(RussianCard card, String tier) {
    final draft = _draft;
    if (draft == null) return;
    setState(() {
      final from = draft.tierOf(card);
      // Dropping onto a full row swaps with its first card, so a single vertical drag can move
      // cards between the three fixed-size hands without requiring an extra trip through the rail.
      if (from != null && from != tier && draft.roomIn(tier) == 0) {
        final displaced = draft.tiers[tier]!.first;
        draft.lift(displaced);
        draft.lift(card);
        draft.place(tier, [card]);
        draft.place(from, [displaced]);
      } else {
        draft.place(tier, [card]);
      }
      _lifted.remove(russianCardKey(card));
      _suggested = null;
    });
    _sendDraft();
  }

  void _swapCards(RussianCard first, RussianCard second) {
    final draft = _draft;
    if (draft == null || !draft.swap(first, second)) return;
    setState(() {
      _lifted.clear();
      _suggested = null;
    });
    if (_soundEnabled) unawaited(SoundService.instance.cardDrop());
    _sendDraft();
  }

  bool get _dealing => _dealingGameId != null;

  void _openArrange() {
    final draft = _draft;
    if (draft == null || _seconds == 0 || _dealing) return;
    _draftEpoch++;
    setState(() {
      if (draft.placedCount == 0 && draft.hand.length == russianHandSize) {
        draft.place('top', draft.hand.take(3));
        draft.place('middle', draft.hand.skip(3).take(5));
        draft.place('bottom', draft.hand.skip(8).take(5));
      }
      _arrangeOpen = true;
      _lifted.clear();
    });
    _sendDraft();
  }

  void _reorderCard(RussianCard card, RussianCard before) {
    final draft = _draft;
    final order = _railOrder;
    if (draft == null || order == null) return;
    setState(() {
      draft.lift(card);
      order.removeWhere((item) => russianSameCard(item, card));
      final index = order.indexWhere((item) => russianSameCard(item, before));
      order.insert(index < 0 ? order.length : index, card);
      _lifted.remove(russianCardKey(card));
      _suggested = null;
    });
    _sendDraft();
  }

  void _clearSelection() {
    final draft = _draft;
    if (draft == null) return;
    setState(() {
      for (final card in draft.placed.toList()) {
        if (_lifted.contains(russianCardKey(card))) draft.lift(card);
      }
      _lifted.clear();
      _suggested = null;
    });
    _sendDraft();
  }

  Future<void> _placeSelected() async {
    final draft = _draft;
    if (draft == null) return;
    final selected = draft.rail
        .where((card) => _lifted.contains(russianCardKey(card)))
        .length;
    if (selected == 3) {
      if (draft.roomIn('top') >= 3) {
        _place('top');
      } else {
        GameMessages.of(context).showSnackBar(
          const SnackBar(content: Text('အပေါ် row တွင် နေရာမလုံလောက်ပါ')),
        );
      }
      return;
    }
    if (selected != 5 || !mounted) return;
    final tier = await showDialog<String>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('ဘယ် row မှာ တင်မလဲ'),
        actions: [
          TextButton(
            onPressed: draft.roomIn('middle') >= 5
                ? () => Navigator.pop(context, 'middle')
                : null,
            child: const Text('အလယ်'),
          ),
          TextButton(
            onPressed: draft.roomIn('bottom') >= 5
                ? () => Navigator.pop(context, 'bottom')
                : null,
            child: const Text('အောက်'),
          ),
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('မလုပ်တော့ပါ'),
          ),
        ],
      ),
    );
    if (tier != null) _place(tier);
  }

  // The draft goes up a short moment after the last card is placed, not on every tap: one call for
  // a handful of cards rather than a call each. What comes back is the server's reading of it —
  // the labels and the ဖဲပျက် verdict the felt shows.
  void _sendDraft({bool submit = false}) {
    _draftEpoch++;
    _debounce?.cancel();
    if (submit) {
      unawaited(_postDraft(submit: true));
      return;
    }
    _debounce = Timer(
      const Duration(milliseconds: 400),
      () => unawaited(_postDraft()),
    );
  }

  Future<bool> _postDraft({bool submit = false}) async {
    final game = _game;
    final draft = _draft;
    if (game == null || draft == null || game['status'] != 'arranging')
      return false;
    final gameId = game['id'];
    final sent = draft.copy();
    final request = ++_draftRequest;
    final previous = _draftPostTail;
    final completed = Completer<void>();
    final tail = completed.future;
    _draftPostTail = tail;
    try {
      if (previous != null) await previous;
      if (!mounted ||
          _game?['id'] != gameId ||
          !identical(_draft, draft) ||
          request != _draftRequest)
        return false;
      final answer = widget.postDraftForTest != null
          ? await widget.postDraftForTest!(
              (gameId as num).toInt(),
              sent.toBody(submit: submit),
            )
          : await Api.instance.post(
                  '/russian/games/$gameId/arrange',
                  sent.toBody(submit: submit),
                )
                as Map;
      if (!mounted ||
          _game?['id'] != gameId ||
          !identical(_draft, draft) ||
          request != _draftRequest)
        return false;
      setState(() {
        if (draft.sameAs(sent)) _check = answer['check'] as Map?;
        _sent = sent;
      });
      return true;
    } catch (e) {
      // Table already locked / timed out — refresh quietly; do not scare the player mid-hand.
      final stale =
          e is ApiException &&
          (e.status == 404 ||
              e.message.contains('Game not found') ||
              e.message.contains('ဖဲစီချိန်'));
      if (stale) {
        if (mounted) unawaited(_load());
        return false;
      }
      if (mounted && _game?['id'] == gameId && request == _draftRequest)
        GameMessages.of(context).showSnackBar(SnackBar(content: Text('$e')));
      return false;
    } finally {
      completed.complete();
      if (identical(_draftPostTail, tail)) _draftPostTail = null;
    }
  }

  List<RussianCard> _cardsOf(Object? raw) {
    if (raw is! List) return const [];
    return [
      for (final card in raw)
        if (card is Map) Map<String, dynamic>.from(card),
    ];
  }

  bool _arrangedAs(Map best) {
    final draft = _draft;
    if (draft == null) return false;
    return draft.sameAs(
      RussianArrangement(
        hand: draft.hand,
        tiers: {
          for (final row in russianTiers) row.tier: _cardsOf(best[row.tier]),
        },
      ),
    );
  }

  void _applySuggestion(Map best) {
    final draft = _draft;
    if (draft == null) return;
    _debounce?.cancel();
    _draftEpoch++;
    setState(() {
      draft.clear();
      for (final row in russianTiers) {
        draft.place(row.tier, _cardsOf(best[row.tier]));
      }
      _lifted.clear();
      _check = best['check'] as Map?;
    });
  }

  /// Fetches the house arrangement once per hand and keeps it, so ဖဲစီ does not wait on the network.
  Future<Map?> _loadSuggest(int gameId) {
    if (_suggested != null && _suggestedFor == gameId)
      return Future.value(_suggested);
    if (_suggestInflight != null && _suggestedFor == gameId)
      return _suggestInflight!;
    _suggestedFor = gameId;
    late final Future<Map?> future;
    future = Api.instance
        .get('/russian/games/$gameId/suggest')
        .then((value) async {
          final best = value as Map;
          if (mounted && (_game?['id'] as num?)?.toInt() == gameId)
            _suggested = best;
          return best;
        })
        .whenComplete(() {
          if (identical(_suggestInflight, future)) _suggestInflight = null;
        });
    _suggestInflight = future;
    return future;
  }

  void _prefetchSuggest(int gameId) {
    if (widget.loadTableForTest != null) return;
    if (_suggested != null && _suggestedFor == gameId) return;
    unawaited(_loadSuggest(gameId).catchError((_) => null));
  }

  // One tap lays the house arrangement down. A second tap does not lay it again.
  Future<void> _suggest() async {
    final game = _game;
    if (game == null || _draft == null || _suggesting) return;
    final gameId = (game['id'] as num).toInt();
    if (_suggested != null && _arrangedAs(_suggested!)) return;
    _debounce?.cancel();
    _suggesting = true;
    try {
      final best = _suggested ?? await _loadSuggest(gameId);
      if (!mounted ||
          best == null ||
          _draft == null ||
          (_game?['id'] as num?)?.toInt() != gameId)
        return;
      if (_arrangedAs(best)) return;
      _applySuggestion(best);
      if (_soundEnabled) unawaited(SoundService.instance.cardDrop());
      await _postDraft();
    } catch (e) {
      if (mounted)
        GameMessages.of(context).showSnackBar(SnackBar(content: Text('$e')));
    } finally {
      _suggesting = false;
    }
  }

  Future<void> _submit() async {
    final foul = _check?['foul'] == true;
    if (foul) {
      final go = await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: const Text('ဖဲပျက်နေပါသည်'),
          content: Text(
            '${_check?['message'] ?? 'ဖဲပျက်မည်'}\n\nဤအတိုင်း တင်မည်လား?',
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('ပြန်စီမည်'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: const Text('ဤအတိုင်း တင်မည်'),
            ),
          ],
        ),
      );
      if (go != true || !mounted) return;
    }
    _debounce?.cancel();
    setState(() => busy = true);
    final saved = await _postDraft(submit: true);
    if (!mounted) return;
    setState(() {
      busy = false;
      if (saved) _arrangeOpen = false;
    });
    if (saved) await _load();
  }

  Future<void> _editRules(Map room) async {
    final messenger = GameMessages.of(context);
    try {
      final features = await Api.instance.get('/russian/features') as Map;
      final terms = features['terms'] as Map? ?? const {};
      if (!mounted) return;
      final next = await showRussianRulesSheet(
        context,
        room: room,
        terms: terms,
      );
      if (next == null || !mounted) return;
      setState(() => busy = true);
      await Api.instance.patch('/russian/rooms/${widget.roomId}', next);
      messenger.showSnackBar(
        const SnackBar(
          content: Text('စည်းမျဉ်း သိမ်းပြီး — နောက်ပွဲမှ အသက်ဝင်'),
        ),
      );
      await _load();
    } catch (e) {
      messenger.showSnackBar(SnackBar(content: Text('$e')));
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> _leave() async {
    if (_closed) {
      if (mounted && Navigator.of(context).canPop())
        Navigator.of(context).pop();
      return;
    }
    if (_confirmingLeave) return;
    _confirmingLeave = true;
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: const Text('စားပွဲမှ ထွက်မည်လား?'),
        content: const Text('ဤရာရှင်စားပွဲမှ ထွက်လိုပါသလား။'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialogContext, false),
            child: const Text('မထွက်တော့ပါ'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(dialogContext, true),
            child: const Text('ထွက်မည်'),
          ),
        ],
      ),
    );
    _confirmingLeave = false;
    if (confirmed != true || !mounted || _closed) return;
    _closed = true;
    _poll?.cancel();
    _tick?.cancel();
    _debounce?.cancel();
    final navigator = Navigator.of(context);
    final roomId = widget.roomId;
    unawaited(() async {
      try {
        await Api.instance.post('/russian/rooms/$roomId/leave', {});
      } catch (_) {}
    }());
    GameRoomsShell.leaveTable();
    if (navigator.canPop()) navigator.pop();
  }

  @override
  Widget build(BuildContext context) {
    if (table == null) {
      return Scaffold(
        backgroundColor: GameTableStyle.russian.nightBg,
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
    final game = _game;
    final me = context.watch<Session>().user?['id'];
    final atTable =
        ((room['people_count'] as num?)?.toInt() ?? 0) +
        ((room['bot_count'] as num?)?.toInt() ?? 0);
    final canStart = game == null && atTable >= 2 && table!['joined'] == true;

    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) _leave();
      },
      child: Scaffold(
        backgroundColor: GameTableStyle.russian.nightBg,
        endDrawer: _drawer(room, me),
        body: Column(
          children: [
            Expanded(
              child: Stack(
                children: [
                  Positioned.fill(
                    child: RussianTable(
                      game: game,
                      members: _members,
                      arrangeOpen: _arrangeOpen,
                      onOpenArrange: _dealing ? null : _openArrange,
                      onDone: _submit,
                      onSuggest: _dealing ? null : _suggest,
                      canSubmit:
                          !busy && !_dealing && (_draft?.complete ?? false),
                      myPoints: (table?['my_points'] as num?)?.toInt(),
                      onCloseArrange: () =>
                          setState(() => _arrangeOpen = false),
                      userId: me,
                      arrangement: _draft ?? RussianArrangement(hand: const []),
                      lifted: _lifted,
                      onLiftCard: _lift,
                      onPlaceTier: _place,
                      onTakeBack: _takeBack,
                      railOrder: _railOrder,
                      onDropCard: _dropCard,
                      onReorderCard: _reorderCard,
                      onSwapCards: _swapCards,
                      onShowSeat: _showHand,
                      check: _check,
                      seconds: _seconds,
                      showFoulWarning: _warnFoul,
                      revealThrough: _revealThrough,
                    ),
                  ),
                  if (!_arrangeOpen)
                    Positioned(
                      top: 0,
                      left: 0,
                      right: 0,
                      child: SafeArea(
                        child: Padding(
                          padding: const EdgeInsets.fromLTRB(6, 2, 2, 0),
                          child: Row(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              OutlinedButton.icon(
                                onPressed: _leave,
                                icon: const Icon(Icons.logout, size: 15),
                                label: const Text('ထွက်မည်'),
                                style: OutlinedButton.styleFrom(
                                  foregroundColor: const Color(0xffffc9a3),
                                  side: const BorderSide(
                                    color: Color(0x66ffc9a3),
                                  ),
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 9,
                                    vertical: 1,
                                  ),
                                  minimumSize: Size.zero,
                                  visualDensity: VisualDensity.compact,
                                  tapTargetSize:
                                      MaterialTapTargetSize.shrinkWrap,
                                ),
                              ),
                              const SizedBox(width: 6),
                              Expanded(
                                child: RoomTitleBlock(
                                  title:
                                      '${room['name'] ?? 'ရာရှင် #${widget.roomId}'}',
                                  roomId: widget.roomId,
                                  private: room['kind'] == 'private',
                                  timerGame: room['kind'] == 'private'
                                      ? 'russian'
                                      : null,
                                ),
                              ),
                              if (error != null)
                                const Padding(
                                  padding: EdgeInsets.only(top: 4),
                                  child: Icon(
                                    Icons.cloud_off,
                                    color: Colors.orangeAccent,
                                    size: 17,
                                  ),
                                ),
                              IconButton(
                                visualDensity: VisualDensity.compact,
                                onPressed: () => setState(
                                  () => _soundEnabled = !_soundEnabled,
                                ),
                                icon: Icon(
                                  _soundEnabled
                                      ? Icons.volume_up
                                      : Icons.volume_off,
                                  color: Colors.white,
                                  size: 20,
                                ),
                                tooltip: _soundEnabled
                                    ? 'အသံပိတ်မည်'
                                    : 'အသံဖွင့်မည်',
                              ),
                              Builder(
                                builder: (context) => IconButton(
                                  visualDensity: VisualDensity.compact,
                                  onPressed: () =>
                                      Scaffold.of(context).openEndDrawer(),
                                  icon: const Icon(
                                    Icons.info_outline,
                                    color: Colors.white,
                                    size: 20,
                                  ),
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                    ),
                  // The dealer working the deck as the player comes to the table.
                  if (_shuffling)
                    CardShuffleAnimation(
                      sound: _soundEnabled,
                      onDone: () {
                        if (mounted) setState(() => _shuffling = false);
                      },
                    ),
                  if (_dealingGameId != null && game != null)
                    RussianDealAnimation(
                      key: ValueKey(_dealingGameId),
                      seatUserIds: ((game['seats'] as List?) ?? const [])
                          .cast<Map>()
                          .map((seat) => seat['user_id'])
                          .toList(),
                      userId: me,
                      sound: _soundEnabled,
                      onDone: () {
                        if (mounted && _dealingGameId == game['id'])
                          setState(() => _dealingGameId = null);
                      },
                    ),
                  if (game?['status'] == 'showdown' && _showResult)
                    Positioned.fill(
                      child: ColoredBox(
                        color: Colors.black54,
                        child: _result == null
                            ? const Center(child: CircularProgressIndicator())
                            : RussianResultTable(
                                result: _result!,
                                seconds: _seconds ?? 10,
                                onClose: busy || (_seconds ?? 10) > 0
                                    ? null
                                    : () => _closeResult(startNext: false),
                                onCloseAndStart: busy
                                    ? null
                                    : () => _closeResult(),
                              ),
                      ),
                    ),
                ],
              ),
            ),
            _bar(room, game, canStart: canStart),
          ],
        ),
      ),
    );
  }

  // What there is to do, under the cards rather than over them.
  Widget _bar(Map room, Map? game, {required bool canStart}) {
    if (_arrangeOpen && game?['status'] == 'arranging') {
      return const SizedBox.shrink();
    }
    final draft = _draft;
    final submitted = game?['my_submitted'] == true;
    final arranging = game?['status'] == 'arranging';
    final selectedRail =
        draft?.rail
            .where((card) => _lifted.contains(russianCardKey(card)))
            .length ??
        0;
    final selectedPlaced =
        draft?.placed.any((card) => _lifted.contains(russianCardKey(card))) ??
        false;
    return Container(
      width: double.infinity,
      color: ShanPalette.nightMid,
      padding: const EdgeInsets.fromLTRB(10, 4, 10, 4),
      child: SafeArea(
        top: false,
        child: SingleChildScrollView(
          scrollDirection: Axis.horizontal,
          child: Row(
            children: [
              SizedBox(
                width: 190,
                child: Text(
                  game == null
                      ? (canStart
                            ? 'ပွဲစနိုင်ပါပြီ'
                            : 'ကစားသမား စောင့်ဆိုင်းနေသည်')
                      : !arranging
                      ? _myResult()
                      : submitted
                      ? 'တင်ပြီးပါပြီ — အခြားသူများ စောင့်ဆိုင်းနေသည် (ပြောင်းလိုပါက ပြန်တင်နိုင်သည်)'
                      : 'ဖဲရွေးပြီး အပေါ်/အလယ်/အောက် ကို နှိပ်ပါ',
                  style: const TextStyle(color: Colors.white70, fontSize: 11),
                ),
              ),
              const SizedBox(width: 6),
              if (canStart &&
                  room['kind'] != 'public' &&
                  room['owner_id'] == context.read<Session>().user?['id'])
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
                            '/russian/rooms/${widget.roomId}/start',
                            {},
                          ),
                        ),
                ),
              if (game?['status'] == 'showdown' && !_showResult)
                ShanActionButton(
                  label: _result == null ? 'စာရင်းယူနေသည်…' : 'စာရင်းရှင်း',
                  onPressed: _result == null
                      ? null
                      : () => setState(() => _showResult = true),
                ),
              if (arranging && !_arrangeOpen)
                ShanActionButton(
                  label: _dealing
                      ? 'ဖဲဝေနေသည်…'
                      : (submitted ? 'ဖဲပြန်စီမည်' : 'ဖဲ ၃ ဆင့် စီမည်'),
                  onPressed: busy || _dealing ? null : _openArrange,
                ),
              if (arranging && _arrangeOpen) ...[
                ShanActionButton(
                  label: 'ဖဲစီပေး',
                  primary: false,
                  onPressed: _dealing ? null : _suggest,
                ),
                if (selectedRail == 3 || selectedRail == 5)
                  ShanActionButton(
                    label: '$selectedRail ချပ်တင်',
                    primary: false,
                    onPressed: busy || _dealing ? null : _placeSelected,
                  ),
                if (selectedPlaced)
                  ShanActionButton(
                    label: 'ရွေးထားသည် ရှင်း',
                    primary: false,
                    onPressed: busy || _dealing ? null : _clearSelection,
                  ),
                ShanActionButton(
                  label: 'ပြန်စီ',
                  primary: false,
                  onPressed:
                      busy ||
                          _dealing ||
                          draft == null ||
                          (draft.placedCount == 0 && _suggested == null)
                      ? null
                      : () {
                          setState(() {
                            draft.clear();
                            _lifted.clear();
                            _suggested = null;
                            _railOrder = [...draft.hand];
                          });
                          _sendDraft();
                        },
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }

  // What the game that has just been turned over did to this player, in one line under the felt.
  String _myResult() {
    final me = context.read<Session>().user?['id'];
    final seat = ((_game?['seats'] as List?) ?? const [])
        .cast<Map>()
        .where((row) => row['user_id'] == me)
        .firstOrNull;
    final delta = seat?['delta'] as num?;
    if (delta == null) return 'ဖဲဖွင့်ပြီ — နောက်ပွဲ စောင့်ပါ';
    final fee = (seat?['fee'] as num?)?.toInt() ?? 0;
    if (delta == 0) return 'ဖဲဖွင့်ပြီ — အရှုံးအနိုင် မရှိပါ';
    return delta > 0
        ? 'နိုင်သည် +${shanPointLabel(delta)} point${fee > 0 ? ' (အကောက် ${shanPointLabel(fee)})' : ''}'
        : 'ရှုံးသည် −${shanPointLabel(delta.abs())} point';
  }

  Widget _drawer(Map room, Object? me) => Drawer(
    width: 330,
    child: SafeArea(
      child: ListView(
        children: [
          ListTile(
            title: Text(
              '${room['name'] ?? 'ရာရှင် #${widget.roomId}'}',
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
          Padding(
            padding: const EdgeInsets.all(16),
            child: RussianRules(
              suitTiebreak: _game == null
                  ? null
                  : (_game?['rules'] as Map?)?['suit_tiebreak'] == true,
              wheel: (_game?['rules'] as Map?)?['wheel'] as String?,
            ),
          ),
          const ListTile(
            dense: true,
            title: Text('ပတ်လည်ရှင်း'),
            subtitle: Text('ကစားသမား အားလုံး အချင်းချင်း နှိုင်းယှဉ်မည်'),
          ),
          ListTile(
            dense: true,
            title: const Text('ဖဲစီချိန် ၁ မိနစ်'),
            subtitle: const Text(
              'ချိန်ပြည့်ပါက မတင်ရသေးသူကို ကွန်ပျူတာက စီပေးမည် — ဖဲပျက် မဖြစ်ပါ',
            ),
          ),
          const Divider(height: 1),
          SwitchListTile(
            value: _warnFoul,
            onChanged: (value) => setState(() => _warnFoul = value),
            title: const Text('ဖဲပျက် သတိပေးချက်'),
            subtitle: const Text('ဖဲစီနေစဉ် ဖဲပျက်မည်ကို အရောင်ဖြင့် ပြမည်'),
          ),
          const Divider(height: 1),
          const ListTile(
            dense: true,
            title: Text(
              'ထိုင်ထားသူများ',
              style: TextStyle(fontWeight: FontWeight.bold),
            ),
          ),
          for (final member in _members.cast<Map>())
            ListTile(
              dense: true,
              leading: const Icon(Icons.person_outline),
              title: Text(shanPlayerName(_members, member['id'], userId: me)),
              subtitle: Text(
                '${shanPointLabel((member['points'] as num?) ?? 0)} point',
              ),
              trailing: member['id'] == room['owner_id']
                  ? const Text('ဖွင့်ထားသူ')
                  : null,
            ),
          const Divider(height: 1),
          // What the table is played for, which is the room's own figure and not the house's: at a
          // table a player opened, everybody settles by whatever that player set (docs/russian-plan.md).
          const ListTile(
            dense: true,
            title: Text(
              'ငွေရှင်းစံနှုန်း',
              style: TextStyle(fontWeight: FontWeight.bold),
            ),
          ),
          for (final tier in const [
            ('top_rate', 'အပေါ် ၃ ချပ်'),
            ('middle_rate', 'အလယ် ၅ ချပ်'),
            ('bottom_rate', 'အောက် ၅ ချပ်'),
          ])
            ListTile(
              dense: true,
              title: Text(
                '${tier.$2} — ${shanPointLabel((room[tier.$1] as num?) ?? 0)} point',
              ),
              subtitle: const Text('ဤတန်း နိုင်သူ ရမည့် ပွိုင့်'),
            ),
          ListTile(
            dense: true,
            title: Text(
              'အဆ — ထိပ်သုံး ${room['top_trips_times']} ဆ'
              ' · လေးချပ် ${room['quads_times']} ဆ'
              ' · စထရိတ်ဖလပ် ${room['straight_flush_times']} ဆ',
            ),
            subtitle: const Text(
              'နိုင်သူ၏ ဖဲ ဤပုံစံ ဖြစ်ပါက အဆ တိုးပြီး ရမည် — ရှုံးသူ၏ ဖဲ ကောင်းနေလည်း မတိုးပါ',
            ),
          ),
          if (room['owner_id'] == me &&
              room['kind'] != 'public' &&
              _game == null)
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
          ListTile(
            dense: true,
            title: Text(
              'စားပွဲဝင်ရန် ${shanPointLabel((room['hold'] as num?) ?? 0)} point',
            ),
            subtitle: const Text(
              'အဆိုးဆုံး ရှုံးနိုင်ခြေကို ဖဲဝေချိန် အရင် ထိန်းထားမည် — ကျန်ကို ပွဲပြီးချိန် ပြန်ပေးမည်',
            ),
          ),
          if ((_game?['my_reserved'] as num?) != null &&
              (_game!['my_reserved'] as num) > 0)
            ListTile(
              dense: true,
              leading: const Icon(Icons.lock_outline),
              title: Text(
                'ယခုပွဲအတွက် ထိန်းထားငွေ ${shanPointLabel(_game!['my_reserved'] as num)} point',
              ),
              subtitle: const Text(
                'ပွဲပြီးသည်နှင့် ရှင်းပြီး ကျန်ကို ပြန်ရမည်',
              ),
            ),
          const Divider(height: 1),
          const ListTile(
            dense: true,
            leading: Icon(Icons.info_outline),
            title: Text('ဖဲပျက်ပါက တန်း ၃ တန်း အကုန် ရှုံးမည်'),
            subtitle: Text(
              'ဖဲမပျက်သူ တိုင်းကို ပေးရမည်။ ၂ ဦးစလုံး ဖဲပျက်ပါက အချင်းချင်း မရှင်းပါ',
            ),
          ),
          ListTile(
            leading: const Icon(Icons.logout),
            title: const Text('စားပွဲမှ ထွက်မည်'),
            onTap: () {
              Navigator.of(context).pop();
              _leave();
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
                      final messenger = GameMessages.of(context);
                      setState(() => busy = true);
                      try {
                        await Api.instance.post(
                          '/russian/rooms/${widget.roomId}/close',
                          {},
                        );
                        if (mounted) navigator.maybePop();
                      } catch (e) {
                        messenger.showSnackBar(SnackBar(content: Text('$e')));
                      } finally {
                        if (mounted) setState(() => busy = false);
                      }
                    },
            ),
        ],
      ),
    ),
  );
}
