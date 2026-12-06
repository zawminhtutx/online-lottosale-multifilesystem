import 'dart:async';

import 'package:flutter/material.dart';

import '../services/api.dart';

/// What the line is doing, over every screen (wired in main.dart). A screen whose request failed
/// keeps its last good view, which on a dropped line is indistinguishable from an app that has
/// stopped: this says which of the two it is.
///
/// A loading circle appears once a request has been out for [slowAfter] without an answer — a quick
/// one never flashes it — and stays, with "Internet မရှိပါ", while the line is down. It is only ever
/// a word on top of the screen: taps go through it, and nothing is blocked.
class ConnectionStatus extends StatefulWidget {
  const ConnectionStatus({super.key, this.slowAfter = const Duration(milliseconds: 1200)});
  final Duration slowAfter;

  @override
  State<ConnectionStatus> createState() => _ConnectionStatusState();
}

class _ConnectionStatusState extends State<ConnectionStatus> {
  Timer? _slowTimer;
  bool _slow = false;

  Api get _api => Api.instance;

  @override
  void initState() {
    super.initState();
    _api.inFlight.addListener(_requestsChanged);
    _api.offline.addListener(_lineChanged);
    _requestsChanged();
  }

  @override
  void dispose() {
    _slowTimer?.cancel();
    _api.inFlight.removeListener(_requestsChanged);
    _api.offline.removeListener(_lineChanged);
    super.dispose();
  }

  void _lineChanged() {
    if (mounted) setState(() {});
  }

  // The circle waits: a request answered inside slowAfter leaves the screen alone.
  void _requestsChanged() {
    final waiting = _api.inFlight.value > 0;
    if (!waiting) {
      _slowTimer?.cancel();
      _slowTimer = null;
      if (_slow && mounted) setState(() => _slow = false);
      return;
    }
    _slowTimer ??= Timer(widget.slowAfter, () {
      _slowTimer = null;
      if (_api.inFlight.value > 0 && mounted) setState(() => _slow = true);
    });
  }

  @override
  Widget build(BuildContext context) {
    final offline = _api.offline.value;
    if (!offline && !_slow) return const SizedBox.shrink();
    final text = offline ? 'Internet မရှိပါ — ပြန်ချိတ်နေသည်…' : 'ဆာဗာကို ချိတ်နေသည်…';
    return IgnorePointer(
      child: Directionality(
        textDirection: TextDirection.ltr,
        child: Padding(
          padding: const EdgeInsets.only(top: 6),
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
            decoration: BoxDecoration(
              color: offline ? const Color(0xf2991b1b) : const Color(0xe60f172a),
              borderRadius: BorderRadius.circular(20),
              boxShadow: const [BoxShadow(color: Colors.black26, blurRadius: 6)],
            ),
            child: Row(mainAxisSize: MainAxisSize.min, children: [
              const SizedBox(
                width: 14,
                height: 14,
                child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
              ),
              const SizedBox(width: 9),
              Text(text, style: const TextStyle(color: Colors.white, fontSize: 12.5, fontWeight: FontWeight.w600)),
            ]),
          ),
        ),
      ),
    );
  }
}
