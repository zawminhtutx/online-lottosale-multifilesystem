import 'dart:async';

import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import 'package:share_plus/share_plus.dart';

import '../models/pattern_entry.dart';
import '../services/api.dart';
import '../services/format.dart';
import '../services/pattern_parser.dart';
import '../services/company.dart';
import '../services/printer_service.dart';
import '../services/responsive.dart';
import '../services/session.dart';
import '../services/slip_text.dart';
import '../services/sound_service.dart';
import '../widgets/dash_style.dart';
import '../widgets/hot_marquee.dart';
import 'pattern_keypad_sheet.dart';
import 'slips_screen.dart';

// Sale — the POS mobile app's Sale screen for one online term: the cart table (စဥ် / ဂဏန်း /
// ယူနစ် / ပြင်/ဖျက်), the pattern keypad (every POS pattern: R, P, SS, 1P, N, W, ...), and the
// total + ထိုးမည် bar. Each entry is checked with the server's dry run as it is added (unit
// break, the user's own per-number limit, balance), and the slip is saved with POST /tickets.
const _cartHeadStyle = TextStyle(
  color: Color(0xFF1E1B4B),
  fontWeight: FontWeight.w700,
  fontSize: 15,
);

class BetScreen extends StatefulWidget {
  final int termId;
  const BetScreen({super.key, required this.termId});

  @override
  State<BetScreen> createState() => _BetScreenState();
}

class _BetScreenState extends State<BetScreen> {
  Map<String, dynamic>? term;
  Map<String, dynamic>? betType; // the term's one bet type (2D or 3D)
  final List<PatternEntry> cart = [];
  final Set<PatternEntry> expandedEntries = {};
  bool loading = true;
  bool busy = false;
  String? loadError;
  bool timeExpired = false;
  bool keypadDocked = false;
  bool showDockedKeypad = false;
  Timer? _closeTimer;
  // The last saved slip — what the send icon shares.
  Map<String, dynamic>? lastTicket;

  int get digits => asInt(betType?['digits']) == 3 ? 3 : 2;
  int get unitPrice => asInt(term?['unit_price']);
  int get grandUnits =>
      cart.fold(0, (s, e) => s + e.unit.round() * e.numbers.length);
  int get grandTotal => grandUnits * unitPrice;

  @override
  void initState() {
    super.initState();
    _load();
    // Enforces the close time within 30s even if the user never leaves this screen.
    _closeTimer = Timer.periodic(
      const Duration(seconds: 30),
      (_) => _checkClosed(),
    );
  }

