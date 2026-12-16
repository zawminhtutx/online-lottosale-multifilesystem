import 'package:flutter/material.dart';

import '../widgets/playing_card.dart';

/// Melds from a settled normal win — used on the felt for the 8s reveal and in the
/// fullscreen dialog when a player taps the winner on the settlement sheet.
class MyanmarRummyWinHand extends StatelessWidget {
  const MyanmarRummyWinHand({
    super.key,
    required this.winningHand,
    this.cardHeight = 72,
    this.title,
    this.compact = false,
  });

  final Map winningHand;
  final double cardHeight;
  final String? title;
  final bool compact;

  static List<List<Map>> groupsOf(Map? hand) {
    if (hand == null) return const [];
    return (hand['groups'] as List? ?? const [])
        .whereType<List>()
        .map((group) => group.whereType<Map>().toList())
        .where((group) => group.isNotEmpty)
        .toList();
  }

  static Map? discardOf(Map? hand) {
    final card = hand?['discard'];
    return card is Map ? card : null;
  }

  @override
  Widget build(BuildContext context) {
    final groups = groupsOf(winningHand);
    final discard = discardOf(winningHand);
    if (groups.isEmpty && discard == null) {
      return const Text(
        'နိုင်ဖဲ မရရှိပါ',
        style: TextStyle(color: Colors.white70),
      );
    }
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.center,
      children: [
        if (title != null) ...[
          Text(
            title!,
            textAlign: TextAlign.center,
            style: TextStyle(
              color: Colors.white,
              fontWeight: FontWeight.w800,
              fontSize: compact ? 14 : 18,
            ),
          ),
          SizedBox(height: compact ? 6 : 10),
        ],
        for (var i = 0; i < groups.length; i++) ...[
          if (i > 0) SizedBox(height: compact ? 6 : 10),
          Wrap(
            alignment: WrapAlignment.center,
            spacing: compact ? 3 : 5,
            runSpacing: compact ? 3 : 5,
            children: [
              for (final card in groups[i])
                PlayingCardView(
                  card: card,
                  height: cardHeight,
                  rummyJokerArtwork: true,
                ),
            ],
          ),
        ],
        if (discard != null) ...[
          SizedBox(height: compact ? 8 : 14),
          Text(
            'ပစ်ဖဲ',
            style: TextStyle(
              color: Colors.white.withValues(alpha: .75),
              fontSize: 12,
              fontWeight: FontWeight.w600,
            ),
          ),
          const SizedBox(height: 4),
          PlayingCardView(
            card: discard,
            height: cardHeight * 0.92,
            rummyJokerArtwork: true,
          ),
        ],
      ],
    );
  }
}

Future<void> showRummyWinningHandDialog(
  BuildContext context, {
  required Map winningHand,
  required String winnerName,
}) {
  return showGeneralDialog<void>(
    context: context,
    barrierDismissible: true,
    barrierLabel: 'နိုင်ဖဲ',
    barrierColor: Colors.black.withValues(alpha: .72),
    pageBuilder: (context, animation, secondary) {
      return SafeArea(
        child: Material(
          color: const Color(0xff0b1f17),
          child: Column(
            children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(12, 8, 8, 4),
                child: Row(
                  children: [
                    Expanded(
                      child: Text(
                        '$winnerName • Game win ဖဲ',
                        style: const TextStyle(
                          color: Colors.white,
                          fontWeight: FontWeight.w800,
                          fontSize: 18,
                        ),
                      ),
                    ),
                    IconButton(
                      onPressed: () => Navigator.pop(context),
                      icon: const Icon(Icons.close, color: Colors.white),
                    ),
                  ],
                ),
              ),
              const Divider(color: Colors.white24, height: 1),
              Expanded(
                child: LayoutBuilder(
                  builder: (context, box) {
                    final tall = box.maxHeight;
                    final cardHeight = (tall / 5).clamp(56.0, 110.0);
                    return SingleChildScrollView(
                      padding: const EdgeInsets.fromLTRB(16, 16, 16, 24),
                      child: Center(
                        child: MyanmarRummyWinHand(
                          winningHand: winningHand,
                          cardHeight: cardHeight,
                          title: 'ဖဲအုပ်စုများ',
                        ),
                      ),
                    );
                  },
                ),
              ),
            ],
          ),
        ),
      );
    },
  );
}
