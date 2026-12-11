import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';
import '../services/api.dart';
import '../services/session.dart';
import '../services/sound_service.dart';
import '../widgets/game_message.dart';
import 'myanmar_rummy_table.dart';
import 'myanmar_rummy_declare_dialog.dart';
import 'shan_seats.dart' show shanPlayerName;

class MyanmarRummyTableScreen extends StatefulWidget {
  const MyanmarRummyTableScreen({super.key, required this.roomId});
  final int roomId;
  @override
  State<MyanmarRummyTableScreen> createState() => _MyanmarRummyTableScreenState();
}

class _MyanmarRummyTableScreenState extends State<MyanmarRummyTableScreen> with WidgetsBindingObserver {
  Map? table;
  String? error, selected;
  bool busy = false, loading = false;
  Timer? timer;
  final List<String> order = [];
  final Set<String> groupStarts = {};
  int? seenRound;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    SystemChrome.setPreferredOrientations([DeviceOrientation.landscapeLeft, DeviceOrientation.landscapeRight]);
    _load();
    timer = Timer.periodic(const Duration(seconds: 2), (_) { _heartbeat(); _load(quiet: true); });
  }

  @override
  void dispose() { WidgetsBinding.instance.removeObserver(this); timer?.cancel(); SystemChrome.setPreferredOrientations([]); super.dispose(); }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _load();
  }

  Future<void> _heartbeat() async {
    if (WidgetsBinding.instance.lifecycleState != AppLifecycleState.resumed) return;
    try { await Api.instance.post('/myanmar-rummy/rooms/${widget.roomId}/presence'); }
    catch (_) { /* The next tick retries; the server remains authoritative. */ }
  }

  Future<void> _load({bool quiet = false}) async {
    if (busy || loading || WidgetsBinding.instance.lifecycleState != AppLifecycleState.resumed ||
        (quiet && ModalRoute.of(context)?.isCurrent != true)) { return; }
    loading = true;
    try {
      final data = await Api.instance.get('/myanmar-rummy/rooms/${widget.roomId}/table') as Map;
      if (!mounted) return;
      final game = data['game'] as Map?;
      final current = table?['game'] as Map?;
      if (game?['id'] == current?['id'] && game?['revision'] is num && current?['revision'] is num &&
          (game!['revision'] as num) < (current!['revision'] as num)) { return; }
      final round = (game?['id'] as num?)?.toInt();
      if (table != null && game != null) {
        if (current == null || game['id'] != current['id']) {
          unawaited(SoundService.instance.dealCards());
        } else if (game['revision'] != current['revision']) {
          if ((game['stockCount'] as num? ?? 0) < (current['stockCount'] as num? ?? 0) ||
              (current['hasPlayerDiscard'] == true && game['hasPlayerDiscard'] != true)) {
            unawaited(SoundService.instance.flipCard());
          }
          if (game['hasPlayerDiscard'] == true &&
              ((game['discardTop'] as Map?)?['id'] != (current['discardTop'] as Map?)?['id'] ||
               game['lastDiscardBy'] != current['lastDiscardBy'])) {
            unawaited(SoundService.instance.cardDrop());
          }
        }
      }
      final ids = (game?['myHand'] as List? ?? const []).whereType<Map>().map((card) => '${card['id']}').toList();
      if (seenRound != round) { order.clear(); groupStarts.clear(); selected = null; seenRound = round; }
      if (order.length != ids.length || !order.toSet().containsAll(ids)) { groupStarts.clear(); }
      order.removeWhere((id) => !ids.contains(id));
      order.addAll(ids.where((id) => !order.contains(id)));
      if (selected != null && !ids.contains(selected)) selected = null;
      setState(() { table = data; error = null; });
    } catch (e) { if (mounted && !quiet) setState(() => error = '$e'); }
    finally { loading = false; }
  }

  Future<void> _request(String path, [Object? body]) async {
    if (busy) return;
    setState(() => busy = true);
    try { await Api.instance.post(path, body); }
    catch (e) { if (mounted) GameMessages.of(context).showSnackBar(SnackBar(content: Text('$e'))); }
    finally { if (mounted) { setState(() => busy = false); await _load(); } }
  }

  Future<void> _action(Map action) async {
    final rawGame = table?['game'] as Map?;
    final game = rawGame?['phase'] == 'settled' ? null : rawGame;
    if (game == null) return;
    if (action['type'] == 'draw') {
      if (busy) return;
      setState(() => busy = true);
      try {
        final result = await Api.instance.post('/myanmar-rummy/rounds/${game['id']}/actions',
          {'revision': game['revision'], 'action': action}) as Map;
        if (!mounted) return;
        final view = result['view'] as Map?;
        if (view != null && view['phase'] == 'turn_discard' && table?['game']?['id'] == game['id']) {
          unawaited(SoundService.instance.flipCard());
          final ids = (view['myHand'] as List? ?? const []).whereType<Map>().map((card) => '${card['id']}').toList();
          setState(() {
            table = {...?table, 'game': {'id': game['id'], ...view}};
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
        if (mounted) GameMessages.of(context).showSnackBar(SnackBar(content: Text('$e')));
      } finally {
        if (mounted && busy) { setState(() => busy = false); await _load(); }
      }
      return;
    }
    await _request('/myanmar-rummy/rounds/${game['id']}/actions', {'revision': game['revision'], 'action': action});
  }

  Future<void> _suggest() async {
    final game = table?['game'] as Map?;
    if (game == null || busy) return;
    setState(() => busy = true);
    try {
      final result = await Api.instance.post('/myanmar-rummy/rounds/${game['id']}/suggest') as Map;
      if (!mounted) return;
      if (result['status'] != 'found') {
        GameMessages.of(context).showSnackBar(SnackBar(content: Text(result['status'] == 'search_limit' ? 'ရှာဖွေချိန် မလုံလောက်ပါ' : 'ပိတ်နိုင်သော ဖဲစီပုံ မတွေ့ပါ')));
        return;
      }
      final cards = {for (final card in (game['myHand'] as List? ?? const []).whereType<Map>()) '${card['id']}': card};
      String cardLabel(Object? id) {
        final card = cards['$id'];
        if (card == null) return '?';
        if (card['joker'] == true) return card['color'] == 'red' ? 'Joker 🔴' : 'Joker ⚫';
        final suit = switch (card['suit']) { 'spades' => '♠', 'hearts' => '♥', 'diamonds' => '♦', 'clubs' => '♣', _ => '' };
        return '${card['rank']}$suit';
      }
      final groups = (result['groups'] as List? ?? const []).whereType<List>().toList();
      final confirm = await showDialog<bool>(context: context, builder: (context) => AlertDialog(
        title: const Text('ဖဲစီပုံ တွေ့ပါပြီ'),
        content: SingleChildScrollView(child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          for (var i = 0; i < groups.length; i++) Text('အုပ်စု ${i + 1} • ${groups[i].map(cardLabel).join('  ')}'),
          const SizedBox(height: 8), Text('ပစ်ဖဲ • ${cardLabel(result['discardId'])}'),
          const SizedBox(height: 8), const Text('Server စစ်ဆေးထားသော ဖဲစီပုံဖြင့် ပိတ်မလား။'),
        ])),
        actions: [TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('မပိတ်သေးပါ')),
          FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('ပိတ်မည်'))],
      ));
      if (confirm == true && mounted) {
        setState(() => busy = false);
        await _action({'type': 'declare', 'discardId': result['discardId'], 'groups': result['groups']});
      }
    } catch (e) { if (mounted) GameMessages.of(context).showSnackBar(SnackBar(content: Text('$e'))); }
    finally { if (mounted) setState(() => busy = false); }
  }

  Future<void> _autoArrange({bool automatic = false}) async {
    final game = table?['game'] as Map?;
    if (game == null || busy) return;
    final id = game['id'], revision = game['revision'];
    final handIds = (game['myHand'] as List? ?? const []).whereType<Map>().map((c) => '${c['id']}').toSet();
    setState(() => busy = true);
    try {
      final result = await Api.instance.post('/myanmar-rummy/rounds/$id/auto-arrange') as Map;
      if (!mounted) return;
      final current = table?['game'] as Map?;
      if (current?['id'] != id || current?['revision'] != revision || result['revision'] != revision) {
        GameMessages.of(context).showSnackBar(const SnackBar(content: Text('ဖဲအခြေအနေ ပြောင်းသွားပါပြီ။ ထပ်စီပါ။')));
        return;
      }
      final groups = (result['groups'] as List? ?? const []).whereType<Map>()
        .map((g) => (g['ids'] as List? ?? const []).map((v) => '$v').toList()).where((g) => g.isNotEmpty).toList();
      final unmatched = (result['unmatched'] as List? ?? const []).map((v) => '$v').toList();
      final arranged = [...groups.expand((g) => g), ...unmatched];
      if (arranged.length != handIds.length || arranged.toSet().length != handIds.length || !arranged.toSet().containsAll(handIds)) {
        throw StateError('Invalid hand arrangement');
      }
      setState(() {
        order..clear()..addAll(arranged);
        groupStarts.clear();
        for (final group in groups.skip(1)) { groupStarts.add(group.first); }
        if (groups.isNotEmpty && unmatched.isNotEmpty) groupStarts.add(unmatched.first);
      });
      if (groups.isEmpty && !automatic) GameMessages.of(context).showSnackBar(const SnackBar(content: Text('ဖဲအုပ်စု မတွေ့သေးပါ')));
    } catch (e) { if (mounted) GameMessages.of(context).showSnackBar(SnackBar(content: Text('$e'))); }
    finally { if (mounted) { setState(() => busy = false); await _load(); } }
  }

  Future<void> _manualDeclare(List<Map> cards) async {
    final game = table?['game'] as Map?;
    if (game == null || cards.length != 14 || busy) return;
    final roundId = game['id'], revision = game['revision'];
    final result = await showDialog<Map>(context: context, builder: (_) => MyanmarRummyDeclareDialog(cards: cards));
    if (!mounted || result == null) return;
    final current = table?['game'] as Map?;
    if (current?['id'] != roundId || current?['revision'] != revision) {
      GameMessages.of(context).showSnackBar(const SnackBar(content: Text('ပွဲအခြေအနေ ပြောင်းသွားပါပြီ။ ပြန်စစ်ပါ။')));
      return;
    }
    await _request('/myanmar-rummy/rounds/$roundId/actions', {'revision': revision,
      'action': {'type': 'declare', 'discardId': result['discardId'], 'groups': result['groups']}});
  }

  void _sortHand(List<Map> cards, {required bool bySuit}) {
    const suits = ['diamonds', 'clubs', 'hearts', 'spades'];
    const ranks = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
    int suit(Map card) => card['joker'] == true ? suits.length : suits.indexOf('${card['suit']}');
    int rank(Map card) => card['joker'] == true ? ranks.length : ranks.indexOf('${card['rank']}');
    final sorted = [...cards]..sort((a, b) {
      final primary = bySuit ? suit(a).compareTo(suit(b)) : rank(a).compareTo(rank(b));
      final secondary = bySuit ? rank(a).compareTo(rank(b)) : suit(a).compareTo(suit(b));
      return primary != 0 ? primary : secondary != 0 ? secondary : '${a['id']}'.compareTo('${b['id']}');
    });
    setState(() { groupStarts.clear(); order..clear()..addAll(sorted.map((card) => '${card['id']}')); });
  }

  void _selectCard(String id) {
    if (selected == null || selected == id) {
      setState(() => selected = selected == id ? null : id);
      return;
    }
    final from = order.indexOf(selected!);
    final to = order.indexOf(id);
    if (from < 0 || to < 0) { setState(() => selected = id); return; }
    setState(() {
      final card = order[from]; order[from] = order[to]; order[to] = card;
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

  Future<bool> _leave() async {
    final yes = await showDialog<bool>(context: context, builder: (context) => AlertDialog(
      title: const Text('စားပွဲမှ ထွက်မလား။'),
      content: const Text('ပွဲကစားနေစဉ် ထွက်လျှင် ၃ မိနစ်အတွင်း ပြန်ဝင်နိုင်သည်။ ပြန်မဝင်လျှင် ပွဲဆုံးပြီး အခြားကစားသူများကို လျော်ရမည်။'), actions: [
        TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('မထွက်သေးပါ')),
        FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('ထွက်မည်')),
      ]));
    if (yes != true) return false;
    try { await Api.instance.post('/myanmar-rummy/rooms/${widget.roomId}/leave'); return true; }
    catch (e) { if (mounted) GameMessages.of(context).showSnackBar(SnackBar(content: Text('$e'))); return false; }
  }

  void _showResult() {
    final result = table?['lastResult'] as Map?;
    if (result == null) return;
    final members = table?['members'] as List? ?? const [];
    final balances = (result['balances'] as List? ?? const []).whereType<Map>();
    final units = (result['loneUnits'] as List? ?? const []).whereType<Map>();
    final fee = (result['feePerPlayer'] as num?)?.toInt() ?? 0;
    showDialog<void>(context: context, builder: (context) => AlertDialog(
      title: Text(result['kind'] == 'wrong_show' ? 'မှားပိတ် • စာရင်းရှင်း' : result['kind'] == 'abandonment' ? 'ကစားသူထွက်သွားသည် • စာရင်းရှင်း' : result['kind'] == 'no_winner' ? 'WIN WIN • စာရင်းရှင်း' : 'ပွဲပြီး စာရင်းရှင်း'),
      content: SingleChildScrollView(child: Column(mainAxisSize: MainAxisSize.min, children: [
        Text(result['kind'] == 'no_winner' ? 'ဖဲအုပ်ကုန်သဖြင့် အကောက် ၅% သာ ကောက်ပါသည်။ လုံးဖဲ မရှင်းပါ။' : 'ပွဲကြေးနှင့် လုံးဖဲ ရှင်းပြီးနောက်၊ အကောက်ပါနုတ်ထားသော ရလဒ်'),
        for (final row in balances) Builder(builder: (context) {
          final id = row['userId'];
          final count = units.where((item) => item['userId'] == id).map((item) => item['units']).firstOrNull;
          final net = ((row['delta'] as num?)?.toInt() ?? 0) - fee;
          return ListTile(dense: true, title: Text(shanPlayerName(members, id)),
            subtitle: Text(result['kind'] == 'no_winner' ? 'အကောက် $fee' : 'လုံးဖဲ ${count ?? 0} လုံး • အကောက် $fee'),
            trailing: Text('${net > 0 ? '+' : ''}$net point'));
        }),
      ])),
      actions: [TextButton(onPressed: () => Navigator.pop(context), child: const Text('ပိတ်မည်'))],
    ));
  }

  @override
  Widget build(BuildContext context) {
    final rawGame = table?['game'] as Map?;
    final game = rawGame?['phase'] == 'settled' ? null : rawGame;
    final room = table?['room'] as Map?;
    final settings = room?['settings'] as Map?;
    final myId = context.watch<Session>().user?['id'];
    final myTurn = game?['turnUserId'] == myId;
    final hand = (game?['myHand'] as List? ?? const []).whereType<Map>().toList()
      ..sort((a, b) => order.indexOf('${a['id']}').compareTo(order.indexOf('${b['id']}')));
    final deadline = (game?['deadlineMs'] as num?)?.toInt();
    final serverNow = (game?['serverNowMs'] as num?)?.toInt();
    final seconds = deadline == null || serverNow == null ? null : ((deadline - serverNow) / 1000).ceil().clamp(0, 300);
    return PopScope(canPop: false, onPopInvokedWithResult: (didPop, _) async {
      if (!didPop && await _leave() && context.mounted) Navigator.pop(context);
    }, child: Scaffold(body: Stack(children: [
      if (table == null) Center(child: error == null ? const CircularProgressIndicator() : Text(error!))
      else MyanmarRummyTable(game: {...?game, 'myHand': hand}, members: table?['members'] as List? ?? const [],
        userId: myId ?? 0, selectedId: selected, seconds: seconds, groupStarts: groupStarts,
        gameFee: (settings?['gameFee'] as num?)?.toInt(), loneRate: (settings?['loneRate'] as num?)?.toInt(),
        onSelect: _selectCard,
        onDraw: (source) { if (!busy) _action({'type': 'draw', 'source': source}); },
        onReorder: _moveCard),
      Positioned(top: 4, left: 4, child: SafeArea(child: IconButton(color: Colors.white, icon: const Icon(Icons.arrow_back),
        onPressed: () async { if (await _leave() && context.mounted) Navigator.pop(context); }))),
      Positioned(top: 5, right: 8, child: SafeArea(child: Wrap(spacing: 5, children: [
        if (hand.isNotEmpty) FilledButton(onPressed: busy ? null : () => _autoArrange(), child: const Text('Auto ဖဲစီမည်')),
        if (hand.isNotEmpty) PopupMenuButton<String>(tooltip: 'ဖဲစီရန်', iconColor: Colors.white, onSelected: (value) => _sortHand(hand, bySuit: value == 'suit'),
          itemBuilder: (_) => const [PopupMenuItem(value: 'suit', child: Text('အပွင့်အလိုက်စီမည်')),
            PopupMenuItem(value: 'rank', child: Text('နံပါတ်အလိုက်စီမည်'))]),
        if (table?['lastResult'] != null) FilledButton(onPressed: _showResult, child: const Text('စာရင်းရှင်း')),
        if (game == null || game['phase'] == 'settled') FilledButton(onPressed: busy ? null : () => _request('/myanmar-rummy/rooms/${widget.roomId}/start'), child: const Text('ပွဲစမည်')),
        if (myTurn && game?['phase'] == 'turn_draw') ...[
          FilledButton(onPressed: busy ? null : () => _action({'type': 'draw', 'source': 'stock'}), child: const Text('ဖဲဆွဲ')),
          if (game?['canTakeDiscard'] == true) FilledButton(onPressed: busy ? null : () => _action({'type': 'draw', 'source': 'discard'}),
            child: Text(game?['revision'] == 0 ? 'အထက်ဖဲယူမည်' : 'စားမည်')),
        ],
        if (myTurn && game?['phase'] == 'turn_discard') ...[
          FilledButton(onPressed: busy || selected == null ? null : () => _action({'type': 'discard', 'cardId': selected}), child: const Text('ပစ်မည်')),
          FilledButton(onPressed: busy ? null : () => _manualDeclare(hand), child: const Text('ကိုယ်တိုင်ပိတ်မည်')),
          FilledButton(onPressed: busy ? null : _suggest, child: const Text('ဖဲစစ်ပြီး ပိတ်မည်')),
        ],
      ]))),
    ])));
  }
}
