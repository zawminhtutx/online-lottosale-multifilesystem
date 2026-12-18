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

  /// On while the game area is open, in either app.  The dashboards keep their content in a
  /// phone-width box on a wide screen; a game must have the whole display instead.  Orientation
  /// alone cannot decide it: the window still reports the old size for a frame or two after
  /// setPreferredOrientations turns it, and the box stays on screen.
  static final ValueNotifier<bool> fullBleed = ValueNotifier<bool>(false);

  /// How wide the app's content may be.  A dashboard keeps to phone width on a wide screen so
  /// its forms and cards hold their layout; a game gets the whole display instead.  Both apps
  /// frame themselves with this, so they cannot drift apart.
  static double frameWidth(Size size, bool inGame) =>
      _wide(size, inGame) ? size.width : (size.width > 480 ? 480.0 : size.width);

  static BoxConstraints frameConstraints(Size size, bool inGame) => _wide(size, inGame)
      ? const BoxConstraints()
      : const BoxConstraints(maxWidth: 480);

  static bool _wide(Size size, bool inGame) => inGame || size.width > size.height;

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

  /// A game table fills the landscape screen: the phone stays sideways and the
  /// status and navigation bars stay out of the felt.
  static void enterTable() {
    lockLandscape();
    SystemChrome.setEnabledSystemUIMode(SystemUiMode.immersiveSticky);
  }

  /// Back to a landscape room list, with the system bars visible again.
  static void leaveTable() {
    lockLandscape();
    SystemChrome.setEnabledSystemUIMode(SystemUiMode.edgeToEdge);
  }

  /// Public title for lobby cards — name only; never surface numeric room id.
  static String roomTitle(Map room, {String fallback = 'စားပွဲ'}) {
    final name = '${room['name'] ?? ''}'.trim();
    return name.isEmpty ? fallback : name;
  }

  static Future<bool> confirmLeave(
    BuildContext context, {
    String message = 'Game Room သို့ ပြန်ထွက်မည်။',
  }) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('ထွက်မှာလား?'),
        content: Text(message),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('မထွက်ပါ'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('ထွက်မည်'),
          ),
        ],
      ),
    );
    return ok == true;
  }

  /// After create: snackbar with Room ID (no dialog).
  static void announceCreatedRoom(
    BuildContext context, {
    required Object? roomId,
    String? name,
  }) {
    if (roomId == null || !context.mounted) return;
    final label = (name != null && name.trim().isNotEmpty)
        ? name.trim()
        : 'စားပွဲ';
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        duration: const Duration(seconds: 6),
        content: Text('$label ဖွင့်ပြီး — Room ID: $roomId'),
        action: SnackBarAction(
          label: 'ID ကူးမည်',
          onPressed: () => Clipboard.setData(ClipboardData(text: '$roomId')),
        ),
      ),
    );
  }

  @override
  State<GameRoomsShell> createState() => _GameRoomsShellState();
}

