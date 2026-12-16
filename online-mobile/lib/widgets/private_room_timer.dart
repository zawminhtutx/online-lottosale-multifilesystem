import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../services/api.dart';

class PrivateRoomTimer extends StatefulWidget {
  const PrivateRoomTimer({super.key, required this.game, required this.roomId});
  final String game;
  final int roomId;
  @override
  State<PrivateRoomTimer> createState() => _PrivateRoomTimerState();
}

class _PrivateRoomTimerState extends State<PrivateRoomTimer> {
  Timer? timer;
  int? expiry, offset;
  int price = 0, maxHours = 24, tick = 0;
  bool loading = false, prompting = false;
  final warned = <int>{};

  @override
  void initState() {
    super.initState();
    _load();
    timer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (!mounted) return;
      setState(() {
        tick++;
      });
      if (tick % 5 == 0) _load();
      _check();
    });
  }

  @override
  void dispose() {
    timer?.cancel();
    super.dispose();
  }

  Future<void> _load() async {
    if (loading) return;
    loading = true;
    try {
      final data =
          await Api.instance.get(
                '/private-room-rent/${widget.game}/rooms/${widget.roomId}',
              )
              as Map;
      if (!mounted) return;
      final next = (data['expires_at_ms'] as num?)?.toInt();
      setState(() {
        if (next != expiry) warned.clear();
        expiry = next;
        offset =
            (data['server_now_ms'] as num).toInt() -
            DateTime.now().millisecondsSinceEpoch;
        price = (data['hour_price'] as num).toInt();
        maxHours = (data['max_hours'] as num).toInt();
      });
    } catch (_) {
      /* A non-member or an old server has no timer to display. */
    } finally {
      loading = false;
    }
  }

  int get left => expiry == null
      ? 0
      : expiry! - DateTime.now().millisecondsSinceEpoch - (offset ?? 0);
  void _check() {
    if (expiry == null ||
        prompting ||
        ModalRoute.of(context)?.isCurrent != true)
      return;
    final minutes = left > 0 && left <= 300000
        ? 5
        : left > 0 && left <= 600000
        ? 10
        : 0;
    if (minutes == 0 || !warned.add(minutes)) return;
    prompting = true;
    unawaited(SystemSound.play(SystemSoundType.alert));
    unawaited(_offer(minutes));
  }

  Future<void> _offer(int minutes) async {
    final expectedExpiry = expiry!, expectedPrice = price;
    try {
      // Prefer a short hour ladder so every seated player can renew quickly.
      final hourChoices = <int>{
        for (final n in [1, 2, 3, 6, 12, maxHours])
          if (n >= 1 && n <= maxHours) n,
      }.toList()..sort();
      final hours = await showDialog<int>(
        context: context,
        builder: (ctx) => SimpleDialog(
          title: Text('အခန်းအချိန် $minutes မိနစ်ခန့် ကျန်ပါသည်'),
          children: [
            const Padding(
              padding: EdgeInsets.fromLTRB(24, 0, 24, 8),
              child: Text(
                'အခန်းဆက်ယူမှာလား?\nplayer တစ်ဦးဦး ဆက်ယူနိုင်သည်။ ဆက်ယူသူ၏ point မှ အခန်းခ နုတ်ပြီး နာရီ ထပ်ပေါင်းမည်။ မယူရင် နာရီပြည့်တာနဲ့ အခန်း ပိတ်မည်။',
              ),
            ),
            for (final n in hourChoices)
              SimpleDialogOption(
                onPressed: () => Navigator.pop(ctx, n),
                child: Text('$n နာရီ — ${n * expectedPrice} point'),
              ),
            SimpleDialogOption(
              onPressed: () => Navigator.pop(ctx),
              child: const Text('ယခုမဆက်ယူပါ'),
            ),
          ],
        ),
      );
      if (hours == null || !mounted) return;
      await Api.instance.post(
        '/private-room-rent/${widget.game}/rooms/${widget.roomId}/renew',
        {
          'hours': hours,
          'expected_price': expectedPrice,
          'expected_expiry': expectedExpiry,
        },
      );
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('အခန်းအချိန် ဆက်ယူပြီးပါပြီ')),
      );
      await _load();
    } catch (e) {
      if (mounted)
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text('$e')));
    } finally {
      prompting = false;
    }
  }

  @override
  Widget build(BuildContext context) {
    if (expiry == null) return const SizedBox.shrink();
    final seconds = left <= 0 ? 0 : (left / 1000).ceil();
    final label =
        '${seconds ~/ 3600}:${((seconds % 3600) ~/ 60).toString().padLeft(2, '0')}:${(seconds % 60).toString().padLeft(2, '0')}';
    return Material(
      color: Colors.black87,
      borderRadius: BorderRadius.circular(12),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
        child: Text(
          'အခန်း $label',
          style: const TextStyle(color: Colors.white),
        ),
      ),
    );
  }
}
