import { session } from '/common/js/api.js';
import { startApp } from '/common/js/shell.js';
import dashboard from './pages/dashboard.js';
import users from './pages/users.js';
import userDetail from './pages/user-detail.js';
import terms from './pages/terms.js';
import termDetail from './pages/term-detail.js';
import prizes from './pages/prizes.js';
import prizeAssign from '/common/js/pages/prize-assign.js';
import walletRequests from '/common/js/pages/wallet-requests.js';
import slipCancelRequests from './pages/slip-cancel-requests.js';
import wallet from './pages/wallet.js';
import walletReport from './pages/wallet-report.js';
import walletTransfer from '/common/js/pages/wallet-transfer.js';
import commissions from '/common/js/pages/commissions.js';
import sale from './pages/sale.js';
import masterSettings from './pages/master-settings.js';
import shanSettings from './pages/shan-settings.js';
import gameRoom from './pages/game-room.js';
import gameRooms from './pages/game-rooms.js';
import big2, { big2Settings } from './pages/big2.js';
import boogyi, { boogyiSettingsPage } from './pages/boogyi.js';
import russian, { russianSettings } from './pages/russian.js';
import rummyRooms, { rummySettings } from './pages/myanmar-rummy.js';
import gamePointVouchers from './pages/game-point-vouchers.js';

// The admin only opens master accounts. A master runs its own book and its own tree: files, terms,
// sale, prize rates, agents, users, commissions, wallets and slip-delete requests. An agent runs
// its own users. The sidebar accent follows the role (see shell.js).
const roleOf = (user) => user?.role;
const isAdmin = (user) => roleOf(user) === 'admin';
const isMaster = (user) => roleOf(user) === 'master';
const notAdmin = (user) => !isAdmin(user);
// Pages for one group of roles only; anyone else is sent back to the dashboard.
const onlyFor = (allowed, page) => (main, ctx) =>
  (allowed.includes(roleOf(session.get()?.user)) ? page(main, ctx) : void (location.hash = '#/dashboard'));
const bookOnly = (page) => onlyFor(['master'], page);
const staffOnly = (page) => onlyFor(['master', 'agent'], page);
const adminNav = isAdmin;
// Printing game point cards: the admin always, a master once the admin switches it on.
const sellsPointCards = (user) => isAdmin(user) || Number(user?.point_card_access) === 1;
const masterNav = isMaster;

const usersTab = (role) => (path, query) => path === '/users' && (query.get('role') ?? 'agent') === role;

