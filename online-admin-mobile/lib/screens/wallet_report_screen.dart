import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import 'package:share_plus/share_plus.dart';

import '../services/api.dart';
import '../services/format.dart';
import '../services/session.dart';
import '../widgets/common.dart';

// ဂိမ်းပွိုင့် ငွေစာရင်း — what the game wallet did, account by account: how much was staked, how much
// came back, and whether that account is up or down, with the master and agent it belongs to. The
// lottery wallet (Ks) is not in here. The win or loss is the game's own result — stakes, winnings
// and refunds; points bought with Ks or loaded off a card are shown beside it, never as winnings.
//
// The same page is in the web dashboard (#/wallet-report); both read GET /api/game-wallet/report,
// which scopes the list to what sits below the reader: the admin sees every tree, a master its own
// agents and their users, an agent its own users — and never the reader's own account.
class WalletReportScreen extends StatefulWidget {
  const WalletReportScreen({super.key});

  @override
  State<WalletReportScreen> createState() => _WalletReportScreenState();
}

const _roleNames = {'master': 'Master', 'agent': 'Agent', 'user': 'User'};
const _roleColors = {'master': Color(0xFFBE185D), 'agent': Color(0xFFEA580C), 'user': Color(0xFF0EA5E9)};

class _WalletReportScreenState extends State<WalletReportScreen> {
  final _loader = GlobalKey<LoaderState<Map<String, dynamic>>>();
  String role = '';
  String masterId = '';
  String agentId = '';
  String search = '';
  bool playedOnly = false; // every player is listed; this narrows it to the ones who have played
  DateTime? from, to;
  List<Map> masters = const [];
  List<Map> agents = const [];

  String _date(DateTime? value) => value == null ? '' : value.toIso8601String().substring(0, 10);

  Future<Map<String, dynamic>> _load() async {
    final session = context.read<Session>();
    final query = <String, String>{
      if (role.isNotEmpty) 'role': role,
      if (masterId.isNotEmpty) 'master_id': masterId,
      if (agentId.isNotEmpty) 'agent_id': agentId,
      if (search.isNotEmpty) 'search': search,
      if (from != null) 'from': _date(from),
      if (to != null) 'to': _date(to),
      if (playedOnly) 'played_only': '1',
    };
    final path = query.isEmpty
        ? '/game-wallet/report'
        : '/game-wallet/report?${query.entries.map((e) => '${e.key}=${Uri.encodeQueryComponent(e.value)}').join('&')}';
    final report = Map<String, dynamic>.from(await Api.instance.get(path) as Map);
    // The filter lists follow the same tree the server allows: a master picks agents, not masters.
    if (session.isAdmin && masters.isEmpty) {
      masters = ((await Api.instance.get('/users?role=master') as List).cast<Map>());
    }
    if (!session.isAgent) {
      agents = ((await Api.instance.get(masterId.isEmpty ? '/users?role=agent' : '/users?role=agent&parent_id=$masterId') as List).cast<Map>());
    }
    return report;
  }

  Future<void> _pickDay({required bool start}) async {
    final now = DateTime.now();
    final picked = await showDatePicker(
      context: context,
      initialDate: (start ? from : to) ?? now,
      firstDate: DateTime(now.year - 5),
      lastDate: now.add(const Duration(days: 1)),
    );
    if (picked == null || !mounted) return;
    setState(() { if (start) { from = picked; } else { to = picked; } });
    await _loader.currentState?.reload();
  }

