import { api, session } from '/common/js/api.js';
import { onLive } from '/common/js/live.js';
import { deleteRequestActions } from './slip-cancel-requests.js';
import { t } from '/common/js/i18n.js';
import { badge, dateTime, field, h, money, mount, pageHeader, table } from '/common/js/ui.js';

const stat = (label, value, sub, cls = '') =>
  h('div', { class: `card stat ${cls}`.trim() }, h('div', { class: 'label' }, label), h('div', { class: 'value' }, value), sub && h('div', { class: 'sub' }, sub));

export default async function dashboard(main, { rerender }) {
  const role = session.get()?.user?.role;
  const admin = role === 'admin';
  const book = role === 'master';
  // A master / an agent runs its own tree. The dashboard does not lead with that account's own
  // balance. Slip delete requests are scoped to that tree (the agent's own users).
  const own = !admin;
  const [overview, terms, folders, deleteRequests, mastersList] = await Promise.all([
    api.get('/reports/overview'),
    admin ? Promise.resolve([]) : api.get('/terms'),
    admin ? Promise.resolve([]) : api.get('/term-folders'),
    admin ? Promise.resolve([]) : api.get('/slip-cancel-requests?status=pending'),
    admin ? api.get('/users?role=master') : Promise.resolve([]),
  ]);
  const folderName = new Map(folders.map((f) => [f.id, f.name]));
  const byRole = (role) => overview.accounts.find((a) => a.role === role) ?? { count: 0, active: 0, balance: 0 };
  const termCount = (status) => overview.terms.find((x) => x.status === status)?.count ?? 0;
  const masters = byRole('master');
  const agents = byRole('agent');
  const users = byRole('user');
  mount(main,
    pageHeader(t('Dashboard'), admin ? t('Open master accounts') : t('Overview of accounts, balances and draws'),
      admin && h('a', { class: 'btn btn-primary', href: '#/users?role=master' }, t('Masters')),
      !admin && h('a', { class: 'btn', href: role === 'agent' ? '#/users?role=user' : '#/users?role=agent' },
        role === 'agent' ? t('Users') : t('Manage agents')),
      book && h('a', { class: 'btn btn-primary', href: '#/terms' }, t('Manage terms'))),
    h('div', { class: own ? 'stats stats-compact' : 'stats' },
      admin && masters.count > 0 && stat(t('Masters'), masters.count, t('{n} active', { n: masters.active })),
      admin && masters.count > 0 && stat(t('Master balances'), money(masters.balance), t('Ks held by masters')),
      !admin && role !== 'agent' && stat(t('Agents'), agents.count, t('{n} active', { n: agents.active })),
      !admin && stat(t('Users'), users.count, t('{n} active', { n: users.active })),
      !admin && role !== 'agent' && stat(t('Agent balances'), money(agents.balance), t('Ks held by agents')),
      !admin && stat(t('User balances'), money(users.balance), t('Ks held by users')),
      !admin && stat(t("Today's sales"), money(overview.today.sales), t('{n} tickets', { n: overview.today.tickets })),
      // Only when something was laid off today: the figure the house paid out for it.
      !admin && overview.today.buy_tickets > 0
        && stat(t("Today's buy"), money(overview.today.buy_paid), t('{n} slips', { n: overview.today.buy_tickets })),
      !admin && stat(t('Open terms'), termCount('open'), t('{n} waiting to settle', { n: termCount('drawn') }))),
    // Users' slip delete requests waiting in this tree — Approve / Reject here (all: own page).
    !admin && h('div', { class: 'card delete-requests-card', style: 'margin-bottom:16px' },
      h('div', { class: 'card-head' },
        h('h2', {}, t('Slip delete requests'), ' ', deleteRequests.length > 0 && h('span', { class: 'badge badge-warn' }, deleteRequests.length)),
        h('a', { href: '#/slip-cancel-requests' }, t('View all →'))),
      table(
        [
          { label: t('Date'), render: (r) => dateTime(r.created_at) },
          { label: t('User'), render: (r) => r.username },
          { label: t('Slip'), render: (r) => h('strong', {}, r.slip_no) },
          { label: t('Term'), render: (r) => r.term_description },
          { label: t('Amount'), align: 'right', render: (r) => money(r.net_amount) },
          { label: '', render: (r) => deleteRequestActions(r, rerender) },
        ],
        deleteRequests.slice(0, 8),
        { empty: t('No pending requests') })),
    // An agent reads the terms it sells into — close time, unit price, status — but the Terms pages
    // are the master's, so for an agent the rows carry no link to them.
    !admin && h('div', { class: 'card' },
      h('div', { class: 'card-head' }, h('h2', {}, t('Recent terms')), book && h('a', { href: '#/terms' }, t('View all →'))),
      table(
        [
          { label: 'ဖိုင်', render: (x) => folderName.get(x.folder_id) ?? '—' },
          { label: t('Term'), render: (x) => (book ? h('a', { href: `#/terms/${x.id}` }, x.description) : x.description) },
          { label: t('Unit price'), align: 'right', render: (x) => money(x.unit_price) },
          { label: t('Closes'), render: (x) => dateTime(x.close_at) },
          { label: t('Status'), render: (x) => badge(x.status) },
        ],
        terms.slice(0, 8),
        { empty: t('No terms yet — create one on the Terms page'), onRowClick: book ? (x) => (location.hash = `#/terms/${x.id}`) : undefined }
      )),
    // Admin: full list of masters
    admin && h('div', { class: 'card' },
      h('div', { class: 'card-head' }, h('h2', {}, t('Masters')), h('a', { href: '#/users?role=master' }, t('View all →'))),
      table(
        [
          { label: t('Username'), render: (u) => h('a', { href: `#/users/${u.id}` }, u.username) },
          { label: t('Name'), render: (u) => u.name ?? '—' },
          { label: t('Balance'), align: 'right', render: (u) => money(u.balance) },
          { label: t('Status'), render: (u) => badge(u.status) },
          { label: t('Created'), render: (u) => dateTime(u.created_at) },
        ],
        mastersList,
        { empty: t('No masters yet'), onRowClick: (u) => (location.hash = `#/users/${u.id}`) }
      )),
    // Settings: Gemini AI API key (stored server-side so the proxy can use it; admin only)
    admin && h('div', { class: 'card', style: 'margin-top:16px' },
      h('div', { class: 'card-head' }, h('h2', {}, 'Settings')),
      (() => {
        const inp = h('input', {
          type: 'password',
          style: 'width:100%;box-sizing:border-box',
          placeholder: 'AIzaSy…',
        });
        const btn = h('button', { class: 'btn btn-primary', style: 'margin-top:8px' }, 'သိမ်းမည်');
        const msg = h('small', { style: 'display:block;margin-top:4px;color:var(--color-success,green)' });
        // Load current state (just whether a key is configured — never expose the value).
        api.get('/ai/key').then(({ configured }) => {
          inp.placeholder = configured ? '(key ထည့်ပြီးပါပြီ — ပြောင်းရန် အသစ်ရိုက်ပါ)' : 'AIzaSy…';
        }).catch(() => {});
        btn.addEventListener('click', async () => {
          const v = inp.value.trim();
          try {
            await api.put('/ai/key', { key: v });
            msg.textContent = v ? 'API key သိမ်းပြီးပါပြီ ✓' : 'API key ဖျက်ပြီးပါပြီ';
            inp.value = '';
            inp.placeholder = v ? '(key ထည့်ပြီးပါပြီ — ပြောင်းရန် အသစ်ရိုက်ပါ)' : 'AIzaSy…';
          } catch (e) { msg.style.color = 'red'; msg.textContent = `${e}`; }
        });
        const wrap = h('div', {}, field('Gemini AI API Key', inp, 'Copy-paste AI ဘာသာပြန်ရန် aistudio.google.com မှ API key ထည့်ပါ'), btn, msg);
        return wrap;
      })()));

  // A new or decided delete request refreshes the dashboard (stops once another page is shown).
  if (admin) return;
  const card = main.querySelector('.delete-requests-card');
  const stop = onLive('slip-cancel-requests', () => {
    if (!card?.isConnected) return stop();
    rerender();
  });
}
