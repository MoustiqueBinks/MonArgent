/* MonArgent : gestion du budget personnel, 100 % hors ligne.
 * Toutes les données restent sur l'appareil (IndexedDB, avec copie dans localStorage).
 * Les montants sont stockés en centimes (entiers) pour éviter les erreurs d'arrondi.
 */
'use strict';

/* ======================= Utilitaires ======================= */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const pad = (n) => String(n).padStart(2, '0');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const euroFmt = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
const money = (cents) => euroFmt.format((cents || 0) / 100);
const signed = (cents) => (cents > 0 ? '+' : cents < 0 ? '−' : '') + money(Math.abs(cents));

/** "12,50" / "12.5" / "1 200" -> centimes ; NaN si invalide */
function parseAmount(str) {
  const clean = String(str).replace(/[\s  €]/g, '').replace(',', '.');
  if (!/^-?\d*(\.\d*)?$/.test(clean) || clean === '' || clean === '.') return NaN;
  return Math.round(parseFloat(clean) * 100);
}
const centsToInput = (c) => (c / 100).toFixed(2).replace('.', ',');

function toISO(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
const today = () => toISO(new Date());
const parseISO = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const daysInMonth = (y, m) => new Date(y, m + 1, 0).getDate(); // m : 0-11
const monthKey = (iso) => iso.slice(0, 7);
function shiftMonth(key, delta) {
  const [y, m] = key.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}
function monthLabel(key, short = false) {
  const [y, m] = key.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('fr-FR', short ? { month: 'short' } : { month: 'long', year: 'numeric' });
}
const dayLabel = (iso) => parseISO(iso).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
const shortDate = (iso) => parseISO(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });

/* ======================= Données par défaut ======================= */
const COLORS = ['#ef4444', '#f97316', '#f59e0b', '#84cc16', '#22c55e', '#14b8a6', '#06b6d4', '#3b82f6', '#6366f1', '#8b5cf6', '#d946ef', '#ec4899', '#64748b', '#a16207'];
const EMOJIS = ['🛒', '🍽️', '☕', '🏠', '💡', '🚗', '⛽', '🚆', '💊', '🩺', '🎉', '🎮', '🎬', '📚', '🛍️', '👕', '📱', '💻', '✈️', '🏖️', '🎁', '🐶', '👶', '🎓', '💇', '🏋️', '🍷', '🚬', '🧾', '🏦', '📦', '❓', '💼', '💰', '💶', '📈', '↩️', '🤝', '🏷️', '🔧'];

function defaultState() {
  const cat = (name, icon, color, type) => ({ id: uid(), name, icon, color, type });
  return {
    version: 1,
    accounts: [{ id: uid(), name: 'Compte courant', initial: 0 }],
    categories: [
      cat('Alimentation', '🛒', '#22c55e', 'expense'),
      cat('Restaurants', '🍽️', '#f97316', 'expense'),
      cat('Logement', '🏠', '#3b82f6', 'expense'),
      cat('Factures', '💡', '#f59e0b', 'expense'),
      cat('Transport', '🚗', '#06b6d4', 'expense'),
      cat('Santé', '💊', '#ef4444', 'expense'),
      cat('Loisirs', '🎉', '#8b5cf6', 'expense'),
      cat('Shopping', '🛍️', '#ec4899', 'expense'),
      cat('Abonnements', '📱', '#6366f1', 'expense'),
      cat('Voyages', '✈️', '#14b8a6', 'expense'),
      cat('Autres dépenses', '📦', '#64748b', 'expense'),
      cat('Salaire', '💼', '#15803d', 'income'),
      cat('Primes', '🎁', '#84cc16', 'income'),
      cat('Remboursements', '↩️', '#0ea5e9', 'income'),
      cat('Autres revenus', '💰', '#a16207', 'income'),
    ],
    transactions: [],
    recurring: [],
    meta: { createdAt: new Date().toISOString(), lastExport: null },
  };
}

/* ======================= Stockage persistant ======================= */
const DB_NAME = 'monargent';
const STORE = 'kv';
const LS_KEY = 'monargent-state';
let dbPromise = null;

function openDB() {
  if (!('indexedDB' in window)) return Promise.reject(new Error('IndexedDB indisponible'));
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

async function idbGet(key) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const r = db.transaction(STORE, 'readonly').objectStore(STORE).get(key);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function idbSet(key, value) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function loadState() {
  let s = null;
  try { s = await idbGet('state'); } catch (e) { console.warn(e); }
  if (!s) {
    try { const raw = localStorage.getItem(LS_KEY); if (raw) s = JSON.parse(raw); } catch (e) { console.warn(e); }
  }
  return s ? normalize(s) : defaultState();
}

let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    const snapshot = JSON.parse(JSON.stringify(state));
    try { await idbSet('state', snapshot); } catch (e) { console.warn('IndexedDB', e); }
    try { localStorage.setItem(LS_KEY, JSON.stringify(snapshot)); } catch (e) { console.warn('localStorage', e); }
  }, 50);
}

/** Complète un état chargé (ancienne version ou import) avec les champs manquants. */
function normalize(s) {
  const d = defaultState();
  const out = {
    version: 1,
    accounts: Array.isArray(s.accounts) && s.accounts.length ? s.accounts : d.accounts,
    categories: Array.isArray(s.categories) ? s.categories : d.categories,
    transactions: Array.isArray(s.transactions) ? s.transactions : [],
    recurring: Array.isArray(s.recurring) ? s.recurring : [],
    meta: Object.assign({}, d.meta, s.meta || {}),
  };
  out.accounts.forEach((a) => { a.initial = Number(a.initial) || 0; });
  out.transactions.forEach((t) => { t.amount = Math.abs(Math.round(Number(t.amount) || 0)); });
  return out;
}

/* ======================= État ======================= */
let state = null;
const ui = { tab: 'home', month: monthKey(today()), filterAccount: '', filterCat: '' };

const catById = (id) => state.categories.find((c) => c.id === id);
const accById = (id) => state.accounts.find((a) => a.id === id);
const NO_CAT = { name: 'Sans catégorie', icon: '❓', color: '#94a3b8' };
const TRANSFER_CAT = { name: 'Virement', icon: '🔄', color: '#2563eb' };
const catOf = (t) => (t.type === 'transfer' ? TRANSFER_CAT : catById(t.categoryId) || NO_CAT);

function sortTx() {
  state.transactions.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (b.createdAt || 0) - (a.createdAt || 0)));
}

/** Solde actuel d'un compte (toutes opérations jusqu'à aujourd'hui incluses). */
function accountBalance(accId) {
  const acc = accById(accId);
  let bal = acc ? acc.initial : 0;
  const t0 = today();
  for (const t of state.transactions) {
    if (t.date > t0) continue;
    if (t.type === 'expense' && t.accountId === accId) bal -= t.amount;
    else if (t.type === 'income' && t.accountId === accId) bal += t.amount;
    else if (t.type === 'transfer') {
      if (t.accountId === accId) bal -= t.amount;
      if (t.toAccountId === accId) bal += t.amount;
    }
  }
  return bal;
}

