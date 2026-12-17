'use strict';

/* Sam Tech App – PWA Dashboard (Supabase) */
const SUPABASE_URL = 'https://pqynauwrrkmgvauvaqyd.supabase.co';
const SUPABASE_KEY = 'sb_publishable_mrxaBN_mqDDRvtkpssW1UA_E0-nPusg';
const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
const SEND_MAIL_URL = SUPABASE_URL + '/functions/v1/send-mail';

const $ = (s, r) => (r || document).querySelector(s);
const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));

const state = {
  user: null,
  packages: [], discounts: [], customers: [], orders: [], quotes: [], requests: [], news: [], applications: [], time_entries: [], timeRemote: false,
  search: {}, filter: {}
};

const TABLES = {
  packages: { label: 'Paket', order: 'sort' },
  discounts: { label: 'Rabatt', order: 'id' },
  customers: { label: 'Kunde', order: 'name' },
  orders: { label: 'Auftrag', order: 'id' },
  quotes: { label: 'Angebot', order: 'id' },
  requests: { label: 'Anfrage', order: 'created_at', ascending: false },
  news: { label: 'Neuigkeit', order: 'sort' },
  applications: { label: 'Bewerbung', order: 'created_at', ascending: false },
  time_entries: { label: 'Zeiteintrag', order: 'started_at', ascending: false }
};

