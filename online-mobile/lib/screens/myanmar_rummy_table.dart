import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../widgets/playing_card.dart';
import 'shan_seats.dart' show shanPlayerName, shanSeatPosition, shanPointLabel;

/// Renders the server's private player view. Actions are supplied by the screen;
/// this widget never deals cards, decides a win, or changes a wallet.
class MyanmarRummyTable extends StatelessWidget {
  const MyanmarRummyTable({super.key, required this.game, required this.members,
    required this.userId, required this.selectedId, required this.onSelect,
    required this.onDraw, required this.onReorder, this.seconds, this.gameFee, this.loneRate,
    this.groupStarts = const {}});

  final Map game;
  final List members;
  final Object userId;
  final String? selectedId;
  final ValueChanged<String> onSelect;
  final ValueChanged<String> onDraw;
  final void Function(String from, String to) onReorder;
  final int? seconds, gameFee, loneRate;
  final Set<String> groupStarts;

  @override
  Widget build(BuildContext context) {
    final mine = (game['myHand'] as List? ?? const []).whereType<Map>().toList();
    final opponents = (game['players'] as List? ?? const []).where((id) => id != userId).toList();
    final turn = game['turnUserId'];
    final canDraw = game['phase'] == 'turn_draw' && turn == userId;
    final canTakeDiscard = canDraw && game['canTakeDiscard'] == true;
    final opening = game['revision'] == 0;
    final showDiscard = game['hasPlayerDiscard'] == true;
    final discards = Map<String, dynamic>.from(game['playerDiscards'] as Map? ?? const {});
    if (showDiscard && game['discardTop'] != null && game['lastDiscardBy'] != null) {
      discards['${game['lastDiscardBy']}'] = game['discardTop'];
    }
    final counts = game['handCounts'] as Map? ?? const {};
    final indicators = game['indicators'] as Map?;
    return Container(
      decoration: const BoxDecoration(gradient: RadialGradient(colors: [Color(0xff442533), Color(0xff160f18)])),
      child: Padding(padding: const EdgeInsets.fromLTRB(12, 46, 12, 8), child: LayoutBuilder(
        builder: (context, constraints) {
          final cardHeight = math.min(constraints.maxHeight * .30,
            constraints.maxWidth * .74 / 13 / .69).clamp(48.0, 94.0).toDouble();
          final pileHeight = (constraints.maxHeight * .23).clamp(48.0, 70.0).toDouble();
          return Stack(children: [
            Positioned.fill(left: constraints.maxWidth * .12, right: constraints.maxWidth * .12,
              top: 5, bottom: cardHeight * .62,
              child: Container(decoration: BoxDecoration(
                gradient: const LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight,
                  colors: [Color(0xff416eb8), Color(0xff315999), Color(0xff203e73)]),
                borderRadius: BorderRadius.circular(48),
                border: Border.all(color: const Color(0xff9b684d), width: 7),
                boxShadow: const [BoxShadow(color: Colors.black54, blurRadius: 16, offset: Offset(0, 5))],
              ), child: Padding(padding: const EdgeInsets.fromLTRB(12, 9, 12, 8),
                child: Column(mainAxisAlignment: MainAxisAlignment.center, mainAxisSize: MainAxisSize.min, children: [
                  Wrap(alignment: WrapAlignment.center, spacing: 6, children: [
                    const _Chip('ပိုကာ • ၁၃ ချပ်ပိတ်'),
                    if (gameFee != null) _Chip('ဂိမ်းကြေး ${shanPointLabel(gameFee!)}'),
                    if (loneRate != null) _Chip('လုံးဖဲ ${shanPointLabel(loneRate!)}'),
                    if (seconds != null) _Chip('${turn == userId ? 'သင့်အလှည့်' : 'အချိန်'} ${seconds}s'),
                  ]),
                  const SizedBox(height: 6),
                  if (indicators != null) Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                    _Indicator(label: 'အထက်ဖဲ', card: indicators['upper'] as Map?, height: pileHeight * .48,
                      onTap: opening && canTakeDiscard && game['discardTop'] != null ? () => onDraw('discard') : null),
                    const SizedBox(width: 10),
                    _Indicator(label: 'အောက်ဖဲ', card: indicators['lower'] as Map?, height: pileHeight * .48),
                  ]),
                  const SizedBox(height: 5),
                  if (game['phase'] == null)
                    const Text('ပွဲစရန် စောင့်နေသည်', style: TextStyle(color: Colors.white70))
                  else ...[
                  Container(
                    width: math.min(230.0, constraints.maxWidth * .46).toDouble(),
                    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                    decoration: BoxDecoration(color: const Color(0x33202e52), borderRadius: BorderRadius.circular(14)),
                    child: Row(mainAxisAlignment: MainAxisAlignment.spaceEvenly, children: [
                      _Pile(label: 'ဖဲအုပ် ${game['stockCount'] ?? 0}', card: null, enabled: canDraw &&
                        (game['stockCount'] as num? ?? 0) > 0,
                        onTap: () => onDraw('stock'), height: pileHeight),
                    ]),
                  ),
                  Text(opening ? 'ပွဲစသူသည် အထက်ဖဲကို နှိပ်၍ ယူနိုင်သည်' : 'ကိုယ့်အလှည့်တွင် နောက်ဆုံးပစ်ဖဲကို နှိပ်၍ စားနိုင်သည်',
                    textAlign: TextAlign.center, style: TextStyle(color: Colors.white70, fontSize: 9)),
                  ],
                ])),
              )),
            for (var i = 0; i < opponents.length && i < 4; i++)
              Align(alignment: shanSeatPosition(i), child: _Seat(
                name: shanPlayerName(members, opponents[i], userId: userId),
                count: (counts['${opponents[i]}'] as num?)?.toInt(), active: turn == opponents[i])),
            for (final entry in discards.entries)
              Align(key: ValueKey('discard-owner-${entry.key}'),
                alignment: entry.key == '$userId' ? const Alignment(0, .52)
                  : opponents.any((id) => '$id' == entry.key)
                    ? shanSeatPosition(opponents.indexWhere((id) => '$id' == entry.key), cards: true)
                    : const Alignment(.58, .45),
                child: _Pile(label: 'ပစ်ဖဲ', card: entry.value as Map?,
                  keyId: entry.key == '${game['lastDiscardBy']}' ? 'ပစ်ဖဲ' : 'ပစ်ဖဲ-${entry.key}',
                  enabled: canTakeDiscard && entry.key == '${game['lastDiscardBy']}',
                  onTap: () => onDraw('discard'), height: pileHeight)),
            if (showDiscard && discards.isEmpty && game['discardTop'] != null)
              Align(alignment: const Alignment(.58, .45), child: _Pile(label: 'ပစ်ဖဲ',
                card: game['discardTop'] as Map?, enabled: canTakeDiscard,
                onTap: () => onDraw('discard'), height: pileHeight)),
            Align(alignment: Alignment.bottomCenter, child: SizedBox(width: constraints.maxWidth, height: cardHeight + 12,
              child: SingleChildScrollView(scrollDirection: Axis.horizontal, child: ConstrainedBox(
                constraints: BoxConstraints(minWidth: constraints.maxWidth),
                child: Row(mainAxisAlignment: MainAxisAlignment.center, crossAxisAlignment: CrossAxisAlignment.end,
                  children: [for (final card in mine) Padding(
                    padding: EdgeInsets.only(left: groupStarts.contains(card['id']) ? 12 : 0),
                    child: _DraggableCard(card: card, height: cardHeight,
                      selected: card['id'] == selectedId, onSelect: onSelect, onReorder: onReorder))]))))),
          ]);
        },
      )),
    );
  }
}

