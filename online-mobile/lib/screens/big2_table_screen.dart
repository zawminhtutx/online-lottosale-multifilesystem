import 'dart:async';

import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../services/api.dart';
import '../services/session.dart';

// ဘစ်ဂျူး (Big 2) at the table. There is no banker here: two to four players put the worst the game
// can cost into the table, play their cards out, and whoever empties their hand first collects from
// the rest (docs/big2-rules.md).
//
// Everything the screen knows comes from GET /big2/rooms/:id/table, which shows this player their
// own thirteen cards and nothing but the count of everybody else's.

const _suitSymbol = {'spades': '♠', 'hearts': '♥', 'diamonds': '♦', 'clubs': '♣'};
// Lowest first, as the game ranks them: ၃ … A ၂, and ဒေါင့် ညှင်း ဟက် စပိတ် inside a rank.
const _rankOrder = ['3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A', '2'];
const _suitOrder = ['diamonds', 'clubs', 'hearts', 'spades'];
int cardValue(Map card) => _rankOrder.indexOf('${card['rank']}') * 4 + _suitOrder.indexOf('${card['suit']}');

String playerName(List members, Object? userId, {Object? me}) {
  if (userId == null) return '—';
  if (userId == me) return 'သင်';
  final found = members.cast<Map>().where((member) => member['id'] == userId).firstOrNull;
  if (found == null) return 'ကစားသမား';
  return '${found['name_mm'] ?? found['name'] ?? found['username']}';
}

class Big2TableScreen extends StatefulWidget {
  const Big2TableScreen({super.key, required this.roomId});
  final int roomId;

  @override
  State<Big2TableScreen> createState() => _Big2TableScreenState();
}

class _Big2TableScreenState extends State<Big2TableScreen> {
  Map? table;
  String? error;
  bool busy = false;
  // The cards the player has picked up out of their hand, by value so the set survives a reload.
  final Set<int> picked = {};
  Timer? _poll;
  Timer? _tick;

  @override
  void initState() {
    super.initState();
    _load();
    // A play can come from any seat, so the table is read every second and a half.
    _poll = Timer.periodic(const Duration(milliseconds: 1500), (_) => _load(quiet: true));
    _tick = Timer.periodic(const Duration(seconds: 1), (_) { if (mounted) setState(() {}); });
  }

  @override
  void dispose() {
    _poll?.cancel();
    _tick?.cancel();
    super.dispose();
  }

