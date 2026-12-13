import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'game_assets.dart';

/// Shared lobby chrome for game room lists and related Game Room pages.
/// Room lists use landscape; wallet / online also landscape under Game Room.
class GameRoomsShell extends StatefulWidget {
  const GameRoomsShell({
    super.key,
    required this.title,
    required this.body,
    this.actions = const [],
    this.floatingActionButton,
    this.portrait = false,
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

  /// Public title for lobby cards — name only; never surface numeric room id.
  static String roomTitle(Map room, {String fallback = 'စားပွဲ'}) {
    final name = '${room['name'] ?? ''}'.trim();
    return name.isEmpty ? fallback : name;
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

  /// Owner sees the room id once so they can share it; lobby lists never show it.
  static Future<void> showCreatedRoomId(BuildContext context, {required Object? roomId, String? name}) async {
    if (roomId == null || !context.mounted) return;
    await showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('စားပွဲ ဖွင့်ပြီးပါပြီ'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            if (name != null && name.trim().isNotEmpty)
              Text('အမည်: ${name.trim()}', style: const TextStyle(fontWeight: FontWeight.w600)),
            const SizedBox(height: 8),
            SelectableText('Room ID: $roomId', style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800)),
            const SizedBox(height: 8),
            const Text('သူငယ်ချင်းကို ဤ ID ပေးပြီး Room ID ဖြင့် ဝင်ခိုင်းနိုင်သည်။ စာရင်းတွင် အမည်သာ ပေါ်မည်။'),
          ],
        ),
        actions: [
          TextButton(
            onPressed: () {
              Clipboard.setData(ClipboardData(text: '$roomId'));
              Navigator.pop(ctx);
            },
            child: const Text('ID ကူးမည်'),
          ),
          FilledButton(onPressed: () => Navigator.pop(ctx), child: const Text('OK')),
        ],
      ),
    );
  }

  static Future<int?> promptJoinByRoomId(BuildContext context) async {
    final controller = TextEditingController();
    final id = await showDialog<int>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Room ID ဖြင့် ဝင်မည်'),
        content: TextField(
          controller: controller,
          autofocus: true,
          keyboardType: TextInputType.number,
          inputFormatters: [FilteringTextInputFormatter.digitsOnly],
          decoration: const InputDecoration(
            labelText: 'Room ID',
            hintText: 'သူငယ်ချင်းပေးသော နံပါတ်',
          ),
          onSubmitted: (value) {
            final parsed = int.tryParse(value.trim());
            if (parsed != null && parsed > 0) Navigator.pop(ctx, parsed);
          },
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('မလုပ်တော့ပါ')),
          FilledButton(
            onPressed: () {
              final parsed = int.tryParse(controller.text.trim());
              if (parsed != null && parsed > 0) Navigator.pop(ctx, parsed);
            },
            child: const Text('ဝင်မည်'),
          ),
        ],
      ),
    );
    controller.dispose();
    return id;
  }

  @override
  State<GameRoomsShell> createState() => _GameRoomsShellState();
}

class _GameRoomsShellState extends State<GameRoomsShell> with WidgetsBindingObserver {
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

/// Compact grid action used for ဖွင့်မည် / Room ID ဝင်မည် on landscape lobbies.
class GameRoomGridAction extends StatelessWidget {
  const GameRoomGridAction({
    super.key,
    required this.title,
    required this.subtitle,
    required this.color,
    required this.onTap,
    this.image,
    this.icon,
    this.enabled = true,
  });

  final String title;
  final String subtitle;
  final Color color;
  final VoidCallback? onTap;
  final String? image;
  final IconData? icon;
  final bool enabled;

  @override
  Widget build(BuildContext context) {
    final radius = BorderRadius.circular(14);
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
              border: Border.all(color: color.withValues(alpha: .55), width: 1.2),
              gradient: LinearGradient(
                begin: Alignment.topLeft,
                end: Alignment.bottomRight,
                colors: [color.withValues(alpha: .32), const Color(0xff10271d)],
              ),
            ),
            child: Padding(
              padding: const EdgeInsets.fromLTRB(10, 10, 10, 8),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Expanded(
                    child: image != null
                        ? ClipRRect(
                            borderRadius: BorderRadius.circular(10),
                            child: gameAsset(image!, fit: BoxFit.cover, width: double.infinity),
                          )
                        : Container(
                            decoration: BoxDecoration(
                              color: color.withValues(alpha: .22),
                              borderRadius: BorderRadius.circular(10),
                            ),
                            child: Icon(icon ?? Icons.add, color: Colors.white, size: 36),
                          ),
                  ),
                  const SizedBox(height: 8),
                  Text(title, maxLines: 1, overflow: TextOverflow.ellipsis,
                      style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w800, fontSize: 13)),
                  Text(subtitle, maxLines: 2, overflow: TextOverflow.ellipsis,
                      style: TextStyle(color: Colors.white.withValues(alpha: .7), fontSize: 11)),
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
    padding: const EdgeInsets.fromLTRB(2, 8, 2, 6),
    child: Text(text, style: TextStyle(color: Colors.white.withValues(alpha: .85), fontWeight: FontWeight.w700, fontSize: 13)),
  );
}