startApp({
  role: ['admin', 'master', 'agent'],
  title: (user) => ({ master: 'Lotto Master', agent: 'Lotto Agent' }[roleOf(user)] ?? 'Lotto Admin'),
  routes: [
    [/^\/(dashboard)?$/, dashboard],
    [/^\/users$/, users],
    [/^\/users\/(\d+)$/, userDetail],
    [/^\/profile$/, userDetail],
    [/^\/sale(?:\/(\d+))?$/, staffOnly(sale)],
    // အပါတ်စဥ် belongs to the master that opens it: it runs the file, the break, the numbers and the
    // results. An agent only sells into a term (the Sale page), so these pages are the book's own.
    [/^\/terms$/, bookOnly(terms)],
    [/^\/terms\/(\d+)$/, bookOnly(termDetail)],
    [/^\/prizes$/, bookOnly(prizes)],
    [/^\/prize-assign$/, staffOnly(prizeAssign)],
    [/^\/commissions$/, staffOnly(commissions)],
    [/^\/wallet$/, staffOnly(wallet)],
    // ဂိမ်းပွိုင့် ငွေစာရင်း (game wallet win / loss): the admin reads every tree, a master its own, an
    // agent its own users.
    [/^\/wallet-report$/, walletReport],
    [/^\/wallet-transfer$/, staffOnly(walletTransfer)],
    [/^\/wallet-requests$/, staffOnly(walletRequests)],
    [/^\/slip-cancel-requests$/, staffOnly(slipCancelRequests)],
    [/^\/settings$/, bookOnly(masterSettings)],
    [/^\/shan-settings$/, onlyFor(['admin'], shanSettings)],
    // Opening the game room, its hourly rent and the house wallet: the admin's, like game settings.
    [/^\/game-room$/, onlyFor(['admin'], gameRoom)],
    // The house's own rooms, which players walk into without an invitation — a page under Game Room.
    [/^\/game-rooms$/, onlyFor(['admin'], gameRooms)],
    // ဘစ်ဂျူး (Big 2): the house's second game — its settings and its own tables.
    [/^\/big2$/, onlyFor(['admin'], big2)],
    [/^\/boogyi$/, onlyFor(['admin'], boogyi)],
    [/^\/russian$/, onlyFor(['admin'], russian)],
    [/^\/big2-settings$/, onlyFor(['admin'], big2Settings)],
    [/^\/boogyi-settings$/, onlyFor(['admin'], boogyiSettingsPage)],
    [/^\/russian-settings$/, onlyFor(['admin'], russianSettings)],
    [/^\/myanmar-rummy$/, onlyFor(['admin'], rummyRooms)],
    [/^\/myanmar-rummy-settings$/, onlyFor(['admin'], rummySettings)],
    // Game point cards are printed money: the admin prints them, and so does a master the admin has
    // switched on (users.point_card_access). The server refuses everyone else.
    [/^\/game-point-vouchers$/, onlyFor(['admin', 'master'], gamePointVouchers)],
  ],
  nav: [
    { href: '#/dashboard', icon: '◧', label: 'Dashboard', active: (p) => /^\/(dashboard)?$/.test(p) },
    { href: '#/users?role=master', icon: '◆', label: 'Masters', active: usersTab('master'), visible: adminNav },
    { href: '#/users?role=agent', icon: '◎', label: 'Agents', active: usersTab('agent'), visible: masterNav },
    { href: '#/users?role=user', icon: '◉', label: 'Users', active: usersTab('user'), visible: notAdmin },
    { href: '#/sale', icon: '✎', label: 'Sale', active: (p) => p.startsWith('/sale'), visible: notAdmin },
    { href: '#/terms', icon: '▦', label: 'Terms', active: (p) => p.startsWith('/terms'), visible: masterNav },
    { href: '#/prizes', icon: '🏅', label: 'Prize rates', active: (p) => p === '/prizes', visible: masterNav },
    { href: '#/prize-assign', icon: '🔗', label: 'Prize set assign', active: (p) => p === '/prize-assign', visible: notAdmin },
    { href: '#/commissions', icon: '%', label: 'Commission', active: (p) => p === '/commissions', visible: notAdmin },
    { href: '#/wallet', icon: '⇄', label: 'Wallet', active: (p) => p === '/wallet', visible: notAdmin },
    { href: '#/wallet-report', icon: '▤', label: 'ဂိမ်းပွိုင့် ငွေစာရင်း', active: (p) => p === '/wallet-report' },
    { href: '#/wallet-transfer', icon: '⇆', label: 'ငွေ Transfer', active: (p) => p === '/wallet-transfer', visible: notAdmin },
    { href: '#/wallet-requests', icon: '⇅', label: 'Wallet requests', active: (p) => p === '/wallet-requests', visible: notAdmin },
    { href: '#/slip-cancel-requests', icon: '🗑', label: 'Slip delete requests', active: (p) => p === '/slip-cancel-requests', visible: notAdmin },
    { href: '#/settings', icon: '⚙', label: 'Settings', active: (p) => p === '/settings', visible: masterNav },
    { href: '#/game-room', icon: '🎲', label: 'Game Room', active: (p) => p === '/game-room', visible: adminNav,
      children: [
        { href: '#/game-rooms', label: 'ရှမ်းကိုးမီး ကစားခန်းများ', active: (p) => p === '/game-rooms' },
        { href: '#/big2', label: 'ဘစ်ဂျူး (Big 2)', active: (p) => p === '/big2' },
        { href: '#/boogyi', label: 'ဘူကြီး', active: (p) => p === '/boogyi' },
        { href: '#/russian', label: 'ရာရှင် (၁၃ ချပ်)', active: (p) => p === '/russian' },
        { href: '#/myanmar-rummy', label: 'ပိုကာ (၁၃ ချပ်ပိတ်)', active: (p) => p === '/myanmar-rummy' },
      ] },
    { href: '#/shan-settings', icon: '🂡', label: 'ရှမ်းကိုးမီး Settings', active: (p) => p === '/shan-settings', visible: adminNav },
    { href: '#/big2-settings', icon: '⚙', label: 'ဘစ်ဂျူး Settings', active: (p) => p === '/big2-settings', visible: adminNav },
    { href: '#/boogyi-settings', icon: '⚙', label: 'ဘူကြီး Settings', active: (p) => p === '/boogyi-settings', visible: adminNav },
    { href: '#/russian-settings', icon: '⚙', label: 'ရာရှင် Settings', active: (p) => p === '/russian-settings', visible: adminNav },
    { href: '#/myanmar-rummy-settings', icon: '⚙', label: 'ပိုကာ Settings', active: (p) => p === '/myanmar-rummy-settings', visible: adminNav },
    { href: '#/game-point-vouchers', icon: '▦', label: 'Game point cards', active: (p) => p === '/game-point-vouchers', visible: sellsPointCards },
    { href: '#/profile', icon: '👤', label: 'Profile', active: (p) => p === '/profile' },
  ],
});