  Future<void> _find() async {
    final controller = TextEditingController(text: search);
    final value = await showDialog<String>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('ကစားသူ ရှာမည်'),
        content: TextField(controller: controller, autofocus: true, decoration: const InputDecoration(labelText: 'username / နာမည် / ဖုန်း')),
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

  Future<void> _clear() async {
    setState(() { role = ''; masterId = ''; agentId = ''; search = ''; playedOnly = false; from = null; to = null; });
    await _loader.currentState?.reload();
  }

  Future<void> _showTransfers(Map row, Session session) async {
    final query = <String, String>{
      'user_id': '${row['id']}',
      if (from != null) 'from': _date(from),
      if (to != null) 'to': _date(to),
    };
    final path = '/game-wallet/report/transfers?${Uri(queryParameters: query).query}';
    await showDialog<void>(context: context, builder: (ctx) => AlertDialog(
      title: Text('${row['username']} — ပွိုင့်ဝယ်ယူမှု'),
      content: SizedBox(width: 400, child: FutureBuilder<dynamic>(
        future: Api.instance.get(path),
        builder: (context, snapshot) {
          if (snapshot.connectionState != ConnectionState.done) return const Center(child: CircularProgressIndicator());
          if (snapshot.hasError) return const Text('လွှဲပြောင်းစာရင်း ရယူမရပါ');
          final rows = ((snapshot.data as Map)['transfers'] as List? ?? const []).cast<Map>();
          if (rows.isEmpty) return const Text('ပွိုင့်ဝယ်ယူမှု မရှိပါ');
          return SingleChildScrollView(child: Column(mainAxisSize: MainAxisSize.min, children: [
            const Text('2D/3D wallet မှ · ရွေးထားသော ရက်အတွင်း နောက်ဆုံး ၁၀၀ ကြိမ်'),
            for (final entry in rows) ListTile(
              title: Text('${session.money(asInt(entry['points']))} point · ${session.money(asInt(entry['points']) * 100)} ကျပ်'),
              subtitle: Text('${dateTime(entry['created_at'])} · ပွိုင့်လက်ကျန် ${session.money(asInt(entry['balance_after']))}'),
            ),
          ]));
        },
      )),
      actions: [TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('ပိတ်မည်'))],
    ));
  }

  void _share(Map<String, dynamic> data, Session session) {
    final accounts = (data['accounts'] as List? ?? const []).cast<Map>();
    final totals = Map<String, dynamic>.from(data['totals'] as Map? ?? const {});
    final net = asInt(totals['net']);
    final lines = <String>[
      'ဂိမ်းပွိုင့် ငွေစာရင်း (အရှုံး / အနိုင်)',
      if (from != null || to != null) '${_date(from).isEmpty ? '…' : _date(from)} → ${_date(to).isEmpty ? '…' : _date(to)}',
      'ကစားသူ ${asInt(totals['accounts'])} ဦး · ထိုးငွေ ${session.money(asInt(totals['bet']))} · အနိုင် ${session.money(asInt(totals['win']))}',
      net < 0 ? 'ကစားသူများ ရှုံး ${session.money(-net)} point' : 'ကစားသူများ နိုင် ${session.money(net)} point',
      '',
      for (final row in accounts)
        '${row['username']} (${_roleNames['${row['role']}'] ?? row['role']})'
            '${row['master_username'] == null ? '' : ' · master ${row['master_username']}'}'
            '${row['agent_username'] == null ? '' : ' · agent ${row['agent_username']}'}'
            ' — ${asInt(row['net']) < 0 ? 'ရှုံး' : 'နိုင်'} ${session.money(asInt(row['net']).abs())} · လက်ကျန် ${session.money(asInt(row['balance']))}',
    ];
    SharePlus.instance.share(ShareParams(text: lines.join('\n')));
  }