/** Revenus / dépenses d'un mois (les virements internes ne comptent pas). */
function monthTotals(key, accId = '') {
  let income = 0, expense = 0;
  for (const t of state.transactions) {
    if (monthKey(t.date) !== key || t.type === 'transfer') continue;
    if (accId && t.accountId !== accId) continue;
    if (t.type === 'income') income += t.amount; else expense += t.amount;
  }
  return { income, expense, net: income - expense };
}

/* ======================= Opérations récurrentes ======================= */
function nextOccurrence(iso, freq, anchorDay) {
  const d = parseISO(iso);
  if (freq === 'weekly') { d.setDate(d.getDate() + 7); return toISO(d); }
  if (freq === 'biweekly') { d.setDate(d.getDate() + 14); return toISO(d); }
  const months = freq === 'yearly' ? 12 : freq === 'quarterly' ? 3 : 1;
  const y = d.getFullYear(), m = d.getMonth() + months;
  const target = new Date(y, m, 1);
  target.setDate(Math.min(anchorDay, daysInMonth(target.getFullYear(), target.getMonth())));
  return toISO(target);
}

const FREQ_LABEL = { weekly: 'Chaque semaine', biweekly: 'Toutes les 2 semaines', monthly: 'Chaque mois', quarterly: 'Chaque trimestre', yearly: 'Chaque année' };
const FREQ_SHORT = { weekly: 'Hebdo', biweekly: '2 sem.', monthly: 'Mensuel', quarterly: 'Trimestriel', yearly: 'Annuel' };
const FREQ_PER_MONTH = { weekly: 52 / 12, biweekly: 26 / 12, monthly: 1, quarterly: 1 / 3, yearly: 1 / 12 };

/** Ajoute toutes les échéances arrivées à date. Renvoie le nombre d'opérations créées. */
function applyRecurring() {
  const t0 = today();
  let created = 0;
  for (const r of state.recurring) {
    if (!r.active) continue;
    let guard = 0;
    while (r.nextDate <= t0 && (!r.endDate || r.nextDate <= r.endDate) && guard++ < 1000) {
      state.transactions.push({
        id: uid(), type: r.type, amount: r.amount, date: r.nextDate, categoryId: r.categoryId,
        accountId: r.accountId, toAccountId: r.toAccountId || null, note: r.note || '', recurringId: r.id, createdAt: Date.now(),
      });
      r.nextDate = nextOccurrence(r.nextDate, r.frequency, r.anchorDay);
      created++;
    }
  }
  if (created) { sortTx(); save(); }
  return created;
}

/* ======================= Rendu général ======================= */
const view = () => $('#view');

function render() {
  $$('#tabbar button').forEach((b) => b.classList.toggle('active', b.dataset.tab === ui.tab));
  const titles = { home: 'MonArgent', ops: 'Opérations', recurring: 'Récurrent', stats: 'Graphiques', settings: 'Réglages' };
  $('#title').textContent = titles[ui.tab];
  $('#monthNav').hidden = !['home', 'ops', 'stats'].includes(ui.tab);
  $('#monthLabel').textContent = monthLabel(ui.month);
  $('#fab').hidden = ui.tab === 'settings';
  ({ home: renderHome, ops: renderOps, recurring: renderRecurring, stats: renderStats, settings: renderSettings })[ui.tab]();
}

function txRow(t, showDate = true) {
  const c = catOf(t);
  const acc = accById(t.accountId);
  let sub = [];
  if (t.type === 'transfer') sub.push(`${acc ? acc.name : '?'} → ${accById(t.toAccountId)?.name || '?'}`);
  else {
    if (t.note) sub.push(t.note);
    if (state.accounts.length > 1 && acc) sub.push(acc.name);
  }
  if (showDate) sub.unshift(shortDate(t.date));
  if (t.recurringId) sub.push('🔁');
  const cls = t.type === 'income' ? 'pos' : t.type === 'expense' ? '' : 'muted';
  const amt = t.type === 'income' ? '+' + money(t.amount) : t.type === 'expense' ? '−' + money(t.amount) : money(t.amount);
  const future = t.date > today() ? ' style="opacity:.55"' : '';
  return `<button type="button" class="row" data-edit-tx="${t.id}"${future}>
    <span class="ico" style="background:${c.color}22">${c.icon}</span>
    <span class="main"><b>${esc(t.type === 'transfer' ? 'Virement' : (t.note && !catById(t.categoryId) ? t.note : c.name))}</b><small>${esc(sub.join(' · '))}</small></span>
    <span class="amt ${cls}">${amt}</span>
  </button>`;
}

function emptyBlock(icon, text) { return `<div class="empty"><span class="e">${icon}</span>${text}</div>`; }

/* ----- Accueil ----- */
function renderHome() {
  const { income, expense, net } = monthTotals(ui.month);
  const ratio = income > 0 ? Math.min(100, Math.round((expense / income) * 100)) : expense > 0 ? 100 : 0;
  const over = expense > income;
  const monthTx = state.transactions.filter((t) => monthKey(t.date) === ui.month).slice(0, 6);
  const total = state.accounts.reduce((s, a) => s + accountBalance(a.id), 0);

  // Prochaines échéances (30 jours)
  const limit = toISO(new Date(Date.now() + 30 * 864e5));
  const upcoming = state.recurring.filter((r) => r.active && r.nextDate <= limit && (!r.endDate || r.nextDate <= r.endDate))
    .sort((a, b) => a.nextDate.localeCompare(b.nextDate)).slice(0, 4);

  let backupNotice = '';
  const last = state.meta.lastExport ? new Date(state.meta.lastExport) : null;
  if (state.transactions.length >= 10 && (!last || Date.now() - last.getTime() > 30 * 864e5)) {
    backupNotice = `<div class="notice"><span>💾 ${last ? 'Dernière sauvegarde il y a plus de 30 jours.' : 'Pense à sauvegarder tes données.'}</span><button type="button" data-action="backup">Sauvegarder</button></div>`;
  }

  view().innerHTML = `
    ${backupNotice}
    <section class="card balance-card">
      <div class="muted small">Solde du mois</div>
      <div class="big ${net >= 0 ? 'pos' : 'neg'}">${signed(net)}</div>
      <span class="badge ${net >= 0 ? 'pos' : 'neg'}">${net >= 0 ? '▲ Dans le positif' : '▼ Dans le négatif'}</span>
      <div class="split">
        <div><small>Revenus</small><strong class="pos">+${money(income)}</strong></div>
        <div><small>Dépenses</small><strong class="neg">−${money(expense)}</strong></div>
      </div>
      <div class="meter ${over ? 'over' : ''}"><i style="width:${ratio}%"></i></div>
      <div class="meter-label">${income > 0 ? `${Math.round((expense / income) * 100)} % des revenus dépensés` : expense > 0 ? 'Aucun revenu ce mois-ci' : 'Aucune opération ce mois-ci'}</div>
    </section>

    <section class="card">
      <h2>Mes comptes <span class="${total >= 0 ? 'pos' : 'neg'}">${money(total)}</span></h2>
      <div class="list">
        ${state.accounts.map((a) => { const b = accountBalance(a.id); return `
          <button type="button" class="row" data-filter-account="${a.id}">
            <span class="ico" style="background:var(--primary-soft)">🏦</span>
            <span class="main"><b>${esc(a.name)}</b></span>
            <span class="amt ${b < 0 ? 'neg' : ''}">${money(b)}</span>
          </button>`; }).join('')}
      </div>
    </section>

    ${upcoming.length ? `<section class="card">
      <h2>À venir <button type="button" class="link" data-tab-go="recurring">Tout voir</button></h2>
      <div class="list">${upcoming.map((r) => recurringRow(r, true)).join('')}</div>
    </section>` : ''}

    <section class="card">
      <h2>Dernières opérations <button type="button" class="link" data-tab-go="ops">Tout voir</button></h2>
      ${monthTx.length ? `<div class="list">${monthTx.map((t) => txRow(t)).join('')}</div>` : emptyBlock('🧾', 'Aucune opération ce mois-ci.<br>Touche <b>+</b> pour en ajouter une.')}
    </section>`;
}

