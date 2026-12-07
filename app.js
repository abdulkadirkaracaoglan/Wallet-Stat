'use strict';
/*
 * Wallet Stat – tamamen yerel gelir / gider / borç / alacak takibi
 * Veriler sadece bu cihazın tarayıcı deposunda (localStorage) tutulur.
 * Kodda hiçbir ağ isteği yoktur; index.html'deki CSP (connect-src 'none') ağ isteklerini zaten engeller.
 */

const APP_VERSION = '1.9.1';
const DATA_KEY = 'walletstat.data.v1';
const SET_KEY = 'walletstat.settings.v1';

/* =================== Yardımcılar =================== */
const $ = (s, r = document) => r.querySelector(s);
const money = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY' });
const compact = new Intl.NumberFormat('tr-TR', { notation: 'compact', maximumFractionDigits: 1 });
const tl = n => money.format(n || 0);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => ymd(new Date());
const toDate = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d || 1); };
const monthOf = s => s.slice(0, 7);
const addMonths = (key, n) => ymd(new Date(+key.slice(0, 4), +key.slice(5, 7) - 1 + n, 1)).slice(0, 7);
const daysInMonth = key => new Date(+key.slice(0, 4), +key.slice(5, 7), 0).getDate();
const monthTitle = key => toDate(key + '-01').toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' });
const monthShort = key => toDate(key + '-01').toLocaleDateString('tr-TR', { month: 'short' });
const shortDate = s => toDate(s).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', year: 'numeric' });
const dayMonth = s => toDate(s).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' });
const daysUntil = s => Math.round((toDate(s) - toDate(today())) / 86400000);
const sum = (arr, f) => arr.reduce((a, x) => a + f(x), 0);
const round2 = n => Math.round(n * 100) / 100;
const amountText = n => (n == null ? '' : String(n).replace('.', ','));

/** "1.234,56" / "1234.56" / "1234,5" -> sayı */
function parseAmount(v) {
  let s = String(v || '').replace(/[\s₺]/g, '').replace(/tl$/i, '');
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, ''); // "12.500" = on iki bin beş yüz
  const n = Number(s);
  return Number.isFinite(n) ? round2(n) : NaN;
}

/* =================== Veri =================== */
function emptyDb() { return { incomes: [], records: [], recurring: [], draws: [] }; }
function loadDb() {
  try {
    const d = JSON.parse(localStorage.getItem(DATA_KEY));
    if (d && Array.isArray(d.incomes) && Array.isArray(d.records)) {
      if (!Array.isArray(d.recurring)) d.recurring = []; // 1.0 sürümünden geçiş
      if (!Array.isArray(d.draws)) d.draws = [];         // 1.6: kendime aldıklarım
      return d;
    }
  } catch (e) { /* boş başla */ }
  return emptyDb();
}
function loadSettings() {
  try { return JSON.parse(localStorage.getItem(SET_KEY)) || {}; } catch (e) { return {}; }
}
let db = loadDb();
let settings = loadSettings();

function persist() {
  try { localStorage.setItem(DATA_KEY, JSON.stringify(db)); }
  catch (e) { alert('Kaydedilemedi: ' + e.message); }
  render();
}
function saveSettings() {
  try { localStorage.setItem(SET_KEY, JSON.stringify(settings)); } catch (e) { /* yoksay */ }
}

/* ---------- Borç / alacak ---------- */
const paid = r => sum(r.payments, p => p.amount);
const remaining = r => Math.max(round2(r.amount - paid(r)), 0);
const settled = r => remaining(r) < 0.005;
const overdue = r => !!r.due && !settled(r) && r.due < today();
const kindTitle = k => (k === 'borc' ? 'Borcum' : 'Alacağım');
const kindCls = k => (k === 'borc' ? 'neg' : 'pos');
const findRecord = id => db.records.find(r => r.id === id);
const SCOPES = { kisisel: 'Kişisel', is: 'İş' };
const scopeOf = r => (r.scope === 'is' ? 'is' : 'kisisel');
/* Kişisel ve İş hesapları tamamen ayrı: her ekran sadece seçili hesabın verisini gösterir */
const inScope = x => scopeOf(x) === ui.scope;
const myIncomes = () => db.incomes.filter(inScope);
const myRecords = () => db.records.filter(inScope);
const myRec = () => db.recurring.filter(inScope);
const scopePicker = sel => `<p class="hint">Hesap</p><div class="seg scope-seg">
    ${Object.entries(SCOPES).map(([k, v]) => `<label><input type="radio" name="scope" value="${k}" ${sel === k ? 'checked' : ''}><span>${k === 'is' ? '💼' : '👤'} ${v}</span></label>`).join('')}
  </div>`;
const pickScope = (f, fallback) => (f.scope === 'is' || f.scope === 'kisisel' ? f.scope : fallback);
/* Kasa = alacaklardan tahsil edilen paralar (seçili hesapta) */
function collections() {
  return myRecords()
    .filter(r => r.kind === 'alacak')
    .flatMap(r => r.payments.map(p => ({ ...p, rec: r })))
    .sort((a, b) => b.date.localeCompare(a.date));
}
/** Hesap kontrolü: kasa = tahsil edilen − aktarılan (borç ödemeleri) − kendime aldığım */
const myDraws = () => db.draws.filter(inScope);
function kasaCalc() {
  const recs = myRecords();
  const alacak = recs.filter(r => r.kind === 'alacak');
  const borc = recs.filter(r => r.kind === 'borc');
  const inflow = collections();
  const outflow = borc.flatMap(r => r.payments.map(p => ({ ...p, rec: r })));
  const draws = myDraws();
  const A = sum(alacak, r => r.amount), B = sum(borc, r => r.amount);
  const T = sum(inflow, p => p.amount), P = sum(outflow, p => p.amount), D = sum(draws, x => x.amount);
  const bi = byMethod(inflow), bo = byMethod(outflow), bd = byMethod(draws);
  const m = k => round2(bi[k] - bo[k] - bd[k]);
  return {
    A, B, T, P, D,
    kalanAlacak: sum(alacak, remaining), kalanBorc: sum(borc, remaining),
    kar: round2(A - B), kasa: round2(T - P - D),
    cash: { nakit: m('nakit'), iban: m('iban'), none: m('none') },
    inflow, outflow, draws
  };
}
function byMethod(list) {
  const out = { nakit: 0, iban: 0, none: 0 };
  for (const p of list) out[METHODS[p.method] ? p.method : 'none'] += p.amount;
  return out;
}
const people = (scope) => [...new Set(db.records.filter(r => !scope || scopeOf(r) === scope).map(r => r.person))]
  .sort((a, b) => a.localeCompare(b, 'tr'));

/* Ödeme yolu */
const METHODS = { nakit: '💵 Nakit', iban: '🏦 IBAN' };
const methodChip = m => (METHODS[m] ? `<span class="chip">${METHODS[m]}</span>` : '');
const methodPicker = (sel) => `<div class="seg">
    ${Object.entries(METHODS).map(([k, v]) => `<label><input type="radio" name="method" value="${k}" ${sel === k ? 'checked' : ''}><span>${v}</span></label>`).join('')}
  </div>`;
const pickMethod = f => (METHODS[f.method] ? f.method : null);

/* ---------- Düzenli: giderler, kredi kartları, hesaba yatacak paralar ----------
 * item = { id, type: 'gider'|'kart'|'gelir', name, cat (gider için), amount|null (tahmini), day (1-31),
 *          statementDay|null (kart: hesap kesim), startMonth 'YYYY-MM', endMonth|null, note,
 *          done: { 'YYYY-MM': { amount, date, incomeId? } } }
 */
const REC_TYPES = {
  gider: { title: 'Gider', plural: 'Faturalar & giderler', doneWord: 'Ödendi', markTitle: 'Ödendi olarak işaretle', dayLabel: 'Ödeme günü', cls: 'neg' },
  kart:  { title: 'Kredi kartı', plural: 'Kredi kartları', doneWord: 'Ödendi', markTitle: 'Kart borcu ödendi', dayLabel: 'Son ödeme günü', cls: 'neg' },
  gelir: { title: 'Hesaba yatacak', plural: 'Hesaba yatacak paralar', doneWord: 'Yattı', markTitle: 'Hesaba yattı', dayLabel: 'Hesaba yatış günü', cls: 'pos' }
};
const CATS = {
  kira: '🏠 Kira', fatura: '💡 Fatura', abonelik: '📺 Abonelik', kredi: '🏦 Kredi / Taksit',
  aidat: '🏢 Aidat', egitim: '🎓 Eğitim', ulasim: '🚌 Ulaşım', saglik: '💊 Sağlık', diger: '📌 Diğer'
};
const catIcon = c => (CATS[c] || CATS.diger).split(' ')[0];
const catName = c => (CATS[c] || CATS.diger).split(' ').slice(1).join(' ');
const recIcon = it => (it.type === 'kart' ? '💳' : it.type === 'gelir' ? '💰' : catIcon(it.cat));
const findRec = id => db.recurring.find(x => x.id === id);
const occDate = (it, mk) => `${mk}-${pad(Math.min(it.day, daysInMonth(mk)))}`;
const activeIn = (it, mk) => (!it.startMonth || mk >= it.startMonth) && (!it.endMonth || mk <= it.endMonth);
const recAmount = (it, mk) => (it.done[mk] ? it.done[mk].amount : it.amount || 0);
const isOut = it => it.type !== 'gelir';