  @override
  Widget build(BuildContext context) {
    final session = context.watch<Session>();
    final roles = session.isAgent
        ? const [('', 'အားလုံး'), ('user', 'Users')]
        : session.isMaster
            ? const [('', 'အားလုံး'), ('agent', 'Agents'), ('user', 'Users')]
            : const [('', 'အားလုံး'), ('master', 'Masters'), ('agent', 'Agents'), ('user', 'Users')];
    return Scaffold(
      appBar: AppBar(
        title: const Text('ဂိမ်းပွိုင့် ငွေစာရင်း'),
        actions: [
          IconButton(onPressed: _find, icon: const Icon(Icons.search), tooltip: 'ကစားသူ ရှာမည်'),
          IconButton(onPressed: _clear, icon: const Icon(Icons.filter_alt_off), tooltip: 'ရှာမှု ဖျက်မည်'),
        ],
      ),
      body: Loader<Map<String, dynamic>>(
        key: _loader,
        load: _load,
        builder: (context, data, reload) {
          final accounts = (data['accounts'] as List? ?? const []).cast<Map>();
          final totals = Map<String, dynamic>.from(data['totals'] as Map? ?? const {});
          final net = asInt(totals['net']);
          return ContentWidth(
            child: ListView(padding: const EdgeInsets.all(12), children: [
              SectionCard(
                title: 'အရှုံး / အနိုင် ချုပ်',
                trailing: IconButton(onPressed: () => _share(data, session), icon: const Icon(Icons.share), tooltip: 'Share'),
                children: [
                  Text(
                    net < 0
                        ? 'ကစားသူများ ရှုံး ${session.money(-net)} point — ဒိုင်/ဆိုင် အမြတ်'
                        : net > 0
                            ? 'ကစားသူများ နိုင် ${session.money(net)} point'
                            : 'အရှုံးအနိုင် မရှိ',
                    style: TextStyle(fontWeight: FontWeight.w900, color: net < 0 ? const Color(0xFF059669) : const Color(0xFFDC2626)),
                  ),
                  Text('ထိုးငွေ ${session.money(asInt(totals['bet']))} · အနိုင် ${session.money(asInt(totals['win']))} · ပြန်အမ်း ${session.money(asInt(totals['refund']))}'),
                  Text('လက်ရေ ${asInt(totals['hands'])} · နိုင်သူ ${asInt(totals['players_ahead'])} ဦး · ရှုံးသူ ${asInt(totals['players_behind'])} ဦး'),
                  Text('ပွိုင့်လက်ကျန် စုစုပေါင်း ${session.money(asInt(totals['balance']))}'),
                  Text('ပွိုင့်ဝယ် ${session.money(asInt(totals['purchase']))} · ကဒ်ဖြည့် ${session.money(asInt(totals['voucher']))} (အရှုံးအနိုင်တွင် မပါ)'),
                  Text('ကစားသူ ${asInt(totals['accounts'])} ဦး — master ${asInt(totals['masters'])} · agent ${asInt(totals['agents'])} · user ${asInt(totals['users'])}'),
                  Text(from == null && to == null
                      ? 'ရက်အားလုံး'
                      : '${_date(from).isEmpty ? '…' : _date(from)} → ${_date(to).isEmpty ? '…' : _date(to)}'),
                ],
              ),
              Wrap(spacing: 8, children: [
                for (final entry in roles)
                  ChoiceChip(
                    label: Text(entry.$2),
                    selected: role == entry.$1,
                    onSelected: (_) async {
                      setState(() { role = entry.$1; });
                      await reload();
                    },
                  ),
                FilterChip(
                  label: const Text('ကစားဖူးသူများသာ'),
                  selected: playedOnly,
                  onSelected: (value) async {
                    setState(() => playedOnly = value);
                    await reload();
                  },
                ),
              ]),
              if (session.isAdmin && masters.isNotEmpty)
                DropdownButtonFormField<String>(
                  initialValue: masters.any((row) => '${row['id']}' == masterId) ? masterId : '',
                  decoration: const InputDecoration(labelText: 'Master'),
                  items: [
                    const DropdownMenuItem(value: '', child: Text('Master အားလုံး')),
                    for (final row in masters) DropdownMenuItem(value: '${row['id']}', child: Text('${row['username']}${row['name'] == null ? '' : ' · ${row['name']}'}')),
                  ],
                  onChanged: (value) async {
                    setState(() { masterId = value ?? ''; agentId = ''; });
                    await reload();
                  },
                ),
              if (!session.isAgent && agents.isNotEmpty)
                DropdownButtonFormField<String>(
                  initialValue: agents.any((row) => '${row['id']}' == agentId) ? agentId : '',
                  decoration: const InputDecoration(labelText: 'Agent'),
                  items: [
                    const DropdownMenuItem(value: '', child: Text('Agent အားလုံး')),
                    for (final row in agents) DropdownMenuItem(value: '${row['id']}', child: Text('${row['username']}${row['name'] == null ? '' : ' · ${row['name']}'}')),
                  ],
                  onChanged: (value) async {
                    setState(() { agentId = value ?? ''; });
                    await reload();
                  },
                ),
              Row(children: [
                Expanded(child: OutlinedButton.icon(onPressed: () => _pickDay(start: true), icon: const Icon(Icons.event), label: Text(from == null ? 'မှ' : _date(from)))),
                const SizedBox(width: 8),
                Expanded(child: OutlinedButton.icon(onPressed: () => _pickDay(start: false), icon: const Icon(Icons.event), label: Text(to == null ? 'အထိ' : _date(to)))),
              ]),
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
              if (accounts.isEmpty)
                const Padding(padding: EdgeInsets.only(top: 24), child: Text('ရွေးထားသည့်အတိုင်း ကစားသူ မတွေ့ပါ', textAlign: TextAlign.center))
              else
                for (final row in accounts)
                  Card(
                    child: ListTile(
                      leading: CircleAvatar(
                        backgroundColor: _roleColors['${row['role']}'] ?? Colors.grey,
                        child: Text('${row['username']}'.characters.first.toUpperCase(), style: const TextStyle(color: Colors.white)),
                      ),
                      title: Text('${row['username']}${row['name'] == null ? '' : ' · ${row['name']}'}'),
                      subtitle: Text([
                        _roleNames['${row['role']}'] ?? '${row['role']}',
                        if (row['master_username'] != null) 'master ${row['master_username']}',
                        if (row['agent_username'] != null) 'agent ${row['agent_username']}',
                        'ထိုး ${session.money(asInt(row['bet']).abs())} · နိုင် ${session.money(asInt(row['win']))}',
                        'လက်ရေ ${asInt(row['hands'])}',
                        if (row['last_at'] != null) dateTime(row['last_at']),
                      ].join(' · ')),
                      trailing: Column(mainAxisAlignment: MainAxisAlignment.center, crossAxisAlignment: CrossAxisAlignment.end, children: [
                        Text(
                          '${asInt(row['net']) < 0 ? '−' : asInt(row['net']) > 0 ? '+' : ''}${session.money(asInt(row['net']).abs())}',
                          style: TextStyle(fontWeight: FontWeight.w900, color: asInt(row['net']) < 0 ? const Color(0xFFDC2626) : const Color(0xFF059669)),
                        ),
                        Text('လက်ကျန် ${session.money(asInt(row['balance']))}', style: const TextStyle(fontSize: 11)),
                      ]),
                      isThreeLine: true,
                      onTap: () => showDialog<void>(
                        context: context,
                        builder: (ctx) => AlertDialog(
                          title: Text('${row['username']}'),
                          content: SingleChildScrollView(
                            child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
                              Text('အဆင့်: ${_roleNames['${row['role']}'] ?? row['role']}'),
                              Text('Master: ${row['master_username'] ?? '—'}'),
                              Text('Agent: ${row['agent_username'] ?? '—'}'),
                              const Divider(),
                              Text('ပွိုင့်လက်ကျန်: ${session.money(asInt(row['balance']))}'),
                              Text('ထိုးငွေ: ${session.money(asInt(row['bet']))}'),
                              Text('အနိုင်: ${session.money(asInt(row['win']))}'),
                              Text('ပြန်အမ်း: ${session.money(asInt(row['refund']))}'),
                              Text('အရှုံး / အနိုင်: ${session.money(asInt(row['net']))}',
                                style: const TextStyle(fontWeight: FontWeight.w900)),
                              Text('လက်ရေ: ${asInt(row['hands'])}'),
                              const Divider(),
                              Text('ပွိုင့်ဝယ်ယူ: ${session.money(asInt(row['purchase']))}'),
                              Text('ကဒ်ဖြင့်ဖြည့်: ${session.money(asInt(row['voucher']))}'),
                              Text('ငွေလှုပ်ရှားမှု: ${asInt(row['movements'])} ကြိမ်'),
                              if (row['last_at'] != null) Text('နောက်ဆုံး: ${dateTime(row['last_at'])}'),
                            ]),
                          ),
                          actions: [
                            TextButton(onPressed: () { Navigator.pop(ctx); _showTransfers(row, session); }, child: const Text('လွှဲပြောင်းမှု အသေးစိတ်')),
                            FilledButton(onPressed: () => Navigator.pop(ctx), child: const Text('ပိတ်မည်')),
                          ],
                        ),
                      ),
                    ),
                  ),
            ]),
          );
        },
      ),
    );
  }
}
