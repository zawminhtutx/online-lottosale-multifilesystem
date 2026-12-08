// ဂိမ်းပွိုင့် ငွေစာရင်း — what the game wallet did, account by account: how much was staked, how much
// came back, and whether that account is up or down. The lottery wallet (Ks) is not in here; its
// movements are the Wallet page's business. This report answers "who won and who lost, under which
// master and which agent".
//
// The win or loss is the game's own result — stakes, winnings and refunds. Points bought with Ks
// and points loaded off a card are shown beside it, but never counted as winnings.
//
// Who sees what follows the account tree (the server scopes it), and only what sits below the
// reader: the admin every account, a master its own agents and their users, an agent its own users.
// The reader's own account is never a row of its own report.
import { api, session } from '/common/js/api.js';
import { t } from '/common/js/i18n.js';
import { badge, dateTime, h, input, money, mount, openModal, pageHeader, select, table, toast } from '/common/js/ui.js';

const ROLES = [['', 'All roles'], ['master', 'Masters'], ['agent', 'Agents'], ['user', 'Users']];
const rolesFor = (role) => ({
  agent: [ROLES[0], ROLES[3]],
  master: [ROLES[0], ROLES[2], ROLES[3]],
}[role] ?? ROLES);

// Signed as the wallet holds it: + into the account, − out of it.
const amount = (value) => h('span', { class: value < 0 ? 'amount-neg' : value > 0 ? 'amount-pos' : 'muted' },
  value ? (value > 0 ? '+' : '') + money(value) : '0');

const accountLabel = (account) => `${account.username}${account.name ? ` · ${account.name}` : ''}`;

export default async function walletReport(main, { query }) {
  const roleOptions = rolesFor(session.get()?.user?.role);
  const role = roleOptions.some(([value]) => value === query.get('role')) ? query.get('role') : '';
  const masterId = query.get('master_id') ?? '';
  const agentId = query.get('agent_id') ?? '';
  const search = query.get('search') ?? '';
  const from = query.get('from') ?? '';
  const to = query.get('to') ?? '';
  // Every player is listed, played or not; this narrows it to the ones who have.
  const playedOnly = query.get('played_only') === '1' ? '1' : '';
  const viewer = session.get()?.user;
  const pickMaster = viewer?.role === 'admin';
  const pickAgent = viewer?.role !== 'agent';

  const params = new URLSearchParams(
    Object.entries({ role, master_id: masterId, agent_id: agentId, search, from, to, played_only: playedOnly }).filter(([, value]) => value));
  const [report, masters, agents] = await Promise.all([
    api.get(`/game-wallet/report${params.size ? `?${params}` : ''}`),
    pickMaster ? api.get('/users?role=master') : [],
    pickAgent ? api.get(`/users?role=agent${masterId ? `&parent_id=${masterId}` : ''}`) : [],
  ]);
  const { accounts, totals } = report;

  const go = (next) => {
    const merged = new URLSearchParams({ role, master_id: masterId, agent_id: agentId, search, from, to, played_only: playedOnly, ...next });
    for (const [key, value] of [...merged]) if (!value) merged.delete(key);
    location.hash = `#/wallet-report${merged.size ? `?${merged}` : ''}`;
  };

  const searchBox = input('search', { type: 'search', placeholder: t('Search username, name, phone'), value: search });
  searchBox.addEventListener('change', () => go({ search: searchBox.value.trim() }));
  const fromBox = input('from', { type: 'date', value: from, title: 'ကစားသည့်ရက် မှ' });
  fromBox.addEventListener('change', () => go({ from: fromBox.value }));
  const toBox = input('to', { type: 'date', value: to, title: 'ကစားသည့်ရက် အထိ' });
  toBox.addEventListener('change', () => go({ to: toBox.value }));

  const playedButton = h('button', { type: 'button', class: playedOnly ? 'btn btn-good' : 'btn', onclick: () => go({ played_only: playedOnly ? '' : '1' }) },
    playedOnly ? '✓ ကစားဖူးသူများသာ' : 'ကစားဖူးသူများသာ ပြမည်');
  const exportButton = h('button', { type: 'button', class: 'btn', onclick: () => downloadCsv(accounts, { from, to }) }, t('Export CSV'));
  const clearButton = h('button', { type: 'button', class: 'btn', onclick: () => (location.hash = '#/wallet-report') }, t('Clear filters'));

  mount(main,
    pageHeader('ဂိမ်းပွိုင့် ငွေစာရင်း (အရှုံး / အနိုင်)',
      `Game wallet (ဂိမ်းပွိုင့်) မှ ထိုးငွေ၊ အနိုင်နှင့် အရှုံးအနိုင်ကို ကစားသူတိုင်းအတွက် သက်ဆိုင်ရာ master / agent အလိုက် ပြသည် (ကျပ်ငွေစာရင်း မပါ)။ အကောင့် ${money(totals.accounts)} ခု။`,
      playedButton, exportButton, clearButton),
    h('div', { class: 'toolbar' },
      select('role', roleOptions.map(([value, label]) => [value, t(label)]), role, { onchange: (event) => go({ role: event.target.value }) }),
      pickMaster && select('master_id', [['', t('All masters')], ...masters.map((row) => [row.id, accountLabel(row)])], masterId,
        { onchange: (event) => go({ master_id: event.target.value, agent_id: '' }) }),
      pickAgent && select('agent_id', [['', t('All agents')], ...agents.map((row) => [row.id, accountLabel(row)])], agentId,
        { onchange: (event) => go({ agent_id: event.target.value }) }),
      searchBox, fromBox, toBox),
    stats(totals, { from, to }),
    table(columns({ from, to }), accounts, { empty: 'ရွေးထားသည့်အတိုင်း ကစားသူ မတွေ့ပါ' }),
    h('p', { class: 'muted' },
      'ပွိုင့်လက်ကျန်သည် ယခုအချိန် ပမာဏ။ ထိုးငွေ / အနိုင် / ပြန်အမ်း ကော်လံများမှာ ရွေးထားသောရက်အတွင်း (မရွေးပါက အချိန်အားလုံး)။ '
      + 'အရှုံးအနိုင် = ထိုးငွေ + အနိုင် + ပြန်အမ်း — ပွိုင့်ဝယ်ယူမှုနှင့် ကဒ်ဖြည့်မှု မပါဝင်ပါ။'));
}

