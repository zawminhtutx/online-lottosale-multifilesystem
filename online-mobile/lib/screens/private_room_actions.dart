import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../services/api.dart';
import 'shan_invite_sheet.dart';

/// Shan-style owner menu: enter / invite / delete — used by Big2, Russian, Boogyi, Rummy.
Future<String?> showOwnedPrivateRoomActions(
  BuildContext context, {
  required bool canDelete,
}) {
  return showModalBottomSheet<String>(
    context: context,
    backgroundColor: const Color(0xff143326),
    builder: (ctx) => SafeArea(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          ListTile(
            title: const Text(
              'Room ဝင်မည်',
              style: TextStyle(color: Colors.white),
            ),
            onTap: () => Navigator.pop(ctx, 'enter'),
          ),
          ListTile(
            title: const Text('ဖိတ်မည်', style: TextStyle(color: Colors.white)),
            onTap: () => Navigator.pop(ctx, 'invite'),
          ),
          if (canDelete)
            ListTile(
              title: const Text(
                'Room ဖျက်မည်',
                style: TextStyle(color: Colors.redAccent),
              ),
              onTap: () => Navigator.pop(ctx, 'close'),
            ),
        ],
      ),
    ),
  );
}

/// Real players only (bots excluded via people_count / player_count when present).
int privateRoomPeopleCount(Map room) {
  final v =
      room['people_count'] ?? room['player_count'] ?? room['member_count'] ?? 0;
  return v is num ? v.toInt() : int.tryParse('$v') ?? 0;
}

Future<bool> confirmDeletePrivateRoom(BuildContext context, Map room) async {
  final ok = await showDialog<bool>(
    context: context,
    builder: (ctx) => AlertDialog(
      title: const Text('Room ဖျက်မည်'),
      content: Text('${roomTitleOf(room)} ကို ဖျက်မလား။'),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(ctx, false),
          child: const Text('ပယ်ဖျက်'),
        ),
        FilledButton(
          onPressed: () => Navigator.pop(ctx, true),
          child: const Text('ဖျက်မည်'),
        ),
      ],
    ),
  );
  return ok == true;
}

String roomTitleOf(Map room, {String fallback = 'Room'}) {
  final name = '${room['name'] ?? ''}'.trim();
  return name.isEmpty ? fallback : name;
}

/// Other games have no invite inbox — share Room ID so friends join by ID.
Future<void> invitePrivateRoomBySharingId(
  BuildContext context, {
  required Object roomId,
}) async {
  List<dynamic> online = const [];
  try {
    online = await Api.instance.get('/shan/online') as List;
  } catch (_) {}
  if (!context.mounted) return;
  final target = await pickShanInvitee(
    context,
    online: online,
    subtitle: 'Room ID ကူးပြီး သူငယ်ချင်းကို ပို့ကာ ဝင်ခိုင်းပါ',
  );
  if (target == null || !context.mounted) return;
  await Clipboard.setData(ClipboardData(text: '$roomId'));
  if (!context.mounted) return;
  ScaffoldMessenger.of(context).showSnackBar(
    SnackBar(
      duration: const Duration(seconds: 5),
      content: Text(
        '${target.who} ကို ဖိတ်ရန် Room ID: $roomId ကူးပြီးပါပြီ — ဝင်ခိုင်းပါ',
      ),
    ),
  );
}
