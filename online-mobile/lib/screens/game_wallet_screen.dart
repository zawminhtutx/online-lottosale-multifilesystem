import 'dart:math';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';
import '../services/api.dart';
import '../services/session.dart';
import 'game_assets.dart';
import 'game_rooms_shell.dart';
import 'qr_scan_screen.dart';

class GameWalletScreen extends StatefulWidget {
  const GameWalletScreen({super.key});
  @override
  State<GameWalletScreen> createState() => _GameWalletScreenState();
}

class _GameWalletScreenState extends State<GameWalletScreen> {
  final points = TextEditingController();
  final cardCode = TextEditingController();
  final cashoutPoints = TextEditingController();
  Map? wallet;
  bool busy = false;
  String? error, requestId;
  int? requestPoints;
  String? cardRequestId, cardRequestCode;
  String? cashoutRequestId;
  int? cashoutRequested;

  static const _buyIcon = 'assets/games/buy_points.jpg';
  static const _cashIcon = 'assets/games/cashout_points.jpg';
  static const _qrIcon = 'assets/games/qr_card.jpg';

  String _localTime(Object? value) {
    final raw = '$value';
    final parsed = DateTime.tryParse(
      '${raw.replaceFirst(' ', 'T')}Z',
    )?.toLocal();
    if (parsed == null) return raw;
    String two(int n) => n.toString().padLeft(2, '0');
    return '${parsed.year}-${two(parsed.month)}-${two(parsed.day)} ${two(parsed.hour)}:${two(parsed.minute)}:${two(parsed.second)}';
  }

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    points.dispose();
    cardCode.dispose();
    cashoutPoints.dispose();
    super.dispose();
  }

  int get _perPoint => (wallet?['currency_per_point'] as num?)?.toInt() ?? 100;
  int get _cashoutFeePercent =>
      (wallet?['cashout_fee_percent'] as num?)?.toInt() ?? 5;
  int get _pointBalance => (wallet?['balance'] as num?)?.toInt() ?? 0;

  Future<void> _load() async {
    try {
      final data = await Api.instance.get('/game-wallet') as Map;
      if (mounted)
        setState(() {
          wallet = data;
          error = null;
        });
    } catch (e) {
      if (mounted) setState(() => error = '$e');
    }
  }

  Future<void> _buy() async {
    final amount = int.tryParse(points.text.trim());
    if (amount == null || amount <= 0 || amount > 90071992547409) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('ဝယ်မည့် ပွိုင့်ကို ကိန်းပြည့်ထည့်ပါ')),
      );
      return;
    }
    if (requestPoints != amount) {
      final random = Random.secure();
      requestId =
          'points_${List.generate(32, (_) => random.nextInt(16).toRadixString(16)).join()}';
      requestPoints = amount;
    }
    setState(() => busy = true);
    try {
      await Api.instance.post('/game-wallet/purchase', {
        'points': amount,
        'request_id': requestId,
      });
      requestId = null;
      requestPoints = null;
      if (!mounted) return;
      points.clear();
      await context.read<Session>().refresh();
      await _load();
      if (mounted)
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Game point ဝယ်ပြီးပါပြီ')),
        );
    } catch (e) {
      if (mounted)
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text('$e')));
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> _cashout() async {
    final amount = int.tryParse(cashoutPoints.text.trim());
    if (amount == null || amount <= 0) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('ပြန်လဲမည့် ပွိုင့်ကို ကိန်းပြည့်ထည့်ပါ')),
      );
      return;
    }
    if (amount > _pointBalance) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('ပွိုင့် လက်ကျန် မလုံလောက်ပါ')),
      );
      return;
    }
    final gross = amount * _perPoint;
    final fee = gross * _cashoutFeePercent ~/ 100;
    final agreed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('ပွိုင့် → ငွေ ပြန်လဲမည်'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text('ပြန်လဲမည့် ပွိုင့်: $amount'),
            Text(
              'ပွိုင့် ၁ = $_perPoint ကျပ် — စုစုပေါင်း ${context.read<Session>().money(gross)} ကျပ်',
            ),
            Text(
              'ပြောင်းရွှေ့ခ $_cashoutFeePercent% = ${context.read<Session>().money(fee)} ကျပ်',
            ),
            const SizedBox(height: 6),
            Text(
              '2D/3D wallet သို့ ထည့်မည်: ${context.read<Session>().money(gross - fee)} ကျပ်',
              style: const TextStyle(fontWeight: FontWeight.bold),
            ),
          ],
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('မလုပ်တော့'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('ပြန်လဲမည်'),
          ),
        ],
      ),
    );
    if (agreed != true || !mounted) return;
    if (cashoutRequested != amount) {
      final random = Random.secure();
      cashoutRequestId =
          'cashout_${List.generate(32, (_) => random.nextInt(16).toRadixString(16)).join()}';
      cashoutRequested = amount;
    }
    setState(() => busy = true);
    try {
      final result =
          await Api.instance.post('/game-wallet/cashout', {
                'points': amount,
                'request_id': cashoutRequestId,
              })
              as Map;
      cashoutRequestId = null;
      cashoutRequested = null;
      if (!mounted) return;
      cashoutPoints.clear();
      await context.read<Session>().refresh();
      await _load();
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              'ပွိုင့် ${result['points']} → ${result['credited']} ကျပ် ထည့်ပြီးပါပြီ (ပြောင်းရွှေ့ခ ${result['fee']} ကျပ်)',
            ),
          ),
        );
      }
    } catch (e) {
      if (mounted)
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text('$e')));
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> _scan() async {
    final code = await Navigator.of(
      context,
    ).push<String>(MaterialPageRoute(builder: (_) => const QrScanScreen()));
    if (code == null || !mounted) return;
    SystemChrome.setPreferredOrientations([
      DeviceOrientation.landscapeLeft,
      DeviceOrientation.landscapeRight,
    ]);
    cardCode.text = code;
    await _redeem();
  }

  Future<void> _redeem() async {
    final code = cardCode.text.trim().toUpperCase();
    if (code.length < 6) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('ကဒ်ပေါ်ပါ ကုဒ်ကို ထည့်ပါ (ဥပမာ GP-XXXX-XXXX-XXXX)'),
        ),
      );
      return;
    }
    if (cardRequestCode != code) {
      final random = Random.secure();
      cardRequestId =
          'card_${List.generate(32, (_) => random.nextInt(16).toRadixString(16)).join()}';
      cardRequestCode = code;
    }
    setState(() => busy = true);
    try {
      final result =
          await Api.instance.post('/game-wallet/redeem', {
                'code': code,
                'request_id': cardRequestId,
              })
              as Map;
      cardRequestId = null;
      cardRequestCode = null;
      if (!mounted) return;
      cardCode.clear();
      await context.read<Session>().refresh();
      await _load();
      if (mounted)
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text('ကဒ်မှ ${result['points']} point ဖြည့်ပြီးပါပြီ'),
          ),
        );
    } catch (e) {
      if (mounted)
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text('$e')));
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  InputDecoration _field(String label, {String? hint}) => InputDecoration(
    labelText: label,
    hintText: hint,
    labelStyle: TextStyle(color: Colors.white.withValues(alpha: .75)),
    hintStyle: TextStyle(color: Colors.white.withValues(alpha: .4)),
    filled: true,
    fillColor: Colors.white.withValues(alpha: .06),
    enabledBorder: OutlineInputBorder(
      borderRadius: BorderRadius.circular(12),
      borderSide: BorderSide(color: Colors.white.withValues(alpha: .18)),
    ),
    focusedBorder: OutlineInputBorder(
      borderRadius: BorderRadius.circular(12),
      borderSide: const BorderSide(color: Color(0xff34d399)),
    ),
  );

  @override
  Widget build(BuildContext context) {
    final money = context.watch<Session>().money;
    final buyAmount = int.tryParse(points.text);
    final cashAmount = int.tryParse(cashoutPoints.text);

    return GameRoomsShell(
      title: 'Game point wallet',
      portrait: false,
      leaveMessage: 'Point wallet မှ ထွက်မည်။',
      actions: [
        IconButton(
          onPressed: busy ? null : _load,
          icon: const Icon(Icons.refresh),
          color: Colors.white,
        ),
      ],
      body: wallet == null && error == null
          ? const Center(child: CircularProgressIndicator(color: Colors.white))
          : LayoutBuilder(
              builder: (context, constraints) {
                final wide = constraints.maxWidth >= 780;
                final panels = [
                  _Panel(
                    image: _buyIcon,
                    color: const Color(0xff176b46),
                    title: 'Point ဝယ်မည်',
                    subtitle: '2D/3D wallet ငွေ $_perPoint = ၁ point',
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        TextField(
                          controller: points,
                          style: const TextStyle(color: Colors.white),
                          keyboardType: TextInputType.number,
                          inputFormatters: [
                            FilteringTextInputFormatter.digitsOnly,
                          ],
                          onChanged: (_) => setState(() {}),
                          decoration: _field('ဝယ်မည့် point အရေအတွက်'),
                        ),
                        if (buyAmount != null &&
                            buyAmount > 0 &&
                            buyAmount <= 90071992547409)
                          Padding(
                            padding: const EdgeInsets.only(top: 8),
                            child: Text(
                              'ကုန်ကျငွေ: ${money(buyAmount * _perPoint)} ကျပ်',
                              style: TextStyle(
                                color: Colors.white.withValues(alpha: .8),
                                fontWeight: FontWeight.w600,
                              ),
                            ),
                          ),
                        const SizedBox(height: 12),
                        FilledButton(
                          onPressed: busy || wallet == null ? null : _buy,
                          style: FilledButton.styleFrom(
                            backgroundColor: const Color(0xff176b46),
                          ),
                          child: const Text('Game point ဝယ်မည်'),
                        ),
                      ],
                    ),
                  ),
                  _Panel(
                    image: _cashIcon,
                    color: const Color(0xffad5b16),
                    title: 'Point → ငွေ လဲမည်',
                    subtitle: 'ပြောင်းရွှေ့ခ $_cashoutFeePercent% ဖြတ်မည်',
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        TextField(
                          controller: cashoutPoints,
                          style: const TextStyle(color: Colors.white),
                          keyboardType: TextInputType.number,
                          inputFormatters: [
                            FilteringTextInputFormatter.digitsOnly,
                          ],
                          onChanged: (_) => setState(() {}),
                          decoration: _field('ပြန်လဲမည့် point အရေအတွက်'),
                        ),
                        if (cashAmount != null && cashAmount > 0) ...[
                          Builder(
                            builder: (_) {
                              final gross = cashAmount * _perPoint;
                              final fee = gross * _cashoutFeePercent ~/ 100;
                              final over = cashAmount > _pointBalance;
                              return Padding(
                                padding: const EdgeInsets.only(top: 8),
                                child: Text(
                                  over
                                      ? 'ပွိုင့် လက်ကျန် $_pointBalance သာ ရှိပါသည်'
                                      : '${money(gross)} − ခ ${money(fee)} = ${money(gross - fee)} ကျပ်',
                                  style: TextStyle(
                                    fontWeight: FontWeight.w700,
                                    color: over
                                        ? const Color(0xfffca5a5)
                                        : Colors.white.withValues(alpha: .85),
                                  ),
                                ),
                              );
                            },
                          ),
                        ],
                        const SizedBox(height: 12),
                        FilledButton(
                          onPressed: busy || wallet == null ? null : _cashout,
                          style: FilledButton.styleFrom(
                            backgroundColor: const Color(0xffad5b16),
                          ),
                          child: const Text('ငွေအဖြစ် ပြန်လဲမည်'),
                        ),
                      ],
                    ),
                  ),
                  _Panel(
                    image: _qrIcon,
                    color: const Color(0xff315bbb),
                    title: 'QR / ကဒ်ဖြင့် ဖြည့်မည်',
                    subtitle: 'ကဒ်ပေါ်ပါ QR သို့မဟုတ် ကုဒ်',
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        TextField(
                          controller: cardCode,
                          style: const TextStyle(color: Colors.white),
                          textCapitalization: TextCapitalization.characters,
                          decoration: _field(
                            'ကဒ် ကုဒ်',
                            hint: 'GP-XXXX-XXXX-XXXX',
                          ),
                        ),
                        const SizedBox(height: 12),
                        Row(
                          children: [
                            Expanded(
                              child: OutlinedButton.icon(
                                onPressed: busy || wallet == null
                                    ? null
                                    : _scan,
                                style: OutlinedButton.styleFrom(
                                  foregroundColor: Colors.white,
                                  side: BorderSide(
                                    color: Colors.white.withValues(alpha: .35),
                                  ),
                                ),
                                icon: const Icon(Icons.qr_code_scanner),
                                label: const Text('QR ဖတ်မည်'),
                              ),
                            ),
                            const SizedBox(width: 8),
                            Expanded(
                              child: FilledButton(
                                onPressed: busy || wallet == null
                                    ? null
                                    : _redeem,
                                style: FilledButton.styleFrom(
                                  backgroundColor: const Color(0xff315bbb),
                                ),
                                child: const Text('ပွိုင့်ဖြည့်မည်'),
                              ),
                            ),
                          ],
                        ),
                      ],
                    ),
                  ),
                ];

                return ListView(
                  padding: const EdgeInsets.fromLTRB(12, 8, 12, 24),
                  children: [
                    if (error != null)
                      Padding(
                        padding: const EdgeInsets.only(bottom: 10),
                        child: Text(
                          'Wallet ရယူ၍မရပါ: $error',
                          style: const TextStyle(color: Color(0xfffca5a5)),
                        ),
                      ),
                    _BalanceBanner(
                      balance: wallet?['balance'],
                      perPoint: _perPoint,
                    ),
                    const SizedBox(height: 12),
                    if (wide)
                      Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          for (var i = 0; i < panels.length; i++) ...[
                            if (i > 0) const SizedBox(width: 10),
                            Expanded(child: panels[i]),
                          ],
                        ],
                      )
                    else
                      for (final panel in panels) ...[
                        panel,
                        const SizedBox(height: 10),
                      ],
                    const GameRoomSectionTitle('လတ်တလော လွှဲပြောင်းမှုများ'),
                    for (final entry
                        in (wallet?['transactions'] as List? ?? []))
                      GameRoomListCard(
                        title: '${entry['type']}  ${entry['delta']} point',
                        subtitle: _localTime(entry['created_at']),
                        trailing: Text(
                          '${entry['balance_after']}',
                          style: const TextStyle(
                            color: Colors.white70,
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                      ),
                    if ((wallet?['transactions'] as List? ?? []).isEmpty)
                      const GameRoomListCard(
                        title: 'မှတ်တမ်း မရှိသေးပါ',
                        subtitle:
                            'ဝယ်ခြင်း / လဲခြင်း / ကဒ်ဖြည့်ခြင်း ပြီးမှ ပေါ်မည်',
                      ),
                  ],
                );
              },
            ),
    );
  }
}

