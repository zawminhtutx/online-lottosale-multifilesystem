import 'package:flutter/material.dart';

import '../../screens/player_avatars.dart';
import '../../screens/shan_seats.dart';
import 'shan_palette.dart';

/// Framed seat avatar with optional banker crown and stake pill.
class ShanSeatFrame extends StatelessWidget {
  const ShanSeatFrame({
    super.key,
    required this.member,
    this.isBanker = false,
    this.stake,
    this.width = 82,
  });

  final Map member;
  final bool isBanker;
  final int? stake;
  final double width;

  @override
  Widget build(BuildContext context) {
    final bot = member['is_bot'] == true;
    final name = bot
        ? 'Bot'
        : '${member['name_mm'] ?? member['name'] ?? member['username'] ?? 'Player'}';
    final points = bot
        ? null
        : member['points'] is num
        ? (member['points'] as num).toInt()
        : null;
    final username = '${member['username'] ?? ''}';
    return SizedBox(
      width: width,
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Stack(
            clipBehavior: Clip.none,
            alignment: Alignment.center,
            children: [
              Container(
                padding: const EdgeInsets.all(2.5),
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  gradient: LinearGradient(
                    colors: isBanker
                        ? const [Color(0xffffe08a), Color(0xffc99b56)]
                        : const [Color(0xff4a7a5c), Color(0xff1e3d2c)],
                  ),
                  boxShadow: [
                    if (isBanker)
                      BoxShadow(
                        color: ShanPalette.gold.withValues(alpha: .45),
                        blurRadius: 10,
                      ),
                  ],
                ),
                child: PlayerAvatar(
                  userId: member['id'] ?? member['user_id'],
                  username: member['username'],
                  isBot: bot,
                  radius: 17,
                  backgroundColor: isBanker
                      ? const Color(0xffffd76a)
                      : const Color(0xffd0a75f),
                ),
              ),
              if (isBanker)
                const Positioned(
                  top: -10,
                  child: Icon(
                    Icons.workspace_premium,
                    color: ShanPalette.gold,
                    size: 18,
                  ),
                ),
            ],
          ),
          const SizedBox(height: 2),
          Text(
            name.isEmpty ? 'Player' : name,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(
              color: isBanker ? ShanPalette.gold : Colors.white,
              fontSize: 10,
              fontWeight: FontWeight.w700,
            ),
          ),
          if (!bot && username.isNotEmpty)
            Text(
              '@$username',
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(color: Colors.white54, fontSize: 8),
            ),
          if (points != null)
            Container(
              margin: const EdgeInsets.only(top: 1),
              padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
              decoration: BoxDecoration(
                color: const Color(0xcc0d2420),
                borderRadius: BorderRadius.circular(8),
                border: Border.all(
                  color: ShanPalette.gold.withValues(alpha: .4),
                ),
              ),
              child: Text(
                '${shanPointLabel(points)} pt',
                maxLines: 1,
                style: const TextStyle(
                  color: ShanPalette.gold,
                  fontSize: 9,
                  fontWeight: FontWeight.bold,
                ),
              ),
            ),
          if (stake != null && stake! > 0)
            Container(
              margin: const EdgeInsets.only(top: 2),
              padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1),
              decoration: BoxDecoration(
                color: const Color(0xcc1a3d2a),
                borderRadius: BorderRadius.circular(8),
                border: Border.all(
                  color: ShanPalette.chipGold.withValues(alpha: .6),
                ),
              ),
              child: Text(
                'ထိုး $stake',
                style: const TextStyle(
                  color: ShanPalette.chipGold,
                  fontSize: 9,
                  fontWeight: FontWeight.w800,
                ),
              ),
            ),
        ],
      ),
    );
  }
}
