// Who opens whom. A master runs its own book, so it opens both its agents and its users; the admin
// opens master accounts and nothing else; an agent opens only its own users. The server refuses
// anything else (src/routes/users.js), and these are the buttons that have to agree with it: the
// "Agents အသစ်" button on a master's Agents screen is this rule, nothing more.
import 'package:flutter_test/flutter_test.dart';
import 'package:online_lotto_admin/screens/accounts_screen.dart';

void main() {
  test('a master opens its agents and its users', () {
    expect(opensNewAccount('master', 'agent'), isTrue);
    expect(opensNewAccount('master', 'user'), isTrue);
    // Not a master of its own, and no admin accounts.
    expect(opensNewAccount('master', 'master'), isFalse);
    expect(opensNewAccount('master', 'admin'), isFalse);
  });

  test('the admin opens master accounts only', () {
    expect(opensNewAccount('admin', 'master'), isTrue);
    for (final role in ['agent', 'user', 'admin']) {
      expect(opensNewAccount('admin', role), isFalse, reason: 'a $role never hangs under the admin');
    }
  });

  test('an agent opens its users only', () {
    expect(opensNewAccount('agent', 'user'), isTrue);
    expect(opensNewAccount('agent', 'agent'), isFalse);
    expect(opensNewAccount('agent', 'master'), isFalse);
  });

  test('a signed-out or unknown role opens nothing', () {
    for (final role in ['', 'user', 'nobody']) {
      for (final target in ['master', 'agent', 'user', 'admin']) {
        expect(opensNewAccount(role, target), isFalse);
      }
    }
  });
}
