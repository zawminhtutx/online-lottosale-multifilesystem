import { config } from '../config.js';
import { all, db, one, withTransaction } from '../db.js';
import { canAccess, loadAccessibleUser } from '../auth.js';
import { assertTermVisible, managesFolder } from '../books.js';
import { badRequest, forbidden, notFound } from '../errors.js';
import { betTypeFitsTerm, expandInput } from '../rules.js';
import { applyBalance, offWallet } from './wallet.js';

export function isTermOpenForBetting(term, now = new Date()) {
  // Old saved files used "active" before terms were renamed to "open".  They remain sellable
  // when opened in the new WPF client instead of appearing open but rejecting every slip.
  if (!['open', 'active'].includes(term.status)) return false;
  if (term.open_at && now < new Date(term.open_at)) return false;
  if (term.close_at && now >= new Date(term.close_at)) return false;
  return true;
}

export async function getTicket(client, id) {
  const ticket = await one(
    client,
    `SELECT t.*, u.username, u.name AS user_name, tm.description AS term_description, tm.game, tm.unit_price
     FROM tickets t JOIN users u ON u.id = t.user_id JOIN terms tm ON tm.id = t.term_id
     WHERE t.id = ?`,
    [id]
  );
  if (!ticket) return null;
  ticket.groups = await all(client, 'SELECT * FROM ticket_groups WHERE ticket_id = ? ORDER BY id', [id]);
  ticket.items = await all(
    client,
    `SELECT ti.*, bt.description AS bet_type
     FROM ticket_items ti JOIN bet_types bt ON bt.id = ti.bet_type_id
     WHERE ti.ticket_id = ? ORDER BY ti.serial`,
    [id]
  );
  return ticket;
}

// With dryRun, runs every check and returns the priced ticket without saving or charging it.
// Numbers a ticket entry bets on: the client's explicit expansion when given (POS patterns
// like "1P" or "SS"), otherwise the server's own digits / R expansion of the input.
function entryNumbers(bt, entry) {
  if (!entry.numbers) return expandInput(bt, entry.input);
  for (const n of entry.numbers) {
    if (n.length !== bt.digits) throw badRequest(`${bt.description}: "${n}" must be ${bt.digits} digit(s)`);
  }
  return entry.numbers;
}

// Slip numbers run per user within each term. Who typed the slip sets the prefix: admin A,
// master M, agent G, user S — e.g. "S-user1-0001", "A-user1-0002". Every term starts again at
// 0001. Counting the user's slips (cancelled ones too) keeps the numbers unique in the write tx.
const slipPrefix = (role) => ({ admin: 'A', master: 'M', agent: 'G', user: 'S' }[role] || 'S');

export async function nextSlipNo(client, termId, user, actor = user) {
  // A dealer's Buy slips run in their own B sequence (nextBuySlipNo), so they are left out here.
  const { n } = await one(client, `SELECT COUNT(*) + 1 AS n FROM tickets
    WHERE term_id = ? AND user_id = ? AND kind = 'sale'`, [termId, user.id]);
  return `${slipPrefix(actor.role)}-${user.username}-${String(n).padStart(4, '0')}`;
}

// An outside dealer's lay-off is deliberately a normal ticket with negative lines.  It has its
// own B prefix, so it is visible in Slips without being mixed into a sale sequence.
export async function nextBuySlipNo(client, termId, dealer) {
  const { n } = await one(client, `SELECT COUNT(*) + 1 AS n FROM tickets
    WHERE term_id = ? AND user_id = ? AND kind = 'purchase'`, [termId, dealer.id]);
  return `B-${dealer.username}-${String(n).padStart(4, '0')}`;
}

// What the house keeps out of a lay-off: the dealer's own discount2, per bet type.  It is the
// buy-side counterpart of the discount a customer is sold at (user_discounts.discount), and the
// Access column DISCOUNT2 the offline system prices its Buy page with.
export async function buyDiscounts(client, dealerId) {
  const rows = await all(client, 'SELECT bet_type_id, discount2 FROM user_discounts WHERE user_id = ?', [dealerId]);
  return new Map(rows.map((d) => [d.bet_type_id, Number(d.discount2) || 0]));
}

// One Buy line's share of the money, from its signed amount and the commission percent stored on
// it.  The same arithmetic as a sale (net = gross - discount): a Buy amount is negative, so its
// discount is negative too and the net the dealer is credited is smaller than the face amount.
export function buyLineNet(amount, discountPct) {
  return amount - Math.round((amount * (Number(discountPct) || 0)) / 100);
}

