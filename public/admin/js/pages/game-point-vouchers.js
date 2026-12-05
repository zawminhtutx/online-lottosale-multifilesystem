// ဂိမ်းပွိုင့် ကဒ် (game point cards): the admin prints a run of codes with their QR, sells the cards
// for cash, and the buyer loads the points in the app by scanning the QR or typing the code. The
// code on the card is the whole secret, so a printed sheet is money — cancel a card that goes
// missing and it pays nobody.
//
// The points come out of the house's authority: redeeming credits the buyer's game point wallet and
// moves no Ks, because the card was already paid for at the counter.
import { api, session } from '/common/js/api.js';
import { t } from '/common/js/i18n.js';
import { badge, busy, confirmDialog, dateTime, field, h, input, money, mount, openModal, pageHeader, select, table, toast } from '/common/js/ui.js';

const STATUSES = [['', 'All'], ['active', 'Unsold'], ['redeemed', 'Sold / used'], ['void', 'Cancelled']];
const STATUS_TONE = { active: 'good', redeemed: 'muted', void: 'bad' };

const escape = (value) => String(value ?? '').replace(/[&<>"]/g, (character) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[character]));

export default async function gamePointVouchers(main, { query, rerender }) {
  const status = STATUSES.some(([value]) => value === query.get('status')) ? query.get('status') : '';
  const batch = query.get('batch') ?? '';
  const search = query.get('search') ?? '';
  const from = query.get('from') ?? '';
  const to = query.get('to') ?? '';
  // created_by: whose cards. A master is pinned to its own by the server; the admin may pick a seller.
  const createdBy = query.get('created_by') ?? '';

  const params = new URLSearchParams(Object.entries({ status, batch, search, from, to, created_by: createdBy }).filter(([, value]) => value));
  const data = await api.get(`/game-point-vouchers${params.size ? `?${params}` : ''}`);
  const { vouchers, totals, batches, sellers = [], can_pick_seller: canPickSeller } = data;

  const go = (next) => {
    const merged = new URLSearchParams({ status, batch, search, from, to, created_by: createdBy, ...next });
    for (const [key, value] of [...merged]) if (!value) merged.delete(key);
    location.hash = `#/game-point-vouchers${merged.size ? `?${merged}` : ''}`;
  };

  const searchBox = input('search', { type: 'search', placeholder: t('Card code'), value: search });
  searchBox.addEventListener('change', () => go({ search: searchBox.value.trim() }));
  const fromBox = input('from', { type: 'date', value: from, title: t('Printed from') });
  fromBox.addEventListener('change', () => go({ from: fromBox.value }));
  const toBox = input('to', { type: 'date', value: to, title: t('Printed to') });
  toBox.addEventListener('change', () => go({ to: toBox.value }));

  const newButton = h('button', { type: 'button', class: 'btn btn-primary', onclick: () => printRun(rerender) }, t('Print new cards'));
  const sheetButton = h('button', { type: 'button', class: 'btn', onclick: (event) => busy(event.target, () => printSheet(params)).catch(() => {}) },
    t('Print this list'));
  const csvButton = h('button', { type: 'button', class: 'btn', onclick: () => downloadCsv(vouchers) }, t('Export CSV'));

  mount(main,
    pageHeader(t('Game point cards'),
      session.get()?.user?.role === 'master'
        ? t('Your own printed cards. The buyer scans the QR to load points. {cards} card(s) in this list.', { cards: totals.cards })
        : t('Printed cards with a QR the buyer scans to load points. {cards} card(s) in this list.', { cards: totals.cards }),
      newButton, sheetButton, csvButton),
    h('div', { class: 'toolbar' },
      select('status', STATUSES.map(([value, label]) => [value, t(label)]), status, { onchange: (event) => go({ status: event.target.value }) }),
      batches.length > 0 && select('batch', [['', t('All batches')], ...batches.map((row) => [row.batch, `${row.batch} (${row.cards})`])], batch,
        { onchange: (event) => go({ batch: event.target.value }) }),
      canPickSeller && sellers.length > 0 && select('created_by',
        [['', t('All sellers')], ...sellers.map((row) => [row.id, `${row.username} (${row.cards})`])], createdBy,
        { onchange: (event) => go({ created_by: event.target.value }) }),
      searchBox, fromBox, toBox),
    stats(totals),
    table(columns(rerender), vouchers, { empty: t('No cards printed yet') }));
}

function stats(totals) {
  const card = (label, value, sub, tone) => h('div', { class: 'card stat' },
    h('div', { class: 'label' }, label),
    h('div', { class: tone ? `value ${tone}` : 'value' }, value),
    sub && h('div', { class: 'sub' }, sub));
  return h('div', { class: 'stats stats-compact' },
    card(t('Unsold'), money(totals.active), `${money(totals.active_points)} ${t('point')}`, 'amount-pos'),
    card(t('Sold / used'), money(totals.redeemed), `${money(totals.redeemed_points)} ${t('point')}`),
    card(t('Cancelled'), money(totals.void)),
    card(t('Points printed'), money(totals.points), `${money(totals.cards)} ${t('card')}`),
    card(t('Unsold value'), `${money(totals.active_price)} ${t('Ks')}`, t('At the printed price')),
    card(t('Taken in'), `${money(totals.redeemed_price)} ${t('Ks')}`, t('At the printed price')));
}

function columns(rerender) {
  return [
    { label: t('Card code'), render: (row) => h('code', { style: 'font-size:14px;letter-spacing:1px' }, row.code) },
    { label: t('Points'), align: 'right', render: (row) => money(row.points) },
    { label: t('Price'), align: 'right', render: (row) => (row.price === null ? '—' : `${money(row.price)} ${t('Ks')}`) },
    { label: t('Batch'), render: (row) => row.batch ?? '—' },
    { label: t('Status'), render: (row) => h('span', { class: `badge badge-${STATUS_TONE[row.status] ?? 'muted'}` }, t(STATUSES.find(([value]) => value === row.status)?.[1] ?? row.status)) },
    { label: t('Printed'), render: (row) => [dateTime(row.created_at), row.created_by_username && h('div', { class: 'muted' }, row.created_by_username)] },
    { label: t('Seller'), render: (row) => row.created_by_username ?? '—' },
    { label: t('Expires'), render: (row) => row.expires_at ?? '—' },
    { label: t('Used by'), render: (row) => (row.redeemed_by ? [h('a', { href: `#/users/${row.redeemed_by}` }, row.redeemed_by_username), h('div', { class: 'muted' }, dateTime(row.redeemed_at))] : '—') },
    {
      label: t('QR'),
      render: (row) => h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'btn btn-sm', onclick: (event) => busy(event.target, () => showCard(row.id)).catch(() => {}) }, t('Show QR')),
        h('button', { type: 'button', class: 'btn btn-sm', onclick: (event) => busy(event.target, () => sendCardImage(row.id)).catch(() => {}) }, t('Send image')),
        row.status === 'active' && h('button', { type: 'button', class: 'btn btn-sm btn-danger', onclick: (event) => cancelCard(row, event.target, rerender) }, t('Cancel'))),
    },
  ];
}

