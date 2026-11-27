// Test Telegram Bot connection
// Usage: node scripts/test-telegram.mjs <chat_id>
// Example: node scripts/test-telegram.mjs -5415004063
import 'dotenv/config';

const token = process.env.TELEGRAM_BOT_TOKEN;
const chatId = process.argv[2];

if (!token) {
  console.error('TELEGRAM_BOT_TOKEN is not set in .env');
  process.exit(1);
}
if (!chatId) {
  console.error('Usage: node scripts/test-telegram.mjs <chat_id>');
  process.exit(1);
}

const text = [
  '<b>Ledger Bot Test</b>',
  '',
  'Server မှ test message ရောက်ပါသည်။',
  `Chat ID: <code>${chatId}</code>`,
  `Time: ${new Date().toISOString()}`,
].join('\n');

const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'HTML' }),
});

const data = await res.json();
if (data.ok) {
  console.log('✓ Message sent successfully to', chatId);
} else {
  console.error('✗ Failed:', data.description);
  process.exit(1);
}