/* ----- Opérations ----- */
function renderOps() {
  let list = state.transactions.filter((t) => monthKey(t.date) === ui.month);
  if (ui.filterAccount) list = list.filter((t) => t.accountId === ui.filterAccount || t.toAccountId === ui.filterAccount);
  if (ui.filterCat === '__income') list = list.filter((t) => t.type === 'income');
  else if (ui.filterCat === '__expense') list = list.filter((t) => t.type === 'expense');
  else if (ui.filterCat === '__transfer') list = list.filter((t) => t.type === 'transfer');
  else if (ui.filterCat) list = list.filter((t) => t.categoryId === ui.filterCat);

  const groups = new Map();
  for (const t of list) { if (!groups.has(t.date)) groups.set(t.date, []); groups.get(t.date).push(t); }
  const { income, expense } = (() => {
    let income = 0, expense = 0;
    list.forEach((t) => { if (t.type === 'income') income += t.amount; else if (t.type === 'expense') expense += t.amount; });
    return { income, expense };
  })();

  const accOpts = state.accounts.map((a) => `<option value="${a.id}" ${ui.filterAccount === a.id ? 'selected' : ''}>${esc(a.name)}</option>`).join('');
  const catOpts = state.categories.map((c) => `<option value="${c.id}" ${ui.filterCat === c.id ? 'selected' : ''}>${c.icon} ${esc(c.name)}</option>`).join('');

  view().innerHTML = `
    <div class="filters">
      <select id="fAcc" aria-label="Filtrer par compte"><option value="">Tous les comptes</option>${accOpts}</select>
      <select id="fCat" aria-label="Filtrer par catégorie">
        <option value="">Tout</option>
        <option value="__expense" ${ui.filterCat === '__expense' ? 'selected' : ''}>Dépenses</option>
        <option value="__income" ${ui.filterCat === '__income' ? 'selected' : ''}>Revenus</option>
        <option value="__transfer" ${ui.filterCat === '__transfer' ? 'selected' : ''}>Virements</option>
        ${catOpts}
      </select>
    </div>
    <div class="card" style="padding:12px 16px">
      <div class="split" style="margin:0">
        <div><small>Revenus</small><strong class="pos">+${money(income)}</strong></div>
        <div><small>Dépenses</small><strong class="neg">−${money(expense)}</strong></div>
      </div>
    </div>
    ${list.length ? [...groups.entries()].map(([d, txs]) => {
      const dayNet = txs.reduce((s, t) => s + (t.type === 'income' ? t.amount : t.type === 'expense' ? -t.amount : 0), 0);
      return `<div class="day-head"><span>${dayLabel(d)}</span><span class="${dayNet >= 0 ? 'pos' : 'neg'}">${dayNet ? signed(dayNet) : ''}</span></div>
        <div class="card" style="padding:4px 16px"><div class="list">${txs.map((t) => txRow(t, false)).join('')}</div></div>`;
    }).join('') : `<div class="card">${emptyBlock('🔍', 'Aucune opération pour ce mois.')}</div>`}`;

  $('#fAcc').onchange = (e) => { ui.filterAccount = e.target.value; renderOps(); };
  $('#fCat').onchange = (e) => { ui.filterCat = e.target.value; renderOps(); };
}

/* ----- Récurrent ----- */
function recurringRow(r, compact = false) {
  const c = r.type === 'transfer' ? TRANSFER_CAT : catById(r.categoryId) || NO_CAT;
  const sign = r.type === 'income' ? '+' : r.type === 'expense' ? '−' : '';
  const ended = r.endDate && r.nextDate > r.endDate;
  const sub = compact ? shortDate(r.nextDate) : `${FREQ_SHORT[r.frequency]} · ${ended ? 'terminé' : r.active ? shortDate(r.nextDate) : 'en pause'}`;
  return `<button type="button" class="row" data-edit-rec="${r.id}" style="${!r.active || ended ? 'opacity:.5' : ''}">
    <span class="ico" style="background:${c.color}22">${c.icon}</span>
    <span class="main"><b>${esc(r.note || c.name)}</b><small>${esc(sub)}</small></span>
    <span class="amt ${r.type === 'income' ? 'pos' : ''}">${sign}${money(r.amount)}</span>
  </button>`;
}

function renderRecurring() {
  const active = state.recurring.filter((r) => r.active && !(r.endDate && r.nextDate > r.endDate));
  const perMonth = (type) => Math.round(active.filter((r) => r.type === type).reduce((s, r) => s + r.amount * FREQ_PER_MONTH[r.frequency], 0));
  const exp = perMonth('expense'), inc = perMonth('income');
  const sorted = [...state.recurring].sort((a, b) => (b.active - a.active) || a.nextDate.localeCompare(b.nextDate));
  view().innerHTML = `
    <section class="card">
      <h2>Estimation mensuelle</h2>
      <div class="split" style="margin:0">
        <div><small>Revenus fixes</small><strong class="pos">+${money(inc)}</strong></div>
        <div><small>Charges fixes</small><strong class="neg">−${money(exp)}</strong></div>
      </div>
    </section>
    <section class="card">
      <h2>Opérations automatiques <button type="button" class="link" data-action="new-rec">+ Ajouter</button></h2>
      ${sorted.length ? `<div class="list">${sorted.map((r) => recurringRow(r)).join('')}</div>`
        : emptyBlock('🔁', 'Aucune opération automatique.<br>Loyer, abonnements, salaire… ajoute-les ici :<br>elles seront enregistrées toutes seules à leur date.')}
    </section>
    <p class="about">Les opérations automatiques sont ajoutées à l'ouverture de l'application, dès que leur date est passée.</p>`;
}