/* ---------- Helfer ---------- */
function esc(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function euro(cents) {
  if (cents == null || cents === '') return '–';
  return (Number(cents) / 100).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });
}
function euroInput(cents) {
  if (cents == null) return '';
  return (Number(cents) / 100).toFixed(2).replace('.', ',');
}
function parseEuro(v) {
  if (v === '' || v == null) return null;
  const n = Number(String(v).replace(/\s/g, '').replace('€', '').replace(',', '.'));
  if (Number.isNaN(n)) return null;
  return Math.round(n * 100);
}
function fmtDate(d) {
  if (!d) return '';
  const dt = new Date(d);
  return Number.isNaN(dt) ? String(d) : dt.toLocaleDateString('de-DE');
}
function fmtDateTime(d) {
  if (!d) return '';
  const dt = new Date(d);
  return Number.isNaN(dt) ? String(d)
    : dt.toLocaleDateString('de-DE') + ', ' + dt.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) + ' Uhr';
}
function customerName(id) {
  const c = state.customers.find(x => String(x.id) === String(id));
  return c ? c.name : '';
}
function packageName(id) {
  if (id == null) return 'Alle Pakete';
  const p = state.packages.find(x => String(x.id) === String(id));
  return p ? p.name : 'Paket #' + id;
}
function statusBadge(status) {
  const map = {
    'offen': 'amber', 'in Arbeit': '', 'erledigt': 'green', 'bezahlt': 'green',
    'angenommen': 'green', 'abgelehnt': 'red',
    'neu': 'red', 'gelesen': 'amber', 'eingeladen': 'green'
  };
  return '<span class="badge ' + (map[status] || 'gray') + '">' + esc(status || 'offen') + '</span>';
}
function setLoading(on) { $('#loading').hidden = !on; }
function showError(msg) {
  const el = $('#appError');
  el.textContent = msg || '';
  el.hidden = !msg;
}
let toastTimer = null;
function toast(msg) {
  const el = $('#appToast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 3500);
}
function dbError(error, action) {
  console.error(error);
  const hint = /row-level security|permission/i.test(error.message || '')
    ? ' Fehlende Berechtigung in Supabase (RLS-Policy für eingeloggte Nutzer prüfen).' : '';
  showError(action + ' fehlgeschlagen: ' + error.message + hint);
}

/* ---------- Daten laden ---------- */
async function loadAll() {
  setLoading(true);
  showError('');
  try {
    for (const table of Object.keys(TABLES)) {
      const { data, error } = await sb.from(table).select('*')
        .order(TABLES[table].order, { ascending: TABLES[table].ascending !== false });
      if (table === 'time_entries') {
        state.timeRemote = !error;
        const local = loadLocalTimeEntries();
        if (!error && local.length) {
          // Alte lokale Einträge einmalig nach Supabase hochladen, damit Handy und PC synchron sind.
          const uploaded = [];
          for (const entry of local) {
            const clean = {
              order_id: entry.order_id ? Number(entry.order_id) : null,
              customer_id: entry.customer_id ? Number(entry.customer_id) : null,
              category: entry.category || 'Allgemein',
              description: entry.description || '',
              started_at: entry.started_at,
              ended_at: entry.ended_at,
              hourly_rate_cents: entry.hourly_rate_cents || null
            };
            const exists = (data || []).some(e =>
              e.started_at === clean.started_at && e.ended_at === clean.ended_at &&
              (e.description || '') === clean.description);
            if (exists) continue;
            const { error: insertError } = await sb.from('time_entries').insert(clean);
            if (!insertError) uploaded.push(entry.id);
          }
          const remaining = local.filter(e => !uploaded.includes(e.id) &&
            !(data || []).some(r => r.started_at === e.started_at && r.ended_at === e.ended_at));
          try { localStorage.setItem(TIME_LS_ENTRIES, JSON.stringify(remaining)); } catch (e) {}
          const fresh = await sb.from('time_entries').select('*')
            .order('started_at', { ascending: false });
          state.time_entries = fresh.error ? (data || []).concat(remaining) : (fresh.data || []).concat(remaining);
        } else {
          state.time_entries = error ? local : (data || []).concat(local);
        }
      } else if (error) { dbError(error, 'Laden (' + table + ')'); state[table] = []; }
      else state[table] = data || [];
    }
    renderAll();
  } finally { setLoading(false); }
}

/* ---------- Rendern ---------- */
function renderAll() {
  renderOverview();
  renderRequests(); renderApplications(); renderNews(); renderOrders(); renderCustomers(); renderQuotes(); renderDiscounts(); renderPackages(); renderTime();
}

function renderOverview() {
  const openOrders = state.orders.filter(o => o.status === 'offen' || o.status === 'in Arbeit');
  const openQuotes = state.quotes.filter(q => q.status === 'offen');
  const activeDiscounts = state.discounts.filter(d => d.active);
  const openSum = openOrders.reduce((s, o) => s + (Number(o.price_cents) || 0), 0);
  const newRequests = state.requests.filter(r => (r.status || 'neu') === 'neu');
  const newApplications = state.applications.filter(a => (a.status || 'neu') === 'neu');
  $('#kpiGrid').innerHTML =
    kpi(newRequests.length, '📥 Neue Anfragen', 'red') +
    kpi(newApplications.length, '💼 Neue Bewerbungen', 'amber') +
    kpi(openOrders.length, '📋 Offene Aufträge', '') +
    kpi(openQuotes.length, '📄 Offene Angebote', 'amber') +
    kpi(state.customers.length, '👥 Kunden', 'green') +
    kpi(activeDiscounts.length, '🏷️ Aktive Rabatte', 'red') +
    kpi(euro(openSum), '💶 Wert offener Aufträge', '') +
    kpi(fmtHours(timeStats().todayMs), '⏱️ Zeit heute', 'green');
  $('#newRequests').innerHTML = newRequests.length ? newRequests.slice(0, 5).map(r =>
    '<div class="mini-row"><span><strong>' + esc(r.subject || 'Anfrage') + '</strong><br><span class="muted">' +
    esc(r.name || '') + (r.email ? ' · ' + esc(r.email) : '') + '</span></span><span>' +
    fmtDate(r.created_at) + '</span></div>').join('')
    : '<p class="muted">Keine neuen Anfragen. 🎉</p>';
  $('#newApplications').innerHTML = newApplications.length ? newApplications.slice(0, 5).map(a =>
    '<div class="mini-row"><span><strong>' + esc(a.name || 'Bewerbung') + '</strong><br><span class="muted">' +
    esc(a.position || 'Initiativbewerbung') + (a.email ? ' · ' + esc(a.email) : '') + '</span></span><span>' +
    fmtDate(a.created_at) + '</span></div>').join('')
    : '<p class="muted">Keine neuen Bewerbungen.</p>';
  const due = openOrders.filter(o => o.due_date)
    .sort((a, b) => new Date(a.due_date) - new Date(b.due_date)).slice(0, 5);
  $('#dueList').innerHTML = due.length ? due.map(o =>
    '<div class="mini-row"><span><strong>' + esc(o.title) + '</strong><br><span class="muted">' +
    esc(customerName(o.customer_id)) + '</span></span><span>' + fmtDate(o.due_date) + '</span></div>').join('')
    : '<p class="muted">Keine fälligen Aufträge. 🎉</p>';
  $('#activeDiscounts').innerHTML = activeDiscounts.length ? activeDiscounts.map(d =>
    '<div class="mini-row"><span><strong>' + esc(d.name) + '</strong><br><span class="muted">' +
    esc(packageName(d.package_id)) + (d.valid_until ? ' · bis ' + fmtDate(d.valid_until) : '') +
    '</span></span><strong>' + d.percent + ' %</strong></div>').join('')
    : '<p class="muted">Kein aktiver Rabatt.</p>';
  const pkgs = state.packages.filter(p => p.active);
  $('#overviewPackages').innerHTML = pkgs.length ? pkgs.map(p =>
    '<div class="mini-row"><span><strong>' + esc(p.name) + '</strong></span><span>' +
    euro(p.price_cents) + ' <span class="muted">' + esc(p.unit || '') + '</span></span></div>').join('')
    : '<p class="muted">Keine aktiven Pakete.</p>';
}
function kpi(value, label, cls) {
  return '<article class="kpi ' + cls + '"><div class="kpi-value">' + esc(value) +
    '</div><div class="kpi-label">' + esc(label) + '</div></article>';
}

function matches(table, item, fields) {
  const q = (state.search[table] || '').toLowerCase();
  const f = state.filter[table] || '';
  if (f && ((table === 'news' || table === 'time_entries') ? item.category : item.status) !== f) return false;
  if (!q) return true;
  return fields.some(k => String(item[k] == null ? '' : item[k]).toLowerCase().includes(q)) ||
    customerName(item.customer_id).toLowerCase().includes(q) ||
    (item.order_id ? orderTitle(item.order_id).toLowerCase().includes(q) : false);
}
function emptyList(text) { return '<div class="empty">' + esc(text) + '</div>'; }
function actions(table, id) {
  return '<div class="item-actions">' +
    ((table === 'customers' || table === 'orders')
      ? '<button class="btn btn-primary btn-small" data-email-template="' + table + '" data-id="' + id + '" type="button">✉️ E-Mail Vorlage</button>' : '') +
    '<button class="btn btn-secondary btn-small" data-edit="' + table + '" data-id="' + id + '" type="button">✏️ Bearbeiten</button>' +
    '<button class="btn btn-danger btn-small" data-delete="' + table + '" data-id="' + id + '" type="button">🗑️ Löschen</button></div>';
}

function renderRequests() {
  const items = state.requests.filter(r =>
    matches('requests', r, ['name', 'email', 'phone', 'subject', 'message', 'status']));
  $('#list-requests').innerHTML = items.length ? items.map(r => {
    const status = r.status || 'neu';
    const contact = [r.email, r.phone].filter(Boolean).map(esc).join(' · ');
    return '<article class="item"><div class="item-main">' +
      '<div class="item-title">📥 ' + esc(r.subject || 'Anfrage') + ' ' + statusBadge(status) + '</div>' +
      '<div class="item-meta"><strong>' + esc(r.name || 'Unbekannt') + '</strong>' +
      (contact ? ' · ' + contact : '') +
      (r.created_at ? '<br>' + fmtDateTime(r.created_at) : '') +
      (r.message ? '<br><span class="request-message">' + esc(r.message) + '</span>' : '') +
      '</div></div>' +
      '<div class="item-actions">' +
      '<select class="request-status" data-request-status="' + r.id + '" aria-label="Status der Anfrage ändern">' +
      ['neu', 'gelesen', 'erledigt'].map(s =>
        '<option value="' + s + '"' + (s === status ? ' selected' : '') + '>' + s + '</option>').join('') +
      '</select>' +
      '<button class="btn btn-primary btn-small" data-request-customer="' + r.id + '" type="button">👤 Als Kunde übernehmen</button>' +
      '<button class="btn btn-danger btn-small" data-delete="requests" data-id="' + r.id + '" type="button">🗑️ Löschen</button>' +
      '</div></article>';
  }).join('')
    : emptyList('Keine Anfragen gefunden. Neue Nachrichten aus dem Kontaktformular erscheinen hier.');
}
function renderApplications() {
  const items = state.applications.filter(a =>
    matches('applications', a, ['name', 'email', 'phone', 'position', 'message', 'status']));
  $('#list-applications').innerHTML = items.length ? items.map(a => {
    const status = a.status || 'neu';
    const contact = [a.email, a.phone].filter(Boolean).map(esc).join(' · ');
    return '<article class="item"><div class="item-main">' +
      '<div class="item-title">💼 ' + esc(a.name || 'Unbekannt') + ' ' + statusBadge(status) + '</div>' +
      '<div class="item-meta"><strong>' + esc(a.position || 'Initiativbewerbung') + '</strong>' +
      (contact ? '<br>' + contact : '') +
      (a.created_at ? '<br>' + fmtDateTime(a.created_at) : '') +
      (a.message ? '<br><span class="request-message">' + esc(a.message) + '</span>' : '') +
      '</div></div>' +
      '<div class="item-actions">' +
      '<select class="application-status" data-application-status="' + a.id + '" aria-label="Status der Bewerbung ändern">' +
      ['neu', 'gelesen', 'eingeladen', 'abgelehnt'].map(v =>
        '<option value="' + v + '"' + (v === status ? ' selected' : '') + '>' + v + '</option>').join('') +
      '</select>' +
      (a.cv_url ? '<button class="btn btn-secondary btn-small" data-application-file="cv_url" data-id="' + a.id + '" type="button">📄 Lebenslauf öffnen</button>' : '') +
      (a.cover_url ? '<button class="btn btn-secondary btn-small" data-application-file="cover_url" data-id="' + a.id + '" type="button">✉️ Anschreiben öffnen</button>' : '') +
      '<button class="btn btn-danger btn-small" data-delete="applications" data-id="' + a.id + '" type="button">🗑️ Löschen</button>' +
      '</div></article>';
  }).join('')
    : emptyList('Keine Bewerbungen gefunden. Neue Bewerbungen aus dem Karriere-Formular erscheinen hier.');
}
function renderNews() {
  const items = state.news.filter(n => matches('news', n, ['category', 'title', 'body', 'date_label']));
  $('#list-news').innerHTML = items.length ? items.map(n =>
    '<article class="item"><div class="item-main"><div class="item-title">📰 ' + esc(n.title) + ' ' +
    (n.active ? '<span class="badge green">aktiv</span>' : '<span class="badge gray">aus</span>') + '</div>' +
    '<div class="item-meta"><strong>' + esc(n.category || 'Neuheit') + '</strong>' +
    (n.date_label ? ' · ' + esc(n.date_label) : '') + ' · Sortierung ' + esc(n.sort == null ? 0 : n.sort) +
    (n.body ? '<br><span class="request-message">' + esc(n.body) + '</span>' : '') + '</div></div>' +
    '<label class="switch" title="Neuigkeit an/aus"><input type="checkbox" data-toggle-news="' + n.id + '"' +
    (n.active ? ' checked' : '') + '><span></span></label>' +
    actions('news', n.id) + '</article>').join('')
    : emptyList('Keine Neuigkeiten gefunden. Lege mit „+ Neue Neuigkeit“ eine an.');
}
function renderOrders() {
  const items = state.orders.filter(o => matches('orders', o, ['title', 'status', 'notes']));
  $('#list-orders').innerHTML = items.length ? items.map(o =>
    '<article class="item"><div class="item-main"><div class="item-title">' + esc(o.title) + ' ' + statusBadge(o.status) + '</div>' +
    '<div class="item-meta">' + esc(customerName(o.customer_id) || 'Kein Kunde') +
    (o.due_date ? ' · fällig ' + fmtDate(o.due_date) : '') +
    (o.notes ? '<br>' + esc(o.notes) : '') + '</div></div>' +
    '<div class="item-price">' + euro(o.price_cents) + '</div>' + actions('orders', o.id) + '</article>').join('')
    : emptyList('Keine Aufträge gefunden. Lege mit „+ Neuer Auftrag“ los.');
}
function renderCustomers() {
  const items = state.customers.filter(c => matches('customers', c, ['name', 'email', 'phone', 'notes']));
  $('#list-customers').innerHTML = items.length ? items.map(c =>
    '<article class="item"><div class="item-main"><div class="item-title">👤 ' + esc(c.name) + '</div>' +
    '<div class="item-meta">' + [c.email, c.phone].filter(Boolean).map(esc).join(' · ') +
    (c.notes ? '<br>' + esc(c.notes) : '') + '</div></div>' + actions('customers', c.id) + '</article>').join('')
    : emptyList('Keine Kunden gefunden. Lege mit „+ Neuer Kunde“ los.');
}
function renderQuotes() {
  const items = state.quotes.filter(q => matches('quotes', q, ['title', 'status']));
  $('#list-quotes').innerHTML = items.length ? items.map(q =>
    '<article class="item"><div class="item-main"><div class="item-title">' + esc(q.title) + ' ' + statusBadge(q.status) + '</div>' +
    '<div class="item-meta">' + esc(customerName(q.customer_id) || 'Kein Kunde') + '</div></div>' +
    '<div class="item-price">' + euro(q.price_cents) + '</div>' +
    '<div class="item-actions">' +
    (q.status !== 'angenommen'
      ? '<button class="btn btn-primary btn-small" data-convert="' + q.id + '" type="button">➡️ Auftrag</button>' : '') +
    '<button class="btn btn-secondary btn-small" data-edit="quotes" data-id="' + q.id + '" type="button">✏️ Bearbeiten</button>' +
    '<button class="btn btn-danger btn-small" data-delete="quotes" data-id="' + q.id + '" type="button">🗑️ Löschen</button></div></article>').join('')
    : emptyList('Keine Angebote gefunden. Lege mit „+ Neues Angebot“ los.');
}
function renderDiscounts() {
  $('#list-discounts').innerHTML = state.discounts.length ? state.discounts.map(d =>
    '<article class="item"><div class="item-main"><div class="item-title">🏷️ ' + esc(d.name) + ' ' +
    (d.active ? '<span class="badge green">aktiv</span>' : '<span class="badge gray">aus</span>') + '</div>' +
    '<div class="item-meta">' + esc(packageName(d.package_id)) +
    (d.valid_until ? ' · gültig bis ' + fmtDate(d.valid_until) : ' · ohne Enddatum') + '</div></div>' +
    '<div class="stepper" aria-label="Rabatt anpassen">' +
    '<button data-step="-5" data-id="' + d.id + '" type="button" aria-label="5 Prozent weniger">−</button>' +
    '<span class="step-value">' + d.percent + ' %</span>' +
    '<button data-step="5" data-id="' + d.id + '" type="button" aria-label="5 Prozent mehr">+</button></div>' +
    '<label class="switch" title="Rabatt an/aus"><input type="checkbox" data-toggle-discount="' + d.id + '"' +
    (d.active ? ' checked' : '') + '><span></span></label>' +
    actions('discounts', d.id) + '</article>').join('')
    : emptyList('Keine Rabatte. Lege mit „+ Neuer Rabatt“ einen an.');
}
function renderPackages() {
  $('#list-packages').innerHTML = state.packages.length ? state.packages.map(p =>
    '<article class="item"><div class="item-main"><div class="item-title">📦 ' + esc(p.name) + ' ' +
    (p.active ? '<span class="badge green">aktiv</span>' : '<span class="badge gray">aus</span>') + '</div>' +
    '<div class="item-meta">' + esc(p.description || '') + '</div></div>' +
    '<div class="item-price">' + euro(p.price_cents) + ' <span class="unit">' + esc(p.unit || '') + '</span></div>' +
    '<label class="switch" title="Paket an/aus"><input type="checkbox" data-toggle-package="' + p.id + '"' +
    (p.active ? ' checked' : '') + '><span></span></label>' +
    actions('packages', p.id) + '</article>').join('')
    : emptyList('Keine Pakete. Lege mit „+ Neues Paket“ eins an.');
}

/* ---------- Formulare ---------- */
function field(name, label, type, value, extra) {
  return '<label>' + esc(label) + '<input name="' + name + '" type="' + type + '" value="' +
    esc(value == null ? '' : value) + '" ' + (extra || '') + '></label>';
}
function selectField(name, label, options, value) {
  return '<label>' + esc(label) + '<select name="' + name + '">' + options.map(o =>
    '<option value="' + esc(o.value) + '"' + (String(o.value) === String(value == null ? '' : value) ? ' selected' : '') +
    '>' + esc(o.label) + '</option>').join('') + '</select></label>';
}
function checkField(name, label, checked) {
  return '<label class="field-check"><input type="checkbox" name="' + name + '"' +
    (checked ? ' checked' : '') + '> ' + esc(label) + '</label>';
}
function customerOptions() {
  return [{ value: '', label: '— Kein Kunde —' }]
    .concat(state.customers.map(c => ({ value: c.id, label: c.name })));
}
function packageOptions() {
  return [{ value: '', label: 'Alle Pakete' }]
    .concat(state.packages.map(p => ({ value: p.id, label: p.name })));
}

function orderOptions() {
  return [{ value: '', label: 'Kein Auftrag' }]
    .concat(state.orders.map(o => ({ value: o.id, label: o.title })));
}
function formFields(table, item) {
  const it = item || {};
  if (table === 'packages') return [
    field('name', 'Name *', 'text', it.name, 'required'),
    field('price', 'Preis in Euro *', 'text', euroInput(it.price_cents), 'required inputmode="decimal" placeholder="150,00"'),
    field('unit', 'Einheit', 'text', it.unit || 'einmalig', 'placeholder="einmalig / pro Stunde / pro Monat"'),
    '<label>Beschreibung<textarea name="description">' + esc(it.description || '') + '</textarea></label>',
    field('sort', 'Reihenfolge (Sortierung)', 'number', it.sort == null ? state.packages.length + 1 : it.sort),
    checkField('active', 'Aktiv (auf Website sichtbar)', it.active !== false)
  ].join('');
  if (table === 'discounts') return [
    field('name', 'Name *', 'text', it.name, 'required placeholder="Winter Sale"'),
    field('percent', 'Rabatt in Prozent *', 'number', it.percent == null ? 10 : it.percent, 'required min="0" max="100" step="1"'),
    selectField('package_id', 'Gilt für', packageOptions(), it.package_id),
    field('valid_until', 'Gültig bis (optional)', 'date', it.valid_until || ''),
    checkField('active', 'Aktiv', it.active !== false)
  ].join('');
  if (table === 'customers') return [
    field('name', 'Name *', 'text', it.name, 'required'),
    field('email', 'E-Mail', 'email', it.email),
    field('phone', 'Telefon', 'tel', it.phone),
    '<label>Notizen<textarea name="notes">' + esc(it.notes || '') + '</textarea></label>'
  ].join('');
  if (table === 'orders') return [
    field('title', 'Titel *', 'text', it.title, 'required'),
    selectField('customer_id', 'Kunde', customerOptions(), it.customer_id),
    selectField('status', 'Status', ['offen', 'in Arbeit', 'erledigt', 'bezahlt'].map(s => ({ value: s, label: s })), it.status || 'offen'),
    field('price', 'Preis in Euro', 'text', euroInput(it.price_cents), 'inputmode="decimal" placeholder="150,00"'),
    field('due_date', 'Fällig am', 'date', it.due_date || ''),
    '<label>Notizen<textarea name="notes">' + esc(it.notes || '') + '</textarea></label>'
  ].join('');
  if (table === 'quotes') return [
    field('title', 'Titel *', 'text', it.title, 'required'),
    selectField('customer_id', 'Kunde', customerOptions(), it.customer_id),
    selectField('status', 'Status', ['offen', 'angenommen', 'abgelehnt'].map(s => ({ value: s, label: s })), it.status || 'offen'),
    field('price', 'Preis in Euro', 'text', euroInput(it.price_cents), 'inputmode="decimal" placeholder="150,00"')
  ].join('');
  if (table === 'news') return [
    selectField('category', 'Kategorie', ['Aktion', 'Meilenstein', 'Neuheit', 'Karriere'].map(c => ({ value: c, label: c })), it.category || 'Neuheit'),
    field('title', 'Titel *', 'text', it.title, 'required'),
    '<label>Text<textarea name="body" required>' + esc(it.body || '') + '</textarea></label>',
    field('date_label', 'Datum-Label', 'text', it.date_label || '', 'placeholder="Dez. 2026"'),
    field('sort', 'Sortierung', 'number', it.sort == null ? state.news.length + 1 : it.sort),
    checkField('active', 'Aktiv (auf Website sichtbar)', it.active !== false)
  ].join('');
  if (table === 'time_entries') {
    const now = new Date();
    const start = it.started_at ? new Date(it.started_at) : new Date(now.getTime() - 60 * 60 * 1000);
    const end = it.ended_at ? new Date(it.ended_at) : now;
    return [
      field('date', 'Datum *', 'date', toInputDate(start), 'required'),
      field('start_time', 'Start *', 'time', toInputTime(start), 'required'),
      field('end_time', 'Ende *', 'time', toInputTime(end), 'required'),
      selectField('category', 'Kategorie', ['Allgemein', 'Auftrag', 'Support', 'Marketing', 'Lernen'].map(c => ({ value: c, label: c })), it.category || 'Allgemein'),
      selectField('order_id', 'Auftrag (optional)', orderOptions(), it.order_id),
      selectField('customer_id', 'Kunde (optional)', customerOptions(), it.customer_id),
      field('description', 'Beschreibung oder Notiz', 'text', it.description || '', 'placeholder="Woran hast du gearbeitet?"'),
      field('rate', 'Stundensatz in Euro', 'text', euroInput(it.hourly_rate_cents == null ? defaultRateCents() : it.hourly_rate_cents), 'inputmode="decimal"')
    ].join('');
  }
  return '';
}

function readForm(table, form) {
  const fd = new FormData(form);
  const get = n => { const v = fd.get(n); return v == null ? '' : String(v).trim(); };
  const orNull = v => v === '' ? null : v;
  if (table === 'packages') return {
    name: get('name'), price_cents: parseEuro(get('price')), unit: get('unit') || 'einmalig',
    description: get('description'), sort: Number(get('sort')) || 0, active: fd.has('active')
  };
  if (table === 'discounts') return {
    name: get('name'), percent: Math.min(100, Math.max(0, Number(get('percent')) || 0)),
    package_id: orNull(get('package_id')), valid_until: orNull(get('valid_until')), active: fd.has('active')
  };
  if (table === 'customers') return {
    name: get('name'), email: orNull(get('email')), phone: orNull(get('phone')), notes: get('notes')
  };
  if (table === 'orders') return {
    title: get('title'), customer_id: orNull(get('customer_id')), status: get('status') || 'offen',
    price_cents: parseEuro(get('price')), due_date: orNull(get('due_date')), notes: get('notes')
  };
  if (table === 'quotes') return {
    title: get('title'), customer_id: orNull(get('customer_id')), status: get('status') || 'offen',
    price_cents: parseEuro(get('price'))
  };
  if (table === 'news') return {
    category: get('category') || 'Neuheit', title: get('title'), body: get('body'),
    date_label: get('date_label'), sort: Number(get('sort')) || 0, active: fd.has('active')
  };
  if (table === 'time_entries') {
    const started = new Date(get('date') + 'T' + get('start_time'));
    const ended = new Date(get('date') + 'T' + get('end_time'));
    return {
      category: get('category') || 'Allgemein',
      order_id: orNull(get('order_id')), customer_id: orNull(get('customer_id')),
      description: get('description'),
      started_at: Number.isNaN(started) ? '' : started.toISOString(),
      ended_at: Number.isNaN(ended) ? '' : ended.toISOString(),
      hourly_rate_cents: parseEuro(get('rate'))
    };
  }
  return {};
}

let modalTable = null;
let modalId = null;
function openModal(table, item) {
  modalTable = table;
  modalId = item ? item.id : null;
  $('#modalTitle').textContent = (item ? 'Bearbeiten: ' : 'Neu: ') + TABLES[table].label;
  $('#modalFields').innerHTML = formFields(table, item);
  $('#modalError').hidden = true;
  $('#modalBackdrop').hidden = false;
  const first = $('#modalFields input, #modalFields select, #modalFields textarea');
  if (first) first.focus();
}
function closeModal() { $('#modalBackdrop').hidden = true; modalTable = null; modalId = null; }

async function saveModal(ev) {
  ev.preventDefault();
  const payload = readForm(modalTable, ev.target);
  const errEl = $('#modalError');
  if (modalTable === 'time_entries') {
    if (!payload.started_at || !payload.ended_at || new Date(payload.ended_at) <= new Date(payload.started_at)) {
      errEl.textContent = 'Bitte Datum, Start und Ende prüfen. Das Ende muss nach dem Start liegen.';
      errEl.hidden = false; return;
    }
    $('#modalSave').disabled = true;
    try {
      const ok = await saveTimeEntry(payload, modalId, errEl);
      if (!ok) return;
      closeModal();
      toast('✅ Zeiteintrag gespeichert.');
      await loadAll();
    } finally { $('#modalSave').disabled = false; }
    return;
  }
  const required = payload.name || payload.title;
  if (!required) { errEl.textContent = 'Bitte einen Namen/Titel eingeben.'; errEl.hidden = false; return; }
  if ((modalTable === 'packages') && payload.price_cents == null) {
    errEl.textContent = 'Bitte einen gültigen Preis in Euro eingeben.'; errEl.hidden = false; return;
  }
  $('#modalSave').disabled = true;
  try {
    const query = modalId
      ? sb.from(modalTable).update(payload).eq('id', modalId)
      : sb.from(modalTable).insert(payload);
    const { error } = await query;
    if (error) { errEl.textContent = 'Speichern fehlgeschlagen: ' + error.message; errEl.hidden = false; return; }
    closeModal();
    toast('✅ ' + TABLES[modalTable].label + ' gespeichert.');
    await loadAll();
  } finally { $('#modalSave').disabled = false; }
}

async function deleteItem(table, id) {
  const item = state[table].find(x => String(x.id) === String(id));
  const name = item ? (item.name || item.title || item.subject || item.position || item.description || item.category) : id;
  if (!window.confirm(TABLES[table].label + ' „' + name + '“ wirklich löschen?')) return;
  if (table === 'time_entries' && isLocalTimeId(id)) {
    state.time_entries = state.time_entries.filter(x => String(x.id) !== String(id));
    saveLocalTimeEntries();
    toast('🗑️ Zeiteintrag gelöscht.');
    renderAll();
    return;
  }
  const { error } = await sb.from(table).delete().eq('id', id);
  if (error) { dbError(error, 'Löschen'); return; }
  toast('🗑️ ' + TABLES[table].label + ' gelöscht.');
  await loadAll();
}

async function updateRow(table, id, payload, msg) {
  const { error } = await sb.from(table).update(payload).eq('id', id);
  if (error) { dbError(error, 'Aktualisieren'); await loadAll(); return; }
  if (msg) toast(msg);
  await loadAll();
}


/* ---------- E-Mail-Vorlagen ---------- */
let emailContext = { name: '', email: '', orderTitle: '', priceCents: null, dueDate: '' };

function emailTemplate(key) {
  const name = emailContext.name || '';
  const greeting = name ? 'Guten Tag ' + name + ',' : 'Guten Tag,';
  const order = emailContext.orderTitle || 'Ihrem Anliegen';
  const orderRef = emailContext.orderTitle ? '„' + emailContext.orderTitle + '“' : 'Ihr Anliegen';
  const price = emailContext.priceCents != null ? euro(emailContext.priceCents) : '';
  const due = emailContext.dueDate ? fmtDate(emailContext.dueDate) : '';
  const sign = '\n\nMit freundlichen Grüßen\nSamuel Rünker\nSamTech\ninfo@sam-tech.tech';
  const templates = {
    received: {
      subject: 'Ihr Auftrag bei SamTech: ' + order,
      body: greeting + '\n\nvielen Dank für Ihren Auftrag ' + orderRef + '. Wir haben ihn erhalten und melden uns, sobald es Neuigkeiten gibt.' +
        (due ? '\n\nGeplante Fertigstellung: ' + due + '.' : '') + sign
    },
    progress: {
      subject: 'Update zu Ihrem Auftrag: ' + order,
      body: greeting + '\n\nIhr Auftrag ' + orderRef + ' wird jetzt bearbeitet. Wir halten Sie über den Fortschritt auf dem Laufenden und melden uns, sobald er fertig ist.' + sign
    },
    finished: {
      subject: 'Ihr Auftrag ist fertig: ' + order,
      body: greeting + '\n\ngute Nachrichten: Ihr Auftrag ' + orderRef + ' ist fertig.' +
        (price ? '\n\nDer Gesamtbetrag beträgt ' + price + '.' : '') +
        '\n\nBei Fragen oder Änderungswünschen antworten Sie einfach auf diese E-Mail.' + sign
    },
    quote: {
      subject: 'Ihr Angebot von SamTech: ' + order,
      body: greeting + '\n\nvielen Dank für Ihre Anfrage. Anbei beziehungsweise in dieser E-Mail erhalten Sie unser Angebot zu ' + orderRef + '.' +
        (price ? '\n\nAngebotspreis: ' + price + '.' : '') +
        '\n\nGeben Sie uns gern kurz Bescheid, ob das Angebot so für Sie passt oder ob wir etwas anpassen sollen.' + sign
    },
    payment: {
      subject: 'Zahlungserinnerung: ' + order,
      body: greeting + '\n\nwir möchten Sie freundlich an die noch offene Zahlung zu ' + orderRef + ' erinnern.' +
        (price ? '\n\nOffener Betrag: ' + price + '.' : '') +
        '\n\nSollte die Zahlung bereits erfolgt sein, betrachten Sie diese Nachricht bitte als gegenstandslos. Bei Fragen antworten Sie einfach auf diese E-Mail.' + sign
    },
    general: {
      subject: 'Nachricht von SamTech',
      body: greeting + '\n\nwir melden uns bei Ihnen zu ' + orderRef + '.\n\n[Hier Ihre Nachricht eintragen]' + sign
    }
  };
  return templates[key] || templates.general;
}
function applyEmailTemplate() {
  const tpl = emailTemplate($('#emailTemplateSelect').value);
  $('#emailSubject').value = tpl.subject;
  $('#emailBody').value = tpl.body;
  $('#emailModalError').hidden = true;
}
function openEmailTemplate(table, id) {
  if (table === 'customers') {
    const c = state.customers.find(x => String(x.id) === String(id));
    if (!c) return;
    const related = state.orders.filter(o => String(o.customer_id) === String(c.id));
    const latest = related.length ? related[related.length - 1] : null;
    emailContext = {
      name: c.name || '', email: c.email || '',
      orderTitle: latest ? latest.title || '' : '',
      priceCents: latest ? latest.price_cents : null,
      dueDate: latest ? latest.due_date || '' : ''
    };
  } else {
    const o = state.orders.find(x => String(x.id) === String(id));
    if (!o) return;
    const c = state.customers.find(x => String(x.id) === String(o.customer_id));
    emailContext = {
      name: c ? c.name || '' : '', email: c ? c.email || '' : '',
      orderTitle: o.title || '', priceCents: o.price_cents, dueDate: o.due_date || ''
    };
  }
  $('#emailRecipient').value = emailContext.email;
  $('#emailTemplateSelect').value = table === 'orders' ? 'progress' : 'general';
  applyEmailTemplate();
  $('#emailModalBackdrop').hidden = false;
  $('#emailRecipient').focus();
}
function closeEmailTemplate() { $('#emailModalBackdrop').hidden = true; }


/* ---------- Zeiterfassung ---------- */
const TIME_LS_ENTRIES = 'samtech_time_entries_v1';
const TIME_LS_RUNNING = 'samtech_running_timer_v1';
const TIME_LS_RATE = 'samtech_hourly_rate_cents_v1';

function isLocalTimeId(id) { return String(id).indexOf('local-') === 0; }
function loadLocalTimeEntries() {
  try { return JSON.parse(localStorage.getItem(TIME_LS_ENTRIES) || '[]'); } catch (e) { return []; }
}
function saveLocalTimeEntries() {
  try {
    localStorage.setItem(TIME_LS_ENTRIES,
      JSON.stringify(state.time_entries.filter(e => isLocalTimeId(e.id))));
  } catch (e) { console.warn('Lokale Zeiteinträge:', e); }
}
function getRunningTimer() {
  try { return JSON.parse(localStorage.getItem(TIME_LS_RUNNING) || 'null'); } catch (e) { return null; }
}
function setRunningTimer(timer) {
  try {
    if (timer) localStorage.setItem(TIME_LS_RUNNING, JSON.stringify(timer));
    else localStorage.removeItem(TIME_LS_RUNNING);
  } catch (e) { console.warn('Timer speichern:', e); }
}
function defaultRateCents() {
  const saved = Number(localStorage.getItem(TIME_LS_RATE));
  return saved > 0 ? saved : 6500;
}
function orderTitle(id) {
  const o = state.orders.find(x => String(x.id) === String(id));
  return o ? o.title : '';
}
function pad2(n) { return String(n).padStart(2, '0'); }
function toInputDate(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
function toInputTime(d) { return pad2(d.getHours()) + ':' + pad2(d.getMinutes()); }
function entryMs(entry, now) {
  const start = new Date(entry.started_at).getTime();
  const end = entry.ended_at ? new Date(entry.ended_at).getTime() : (now || Date.now());
  return Math.max(0, end - start);
}
function fmtClock(ms) {
  const s = Math.floor(ms / 1000);
  return pad2(Math.floor(s / 3600)) + ':' + pad2(Math.floor(s % 3600 / 60)) + ':' + pad2(s % 60);
}
function fmtHours(ms) {
  return (ms / 3600000).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' Std.';
}
function fmtDuration(ms) {
  const mins = Math.round(ms / 60000);
  return Math.floor(mins / 60) + ':' + pad2(mins % 60) + ' Std.';
}
function entryAmountCents(entry, now) {
  const rate = Number(entry.hourly_rate_cents) || 0;
  return Math.round(entryMs(entry, now) / 3600000 * rate);
}
function startOfDay(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; }
function timeStats() {
  const now = new Date();
  const today = startOfDay(now);
  const week = startOfDay(now);
  week.setDate(week.getDate() - ((week.getDay() + 6) % 7));
  const month = new Date(now.getFullYear(), now.getMonth(), 1);
  const all = state.time_entries.slice();
  const running = getRunningTimer();
  if (running) all.push(running);
  const sum = from => all
    .filter(e => new Date(e.started_at) >= from)
    .reduce((s, e) => s + entryMs(e, now.getTime()), 0);
  const monthEntries = all.filter(e => new Date(e.started_at) >= month);
  return {
    todayMs: sum(today), weekMs: sum(week), monthMs: sum(month),
    monthAmount: monthEntries.reduce((s, e) => s + entryAmountCents(e, now.getTime()), 0)
  };
}

async function saveTimeEntry(payload, id, errEl) {
  const clean = Object.assign({}, payload, {
    order_id: payload.order_id ? Number(payload.order_id) : null,
    customer_id: payload.customer_id ? Number(payload.customer_id) : null
  });
  if (id && isLocalTimeId(id)) {
    state.time_entries = state.time_entries.map(e =>
      String(e.id) === String(id) ? Object.assign({}, e, clean) : e);
    saveLocalTimeEntries();
    return true;
  }
  if (state.timeRemote) {
    const query = id
      ? sb.from('time_entries').update(clean).eq('id', id)
      : sb.from('time_entries').insert(clean);
    const { error } = await query;
    if (!error) return true;
    if (id) {
      if (errEl) { errEl.textContent = 'Speichern fehlgeschlagen: ' + error.message; errEl.hidden = false; }
      else dbError(error, 'Zeiteintrag speichern');
      return false;
    }
    console.warn('Zeiteintrag lokal gespeichert, Supabase:', error.message);
    state.timeRemote = false;
  }
  state.time_entries.unshift(Object.assign({ id: 'local-' + Date.now() }, clean));
  saveLocalTimeEntries();
  return true;
}

function startTimer() {
  if (getRunningTimer()) return;
  const rate = parseEuro($('#timerRate').value);
  if (rate) localStorage.setItem(TIME_LS_RATE, String(rate));
  setRunningTimer({
    started_at: new Date().toISOString(), ended_at: null,
    category: $('#timerCategory').value || 'Allgemein',
    order_id: $('#timerOrder').value || null,
    customer_id: $('#timerCustomer').value || null,
    description: $('#timerDescription').value.trim(),
    hourly_rate_cents: rate
  });
  toast('⏱️ Timer läuft.');
  renderTime();
}
async function stopTimer() {
  const running = getRunningTimer();
  if (!running) return;
  const payload = Object.assign({}, running, { ended_at: new Date().toISOString() });
  setRunningTimer(null);
  const ok = await saveTimeEntry(payload, null, null);
  if (ok) toast('✅ Zeit gespeichert: ' + fmtDuration(entryMs(payload)));
  await loadAll();
  switchTab('time');
}
function discardTimer() {
  if (!window.confirm('Laufenden Timer wirklich verwerfen? Die Zeit wird nicht gespeichert.')) return;
  setRunningTimer(null);
  renderTime();
}
function updateTimerDisplay() {
  const el = $('#timerDisplay');
  if (!el) return;
  const running = getRunningTimer();
  el.textContent = running ? fmtClock(Date.now() - new Date(running.started_at).getTime()) : '00:00:00';
  el.classList.toggle('is-running', !!running);
}

let timerRateInit = false;
function renderTime() {
  const grid = $('#timeKpiGrid');
  if (!grid) return;
  const hint = $('#timeStorageHint');
  hint.hidden = state.timeRemote;
  if (!state.timeRemote) {
    hint.textContent = 'Hinweis: Supabase ist gerade nicht erreichbar, neue Einträge werden lokal gespeichert und beim nächsten Laden synchronisiert.';
  }
  const stats = timeStats();
  grid.innerHTML =
    kpi(fmtHours(stats.todayMs), '⏱️ Heute', 'green') +
    kpi(fmtHours(stats.weekMs), '📅 Diese Woche', '') +
    kpi(fmtHours(stats.monthMs), '🗓️ Dieser Monat', 'amber') +
    kpi(euro(stats.monthAmount), '💶 Betrag dieser Monat', '');

  // Timer Auswahlfelder füllen, Auswahl erhalten
  const fillSelect = (sel, options, emptyLabel) => {
    if (document.activeElement === sel) return;
    const current = sel.value;
    sel.innerHTML = '<option value="">' + emptyLabel + '</option>' + options.map(o =>
      '<option value="' + esc(o.value) + '">' + esc(o.label) + '</option>').join('');
    sel.value = current;
  };
  fillSelect($('#timerOrder'), state.orders.map(o => ({ value: o.id, label: o.title })), 'Kein Auftrag');
  fillSelect($('#timerCustomer'), state.customers.map(c => ({ value: c.id, label: c.name })), 'Kein Kunde');
  if (!timerRateInit) { $('#timerRate').value = euroInput(defaultRateCents()); timerRateInit = true; }

  const running = getRunningTimer();
  $('#timerStartBtn').hidden = !!running;
  $('#timerStopBtn').hidden = !running;
  $('#timerDiscardBtn').hidden = !running;
  ['timerCategory', 'timerOrder', 'timerCustomer', 'timerRate', 'timerDescription']
    .forEach(id => { $('#' + id).disabled = !!running; });
  if (running) {
    $('#timerCategory').value = running.category || 'Allgemein';
    $('#timerOrder').value = running.order_id || '';
    $('#timerCustomer').value = running.customer_id || '';
    $('#timerDescription').value = running.description || '';
    if (running.hourly_rate_cents) $('#timerRate').value = euroInput(running.hourly_rate_cents);
    $('#timerStatus').textContent = 'Timer läuft seit ' + fmtDateTime(running.started_at) +
      (running.description ? ', ' + running.description : '') + '. Er bleibt auch nach einem Neuladen der App erhalten.';
  } else {
    $('#timerStatus').textContent = 'Kein Timer läuft. Wähle bei Bedarf Auftrag oder Kunde und starte dann den Timer.';
  }
  updateTimerDisplay();

  // Summen pro Auftrag und Kunde
  const groups = {};
  state.time_entries.forEach(e => {
    const key = e.order_id ? 'Auftrag: ' + (orderTitle(e.order_id) || '#' + e.order_id)
      : e.customer_id ? 'Kunde: ' + (customerName(e.customer_id) || '#' + e.customer_id)
      : 'Allgemeine Arbeitszeit';
    if (!groups[key]) groups[key] = { ms: 0, amount: 0 };
    groups[key].ms += entryMs(e);
    groups[key].amount += entryAmountCents(e);
  });
  const groupRows = Object.keys(groups).sort((a, b) => groups[b].ms - groups[a].ms);
  $('#timeSums').innerHTML = groupRows.length ? groupRows.map(key =>
    '<div class="mini-row"><span><strong>' + esc(key) + '</strong><br><span class="muted">' +
    fmtHours(groups[key].ms) + '</span></span><span>' + euro(groups[key].amount) + '</span></div>').join('')
    : '<p class="muted">Noch keine Zeiten erfasst.</p>';

  const items = state.time_entries
    .filter(e => matches('time_entries', e, ['description', 'category']))
    .sort((a, b) => new Date(b.started_at) - new Date(a.started_at));
  $('#list-time_entries').innerHTML = items.length ? items.map(e => {
    const start = new Date(e.started_at);
    const end = e.ended_at ? new Date(e.ended_at) : null;
    const links = [orderTitle(e.order_id), customerName(e.customer_id)].filter(Boolean).join(' · ');
    return '<article class="item"><div class="item-main">' +
      '<div class="item-title">⏱️ ' + esc(e.description || e.category || 'Arbeitszeit') +
      ' <span class="badge">' + esc(e.category || 'Allgemein') + '</span>' +
      (isLocalTimeId(e.id) ? ' <span class="badge gray">lokal</span>' : '') + '</div>' +
      '<div class="item-meta">' + fmtDate(e.started_at) + ', ' + toInputTime(start) +
      (end ? ' bis ' + toInputTime(end) : '') + ' Uhr' +
      (links ? '<br>' + esc(links) : '') +
      (e.hourly_rate_cents ? '<br>Stundensatz ' + euro(e.hourly_rate_cents) : '') +
      '</div></div>' +
      '<div class="item-price">' + fmtDuration(entryMs(e)) +
      (e.hourly_rate_cents ? '<br><span class="unit">' + euro(entryAmountCents(e)) + '</span>' : '') + '</div>' +
      actions('time_entries', e.id) + '</article>';
  }).join('')
    : emptyList('Noch keine Zeiten. Starte den Timer oder trage eine Zeit nach.');
}

/* ---------- Tabs ---------- */
function switchTab(tab) {
  $$('#tabs .tab, #bottomNav button').forEach(b =>
    b.classList.toggle('is-active', b.dataset.tab === tab));
  ['overview', 'requests', 'orders', 'customers', 'quotes', 'discounts', 'packages', 'news', 'applications', 'time'].forEach(t => {
    $('#tab-' + t).hidden = t !== tab;
  });
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

/* ---------- Auth ---------- */
function showLogin() {
  $('#loginView').hidden = false;
  $('#appView').hidden = true;
}
function showApp(user) {
  state.user = user;
  $('#loginView').hidden = true;
  $('#appView').hidden = false;
  $('#userEmail').textContent = user && user.email ? user.email : '';
  loadAll();
}
async function handleLogin(ev) {
  ev.preventDefault();
  const errEl = $('#loginError');
  errEl.hidden = true;
  $('#loginBtn').disabled = true;
  try {
    const { data, error } = await sb.auth.signInWithPassword({
      email: $('#loginEmail').value.trim(),
      password: $('#loginPassword').value
    });
    if (error) {
      errEl.textContent = 'Anmeldung fehlgeschlagen: ' + error.message;
      errEl.hidden = false;
      return;
    }
    showApp(data.user);
  } finally { $('#loginBtn').disabled = false; }
}

/* ---------- Events ---------- */
function bindEvents() {
  $('#loginForm').addEventListener('submit', handleLogin);
  $('#registerBtn').addEventListener('click', async () => {
    const errEl = $('#loginError');
    errEl.hidden = true;
    const { data, error } = await sb.auth.signUp({
      email: $('#loginEmail').value.trim(),
      password: $('#loginPassword').value
    });
    if (error) {
      errEl.textContent = 'Registrierung fehlgeschlagen: ' + error.message;
      errEl.hidden = false;
      return;
    }
    errEl.textContent = 'Konto erstellt. Bitte E-Mail bestätigen, dann anmelden.';
    errEl.hidden = false;
    if (data.session) showApp(data.user);
  });
  $('#resetBtn').addEventListener('click', async () => {
    const errEl = $('#loginError');
    const { error } = await sb.auth.resetPasswordForEmail($('#loginEmail').value.trim(), {
      redirectTo: 'https://codersammy20.github.io/sam-tech-app/'
    });
    errEl.textContent = error ? 'Fehler: ' + error.message : 'Passwort-Mail geschickt. Bitte Postfach prüfen.';
    errEl.hidden = false;
  });
  $('#passwordBtn').addEventListener('click', async () => {
    const pw = prompt('Neues Passwort eingeben (mind. 6 Zeichen):');
    if (!pw) return;
    const { error } = await sb.auth.updateUser({ password: pw });
    alert(error ? 'Fehler: ' + error.message : 'Passwort geändert. Bitte merken / speichern.');
  });
  $('#logoutBtn').addEventListener('click', async () => {
    await sb.auth.signOut();
    state.user = null;
    showLogin();
  });
  $('#refreshBtn').addEventListener('click', loadAll);
  $('#timerStartBtn').addEventListener('click', startTimer);
  $('#timerStopBtn').addEventListener('click', stopTimer);
  $('#timerDiscardBtn').addEventListener('click', discardTimer);
  $('#timerOrder').addEventListener('change', ev => {
    const order = state.orders.find(o => String(o.id) === String(ev.target.value));
    if (order) {
      if (order.customer_id) $('#timerCustomer').value = String(order.customer_id);
      if ($('#timerCategory').value === 'Allgemein') $('#timerCategory').value = 'Auftrag';
    }
  });
  setInterval(updateTimerDisplay, 1000);
  $$('#tabs .tab, #bottomNav button').forEach(b =>
    b.addEventListener('click', () => switchTab(b.dataset.tab)));
  $$('[data-add]').forEach(b => b.addEventListener('click', () => openModal(b.dataset.add, null)));
  $$('[data-search]').forEach(inp => inp.addEventListener('input', () => {
    state.search[inp.dataset.search] = inp.value;
    renderAll();
  }));
  $$('[data-filter]').forEach(sel => sel.addEventListener('change', () => {
    state.filter[sel.dataset.filter] = sel.value;
    renderAll();
  }));
  $('#modalForm').addEventListener('submit', saveModal);
  $('#modalClose').addEventListener('click', closeModal);
  $('#modalCancel').addEventListener('click', closeModal);
  $('#modalBackdrop').addEventListener('click', ev => {
    if (ev.target === ev.currentTarget) closeModal();
  });
  $('#emailModalClose').addEventListener('click', closeEmailTemplate);
  $('#emailModalCancel').addEventListener('click', closeEmailTemplate);
  $('#emailModalBackdrop').addEventListener('click', ev => {
    if (ev.target === ev.currentTarget) closeEmailTemplate();
  });
  $('#emailTemplateSelect').addEventListener('change', applyEmailTemplate);
  function readEmailForm() {
    const recipient = $('#emailRecipient').value.trim();
    const subject = $('#emailSubject').value.trim();
    const body = $('#emailBody').value.trim();
    const errEl = $('#emailModalError');
    errEl.hidden = true;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) {
      errEl.textContent = 'Bitte eine gültige Empfänger-E-Mail eingeben.';
      errEl.hidden = false;
      $('#emailRecipient').focus();
      return null;
    }
    if (!subject || !body) {
      errEl.textContent = 'Bitte Betreff und Nachricht ausfüllen.';
      errEl.hidden = false;
      return null;
    }
    return { recipient, subject, body };
  }
  $('#emailTemplateForm').addEventListener('submit', ev => {
    ev.preventDefault();
    const mail = readEmailForm();
    if (!mail) return;
    window.location.href = 'mailto:' + encodeURIComponent(mail.recipient) +
      '?subject=' + encodeURIComponent(mail.subject) + '&body=' + encodeURIComponent(mail.body);
    toast('✉️ E-Mail im Mailprogramm geöffnet.');
  });
  $('#emailDirectSendBtn').addEventListener('click', async () => {
    const mail = readEmailForm();
    if (!mail) return;
    const btn = $('#emailDirectSendBtn');
    const errEl = $('#emailModalError');
    btn.disabled = true;
    btn.textContent = 'Wird gesendet …';
    try {
      const { data } = await sb.auth.getSession();
      const token = data && data.session ? data.session.access_token : SUPABASE_KEY;
      const response = await fetch(SEND_MAIL_URL, {
        method: 'POST',
        headers: {
          apikey: SUPABASE_KEY,
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          to: mail.recipient,
          subject: mail.subject,
          text: mail.body,
          html: '<p>' + esc(mail.body).replace(/\n/g, '<br>') + '</p>',
          replyTo: 'info@sam-tech.tech'
        })
      });
      if (!response.ok) {
        let detail = '';
        try {
          const data = await response.json();
          detail = data && (data.message || data.error) ? ': ' + (data.message || data.error) : '';
        } catch (e) { /* Antwort war kein JSON */ }
        throw new Error('HTTP ' + response.status + detail);
      }
      closeEmailTemplate();
      toast('📧 E-Mail an ' + mail.recipient + ' gesendet.');
    } catch (error) {
      errEl.textContent = 'E-Mail konnte nicht gesendet werden (' + error.message + '). Du kannst sie stattdessen im Mailprogramm öffnen.';
      errEl.hidden = false;
    } finally {
      btn.disabled = false;
      btn.textContent = '📧 Direkt senden';
    }
  });
  document.addEventListener('keydown', ev => {
    if (ev.key === 'Escape' && !$('#modalBackdrop').hidden) closeModal();
    if (ev.key === 'Escape' && !$('#emailModalBackdrop').hidden) closeEmailTemplate();
  });

  document.addEventListener('click', async ev => {
    const applicationFileBtn = ev.target.closest('[data-application-file]');
    if (applicationFileBtn) {
      const application = state.applications.find(a =>
        String(a.id) === String(applicationFileBtn.dataset.id));
      const storagePath = application && application[applicationFileBtn.dataset.applicationFile];
      if (!storagePath) { toast('⚠️ Keine Datei zu dieser Bewerbung gespeichert.'); return; }
      const fileWindow = window.open('', '_blank');
      if (fileWindow) fileWindow.opener = null;
      applicationFileBtn.disabled = true;
      try {
        const { data, error } = await sb.storage.from('bewerbungen')
          .createSignedUrl(storagePath, 3600);
        if (error || !data || !data.signedUrl) throw error || new Error('Keine URL erhalten.');
        if (fileWindow) fileWindow.location.href = data.signedUrl;
        else window.open(data.signedUrl, '_blank', 'noopener');
      } catch (error) {
        if (fileWindow) fileWindow.close();
        dbError(error, 'Datei öffnen');
      } finally {
        applicationFileBtn.disabled = false;
      }
      return;
    }
    const emailBtn = ev.target.closest('[data-email-template]');
    if (emailBtn) { openEmailTemplate(emailBtn.dataset.emailTemplate, emailBtn.dataset.id); return; }
    const edit = ev.target.closest('[data-edit]');
    if (edit) {
      const item = state[edit.dataset.edit].find(x => String(x.id) === String(edit.dataset.id));
      openModal(edit.dataset.edit, item);
      return;
    }
    const del = ev.target.closest('[data-delete]');
    if (del) { deleteItem(del.dataset.delete, del.dataset.id); return; }
    const step = ev.target.closest('[data-step]');
    if (step) {
      const d = state.discounts.find(x => String(x.id) === String(step.dataset.id));
      if (!d) return;
      const percent = Math.min(100, Math.max(0, d.percent + Number(step.dataset.step)));
      updateRow('discounts', d.id, { percent }, '🏷️ ' + d.name + ': ' + percent + ' %');
      return;
    }
    const requestCustomer = ev.target.closest('[data-request-customer]');
    if (requestCustomer) {
      const r = state.requests.find(x => String(x.id) === String(requestCustomer.dataset.requestCustomer));
      if (!r || !window.confirm('Anfrage von „' + (r.name || 'Unbekannt') + '“ als Kunde übernehmen?')) return;
      const notes = [r.subject ? 'Betreff: ' + r.subject : '', r.message || '']
        .filter(Boolean).join('\n');
      const { error } = await sb.from('customers').insert({
        name: r.name || 'Unbekannt', email: r.email || null, phone: r.phone || null, notes
      });
      if (error) { dbError(error, 'Kunde übernehmen'); return; }
      await sb.from('requests').update({ status: 'erledigt' }).eq('id', r.id);
      toast('✅ Kunde aus Anfrage erstellt.');
      await loadAll();
      switchTab('customers');
      return;
    }
    const convert = ev.target.closest('[data-convert]');
    if (convert) {
      const q = state.quotes.find(x => String(x.id) === String(convert.dataset.convert));
      if (!q || !window.confirm('Angebot „' + q.title + '“ in einen Auftrag umwandeln?')) return;
      const { error } = await sb.from('orders').insert({
        customer_id: q.customer_id, title: q.title, status: 'offen', price_cents: q.price_cents
      });
      if (error) { dbError(error, 'Umwandeln'); return; }
      await sb.from('quotes').update({ status: 'angenommen' }).eq('id', q.id);
      toast('✅ Auftrag aus Angebot erstellt.');
      await loadAll();
      switchTab('orders');
    }
  });

  document.addEventListener('change', ev => {
    const as = ev.target.closest('[data-application-status]');
    if (as) {
      updateRow('applications', as.dataset.applicationStatus, { status: as.value },
        '💼 Bewerbung als „' + as.value + '“ markiert.');
      return;
    }
    const rs = ev.target.closest('[data-request-status]');
    if (rs) {
      updateRow('requests', rs.dataset.requestStatus, { status: rs.value },
        '📥 Anfrage als „' + rs.value + '“ markiert.');
      return;
    }
    const td = ev.target.closest('[data-toggle-discount]');
    if (td) {
      updateRow('discounts', td.dataset.toggleDiscount, { active: td.checked },
        td.checked ? '🏷️ Rabatt aktiviert.' : '🏷️ Rabatt deaktiviert.');
      return;
    }
    const tn = ev.target.closest('[data-toggle-news]');
    if (tn) {
      updateRow('news', tn.dataset.toggleNews, { active: tn.checked },
        tn.checked ? '📰 Neuigkeit aktiviert.' : '📰 Neuigkeit deaktiviert.');
      return;
    }
    const tp = ev.target.closest('[data-toggle-package]');
    if (tp) {
      updateRow('packages', tp.dataset.togglePackage, { active: tp.checked },
        tp.checked ? '📦 Paket aktiviert.' : '📦 Paket deaktiviert.');
    }
  });
}

/* ---------- Start ---------- */
async function init() {
  bindEvents();
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(err => console.warn('Service Worker:', err));
  }
  const { data } = await sb.auth.getSession();
  if (data && data.session && data.session.user) showApp(data.session.user);
  else showLogin();
  sb.auth.onAuthStateChange((_event, session) => {
    if (!session) { state.user = null; showLogin(); }
  });
}
document.addEventListener('DOMContentLoaded', init);
