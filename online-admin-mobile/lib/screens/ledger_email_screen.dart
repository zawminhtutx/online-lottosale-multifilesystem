import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../services/api.dart';
import '../services/session.dart';
import '../widgets/common.dart';

// The master's own recipient list.  Accepts email addresses and Telegram chat IDs (integers).
// The server sends close-time ledgers to email addresses via SMTP and to chat IDs via Telegram Bot.
class LedgerEmailScreen extends StatefulWidget {
  const LedgerEmailScreen({super.key});

  @override
  State<LedgerEmailScreen> createState() => _LedgerEmailScreenState();
}

enum _RecipientType { email, telegram }

class _Recipient {
  final String value;
  final _RecipientType type;
  const _Recipient(this.value, this.type);
}

bool _isEmail(String v) => RegExp(r'^[^\s@]+@[^\s@]+\.[^\s@]+$').hasMatch(v);
bool _isChatId(String v) => RegExp(r'^-?\d+$').hasMatch(v);

_Recipient? _parse(String raw) {
  final v = raw.trim().toLowerCase();
  if (_isEmail(v)) return _Recipient(v, _RecipientType.email);
  final vRaw = raw.trim();
  if (_isChatId(vRaw)) return _Recipient(vRaw, _RecipientType.telegram);
  return null;
}

class _LedgerEmailScreenState extends State<LedgerEmailScreen> {
  final _input = TextEditingController();
  final _recipients = <_Recipient>[];
  bool _saving = false;

  @override
  void initState() {
    super.initState();
    final raw = '${context.read<Session>().user?['ledger_recipients'] ?? ''}';
    for (final part in raw.split(RegExp(r'[,;\r\n]+'))) {
      final r = _parse(part);
      if (r != null && !_recipients.any((x) => x.value == r.value)) {
        _recipients.add(r);
      }
    }
  }

  @override
  void dispose() {
    _input.dispose();
    super.dispose();
  }

  void _add() {
    final raw = _input.text.trim();
    final r = _parse(raw);
    if (r == null) {
      return errorSnack(context, 'Email address (သို့) Telegram Chat ID (ဂဏန်း) ထည့်ပါ');
    }
    if (_recipients.any((x) => x.value == r.value)) {
      return errorSnack(context, 'ဤ recipient ကို စာရင်းထဲထည့်ပြီးဖြစ်သည်');
    }
    if (_recipients.length >= 30) {
      return errorSnack(context, 'Recipient 30 ခုအထိသာ ထည့်နိုင်သည်');
    }
    setState(() {
      _recipients.add(r);
      _input.clear();
    });
  }

  Future<void> _save() async {
    final session = context.read<Session>();
    setState(() => _saving = true);
    try {
      final saved =
          await Api.instance.patch('/users/${session.id}', {
                'ledger_recipients': _recipients.map((r) => r.value).join('\n'),
              })
              as Map;
      session.setUser(Map<String, dynamic>.from(saved));
      if (mounted) snack(context, 'Ledger recipient list ကို သိမ်းပြီးပါပြီ');
    } catch (e) {
      if (mounted) errorSnack(context, e);
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('Ledger Recipients')),
    body: ContentWidth(
      maxWidth: 680,
      child: ListView(
        padding: const EdgeInsets.all(14),
        children: [
          SectionCard(
            children: [
              Text(
                'အပါတ်စဉ်ပိတ်ချိန်တွင် လယ်ဂျာပို့မည့် recipient များကို စီမံပါ။\n'
                '• Email address — SMTP မှတဆင့် ပို့မည်\n'
                '• Telegram အတွက် Settings → ကိုယ်ပိုင် Telegram Bot တွင် token နှင့် group ID သတ်မှတ်ပါ။ ဤစာရင်းရှိ chat ID များသို့ Telegram မပို့ပါ။',
                style: TextStyle(color: Colors.grey[700]),
              ),
              const SizedBox(height: 14),
              Row(
                children: [
                  Expanded(
                    child: TextField(
                      controller: _input,
                      keyboardType: TextInputType.emailAddress,
                      textInputAction: TextInputAction.done,
                      onSubmitted: (_) => _add(),
                      decoration: const InputDecoration(
                        labelText: 'Email address သို့မဟုတ် Telegram Chat ID',
                        hintText: 'example@mail.com  သို့မဟုတ်  -5415004063',
                        border: OutlineInputBorder(),
                        isDense: true,
                      ),
                    ),
                  ),
                  const SizedBox(width: 10),
                  FilledButton.icon(
                    onPressed: _add,
                    icon: const Icon(Icons.add),
                    label: const Text('Add'),
                  ),
                ],
              ),
              const SizedBox(height: 14),
              if (_recipients.isEmpty)
                const Padding(
                  padding: EdgeInsets.symmetric(vertical: 24),
                  child: Center(child: Text('Recipient မထည့်ရသေးပါ')),
                )
              else
                ..._recipients.map(
                  (r) => Card(
                    margin: const EdgeInsets.only(bottom: 8),
                    child: ListTile(
                      leading: Icon(
                        r.type == _RecipientType.email
                            ? Icons.email_outlined
                            : Icons.send_outlined,
                        color: r.type == _RecipientType.telegram
                            ? Colors.blue
                            : null,
                      ),
                      title: Text(r.value),
                      subtitle: Text(
                        r.type == _RecipientType.email ? 'Email' : 'Telegram',
                        style: TextStyle(
                          fontSize: 11,
                          color: r.type == _RecipientType.telegram
                              ? Colors.blue
                              : Colors.grey,
                        ),
                      ),
                      trailing: IconButton(
                        tooltip: 'Remove',
                        icon: const Icon(
                          Icons.remove_circle_outline,
                          color: Colors.red,
                        ),
                        onPressed: () => setState(() => _recipients.remove(r)),
                      ),
                    ),
                  ),
                ),
              const SizedBox(height: 10),
              FilledButton.icon(
                onPressed: _saving ? null : _save,
                icon: _saving
                    ? const SizedBox(
                        width: 18,
                        height: 18,
                        child: CircularProgressIndicator(
                          strokeWidth: 2,
                          color: Colors.white,
                        ),
                      )
                    : const Icon(Icons.save),
                label: const Text('သိမ်းမည်'),
              ),
            ],
          ),
        ],
      ),
    ),
  );
}