// A new run: the codes exist only once the server has written them, so the sheet is printed from
// what came back, never from what was asked for.
function printRun(rerender) {
  openModal({
    title: t('Print new cards'),
    body: h('div', { class: 'form-grid' },
      field(t('Points per card'), input('points', { type: 'number', min: 1, step: 1, required: true, value: 1000 })),
      field(t('How many cards'), input('quantity', { type: 'number', min: 1, max: 200, step: 1, required: true, value: 10 }), t('Up to 200 at a time')),
      field(t('Selling price (Ks)'), input('price', { type: 'number', min: 0, step: 1, value: '' }), t('Printed on the card; leave blank to hide it')),
      field(t('Batch'), input('batch', { maxlength: 40, placeholder: t('e.g. DEC-A') }), t('Groups the run, so a sheet can be reprinted')),
      field(t('Expires on'), input('expires_at', { type: 'date' }), t('Leave blank to never expire')),
      field(t('Note'), input('note', { maxlength: 255 }))),
    submitLabel: t('Print'),
    onSubmit: async (values) => {
      const created = await api.post('/game-point-vouchers', {
        points: Number(values.points),
        quantity: Number(values.quantity),
        ...(values.price === '' ? {} : { price: Number(values.price) }),
        ...(values.batch ? { batch: values.batch } : {}),
        ...(values.note ? { note: values.note } : {}),
        ...(values.expires_at ? { expires_at: values.expires_at } : {}),
      });
      toast(t('{n} card(s) printed', { n: created.vouchers.length }));
      printCards(created.vouchers);
      rerender();
    },
  });
}

