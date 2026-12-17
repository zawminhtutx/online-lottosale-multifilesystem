import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../services/api.dart';
import '../widgets/dash_style.dart';
import 'login_screen.dart';

ImageProvider? _brandImage(String? value) {
  final logo = value ?? '';
  if (logo.startsWith('https://') || logo.startsWith('http://'))
    return NetworkImage(logo);
  final comma = logo.indexOf(',');
  if (!logo.startsWith('data:image') || comma < 0) return null;
  try {
    return MemoryImage(base64Decode(logo.substring(comma + 1)));
  } catch (_) {
    return null;
  }
}

class WelcomeScreen extends StatefulWidget {
  const WelcomeScreen({super.key});

  @override
  State<WelcomeScreen> createState() => _WelcomeScreenState();
}

class _WelcomeScreenState extends State<WelcomeScreen> {
  bool saving = false;
  Timer? _masterHoldTimer;
  bool _masterHoldTriggered = false;

  Future<void> _confirmRemoveMaster(Map<String, dynamic> master) async {
    final name = '${master['name'] ?? master['username'] ?? ''}';
    final shouldRemove = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(name),
        content: const Text('Are you sure you want to remove'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('OK'),
          ),
        ],
      ),
    );
    if (shouldRemove == true && mounted) {
      await Api.instance.removeMasterBrand(master);
      if (mounted) setState(() {});
    }
  }

  void _startMasterHold(Map<String, dynamic> master) {
    _masterHoldTimer?.cancel();
    _masterHoldTriggered = false;
    _masterHoldTimer = Timer(const Duration(seconds: 3), () {
      if (!mounted) return;
      _masterHoldTriggered = true;
      _confirmRemoveMaster(master);
    });
  }

  void _cancelMasterHold() {
    _masterHoldTimer?.cancel();
    _masterHoldTimer = null;
  }

  Future<void> _addMaster() async {
    final key = TextEditingController();
    String? error;
    final saved = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDialogState) => AlertDialog(
          title: const Text('ဒိုင် +'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              TextField(
                controller: key,
                autofocus: true,
                autocorrect: false,
                inputFormatters: [
                  FilteringTextInputFormatter.allow(RegExp('[a-zA-Z0-9_.-]')),
                ],
                decoration: const InputDecoration(
                  labelText: 'Master key',
                  border: OutlineInputBorder(),
                ),
              ),
              if (error != null)
                Padding(
                  padding: const EdgeInsets.only(top: 8),
                  child: Text(
                    error!,
                    style: const TextStyle(color: Colors.red),
                  ),
                ),
            ],
          ),
          actions: [
            TextButton(
              onPressed: saving ? null : () => Navigator.pop(ctx, false),
              child: const Text('Cancel'),
            ),
            FilledButton(
              onPressed: saving
                  ? null
                  : () async {
                      final masterKey = key.text.trim();
                      if (masterKey.isEmpty) {
                        setDialogState(() => error = 'Master key ထည့်ပါ');
                        return;
                      }
                      setState(() => saving = true);
                      try {
                        Map<String, dynamic>? master;
                        // Existing master keys may have been saved with either case. Try what
                        // the user entered first, then its uppercase and lowercase variants.
                        for (final username in <String>{
                          masterKey,
                          masterKey.toUpperCase(),
                          masterKey.toLowerCase(),
                        }) {
                          try {
                            master = Map<String, dynamic>.from(
                              await Api.instance.get(
                                    '/auth/master?username=${Uri.encodeQueryComponent(username)}',
                                  )
                                  as Map,
                            );
                            break;
                          } catch (_) {
                            // Try the next casing of the same master key.
                          }
                        }
                        if (master == null)
                          throw StateError('Master key not found');
                        await Api.instance.saveMasterBrand(master);
                        if (ctx.mounted) Navigator.pop(ctx, true);
                      } catch (_) {
                        setDialogState(() => error = 'Master key မမှန်ပါ');
                      } finally {
                        if (mounted) setState(() => saving = false);
                      }
                    },
              child: const Text('Save'),
            ),
          ],
        ),
      ),
    );
    key.dispose();
    if (saved == true && mounted) setState(() {});
  }

  @override
  void dispose() {
    _cancelMasterHold();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final masters = Api.instance.masterBrands;
    return Scaffold(
      backgroundColor: Dash.bottom,
      appBar: AppBar(
        backgroundColor: Colors.transparent,
        foregroundColor: Colors.white,
        elevation: 0,
        title: const Text('Welcome'),
        actions: [
          TextButton.icon(
            onPressed: saving ? null : _addMaster,
            icon: const Icon(Icons.add_business, color: Colors.white),
            label: const Text('ဒိုင် +', style: TextStyle(color: Colors.white)),
          ),
        ],
      ),
      body: Container(
        decoration: const BoxDecoration(
          gradient: LinearGradient(
            begin: Alignment.topCenter,
            end: Alignment.bottomCenter,
            colors: [Dash.top, Dash.bottom],
          ),
        ),
        child: masters.isEmpty
            ? const Center(
                child: Padding(
                  padding: EdgeInsets.all(32),
                  child: Text(
                    'ညာဘက်အပေါ်က “ဒိုင် +” ကိုနှိပ်ပြီး Master key ထည့်ပါ',
                    textAlign: TextAlign.center,
                    style: TextStyle(color: Colors.white70, fontSize: 16),
                  ),
                ),
              )
            : ListView.separated(
                padding: const EdgeInsets.all(16),
                itemCount: masters.length,
                separatorBuilder: (_, _) => const SizedBox(height: 10),
                itemBuilder: (ctx, index) {
                  final master = masters[index];
                  final image = _brandImage(master['logo']?.toString());
                  return Material(
                    color: Colors.white.withValues(alpha: .13),
                    borderRadius: BorderRadius.circular(18),
                    child: Listener(
                      onPointerDown: (_) => _startMasterHold(master),
                      onPointerMove: (_) => _cancelMasterHold(),
                      onPointerUp: (_) => _cancelMasterHold(),
                      onPointerCancel: (_) => _cancelMasterHold(),
                      child: ListTile(
                        contentPadding: const EdgeInsets.symmetric(
                          horizontal: 14,
                          vertical: 8,
                        ),
                        leading: CircleAvatar(
                          radius: 26,
                          backgroundColor: Colors.white,
                          backgroundImage: image,
                          child: image == null
                              ? const Icon(Icons.storefront, color: Dash.ink)
                              : null,
                        ),
                        title: Text(
                          '${master['name'] ?? master['username']}',
                          style: const TextStyle(
                            color: Colors.white,
                            fontSize: 17,
                            fontWeight: FontWeight.w800,
                          ),
                        ),
                        subtitle: Text(
                          '${master['username']}',
                          style: const TextStyle(color: Colors.white70),
                        ),
                        trailing: const Icon(
                          Icons.chevron_right,
                          color: Colors.white,
                        ),
                        onTap: () {
                          if (_masterHoldTriggered) {
                            _masterHoldTriggered = false;
                            return;
                          }
                          Navigator.of(context).push(
                            MaterialPageRoute(
                              builder: (_) => LoginScreen(master: master),
                            ),
                          );
                        },
                      ),
                    ),
                  );
                },
              ),
      ),
    );
  }
}