class _Indicator extends StatelessWidget {
  const _Indicator({required this.label, required this.card, required this.height, this.onTap});
  final String label;
  final Map? card;
  final double height;
  final VoidCallback? onTap;
  @override
  Widget build(BuildContext context) => Padding(padding: const EdgeInsets.symmetric(horizontal: 3), child: Row(mainAxisSize: MainAxisSize.min, children: [
    Text(label, style: const TextStyle(color: Color(0xffffdc91), fontSize: 10, fontWeight: FontWeight.bold)),
    const SizedBox(width: 4), InkWell(key: ValueKey('indicator-$label'), onTap: onTap, child: _Card(card: card, height: height)),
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
    if (count != null && count! > 0) PlayingCardView(card: null, height: 30),
    CircleAvatar(radius: 17, backgroundColor: active ? Colors.lightGreenAccent : const Color(0xffd0a75f),
      child: Text(name.isEmpty ? '?' : name.characters.first, style: const TextStyle(color: Color(0xff142d29)))),
    Text(name, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Colors.white, fontSize: 10)),
    if (count != null) Text('$count ချပ်', style: const TextStyle(color: Colors.white70, fontSize: 10)),
  ]));
}

class _Pile extends StatelessWidget {
  const _Pile({required this.label, required this.card, required this.enabled, required this.onTap, required this.height, this.keyId});
  final String label;
  final String? keyId;
  final Map? card;
  final bool enabled;
  final VoidCallback onTap;
  final double height;
  @override
  Widget build(BuildContext context) => Column(mainAxisSize: MainAxisSize.min, children: [
    InkWell(key: ValueKey('pile-${keyId ?? label}'), onTap: enabled ? onTap : null, child: _Card(card: card, height: height)),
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
        Draggable<String>(data: id, feedback: Material(color: Colors.transparent, child: tile),
          childWhenDragging: Opacity(opacity: .35, child: tile),
          child: GestureDetector(key: ValueKey('card-$id'), onTap: () => onSelect(id), child: tile)));
  }
}

class _Card extends StatelessWidget {
  const _Card({required this.card, required this.height});
  final Map? card;
  final double height;
  @override
  Widget build(BuildContext context) => PlayingCardView(card: card, height: height);
}