class _GameRoomsShellState extends State<GameRoomsShell>
    with WidgetsBindingObserver {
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
    final ok = await GameRoomsShell.confirmLeave(
      context,
      message: widget.leaveMessage,
    );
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
        resizeToAvoidBottomInset: true,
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

InputDecoration gameRoomFieldDecoration({required String label, String? hint}) {
  return InputDecoration(
    labelText: label,
    hintText: hint,
    isDense: true,
    filled: true,
    fillColor: const Color(0xff0a1a14),
    labelStyle: TextStyle(
      color: Colors.white.withValues(alpha: .72),
      fontSize: 12,
    ),
    hintStyle: TextStyle(
      color: Colors.white.withValues(alpha: .35),
      fontSize: 12,
    ),
    contentPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
    border: OutlineInputBorder(
      borderRadius: BorderRadius.circular(10),
      borderSide: BorderSide(color: Colors.white.withValues(alpha: .18)),
    ),
    enabledBorder: OutlineInputBorder(
      borderRadius: BorderRadius.circular(10),
      borderSide: BorderSide(color: Colors.white.withValues(alpha: .18)),
    ),
    focusedBorder: const OutlineInputBorder(
      borderRadius: BorderRadius.all(Radius.circular(10)),
      borderSide: BorderSide(color: Color(0xffc9a227), width: 1.2),
    ),
  );
}

/// On-screen create + join bar (no dialogs): name, hours, Room ID.
class GameRoomInlineForms extends StatefulWidget {
  const GameRoomInlineForms({
    super.key,
    required this.nameController,
    required this.roomIdController,
    required this.rentHours,
    required this.onHoursChanged,
    required this.hourPrice,
    required this.onCreate,
    required this.onJoin,
    this.busy = false,
    this.requireName = false,
    this.extras,
    this.maxHours = 24,
  });

  final TextEditingController nameController;
  final TextEditingController roomIdController;
  final int rentHours;
  final ValueChanged<int> onHoursChanged;
  final int hourPrice;
  final VoidCallback? onCreate;
  final VoidCallback? onJoin;
  final bool busy;
  final bool requireName;
  final Widget? extras;
  final int maxHours;

  @override
  State<GameRoomInlineForms> createState() => _GameRoomInlineFormsState();
}

class _GameRoomInlineFormsState extends State<GameRoomInlineForms> {
  void _refresh() {
    if (mounted) setState(() {});
  }

  @override
  void initState() {
    super.initState();
    widget.nameController.addListener(_refresh);
    widget.roomIdController.addListener(_refresh);
  }

  @override
  void didUpdateWidget(covariant GameRoomInlineForms oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.nameController != widget.nameController) {
      oldWidget.nameController.removeListener(_refresh);
      widget.nameController.addListener(_refresh);
    }
    if (oldWidget.roomIdController != widget.roomIdController) {
      oldWidget.roomIdController.removeListener(_refresh);
      widget.roomIdController.addListener(_refresh);
    }
  }

  @override
  void dispose() {
    widget.nameController.removeListener(_refresh);
    widget.roomIdController.removeListener(_refresh);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final createEnabled =
        !widget.busy &&
        widget.onCreate != null &&
        (!widget.requireName || widget.nameController.text.trim().isNotEmpty);
    final joinEnabled =
        !widget.busy &&
        widget.onJoin != null &&
        (int.tryParse(widget.roomIdController.text.trim()) ?? 0) > 0;
    return Container(
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(14),
        border: Border.all(
          color: const Color(0xffc9a227).withValues(alpha: .35),
        ),
        gradient: const LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [Color(0xff163528), Color(0xff0f241c)],
        ),
      ),
      padding: const EdgeInsets.fromLTRB(10, 10, 10, 10),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Icon(
                Icons.add_home_work_outlined,
                size: 16,
                color: const Color(0xffc9a227).withValues(alpha: .9),
              ),
              const SizedBox(width: 6),
              Text(
                'စားပွဲ ဖွင့်မည်',
                style: TextStyle(
                  color: Colors.white.withValues(alpha: .9),
                  fontWeight: FontWeight.w800,
                  fontSize: 12,
                ),
              ),
              const Spacer(),
              Icon(
                Icons.pin_outlined,
                size: 16,
                color: Colors.white.withValues(alpha: .7),
              ),
              const SizedBox(width: 6),
              Text(
                'Room ID ဝင်မည်',
                style: TextStyle(
                  color: Colors.white.withValues(alpha: .9),
                  fontWeight: FontWeight.w800,
                  fontSize: 12,
                ),
              ),
            ],
          ),
          const SizedBox(height: 8),
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(
                flex: 5,
                child: TextField(
                  controller: widget.nameController,
                  enabled: !widget.busy,
                  maxLength: 60,
                  style: const TextStyle(color: Colors.white, fontSize: 13),
                  decoration: gameRoomFieldDecoration(
                    label: 'စားပွဲအမည်',
                    hint: 'ဥပမာ သူငယ်ချင်းများ',
                  ).copyWith(counterText: ''),
                ),
              ),
              const SizedBox(width: 8),
              SizedBox(
                width: 128,
                child: DropdownButtonFormField<int>(
                  initialValue: widget.rentHours,
                  dropdownColor: const Color(0xff143326),
                  style: const TextStyle(color: Colors.white, fontSize: 12),
                  decoration: gameRoomFieldDecoration(label: 'နာရီ'),
                  items: [
                    for (var n = 1; n <= widget.maxHours; n++)
                      DropdownMenuItem(
                        value: n,
                        child: Text(
                          '$n နာရီ${widget.hourPrice > 0 ? ' · ${n * widget.hourPrice}' : ''}',
                        ),
                      ),
                  ],
                  onChanged: widget.busy
                      ? null
                      : (v) {
                          if (v != null) widget.onHoursChanged(v);
                        },
                ),
              ),
              const SizedBox(width: 8),
              SizedBox(
                height: 44,
                child: FilledButton(
                  onPressed: createEnabled ? widget.onCreate : null,
                  style: FilledButton.styleFrom(
                    backgroundColor: const Color(0xffc9a227),
                    foregroundColor: const Color(0xff1a1408),
                    disabledBackgroundColor: Colors.white12,
                    padding: const EdgeInsets.symmetric(horizontal: 14),
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(10),
                    ),
                  ),
                  child: const Text(
                    'ဖွင့်မည်',
                    style: TextStyle(fontWeight: FontWeight.w800),
                  ),
                ),
              ),
              Container(
                width: 1,
                height: 44,
                margin: const EdgeInsets.symmetric(horizontal: 10),
                color: Colors.white.withValues(alpha: .12),
              ),
              Expanded(
                flex: 3,
                child: TextField(
                  controller: widget.roomIdController,
                  enabled: !widget.busy,
                  keyboardType: TextInputType.number,
                  inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                  style: const TextStyle(color: Colors.white, fontSize: 13),
                  onSubmitted: (_) {
                    if (joinEnabled) widget.onJoin?.call();
                  },
                  decoration: gameRoomFieldDecoration(
                    label: 'Room ID',
                    hint: 'နံပါတ်',
                  ),
                ),
              ),
              const SizedBox(width: 8),
              SizedBox(
                height: 44,
                child: FilledButton(
                  onPressed: joinEnabled ? widget.onJoin : null,
                  style: FilledButton.styleFrom(
                    backgroundColor: const Color(0xff2f6b4e),
                    foregroundColor: Colors.white,
                    disabledBackgroundColor: Colors.white12,
                    padding: const EdgeInsets.symmetric(horizontal: 14),
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(10),
                    ),
                  ),
                  child: const Text(
                    'ဝင်မည်',
                    style: TextStyle(fontWeight: FontWeight.w800),
                  ),
                ),
              ),
            ],
          ),
          if (widget.extras != null) ...[
            const SizedBox(height: 8),
            widget.extras!,
          ],
        ],
      ),
    );
  }
}

