import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import 'package:share_plus/share_plus.dart';

import '../services/api.dart';
import '../services/format.dart';
import '../services/session.dart';
import '../widgets/common.dart';

// ငွေစာရင်း Report — one row per account with the tree its money sits in: which master, which agent,
// its balance now and what moved through its wallet. The same page is in the web dashboard
// (#/wallet-report) and both read GET /api/wallet/report, which scopes the list: the admin sees
// every tree, a master its own agents and users, an agent its own users.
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
    };
    final path = query.isEmpty
        ? '/wallet/report'
        : '/wallet/report?${query.entries.map((e) => '${e.key}=${Uri.encodeQueryComponent(e.value)}').join('&')}';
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
        title: const Text('အကောင့် ရှာမည်'),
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
    setState(() { role = ''; masterId = ''; agentId = ''; search = ''; from = null; to = null; });
    await _loader.currentState?.reload();
  }

  void _share(Map<String, dynamic> data, Session session) {
    final accounts = (data['accounts'] as List? ?? const []).cast<Map>();
    final totals = Map<String, dynamic>.from(data['totals'] as Map? ?? const {});
    final lines = <String>[
      'ငွေစာရင်း Report',
      if (from != null || to != null) '${_date(from).isEmpty ? '…' : _date(from)} → ${_date(to).isEmpty ? '…' : _date(to)}',
      'အကောင့် ${asInt(totals['accounts'])} · လက်ကျန် ${session.money(asInt(totals['balance']))} ကျပ်',
      '',
      for (final row in accounts)
        '${row['username']} (${_roleNames['${row['role']}'] ?? row['role']})'
            '${row['master_username'] == null ? '' : ' · master ${row['master_username']}'}'
            '${row['agent_username'] == null ? '' : ' · agent ${row['agent_username']}'}'
            ' — ${session.money(asInt(row['balance']))} ကျပ်',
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
        title: const Text('ငွေစာရင်း Report'),
        actions: [
          IconButton(onPressed: _find, icon: const Icon(Icons.search), tooltip: 'အကောင့် ရှာမည်'),
          IconButton(onPressed: _clear, icon: const Icon(Icons.filter_alt_off), tooltip: 'ရှာမှု ဖျက်မည်'),
        ],
      ),
      body: Loader<Map<String, dynamic>>(
        key: _loader,
        load: _load,
        builder: (context, data, reload) {
          final accounts = (data['accounts'] as List? ?? const []).cast<Map>();
          final totals = Map<String, dynamic>.from(data['totals'] as Map? ?? const {});
          return ContentWidth(
            child: ListView(padding: const EdgeInsets.all(12), children: [
              SectionCard(
                title: 'စာရင်းချုပ်',
                trailing: IconButton(onPressed: () => _share(data, session), icon: const Icon(Icons.share), tooltip: 'Share'),
                children: [
                  Text('အကောင့် ${asInt(totals['accounts'])} — master ${asInt(totals['masters'])} · agent ${asInt(totals['agents'])} · user ${asInt(totals['users'])}'),
                  Text('လက်ကျန် စုစုပေါင်း ${session.money(asInt(totals['balance']))} ကျပ်', style: const TextStyle(fontWeight: FontWeight.bold)),
                  Text('ငွေသွင်း ${session.money(asInt(totals['deposit']))} · ငွေထုတ် ${session.money(asInt(totals['withdraw']))}'),
                  Text('Transfer ဝင် ${session.money(asInt(totals['transfer_in']))} · ထွက် ${session.money(asInt(totals['transfer_out']))}'),
                  Text('ထိုးငွေ ${session.money(asInt(totals['bet']))} · အနိုင် ${session.money(asInt(totals['win']))}'),
                  Text('Net ${session.money(asInt(totals['net']))} · ငွေလှုပ်ရှားမှု ${asInt(totals['movements'])} ကြိမ်'),
                  Text(from == null && to == null
                      ? 'ရက်အားလုံး (ငွေလှုပ်ရှားမှု ကော်လံများ)'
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
                const Padding(padding: EdgeInsets.only(top: 24), child: Text('ရွေးထားသည့်အတိုင်း အကောင့် မတွေ့ပါ', textAlign: TextAlign.center))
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
                        'Net ${session.money(asInt(row['net']))}',
                        if (row['last_at'] != null) dateTime(row['last_at']),
                      ].join(' · ')),
                      trailing: Column(mainAxisAlignment: MainAxisAlignment.center, crossAxisAlignment: CrossAxisAlignment.end, children: [
                        Text('${session.money(asInt(row['balance']))} ကျပ်', style: const TextStyle(fontWeight: FontWeight.bold)),
                        if (asInt(row['unlimited']) == 1) const Text('∞', style: TextStyle(fontWeight: FontWeight.bold)),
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
                              Text('လက်ကျန်: ${session.money(asInt(row['balance']))} ကျပ်'),
                              const Divider(),
                              Text('ငွေသွင်း: ${session.money(asInt(row['deposit']))}'),
                              Text('ငွေထုတ်: ${session.money(asInt(row['withdraw']))}'),
                              Text('Transfer ဝင်: ${session.money(asInt(row['transfer_in']))}'),
                              Text('Transfer ထွက်: ${session.money(asInt(row['transfer_out']))}'),
                              Text('ထိုးငွေ: ${session.money(asInt(row['bet']))}'),
                              Text('အနိုင်: ${session.money(asInt(row['win']))}'),
                              Text('ပြန်အမ်း: ${session.money(asInt(row['refund']))}'),
                              Text('ကော်မရှင်: ${session.money(asInt(row['commission']))}'),
                              Text('Net: ${session.money(asInt(row['net']))}'),
                              Text('ငွေလှုပ်ရှားမှု: ${asInt(row['movements'])} ကြိမ်'),
                              if (row['last_at'] != null) Text('နောက်ဆုံး: ${dateTime(row['last_at'])}'),
                            ]),
                          ),
                          actions: [FilledButton(onPressed: () => Navigator.pop(ctx), child: const Text('ပိတ်မည်'))],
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