/* ----- Graphiques ----- */
function donutSVG(parts, total) {
  const r = 70, C = 2 * Math.PI * r;
  let offset = 0;
  const segs = parts.map((p) => {
    const len = (p.value / total) * C;
    const s = `<circle r="${r}" cx="100" cy="100" fill="none" stroke="${p.color}" stroke-width="34"
      stroke-dasharray="${len.toFixed(2)} ${(C - len).toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 100 100)"/>`;
    offset += len;
    return s;
  }).join('');
  return `<svg viewBox="0 0 200 200" role="img" aria-label="Répartition des dépenses">
    <circle r="${r}" cx="100" cy="100" fill="none" stroke="#eef0f5" stroke-width="34"/>${segs}
    <text x="100" y="95" text-anchor="middle" font-size="12" fill="#6b7280">Dépenses</text>
    <text x="100" y="116" text-anchor="middle" font-size="17" font-weight="700" fill="#1c1f2a">${esc(money(total))}</text>
  </svg>`;
}

function barsSVG(months) {
  const W = 340, H = 180, top = 14, bottom = 34, left = 6, right = 6;
  const max = Math.max(1, ...months.flatMap((m) => [m.income, m.expense]));
  const slot = (W - left - right) / months.length;
  const bw = Math.min(16, slot / 3);
  const h = H - top - bottom;
  const y = (v) => top + h - (v / max) * h;
  let out = `<line x1="${left}" x2="${W - right}" y1="${top + h}" y2="${top + h}" stroke="#e6e8ef"/>`;
  months.forEach((m, i) => {
    const cx = left + slot * i + slot / 2;
    out += `<rect x="${cx - bw - 1}" y="${y(m.income)}" width="${bw}" height="${top + h - y(m.income)}" rx="3" fill="#22c55e"/>`;
    out += `<rect x="${cx + 1}" y="${y(m.expense)}" width="${bw}" height="${top + h - y(m.expense)}" rx="3" fill="#ef4444"/>`;
    out += `<text x="${cx}" y="${H - 18}" text-anchor="middle" font-size="11" fill="${m.key === ui.month ? '#1c1f2a' : '#6b7280'}" font-weight="${m.key === ui.month ? 700 : 400}">${esc(monthLabel(m.key, true))}</text>`;
    const net = m.income - m.expense;
    if (m.income || m.expense) out += `<text x="${cx}" y="${H - 4}" text-anchor="middle" font-size="9.5" fill="${net >= 0 ? '#15803d' : '#dc2626'}">${net >= 0 ? '+' : '−'}${Math.round(Math.abs(net) / 100)}€</text>`;
  });
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Revenus et dépenses sur 6 mois">${out}</svg>`;
}

function renderStats() {
  const byCat = new Map();
  let total = 0;
  for (const t of state.transactions) {
    if (t.type !== 'expense' || monthKey(t.date) !== ui.month) continue;
    const k = catById(t.categoryId) ? t.categoryId : '__none';
    byCat.set(k, (byCat.get(k) || 0) + t.amount);
    total += t.amount;
  }
  const parts = [...byCat.entries()].map(([id, value]) => {
    const c = id === '__none' ? NO_CAT : catById(id);
    return { id, value, name: c.name, icon: c.icon, color: c.color };
  }).sort((a, b) => b.value - a.value);

  const months = [];
  for (let i = 5; i >= 0; i--) { const key = shiftMonth(ui.month, -i); months.push({ key, ...monthTotals(key) }); }
  const withData = months.filter((m) => m.expense || m.income);
  const avgExp = withData.length ? Math.round(withData.reduce((s, m) => s + m.expense, 0) / withData.length) : 0;
  const prev = monthTotals(shiftMonth(ui.month, -1)).expense;
  const diff = total - prev;

  view().innerHTML = `
    <section class="card">
      <h2>Dépenses par catégorie</h2>
      ${total ? `<div class="donut-wrap">${donutSVG(parts, total)}</div>
      <div class="list legend">${parts.map((p) => `
        <button type="button" class="row" data-cat-ops="${p.id}">
          <span class="ico" style="background:${p.color}22">${p.icon}</span>
          <span class="main"><b>${esc(p.name)}</b>
            <span class="pct-bar"><i style="width:${(p.value / parts[0].value) * 100}%;background:${p.color}"></i></span></span>
          <span class="amt">${money(p.value)}<small>${Math.round((p.value / total) * 100)} %</small></span>
        </button>`).join('')}</div>
      <p class="small muted" style="margin:10px 0 0">${prev ? `${diff > 0 ? '▲' : '▼'} ${money(Math.abs(diff))} par rapport à ${monthLabel(shiftMonth(ui.month, -1)).split(' ')[0]}` : ''}</p>`
      : emptyBlock('📊', 'Aucune dépense ce mois-ci.')}
    </section>
    <section class="card bars">
      <h2>Revenus et dépenses sur 6 mois</h2>
      ${barsSVG(months)}
      <div class="bars-legend"><span><i style="background:#22c55e"></i>Revenus</span><span><i style="background:#ef4444"></i>Dépenses</span></div>
      <p class="small muted" style="margin:10px 0 0;text-align:center">Dépense moyenne : <b>${money(avgExp)}</b> / mois</p>
    </section>`;
}

/* ----- Réglages ----- */
function renderSettings() {
  const exp = state.categories.filter((c) => c.type === 'expense');
  const inc = state.categories.filter((c) => c.type === 'income');
  const catList = (cats) => cats.map((c) => `
    <button type="button" class="row" data-edit-cat="${c.id}">
      <span class="ico" style="background:${c.color}22">${c.icon}</span>
      <span class="main"><b>${esc(c.name)}</b></span><span class="muted">›</span>
    </button>`).join('');
  const last = state.meta.lastExport ? new Date(state.meta.lastExport).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }) : 'jamais';

  view().innerHTML = `
    <section class="card">
      <h2>Comptes <button type="button" class="link" data-action="new-acc">+ Ajouter</button></h2>
      <div class="list">${state.accounts.map((a) => `
        <button type="button" class="row" data-edit-acc="${a.id}">
          <span class="ico" style="background:var(--primary-soft)">🏦</span>
          <span class="main"><b>${esc(a.name)}</b><small>Solde initial : ${money(a.initial)}</small></span>
          <span class="amt">${money(accountBalance(a.id))}</span>
        </button>`).join('')}</div>
    </section>
    <section class="card">
      <h2>Catégories de dépenses <button type="button" class="link" data-action="new-cat" data-type="expense">+ Ajouter</button></h2>
      <div class="list">${catList(exp)}</div>
    </section>
    <section class="card">
      <h2>Catégories de revenus <button type="button" class="link" data-action="new-cat" data-type="income">+ Ajouter</button></h2>
      <div class="list">${catList(inc)}</div>
    </section>
    <section class="card">
      <h2>Sauvegarde et export</h2>
      <p class="small muted" style="margin:0 0 6px">Dernière sauvegarde : ${last}. Les données restent uniquement sur ce téléphone : exporte-les régulièrement (Fichiers, iCloud Drive…).</p>
      <button type="button" class="btn ghost" data-action="export-csv">📄 Exporter les opérations (CSV)</button>
      <button type="button" class="btn ghost" data-action="backup">💾 Sauvegarde complète (JSON)</button>
      <button type="button" class="btn ghost" data-action="import">📥 Importer / restaurer (CSV ou JSON)</button>
    </section>
    <section class="card">
      <h2>Zone sensible</h2>
      <button type="button" class="btn danger" data-action="reset">Effacer toutes les données</button>
    </section>
    <p class="about">MonArgent · ${state.transactions.length} opération(s) · données stockées localement<br>
    Sur iPhone : Safari › Partager › « Sur l'écran d'accueil » pour l'installer.</p>`;
}

