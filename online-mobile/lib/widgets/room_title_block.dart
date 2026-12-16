import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'private_room_timer.dart';

/// Room name with optional Room ID + rent timer stacked underneath so the
/// clock never sits under the top-right sound / about icons.
class RoomTitleBlock extends StatelessWidget {
  const RoomTitleBlock({
    super.key,
    required this.title,
    required this.roomId,
    this.private = false,
    this.timerGame,
    this.titleStyle = const TextStyle(
      color: Colors.white,
      fontWeight: FontWeight.bold,
      fontSize: 14,
    ),
    this.idStyle = const TextStyle(
      color: Color(0xffffdc91),
      fontWeight: FontWeight.w800,
      fontSize: 12,
      letterSpacing: .3,
    ),
  });

  final String title;
  final int roomId;
  final bool private;
  final String? timerGame;
  final TextStyle titleStyle;
  final TextStyle idStyle;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(
          title,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: titleStyle,
        ),
        if (private) ...[
          const SizedBox(height: 2),
          GestureDetector(
            onLongPress: () {
              Clipboard.setData(ClipboardData(text: '$roomId'));
              ScaffoldMessenger.of(context).showSnackBar(
                const SnackBar(
                  content: Text('Room ID ကူးပြီးပါပြီ'),
                  duration: Duration(seconds: 1),
                ),
              );
            },
            child: Text('Room ID: $roomId', style: idStyle),
          ),
          if (timerGame != null) ...[
            const SizedBox(height: 4),
            PrivateRoomTimer(game: timerGame!, roomId: roomId),
          ],
        ],
      ],
    );
  }
}
