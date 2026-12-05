import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';
import 'package:share_plus/share_plus.dart';

import '../services/api.dart';
import '../services/format.dart';
import '../services/session.dart';
import '../widgets/common.dart';
import 'qr_scan_screen.dart';

// ဂိမ်းပွိုင့် ကဒ် — the admin prints a run of codes with their QR, sells the cards for cash, and the
// buyer loads the points in the app by scanning the QR or typing the code. The code on the card is
// the whole secret, so a card that goes missing is cancelled here and then pays nobody.
// The same page lives in the web dashboard (#/game-point-vouchers); both read one API.
class GamePointVouchersScreen extends StatefulWidget {
  const GamePointVouchersScreen({super.key});

  @override
  State<GamePointVouchersScreen> createState() => _GamePointVouchersScreenState();
}

const _statuses = <String, (String, Color)>{
  'active': ('မရောင်းရသေး', Color(0xFF059669)),
  'redeemed': ('ရောင်းပြီး / သုံးပြီး', Color(0xFF64748B)),
  'void': ('ပယ်ဖျက်ပြီး', Color(0xFFDC2626)),
};

// The server sends each card's QR as a data URL, so the bytes are already here: they paint the
// preview, and they are what gets written to a file to send in a chat.
Uint8List? _qrBytes(Object? dataUrl) {
  final text = '$dataUrl';
  final comma = text.indexOf(',');
  if (!text.startsWith('data:image') || comma < 0) return null;
  try {
    return base64Decode(text.substring(comma + 1));
  } catch (_) {
    return null;
  }
}

ImageProvider? _qrImage(Object? dataUrl) {
  final bytes = _qrBytes(dataUrl);
  return bytes == null ? null : MemoryImage(bytes);
}

class _GamePointVouchersScreenState extends State<GamePointVouchersScreen> {
  final _loader = GlobalKey<LoaderState<Map<String, dynamic>>>();
  String status = '';
  String batch = '';
  String search = '';
  bool busy = false;

  Future<Map<String, dynamic>> _load() async {
    final query = <String, String>{
      if (status.isNotEmpty) 'status': status,
      if (batch.isNotEmpty) 'batch': batch,
      if (search.isNotEmpty) 'search': search,
    };
    final path = query.isEmpty
        ? '/game-point-vouchers'
        : '/game-point-vouchers?${query.entries.map((e) => '${e.key}=${Uri.encodeQueryComponent(e.value)}').join('&')}';
    return Map<String, dynamic>.from(await Api.instance.get(path) as Map);
  }

