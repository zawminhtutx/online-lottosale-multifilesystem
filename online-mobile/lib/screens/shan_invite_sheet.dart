import 'package:flutter/material.dart';

import 'player_avatars.dart';

// ဖိတ်မည် — who to ask to the table, in one sheet with two ways in:
//
//   * type the player's username and send it, which reaches somebody who is not online right now
//     and somebody the room owner has never played with (the server matches the whole name, letter
//     case ignored, and answers with its own Myanmar message when there is no such player);
//   * pick one of the players who are online now, the list the sheet shows underneath.
//
// Typing also narrows that list, so a name half remembered can still be tapped. Whoever is already
// seated in the room is left out of it — they have nothing to be invited to.
//
// It returns what to POST to /shan/rooms/:id/invites and a name to say it with, or null when the
// sheet is closed without a choice. Sending is the caller's: both the room list and the room itself
// have their own busy flag and their own way of showing what the server said.

class InviteTarget {
  const InviteTarget(this.body, this.who);
  final Map<String, dynamic> body;
  final String who;
}

String inviteeName(Map player) =>
    '${player['name_mm'] ?? player['name'] ?? player['username']}';

Future<InviteTarget?> pickShanInvitee(
  BuildContext context, {
  required List<dynamic> online,
  Set<Object?> seated = const {},
  String subtitle = 'ဖိတ်ထားသူ၏ Room စာရင်းတွင် ဤကစားခန်း ပေါ်လာမည်',
}) {
  final guests = online
      .where((player) => !seated.contains((player as Map)['id']))
      .toList();
  return showModalBottomSheet<InviteTarget>(
    context: context,
    isScrollControlled: true, // the keyboard must not sit over the name box
    builder: (ctx) => _InviteSheet(guests: guests, subtitle: subtitle),
  );
}

class _InviteSheet extends StatefulWidget {
  const _InviteSheet({required this.guests, required this.subtitle});
  final List<dynamic> guests;
  final String subtitle;

  @override
  State<_InviteSheet> createState() => _InviteSheetState();
}

class _InviteSheetState extends State<_InviteSheet> {
  final _name = TextEditingController();

  @override
  void dispose() {
    _name.dispose();
    super.dispose();
  }

  void _sendTyped() {
    final username = _name.text.trim();
    if (username.isEmpty) return;
    Navigator.pop(context, InviteTarget({'username': username}, username));
  }

  @override
  Widget build(BuildContext context) {
    final typed = _name.text.trim().toLowerCase();
    final shown = typed.isEmpty
        ? widget.guests
        : widget.guests.where((player) {
            final p = player as Map;
            return '${p['username']}'.toLowerCase().contains(typed) ||
                inviteeName(p).toLowerCase().contains(typed);
          }).toList();
    return SafeArea(
      child: Padding(
        padding: EdgeInsets.only(
          bottom: MediaQuery.of(context).viewInsets.bottom,
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            ListTile(
              dense: true,
              title: const Text(
                'ဖိတ်ကြားမည့် ကစားသမား',
                style: TextStyle(fontWeight: FontWeight.bold),
              ),
              subtitle: Text(widget.subtitle),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 4, 16, 8),
              child: Row(
                children: [
                  Expanded(
                    child: TextField(
                      controller: _name,
                      autofocus: true,
                      textInputAction: TextInputAction.send,
                      onChanged: (_) => setState(() {}),
                      onSubmitted: (_) => _sendTyped(),
                      decoration: const InputDecoration(
                        labelText: 'Username',
                        hintText: 'ဥပမာ ko.aung',
                        prefixText: '@',
                        border: OutlineInputBorder(),
                        isDense: true,
                      ),
                    ),
                  ),
                  const SizedBox(width: 8),
                  FilledButton(
                    onPressed: _name.text.trim().isEmpty ? null : _sendTyped,
                    child: const Text('ဖိတ်မည်'),
                  ),
                ],
              ),
            ),
            const Divider(height: 1),
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 10, 16, 4),
              child: Align(
                alignment: Alignment.centerLeft,
                child: Text(
                  'Online ကစားသမား ${widget.guests.length} ဦး',
                  style: Theme.of(context).textTheme.labelLarge,
                ),
              ),
            ),
            Flexible(
              child: shown.isEmpty
                  ? Padding(
                      padding: const EdgeInsets.fromLTRB(16, 8, 16, 24),
                      child: Text(
                        widget.guests.isEmpty
                            ? 'ယခု online ကစားသမား မရှိသေးပါ — username ရိုက်ထည့်ပြီး ဖိတ်နိုင်သည်'
                            : 'ရှာသည့်အမည်နှင့် ကိုက်သော online ကစားသမား မရှိပါ — အပေါ်မှ ဖိတ်မည် ကို နှိပ်နိုင်သည်',
                      ),
                    )
                  : ListView(
                      shrinkWrap: true,
                      children: [
                        for (final player in shown)
                          ListTile(
                            leading: PlayerAvatar(
                              userId: (player as Map)['id'],
                              username: player['username'],
                              radius: 18,
                            ),
                            title: Text(inviteeName(player)),
                            subtitle: Text('@${player['username']}'),
                            trailing: TextButton(
                              child: const Text('ဖိတ်မည်'),
                              onPressed: () => Navigator.pop(
                                context,
                                InviteTarget({
                                  'user_id': player['id'],
                                }, inviteeName(player)),
                              ),
                            ),
                          ),
                      ],
                    ),
            ),
          ],
        ),
      ),
    );
  }
}