async function showTransfers(row, { from, to }) {
  const query = new URLSearchParams({ user_id: String(row.id), ...(from ? { from } : {}), ...(to ? { to } : {}) });
  try {
    const { transfers } = await api.get(`/game-wallet/report/transfers?${query}`);
    openModal({ title: `${row.username} — 2D/3D wallet မှ ပွိုင့်ဝယ်ယူမှု`, wide: true,
      body: h('div', {}, h('p', { class: 'muted' }, 'နောက်ဆုံး ၁၀၀ ကြိမ်၊ ရွေးထားသော ရက်အတွင်း'),
        table([
          { label: 'အချိန်', render: (entry) => dateTime(entry.created_at) },
          { label: 'ပွိုင့်', align: 'right', render: (entry) => money(entry.points) },
          { label: 'လွှဲငွေ (ကျပ်)', align: 'right', render: (entry) => money(Number(entry.points) * 100) },
          { label: 'ပွိုင့်လက်ကျန်', align: 'right', render: (entry) => money(entry.balance_after) },
        ], transfers, { empty: 'ပွိုင့်ဝယ်ယူမှု မရှိပါ။' })) });
  } catch (error) { toast(`စာရင်းရယူမရပါ: ${error.message}`, 'bad'); }
}

function columns(period) {
  return [
    { label: t('Account'), render: (row) => h('a', { href: `#/users/${row.id}` }, row.username) },
    { label: t('Name'), render: (row) => [row.name, row.name_mm && h('div', { class: 'muted' }, row.name_mm)] },
    { label: t('Role'), render: (row) => badge(row.role) },
    { label: t('Master'), render: (row) => (row.master_id ? h('a', { href: `#/users/${row.master_id}` }, row.master_username) : '—') },
    { label: t('Agent'), render: (row) => (row.agent_id ? h('a', { href: `#/users/${row.agent_id}` }, row.agent_username) : '—') },
    { label: 'ပွိုင့်လက်ကျန်', align: 'right', render: (row) => money(row.balance) },
    { label: 'ထိုးငွေ', align: 'right', render: (row) => amount(Number(row.bet ?? 0)) },
    { label: 'အနိုင်', align: 'right', render: (row) => amount(Number(row.win ?? 0)) },
    { label: 'ပြန်အမ်း', align: 'right', render: (row) => amount(Number(row.refund ?? 0)) },
    { label: 'အရှုံး / အနိုင်', align: 'right', render: (row) => h('strong', {}, amount(Number(row.net ?? 0))) },
    { label: 'လက်ရေ', align: 'right', render: (row) => money(row.hands) },
    { label: '2D/3D → ပွိုင့်', align: 'right', render: (row) => h('button', {
      class: 'btn btn-sm', type: 'button', onclick: () => showTransfers(row, period),
    }, `${money(row.purchase ?? 0)} · အသေးစိတ်`) },
    { label: 'ကဒ်ဖြည့်', align: 'right', render: (row) => amount(Number(row.voucher ?? 0)) },
    { label: t('Last movement'), render: (row) => (row.last_at ? dateTime(row.last_at) : '—') },
  ];
}