/* ======================= Feuilles (formulaires) ======================= */
function openSheet(html, onMount) {
  const sheet = $('#sheet');
  sheet.innerHTML = `<div class="grab"></div>${html}`;
  sheet.hidden = false;
  $('#backdrop').hidden = false;
  sheet.scrollTop = 0;
  if (onMount) onMount(sheet);
}
function closeSheet() { $('#sheet').hidden = true; $('#backdrop').hidden = true; $('#sheet').innerHTML = ''; }

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, 2600);
}

function categoryChips(type, selected) {
  return state.categories.filter((c) => c.type === type).map((c) =>
    `<button type="button" class="chip ${c.id === selected ? 'on' : ''}" data-cat="${c.id}"><span>${c.icon}</span>${esc(c.name)}</button>`).join('');
}
const accountOptions = (selected, exclude) => state.accounts.filter((a) => a.id !== exclude)
  .map((a) => `<option value="${a.id}" ${a.id === selected ? 'selected' : ''}>${esc(a.name)}</option>`).join('');

/**
 * Formulaire commun aux opérations et aux opérations automatiques.
 * mode = 'tx' | 'rec'
 */
function openEntryForm(mode, item) {
  const isRec = mode === 'rec';
  const editing = !!item;
  const d = item ? { ...item } : {
    type: 'expense', amount: 0, date: today(), categoryId: null, accountId: state.accounts[0].id, toAccountId: null, note: '',
    frequency: 'monthly', startDate: today(), endDate: '', active: true,
  };
  if (!d.categoryId && d.type !== 'transfer') d.categoryId = state.categories.find((c) => c.type === d.type)?.id || null;
  const linkedRec = !isRec && item?.recurringId ? state.recurring.find((r) => r.id === item.recurringId) : null;

  const title = isRec ? (editing ? 'Opération automatique' : 'Nouvelle opération automatique') : (editing ? "Modifier l'opération" : 'Nouvelle opération');
  openSheet(`
    <h3>${title}<button type="button" data-close>Fermer</button></h3>
    <div class="seg" id="segType">
      <button type="button" data-type="expense">Dépense</button>
      <button type="button" data-type="income">Revenu</button>
      ${state.accounts.length > 1 ? '<button type="button" data-type="transfer">Virement</button>' : ''}
    </div>
    <div class="field"><input id="fAmount" class="amount-input" type="text" inputmode="decimal" placeholder="0,00 €" autocomplete="off" value="${d.amount ? centsToInput(d.amount) : ''}"></div>
    <div class="field" id="catField"><span class="lbl">Catégorie</span><div class="chips" id="chips"></div></div>
    <div class="field"><label for="fNote">${isRec ? 'Libellé' : 'Note (facultatif)'}</label><input id="fNote" type="text" maxlength="80" placeholder="${isRec ? 'Ex. Loyer, Netflix, Salaire…' : 'Ex. Courses Carrefour'}" value="${esc(d.note)}"></div>
    <div class="${state.accounts.length > 1 ? 'row2' : ''}">
      <div class="field" ${state.accounts.length > 1 ? '' : 'hidden'}><label for="fAccount" id="accLbl">Compte</label><select id="fAccount">${accountOptions(d.accountId)}</select></div>
      <div class="field" id="toField" hidden><label for="fTo">Vers</label><select id="fTo"></select></div>
    </div>
    ${isRec ? `
      <div class="field"><label for="fFreq">Fréquence</label><select id="fFreq">
        ${Object.entries(FREQ_LABEL).map(([k, v]) => `<option value="${k}" ${d.frequency === k ? 'selected' : ''}>${v}</option>`).join('')}
      </select></div>
      <div class="row2">
        <div class="field"><label for="fDate">${editing ? 'Prochaine échéance' : 'Première échéance'}</label><input id="fDate" type="date" value="${editing ? d.nextDate : d.startDate}"></div>
        <div class="field"><label for="fEnd">Fin (facultatif)</label><input id="fEnd" type="date" value="${d.endDate || ''}"></div>
      </div>
      ${editing ? `<label class="check"><input type="checkbox" id="fActive" ${d.active ? 'checked' : ''}> Active</label>` : ''}
    ` : `
      <div class="field"><label for="fDate">Date</label><input id="fDate" type="date" value="${d.date}"></div>
      ${editing ? (linkedRec ? `<p class="small muted">🔁 Créée automatiquement (${esc(FREQ_LABEL[linkedRec.frequency].toLowerCase())}). <a href="#" data-open-rec="${linkedRec.id}">Modifier la règle</a></p>` : '') : `
      <label class="check"><input type="checkbox" id="fRepeat"> Répéter automatiquement</label>
      <div id="repeatBox" hidden>
        <div class="row2">
          <div class="field"><label for="fFreq">Fréquence</label><select id="fFreq">
            ${Object.entries(FREQ_LABEL).map(([k, v]) => `<option value="${k}" ${k === 'monthly' ? 'selected' : ''}>${v}</option>`).join('')}
          </select></div>
          <div class="field"><label for="fEnd">Fin (facultatif)</label><input id="fEnd" type="date"></div>
        </div>
      </div>`}
    `}
    <button type="button" class="btn primary" id="fSave">${editing ? 'Enregistrer' : 'Ajouter'}</button>
    ${editing ? `<button type="button" class="btn danger" id="fDelete">Supprimer</button>` : ''}
  `, (sheet) => {
    let type = d.type;
    let categoryId = d.categoryId;
    const setType = (t) => {
      type = t;
      $$('#segType button', sheet).forEach((b) => b.classList.toggle('on', b.dataset.type === t));
      $('#catField', sheet).hidden = t === 'transfer';
      $('#toField', sheet).hidden = t !== 'transfer';
      $('#accLbl', sheet).textContent = t === 'transfer' ? 'Depuis' : 'Compte';
      if (t !== 'transfer') {
        if (!catById(categoryId) || catById(categoryId).type !== t) categoryId = state.categories.find((c) => c.type === t)?.id || null;
        $('#chips', sheet).innerHTML = categoryChips(t, categoryId);
      } else refreshTo();
    };
    const refreshTo = () => {
      const from = $('#fAccount', sheet).value;
      const cur = $('#fTo', sheet).value || d.toAccountId;
      $('#fTo', sheet).innerHTML = accountOptions(cur, from);
    };
    $('#fAccount', sheet).onchange = refreshTo;
    $('#segType', sheet).onclick = (e) => { const b = e.target.closest('button'); if (b) setType(b.dataset.type); };
    $('#chips', sheet).onclick = (e) => {
      const b = e.target.closest('[data-cat]'); if (!b) return;
      categoryId = b.dataset.cat;
      $$('.chip', sheet).forEach((c) => c.classList.toggle('on', c === b));
    };
    const rep = $('#fRepeat', sheet);
    if (rep) rep.onchange = () => { $('#repeatBox', sheet).hidden = !rep.checked; };
    const recLink = $('[data-open-rec]', sheet);
    if (recLink) recLink.onclick = (e) => { e.preventDefault(); openEntryForm('rec', linkedRec); };
    setType(type);
    if (!editing) setTimeout(() => $('#fAmount', sheet).focus(), 250);

    $('#fSave', sheet).onclick = () => {
      const amount = parseAmount($('#fAmount', sheet).value);
      if (!(amount > 0)) { toast('Indique un montant valide.'); $('#fAmount', sheet).focus(); return; }
      const date = $('#fDate', sheet).value;
      if (!date) { toast('Indique une date.'); return; }
      const accountId = $('#fAccount', sheet).value;
      const toAccountId = type === 'transfer' ? $('#fTo', sheet).value : null;
      if (type === 'transfer' && (!toAccountId || toAccountId === accountId)) { toast('Choisis deux comptes différents.'); return; }
      const note = $('#fNote', sheet).value.trim();
      const base = { type, amount, categoryId: type === 'transfer' ? null : categoryId, accountId, toAccountId, note };

      if (isRec) {
        const endDate = $('#fEnd', sheet).value || '';
        const frequency = $('#fFreq', sheet).value;
        if (endDate && endDate < date) { toast('La date de fin est avant la première échéance.'); return; }
        if (editing) {
          const r = state.recurring.find((x) => x.id === item.id);
          Object.assign(r, base, { frequency, endDate, nextDate: date, active: $('#fActive', sheet).checked });
          if (date !== item.nextDate || frequency !== item.frequency) r.anchorDay = parseISO(date).getDate();
        } else {
          state.recurring.push({ id: uid(), ...base, frequency, startDate: date, nextDate: date, endDate, anchorDay: parseISO(date).getDate(), active: true });
        }
      } else if (editing) {
        Object.assign(state.transactions.find((x) => x.id === item.id), base, { date });
      } else if (rep && rep.checked) {
        const frequency = $('#fFreq', sheet).value;
        const endDate = $('#fEnd', sheet).value || '';
        state.recurring.push({ id: uid(), ...base, frequency, startDate: date, nextDate: date, endDate, anchorDay: parseISO(date).getDate(), active: true });
      } else {
        state.transactions.push({ id: uid(), ...base, date, recurringId: null, createdAt: Date.now() });
      }
      const n = applyRecurring();
      sortTx(); save(); closeSheet();
      if (!isRec && !editing && !(rep && rep.checked)) ui.month = monthKey(date);
      render();
      toast(editing ? 'Modifications enregistrées' : n ? `Ajouté (${n} opération${n > 1 ? 's' : ''} générée${n > 1 ? 's' : ''})` : 'Ajouté');
    };

    const del = $('#fDelete', sheet);
    if (del) del.onclick = () => {
      if (isRec) {
        if (!confirm('Supprimer cette opération automatique ? Les opérations déjà créées sont conservées.')) return;
        state.recurring = state.recurring.filter((r) => r.id !== item.id);
        state.transactions.forEach((t) => { if (t.recurringId === item.id) t.recurringId = null; });
      } else {
        if (!confirm('Supprimer cette opération ?')) return;
        state.transactions = state.transactions.filter((t) => t.id !== item.id);
      }
      save(); closeSheet(); render(); toast('Supprimé');
    };
  });
}

