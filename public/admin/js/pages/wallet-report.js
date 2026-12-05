// ငွေစာရင်း Report — one row per account, with the tree the money sits in: which master, which
// agent, and what moved through the wallet. The plain Wallet page is the movement list (every
// transaction, newest first); this page answers the other question, "whose money is where", so the
// admin can read a master's book, an agent's book or a single account without adding up slips.
//
// Who sees what follows the account tree (the server scopes it): the admin every account, a master
// its own agents and users, an agent its own users. The filters narrow the same list — role, master,
// agent, free text and a date window for the sums.
import { api, session } from '/common/js/api.js';
import { t } from '/common/js/i18n.js';
import { badge, dateTime, h, input, money, mount, pageHeader, select, table, toast } from '/common/js/ui.js';

const ROLES = [['', 'All roles'], ['master', 'Masters'], ['agent', 'Agents'], ['user', 'Users']];
// The roles a viewer can even have in its list: an agent only has users under it, a master agents
// and users (plus itself), the admin every level.
const rolesFor = (role) => ({
  agent: [ROLES[0], ROLES[3]],
  master: [ROLES[0], ROLES[2], ROLES[3]],
}[role] ?? ROLES);
// Signed sums as the wallet holds them: + into the account, − out of it.
const MOVEMENT_COLUMNS = [
  ['deposit', 'Deposit'],
  ['withdraw', 'Withdraw'],
  ['transfer_in', 'Transfer In'],
  ['transfer_out', 'Transfer Out'],
  ['bet', 'Bet'],
  ['win', 'Win'],
];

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
  const viewer = session.get()?.user;
  // A master already stands at the top of what it may read, so it picks an agent, not a master.
  const pickMaster = viewer?.role === 'admin';
  const pickAgent = viewer?.role !== 'agent';

  const params = new URLSearchParams(
    Object.entries({ role, master_id: masterId, agent_id: agentId, search, from, to }).filter(([, value]) => value));
  const [report, masters, agents] = await Promise.all([
    api.get(`/wallet/report${params.size ? `?${params}` : ''}`),
    pickMaster ? api.get('/users?role=master') : [],
    pickAgent ? api.get(`/users?role=agent${masterId ? `&parent_id=${masterId}` : ''}`) : [],
  ]);
  const { accounts, totals } = report;

  const go = (next) => {
    const merged = new URLSearchParams({ role, master_id: masterId, agent_id: agentId, search, from, to, ...next });
    for (const [key, value] of [...merged]) if (!value) merged.delete(key);
    location.hash = `#/wallet-report${merged.size ? `?${merged}` : ''}`;
  };

  const searchBox = input('search', { type: 'search', placeholder: t('Search username, name, phone'), value: search });
  searchBox.addEventListener('change', () => go({ search: searchBox.value.trim() }));
  const fromBox = input('from', { type: 'date', value: from, title: t('Movements from') });
  fromBox.addEventListener('change', () => go({ from: fromBox.value }));
  const toBox = input('to', { type: 'date', value: to, title: t('Movements to') });
  toBox.addEventListener('change', () => go({ to: toBox.value }));

  const exportButton = h('button', { type: 'button', class: 'btn', onclick: () => downloadCsv(accounts, { from, to }) },
    t('Export CSV'));
  const clearButton = h('button', { type: 'button', class: 'btn', onclick: () => (location.hash = '#/wallet-report') },
    t('Clear filters'));

  mount(main,
    pageHeader(t('Wallet report'),
      t('Every account with the master and agent it belongs to. {count} account(s) listed.', { count: totals.accounts }),
      exportButton, clearButton),
    h('div', { class: 'toolbar' },
      select('role', roleOptions.map(([value, label]) => [value, t(label)]), role, { onchange: (e) => go({ role: e.target.value }) }),
      pickMaster && select('master_id', [['', t('All masters')], ...masters.map((m) => [m.id, accountLabel(m)])], masterId,
        { onchange: (e) => go({ master_id: e.target.value, agent_id: '' }) }),
      pickAgent && select('agent_id', [['', t('All agents')], ...agents.map((a) => [a.id, accountLabel(a)])], agentId,
        { onchange: (e) => go({ agent_id: e.target.value }) }),
      searchBox, fromBox, toBox),
    summaryCards(totals, { from, to }),
    table(columns(), accounts, { empty: t('No accounts match these filters') }),
    h('p', { class: 'muted' }, t('Balance is the account\'s wallet now; the movement columns cover the chosen dates (all time when blank).')));
}

