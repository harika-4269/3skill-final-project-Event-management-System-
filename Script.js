/* =========================================================
   Venuo — Event Management System
   In-memory data layer (swap for fetch() calls to your
   Node/Express + MongoDB API once the backend is wired up —
   see the comment block at the bottom of this file).
========================================================= */

const state = {
  events: [],
  bookings: [],
  waitlist: [],
};

const TIER_COLORS = { General: 'var(--amber)', VIP: 'var(--violet)', Student: 'var(--teal)' };
const CATEGORY_COLORS = {
  Technical: '#f4a93c', Cultural: '#3ddc97', Sports: '#ff6b6b',
  Workshop: '#b98cf5', Concert: '#5aa9ff',
};
const PROMO_CODES = {
  WELCOME10: { pct: 10, label: '10% off' },
  STUDENT20: { pct: 20, label: '20% student discount' },
  EARLYBIRD: { pct: 15, label: '15% early-bird' },
};

let eventCounter = 0;
let bookingCounter = 0;
let tierRowCounter = 0;
let activeBookingEvent = null;
let activeWaitlistEvent = null;
let appliedPromo = null;

/* ---------------- utilities ---------------- */

function money(n){
  return '₹' + Math.round(n).toLocaleString('en-IN');
}

function genBookingCode(){
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for(let i = 0; i < 6; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return 'VEN-' + code;
}

function formatDate(dateStr, timeStr){
  if(!dateStr) return '';
  const d = new Date(dateStr + 'T' + (timeStr || '00:00'));
  const opts = { day:'numeric', month:'short', year:'numeric' };
  let out = d.toLocaleDateString('en-IN', opts);
  if(timeStr) out += ' · ' + d.toLocaleTimeString('en-IN', { hour:'2-digit', minute:'2-digit' });
  return out;
}

function escapeHtml(str){
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

function eventCapacity(ev){ return ev.tiers.reduce((s,t) => s + t.capacity, 0); }
function eventSold(ev){ return ev.tiers.reduce((s,t) => s + t.sold, 0); }
function eventMinPrice(ev){ return Math.min(...ev.tiers.map(t => t.price)); }

function showToast(message, type = 'ok'){
  const stack = document.getElementById('toast-stack');
  const el = document.createElement('div');
  el.className = 'toast' + (type === 'err' ? ' err' : '');
  el.textContent = message;
  stack.appendChild(el);
  setTimeout(() => el.remove(), 3500);
}

/* ---------------- tab navigation ---------------- */

document.getElementById('tabs').addEventListener('click', (e) => {
  const btn = e.target.closest('.tab-btn');
  if(!btn) return;
  document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
  document.querySelectorAll('.panel').forEach(p => p.classList.remove('active'));
  btn.classList.add('active');
  document.getElementById(btn.dataset.tab).classList.add('active');
  if(btn.dataset.tab === 'attendees') renderAttendees();
});

/* ================= TIER BUILDER (create-event form) ================= */

function addTierRow(prefill){
  tierRowCounter++;
  const id = 'tier-' + tierRowCounter;
  const wrap = document.getElementById('tier-list');
  const row = document.createElement('div');
  row.className = 'tier-row';
  row.dataset.tierId = id;
  row.innerHTML = `
    <div class="field">
      <label>Tier name</label>
      <input type="text" class="tier-name" placeholder="General" value="${prefill?.name || ''}" />
    </div>
    <div class="field">
      <label>Price (₹)</label>
      <input type="number" class="tier-price" min="0" value="${prefill?.price ?? 0}" />
    </div>
    <div class="field">
      <label>Capacity</label>
      <input type="number" class="tier-capacity" min="1" value="${prefill?.capacity ?? 50}" />
    </div>
    <button type="button" class="tier-remove" aria-label="Remove tier">×</button>
  `;
  row.querySelector('.tier-remove').addEventListener('click', () => {
    if(wrap.children.length <= 1){
      showToast('An event needs at least one ticket tier.', 'err');
      return;
    }
    row.remove();
  });
  wrap.appendChild(row);
}

document.getElementById('add-tier').addEventListener('click', () => addTierRow());
addTierRow({ name: 'General', price: 0, capacity: 100 });

/* ================= EVENT CREATION ================= */

document.getElementById('event-form').addEventListener('submit', (e) => {
  e.preventDefault();

  const title = document.getElementById('ev-title').value.trim();
  const date = document.getElementById('ev-date').value;
  const time = document.getElementById('ev-time').value;
  const venue = document.getElementById('ev-venue').value.trim();
  const category = document.getElementById('ev-category').value;
  const desc = document.getElementById('ev-desc').value.trim();

  const tierRows = [...document.querySelectorAll('#tier-list .tier-row')];
  const tiers = tierRows.map((row, i) => ({
    name: row.querySelector('.tier-name').value.trim() || `Tier ${i + 1}`,
    price: Math.max(0, Number(row.querySelector('.tier-price').value) || 0),
    capacity: Math.max(1, Number(row.querySelector('.tier-capacity').value) || 1),
    sold: 0,
  }));

  const msg = document.getElementById('create-msg');
  if(tiers.length === 0){
    msg.textContent = 'Add at least one ticket tier before creating the event.';
    msg.className = 'form-msg err';
    return;
  }

  eventCounter++;
  state.events.push({
    id: 'evt-' + eventCounter,
    title, date, time, venue, category,
    desc: desc || 'No description provided.',
    tiers,
  });

  e.target.reset();
  document.getElementById('tier-list').innerHTML = '';
  addTierRow({ name: 'General', price: 0, capacity: 100 });

  msg.textContent = `"${title}" was created with ${tiers.length} tier(s) — check the Events & Booking tab.`;
  msg.className = 'form-msg ok';
  setTimeout(() => { msg.textContent = ''; }, 4000);
  showToast(`Event "${title}" created`);

  renderEvents();
  renderDashboard();
});

/* ================= EVENTS GRID + SEARCH/FILTER/SORT ================= */

function ringSVG(percent, colorVar){
  const r = 16, c = 2 * Math.PI * r;
  const offset = c * (1 - percent);
  return `
    <svg class="ev-ring" width="44" height="44" viewBox="0 0 40 40">
      <circle cx="20" cy="20" r="${r}" fill="none" stroke="var(--surface-2)" stroke-width="4"/>
      <circle cx="20" cy="20" r="${r}" fill="none" stroke="${colorVar}" stroke-width="4"
        stroke-dasharray="${c}" stroke-dashoffset="${offset}" stroke-linecap="round"
        transform="rotate(-90 20 20)"/>
    </svg>`;
}

function getFilteredSortedEvents(){
  const q = document.getElementById('ev-search').value.trim().toLowerCase();
  const cat = document.getElementById('ev-filter-category').value;
  const sort = document.getElementById('ev-sort').value;

  let list = state.events.filter(ev => {
    const matchesQ = !q || ev.title.toLowerCase().includes(q) || ev.venue.toLowerCase().includes(q);
    const matchesCat = !cat || ev.category === cat;
    return matchesQ && matchesCat;
  });

  list = [...list];
  if(sort === 'date') list.sort((a,b) => (a.date || '9999').localeCompare(b.date || '9999'));
  else if(sort === 'price-asc') list.sort((a,b) => eventMinPrice(a) - eventMinPrice(b));
  else if(sort === 'price-desc') list.sort((a,b) => eventMinPrice(b) - eventMinPrice(a));
  else if(sort === 'popularity') list.sort((a,b) => eventSold(b) - eventSold(a));

  return list;
}

function renderEvents(){
  const grid = document.getElementById('event-grid');
  const list = getFilteredSortedEvents();

  if(state.events.length === 0){
    grid.innerHTML = '<p class="empty-note">No events yet — create one in the "Create Event" tab.</p>';
    return;
  }
  if(list.length === 0){
    grid.innerHTML = '<p class="empty-note">No events match your search or filters.</p>';
    return;
  }

  grid.innerHTML = list.map(ev => {
    const capacity = eventCapacity(ev);
    const sold = eventSold(ev);
    const remaining = capacity - sold;
    const soldOut = remaining <= 0;
    const pct = capacity ? sold / capacity : 0;
    const low = !soldOut && remaining <= capacity * 0.15;
    const waitCount = state.waitlist.filter(w => w.eventId === ev.id).length;
    const priceLabel = ev.tiers.length > 1
      ? `from ${eventMinPrice(ev) > 0 ? money(eventMinPrice(ev)) : 'Free'}`
      : (ev.tiers[0].price > 0 ? money(ev.tiers[0].price) : 'Free');

    return `
      <article class="event-card">
        <span class="ev-category" style="color:${CATEGORY_COLORS[ev.category] || 'var(--teal)'}; border-color:${CATEGORY_COLORS[ev.category] || 'var(--teal)'}66;">${ev.category}</span>
        <h3>${escapeHtml(ev.title)}</h3>
        <p class="ev-desc">${escapeHtml(ev.desc)}</p>
        <div class="ev-meta">
          <span><strong>When:</strong> ${formatDate(ev.date, ev.time) || 'TBA'}</span>
          <span><strong>Where:</strong> ${escapeHtml(ev.venue) || 'TBA'}</span>
        </div>
        <div class="ev-tiers">
          ${ev.tiers.map(t => `<span class="ev-tier-chip">${escapeHtml(t.name)} · ${t.price > 0 ? money(t.price) : 'Free'}</span>`).join('')}
        </div>
        <div class="ev-capacity">
          ${ringSVG(pct, low || soldOut ? 'var(--red)' : 'var(--teal)')}
          <div class="ev-capacity-text">
            <strong>${soldOut ? 'Sold out' : remaining + ' seats left'}</strong>
            ${sold} of ${capacity} booked
          </div>
        </div>
        <div class="ev-footer">
          <span class="ev-price">${priceLabel}${ev.tiers.length > 1 ? '<small>' + ev.tiers.length + ' tiers available</small>' : ''}</span>
          ${soldOut
            ? `<button class="btn-book waitlist-btn" data-event="${ev.id}" data-action="waitlist">Join waitlist</button>`
            : `<button class="btn-book" data-event="${ev.id}" data-action="book">Book ticket</button>`}
        </div>
        ${waitCount > 0 ? `<span class="ev-waitlist-count">${waitCount} on the waitlist</span>` : ''}
      </article>
    `;
  }).join('');

  grid.querySelectorAll('[data-action="book"]').forEach(btn => {
    btn.addEventListener('click', () => openPaymentModal(btn.dataset.event));
  });
  grid.querySelectorAll('[data-action="waitlist"]').forEach(btn => {
    btn.addEventListener('click', () => openWaitlistModal(btn.dataset.event));
  });
}

['ev-search', 'ev-filter-category', 'ev-sort'].forEach(id => {
  document.getElementById(id).addEventListener('input', renderEvents);
  document.getElementById(id).addEventListener('change', renderEvents);
});

/* ================= PAYMENT MODAL ================= */

const paymentBackdrop = document.getElementById('payment-backdrop');
const ticketBackdrop = document.getElementById('ticket-backdrop');
const waitlistBackdrop = document.getElementById('waitlist-backdrop');

function openPaymentModal(eventId){
  activeBookingEvent = state.events.find(e => e.id === eventId);
  if(!activeBookingEvent) return;
  appliedPromo = null;

  document.getElementById('pay-event-name').textContent = activeBookingEvent.title;
  document.getElementById('attendee-name').value = '';
  document.getElementById('attendee-email').value = '';
  document.getElementById('ticket-qty').value = 1;
  document.getElementById('promo-code').value = '';
  document.getElementById('promo-status').textContent = '';
  document.getElementById('promo-status').className = '';
  document.getElementById('discount-row').hidden = true;
  document.getElementById('card-number').value = '';
  document.getElementById('card-expiry').value = '';
  document.getElementById('card-cvv').value = '';
  document.getElementById('pay-msg').textContent = '';

  const tierSelect = document.getElementById('pay-tier');
  tierSelect.innerHTML = activeBookingEvent.tiers.map((t, i) => {
    const remaining = t.capacity - t.sold;
    return `<option value="${i}" ${remaining <= 0 ? 'disabled' : ''}>${escapeHtml(t.name)} — ${t.price > 0 ? money(t.price) : 'Free'} (${remaining <= 0 ? 'sold out' : remaining + ' left'})</option>`;
  }).join('');

  updatePayTotal();
  paymentBackdrop.classList.add('open');
}

function closePaymentModal(){
  paymentBackdrop.classList.remove('open');
}

document.getElementById('payment-close').addEventListener('click', closePaymentModal);
paymentBackdrop.addEventListener('click', (e) => { if(e.target === paymentBackdrop) closePaymentModal(); });

document.getElementById('ticket-qty').addEventListener('input', updatePayTotal);
document.getElementById('pay-tier').addEventListener('change', updatePayTotal);

function currentTier(){
  if(!activeBookingEvent) return null;
  const idx = Number(document.getElementById('pay-tier').value) || 0;
  return activeBookingEvent.tiers[idx];
}

function updatePayTotal(){
  if(!activeBookingEvent) return;
  const tier = currentTier();
  if(!tier) return;
  const remaining = tier.capacity - tier.sold;
  const qtyInput = document.getElementById('ticket-qty');
  qtyInput.max = Math.max(1, remaining);
  const qty = Math.max(1, Number(qtyInput.value) || 1);

  const subtotal = qty * tier.price;
  const discount = appliedPromo ? subtotal * (appliedPromo.pct / 100) : 0;
  const total = subtotal - discount;

  document.getElementById('pay-subtotal').textContent = money(subtotal);
  document.getElementById('pay-total').textContent = money(total);
  if(appliedPromo){
    document.getElementById('discount-row').hidden = false;
    document.getElementById('pay-discount').textContent = '−' + money(discount);
  } else {
    document.getElementById('discount-row').hidden = true;
  }
}

document.getElementById('promo-apply').addEventListener('click', () => {
  const code = document.getElementById('promo-code').value.trim().toUpperCase();
  const status = document.getElementById('promo-status');
  if(!code){
    status.textContent = 'Enter a promo code first.';
    status.className = 'err';
    return;
  }
  const promo = PROMO_CODES[code];
  if(!promo){
    appliedPromo = null;
    status.textContent = 'That code isn\'t valid.';
    status.className = 'err';
  } else {
    appliedPromo = promo;
    status.textContent = `Applied — ${promo.label}.`;
    status.className = 'ok';
  }
  updatePayTotal();
});

// light card-number formatting (groups of 4)
document.getElementById('card-number').addEventListener('input', (e) => {
  let v = e.target.value.replace(/\D/g, '').slice(0, 16);
  e.target.value = v.replace(/(.{4})/g, '$1 ').trim();
});
document.getElementById('card-expiry').addEventListener('input', (e) => {
  let v = e.target.value.replace(/\D/g, '').slice(0, 4);
  if(v.length > 2) v = v.slice(0,2) + '/' + v.slice(2);
  e.target.value = v;
});
document.getElementById('card-cvv').addEventListener('input', (e) => {
  e.target.value = e.target.value.replace(/\D/g, '').slice(0, 3);
});

document.getElementById('pay-submit').addEventListener('click', () => {
  const name = document.getElementById('attendee-name').value.trim();
  const email = document.getElementById('attendee-email').value.trim();
  const tier = currentTier();
  const qty = Math.max(1, Number(document.getElementById('ticket-qty').value) || 1);
  const cardNumber = document.getElementById('card-number').value.replace(/\s/g, '');
  const expiry = document.getElementById('card-expiry').value;
  const cvv = document.getElementById('card-cvv').value;

  const msg = document.getElementById('pay-msg');

  if(!name || !email){
    msg.textContent = 'Please fill in attendee name and email.';
    msg.className = 'form-msg err';
    return;
  }
  if(!tier){
    msg.textContent = 'Select a ticket tier.';
    msg.className = 'form-msg err';
    return;
  }
  const remaining = tier.capacity - tier.sold;
  if(qty < 1 || qty > remaining){
    msg.textContent = `Only ${remaining} seat(s) left in ${tier.name}.`;
    msg.className = 'form-msg err';
    return;
  }
  // simulated payment validation — this is a client-side demo only.
  // In production, card data must go directly to a PCI-compliant
  // processor (Stripe/Razorpay) — never through your own server.
  if(cardNumber.length !== 16 || !/^\d{16}$/.test(cardNumber)){
    msg.textContent = 'Enter a valid 16-digit card number.';
    msg.className = 'form-msg err';
    return;
  }
  if(!/^\d{2}\/\d{2}$/.test(expiry)){
    msg.textContent = 'Enter expiry as MM/YY.';
    msg.className = 'form-msg err';
    return;
  }
  if(!/^\d{3}$/.test(cvv)){
    msg.textContent = 'Enter a valid 3-digit CVV.';
    msg.className = 'form-msg err';
    return;
  }

  msg.textContent = 'Processing payment…';
  msg.className = 'form-msg ok';
  document.getElementById('pay-submit').disabled = true;

  const subtotal = qty * tier.price;
  const discount = appliedPromo ? subtotal * (appliedPromo.pct / 100) : 0;
  const amount = subtotal - discount;

  // simulate a brief processing delay, like a real payment gateway call
  setTimeout(() => {
    bookingCounter++;
    const booking = {
      id: 'bk-' + bookingCounter,
      code: genBookingCode(),
      eventId: activeBookingEvent.id,
      eventTitle: activeBookingEvent.title,
      tierName: tier.name,
      name, email, qty, amount,
      promo: appliedPromo ? appliedPromo.label : null,
      checkedIn: false,
      createdAt: new Date(),
    };
    state.bookings.push(booking);
    tier.sold += qty;

    document.getElementById('pay-submit').disabled = false;
    closePaymentModal();
    showTicket(booking, activeBookingEvent);
    showToast(`Booking confirmed — ${booking.code}`);
    renderEvents();
    renderDashboard();
  }, 700);
});

/* ================= WAITLIST ================= */

function openWaitlistModal(eventId){
  activeWaitlistEvent = state.events.find(e => e.id === eventId);
  if(!activeWaitlistEvent) return;
  document.getElementById('waitlist-event-name').textContent = activeWaitlistEvent.title;
  document.getElementById('waitlist-name').value = '';
  document.getElementById('waitlist-email').value = '';
  document.getElementById('waitlist-msg').textContent = '';
  waitlistBackdrop.classList.add('open');
}
function closeWaitlistModal(){ waitlistBackdrop.classList.remove('open'); }
document.getElementById('waitlist-close').addEventListener('click', closeWaitlistModal);
waitlistBackdrop.addEventListener('click', (e) => { if(e.target === waitlistBackdrop) closeWaitlistModal(); });

document.getElementById('waitlist-submit').addEventListener('click', () => {
  const name = document.getElementById('waitlist-name').value.trim();
  const email = document.getElementById('waitlist-email').value.trim();
  const msg = document.getElementById('waitlist-msg');
  if(!name || !email){
    msg.textContent = 'Please fill in your name and email.';
    msg.className = 'form-msg err';
    return;
  }
  state.waitlist.push({ eventId: activeWaitlistEvent.id, name, email, joinedAt: new Date() });
  closeWaitlistModal();
  showToast(`Added to the waitlist for "${activeWaitlistEvent.title}"`);
  renderEvents();
  renderDashboard();
});

/* ================= TICKET / QR RESULT ================= */

function showTicket(booking, event){
  document.getElementById('tk-tier').textContent = booking.tierName;
  document.getElementById('tk-event').textContent = event.title;
  document.getElementById('tk-attendee').textContent = `${booking.name} · ${booking.qty} ticket(s)`;
  document.getElementById('tk-meta').textContent = `${formatDate(event.date, event.time)} · ${event.venue}`;
  document.getElementById('tk-code').textContent = booking.code;

  const qrBox = document.getElementById('qr-canvas');
  qrBox.innerHTML = '';
  if(window.QRCode){
    new QRCode(qrBox, {
      text: booking.code,
      width: 160,
      height: 160,
      colorDark: '#100f28',
      colorLight: '#ffffff',
    });
  } else {
    qrBox.innerHTML = `<p style="color:#100f28;background:#fff;padding:12px;border-radius:8px;">${booking.code}</p>`;
  }

  ticketBackdrop.classList.add('open');
}

document.getElementById('ticket-close').addEventListener('click', () => ticketBackdrop.classList.remove('open'));
ticketBackdrop.addEventListener('click', (e) => { if(e.target === ticketBackdrop) ticketBackdrop.classList.remove('open'); });

/* ================= QR CHECK-IN ================= */

document.getElementById('checkin-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const input = document.getElementById('checkin-code');
  const code = input.value.trim().toUpperCase();
  const msg = document.getElementById('checkin-msg');

  const booking = state.bookings.find(b => b.code === code);

  if(!booking){
    msg.textContent = 'No booking found with that code.';
    msg.className = 'form-msg err';
    logGate(code, null, false);
    input.value = '';
    return;
  }
  if(booking.checkedIn){
    msg.textContent = `${booking.name} already checked in.`;
    msg.className = 'form-msg err';
    logGate(code, booking, false);
    input.value = '';
    return;
  }

  booking.checkedIn = true;
  msg.textContent = `Welcome, ${booking.name} — checked in for ${booking.eventTitle}.`;
  msg.className = 'form-msg ok';
  logGate(code, booking, true);
  input.value = '';
  renderDashboard();
  if(document.getElementById('attendees').classList.contains('active')) renderAttendees();
});

function logGate(code, booking, success){
  const log = document.getElementById('gate-log');
  if(log.querySelector('.empty-note')) log.innerHTML = '';

  const row = document.createElement('div');
  row.className = 'recent-item gate-item' + (success ? '' : ' fail');
  const time = new Date().toLocaleTimeString('en-IN', { hour:'2-digit', minute:'2-digit', second:'2-digit' });

  row.innerHTML = `
    <div class="r-main">
      <strong>${booking ? escapeHtml(booking.name) : code}</strong>
      <span>${booking ? escapeHtml(booking.eventTitle) : (success ? 'Checked in' : 'Invalid / duplicate code')} · ${time}</span>
    </div>
    <span class="r-amount" style="color:${success ? 'var(--teal)' : 'var(--red)'}">${success ? '✓ IN' : '✗'}</span>
  `;
  log.prepend(row);
}

/* ================= ATTENDEE MANIFEST ================= */

function renderAttendees(){
  const q = document.getElementById('att-search').value.trim().toLowerCase();
  const filter = document.getElementById('att-filter').value;
  const body = document.getElementById('attendee-body');

  let rows = [...state.bookings].reverse().filter(b => {
    const matchesQ = !q || b.name.toLowerCase().includes(q) || b.email.toLowerCase().includes(q) || b.code.toLowerCase().includes(q);
    const matchesFilter = !filter || (filter === 'in' ? b.checkedIn : !b.checkedIn);
    return matchesQ && matchesFilter;
  });

  if(state.bookings.length === 0){
    body.innerHTML = '<tr><td colspan="7" class="empty-note">No bookings yet.</td></tr>';
    return;
  }
  if(rows.length === 0){
    body.innerHTML = '<tr><td colspan="7" class="empty-note">No bookings match your search.</td></tr>';
    return;
  }

  body.innerHTML = rows.map(b => `
    <tr>
      <td class="att-code">${b.code}</td>
      <td>${escapeHtml(b.name)}<br><small style="color:var(--text-muted)">${escapeHtml(b.email)}</small></td>
      <td>${escapeHtml(b.eventTitle)}</td>
      <td>${escapeHtml(b.tierName)}</td>
      <td>${b.qty}</td>
      <td>${money(b.amount)}</td>
      <td><span class="status-pill ${b.checkedIn ? 'in' : 'out'}">${b.checkedIn ? '✓ Checked in' : 'Not yet'}</span></td>
    </tr>
  `).join('');
}

['att-search', 'att-filter'].forEach(id => {
  document.getElementById(id).addEventListener('input', renderAttendees);
  document.getElementById(id).addEventListener('change', renderAttendees);
});

document.getElementById('export-csv').addEventListener('click', () => {
  if(state.bookings.length === 0){
    showToast('No bookings to export yet.', 'err');
    return;
  }
  const header = ['Code','Name','Email','Event','Tier','Qty','Amount','CheckedIn'];
  const lines = [header.join(',')];
  state.bookings.forEach(b => {
    lines.push([b.code, b.name, b.email, b.eventTitle, b.tierName, b.qty, b.amount, b.checkedIn].map(v => `"${String(v).replace(/"/g,'""')}"`).join(','));
  });
  const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'venuo-attendees.csv';
  a.click();
  URL.revokeObjectURL(url);
  showToast('Attendee manifest exported as CSV');
});

/* ================= ANALYTICS DASHBOARD ================= */

function renderDashboard(){
  const totalEvents = state.events.length;
  const totalTickets = state.bookings.reduce((sum, b) => sum + b.qty, 0);
  const totalRevenue = state.bookings.reduce((sum, b) => sum + b.amount, 0);
  const checkedIn = state.bookings.filter(b => b.checkedIn).length;

  document.getElementById('stat-events').textContent = totalEvents;
  document.getElementById('stat-events-foot').textContent = totalEvents === 0 ? 'Create your first event to begin' : `${state.events.reduce((s,e)=>s+e.tiers.length,0)} ticket tiers configured`;
  document.getElementById('stat-tickets').textContent = totalTickets;
  document.getElementById('stat-revenue').textContent = money(totalRevenue);
  document.getElementById('stat-checkedin').textContent = `${checkedIn} / ${state.bookings.length}`;
  document.getElementById('stat-waitlist').textContent = state.waitlist.length;

  renderBarChart();
  renderRecentBookings();
  renderRevenueChart();
  renderCategoryDonut();
}

function renderBarChart(){
  const chart = document.getElementById('bar-chart');
  const soldEvents = state.events.filter(e => eventSold(e) > 0);
  if(soldEvents.length === 0){
    chart.innerHTML = '<p class="empty-note">No sales yet — book a ticket to see this fill in.</p>';
    return;
  }
  const max = Math.max(...soldEvents.map(e => eventSold(e)));
  chart.innerHTML = soldEvents.map(ev => `
    <div class="bar-row">
      <span class="b-label">${escapeHtml(ev.title)}</span>
      <div class="bar-track"><div class="bar-fill" style="width:${(eventSold(ev) / max) * 100}%"></div></div>
      <span class="b-count">${eventSold(ev)}</span>
    </div>
  `).join('');
}

function renderRecentBookings(){
  const recent = document.getElementById('recent-bookings');
  if(state.bookings.length === 0){
    recent.innerHTML = '<p class="empty-note">No bookings yet.</p>';
    return;
  }
  const items = [...state.bookings].reverse().slice(0, 8);
  recent.innerHTML = items.map(b => `
    <div class="recent-item">
      <div class="r-main">
        <strong>${escapeHtml(b.name)}</strong>
        <span>${escapeHtml(b.eventTitle)} · ${escapeHtml(b.tierName)} × ${b.qty} · ${b.code}</span>
      </div>
      <span class="r-amount">${money(b.amount)}</span>
    </div>
  `).join('');
}

function renderRevenueChart(){
  const canvas = document.getElementById('revenue-chart');
  const empty = document.getElementById('revenue-empty');
  const ctx = canvas.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  const cssW = canvas.clientWidth || canvas.parentElement.clientWidth;
  const cssH = 170;
  canvas.width = cssW * dpr;
  canvas.height = cssH * dpr;
  canvas.style.height = cssH + 'px';
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);

  const data = state.bookings.slice(-14);
  if(data.length === 0){ empty.style.display = 'block'; return; }
  empty.style.display = 'none';

  let running = 0;
  const points = data.map(b => (running += b.amount));
  const max = Math.max(...points, 1);
  const padL = 8, padR = 8, padT = 14, padB = 14;
  const w = cssW - padL - padR, h = cssH - padT - padB;

  // gridlines
  ctx.strokeStyle = 'rgba(166,162,214,0.14)';
  ctx.lineWidth = 1;
  for(let i = 0; i <= 3; i++){
    const y = padT + (h / 3) * i;
    ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(cssW - padR, y); ctx.stroke();
  }

  const coords = points.map((v, i) => [
    padL + (points.length === 1 ? w : (w * i) / (points.length - 1)),
    padT + h - (v / max) * h,
  ]);

  // fill under line
  const grad = ctx.createLinearGradient(0, padT, 0, padT + h);
  grad.addColorStop(0, 'rgba(244,169,60,0.35)');
  grad.addColorStop(1, 'rgba(244,169,60,0)');
  ctx.beginPath();
  ctx.moveTo(coords[0][0], padT + h);
  coords.forEach(([x, y]) => ctx.lineTo(x, y));
  ctx.lineTo(coords[coords.length - 1][0], padT + h);
  ctx.closePath();
  ctx.fillStyle = grad;
  ctx.fill();

  // line
  ctx.beginPath();
  coords.forEach(([x, y], i) => i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y));
  ctx.strokeStyle = '#f4a93c';
  ctx.lineWidth = 2.5;
  ctx.lineJoin = 'round';
  ctx.stroke();

  // dots
  coords.forEach(([x, y]) => {
    ctx.beginPath();
    ctx.arc(x, y, 3, 0, Math.PI * 2);
    ctx.fillStyle = '#100f28';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#f4a93c';
    ctx.stroke();
  });
}