function stats(totals, { from, to }) {
  const period = from || to ? `${from || '…'} → ${to || '…'}` : t('All time');
  const card = (label, value, sub, tone) => h('div', { class: 'card stat' },
    h('div', { class: 'label' }, label),
    h('div', { class: tone ? `value ${tone}` : 'value' }, value),
    sub && h('div', { class: 'sub' }, sub));
  const net = Number(totals.net ?? 0);
  return h('div', { class: 'stats stats-compact' },
    card('ကစားသူ', money(totals.accounts),
      `${money(totals.masters)} master · ${money(totals.agents)} agent · ${money(totals.users)} user`),
    card('ပွိုင့်လက်ကျန်', money(totals.balance), 'ယခုအချိန် စုစုပေါင်း'),
    card('ထိုးငွေ', money(totals.bet), period, 'amount-neg'),
    card('အနိုင်', money(totals.win), period, 'amount-pos'),
    // A minus here is the players' loss, which is the house's gain; say so rather than leave a sign.
    card('အရှုံး / အနိုင်', money(net), net < 0 ? `ကစားသူများ ရှုံး — ဒိုင်/ဆိုင် အမြတ် ${money(-net)}` : net > 0 ? 'ကစားသူများ နိုင်' : period,
      net < 0 ? 'amount-neg' : 'amount-pos'),
    card('လက်ရေ', money(totals.hands), `နိုင် ${money(totals.players_ahead)} ဦး · ရှုံး ${money(totals.players_behind)} ဦး`));
}

// The same rows the table shows, for a spreadsheet; it always matches the filters on screen.
function downloadCsv(accounts, { from, to }) {
  if (!accounts.length) return void toast('ရွေးထားသည့်အတိုင်း ကစားသူ မတွေ့ပါ', 'bad');
  const header = ['username', 'name', 'role', 'master', 'agent', 'points_balance', 'bet', 'win', 'refund',
    'win_loss', 'hands', 'purchase', 'voucher', 'movements', 'last_movement'];
  const cell = (value) => {
    const text = value === null || value === undefined ? '' : String(value);
    return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  const lines = [header.join(',')];
  for (const row of accounts) {
    lines.push([row.username, row.name, row.role, row.master_username, row.agent_username, row.balance,
      row.bet, row.win, row.refund, row.net, row.hands, row.purchase, row.voucher, row.movements, row.last_at]
      .map(cell).join(','));
  }
  const period = from || to ? `-${from || 'start'}_${to || 'now'}` : '';
  const link = h('a', {
    href: URL.createObjectURL(new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' })),
    download: `game-wallet-report${period}.csv`,
  });
  document.body.append(link);
  link.click();
  setTimeout(() => { URL.revokeObjectURL(link.href); link.remove(); }, 1000);
}