  void _say(String message) {
    if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(message)));
  }

  // A new run. The codes exist only once the server has written them, so the cards shown are the
  // ones that came back — never the ones that were asked for.
  Future<void> _printRun() async {
    final points = TextEditingController(text: '1000');
    final quantity = TextEditingController(text: '10');
    final price = TextEditingController();
    final batchName = TextEditingController(text: batch);
    final note = TextEditingController();
    DateTime? expires;

    final created = await showDialog<List<dynamic>>(
      context: context,
      builder: (ctx) => StatefulBuilder(builder: (ctx, refresh) {
        Future<void> submit() async {
          final cards = int.tryParse(quantity.text.trim());
          final value = int.tryParse(points.text.trim());
          final sell = price.text.trim().isEmpty ? null : int.tryParse(price.text.trim());
          if (value == null || value <= 0 || cards == null || cards < 1 || cards > 200 || (price.text.trim().isNotEmpty && (sell == null || sell < 0))) {
            ScaffoldMessenger.of(ctx).showSnackBar(const SnackBar(content: Text('ပွိုင့်၊ အရေအတွက် (၁–၂၀၀) နှင့် ရောင်းဘေးကို မှန်ကန်စွာ ထည့်ပါ')));
            return;
          }
          try {
            final result = await Api.instance.post('/game-point-vouchers', {
              'points': value,
              'quantity': cards,
              'price': ?sell,
              if (batchName.text.trim().isNotEmpty) 'batch': batchName.text.trim(),
              if (note.text.trim().isNotEmpty) 'note': note.text.trim(),
              if (expires != null) 'expires_at': expires!.toIso8601String().substring(0, 10),
            }) as Map;
            if (ctx.mounted) Navigator.pop(ctx, result['vouchers'] as List);
          } catch (e) {
            if (ctx.mounted) ScaffoldMessenger.of(ctx).showSnackBar(SnackBar(content: Text('$e')));
          }
        }

        return AlertDialog(
          title: const Text('ကဒ်အသစ် ထုတ်မည်'),
          content: SingleChildScrollView(
            child: Column(mainAxisSize: MainAxisSize.min, children: [
              TextField(controller: points, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'ကဒ်တစ်ခု၏ ပွိုင့်')),
              TextField(controller: quantity, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'ကဒ် အရေအတွက် (၁–၂၀၀)')),
              TextField(controller: price, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'ရောင်းဘေး (ကျပ်) — မလိုပါက ကွက်လပ်')),
              TextField(controller: batchName, maxLength: 40, decoration: const InputDecoration(labelText: 'အသုတ် (ဥပမာ DEC-A)')),
              TextField(controller: note, maxLength: 255, decoration: const InputDecoration(labelText: 'မှတ်ချက်')),
              ListTile(
                contentPadding: EdgeInsets.zero,
                title: Text(expires == null ? 'သက်တမ်း မကုန်' : 'သက်တမ်းကုန် ${expires!.toIso8601String().substring(0, 10)}'),
                trailing: const Icon(Icons.event),
                onTap: () async {
                  final now = DateTime.now();
                  final picked = await showDatePicker(context: ctx, initialDate: expires ?? now.add(const Duration(days: 180)), firstDate: now, lastDate: now.add(const Duration(days: 3650)));
                  refresh(() => expires = picked ?? expires);
                },
              ),
            ]),
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('မလုပ်တော့')),
            FilledButton(onPressed: submit, child: const Text('ထုတ်မည်')),
          ],
        );
      }),
    );
    if (created == null || !mounted) return;
    _say('ကဒ် ${created.length} ခု ထုတ်ပြီးပါပြီ');
    await _loader.currentState?.reload();
    if (mounted) await _showRun(created);
  }

  // The printed run, so the counter can scan or photograph the cards straight away.
  Future<void> _showRun(List<dynamic> cards) => showDialog<void>(
    context: context,
    builder: (ctx) => AlertDialog(
      title: Text('ထုတ်ပြီး ကဒ် ${cards.length} ခု'),
      content: SizedBox(
        width: 360,
        child: ListView(shrinkWrap: true, children: [
          for (final card in cards.cast<Map>())
            ListTile(
              leading: _qrImage(card['qr']) == null ? const Icon(Icons.qr_code_2) : Image(image: _qrImage(card['qr'])!, width: 54, height: 54, filterQuality: FilterQuality.none),
              title: Text('${card['code']}', style: const TextStyle(fontFamily: 'monospace', letterSpacing: 1)),
              subtitle: Text('${asInt(card['points'])} ပွိုင့်${card['price'] == null ? '' : ' · ${asInt(card['price'])} ကျပ်'}'),
              onTap: () => _showCard(asInt(card['id'])),
            ),
        ]),
      ),
      actions: [
        TextButton(
          onPressed: () => _shareRunImages(cards),
          child: const Text('QR ပုံများ ပို့'),
        ),
        TextButton(
          onPressed: () => SharePlus.instance.share(ShareParams(text: cards.cast<Map>().map((card) => '${card['code']}  ${asInt(card['points'])} ပွိုင့်').join('\n'))),
          child: const Text('ကုဒ်များ Share'),
        ),
        FilledButton(onPressed: () => Navigator.pop(ctx), child: const Text('ပြီးပါပြီ')),
      ],
    ),
  );

  // One card, big enough for a buyer to scan off the screen.
  Future<void> _showCard(int id) async {
    Map<String, dynamic> card;
    try {
      card = Map<String, dynamic>.from(await Api.instance.get('/game-point-vouchers/$id') as Map);
    } catch (e) {
      _say('$e');
      return;
    }
    if (!mounted) return;
    final image = _qrImage(card['qr']);
    final code = '${card['code']}';
    final look = _statuses['${card['status']}'] ?? ('${card['status']}', Colors.grey);
    await showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('ဂိမ်းပွိုင့် ကဒ်'),
        content: SingleChildScrollView(
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            if (image != null) Image(image: image, width: 260, height: 260, filterQuality: FilterQuality.none),
            const SizedBox(height: 8),
            SelectableText(code, style: const TextStyle(fontFamily: 'monospace', fontSize: 20, letterSpacing: 2)),
            const SizedBox(height: 4),
            Text('${asInt(card['points'])} ပွိုင့်${card['price'] == null ? '' : '  ·  ${asInt(card['price'])} ကျပ်'}', style: Theme.of(ctx).textTheme.titleMedium),
            Text(look.$1, style: TextStyle(color: look.$2, fontWeight: FontWeight.bold)),
            if (card['batch'] != null) Text('အသုတ် ${card['batch']}'),
            if (card['expires_at'] != null) Text('သက်တမ်းကုန် ${card['expires_at']}'),
            if (card['redeemed_by_username'] != null) Text('သုံးသူ ${card['redeemed_by_username']} • ${dateTime(card['redeemed_at'])}'),
          ]),
        ),
        actions: [
          TextButton(
            onPressed: () {
              Clipboard.setData(ClipboardData(text: code));
              _say('ကုဒ် ကော်ပီကူးပြီး');
            },
            child: const Text('ကုဒ် ကော်ပီ'),
          ),
          TextButton(
            onPressed: () => _shareImage(card),
            child: const Text('QR ပုံ ပို့'),
          ),
          TextButton(
            onPressed: () => SharePlus.instance.share(ShareParams(text: '$code\n${asInt(card['points'])} ပွိုင့်')),
            child: const Text('ကုဒ် Share'),
          ),
          if (card['status'] == 'active')
            TextButton(
              onPressed: () async {
                Navigator.pop(ctx);
                await _cancel(card);
              },
              child: const Text('ပယ်ဖျက်မည်', style: TextStyle(color: Color(0xFFDC2626))),
            ),
          FilledButton(onPressed: () => Navigator.pop(ctx), child: const Text('ပိတ်မည်')),
        ],
      ),
    );
  }

  // The QR as an image file: Viber, Messenger, mail — whatever the phone's share sheet offers. The
  // file is written to this app's own temp folder, so nothing is left in the gallery.
  Future<void> _shareImage(Map card) async {
    final bytes = _qrBytes(card['qr']);
    if (bytes == null) {
      _say('QR ပုံ မရပါ');
      return;
    }
    try {
      final folder = await Directory.systemTemp.createTemp('point-card');
      final file = File('${folder.path}/${card['code']}.png');
      await file.writeAsBytes(bytes);
      await SharePlus.instance.share(ShareParams(
        files: [XFile(file.path, mimeType: 'image/png', name: '${card['code']}.png')],
        text: '${card['code']}  ${asInt(card['points'])} ပွိုင့်',
      ));
    } catch (e) {
      _say('$e');
    }
  }

  // From the list, where the row carries no image yet: read the card, then send its QR.
  Future<void> _shareCard(int id) async {
    try {
      final card = Map<String, dynamic>.from(await Api.instance.get('/game-point-vouchers/$id') as Map);
      await _shareImage(card);
    } catch (e) {
      _say('$e');
    }
  }

  // A whole run as images, for sending a shop its sheet of cards at once.
  Future<void> _shareRunImages(List<dynamic> cards) async {
    final files = <XFile>[];
    try {
      final folder = await Directory.systemTemp.createTemp('point-cards');
      for (final card in cards.cast<Map>()) {
        final bytes = _qrBytes(card['qr']);
        if (bytes == null) continue;
        final file = File('${folder.path}/${card['code']}.png');
        await file.writeAsBytes(bytes);
        files.add(XFile(file.path, mimeType: 'image/png', name: '${card['code']}.png'));
      }
      if (files.isEmpty) {
        _say('QR ပုံ မရပါ');
        return;
      }
      await SharePlus.instance.share(ShareParams(files: files, text: 'ဂိမ်းပွိုင့် ကဒ် ${files.length} ခု'));
    } catch (e) {
      _say('$e');
    }
  }

  Future<void> _cancel(Map card) async {
    if (!await confirm(context, 'ကဒ် ပယ်ဖျက်မည်',
        message: '${card['code']} ကို ပယ်ဖျက်မလား။ ပယ်ဖျက်ပြီးလျှင် ထိုကဒ်ဖြင့် ပွိုင့် ဖြည့်လို့ ရမည်မဟုတ်ပါ။', ok: 'ပယ်ဖျက်မည်', danger: true)) {
      return;
    }
    setState(() => busy = true);
    try {
      await Api.instance.post('/game-point-vouchers/${asInt(card['id'])}/void', {});
      _say('ကဒ် ပယ်ဖျက်ပြီးပါပြီ');
      await _loader.currentState?.reload();
    } catch (e) {
      _say('$e');
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  // Reads a card's QR — with the camera or out of a picture — and looks that card up, so a card a
  // customer brings can be checked (unsold, used, cancelled) without typing its code.
  Future<void> _scan() async {
    final code = await Navigator.of(context).push<String>(MaterialPageRoute(builder: (_) => const QrScanScreen()));
    if (code == null || !mounted) return;
    setState(() { search = code; status = ''; batch = ''; });
    await _loader.currentState?.reload();
    if (!mounted) return;
    final found = (_loader.currentState?.data?['vouchers'] as List? ?? const []).cast<Map>();
    if (found.length == 1) {
      await _showCard(asInt(found.first['id']));
    } else if (found.isEmpty) {
      _say('ဤကုဒ်ဖြင့် ကဒ် မတွေ့ပါ — သင်ထုတ်ထားသော ကဒ်များကိုသာ ရှာနိုင်သည်');
    }
  }

  Future<void> _find() async {
    final controller = TextEditingController(text: search);
    final value = await showDialog<String>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('ကဒ် ကုဒ် ရှာမည်'),
        content: TextField(controller: controller, autofocus: true, textCapitalization: TextCapitalization.characters,
          decoration: const InputDecoration(labelText: 'ကုဒ် (GP-XXXX-XXXX-XXXX)')),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, ''), child: const Text('ဖျက်မည်')),
          FilledButton(onPressed: () => Navigator.pop(ctx, controller.text.trim()), child: const Text('ရှာမည်')),
        ],
      ),
    );
    if (value == null || !mounted) return;
    setState(() => search = value);
    await _loader.currentState?.reload();
  }

  @override
  Widget build(BuildContext context) {
    final session = context.watch<Session>();
    return Scaffold(
      appBar: AppBar(
        title: const Text('ဂိမ်းပွိုင့် ကဒ်များ'),
        actions: [
          IconButton(onPressed: _scan, icon: const Icon(Icons.qr_code_scanner), tooltip: 'QR ဖတ်၍ ကဒ် စစ်မည်'),
          IconButton(onPressed: _find, icon: const Icon(Icons.search), tooltip: 'ကုဒ် ရှာမည်'),
          IconButton(onPressed: busy ? null : _printRun, icon: const Icon(Icons.add_card), tooltip: 'ကဒ်အသစ် ထုတ်မည်'),
        ],
      ),
      body: Loader<Map<String, dynamic>>(
        key: _loader,
        load: _load,
        builder: (context, data, reload) {
          final vouchers = (data['vouchers'] as List? ?? const []).cast<Map>();
          final totals = Map<String, dynamic>.from(data['totals'] as Map? ?? const {});
          final batches = (data['batches'] as List? ?? const []).cast<Map>();
          return ContentWidth(
            child: ListView(padding: const EdgeInsets.all(12), children: [
              SectionCard(
                title: 'ကဒ် စာရင်းချုပ်',
                children: [
                  Text('မရောင်းရသေး ${asInt(totals['active'])} ကဒ် · ${session.money(asInt(totals['active_points']))} ပွိုင့်'),
                  Text('ရောင်းပြီး ${asInt(totals['redeemed'])} ကဒ် · ${session.money(asInt(totals['redeemed_points']))} ပွိုင့်'),
                  Text('ပယ်ဖျက်ပြီး ${asInt(totals['void'])} ကဒ်'),
                  Text('ကဒ်ပေါ်ပါဘေးဖြင့် — မရောင်းရသေး ${session.money(asInt(totals['active_price']))} ကျပ် · ရရှိပြီး ${session.money(asInt(totals['redeemed_price']))} ကျပ်'),
                ],
              ),
              Wrap(spacing: 8, children: [
                for (final entry in [('', 'အားလုံး'), ('active', 'မရောင်းရသေး'), ('redeemed', 'ရောင်းပြီး'), ('void', 'ပယ်ဖျက်')])
                  ChoiceChip(
                    label: Text(entry.$2),
                    selected: status == entry.$1,
                    onSelected: (_) async {
                      setState(() => status = entry.$1);
                      await reload();
                    },
                  ),
              ]),
              if (batches.isNotEmpty)
                Padding(
                  padding: const EdgeInsets.only(top: 8),
                  child: DropdownButtonFormField<String>(
                    initialValue: batches.any((row) => '${row['batch']}' == batch) ? batch : '',
                    decoration: const InputDecoration(labelText: 'အသုတ်'),
                    items: [
                      const DropdownMenuItem(value: '', child: Text('အသုတ် အားလုံး')),
                      for (final row in batches) DropdownMenuItem(value: '${row['batch']}', child: Text('${row['batch']} (${asInt(row['cards'])})')),
                    ],
                    onChanged: (value) async {
                      setState(() => batch = value ?? '');
                      await reload();
                    },
                  ),
                ),
              if (search.isNotEmpty)
                Padding(
                  padding: const EdgeInsets.only(top: 8),
                  child: InputChip(
                    label: Text('ရှာမှု: $search'),
                    onDeleted: () async {
                      setState(() => search = '');
                      await reload();
                    },
                  ),
                ),
              const SizedBox(height: 8),
              if (vouchers.isEmpty)
                const Padding(padding: EdgeInsets.only(top: 24), child: Text('ကဒ် မထုတ်ရသေးပါ', textAlign: TextAlign.center))
              else
                for (final card in vouchers)
                  Card(
                    child: ListTile(
                      leading: const Icon(Icons.qr_code_2, size: 32),
                      title: Text('${card['code']}', style: const TextStyle(fontFamily: 'monospace', letterSpacing: 1)),
                      subtitle: Text([
                        '${session.money(asInt(card['points']))} ပွိုင့်',
                        if (card['price'] != null) '${session.money(asInt(card['price']))} ကျပ်',
                        if (card['batch'] != null) '${card['batch']}',
                        dateTime(card['created_at']),
                        if (card['redeemed_by_username'] != null) 'သုံးသူ ${card['redeemed_by_username']}',
                      ].join(' · ')),
                      trailing: Row(mainAxisSize: MainAxisSize.min, children: [
                        Text(
                          (_statuses['${card['status']}'] ?? ('${card['status']}', Colors.grey)).$1,
                          style: TextStyle(color: (_statuses['${card['status']}'] ?? ('', Colors.grey)).$2, fontWeight: FontWeight.bold),
                        ),
                        IconButton(
                          tooltip: 'QR ပုံ ပို့',
                          icon: const Icon(Icons.image_outlined),
                          onPressed: () => _shareCard(asInt(card['id'])),
                        ),
                      ]),
                      onTap: () => _showCard(asInt(card['id'])),
                    ),
                  ),
            ]),
          );
        },
      ),
    );
  }
}