// The QR as a file, built from the image the server already sent, so sharing needs no second trip.
function cardFile(card) {
  const base64 = card.qr.slice(card.qr.indexOf(',') + 1);
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new File([bytes], `${card.code}.png`, { type: 'image/png' });
}

function saveFile(file) {
  const link = h('a', { href: URL.createObjectURL(file), download: file.name });
  document.body.append(link);
  link.click();
  setTimeout(() => { URL.revokeObjectURL(link.href); link.remove(); }, 1000);
}

// Sends the card's QR as an image — the phone's share sheet where the browser has one (Viber,
// Messenger, mail), otherwise it saves the PNG so it can be attached by hand.
function shareCardFile(card) {
  const file = cardFile(card);
  const text = `${card.code} · ${money(card.points)} ${t('point')}`;
  if (navigator.canShare?.({ files: [file] })) {
    return navigator.share({ files: [file], title: t('Game point card'), text })
      .catch((error) => {
        if (error?.name === 'AbortError') return;
        saveFile(file);
        toast(t('Image saved — attach it to your message'));
      });
  }
  saveFile(file);
  toast(t('Image saved — attach it to your message'));
  return Promise.resolve();
}

// From the list: fetch the one card, then share or save its image.
async function sendCardImage(id) {
  const card = await api.get(`/game-point-vouchers/${id}`);
  await shareCardFile(card);
}

async function showCard(id) {
  const card = await api.get(`/game-point-vouchers/${id}`);
  const imageButton = h('button', { type: 'button', class: 'btn', onclick: (event) => busy(event.target, () => shareCardFile(card)).catch(() => {}) },
    t('Send image'));
  const saveButton = h('button', { type: 'button', class: 'btn', onclick: () => saveFile(cardFile(card)) }, t('Save image'));
  openModal({
    title: t('Game point card'),
    body: h('div', { class: 'qr-card', style: 'text-align:center' },
      h('img', { src: card.qr, alt: card.code, width: 260, height: 260, style: 'image-rendering:pixelated' }),
      h('code', { style: 'display:block;font-size:20px;letter-spacing:2px;margin-top:8px' }, card.code),
      h('div', { class: 'muted' }, `${money(card.points)} ${t('point')}${card.price === null ? '' : ` · ${money(card.price)} ${t('Ks')}`}`),
      card.expires_at && h('div', { class: 'muted' }, `${t('Expires')}: ${card.expires_at}`),
      h('div', { class: 'actions', style: 'justify-content:center;margin-top:10px' }, imageButton, saveButton)),
    submitLabel: t('Print'),
    cancelLabel: t('Close'),
    onSubmit: () => printCards([card]),
  });
}

