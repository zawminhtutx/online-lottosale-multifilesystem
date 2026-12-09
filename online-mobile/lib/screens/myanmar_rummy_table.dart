import 'package:flutter/material.dart';
import 'shan_seats.dart' show shanPlayerName, shanSeatPosition, shanPointLabel;

/// Renders the server's private player view. Actions are supplied by the screen;
/// this widget never deals cards, decides a win, or changes a wallet.
class MyanmarRummyTable extends StatelessWidget {
  const MyanmarRummyTable({super.key, required this.game, required this.members,
    required this.userId, required this.selectedId, required this.onSelect,
    required this.onDraw, required this.onReorder, this.seconds, this.gameFee, this.loneRate});

  final Map game;
  final List members;
  final Object userId;
  final String? selectedId;
  final ValueChanged<String> onSelect;
  final ValueChanged<String> onDraw;
  final void Function(String from, String to) onReorder;
  final int? seconds, gameFee, loneRate;

  @override
  Widget build(BuildContext context) {
    final mine = (game['myHand'] as List? ?? const []).whereType<Map>().toList();
    final opponents = (game['players'] as List? ?? const []).where((id) => id != userId).toList();
    final turn = game['turnUserId'];
    final canDraw = game['phase'] == 'turn_draw' && turn == userId;
    final players = game['players'] as List? ?? const [];
    final canTakeFirstOpen = canDraw && game['revision'] == 0 && players.isNotEmpty && players.first == userId;
    final counts = game['handCounts'] as Map? ?? const {};
    final indicators = game['indicators'] as Map?;
    return Container(
      decoration: const BoxDecoration(gradient: RadialGradient(colors: [Color(0xff244d46), Color(0xff101f24)])),
      child: Padding(padding: const EdgeInsets.fromLTRB(12, 46, 12, 8), child: LayoutBuilder(
        builder: (context, constraints) {
          final cardHeight = (constraints.maxHeight * .3).clamp(46.0, 94.0);
          return Stack(children: [
            Positioned.fill(left: constraints.maxWidth * .13, right: constraints.maxWidth * .13,
              child: Container(decoration: BoxDecoration(
                gradient: const RadialGradient(colors: [Color(0xff168160), Color(0xff07563f), Color(0xff06372f)]),
                borderRadius: BorderRadius.all(Radius.elliptical(constraints.maxWidth / 2, constraints.maxHeight / 2)),
                border: Border.all(color: const Color(0xffa8753e), width: 7),
                boxShadow: const [BoxShadow(color: Colors.black54, blurRadius: 14, offset: Offset(0, 5))],
              ), child: Padding(padding: EdgeInsets.only(bottom: cardHeight * .7),
                child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
                  Wrap(alignment: WrapAlignment.center, spacing: 6, children: [
                    const _Chip('ပိုကာ • ၁၃ ချပ်ပိတ်'),
                    if (gameFee != null) _Chip('ဂိမ်းကြေး ${shanPointLabel(gameFee!)}'),
                    if (loneRate != null) _Chip('လုံးဖဲ ${shanPointLabel(loneRate!)}'),
                    if (seconds != null) _Chip('${turn == userId ? 'သင့်အလှည့်' : 'အချိန်'} ${seconds}s'),
                  ]),
                  const SizedBox(height: 8),
                  if (indicators != null) Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                    _Indicator(label: 'အထက်ဖဲ', card: indicators['upper'] as Map?, height: cardHeight * .52),
                    const SizedBox(width: 12),
                    _Indicator(label: 'အောက်ဖဲ', card: indicators['lower'] as Map?, height: cardHeight * .52),
                  ]),
                  Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                    _Pile(label: 'ဖဲအုပ် ${game['stockCount'] ?? 0}', card: null, enabled: canDraw &&
                      (game['stockCount'] as num? ?? 0) > 0,
                      onTap: () => onDraw('stock'), height: cardHeight * .72),
                    const SizedBox(width: 20),
                    _Pile(label: 'ဖွင့်ဖဲ', card: game['discardTop'] as Map?, enabled: canTakeFirstOpen && game['discardTop'] != null,
                      onTap: () => onDraw('discard'), height: cardHeight * .72),
                  ]),
                  const Text('ဖွင့်ဖဲကို ပွဲစသူ ပထမအလှည့်တွင်သာ ယူနိုင်သည်',
                    textAlign: TextAlign.center, style: TextStyle(color: Colors.white70, fontSize: 9)),
                ])),
              )),
            for (var i = 0; i < opponents.length && i < 4; i++)
              Align(alignment: shanSeatPosition(i), child: _Seat(
                name: shanPlayerName(members, opponents[i], userId: userId),
                count: (counts['${opponents[i]}'] as num?)?.toInt(), active: turn == opponents[i])),
            Align(alignment: Alignment.bottomCenter, child: SizedBox(height: cardHeight + 12,
              child: SingleChildScrollView(scrollDirection: Axis.horizontal, child: Row(crossAxisAlignment: CrossAxisAlignment.end,
                children: [for (final card in mine) _DraggableCard(card: card, height: cardHeight,
                  selected: card['id'] == selectedId, onSelect: onSelect, onReorder: onReorder)])))),
          ]);
        },
      )),
    );
  }
}

