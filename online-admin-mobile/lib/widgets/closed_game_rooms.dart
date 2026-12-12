import 'package:flutter/material.dart';
import '../services/api.dart';
import '../services/format.dart';
import 'common.dart';

/// Closed rooms are hidden from the admin list on deletion; game and wallet records stay intact.
class ClosedGameRooms extends StatefulWidget {
  const ClosedGameRooms({super.key, required this.game, required this.revision, this.loadRooms, this.deleteRoom});
  final String game;
  final int revision;
  final Future<List<dynamic>> Function()? loadRooms;
  final Future<void> Function(int roomId)? deleteRoom;
  @override
  State<ClosedGameRooms> createState() => _ClosedGameRoomsState();
}

class _ClosedGameRoomsState extends State<ClosedGameRooms> {
  late Future<List<dynamic>> rooms;
  bool busy = false;
  @override
  void initState() { super.initState(); _reload(); }
  @override
  void didUpdateWidget(covariant ClosedGameRooms oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.revision != widget.revision || oldWidget.game != widget.game) _reload();
  }
  void _reload() { rooms = _fetch(); }
  Future<List<dynamic>> _fetch() async => widget.loadRooms != null ? await widget.loadRooms!()
      : await Api.instance.get('/admin-game-rooms/${widget.game}/closed') as List;

  Future<void> _delete(Map room) async {
    if (!await confirm(context, 'Room စာရင်းမှ ဖျက်မည်',
      message: '#${room['id']} ကို စာရင်းမှ ဖျက်မလား? ငွေစာရင်းနှင့် ပွဲမှတ်တမ်းများ ဆက်သိမ်းထားပါမည်။',
      ok: 'ဖျက်မည်', danger: true) || !mounted) { return; }
    setState(() => busy = true);
    try {
      if (widget.deleteRoom != null) { await widget.deleteRoom!((room['id'] as num).toInt()); }
      else { await Api.instance.delete('/admin-game-rooms/${widget.game}/${room['id']}'); }
      if (mounted) { setState(_reload); snack(context, 'Room စာရင်းမှ ဖျက်ပြီးပါပြီ'); }
    } catch (e) { if (mounted) snack(context, '$e'); }
    finally { if (mounted) setState(() => busy = false); }
  }

  @override
  Widget build(BuildContext context) => Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
    const Padding(padding: EdgeInsets.fromLTRB(4, 16, 4, 6), child: Text('ပိတ်ပြီး room များ', style: TextStyle(fontWeight: FontWeight.w800))),
    FutureBuilder<List<dynamic>>(future: rooms, builder: (context, snapshot) {
      if (snapshot.hasError) return TextButton(onPressed: () => setState(_reload), child: Text('ဖတ်မရပါ: ${snapshot.error} — ပြန်စမ်းမည်'));
      if (!snapshot.hasData) return const Center(child: CircularProgressIndicator());
      final items = snapshot.data!.cast<Map>();
      if (items.isEmpty) return const Text('ပိတ်ပြီး room မရှိပါ');
      return Column(children: [for (final room in items) Card(child: ListTile(
        title: Text('#${room['id']} ${room['name'] ?? ''}'.trim()),
        subtitle: Text('${room['kind'] == 'public' ? 'အများသုံး' : 'Player room'} · ${dateTime(room['created_at'])}'),
        trailing: IconButton(tooltip: 'စာရင်းမှ ဖျက်မည်', icon: const Icon(Icons.delete_outline),
          onPressed: busy ? null : () => _delete(room)),
      ))]);
    }),
  ]);
}
