import 'package:flutter/material.dart';

import '../widgets/playing_card.dart';

/// Full-screen ဘူကြီး arrange: အပေါ် ၂ / အောက် ၃ — drag + select/move (russinplayer.jpg).
class BoogyiArrangePanel extends StatelessWidget {
  const BoogyiArrangePanel({
    super.key,
    required this.top,
    required this.bottom,
    required this.selectedKeys,
    required this.onToggle,
    required this.onMoveToTop,
    required this.onMoveToBottom,
    required this.onDropToTop,
    required this.onDropToBottom,
    required this.onSwap,
    required this.onAuto,
    required this.onDone,
    required this.seconds,
    this.faceDownKey,
    this.onReveal,
    this.poke,
    this.handLabel,
    this.doubled = false,
    this.mult = 1,
    this.validBottom,
    this.busy = false,
  });

  final List<Map> top;
  final List<Map> bottom;
  final Set<String> selectedKeys;
  final ValueChanged<Map> onToggle;
  final VoidCallback onMoveToTop;
  final VoidCallback onMoveToBottom;
  final ValueChanged<Map> onDropToTop;
  final ValueChanged<Map> onDropToBottom;
  final void Function(Map from, Map to) onSwap;
  final VoidCallback onAuto;
  final VoidCallback onDone;
  final int seconds;

  /// The last dealt card stays face down until [onReveal].
  final String? faceDownKey;
  final VoidCallback? onReveal;
  final int? poke;
  final String? handLabel;
  final bool doubled;
  final int mult;
  final bool? validBottom;
  final bool busy;

  static String keyOf(Map card) =>
      '${card['id'] ?? card['rank']}:${card['suit']}';