function openAccountForm(acc) {
  openSheet(`
    <h3>${acc ? 'Modifier le compte' : 'Nouveau compte'}<button type="button" data-close>Fermer</button></h3>
    <div class="field"><label for="aName">Nom</label><input id="aName" type="text" maxlength="40" placeholder="Ex. Livret A, Compte joint…" value="${esc(acc?.name || '')}"></div>
    <div class="field"><label for="aInit">Solde initial (€)</label><input id="aInit" type="text" inputmode="decimal" placeholder="0,00" value="${acc ? centsToInput(acc.initial) : ''}"></div>
    <p class="small muted">Le solde initial est le montant présent sur le compte avant ta première opération dans l'application.</p>
    <button type="button" class="btn primary" id="aSave">${acc ? 'Enregistrer' : 'Créer le compte'}</button>
    ${acc ? '<button type="button" class="btn danger" id="aDel">Supprimer le compte</button>' : ''}
  `, (sheet) => {
    $('#aSave', sheet).onclick = () => {
      const name = $('#aName', sheet).value.trim();
      if (!name) { toast('Donne un nom au compte.'); return; }
      const rawInit = $('#aInit', sheet).value.trim();
      const initial = rawInit ? parseAmount(rawInit) : 0;
      if (Number.isNaN(initial)) { toast('Solde initial invalide.'); return; }
      if (acc) Object.assign(acc, { name, initial });
      else state.accounts.push({ id: uid(), name, initial });
      save(); closeSheet(); render(); toast('Compte enregistré');
    };
    const del = $('#aDel', sheet);
    if (del) del.onclick = () => {
      if (state.accounts.length === 1) { toast('Il faut garder au moins un compte.'); return; }
      const used = state.transactions.filter((t) => t.accountId === acc.id || t.toAccountId === acc.id).length;
      if (!confirm(used ? `Ce compte a ${used} opération(s). Elles seront supprimées aussi. Continuer ?` : 'Supprimer ce compte ?')) return;
      state.transactions = state.transactions.filter((t) => t.accountId !== acc.id && t.toAccountId !== acc.id);
      state.recurring = state.recurring.filter((r) => r.accountId !== acc.id && r.toAccountId !== acc.id);
      state.accounts = state.accounts.filter((a) => a.id !== acc.id);
      if (ui.filterAccount === acc.id) ui.filterAccount = '';
      save(); closeSheet(); render(); toast('Compte supprimé');
    };
  });
}