export async function placePurchaseTicket(actor, { term_id, dealer, entries, note = null }, clientIp = null) {
  const commission = await buyDiscounts(db, dealer.id);
  const result = await withTransaction(async (tx) => {
    const term = await one(tx, 'SELECT * FROM terms WHERE id = ?', [term_id]);
    if (!term) throw notFound('Term not found');
    if (!['open', 'active', 'closed'].includes(term.status)) throw badRequest('Purchases can only be entered before the result');
    const slipNo = await nextBuySlipNo(tx, term.id, dealer);
    const priced = entries.map((item) => {
      const amount = item.units * term.unit_price;
      const discountPct = commission.get(item.bet_type_id) ?? 0;
      return { ...item, amount, discountPct, lineDiscount: Math.round((amount * discountPct) / 100) };
    });
    const gross = priced.reduce((sum, i) => sum + i.amount, 0);
    const discountTotal = priced.reduce((sum, i) => sum + i.lineDiscount, 0);
    const net = gross - discountTotal;
    const ticket = await one(tx,
      `INSERT INTO tickets (term_id, slip_no, kind, user_id, agent_id, gross_amount, discount_amount, net_amount, created_by, client_ip, note)
       VALUES (?, ?, 'purchase', ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
      [term.id, slipNo, dealer.id, dealer.parent_id, gross, discountTotal, net, actor.id, clientIp, note]
    );
    await tx.execute({
      sql: `INSERT INTO ticket_items
              (ticket_id, term_id, bet_type_id, number, units, amount, discount, serial, multiplier)
            VALUES ${priced.map(() => '(?,?,?,?,?,?,?,?,?)').join(',')}`,
      args: priced.flatMap((item, index) => [
        ticket.id, term.id, item.bet_type_id, item.number, item.units,
        item.amount, item.discountPct, index + 1, item.multiplier,
      ]),
    });
    // Negative net means the house paid the dealer for taking this lay-off, commission already
    // taken off.  A winning line has a negative payout at settlement, which takes the dealer's
    // owed amount back in the same wallet ledger used by ordinary slips.
    await applyBalance(tx, dealer.id, -net, 'bet', {
      allowCredit: true, ticketId: ticket.id, createdBy: actor.id, note: `Buy slip ${slipNo}`,
    });
    return ticket.id;
  });
  return getTicket(db, result);
}

function canSaveOver(actor, bettor) {
  if (actor.role === 'admin') return true;
  if (['master', 'agent', 'user'].includes(actor.role) && Number(actor.sale_over) === 1) return true;
  // A master or an agent granted this user the right to have over-break bets accepted.
  return bettor?.role === 'user' && Number(bettor.sale_over) === 1;
}

export async function placeTicket(actor, { term_id, user_id, entries, dry_run: dryRun = false, save_over: saveOver = false }, clientIp) {
  const bettor = await loadAccessibleUser(db, actor, user_id ?? actor.id);
  if (bettor.role !== 'user') throw badRequest('Only accounts with role "user" can hold tickets');
  if (bettor.status !== 'active') throw forbidden('Account is not active');

  // Pricing data that does not change while betting; read outside the write lock.
  const [betTypes, rates, discounts, prizeSet] = await Promise.all([
    all(db, 'SELECT * FROM bet_types'),
    all(db, `SELECT * FROM prize_rates WHERE prize_set_id = ? AND side = 'sale'`, [bettor.prize_set_id]),
    all(db, 'SELECT * FROM user_discounts WHERE user_id = ?', [bettor.id]),
    one(db, 'SELECT twod_multiplier FROM prize_sets WHERE id = ?', [bettor.prize_set_id]),
  ]);
  const typeById = new Map(betTypes.map((t) => [t.id, t]));
  const rateByType = new Map(rates.map((r) => [r.bet_type_id, r]));
  const discountByType = new Map(discounts.map((d) => [d.bet_type_id, d.discount]));

  const groups = entries.map((e) => {
    const bt = typeById.get(e.bet_type_id);
    if (!bt || !bt.is_active) throw badRequest(`Unknown bet type ${e.bet_type_id}`);
    const rate = rateByType.get(bt.id);
    if (!rate || rate.multiplier <= 0) throw badRequest(`${bt.description} is not offered`);
    // prize_rates.discount of -1 (Access convention) means "use the customer's own discount".
    const discountPct = rate.discount >= 0 ? rate.discount : discountByType.get(bt.id) ?? 0;
    // 3D lines also record the Twod odds they would be paid at (see settlement).
    const twodMultiplier = bt.code === '3D' ? prizeSet?.twod_multiplier ?? 0 : null;
    return { bt, input: e.input, units: e.units, numbers: entryNumbers(bt, e), multiplier: rate.multiplier, twodMultiplier, discountPct };
  });

  const itemCount = groups.reduce((n, g) => n + g.numbers.length, 0);
  if (itemCount > config.maxItemsPerTicket) {
    throw badRequest(`A ticket may contain at most ${config.maxItemsPerTicket} numbers`);
  }

  // A dry run never writes, so it must not queue behind other slips for the write lock: it runs
  // the same checks with plain reads and returns before the first INSERT. Only a real save opens
  // the write transaction, whose lock makes the read-check-write of the break limits safe.
  const place = async (tx) => {
    const term = await one(tx, 'SELECT * FROM terms WHERE id = ?', [term_id]);
    if (!term) throw notFound('Term not found');
    await assertTermVisible(tx, bettor, term);
    if (saveOver && !canSaveOver(actor, bettor)) {
      const folder = term.folder_id
        ? await one(tx, 'SELECT master_id FROM term_folders WHERE id = ?', [term.folder_id])
        : null;
      // A master runs its own file: the break, and saving past it, need no extra grant.
      if (!managesFolder(actor, folder ?? { master_id: null })) throw forbidden('Saving over the unit break is not allowed');
    }
    if (!isTermOpenForBetting(term)) throw badRequest('Betting is closed for this term');
    for (const g of groups) {
      if (!betTypeFitsTerm(g.bt, term.game)) throw badRequest(`This term is ${term.game} only (${g.bt.description} not allowed)`);
    }

    // Every number of the slip is checked on its own and, where needed, cut down or left out —
    // the slip is not refused as a whole. In order:
    //   closed number          -> not saved
    //   hot number             -> quota based on the amount that fits in the number's break
    //                             (2D uses the configured %, 3D uses one hundredth of it)
    //   own Max Unit           -> whatever is left of it (not saved when nothing is)
    //   unit break             -> whatever is left of it (not saved when the break is full)
    // A group with any number changed or left out is saved as one plain line per number.
    // `adjustments` lists every change so the apps can show it after saving.
    // Master and admin bypass all four rules (blocked, hot, max_unit, break).
    const masterOrAdmin = actor.role === 'admin' || actor.role === 'master';
    const [blockedRows, limits, userLimits, hotRows, totals, own] = await Promise.all([
      all(tx, 'SELECT bet_type_id, number FROM term_blocked_numbers WHERE term_id = ?', [term.id]),
      all(tx, 'SELECT bet_type_id, max_units FROM term_unit_limits WHERE term_id = ? AND max_units > 0', [term.id]),
      all(tx, 'SELECT bet_type_id, max_units FROM term_user_limits WHERE term_id = ? AND user_id = ?', [term.id, bettor.id]),
      all(tx, 'SELECT bet_type_id, number FROM term_hot_numbers WHERE term_id = ?', [term.id]),
      all(tx, 'SELECT bet_type_id, number, units FROM v_number_totals WHERE term_id = ?', [term.id]),
      all(
        tx,
        `SELECT ti.bet_type_id, ti.number, SUM(ti.units) AS units
         FROM ticket_items ti JOIN tickets t ON t.id = ti.ticket_id
         WHERE t.term_id = ? AND t.user_id = ? AND t.status <> 'cancelled'
         GROUP BY ti.bet_type_id, ti.number`,
        [term.id, bettor.id]
      ),
    ]);
    const keyOf = (typeId, number) => `${typeId}:${number}`;
    const blocked = new Set(blockedRows.map((b) => keyOf(b.bet_type_id, b.number)));
    // Hot is exact bet_type+number only (45 hot does not make 45R / 54 hot).
    const hot = new Set(hotRows.map((r) => keyOf(r.bet_type_id, r.number)));
    const isHot = (btId, n) => hot.has(keyOf(btId, n));
    const breakByType = new Map(limits.map((l) => [l.bet_type_id, l.max_units]));
    const userMaxByType = new Map(userLimits.map((l) => [l.bet_type_id, l.max_units]));
    const taken = new Map(totals.map((e) => [keyOf(e.bet_type_id, e.number), e.units])); // everyone's units so far
    const mine = new Map(own.map((e) => [keyOf(e.bet_type_id, e.number), e.units])); // this user's units so far
    const unitsWithinBreak = (betType, key, requested, currentTaken) => {
      const cap = breakByType.get(betType.id);
      if (saveOver || cap === undefined) return requested;
      return Math.min(requested, Math.max(0, cap - (currentTaken.get(key) ?? 0)));
    };
    // A hot number is reduced independently, even on a hot-only slip.  2D uses the configured
    // percentage directly (10% of 1,000 is 100); 3D is scaled by another 100 (10% of 1,000 is 1).
    // The percentage is always calculated after limiting the request to its remaining break.
    const hotUnits = (betType, requested) => Math.floor(
      requested * (term.hot_percent ?? 10) / (betType.digits === 3 ? 10000 : 100)
    );
    // A 3D slip made up entirely of hot numbers is accepted only when every hot number carries
    // the same total requested units. For example, 123 × 1,000 plus 456 × 1,000 is eligible;
    // 123 × 1,000 plus 456 × 2,000 is left out in full. A single hot number is also left out.
    const isThreeDHotOnly = groups.length > 0 && groups.every((g) =>
      g.bt.digits === 3 && g.numbers.every((n) => isHot(g.bt.id, n))
    );
    const threeDHotOnlyHasEqualUnits = (() => {
      if (!isThreeDHotOnly) return true;
      const requestedByNumber = new Map();
      const breakTaken = new Map(taken);
      for (const g of groups) {
        for (const n of g.numbers) {
          const key = keyOf(g.bt.id, n);
          const withinBreak = unitsWithinBreak(g.bt, key, g.units, breakTaken);
          requestedByNumber.set(key, (requestedByNumber.get(key) ?? 0) + withinBreak);
          breakTaken.set(key, (breakTaken.get(key) ?? 0) + withinBreak);
        }
      }
      const amounts = [...requestedByNumber.values()];
      return amounts.length >= 2 && amounts.every((amount) => amount === amounts[0]);
    })();

    const adjustments = [];
    const savedGroups = [];
    for (const g of groups) {
      const kept = [];
      let changed = false;
      for (const n of g.numbers) {
        const key = keyOf(g.bt.id, n);
        let units = g.units;
        let reason = null;
        if (!masterOrAdmin && blocked.has(key)) {
          units = 0;
          reason = 'closed';
        }
        if (!masterOrAdmin && units > 0 && isHot(g.bt.id, n)) {
          if (g.bt.digits === 3 && isThreeDHotOnly && !threeDHotOnlyHasEqualUnits) {
            units = 0;
            reason = 'hot';
          } else {
            const quota = hotUnits(g.bt, unitsWithinBreak(g.bt, key, g.units, taken));
            if (units > quota) { units = quota; reason = 'hot'; }
          }
        }
        const userMax = userMaxByType.get(g.bt.id);
        if (!masterOrAdmin && units > 0 && userMax !== undefined) {
          const left = Math.max(0, userMax - (mine.get(key) ?? 0));
          if (units > left) { units = left; reason = 'max_unit'; }
        }
        const cap = breakByType.get(g.bt.id);
        if (!masterOrAdmin && !saveOver && units > 0 && cap !== undefined) {
          const left = Math.max(0, cap - (taken.get(key) ?? 0));
          if (units > left) { units = left; reason = left > 0 ? 'break' : 'break_full'; }
        }
        if (reason) {
          changed = true;
          adjustments.push({ bet_type_id: g.bt.id, number: n, requested: g.units, saved: units, reason, percent: reason === 'hot' ? term.hot_percent : undefined });
        }
        if (units > 0) {
          kept.push({ number: n, units });
          taken.set(key, (taken.get(key) ?? 0) + units); // later lines of this slip see these units too
          mine.set(key, (mine.get(key) ?? 0) + units);
        }
      }
      if (!changed) savedGroups.push(g);
      else for (const k of kept) savedGroups.push({ ...g, input: k.number, numbers: [k.number], units: k.units });
    }
    if (!savedGroups.length) throw badRequest('Nothing to save: every number is closed, full or at its limit');
    groups.splice(0, groups.length, ...savedGroups);

    let gross = 0;
    let discountTotal = 0;
    for (const g of groups) {
      g.amount = g.units * term.unit_price;
      g.lineDiscount = Math.round((g.amount * g.discountPct) / 100);
      gross += g.amount * g.numbers.length;
      discountTotal += g.lineDiscount * g.numbers.length;
    }
    const net = gross - discountTotal;

    if (dryRun) {
      const { balance } = await one(tx, 'SELECT balance FROM users WHERE id = ?', [bettor.id]);
      return {
        preview: {
          term_id: term.id,
          user_id: bettor.id,
          unit_price: term.unit_price,
          gross_amount: gross,
          discount_amount: discountTotal,
          net_amount: net,
          balance,
          balance_after: balance - net,
          unlimited: !!bettor.unlimited,
          sufficient: !!bettor.unlimited || balance >= net,
          adjustments,
          items: groups.flatMap((g) => g.numbers.map((number) => ({
            bet_type_id: g.bt.id, input: String(g.input).toUpperCase(), number, units: g.units,
            amount: g.amount, discount: g.discountPct, multiplier: g.multiplier, twod_multiplier: g.twodMultiplier,
          }))),
        },
      };
    }

    const slipNo = await nextSlipNo(tx, term.id, bettor, actor);
    const ticket = await one(
      tx,
      `INSERT INTO tickets
         (term_id, slip_no, user_id, agent_id, gross_amount, discount_amount, net_amount, created_by, client_ip)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
      [term.id, slipNo, bettor.id, bettor.parent_id, gross, discountTotal, net, actor.id, clientIp]
    );

    // All pattern groups in one INSERT (each old per-group round trip was a network hop to the
    // DB). Ids are assigned in VALUES order, so sorting them ascending maps them back.
    const grouped = groups.filter((g) => g.numbers.length > 1);
    const groupIdOf = new Map();
    if (grouped.length) {
      const rows = await all(
        tx,
        `INSERT INTO ticket_groups (ticket_id, input, bet_type_id, units)
         VALUES ${grouped.map(() => '(?,?,?,?)').join(',')} RETURNING id`,
        grouped.flatMap((g) => [ticket.id, String(g.input).toUpperCase(), g.bt.id, g.units])
      );
      const ids = rows.map((r) => r.id).sort((a, b) => a - b);
      grouped.forEach((g, i) => groupIdOf.set(g, ids[i]));
    }
    const itemRows = [];
    let serial = 0;
    for (const g of groups) {
      const groupId = groupIdOf.get(g) ?? null;
      for (const n of g.numbers) {
        itemRows.push([ticket.id, term.id, g.bt.id, n, g.units, g.amount, g.discountPct, groupId, ++serial, g.multiplier, g.twodMultiplier]);
      }
    }
    await tx.execute({
      sql: `INSERT INTO ticket_items
              (ticket_id, term_id, bet_type_id, number, units, amount, discount, group_id, serial, multiplier, twod_multiplier)
            VALUES ${itemRows.map(() => '(?,?,?,?,?,?,?,?,?,?,?)').join(',')}`,
      args: itemRows.flat(),
    });

    await applyBalance(tx, bettor.id, -net, 'bet', {
      allowCredit: true,
      ticketId: ticket.id, createdBy: actor.id, note: `Slip ${slipNo}`,
    });
    return { id: ticket.id, adjustments };
  };
  const result = dryRun ? await place(db) : await withTransaction(place);

  if (result.preview) return result.preview;
  return { ...(await getTicket(db, result.id)), adjustments: result.adjustments };
}

// One row of the slip edit / delete log the slip's owner sees in their app (see slip_edit_logs).
function slipLog(ticket, actor, { action, lines = null, netAfter, refund }) {
  return {
    sql: `INSERT INTO slip_edit_logs (ticket_id, term_id, user_id, slip_no, action, lines, net_before, net_after, refund, created_by)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [ticket.id, ticket.term_id, ticket.user_id, ticket.slip_no, action, lines && JSON.stringify(lines),
      ticket.net_amount, netAfter, refund, actor.id],
  };
}

// Edit an active slip before results. Any change to a grouped line turns its whole group (e.g.
// "12R") into individual plain lines. The wallet is debited or refunded for the new net total.
export async function editTicketItems(actor, ticketId, changes, { keepGroups = false } = {}) {
  if (!['admin', 'master'].includes(actor.role)) throw forbidden('Only admin and master accounts can edit slips');
  await withTransaction(async (tx) => {
    const ticket = await one(
      tx,
      `SELECT t.*, tm.status AS term_status, tm.unit_price, ${offWallet('t')} AS off_wallet FROM tickets t JOIN terms tm ON tm.id = t.term_id WHERE t.id = ?`,
      [ticketId]
    );
    if (!ticket) throw notFound('Ticket not found');
    if (!(await canAccess(tx, actor, { id: ticket.user_id }))) throw notFound('Ticket not found');
    if (ticket.status !== 'active') throw badRequest(`Ticket is already ${ticket.status}`);
    if (!['open', 'active', 'closed'].includes(ticket.term_status)) throw badRequest('Term already has results');
    // A Buy slip keeps every figure negative, so the editor does too: a caller sends -4 to leave
    // 4 units bought back, and 0 to drop the line, whichever kind of slip it is.
    const buy = ticket.kind === 'purchase';

    const items = await all(
      tx,
      `SELECT ti.id, ti.bet_type_id, ti.number, ti.units, ti.discount, ti.group_id,
              bt.description AS bet_type, bt.digits
       FROM ticket_items ti JOIN bet_types bt ON bt.id = ti.bet_type_id WHERE ti.ticket_id = ? ORDER BY ti.serial`,
      [ticket.id]
    );
    const editedValues = new Map(items.map((i) => [i.id, {
      number: i.number,
      units: i.units,
      discount: i.discount,
    }]));
    const groupsToUngroup = new Set();
    for (const c of changes) {
      const item = items.find((i) => i.id === c.id);
      if (!item) throw badRequest(`Line ${c.id} is not on this slip`);
      const next = editedValues.get(item.id);
      if (c.number !== undefined) {
        if (c.number.length !== item.digits) throw badRequest(`${item.bet_type}: number must be ${item.digits} digit(s)`);
        next.number = c.number;
      }
      // Mixing the signs would silently turn a lay-off into a sale on the same slip.
      if (buy ? c.units > 0 : c.units < 0) {
        throw badRequest(buy ? `${item.bet_type} ${item.number}: Buy units must be negative` : `${item.bet_type} ${item.number}: units cannot be negative`);
      }
      next.units = c.units;
      if (c.discount !== undefined) next.discount = c.discount;
      if (c.ungroup && item.group_id) groupsToUngroup.add(item.group_id);
    }
    const edited = items.filter((i) => {
      const next = editedValues.get(i.id);
      return next.number !== i.number || next.units !== i.units || next.discount !== i.discount;
    });
    if (!edited.length && !groupsToUngroup.size) return;
    // Signed, so this is "still on the slip" for a sale (+) and a purchase (-) alike.
    const kept = items.filter((i) => editedValues.get(i.id).units !== 0);
    const lines = edited.map((i) => {
      const next = editedValues.get(i.id);
      return {
        bet_type: i.bet_type,
        number: i.number,
        before: { units: i.units, discount: i.discount },
        after: { number: next.number, units: next.units, discount: next.discount },
      };
    });

    // Every line dropped: cancel the slip as a whole (its lines stay so it can still be opened).
    if (!kept.length) {
      await tx.batch([
        { sql: `UPDATE tickets SET status = 'cancelled', cancelled_at = datetime('now') WHERE id = ?`, args: [ticket.id] },
        slipLog(ticket, actor, { action: 'cancel', lines, netAfter: 0, refund: ticket.off_wallet ? 0 : ticket.net_amount }),
      ]);
      if (!ticket.off_wallet) await applyBalance(tx, ticket.user_id, ticket.net_amount, 'refund', {
        allowCredit: true, ticketId: ticket.id, createdBy: actor.id, note: `Cancel slip ${ticket.slip_no}`,
      });
      return;
    }

    // Only a sale is held to the sales ledger's rules.  A lay-off never adds to what the house
    // is carrying - it is how the house gets out of it - so the break, Max Unit, closed-number
    // and 3D hot-number checks are not applied to one, exactly as POST /terms/:id/purchases
    // does not apply them when the Buy slip is first written.
    if (!buy) {
      // Unlike a simple refund, a replacement number (or more units) must be acceptable under
      // the rules as they stand now.  Start the running totals without this ticket, then add its
      // edited final lines so an item moving from (say) 12 to 34 frees 12 before it occupies 34.
      const [term, blockedRows, breakRows, userLimitRows, hotRows, totals, own] = await Promise.all([
        one(tx, 'SELECT * FROM terms WHERE id = ?', [ticket.term_id]),
        all(tx, 'SELECT bet_type_id, number FROM term_blocked_numbers WHERE term_id = ?', [ticket.term_id]),
        all(tx, 'SELECT bet_type_id, max_units FROM term_unit_limits WHERE term_id = ? AND max_units > 0', [ticket.term_id]),
        all(tx, 'SELECT bet_type_id, max_units FROM term_user_limits WHERE term_id = ? AND user_id = ?', [ticket.term_id, ticket.user_id]),
        all(tx, 'SELECT bet_type_id, number FROM term_hot_numbers WHERE term_id = ?', [ticket.term_id]),
        all(tx, 'SELECT bet_type_id, number, units FROM v_number_totals WHERE term_id = ?', [ticket.term_id]),
        all(tx,
          `SELECT ti.bet_type_id, ti.number, SUM(ti.units) AS units
           FROM ticket_items ti JOIN tickets t ON t.id = ti.ticket_id
           WHERE t.term_id = ? AND t.user_id = ? AND t.status <> 'cancelled'
           GROUP BY ti.bet_type_id, ti.number`,
          [ticket.term_id, ticket.user_id]
        ),
      ]);
      const keyOf = (typeId, number) => `${typeId}:${number}`;
      const subtractTicket = (rows) => {
        const result = new Map(rows.map((r) => [keyOf(r.bet_type_id, r.number), Number(r.units)]));
        for (const item of items) {
          const key = keyOf(item.bet_type_id, item.number);
          result.set(key, Math.max(0, (result.get(key) ?? 0) - item.units));
        }
        return result;
      };
      const taken = subtractTicket(totals);
      const mine = subtractTicket(own);
      const blocked = new Set(blockedRows.map((r) => keyOf(r.bet_type_id, r.number)));
      const hot = new Set(hotRows.map((r) => keyOf(r.bet_type_id, r.number)));
      const breakByType = new Map(breakRows.map((r) => [r.bet_type_id, Number(r.max_units)]));
      const userMaxByType = new Map(userLimitRows.map((r) => [r.bet_type_id, Number(r.max_units)]));
      for (const item of kept) {
        const next = editedValues.get(item.id);
        if (!betTypeFitsTerm(item, term.game)) throw badRequest(`This term is ${term.game} only (${item.bet_type} not allowed)`);
        const key = keyOf(item.bet_type_id, next.number);
        if (blocked.has(key)) throw badRequest(`${next.number} is closed`);
        const total = (taken.get(key) ?? 0) + next.units;
        const mineTotal = (mine.get(key) ?? 0) + next.units;
        const breakLimit = breakByType.get(item.bet_type_id);
        const userLimit = userMaxByType.get(item.bet_type_id);
        if (breakLimit !== undefined && total > breakLimit) throw badRequest(`${next.number} is over the unit break`);
        if (userLimit !== undefined && mineTotal > userLimit) throw badRequest(`${next.number} is over this user's Max Unit`);
        taken.set(key, total);
        mine.set(key, mineTotal);
      }
      // Keep the special 3D hot-number rule intact after an edit as well: a hot-only slip needs
      // at least two distinct numbers and all of them must carry the same units.
      const hotOnly3D = kept.length > 0 && kept.every((item) => {
        const next = editedValues.get(item.id);
        return item.digits === 3 && hot.has(keyOf(item.bet_type_id, next.number));
      });
      if (hotOnly3D) {
        const units = kept.map((item) => editedValues.get(item.id).units);
        const numbers = new Set(kept.map((item) => keyOf(item.bet_type_id, editedValues.get(item.id).number)));
        if (numbers.size < 2 || !units.every((u) => u === units[0])) {
          throw badRequest('3D hot-only slips need at least two hot numbers with equal units');
        }
      }
    }

    // Totals of the lines left, priced like placeTicket does.
    let gross = 0;
    let discount = 0;
    for (const i of kept) {
      const next = editedValues.get(i.id);
      const amount = next.units * ticket.unit_price;
      gross += amount;
      discount += Math.round((amount * next.discount) / 100);
    }
    const net = gross - discount;
    const groupIdsToUngroup = new Set(groupsToUngroup);
    if (!keepGroups) for (const item of edited) if (item.group_id) groupIdsToUngroup.add(item.group_id);
    const groupedUnitUpdates = keepGroups
      ? [...new Map(edited.filter((item) => item.group_id).map((item) => [item.group_id, editedValues.get(item.id).units])).entries()]
      : [];
    await tx.batch([
      ...edited.map((i) => (editedValues.get(i.id).units === 0
        ? { sql: 'DELETE FROM ticket_items WHERE id = ?', args: [i.id] }
        : {
            sql: 'UPDATE ticket_items SET number = ?, units = ?, amount = ?, discount = ? WHERE id = ?',
            args: [
              editedValues.get(i.id).number,
              editedValues.get(i.id).units,
              editedValues.get(i.id).units * ticket.unit_price,
              editedValues.get(i.id).discount,
              i.id,
            ],
          })),
      // A group with any line changed no longer has one units figure: its lines become plain lines.
      ...[...groupIdsToUngroup].map((g) => ({
        sql: 'UPDATE ticket_items SET group_id = NULL WHERE group_id = ?', args: [g],
      })),
      ...groupedUnitUpdates.map(([groupId, units]) => ({
        sql: 'UPDATE ticket_groups SET units = ? WHERE id = ?', args: [units, groupId],
      })),
      {
        sql: `DELETE FROM ticket_groups WHERE ticket_id = ?
                AND id NOT IN (SELECT group_id FROM ticket_items WHERE ticket_id = ? AND group_id IS NOT NULL)`,
        args: [ticket.id, ticket.id],
      },
      { sql: 'UPDATE tickets SET gross_amount = ?, discount_amount = ?, net_amount = ? WHERE id = ?', args: [gross, discount, net, ticket.id] },
      slipLog(ticket, actor, { action: 'edit', lines, netAfter: net, refund: ticket.off_wallet ? 0 : ticket.net_amount - net }),
    ]);
    const balanceDelta = ticket.net_amount - net;
    if (balanceDelta !== 0 && !ticket.off_wallet) {
      await applyBalance(tx, ticket.user_id, balanceDelta, balanceDelta > 0 ? 'refund' : 'bet', {
        allowCredit: true,
        ticketId: ticket.id,
        createdBy: actor.id,
        note: `Edit slip ${ticket.slip_no}`,
      });
    }
  });
  return getTicket(db, ticketId);
}