/** Ayın düzenli gider/yatacak özetleri */
function monthRec(mk) {
  const items = myRec().filter(it => activeIn(it, mk));
  const out = items.filter(isOut);
  const inc = items.filter(it => it.type === 'gelir');
  return {
    items,
    outPlanned: sum(out, it => recAmount(it, mk)),
    outPaid: sum(out.filter(it => it.done[mk]), it => it.done[mk].amount),
    outLeft: sum(out.filter(it => !it.done[mk]), it => it.amount || 0),
    inExpected: sum(inc, it => recAmount(it, mk)),
    inReceived: sum(inc.filter(it => it.done[mk]), it => it.done[mk].amount),
    inLeft: sum(inc.filter(it => !it.done[mk]), it => it.amount || 0),
    noAmount: items.filter(it => !it.done[mk] && !it.amount).length
  };
}
/** Geçmiş aylar için: fiilen ödenen düzenli giderler */
const monthOutPaid = mk => sum(myRec().filter(isOut), it => (it.done[mk] ? it.done[mk].amount : 0));

function recStatus(it, mk) {
  if (it.done[mk]) return { cls: 'ok', text: '✓ ' + REC_TYPES[it.type].doneWord };
  const n = daysUntil(occDate(it, mk));
  if (n < 0) return { cls: 'late', text: `${-n} gün gecikti` };
  if (n === 0) return { cls: 'soon', text: 'Bugün' };
  if (n === 1) return { cls: 'soon', text: 'Yarın' };
  return { cls: n <= 5 ? 'soon' : '', text: `${n} gün kaldı` };
}

