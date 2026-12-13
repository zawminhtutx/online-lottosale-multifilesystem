import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'game_assets.dart';

/// Shared lobby chrome for game room lists and related Game Room pages.
/// Room lists use [portrait]; wallet / online keep landscape.
class GameRoomsShell extends StatefulWidget {
  const GameRoomsShell({
    super.key,
    required this.title,
    required this.body,
    this.actions = const [],
    this.floatingActionButton,
    this.portrait = true,
    this.leaveMessage = 'Game Room သို့ ပြန်ထွက်မည်။',
  });

  final String title;
  final Widget body;
  final List<Widget> actions;
  final Widget? floatingActionButton;
  final bool portrait;
  final String leaveMessage;

  static const publicIcon = 'assets/games/public_room.jpg';
  static const createIcon = 'assets/games/create_room.jpg';

  static void lockPortrait() {
    SystemChrome.setPreferredOrientations([
      DeviceOrientation.portraitUp,
      DeviceOrientation.portraitDown,
    ]);
  }

  static void lockLandscape() {
    SystemChrome.setPreferredOrientations([
      DeviceOrientation.landscapeLeft,
      DeviceOrientation.landscapeRight,
    ]);
  }

  static Future<bool> confirmLeave(BuildContext context, {String message = 'Game Room သို့ ပြန်ထွက်မည်။'}) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('ထွက်မှာလား?'),
        content: Text(message),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('မထွက်ပါ')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('ထွက်မည်')),
        ],
      ),
    );
    return ok == true;
  }

  @override
  State<GameRoomsShell> createState() => _GameRoomsShellState();
}

class _GameRoomsShellState extends State<GameRoomsShell> with WidgetsBindingObserver {
  // canPop: false blocks Navigator.pop too — only allow the route to leave after the
  // player confirms ထွက်မည်, otherwise Online / room screens stay stuck.
  bool _allowPop = false;
  bool _asking = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _applyOrientation();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    // Leaving a room list returns to Game Room selection (landscape).
    // Leaving wallet/online while still under Game Room also stays landscape.
    GameRoomsShell.lockLandscape();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _applyOrientation();
  }

  void _applyOrientation() {
    if (widget.portrait) {
      GameRoomsShell.lockPortrait();
    } else {
      GameRoomsShell.lockLandscape();
    }
  }

  Future<void> _leave() async {
    if (_allowPop || _asking) return;
    _asking = true;
    final ok = await GameRoomsShell.confirmLeave(context, message: widget.leaveMessage);
    _asking = false;
    if (!ok || !mounted) return;
    setState(() => _allowPop = true);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) Navigator.of(context).pop();
    });
  }

  @override
  Widget build(BuildContext context) {
    return PopScope(
      canPop: _allowPop,
      onPopInvokedWithResult: (didPop, _) async {
        if (didPop) return;
        await _leave();
      },
      child: Scaffold(
        backgroundColor: const Color(0xff0b1f17),
        appBar: AppBar(
          backgroundColor: const Color(0xff10271d),
          foregroundColor: Colors.white,
          automaticallyImplyLeading: false,
          title: Text(widget.title),
          actions: [
            ...widget.actions,
            TextButton.icon(
              onPressed: _leave,
              icon: const Icon(Icons.logout),
              label: const Text('ထွက်မယ်'),
              style: TextButton.styleFrom(foregroundColor: Colors.white),
            ),
            const SizedBox(width: 4),
          ],
        ),
        floatingActionButton: widget.floatingActionButton,
        body: widget.body,
      ),
    );
  }
}

/// Image + label action used for အများသုံး / Room ဖွဲ့မည် on the room lobby.
class GameRoomActionTile extends StatelessWidget {
  const GameRoomActionTile({
    super.key,
    required this.image,
    required this.title,
    required this.subtitle,
    required this.color,
    required this.onTap,
    this.enabled = true,
  });

  final String image;
  final String title;
  final String subtitle;
  final Color color;
  final VoidCallback? onTap;
  final bool enabled;

  @override
  Widget build(BuildContext context) {
    final radius = BorderRadius.circular(16);
    return Opacity(
      opacity: enabled ? 1 : 0.45,
      child: Material(
        color: Colors.transparent,
        child: InkWell(
          onTap: enabled ? onTap : null,
          borderRadius: radius,
          child: Ink(
            decoration: BoxDecoration(
              borderRadius: radius,
              border: Border.all(color: color.withValues(alpha: .5), width: 1.3),
              gradient: LinearGradient(
                begin: Alignment.topLeft,
                end: Alignment.bottomRight,
                colors: [color.withValues(alpha: .3), const Color(0xff10271d)],
              ),
            ),
            child: Padding(
              padding: const EdgeInsets.all(10),
              child: Row(
                children: [
                  ClipRRect(
                    borderRadius: BorderRadius.circular(12),
                    child: gameAsset(image, width: 64, height: 64, fit: BoxFit.cover),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      mainAxisAlignment: MainAxisAlignment.center,
                      children: [
                        Text(title, maxLines: 1, overflow: TextOverflow.ellipsis,
                            style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w800, fontSize: 15)),
                        const SizedBox(height: 2),
                        Text(subtitle, maxLines: 2, overflow: TextOverflow.ellipsis,
                            style: TextStyle(color: Colors.white.withValues(alpha: .72), fontSize: 12)),
                      ],
                    ),
                  ),
                  Icon(Icons.chevron_right, color: Colors.white.withValues(alpha: .8)),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class GameRoomSectionTitle extends StatelessWidget {
  const GameRoomSectionTitle(this.text, {super.key});
  final String text;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.fromLTRB(4, 10, 4, 6),
    child: Text(text, style: TextStyle(color: Colors.white.withValues(alpha: .85), fontWeight: FontWeight.w700, fontSize: 13)),
  );
}

class GameRoomListCard extends StatelessWidget {
  const GameRoomListCard({
    super.key,
    required this.title,
    required this.subtitle,
    this.leading,
    this.trailing,
    this.onTap,
    this.image,
    this.tint = const Color(0xff176b46),
  });

  final String title;
  final String subtitle;
  final Widget? leading;
  final Widget? trailing;
  final VoidCallback? onTap;
  final String? image;
  final Color tint;

  @override
  Widget build(BuildContext context) {
    return Card(
      color: const Color(0xff143326),
      margin: const EdgeInsets.symmetric(vertical: 4),
      child: ListTile(
        onTap: onTap,
        leading: leading ?? (image == null
            ? null
            : ClipRRect(
                borderRadius: BorderRadius.circular(10),
                child: gameAsset(image!, width: 48, height: 48, fit: BoxFit.cover),
              )),
        title: Text(title, style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w700)),
        subtitle: Text(subtitle, style: TextStyle(color: Colors.white.withValues(alpha: .7), fontSize: 12)),
        trailing: trailing,
      ),
    );
  }
}