function openCategoryForm(cat, type) {
  const c = cat ? { ...cat } : { name: '', icon: '🏷️', color: COLORS[state.categories.length % COLORS.length], type };
  openSheet(`
    <h3>${cat ? 'Modifier la catégorie' : 'Nouvelle catégorie'}<button type="button" data-close>Fermer</button></h3>
    <div class="field"><label for="cName">Nom</label><input id="cName" type="text" maxlength="30" value="${esc(c.name)}" placeholder="Ex. Sport"></div>
    <div class="field"><span class="lbl">Type</span>
      <div class="seg" id="cType" style="margin:0">
        <button type="button" data-type="expense" class="${c.type === 'expense' ? 'on' : ''}">Dépense</button>
        <button type="button" data-type="income" class="${c.type === 'income' ? 'on' : ''}">Revenu</button>
      </div></div>
    <div class="field"><span class="lbl">Icône</span><div class="emoji-grid" id="cIcons">
      ${EMOJIS.map((e) => `<button type="button" class="${e === c.icon ? 'on' : ''}" data-icon="${e}">${e}</button>`).join('')}</div></div>
    <div class="field"><span class="lbl">Couleur</span><div class="colors" id="cColors">
      ${COLORS.map((col) => `<button type="button" class="${col === c.color ? 'on' : ''}" data-color="${col}" style="background:${col}" aria-label="${col}"></button>`).join('')}</div></div>
    <button type="button" class="btn primary" id="cSave">${cat ? 'Enregistrer' : 'Créer la catégorie'}</button>
    ${cat ? '<button type="button" class="btn danger" id="cDel">Supprimer la catégorie</button>' : ''}
  `, (sheet) => {
    const pick = (containerSel, attr, key) => {
      $(containerSel, sheet).onclick = (e) => {
        const b = e.target.closest(`[data-${attr}]`); if (!b) return;
        c[key] = b.dataset[attr];
        $$(`${containerSel} button`, sheet).forEach((x) => x.classList.toggle('on', x === b));
      };
    };
    pick('#cIcons', 'icon', 'icon');
    pick('#cColors', 'color', 'color');
    pick('#cType', 'type', 'type');
    $('#cSave', sheet).onclick = () => {
      const name = $('#cName', sheet).value.trim();
      if (!name) { toast('Donne un nom à la catégorie.'); return; }
      if (cat) {
        Object.assign(cat, { name, icon: c.icon, color: c.color, type: c.type });
      } else {
        state.categories.push({ id: uid(), name, icon: c.icon, color: c.color, type: c.type });
      }
      save(); closeSheet(); render(); toast('Catégorie enregistrée');
    };
    const del = $('#cDel', sheet);
    if (del) del.onclick = () => {
      const used = state.transactions.filter((t) => t.categoryId === cat.id).length;
      if (!confirm(used ? `${used} opération(s) utilisent cette catégorie : elles passeront en « Sans catégorie ». Supprimer ?` : 'Supprimer cette catégorie ?')) return;
      state.categories = state.categories.filter((x) => x.id !== cat.id);
      state.transactions.forEach((t) => { if (t.categoryId === cat.id) t.categoryId = null; });
      state.recurring.forEach((r) => { if (r.categoryId === cat.id) r.categoryId = null; });
      if (ui.filterCat === cat.id) ui.filterCat = '';
      save(); closeSheet(); render(); toast('Catégorie supprimée');
    };
  });
}

/* ======================= Export / import ======================= */
const TYPE_FR = { expense: 'Dépense', income: 'Revenu', transfer: 'Virement' };
const CSV_HEAD = ['Date', 'Type', 'Montant', 'Catégorie', 'Compte', 'Compte destination', 'Note', 'Automatique'];

function csvCell(v) {
  const s = String(v ?? '');
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function buildCSV() {
  const lines = [CSV_HEAD.join(';')];
  const sorted = [...state.transactions].sort((a, b) => a.date.localeCompare(b.date));
  for (const t of sorted) {
    lines.push([
      t.date, TYPE_FR[t.type], (t.amount / 100).toFixed(2).replace('.', ','),
      t.type === 'transfer' ? '' : (catById(t.categoryId)?.name || ''),
      accById(t.accountId)?.name || '', t.type === 'transfer' ? (accById(t.toAccountId)?.name || '') : '',
      t.note || '', t.recurringId ? 'oui' : '',
    ].map(csvCell).join(';'));
  }
  return '﻿' + lines.join('\r\n');
}

function parseCSV(text) {
  text = text.replace(/^﻿/, '');
  const firstLine = text.split(/\r?\n/)[0] || '';
  const sep = (firstLine.match(/;/g) || []).length >= (firstLine.match(/,/g) || []).length ? ';' : ',';
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

/** Convertit "2026-12-06" ou "06/12/2026" en ISO. */
function normDate(s) {
  s = s.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);
  if (m) { const y = m[3].length === 2 ? '20' + m[3] : m[3]; return `${y}-${pad(m[2])}-${pad(m[1])}`; }
  return null;
}

function importCSV(text, replace) {
  const rows = parseCSV(text);
  if (!rows.length) throw new Error('Fichier vide');
  const head = rows[0].map((h) => h.trim().toLowerCase());
  const col = (name) => head.indexOf(name.toLowerCase());
  const idx = { date: col('Date'), type: col('Type'), amount: col('Montant'), cat: col('Catégorie'), acc: col('Compte'), to: col('Compte destination'), note: col('Note') };
  if (idx.date < 0 || idx.amount < 0) throw new Error('Colonnes « Date » et « Montant » introuvables');

  if (replace) {
    const fresh = defaultState();
    state.transactions = []; state.recurring = []; state.accounts = []; state.categories = fresh.categories;
  }
  const findAcc = (name) => {
    name = (name || '').trim() || 'Compte courant';
    let a = state.accounts.find((x) => x.name.toLowerCase() === name.toLowerCase());
    if (!a) { a = { id: uid(), name, initial: 0 }; state.accounts.push(a); }
    return a.id;
  };
  const findCat = (name, type) => {
    name = (name || '').trim();
    if (!name) return null;
    let c = state.categories.find((x) => x.type === type && x.name.toLowerCase() === name.toLowerCase());
    if (!c) { c = { id: uid(), name, icon: '🏷️', color: COLORS[state.categories.length % COLORS.length], type }; state.categories.push(c); }
    return c.id;
  };
  let added = 0, skipped = 0;
  for (const r of rows.slice(1)) {
    const date = normDate(r[idx.date] || '');
    let amount = parseAmount(r[idx.amount] || '');
    if (!date || Number.isNaN(amount) || amount === 0) { skipped++; continue; }
    const rawType = (idx.type >= 0 ? r[idx.type] : '').trim().toLowerCase();
    let type = rawType.startsWith('rev') || rawType === 'income' ? 'income'
      : rawType.startsWith('vir') || rawType === 'transfer' ? 'transfer'
      : rawType ? 'expense' : (amount < 0 ? 'expense' : 'income');
    amount = Math.abs(amount);
    const accountId = findAcc(idx.acc >= 0 ? r[idx.acc] : '');
    const toAccountId = type === 'transfer' ? findAcc(idx.to >= 0 ? r[idx.to] : '') : null;
    if (type === 'transfer' && toAccountId === accountId) type = 'expense';
    state.transactions.push({
      id: uid(), type, amount, date, accountId, toAccountId: type === 'transfer' ? toAccountId : null,
      categoryId: type === 'transfer' ? null : findCat(idx.cat >= 0 ? r[idx.cat] : '', type),
      note: idx.note >= 0 ? (r[idx.note] || '').trim() : '', recurringId: null, createdAt: Date.now(),
    });
    added++;
  }
  if (!state.accounts.length) state.accounts.push({ id: uid(), name: 'Compte courant', initial: 0 });
  sortTx();
  return { added, skipped };
}

async function shareOrDownload(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  try {
    const file = new File([blob], filename, { type: mime });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: filename });
      return true;
    }
  } catch (e) {
    if (e.name === 'AbortError') return false;
    console.warn(e);
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  return true;
}