function columns() {
  return [
    { label: t('Account'), render: (row) => h('a', { href: `#/users/${row.id}` }, row.username) },
    { label: t('Name'), render: (row) => [row.name, row.name_mm && h('div', { class: 'muted' }, row.name_mm)] },
    { label: t('Role'), render: (row) => badge(row.role) },
    { label: t('Master'), render: (row) => (row.master_id ? h('a', { href: `#/users/${row.master_id}` }, row.master_username) : '—') },
    { label: t('Agent'), render: (row) => (row.agent_id ? h('a', { href: `#/users/${row.agent_id}` }, row.agent_username) : '—') },
    { label: t('Status'), render: (row) => badge(row.status) },
    { label: t('Balance'), align: 'right', render: (row) => h('span', { class: 'balance-cell' },
      h('span', { class: row.balance < 0 ? 'amount-neg' : null }, money(row.balance)),
      row.unlimited ? h('span', { class: 'badge badge-accent', title: t('Unlimited wallet') }, '∞') : null) },
    ...MOVEMENT_COLUMNS.map(([key, label]) => ({ label: t(label), align: 'right', render: (row) => amount(Number(row[key] ?? 0)) })),
    { label: t('Net'), align: 'right', render: (row) => amount(Number(row.net ?? 0)) },
    { label: t('Movements'), align: 'right', render: (row) => money(row.movements) },
    { label: t('Last movement'), render: (row) => (row.last_at ? dateTime(row.last_at) : '—') },
  ];
}

function summaryCards(totals, { from, to }) {
  const period = from || to ? `${from || '…'} → ${to || '…'}` : t('All time');
  const card = (label, value, sub, tone) => h('div', { class: 'card stat' },
    h('div', { class: 'label' }, label),
    h('div', { class: tone ? `value ${tone}` : 'value' }, value),
    sub && h('div', { class: 'sub' }, sub));
  return h('div', { class: 'stats stats-compact' },
    card(t('Accounts'), money(totals.accounts),
      `${money(totals.masters)} ${t('master')} · ${money(totals.agents)} ${t('agent')} · ${money(totals.users)} ${t('user')}`),
    card(t('Total balance'), money(totals.balance), t('Ks held by these accounts')),
    card(t('Deposit'), money(totals.deposit), period, 'amount-pos'),
    card(t('Withdraw'), money(totals.withdraw), period, 'amount-neg'),
    card(t('Net'), money(totals.net), period, totals.net < 0 ? 'amount-neg' : 'amount-pos'),
    card(t('Movements'), money(totals.movements), period));
}

// The same rows the table shows, for a spreadsheet. Built in the browser from what was fetched, so
// it always matches the filters on screen.
function downloadCsv(accounts, { from, to }) {
  if (!accounts.length) return void toast(t('No accounts match these filters'), 'bad');
  const header = ['username', 'name', 'name_mm', 'role', 'master', 'agent', 'status', 'balance',
    ...MOVEMENT_COLUMNS.map(([key]) => key), 'net', 'movements', 'last_movement'];
  const cell = (value) => {
    const text = value === null || value === undefined ? '' : String(value);
    return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  const lines = [header.join(',')];
  for (const row of accounts) {
    lines.push([row.username, row.name, row.name_mm, row.role, row.master_username, row.agent_username, row.status,
      row.balance, ...MOVEMENT_COLUMNS.map(([key]) => row[key] ?? 0), row.net, row.movements, row.last_at]
      .map(cell).join(','));
  }
  const window = from || to ? `-${from || 'start'}_${to || 'now'}` : '';
  const link = h('a', {
    href: URL.createObjectURL(new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' })),
    download: `wallet-report${window}.csv`,
  });
  document.body.append(link);
  link.click();
  setTimeout(() => { URL.revokeObjectURL(link.href); link.remove(); }, 1000);
}