  @override
  Widget build(BuildContext context) {
    final size = MediaQuery.sizeOf(context);
    // Fit both lanes + header/controls in landscape: keep cards modest like Russian.
    final cardH = (size.height * .22).clamp(52.0, 78.0);
    final hasSelection = selectedKeys.isNotEmpty;

    final ready = top.length == 2 && bottom.length == 3;
    return ColoredBox(
      color: const Color(0x99000810),
      child: SafeArea(
        child: Center(
          child: SizedBox(
            width: size.width * .72,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(
                  faceDownKey != null
                      ? 'နောက်ဆုံးဖဲကို နှိပ်၍ လှန်ပါ'
                      : hasSelection
                      ? 'ရွေးထားသောဖဲကို အပေါ် သို့မဟုတ် အောက် ရွှေ့ပါ'
                      : 'ဖဲဆွဲ၍ အပေါ် ၂ချပ်၊ အောက် ၃ချပ် စီပါ',
                  style: const TextStyle(color: Colors.white70, fontSize: 12),
                ),
                const SizedBox(height: 8),
                _lane(
                  label: '၂ပေါင်း',
                  subLabel: handLabel ?? (poke != null ? '$poke ပေါက်' : ''),
                  cards: top,
                  capacity: 2,
                  cardHeight: cardH,
                  onAcceptCard: onDropToTop,
                  accent: const Color(0xffff5a6a),
                  trailing: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      if (mult >= 2 || doubled)
                        Container(
                          width: 28,
                          height: 28,
                          alignment: Alignment.center,
                          margin: const EdgeInsets.only(right: 6),
                          decoration: BoxDecoration(
                            shape: BoxShape.circle,
                            gradient: LinearGradient(
                              colors: mult >= 5
                                  ? const [Color(0xffff6b7a), Color(0xffbe394d)]
                                  : const [
                                      Color(0xffffb347),
                                      Color(0xffff7a18),
                                    ],
                            ),
                            border: Border.all(color: Colors.white, width: 1.2),
                          ),
                          child: Text(
                            mult >= 5 ? 'x5' : 'x2',
                            style: const TextStyle(
                              color: Colors.white,
                              fontSize: 10,
                              fontWeight: FontWeight.w900,
                            ),
                          ),
                        ),
                      _timer(seconds),
                    ],
                  ),
                ),
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 6),
                  child: Row(
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      _moveBtn(
                        Icons.keyboard_arrow_up,
                        'အပေါ်',
                        onMoveToTop,
                        enabled: hasSelection,
                      ),
                      const SizedBox(width: 10),
                      _moveBtn(
                        Icons.keyboard_arrow_down,
                        'အောက်',
                        onMoveToBottom,
                        enabled: hasSelection,
                      ),
                      const SizedBox(width: 10),
                      OutlinedButton.icon(
                        onPressed: busy ? null : onAuto,
                        icon: const Icon(Icons.auto_fix_high, size: 16),
                        label: const Text('Auto'),
                        style: OutlinedButton.styleFrom(
                          foregroundColor: Colors.white70,
                          visualDensity: VisualDensity.compact,
                          padding: const EdgeInsets.symmetric(
                            horizontal: 10,
                            vertical: 8,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
                _lane(
                  label: '၃ပေါင်း',
                  subLabel: validBottom == false
                      ? 'ပျက်ဖဲ'
                      : validBottom == true
                      ? 'ဖြစ်ဖဲ'
                      : '',
                  cards: bottom,
                  capacity: 3,
                  cardHeight: cardH,
                  onAcceptCard: onDropToBottom,
                  accent: const Color(0xffff5a6a),
                  trailing: FilledButton.icon(
                    onPressed: busy || !ready ? null : onDone,
                    icon: const Icon(Icons.check, size: 18),
                    label: Text(seconds > 0 ? '${seconds}s' : 'ပြီး'),
                    style: FilledButton.styleFrom(
                      backgroundColor: const Color(0xff2e9b4f),
                      disabledBackgroundColor: const Color(0xff3a4a40),
                      foregroundColor: Colors.white,
                      visualDensity: VisualDensity.compact,
                      padding: const EdgeInsets.symmetric(
                        horizontal: 14,
                        vertical: 10,
                      ),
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

  Widget _moveBtn(
    IconData icon,
    String label,
    VoidCallback onTap, {
    required bool enabled,
  }) {
    return FilledButton.tonalIcon(
      onPressed: enabled && !busy ? onTap : null,
      icon: Icon(icon, size: 18),
      label: Text(label, style: const TextStyle(fontSize: 12)),
      style: FilledButton.styleFrom(
        visualDensity: VisualDensity.compact,
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
      ),
    );
  }

  Widget _timer(int seconds) {
    final warn = seconds <= 10;
    return Container(
      width: 40,
      height: 40,
      alignment: Alignment.center,
      decoration: BoxDecoration(
        shape: BoxShape.circle,
        color: const Color(0xff0a1920),
        border: Border.all(
          color: warn ? const Color(0xffff6f66) : const Color(0xff55d987),
          width: 2.2,
        ),
      ),
      child: Text(
        '$seconds',
        style: TextStyle(
          color: warn ? const Color(0xffff8a80) : const Color(0xff9effc9),
          fontWeight: FontWeight.w900,
          fontSize: 14,
        ),
      ),
    );
  }

  Widget _lane({
    required String label,
    required String subLabel,
    required List<Map> cards,
    required int capacity,
    required double cardHeight,
    required ValueChanged<Map> onAcceptCard,
    required Color accent,
    Widget? trailing,
  }) {
    return DragTarget<Map>(
      onWillAcceptWithDetails: (d) =>
          !cards.any((c) => keyOf(c) == keyOf(d.data)),
      onAcceptWithDetails: (details) => onAcceptCard(details.data),
      builder: (context, candidate, rejected) => Container(
        width: double.infinity,
        margin: const EdgeInsets.symmetric(vertical: 2),
        padding: const EdgeInsets.fromLTRB(8, 6, 8, 6),
        decoration: BoxDecoration(
          color: candidate.isNotEmpty
              ? const Color(0x667a2638)
              : const Color(0xe50a101c),
          borderRadius: BorderRadius.circular(12),
          border: Border.all(
            color: candidate.isNotEmpty
                ? accent
                : accent.withValues(alpha: .75),
            width: candidate.isNotEmpty ? 2.2 : 1.6,
          ),
        ),
        child: Row(
          children: [
            SizedBox(
              width: 52,
              child: Column(
                mainAxisAlignment: MainAxisAlignment.center,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    label,
                    style: TextStyle(
                      color: accent,
                      fontWeight: FontWeight.bold,
                      fontSize: 11,
                      height: 1.1,
                    ),
                  ),
                  Text(
                    subLabel,
                    style: TextStyle(
                      color: accent.withValues(alpha: .9),
                      fontSize: 10,
                      height: 1.15,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                  Text(
                    '${cards.length}/$capacity',
                    style: const TextStyle(
                      color: Colors.white38,
                      fontSize: 9,
                      height: 1.1,
                    ),
                  ),
                ],
              ),
            ),
            Expanded(
              child: FittedBox(
                fit: BoxFit.scaleDown,
                child: Row(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    for (var i = 0; i < capacity; i++)
                      Padding(
                        padding: const EdgeInsets.symmetric(horizontal: 3),
                        child: i < cards.length
                            ? _card(cards[i], cardHeight)
                            : _slot(cardHeight),
                      ),
                  ],
                ),
              ),
            ),
            if (trailing != null) ...[const SizedBox(width: 6), trailing],
          ],
        ),
      ),
    );
  }

  Widget _slot(double height) => Container(
    width: height * .66,
    height: height,
    decoration: BoxDecoration(
      borderRadius: BorderRadius.circular(6),
      border: Border.all(color: Colors.white24, width: 1.2),
      color: Colors.white10,
    ),
  );

  Widget _card(Map card, double height) {
    final key = keyOf(card);
    if (faceDownKey != null && key == faceDownKey) {
      return GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onReveal,
        child: PlayingCardView(card: null, height: height),
      );
    }
    final selected = selectedKeys.contains(key);
    final tile = AnimatedContainer(
      duration: const Duration(milliseconds: 140),
      transform: Matrix4.translationValues(0, selected ? -8 : 0, 0),
      decoration: selected
          ? const BoxDecoration(
              boxShadow: [
                BoxShadow(
                  color: Color(0xaaffdc91),
                  blurRadius: 10,
                  spreadRadius: 1,
                ),
              ],
            )
          : null,
      child: PlayingCardView(card: card, height: height, lifted: selected),
    );
    return DragTarget<Map>(
      onWillAcceptWithDetails: (d) => keyOf(d.data) != key,
      onAcceptWithDetails: (d) => onSwap(d.data, card),
      builder: (context, _, _) => Draggable<Map>(
        data: card,
        maxSimultaneousDrags: 1,
        feedback: Material(
          color: Colors.transparent,
          elevation: 8,
          child: PlayingCardView(card: card, height: height * 1.12),
        ),
        childWhenDragging: Opacity(opacity: .3, child: tile),
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: () => onToggle(card),
          child: tile,
        ),
      ),
    );
  }
}