async function exportCSV() {
  if (!state.transactions.length) { toast('Aucune opération à exporter.'); return; }
  const ok = await shareOrDownload(`monargent-operations-${today()}.csv`, buildCSV(), 'text/csv;charset=utf-8');
  if (ok) { state.meta.lastExport = new Date().toISOString(); save(); render(); }
}
async function exportJSON() {
  const ok = await shareOrDownload(`monargent-sauvegarde-${today()}.json`, JSON.stringify(state, null, 2), 'application/json');
  if (ok) { state.meta.lastExport = new Date().toISOString(); save(); render(); toast('Sauvegarde créée'); }
}

function handleImportFile(file) {
  const reader = new FileReader();
  reader.onload = () => {
    const text = String(reader.result || '');
    const isJSON = /\.json$/i.test(file.name) || text.trim().startsWith('{');
    if (isJSON) {
      let data;
      try { data = JSON.parse(text); } catch { toast('Fichier JSON illisible.'); return; }
      if (!data || !Array.isArray(data.transactions)) { toast("Ce fichier n'est pas une sauvegarde MonArgent."); return; }
      if (!confirm(`Restaurer cette sauvegarde (${data.transactions.length} opérations) ? Les données actuelles seront remplacées.`)) return;
      state = normalize(data);
      applyRecurring(); sortTx(); save(); render(); toast('Sauvegarde restaurée');
      return;
    }
    openSheet(`
      <h3>Importer un CSV<button type="button" data-close>Annuler</button></h3>
      <p class="small muted">Fichier : <b>${esc(file.name)}</b>. Les comptes et catégories absents seront créés automatiquement.</p>
      <button type="button" class="btn primary" id="impAdd">Ajouter aux données existantes</button>
      <button type="button" class="btn danger" id="impReplace">Remplacer toutes les données</button>
    `, (sheet) => {
      const run = (replace) => {
        if (replace && !confirm('Toutes les opérations, comptes et opérations automatiques actuels seront remplacés. Continuer ?')) return;
        try {
          const { added, skipped } = importCSV(text, replace);
          save(); closeSheet(); render();
          toast(`${added} opération(s) importée(s)${skipped ? `, ${skipped} ligne(s) ignorée(s)` : ''}`);
        } catch (e) { toast('Import impossible : ' + e.message); }
      };
      $('#impAdd', sheet).onclick = () => run(false);
      $('#impReplace', sheet).onclick = () => run(true);
    });
  };
  reader.readAsText(file, 'utf-8');
}

/* ======================= Événements ======================= */
function bindEvents() {
  $('#tabbar').onclick = (e) => {
    const b = e.target.closest('[data-tab]'); if (!b) return;
    ui.tab = b.dataset.tab; render(); window.scrollTo(0, 0);
  };
  $('#monthNav').onclick = (e) => {
    const b = e.target.closest('[data-month]'); if (!b) return;
    ui.month = shiftMonth(ui.month, Number(b.dataset.month)); render();
  };
  $('#monthLabel').onclick = () => { ui.month = monthKey(today()); render(); };
  $('#fab').onclick = () => (ui.tab === 'recurring' ? openEntryForm('rec') : openEntryForm('tx'));
  $('#backdrop').onclick = closeSheet;
  $('#sheet').addEventListener('click', (e) => { if (e.target.closest('[data-close]')) closeSheet(); });

  $('#fileInput').onchange = (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (f) handleImportFile(f);
  };

  $('#view').addEventListener('click', (e) => {
    const el = e.target.closest('[data-edit-tx],[data-edit-rec],[data-edit-acc],[data-edit-cat],[data-action],[data-tab-go],[data-filter-account],[data-cat-ops]');
    if (!el) return;
    const ds = el.dataset;
    if (ds.editTx) openEntryForm('tx', state.transactions.find((t) => t.id === ds.editTx));
    else if (ds.editRec) openEntryForm('rec', state.recurring.find((r) => r.id === ds.editRec));
    else if (ds.editAcc) openAccountForm(accById(ds.editAcc));
    else if (ds.editCat) openCategoryForm(catById(ds.editCat));
    else if (ds.tabGo) { ui.tab = ds.tabGo; render(); window.scrollTo(0, 0); }
    else if (ds.filterAccount) { ui.filterAccount = ds.filterAccount; ui.filterCat = ''; ui.tab = 'ops'; render(); window.scrollTo(0, 0); }
    else if (ds.catOps) { ui.filterCat = ds.catOps === '__none' ? '__expense' : ds.catOps; ui.filterAccount = ''; ui.tab = 'ops'; render(); window.scrollTo(0, 0); }
    else if (ds.action) {
      switch (ds.action) {
        case 'new-rec': openEntryForm('rec'); break;
        case 'new-acc': openAccountForm(null); break;
        case 'new-cat': openCategoryForm(null, ds.type); break;
        case 'export-csv': exportCSV(); break;
        case 'backup': exportJSON(); break;
        case 'import': $('#fileInput').click(); break;
        case 'reset':
          if (confirm('Effacer définitivement toutes les données ?') && confirm('Vraiment ? Pense à exporter une sauvegarde avant.')) {
            state = defaultState(); save(); render(); toast('Données effacées');
          }
          break;
      }
    }
  });

  // Au retour dans l'app (ex. le lendemain), on ajoute les échéances du jour.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state) {
      const n = applyRecurring();
      if (n) { render(); toast(`${n} opération(s) automatique(s) ajoutée(s)`); }
    }
  });
}

/* ======================= Démarrage ======================= */
async function init() {
  state = await loadState();
  sortTx();
  save();
  bindEvents();
  const n = applyRecurring();
  render();
  if (n) toast(`${n} opération(s) automatique(s) ajoutée(s)`);

  // Demande un stockage persistant (évite l'effacement automatique par le navigateur).
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch((e) => console.warn('SW', e));
  }
}

init();
