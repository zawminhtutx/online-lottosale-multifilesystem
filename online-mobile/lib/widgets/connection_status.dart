import 'package:flutter/material.dart';

import '../services/api.dart';

/// What the line is doing, over every screen (wired in main.dart). A screen whose request failed
/// keeps its last good view, which on a dropped line is indistinguishable from an app that has
/// stopped: this says which of the two it is.
///
/// It appears only when the line is actually down. A request still on its way says nothing — a slow
/// answer is not a dropped line, and a circle spinning over the game table read as a stuck app. It
/// is only ever a word on top of the screen: taps go through it, and nothing is blocked.
class ConnectionStatus extends StatefulWidget {
  const ConnectionStatus({super.key});

  @override
  State<ConnectionStatus> createState() => _ConnectionStatusState();
}

class _ConnectionStatusState extends State<ConnectionStatus> {
  Api get _api => Api.instance;

  @override
  void initState() {
    super.initState();
    _api.offline.addListener(_lineChanged);
  }

  @override
  void dispose() {
    _api.offline.removeListener(_lineChanged);
    super.dispose();
  }

  void _lineChanged() {
    if (mounted) setState(() {});
  }

  @override
  Widget build(BuildContext context) {
    if (!_api.offline.value) return const SizedBox.shrink();
    return IgnorePointer(
      child: Directionality(
        textDirection: TextDirection.ltr,
        child: Padding(
          padding: const EdgeInsets.only(top: 6),
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
            decoration: BoxDecoration(
              color: const Color(0xf2991b1b),
              borderRadius: BorderRadius.circular(20),
              boxShadow: const [
                BoxShadow(color: Colors.black26, blurRadius: 6),
              ],
            ),
            child: const Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                SizedBox(
                  width: 14,
                  height: 14,
                  child: CircularProgressIndicator(
                    strokeWidth: 2,
                    color: Colors.white,
                  ),
                ),
                SizedBox(width: 9),
                Text(
                  'Internet မရှိပါ — ပြန်ချိတ်နေသည်…',
                  style: TextStyle(
                    color: Colors.white,
                    fontSize: 12.5,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