  @override
  void dispose() {
    _closeTimer?.cancel();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() => loading = true);
    try {
      final results = await Future.wait([
        Api.instance.get('/terms/${widget.termId}'),
        Api.instance.get('/meta'),
      ]);
      term = Map<String, dynamic>.from(results[0] as Map);
      final types = ((results[1] as Map)['bet_types'] as List)
          .map((t) => Map<String, dynamic>.from(t as Map))
          .toList();
      final want = term!['game'] == '3D' ? 3 : 2;
      betType = types.firstWhere(
        (t) => asInt(t['digits']) == want,
        orElse: () => types.first,
      );
      loadError = null;
      _checkClosed();
    } catch (e) {
      loadError = '$e';
    }
    if (mounted) setState(() => loading = false);
  }

  void _checkClosed() {
    final t = term;
    if (t == null) return;
    final expired = !isTermOpen(t);
    if (expired != timeExpired && mounted)
      setState(() => timeExpired = expired);
  }

  List<Map<String, Object>> _entries(List<PatternEntry> list) => [
    for (final e in list)
      {
        'bet_type_id': asInt(betType!['id']),
        // The server keeps the typed pattern as the group label; the numbers are sent expanded.
        'input': RegExp(r'^[0-9A-Za-z*]{1,12}$').hasMatch(e.key)
            ? e.key
            : e.numbers.first,
        'numbers': e.numbers,
        'units': e.unit.round(),
      },
  ];

  // The keypad asks before adding an entry. Only local checks here — nothing is sent to the
  // server while typing; Save sends the slip once and the server checks it then (unit break,
  // Max Unit, hot %, closed numbers, balance). [replacing] is kept for the callers' signature.
  Future<bool> _checkEntry(
    List<String> numbers,
    double unit, {
    PatternEntry? replacing,
  }) async {
    if (unit % 1 != 0) {
      _snack('ယူနစ်ကို ကိန်းပြည့်ဖြင့် ထည့်ပါ', Colors.red);
      return false;
    }
    if (timeExpired) {
      _snack(
        'ပိတ်ချိန်ရောက်ပါပြီ — ဒီအပါတ်စဥ်အတွက် မထိုးနိုင်တော့ပါ',
        Colors.red,
      );
      return false;
    }
    return true;
  }

  void _openKeypad() {
    if (timeExpired) return;
    if (keypadDocked) {
      setState(() => showDockedKeypad = true);
      return;
    }
    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      constraints: BoxConstraints(
        maxWidth: MediaQuery.of(context).size.width,
        maxHeight: MediaQuery.of(context).size.height * 0.72,
      ),
      backgroundColor: const Color(0xFFF4F3FF),
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(18)),
      ),
      builder: (ctx) => PatternKeypadSheet(
        digits: digits,
        cart: cart,
        saving: busy,
        onChanged: () => setState(() {}),
        checkBreakLimit: _checkEntry,
        onShowFullNumbers: _showFullNumbers,
        docked: false,
        onToggleDock: () {
          Navigator.pop(ctx);
          setState(() {
            keypadDocked = true;
            showDockedKeypad = true;
          });
        },
        onSubmitSale: submit,
      ),
    );
  }

  // Numbers already at the unit break for this term (from the server).
  Future<void> _showFullNumbers() async {
    List<Map<String, dynamic>> full;
    try {
      full =
          ((await Api.instance.get('/terms/${widget.termId}/full-numbers'))
                  as List)
              .map((r) => Map<String, dynamic>.from(r as Map))
              .toList();
    } catch (e) {
      _snack('$e', Colors.red);
      return;
    }
    if (!mounted) return;
    await showDialog(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('ဘရိတ်ပြည့်နေသော ဂဏန်းများ'),
        content: SizedBox(
          width: double.maxFinite,
          height: 320,
          child: full.isEmpty
              ? const Center(
                  child: Text('မရှိပါ', style: TextStyle(color: Colors.grey)),
                )
              : LayoutBuilder(
                  builder: (ctx, constraints) {
                    final crossAxisCount = Responsive.columnsForWidth(
                      constraints.maxWidth,
                      idealCellWidth: 68,
                      minCount: 3,
                      maxCount: 8,
                    );
                    return GridView.builder(
                      gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
                        crossAxisCount: crossAxisCount,
                        mainAxisSpacing: 6,
                        crossAxisSpacing: 6,
                        childAspectRatio: 1.4,
                      ),
                      itemCount: full.length,
                      itemBuilder: (ctx, idx) => Container(
                        decoration: BoxDecoration(
                          color: Colors.red.withValues(alpha: .12),
                          borderRadius: BorderRadius.circular(8),
                          border: Border.all(color: Colors.red),
                        ),
                        alignment: Alignment.center,
                        child: Text(
                          '${full[idx]['number']}',
                          style: const TextStyle(
                            fontFamily: 'monospace',
                            fontWeight: FontWeight.w800,
                            fontSize: 14,
                            color: Colors.red,
                          ),
                        ),
                      ),
                    );
                  },
                ),
        ),
        actions: [
          FilledButton(
            onPressed: () => Navigator.pop(ctx),
            child: const Text('OK'),
          ),
        ],
      ),
    );
  }

  Future<void> _editEntry(PatternEntry e) async {
    final ctrl = TextEditingController(text: '${e.unit.round()}');
    final next = await showDialog<int>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(
          'ပြင်ရန် — ${e.grouptype != null ? patternLabel(e.key) : e.key}',
        ),
        content: TextField(
          controller: ctrl,
          autofocus: true,
          keyboardType: TextInputType.number,
          decoration: const InputDecoration(
            labelText: 'ယူနစ်',
            border: OutlineInputBorder(),
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, int.tryParse(ctrl.text.trim())),
            child: const Text('OK'),
          ),
        ],
      ),
    );
    if (next == null || next <= 0) return;
    final ok = await _checkEntry(e.numbers, next.toDouble(), replacing: e);
    if (ok) setState(() => e.unit = next.toDouble());
  }

  // ခွဲမည် (ungroup): one cart line that holds several numbers — R, အခွေ, စီးရီး, ဘရိတ် … — becomes a
  // line per number, each keeping the same unit, so one number can be given its own unit or
  // dropped without losing the rest. The pattern is only a label; the slip carries the numbers
  // either way (see _entries), so nothing about what is sold changes.
  Future<void> _ungroupEntry(PatternEntry e) async {
    final nums = splitGroupNumbers(e.key, List<String>.from(e.numbers), digits);
    if (nums.length < 2) return;
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Ungroup လုပ်မှာလား?'),
        content: Text(
          '${patternLabel(e.key)} · ဂဏန်း ${e.numbers.length} လုံးကို တစ်ကွက်ချင်း ခွဲမည်။',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('No'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Yes'),
          ),
        ],
      ),
    );
    if (ok != true || !mounted) return;
    final idx = cart.indexWhere((item) => identical(item, e));
    if (idx < 0) return;
    final replacements = [
      for (final n in nums)
        PatternEntry(
          key: n,
          numbers: [n],
          unit: e.unit,
          discount: e.discount,
          note: e.note,
        ),
    ];
    setState(() {
      expandedEntries.remove(e);
      cart.replaceRange(idx, idx + 1, replacements);
    });
  }

  Future<void> _deleteEntry(PatternEntry e) async {
    if (e.numbers.length > 1) {
      final ok = await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: const Text('Group ဖျက်မှာလား?'),
          content: Text(
            '${patternLabel(e.key)} · ဂဏန်း ${e.numbers.length} လုံး တစ်ခါတည်း ပျက်ပါမည်။ ခွဲချင်ရင် ဂဏန်းရှေ့ group icon ကို နှိပ်ပါ။',
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('မလုပ်တော့ပါ'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: const Text('ဖျက်မည်'),
            ),
          ],
        ),
      );
      if (ok != true || !mounted) return;
    }
    SoundService.instance.delete();
    setState(() {
      cart.remove(e);
      expandedEntries.remove(e);
    });
  }

  void _toggleExpand(PatternEntry e) => setState(() {
    if (!expandedEntries.remove(e)) expandedEntries.add(e);
  });

  Future<void> submit() async {
    if (busy || cart.isEmpty) return;
    _checkClosed();
    if (timeExpired) {
      _snack(
        'ပိတ်ချိန်ရောက်သွားပါပြီ — ဒီအပါတ်စဥ်အတွက် မထိုးနိုင်တော့ပါ',
        Colors.red,
      );
      return;
    }
    // Lock before the first await so a second Save tap cannot open another dialog.
    busy = true;
    if (mounted) setState(() {});
    final session = context.read<Session>();
    final entries = _entries(List.of(cart));
    final saveOver = asInt(session.user?['sale_over']) == 1;
    try {
      final ticket = await showDialog<Map<String, dynamic>>(
        context: context,
        barrierDismissible: false,
        builder: (ctx) => _SaveConfirmDialog(
          session: session,
          grandUnits: grandUnits,
          quote: () async => Map<String, dynamic>.from(
            await Api.instance.post('/tickets', {
                  'term_id': widget.termId,
                  'entries': entries,
                  'dry_run': true,
                  if (saveOver) 'save_over': true,
                })
                as Map,
          ),
          save: () async => Map<String, dynamic>.from(
            await Api.instance.post('/tickets', {
                  'term_id': widget.termId,
                  'entries': entries,
                  if (saveOver) 'save_over': true,
                })
                as Map,
          ),
        ),
      );
      if (!mounted || ticket == null) return;
      // Cleared in place: an open keypad (docked or pop-up) holds this same list and stays open
      // after a save for the next slip.
      cart.clear();
      expandedEntries.clear();
      lastTicket = ticket;
      SoundService.instance.submit();
      await session.refresh();
      if ((await PrinterSettings.load()).printOnSave)
        unawaited(_printLastSlip());
      _snack(
        'Slip #${ticket['slip_no']} သိမ်းပြီးပါပြီ — ${session.money(asInt(ticket['net_amount']))} ကျပ်',
        Colors.teal,
      );
      await _showAdjustments(ticket);
    } catch (e) {
      // The server's checks (break, Max Unit, hot %, balance …) show up here, at Save.
      if (mounted) {
        await showDialog(
          context: context,
          builder: (ctx) => AlertDialog(
            title: const Row(
              children: [
                Icon(Icons.block, color: Colors.red),
                SizedBox(width: 8),
                Text('မသိမ်းနိုင်ပါ'),
              ],
            ),
            content: Text('$e'),
            actions: [
              FilledButton(
                onPressed: () => Navigator.pop(ctx),
                child: const Text('OK'),
              ),
            ],
          ),
        );
      }
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  // Numbers the server cut down or left out when saving (closed / break / Max Unit / hot).
  Future<void> _showAdjustments(Map<String, dynamic> ticket) async {
    final list = (ticket['adjustments'] as List? ?? const []).cast<Map>();
    if (list.isEmpty || !mounted) return;
    // "00 - မရ" when nothing was taken, "11 - 950 မရ" for the units that were not taken.
    String text(Map a) {
      final saved = asInt(a['saved']);
      return saved > 0 ? '${asInt(a['requested']) - saved} မရ' : 'မရ';
    }

    await showDialog(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('မရဂဏန်းများ'),
        content: SingleChildScrollView(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisSize: MainAxisSize.min,
            children: [
              for (final a in list)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 3),
                  child: Text.rich(
                    TextSpan(
                      children: [
                        TextSpan(
                          text: '${a['number']}',
                          style: const TextStyle(fontWeight: FontWeight.w800),
                        ),
                        TextSpan(text: ' - ${text(a)}'),
                      ],
                    ),
                  ),
                ),
            ],
          ),
        ),
        actions: [
          FilledButton(
            onPressed: () => Navigator.pop(ctx),
            child: const Text('OK'),
          ),
        ],
      ),
    );
  }

  Future<void> _printLastSlip() async {
    final t = lastTicket;
    if (t == null) return;
    final session = context.read<Session>();
    try {
      await PrinterService.printSaved(
        t,
        username: '${session.user?['username'] ?? ''}',
        money: session.money,
      );
    } catch (e) {
      _snack('$e', Colors.red);
    }
  }

  Future<void> _sendLastSlip() async {
    final t = lastTicket;
    if (t == null) return;
    final money = context.read<Session>().money;
    final header = Company.slipHeader((await PrinterSettings.load()).header);
    await SharePlus.instance.share(
      ShareParams(
        text: slipText(t, term: term, header: header, money: money),
      ),
    );
  }

  void _snack(String message, Color color) {
    if (!mounted) return;
    ScaffoldMessenger.of(
      context,
    ).showSnackBar(SnackBar(content: Text(message), backgroundColor: color));
  }

  // Back gesture / system back: the first only warns, a second within 2 seconds leaves the sale
  // screen (so a stray swipe doesn't drop a slip being entered). The app bar's ← leaves at once.
  DateTime? _lastBack;
  Future<void> _openSlips() async {
    await Navigator.of(
      context,
    ).push(MaterialPageRoute(builder: (_) => const SlipsScreen()));
    if (mounted) _load();
  }

  void _onBack(bool didPop) {
    if (didPop) return;
    final now = DateTime.now();
    if (_lastBack != null &&
        now.difference(_lastBack!) < const Duration(seconds: 2)) {
      Navigator.of(context).pop();
      return;
    }
    _lastBack = now;
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(
        const SnackBar(
          content: Text('ထွက်ရန် နောက်တစ်ကြိမ် ပြန်နှိပ်ပါ'),
          duration: Duration(seconds: 2),
        ),
      );
  }

  @override
  Widget build(BuildContext context) {
    final session = context.watch<Session>();
    final t = term;
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) => _onBack(didPop),
      // Dashboard look: indigo gradient behind a transparent app bar; the sale table sits on a white panel.
      child: Scaffold(
        backgroundColor: Dash.bottom,
        extendBodyBehindAppBar: true,
        appBar: AppBar(
          backgroundColor: Colors.transparent,
          surfaceTintColor: Colors.transparent,
          foregroundColor: Colors.white,
          leading: BackButton(onPressed: () => Navigator.of(context).pop()),
          title: Text(
            t == null ? 'အရောင်း' : '${t['description']}',
            style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700),
            overflow: TextOverflow.ellipsis,
          ),
          actions: [
            if (t != null)
              Container(
                margin: const EdgeInsets.symmetric(horizontal: 6, vertical: 10),
                padding: const EdgeInsets.symmetric(horizontal: 12),
                alignment: Alignment.center,
                decoration: BoxDecoration(
                  color: Colors.white.withValues(alpha: .18),
                  borderRadius: BorderRadius.circular(30),
                ),
                child: Text(
                  '${session.money(session.balance)} Ks',
                  style: const TextStyle(
                    color: Colors.white,
                    fontWeight: FontWeight.w800,
                    fontSize: 13,
                  ),
                ),
              ),
            // စလစ်: the slips screen on top of this one — the cart stays as it is, and the balance
            // is read again on the way back (a slip may have been cancelled there). The term and the
            // ledger come in live over the WebSocket, so there is no Refresh button to press.
            GlassButton(
              icon: Icons.receipt_long,
              label: 'စလစ်',
              onPressed: _openSlips,
            ),
            const SizedBox(width: 12),
          ],
        ),
        floatingActionButton: timeExpired || t == null
            ? null
            : Padding(
                padding: const EdgeInsets.only(bottom: 105),
                child: FloatingActionButton(
                  backgroundColor: Dash.ink,
                  onPressed: _openKeypad,
                  child: const Icon(
                    Icons.keyboard_alt_outlined,
                    color: Colors.white,
                  ),
                ),
              ),
        floatingActionButtonLocation: FloatingActionButtonLocation.centerFloat,
        bottomSheet: keypadDocked && showDockedKeypad && !timeExpired
            ? Container(
                decoration: BoxDecoration(
                  color: const Color(0xFFF4F3FF),
                  borderRadius: const BorderRadius.vertical(
                    top: Radius.circular(18),
                  ),
                ),
                // Tall enough for every key row at full size on a normal phone; on a shorter
                // screen the keypad scales itself down to what is here (PatternKeypadSheet).
                constraints: BoxConstraints(
                  maxHeight: MediaQuery.of(context).size.height * 0.72,
                ),
                child: PatternKeypadSheet(
                  digits: digits,
                  cart: cart,
                  saving: busy,
                  onChanged: () => setState(() {}),
                  checkBreakLimit: _checkEntry,
                  onShowFullNumbers: _showFullNumbers,
                  docked: true,
                  onToggleDock: () => setState(() => keypadDocked = false),
                  onSubmitSale: submit,
                ),
              )
            : null,
        body: Container(
          decoration: const BoxDecoration(
            gradient: LinearGradient(
              begin: Alignment.topCenter,
              end: Alignment.bottomCenter,
              colors: [Dash.top, Dash.bottom],
            ),
          ),
          child: SafeArea(
            bottom: false,
            child: loading
                ? const Center(
                    child: CircularProgressIndicator(color: Colors.white),
                  )
                : loadError != null
                ? Center(
                    child: Padding(
                      padding: const EdgeInsets.all(24),
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          const Icon(
                            Icons.cloud_off,
                            color: Dash.red,
                            size: 40,
                          ),
                          const SizedBox(height: 10),
                          Text(
                            loadError!,
                            textAlign: TextAlign.center,
                            style: const TextStyle(color: Colors.white),
                          ),
                          const SizedBox(height: 14),
                          FilledButton.icon(
                            style: FilledButton.styleFrom(
                              backgroundColor: Dash.ink,
                            ),
                            onPressed: _load,
                            icon: const Icon(Icons.refresh),
                            label: const Text('ပြန်ကြိုးစားရန်'),
                          ),
                        ],
                      ),
                    ),
                  )
                : Column(
                    children: [
                      if (term != null) HotMarquee(term: term!),
                      if (timeExpired)
                        Container(
                          width: double.infinity,
                          margin: const EdgeInsets.fromLTRB(12, 10, 12, 4),
                          padding: const EdgeInsets.all(12),
                          decoration: BoxDecoration(
                            gradient: LinearGradient(
                              colors: [Colors.red.shade800, Colors.red],
                            ),
                            borderRadius: BorderRadius.circular(12),
                          ),
                          child: const Text(
                            '🔴 ပိတ်ချိန်ရောက်ပါပြီ — ဒီအပါတ်စဥ်အတွက် မထိုးနိုင်တော့ပါ',
                            style: TextStyle(
                              color: Colors.white,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                        ),
                      // Term strip: type, unit price, closing countdown.
                      Padding(
                        padding: const EdgeInsets.fromLTRB(12, 10, 12, 6),
                        child: Container(
                          height: 46,
                          padding: const EdgeInsets.symmetric(horizontal: 12),
                          decoration: Dash.glassBox(radius: 16),
                          child: Row(
                            children: [
                              GameCircle('${t?['game']}', radius: 14),
                              const SizedBox(width: 8),
                              Text(
                                '${betType?['description'] ?? ''}',
                                style: const TextStyle(
                                  color: Colors.white,
                                  fontWeight: FontWeight.w700,
                                ),
                              ),
                              // No unit price or time-to-close in this header.
                            ],
                          ),
                        ),
                      ),
                      Expanded(child: _saleTable(session)),
                    ],
                  ),
          ),
        ),
      ),
    );
  }

  // Current-sale table: စဥ် / ဂဏန်း / ယူနစ် / ပြင်/ဖျက် (newest on top), like the POS app.
  Widget _saleTable(Session session) {
    return Container(
      margin: const EdgeInsets.symmetric(horizontal: 12),
      clipBehavior: Clip.antiAlias,
      decoration: const BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.vertical(top: Radius.circular(18)),
      ),
      child: Column(
        children: [
          Container(
            height: 40,
            color: const Color(0xFFE4E4FB),
            child: const Row(
              children: [
                Expanded(
                  flex: 1,
                  child: Center(child: Text('စဥ်', style: _cartHeadStyle)),
                ),
                Expanded(
                  flex: 3,
                  child: Center(child: Text('ဂဏန်း', style: _cartHeadStyle)),
                ),
                Expanded(
                  flex: 3,
                  child: Center(child: Text('ယူနစ်', style: _cartHeadStyle)),
                ),
                Expanded(
                  flex: 3,
                  child: Center(
                    child: Text('ပြင်/ဖျက်', style: _cartHeadStyle),
                  ),
                ),
              ],
            ),
          ),
          Expanded(
            child: cart.isEmpty
                ? Center(
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        const Icon(
                          Icons.keyboard_alt_outlined,
                          size: 56,
                          color: Color(0xFFC7C5F0),
                        ),
                        const SizedBox(height: 10),
                        Text(
                          'ဂဏန်းထည့်ရန် အောက်ခြေ ခလုတ်ကို နှိပ်ပါ',
                          style: const TextStyle(
                            color: Color(0xFF8B88C9),
                            fontSize: 13.5,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ],
                    ),
                  )
                : ListView.separated(
                    itemCount: cart.length,
                    separatorBuilder: (ctx, i) =>
                        const Divider(height: 1, color: Color(0xFFE4E4FB)),
                    itemBuilder: (ctx, i) {
                      final idx = cart.length - 1 - i;
                      final e = cart[idx];
                      final label = e.grouptype != null
                          ? patternLabel(e.key)
                          : e.key;
                      final expanded = expandedEntries.contains(e);
                      return Container(
                        color: i % 2 == 0
                            ? const Color(0xFFF4F3FF)
                            : Colors.white,
                        child: Column(
                          children: [
                            SizedBox(
                              height: 54,
                              child: Row(
                                children: [
                                  Expanded(
                                    flex: 1,
                                    child: Center(
                                      child: Text(
                                        '${idx + 1}',
                                        style: const TextStyle(fontSize: 17),
                                      ),
                                    ),
                                  ),
                                  Expanded(
                                    flex: 3,
                                    child: Center(
                                      child: Row(
                                        children: [
                                          if (e.numbers.length > 1) ...[
                                            InkWell(
                                              onTap: () => _ungroupEntry(e),
                                              child: const Padding(
                                                padding: EdgeInsets.all(4),
                                                child: Icon(
                                                  Icons.link,
                                                  size: 18,
                                                  color: Color(0xFF4F46E5),
                                                ),
                                              ),
                                            ),
                                            const SizedBox(width: 3),
                                          ],
                                          Flexible(
                                            child: GestureDetector(
                                              onTap: e.numbers.length > 1
                                                  ? () => _toggleExpand(e)
                                                  : null,
                                              child: Text(
                                                e.numbers.length > 1
                                                    ? '$label (${e.numbers.length})'
                                                    : label,
                                                overflow: TextOverflow.ellipsis,
                                                maxLines: 1,
                                                style: numberStyle(
                                                  fontSize: 20,
                                                ),
                                              ),
                                            ),
                                          ),
                                        ],
                                      ),
                                    ),
                                  ),
                                  Expanded(
                                    flex: 3,
                                    child: Center(
                                      child: Text(
                                        session.money(e.unit.round()),
                                        style: numberStyle(fontSize: 20),
                                      ),
                                    ),
                                  ),
                                  Expanded(
                                    flex: 3,
                                    child: Row(
                                      mainAxisAlignment:
                                          MainAxisAlignment.center,
                                      children: [
                                        InkWell(
                                          onTap: () => _editEntry(e),
                                          child: const Icon(
                                            Icons.edit_note_outlined,
                                            color: Color(0xFF4F46E5),
                                            size: 28,
                                          ),
                                        ),
                                        const SizedBox(width: 8),
                                        InkWell(
                                          onTap: () => _deleteEntry(e),
                                          child: const Icon(
                                            Icons.delete,
                                            color: Colors.red,
                                            size: 28,
                                          ),
                                        ),
                                      ],
                                    ),
                                  ),
                                ],
                              ),
                            ),
                            if (expanded)
                              Container(
                                width: double.infinity,
                                padding: const EdgeInsets.fromLTRB(
                                  12,
                                  4,
                                  12,
                                  8,
                                ),
                                child: Wrap(
                                  spacing: 6,
                                  runSpacing: 6,
                                  children: [
                                    for (final num in e.numbers)
                                      Container(
                                        padding: const EdgeInsets.symmetric(
                                          horizontal: 8,
                                          vertical: 3,
                                        ),
                                        decoration: BoxDecoration(
                                          color: const Color(0xFFE4E4FB),
                                          borderRadius: BorderRadius.circular(
                                            20,
                                          ),
                                        ),
                                        child: Text(
                                          num,
                                          style: const TextStyle(
                                            fontFamily: 'monospace',
                                            fontWeight: FontWeight.w700,
                                            fontSize: 16,
                                          ),
                                        ),
                                      ),
                                  ],
                                ),
                              ),
                          ],
                        ),
                      );
                    },
                  ),
          ),
          const Divider(height: 1, color: Color(0xFFC7C5F0)),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
            color: const Color(0xFFF4F3FF),
            child: Row(
              children: [
                IconButton(
                  icon: Icon(
                    Icons.send,
                    color: lastTicket != null
                        ? const Color(0xFF4F46E5)
                        : Colors.grey.shade400,
                    size: 20,
                  ),
                  tooltip: lastTicket != null
                      ? 'နောက်ဆုံး Slip #${lastTicket!['slip_no']} ပို့ရန်'
                      : 'ပို့ရန် Slip မရှိသေးပါ',
                  onPressed: lastTicket == null ? null : _sendLastSlip,
                  visualDensity: VisualDensity.compact,
                ),
                IconButton(
                  icon: Icon(
                    Icons.print,
                    color: lastTicket != null
                        ? const Color(0xFF1E1B4B)
                        : Colors.grey.shade400,
                    size: 20,
                  ),
                  tooltip: lastTicket != null
                      ? 'နောက်ဆုံး Slip #${lastTicket!['slip_no']} ပရင့်ထုတ်ရန်'
                      : 'ပရင့်ထုတ်ရန် Slip မရှိသေးပါ',
                  onPressed: lastTicket == null ? null : _printLastSlip,
                  visualDensity: VisualDensity.compact,
                ),
                IconButton(
                  icon: const Icon(Icons.grid_on, color: Colors.red, size: 20),
                  tooltip: 'ဘရိတ်ပြည့်နေသော ဂဏန်းများ',
                  onPressed: _showFullNumbers,
                  visualDensity: VisualDensity.compact,
                ),
                const Spacer(),
                Text(
                  'ယူနစ် ${session.money(grandUnits)}',
                  style: const TextStyle(
                    fontSize: 12.5,
                    color: Color(0xFF1E1B4B),
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ],
            ),
          ),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
            decoration: const BoxDecoration(
              gradient: LinearGradient(
                colors: [Color(0xFFEEF0FF), Color(0xFFE4E4FB)],
              ),
            ),
            child: Row(
              children: [
                const Text(
                  'စုစုပေါင်း',
                  style: TextStyle(
                    color: Color(0xFF1E1B4B),
                    fontWeight: FontWeight.w700,
                  ),
                ),
                const Spacer(),
                Text(
                  '${session.money(grandTotal)} Ks',
                  style: const TextStyle(
                    color: Color(0xFF1E1B4B),
                    fontWeight: FontWeight.w900,
                    fontSize: 16,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

Widget _confirmRow(String label, String value) => Padding(
  padding: const EdgeInsets.symmetric(vertical: 5),
  child: Row(
    mainAxisAlignment: MainAxisAlignment.spaceBetween,
    children: [
      Text(label, style: const TextStyle(color: Colors.grey)),
      Text(
        value,
        style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 15),
      ),
    ],
  ),
);

String _discountPct(Map<String, dynamic> quote) {
  final items = (quote['items'] as List? ?? const []).cast<Map>();
  final discounts = items
      .map((item) => (item['discount'] as num? ?? 0).toDouble())
      .toSet();
  if (discounts.isEmpty) return '0%';
  String fmt(double pct) =>
      '${pct % 1 == 0 ? pct.toInt() : pct.toStringAsFixed(1)}%';
  return discounts.length == 1
      ? fmt(discounts.first)
      : discounts.map(fmt).join(', ');
}

// Opens at once (spinner) so Save feels instant; quotes in the background; stays up through
// the real POST so a second Save cannot stack another dialog on a finished slip.
class _SaveConfirmDialog extends StatefulWidget {
  const _SaveConfirmDialog({
    required this.session,
    required this.grandUnits,
    required this.quote,
    required this.save,
  });

  final Session session;
  final int grandUnits;
  final Future<Map<String, dynamic>> Function() quote;
  final Future<Map<String, dynamic>> Function() save;

  @override
  State<_SaveConfirmDialog> createState() => _SaveConfirmDialogState();
}

class _SaveConfirmDialogState extends State<_SaveConfirmDialog> {
  Map<String, dynamic>? quote;
  String? error;
  bool quoting = true;
  bool saving = false;

  @override
  void initState() {
    super.initState();
    _loadQuote();
  }

  Future<void> _loadQuote() async {
    try {
      final next = await widget.quote();
      if (!mounted) return;
      setState(() {
        quote = next;
        quoting = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        error = '$e';
        quoting = false;
      });
    }
  }

  Future<void> _confirm() async {
    if (saving || quoting || quote == null) return;
    setState(() {
      saving = true;
      error = null;
    });
    try {
      final ticket = await widget.save();
      if (mounted) Navigator.pop(context, ticket);
    } catch (e) {
      if (!mounted) return;
      setState(() {
        error = '$e';
        saving = false;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final session = widget.session;
    final q = quote;
    return PopScope(
      canPop: !saving,
      child: AlertDialog(
        title: const Text('ထိုးမည်လား?'),
        contentPadding: const EdgeInsets.fromLTRB(20, 16, 20, 4),
        content: quoting
            ? const SizedBox(
                height: 88,
                child: Center(child: CircularProgressIndicator()),
              )
            : error != null && q == null
            ? Text(error!)
            : Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  _confirmRow(
                    'Username',
                    '${session.user?['username'] ?? session.name}',
                  ),
                  _confirmRow('ကော်မရှင်', q == null ? '—' : _discountPct(q)),
                  _confirmRow('Total Unit', session.money(widget.grandUnits)),
                  _confirmRow(
                    'စုစုပေါင်းထိုးငွေ',
                    q == null
                        ? '—'
                        : '${session.money(asInt(q['gross_amount']))} Ks',
                  ),
                  _confirmRow(
                    'ကော်မရှင်နုတ်ငွေ',
                    q == null
                        ? '—'
                        : '− ${session.money(asInt(q['discount_amount']))} Ks',
                  ),
                  _confirmRow(
                    'ထိုးငွေ (ကော်မရှင်နုတ်)',
                    q == null
                        ? '—'
                        : '${session.money(asInt(q['net_amount']))} Ks',
                  ),
                  if (error != null) ...[
                    const SizedBox(height: 10),
                    Text(error!, style: const TextStyle(color: Colors.red)),
                  ],
                ],
              ),
        actions: [
          TextButton(
            onPressed: saving ? null : () => Navigator.pop(context),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: quoting || saving || q == null ? null : _confirm,
            child: saving
                ? const SizedBox(
                    width: 18,
                    height: 18,
                    child: CircularProgressIndicator(
                      strokeWidth: 2,
                      color: Colors.white,
                    ),
                  )
                : const Text('OK'),
          ),
        ],
      ),
    );
  }
}