/// Landscape grid room tile — public uses image; private uses people icon.
class GameRoomGridTile extends StatelessWidget {
  const GameRoomGridTile({
    super.key,
    required this.title,
    required this.subtitle,
    this.onTap,
    this.publicRoom = false,
    this.trailing,
    this.enabled = true,
    this.tint = const Color(0xff176b46),
  });

  final String title;
  final String subtitle;
  final VoidCallback? onTap;
  final bool publicRoom;
  final Widget? trailing;
  final bool enabled;
  final Color tint;

  @override
  Widget build(BuildContext context) {
    final radius = BorderRadius.circular(14);
    final color = publicRoom ? tint : const Color(0xff3d6fb8);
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
              border: Border.all(color: color.withValues(alpha: .5), width: 1.2),
              gradient: LinearGradient(
                begin: Alignment.topLeft,
                end: Alignment.bottomRight,
                colors: [color.withValues(alpha: .28), const Color(0xff10271d)],
              ),
            ),
            child: Padding(
              padding: const EdgeInsets.fromLTRB(10, 10, 10, 8),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Expanded(
                    child: publicRoom
                        ? ClipRRect(
                            borderRadius: BorderRadius.circular(10),
                            child: gameAsset(GameRoomsShell.publicIcon, fit: BoxFit.cover, width: double.infinity),
                          )
                        : Container(
                            decoration: BoxDecoration(
                              color: const Color(0xff2a4a7a).withValues(alpha: .55),
                              borderRadius: BorderRadius.circular(10),
                            ),
                            child: const Icon(Icons.groups_rounded, color: Color(0xffd7e7ff), size: 42),
                          ),
                  ),
                  const SizedBox(height: 8),
                  Row(
                    children: [
                      Expanded(
                        child: Text(title, maxLines: 1, overflow: TextOverflow.ellipsis,
                            style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w800, fontSize: 13)),
                      ),
                      ?trailing,
                    ],
                  ),
                  Text(subtitle, maxLines: 2, overflow: TextOverflow.ellipsis,
                      style: TextStyle(color: Colors.white.withValues(alpha: .7), fontSize: 11)),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// Empty-state tile in a grid.
class GameRoomGridEmpty extends StatelessWidget {
  const GameRoomGridEmpty({super.key, required this.title, required this.subtitle, this.publicRoom = false});
  final String title;
  final String subtitle;
  final bool publicRoom;

  @override
  Widget build(BuildContext context) => GameRoomGridTile(
    title: title,
    subtitle: subtitle,
    publicRoom: publicRoom,
    enabled: false,
    onTap: null,
  );
}

/// Scrollable landscape lobby: action row + section grids.
class GameRoomLobbyScroll extends StatelessWidget {
  const GameRoomLobbyScroll({
    super.key,
    required this.actions,
    required this.sections,
  });

  final List<Widget> actions;
  final List<(String title, List<Widget> tiles)> sections;

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(builder: (context, constraints) {
      final wide = constraints.maxWidth >= 900;
      final actionCross = actions.length <= 2 ? actions.length : (wide ? 4 : 3);
      final roomCross = wide ? 4 : 3;
      return CustomScrollView(
        slivers: [
          if (actions.isNotEmpty)
            SliverPadding(
              padding: const EdgeInsets.fromLTRB(12, 8, 12, 0),
              sliver: SliverGrid(
                gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
                  crossAxisCount: actionCross.clamp(1, 4),
                  mainAxisSpacing: 10,
                  crossAxisSpacing: 10,
                  childAspectRatio: 1.15,
                ),
                delegate: SliverChildListDelegate(actions),
              ),
            ),
          for (final section in sections) ...[
            SliverPadding(
              padding: const EdgeInsets.fromLTRB(12, 0, 12, 0),
              sliver: SliverToBoxAdapter(child: GameRoomSectionTitle(section.$1)),
            ),
            SliverPadding(
              padding: const EdgeInsets.fromLTRB(12, 0, 12, 12),
              sliver: SliverGrid(
                gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
                  crossAxisCount: roomCross,
                  mainAxisSpacing: 10,
                  crossAxisSpacing: 10,
                  childAspectRatio: 1.05,
                ),
                delegate: SliverChildListDelegate(
                  section.$2.isEmpty
                      ? [GameRoomGridEmpty(title: 'စားပွဲ မရှိသေးပါ', subtitle: 'အပေါ်က ခလုတ်များမှ ဖွင့်နိုင်သည်', publicRoom: section.$1.contains('အများ'))]
                      : section.$2,
                ),
              ),
            ),
          ],
        ],
      );
    });
  }
}

/// Legacy list card — kept for any non-lobby screens still importing it.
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
  Widget build(BuildContext context) => GameRoomGridAction(
    image: image,
    title: title,
    subtitle: subtitle,
    color: color,
    onTap: onTap,
    enabled: enabled,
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
    final publicRoom = image == GameRoomsShell.publicIcon;
    return GameRoomGridTile(
      title: title,
      subtitle: subtitle,
      onTap: onTap,
      publicRoom: publicRoom,
      trailing: trailing,
      tint: tint,
      enabled: onTap != null,
    );
  }
}