class _BalanceBanner extends StatelessWidget {
  const _BalanceBanner({required this.balance, required this.perPoint});
  final Object? balance;
  final int perPoint;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(16),
        gradient: const LinearGradient(
          colors: [Color(0xff1a4d38), Color(0xff10271d)],
        ),
        border: Border.all(
          color: const Color(0xff34d399).withValues(alpha: .35),
        ),
      ),
      child: Row(
        children: [
          const Icon(
            Icons.account_balance_wallet_outlined,
            color: Color(0xff34d399),
            size: 28,
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'Game point လက်ကျန်',
                  style: TextStyle(
                    color: Colors.white.withValues(alpha: .7),
                    fontSize: 12,
                  ),
                ),
                Text(
                  '${balance ?? '—'} point',
                  style: const TextStyle(
                    color: Colors.white,
                    fontWeight: FontWeight.w900,
                    fontSize: 22,
                  ),
                ),
              ],
            ),
          ),
          Text(
            '၁ point = $perPoint ကျပ်',
            style: TextStyle(
              color: Colors.white.withValues(alpha: .75),
              fontWeight: FontWeight.w600,
              fontSize: 12,
            ),
          ),
        ],
      ),
    );
  }
}

class _Panel extends StatelessWidget {
  const _Panel({
    required this.image,
    required this.color,
    required this.title,
    required this.subtitle,
    required this.child,
  });

  final String image;
  final Color color;
  final String title;
  final String subtitle;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: color.withValues(alpha: .45)),
        gradient: LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [color.withValues(alpha: .28), const Color(0xff10271d)],
        ),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              ClipRRect(
                borderRadius: BorderRadius.circular(12),
                child: gameAsset(
                  image,
                  width: 56,
                  height: 56,
                  fit: BoxFit.cover,
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      title,
                      style: const TextStyle(
                        color: Colors.white,
                        fontWeight: FontWeight.w800,
                        fontSize: 15,
                      ),
                    ),
                    Text(
                      subtitle,
                      style: TextStyle(
                        color: Colors.white.withValues(alpha: .7),
                        fontSize: 11.5,
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 12),
          child,
        ],
      ),
    );
  }
}
