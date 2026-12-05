import 'dart:async';
import 'dart:io';

import 'api.dart';

// Keep one authenticated connection while the signed-in app is in the foreground.
class Presence {
  WebSocket? _socket;
  Timer? _retry;
  bool _enabled = false;
  int _generation = 0;

  void start() {
    if (_enabled) return;
    _enabled = true;
    _connect(++_generation);
  }

  Future<void> _connect(int generation) async {
    final token = Api.instance.token;
    if (!_enabled || token == null) return;
    final server = Uri.parse(Api.instance.server);
    final uri = server.replace(scheme: server.scheme == 'https' ? 'wss' : 'ws', path: '/ws', queryParameters: {'token': token});
    try {
      final socket = await WebSocket.connect(uri.toString());
      if (!_enabled || generation != _generation) {
        await socket.close();
        return;
      }
      _socket = socket;
      socket.listen((_) {}, onDone: () => _disconnected(generation), onError: (_) => _disconnected(generation), cancelOnError: true);
    } catch (_) {
      _disconnected(generation);
    }
  }

  void _disconnected(int generation) {
    if (!_enabled || generation != _generation) return;
    _socket = null;
    _retry?.cancel();
    _retry = Timer(const Duration(seconds: 5), () => _connect(generation));
  }

  void stop() {
    _enabled = false;
    _generation++;
    _retry?.cancel();
    _retry = null;
    _socket?.close();
    _socket = null;
  }
}