function renderCategoryDonut(){
  const canvas = document.getElementById('category-donut');
  const empty = document.getElementById('donut-empty');
  const legend = document.getElementById('donut-legend');
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const byCategory = {};
  state.bookings.forEach(b => {
    const ev = state.events.find(e => e.id === b.eventId);
    const cat = ev ? ev.category : 'Other';
    byCategory[cat] = (byCategory[cat] || 0) + b.amount;
  });
  const entries = Object.entries(byCategory).filter(([,v]) => v > 0);

  if(entries.length === 0){
    empty.style.display = 'block';
    legend.innerHTML = '';
    return;
  }
  empty.style.display = 'none';

  const total = entries.reduce((s, [,v]) => s + v, 0);
  const cx = canvas.width / 2, cy = canvas.height / 2, r = Math.min(cx, cy) - 10;
  let start = -Math.PI / 2;

  entries.forEach(([cat, val]) => {
    const slice = (val / total) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, r, start, start + slice);
    ctx.closePath();
    ctx.fillStyle = CATEGORY_COLORS[cat] || '#7a76ad';
    ctx.fill();
    start += slice;
  });

  // punch the donut hole
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.58, 0, Math.PI * 2);
  ctx.fillStyle = getComputedStyle(document.querySelector('.card')).backgroundColor || '#1a1940';
  ctx.fill();

  legend.innerHTML = entries
    .sort((a,b) => b[1] - a[1])
    .map(([cat, val]) => `
      <div class="legend-row">
        <span class="legend-swatch" style="background:${CATEGORY_COLORS[cat] || '#7a76ad'}"></span>
        ${cat}
        <strong>${money(val)}</strong>
      </div>
    `).join('');
}