/** Önümüzdeki günlerde olacaklar: düzenliler (bu ay + gelecek ay) ve vadesi yaklaşan borç/alacaklar */
function upcomingItems(windowDays = 10) {
  const mk = monthOf(today());
  const out = [];
  for (const it of myRec()) {
    for (const m of [mk, addMonths(mk, 1)]) {
      if (!activeIn(it, m) || it.done[m]) continue;
      const date = occDate(it, m);
      if (daysUntil(date) > windowDays) continue;
      out.push({ date, rec: it, mk: m });
    }
  }
  for (const r of myRecords()) {
    if (r.due && !settled(r) && daysUntil(r.due) <= windowDays) out.push({ date: r.due, debt: r });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/* =================== Arayüz durumu =================== */
const ui = { tab: 'ozet', stack: [], debtTab: 'borc', showSettled: false, persisted: null, recMonth: monthOf(today()),
             scope: settings.lastScope === 'is' ? 'is' : 'kisisel' };
const isStandalone = () => window.navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;

function render() {
  let v = null;
  while (ui.stack.length && !v) {
    const top = ui.stack[ui.stack.length - 1];
    v = top.type === 'debt' ? viewDebt(top.id) : top.type === 'rec' ? viewRec(top.id)
      : top.type === 'kasa' ? viewKasa() : viewPerson(top.name, top.scope);
    if (!v) ui.stack.pop();
  }
  if (!v) v = VIEWS[ui.tab]();
  $('#title').textContent = v.title;
  $('#actions').innerHTML = v.actions || '';
  $('#back').hidden = ui.stack.length === 0;
  const sw = $('#scopeSwitch');
  sw.hidden = ui.stack.length > 0 || ui.tab === 'ayar';
  sw.innerHTML = Object.entries(SCOPES).map(([k, v]) =>
    `<button data-action="setScope" data-v="${k}" class="${ui.scope === k ? 'on' : ''}">${k === 'is' ? '💼' : '👤'} ${v}</button>`).join('');
  document.body.classList.toggle('biz', ui.scope === 'is');
  $('#main').innerHTML = v.html;
  document.querySelectorAll('.tabbar button').forEach(b => b.classList.toggle('active', b.dataset.tab === ui.tab));
}

const group = (head, body, foot = '') =>
  `<section class="group">${head ? `<div class="group-head">${head}</div>` : ''}<div class="card">${body}</div>${foot ? `<div class="group-foot">${foot}</div>` : ''}</section>`;
const kv = (k, v) => `<div class="kv"><span>${k}</span><span>${v}</span></div>`;
const empty = (icon, title, text) => `<div class="empty"><div class="e-icon">${icon}</div><b>${title}</b>${text}</div>`;
const chip = st => `<span class="chip ${st.cls}">${st.text}</span>`;

/* ---------- Özet ---------- */
function viewOzet() {
  const mk = monthOf(today());
  const incomes = myIncomes();
  const income = sum(incomes.filter(i => monthOf(i.date) === mk), i => i.amount);
  const tot = kind => sum(myRecords().filter(r => r.kind === kind), remaining);
  const debt = tot('borc'), rec = tot('alacak');
  const k = kasaCalc();
  const biz = ui.scope === 'is';
  const netDurum = round2(k.kalanBorc - (k.kasa + k.kalanAlacak));
  const net = rec - debt;
  const m = monthRec(mk);
  const leftOver = income - m.outPlanned;

  const months = Array.from({ length: 6 }, (_, i) => addMonths(mk, i - 5));
  const inc = months.map(x => sum(incomes.filter(i => monthOf(i.date) === x), i => i.amount));
  const exp = months.map(x => (x === mk ? m.outPlanned : monthOutPaid(x)));
  const max = Math.max(...inc, ...exp, 1);
  const h = v => Math.max((v / max) * 110, 3);
  const chart = `<div class="chart">${months.map((x, i) => `
      <div class="bar-col">
        <div class="bar-val ${inc[i] - exp[i] < 0 ? 'neg' : ''}">${inc[i] || exp[i] ? compact.format(inc[i] - exp[i]) : ''}</div>
        <div class="bars">
          <div class="bar ${inc[i] ? '' : 'zero'}" style="height:${h(inc[i])}px"></div>
          <div class="bar exp ${exp[i] ? '' : 'zero'}" style="height:${h(exp[i])}px"></div>
        </div>
        <div class="bar-lbl">${esc(monthShort(x))}</div>
      </div>`).join('')}</div>
    <div class="legend"><span><i class="pos-bg"></i>Gelir</span><span><i class="neg-bg"></i>Düzenli gider</span><span class="muted">Üstteki sayı: kalan</span></div>`;

  const up = upcomingItems(10);
  const banner = !isStandalone()
    ? `<div class="banner"><b>Ana ekrana ekle:</b> Safari'de Paylaş <span aria-hidden="true">⎙</span> → <b>Ana Ekrana Ekle</b>. Sonra uygulamayı hep ana ekrandaki ikondan aç. Safari'de girdiğin veriler ana ekran uygulamasında görünmez, ikisi ayrı tutulur.</div>`
    : '';

  return {
    title: ui.scope === 'is' ? 'İş Özeti' : 'Özet',
    html: `${banner}
      <section class="group"><div class="card hero has-pop">
        ${biz ? `<button class="profit-toggle ${ui.showProfit ? 'open' : ''}" data-action="toggleProfit" aria-label="Kârımı göster">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16L12 18z"/></svg></button>
          ${ui.showProfit ? `<div class="profit-pop">Kârım = <b class="${k.kar >= 0 ? 'pos' : 'neg'}">${tl(Math.abs(k.kar))}</b></div>` : ''}` : ''}
        <small>${biz ? 'İş · ' : ''}Net durum</small>
        <div class="big ${netDurum > 0.004 ? 'neg' : 'pos'}">${tl(Math.abs(netDurum))}</div>
        <div class="hero-note">${netDurum > 0.004
          ? `Kasandaki para ve kalan alacakların borcunu kapatmaya <b class="neg">${tl(netDurum)}</b> eksik kalıyor.`
          : netDurum < -0.004
            ? `Borcunu kapattıktan sonra sana <b class="pos">${tl(-netDurum)}</b> kalıyor.`
            : 'Kasan ve alacakların borcunu tam karşılıyor.'}</div>
      </div>
      <div class="stats three">
        <button class="stat" data-action="openKasa"><small>Toplam borcum</small><div class="neg">${tl(k.B)}</div><span class="stat-hint">Kalan ${tl(debt)}</span></button>
        <button class="stat kasa" data-action="openKasa"><small>Kasa <span class="chev-s">›</span></small><div class="kasa-amt">${tl(k.kasa)}</div><span class="stat-hint">Kontrol için dokun</span></button>
        <button class="stat" data-action="openKasa"><small>Toplam alacağım</small><div class="pos">${tl(k.A)}</div><span class="stat-hint">Kalan ${tl(rec)}</span></button>
      </div></section>
      ${up.length ? group('<span>Önümüzdeki 10 gün</span>', up.map(upRow).join('')) : ''}
      ${group('<span>Son 6 ay</span>', chart)}`
  };
}

function upRow(u) {
  if (u.debt) {
    const r = u.debt;
    return `<button class="row" data-action="openDebt" data-id="${esc(r.id)}">
        <span class="rec-icon">${r.kind === 'borc' ? '↗︎' : '↙︎'}</span>
        <div class="row-main">
          <div class="row-top"><span class="row-title">${esc(r.person)}</span><span class="amt ${kindCls(r.kind)}">${tl(remaining(r))}</span></div>
          <div class="row-sub"><span>${kindTitle(r.kind)} · ${dayMonth(r.due)}</span>${chip(overdue(r) ? { cls: 'late', text: 'Gecikti' } : statusByDate(r.due))}</div>
        </div>
      </button>`;
  }
  const it = u.rec;
  return `<button class="row" data-action="openRec" data-id="${esc(it.id)}" data-mk="${u.mk}">
      <span class="rec-icon">${recIcon(it)}</span>
      <div class="row-main">
        <div class="row-top"><span class="row-title">${esc(it.name)}</span><span class="amt ${REC_TYPES[it.type].cls}">${it.amount ? tl(it.amount) : '<span class="muted">tutar yok</span>'}</span></div>
        <div class="row-sub"><span>${REC_TYPES[it.type].title} · ${dayMonth(u.date)}</span>${chip(recStatus(it, u.mk))}</div>
      </div>
    </button>`;
}
function statusByDate(s) {
  const n = daysUntil(s);
  if (n === 0) return { cls: 'soon', text: 'Bugün' };
  if (n === 1) return { cls: 'soon', text: 'Yarın' };
  return { cls: n <= 5 ? 'soon' : '', text: `${n} gün kaldı` };
}

/* ---------- Gelir ---------- */
function viewGelir() {
  const groups = {};
  for (const i of myIncomes()) (groups[monthOf(i.date)] ||= []).push(i);
  const keys = Object.keys(groups).sort().reverse();
  const actions = `<button class="icon-btn" data-action="copyLastMonth" aria-label="Geçen ayı kopyala" title="Geçen ayın gelirlerini bu aya kopyala">⧉</button>
                   <button class="icon-btn" data-action="addIncome" aria-label="Gelir ekle">+</button>`;
  if (!keys.length) {
    return { title: 'Gelirler', actions, html: empty('💸', 'Henüz gelir yok', 'Sağ üstteki + ile ilk gelirini ekle. Düzenli gelen paraları (maaş, burs) "Düzenli" sekmesinden "yattı" diye işaretlediğinde buraya kendiliğinden eklenir.') };
  }
  const html = keys.map(k => {
    const items = groups[k].sort((a, b) => b.date.localeCompare(a.date));
    return group(
      `<span>${esc(monthTitle(k))}</span><b class="pos">${tl(sum(items, i => i.amount))}</b>`,
      items.map(i => `
        <button class="row" data-action="editIncome" data-id="${esc(i.id)}">
          <div class="row-main">
            <div class="row-top"><span class="row-title">${esc(i.source)}</span><span class="amt pos">${tl(i.amount)}</span></div>
            <div class="row-sub"><span>${shortDate(i.date)}</span></div>
            ${i.note ? `<div class="row-note">${esc(i.note)}</div>` : ''}
          </div>
        </button>`).join('')
    );
  }).join('');
  return { title: 'Gelirler', actions, html: html + `<p class="hint">⧉ ile geçen ayın gelirlerini tek dokunuşla bu aya kopyalayabilirsin.</p>` };
}

/* ---------- Düzenli ---------- */
function recRow(it, mk) {
  const t = REC_TYPES[it.type];
  const date = occDate(it, mk);
  const amt = it.done[mk] ? it.done[mk].amount : it.amount;
  let sub;
  if (it.type === 'kart') sub = `Son ödeme ${dayMonth(date)}${it.statementDay ? ` · Kesim ${dayMonth(`${mk}-${pad(Math.min(it.statementDay, daysInMonth(mk)))}`)}` : ''}`;
  else if (it.type === 'gelir') sub = `Yatış ${dayMonth(date)}`;
  else sub = `${catName(it.cat)} · ${dayMonth(date)}`;
  return `<button class="row" data-action="openRec" data-id="${esc(it.id)}">
      <span class="rec-icon">${recIcon(it)}</span>
      <div class="row-main">
        <div class="row-top"><span class="row-title">${esc(it.name)}</span><span class="amt ${t.cls}">${amt ? tl(amt) : '<span class="muted">tutar yok</span>'}</span></div>
        <div class="row-sub"><span>${sub}</span>${chip(recStatus(it, mk))}</div>
      </div><span class="chev">›</span>
    </button>`;
}

function viewDuzenli() {
  const mk = ui.recMonth;
  const m = monthRec(mk);
  const actions = `<button class="icon-btn" data-action="addRec" aria-label="Yeni düzenli kalem">+</button>`;
  const nav = `<div class="month-nav">
      <button data-action="recMonth" data-v="-1" aria-label="Önceki ay">‹</button>
      <b>${esc(monthTitle(mk))}</b>
      <button data-action="recMonth" data-v="1" aria-label="Sonraki ay">›</button>
    </div>`;

  if (!myRec().length) {
    return {
      title: 'Düzenli', actions,
      html: empty('🗓️', 'Henüz düzenli kalem yok',
        '+ ile kira, fatura, abonelik gibi giderlerini, kredi kartlarının son ödeme günlerini ve maaş gibi hesaba yatacak paraları ekle. Her ay "ödendi" ya da "yattı" diye işaretlersin.')
    };
  }

  const summary = `<div class="stats">
      <div class="stat"><small>Ödenecek (kalan)</small><div class="neg">${tl(m.outLeft)}</div></div>
      <div class="stat"><small>Ödenen</small><div>${tl(m.outPaid)}</div></div>
      <div class="stat"><small>Yatacak (kalan)</small><div class="pos">${tl(m.inLeft)}</div></div>
      <div class="stat"><small>Yatan</small><div>${tl(m.inReceived)}</div></div>
    </div>
    ${m.noAmount ? `<p class="hint">Tutarı girilmemiş ${m.noAmount} kalem toplamlara katılmadı.</p>` : ''}`;

  const sections = ['gelir', 'kart', 'gider'].map(type => {
    const list = m.items.filter(it => it.type === type).sort((a, b) => a.day - b.day);
    if (!list.length) return '';
    const total = sum(list, it => recAmount(it, mk));
    return group(`<span>${REC_TYPES[type].plural}</span><b class="${REC_TYPES[type].cls}">${tl(total)}</b>`,
      list.map(it => recRow(it, mk)).join(''));
  }).join('');

  const inactive = myRec().filter(it => !activeIn(it, mk));
  const inactiveHtml = inactive.length
    ? group('<span>Bu ay geçerli olmayanlar</span>', inactive.map(it => `
        <button class="row" data-action="openRec" data-id="${esc(it.id)}">
          <span class="rec-icon">${recIcon(it)}</span>
          <div class="row-main"><div class="row-top"><span class="row-title muted">${esc(it.name)}</span></div>
          <div class="row-sub"><span>${it.endMonth && mk > it.endMonth ? `${esc(monthTitle(it.endMonth))} sonunda bitti` : `${esc(monthTitle(it.startMonth))} itibarıyla başlıyor`}</span></div></div>
          <span class="chev">›</span>
        </button>`).join(''))
    : '';

  return { title: 'Düzenli', actions, html: nav + summary + (sections || '<p class="hint">Bu ay için düzenli kalem yok.</p>') + inactiveHtml };
}

function viewRec(id) {
  const it = findRec(id);
  if (!it) return null;
  const t = REC_TYPES[it.type];
  const mk = ui.recMonth;
  const months = Object.keys(it.done).sort().reverse();
  const curDone = it.done[mk];
  return {
    title: it.name,
    actions: `<button class="link" data-action="editRec" data-id="${esc(it.id)}">Düzenle</button>`,
    html:
      group('',
        kv('Tür', `${recIcon(it)} ${it.type === 'gider' ? esc(catName(it.cat)) : t.title}`) +
        kv(it.type === 'gelir' ? 'Beklenen tutar' : 'Tutar', it.amount ? tl(it.amount) : '<span class="muted">Her ay değişiyor</span>') +
        kv(t.dayLabel, `Ayın ${it.day}. günü`) +
        (it.type === 'kart' && it.statementDay ? kv('Hesap kesim günü', `Ayın ${it.statementDay}. günü`) : '') +
        kv('Başlangıç', esc(monthTitle(it.startMonth))) +
        (it.endMonth ? kv('Bitiş', esc(monthTitle(it.endMonth))) : '') +
        (it.note ? `<div class="note-block">${esc(it.note)}</div>` : '')) +
      (activeIn(it, mk)
        ? group(`<span>${esc(monthTitle(mk))}</span>${chip(recStatus(it, mk))}`,
            curDone
              ? kv(`${t.doneWord} · ${shortDate(curDone.date)}${curDone.method ? ` · ${METHODS[curDone.method]}` : ''}`, `<b>${tl(curDone.amount)}</b>`) +
                `<button class="btn danger" data-action="unmarkRec" data-id="${esc(it.id)}" data-mk="${mk}">İşareti geri al</button>`
              : kv(it.type === 'kart' ? 'Son ödeme' : it.type === 'gelir' ? 'Yatış tarihi' : 'Ödeme tarihi', shortDate(occDate(it, mk))) +
                `<button class="btn" data-action="markRec" data-id="${esc(it.id)}" data-mk="${mk}">✓ ${t.markTitle}</button>`)
        : '') +
      group('<span>Geçmiş</span>',
        months.length
          ? months.map(k => `<div class="row">
              <div class="row-main">
                <div class="row-top"><span>${esc(monthTitle(k))}</span><span class="amt">${tl(it.done[k].amount)}</span></div>
                <div class="row-sub"><span>${t.doneWord}: ${shortDate(it.done[k].date)}</span>${methodChip(it.done[k].method)}</div>
              </div>
              <button class="del-x" data-action="unmarkRec" data-id="${esc(it.id)}" data-mk="${k}" aria-label="Kaydı geri al">⊖</button>
            </div>`).join('')
          : `<div class="kv"><span>Henüz kayıt yok</span><span></span></div>`) +
      group('', `<button class="btn danger" data-action="deleteRec" data-id="${esc(it.id)}">Bu düzenli kalemi sil</button>`)
  };
}

/* ---------- Borç & Alacak ---------- */
function debtRow(r, showKind = false) {
  const pct = r.amount ? Math.min(paid(r) / r.amount, 1) * 100 : 0;
  const status = settled(r)
    ? '<span class="pos">✓ Kapandı</span>'
    : r.due ? `<span class="${overdue(r) ? 'neg' : ''}">${overdue(r) ? 'Gecikti · ' : 'Vade: '}${shortDate(r.due)}</span>` : '';
  return `
    <button class="row" data-action="openDebt" data-id="${esc(r.id)}">
      <div class="row-main">
        <div class="row-top">
          <span class="row-title">${showKind ? `<small class="${kindCls(r.kind)}">${kindTitle(r.kind)}</small>` : ''}${esc(r.person)}</span>
          <span class="amt ${kindCls(r.kind)}">${tl(remaining(r))}</span>
        </div>
        <div class="progress"><div class="${kindCls(r.kind)}-bg" style="width:${pct}%"></div></div>
        <div class="row-sub"><span>${tl(paid(r))} / ${tl(r.amount)}</span>${status}</div>
        ${r.note ? `<div class="row-note">${esc(r.note)}</div>` : ''}
      </div><span class="chev">›</span>
    </button>`;
}

function viewBorc() {
  const t = ui.debtTab;
  const sc = ui.scope;
  const scoped = myRecords();
  const seg = `<div class="seg">
      <button data-action="debtTab" data-v="borc" class="${t === 'borc' ? 'on' : ''}">Borçlarım</button>
      <button data-action="debtTab" data-v="alacak" class="${t === 'alacak' ? 'on' : ''}">Alacaklarım</button>
      <button data-action="debtTab" data-v="kisiler" class="${t === 'kisiler' ? 'on' : ''}">${sc === 'is' ? 'Firmalar' : 'Kişiler'}</button>
    </div>`;
  const actions = `<button class="icon-btn" data-action="addDebt" data-kind="${t === 'alacak' ? 'alacak' : 'borc'}" data-scope="${sc}" aria-label="Yeni kayıt">+</button>`;
  let body;

  if (t === 'kisiler') {
    const list = people(sc).map(name => {
      const rs = scoped.filter(r => r.person === name);
      const d = sum(rs.filter(r => r.kind === 'borc'), remaining);
      const a = sum(rs.filter(r => r.kind === 'alacak'), remaining);
      const net = a - d;
      const right = Math.abs(net) < 0.005
        ? '<span class="muted">Ödeşik</span>'
        : `<span class="amt ${net > 0 ? 'pos' : 'neg'}">${tl(Math.abs(net))}</span>`;
      const sub = Math.abs(net) < 0.005 ? `${rs.length} kayıt` : (net > 0 ? 'sana borçlu' : 'ona borçlusun');
      return `<button class="row" data-action="openPerson" data-name="${esc(name)}" data-scope="${sc}">
          <div class="row-main">
            <div class="row-top"><span class="row-title">${esc(name)}</span>${right}</div>
            <div class="row-sub"><span>${sub}</span></div>
          </div><span class="chev">›</span>
        </button>`;
    });
    body = list.length
      ? group('', list.join(''), 'Aynı kişiye hem borcun hem alacağın varsa net fark gösterilir.')
      : empty(sc === 'is' ? '💼' : '👥', sc === 'is' ? 'Henüz iş kaydı yok' : 'Henüz kimse yok', '+ ile ilk borç ya da alacak kaydını ekle.');
  } else {
    const items = scoped
      .filter(r => r.kind === t && (ui.showSettled || !settled(r)))
      .sort((a, b) => b.date.localeCompare(a.date));
    const total = sum(items, remaining);
    const kc = kasaCalc();
    body = t === 'alacak'
      ? `<div class="stats three">
          <div class="stat"><small>Almam gereken</small><div>${tl(kc.A)}</div></div>
          <button class="stat kasa" data-action="openKasa"><small>Tahsil edilen <span class="chev-s">›</span></small><div class="kasa-amt">${tl(kc.T)}</div><span class="stat-hint">Nakit / IBAN için dokun</span></button>
          <div class="stat"><small>Kalan alacak</small><div class="pos">${tl(kc.kalanAlacak)}</div></div>
        </div>`
      : `<div class="stats three">
          <div class="stat"><small>Toplam borcum</small><div>${tl(kc.B)}</div></div>
          <button class="stat kasa" data-action="openKasa"><small>Aktardığım <span class="chev-s">›</span></small><div class="kasa-amt">${tl(kc.P)}</div><span class="stat-hint">Nakit / IBAN için dokun</span></button>
          <div class="stat"><small>Kalan borcum</small><div class="neg">${tl(kc.kalanBorc)}</div></div>
        </div>`;
    body += `<label class="toggle-row"><span>Kapanmışları göster</span><input type="checkbox" data-change="toggleSettled" ${ui.showSettled ? 'checked' : ''}></label>`;
    body += items.length
      ? group(`<span>Kalan toplam</span><b class="${kindCls(t)}">${tl(total)}</b>`, items.map(r => debtRow(r)).join(''))
      : empty('✅', t === 'borc' ? 'Açık borcun yok' : 'Açık alacağın yok', '+ ile yeni kayıt ekleyebilirsin.');
  }
  return { title: sc === 'is' ? 'İş · Borç & Alacak' : 'Borç & Alacak', actions, html: seg + body };
}

function viewPerson(name, scope = 'kisisel') {
  const rs = db.records.filter(r => r.person === name && scopeOf(r) === scope).sort((a, b) => b.date.localeCompare(a.date));
  if (!rs.length) return null;
  const d = sum(rs.filter(r => r.kind === 'borc'), remaining);
  const a = sum(rs.filter(r => r.kind === 'alacak'), remaining);
  const net = a - d;
  return {
    title: name,
    actions: `<button class="icon-btn" data-action="addDebt" data-person="${esc(name)}" data-scope="${scope}" aria-label="Yeni kayıt">+</button>`,
    html:
      group(`<span>Durum${scope === 'is' ? ' · İş' : ''}</span>`,
        kv('Ona borcum', `<b class="neg">${tl(d)}</b>`) +
        kv('Ondan alacağım', `<b class="pos">${tl(a)}</b>`) +
        kv(Math.abs(net) < 0.005 ? 'Net' : net > 0 ? 'Net: sana borçlu' : 'Net: ona borçlusun',
           `<b class="${net >= 0 ? 'pos' : 'neg'}">${tl(Math.abs(net))}</b>`)) +
      group('<span>Kayıtlar</span>', rs.map(r => debtRow(r, true)).join(''))
  };
}

function viewDebt(id) {
  const r = findRecord(id);
  if (!r) return null;
  const pct = r.amount ? Math.min(paid(r) / r.amount, 1) * 100 : 0;
  const pays = [...r.payments].sort((a, b) => b.date.localeCompare(a.date));
  const isSettled = settled(r);
  return {
    title: r.person,
    actions: `<button class="link" data-action="editDebt" data-id="${esc(r.id)}">Düzenle</button>`,
    html:
      group('',
        kv('Tür', `<span class="${kindCls(r.kind)}">${kindTitle(r.kind)}</span>`) +
        kv('Hesap', scopeOf(r) === 'is' ? '💼 İş' : '👤 Kişisel') +
        kv('Toplam', tl(r.amount)) +
        kv('Ödenen', tl(paid(r))) +
        kv('Kalan', `<b class="${kindCls(r.kind)}">${tl(remaining(r))}</b>`) +
        `<div class="kv" style="display:block"><div class="progress" style="margin:0"><div class="${kindCls(r.kind)}-bg" style="width:${pct}%"></div></div></div>` +
        kv('Tarih', shortDate(r.date)) +
        (r.due ? kv('Vade', `<span class="${overdue(r) ? 'neg' : ''}">${shortDate(r.due)}${overdue(r) ? ' (gecikti)' : ''}</span>`) : '') +
        (r.note ? `<div class="note-block">${esc(r.note)}</div>` : '')) +
      (isSettled
        ? group('', `<div class="kv"><span class="pos">✓ Bu kayıt kapandı</span><span></span></div>`)
        : group('',
            `<button class="btn" data-action="addPayment" data-id="${esc(r.id)}">＋ ${r.kind === 'borc' ? 'Ödeme yaptım' : 'Ödeme aldım'}</button>` +
            `<button class="btn" data-action="closeDebt" data-id="${esc(r.id)}">✓ Tamamı ödendi, kapat</button>`)) +
      group(`<span>Ödemeler</span>${pays.some(p => p.method) ? `<span>${Object.keys(METHODS).map(k => { const v = sum(pays.filter(p => p.method === k), p => p.amount); return v ? `${METHODS[k]} ${tl(v)}` : ''; }).filter(Boolean).join(' · ')}</span>` : ''}`,
        pays.length
          ? pays.map(p => `<div class="row">
              <div class="row-main">
                <div class="row-top"><span>${shortDate(p.date)}</span><span class="amt">${tl(p.amount)}</span></div>
                ${p.method || p.note ? `<div class="row-sub"><span>${esc(p.note)}</span>${methodChip(p.method)}</div>` : ''}
              </div>
              <button class="del-x" data-action="deletePayment" data-id="${esc(r.id)}" data-pid="${esc(p.id)}" aria-label="Ödemeyi sil">⊖</button>
            </div>`).join('')
          : `<div class="kv"><span>Henüz ödeme yok</span><span></span></div>`) +
      group('', `<button class="btn danger" data-action="deleteDebt" data-id="${esc(r.id)}">Kaydı sil</button>`)
  };
}

/* ---------- Kasa & hesap kontrolü ---------- */
function viewKasa() {
  const k = kasaCalc();
  const biz = ui.scope === 'is';
  const kalanKar = round2(k.kar - k.D);
  const shouldHaveCash = round2(k.cash.nakit + k.cash.none);
  const line = (label, val, cls = '', strong = false) =>
    `<div class="kv calc${strong ? ' total' : ''}"><span>${label}</span><span class="${cls}">${strong ? `<b>${val}</b>` : val}</span></div>`;

  // Hareketler: giren (tahsilat), çıkan (aktarım), kendime aldığım
  const moves = [
    ...k.inflow.map(p => ({ date: p.date, amount: p.amount, method: p.method, note: p.note, kind: 'in', rec: p.rec })),
    ...k.outflow.map(p => ({ date: p.date, amount: p.amount, method: p.method, note: p.note, kind: 'out', rec: p.rec })),
    ...k.draws.map(x => ({ date: x.date, amount: x.amount, method: x.method, note: x.note, kind: 'draw', id: x.id }))
  ].sort((a, b) => b.date.localeCompare(a.date));
  const moveRow = mv => {
    const sign = mv.kind === 'in' ? '+' : '−';
    const cls = mv.kind === 'in' ? 'pos' : 'neg';
    const title = mv.kind === 'in' ? esc(mv.rec.person) : mv.kind === 'out' ? `→ ${esc(mv.rec.person)}` : 'Kendime aldım';
    const what = mv.kind === 'in' ? 'Tahsilat' : mv.kind === 'out' ? 'Aktarım / borç ödemesi' : 'Kâr çekildi';
    const body = `<div class="row-main">
        <div class="row-top"><span class="row-title">${title}</span><span class="amt ${cls}">${sign}${tl(mv.amount)}</span></div>
        <div class="row-sub"><span>${what} · ${shortDate(mv.date)}${mv.note ? ' · ' + esc(mv.note) : ''}</span>${methodChip(mv.method) || '<span class="chip">❔</span>'}</div>
      </div>`;
    return mv.kind === 'draw'
      ? `<div class="row">${body}<button class="del-x" data-action="deleteDraw" data-id="${esc(mv.id)}" aria-label="Sil">⊖</button></div>`
      : `<button class="row" data-action="openDebt" data-id="${esc(mv.rec.id)}">${body}<span class="chev">›</span></button>`;
  };

  return {
    title: biz ? 'İş Kasası' : 'Kasa',
    html:
      `<section class="group"><div class="card hero">
        <small>Kasada olması gereken</small>
        <div class="big kasa-amt">${tl(k.kasa)}</div>
        <div class="hero-sub two">
          <div><small><i class="dot nakit-bg"></i>${METHODS.nakit} (elinde)</small><b>${tl(k.cash.nakit)}</b></div>
          <div><small><i class="dot iban-bg"></i>${METHODS.iban} (bankada)</small><b>${tl(k.cash.iban)}</b></div>
        </div>
        ${k.cash.none ? `<div class="hero-note">❔ Ödeme yolu girilmemiş: ${tl(k.cash.none)}</div>` : ''}
        <div class="hero-note">= tahsil ettiğin ${tl(k.T)} − aktardığın ${tl(k.P)}${k.D ? ` − kendine aldığın ${tl(k.D)}` : ''}</div>
      </div></section>` +

      group('<span>Kasa sayımı</span>',
        `<label class="field count-field"><span>Elindeki nakdi say ve yaz</span>
           <input id="kasaCount" type="text" inputmode="decimal" placeholder="0,00" data-expected="${shouldHaveCash}" autocomplete="off">
         </label>
         <div class="kv"><span>Elinde olması gereken nakit</span><span><b>${tl(shouldHaveCash)}</b></span></div>
         <div class="count-result" id="kasaResult"></div>`,
        'Saydığın parayı yazınca fark hemen görünür. Bankadaki (IBAN) parayı hesap bakiyenle karşılaştırabilirsin.') +

      group('<span>Alacak</span>',
        line('Almam gereken toplam', tl(k.A)) +
        line('− Tahsil ettiğim', tl(k.T), 'pos') +
        line('= Kalan alacak', tl(k.kalanAlacak), '', true)) +

      group(`<span>${biz ? 'Borç (aktaracağım)' : 'Borç'}</span>`,
        line(biz ? 'Ona borcum (toplam)' : 'Toplam borcum', tl(k.B)) +
        line('− Aktardığım / ödediğim', tl(k.P), 'neg') +
        line('= Kalan borcum', tl(k.kalanBorc), '', true)) +

      group(`<span>${biz ? 'Kâr' : 'Sonuç'}</span>`,
        line('Almam gereken toplam', tl(k.A)) +
        line(`− ${biz ? 'Ona borcum' : 'Toplam borcum'}`, tl(k.B)) +
        line(`= ${biz ? 'Toplam kârım' : 'Net'}`, tl(k.kar), k.kar >= 0 ? 'pos' : 'neg', true) +
        line('− Kendime aldığım', tl(k.D)) +
        line(`= ${biz ? 'Henüz almadığım kâr' : 'Kalan'}`, tl(kalanKar), kalanKar >= 0 ? 'pos' : 'neg', true) +
        `<button class="btn" data-action="addDraw">＋ Kasadan kendime aldım</button>`) +

      group('<span>Sağlama</span>',
        line('Kasa', tl(k.kasa)) +
        line('+ Kalan alacak', tl(k.kalanAlacak)) +
        line('− Kalan borcum', tl(k.kalanBorc)) +
        line(`= ${biz ? 'Henüz almadığım kâr' : 'Kalan'}`, `${tl(round2(k.kasa + k.kalanAlacak - k.kalanBorc))} ${Math.abs(round2(k.kasa + k.kalanAlacak - k.kalanBorc) - kalanKar) < 0.01 ? '✓' : '⚠︎'}`, '', true),
        'Tüm alacaklar tahsil edilip borç aktarıldığında kasada kalacak para, henüz almadığın kârın kadardır.') +

      group('<span>Hareketler</span>',
        moves.length ? moves.map(moveRow).join('')
          : `<div class="kv"><span>Henüz hareket yok. Alacaklarım'da "Ödeme aldım", Borçlarım'da "Ödeme yaptım" dediğinde burada görünür.</span><span></span></div>`)
  };
}

function drawForm() {
  openSheet('Kasadan kendime aldım', `
      ${field('Tutar (₺)', amountInput(null))}
      <p class="hint">Nereden aldın?</p>
      ${methodPicker('nakit')}
      ${field('Tarih', `<input name="date" type="date" value="${today()}">`)}
      ${field('Not', `<input name="note" type="text" placeholder="İsteğe bağlı (ör. 5. posta kârı)">`)}`,
    f => {
      const amount = parseAmount(f.amount);
      if (!(amount > 0)) return 'Geçerli bir tutar gir.';
      if (!f.date) return 'Tarih seç.';
      db.draws.push({ id: uid(), amount, date: f.date, method: pickMethod(f), note: (f.note || '').trim(), scope: ui.scope });
      persist();
    }
  );
}

function updateCount() {
  const inp = $('#kasaCount'), out = $('#kasaResult');
  if (!inp || !out) return;
  if (!inp.value.trim()) { out.innerHTML = ''; return; }
  const counted = parseAmount(inp.value);
  if (!Number.isFinite(counted)) { out.innerHTML = '<span class="neg">Tutar anlaşılamadı</span>'; return; }
  const diff = round2(counted - (+inp.dataset.expected));
  out.innerHTML = Math.abs(diff) < 0.01
    ? '<span class="ok-big">✓ Kasa tutuyor</span>'
    : diff > 0
      ? `<span class="warn-big">Kasada ${tl(diff)} FAZLA var</span><small>Girilmemiş bir tahsilat olabilir.</small>`
      : `<span class="bad-big">Kasada ${tl(-diff)} EKSİK var</span><small>Girilmemiş bir aktarım ya da kendine aldığın bir para olabilir.</small>`;
}

/* ---------- Ayarlar ---------- */
function viewAyar() {
  const pin = !!settings.pinHash;
  const persisted = ui.persisted === true ? 'Açık' : ui.persisted === false ? 'Tarayıcıya bağlı' : '—';
  const paymentsCount = sum(db.records, r => r.payments.length);
  return {
    title: 'Ayarlar',
    html:
      `<p class="hint">Bu ayarlar Kişisel ve İş hesapları için ortaktır.</p>` +
      group('<span>Kilit</span>',
        kv('PIN kilidi', pin ? '<span class="pos">Açık</span>' : '<span class="muted">Kapalı</span>') +
        `<button class="btn" data-action="setPin">${pin ? 'PIN değiştir' : 'PIN belirle'}</button>` +
        (pin ? `<button class="btn danger" data-action="removePin">PIN kilidini kaldır</button>` : ''),
        'Uygulamadan çıkınca kilitlenir. PIN, verileri meraklı gözlerden korur, verileri şifrelemez.') +
      group('<span>Gizlilik</span>',
        kv('İnternete veri gönderme', '<span class="pos">Engelli</span>') +
        kv('Verilerin yeri', 'Sadece bu cihaz') +
        kv('Kalıcı depolama', persisted) +
        Object.entries(SCOPES).map(([k, v]) => {
          const f = x => scopeOf(x) === k;
          return kv(`${k === 'is' ? '💼' : '👤'} ${v}`, `${db.incomes.filter(f).length} gelir · ${db.recurring.filter(f).length} düzenli · ${db.records.filter(f).length} borç/alacak`);
        }).join(''),
        'Sayfanın güvenlik ayarı (CSP) hiçbir sunucuya bağlantı kurulmasına izin vermez. Uçak modunda da çalışır.') +
      group('<span>Yedek</span>',
        `<button class="btn" data-action="exportBackup">⇪ Yedek dosyası oluştur</button>` +
        `<button class="btn" data-action="importBackup">⇩ Yedekten geri yükle</button>`,
        'Yedek dosyası her iki hesabı da içerir. Uygulamayı ana ekrandan silersen veriler de silinir; ara sıra yedek alıp "Dosyalar > iPhone\'umda" klasörüne kaydet.') +
      group('<span>Silme</span>',
        Object.entries(SCOPES).map(([k, v]) => `<button class="btn danger" data-action="wipeScope" data-v="${k}">Sadece ${v} hesabını sil</button>`).join('') +
        `<button class="btn danger" data-action="wipe">Her iki hesabı da sil</button>`) +
      group('<span>Uygulama</span>',
        kv('Sürüm', APP_VERSION) +
        `<button class="btn" data-action="checkUpdate">⟳ Güncellemeyi kontrol et</button>`,
        'İnternet varken uygulama açılışta kendini günceller. Verilerin bu sırada silinmez ve hiçbir yere gönderilmez.')
  };
}

const VIEWS = { ozet: viewOzet, gelir: viewGelir, duzenli: viewDuzenli, borc: viewBorc, ayar: viewAyar };

/* =================== Alt sayfa (formlar) =================== */
let sheetSubmit = null;
const field = (label, input, attrs = '') => `<label class="field" ${attrs}><span>${label}</span>${input}</label>`;
const amountInput = (val, id = '') =>
  `<input name="amount" ${id ? `id="${id}"` : ''} type="text" inputmode="decimal" placeholder="0,00" value="${esc(amountText(val))}">`;

function openSheet(title, body, onSubmit, extra = '', submitLabel = 'Kaydet') {
  $('#sheetTitle').textContent = title;
  $('#sheetBody').innerHTML = body;
  $('#sheetExtra').innerHTML = extra;
  $('#sheetErr').textContent = '';
  $('#sheetSubmit').textContent = submitLabel;
  sheetSubmit = onSubmit;
  $('#sheet').hidden = false;
  document.body.classList.add('noscroll');
}
function closeSheet() {
  $('#sheet').hidden = true;
  document.body.classList.remove('noscroll');
  sheetSubmit = null;
}

function incomeForm(id) {
  const i = id ? db.incomes.find(x => x.id === id) : null;
  const sources = [...new Set(myIncomes().map(x => x.source))];
  openSheet(i ? 'Geliri düzenle' : (ui.scope === 'is' ? 'Yeni iş geliri' : 'Yeni gelir'), `
      ${field('Tutar (₺)', amountInput(i?.amount))}
      ${field('Kaynak', `<input name="source" type="text" placeholder="Maaş, burs, freelance…" value="${esc(i?.source)}" list="dlSources">`)}
      <datalist id="dlSources">${sources.map(s => `<option value="${esc(s)}"></option>`).join('')}</datalist>
      ${field('Tarih', `<input name="date" type="date" value="${esc(i?.date || today())}">`)}
      ${field('Not', `<textarea name="note" rows="2" placeholder="İsteğe bağlı">${esc(i?.note)}</textarea>`)}
      ${i ? scopePicker(scopeOf(i)) : ''}`,
    f => {
      const amount = parseAmount(f.amount);
      if (!(amount > 0)) return 'Geçerli bir tutar gir (ör. 15000 veya 1.250,50).';
      if (!f.date) return 'Tarih seç.';
      const data = { amount, source: (f.source || '').trim() || 'Gelir', date: f.date, note: (f.note || '').trim(),
                     scope: pickScope(f, i ? scopeOf(i) : ui.scope) };
      if (i) Object.assign(i, data); else db.incomes.push({ id: uid(), ...data });
      persist();
    },
    i ? `<button type="button" class="btn danger full" data-action="deleteIncome" data-id="${esc(i.id)}">Geliri sil</button>` : ''
  );
}

/* ---------- Düzenli kalem formu ---------- */
function applyRecType(type) {
  document.querySelectorAll('#sheetBody [data-for]').forEach(el => {
    el.hidden = !el.dataset.for.split(' ').includes(type);
  });
}

function recForm(id) {
  const it = id ? findRec(id) : null;
  const type = it?.type || 'gider';
  const dayOpts = sel => Array.from({ length: 31 }, (_, i) => i + 1)
    .map(d => `<option value="${d}" ${d === sel ? 'selected' : ''}>${d}</option>`).join('');
  openSheet(it ? 'Düzenli kalemi düzenle' : (ui.scope === 'is' ? 'Yeni düzenli kalem (İş)' : 'Yeni düzenli kalem'), `
      <div class="seg">
        <label><input type="radio" name="type" value="gider" data-change="recType" ${type === 'gider' ? 'checked' : ''}><span>Gider</span></label>
        <label><input type="radio" name="type" value="kart" data-change="recType" ${type === 'kart' ? 'checked' : ''}><span>Kredi kartı</span></label>
        <label><input type="radio" name="type" value="gelir" data-change="recType" ${type === 'gelir' ? 'checked' : ''}><span>Hesaba yatacak</span></label>
      </div>
      <p class="hint" data-for="gider">Kira, elektrik, su, internet, abonelik, taksit…</p>
      <p class="hint" data-for="kart">Kartın her ayki son ödeme günü. Ekstre tutarını ödediğinde girersin.</p>
      <p class="hint" data-for="gelir">Maaş, burs, harçlık gibi her ay hesabına yatan para.</p>
      ${field('Ad', `<input name="name" type="text" value="${esc(it?.name)}" placeholder="Ör. Kira, Elektrik, Bonus Kart, Maaş">`)}
      ${field('Kategori', `<select name="cat">${Object.entries(CATS).map(([k, v]) => `<option value="${k}" ${(it?.cat || 'fatura') === k ? 'selected' : ''}>${v}</option>`).join('')}</select>`, 'data-for="gider"')}
      ${field('Tutar (₺) – her ay değişiyorsa boş bırak ya da tahmini yaz', amountInput(it?.amount))}
      ${field('<span data-for="gider">Ödeme günü (ayın kaçı?)</span><span data-for="kart">Son ödeme günü (ayın kaçı?)</span><span data-for="gelir">Hesaba yatış günü (ayın kaçı?)</span>',
              `<select name="day">${dayOpts(it?.day || 1)}</select>`)}
      ${field('Hesap kesim günü (isteğe bağlı)', `<select name="statementDay"><option value="">—</option>${dayOpts(it?.statementDay || 0)}</select>`, 'data-for="kart"')}
      ${field('Bitiş ayı (isteğe bağlı, ör. son taksit)', `<input name="endMonth" type="month" value="${esc(it?.endMonth || '')}">`)}
      ${field('Not', `<textarea name="note" rows="2" placeholder="Abone no, IBAN, otomatik ödeme talimatı var mı…">${esc(it?.note)}</textarea>`)}
      <p class="hint">Ayın 31'i gibi bir gün seçersen kısa aylarda ayın son günü kullanılır.</p>
      ${it ? scopePicker(scopeOf(it)) : ''}`,
    f => {
      const name = (f.name || '').trim();
      if (!name) return 'Bir ad yaz.';
      let amount = null;
      if ((f.amount || '').trim()) {
        amount = parseAmount(f.amount);
        if (!(amount > 0)) return 'Tutar geçersiz. Boş bırakabilir ya da ör. 1.250,50 yazabilirsin.';
      }
      const day = parseInt(f.day, 10);
      if (!(day >= 1 && day <= 31)) return 'Ayın gününü seç.';
      const t = REC_TYPES[f.type] ? f.type : 'gider';
      const endMonth = /^\d{4}-\d{2}$/.test(f.endMonth || '') ? f.endMonth : null;
      const startMonth = it?.startMonth || monthOf(today());
      if (endMonth && endMonth < startMonth) return 'Bitiş ayı, başlangıç ayından önce olamaz.';
      const sd = parseInt(f.statementDay, 10);
      const data = {
        type: t, name, amount, day, endMonth,
        cat: t === 'gider' ? (CATS[f.cat] ? f.cat : 'diger') : null,
        statementDay: t === 'kart' && sd >= 1 && sd <= 31 ? sd : null,
        scope: pickScope(f, it ? scopeOf(it) : ui.scope),
        note: (f.note || '').trim()
      };
      if (it) Object.assign(it, data);
      else db.recurring.push({ id: uid(), startMonth, done: {}, ...data });
      persist();
    },
    it ? `<button type="button" class="btn danger full" data-action="deleteRec" data-id="${esc(it.id)}">Bu düzenli kalemi sil</button>` : ''
  );
  applyRecType(type);
}

function markRecForm(id, mk) {
  const it = findRec(id);
  if (!it) return;
  const t = REC_TYPES[it.type];
  const def = mk === monthOf(today()) ? today() : occDate(it, mk);
  openSheet(t.markTitle, `
      <p class="hint"><b>${esc(it.name)}</b> · ${esc(monthTitle(mk))}</p>
      ${field(it.type === 'kart' ? 'Ödenen tutar (₺) – bu ayki ekstre' : it.type === 'gelir' ? 'Yatan tutar (₺)' : 'Ödenen tutar (₺)', amountInput(it.amount))}
      ${field(it.type === 'gelir' ? 'Hesaba yattığı gün' : 'Ödediğin gün', `<input name="date" type="date" value="${def}">`)}
      <p class="hint">${it.type === 'gelir' ? 'Nasıl geldi?' : 'Ödeme yolu'}</p>
      ${methodPicker(it.lastMethod || (it.type === 'gelir' ? 'iban' : settings.lastMethod || 'nakit'))}
      ${it.type === 'gelir' ? `<label class="toggle-row"><span>Gelirlere de ekle</span><input type="checkbox" name="addIncome" checked></label>
        <p class="hint">Açıksa bu para "Gelir" sekmesine de kaydedilir, iki kez girmen gerekmez.</p>` : ''}`,
    f => {
      const amount = parseAmount(f.amount);
      if (!(amount > 0)) return 'Geçerli bir tutar gir.';
      if (!f.date) return 'Tarih seç.';
      const method = pickMethod(f);
      const entry = { amount, date: f.date, method };
      if (method) it.lastMethod = method;
      if (it.type === 'gelir' && f.addIncome) {
        const inc = { id: uid(), amount, date: f.date, source: it.name, note: 'Düzenli gelir', scope: scopeOf(it) };
        db.incomes.push(inc);
        entry.incomeId = inc.id;
      }
      it.done[mk] = entry;
      persist();
    }
  );
}

function debtForm(id, preset = {}) {
  const r = id ? findRecord(id) : null;
  const kind = r?.kind || preset.kind || 'borc';
  const scope = r ? scopeOf(r) : (preset.scope === 'is' || preset.scope === 'kisisel' ? preset.scope : ui.scope);
  const d = new Date();
  const defaultDue = ymd(new Date(d.getFullYear(), d.getMonth() + 1, d.getDate()));
  openSheet(r ? 'Kaydı düzenle' : (scope === 'is' ? 'Yeni iş kaydı' : 'Yeni kayıt'), `
      ${r ? scopePicker(scope) : ''}
      <div class="seg">
        <label><input type="radio" name="kind" value="borc" ${kind === 'borc' ? 'checked' : ''}><span>Borcum</span></label>
        <label><input type="radio" name="kind" value="alacak" ${kind === 'alacak' ? 'checked' : ''}><span>Alacağım</span></label>
      </div>
      <p class="hint">Borcum = ben ödeyeceğim · Alacağım = bana ödenecek</p>
      ${field('Kişi / Firma', `<input name="person" type="text" placeholder="İsim ya da firma adı" value="${esc(r?.person || preset.person || '')}" list="dlPeople">`)}
      <datalist id="dlPeople">${people(scope).map(p => `<option value="${esc(p)}"></option>`).join('')}</datalist>
      ${field('Tutar (₺)', amountInput(r?.amount))}
      ${field('Tarih', `<input name="date" type="date" value="${esc(r?.date || today())}">`)}
      <label class="toggle-row"><span>Vade tarihi var</span><input type="checkbox" name="hasDue" data-change="toggleDue" ${r?.due ? 'checked' : ''}></label>
      <div id="dueWrap" ${r?.due ? '' : 'hidden'}>${field('Vade', `<input name="due" type="date" value="${esc(r?.due || defaultDue)}">`)}</div>
      ${field('Not', `<textarea name="note" rows="2" placeholder="Ne için? (ör. kira payı, yemek)">${esc(r?.note)}</textarea>`)}`,
    f => {
      const person = (f.person || '').trim();
      const amount = parseAmount(f.amount);
      if (!person) return 'Kişi ya da firma adını yaz.';
      if (!(amount > 0)) return 'Geçerli bir tutar gir.';
      if (!f.date) return 'Tarih seç.';
      if (r && amount + 0.005 < paid(r)) return `Tutar, şimdiye kadar ödenen ${tl(paid(r))} tutarından az olamaz.`;
      const data = {
        person, amount, date: f.date,
        kind: f.kind === 'alacak' ? 'alacak' : 'borc',
        scope: pickScope(f, scope),
        due: f.hasDue && f.due ? f.due : null,
        note: (f.note || '').trim()
      };
      if (r) Object.assign(r, data); else db.records.push({ id: uid(), payments: [], ...data });
      persist();
    },
    r ? `<button type="button" class="btn danger full" data-action="deleteDebt" data-id="${esc(r.id)}">Kaydı sil</button>` : ''
  );
}

function paymentForm(id, full = false) {
  const r = findRecord(id);
  if (!r) return;
  const rem = remaining(r);
  openSheet(full ? 'Tamamı ödendi, kapat' : r.kind === 'borc' ? 'Ödeme yaptım' : 'Ödeme aldım', `
      ${field('Tutar (₺)', amountInput(full ? rem : null, 'payAmount'))}
      ${full ? '' : `<div class="inline-actions"><button type="button" class="btn small" data-action="fillRemaining" data-v="${rem}">Kalanın tamamı: ${tl(rem)}</button></div>`}
      <p class="hint">Ödeme yolu</p>
      ${methodPicker(settings.lastMethod || 'nakit')}
      ${field('Tarih', `<input name="date" type="date" value="${today()}">`)}
      ${field('Not', `<input name="note" type="text" placeholder="İsteğe bağlı (ör. hangi banka, dekont no)">`)}`,
    f => {
      const amount = parseAmount(f.amount);
      if (!(amount > 0)) return 'Geçerli bir tutar gir.';
      if (amount > rem + 0.005) return `Tutar kalan miktardan (${tl(rem)}) fazla olamaz.`;
      if (!f.date) return 'Tarih seç.';
      const method = pickMethod(f);
      if (method) { settings.lastMethod = method; saveSettings(); }
      r.payments.push({ id: uid(), amount, date: f.date, method, note: (f.note || '').trim() });
      persist();
    }
  );
}

async function hashPin(pin, salt) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(salt + ':' + pin));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

function pinForm() {
  openSheet(settings.pinHash ? 'PIN değiştir' : 'PIN belirle', `
      ${field('Yeni PIN (4–8 rakam)', `<input name="pin" type="password" inputmode="numeric" maxlength="8" autocomplete="new-password">`)}
      ${field('PIN tekrar', `<input name="pin2" type="password" inputmode="numeric" maxlength="8" autocomplete="new-password">`)}
      <p class="hint">PIN'i unutursan verilere ulaşmanın tek yolu hepsini silmek olur. Yedek almayı unutma.</p>`,
    async f => {
      if (!/^\d{4,8}$/.test(f.pin || '')) return 'PIN 4–8 rakamdan oluşmalı.';
      if (f.pin !== f.pin2) return "PIN'ler aynı değil.";
      if (!window.crypto || !crypto.subtle) return 'Bu ortamda PIN desteklenmiyor (HTTPS gerekli).';
      settings.salt = uid();
      settings.pinHash = await hashPin(f.pin, settings.salt);
      saveSettings();
      render();
    }
  );
}

$('#sheetForm').addEventListener('submit', async e => {
  e.preventDefault();
  const fn = sheetSubmit;
  if (!fn) return;
  const f = Object.fromEntries(new FormData(e.target));
  try {
    const err = await fn(f);
    if (err) { $('#sheetErr').textContent = err; return; }
    closeSheet();
  } catch (ex) {
    $('#sheetErr').textContent = 'Hata: ' + ex.message;
  }
});

/* =================== Kilit =================== */
function lockNow() {
  if (!settings.pinHash) return;
  $('#lock').hidden = false;
  $('#lockPin').value = '';
  $('#lockErr').textContent = '';
}
$('#lockForm').addEventListener('submit', async e => {
  e.preventDefault();
  try {
    const h = await hashPin($('#lockPin').value, settings.salt);
    if (h === settings.pinHash) { $('#lock').hidden = true; $('#lockPin').blur(); }
    else { $('#lockErr').textContent = 'PIN yanlış'; $('#lockPin').value = ''; }
  } catch (ex) {
    $('#lockErr').textContent = 'Kilit açılamadı: ' + ex.message;
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { lockNow(); ui.showProfit = false; }
  else render(); // gün değişmiş olabilir: "x gün kaldı" yazıları güncellensin
});

/* =================== Yedek =================== */
async function exportBackup() {
  const data = JSON.stringify({ app: 'Wallet Stat', format: 2, createdAt: new Date().toISOString(), ...db }, null, 2);
  const name = `WalletStat-Yedek-${today()}.json`;
  const file = new File([data], name, { type: 'application/json' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function sanitize(d) {
  if (!d || !Array.isArray(d.incomes) || !Array.isArray(d.records)) throw new Error('Bu bir Wallet Stat yedeği değil.');
  const isDate = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
  const isMonth = s => typeof s === 'string' && /^\d{4}-\d{2}$/.test(s);
  const num = n => (n !== null && n !== '' && Number.isFinite(+n) && +n > 0 ? round2(+n) : 0);
  const str = s => (typeof s === 'string' ? s.slice(0, 1000) : '');
  const dayNum = n => (Number.isInteger(+n) && +n >= 1 && +n <= 31 ? +n : null);
  return {
    incomes: d.incomes.filter(i => i && isDate(i.date) && num(i.amount)).map(i => ({
      id: str(i.id) || uid(), amount: num(i.amount), date: i.date, source: str(i.source) || 'Gelir', note: str(i.note),
      scope: i.scope === 'is' ? 'is' : 'kisisel'
    })),
    records: d.records.filter(r => r && isDate(r.date) && num(r.amount) && str(r.person).trim()).map(r => ({
      id: str(r.id) || uid(), person: str(r.person).trim(), kind: r.kind === 'alacak' ? 'alacak' : 'borc',
      scope: r.scope === 'is' ? 'is' : 'kisisel',
      amount: num(r.amount), date: r.date, due: isDate(r.due) ? r.due : null, note: str(r.note),
      payments: (Array.isArray(r.payments) ? r.payments : []).filter(p => p && isDate(p.date) && num(p.amount))
        .map(p => ({ id: str(p.id) || uid(), amount: num(p.amount), date: p.date, method: METHODS[p.method] ? p.method : null, note: str(p.note) }))
    })),
    draws: (Array.isArray(d.draws) ? d.draws : []).filter(x => x && isDate(x.date) && num(x.amount)).map(x => ({
      id: str(x.id) || uid(), amount: num(x.amount), date: x.date, method: METHODS[x.method] ? x.method : null,
      note: str(x.note), scope: x.scope === 'is' ? 'is' : 'kisisel'
    })),
    recurring: (Array.isArray(d.recurring) ? d.recurring : [])
      .filter(x => x && REC_TYPES[x.type] && str(x.name).trim() && dayNum(x.day))
      .map(x => ({
        id: str(x.id) || uid(), type: x.type, name: str(x.name).trim(), scope: x.scope === 'is' ? 'is' : 'kisisel',
        cat: x.type === 'gider' ? (CATS[x.cat] ? x.cat : 'diger') : null,
        amount: num(x.amount) || null, day: dayNum(x.day),
        statementDay: x.type === 'kart' ? dayNum(x.statementDay) : null,
        startMonth: isMonth(x.startMonth) ? x.startMonth : monthOf(today()),
        endMonth: isMonth(x.endMonth) ? x.endMonth : null,
        note: str(x.note),
        lastMethod: METHODS[x.lastMethod] ? x.lastMethod : undefined,
        done: Object.fromEntries(Object.entries(x.done && typeof x.done === 'object' ? x.done : {})
          .filter(([k, v]) => isMonth(k) && v && num(v.amount) && isDate(v.date))
          .map(([k, v]) => [k, { amount: num(v.amount), date: v.date, method: METHODS[v.method] ? v.method : null, ...(typeof v.incomeId === 'string' ? { incomeId: v.incomeId } : {}) }]))
      }))
  };
}

$('#importFile').addEventListener('change', async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const clean = sanitize(JSON.parse(await file.text()));
    if (!confirm(`Yedekte ${clean.incomes.length} gelir, ${clean.recurring.length} düzenli kalem ve ${clean.records.length} borç/alacak kaydı var.\n\nŞu anki verilerin YERİNE geçecek. Devam edilsin mi?`)) return;
    db = clean;
    ui.stack = [];
    persist();
    alert('Yedek yüklendi.');
  } catch (err) {
    alert('Yedek okunamadı: ' + err.message);
  }
});

/* =================== Eylemler =================== */
function copyLastMonth() {
  const mk = monthOf(today());
  const prev = addMonths(mk, -1);
  const items = myIncomes().filter(i => monthOf(i.date) === prev);
  if (!items.length) { alert('Geçen ay kayıtlı gelir yok.'); return; }
  if (!confirm(`Geçen ayki ${items.length} gelir kaydı bu aya kopyalansın mı?`)) return;
  for (const i of items) {
    const day = Math.min(+i.date.slice(8, 10), daysInMonth(mk));
    db.incomes.push({ ...i, id: uid(), date: `${mk}-${pad(day)}` });
  }
  persist();
}

function wipeAll() {
  db = emptyDb();
  ui.stack = [];
  persist();
}

const push = (entry) => { ui.stack.push(entry); render(); window.scrollTo(0, 0); };

const actions = {
  tab: d => { ui.tab = d.tab; ui.stack = []; if (d.tab === 'duzenli') ui.recMonth = monthOf(today()); render(); window.scrollTo(0, 0); },
  back: () => { ui.stack.pop(); render(); window.scrollTo(0, 0); },

  addIncome: () => incomeForm(),
  editIncome: d => incomeForm(d.id),
  deleteIncome: d => {
    if (!confirm('Bu gelir kaydı silinsin mi?')) return;
    db.incomes = db.incomes.filter(i => i.id !== d.id);
    closeSheet(); persist();
  },
  copyLastMonth,

  recMonth: d => { ui.recMonth = addMonths(ui.recMonth, +d.v); render(); },
  addRec: () => recForm(),
  editRec: d => recForm(d.id),
  openRec: d => {
    // Özet'ten açılınca ilgili ayı göster (ör. gelecek ayın 2'sindeki kira)
    if (d.mk) ui.recMonth = d.mk;
    else if (ui.tab !== 'duzenli') ui.recMonth = monthOf(today());
    push({ type: 'rec', id: d.id });
  },
  markRec: d => markRecForm(d.id, d.mk),
  unmarkRec: d => {
    const it = findRec(d.id);
    if (!it || !it.done[d.mk]) return;
    const linked = it.done[d.mk].incomeId && db.incomes.some(i => i.id === it.done[d.mk].incomeId);
    if (!confirm(`${monthTitle(d.mk)} için "${REC_TYPES[it.type].doneWord}" işareti kaldırılsın mı?${linked ? '\n\nGelirler listesine eklenen karşılığı da silinecek.' : ''}`)) return;
    if (linked) db.incomes = db.incomes.filter(i => i.id !== it.done[d.mk].incomeId);
    delete it.done[d.mk];
    persist();
  },
  deleteRec: d => {
    if (!confirm('Bu düzenli kalem ve geçmiş kayıtları silinsin mi?\n(Gelirlere eklenmiş tutarlar silinmez.)')) return;
    db.recurring = db.recurring.filter(x => x.id !== d.id);
    ui.stack = ui.stack.filter(s => !(s.type === 'rec' && s.id === d.id));
    closeSheet(); persist();
  },

  debtTab: d => { ui.debtTab = d.v; render(); },
  addDebt: d => debtForm(null, { kind: d.kind, person: d.person, scope: d.scope }),
  editDebt: d => debtForm(d.id),
  openDebt: d => push({ type: 'debt', id: d.id }),
  openKasa: () => push({ type: 'kasa' }),
  toggleProfit: () => { ui.showProfit = !ui.showProfit; render(); },
  addDraw: () => drawForm(),
  deleteDraw: d => {
    if (!confirm('Bu kayıt silinsin mi?')) return;
    db.draws = db.draws.filter(x => x.id !== d.id);
    persist();
  },
  openPerson: d => push({ type: 'person', name: d.name, scope: d.scope === 'is' ? 'is' : 'kisisel' }),
  setScope: d => {
    ui.scope = d.v === 'is' ? 'is' : 'kisisel';
    settings.lastScope = ui.scope; saveSettings();
    ui.stack = []; ui.recMonth = monthOf(today());
    render(); window.scrollTo(0, 0);
  },
  wipeScope: d => {
    const k = d.v === 'is' ? 'is' : 'kisisel';
    if (!confirm(`Sadece ${SCOPES[k]} hesabındaki gelir, düzenli kalem, borç ve alacaklar silinsin mi?\nDiğer hesap etkilenmez.`)) return;
    if (!confirm('Emin misin? Yedeğin yoksa geri getirilemez.')) return;
    const keep = x => scopeOf(x) !== k;
    db.incomes = db.incomes.filter(keep); db.records = db.records.filter(keep); db.recurring = db.recurring.filter(keep);
    db.draws = db.draws.filter(keep);
    ui.stack = []; persist();
  },
  deleteDebt: d => {
    if (!confirm('Bu kayıt ve tüm ödemeleri silinsin mi?')) return;
    db.records = db.records.filter(r => r.id !== d.id);
    ui.stack = ui.stack.filter(s => !(s.type === 'debt' && s.id === d.id));
    closeSheet(); persist();
  },
  addPayment: d => paymentForm(d.id),
  fillRemaining: d => { $('#payAmount').value = amountText(+d.v); },
  closeDebt: d => paymentForm(d.id, true),
  deletePayment: d => {
    const r = findRecord(d.id);
    if (!r || !confirm('Bu ödeme silinsin mi?')) return;
    r.payments = r.payments.filter(p => p.id !== d.pid);
    persist();
  },

  closeSheet,
  setPin: pinForm,
  removePin: () => {
    if (!confirm('PIN kilidi kaldırılsın mı?')) return;
    delete settings.pinHash; delete settings.salt;
    saveSettings(); render();
  },
  forgotPin: () => {
    if (!confirm("PIN'i unuttuysan tek yol TÜM verileri silmek. Devam edilsin mi?")) return;
    if (!confirm('Emin misin? Bu işlem geri alınamaz.')) return;
    delete settings.pinHash; delete settings.salt; saveSettings();
    wipeAll();
    $('#lock').hidden = true;
  },
  exportBackup,
  checkUpdate: async () => {
    try {
      const reg = navigator.serviceWorker && await navigator.serviceWorker.getRegistration();
      if (reg) await reg.update();
    } catch (e) { /* çevrimdışı olabilir */ }
    location.reload();
  },
  importBackup: () => $('#importFile').click(),
  wipe: () => {
    if (!confirm('Kişisel VE İş hesaplarındaki tüm kayıtlar silinsin mi?')) return;
    if (!confirm('Emin misin? Yedeğin yoksa geri getirilemez.')) return;
    wipeAll();
  }
};

document.addEventListener('click', e => {
  // kâr penceresi açıkken başka bir yere dokununca kapansın
  if (ui.showProfit && !e.target.closest('.profit-toggle, .profit-pop')) { ui.showProfit = false; render(); }
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const fn = actions[el.dataset.action];
  if (!fn) return;
  e.preventDefault();
  fn(el.dataset, el);
});

document.addEventListener('input', e => { if (e.target.id === 'kasaCount') updateCount(); });

document.addEventListener('change', e => {
  const el = e.target;
  if (el.dataset.change === 'toggleSettled') { ui.showSettled = el.checked; render(); }
  if (el.dataset.change === 'toggleDue') { const w = $('#dueWrap'); if (w) w.hidden = !el.checked; }
  if (el.dataset.change === 'recType') applyRecType(el.value);
});

/* =================== Başlangıç =================== */
lockNow();
render();

if (navigator.storage && navigator.storage.persist) {
  navigator.storage.persist()
    .then(p => { ui.persisted = p; if (ui.tab === 'ayar' && !ui.stack.length) render(); })
    .catch(() => {});
}

// Çevrimdışı çalışma: dosyaları bir kez önbelleğe alır, sonra internet gerekmez.
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' })
    .then(reg => {
      document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
    })
    .catch(() => {});
  // Yeni sürüm devreye girince sayfayı bir kez yenile (form açıksa bekle)
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloading || !$('#sheet').hidden) return;
    reloading = true;
    location.reload();
  });
}