async function cancelCard(card, button, rerender) {
  if (!(await confirmDialog(
    t('Cancel card {code}? It can never be used after this.', { code: card.code }),
    { title: t('Cancel card'), confirmLabel: t('Cancel card') }))) return;
  await busy(button, async () => {
    await api.post(`/game-point-vouchers/${card.id}/void`);
    toast(t('Card cancelled'));
    rerender();
  }).catch(() => {});
}

// The sheet the counter cuts up: every card carries its QR, its code and its price.
function printSheet(params) {
  const query = new URLSearchParams(params);
  query.set('include_qr', '1');
  return api.get(`/game-point-vouchers?${query}`).then((data) => {
    if (!data.vouchers.length) return void toast(t('No cards printed yet'), 'bad');
    if (data.totals.cards > data.vouchers.length) {
      toast(t('Printing the newest {n} card(s) of this list', { n: data.vouchers.length }));
    }
    printCards(data.vouchers);
  });
}

function printCards(vouchers) {
  const cards = vouchers.map((voucher) => `<div class="card">
      <div class="title">${escape(t('Game point card'))}</div>
      <img src="${voucher.qr}" alt="${escape(voucher.code)}">
      <div class="code">${escape(voucher.code)}</div>
      <div class="points">${money(voucher.points)} ${escape(t('point'))}</div>
      ${voucher.price === null || voucher.price === undefined ? '' : `<div class="price">${money(voucher.price)} ${escape(t('Ks'))}</div>`}
      ${voucher.expires_at ? `<div class="meta">${escape(t('Expires'))}: ${escape(voucher.expires_at)}</div>` : ''}
      ${voucher.batch ? `<div class="meta">${escape(voucher.batch)}</div>` : ''}
    </div>`).join('');
  const frame = h('iframe', { 'aria-hidden': 'true', style: 'position:fixed;right:0;bottom:0;width:0;height:0;border:0' });
  document.body.append(frame);
  const doc = frame.contentWindow.document;
  doc.open();
  doc.write(`<!doctype html><html><head><meta charset="utf-8"><title>${escape(t('Game point cards'))}</title><style>
    body { font: 12px 'Myanmar Text', 'Padauk', system-ui, sans-serif; margin: 8mm; }
    .sheet { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6mm; }
    .card { border: 1px dashed #666; border-radius: 6px; padding: 6mm 4mm; text-align: center; break-inside: avoid; }
    .card img { width: 34mm; height: 34mm; image-rendering: pixelated; }
    .title { font-size: 11px; color: #555; margin-bottom: 2mm; }
    .code { font-family: 'Consolas', monospace; font-size: 15px; letter-spacing: 1px; margin-top: 2mm; }
    .points { font-size: 16px; font-weight: bold; margin-top: 1mm; }
    .price { font-size: 13px; }
    .meta { font-size: 10px; color: #666; }
    @page { margin: 8mm; }
  </style></head><body><div class="sheet">${cards}</div></body></html>`);
  doc.close();
  setTimeout(() => {
    frame.contentWindow.focus();
    frame.contentWindow.print();
    setTimeout(() => frame.remove(), 60000);
  }, 150);
}

function downloadCsv(vouchers) {
  if (!vouchers.length) return void toast(t('No cards printed yet'), 'bad');
  const cell = (value) => {
    const text = value === null || value === undefined ? '' : String(value);
    return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  const lines = [['code', 'points', 'price', 'batch', 'status', 'printed_at', 'printed_by', 'expires_at', 'used_by', 'used_at'].join(',')];
  for (const voucher of vouchers) {
    lines.push([voucher.code, voucher.points, voucher.price, voucher.batch, voucher.status, voucher.created_at,
      voucher.created_by_username, voucher.expires_at, voucher.redeemed_by_username, voucher.redeemed_at].map(cell).join(','));
  }
  const link = h('a', {
    href: URL.createObjectURL(new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' })),
    download: 'game-point-cards.csv',
  });
  document.body.append(link);
  link.click();
  setTimeout(() => { URL.revokeObjectURL(link.href); link.remove(); }, 1000);
}