export async function editTicketGroup(actor, ticketId, groupId, values) {
  const ticket = await getTicket(db, ticketId);
  if (!ticket) throw notFound('Ticket not found');
  const items = ticket.items.filter((item) => item.group_id === groupId);
  if (!items.length) throw notFound('Slip group not found');
  return editTicketItems(actor, ticketId, items.map((item) => ({
    id: item.id, units: values.units, discount: values.discount,
  })), { keepGroups: true });
}

// Moving an active sale to another customer is a financial change, not merely a display rename:
// return the old customer's payment and charge the new customer's wallet in the same transaction.
export async function changeTicketUser(actor, ticketId, userId) {
  if (!['admin', 'master'].includes(actor.role)) throw forbidden('Only admin and master accounts can change a slip customer');
  await withTransaction(async (tx) => {
    const ticket = await one(tx, `SELECT t.*, tm.status AS term_status FROM tickets t
      JOIN terms tm ON tm.id = t.term_id WHERE t.id = ?`, [ticketId]);
    if (!ticket || !(await canAccess(tx, actor, { id: ticket.user_id }))) throw notFound('Ticket not found');
    if (ticket.kind !== 'sale') throw badRequest('Buy slip customer cannot be changed here');
    if (ticket.status !== 'active' || !['open', 'active', 'closed'].includes(ticket.term_status)) {
      throw badRequest('Only an active slip before results can change customer');
    }
    if (ticket.user_id === userId) return;
    const nextUser = await loadAccessibleUser(tx, actor, userId);
    if (nextUser.role !== 'user' || nextUser.status !== 'active') throw badRequest('Choose an active user account');

    await applyBalance(tx, ticket.user_id, ticket.net_amount, 'refund', {
      ticketId: ticket.id, createdBy: actor.id, note: `Move slip ${ticket.slip_no} to ${nextUser.username}`,
    });
    await applyBalance(tx, nextUser.id, -ticket.net_amount, 'bet', {
      allowCredit: true, ticketId: ticket.id, createdBy: actor.id, note: `Moved slip ${ticket.slip_no} from previous customer`,
    });
    await tx.batch([
      { sql: 'UPDATE tickets SET user_id = ?, agent_id = ? WHERE id = ?', args: [nextUser.id, nextUser.parent_id, ticket.id] },
      { sql: `INSERT INTO audit_logs (user_id, action, detail) VALUES (?, 'ticket.change_user', ?)`,
        args: [actor.id, JSON.stringify({ ticketId: ticket.id, slipNo: ticket.slip_no, fromUserId: ticket.user_id, toUserId: nextUser.id })] },
    ]);
  });
  return getTicket(db, ticketId);
}

