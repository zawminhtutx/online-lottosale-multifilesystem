import 'package:flutter/material.dart';

import '../services/api.dart';
import '../widgets/common.dart';
import 'ledger_email_screen.dart';
import 'printer_settings_screen.dart';

class SettingsScreen extends StatefulWidget {
  const SettingsScreen({super.key, this.getForTest});
  final Future<dynamic> Function(String path)? getForTest;

  @override
  State<SettingsScreen> createState() => _SettingsScreenState();
}

class _SettingsScreenState extends State<SettingsScreen> {
  bool _loading = true;
  String? _error;
  bool _busy = false;

  // General settings
  bool _allowAgentCommission = false;
  bool _allowPrizeAssign = false;
  String _walletDisplay = 'upline';
  bool _allowNameEdit = false;

  // Auto-send toggles
  bool _emailAutoSend = false;
  bool _telegramAutoSend = false;
  bool _telegramConfigured = false, _telegramSaving = false;
  bool _telegramAvailable = false;
  String? _telegramError;
  final _telegramToken = TextEditingController();
  final _telegramGroup = TextEditingController();

  // Company name
  final _companyName = TextEditingController();
  bool _companyNameSaving = false;

  // SMTP settings
  final _smtpHost = TextEditingController();
  final _smtpPort = TextEditingController();
  final _smtpUser = TextEditingController();
  final _smtpPass = TextEditingController();
  final _smtpFrom = TextEditingController();
  bool _smtpPassVisible = false;
  bool _smtpSaving = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _companyName.dispose();
    _smtpHost.dispose();
    _smtpPort.dispose();
    _smtpUser.dispose();
    _smtpPass.dispose();
    _smtpFrom.dispose();
    _telegramToken.dispose();
    _telegramGroup.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() { _loading = true; _error = null; });
    try {
      Future<dynamic> get(String path) => widget.getForTest?.call(path) ?? Api.instance.get(path);
      final d = Map<String, dynamic>.from(await get('/master-settings') as Map);
      Map<String, dynamic>? telegram;
      String? telegramError;
      try {
        telegram = Map<String, dynamic>.from(await get('/master-settings/telegram') as Map);
      } catch (e) {
        telegramError = e is ApiException && e.status == 404
            ? 'Telegram bot setting အတွက် server ကို update လုပ်ရန် လိုပါသည်။'
            : 'Telegram bot setting ဖတ်မရပါ: $e';
      }
      if (mounted) {
        setState(() {
          _allowAgentCommission = d['allow_agent_commission'] == true;
          _allowPrizeAssign     = d['allow_prize_assign'] == true;
          _walletDisplay        = d['user_wallet_display'] == 'master' ? 'master' : 'upline';
          _allowNameEdit        = d['allow_name_edit'] == true;
          _emailAutoSend    = d['email_auto_send'] == true;
          _telegramAutoSend = d['telegram_auto_send'] == true;
          _telegramAvailable = telegram != null;
          _telegramError = telegramError;
          _telegramConfigured = telegram?['configured'] == true;
          _telegramGroup.text = telegram?['group_id'] ?? '';
          _companyName.text = d['company_name'] ?? '';
          _smtpHost.text = d['smtp_host'] ?? '';
          _smtpPort.text = d['smtp_port'] != null ? '${d['smtp_port']}' : '';
          _smtpUser.text = d['smtp_user'] ?? '';
          _smtpPass.text = d['smtp_pass'] ?? '';
          _smtpFrom.text = d['smtp_from'] ?? '';
          _loading = false;
        });
      }
    } catch (e) {
      if (mounted) setState(() { _error = '$e'; _loading = false; });
    }
  }

  Future<void> _save(Map<String, dynamic> patch) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      final d = Map<String, dynamic>.from(await Api.instance.put('/master-settings', patch) as Map);
      if (mounted) {
        setState(() {
          _allowAgentCommission = d['allow_agent_commission'] == true;
          _allowPrizeAssign     = d['allow_prize_assign'] == true;
          _walletDisplay        = d['user_wallet_display'] == 'master' ? 'master' : 'upline';
          _allowNameEdit        = d['allow_name_edit'] == true;
        });
      }
    } catch (e) {
      if (mounted) errorSnack(context, e);
    }
    if (mounted) setState(() => _busy = false);
  }

  Future<void> _saveSmtp() async {
    if (_smtpSaving) return;
    setState(() => _smtpSaving = true);
    try {
      final portRaw = _smtpPort.text.trim();
      final port = portRaw.isEmpty ? null : int.tryParse(portRaw);
      if (portRaw.isNotEmpty && port == null) {
        errorSnack(context, 'Port သည် ဂဏန်းဖြစ်ရမည်');
        return;
      }
      await Api.instance.put('/master-settings', {
        'smtp_host': _smtpHost.text.trim(),
        'smtp_port': port,
        'smtp_user': _smtpUser.text.trim(),
        'smtp_pass': _smtpPass.text,
        'smtp_from': _smtpFrom.text.trim(),
      });
      if (mounted) snack(context, 'Email (SMTP) ဆက်တင် သိမ်းပြီးပါပြီ');
    } catch (e) {
      if (mounted) errorSnack(context, e);
    }
    if (mounted) setState(() => _smtpSaving = false);
  }

  Future<void> _saveCompanyName() async {
    if (_companyNameSaving) return;
    setState(() => _companyNameSaving = true);
    try {
      await Api.instance.put('/master-settings', {'company_name': _companyName.text.trim()});
      if (mounted) snack(context, 'Company Name သိမ်းပြီးပါပြီ');
    } catch (e) {
      if (mounted) errorSnack(context, e);
    }
    if (mounted) setState(() => _companyNameSaving = false);
  }

  Future<void> _saveTelegram() async {
    if (_telegramSaving) return;
    setState(() => _telegramSaving = true);
    try {
      final token = _telegramToken.text.trim();
      final result = await Api.instance.put('/master-settings/telegram', {
        'group_id': _telegramGroup.text.trim(), if (token.isNotEmpty) 'bot_token': token,
      }) as Map;
      _telegramToken.clear();
      if (mounted) { setState(() => _telegramConfigured = result['configured'] == true); snack(context, 'Telegram bot နှင့် group ကို သိမ်းပြီးပါပြီ'); }
    } catch (e) { if (mounted) errorSnack(context, e); }
    finally { if (mounted) setState(() => _telegramSaving = false); }
  }

  Future<void> _removeTelegram() async {
    if (!await confirm(context, 'Telegram bot ဖြုတ်မည်', message: 'သိမ်းထားသော bot နှင့် group ကို ဖြုတ်မလား?', ok: 'ဖြုတ်မည်', danger: true) || !mounted) return;
    setState(() => _telegramSaving = true);
    try {
      await Api.instance.delete('/master-settings/telegram');
      _telegramToken.clear(); _telegramGroup.clear();
      if (mounted) { setState(() => _telegramConfigured = false); snack(context, 'Telegram bot ဖြုတ်ပြီးပါပြီ'); }
    } catch (e) { if (mounted) errorSnack(context, e); }
    finally { if (mounted) setState(() => _telegramSaving = false); }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Settings')),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : _error != null
              ? ErrorView(message: _error!, onRetry: _load)
              : ListView(children: [
                  // Printer
                  _section('Printer'),
                  ListTile(
                    leading: const Icon(Icons.print_outlined),
                    title: const Text('Printer Settings'),
                    subtitle: const Text('Bluetooth printer ချိတ်ဆက်ရန်'),
                    trailing: const Icon(Icons.chevron_right),
                    onTap: () => Navigator.of(context).push(
                      MaterialPageRoute(builder: (_) => const PrinterSettingsScreen()),
                    ),
                  ),

                  // Agent permissions
                  _section('Agent ခွင့်ပြုချက်များ'),
                  SwitchListTile(
                    secondary: const Icon(Icons.percent),
                    title: const Text('Agent ကော်မရှင် ပြင်ခွင့်'),
                    subtitle: const Text('Agent တွေ ကိုယ်ပိုင် commission ပြင်နိုင်မည်'),
                    value: _allowAgentCommission,
                    onChanged: _busy ? null : (v) => _save({'allow_agent_commission': v}),
                  ),
                  SwitchListTile(
                    secondary: const Icon(Icons.link),
                    title: const Text('အလျော်အဆတွဲ ခွင့်ပြု'),
                    subtitle: const Text('Agent တွေ prize set သတ်မှတ်ပေးနိုင်မည်'),
                    value: _allowPrizeAssign,
                    onChanged: _busy ? null : (v) => _save({'allow_prize_assign': v}),
                  ),

                  // User display
                  _section('ထိုးသားများ ဆက်တင်'),
                  Padding(
                    padding: const EdgeInsets.fromLTRB(16, 4, 16, 0),
                    child: Text(
                      'Wallet ဘယ်သူ့ကို ပြမည်',
                      style: Theme.of(context).textTheme.bodySmall?.copyWith(color: Colors.grey[600]),
                    ),
                  ),
                  RadioGroup<String>(
                    groupValue: _walletDisplay,
                    onChanged: (v) {
                      if (!_busy && v != null) _save({'user_wallet_display': v});
                    },
                    child: const Column(
                      children: [
                        RadioListTile<String>(
                          title: Text('မိမိ Upline Wallet (ပုံမှန်)'),
                          subtitle: Text('User→Agent, Agent→Master wallet မြင်ရမည်'),
                          value: 'upline',
                        ),
                        RadioListTile<String>(
                          title: Text('Master Wallet'),
                          subtitle: Text('User အားလုံး master ရဲ့ wallet နံပါတ်မြင်ရမည်'),
                          value: 'master',
                        ),
                      ],
                    ),
                  ),
                  SwitchListTile(
                    secondary: const Icon(Icons.store_outlined),
                    title: const Text('User ဆိုင်အမည် ပြောင်းခွင့်'),
                    subtitle: const Text('User တွေ ကိုယ်ပိုင် ဆိုင်အမည် ပြင်နိုင်မည်'),
                    value: _allowNameEdit,
                    onChanged: _busy ? null : (v) => _save({'allow_name_edit': v}),
                  ),

                  // Auto-send toggles
                  _section('Ledger Auto-Send'),
                  Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        TextField(
                          controller: _companyName,
                          decoration: const InputDecoration(
                            labelText: 'Company Name',
                            hintText: 'ကုမ္ပဏီ / ဆိုင်အမည်',
                            border: OutlineInputBorder(),
                            isDense: true,
                          ),
                        ),
                        const SizedBox(height: 8),
                        ElevatedButton.icon(
                          onPressed: _companyNameSaving ? null : _saveCompanyName,
                          icon: _companyNameSaving
                              ? const SizedBox(
                                  width: 18,
                                  height: 18,
                                  child: CircularProgressIndicator(
                                      strokeWidth: 2, color: Colors.white),
                                )
                              : const Icon(Icons.save),
                          label: const Text('Company Name သိမ်းမည်'),
                        ),
                      ],
                    ),
                  ),
                  SwitchListTile(
                    secondary: const Icon(Icons.email_outlined),
                    title: const Text('Email Auto-Send'),
                    subtitle: const Text('အပါတ်စဉ်ပိတ်ချိန်တွင် Email ပို့မည်'),
                    value: _emailAutoSend,
                    onChanged: _busy ? null : (v) {
                      setState(() => _emailAutoSend = v);
                      _save({'email_auto_send': v});
                    },
                  ),
                  SwitchListTile(
                    secondary: const Icon(Icons.send_outlined, color: Colors.blue),
                    title: const Text('Telegram Auto-Send'),
                    subtitle: const Text('ကိုယ်ပိုင် bot နှင့် group သို့ အပါတ်စဉ်ပိတ်ချိန်တွင် ပို့မည်'),
                    value: _telegramAutoSend,
                    onChanged: _busy || !_telegramAvailable ? null : (v) {
                      setState(() => _telegramAutoSend = v);
                      _save({'telegram_auto_send': v});
                    },
                  ),

                  _section('ကိုယ်ပိုင် Telegram Bot'),
                  Padding(padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8), child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                      if (_telegramError != null) ...[
                        Text(_telegramError!, style: const TextStyle(color: Colors.red)),
                        TextButton(onPressed: _load, child: const Text('ပြန်စမ်းမည်')),
                      ] else ...[
                      Text(_telegramConfigured ? 'Bot သိမ်းထားပြီးပါပြီ။ ပြောင်းလိုမှ token အသစ်ထည့်ပါ။' : 'မိမိ bot ကို group ထဲထည့်ပြီး token နှင့် group Chat ID ထည့်ပါ။'),
                      const Text('သိမ်းပြီးနောက် ပိတ်မည့် 2D/3D စာရင်းများကို Telegram Auto-Send ဖွင့်ထားလျှင် ပို့ပါမည်။ ယခင်ပိတ်ပြီးစာရင်းများ အလိုအလျောက်မပို့ပါ။'),
                      const SizedBox(height: 10),
                      TextField(controller: _telegramToken, obscureText: true, autocorrect: false, enableSuggestions: false,
                        decoration: const InputDecoration(labelText: 'Bot token', border: OutlineInputBorder(), isDense: true)),
                      const SizedBox(height: 10),
                      TextField(controller: _telegramGroup, keyboardType: const TextInputType.numberWithOptions(signed: true),
                        decoration: const InputDecoration(labelText: 'Group Chat ID', hintText: '-1001234567890', border: OutlineInputBorder(), isDense: true)),
                      const SizedBox(height: 10),
                      Wrap(spacing: 8, children: [
                        FilledButton.icon(onPressed: _telegramSaving ? null : _saveTelegram, icon: const Icon(Icons.save), label: const Text('Bot သိမ်းမည်')),
                        if (_telegramConfigured) TextButton(onPressed: _telegramSaving ? null : _removeTelegram, child: const Text('Bot ဖြုတ်မည်')),
                      ]),
                      ],
                    ],
                  )),

                  // Email SMTP settings
                  _section('Email (SMTP) ဆက်တင်'),
                  Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Text(
                          'လယ်ဂျာ auto-send အတွက် SMTP mail server ဆက်တင်များ',
                          style: TextStyle(fontSize: 12, color: Colors.grey[600]),
                        ),
                        const SizedBox(height: 12),
                        TextField(
                          controller: _smtpHost,
                          decoration: const InputDecoration(
                            labelText: 'SMTP Host',
                            hintText: 'smtp.gmail.com',
                            border: OutlineInputBorder(),
                            isDense: true,
                          ),
                        ),
                        const SizedBox(height: 10),
                        TextField(
                          controller: _smtpPort,
                          keyboardType: TextInputType.number,
                          decoration: const InputDecoration(
                            labelText: 'Port',
                            hintText: '587',
                            border: OutlineInputBorder(),
                            isDense: true,
                          ),
                        ),
                        const SizedBox(height: 10),
                        TextField(
                          controller: _smtpUser,
                          keyboardType: TextInputType.emailAddress,
                          decoration: const InputDecoration(
                            labelText: 'SMTP User (Gmail address)',
                            hintText: 'yourname@gmail.com',
                            border: OutlineInputBorder(),
                            isDense: true,
                          ),
                        ),
                        const SizedBox(height: 10),
                        TextField(
                          controller: _smtpPass,
                          obscureText: !_smtpPassVisible,
                          decoration: InputDecoration(
                            labelText: 'SMTP Password / App Password',
                            border: const OutlineInputBorder(),
                            isDense: true,
                            suffixIcon: IconButton(
                              icon: Icon(_smtpPassVisible
                                  ? Icons.visibility_off_outlined
                                  : Icons.visibility_outlined),
                              onPressed: () =>
                                  setState(() => _smtpPassVisible = !_smtpPassVisible),
                            ),
                          ),
                        ),
                        const SizedBox(height: 10),
                        TextField(
                          controller: _smtpFrom,
                          keyboardType: TextInputType.emailAddress,
                          decoration: const InputDecoration(
                            labelText: 'From Address (smtp_from)',
                            hintText: 'yourname@gmail.com',
                            border: OutlineInputBorder(),
                            isDense: true,
                          ),
                        ),
                        const SizedBox(height: 14),
                        FilledButton.icon(
                          onPressed: _smtpSaving ? null : _saveSmtp,
                          icon: _smtpSaving
                              ? const SizedBox(
                                  width: 18,
                                  height: 18,
                                  child: CircularProgressIndicator(
                                      strokeWidth: 2, color: Colors.white),
                                )
                              : const Icon(Icons.save),
                          label: const Text('SMTP ဆက်တင် သိမ်းမည်'),
                        ),
                      ],
                    ),
                  ),

                  // Ledger recipients
                  _section('Ledger ပို့ပါမည့်သူများ'),
                  ListTile(
                    leading: const Icon(Icons.forward_to_inbox_outlined),
                    title: const Text('Ledger Recipients စီမံရန်'),
                    subtitle: const Text('Email address နှင့် Telegram Chat ID ထည့်ရန်'),
                    trailing: const Icon(Icons.chevron_right),
                    onTap: () => Navigator.of(context).push(
                      MaterialPageRoute(builder: (_) => const LedgerEmailScreen()),
                    ),
                  ),

                  if (_busy) const LinearProgressIndicator(),
                  const SizedBox(height: 24),
                ]),
    );
  }

  Widget _section(String title) => Padding(
        padding: const EdgeInsets.fromLTRB(16, 20, 16, 4),
        child: Text(
          title,
          style: TextStyle(
            fontSize: 12.5,
            fontWeight: FontWeight.w700,
            color: Colors.grey[600],
            letterSpacing: .5,
          ),
        ),
      );
}