  Future<void> _load({bool quiet = false}) async {
    if (busy || (quiet && ModalRoute.of(context)?.isCurrent != true)) return;
    try {
      final data = await Api.instance.get('/big2/rooms/${widget.roomId}/table') as Map;
      if (!mounted) return;
      setState(() {
        table = data;
        error = null;
        // A card that is no longer in hand cannot stay picked up.
        final mine = ((data['game'] as Map?)?['my_cards'] as List? ?? const []).map((card) => cardValue(card as Map)).toSet();
        picked.removeWhere((value) => !mine.contains(value));
      });
    } catch (e) {
      if (!mounted) return;
      // The table is gone — shut, or the player is no longer at it: leave rather than sit on it.
      if (e is ApiException && e.status == 404) {
        if (ModalRoute.of(context)?.isCurrent == true) {
          ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('စားပွဲ ပိတ်လိုက်ပါပြီ')));
          Navigator.of(context).pop();
        }
        return;
      }
      setState(() => error = '$e');
    }
  }

  Future<void> _act(Future<dynamic> Function() action, {String? done}) async {
    if (busy) return;
    setState(() => busy = true);
    try {
      await action();
      if (!mounted) return;
      picked.clear();
      await context.read<Session>().refresh();
      if (done != null && mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(done)));
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
    } finally {
      if (mounted) setState(() => busy = false);
      await _load();
    }
  }

  List<Map> get _pickedCards {
    final mine = ((table?['game'] as Map?)?['my_cards'] as List? ?? const []).cast<Map>();
    return mine.where((card) => picked.contains(cardValue(card))).toList();
  }

  @override
  Widget build(BuildContext context) {
    final room = table?['room'] as Map?;
    final game = table?['game'] as Map?;
    final members = (table?['members'] as List? ?? const []);
    final me = context.watch<Session>().user?['id'];
    final mine = (game?['my_cards'] as List? ?? const []).cast<Map>();
    final onTable = (game?['table'] as Map?);
    final iAmOwner = room != null && room['owner_id'] == me;
    final myTurn = game?['my_turn'] == true;
    final left = _turnSecondsLeft(game);

    return Scaffold(
      appBar: AppBar(
        title: Text('${room?['name'] ?? 'ဘစ်ဂျူး #${widget.roomId}'}'),
        actions: [IconButton(onPressed: busy ? null : () => _load(), icon: const Icon(Icons.refresh))],
      ),
      body: table == null
          ? Center(child: error == null ? const CircularProgressIndicator() : Text('ရယူ၍မရပါ: $error'))
          : ListView(padding: const EdgeInsets.all(12), children: [
              if (error != null) Padding(padding: const EdgeInsets.only(bottom: 8), child: Text(error!, style: const TextStyle(color: Colors.red))),
              _stakes(room!),
              const SizedBox(height: 8),
              _seats(members, game, me),
              const Divider(height: 24),
              if (game == null) ..._between(room, members, me, iAmOwner) else ..._playing(game, members, me, onTable, myTurn, left),
              const Divider(height: 24),
              Text('ကိုယ်ပိုင် ပွိုင့်: ${context.watch<Session>().money((table?['my_points'] as num?)?.toInt() ?? 0)}'),
              if (mine.isNotEmpty) ...[
                const SizedBox(height: 8),
                Text('သင့်ဖဲ ${mine.length} ချပ် — ချမည့်ဖဲကို ရွေးပါ', style: Theme.of(context).textTheme.labelLarge),
                const SizedBox(height: 6),
                _hand(mine),
              ],
            ]),
      bottomNavigationBar: game == null || mine.isEmpty ? null : SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(12, 6, 12, 10),
          child: Row(children: [
            Expanded(child: OutlinedButton(
              onPressed: busy || !myTurn || onTable == null ? null : () => _act(
                () => Api.instance.post('/big2/games/${game['id']}/pass', {}), done: 'ဖြတ်လိုက်ပါပြီ'),
              child: const Text('ဖြတ်မည် (pass)'),
            )),
            const SizedBox(width: 8),
            Expanded(child: FilledButton(
              onPressed: busy || !myTurn || _pickedCards.isEmpty ? null : () => _act(
                () => Api.instance.post('/big2/games/${game['id']}/play', {'cards': _pickedCards})),
              child: Text(_pickedCards.isEmpty ? 'ဖဲရွေးပါ' : 'ချမည် (${_pickedCards.length})'),
            )),
          ]),
        ),
      ),
    );
  }

  int? _turnSecondsLeft(Map? game) {
    final deadline = (game?['turn_deadline_ms'] as num?)?.toInt();
    final serverNow = (game?['server_now_ms'] as num?)?.toInt();
    if (deadline == null || serverNow == null) return null;
    // The phone's own clock may be anywhere; count down from the gap the server reported.
    return ((deadline - serverNow) / 1000).ceil().clamp(0, 999);
  }

  Widget _stakes(Map room) => Card(
    child: ListTile(
      dense: true,
      title: Text('ကဒ်တစ်ချပ် ${room['per_card']} point'
          '${(room['base_stake'] as num?)?.toInt() == 0 ? '' : ' · ပွဲဝင်ကြေး ${room['base_stake']}'}'),
      subtitle: Text(room['settle_all'] == true
          ? 'ပတ်လှည့်ရှင်း — ကစားသမားအားလုံး အချင်းချင်း ရှင်းမည်'
          : 'နိုင်သူသာ ရှင်းယူမည် — ရှုံးသူတိုင်း မိမိဖဲအတွက် ပေးရမည်'),
      trailing: Text('${asInt(room['people_count'])}/${room['seats']}'
          '${asInt(room['bot_count']) > 0 ? ' +${asInt(room['bot_count'])} bot' : ''}'),
    ),
  );

  Widget _seats(List members, Map? game, Object? me) {
    final players = (game?['players'] as List? ?? const []).cast<Map>();
    if (players.isEmpty) {
      return Wrap(spacing: 6, children: [
        for (final member in members.cast<Map>())
          Chip(label: Text('${member['name_mm'] ?? member['name'] ?? member['username']}')),
      ]);
    }
    final turn = game?['turn_user_id'];
    return Column(children: [
      for (final player in players)
        ListTile(
          dense: true,
          leading: CircleAvatar(
            backgroundColor: player['user_id'] == turn ? Theme.of(context).colorScheme.primary : Colors.grey,
            child: Text('${player['cards_left']}', style: const TextStyle(color: Colors.white, fontWeight: FontWeight.bold)),
          ),
          title: Text(playerName(members, player['user_id'], me: me)),
          subtitle: Text(player['passed'] == true ? 'ဖြတ်ထားသည်' : player['user_id'] == turn ? 'အလှည့်ရောက်နေသည်' : 'ဖဲ ${player['cards_left']} ချပ်'),
        ),
    ]);
  }

  List<Widget> _between(Map room, List members, Object? me, bool owner) {
    final enough = (room['member_count'] as num).toInt() >= 2;
    final last = table?['last_result'] as Map?;
    return [
      if (last != null) ...[
        Text('ပြီးခဲ့သော ပွဲ', style: Theme.of(context).textTheme.titleMedium),
        for (final seat in (last['seats'] as List? ?? const []).cast<Map>())
          ListTile(
            dense: true,
            title: Text('${seat['name_mm'] ?? seat['name'] ?? seat['username']}'
                '${asInt(seat['cards_left']) == 0 ? ' — နိုင်' : ''}'),
            subtitle: Text('ကဒ်ကျန် ${seat['cards_left']} · အရှုံးအနိုင် ${seat['delta']}'
                '${asInt(seat['fee']) == 0 ? '' : ' (အကောက် ${seat['fee']})'}'),
          ),
        const SizedBox(height: 8),
      ],
      if (!enough) const Text('ကစားသမား အနည်းဆုံး ၂ ဦး ရောက်မှ ပွဲစနိုင်ပါမည်'),
      // At the house's own table the bots hold the other seats, so anybody sitting at it may start
      // a game — there is nobody to wait for (docs/big2-rules.md).
      if (room['kind'] == 'public')
        FilledButton.icon(
          onPressed: busy || !enough ? null : () => _act(() => Api.instance.post('/big2/rooms/${widget.roomId}/start', {})),
          icon: const Icon(Icons.play_arrow),
          label: const Text('ပွဲစမည်'),
        )
      else if (owner)
        FilledButton.icon(
          onPressed: busy || !enough ? null : () => _act(() => Api.instance.post('/big2/rooms/${widget.roomId}/start', {})),
          icon: const Icon(Icons.play_arrow),
          label: const Text('ပွဲစမည်'),
        )
      else
        const Text('ကစားခန်း ဖွင့်ထားသူ ပွဲစသည်အထိ စောင့်ပါ'),
    ];
  }

  List<Widget> _playing(Map game, List members, Object? me, Map? onTable, bool myTurn, int? left) => [
    Row(children: [
      Expanded(child: Text(
        onTable == null
            ? 'စားပွဲပေါ် ဖဲမရှိ — အလှည့်ရောက်သူ ဘာမဆို ချနိုင်သည်'
            : '${playerName(members, onTable['user_id'], me: me)} ချထားသည်',
        style: const TextStyle(fontWeight: FontWeight.w700),
      )),
      if (left != null) Text(myTurn ? 'သင့်အလှည့် ${left}s' : '${left}s',
          style: TextStyle(color: myTurn && left <= 5 ? Colors.red : null, fontWeight: FontWeight.bold)),
    ]),
    const SizedBox(height: 8),
    if (onTable != null) _cards((onTable['cards'] as List).cast<Map>(), height: 74)
    else const SizedBox(height: 74, child: Center(child: Text('—'))),
  ];

  Widget _hand(List<Map> mine) => Wrap(
    spacing: 4,
    runSpacing: 6,
    children: [
      for (final card in mine)
        GestureDetector(
          onTap: () => setState(() {
            final value = cardValue(card);
            if (!picked.remove(value)) picked.add(value);
          }),
          child: _card(card, height: 86, lifted: picked.contains(cardValue(card))),
        ),
    ],
  );

  Widget _cards(List<Map> cards, {double height = 80}) =>
      Wrap(spacing: 4, children: [for (final card in cards) _card(card, height: height)]);

  Widget _card(Map card, {double height = 80, bool lifted = false}) {
    final suit = _suitSymbol['${card['suit']}'] ?? '';
    final red = suit == '♥' || suit == '♦';
    return AnimatedContainer(
      duration: const Duration(milliseconds: 120),
      transform: Matrix4.translationValues(0, lifted ? -10 : 0, 0),
      width: height * 0.68,
      height: height,
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(6),
        border: Border.all(color: lifted ? Theme.of(context).colorScheme.primary : Colors.black26, width: lifted ? 2.5 : 1),
        boxShadow: const [BoxShadow(color: Colors.black26, blurRadius: 2, offset: Offset(1, 1))],
      ),
      child: Stack(children: [
        Positioned(left: 3, top: 2, child: Text('${card['rank']}\n$suit',
          textAlign: TextAlign.center,
          style: TextStyle(color: red ? const Color(0xffbd313e) : const Color(0xff1c2633),
            fontSize: height * 0.17, height: 0.95, fontWeight: FontWeight.bold))),
        Center(child: Text(suit, style: TextStyle(
          color: red ? const Color(0xffbd313e) : const Color(0xff1c2633), fontSize: height * 0.36))),
      ]),
    );
  }
}