class _Indicator extends StatelessWidget {
  const _Indicator({required this.label, required this.card, required this.height});
  final String label;
  final Map? card;
  final double height;
  @override
  Widget build(BuildContext context) => Padding(padding: const EdgeInsets.symmetric(horizontal: 3), child: Row(mainAxisSize: MainAxisSize.min, children: [
    Text(label, style: const TextStyle(color: Color(0xffffdc91), fontSize: 10, fontWeight: FontWeight.bold)),
    const SizedBox(width: 4), _Card(card: card, height: height),
  ]));
}

class _Chip extends StatelessWidget {
  const _Chip(this.text);
  final String text;
  @override
  Widget build(BuildContext context) => Container(padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
    decoration: BoxDecoration(color: const Color(0xcc0d2420), borderRadius: BorderRadius.circular(10), border: Border.all(color: const Color(0x66ffdc91))),
    child: Text(text, style: const TextStyle(color: Color(0xffffdc91), fontSize: 11, fontWeight: FontWeight.bold)));
}

class _Seat extends StatelessWidget {
  const _Seat({required this.name, required this.count, required this.active});
  final String name;
  final int? count;
  final bool active;
  @override
  Widget build(BuildContext context) => SizedBox(width: 78, child: Column(mainAxisSize: MainAxisSize.min, children: [
    CircleAvatar(radius: 17, backgroundColor: active ? Colors.lightGreenAccent : const Color(0xffd0a75f),
      child: Text(name.isEmpty ? '?' : name.characters.first, style: const TextStyle(color: Color(0xff142d29)))),
    Text(name, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Colors.white, fontSize: 10)),
    if (count != null) Text('$count ချပ်', style: const TextStyle(color: Colors.white70, fontSize: 10)),
  ]));
}

class _Pile extends StatelessWidget {
  const _Pile({required this.label, required this.card, required this.enabled, required this.onTap, required this.height});
  final String label;
  final Map? card;
  final bool enabled;
  final VoidCallback onTap;
  final double height;
  @override
  Widget build(BuildContext context) => Column(mainAxisSize: MainAxisSize.min, children: [
    InkWell(key: ValueKey('pile-$label'), onTap: enabled ? onTap : null, child: _Card(card: card, height: height)),
    Text(label, style: TextStyle(color: enabled ? const Color(0xffffdc91) : Colors.white70, fontSize: 10)),
  ]);
}

class _DraggableCard extends StatelessWidget {
  const _DraggableCard({required this.card, required this.height, required this.selected, required this.onSelect, required this.onReorder});
  final Map card;
  final double height;
  final bool selected;
  final ValueChanged<String> onSelect;
  final void Function(String, String) onReorder;
  @override
  Widget build(BuildContext context) {
    final id = card['id'] as String;
    final tile = Padding(padding: EdgeInsets.only(right: 3, bottom: selected ? 10 : 0), child: _Card(card: card, height: height));
    return DragTarget<String>(onWillAcceptWithDetails: (details) => details.data != id,
      onAcceptWithDetails: (details) => onReorder(details.data, id), builder: (context, candidates, rejects) =>
        LongPressDraggable<String>(data: id, feedback: Material(color: Colors.transparent, child: tile),
          childWhenDragging: Opacity(opacity: .35, child: tile),
          child: GestureDetector(key: ValueKey('card-$id'), onTap: () => onSelect(id), child: tile)));
  }
}

class _Card extends StatelessWidget {
  const _Card({required this.card, required this.height});
  final Map? card;
  final double height;
  @override
  Widget build(BuildContext context) {
    final joker = card?['joker'] == true;
    final suit = switch (card?['suit']) { 'spades' => '♠', 'hearts' => '♥', 'diamonds' => '♦', 'clubs' => '♣', _ => '' };
    final ink = suit == '♥' || suit == '♦' || (joker && card?['color'] == 'red') ? const Color(0xffbd313e) : const Color(0xff1c2633);
    return Container(width: height * .69, height: height, decoration: BoxDecoration(
      color: card == null ? const Color(0xff313d81) : const Color(0xfffffdf3), borderRadius: BorderRadius.circular(6),
      border: Border.all(color: card == null ? const Color(0xffd9b773) : Colors.white, width: 2),
      boxShadow: const [BoxShadow(color: Colors.black38, blurRadius: 3, offset: Offset(1, 2))]),
      child: card == null ? const Center(child: Icon(Icons.diamond_outlined, color: Color(0xffffdb9c)))
        : Center(child: Text(joker ? 'JOKER' : '${card!['rank']}\n$suit', textAlign: TextAlign.center,
          style: TextStyle(color: ink, fontSize: joker ? height * .12 : height * .23, fontWeight: FontWeight.bold))));
  }
}
