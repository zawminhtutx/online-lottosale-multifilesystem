import 'dart:async';
import 'package:flutter/material.dart';

/// Short, non-blocking table feedback, shown above the playing area.
class GameMessages {
  GameMessages._(this.overlay);
  final OverlayState overlay;
  static OverlayEntry? _entry;
  static Timer? _timer;

  static GameMessages of(BuildContext context) =>
      GameMessages._(Overlay.of(context, rootOverlay: true));

  void showSnackBar(SnackBar message) {
    if (!overlay.mounted) return;
    _timer?.cancel();
    _entry?.remove();
    _entry?.dispose();
    final entry = OverlayEntry(
      builder: (context) => Positioned(
        top: MediaQuery.paddingOf(context).top + 12,
        left: 20,
        right: 20,
        child: IgnorePointer(
          child: Center(
            child: Material(
              color: Colors.transparent,
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 440),
                child: Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 16,
                    vertical: 10,
                  ),
                  decoration: BoxDecoration(
                    color: const Color(0xee202b35),
                    borderRadius: BorderRadius.circular(10),
                    boxShadow: const [
                      BoxShadow(
                        color: Colors.black38,
                        blurRadius: 8,
                        offset: Offset(0, 3),
                      ),
                    ],
                  ),
                  child: DefaultTextStyle(
                    style: const TextStyle(color: Colors.white, fontSize: 14),
                    child: message.content,
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
    _entry = entry;
    overlay.insert(entry);
    _timer = Timer(message.duration, () {
      if (identical(_entry, entry)) {
        entry.remove();
        entry.dispose();
        _entry = null;
      }
    });
  }
}