window.addEventListener('resize', () => { if(state.bookings.length) renderRevenueChart(); });

/* ---------------- init ---------------- */

renderEvents();
renderDashboard();

/* =========================================================
   WIRING THIS TO YOUR NODE.JS / EXPRESS / MONGODB BACKEND
   ---------------------------------------------------------
   This file currently keeps everything in the `state` object
   in memory so the whole demo runs from three static files.
   To connect it to a real backend, replace the in-memory
   operations with API calls, for example:

   - Create event  → POST /api/events          (Express route,
                      saves to a MongoDB "events" collection,
                      tiers embedded as a sub-document array)
   - List events   → GET  /api/events
   - Book ticket   → POST /api/bookings         (creates a
                      "bookings" doc, decrements tier capacity
                      inside a transaction to avoid overselling)
   - Payment       → POST /api/payments         (integrate a
                      gateway like Razorpay/Stripe server-side;
                      never send raw card data to your own API)
   - Promo codes   → GET  /api/promos/:code     (validate server
                      side so discounts can't be forged client-side)
   - Waitlist      → POST /api/waitlist         (and a worker that
                      emails the next person when a seat frees up)
   - QR check-in   → POST /api/checkin/:code    (looks up the
                      booking by its unique code, flips
                      checkedIn to true)
   - Attendees     → GET  /api/bookings?event=  (powers the
                      manifest table and CSV export)
   - Analytics     → GET  /api/analytics        (aggregation
                      pipeline in MongoDB returning totals,
                      a revenue time series, and category sums)

   Each render/handler function above is the exact spot to
   swap `state.x` reads/writes for `fetch('/api/...')` calls
   once the server is ready.
========================================================= */