export async function cancelTicket(actor, ticketId, { fromDeleteRequest = false } = {}) {
  await withTransaction(async (tx) => {
    const ticket = await one(
      tx,
      `SELECT t.*, tm.status AS term_status, tm.open_at, tm.close_at, ${offWallet('t')} AS off_wallet
       FROM tickets t JOIN terms tm ON tm.id = t.term_id
       WHERE t.id = ?`,
      [ticketId]
    );
    if (!ticket || !(await canAccess(tx, actor, { id: ticket.user_id }))) throw notFound('Ticket not found');
    if (ticket.status !== 'active') throw badRequest(`Ticket is already ${ticket.status}`);

    // The admin and a master may still cancel after betting closed, up to the term's results.
    // An agent only while betting is open — except a slip-delete request from its own user,
    // which it may approve until results (same window as master).
    if (['admin', 'master'].includes(actor.role) || (actor.role === 'agent' && fromDeleteRequest)) {
      if (!['open', 'active', 'closed'].includes(ticket.term_status)) throw badRequest('Term already has results');
    } else if (actor.role === 'agent') {
      if (!isTermOpenForBetting({ status: ticket.term_status, open_at: ticket.open_at, close_at: ticket.close_at })) {
        throw badRequest('Agents can only cancel while betting is open');
      }
    } else {
      throw forbidden('Users cannot cancel tickets');
    }

    await tx.batch([
      { sql: `UPDATE tickets SET status = 'cancelled', cancelled_at = datetime('now') WHERE id = ?`, args: [ticket.id] },
      slipLog(ticket, actor, { action: 'cancel', netAfter: 0, refund: ticket.off_wallet ? 0 : ticket.net_amount }),
    ]);
    if (!ticket.off_wallet) await applyBalance(tx, ticket.user_id, ticket.net_amount, 'refund', {
      allowCredit: true, ticketId: ticket.id, createdBy: actor.id, note: `Cancel slip ${ticket.slip_no}`,
    });
  });
  return getTicket(db, ticketId);
}