class GameRoomSectionTitle extends StatelessWidget {
  const GameRoomSectionTitle(this.text, {super.key});
  final String text;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.fromLTRB(2, 10, 2, 6),
    child: Row(
      children: [
        Container(
          width: 3,
          height: 12,
          margin: const EdgeInsets.only(right: 8),
          decoration: BoxDecoration(
            color: const Color(0xffc9a227),
            borderRadius: BorderRadius.circular(2),
          ),
        ),
        Text(
          text,
          style: TextStyle(
            color: Colors.white.withValues(alpha: .88),
            fontWeight: FontWeight.w700,
            fontSize: 12.5,
            letterSpacing: .2,
          ),
        ),
      ],
    ),
  );
}

/// Compact landscape room card — public thumbnail / private people badge.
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
    this.privateAccent,
    this.pulsePeople = true,
  });

  final String title;
  final String subtitle;
  final VoidCallback? onTap;
  final bool publicRoom;
  final Widget? trailing;
  final bool enabled;
  final Color tint;

  /// When set, private rooms use this instead of the default gold.
  final Color? privateAccent;

  /// Reserved; private tiles always play a people-badge entrance pulse.
  final bool pulsePeople;

  @override
  Widget build(BuildContext context) {
    final radius = BorderRadius.circular(12);
    // Gold private / green public — same house look across Shan, Big2, Boogyi, Russian, Rummy.
    final accent = publicRoom
        ? tint
        : (privateAccent ?? const Color(0xffc9a227));
    final peopleBadge = Container(
      width: 34,
      height: 34,
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(9),
        color: publicRoom
            ? Colors.black.withValues(alpha: .2)
            : accent.withValues(alpha: .55),
        border: Border.all(color: Colors.white.withValues(alpha: .14)),
      ),
      clipBehavior: Clip.antiAlias,
      child: publicRoom
          ? gameAsset(GameRoomsShell.publicIcon, fit: BoxFit.cover)
          : Icon(
              Icons.groups_rounded,
              color: Color.lerp(Colors.white, accent, .15) ?? Colors.white,
              size: 18,
            ),
    );
    return Opacity(
      opacity: enabled ? 1 : 0.42,
      child: Material(
        color: Colors.transparent,
        child: InkWell(
          onTap: enabled ? onTap : null,
          borderRadius: radius,
          child: Ink(
            decoration: BoxDecoration(
              borderRadius: radius,
              border: Border.all(color: accent.withValues(alpha: .42)),
              gradient: LinearGradient(
                begin: Alignment.topLeft,
                end: Alignment.bottomRight,
                colors: [
                  accent.withValues(alpha: .26),
                  const Color(0xff0e2219),
                  const Color(0xff132a20),
                ],
              ),
              boxShadow: [
                BoxShadow(
                  color: Colors.black.withValues(alpha: .28),
                  blurRadius: 8,
                  offset: const Offset(0, 3),
                ),
              ],
            ),
            child: Padding(
              padding: const EdgeInsets.fromLTRB(8, 8, 8, 7),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    children: [
                      if (!publicRoom)
                        TweenAnimationBuilder<double>(
                          tween: Tween(begin: 0, end: 1),
                          duration: const Duration(milliseconds: 650),
                          curve: Curves.easeOutBack,
                          builder: (context, t, child) => Transform.scale(
                            scale: .72 + .28 * t,
                            child: child,
                          ),
                          child: peopleBadge,
                        )
                      else
                        peopleBadge,
                      const Spacer(),
                      if (trailing != null) trailing!,
                      if (trailing == null && enabled)
                        Icon(
                          Icons.north_east_rounded,
                          size: 14,
                          color: Colors.white.withValues(alpha: .4),
                        ),
                    ],
                  ),
                  const Spacer(),
                  Text(
                    title,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                      color: Colors.white,
                      fontWeight: FontWeight.w800,
                      fontSize: 12,
                      height: 1.15,
                    ),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    subtitle,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      color: Colors.white.withValues(alpha: .62),
                      fontSize: 9.5,
                      height: 1.2,
                    ),
                  ),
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
  const GameRoomGridEmpty({
    super.key,
    required this.title,
    required this.subtitle,
    this.publicRoom = false,
  });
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

/// Scrollable landscape lobby: inline create/join header + dense room cards.
class GameRoomLobbyScroll extends StatelessWidget {
  const GameRoomLobbyScroll({super.key, required this.sections, this.header});

  final Widget? header;
  final List<(String title, List<Widget> tiles)> sections;

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(
      builder: (context, constraints) {
        final w = constraints.maxWidth;
        final roomCross = w >= 1100
            ? 6
            : w >= 900
            ? 5
            : w >= 700
            ? 4
            : 3;
        return CustomScrollView(
          keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
          slivers: [
            if (header != null)
              SliverPadding(
                padding: const EdgeInsets.fromLTRB(12, 8, 12, 4),
                sliver: SliverToBoxAdapter(child: header),
              ),
            // Only render sections that have rooms — empty user-created lists stay hidden.
            for (final section in sections.where((s) => s.$2.isNotEmpty)) ...[
              SliverPadding(
                padding: const EdgeInsets.fromLTRB(12, 2, 12, 0),
                sliver: SliverToBoxAdapter(
                  child: GameRoomSectionTitle(section.$1),
                ),
              ),
              SliverPadding(
                padding: const EdgeInsets.fromLTRB(12, 0, 12, 10),
                sliver: SliverGrid(
                  gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
                    crossAxisCount: roomCross,
                    mainAxisSpacing: 8,
                    crossAxisSpacing: 8,
                    mainAxisExtent: 88,
                  ),
                  delegate: SliverChildListDelegate(section.$2),
                ),
              ),
            ],
          ],
        );
      },
    );
  }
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
