/* تطبيق الأمجاد – واجهة PWA بسيطة دون مكتبات خارجية */
(function () {
  'use strict';
  var API = window.AMJAD_API_URL;
  var $app = document.getElementById('app');
  var LS = window.localStorage;
  // برنامج تمكين موقوف مؤقتاً (إعادة تهيئة الروزنامة) — اجعلها false لإعادته
  var TMK_OFF = true;

  // ---------- تخزين محلي ----------
  function get(k, d) { try { var v = LS.getItem('amjad_' + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
  // روابط آمنة فقط (لا javascript: ولا روابط غريبة قادمة من البيانات)
  function safeUrl(u) { u = String(u == null ? '' : u).trim(); return esc(/^(https?:|mailto:|tel:|sms:|whatsapp:)/i.test(u) ? u : '#'); }
  function set(k, v) { try { LS.setItem('amjad_' + k, JSON.stringify(v)); } catch (e) {} }
  function del(k) { try { LS.removeItem('amjad_' + k); } catch (e) {} }

  var state = { token: get('token', ''), user: get('user', null), menu: get('menu', null), sending: false };
  function menu() { var m = state.menu || {}; m.forms = m.forms || []; m.views = m.views || []; state.menu = m; return m; }

  // ---------- أدوات ----------
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function h(html) { $app.innerHTML = html; window.scrollTo(0, 0); }
  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12);
  }
  function toast(msg, ms) {
    var t = document.getElementById('toast'); t.textContent = msg; t.classList.remove('hidden');
    clearTimeout(toast._t); toast._t = setTimeout(function () { t.classList.add('hidden'); }, ms || 3000);
  }
  function fmtTime(iso) {
    try { return new Date(iso).toLocaleString(window.AMJAD_I18N && window.AMJAD_I18N.lang === 'en' ? 'en-GB' : 'ar-SA-u-nu-latn-ca-gregory', { timeZone: 'Asia/Riyadh', weekday: 'long', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }); }
    catch (e) { return iso; }
  }
  // ساعة المدرسة: نعتمد وقت الخادم (توقيت الرياض) لا ساعة الجهاز، لأن بعض الأجهزة منطقتها الزمنية أو ساعتها غير مضبوطة
  var clockOff = Number(get('clock_off', 0)) || 0;
  function nowMs() { return Date.now() + clockOff; }
  /** الآن بتوقيت الرياض دائماً: تاريخ حقوله المحلية (الساعة، اليوم) هي توقيت الرياض مهما كان ضبط الجهاز */
  function rNow() { var d = new Date(nowMs() + 108e5); return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()); }
  function todayISO() {
    try { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(nowMs())); }
    catch (e) { var d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  }

  // ---------- الاتصال بالخادم ----------
  function NetErr(m) { var e = new Error(m || 'تعذر الاتصال'); e.net = true; return e; }
  function api(action, payload, timeoutMs) {
    if (!API || API.indexOf('http') !== 0) return Promise.reject(new Error('لم يُضبط رابط الخادم في config.js'));
    var body = Object.assign({ action: action, token: state.token }, payload || {});
    var ctrl = window.AbortController ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, timeoutMs || 45000);
    return fetch(API, { method: 'POST', redirect: 'follow', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body), signal: ctrl && ctrl.signal })
      .catch(function () { throw NetErr(); })
      .then(function (r) { if (!r.ok) throw NetErr('الخادم غير متاح (' + r.status + ')'); return r.json().catch(function () { throw NetErr('رد غير صالح من الخادم'); }); })
      .then(function (j) {
        clearTimeout(timer); bClear(action);
        if (j && j.srvNow) { var off = j.srvNow - Date.now(); if (Math.abs(off - clockOff) > 60000) { clockOff = off; set('clock_off', off); } }
        if (!j.ok) {
          var e = new Error(j.error || 'خطأ'); e.server = true;
          if (/انتهت الجلسة/.test(j.error || '')) { e.auth = true; }
          throw e;
        }
        return j;
      }, function (e) { clearTimeout(timer); throw e; });
  }

  // ---------- تجميع طلبات الرئيسية: طلب أو طلبان بدل 15 ----------
  var BQ = [], bqT = null, BMEMO = {}, noBatch = false, BMEMO_MS = 45000;
  var B_FIRST = { lvMine: 1, subMine: 1, asgMine: 1, lateGet: 1, passGet: 1, misList: 1 }; // ما يحتاجه المستخدم أولاً
  /** قراءة مجمّعة: الطلبات المتطابقة تُرسل مرة واحدة، وتُعاد من الذاكرة 45 ثانية ما لم يحفظ المستخدم شيئاً */
  function apiB(action, payload, fresh) {
    var tok = state.token, key = tok + '|' + action + '|' + JSON.stringify(payload || {}), m = BMEMO[key];
    if (m && (m.busy || (!fresh && Date.now() - m.at < BMEMO_MS))) return m.p;
    var e = { req: Object.assign({ action: action }, payload || {}), action: action, payload: payload || {}, tok: tok };
    e.p = new Promise(function (ok, no) { e.ok = ok; e.no = no; });
    m = BMEMO[key] = { p: e.p, at: Date.now(), busy: true };
    e.p.then(function () { m.busy = false; m.at = Date.now(); }, function () { if (BMEMO[key] === m) delete BMEMO[key]; });
    BQ.push(e);
    if (!bqT) bqT = setTimeout(function () { bqT = null; var q = BQ; BQ = [];
      bSend(q.filter(function (x) { return B_FIRST[x.action]; })); bSend(q.filter(function (x) { return !B_FIRST[x.action]; })); }, 0);
    return e.p;
  }
  function bSend(q) {
    q = q.filter(function (e) { if (e.tok === state.token) return true; e.no(NetErr()); return false; });
    if (!q.length) return;
    var single = function () { q.forEach(function (e) { api(e.action, e.payload, 60000).then(e.ok, e.no); }); };
    if (noBatch || q.length === 1) return single();
    api('batch', { reqs: q.map(function (e) { return e.req; }) }, 60000).then(function (j) {
      var later = [];
      q.forEach(function (e, i) {
        var x = (j.res || [])[i];
        if (!x || x.later) return later.push(e);
        if (x.ok) return e.ok(x);
        var er = new Error(x.error || 'خطأ'); er.server = true; if (/انتهت الجلسة/.test(x.error || '')) er.auth = true; e.no(er);
      });
      if (later.length === q.length) { q = later; return single(); } // لم ينجز الخادم شيئاً: نعود للطريقة العادية
      bSend(later);
    }).catch(function (e) {
      if (e.server && /غير معروف|غير متاح/.test(e.message)) { noBatch = true; return single(); } // خادم أقدم لا يعرف التجميع
      q.forEach(function (x) { x.no(e); });
    });
  }
  // أي عملية ليست قراءة معروفة تُلغي الذاكرة المؤقتة، فيرى المستخدم أثر ما حفظه فوراً
  var READS = { batch: 1, home: 1, me: 1, view: 1, getForm: 1, lvMine: 1, subMine: 1, asgMine: 1, lateGet: 1, passGet: 1, misList: 1, recMine: 1, myMirror: 1, ptsLesson: 1, kioskPin: 1, tmkMine: 1, kioskIdle: 1, kioskMirror: 1, subLog: 1 };
  function bClear(action) { if (!READS[action]) BMEMO = {}; }

  // ---------- صندوق الإرسال (يحفظ الإدخالات عند انقطاع الاتصال) ----------
  function outbox() { return get('outbox', []); }
  function saveOutbox(list) { set('outbox', list); renderNetbar(); }
  function queue(entry) { var l = outbox(); l.push(entry); saveOutbox(l); }
  function dequeue(id) { saveOutbox(outbox().filter(function (x) { return x.clientId !== id; })); }
  function markOutbox(id, patch) { saveOutbox(outbox().map(function (x) { return x.clientId === id ? Object.assign(x, patch) : x; })); }

  var flushing = false, inFlight = {}; // inFlight: إدخالات يرسلها النموذج الآن، لا يعيد صندوق الإرسال إرسالها (منع التكرار)
  function flushOutbox() {
    if (flushing || !state.token) return Promise.resolve();
    var pending = outbox().filter(function (x) { return x.status !== 'error' && !inFlight[x.clientId] && (!x.u || x.u === (state.user || {}).email); }); // لا يُرسل رصد معلم بحساب معلم آخر
    if (!pending.length) return Promise.resolve();
    flushing = true;
    var sent = 0;
    return pending.reduce(function (p, e) {
      return p.then(function () {
        return api('submit', { formKey: e.formKey, answers: e.answers, visitedPages: e.visitedPages, clientId: e.clientId, rmt: e.rmt, rmtC: e.rmtC, rmtP: e.rmtP })
          .then(function () { dequeue(e.clientId); sent++; })
          .catch(function (err) {
            if (err.auth) throw err;
            if (err.server) markOutbox(e.clientId, { status: 'error', error: err.message });
            else throw err; // انقطاع: نتوقف ونعيد لاحقاً
          });
      });
    }, Promise.resolve()).then(function () {
      if (sent) toast('✓ تم إرسال ' + sent + ' إدخال محفوظ');
    }).catch(function (err) { if (err && err.auth) logout(true); })
      .then(function () { flushing = false; renderNetbar(); });
  }

  function renderNetbar() {
    var bar = document.getElementById('netbar');
    var l = outbox(), off = !navigator.onLine;
    if (!l.length && !off) { bar.classList.add('hidden'); return; }
    var errs = l.filter(function (x) { return x.status === 'error'; }).length;
    var msg = off ? '⚠ لا يوجد اتصال بالإنترنت' : '';
    if (l.length) msg += (msg ? ' — ' : '') + '📤 ' + (l.length - errs) + ' بانتظار الإرسال' + (errs ? ' • ' + errs + ' يحتاج مراجعة' : '') + ' (اضغط للتفاصيل)';
    bar.textContent = msg; bar.classList.remove('hidden');
  }
  document.getElementById('netbar').onclick = function () { location.hash = '#/outbox'; };
  window.addEventListener('online', function () { renderNetbar(); flushOutbox(); });
  window.addEventListener('offline', renderNetbar);
  setInterval(function () { if (navigator.onLine && outbox().length) flushOutbox(); }, 60000);

  // ---------- الدخول ----------
  function logout(expired) {
    state.token = ''; state.user = null; state.menu = null;
    del('token'); del('user'); del('menu'); del('home'); del('live_pass'); del('live_mis');
    try { if (window.caches) caches.delete('amjad-badge'); if (navigator.clearAppBadge) navigator.clearAppBadge(); } catch (e) {}
    try { Object.keys(LS).forEach(function (k) { if (/^amjad_(form_|view_)/.test(k) || (!expired && /^amjad_(draft_|vis_)/.test(k))) LS.removeItem(k); }); } catch (e) {}
    if (expired) toast('انتهت الجلسة، سجّل الدخول من جديد');
    location.hash = '#/login'; route();
  }

  function viewLogin(step, email, msg) {
    if (step === 'code') {
      h('<h1>رمز الدخول</h1><div class="card"><p>أرسلنا رمزاً من 6 أرقام إلى <b dir="ltr">' + esc(email) + '</b>. تحقق من البريد (وأيضاً «الرسائل غير المرغوب فيها»).</p>' +
        (msg ? '<div class="err">' + esc(msg) + '</div>' : '') +
        '<input id="code" class="code-in" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="••••••">' +
        '<div style="height:12px"></div><button id="go" class="btn block">دخول</button>' +
        '<div style="height:8px"></div><button id="back" class="btn ghost block">تغيير البريد / إعادة إرسال الرمز</button></div>');
      var c = document.getElementById('code'); c.focus();
      var go = document.getElementById('go');
      var submit = function () {
        if (go.disabled) return;
        go.disabled = true; go.textContent = 'جارٍ التحقق…';
        api('verifyCode', { email: email, code: c.value.trim() }).then(function (j) {
          state.token = j.token; state.user = j.user; state.menu = j.menu;
          set('token', j.token); set('user', j.user); set('menu', j.menu);
          location.hash = '#/home'; route(); flushOutbox();
        }).catch(function (e) { viewLogin('code', email, e.message); });
      };
      go.onclick = submit;
      c.oninput = function () { c.value = c.value.replace(/\D/g, ''); if (c.value.length === 6) submit(); };
      document.getElementById('back').onclick = function () { viewLogin('email', email); };
      return;
    }
    h('<h1>تسجيل الدخول</h1><div class="card"><p>اكتب بريدك الإلكتروني المسجّل لدى المدرسة، وسيصلك رمز دخول. يبقى الجهاز مسجلاً بعد ذلك.</p>' +
      (msg ? '<div class="err">' + esc(msg) + '</div>' : '') +
      '<input id="email" type="email" dir="ltr" autocomplete="email" placeholder="name@gmail.com" value="' + esc(email || get('lastEmail', '')) + '">' +
      '<div style="height:12px"></div><button id="send" class="btn block">إرسال رمز الدخول</button></div>');
    var e = document.getElementById('email'), b = document.getElementById('send');
    var go = function () {
      if (b.disabled) return;
      var v = e.value.trim().toLowerCase();
      if (!/^\S+@\S+\.\S+$/.test(v)) { viewLogin('email', v, 'اكتب بريداً صحيحاً'); return; }
      b.disabled = true; b.textContent = 'جارٍ الإرسال…'; set('lastEmail', v);
      api('requestCode', { email: v }).then(function () { viewLogin('code', v); })
        .catch(function (err) { viewLogin('email', v, err.net ? 'تعذر الاتصال، تحقق من الإنترنت' : err.message); });
    };
    b.onclick = go; e.onkeydown = function (ev) { if (ev.key === 'Enter') go(); };
  }

  // ---------- تقارير الأداء: أسبوعي / شهري ----------
  function viewReport() {
    var MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
    var iso = function (x) { return x.getFullYear() + '-' + ('0' + (x.getMonth() + 1)).slice(-2) + '-' + ('0' + x.getDate()).slice(-2); };
    var add = function (x, n) { return new Date(x.getFullYear(), x.getMonth(), x.getDate() + n); };
    var fmt = function (s) { var p = s.split('-'); return p[2] + '/' + p[1] + '/' + p[0]; };
    var t0 = rNow(); t0 = new Date(t0.getFullYear(), t0.getMonth(), t0.getDate());
    var sun = add(t0, -t0.getDay()); // الأسبوع الدراسي: الأحد – الخميس
    function range(kind) {
      if (kind === 'week') return { title: 'التقرير الأسبوعي', sub: 'الأسبوع الحالي', from: iso(sun), to: iso(add(sun, 4)), pfrom: iso(add(sun, -7)), pto: iso(add(sun, -3)), pname: 'الأسبوع السابق' };
      if (kind === 'pweek') return { title: 'التقرير الأسبوعي', sub: 'الأسبوع الماضي', from: iso(add(sun, -7)), to: iso(add(sun, -3)), pfrom: iso(add(sun, -14)), pto: iso(add(sun, -10)), pname: 'الأسبوع الذي قبله' };
      var y = t0.getFullYear(), mo = t0.getMonth() - (kind === 'pmonth' ? 1 : 0);
      var a = new Date(y, mo, 1), b = new Date(y, mo + 1, 0), pa = new Date(y, mo - 1, 1), pb = new Date(y, mo, 0);
      return { title: 'التقرير الشهري', sub: 'شهر ' + MONTHS[a.getMonth()] + ' ' + a.getFullYear(), from: iso(a), to: iso(b), pfrom: iso(pa), pto: iso(pb), pname: 'شهر ' + MONTHS[pa.getMonth()] };
    }
    function custom(f, t) {
      var a = new Date(f), b = new Date(t), n = Math.round((b - a) / 864e5) + 1;
      return { title: 'تقرير أداء الفترة', sub: 'من ' + fmt(f) + ' إلى ' + fmt(t), from: f, to: t, pfrom: iso(add(new Date(a.getFullYear(), a.getMonth(), a.getDate()), -n)), pto: iso(add(new Date(a.getFullYear(), a.getMonth(), a.getDate()), -1)), pname: 'الفترة السابقة بنفس الطول' };
    }
    var kind = get('perfKind', 'week'), R = kind === 'custom' ? null : range(kind);
    var tabs = [['week', 'هذا الأسبوع'], ['pweek', 'الأسبوع الماضي'], ['month', 'هذا الشهر'], ['pmonth', 'الشهر الماضي'], ['custom', 'فترة مخصصة']];
    h('<div class="noprint"><button class="back" data-go="#/home">→ الرئيسية</button>' +
      '<div class="ptabs">' + tabs.map(function (x) { return '<button class="btn small ' + (x[0] === kind ? '' : 'ghost') + '" data-k="' + x[0] + '">' + x[1] + '</button>'; }).join('') + '</div>' +
      '<div class="pcustom ' + (kind === 'custom' ? '' : 'hidden') + '"><label>من <input type="date" id="pf" value="' + iso(add(t0, -30)) + '"></label><label>إلى <input type="date" id="pt" value="' + iso(t0) + '"></label><button class="btn small" id="pgo">عرض</button></div>' +
      '<div class="vtools"><button class="btn small ghost" id="pprint">🖨️ طباعة / حفظ PDF</button> <button class="btn small" id="petec">📁 حفظ PDF في مجلد هيئة التقويم</button></div></div><div id="pbody"></div>');
    Array.prototype.forEach.call($app.querySelectorAll('.ptabs [data-k]'), function (b) {
      b.onclick = function () { set('perfKind', b.getAttribute('data-k')); viewReport(); };
    });
    document.getElementById('pprint').onclick = function () { window.print(); };
    var CUR = R;
    document.getElementById('petec').onclick = function () {
      if (!CUR) { toast('اعرض التقرير أولاً'); return; }
      var b = this; b.disabled = true; b.textContent = '⏳ جارٍ إنشاء PDF…';
      api('etecPdf', { from: CUR.from, to: CUR.to, pfrom: CUR.pfrom, pto: CUR.pto, title: CUR.title, sub: CUR.sub, pname: CUR.pname }, 240000).then(function (r) {
        b.disabled = false; b.textContent = '📁 حفظ PDF في مجلد هيئة التقويم';
        toast('✓ حُفظ «' + r.name + '» في مجلد هيئة التقويم', 7000); window.open(r.url, '_blank', 'noopener');
      }).catch(function (e) { b.disabled = false; b.textContent = '📁 حفظ PDF في مجلد هيئة التقويم'; if (e.auth) return logout(true); toast(e.message, 7000); });
    };
    var go = document.getElementById('pgo');
    if (go) go.onclick = function () {
      var f = document.getElementById('pf').value, t = document.getElementById('pt').value;
      if (!f || !t || f > t) { toast('اختر تاريخ بداية ونهاية صحيحين'); return; }
      CUR = custom(f, t); load(CUR);
    };
    if (R) load(R); else document.getElementById('pbody').innerHTML = '<div class="infoline">اختر تاريخ البداية والنهاية ثم اضغط «عرض».</div>';

    function load(R) {
      var box = document.getElementById('pbody');
      box.innerHTML = '<div class="loading">جارٍ إعداد التقرير… (قد يستغرق 20 ثانية)</div>';
      api('perf', { from: R.from, to: R.to, pfrom: R.pfrom, pto: R.pto }, 120000).then(function (j) {
        if (!document.getElementById('pbody')) return;
        draw(R, j.cur, j.prev);
      }).catch(function (e) {
        if (e.auth) return logout(true);
        var b = document.getElementById('pbody'); if (b) b.innerHTML = '<div class="err">' + esc(e.net ? 'تعذر الاتصال، حاول مرة أخرى' : e.message) + '</div>';
      });
    }
    function num(v, pct) { return v === null || v === undefined ? '—' : (pct ? v + '%' : String(v)); }
    function delta(c, p, goodUp, pct) {
      if (c === null || p === null || p === undefined || c === undefined) return '';
      var d = Math.round((c - p) * 10) / 10; if (!d) return '<i class="dl eq">= بدون تغيير</i>';
      var good = goodUp ? d > 0 : d < 0;
      return '<i class="dl ' + (good ? 'up' : 'down') + '">' + (d > 0 ? '▲ ' : '▼ ') + Math.abs(d) + (pct ? '%' : '') + '</i>';
    }
    function kpi(label, c, p, goodUp, pct) {
      return '<div class="pk"><span>' + esc(label) + '</span><b dir="ltr">' + num(c, pct) + '</b>' + delta(c, p, goodUp, pct) + '</div>';
    }
    function tbl(head, rows) {
      if (!rows.length) return '<div class="infoline">لا توجد بيانات في هذه الفترة</div>';
      return '<div class="repwrap"><table class="rept"><thead><tr>' + head.map(function (x) { return '<th>' + esc(x) + '</th>'; }).join('') + '</tr></thead><tbody>' +
        rows.map(function (r) { return '<tr>' + r.map(function (x) { return '<td>' + x + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div>';
    }
    function name(k) { return esc(String(k).replace(/^\S+\s*-\s*/, '')); }
    function cls(k) { return esc(String(k).split(' - ')[0]); }
    function draw(R, c, p) {
      p = p || {};
      var pb = p.beh || {}, pt = p.teach || {}, pv = p.viol || {};
      var DAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
      var html = '<div class="rep perf"><div class="rephead"><img src="icons/icon-512.png" alt=""><div><b>مدارس الأمجاد العالمية</b><span>AL-AMJAD INTERNATIONAL SCHOOLS</span><i>Learning for the life</i></div><em class="conf" style="color:#1A9BD7">وكالة شؤون الطلاب<br>قسم البنين</em></div>' +
        '<div class="reptitle">' + esc(R.title) + ' – ' + esc(R.sub) + '</div>' +
        '<div class="repsub">الفترة: من ' + fmt(c.from) + ' إلى ' + fmt(c.to) + '  |  أيام الدراسة المرصودة: ' + c.schoolDays + '  |  عدد الطلاب: ' + c.students + '  |  المقارنة مع: ' + esc(R.pname) + '</div>';
      if (!c.schoolDays) html += '<div class="warnbox">لا يوجد رصد غياب في هذه الفترة بعد.</div>';
      html += '<div class="repbar">أولاً: الملخص العام</div><div class="pks">' +
        kpi('نسبة حضور الطلاب', c.attendance, p.attendance, true, true) +
        kpi('أيام غياب (يوم كامل)', c.absDays, p.absDays, false) +
        kpi('غياب عن حصص (طالب/يوم)', c.partial, p.partial, false) +
        kpi('حالات التأخر', c.lates, p.lates, false) +
        kpi('طلاب غابوا 3 أيام فأكثر', c.chronic, p.chronic, false) +
        kpi('التزام المعلمين بالرصد', c.teach.rate, pt.rate, true, true) +
        kpi('المشكلات السلوكية', c.beh.problems, pb.problems, false) +
        kpi('السلوك المتميز', c.beh.distinct, pb.distinct, true) +
        kpi('مخالفات المعلمين', c.viol.n, pv.n, false) + '</div>';
      html += '<div class="repbar">ثانياً: الحضور حسب الفصل</div>' + tbl(['الفصل', 'الطلاب', 'أيام الغياب', 'غياب عن حصص', 'التأخر', 'نسبة الحضور'],
        c.classes.map(function (x) {
          var pc = (p.classes || []).filter(function (y) { return y.c === x.c; })[0];
          return [esc(x.c), x.n, x.abs, x.partial, x.late, '<b>' + num(x.rate, true) + '</b> ' + delta(x.rate, pc ? pc.rate : null, true, true)];
        }));
      var mx = Math.max.apply(null, c.daily.map(function (x) { return x.abs; }).concat([1]));
      html += '<div class="repbar">ثالثاً: الغياب اليومي</div>' + (c.daily.length ? '<div class="bars">' + c.daily.map(function (x) {
        var pp = x.d.split('-'), wd = DAYS[new Date(+pp[0], +pp[1] - 1, +pp[2]).getDay()];
        return '<div class="bar"><span>' + wd + ' ' + pp[2] + '/' + pp[1] + (x.d === iso(t0) ? ' (حتى الآن)' : '') + '</span><div><i style="width:' + Math.round(100 * x.abs / mx) + '%"></i></div><b>' + x.abs + ' غائب · ' + num(x.rate, true) + '</b></div>';
      }).join('') + '</div>' : '<div class="infoline">لا توجد بيانات</div>');
      html += '<div class="repbar">رابعاً: الطلاب الأكثر غياباً</div>' + tbl(['الطالب', 'الصف', 'أيام الغياب', 'غياب عن حصص', 'التأخر'],
        c.top.map(function (x) { return [name(x.s), cls(x.s), '<b>' + x.abs + '</b>', x.partial, x.late]; }));
      html += '<div class="repbar">خامساً: التزام المعلمين برصد الغياب</div>' +
        (c.teach.days ? '<div class="repsub">محسوب على ' + c.teach.days + ' يوم رُصد من التطبيق (الأيام المُدخلة من السجل الورقي واليوم الجاري لا تدخل): ' + c.teach.rec + ' حصة مرصودة من ' + c.teach.sched + '</div>' +
          tbl(['المعلم', 'حصص الجدول', 'الحصص المرصودة', 'لم تُرصد', 'نسبة الالتزام'], c.teach.list.map(function (x) {
            return [esc(x.t), x.sched, x.rec, x.sched - x.rec ? '<b class="neg">' + (x.sched - x.rec) + '</b>' : '0', '<b>' + x.rate + '%</b>'];
          })) : '<div class="infoline">لا توجد أيام مرصودة من التطبيق في هذه الفترة</div>');
      var b = c.beh;
      html += '<div class="repbar">سادساً: السلوك</div><div class="pks">' +
        kpi('د1', b.deg[0], (pb.deg || [])[0], false) + kpi('د2', b.deg[1], (pb.deg || [])[1], false) + kpi('د3', b.deg[2], (pb.deg || [])[2], false) +
        kpi('د4', b.deg[3], (pb.deg || [])[3], false) + kpi('د5', b.deg[4], (pb.deg || [])[4], false) +
        kpi('حالات مفتوحة', b.open, pb.open, false) + kpi('إحالات للموجه/اللجنة', b.referred, pb.referred, false) + kpi('درجات محسومة', b.deducted, pb.deducted, false) + kpi('ملاحظات عامة', b.notes, pb.notes, false) + '</div>' +
        (b.top.length ? '<div class="repsub">الطلاب الأكثر مشكلات في الفترة</div>' + tbl(['الطالب', 'الصف', 'عدد المشكلات'], b.top.map(function (x) { return [name(x.s), cls(x.s), x.n]; })) : '');
      html += '<div class="repbar">سابعاً: متابعة المعلمين</div><div class="pks">' + kpi('مخالفات مرصودة', c.viol.n, pv.n, false) + kpi('اتُّخذ فيها قرار', c.viol.decided, pv.decided, true) + '</div>' +
        (c.viol.list.length ? tbl(['المعلم', 'عدد المخالفات'], c.viol.list.map(function (x) { return [esc(x.t), x.n]; })) : '');
      var s = c.staff, ps = p.staff || {};
      if (s) html += '<div class="repbar">ثامناً: الانضباط الوظيفي والمناوبة والزيارات</div><div class="pks">' +
        kpi('انضباط المعلمين في الحضور للدوام', s.attRate, ps.attRate, true, true) + kpi('تأخر عن الدوام', s.attLate, ps.attLate, false) + kpi('غياب عن الدوام', s.attAbs, ps.attAbs, false) +
        kpi('الالتزام بالمناوبة والإشراف والطابور', s.dutyRate, ps.dutyRate, true, true) + kpi('زيارات صفية منفذة', s.visits, ps.visits, true) + kpi('متوسط تقييم الزيارات', s.visAvg, ps.visAvg, true, true) + kpi('استئذانات معتمدة', s.lvN, ps.lvN, false) + kpi('ساعات الاستئذان', s.lvHrs, ps.lvHrs, false) + '</div>' +
        tbl(['المهمة', 'ملتزم', 'متأخر', 'غير موجود', 'نسبة الالتزام'], s.types.filter(function (x) { return x.here + x.late + x.absent; }).map(function (x) { return [esc(x.type), x.here, x.late, x.absent, '<b>' + num(x.rate, true) + '</b>']; })) +
        (s.people.length ? '<div class="repsub">المعلمون غير الملتزمين في الفترة</div>' + tbl(['المعلم', 'تأخر', 'عدم حضور'], s.people.map(function (x) { return [esc(x.t), x.late, x.absent]; })) : '') +
        ((s.lvPeople || []).length ? '<div class="repsub">استئذانات المعلمين المعتمدة في الفترة</div>' + tbl(['المعلم', 'عدد الاستئذانات', 'المدة (ساعة)', 'تأخر عن العودة'], s.lvPeople.map(function (x) { return [esc(x.t), x.n, Math.round(x.mins / 6) / 10, x.late || 0]; })) : '');
      html += '<div class="repsub" style="margin-top:14px">أُعدّ التقرير آلياً من سجلات الغياب والسلوك ومتابعة المعلمين بتاريخ ' + fmt(iso(rNow())) + ' – الأسهم الخضراء تحسّن والحمراء تراجع مقارنة بـ' + esc(R.pname) + '.</div></div>';
      document.getElementById('pbody').innerHTML = html;
    }
  }

  // ---------- حصص الانتظار ----------
  // ---------- سجل حصص الانتظار (للزيارات والشواهد): من ورقة «حصص الانتظار» مع وقت رصد المنتظر للغياب ----------
  function subLogSum(L) {
    var by = {}, ab = {}, days = {}, o = { ok: 0, rec: 0, none: 0, can: 0, fut: 0 };
    L.forEach(function (x) {
      o[x.st]++;
      if (x.st === 'ok') { days[x.date] = 1; if (x.rec) o.rec++; (by[x.sub] = by[x.sub] || { n: 0, last: '' }).n++; if (x.date > by[x.sub].last) by[x.sub].last = x.date; }
      if (x.st === 'ok' || x.st === 'none') ab[x.t] = (ab[x.t] || 0) + 1;
    });
    o.days = Object.keys(days).length; o.cov = o.ok + o.none ? Math.round(o.ok * 100 / (o.ok + o.none)) : null; o.recp = o.ok ? Math.round(o.rec * 100 / o.ok) : null;
    o.by = Object.keys(by).map(function (t) { return { t: t, n: by[t].n, last: by[t].last }; }).sort(function (a, b) { return b.n - a.n || a.t.localeCompare(b.t, 'ar'); });
    o.ab = Object.keys(ab).map(function (t) { return { t: t, n: ab[t] }; }).sort(function (a, b) { return b.n - a.n || a.t.localeCompare(b.t, 'ar'); });
    return o;
  }
  function subLogSt(x) { return x.st === 'can' ? 'ملغاة – عاد المعلم' : x.st === 'none' ? 'لم يُسند' : x.st === 'fut' ? 'قادمة' : 'مسندة'; }
  function viewSubLog() {
    var J = null, $ = function (id) { return document.getElementById(id); }, f = function (d) { return String(d || '').split('-').reverse().join('/'); };
    h('<button class="back" data-go="#/home">→ الرئيسية</button><h1>📚 سجل حصص الانتظار</h1>' +
      '<div class="card"><div style="display:flex;gap:10px;flex-wrap:wrap;align-items:end"><label>من تاريخ <input type="date" id="qf"></label><label>إلى تاريخ <input type="date" id="qt" value="' + todayISO() + '"></label>' +
      '<label>المعلم <select id="qm"><option value="">كل المعلمين</option></select></label></div>' +
      '<label style="display:block;margin-top:8px"><input type="checkbox" id="qc"> إظهار الحصص الملغاة (عاد المعلم)</label>' +
      '<label style="display:block;margin-top:4px"><input type="checkbox" id="qs" checked> خانة توقيع المعلم المنتظر في الطباعة</label>' +
      '<div class="vtools" style="margin-top:8px"><button class="btn" id="qgo">عرض</button><button class="btn ghost" id="qp" disabled>🖨️ طباعة / PDF</button></div></div><div id="qb"><div class="loading">جارٍ التحميل…</div></div>');
    var rows = function () { var m = $('qm').value, c = $('qc').checked; return J ? J.list.filter(function (x) { return (c || x.st !== 'can') && (!m || x.t === m || x.sub === m); }) : []; };
    var draw = function () {
      if (!J || !$('qb')) return;
      var L = rows(), S = subLogSum(L), k = function (v, t) { return '<div class="card" style="flex:1;min-width:105px;text-align:center;margin:0;padding:10px"><b style="font-size:22px;color:#1A9BD7">' + v + '</b><div class="muted" style="font-size:12px">' + t + '</div></div>'; };
      $('qp').disabled = !L.length;
      if (!L.length) { $('qb').innerHTML = '<div class="okbox">لا توجد حصص انتظار مسجّلة في هذه الفترة.</div>'; return; }
      $('qb').innerHTML = '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px">' + k(S.ok, 'حصة انتظار مسندة') + k(S.days, 'يوم دراسي') + k(S.cov == null ? '—' : S.cov + '%', 'نسبة التغطية') + k(S.recp == null ? '—' : S.recp + '%', 'رُصد غيابها') + '</div>' +
        '<div class="card"><div class="tscroll" style="overflow-x:auto"><table class="vt" style="width:100%;font-size:13px;font-weight:400;border-spacing:8px 6px"><thead><tr><th>التاريخ</th><th>الحصة</th><th>الفصل</th><th>المادة</th><th>المعلم الغائب</th><th>المعلم المنتظر</th><th>الحالة</th><th>رصد الغياب</th></tr></thead><tbody>' +
        L.slice().reverse().map(function (x) { return '<tr><td>' + esc(x.day) + '<br>' + esc(f(x.date)) + '</td><td>' + esc(x.p) + '</td><td>' + esc(x.c) + '</td><td>' + esc(x.s) + '</td><td>' + esc(x.t) + '</td><td><b>' + esc(x.sub || '—') + '</b></td><td>' + subLogSt(x) + '</td><td>' + (x.rec ? '✓ ' + esc(x.rec) : '—') + '</td></tr>'; }).join('') + '</tbody></table></div></div>' +
        (S.by.length ? '<div class="card"><b>عدد حصص الانتظار لكل معلم</b><div class="tscroll" style="overflow-x:auto"><table class="vt" style="width:100%;font-size:13px;font-weight:400;border-spacing:8px 6px"><thead><tr><th>المعلم المنتظر</th><th>عدد الحصص</th><th>آخر حصة</th></tr></thead><tbody>' + S.by.map(function (x) { return '<tr><td>' + esc(x.t) + '</td><td>' + x.n + '</td><td>' + esc(f(x.last)) + '</td></tr>'; }).join('') + '</tbody></table></div></div>' : '');
    };
    var load = function () {
      $('qb').innerHTML = '<div class="loading">جارٍ التحميل…</div>'; $('qp').disabled = true;
      api('subLog', { from: $('qf').value, to: $('qt').value }, 60000).then(function (j) {
        if (!$('qb')) return; J = j; $('qf').value = j.from; $('qt').value = j.to;
        var cur = $('qm').value, T = {}; j.list.forEach(function (x) { T[x.t] = 1; if (x.sub) T[x.sub] = 1; });
        $('qm').innerHTML = '<option value="">كل المعلمين</option>' + Object.keys(T).sort(function (a, b) { return a.localeCompare(b, 'ar'); }).map(function (t) { return '<option' + (t === cur ? ' selected' : '') + '>' + esc(t) + '</option>'; }).join('');
        draw();
      }).catch(function (e) { if (e.auth) return logout(true); if ($('qb')) $('qb').innerHTML = '<div class="err">' + esc(e.message) + '</div>'; });
    };
    $('qgo').onclick = load; $('qm').onchange = draw; $('qc').onchange = draw;
    $('qp').onclick = function () { subLogPrint(J, rows(), $('qs').checked, $('qm').value); };
    load();
  }
  function logoData(base) { // الشعار مضمّن في المستند حتى يظهر دائماً في الطباعة
    try { var im = document.querySelector('.topbar .logo'), c = document.createElement('canvas'); if (!im.naturalWidth) throw 0; c.width = im.naturalWidth; c.height = im.naturalHeight; c.getContext('2d').drawImage(im, 0, 0); return c.toDataURL('image/png'); }
    catch (e) { return base + 'icons/logo.png'; }
  }
  function subLogPrint(J, L, sig, who) {
    var w = window.open('', '_blank'); if (!w) return toast('اسمح بالنوافذ المنبثقة للطباعة', 6000);
    var base = location.href.split('#')[0].split('?')[0].replace(/[^\/]*$/, ''), S = subLogSum(L), f = function (d) { return String(d).split('-').reverse().join('/'); };
    var H = ['م', 'اليوم والتاريخ', 'الحصة', 'الفصل', 'المادة', 'المعلم الغائب', 'المعلم المنتظر', 'الحالة', 'وقت رصد الغياب', 'اعتمده'].concat(sig ? ['توقيع المنتظر'] : []);
    w.document.write('<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>سجل حصص الانتظار</title><style>@page{size:A4 landscape;margin:10mm}body{font-family:Tahoma,Arial,sans-serif;color:#1f2a33;margin:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}' +
      '.hd{display:flex;align-items:center;gap:12px;border-bottom:3px solid #1A9BD7;padding-bottom:8px}.hd img{width:64px;height:64px;object-fit:contain}.ar{color:#1A9BD7;font-weight:bold;font-size:19px}.en{color:#1A9BD7;font-size:11px;font-family:Arial}.box{background:#8DB56B;color:#fff;font-weight:bold;padding:1px 6px;border-radius:3px}.tg{color:#8DB56B;font-style:italic;font-family:Arial;font-size:11px}' +
      'h1{text-align:center;color:#0b4f72;font-size:20px;margin:10px 0 2px}h2{font-size:14px;color:#3d6b22;margin:14px 0 4px}.sub{text-align:center;font-size:12px;margin-bottom:8px}table{border-collapse:collapse;width:100%}thead{display:table-header-group}tr{page-break-inside:avoid}td,th{border:1px solid #9aa;padding:4px 5px;font-size:11px;vertical-align:middle;text-align:start}th{background:#8DB56B;color:#fff}.k td{text-align:center;font-size:12px}.k b{font-size:15px;color:#0b4f72}.two{display:flex;gap:16px;align-items:flex-start;page-break-inside:avoid}.two>div{flex:1}.sg{display:flex;justify-content:space-around;margin-top:24px;font-size:13px;text-align:center;page-break-inside:avoid}</style></head><body>' +
      '<div class="hd"><img src="' + logoData(base) + '" alt=""><div><div class="ar">مدارس الأمجاد العالمية – قسم البنين</div><div class="en"><span class="box">AL-AMJAD</span> AL-AMJAD INTERNATIONAL SCHOOLS</div><div class="tg">Learning for the life</div></div><div style="margin-inline-start:auto;font-size:12px;color:#3d6b22;font-weight:bold">وكالة شؤون المعلمين</div></div>' +
      '<h1>سجل حصص الانتظار</h1><div class="sub">العام الدراسي 2026/2027 · الفترة: من ' + f(J.from) + ' إلى ' + f(J.to) + (who ? ' · المعلم: ' + esc(who) : '') + ' · تاريخ الإصدار: ' + f(todayISO()) + '</div>' +
      '<table class="k"><tr><td><b>' + S.ok + '</b><br>حصة انتظار مسندة</td><td><b>' + S.days + '</b><br>يوم دراسي</td><td><b>' + (S.cov == null ? '—' : S.cov + '%') + '</b><br>نسبة التغطية</td><td><b>' + S.rec + '</b><br>حصة رُصد غيابها</td></tr></table>' +
      '<h2>تفصيل الحصص</h2><table><thead><tr>' + H.map(function (t) { return '<th>' + t + '</th>'; }).join('') + '</tr></thead><tbody>' +
      L.map(function (x, i) { return '<tr>' + [i + 1, esc(x.day) + ' ' + f(x.date), esc(x.p), esc(x.c), esc(x.s), esc(x.t), esc(x.sub || '—'), subLogSt(x), esc(x.rec || '—'), esc(x.by)].map(function (v) { return '<td>' + v + '</td>'; }).join('') + (sig ? '<td style="width:95px;height:24px"></td>' : '') + '</tr>'; }).join('') + '</tbody></table>' +
      '<div class="two"><div><h2>عدد الحصص لكل معلم منتظر</h2><table><tr><th>المعلم</th><th>عدد الحصص</th></tr>' + S.by.map(function (x) { return '<tr><td>' + esc(x.t) + '</td><td>' + x.n + '</td></tr>'; }).join('') + '</table></div>' +
      '<div><h2>عدد حصص الغياب لكل معلم غائب</h2><table><tr><th>المعلم</th><th>عدد الحصص</th></tr>' + S.ab.map(function (x) { return '<tr><td>' + esc(x.t) + '</td><td>' + x.n + '</td></tr>'; }).join('') + '</table></div></div>' +
      '<div class="sg"><div>وكيل شؤون المعلمين<br><br>..........................</div><div>مدير الأقسام<br><br>..........................</div></div></body></html>');
    w.document.close(); setTimeout(function () { try { w.focus(); w.print(); } catch (e) {} }, 1200);
  }

  // ---------- الاختبارات النهائية – لجنة التحكم والضبط (للإدارة ورئيس اللجنة فقط) ----------
  function exD(iso) { return String(iso).split('-').reverse().join('/'); }
  function exGroup(d) { var K = {}; d.rows.forEach(function (r) { var o = K[r.c] = K[r.c] || { r: r, f: {} }; (o.f[r.p] = o.f[r.p] || []).push(r); }); return K; }
  function exNames(L) { return (L || []).map(function (r) { return r.t ? esc(r.t) : '<span style="color:#c0392b">نقص</span>'; }).join('<br>') || '—'; }
  function exWaText(J, d, t) {
    var L = d.rows.filter(function (r) { return r.t === t; });
    return 'السلام عليكم أ. ' + t + '\nلجنتك في اختبارات الفصل الدراسي الأول – ' + d.day + ' ' + exD(d.iso) + ':\n' +
      L.map(function (r) { return '• لجنة ' + r.c + (r.room ? ' (' + r.room + ')' : '') + ' – ' + (d.time.all || '') + ' – ' + r.subj; }).join('\n') +
      '\nمدة الاختبار ' + (J.min || 120) + ' دقيقة (' + (d.time.all || '') + ')، وفي كل لجنة مراقبان طوال الاختبار. نأمل الحضور قبل البداية بعشر دقائق والتوقيع على كشف المراقبة.\nلجنة التحكم والضبط – مدارس الأمجاد العالمية';
  }
  function viewExams() {
    var J = null, sel = '', tab = 'day', $ = function (id) { return document.getElementById(id); };
    h('<button class="back" data-go="#/home">→ الرئيسية</button><h1>📝 الاختبارات النهائية</h1><div id="exb"><div class="loading">جارٍ التحميل…</div></div>');
    var dayCard = function (d, wa) {
      var K = exGroup(d), keys = Object.keys(K).sort(function (a, b) { return a - b; });
      var names = []; d.rows.forEach(function (r) { if (r.t && names.indexOf(r.t) < 0) names.push(r.t); });
      var short = d.rows.filter(function (r) { return !r.t; }).length;
      return '<div class="card"><b>' + esc(d.day) + ' ' + esc(exD(d.iso)) + '</b><div class="muted" style="font-size:13px">' +
        'الصفوف 4–8: ' + esc(d.g1 || 'لا اختبار') + ' · الصفوف 9–12: ' + esc(d.g2 || 'لا اختبار') +
        '<br>زمن الاختبار: ' + esc(d.time.all || '') + ' (' + (J.min || 120) + ' دقيقة) · مراقبان في كل لجنة طوال الاختبار</div>' +
        (short ? '<div class="chip" style="margin-top:6px;background:#fdecea;color:#c0392b">نقص ' + short + ' مراقب – عدّله في الملف ثم «إصدار PDF جديد»</div>' : '') +
        (keys.length ? '<div class="tscroll" style="overflow-x:auto"><table class="vt" style="width:100%;font-size:13px;font-weight:400;border-spacing:8px 6px"><thead><tr><th>اللجنة</th><th>الصفوف</th><th>الطلاب</th><th>المادة</th><th>المراقبان</th></tr></thead><tbody>' +
          keys.map(function (k) { var x = K[k], r = x.r; return '<tr><td><b>' + esc(k) + '</b>' + (r.room ? '<br><span class="muted">' + esc(r.room) + '</span>' : '') + '</td><td>' + esc(r.grades.join('، ')) + '</td><td>' + esc(r.n) + '</td><td>' + esc(r.subj) + '</td><td>' + exNames(x.f[1]) + '</td></tr>'; }).join('') + '</tbody></table></div>' : '<p class="muted">لا لجان في هذا اليوم.</p>') +
        (d.rows.some(function (r) { return r.t && r.note; }) ? '<div style="margin-top:6px;font-size:13px;background:#fff8e6;border-radius:8px;padding:6px 8px"><b>ملاحظات:</b><br>' + d.rows.filter(function (r) { return r.t && r.note; }).map(function (r) { return '• لجنة ' + esc(r.c) + ' – ' + esc(r.t) + ': ' + esc(r.note); }).join('<br>') + '</div>' : '') +
        (wa && names.length ? '<details style="margin-top:8px"><summary><b>📲 إبلاغ المراقبين عبر واتساب (' + names.length + ')</b></summary><div class="muted" style="font-size:12px;margin:4px 0">اضغط اسم المعلم ثم «إرسال» في واتساب (مجاني).</div><div class="vtools" style="flex-wrap:wrap">' +
          names.map(function (t) { var ph = (J.ph || {})[t]; return ph ? '<a class="btn small ghost" style="border-color:#25D366;color:#128C7E" target="_blank" rel="noopener" href="https://wa.me/' + esc(ph) + '?text=' + encodeURIComponent(exWaText(J, d, t)) + '">' + esc(t) + '</a>' : '<span class="btn small ghost" style="opacity:.5">' + esc(t) + ' (لا جوال)</span>'; }).join('') + '</div></details>' : '') + '</div>';
    };
    var draw = function () {
      if (!J || !$('exb')) return;
      var mg = J.role === 'mgr' || J.role === 'head', html = '<div class="card"><div class="muted" style="font-size:13px">رئيس لجنة التحكم والضبط: <b>' + esc(J.head) + '</b> · الأعضاء: ' + esc(J.ctrl.join('، ')) + '<br>المشرفون اليوميون: ' + esc(J.sup.join('، ')) +
        '<br>مراقبان (معلمان) إلزاماً في كل لجنة طوال الاختبار (لجنة 7 مراقب واحد). لجان الابتدائي (8–10) عن بُعد.<br>🔒 هذا القسم للوكيل والمشرف والمدير ورئيس لجنة التحكم والضبط فقط.</div>' +
        (J.saved ? '<div class="chip ok" style="margin-top:6px">✓ التوزيع معتمد' + (J.pdfAt ? ' · آخر PDF: ' + esc(J.pdfAt) : '') + '</div>' : '<div class="chip" style="margin-top:6px;background:#fff3cd">مسودة تلقائية – لم يُعتمد بعد</div>') +
        '<div class="vtools" style="margin-top:8px;flex-wrap:wrap">' + (mg ? '<button class="btn" id="exsave">' + (J.saved ? '🔄 إعادة التوزيع واعتماده' : '✅ اعتماد التوزيع') + '</button>' : '') +
        (J.pdf ? '<a class="btn" target="_blank" rel="noopener" href="' + esc(J.pdf) + '">📄 PDF المعتمد (للتوقيع والأرشفة)</a>' : '') +
        (J.saved && mg ? '<button class="btn ghost" id="expdf">🔄 إصدار PDF جديد</button>' : '') +
        '<button class="btn ghost" id="exprint">🖨️ طباعة سريعة</button>' + (J.saved && mg ? '<button class="btn ghost" id="exmail">📧 إرسال لجان اليوم المختار بالبريد</button>' : '') +
        (J.url ? '<a class="btn ghost" target="_blank" rel="noopener" href="' + esc(J.url) + '">📄 الملف (للتعديل اليدوي)</a>' : '') + '</div></div>' +
        '<div class="vtools" style="flex-wrap:wrap;margin-bottom:8px"><button class="btn small' + (tab === 'day' ? '' : ' ghost') + '" data-tab="day">التوزيع اليومي</button><button class="btn small' + (tab === 'all' ? '' : ' ghost') + '" data-tab="all">كل الأيام</button><button class="btn small' + (tab === 'com' ? '' : ' ghost') + '" data-tab="com">اللجان والطلاب</button><button class="btn small' + (tab === 'load' ? '' : ' ghost') + '" data-tab="load">عدد مرات المراقبة</button></div>';
      if (tab === 'day') html += '<div class="vtools" style="flex-wrap:wrap;margin-bottom:8px">' + J.days.map(function (d) { return '<button class="btn small' + (d.iso === sel ? '' : ' ghost') + '" data-d="' + d.iso + '">' + esc(d.day) + ' ' + esc(exD(d.iso).slice(0, 5)) + '</button>'; }).join('') + '</div>' + dayCard(J.days.filter(function (d) { return d.iso === sel; })[0] || J.days[0], true);
      if (tab === 'all') html += J.days.map(function (d) { return dayCard(d, false); }).join('');
      if (tab === 'com') html += J.committees.map(function (c) { return '<details class="card"><summary><b>لجنة ' + c.no + '</b> – الصفوف ' + esc(c.grades.join('، ')) + ' – ' + c.n + ' طالباً' + (c.remote ? ' (ابتدائي – عن بُعد)' : '') + (c.room ? ' – ' + esc(c.room) : '') + '</summary>' +
        (c.st ? '<div class="tscroll" style="overflow-x:auto"><table class="vt" style="width:100%;font-size:13px;font-weight:400"><thead><tr><th>رقم الجلوس</th><th>الطالب</th><th>الصف</th></tr></thead><tbody>' + c.st.map(function (s) { return '<tr><td>' + esc(s.seat) + '</td><td>' + esc(s.n) + '</td><td>' + esc(s.g) + '</td></tr>'; }).join('') + '</tbody></table></div>' : '') + '</details>'; }).join('');
      if (tab === 'load') { var L = {}; J.days.forEach(function (d) { d.rows.forEach(function (r) { if (r.t) L[r.t] = (L[r.t] || 0) + 1; }); });
        html += '<div class="card"><div class="muted" style="font-size:12px">المرة = اختبار كامل (120 دقيقة).</div><table class="vt" style="width:100%;font-size:13px;font-weight:400"><thead><tr><th>المراقب</th><th>عدد المرات</th></tr></thead><tbody>' + Object.keys(L).sort(function (a, b) { return L[b] - L[a] || a.localeCompare(b, 'ar'); }).map(function (t) { return '<tr><td>' + esc(t) + '</td><td>' + L[t] + '</td></tr>'; }).join('') + '</tbody></table></div>'; }
      $('exb').innerHTML = html;
      Array.prototype.forEach.call(document.querySelectorAll('#exb [data-d]'), function (b) { b.onclick = function () { sel = b.getAttribute('data-d'); draw(); }; });
      Array.prototype.forEach.call(document.querySelectorAll('#exb [data-tab]'), function (b) { b.onclick = function () { tab = b.getAttribute('data-tab'); draw(); }; });
      if ($('exsave')) $('exsave').onclick = function () {
        if (!confirm(J.saved ? 'إعادة التوزيع تحذف التوزيع المعتمد والتعديلات اليدوية عليه. متابعة؟' : 'اعتماد التوزيع التلقائي وإصدار PDF للتوقيع؟')) return;
        $('exsave').disabled = true; toast('⏳ جارٍ التوزيع وإصدار PDF المعتمد…', 60000);
        var win = window.open('', '_blank'); try { win.document.write('<p dir="rtl" style="font-family:Tahoma;padding:30px">⏳ جارٍ إصدار PDF المعتمد للتوقيع…</p>'); } catch (x) {}
        api('exSave', {}, 180000).then(function (j) {
          toast('✓ اعتُمد التوزيع (' + j.n + ' مراقبة)' + (j.short ? ' – نقص ' + j.short : '') + (j.pdf ? ' وصدر PDF للطباعة والتوقيع' : ''), 8000);
          if (j.pdf && win) win.location.href = j.pdf; else if (win) win.close();
          load();
        }).catch(function (e) { if (win) win.close(); if (e.auth) return logout(true); toast('⚠️ ' + e.message, 8000); if ($('exsave')) $('exsave').disabled = false; });
      };
      if ($('expdf')) $('expdf').onclick = function () {
        $('expdf').disabled = true; toast('⏳ جارٍ إصدار PDF…', 60000);
        var win = window.open('', '_blank'); try { win.document.write('<p dir="rtl" style="font-family:Tahoma;padding:30px">⏳ جارٍ إصدار PDF…</p>'); } catch (x) {}
        api('exPdf', {}, 180000).then(function (j) { toast('✓ صدر PDF جديد بآخر تعديلات الملف', 6000); if (win) win.location.href = j.pdf; load(); })
          .catch(function (e) { if (win) win.close(); toast('⚠️ ' + e.message, 8000); if ($('expdf')) $('expdf').disabled = false; });
      };
      if ($('exmail')) $('exmail').onclick = function () {
        var d = J.days.filter(function (x) { return x.iso === sel; })[0] || J.days[0];
        if (!confirm('إرسال لجان يوم ' + d.day + ' ' + exD(d.iso) + ' لكل مراقب بالبريد؟')) return;
        api('exMail', { date: d.iso }, 120000).then(function (j) { toast('✓ أُرسل إلى ' + j.sent + ' مراقباً' + (j.miss && j.miss.length ? ' – بلا بريد: ' + j.miss.join('، ') : ''), 8000); }).catch(function (e) { toast('⚠️ ' + e.message, 8000); });
      };
      if ($('exprint')) $('exprint').onclick = function () { exPrint(J, tab === 'day' ? J.days.filter(function (d) { return d.iso === sel; }) : J.days); };
    };
    var load = function () {
      api('exGet', {}, 90000).then(function (j) {
        J = j; var t = todayISO(); if (!sel) sel = (j.days.filter(function (d) { return d.iso >= t; })[0] || j.days[0]).iso; draw();
      }).catch(function (e) { if (e.auth) return logout(true); if ($('exb')) $('exb').innerHTML = '<div class="err">' + esc(e.message) + '</div>'; });
    };
    load();
  }
  function exPrint(J, days) {
    var w = window.open('', '_blank'); if (!w) return toast('اسمح بالنوافذ المنبثقة للطباعة', 6000);
    var base = location.href.split('#')[0].split('?')[0].replace(/[^\/]*$/, '');
    var sg = function (L) { return (L || []).map(function () { return '<div class="n2">&nbsp;</div>'; }).join(''); };
    var nm = function (L) { return (L || []).map(function (r) { return '<div class="n2">' + (r.t ? esc(r.t) : 'نقص') + '</div>'; }).join(''); };
    var body = days.map(function (d) {
      var K = exGroup(d), keys = Object.keys(K).sort(function (a, b) { return a - b; });
      return '<div class="pg"><div class="hd"><img src="' + logoData(base) + '" alt=""><div><div class="ar">مدارس الأمجاد العالمية – قسم البنين</div><div class="en"><span class="box">AL-AMJAD</span> AL-AMJAD INTERNATIONAL SCHOOLS</div><div class="tg">Learning for the life</div></div><div style="margin-inline-start:auto;font-size:12px;color:#3d6b22;font-weight:bold">لجنة التحكم والضبط<br>وكالة شؤون الطلاب</div></div>' +
        '<h1>كشف توزيع المراقبين – اختبارات الفصل الدراسي الأول 2026/2027</h1><div class="sub">' + esc(d.day) + ' ' + esc(exD(d.iso)) + ' · الصفوف 4–8: ' + esc(d.g1 || 'لا اختبار') + ' · الصفوف 9–12: ' + esc(d.g2 || 'لا اختبار') + '<br>زمن الاختبار: ' + esc(d.time.all || '') + ' (' + (J.min || 120) + ' دقيقة) · مراقبان في كل لجنة طوال الاختبار</div>' +
        '<table><tr><th>اللجنة</th><th>المقر</th><th>الصفوف</th><th>الطلاب</th><th>المادة</th><th>المراقبان</th><th>التوقيع</th></tr>' +
        keys.map(function (k) { var x = K[k], r = x.r; return '<tr><td><b>' + esc(k) + '</b></td><td>' + esc(r.room || '') + '</td><td>' + esc(r.grades.join('، ')) + '</td><td>' + esc(r.n) + '</td><td>' + esc(r.subj) + '</td><td>' + nm(x.f[1]) + '</td><td class="s">' + sg(x.f[1]) + '</td></tr>'; }).join('') + '</table>' +
        (d.rows.some(function (r) { return r.t && r.note; }) ? '<p style="font-size:12px"><b>ملاحظات:</b> ' + d.rows.filter(function (r) { return r.t && r.note; }).map(function (r) { return 'لجنة ' + esc(r.c) + ' – ' + esc(r.t) + ': ' + esc(r.note); }).join(' · ') + '</p>' : '') +
        '<p style="font-size:12px"><b>المشرفون:</b> ' + esc(J.sup.join('، ')) + ' · <b>لجنة التحكم والضبط:</b> ' + esc(J.ctrl.join('، ')) + '</p>' +
        '<div class="sg"><div>رئيس لجنة التحكم والضبط<br>' + esc(J.head) + '<br>..........................</div><div>وكيل المدرسة<br><br>..........................</div><div>مدير المدرسة<br><br>..........................</div></div></div>';
    }).join('');
    w.document.write('<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>كشف المراقبين</title><style>@page{size:A4 landscape;margin:10mm}body{font-family:Tahoma,Arial,sans-serif;color:#1f2a33;margin:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}.pg{page-break-after:always}.pg:last-child{page-break-after:auto}' +
      '.hd{display:flex;align-items:center;gap:12px;border-bottom:3px solid #1A9BD7;padding-bottom:8px}.hd img{width:60px;height:60px;object-fit:contain}.ar{color:#1A9BD7;font-weight:bold;font-size:18px}.en{color:#1A9BD7;font-size:11px;font-family:Arial}.box{background:#8DB56B;color:#fff;font-weight:bold;padding:1px 6px;border-radius:3px}.tg{color:#8DB56B;font-style:italic;font-family:Arial;font-size:11px}' +
      'h1{text-align:center;color:#0b4f72;font-size:18px;margin:10px 0 2px}.sub{text-align:center;font-size:12px;margin-bottom:8px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #9aa;padding:3px 5px;font-size:12px;text-align:start}th{background:#8DB56B;color:#fff}.n2{padding:4px 0}td.s{width:140px}td.s .n2{border-bottom:1px dotted #999}td.s .n2:last-child{border-bottom:0}' +
      '.sg{display:flex;justify-content:space-around;align-items:center;margin-top:18px;font-size:13px;text-align:center}.st{width:95px;height:95px;border:2px dashed #1A9BD7;border-radius:50%;line-height:95px;color:#1A9BD7;font-size:12px}</style></head><body>' + body + '</body></html>');
    w.document.close(); setTimeout(function () { try { w.focus(); w.print(); } catch (e) {} }, 1200);
  }

  // ---------- اقتراحات تطوير التطبيق ----------
  function viewSugg() {
    var J = null, flt = 'الكل', $ = function (id) { return document.getElementById(id); };
    var stCol = { 'جديد': '#fff3cd', 'قيد الدراسة': '#e3f2fd', 'مقبول – سيُنفَّذ': '#e8f5e9', 'نُفِّذ': '#c8e6c9', 'غير ممكن حالياً': '#eceff1' };
    var chip = function (s) { return '<span class="chip" style="background:' + (stCol[s] || '#eee') + ';color:#17323F">' + esc(s) + '</span>'; };
    h('<button class="back" data-go="#/home">→ الرئيسية</button><h1>💡 اقتراحات تطوير التطبيق</h1><div id="sgb"><div class="loading">جارٍ التحميل…</div></div>');
    var draw = function () {
      if (!J || !$('sgb')) return;
      var html = '';
      if (!J.mgr) {
        html += '<div class="card"><div class="muted" style="font-size:13px">رأيك يهمنا: اقترح ميزة جديدة أو تحسيناً أو بلّغ عن مشكلة، وستصلك حالة اقتراحك ورد الإدارة هنا.</div>' +
          '<label style="display:block;margin-top:10px">المجال <select id="sga" style="width:100%">' + J.areas.map(function (a) { return '<option>' + esc(a) + '</option>'; }).join('') + '</select></label>' +
          '<label style="display:block;margin-top:8px">الأهمية <select id="sgp" style="width:100%"><option>عادي</option><option>مهم</option><option>عاجل</option></select></label>' +
          '<label style="display:block;margin-top:8px">اقتراحك<textarea id="sgt" maxlength="2000" placeholder="مثال: أتمنى أن يصلني تنبيه قبل حصة الانتظار بخمس دقائق" style="width:100%;min-height:110px;box-sizing:border-box;margin-top:4px"></textarea></label>' +
          '<button class="btn" id="sgs" style="margin-top:10px;width:100%">📨 إرسال الاقتراح</button></div>' +
          '<h2 class="sec">اقتراحاتي (' + J.list.length + ')</h2>' +
          (J.list.length ? J.list.map(function (x) { return '<div class="card"><div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap"><b>#' + esc(x.no) + ' · ' + esc(x.area) + '</b>' + chip(x.st) + '</div><div style="margin:6px 0;white-space:pre-wrap">' + esc(x.text) + '</div><div class="muted" style="font-size:12px">' + esc(x.date) + ' ' + esc(x.time) + ' · ' + esc(x.pri) + '</div>' + (x.reply ? '<div style="margin-top:8px;background:#f4f8f1;border-radius:8px;padding:8px"><b>رد الإدارة:</b> ' + esc(x.reply) + '</div>' : '') + '</div>'; }).join('') : '<div class="muted">لم ترسل اقتراحات بعد.</div>');
      } else {
        var cnt = {}; J.list.forEach(function (x) { cnt[x.st] = (cnt[x.st] || 0) + 1; });
        var L = J.list.filter(function (x) { return flt === 'الكل' || x.st === flt; });
        html += '<div class="vtools" style="flex-wrap:wrap;margin-bottom:8px">' + ['الكل'].concat(J.sts).map(function (s) { return '<button class="btn small' + (s === flt ? '' : ' ghost') + '" data-f="' + esc(s) + '">' + esc(s) + ' (' + (s === 'الكل' ? J.list.length : (cnt[s] || 0)) + ')</button>'; }).join('') + '</div>' +
          (L.length ? L.map(function (x) {
            return '<div class="card" data-row="' + x.row + '"><div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap"><b>#' + esc(x.no) + ' · ' + esc(x.name) + '</b>' + chip(x.st) + '</div>' +
              '<div class="muted" style="font-size:12px">' + esc(x.date) + ' ' + esc(x.time) + ' · ' + esc(x.area) + ' · الأهمية: ' + esc(x.pri) + '</div>' +
              '<div style="margin:8px 0;white-space:pre-wrap">' + esc(x.text) + '</div>' +
              '<div class="vtools" style="flex-wrap:wrap;gap:6px"><select class="sgst">' + J.sts.map(function (s) { return '<option' + (s === x.st ? ' selected' : '') + '>' + esc(s) + '</option>'; }).join('') + '</select>' +
              '<label style="font-size:13px"><input type="checkbox" class="sgn" checked> إشعار المعلم بالبريد</label></div>' +
              '<textarea class="sgr" placeholder="رد الإدارة (يظهر للمعلم)" style="width:100%;min-height:50px;box-sizing:border-box;margin-top:6px">' + esc(x.reply || '') + '</textarea>' +
              '<button class="btn small sgsave" style="margin-top:6px">حفظ</button>' + (x.rdate ? ' <span class="muted" style="font-size:12px">آخر رد: ' + esc(x.rdate) + '</span>' : '') + '</div>';
          }).join('') : '<div class="muted">لا توجد اقتراحات في هذا التصنيف.</div>');
      }
      $('sgb').innerHTML = html;
      Array.prototype.forEach.call(document.querySelectorAll('#sgb [data-f]'), function (b) { b.onclick = function () { flt = b.getAttribute('data-f'); draw(); }; });
      if ($('sgs')) $('sgs').onclick = function () {
        var t = $('sgt').value.trim(); if (t.length < 5) return toast('اكتب الاقتراح بوضوح', 4000);
        $('sgs').disabled = true;
        api('sgAdd', { area: $('sga').value, pri: $('sgp').value, text: t }).then(function (j) { toast('✓ شكراً لك، وصل اقتراحك رقم ' + j.no, 5000); load(); })
          .catch(function (e) { if (e.auth) return logout(true); toast('⚠️ ' + e.message, 7000); $('sgs').disabled = false; });
      };
      Array.prototype.forEach.call(document.querySelectorAll('#sgb .sgsave'), function (b) { b.onclick = function () {
        var c = b.closest('[data-row]'); b.disabled = true;
        api('sgSet', { row: +c.getAttribute('data-row'), st: c.querySelector('.sgst').value, reply: c.querySelector('.sgr').value, notify: c.querySelector('.sgn').checked ? 1 : 0 })
          .then(function () { toast('✓ حُفظ', 3000); load(); }).catch(function (e) { toast('⚠️ ' + e.message, 7000); b.disabled = false; });
      }; });
    };
    var load = function () { api('sgList', {}, 60000).then(function (j) { J = j; draw(); }).catch(function (e) { if (e.auth) return logout(true); if ($('sgb')) $('sgb').innerHTML = '<div class="err">' + esc(e.message) + '</div>'; }); };
    load();
  }
  function viewSubs() {
    var d0 = get('sub_preset', '') || todayISO(); set('sub_preset', '');
    var S = { date: d0, teachers: [], absent: {}, slots: null, saved: [] };
    h('<div class="noprint"><button class="back" data-go="#/home">→ الرئيسية</button>' +
      '<h2>🔄 حصص الانتظار</h2>' +
      '<div class="card"><label>التاريخ <input type="date" id="sd" value="' + d0 + '"></label> <span id="sday" class="muted"></span>' +
      '<p class="muted" style="margin:.5em 0">حدّد المعلمين الغائبين ثم اضغط «توزيع تلقائي». الأولوية للأقل نصاباً في اليوم، وحصة واحدة لكل معلم، ورضا نبهان وياسر شبل آخر خيار.</p>' +
      '<div id="st" class="subs-t">جارٍ التحميل…</div>' +
      '<div class="vtools"><button class="btn" id="sgo">⚙️ توزيع تلقائي</button><a class="btn ghost" href="#/sublog">📚 سجل حصص الانتظار</a></div></div></div>' +
      '<div id="sres"></div>');
    var $st = document.getElementById('st'), $res = document.getElementById('sres');
    function load() {
      $st.textContent = 'جارٍ التحميل…'; $res.innerHTML = '';
      api('subGet', { date: S.date }).then(function (j) {
        S.teachers = j.teachers; S.saved = j.saved || []; S.absent = {};
        document.getElementById('sday').textContent = j.day + (j.holiday ? ' — إجازة' : '');
        S.saved.forEach(function (r) { S.absent[r.t] = 1; });
        $st.innerHTML = j.teachers.map(function (x) {
          return '<label class="chk" style="display:inline-block;min-width:12em;margin:.2em .4em"><input type="checkbox" data-t="' + esc(x.t) + '"' + (S.absent[x.t] ? ' checked' : '') + '> ' + esc(x.t) +
            ' <small class="muted">(' + x.load + ' حصص' + (x.prot ? ' · مستثنى' : '') + ')</small></label>';
        }).join('');
        Array.prototype.forEach.call($st.querySelectorAll('input[data-t]'), function (c) {
          c.onchange = function () { if (c.checked) S.absent[c.getAttribute('data-t')] = 1; else delete S.absent[c.getAttribute('data-t')]; };
        });
        if (S.saved.length) renderSaved();
      }).catch(function (e) { if (e.auth) return logout(true); $st.textContent = e.message; });
    }
    function renderSaved() {
      var act = {}; S.saved.forEach(function (r) { if (!/^ملغاة/.test(r.sub)) (act[r.t] = act[r.t] || []).push(r.p); });
      var ts = Object.keys(act);
      $res.innerHTML = '<div class="card"><h3>✅ التوزيع المعتمد ليوم ' + esc(S.date) + '</h3>' + table(S.saved, false) +
        '<div class="vtools noprint"><button class="btn small ghost" id="sprint">🖨️ طباعة</button></div>' +
        (ts.length ? '<div class="noprint" style="background:#f6faf2;border-radius:10px;padding:10px;margin-top:10px"><b>↩️ عاد المعلم الغائب؟</b> <span class="muted" style="font-size:13px">تُلغى حصص انتظاره من الحصة المختارة إلى آخر اليوم</span>' +
          '<div class="vtools" style="margin-top:6px;gap:6px;flex-wrap:wrap"><select id="sct">' + ts.map(function (t) { return '<option>' + esc(t) + '</option>'; }).join('') + '</select> <label>من الحصة <select id="scp"></select></label> <button class="btn small" id="scx">🚫 إلغاء انتظاراته</button></div></div>' : '') + '</div>';
      document.getElementById('sprint').onclick = function () { window.print(); };
      var sct = document.getElementById('sct'); if (!sct) return;
      var fillP = function () { var ps = (act[sct.value] || []).slice().sort(function (a, b) { return a - b; }).filter(function (p, k, A) { return A.indexOf(p) === k; }); document.getElementById('scp').innerHTML = ps.map(function (p) { return '<option value="' + p + '">' + p + '</option>'; }).join(''); };
      sct.onchange = fillP; fillP();
      document.getElementById('scx').onclick = function () {
        var t = sct.value, from = document.getElementById('scp').value, b = this;
        if (!confirm('عاد أ. ' + t + '؟ تُلغى حصص انتظاره من الحصة ' + from + ' إلى آخر اليوم.')) return;
        b.disabled = true; b.textContent = '⏳ جارٍ الإلغاء…';
        api('subCancel', { date: S.date, t: t, from: from }).then(function (j) {
          S.saved = j.saved; renderSaved(); toast('✓ أُلغيت ' + j.list.length + ' حصة انتظار لعودة أ. ' + t, 5000);
          if (j.emails && j.emails.length) {
            var body = 'السلام عليكم،\nنفيدكم بإلغاء حصص الانتظار التالية ليوم ' + S.date + ' بسبب عودة أ. ' + t + ':\n' + j.list.filter(function (r) { return r.sub && r.sub !== 'لم يُسند'; }).map(function (r) { return '• أ. ' + r.sub + ' — الحصة ' + r.p + ' — فصل ' + r.c + ' (' + r.s + ')'; }).join('\n') + '\n\nوكالة شؤون المعلمين';
            var url = 'https://mail.google.com/mail/?view=cm&fs=1&to=' + encodeURIComponent(j.emails.join(',')) + '&su=' + encodeURIComponent('إلغاء حصص الانتظار ' + S.date) + '&body=' + encodeURIComponent(body);
            document.querySelector('#sres .vtools').insertAdjacentHTML('beforeend', ' <a class="btn small ghost" target="_blank" rel="noopener" href="' + url + '">✉️ إبلاغ المنتظرين بالإلغاء</a>');
          }
        }).catch(function (e) { if (e.auth) return logout(true); toast(e.message, 5000); b.disabled = false; b.textContent = '🚫 إلغاء انتظاراته'; });
      };
    }
    function table(rows, edit) {
      return '<div class="tscroll"><table class="vt"><thead><tr><th>الحصة</th><th>الفصل</th><th>المادة</th><th>المعلم الغائب</th><th>المعلم المنتظر</th></tr></thead><tbody>' +
        rows.map(function (r, i) {
          var cell;
          if (edit) {
            cell = '<select data-i="' + i + '"><option value="">— لم يُسند —</option>' + r.free.map(function (f) {
              return '<option value="' + esc(f.t) + '"' + (f.t === r.sub ? ' selected' : '') + '>' + esc(f.t) + ' (' + f.load + ')' + (f.prot ? ' · مستثنى' : '') + '</option>';
            }).join('') + '</select> <span class="xb" data-x="' + i + '"></span>';
          } else cell = (/^ملغاة/.test(r.sub) ? '<span class="muted">🚫 ' + esc(r.sub) + '</span>' : esc(r.sub)) + (r.extreme && !/^ملغاة/.test(r.sub) ? ' <b style="color:#e00000;font-size:1.3em;font-weight:900;white-space:nowrap">⚠ حالة قصوى</b>' : '');
          if (!edit && r.sub && r.sub !== 'لم يُسند' && !/^ملغاة/.test(r.sub) && r.rec !== undefined) cell += '<div style="font-size:13px;font-weight:700;color:' + (r.rec ? '#2e8b57' : '#c0392b') + '">' + (r.rec ? '✓ رصد الغياب ' + esc(r.rec) : '✗ لم يرصد الغياب بعد') + '</div>';
          return '<tr><td>' + r.p + '</td><td>' + esc(r.c) + '</td><td>' + esc(r.s) + '</td><td>' + esc(r.t) + '</td><td>' + cell + '</td></tr>';
        }).join('') + '</tbody></table></div>';
    }
    function recount() {
      var cnt = {};
      S.slots.forEach(function (r) { if (r.sub) cnt[r.sub] = (cnt[r.sub] || 0) + 1; });
      var dup = {};
      S.slots.forEach(function (r, i) {
        var prot = r.sub && r.free.some(function (f) { return f.t === r.sub && f.prot; });
        r.extreme = !!r.sub && (prot || cnt[r.sub] > 1);
        var k = r.sub + '|' + r.p; var bad = r.sub && dup[k]; if (r.sub) dup[k] = 1;
        var x = $res.querySelector('[data-x="' + i + '"]');
        if (x) x.innerHTML = bad ? '<b style="color:#e00000;font-size:1.3em;font-weight:900;white-space:nowrap">✖ مكرر في نفس الحصة</b>' : (r.extreme ? '<b style="color:#e00000;font-size:1.3em;font-weight:900;white-space:nowrap">⚠ حالة قصوى</b>' : '');
      });
    }
    function plan() {
      var absent = Object.keys(S.absent);
      if (!absent.length) return toast('حدّد معلماً غائباً واحداً على الأقل');
      $res.innerHTML = '<div class="card">جارٍ التوزيع…</div>';
      api('subPlan', { date: S.date, absent: absent }).then(function (j) {
        S.slots = j.slots;
        if (!S.slots.length) { $res.innerHTML = '<div class="card">لا توجد حصص للمعلمين المحددين في هذا اليوم.</div>'; return; }
        var un = S.slots.filter(function (r) { return !r.sub; }).length;
        $res.innerHTML = '<div class="card"><h3>المقترح (' + S.slots.length + ' حصة' + (un ? ' · ' + un + ' دون معلم فارغ' : '') + ')</h3>' +
          '<p class="muted">يمكنك تغيير المعلم المنتظر من القائمة (الرقم بين القوسين = نصابه ذلك اليوم).</p>' + table(S.slots, true) +
          '<div class="vtools"><button class="btn" id="ssave">✅ اعتماد وحفظ</button></div></div>';
        Array.prototype.forEach.call($res.querySelectorAll('select[data-i]'), function (s) {
          s.onchange = function () { S.slots[+s.getAttribute('data-i')].sub = s.value; recount(); };
        });
        recount();
        document.getElementById('ssave').onclick = save;
      }).catch(function (e) { if (e.auth) return logout(true); $res.innerHTML = '<div class="card">' + esc(e.message) + '</div>'; });
    }
    function save() {
      var b = document.getElementById('ssave'); b.disabled = true; b.textContent = 'جارٍ الحفظ…';
      var rows = S.slots.map(function (r) { return { p: r.p, c: r.c, s: r.s, t: r.t, sub: r.sub, extreme: r.extreme }; });
      api('subSave', { date: S.date, rows: rows }).then(function (j) {
        S.saved = j.saved; renderSaved(); toast('تم اعتماد حصص الانتظار');
        if (j.emails && j.emails.length) {
          var body = 'السلام عليكم،\nحصص الانتظار ليوم ' + S.date + ':\n' + rows.filter(function (r) { return r.sub; }).map(function (r) {
            return '• أ. ' + r.sub + ' — الحصة ' + r.p + ' — فصل ' + r.c + ' (' + r.s + ') بدلاً من أ. ' + r.t; }).join('\n') + '\n\nوكالة شؤون المعلمين';
          var url = 'https://mail.google.com/mail/?view=cm&fs=1&to=' + encodeURIComponent(j.emails.join(',')) + '&su=' + encodeURIComponent('حصص الانتظار ' + S.date) + '&body=' + encodeURIComponent(body);
          document.querySelector('#sres .vtools').insertAdjacentHTML('beforeend', ' <a class="btn small ghost" target="_blank" rel="noopener" href="' + url + '">✉️ إبلاغ المعلمين بالبريد</a>');
        }
      }).catch(function (e) { if (e.auth) return logout(true); toast(e.message, 5000); b.disabled = false; b.textContent = '✅ اعتماد وحفظ'; });
    }
    document.getElementById('sd').onchange = function () { S.date = this.value || todayISO(); load(); };
    document.getElementById('sgo').onclick = plan;
    load();
  }
  // ---------- مرآة المعلم: الفصول التي لم يرصد غيابها ----------
  function recWarn(j) {
    var part = function (o, lbl) {
      if (!o || !o.items || !o.items.length) return '';
      return '<div style="margin-top:6px"><b>' + lbl + ' (' + esc(o.day) + ' ' + esc(String(o.txt || '').split('/').reverse().join('/')) + '):</b>' + o.items.map(function (x) {
        return '<div style="margin-top:4px">الحصة ' + x.p + ' – فصل <b>' + esc(x.c) + '</b> (' + esc(x.s) + ')' + (x.sub ? ' – انتظار بدل أ. ' + esc(x.sub) : '') +
          ' <button class="btn small" data-recabs="' + esc(JSON.stringify({ c: x.c, p: x.p, t: x.sub || '' })) + '">📝 رصد غياب ' + esc(x.c) + '</button></div>';
      }).join('') + '</div>';
    };
    var h1 = part(j.today, 'اليوم') + part(j.prev, 'آخر يوم دراسي');
    return h1 ? '<div class="card" style="border-inline-start:4px solid #d9534f"><b>⚠️ فصول لم ترصد غيابها</b>' + h1 +
      '<div class="muted" style="font-size:13px;margin-top:4px">ارصد الغياب لكل حصة، حتى لو كان الجميع حاضرين. تختفي الحصة من هنا بعد رصدها.</div></div>' : '';
  }
  function bindRecWarn(box) {
    box.querySelectorAll('[data-recabs]').forEach(function (b) {
      b.onclick = function () { set('preset_absence', JSON.parse(b.dataset.recabs)); location.hash = '#/form/absence'; };
    });
  }
  function loadMyRec() {
    var box = document.getElementById('myrec'); if (!box || !state.token || !/teacher/.test(((state.user || {}).roles || []).join(','))) return;
    apiB('recMine').then(function (j) { box.innerHTML = recWarn(j); bindRecWarn(box); }).catch(function () {});
  }
  function loadMySubs() {
    var box = document.getElementById('mysubs'); if (!box || !state.token) return;
    apiB('subMine').then(function (j) {
      if (!j.list || !j.list.length) return;
      box.innerHTML = '<div class="card" style="border-inline-start:4px solid #1A9BD7"><b>🔄 حصص الانتظار المسندة لك اليوم</b><ul style="margin:.4em 0 0">' +
        j.list.map(function (r) { return '<li style="margin:.35em 0">الحصة ' + r.p + ' — فصل ' + esc(r.c) + ' (' + esc(r.s) + ') بدلاً من أ. ' + esc(r.t) +
          ' <button class="btn small" data-subabs="' + esc(JSON.stringify({ c: r.c, p: r.p, t: r.t })) + '">📝 رصد غياب ' + esc(r.c) + '</button></li>'; }).join('') + '</ul>' +
        '<div class="muted" style="font-size:13px">ارصد غياب الفصل في حصة الانتظار، فالمعلم الغائب لا يستطيع رصده.</div></div>';
      box.querySelectorAll('[data-subabs]').forEach(function (b) {
        b.onclick = function () { set('preset_absence', JSON.parse(b.dataset.subabs)); location.hash = '#/form/absence'; };
      });
    }).catch(function () {});
  }

  // ---------- الرئيسية ----------

  // ---------- أيقونات واضحة (SVG) ----------
  var ICP = {
    users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
    userx: '<path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="8.5" cy="7" r="4"/><line x1="18" y1="8" x2="23" y2="13"/><line x1="23" y1="8" x2="18" y2="13"/>',
    userm: '<path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="8.5" cy="7" r="4"/><line x1="23" y1="11" x2="17" y2="11"/>',
    flag: '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/>',
    alert: '<path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
    repeat: '<polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/>',
    clip: '<path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1"/><polyline points="9 14 11 16 15 12"/>',
    calx: '<rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/><line x1="10" y1="14" x2="14" y2="18"/><line x1="14" y1="14" x2="10" y2="18"/>',
    cal: '<rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>',
    file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/>',
    chart: '<line x1="12" y1="20" x2="12" y2="10"/><line x1="18" y1="20" x2="18" y2="4"/><line x1="6" y1="20" x2="6" y2="16"/>',
    check: '<polyline points="9 11 12 14 22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>',
    shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
    bulb: '<path d="M9 18h6"/><path d="M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.3 1 2.1V17h6v-.2c0-.8.4-1.6 1-2.1A7 7 0 0 0 12 2z"/>',
    award: '<circle cx="12" cy="8" r="7"/><polyline points="8.21 13.89 7 23 12 20 17 23 15.79 13.88"/>',
    inbox: '<polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
    compass: '<circle cx="12" cy="12" r="10"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/>',
    brief: '<rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/>',
    monitor: '<rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/>',
    lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
    upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>',
    globe: '<circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>',
    logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/>',
    chev: '<polyline points="15 18 9 12 15 6"/>',
    bell: '<path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/>',
    grid: '<rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/>'
  };
  function ic(n, cls) { return '<svg class="ic' + (cls ? ' ' + cls : '') + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (ICP[n] || ICP.grid) + '</svg>'; }
  var VIEW_IC = { abs_daily: 'cal', abs_today: 'users', abs_teach: 'check', tch_abs: 'userm', beh_dash: 'shield', beh_cases: 'inbox', beh_couns: 'compass',
    beh_score: 'award', beh_attend: 'check', tch_file: 'brief', tch_viol: 'alert', beh_report: 'file', beh_secret: 'lock' };
  function viewIcon(k) { return VIEW_IC[k] || (/^cls_/.test(k) ? 'monitor' : 'grid'); }
  // ---------- إرسال واتساب أولياء الأمور من رقم الأعمال ----------
  var WA_BIZ = '0542417233';
  function waMode() { return get('wa_mode', 'auto'); }
  function waDev() { var u = navigator.userAgent || ''; return /Android/i.test(u) ? 'android' : /iPhone|iPad|iPod/i.test(u) || (/Macintosh/.test(u) && navigator.maxTouchPoints > 1) ? 'ios' : 'pc'; }
  function waTeacherView() { return /^#\/(recmiss|visits|duty|viol|teacher|leave|myleave|clean)/.test(location.hash || ''); }
  function waUrl(href) {
    var m = String(href || '').match(/^https:\/\/wa\.me\/(\d*)\/?(?:\?text=(.*))?$/);
    if (!m || waTeacherView()) return { url: href };
    var p = m[1], t = m[2] || '', mode = waMode(), dev = waDev();
    if (mode === 'default') return { url: href };
    if (dev === 'android') return { url: 'intent://send/?phone=' + p + '&text=' + t + '#Intent;scheme=whatsapp;package=com.whatsapp.w4b;S.browser_fallback_url=' + encodeURIComponent(href) + ';end', self: true };
    if (dev === 'pc') return mode === 'desktop' ? { url: 'whatsapp://send?phone=' + p + '&text=' + t, self: true } : { url: 'https://web.whatsapp.com/send?phone=' + p + '&text=' + t, win: 'amjad_wa' };
    return { url: href };
  }
  function waGo(href, w) {
    var r = waUrl(href);
    if (r.self) { if (w) w.close(); location.href = r.url; return; }
    if (w) { w.location.href = r.url; return; }
    window.open(r.url, r.win || '_blank');
  }
  // كل روابط wa.me في صفحات أولياء الأمور تُفتح في واتساب الأعمال (الإرسال يبقى بضغطة الوكيل)
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('a[href*="wa.me/"]') : null;
    if (!a || waTeacherView() || waMode() === 'default' || waDev() === 'ios') return;
    e.preventDefault(); waGo(a.href);
  });
  function waSetCard() {
    var dev = waDev(), m = waMode();
    var hint = dev === 'android' ? 'على هذا الجوال تُفتح الرسائل في تطبيق «واتساب الأعمال» المسجّل برقم ' + WA_BIZ + '.'
      : dev === 'ios' ? 'على الآيفون تُفتح الرسائل في تطبيق واتساب الموجود. إذا كان واتساب العادي مثبتاً بجانب واتساب الأعمال فقد يُفتح العادي، فيُفضّل الإرسال من جوال أندرويد أو من الكمبيوتر.'
      : 'على هذا الكمبيوتر تُفتح الرسائل في ' + (m === 'desktop' ? 'تطبيق واتساب للكمبيوتر' : 'واتساب ويب') + '. اربط رقم الأعمال ' + WA_BIZ + ' به مرة واحدة من «الأجهزة المرتبطة» في تطبيق واتساب الأعمال.';
    return '<div class="card" style="font-size:13px"><b>📲 الإرسال لأولياء الأمور من رقم الأعمال ' + WA_BIZ + '</b><div class="muted" style="margin:4px 0">' + hint + '</div>' +
      '<label>طريقة الفتح على هذا الجهاز <select id="wamode">' +
      [['auto', dev === 'pc' ? 'واتساب ويب (مستحسن)' : 'تلقائي – واتساب الأعمال'], ['desktop', 'تطبيق واتساب للكمبيوتر'], ['default', 'الطريقة العادية (wa.me)']]
        .filter(function (o) { return o[0] !== 'desktop' || dev === 'pc'; })
        .map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === m ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></label></div>';
  }
  function tile(href, icon, title, sub, cls, id) {
    var hsh = 0; for (var i = 0; i < href.length; i++) hsh = (hsh * 31 + href.charCodeAt(i)) >>> 0;
    return '<a class="tile ' + (cls || '') + '" data-c="' + (hsh % 6 + 1) + '"' + (id ? ' id="' + id + '"' : '') + ' href="' + href + '"><span class="ti">' + ic(icon) + '</span>' +
      '<span class="tx"><b>' + title + '</b><small>' + (sub || '') + '</small></span><span class="chev">' + ic('chev') + '</span></a>';
  }

  function viewHome() {
    var u = state.user || {}, m = menu();
    var mgr = m.subs || /admin|director|supervisor/.test((u.roles || []).join(','));
    var hr = Math.floor(riyadhMins() / 60), dg = '', dh = '';
    var DD = dualDate(); dg = DD.g; dh = DD.h;
    var isT = /teacher/.test((u.roles || []).join(',')), isStf = !isT && /staff/.test((u.roles || []).join(','));
    var html = '<div class="hero"><div class="row"><span class="avatar">' + esc(String(u.name || u.email || '?').trim().charAt(0)) + '</span><div style="min-width:0">' +
      '<div class="hi">' + (hr < 12 ? 'صباح الخير' : 'مساء الخير') + ' 👋</div><div class="nm">' + esc(u.name || u.email) + '</div></div>' +
      '<button id="out" class="out" title="خروج">' + ic('logout') + ' خروج</button></div>' +
      '<div class="meta">' + (u.roleLabel ? '<span>' + esc(u.roleLabel) + '</span>' : '') + (dg ? '<span>📅 ' + esc(dg) + '</span>' : '') + (dh ? '<span>🌙 ' + esc(dh) + '</span>' : '') + '</div></div><div id="passlive"></div><div id="mislive"></div>';
    // ===== الأقسام: الإدارة / المعلم / الطالب / البرامج =====
    var hasForm = function (k) { return m.forms.some(function (f) { return f.key === k; }); };
    var FIC = { absence: 'userx', behavior: 'flag', violation: 'alert' };
    var fTile = function (f) { return tile('#/form/' + f.key, FIC[f.key] || 'file', esc(f.title), formHint(f.key), 'form'); };
    var vSec = function (k) { return /^cls_/.test(k) ? 'prg' : /^(tch_|abs_teach)/.test(k) ? (mgr ? 'adm' : 'tch') : /^(abs_|beh_)/.test(k) ? 'stu' : (mgr ? 'adm' : 'stu'); };
    var vGroups = function (sec) {
      var g = {}, o = '';
      m.views.forEach(function (v) { if (vSec(v.key) === sec) (g[v.group] = g[v.group] || []).push(v); });
      Object.keys(g).forEach(function (k) {
        o += '<h2 class="sec">' + ic(viewIcon(g[k][0].key)) + ' ' + esc(k) + '</h2><div class="grid">' + g[k].map(function (v) {
          return tile('#/view/' + v.key, viewIcon(v.key), esc(v.title), 'عرض فقط', '', 't_' + v.key);
        }).join('') + '</div>';
      });
      return o;
    };
    var grid = function (title, icon, tiles) { tiles = tiles.filter(Boolean); return tiles.length ? '<h2 class="sec">' + ic(icon) + ' ' + title + '</h2><div class="grid">' + tiles.join('') + '</div>' : ''; };
    var S = {};
    // المعلم
    var opsT = tile('#/ops', 'monitor', 'شاشة العمليات', 'كل فصل الآن: الحصة والمادة والمعلم والوقت المتبقي، والانتظار والمستأذنون', 'tool');
    var bioT = mgr ? tile('#/bio', 'check', 'بصمة المعلمين', 'الدخول والخروج من جهاز البصمة: المتأخر، ومن لم يبصم، والخارج مبكراً', 'tool') : '';
    var cttT = mgr ? tile('#/ctt', 'cal', 'جدول الفصول', 'الجدول الأسبوعي لكل فصل: المادة والمعلم في كل حصة، مع الحصة الحالية، وطباعة جدول فصل أو كل الفصول', 'tool') : '';
    var deptT = tile('#/depts', 'users', 'الأقسام العلمية', 'الإنجليزية والرياضيات والعلوم والهوية وغيرها: معلمو كل قسم وموادهم وحصصهم وجداولهم', 'tool');
    var tdayT_ = mgr ? tile('#/tday', 'users', 'يوم المعلم الآن', 'اختر أي معلم لترى أين هو الآن وحصصه ومناوباته اليوم', 'tool') : '';
    S.tch = !isT ? (mgr ? grid('متابعة المعلمين الآن', 'monitor', [opsT, tdayT_, deptT, cttT, bioT]) : (isStf ? grid('يومي (الإداريون)', 'clip', [((u.del || {}).late) ? tile('#/late', 'cal', 'سجل المتأخرين الصباحي', 'رصد الطلاب المتأخرين صباحاً', 'tool') : '', ((u.del || {}).ent) ? tile('#/ent', 'check', 'رصد دخول المعلمين الحصص', 'في وقته أو متأخر أو لم يدخل', 'tool') : '', tile('#/cir', 'inbox', 'التعاميم', 'تعاميم الإدارة العامة: الاطلاع والإقرار والتوقيع', 'tool', 't_cir'), tile('#/myleave', 'cal', 'طلب استئذان', 'استئذان الإداريين: اطلب الخروج أثناء الدوام', 'form'), tile('#/sugg', 'bulb', 'اقتراحات تطوير التطبيق', 'اقترح ميزة أو تحسيناً أو بلّغ عن مشكلة، وتابع رد الإدارة', 'form'), ((u.del || {}).dsm ? tile('#/dsm', 'users', 'انصراف الطلاب', 'أنت مناوب اليوم: سجّل انصراف الطلاب بلمسة', 'tool') : ''), tile('#/clinic', 'alert', 'العيادة والحالات المرضية', 'تسجيل الحالة والإجراء وإبلاغ ولي الأمر', 'tool'), tile('#/srv', 'alert', 'بلاغ خدمات مساندة', 'نظافة أو صيانة أو مقصف أو سلامة: أرسل البلاغ بالصورة', 'form'), tile('#/rq', 'file', 'نماذج الخدمات', 'صرف مواد، تأمين باص، سند استلام مواد – بتوقيع حي', 'form'), tile('#/mtg', 'file', 'محاضر الاجتماعات', 'محضر بقالب جاهز وتوقيع المسؤول', 'tool')]) : '')) : '<div id="mynow"><div class="card"><div class="loading">جارٍ تجهيز يومك…</div></div></div><div id="mypass"></div><div id="mystar"></div><div id="mylate"></div><div id="mymirror"></div><div id="myrec"></div><div id="mysubs"></div><div id="myleave"></div><div id="mypin"></div>' +
      grid('يومي', 'clip', [tile('#/mytasks', 'clip', 'مهامي اليوم', 'حصصي ومناوباتي وإشرافي والانتظار والتكليفات والخطة الأسبوعية', 'form'), tile('#/honor', 'award', 'لوحة الشرف', 'ترتيب الطلاب والفصول ونجوم الأسبوع والشهر', 'tool'),
        tile('#/stu', 'users', 'ملف الطالب', 'طلاب فصولك: الغياب والتأخر والخروج والسلوك والنقاط', 'tool'),
        tile('#/evt', 'cal', 'فعالية / رحلة', 'فصلك في رحلة أو احتفال؟ سجّلها فلا تُحسب حصتك «لم تُرصد»', 'form'),
        u.ex === 'head' ? tile('#/exams', 'file', 'الاختبارات النهائية – لجنة التحكم والضبط', 'رئيس لجنة التحكم والضبط: اللجان وتوزيع المراقبين واعتماده والطباعة', 'tool', 't_exme') : '',
        tile('#/sugg', 'bulb', 'اقتراحات تطوير التطبيق', 'اقترح ميزة أو تحسيناً أو بلّغ عن مشكلة، وتابع رد الإدارة', 'form'),
        tile('#/myvis', 'clip', 'تقارير زياراتي', 'تقارير الزيارات الصفية: الاطلاع والتوقيع الحي', 'tool'),
        tile('#/mtg', 'file', 'محاضر الاجتماعات', 'اطلب اجتماعاً واكتب محضره بقالب جاهز وتوقيعك، وتابع قراراته', 'tool'),
        (!mgr && (u.del || {}).dsm) ? tile('#/dsm', 'users', 'انصراف الطلاب', 'أنت مناوب اليوم: سجّل انصراف الطلاب بلمسة (الغائب والمستأذن لا يظهران)', 'tool') : '',
        (!mgr && (u.del || {}).ent) ? tile('#/ent', 'check', 'رصد دخول المعلمين الحصص', 'مفوَّض: في وقته أو متأخر أو لم يدخل', 'tool') : '',
        (!mgr && (u.del || {}).late) ? tile('#/late', 'cal', 'سجل المتأخرين الصباحي', 'رصد الطلاب المتأخرين صباحاً', 'tool') : '',
        mgr ? '' : tile('#/cir', 'inbox', 'التعاميم', 'تعاميم الإدارة العامة: الاطلاع والإقرار والتوقيع', 'tool', 't_cir'),
        hasForm('absence') ? fTile(m.forms.filter(function (f) { return f.key === 'absence'; })[0]) : '']) +
      grid('طلباتي', 'cal', [tile('#/myleave', 'cal', 'طلب استئذان', 'اطلب الخروج أثناء الدوام، وتابع اعتماد الوكيل لطلبك', 'form')]) +
      (mgr ? grid('المدرسة الآن', 'monitor', [opsT, tdayT_, deptT, cttT, bioT]) : '') +
      (mgr ? '' : vGroups('tch'));
    // الطالب
    S.stu = grid('رصد الطلاب', 'upload', m.forms.filter(function (f) { return f.key === 'behavior' || (f.key === 'absence' && !isT); }).map(fTile)) +
      (mgr ? grid('متابعة الطلاب وأولياء الأمور', 'users', [
        tile('#/risk', 'alert', 'الطلاب المعرّضون للخطر', 'تنبيه تلقائي بمن تكرر غيابه أو تأخره أو خروجه من الفصل أو مشكلاته السلوكية، مع فتح ملف كل طالب', 'tool'),
        tile('#/stu', 'users', 'ملف الطالب الموحد', 'غيابه وتأخره وخروجه واستئذانه وسلوكه ونقاطه في صفحة واحدة، مع طباعة الملف', 'tool'),
        tile('#/perabs', 'calx', 'غياب الحصص حسب المادة', 'الغياب عن حصص دون اليوم الكامل: لكل طالب وفصل ومادة، برسم بياني', 'tool'),
        tile('#/behday', 'clip', 'سجل الحالات السلوكية ليوم', 'كل الحالات المرصودة في يوم معيّن، المفتوحة والمغلقة', 'tool'),
        tile('#/dsm', 'users', 'انصراف الطلاب نهاية اليوم', 'من استُلم ومتى ومن المستلم، ومن تأخر استلامه', 'tool'),
        tile('#/clinic', 'alert', 'العيادة والحالات المرضية', 'زيارات العيادة والإجراء وإبلاغ ولي الأمر بواتساب', 'tool'),
        tile('#/passdur', 'chart', 'مدة الخروج من الفصل', 'كم دقيقة قضاها الطلاب خارج الفصل في دورة المياه والمقصف والإدارة، برسم بياني', 'tool'),
        tile('#/rmt', 'monitor', 'الحضور عن بُعد – غير المتفاعلين', 'طلاب دخلوا الحصة عن بُعد ولم يتفاعلوا (نائم، لم يرد، الكاميرا مغلقة)، سُجّلوا غياب حصة، مع واتساب ولي الأمر', 'tool'),
        tile('#/missing', 'alert', 'غير موجودين في الفصل', 'طلاب حاضرون في المدرسة ولم يُوجدوا في حصصهم، يبلّغ عنهم المعلم بضغطة من رصد الغياب', 'tool', 't_mis'),
        tile('#/kiosksetup', 'monitor', 'الشاشات الذكية في الفصول', 'تهيئة شاشة كل فصل ورموز دخول المعلمين: غياب، خروج طلاب، نجوم، مرآة الفصل', 'tool'),
        tile('#/honor', 'award', 'لوحة الشرف ونقاط التحفيز', 'ترتيب الطلاب والفصول، نجوم الأسبوع والشهر وشهاداتهم، ورابط شاشة العرض', 'tool'),
        tile('#/pass', 'users', 'الطلاب خارج الفصول الآن', 'من خرج إلى دورة المياه أو المقصف أو الإدارة ومنذ كم دقيقة، وسجل خروج كل طالب', 'tool', 't_pass'),
        tile('#/stdleave', 'cal', 'سجل استئذان الطلاب', 'خروج الطالب أثناء الدوام مع المستلم وتوقيعه، وإشعار ولي الأمر، وطباعة السجل للهيئة', 'tool'),
        tile('#/late', 'cal', 'سجل المتأخرين الصباحي', 'المتأخرون عن الطابور وعن الحصة الأولى (يرصدهم المناوب رقم 1)، مع رسالة واتساب لولي الأمر', 'tool'),
        tile('#/abswarn', 'alert', 'إنذارات الغياب المتكرر', 'طلاب بلغ غيابهم 3 أو 5 أو 10 أيام بدون عذر، وإنذار ولي الأمر بضغطة', 'tool', 't_abswarn'),
        tile('#/fam', 'users', 'حسابات أولياء الأمور (التطبيق)', 'إنشاء حساب لكل ولي أمر وإرسال رابطه الخاص ورمز التفعيل بالواتساب', 'tool'),
        tile('#/parin', 'file', 'رسائل وطلبات أولياء الأمور', 'طلبات الاستئذان والمقترحات والشكاوى من تطبيق ولي الأمر', 'tool', 't_parin'),
        tile('#/parents', 'users', 'روابط أولياء الأمور وتذكير كلاسيرا', 'رابط متابعة خاص لكل طالب، ورسالة تذكير شهرية بالدخول على كلاسيرا', 'tool')]) : '') +
      (!mgr && canSlv() ? grid('سجلات الطلاب', 'users', [tile('#/risk', 'alert', 'الطلاب المعرّضون للخطر', 'من تكرر غيابه أو تأخره أو خروجه أو مشكلاته السلوكية خلال آخر 30 يوماً', 'tool'), tile('#/stu', 'users', 'ملف الطالب الموحد', 'كل ما يخص الطالب في صفحة واحدة، مع طباعة الملف', 'tool'), tile('#/perabs', 'calx', 'غياب الحصص حسب المادة', 'الغياب عن حصص دون اليوم الكامل، برسم بياني', 'tool'), tile('#/behday', 'clip', 'سجل الحالات السلوكية ليوم', 'كل حالات اليوم، المفتوحة والمغلقة', 'tool'), tile('#/passdur', 'chart', 'مدة الخروج من الفصل', 'دقائق الطلاب خارج الفصل حسب الوجهة، برسم بياني', 'tool'), tile('#/stdleave', 'cal', 'سجل استئذان الطلاب', 'خروج الطالب أثناء الدوام مع المستلم وتوقيعه، وطباعة السجل للهيئة', 'tool'), tile('#/parin', 'file', 'رسائل وطلبات أولياء الأمور', 'طلبات الاستئذان والمقترحات والشكاوى من تطبيق ولي الأمر', 'tool', 't_parin')]) : '') +
      vGroups('stu') + (mgr ? '' : '<div id="kpis"></div>');
    // الإدارة
    var isGmH = /\bgm\b/.test((u.roles || []).join(',')), isSecH = /secretary/.test((u.roles || []).join(','));
    var cirT = tile('#/cir', 'inbox', 'التعاميم', isGmH || isSecH ? 'إصدار التعاميم للمعلمين والإدارة، ومتابعة من اطّلع ووقّع، وطباعتها بالتواقيع' : 'تعاميم الإدارة العامة: الاطلاع والإقرار والتوقيع', 'tool', 't_cir');
    var vT = function (k) { var v = m.views.filter(function (x) { return x.key === k; })[0]; return v ? tile('#/view/' + k, viewIcon(k), esc(v.title), 'عرض فقط', '', 't_' + k) : ''; };
    // الإدارة العامة: المدير العام (اطلاع كامل) + السكرتير التنفيذي (التعاميم والغيابات والمساءلات)
    S.gen = (isGmH || isSecH || mgr) ? grid('التعاميم', 'inbox', [cirT]) +
      (isGmH ? grid('إشراف المدير العام', 'globe', [opsT, tile('#/gm', 'file', 'قرار المدير العام في المساءلات', 'رأي المدير العام للمجمع وقراره النهائي وتوقيعه بعد قرار الإدارة', 'tool', 't_gm'), tile('#/risk', 'alert', 'الطلاب المعرّضون للخطر', 'من تكرر غيابه أو تأخره أو خروجه أو مشكلاته السلوكية', 'tool'), tile('#/report', 'chart', 'تقارير الأداء (أسبوعي / شهري)', 'قياس المدرسة في الأسبوع والشهر ومقارنتها بالفترة السابقة', 'tool'), tile('#/teacher', 'users', 'ملف المعلم الشامل', 'حضوره ومناوباته ومساءلاته وزياراته وكلاسيرا في صفحة واحدة', 'tool'), tile('#/visits', 'clip', 'الزيارات الصفية وتقييم الأداء', 'أجندة الزيارات الشهرية، تقييم المعلم أثناء الحصة، وتقرير يُرسل له بالبريد وواتساب', 'tool')]) : '') +
      (isSecH ? grid('الغيابات والمساءلات', 'shield', [vT('abs_teach'), vT('tch_abs'), vT('tch_viol'), m.views.some(function (v) { return v.key === 'tch_viol'; }) ? tile('#/viol', 'file', 'نماذج المساءلات', 'طباعة نموذج المساءلة أو إرساله PDF بعد رد المعلم وقرار الإدارة', 'tool') : '']) : '') : '';
    S.adm = mgr ? grid('المدرسة الآن', 'monitor', [opsT, deptT, cttT, bioT]) + '<div id="kpis"></div>' +
      grid('الإدخال', 'upload', m.forms.filter(function (f) { return !/^(absence|behavior)$/.test(f.key); }).map(fTile)) +
      grid('مهام مدير الأقسام', 'brief', [
        tile('#/visits', 'clip', 'الزيارات الصفية وتقييم الأداء', 'أجندة الزيارات الشهرية، تقييم المعلم أثناء الحصة، وتقرير يُرسل له بالبريد وواتساب', 'tool'),
        tile('#/teacher', 'users', 'ملف المعلم الشامل', 'حضوره ومناوباته ومساءلاته وزياراته وكلاسيرا في صفحة واحدة', 'tool'),
        m.views.some(function (v) { return v.key === 'tch_viol'; }) ? tile('#/viol', 'file', 'نماذج المساءلات', 'طباعة نموذج المساءلة أو إرساله PDF بعد رد المعلم وقرار الإدارة', 'tool') : '',
        tile('#/gm', 'file', 'قرار المدير العام في المساءلات', 'رأي المدير العام للمجمع وقراره النهائي وتوقيعه بعد قرار الإدارة', 'tool', 't_gm'),
        tile('#/asg', 'clip', 'مهام المعلمين والخطة الأسبوعية', 'تكليف المعلمين باجتماعات ولجان وتسليمات، ومتابعة من سلّم الخطة الأسبوعية', 'tool'),
        tile('#/report', 'chart', 'تقارير الأداء (أسبوعي / شهري)', 'قياس المدرسة في الأسبوع والشهر ومقارنتها بالفترة السابقة', 'tool'),
        tile('#/clean', 'check', 'متابعة النظافة', 'جولات يومية وأسبوعية وشهرية لكل قسم وعامله، بالصور والفيديو، تُرسل للمشرف وتُحفظ شاهداً للمؤشر 4-2-1-3', 'tool'),
        tile('#/bells', 'cal', 'التوقيت الزمني للحصص', 'التوقيت الشتوي والصيفي والطارئ: اختيار المعمول به وتعديل أوقات الحصص', 'tool')]) +
      grid('مهام الوكيل', 'shield', [
        tile('#/duty', 'shield', 'الحضور والمناوبة والطابور', 'غياب وتأخر المعلمين، المناوبة والإشراف والطابور، ومساءلة مباشرة بالبريد', 'tool'),
        tile('#/ent', 'check', 'رصد دخول المعلمين الحصص', 'في وقته أو متأخر أو لم يدخل، مع تنبيه للمعلم ومساءلة تلقائية عند تأخره مرتين في الأسبوع', 'tool'),
        tile('#/leave', 'cal', 'استئذان المعلمين', 'اعتماد طلبات الاستئذان مع الحصص والمناوبة وقت الخروج والحد الشهري', 'tool', 't_leave'),
        tile('#/recmiss', 'calx', 'حصر عدم رصد الغياب', 'من لم يرصد الغياب وأي الفصول لم تُرصد، مع إرسال تذكير لكل معلم', 'tool'),
        tile('#/evt', 'cal', 'فعاليات ورحلات اليوم', 'حصص لا يُرصد فيها الغياب بعذر (رحلة، احتفال، يوم وطني…): لا تُحسب «لم تُرصد»', 'tool'),
        tile('#/absexp', 'upload', 'كشف الغياب (Excel)', 'كشف عام لكل طالب ويوم للنسخ إلى نور', 'tool'),
        tile('#/tchmonth', 'chart', 'تقرير المعلمين الشهري', 'الغياب والتأخر والاستئذان والمناوبة لكل معلم – للموارد البشرية', 'tool'),
        tile('#/mtg', 'file', 'محاضر الاجتماعات واللجان', 'محضر PDF، والقرارات تتحول لمهام متابعة بمسؤول وموعد', 'tool'),
        tile('#/deleg', 'users', 'تفويض الرصد', 'تفويض معلم أو إداري لرصد التأخر الصباحي ودخول المعلمين الحصص', 'tool'),
        tile('#/subs', 'repeat', 'حصص الانتظار', 'توزيع آلي حسب جدول المعلمين ونصاب اليوم', 'tool'),
        tile('#/sugg', 'bulb', 'اقتراحات المعلمين لتطوير التطبيق', 'ما يقترحه المعلمون والإداريون، وتصنيفه والرد عليه', 'tool', 't_sgnew'),
        tile('#/exams', 'file', 'الاختبارات النهائية – لجنة التحكم والضبط', 'اللجان والطلاب، مراقبان في كل لجنة حسب جدول المعلمين، PDF معتمد للتوقيع، وإبلاغ المراقبين بالبريد والواتساب', 'tool', 't_exme'),
        tile('#/sublog', 'file', 'سجل حصص الانتظار', 'سجل رسمي بالفترة للزيارات والشواهد، مع الطباعة وPDF', 'tool'),
        tile('#/visitors', 'users', 'سجل زوار المدرسة', 'من في المدرسة الآن من أولياء الأمور وزوار الشركة ولمن جاؤوا، مع إبلاغ المقصود وتسجيل الخروج وملصق QR للبوابة', 'tool', 't_gst')]) +
      (isT ? '' : grid('طلباتي (الإداريون)', 'cal', [tile('#/myleave', 'cal', 'طلب استئذان', 'استئذان الإداريين: اطلب الخروج أثناء الدوام، ويعتمده إداري آخر', 'form')])) +
      vGroups('adm') + waSetCard() : '';
    // البرامج
    S.prg = (!mgr && /logistics/.test((u.roles || []).join(','))) ? '' : TMK_OFF ? vGroups('prg') : '<div id="mytmk"></div>' + grid('برنامج تمكين', 'award', [
        tile('#/tamkeen', 'award', mgr ? 'برنامج تمكين' : 'تمكين – روزنامتي', mgr ? 'روزنامة المجموعات والمعلمين المشرفين وفعاليات كل أسبوع' : 'الإذاعة وكلمة بعد الصلاة وبرنامج الاثنين وفعالية الأسبوع', 'tool'),
        mgr ? tile('#/tmkswap', 'repeat', 'تأجيل تمكين لغياب مشرف', 'تبديل الإذاعة أو الكلمة مع مجموعة اليوم التالي وإبلاغ المشرفَين', 'tool') : '']) +
      vGroups('prg');
    var isLog = /logistics/.test((u.roles || []).join(','));
    S.srv = (isLog || mgr || isGmH || isSecH) ? grid('الخدمات المساندة', 'brief', [tile('#/srv', 'alert', 'بلاغات الخدمات المساندة', 'النظافة والصيانة والمقصف والسلامة: بلاغ بالصورة، إسناد للفني أو حمادة، إغلاق بصورة', 'tool', 't_srv'),
      tile('#/rq', 'file', 'نماذج الخدمات (صرف مواد، تأمين باص، استلام مواد)', 'تعبئة النموذج وتوقيعه حياً، ويصل لمسؤول الخدمات بالبريد وفي التطبيق مع PDF', 'form'),
      tile('#/safe', 'shield', 'جولة السلامة الشهرية', 'الطفايات ومخارج الطوارئ والإنارة والإسعافات: كل خلل يتحول بلاغاً عاجلاً', 'tool'), (mgr || isLog) ? tile('#/clean', 'check', 'متابعة النظافة', 'جولات النظافة اليومية والأسبوعية والشهرية لكل قسم وعامله', 'tool') : '']) +
      ((isGmH || isSecH) ? grid('المحاضر والتقارير', 'file', [tile('#/mtg', 'file', 'محاضر الاجتماعات واللجان', 'محضر PDF، والقرارات تتحول لمهام متابعة', 'tool'), tile('#/absexp', 'upload', 'كشف الغياب (Excel)', 'كشف عام لكل طالب ويوم', 'tool'), tile('#/tchmonth', 'chart', 'تقرير المعلمين الشهري', 'للموارد البشرية', 'tool')]) : '') : '';
    var SECS = [['gen', 'globe', 'الإدارة العامة', 'c3'], ['adm', 'brief', 'إدارة الأقسام', 'c1'], ['srv', 'shield', 'الخدمات المساندة', 'c4'], ['tch', 'clip', isStf ? 'الإداري' : 'المعلم', 'c2'], ['stu', 'users', 'الطالب', 'c5'], ['prg', 'award', 'البرامج', 'c6']]
      .filter(function (x) { return S[x[0]] && S[x[0]].replace(/<div id="[a-z]+"><\/div>/g, '').length > 0; });
    var cur = get('home_sec', '');
    if (!SECS.some(function (x) { return x[0] === cur; })) cur = isT ? 'tch' : mgr && S.adm ? 'adm' : (SECS[0] || ['adm'])[0];
    if (SECS.length > 1) html += '<div class="quick secbar" style="grid-template-columns:repeat(' + SECS.length + ',1fr)">' + SECS.map(function (x) {
      return '<a href="javascript:void 0" data-sec="' + x[0] + '"' + (x[0] === cur ? ' class="on"' : '') + '><span class="qi ' + x[3] + '">' + ic(x[1]) + '<i class="sbn" id="sbn_' + x[0] + '"></i></span>' + x[2] + '</a>';
    }).join('') + '</div>';
    html += badgeCard();
    html += '<div id="alerts"></div>';
    SECS.forEach(function (x) { html += '<div class="homesec" data-hs="' + x[0] + '"' + (x[0] === cur ? '' : ' hidden') + '>' + S[x[0]] + '</div>'; });
    if (outbox().length) html += '<h2 class="sec">' + ic('upload') + ' بانتظار الإرسال</h2><div class="grid">' + tile('#/outbox', 'upload', outbox().length + ' إدخال محفوظ في الجهاز', '', 'alert') + '</div>';
    h(html);
    document.getElementById('out').onclick = function () { if (confirm('تسجيل الخروج من هذا الجهاز؟')) logout(); };
    bindBadgeCard();
    document.querySelectorAll('.secbar [data-sec]').forEach(function (x) {
      x.onclick = function () {
        set('home_sec', x.dataset.sec);
        document.querySelectorAll('.secbar [data-sec]').forEach(function (y) { y.classList.toggle('on', y === x); });
        document.querySelectorAll('.homesec').forEach(function (y) { y.hidden = y.dataset.hs !== x.dataset.sec; });
      };
    });
    var wm = document.getElementById('wamode'); if (wm) wm.onchange = function () { set('wa_mode', wm.value); viewHome(); toast('✓ حُفظت طريقة فتح واتساب على هذا الجهاز'); };
    var cached = get('home', null); if (cached) renderKpis(cached);
    refreshHome();
    loadMySubs();
    loadMyLate();
    loadMyPass();
    loadMyStar();
    loadMyPin();
    loadPassLive(); loadMisLive();
    loadMyMirror();
    loadMyRec();
    loadMyLeave();
    loadMyTmk();
    loadMyNow();
  }
  // ---------- يومي الآن: أين يجب أن يكون المعلم الآن، وما التالي، ومهام اليوم ----------
  function riyadhMins() {
    try { var t = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Riyadh', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(nowMs())).split(':'); return (+t[0] % 24) * 60 + (+t[1]); }
    catch (e) { var d = new Date(nowMs()); return d.getHours() * 60 + d.getMinutes(); }
  }
  function hm2m(s) { var m = String(s || '').match(/(\d{1,2}):(\d{2})/); return m ? (+m[1]) * 60 + (+m[2]) : null; }
  function m2hm(n) { return Math.floor(n / 60) + ':' + ('0' + (n % 60)).slice(-2); }
  /** المرحلة من اسم الفصل: حتى السادس ابتدائي (p)، وما بعده متوسط وثانوي (s) */
  function stageOf(c) { var m = String(c || '').match(/(\d+)/); return m && +m[1] <= 6 ? 'p' : 's'; }
  function bellMapFor(L, c) { var arr = (L && L.bells && L.bells[stageOf(c)]) || (L && L.bell) || [], o = {}; arr.forEach(function (x) { o[String(x.p)] = x; }); return o; }
  /** خط اليوم الزمني من الجدول: الحصص + الانتظار + المناوبة والإشراف والطابور (بداية ونهاية كل منها) */
  function dayTimeline(L, S) {
    var bell = {}; (L.bell || []).forEach(function (x) { bell[String(x.p)] = x; });
    var brk = bell['الفسحة'] || {}, pv = L.preview || { periods: [], duty: [] }, out = [];
    (pv.periods || []).forEach(function (x) { var b = bell[String(x.p)] || {}, tm = String(x.time || '').split('–'); out.push({ a: hm2m(tm[0]) != null ? hm2m(tm[0]) : hm2m(b.a), e: hm2m(tm[1]) != null ? hm2m(tm[1]) : hm2m(b.b), icon: '📘', kind: 'حصة', title: 'الحصة ' + x.p + ' – فصل ' + x.c, sub: x.s, c: x.c, p: x.p }); });
    ((S && S.list) || []).forEach(function (r) { var b = bellMapFor(L, r.c)[String(r.p)] || bell[String(r.p)] || {}; out.push({ a: hm2m(b.a), e: hm2m(b.b), icon: '🔄', kind: 'حصة انتظار', title: 'انتظار الحصة ' + r.p + ' – فصل ' + r.c, sub: r.s + ' بدلاً من أ. ' + r.t, c: r.c, p: r.p }); });
    (pv.duty || []).forEach(function (x) {
      var a = hm2m(x.time); if (a == null) return;
      var e = x.type === 'إشراف الفسحة' ? Math.max(a + 30, hm2m(brk.b) || 0) : a + (x.type === 'المناوبة الصباحية' ? 20 : 30);
      out.push({ a: a, e: e, icon: '🛡️', kind: 'مناوبة وإشراف', title: x.type, sub: [x.place && x.place !== 'جميع المراحل' ? x.place : '', x.task || ''].filter(Boolean).join(' – ') });
    });
    out = out.filter(function (x) { return x.a != null; }).sort(function (p, q) { return p.a - q.a; });
    var slot = ''; var n = riyadhMins();
    (L.bell || []).forEach(function (b) { var a = hm2m(b.a), e = hm2m(b.b); if (a != null && e != null && a <= n && n < e) slot = /^\d+$/.test(String(b.p)) ? 'الحصة ' + b.p : String(b.p); });
    return { items: out, slot: slot, now: n };
  }
  function nowCardHtml(D, opt) {
    opt = opt || {};
    var n = D.now, it = D.items, cur = it.filter(function (x) { return x.a <= n && n < (x.e || x.a + 45); }), next = it.filter(function (x) { return x.a > n; })[0];
    var last = it.length ? Math.max.apply(null, it.map(function (x) { return x.e || x.a; })) : 0;
    var line = function (x) { return x.icon + ' <b>' + esc(x.title) + '</b>' + (x.sub ? ' <small class="muted">' + esc(x.sub) + '</small>' : ''); };
    var html = '<div class="card nowcard"><div class="nowhd"><b>⏰ الآن ' + m2hm(n) + '</b>' + (D.slot ? '<span class="chip">' + esc(D.slot) + '</span>' : '') + '</div>';
    if (cur.length) html += cur.map(function (x) { return '<div class="nowcur">📍 ' + (opt.who ? 'المعلم الآن في: ' : 'أنت الآن في: ') + line(x) + '<br><small>حتى ' + m2hm(x.e || x.a + 45) + ' · بقي ' + ((x.e || x.a + 45) - n) + ' دقيقة</small>' +
      (x.c && opt.rec ? ' <button class="btn small" data-nowabs="' + esc(JSON.stringify({ c: String(x.c).split(/\s*\/\s*/)[0], p: x.p, t: '' })) + '">📝 رصد غياب ' + esc(x.c) + '</button>' : '') + '</div>'; }).join('');
    else if (!it.length) html += '<div class="muted">لا توجد لك حصص ولا مناوبة في جدول اليوم.</div>';
    else if (n >= last) html += '<div class="nowok">✓ انتهت حصصك ومناوباتك لهذا اليوم.</div>';
    else html += '<div class="muted">' + (opt.who ? 'لا حصة ولا مناوبة للمعلم الآن' : 'لا حصة ولا مناوبة لك الآن') + (D.slot ? ' (' + esc(D.slot) + ')' : '') + '.</div>';
    if (next) html += '<div class="nownext">⏭️ التالي ' + m2hm(next.a) + ' (بعد ' + (next.a - n) + ' دقيقة): ' + line(next) + '</div>';
    if (opt.list && it.length) html += '<div class="nowlist">' + it.map(function (x) {
      var st = (x.e || x.a + 45) <= n ? 'done' : x.a <= n ? 'on' : '';
      return '<div class="' + st + '"><span>' + m2hm(x.a) + '</span> ' + x.icon + ' ' + esc(x.title) + (st === 'done' ? ' ✓' : st === 'on' ? ' ◀ الآن' : '') + '</div>';
    }).join('') + '</div>';
    if (opt.extra) html += opt.extra;
    if (opt.link) html += '<a class="btn small" href="#/mytasks" style="margin-top:8px">📋 كل مهامي اليوم (التكليفات والخطة)</a>';
    return html + '</div>';
  }
  var nowData = null;
  function loadMyNow() {
    var box = document.getElementById('mynow'); if (!box || !state.token) return;
    var today = todayISO(), d = new Date(today + 'T12:00:00').getDay();
    if (d === 5 || d === 6) { box.innerHTML = '<div class="card nowcard"><b>🌴 إجازة نهاية الأسبوع</b><div class="muted">اضغط «مهامي اليوم» لترى مهام يوم الدراسة القادم.</div></div>'; return; }
    Promise.all([
      apiB('lvMine', { date: today, from: '05:00', to: '23:00', kind: 'ret' }).catch(function (e) { return { err: e.message }; }),
      apiB('subMine').catch(function () { return { list: [] }; }),
      apiB('asgMine', { date: today }).catch(function () { return null; })
    ]).then(function (R) {
      var L = R[0] || {}, A = R[2];
      if (L.previewErr) { box.innerHTML = '<div class="card nowcard"><b>📅 اليوم</b><div class="muted">' + esc(L.previewErr) + '</div></div>'; return; }
      if (L.err) { box.innerHTML = ''; return; }
      var todo = A ? (A.list || []).filter(function (x) { return !x.done; }) : [];
      nowData = { L: L, S: R[1], extra: todo.length ? '<div class="nowtodo"><b>📌 تكليفات اليوم (' + todo.length + '):</b> ' + todo.map(function (x) { return esc(x.title) + (x.time ? ' <small>' + esc(x.time) + '</small>' : ''); }).join(' · ') + '</div>' : '' };
      renderMyNow();
    });
  }
  function renderMyNow() {
    var box = document.getElementById('mynow'); if (!box || !nowData) return;
    box.innerHTML = nowCardHtml(dayTimeline(nowData.L, nowData.S), { list: true, link: true, rec: true, extra: nowData.extra });
    box.querySelectorAll('[data-nowabs]').forEach(function (x) { x.onclick = function () { set('preset_absence', JSON.parse(x.dataset.nowabs)); location.hash = '#/form/absence'; }; });
  }
  setInterval(function () { if (document.visibilityState === 'visible' && document.getElementById('mynow')) renderMyNow(); }, 60000);
  // ---------- مراية المعلم: رصد الغياب في كل حصة + أداء الحصص + دخوله الفصل ----------
  function loadMyMirror() {
    var box = document.getElementById('mymirror'); if (!box || !state.token || !/teacher/.test(((state.user || {}).roles || []).join(','))) return;
    apiB('myMirror').then(function (j) { box.innerHTML = mirrorHtml(j); }).catch(function () {});
  }
  function mirrorHtml(j) {
    if (!j || j.holiday || (!(j.list || []).length && !(j.week || []).length)) return '';
    var C = { ok: ['#e7f4e1', '#5a9b3c', '✓ رصدت'], late: ['#fff1e0', '#e67e22', '⏱ تأخر الرصد'], miss: ['#fdeaea', '#c0392b', '✗ لم ترصد'], now: ['#eaf6fc', '#1A9BD7', '◀ جارية – ارصد الآن'], soon: ['#f1f3f5', '#9aa5ad', 'لم تبدأ'] };
    var cell = function (c, inner) { return '<div style="flex:1 1 92px;min-width:92px;background:' + c[0] + ';border:2px solid ' + c[1] + ';border-radius:10px;padding:6px;text-align:center;font-size:12.5px">' + inner + '</div>'; };
    var html = '<div class="card" style="border-inline-start:4px solid #1A9BD7"><b>🪞 مرآتي اليوم</b>';
    if (j.list.length) {
      html += '<div style="font-size:13px;margin:8px 0 4px"><b>رصد الغياب في كل حصة</b></div><div style="display:flex;gap:6px;flex-wrap:wrap">' +
        j.list.map(function (x) { var c = C[x.rec] || C.soon; return cell(c, '<b>ح' + x.p + ' · ' + esc(x.c) + '</b><br><span style="color:' + c[1] + ';font-weight:700">' + c[2] + '</span>' + (x.recAt ? '<br><small>' + esc(x.recAt) + '</small>' : '')); }).join('') + '</div>';
      html += '<div style="font-size:13px;margin:10px 0 4px"><b>حصصي اليوم</b></div>' + j.list.map(function (x) {
        var don = x.rec === 'ok' || x.rec === 'late', miss = x.rec === 'miss', c = don ? C.ok : miss ? C.miss : x.rec === 'now' ? C.now : C.soon, e = x.ent;
        var en = !e ? '' : e.st === 'في وقته' ? ' <span class="chip ok">دخلت في وقتك</span>' : e.st === 'متأخر' ? ' <span class="chip warn">تأخرت ' + e.late + ' دقيقة (دخلت ' + esc(e.inT) + ')</span>' : ' <span class="chip bad">لم تدخل الحصة</span>';
        return '<div style="background:' + c[0] + ';border-inline-start:5px solid ' + c[1] + ';border-radius:8px;padding:6px 10px;margin:4px 0;font-size:13.5px"><b>الحصة ' + x.p + '</b> <small>' + esc(x.a) + '–' + esc(x.b) + '</small> · فصل <b>' + esc(x.c) + '</b> · ' + esc(x.s) +
          (x.orig ? ' <small>(انتظار بدل أ. ' + esc(x.orig) + ')</small>' : '') + ' · <b style="color:' + c[1] + '">' + (don ? 'أدّيتها ✓' : miss ? 'لم تؤدّها ✗' : x.rec === 'now' ? 'جارية' : 'لم تبدأ') + '</b>' + en + '</div>';
      }).join('');
    }
    if (j.week.length) html += '<div class="warnbox" style="margin-top:8px"><b>🔔 تنبيهات دخول الحصص هذا الأسبوع:</b>' + j.week.map(function (w) {
      return '<div style="margin-top:3px">' + esc(w.day) + ' ' + esc(String(w.date).split('-').reverse().join('/')) + ' – الحصة ' + w.p + ' فصل ' + esc(w.c) + ': ' +
        (w.st === 'متأخر' ? 'تأخرت ' + w.late + ' دقيقة (بداية الحصة ' + esc(w.from) + '، دخلت ' + esc(w.inT) + ')' : 'لم تدخل الحصة') + (w.viol && w.viol !== 'قيد الإصدار' ? ' – 📄 مساءلة ' + esc(w.viol) : '') + '</div>';
    }).join('') + '<div class="muted" style="font-size:12.5px;margin-top:4px">إجمالي مرات التأخر عن الحصص منذ بداية العام: ' + j.total + '. التأخر عن الحصة مرتين في الأسبوع تترتب عليه مساءلة.</div></div>';
    return html + '</div>';
  }
  // ---------- وضع الشاشة الذكية في الفصل (Kiosk) ----------
  function kioskCfg() { var k = get('kiosk', null); return k && k.c && k.dev ? k : null; }
  var KSK = { timer: null, idleT: null };
  function kskNow() { var d = rNow(); return d.getHours() * 60 + d.getMinutes() + (get('kiosk_skew2', 0) || 0); }
  function kskFmt(m) { m = Math.max(0, Math.round(m)); return m + ' دقيقة'; }
  function kskHm(m) { return ('0' + Math.floor(m / 60)).slice(-2) + ':' + ('0' + (m % 60)).slice(-2); }
  (function () {
    var st = document.createElement('style');
    st.textContent = 'body.kiosk .topbar{display:none}body.kiosk #app{max-width:1100px}#kbar{position:sticky;top:0;z-index:50;background:#0b4f72;color:#fff;padding:10px 14px;display:flex;gap:10px;align-items:center;flex-wrap:wrap;font-size:17px;border-bottom:4px solid #8DB56B}' +
      '#kbar b{color:#ffd24a}#kbar .sp{flex:1}#kbar button{font-size:16px;padding:8px 14px;border-radius:10px;border:0;cursor:pointer}#kbar .h{background:#8DB56B;color:#fff}#kbar .o{background:#c0392b;color:#fff}' +
      '.kbig{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:14px;margin:14px 0}.kbig a{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;min-height:130px;border-radius:18px;color:#fff;text-decoration:none;font-size:24px;font-weight:800;box-shadow:0 3px 10px rgba(0,0,0,.12)}' +
      '.kbig a small{font-size:14px;font-weight:normal;opacity:.9}.kpad{display:grid;grid-template-columns:repeat(3,90px);gap:10px;justify-content:center;margin:10px auto}.kpad button{height:70px;font-size:30px;font-weight:800;border-radius:14px;border:2px solid #1A9BD7;background:#fff;color:#0b4f72}' +
      '.kdots{display:flex;gap:14px;justify-content:center;margin:8px 0}.kdots i{width:22px;height:22px;border-radius:50%;border:3px solid #1A9BD7}.kdots i.on{background:#1A9BD7}';
    document.head.appendChild(st);
  })();
  function kioskBarOff() { var b = document.getElementById('kbar'); if (b) b.remove(); clearInterval(KSK.timer); KSK.timer = null; }
  function kioskOut() { kioskBarOff(); del('kiosk_end'); del('kiosk_lesson'); state.token = ''; state.user = null; state.menu = null; del('token'); del('user'); del('menu'); del('home'); del('live_pass'); del('live_mis'); location.hash = '#/kiosk'; route(); }
  function kioskBar() {
    var u = state.user || {}, L = get('kiosk_lesson', {}) || {}, end = get('kiosk_end', 0), nx = get('kiosk_next', null);
    var b = document.getElementById('kbar');
    if (!b) { b = document.createElement('div'); b.id = 'kbar'; document.body.insertBefore(b, document.getElementById('app')); }
    var draw = function () {
      var left = end - kskNow();
      if (left <= 0) return kioskOut();
      b.innerHTML = '<span>🏫 فصل <b>' + esc(u.kiosk) + '</b></span><span>👤 أ. ' + esc(u.name) + '</span><span>📘 الحصة ' + esc(L.p) + ' – ' + esc(L.s || '') + '</span>' +
        '<span>⏱ باقي <b>' + kskFmt(left) + '</b></span>' + (nx ? '<span>⏭ التالية: ' + esc(nx.s) + ' (' + esc(nx.a || kskHm(nx.from)) + ')</span>' : '') +
        '<span class="sp"></span><button class="h" id="kh" type="button">🏠 الرئيسية</button><button class="o" id="ko" type="button">🚪 خروج</button>';
      document.getElementById('kh').onclick = function () { location.hash = '#/kiosk'; route(); };
      document.getElementById('ko').onclick = function () { if (confirm('إنهاء جلستك على شاشة الفصل؟')) kioskOut(); };
    };
    draw(); clearInterval(KSK.timer); KSK.timer = setInterval(draw, 15000);
  }
  function kioskRoute() {
    document.body.classList.add('kiosk');
    var u = state.user || {};
    if (!state.token || !u.kiosk) { kioskBarOff(); viewKioskIdle(); return true; }
    if (kskNow() >= (get('kiosk_end', 0) || 0)) { kioskOut(); return true; }
    kioskBar(); clearInterval(KSK.idleT);
    var m = (location.hash || '').match(/^#\/(\w+)(?:\/([\w-]+))?/) || [];
    if ((m[1] === 'form' && m[2] === 'absence') || m[1] === 'pass' || m[1] === 'pts') return false;
    viewKioskHome(); return true;
  }
  function viewKioskIdle() {
    var K = kioskCfg(), pin = '';
    h('<div id="kidle"><div class="loading">جارٍ التحميل…</div></div>');
    var draw = function (j) {
      var b = document.getElementById('kidle'); if (!b) return;
      if (j) { set('kiosk_skew2', j.now - (rNow().getHours() * 60 + rNow().getMinutes())); KSK.J = j; }
      j = KSK.J; if (!j) return;
      var now = kskNow(), cur = j.cur, nx = j.next;
      var curH = j.holiday ? '<div style="font-size:26px">اليوم إجازة 🌴</div>' : cur ? '<div style="font-size:22px">الحصة الآن</div><div style="font-size:34px;font-weight:800;color:#0b4f72">الحصة ' + esc(cur.p) + ' · ' + esc(cur.s) + '</div><div style="font-size:22px">أ. ' + esc(cur.t) + '</div>' +
        '<div style="background:#e8eef2;border-radius:12px;height:18px;overflow:hidden;margin:10px auto;max-width:600px"><i style="display:block;height:100%;width:' + Math.max(0, Math.min(100, Math.round((now - cur.from) / Math.max(1, cur.to - cur.from) * 100))) + '%;background:linear-gradient(90deg,#8DB56B,#1A9BD7)"></i></div>' +
        '<div style="font-size:26px">⏱ باقي <b style="color:#c0392b">' + kskFmt(cur.to - now) + '</b> · تنتهي ' + esc(cur.b || kskHm(cur.to)) + '</div>' : '<div style="font-size:26px;color:#555">لا توجد حصة الآن</div>';
      b.innerHTML = '<div style="text-align:center;padding:10px">' +
        '<div style="display:flex;align-items:center;justify-content:center;gap:12px"><img src="icons/logo.png" style="width:64px;height:64px;object-fit:contain"><div><div style="font-size:42px;font-weight:800;color:#1A9BD7">فصل ' + esc(K.c) + '</div><div class="muted" style="font-size:18px">' + esc(j.day || '') + ' · ' + esc(String(j.date || '').split('-').reverse().join('/')) + ' · ' + kskHm(now) + '</div></div></div>' +
        '<div class="card" style="margin-top:12px">' + curH + (nx ? '<div style="font-size:20px;margin-top:8px">⏭ الحصة التالية: <b>' + esc(nx.s) + '</b> مع أ. ' + esc(nx.t) + ' الساعة ' + esc(nx.a || kskHm(nx.from)) + '</div>' : '') + '</div>' +
        '<div style="display:flex;gap:12px;flex-wrap:wrap;justify-content:center">' + (j.rank ? '<div class="card" style="flex:1;min-width:220px;border-top:4px solid #1A9BD7"><div style="font-size:18px">🏫 ترتيب الفصل هذا الأسبوع</div><div style="font-size:40px;font-weight:800;color:#1A9BD7">' + (['', '🥇', '🥈', '🥉'][j.rank] || j.rank) + ' <small style="font-size:18px;color:#777">من ' + j.of + '</small></div></div>' : '') +
        (j.star ? '<div class="card" style="flex:1;min-width:220px;border-top:4px solid #d4a017"><div style="font-size:18px">🌟 نجم الفصل هذا الأسبوع</div><div style="font-size:28px;font-weight:800;color:#b8860b">' + esc(j.star.n) + '</div><div>' + j.star.v + ' نقطة</div></div>' : '') + '</div>' +
        '<div class="card" style="max-width:420px;margin:12px auto"><div style="font-size:20px;font-weight:bold">🔐 دخول معلم الحصة</div><div class="muted">اكتب رمزك المكوّن من 4 أرقام</div><div class="kdots">' + [0, 1, 2, 3].map(function (i) { return '<i class="' + (i < pin.length ? 'on' : '') + '"></i>'; }).join('') + '</div>' +
        '<div id="kerr" class="err" style="display:none"></div><div class="kpad">' + [1, 2, 3, 4, 5, 6, 7, 8, 9, 'C', 0, '⌫'].map(function (k) { return '<button type="button" data-k="' + k + '">' + k + '</button>'; }).join('') + '</div></div></div>';
      Array.prototype.forEach.call(b.querySelectorAll('[data-k]'), function (x) {
        x.onclick = function () {
          var k = x.dataset.k; if (k === 'C') pin = ''; else if (k === '⌫') pin = pin.slice(0, -1); else if (pin.length < 4) pin += k;
          draw(); if (pin.length === 4) login();
        };
      });
    };
    var login = function () {
      var p = pin; pin = ''; var e0 = document.getElementById('kerr');
      api('kioskLogin', { c: K.c, dev: K.dev, pin: p }, 30000).then(function (j) {
        if (j.admin) { if (confirm('أ. ' + j.name + ': هل تريد إلغاء وضع الشاشة الذكية على هذا الجهاز؟')) { del('kiosk'); document.body.classList.remove('kiosk'); clearInterval(KSK.idleT); location.hash = '#/login'; route(); } else draw(); return; }
        j.user = j.user || {}; j.user.kiosk = j.c; j.user.roles = ['teacher'];
        state.token = j.token; state.user = j.user; state.menu = j.menu; set('token', j.token); set('user', j.user); set('menu', j.menu);
        set('kiosk_skew2', j.now - (rNow().getHours() * 60 + rNow().getMinutes()));
        set('kiosk_end', j.end); set('kiosk_lesson', j.lesson); set('kiosk_next', j.next);
        clearInterval(KSK.idleT); toast('أهلاً أ. ' + j.user.name + ' 👋'); location.hash = '#/kiosk'; route();
      }).catch(function (e) { draw(); var x = document.getElementById('kerr'); if (x) { x.textContent = e.net ? 'تعذر الاتصال' : e.message; x.style.display = 'block'; } });
    };
    var load = function () { api('kioskIdle', { c: K.c, dev: K.dev }, 30000).then(draw).catch(function (e) { var b = document.getElementById('kidle'); if (b && !KSK.J) b.innerHTML = '<div class="err">' + esc(e.message) + '</div>'; }); };
    load(); clearInterval(KSK.idleT); KSK.idleT = setInterval(function () { if (!document.getElementById('kidle')) return clearInterval(KSK.idleT); if (pin) return; load(); }, 60000);
  }
  function viewKioskHome() {
    var u = state.user || {}, L = get('kiosk_lesson', {}) || {};
    h('<div class="kbig">' +
      '<a href="#" id="kabs" style="background:linear-gradient(135deg,#1A9BD7,#0b4f72)">📝 رصد الغياب<small>الحصة ' + esc(L.p) + ' · فصل ' + esc(u.kiosk) + '</small></a>' +
      '<a href="#/pass" style="background:linear-gradient(135deg,#8DB56B,#3d6b22)">🚻 خروج طالب<small>دورة المياه · المقصف · الإدارة</small></a>' +
      '<a href="#/pts" style="background:linear-gradient(135deg,#e0b020,#b8860b)">⭐ نجوم التحفيز<small>ذهبية · فضية · برونزية</small></a>' +
      '<a href="#kmir" id="kmirb" style="background:linear-gradient(135deg,#7d5ba6,#4b3276)">🪞 مرآة الفصل<small>غياب اليوم · الخارجون · النجوم</small></a></div><div id="kmir"><div class="loading">جارٍ تحميل مرآة الفصل…</div></div>');
    document.getElementById('kabs').onclick = function (e) { e.preventDefault(); set('preset_absence', { c: u.kiosk, p: L.p, t: '' }); location.hash = '#/form/absence'; };
    document.getElementById('kmirb').onclick = function (e) { e.preventDefault(); var m = document.getElementById('kmir'); if (m) m.scrollIntoView({ behavior: 'smooth' }); };
    api('kioskMirror', {}, 60000).then(function (j) {
      var b = document.getElementById('kmir'); if (!b) return;
      var box = function (t, col, L, f) { return '<div class="card" style="flex:1;min-width:240px;border-top:4px solid ' + col + '"><b style="font-size:18px">' + t + ' (' + L.length + ')</b><div style="font-size:16px;line-height:1.9;margin-top:4px">' + (L.length ? L.map(f).join('<br>') : '<span class="muted">لا يوجد ✓</span>') + '</div></div>'; };
      var IC = { 'ذهبية': '🥇', 'فضية': '🥈', 'برونزية': '🥉' };
      b.innerHTML = '<h2 class="sec">🪞 مرآة فصل ' + esc(j.c) + ' اليوم</h2><div style="display:flex;gap:10px;flex-wrap:wrap">' +
        box('❌ الغائبون', '#c0392b', j.abs, function (x) { return esc(x.n) + ' <small class="muted">' + esc(x.st) + (x.p ? ' – ح' + esc(x.p) : '') + '</small>'; }) +
        box('⏰ المتأخرون', '#e67e22', j.late, function (x) { return esc(x.n); }) +
        box('🚻 خرجوا من الفصل', '#1A9BD7', j.out, function (x) { return (x.back ? '' : '🔴 ') + esc(x.n) + ' <small class="muted">' + esc(x.dest) + ' ' + esc(x.out) + (x.back ? '–' + esc(x.back) : ' (خارج الآن)') + '</small>'; }) +
        box('⭐ نجوم اليوم', '#d4a017', j.stars, function (x) { return (IC[x.star] || '') + ' ' + esc(x.n) + ' <small class="muted">' + esc(x.cat) + ' · أ. ' + esc(x.t) + '</small>'; }) +
        box('🏆 أبطال الفصل هذا الأسبوع', '#3d6b22', j.top, function (x, i) { return (['🥇', '🥈', '🥉'][i] || (i + 1) + '.') + ' ' + esc(x.n) + ' <b>' + x.v + '</b>'; }) + '</div>';
    }).catch(function (e) { if (e.auth) return kioskOut(); var b = document.getElementById('kmir'); if (b) b.innerHTML = '<div class="err">' + esc(e.message) + '</div>'; });
  }
  // تهيئة الشاشة (للوكيل) + رمز المعلم في تطبيقه
  function viewKioskSetup() {
    var back = '<button class="back" data-go="#/home">→ الرئيسية</button>';
    h(back + '<h1>🖥️ الشاشات الذكية في الفصول</h1><div id="ksb"><div class="loading">جارٍ التحميل…</div></div>');
    api('kioskAdmin', {}, 60000).then(function (j) {
      var b = document.getElementById('ksb'); if (!b) return;
      b.innerHTML = '<div class="card"><b>تهيئة هذا الجهاز كشاشة فصل</b><div class="muted" style="font-size:13px;margin:4px 0">افتح التطبيق على الشاشة الذكية بحسابك، اختر الفصل، فيتحول الجهاز إلى شاشة الفصل ويُسجَّل خروجك منه. لإلغاء الوضع لاحقاً: اكتب رمزك على شاشة الفصل خارج الحصص.</div>' +
        '<div class="ptabs" style="flex-wrap:wrap">' + j.classes.map(function (c) { return '<button class="btn" data-kc="' + esc(c) + '">' + esc(c) + '</button>'; }).join('') + '</div></div>' +
        '<h2 class="sec">🔑 رموز المعلمين (' + j.pins.length + ')</h2><div class="muted" style="font-size:13px">كل معلم يرى رمزه في رئيسية تطبيقه. الرمز يفتح شاشة الفصل أثناء حصته فقط.</div><div class="card" style="overflow-x:auto"><table style="width:100%;font-size:14px;border-collapse:collapse">' +
        j.pins.map(function (p) { return '<tr style="border-bottom:1px solid #eee"><td style="padding:4px">' + esc(p.name) + '</td><td style="text-align:center;font-weight:800;letter-spacing:3px">' + esc(p.pin) + '</td></tr>'; }).join('') + '</table></div>';
      Array.prototype.forEach.call(b.querySelectorAll('[data-kc]'), function (x) {
        x.onclick = function () {
          if (!confirm('تحويل هذا الجهاز إلى شاشة فصل ' + x.dataset.kc + '؟ سيُسجَّل خروجك من التطبيق على هذا الجهاز.')) return;
          api('kioskAdmin', { c: x.dataset.kc }, 30000).then(function (r) { set('kiosk', { c: r.c, dev: r.dev }); logout(false); location.hash = '#/kiosk'; route(); }).catch(function (e) { toast(e.message, 5000); });
        };
      });
    }).catch(function (e) { if (e.auth) return logout(true); var b = document.getElementById('ksb'); if (b) b.innerHTML = '<div class="err">' + esc(e.message) + '</div>'; });
  }
  function loadMyPin() {
    var box = document.getElementById('mypin'); if (!box || !state.token || kioskCfg()) return;
    var c = get('my_pin', ''); var show = function (p) { box.innerHTML = p ? '<div class="card" style="border-inline-start:5px solid #0b4f72;padding:8px 12px">🖥️ رمزك لشاشة الفصل الذكية: <b style="font-size:20px;letter-spacing:4px">' + esc(p) + '</b> <small class="muted">(لا تشاركه أحداً)</small></div>' : ''; };
    if (c) show(c);
    apiB('kioskPin').then(function (j) { set('my_pin', j.pin); show(j.pin); }).catch(function () {});
  }
  // ---------- نقاط التحفيز: نجوم المعلم أثناء الحصة + لوحة الشرف ----------
  var PTS = { star: 'ذهبية', cat: '', c: '', q: '' };
  var PTS_IC = { 'ذهبية': '🥇', 'فضية': '🥈', 'برونزية': '🥉' };
  var PTS_PER = { w: 'هذا الأسبوع', m: 'هذا الشهر', t: 'المجموع', lw: 'الأسبوع الماضي' };
  function loadMyStar() {
    var box = document.getElementById('mystar'); if (!box || !state.token) return;
    apiB('ptsLesson', { lite: 1 }).then(function (j) {
      if (j.holiday || !j.cur || !j.cur.length) { box.innerHTML = ''; return; }
      var c = j.cur.map(function (x) { return x.c; }), used = c.reduce(function (n, k) { return n + ((j.used || {})[k] || []).length; }, 0), max = j.max * c.length;
      box.innerHTML = '<a class="card" href="#/pts" style="display:block;border-inline-start:5px solid #d4a017;text-decoration:none;color:inherit"><b>⭐ امنح نجمة تحفيز</b> <small class="muted">الحصة ' + esc(j.cur[0].p) + ' · ' + esc(c.join(' / ')) + '</small>' +
        '<div class="muted" style="font-size:13px">' + (max - used > 0 ? 'متبقٍ لك ' + (max - used) + ' من ' + max + ' نجوم في هذه الحصة · ذهبية 3 · فضية 2 · برونزية 1' : 'استخدمت كل نجوم هذه الحصة ✓') + '</div></a>';
    }).catch(function () {});
  }
  function viewPtsGive() {
    var back = '<button class="back" data-go="#/home">→ الرئيسية</button>';
    h(back + '<h1>⭐ نجوم التحفيز</h1><div id="ptb"><div class="loading">جارٍ التحميل…</div></div>');
    api('ptsLesson', {}, 60000).then(function (j) {
      var b = document.getElementById('ptb'); if (!b) return;
      if (j.holiday) { b.innerHTML = '<div class="infoline">اليوم إجازة.</div>'; return; }
      if (!j.cur.length) { b.innerHTML = '<div class="infoline">تُمنح النجوم أثناء حصتك فقط. لا توجد لديك حصة الآن.</div><div class="vbtns"><a class="btn ghost" href="#/honor">🏆 لوحة الشرف</a></div>'; return; }
      var cls = j.cur.map(function (x) { return x.c; }); if (cls.indexOf(PTS.c) < 0) PTS.c = cls[0];
      if (j.cats.indexOf(PTS.cat) < 0) PTS.cat = j.cats[0];
      var draw = function () {
        var L = j.cur.filter(function (x) { return x.c === PTS.c; })[0], used = j.used[PTS.c] || [], left = j.max - used.length, q = PTS.q;
        var html = '<div class="card" style="border-inline-start:5px solid #d4a017"><b>الحصة ' + esc(L.p) + ' · فصل ' + esc(L.c) + '</b> <small class="muted">' + esc(L.s) + '</small>' +
          '<div style="margin-top:4px;font-size:15px">متبقٍ لك <b style="color:' + (left ? '#3d6b22' : '#c0392b') + '">' + left + '</b> من ' + j.max + ' نجوم في هذه الحصة</div>' +
          (cls.length > 1 ? '<div class="ptabs">' + cls.map(function (c) { return '<button class="btn small ' + (c === PTS.c ? '' : 'ghost') + '" data-zc="' + esc(c) + '">' + esc(c) + '</button>'; }).join('') + '</div>' : '') + '</div>';
        if (left > 0) {
          html += '<div class="ptabs">' + Object.keys(j.stars).map(function (s) { return '<button class="btn small ' + (s === PTS.star ? '' : 'ghost') + '" data-zs="' + esc(s) + '">' + PTS_IC[s] + ' ' + esc(s) + ' (' + j.stars[s] + ')</button>'; }).join('') + '</div>' +
            '<div style="display:flex;gap:6px;flex-wrap:wrap;margin:6px 0">' + j.cats.map(function (c) { return '<button class="pill' + (c === PTS.cat ? ' on' : '') + '" type="button" data-zk="' + esc(c) + '">' + esc(c) + '</button>'; }).join('') + '</div>' +
            '<div class="muted" style="font-size:12.5px;margin-bottom:6px">اختر النجمة والسبب، ثم اضغط اسم الطالب.</div>' +
            '<div class="toolbar"><input type="search" id="zq" placeholder="🔎 ابحث باسم الطالب…" value="' + esc(q) + '"></div>' +
            '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:6px">' + ((j.roster || {})[PTS.c] || []).map(function (s) {
              var mine = used.filter(function (u) { return u.name === s.n; }).map(function (u) { return PTS_IC[u.star]; }).join('');
              return '<button class="btn ghost zrow" data-zn="' + esc(s.n) + '" style="text-align:start;display:flex;justify-content:space-between;gap:4px"><span>' + esc(s.n) + ' ' + mine + '</span><small class="muted">' + s.ic + ' ' + s.t + '</small></button>';
            }).join('') + '</div>';
        } else html += '<div class="infoline">✓ استخدمت كل نجوم هذه الحصة. شكراً لتحفيزك طلابك!</div>';
        html += '<h2 class="sec">نجومك في هذه الحصة (' + used.length + ')</h2>' + (used.length ? used.map(function (u) {
          return '<div class="card" style="padding:8px 10px;display:flex;justify-content:space-between;gap:6px;align-items:center;flex-wrap:wrap"><span>' + PTS_IC[u.star] + ' <b>' + esc(u.name) + '</b> · ' + esc(u.cat) + ' <small class="muted">' + esc(u.tm) + '</small></span>' +
            '<button class="btn small ghost" data-zd="' + esc(u.no) + '">✕ إلغاء</button></div>';
        }).join('') : '<div class="infoline">لم تمنح نجوماً بعد في هذه الحصة.</div>') + '<div class="vbtns" style="margin-top:8px"><a class="btn ghost" href="#/honor">🏆 لوحة الشرف</a></div>';
        b.innerHTML = html;
        var on = function (sel, fn) { Array.prototype.forEach.call(b.querySelectorAll(sel), function (x) { x.onclick = function () { fn(x); }; }); };
        on('[data-zc]', function (x) { PTS.c = x.dataset.zc; draw(); });
        on('[data-zs]', function (x) { PTS.star = x.dataset.zs; draw(); });
        on('[data-zk]', function (x) { PTS.cat = x.dataset.zk; draw(); });
        on('[data-zn]', function (x) {
          x.disabled = true;
          api('ptsGive', { c: PTS.c, name: x.dataset.zn, star: PTS.star, cat: PTS.cat }, 60000).then(function (r) {
            toast(PTS_IC[PTS.star] + ' نجمة ' + PTS.star + ' لـ ' + x.dataset.zn + ' (+' + r.pts + ')', 3500); PTS.q = ''; viewPtsGive();
          }).catch(function (e) { x.disabled = false; if (e.auth) return logout(true); toast(e.message, 5000); });
        });
        on('[data-zd]', function (x) {
          if (!confirm('إلغاء هذه النجمة؟')) return; x.disabled = true;
          api('ptsDel', { no: x.dataset.zd }, 60000).then(function () { toast('✓ أُلغيت النجمة'); viewPtsGive(); }).catch(function (e) { x.disabled = false; toast(e.message, 5000); });
        });
        var zq = document.getElementById('zq');
        if (zq) { zq.oninput = function () { PTS.q = zq.value.trim(); Array.prototype.forEach.call(b.querySelectorAll('.zrow'), function (r) { r.style.display = !PTS.q || r.dataset.zn.indexOf(PTS.q) >= 0 ? '' : 'none'; }); }; if (PTS.q) zq.oninput(); }
      };
      draw();
    }).catch(function (e) { if (e.auth) return logout(true); var b = document.getElementById('ptb'); if (b) b.innerHTML = '<div class="err">' + esc(e.message) + '</div>'; });
  }
  // ---------- ملف الطالب الموحد + الطلاب المعرّضون للخطر ----------
  var STU = { k: '', c: '', q: '', cls: null, role: '', from: '' };
  var STU_LV = { red: ['🔴', 'خطر مرتفع', '#c0392b', '#fdecea'], yellow: ['🟡', 'يحتاج متابعة', '#b7791f', '#fff8e1'], watch: ['🔵', 'مراقبة', '#1A9BD7', '#e8f4fb'] };
  function stuFmt(d) { return String(d || '').slice(0, 10).split('-').reverse().join('/'); }
  function stuOpen(k, from) { STU.k = k; STU.from = from || ''; var m = String(k).match(/^(\S+)\s*-/); if (m) STU.c = m[1]; if (location.hash === '#/stu') viewStu(); else location.hash = '#/stu'; }
  function viewStu() {
    var back = '<button class="back" data-go="' + (STU.from || '#/home') + '">→ ' + (STU.from === '#/risk' ? 'الطلاب المعرّضون للخطر' : 'الرئيسية') + '</button>';
    h(back + '<h1>🗂️ ملف الطالب</h1><div id="stp"></div><div id="stb"></div>');
    var pick = function () {
      var p = document.getElementById('stp'); if (!p) return;
      var C = STU.cls || {}, cl = Object.keys(C).sort(function (a, b) { return parseInt(a, 10) - parseInt(b, 10) || a.localeCompare(b); });
      if (!cl.length) { p.innerHTML = '<div class="infoline">لا توجد فصول مسندة لك في الجدول.</div>'; return; }
      if (cl.indexOf(STU.c) < 0) STU.c = cl[0];
      var q = STU.q, all = q ? [].concat.apply([], cl.map(function (c) { return C[c].filter(function (n) { return n.indexOf(q) >= 0; }).map(function (n) { return [c, n]; }); })).slice(0, 40) : C[STU.c].map(function (n) { return [STU.c, n]; });
      p.innerHTML = '<details class="card" ' + (STU.k ? '' : 'open') + ' id="stpd"><summary style="cursor:pointer;font-weight:bold">🔎 اختر الطالب' + (STU.k ? ' <small class="muted">(' + esc(STU.k) + ')</small>' : '') + '</summary>' +
        '<div class="toolbar" style="margin-top:6px"><input type="search" id="stq" placeholder="ابحث باسم الطالب في كل الفصول…" value="' + esc(q) + '"></div>' +
        (q ? '' : '<div class="ptabs">' + cl.map(function (c) { return '<button class="btn small ' + (c === STU.c ? '' : 'ghost') + '" data-sc="' + esc(c) + '">' + esc(c) + '</button>'; }).join('') + '</div>') +
        '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:6px">' + all.map(function (x) {
          var k = x[0] + ' - ' + x[1]; return '<button class="btn ghost" style="text-align:start' + (k === STU.k ? ';border:2px solid #1A9BD7' : '') + '" data-sk="' + esc(k) + '">' + esc(x[1]) + (q ? ' <small class="muted">' + esc(x[0]) + '</small>' : '') + '</button>';
        }).join('') + (all.length ? '' : '<div class="muted">لا نتائج</div>') + '</div></details>';
      Array.prototype.forEach.call(p.querySelectorAll('[data-sc]'), function (x) { x.onclick = function () { STU.c = x.dataset.sc; pick(); document.getElementById('stpd').open = true; }; });
      Array.prototype.forEach.call(p.querySelectorAll('[data-sk]'), function (x) { x.onclick = function () { STU.k = x.dataset.sk; STU.q = ''; pick(); stuLoad(); }; });
      var s = document.getElementById('stq'); if (s) s.oninput = function () { STU.q = s.value.trim(); var pos = s.selectionStart; pick(); var t = document.getElementById('stq'); if (t) { t.focus(); try { t.setSelectionRange(pos, pos); } catch (e) {} } document.getElementById('stpd').open = true; };
    };
    var go = function () { pick(); if (STU.k) stuLoad(); };
    if (STU.cls) return go();
    document.getElementById('stp').innerHTML = '<div class="loading">جارٍ التحميل…</div>';
    api('stuFile', {}, 60000).then(function (j) { STU.cls = j.classes; STU.role = j.role; go(); })
      .catch(function (e) { if (e.auth) return logout(true); var p = document.getElementById('stp'); if (p) p.innerHTML = '<div class="err">' + esc(e.message) + '</div>'; });
  }
  function stuLoad() {
    var b = document.getElementById('stb'); if (!b) return;
    b.innerHTML = '<div class="card"><div class="loading">جارٍ تجميع ملف ' + esc(STU.k) + '…</div></div>';
    api('stuFile', { k: STU.k }, 90000).then(function (j) { STU.last = j; stuDraw(j); })
      .catch(function (e) { if (e.auth) return logout(true); var x = document.getElementById('stb'); if (x) x.innerHTML = '<div class="err">' + esc(e.message) + '</div>'; });
  }
  function stuBox(v, label, color, bg) { return '<div style="flex:1;min-width:110px;background:' + (bg || '#f3f7f9') + ';border-radius:12px;padding:8px;text-align:center"><div style="font-size:24px;font-weight:800;color:' + (color || '#0b4f72') + '">' + v + '</div><div class="muted" style="font-size:12px">' + label + '</div></div>'; }
  function stuDraw(j) {
    var b = document.getElementById('stb'); if (!b || j.k !== STU.k) return;
    var a = j.abs, d30 = a.d30, al = a.all, html = '';
    html += '<div class="card" style="border-top:5px solid #1A9BD7"><div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;align-items:center"><div><div style="font-size:21px;font-weight:800;color:#0b4f72">' + esc(j.name) + '</div><div class="muted">الصف ' + esc(j.c) + (j.pts ? ' · ' + j.pts.ic + ' ' + esc(j.pts.lv) + ' · ' + j.pts.t + ' نقطة' + (j.pts.rank ? ' · ترتيبه ' + j.pts.rank + ' من ' + j.pts.of + ' في فصله' : '') : '') + '</div></div>' +
      '<div style="display:flex;gap:6px;flex-wrap:wrap">' + (j.role !== 'teacher' ? '<button class="btn small ghost" id="stpr" type="button">🖨️ طباعة الملف</button>' : '') + '<button class="btn small ghost" id="strf" type="button">🔄 تحديث</button></div></div>';
    if (j.risk) { var L = STU_LV[j.risk.lvl]; html += '<div style="margin-top:8px;background:' + L[3] + ';border-radius:10px;padding:8px;color:' + L[2] + '"><b>' + L[0] + ' ' + L[1] + ':</b> ' + j.risk.flags.map(esc).join(' · ') + '</div>'; }
    if (j.phones && j.phones.length) html += '<div style="margin-top:8px;font-size:14px">📱 ولي الأمر: ' + j.phones.map(function (p) { return '<a href="https://wa.me/' + esc(p) + '" target="_blank" rel="noopener">' + esc(p) + '</a>'; }).join(' · ') + '</div>';
    html += '</div>';
    // الغياب والتأخر
    html += '<h2 class="sec">📅 الحضور والغياب <small class="muted">(آخر ' + j.days + ' يوماً / منذ بداية العام)</small></h2><div class="card"><div style="display:flex;gap:6px;flex-wrap:wrap">' +
      stuBox(d30.full + ' / ' + al.full, 'أيام غياب كامل', d30.full >= 3 ? '#c0392b' : '', d30.full >= 3 ? '#fdecea' : '') + stuBox(d30.per + ' / ' + al.per, 'غياب عن حصص', d30.per >= 8 ? '#c0392b' : '') +
      stuBox(d30.late + ' / ' + al.late, 'مرات التأخر', d30.late >= 3 ? '#b7791f' : '') + stuBox(d30.lv + ' / ' + al.lv, 'استئذان (في رصد الغياب)') + '</div>';
    if (j.att) html += '<div style="margin-top:8px;font-size:14px;line-height:1.9"><b>رصيد المواظبة:</b> ' + esc(j.att['درجة المواظبة /100'] || '') + '/100 · ' + esc(j.att['حالة المواظبة'] || '') + ' · بدون عذر ' + esc(j.att['غياب بدون عذر'] || '0') + ' · بعذر ' + esc(j.att['منها بعذر مقبول'] || '0') +
      (j.att['الإجراء المستحق وفق القواعد'] ? '<details><summary style="cursor:pointer;font-size:13px">الإجراء المستحق وفق القواعد</summary><div style="font-size:13px">' + esc(j.att['الإجراء المستحق وفق القواعد']) + '</div></details>' : '') + '</div>';
    if (a.log.length) html += '<details style="margin-top:6px"><summary style="cursor:pointer;font-size:13px">سجل الأيام (' + a.log.length + ')</summary><div style="font-size:13px;line-height:1.9">' + a.log.map(function (x) {
      var t = []; if (x.full) t.push('<b style="color:#c0392b">غائب اليوم</b>'); else if (x.abs) t.push('غائب ' + x.abs + ' حصة'); if (x.late) t.push('<span style="color:#b7791f">متأخر' + (x.late > 1 ? ' ×' + x.late : '') + '</span>'); if (x.lv) t.push('استأذن');
      return stuFmt(x.d) + ' – ' + t.join(' · ');
    }).join('<br>') + '</div></details>';
    html += '</div>';
    html += '<h2 class="sec">📚 غياب الحصص حسب المادة <small class="muted">(دون أيام الغياب الكامل – منذ بداية العام)</small></h2><div class="card">' + (a.subj && Object.keys(a.subj).length ?
      '<div style="font-size:14px">المجموع: <b style="color:#c0392b">' + (a.perN || 0) + '</b> حصة في ' + (a.perDays || []).length + ' يوماً</div>' + chPie(chTop(a.subj, 8), 'حصة') +
      chBars(Object.keys(a.subj).map(function (s) { return [s, a.subj[s]]; }).sort(function (x, y) { return y[1] - x[1]; }), 'حصة', '#d0544b') +
      ((a.perDays || []).length ? '<details style="margin-top:6px"><summary style="cursor:pointer;font-size:13px">الأيام والمواد التي غاب عنها</summary><div style="font-size:13px;line-height:1.9">' + a.perDays.map(function (d) { return esc(stuFmt(d.d)) + ' – ' + d.s.map(esc).join('، '); }).join('<br>') + '</div></details>' : '') :
      '<div class="muted">✓ لا يوجد غياب عن حصص.</div>') + '</div>';
    // السلوك
    var N = j.notes;
    html += '<h2 class="sec">🧭 السلوك</h2><div class="card"><div style="display:flex;gap:6px;flex-wrap:wrap">' + stuBox(N.prob, 'مشكلات سلوكية', N.prob ? '#c0392b' : '') + stuBox(N.good, 'سلوك متميز', '#3d6b22', '#eef6e7') + stuBox(N.n, 'كل الملاحظات') +
      (j.beh ? stuBox(esc(j.beh['درجة السلوك /100'] || '—'), 'درجة السلوك /100 ' + esc(j.beh['الحالة'] || '')) : '') + '</div>' +
      (N.list.length ? '<div style="margin-top:8px">' + N.list.map(function (x) {
        var col = x.type === 'مشكلة سلوكية' ? '#c0392b' : x.type === 'سلوك متميز' ? '#3d6b22' : '#555';
        return '<div style="border-bottom:1px solid #eee;padding:5px 0;font-size:13.5px"><b style="color:' + col + '">' + esc(x.type) + '</b> · ' + esc(stuFmt(x.date)) + ' · أ. ' + esc(x.t) + (x.st ? ' · <small class="muted">' + esc(x.st) + '</small>' : '') +
          (x.item && x.item !== x.type ? '<div>' + esc(x.item) + (x.deg ? ' <small class="muted">(الدرجة ' + esc(x.deg) + ')</small>' : '') + '</div>' : '') +
          (x.desc ? '<div class="muted">' + esc(x.desc) + '</div>' : '') + (x.did ? '<div class="muted">إجراء المعلم: ' + esc(x.did) + '</div>' : '') + '</div>';
      }).join('') + '</div>' : '<div class="muted" style="margin-top:6px">لا توجد ملاحظات سلوكية.</div>') + '</div>';
    // الخروج من الفصل
    var E = j.exits;
    html += '<h2 class="sec">🚻 الخروج من الفصل</h2><div class="card"><div style="display:flex;gap:6px;flex-wrap:wrap">' + stuBox(E.d30, 'آخر ' + j.days + ' يوماً', E.d30 >= 8 ? '#c0392b' : '') + stuBox(E.all, 'منذ البداية') +
      Object.keys(E.dest).map(function (k) { return stuBox(E.dest[k], esc(k)); }).join('') + '</div>' +
      (E.mins && Object.keys(E.mins).length ? '<div style="margin-top:8px"><b style="font-size:14px">⏱️ الوقت خارج الفصل حسب الوجهة</b> <small class="muted">(' + Object.keys(E.mins).map(function (k) { return esc(k) + ': متوسط ' + Math.round(E.mins[k] / (E.dest[k] || 1)) + ' د للمرة'; }).join(' · ') + ')</small>' + chPie(Object.keys(E.mins).map(function (k) { return [k, E.mins[k]]; }), 'دقيقة') + '</div>' : '') +
      (E.list.length ? '<details style="margin-top:6px"><summary style="cursor:pointer;font-size:13px">آخر ' + E.list.length + ' مرات</summary><div style="font-size:13px;line-height:1.9">' + E.list.map(function (x) {
        return esc(x.day) + ' ' + esc(stuFmt(x.date)) + ' · الحصة ' + esc(x.p) + ' · ' + esc(x.dest) + ' · ' + esc(x.out) + (x.back ? '–' + esc(x.back) + ' (' + esc(x.mins) + ' د)' : ' (لم يُسجَّل رجوعه)') + (x.emg ? ' · <b style="color:#c0392b">طارئ</b> ' + esc(x.why) : '') + ' · أ. ' + esc(x.t);
      }).join('<br>') + '</div></details>' : '') + '</div>';
    // الاستئذان
    if (j.leaves) html += '<h2 class="sec">🚪 الاستئذان من المدرسة (' + j.leaves.length + ')</h2><div class="card">' + (j.leaves.length ? j.leaves.map(function (x) {
      return '<div style="border-bottom:1px solid #eee;padding:4px 0;font-size:13.5px">' + esc(x.day) + ' ' + esc(stuFmt(x.date)) + ' · ' + esc(x.out) + ' · <b>' + esc(x.why) + '</b>' + (x.det ? ' – ' + esc(x.det) : '') + ' · ' + esc(x.rcv ? 'المستلم: ' + x.rcv + (x.rel ? ' (' + x.rel + ')' : '') : x.how || '') + ' · أذن: ' + esc(x.by) + '</div>';
    }).join('') : '<div class="muted">لم يستأذن.</div>') + '</div>';
    // النقاط
    if (j.pts) { var p = j.pts; html += '<h2 class="sec">⭐ نقاط التحفيز</h2><div class="card"><div style="display:flex;gap:6px;flex-wrap:wrap">' + stuBox(p.t, 'المجموع', '#8a6d00', '#fdf6dd') + stuBox(p.w, 'هذا الأسبوع', '#8a6d00', '#fdf6dd') + stuBox(p.m, 'هذا الشهر', '#8a6d00', '#fdf6dd') + '</div>' +
      '<div style="font-size:13.5px;margin-top:6px">🥇 ' + p.g + ' · 🥈 ' + p.s + ' · 🥉 ' + p.b + ' · ✅ ' + p.auto + ' نقطة من الحضور والانضباط</div>' +
      (p.recent && p.recent.length ? '<div style="font-size:13px;line-height:1.9;margin-top:4px">' + p.recent.map(function (x) { return (PTS_IC[x.star] || '') + ' ' + esc(x.cat) + ' · ' + esc(stuFmt(x.date)) + ' · أ. ' + esc(x.t); }).join('<br>') + '</div>' : '') + '</div>'; }
    b.innerHTML = html;
    var rf = document.getElementById('strf'); if (rf) rf.onclick = stuLoad;
    var pr = document.getElementById('stpr'); if (pr) pr.onclick = function () { stuPrint(j); };
  }
  function stuPrint(j) {
    var w = window.open('', '_blank'); if (!w) return toast('اسمح بالنوافذ المنبثقة للطباعة', 6000);
    var base = location.href.split('#')[0].split('?')[0].replace(/[^\/]*$/, ''), a = j.abs, row = function (l, v) { return '<tr><td class="l">' + l + '</td><td>' + v + '</td></tr>'; };
    var today = rNow(), td = ('0' + today.getDate()).slice(-2) + '/' + ('0' + (today.getMonth() + 1)).slice(-2) + '/' + today.getFullYear();
    var notes = j.notes.list.filter(function (x) { return x.type === 'مشكلة سلوكية' || x.type === 'سلوك متميز'; }).slice(0, 12);
    w.document.write('<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>ملف الطالب – ' + esc(j.name) + '</title><link href="https://fonts.googleapis.com/css2?family=Tajawal:wght@400;700;800&display=swap" rel="stylesheet"><style>' +
      '@page{size:A4;margin:12mm}body{font-family:Tajawal,Tahoma,sans-serif;color:#1f2a33;font-size:13px}.hd{display:flex;align-items:center;gap:12px;border-bottom:3px solid #8DB56B;padding-bottom:8px}.hd img{width:64px;height:64px;object-fit:contain}.ar{color:#1A9BD7;font-weight:800;font-size:20px}.en{color:#1A9BD7;font-size:11px}.box{background:#8DB56B;color:#fff;font-weight:bold;padding:1px 6px;border-radius:3px}.tg{color:#8DB56B;font-style:italic;font-size:11px}.of{margin-inline-start:auto;text-align:center;color:#0b4f72;font-weight:bold}' +
      'h1{text-align:center;color:#0b4f72;font-size:22px;margin:10px 0}h2{background:#eef6e7;color:#3d6b22;font-size:15px;padding:4px 8px;border-radius:4px;margin:12px 0 4px}table{width:100%;border-collapse:collapse}td,th{border:1px solid #ccd;padding:4px 6px;text-align:start}td.l{background:#f3f7f9;width:36%;font-weight:bold}.sg{display:flex;justify-content:space-between;margin-top:30px}.sg div{width:30%;text-align:center}.sg .ln{border-top:1px solid #333;margin-top:30px}' +
      '</style></head><body><div class="hd"><img src="' + base + 'icons/logo.png" alt=""><div><div class="ar">مدارس الأمجاد العالمية – قسم البنين</div><div class="en"><span class="box">AL-AMJAD</span> AL-AMJAD INTERNATIONAL SCHOOLS</div><div class="tg">Learning for the life</div></div><div class="of">وكالة شؤون الطلاب<br><small>سري</small></div></div>' +
      '<h1>ملف الطالب الموحد</h1><table>' + row('اسم الطالب', esc(j.name)) + row('الصف', esc(j.c)) + row('تاريخ الطباعة', td) + (j.risk ? row('مستوى المتابعة', STU_LV[j.risk.lvl][0] + ' ' + STU_LV[j.risk.lvl][1] + ' – ' + j.risk.flags.map(esc).join('، ')) : '') + '</table>' +
      '<h2>الحضور والغياب</h2><table><tr><th></th><th>آخر ' + j.days + ' يوماً</th><th>منذ بداية العام</th></tr>' + [['أيام غياب كامل', 'full'], ['غياب عن حصص', 'per'], ['مرات التأخر', 'late'], ['استئذان', 'lv']].map(function (x) { return '<tr><td class="l">' + x[0] + '</td><td>' + a.d30[x[1]] + '</td><td>' + a.all[x[1]] + '</td></tr>'; }).join('') + '</table>' +
      (j.att ? '<table style="margin-top:4px">' + row('درجة المواظبة', esc(j.att['درجة المواظبة /100'] || '') + ' / 100 – ' + esc(j.att['حالة المواظبة'] || '')) + row('الإجراء المستحق', esc(j.att['الإجراء المستحق وفق القواعد'] || '—')) + '</table>' : '') +
      (a.subj && Object.keys(a.subj).length ? '<h2>غياب الحصص حسب المادة (' + (a.perN || 0) + ' حصة)</h2><table><tr><th>المادة</th><th>عدد الحصص</th></tr>' + chTop(a.subj, 20).map(function (x) { return '<tr><td>' + esc(x[0]) + '</td><td>' + x[1] + '</td></tr>'; }).join('') + '</table>' : '') +
      '<h2>السلوك</h2><table>' + row('مشكلات سلوكية', j.notes.prob) + row('سلوك متميز', j.notes.good) + (j.beh ? row('درجة السلوك', esc(j.beh['درجة السلوك /100'] || '') + ' / 100 – ' + esc(j.beh['الحالة'] || '')) : '') + '</table>' +
      (notes.length ? '<table style="margin-top:4px"><tr><th>التاريخ</th><th>النوع</th><th>البند / الوصف</th><th>الحالة</th></tr>' + notes.map(function (x) { return '<tr><td>' + esc(stuFmt(x.date)) + '</td><td>' + esc(x.type) + '</td><td>' + esc(x.item || '') + (x.desc ? '<br><small>' + esc(x.desc) + '</small>' : '') + '</td><td>' + esc(x.st || '') + '</td></tr>'; }).join('') + '</table>' : '') +
      '<h2>الخروج من الفصل والاستئذان</h2><table>' + row('مرات الخروج من الفصل', j.exits.d30 + ' (آخر ' + j.days + ' يوماً) / ' + j.exits.all + ' (منذ البداية)') + row('الوقت خارج الفصل', Object.keys(j.exits.mins || {}).map(function (k) { return esc(k) + ': ' + j.exits.mins[k] + ' د'; }).join(' · ') || '—') + row('الاستئذان من المدرسة', (j.leaves || []).length + ' مرة') + '</table>' +
      (j.pts ? '<h2>نقاط التحفيز</h2><table>' + row('المجموع والمستوى', j.pts.t + ' نقطة – ' + j.pts.ic + ' ' + esc(j.pts.lv)) + row('النجوم', '🥇 ' + j.pts.g + ' · 🥈 ' + j.pts.s + ' · 🥉 ' + j.pts.b) + '</table>' : '') +
      '<div class="sg"><div>الموجه الطلابي<div class="ln"></div></div><div>وكيل شؤون الطلاب<div class="ln"></div></div><div>مدير المدرسة<div class="ln"></div></div></div></body></html>');
    w.document.close();
    var go = function () { try { w.focus(); w.print(); } catch (e) {} }, t = setTimeout(go, 4000);
    try { w.document.fonts.ready.then(function () { clearTimeout(t); setTimeout(go, 300); }); } catch (e) {}
  }
  var RSK = { lvl: 'red', c: '' };
  function viewRisk(fresh) {
    var back = '<button class="back" data-go="#/home">→ الرئيسية</button>';
    h(back + '<h1>⚠️ الطلاب المعرّضون للخطر</h1><div id="rkb"><div class="loading">جارٍ التحليل… (قد يستغرق دقيقة)</div></div>');
    api('stuRisk', fresh ? { fresh: 1 } : {}, 120000).then(function (j) {
      var b = document.getElementById('rkb'); if (!b) return;
      var cls = {}; j.list.forEach(function (x) { cls[x.c] = 1; }); var cl = Object.keys(cls).sort(function (a, c) { return parseInt(a, 10) - parseInt(c, 10) || a.localeCompare(c); });
      var L = j.list.filter(function (x) { return x.lvl === RSK.lvl && (!RSK.c || x.c === RSK.c); }), T = j.T;
      var html = '<details class="card" style="font-size:13px"><summary style="cursor:pointer;font-weight:bold">ℹ️ كيف يُحدَّد الطالب؟</summary><div style="line-height:1.9;margin-top:6px">خلال آخر ' + j.days + ' يوماً: غياب ' + T.full + ' أيام كاملة أو أكثر · غياب عن ' + T.per + ' حصص أو أكثر · تأخر ' + T.late + ' مرات · خروج من الفصل ' + T.exit + ' مرات · ' + T.prob + ' مشكلات سلوكية، إضافة إلى حالة الطالب في «رصيد المواظبة» و«رصيد السلوك».<br>' +
        '🔴 <b>خطر مرتفع:</b> 3 مؤشرات أو أكثر، أو حالة حمراء في رصيد المواظبة أو السلوك · 🟡 <b>يحتاج متابعة:</b> مؤشر أو اثنان · 🔵 <b>مراقبة:</b> حالة صفراء في الرصيد فقط.<br>آخر تحديث ' + esc(j.at) + '</div></details>';
      html += '<div class="ptabs">' + ['red', 'yellow', 'watch'].map(function (l) { return '<button class="btn small ' + (l === RSK.lvl ? '' : 'ghost') + '" data-rl="' + l + '">' + STU_LV[l][0] + ' ' + STU_LV[l][1] + ' (' + j.n[l] + ')</button>'; }).join('') + '<button class="btn small ghost" data-rf="1">🔄</button></div>';
      html += '<div class="ptabs"><button class="btn small ' + (RSK.c ? 'ghost' : '') + '" data-rc="">كل الفصول</button>' + cl.map(function (c) { return '<button class="btn small ' + (c === RSK.c ? '' : 'ghost') + '" data-rc="' + esc(c) + '">' + esc(c) + '</button>'; }).join('') + '</div>';
      html += L.length ? L.map(function (x) {
        var C = STU_LV[x.lvl];
        return '<div class="card" style="border-inline-start:5px solid ' + C[2] + ';cursor:pointer;padding:9px 12px" data-rk="' + esc(x.k) + '"><div style="display:flex;justify-content:space-between;gap:6px;flex-wrap:wrap"><b>' + C[0] + ' ' + esc(x.name) + ' <small class="muted">' + esc(x.c) + '</small></b><small class="muted">فتح الملف ←</small></div>' +
          '<div style="font-size:13.5px;color:' + C[2] + ';margin-top:3px">' + x.flags.map(esc).join(' · ') + '</div></div>';
      }).join('') : '<div class="infoline">✓ لا يوجد طلاب في هذا المستوى' + (RSK.c ? ' في ' + esc(RSK.c) : '') + '.</div>';
      b.innerHTML = html;
      var on = function (sel, fn) { Array.prototype.forEach.call(b.querySelectorAll(sel), function (x) { x.onclick = function () { fn(x); }; }); };
      on('[data-rl]', function (x) { RSK.lvl = x.dataset.rl; viewRisk(); });
      on('[data-rc]', function (x) { RSK.c = x.dataset.rc; viewRisk(); });
      on('[data-rf]', function () { viewRisk(true); });
      on('[data-rk]', function (x) { stuOpen(x.dataset.rk, '#/risk'); });
    }).catch(function (e) { if (e.auth) return logout(true); var b = document.getElementById('rkb'); if (b) b.innerHTML = '<div class="err">' + esc(e.message) + '</div>'; });
  }
  // ---------- الإدارة العامة: التعاميم ----------
  var CIR = { tab: 'mine' };
  function isGmU() { return /\bgm\b/.test(((state.user || {}).roles || []).join(',')); }
  function isSecU() { return /secretary/.test(((state.user || {}).roles || []).join(',')); }
  function viewCir() {
    h('<button class="back" data-go="#/home">→ الرئيسية</button><h1>📢 التعاميم</h1><div id="cirb"><div class="loading">جارٍ التحميل…</div></div>');
    api('cirList', {}).then(function (j) {
      var b = document.getElementById('cirb'); if (!b) return; CIR.j = j;
      var tabs = [['mine', '📥 تعاميمي (' + j.mine.filter(function (x) { return !x.signed; }).length + ' بانتظار التوقيع)']];
      if (j.track) tabs.push(['all', '📊 كل التعاميم ونسب الاطلاع']);
      if (j.issuer) tabs.push(['new', '✍️ إصدار تعميم']);
      if (!tabs.some(function (t) { return t[0] === CIR.tab; })) CIR.tab = tabs[0][0];
      var html = tabs.length > 1 ? '<div class="ptabs">' + tabs.map(function (t) { return '<button class="btn small ' + (t[0] === CIR.tab ? '' : 'ghost') + '" data-ct="' + t[0] + '">' + t[1] + '</button>'; }).join('') + '</div>' : '';
      var card = function (c, extra) {
        return '<div class="card" style="border-inline-start:5px solid ' + (c.signed === '' ? '#c0392b' : '#8DB56B') + '"><div style="display:flex;justify-content:space-between;gap:6px;flex-wrap:wrap"><b>' + (c.type === 'وارد' ? '📥 وارد ' : '📤 صادر ') + esc(c.no) + ' – ' + esc(c.title) + '</b><small class="muted">' + esc(stuFmt(c.date)) + ' ' + esc(c.time) + ' · ' + esc(c.aud) + ' · ' + esc(c.by) + '</small></div>' +
          (c.src ? '<div class="muted" style="font-size:13px;margin-top:4px">الجهة: ' + esc(c.src) + (c.ref ? ' – ' + esc(c.ref) : '') + '</div>' : '') +
          (c.body ? '<div style="white-space:pre-wrap;margin:6px 0;font-size:14.5px;line-height:1.8">' + esc(c.body) + '</div>' : '') + (c.link ? '<a class="btn small ghost" style="margin-top:6px;display:inline-block" href="' + esc(c.link) + '" target="_blank" rel="noopener">📄 فتح ملف التعميم</a>' : '') + (extra || '') + '</div>';
      };
      if (CIR.tab === 'mine') html += j.mine.length ? j.mine.map(function (c) {
        return card(c, c.signed ? '<div style="color:#3d6b22;margin-top:6px">✓ اطّلعت ووقّعت في ' + esc(c.signed) + '</div>' :
          '<label style="display:flex;gap:6px;align-items:center;margin-top:8px"><input type="checkbox" data-ack="' + esc(c.no) + '"> أقرّ بأنني اطّلعت على التعميم وأتعهد بالعمل بما فيه</label><button class="btn small" style="margin-top:6px" data-sg="' + esc(c.no) + '">✍️ التوقيع بالاطلاع</button>');
      }).join('') : '<div class="infoline">لا توجد تعاميم موجهة إليك.</div>';
      if (CIR.tab === 'all') html += (j.all || []).length ? j.all.map(function (c) {
        var pct = c.total ? Math.round(c.done / c.total * 100) : 0;
        return card(c, '<div style="margin-top:6px;font-size:14px">وقّع <b>' + c.done + '</b> من ' + c.total + ' (' + pct + '%)<div style="background:#eee;border-radius:8px;height:8px;margin-top:4px;overflow:hidden"><i style="display:block;height:100%;width:' + pct + '%;background:#8DB56B"></i></div></div>' +
          '<div class="vbtns" style="margin-top:6px;gap:6px;flex-wrap:wrap"><button class="btn small ghost" data-cd="' + esc(c.no) + '">👥 من وقّع ومن لم يوقّع</button><button class="btn small ghost" data-cp="' + esc(c.no) + '">🖨️ طباعة بالتواقيع</button>' + (c.done < c.total ? '<button class="btn small ghost" data-cr="' + esc(c.no) + '">📧 تذكير غير الموقّعين</button>' : '') + '</div><div id="cd_' + esc(c.no) + '"></div>');
      }).join('') : '<div class="infoline">لم يصدر أي تعميم بعد.</div>';
      if (CIR.tab === 'new') html += '<div class="card"><label>نوع التعميم<select id="cty"><option>صادر</option><option>وارد</option></select></label>' +
        '<div id="cisrc" hidden><label>الجهة الواردة منها (مثل: إدارة التعليم، الوزارة)<input id="cisr" maxlength="150"></label><label>رقم الوارد وتاريخه (اختياري)<input id="cirf" maxlength="100"></label></div>' +
        '<label>عنوان التعميم<input id="cit" maxlength="150"></label><label>📄 ملف التعميم PDF أو صورة (اختياري – حتى 10 ميجابايت)<input type="file" id="cif" accept="application/pdf,image/png,image/jpeg"></label><label>نص التعميم أو ملخصه (اختياري إذا أرفقت الملف)<textarea id="cib" rows="6"></textarea></label>' +
        '<label>الفئة المستهدفة<select id="cia">' + j.aud.map(function (a) { return '<option>' + esc(a) + '</option>'; }).join('') + '</select></label>' +
        '<label>رابط مرفق (اختياري – رابط Drive أو PDF)<input id="cil" placeholder="https://"></label><label style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="cim" checked> إرسال إشعار بالبريد للمستهدفين</label>' +
        '<button class="btn" id="cis" style="margin-top:8px">📢 نشر التعميم</button><div class="muted" style="font-size:13px;margin-top:6px">يظهر التعميم فوراً في التطبيق لكل مستهدف مع تنبيه أحمر حتى يطّلع ويوقّع.</div></div>';
      b.innerHTML = html;
      var on = function (sel, fn) { Array.prototype.forEach.call(b.querySelectorAll(sel), function (x) { x.onclick = function () { fn(x); }; }); };
      on('[data-ct]', function (x) { CIR.tab = x.dataset.ct; viewCir(); });
      on('[data-sg]', function (x) {
        var no = x.dataset.sg, ck = b.querySelector('[data-ack="' + no + '"]');
        if (!ck || !ck.checked) return toast('ضع علامة على الإقرار بالاطلاع أولاً');
        sigPad('التوقيع بالاطلاع على التعميم ' + no, function (img) { return api('cirSign', { no: no, sig: img, ack: 1 }).then(function () { toast('✓ تم التوقيع'); refreshHome(); viewCir(); }); });
      });
      on('[data-cd]', function (x) {
        var box = document.getElementById('cd_' + x.dataset.cd); box.innerHTML = '<div class="loading">…</div>';
        api('cirDetail', { no: x.dataset.cd }).then(function (d) {
          box.innerHTML = '<div style="font-size:13.5px;line-height:1.9;margin-top:6px">' + d.list.map(function (r) { return (r.at ? '✅ ' : '⏳ ') + esc(r.name) + (r.at ? ' <small class="muted">' + esc(r.at) + '</small>' : ''); }).join('<br>') + '</div>';
        }).catch(function (e) { box.innerHTML = '<div class="err">' + esc(e.message) + '</div>'; });
      });
      on('[data-cr]', function (x) { if (!confirm('إرسال بريد تذكير لغير الموقّعين؟')) return; x.disabled = true; api('cirRemind', { no: x.dataset.cr }).then(function (r) { toast('✓ أُرسل التذكير إلى ' + r.n); }).catch(function (e) { x.disabled = false; toast(e.message, 5000); }); });
      on('[data-cp]', function (x) { api('cirDetail', { no: x.dataset.cp, img: 1 }).then(cirPrint).catch(function (e) { toast(e.message, 5000); }); });
      var ty = document.getElementById('cty'); if (ty) ty.onchange = function () { document.getElementById('cisrc').hidden = ty.value !== 'وارد'; };
      var sb = document.getElementById('cis'); if (sb) sb.onclick = function () {
        var p = { type: ty.value, src: document.getElementById('cisr').value, ref: document.getElementById('cirf').value, title: document.getElementById('cit').value, body: document.getElementById('cib').value, aud: document.getElementById('cia').value, link: document.getElementById('cil').value, mail: document.getElementById('cim').checked ? 1 : 0 };
        var fl = (document.getElementById('cif').files || [])[0];
        if (!p.title.trim()) return toast('اكتب عنوان التعميم');
        if (!p.body.trim() && !fl && !p.link.trim()) return toast('أرفق ملف التعميم أو اكتب نصه');
        if (p.type === 'وارد' && !p.src.trim()) return toast('اكتب الجهة الواردة منها');
        if (fl && fl.size > 10 * 1024 * 1024) return toast('حجم الملف أكبر من 10 ميجابايت');
        if (!confirm('نشر التعميم ال' + p.type + ' إلى «' + p.aud + '»؟')) return;
        sb.disabled = true; sb.textContent = '⏳ جارٍ الرفع والنشر…';
        (fl ? new Promise(function (res, rej) { var r = new FileReader(); r.onload = function () { res({ b64: String(r.result).split(',')[1], mime: fl.type, name: fl.name }); }; r.onerror = function () { rej(new Error('تعذرت قراءة الملف')); }; r.readAsDataURL(fl); }) : Promise.resolve(null))
          .then(function (f) { if (f) p.file = f; return api('cirAdd', p, 180000); }).then(function (r) { toast('✓ نُشر التعميم ' + r.no + ' إلى ' + r.to + (r.mailed ? ' وأُرسل البريد' : '') + (r.mailErr ? ' (تعذر البريد)' : ''), 6000); CIR.tab = 'all'; viewCir(); })
          .catch(function (e) { sb.disabled = false; sb.textContent = '📢 نشر التعميم'; toast(e.message, 6000); });
      };
    }).catch(function (e) { if (e.auth) return logout(true); var b = document.getElementById('cirb'); if (b) b.innerHTML = '<div class="err">' + esc(e.message) + '</div>'; });
  }
  function cirPrint(d) {
    var w = window.open('', '_blank'); if (!w) return toast('اسمح بالنوافذ المنبثقة للطباعة', 6000);
    var c = d.c, base = location.href.split('#')[0].split('?')[0].replace(/[^\/]*$/, '');
    w.document.write('<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>تعميم ' + esc(c.no) + '</title><link href="https://fonts.googleapis.com/css2?family=Tajawal:wght@400;700;800&display=swap" rel="stylesheet"><style>' +
      '@page{size:A4;margin:12mm}body{font-family:Tajawal,Tahoma,sans-serif;font-size:13px;color:#1f2a33}.hd{display:flex;align-items:center;gap:12px;border-bottom:3px solid #8DB56B;padding-bottom:8px}.hd img{width:64px;height:64px;object-fit:contain}.ar{color:#1A9BD7;font-weight:800;font-size:20px}.en{color:#1A9BD7;font-size:11px}.box{background:#8DB56B;color:#fff;font-weight:bold;padding:1px 6px;border-radius:3px}.tg{color:#8DB56B;font-style:italic;font-size:11px}.of{margin-inline-start:auto;text-align:center;color:#0b4f72;font-weight:bold}' +
      'h1{text-align:center;color:#0b4f72;font-size:20px;margin:10px 0 4px}.meta{text-align:center;color:#555;margin-bottom:8px}.body{white-space:pre-wrap;border:1px solid #ccd;border-radius:6px;padding:10px;line-height:1.9;font-size:14px}table{width:100%;border-collapse:collapse;margin-top:10px}td,th{border:1px solid #ccd;padding:4px 6px;text-align:start}th{background:#eef6e7}td img{height:38px}' +
      '</style></head><body><div class="hd"><img src="' + base + 'icons/logo.png" alt=""><div><div class="ar">مدارس الأمجاد العالمية</div><div class="en"><span class="box">AL-AMJAD</span> AL-AMJAD INTERNATIONAL SCHOOLS</div><div class="tg">Learning for the life</div></div><div class="of">الإدارة العامة</div></div>' +
      '<h1>تعميم ' + esc(c.type || 'صادر') + ' رقم ' + esc(c.no) + ': ' + esc(c.title) + '</h1><div class="meta">التاريخ ' + esc(stuFmt(c.date)) + ' · الفئة: ' + esc(c.aud) + ' · أدخله: ' + esc(c.by) + (c.src ? ' · الجهة: ' + esc(c.src) + (c.ref ? ' – ' + esc(c.ref) : '') : '') + '</div>' + (c.body ? '<div class="body">' + esc(c.body) + '</div>' : '') + (c.link ? '<p style="font-size:12px">ملف التعميم: ' + esc(c.link) + '</p>' : '') +
      '<table><tr><th>م</th><th>الاسم</th><th>الإقرار بالاطلاع</th><th>وقت الاطلاع</th><th>التوقيع</th></tr>' + d.list.map(function (r, i) {
        return '<tr><td>' + (i + 1) + '</td><td>' + esc(r.name) + '</td><td>' + (r.at ? 'أقرّ بأنني اطّلعت' : '—') + '</td><td>' + esc(r.at || 'لم يوقّع') + '</td><td>' + (r.img && /^data:image\/png/.test(r.img) ? '<img src="' + r.img + '">' : '') + '</td></tr>';
      }).join('') + '</table></body></html>');
    w.document.close();
    var go = function () { try { w.focus(); w.print(); } catch (e) {} }, t = setTimeout(go, 4000);
    try { w.document.fonts.ready.then(function () { clearTimeout(t); setTimeout(go, 600); }); } catch (e) {}
  }
  // ---------- رسوم بيانية بسيطة + غياب الحصص حسب المادة + مدة الخروج ----------
  var CH_COL = ['#1A9BD7', '#8DB56B', '#e08a1e', '#d0544b', '#5b63c9', '#0f8a8a', '#b7791f', '#8e44ad', '#16a085', '#7f8c8d'];
  function chPie(data, unit) {
    var tot = data.reduce(function (a, x) { return a + x[1]; }, 0); if (!tot) return '<div class="muted">لا توجد بيانات</div>';
    var a0 = -Math.PI / 2, svg = '', P = function (a) { return (80 + 70 * Math.cos(a)).toFixed(2) + ',' + (80 + 70 * Math.sin(a)).toFixed(2); };
    data.forEach(function (x, i) {
      var a1 = a0 + x[1] / tot * 2 * Math.PI, c = CH_COL[i % CH_COL.length];
      svg += data.length === 1 ? '<circle cx="80" cy="80" r="70" fill="' + c + '"/>' : '<path d="M80,80 L' + P(a0) + ' A70,70 0 ' + (a1 - a0 > Math.PI ? 1 : 0) + ' 1 ' + P(a1) + ' Z" fill="' + c + '" stroke="#fff" stroke-width="1.5"/>';
      a0 = a1;
    });
    return '<div style="display:flex;gap:14px;align-items:center;flex-wrap:wrap;margin-top:6px"><svg viewBox="0 0 160 160" width="160" height="160">' + svg + '<circle cx="80" cy="80" r="36" fill="#fff"/><text x="80" y="80" text-anchor="middle" font-size="19" font-weight="bold" fill="#0b4f72">' + tot + '</text><text x="80" y="98" text-anchor="middle" font-size="11" fill="#6b7b86">' + esc(unit || '') + '</text></svg>' +
      '<div style="font-size:14px;line-height:2">' + data.map(function (x, i) { return '<div><i style="display:inline-block;width:12px;height:12px;border-radius:3px;background:' + CH_COL[i % CH_COL.length] + ';vertical-align:middle"></i> ' + esc(x[0]) + ': <b>' + x[1] + '</b> ' + esc(unit || '') + ' (' + Math.round(x[1] / tot * 100) + '%)</div>'; }).join('') + '</div></div>';
  }
  function chBars(data, unit, color, keyAttr) {
    var mx = Math.max.apply(null, data.map(function (x) { return x[1]; }).concat([1]));
    return data.map(function (x) {
      return '<div style="display:flex;align-items:center;gap:8px;margin:4px 0;font-size:13.5px' + (keyAttr && x[2] ? ';cursor:pointer' : '') + '"' + (keyAttr && x[2] ? ' ' + keyAttr + '="' + esc(x[2]) + '"' : '') + '><span style="width:40%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(x[0]) + '</span><span style="flex:1;background:#eef3f6;border-radius:6px;height:16px;overflow:hidden"><i style="display:block;height:100%;width:' + Math.round(x[1] / mx * 100) + '%;background:' + (color || '#1A9BD7') + '"></i></span><b style="min-width:58px">' + x[1] + ' ' + esc(unit || '') + '</b></div>';
    }).join('');
  }
  function chTop(obj, n) { var L = Object.keys(obj).map(function (k) { return [k, obj[k]]; }).sort(function (a, b) { return b[1] - a[1]; }); if (L.length > n) { var o = L.slice(n - 1).reduce(function (a, x) { return a + x[1]; }, 0); L = L.slice(0, n - 1).concat([['أخرى', o]]); } return L; }
  var AN = { days: 30, c: '' };
  function anBar(page) {
    return '<div class="ptabs">' + [[7, 'آخر أسبوع'], [30, 'آخر 30 يوماً'], [120, 'منذ بداية الفصل']].map(function (x) { return '<button class="btn small ' + (AN.days === x[0] ? '' : 'ghost') + '" data-and="' + x[0] + '">' + x[1] + '</button>'; }).join('') + '</div>';
  }
  function anBind(b, page) {
    Array.prototype.forEach.call(b.querySelectorAll('[data-and]'), function (x) { x.onclick = function () { AN.days = Number(x.dataset.and); page(); }; });
    Array.prototype.forEach.call(b.querySelectorAll('[data-anc]'), function (x) { x.onclick = function () { AN.c = x.dataset.anc; page(); }; });
    Array.prototype.forEach.call(b.querySelectorAll('[data-ank]'), function (x) { x.onclick = function () { stuOpen(x.dataset.ank, location.hash); }; });
  }
  function anCls(cls) { return '<div class="ptabs"><button class="btn small ' + (AN.c ? 'ghost' : '') + '" data-anc="">كل الفصول</button>' + cls.map(function (c) { return '<button class="btn small ' + (c === AN.c ? '' : 'ghost') + '" data-anc="' + esc(c) + '">' + esc(c) + '</button>'; }).join('') + '</div>'; }
  function anSortC(o) { return Object.keys(o).sort(function (a, b) { return parseInt(a, 10) - parseInt(b, 10) || a.localeCompare(b); }); }
  function viewPerAbs() {
    h('<button class="back" data-go="#/home">→ الرئيسية</button><h1>📚 غياب الحصص حسب المادة</h1><div class="muted" style="font-size:13px">الغياب عن حصة أو أكثر دون غياب اليوم كاملاً (أقل من 6 حصص) – يحتاج متابعة.</div><div id="pab"><div class="loading">جارٍ الحصر…</div></div>');
    api('perAbs', { days: AN.days }, 120000).then(function (j) {
      var b = document.getElementById('pab'); if (!b) return;
      var L = AN.c ? j.list.filter(function (x) { return x.c === AN.c; }) : j.list, subj = {};
      L.forEach(function (x) { Object.keys(x.subj).forEach(function (s) { subj[s] = (subj[s] || 0) + x.subj[s]; }); });
      var tot = L.reduce(function (a, x) { return a + x.n; }, 0);
      b.innerHTML = anBar() + anCls(anSortC(j.cls)) +
        '<div class="card"><b>📊 الحصص الغائبة حسب المادة' + (AN.c ? ' – ' + esc(AN.c) : '') + '</b> <small class="muted">(' + tot + ' حصة · ' + L.length + ' طالباً · من ' + esc(stuFmt(j.from)) + ')</small>' + chPie(chTop(subj, 10), 'حصة') + '</div>' +
        (AN.c ? '' : '<div class="card"><b>🏫 حسب الفصل</b>' + chBars(anSortC(j.cls).map(function (c) { return [c, j.cls[c]]; }), 'حصة', '#8DB56B') + '</div>') +
        '<h2 class="sec">👥 الطلاب (الأكثر غياباً عن الحصص أولاً)</h2>' + (L.length ? L.slice(0, 80).map(function (x) {
          return '<div class="card" style="cursor:pointer;padding:9px 12px" data-ank="' + esc(x.k) + '"><div style="display:flex;justify-content:space-between;gap:6px"><b>' + esc(x.name) + ' <small class="muted">' + esc(x.c) + '</small></b><b style="color:' + (x.n >= 8 ? '#c0392b' : '#b7791f') + '">' + x.n + ' حصة</b></div>' +
            '<div style="font-size:13px;margin-top:3px">' + Object.keys(x.subj).sort(function (a, c) { return x.subj[c] - x.subj[a]; }).map(function (s) { return '<span class="chip">' + esc(s) + ' ' + x.subj[s] + '</span>'; }).join(' ') + '</div>' +
            '<div class="muted" style="font-size:12px;margin-top:3px">آخر الأيام: ' + x.days.slice(0, 4).map(function (d) { return esc(stuFmt(d.d)) + ' (' + d.s.map(esc).join('، ') + ')'; }).join(' · ') + '</div></div>';
        }).join('') : '<div class="infoline">✓ لا يوجد غياب عن حصص في هذه الفترة.</div>');
      anBind(b, viewPerAbs);
    }).catch(function (e) { if (e.auth) return logout(true); var b = document.getElementById('pab'); if (b) b.innerHTML = '<div class="err">' + esc(e.message) + '</div>'; });
  }
  function viewPassDur() {
    h('<button class="back" data-go="#/home">→ الرئيسية</button><h1>⏱️ مدة خروج الطلاب من الفصل</h1><div id="pdb"><div class="loading">جارٍ الحساب…</div></div>');
    api('passDur', { days: AN.days, c: AN.c }, 90000).then(function (j) {
      var b = document.getElementById('pdb'); if (!b) return;
      if (!AN.c) AN.pcls = anSortC(j.cls);
      var D = j.dest, dl = Object.keys(D).sort(function (a, c) { return D[c].mins - D[a].mins; });
      b.innerHTML = anBar() + anCls(AN.pcls || anSortC(j.cls)) +
        '<div class="card"><div style="display:flex;gap:6px;flex-wrap:wrap">' + stuBox(j.total, 'دقيقة خارج الفصل', '#c0392b', '#fdecea') + stuBox(j.n, 'مرة خروج') + stuBox(j.n ? Math.round(j.total / j.n) : 0, 'متوسط دقائق المرة') + stuBox(j.students, 'طالباً') + '</div>' +
        '<b style="display:block;margin-top:10px">🥧 الدقائق حسب الوجهة</b>' + chPie(dl.map(function (k) { return [k, D[k].mins]; }), 'دقيقة') +
        '<div style="font-size:13.5px;margin-top:6px">' + dl.map(function (k) { return esc(k) + ': ' + D[k].n + ' مرة · متوسط ' + Math.round(D[k].mins / D[k].n) + ' د'; }).join(' · ') + '</div>' +
        (j.open ? '<div class="muted" style="font-size:12px;margin-top:4px">لم تُحتسب ' + j.open + ' مرة لم يُسجَّل فيها الرجوع.</div>' : '') + '</div>' +
        '<div class="card"><b>👤 أكثر الطلاب وقتاً خارج الفصل</b>' + chBars(j.top.map(function (x) { return [x.name + ' (' + x.c + ') – ' + x.n + ' مرة', x.mins, x.k]; }), 'د', '#d0544b', 'data-ank') + '</div>' +
        (AN.c ? '' : '<div class="card"><b>🏫 حسب الفصل</b>' + chBars(anSortC(j.cls).map(function (c) { return [c + ' – ' + j.cls[c].n + ' مرة', j.cls[c].mins]; }), 'د', '#1A9BD7') + '</div>');
      anBind(b, viewPassDur);
    }).catch(function (e) { if (e.auth) return logout(true); var b = document.getElementById('pdb'); if (b) b.innerHTML = '<div class="err">' + esc(e.message) + '</div>'; });
  }
  // ---------- تفويض الرصد (التأخر الصباحي + دخول المعلمين الحصص) ----------
  function viewDeleg() {
    var back = '<button class="back" data-go="#/home">→ الرئيسية</button>';
    h(back + '<h1>🤝 تفويض الرصد</h1><div id="dgb"><div class="loading">جارٍ التحميل…</div></div>');
    api('dlgList', {}).then(function (j) {
      var b = document.getElementById('dgb'); if (!b) return;
      var has = function (k, n) { return (j.d[k] || []).indexOf(n) >= 0; };
      b.innerHTML = '<div class="card muted" style="font-size:13px">المفوَّض يظهر له في التطبيق ما فُوّض به. <b>التأخر الصباحي</b> متاح دائماً للوكيل والمدير والمشرف والموجه الطلابي والمناوب رقم 1 في يومه. <b>دخول المعلمين الحصص</b> متاح للإدارة.' + (j.d.at ? '<br>آخر تعديل: ' + esc(j.d.by || '') + ' ' + esc(j.d.at) : '') + '</div>' +
        '<div class="card"><div class="tscroll"><table class="vt"><thead><tr><th>الاسم</th><th>🕗 التأخر الصباحي</th><th>🚪 دخول المعلمين الحصص</th></tr></thead><tbody>' +
        j.staff.map(function (n) { return '<tr><td>' + esc(n) + '</td><td style="text-align:center"><input type="checkbox" data-dl="late" value="' + esc(n) + '"' + (has('late', n) ? ' checked' : '') + '></td><td style="text-align:center"><input type="checkbox" data-dl="ent" value="' + esc(n) + '"' + (has('ent', n) ? ' checked' : '') + '></td></tr>'; }).join('') +
        '</tbody></table></div><button class="btn" id="dgs" style="margin-top:8px">💾 حفظ التفويض</button></div>';
      document.getElementById('dgs').onclick = function () {
        var g = function (k) { return Array.prototype.map.call(b.querySelectorAll('[data-dl="' + k + '"]:checked'), function (x) { return x.value; }); }, bt = this;
        bt.disabled = true; api('dlgSave', { late: g('late'), ent: g('ent') }).then(function () { toast('✓ حُفظ التفويض'); bt.disabled = false; }).catch(function (e) { bt.disabled = false; toast(e.message, 5000); });
      };
    }).catch(function (e) { if (e.auth) return logout(true); var b = document.getElementById('dgb'); if (b) b.innerHTML = '<div class="err">' + esc(e.message) + '</div>'; });
  }
  // ==================== وحدات 16 ديسمبر: الانصراف، العيادة، الخدمات المساندة، الكشوف، المحاضر ====================
  var BK = '<button class="back" data-go="#/home">→ الرئيسية</button>';
  var apiErr = function (box) { return function (e) { if (e.auth) return logout(true); var b = document.getElementById(box); if (b) b.innerHTML = '<div class="err">' + esc(e.net ? 'تعذر الاتصال بالإنترنت' : e.message) + '</div>'; else toast(e.message, 5000); }; };
  function csvDown(name, head, rows) {
    var q = function (v) { v = String(v == null ? '' : v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    var txt = '﻿' + [head].concat(rows).map(function (r) { return r.map(q).join(','); }).join('\r\n');
    var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([txt], { type: 'text/csv;charset=utf-8' })); a.download = name + '.csv'; document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
  }
  function imgPick(input, cb) {
    var f = input.files && input.files[0]; if (!f) return cb('');
    var rd = new FileReader(); rd.onload = function () { var im = new Image(); im.onload = function () { var s = Math.min(1, 1280 / Math.max(im.width, im.height)), c = document.createElement('canvas'); c.width = Math.round(im.width * s); c.height = Math.round(im.height * s); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); cb(c.toDataURL('image/jpeg', 0.8)); }; im.onerror = function () { cb(''); }; im.src = rd.result; }; rd.readAsDataURL(f);
  }
  // ---------- انصراف الطلاب نهاية اليوم ----------
  var DSM = { c: '' };
  function viewDsm() {
    h(BK + '<h1>🚪 انصراف الطلاب نهاية اليوم</h1><div id="dsb"><div class="loading">جارٍ التحميل…</div></div>');
    var ICON = { 'استُلم': '✓ استُلم', 'انصرف بالحافلة': '🚌 حافلة', 'انصرف وحده': '🚶 وحده', 'تأخر استلامه': '⏳ تأخر' };
    var draw = function (j) {
      var b = document.getElementById('dsb'); if (!b) return;
      var tot = 0, gone = 0, abs = 0, lv = 0, late = 0;
      var out = function (k) { return k.abs || k.lv; };
      j.classes.forEach(function (c) { c.kids.forEach(function (k) { tot++; if (k.abs) abs++; else if (k.lv) lv++; else if (k.d) { if (k.d.st === 'تأخر استلامه') late++; else gone++; } }); });
      var left = tot - abs - lv - gone - late;
      if (!DSM.c || !j.classes.some(function (c) { return c.c === DSM.c; })) DSM.c = (j.classes[0] || {}).c || '';
      var C = j.classes.filter(function (c) { return c.c === DSM.c; })[0] || { kids: [] };
      var wait = [], done = [], away = [];
      C.kids.forEach(function (k, i) { k.i = i; if (out(k)) away.push(k); else if (k.d) done.push(k); else wait.push(k); });
      var html = '<div class="card" style="text-align:center"><b>' + esc(j.txt) + '</b><div style="display:flex;justify-content:space-around;flex-wrap:wrap;gap:4px;margin-top:6px;font-size:14.5px"><span>🏫 متبقٍ: <b>' + left + '</b></span><span>✓ انصرف: <b>' + gone + '</b></span><span style="color:#c0392b">⏳ تأخر: <b>' + late + '</b></span><span class="muted">غائب: ' + abs + ' · مستأذن: ' + lv + '</span></div></div>' +
        '<div class="ptabs" style="flex-wrap:wrap">' + j.classes.map(function (c) { var w = c.kids.filter(function (k) { return !out(k) && !k.d; }).length; return '<button class="btn small ' + (c.c === DSM.c ? '' : 'ghost') + '" data-dc="' + esc(c.c) + '">' + esc(c.c) + (w ? ' (' + w + ')' : ' ✓') + '</button>'; }).join('') + '</div>';
      if (wait.length) html += '<div class="card" style="padding:8px 12px"><div class="toolbar" style="gap:6px;flex-wrap:wrap"><b style="align-self:center">الكل (' + wait.length + '):</b><button class="btn small" data-all="استُلم">✓ استُلموا</button><button class="btn small ghost" data-all="انصرف بالحافلة">🚌 بالحافلة</button></div></div>';
      else html += '<div class="infoline">✓ سُجّل انصراف كل طلاب ' + esc(C.c || '') + ' الحاضرين.</div>';
      html += wait.map(function (k) {
        return '<div class="card" style="padding:8px 12px;border-inline-start:5px solid #d4a017"><b style="font-size:15px">' + esc(k.k) + '</b><div style="display:grid;grid-template-columns:repeat(4,1fr);gap:5px;margin-top:6px">' +
          j.st.map(function (s) { return '<button class="btn small ghost" style="padding:8px 2px" data-ds="' + k.i + '" data-st="' + esc(s) + '">' + esc(ICON[s] || s) + '</button>'; }).join('') + '</div></div>';
      }).join('');
      if (done.length) html += '<details' + (wait.length ? '' : ' open') + ' class="card" style="padding:8px 12px"><summary><b>تم تسجيلهم (' + done.length + ')</b></summary>' + done.map(function (k) {
        return '<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;padding:5px 0;border-top:1px solid #eef1f3"><span>' + esc(k.k) + ' <small class="chip" style="' + (k.d.st === 'تأخر استلامه' ? 'color:#c0392b' : '') + '">' + esc(ICON[k.d.st] || k.d.st) + ' ' + esc(k.d.at) + '</small></span><button class="btn small ghost" data-du="' + k.i + '">↩️</button></div>';
      }).join('') + '</details>';
      if (away.length) html += '<div class="card" style="padding:8px 12px;opacity:.75;font-size:13.5px">' + away.map(function (k) { return '<div>' + esc(k.k) + ' — <b>' + (k.abs ? 'غائب اليوم' : 'استأذن' + (k.lv.t ? ' ' + esc(k.lv.t) : '')) + '</b></div>'; }).join('') + '</div>';
      b.innerHTML = html;
      b.querySelectorAll('[data-dc]').forEach(function (x) { x.onclick = function () { DSM.c = x.dataset.dc; draw(j); }; });
      var send = function (o, btn) { if (btn) btn.disabled = true; o.c = DSM.c; api('dsmMark', o, 60000).then(function (r) { draw(r); }).catch(function (e) { if (btn) btn.disabled = false; apiErr('dsb')(e); }); };
      b.querySelectorAll('[data-ds]').forEach(function (x) { x.onclick = function () { send({ k: [C.kids[+x.dataset.ds].k], st: x.dataset.st }, x); }; });
      b.querySelectorAll('[data-du]').forEach(function (x) { x.onclick = function () { send({ k: [C.kids[+x.dataset.du].k], undo: 1 }, x); }; });
      b.querySelectorAll('[data-all]').forEach(function (x) {
        x.onclick = function () { var ks = wait.map(function (k) { return k.k; }); if (!confirm('تسجيل ' + ks.length + ' طالب: ' + x.dataset.all + '؟')) return; send({ k: ks, st: x.dataset.all }, x); };
      });
    };
    api('dsmGet', {}, 60000).then(draw).catch(apiErr('dsb'));
  }
  // ---------- العيادة والحالات المرضية ----------
  function viewClinic() {
    h(BK + '<h1>🩺 العيادة والحالات المرضية</h1><div id="clb"><div class="loading">جارٍ التحميل…</div></div>');
    var draw = function (j) {
      var b = document.getElementById('clb'); if (!b) return;
      var cls = Object.keys(j.roster).sort(function (a, c) { return a.localeCompare(c, 'en', { numeric: true }); });
      var html = '<div class="card"><h3 style="margin:0 0 6px">➕ تسجيل حالة</h3><div class="toolbar" style="gap:6px;flex-wrap:wrap"><select id="clc"><option value="">الفصل</option>' + cls.map(function (c) { return '<option>' + esc(c) + '</option>'; }).join('') + '</select><select id="clk" style="min-width:200px"><option value="">الطالب</option></select></div>' +
        '<input id="clp" placeholder="الشكوى / الحالة (مثال: صداع، ارتفاع حرارة، إصابة في الملعب)" style="width:100%;margin:8px 0;box-sizing:border-box">' +
        '<label>الإجراء <select id="cla">' + j.act.map(function (a) { return '<option>' + esc(a) + '</option>'; }).join('') + '</select></label>' +
        '<input id="cln" placeholder="ملاحظة (اختياري)" style="width:100%;margin:8px 0;box-sizing:border-box"><button class="btn" id="clsv">💾 تسجيل</button></div>' +
        '<h3>حالات اليوم (' + j.list.length + ')</h3>' + (j.list.length ? j.list.map(function (x) {
          var msg = 'السلام عليكم ورحمة الله وبركاته\nولي أمر الطالب ' + x.k + ' (' + x.c + ') المحترم،\nنفيدكم بأن ابنكم راجع العيادة المدرسية اليوم الساعة ' + x.at + ' بسبب: ' + x.comp + '.\nالإجراء: ' + x.act + '.\nنتمنى له دوام الصحة والعافية.\nوكالة شؤون الطلاب – مدارس الأمجاد العالمية';
          return '<div class="card" style="border-inline-start:5px solid ' + (/مستشفى/.test(x.act) ? '#c0392b' : '#1A9BD7') + ';padding:9px 12px"><b>' + esc(x.k) + '</b> · ' + esc(x.c) + ' <small class="muted">' + esc(x.at) + '</small><div style="font-size:14px">' + esc(x.comp) + ' — <b>' + esc(x.act) + '</b></div>' + (x.note ? '<div class="muted" style="font-size:13px">' + esc(x.note) + '</div>' : '') +
            '<div class="vbtns" style="gap:6px;margin-top:5px">' + (x.fam ? '<span class="chip ok">✓ أُبلغت الأسرة ' + esc(x.famAt) + '</span>' : '<a class="btn small wa" target="_blank" rel="noopener" data-fam="' + esc(x.id) + '" href="https://wa.me/' + (waNum(x.ph) || '') + '?text=' + encodeURIComponent(msg) + '">📲 إبلاغ ولي الأمر' + (x.ph ? '' : ' (لا يوجد رقم)') + '</a>') + '</div></div>';
        }).join('') : '<div class="infoline">لا توجد حالات مسجّلة اليوم.</div>');
      b.innerHTML = html;
      var $c = document.getElementById('clc'), $k = document.getElementById('clk');
      $c.onchange = function () { $k.innerHTML = '<option value="">الطالب</option>' + (j.roster[$c.value] || []).map(function (k) { return '<option>' + esc(k) + '</option>'; }).join(''); };
      document.getElementById('clsv').onclick = function () {
        var btn = this; if (!$c.value || !$k.value) return toast('اختر الفصل والطالب'); btn.disabled = true;
        api('cliAdd', { c: $c.value, k: $k.value, comp: document.getElementById('clp').value, act: document.getElementById('cla').value, note: document.getElementById('cln').value }, 60000)
          .then(function (r) { toast('✓ سُجّلت الحالة، أبلغ ولي الأمر من الزر'); draw(r); }).catch(function (e) { btn.disabled = false; apiErr('clb')(e); });
      };
      b.querySelectorAll('[data-fam]').forEach(function (a) { a.addEventListener('click', function () { api('cliFam', { id: a.dataset.fam }, 60000).then(function (r) { setTimeout(function () { draw(r); }, 800); }).catch(function () {}); }); });
    };
    api('cliList', {}, 60000).then(draw).catch(apiErr('clb'));
  }
  // ---------- الخدمات المساندة: البلاغات ----------
  var SRV = { f: 'open' };
  function viewSrv() {
    h(BK + '<h1>🛠️ الخدمات المساندة – البلاغات</h1><div id="svb"><div class="loading">جارٍ التحميل…</div></div>');
    var img = '', draw = function (j) {
      var b = document.getElementById('svb'); if (!b) return;
      var stCol = { 'جديد': '#c0392b', 'مُسند': '#d4a017', 'قيد التنفيذ': '#1A9BD7', 'مغلق': 'var(--green)' };
      var L = j.list.filter(function (x) { return SRV.f === 'all' || (SRV.f === 'open' ? x.st !== 'مغلق' : x.st === 'مغلق'); });
      var html = '<details class="card"' + (j.mgr ? '' : ' open') + '><summary style="cursor:pointer;font-weight:800">➕ بلاغ جديد</summary><div style="margin-top:8px">' +
        '<div class="toolbar" style="gap:6px;flex-wrap:wrap"><label>القسم <select id="svc">' + j.cat.map(function (c) { return '<option>' + esc(c) + '</option>'; }).join('') + '</select></label><label>الأولوية <select id="svp">' + j.pri.map(function (c) { return '<option>' + esc(c) + '</option>'; }).join('') + '</select></label></div>' +
        '<input id="svl" placeholder="الموقع (مثال: فصل 8A، دورات مياه الدور الثاني، المقصف)" style="width:100%;margin:8px 0;box-sizing:border-box"><textarea id="svd" placeholder="وصف المشكلة" style="width:100%;min-height:70px;box-sizing:border-box"></textarea>' +
        '<label class="btn small ghost" style="margin-top:6px">📷 صورة (اختياري)<input type="file" id="svi" accept="image/*" capture="environment" hidden></label> <span id="svin" class="muted" style="font-size:13px"></span>' +
        '<div><button class="btn" id="svsv" style="margin-top:8px">📨 إرسال البلاغ لمسؤول الخدمات المساندة</button></div></div></details>' +
        '<div class="ptabs">' + [['open', 'المفتوحة'], ['done', 'المغلقة'], ['all', 'الكل']].map(function (t) { return '<button class="btn small ' + (SRV.f === t[0] ? '' : 'ghost') + '" data-sf="' + t[0] + '">' + t[1] + ' (' + j.list.filter(function (x) { return t[0] === 'all' || (t[0] === 'open' ? x.st !== 'مغلق' : x.st === 'مغلق'); }).length + ')</button>'; }).join('') + '</div>' +
        (L.length ? L.map(function (x) {
          return '<div class="card" style="border-inline-start:5px solid ' + (stCol[x.st] || '#999') + ';padding:9px 12px"><div style="display:flex;justify-content:space-between;gap:6px;flex-wrap:wrap"><b>' + esc(x.no) + ' · ' + esc(x.cat) + (x.pri !== 'عادي' ? ' <span class="chip bad">' + esc(x.pri) + '</span>' : '') + '</b><span class="chip">' + esc(x.st) + (x.to ? ' · ' + esc(x.to) : '') + '</span></div>' +
            '<div style="font-size:14px">' + (x.loc ? '📍 ' + esc(x.loc) + ' — ' : '') + esc(x.desc) + '</div><small class="muted">' + esc(x.d + ' ' + x.at) + ' · ' + esc(x.by) + (x.src && x.src !== 'بلاغ' ? ' · ' + esc(x.src) : '') + '</small>' +
            (x.img ? ' <a href="' + safeUrl(x.img) + '" target="_blank" rel="noopener">📷 الصورة</a>' : '') + (x.cnote || x.cimg ? '<div style="font-size:13px;margin-top:3px">✅ ' + esc(x.cnote) + (x.cimg ? ' <a href="' + safeUrl(x.cimg) + '" target="_blank" rel="noopener">📷 بعد الإصلاح</a>' : '') + ' <small class="muted">' + esc(x.closed) + '</small></div>' : '') +
            (j.mgr && x.st !== 'مغلق' ? '<div class="toolbar" style="gap:5px;flex-wrap:wrap;margin-top:6px"><select data-sto="' + esc(x.no) + '"><option value="">إسناد إلى…</option>' + j.to.map(function (t) { return '<option' + (t === x.to ? ' selected' : '') + '>' + esc(t) + '</option>'; }).join('') + '</select>' +
              '<button class="btn small ghost" data-sst="' + esc(x.no) + '" data-v="قيد التنفيذ">🔧 قيد التنفيذ</button><button class="btn small" data-scl="' + esc(x.no) + '">✅ إغلاق</button></div>' : '') + '</div>';
        }).join('') : '<div class="infoline">لا توجد بلاغات هنا.</div>');
      b.innerHTML = html;
      var fi = document.getElementById('svi'); fi.onchange = function () { document.getElementById('svin').textContent = '⏳'; imgPick(fi, function (d) { img = d; document.getElementById('svin').textContent = d ? '✓ أُرفقت الصورة' : 'تعذرت قراءة الصورة'; }); };
      document.getElementById('svsv').onclick = function () {
        var btn = this, d = document.getElementById('svd').value.trim(); if (!d) return toast('اكتب وصف المشكلة'); btn.disabled = true; btn.textContent = '⏳ جارٍ الإرسال…';
        api('srvAdd', { cat: document.getElementById('svc').value, pri: document.getElementById('svp').value, loc: document.getElementById('svl').value, desc: d, img: img }, 90000)
          .then(function (r) { img = ''; toast('✓ أُرسل البلاغ لمسؤول الخدمات المساندة'); draw(r); }).catch(function (e) { btn.disabled = false; btn.textContent = '📨 إرسال البلاغ'; apiErr('svb')(e); });
      };
      b.querySelectorAll('[data-sf]').forEach(function (x) { x.onclick = function () { SRV.f = x.dataset.sf; draw(j); }; });
      var upd = function (o) { api('srvUpd', o, 90000).then(function (r) { toast('✓ حُدّث البلاغ'); draw(r); }).catch(apiErr('svb')); };
      b.querySelectorAll('[data-sto]').forEach(function (x) { x.onchange = function () { if (x.value) upd({ no: x.dataset.sto, to: x.value }); }; });
      b.querySelectorAll('[data-sst]').forEach(function (x) { x.onclick = function () { upd({ no: x.dataset.sst, st: x.dataset.v }); }; });
      b.querySelectorAll('[data-scl]').forEach(function (x) {
        x.onclick = function () {
          var note = prompt('ما الذي تم؟ (ملاحظة الإغلاق)', 'تم الإصلاح'); if (note === null) return;
          var inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*';
          if (confirm('إرفاق صورة بعد الإصلاح؟')) { inp.onchange = function () { imgPick(inp, function (d) { upd({ no: x.dataset.scl, st: 'مغلق', cnote: note, img: d }); }); }; inp.click(); }
          else upd({ no: x.dataset.scl, st: 'مغلق', cnote: note });
        };
      });
    };
    api('srvList', {}, 60000).then(draw).catch(apiErr('svb'));
  }
  // ---------- جولة السلامة الشهرية ----------
  function viewSafe() {
    h(BK + '<h1>🧯 جولة السلامة الشهرية</h1><div id="sfb"><div class="loading">جارٍ التحميل…</div></div>');
    var draw = function (j) {
      var b = document.getElementById('sfb'); if (!b) return; var R = {};
      b.innerHTML = '<div class="card"><div class="muted" style="font-size:13px">لكل بند اختر ✓ سليم أو ✗ يحتاج معالجة. كل بند «يحتاج معالجة» يتحول تلقائياً إلى بلاغ عاجل لمسؤول الخدمات المساندة.</div>' +
        '<input id="sfl" placeholder="المبنى / الدور (مثال: مبنى المتوسط والثانوي)" style="width:100%;margin:8px 0;box-sizing:border-box">' +
        j.items.map(function (it, i) { return '<div style="border-bottom:1px solid #eee;padding:7px 0"><div>' + esc(it) + '</div><div class="vbtns" style="gap:5px;margin-top:4px"><button class="btn small ghost" data-si="' + i + '" data-v="ok">✓ سليم</button><button class="btn small ghost" data-si="' + i + '" data-v="bad">✗ يحتاج معالجة</button><input data-sn="' + i + '" placeholder="ملاحظة" style="flex:1;min-width:120px"></div></div>'; }).join('') +
        '<textarea id="sfn" placeholder="ملاحظات عامة" style="width:100%;min-height:50px;margin-top:8px;box-sizing:border-box"></textarea><button class="btn" id="sfsv" style="margin-top:8px">💾 حفظ الجولة</button></div>' +
        '<h3>الجولات السابقة</h3>' + (j.list.length ? j.list.map(function (x) { return '<details class="card" style="padding:8px 12px"><summary style="cursor:pointer"><b>' + esc(x.d) + '</b> · ' + esc(x.pct) + '% · ' + esc(x.by) + (x.tk ? ' · بلاغات: ' + esc(x.tk) : '') + '</summary><div style="white-space:pre-line;font-size:13.5px;margin-top:6px">' + esc(x.res) + (x.note ? '\n\n' + esc(x.note) : '') + '</div></details>'; }).join('') : '<div class="infoline">لا توجد جولات بعد.</div>');
      b.querySelectorAll('[data-si]').forEach(function (x) { x.onclick = function () { R[x.dataset.si] = x.dataset.v; b.querySelectorAll('[data-si="' + x.dataset.si + '"]').forEach(function (y) { y.classList.toggle('ghost', y !== x); }); }; });
      document.getElementById('sfsv').onclick = function () {
        var btn = this, N = {}; b.querySelectorAll('[data-sn]').forEach(function (x) { if (x.value) N[x.dataset.sn] = x.value; });
        if (Object.keys(R).length < 5) return toast('قيّم 5 بنود على الأقل'); btn.disabled = true;
        api('srvSafeAdd', { res: R, notes: N, loc: document.getElementById('sfl').value, note: document.getElementById('sfn').value }, 120000).then(function (r) { toast('✓ حُفظت الجولة'); draw(r); }).catch(function (e) { btn.disabled = false; apiErr('sfb')(e); });
      };
    };
    api('srvSafe', {}, 60000).then(draw).catch(apiErr('sfb'));
  }
  // ---------- كشف الغياب العام + تقرير المعلمين الشهري ----------
  function viewAbsExp() {
    var t = todayISO();
    h(BK + '<h1>📥 كشف الغياب (Excel)</h1><div class="card"><div class="toolbar" style="gap:8px;flex-wrap:wrap"><label>من <input type="date" id="axf" value="' + t + '"></label><label>إلى <input type="date" id="axt" value="' + t + '"></label><button class="btn small" id="axgo">عرض</button></div>' +
      '<div class="muted" style="font-size:13px">كشف لكل طالب ويوم: غائب يوماً كاملاً، أو غائب عن عدد من الحصص، أو متأخر، أو استأذن. نزّله Excel وانسخ منه إلى نور.</div></div><div id="axb"></div>');
    document.getElementById('axgo').onclick = function () {
      var b = document.getElementById('axb'); b.innerHTML = '<div class="loading">جارٍ التحميل…</div>';
      api('absExport', { from: document.getElementById('axf').value, to: document.getElementById('axt').value }, 90000).then(function (j) {
        var H = ['التاريخ', 'الفصل', 'الطالب', 'الحالة', 'النوع'], cnt = {}; j.rows.forEach(function (r) { cnt[r[4]] = (cnt[r[4]] || 0) + 1; });
        b.innerHTML = '<div class="card"><b>' + j.rows.length + ' سجل</b> ' + Object.keys(cnt).map(function (k) { return '<span class="chip">' + esc(k) + ' ' + cnt[k] + '</span>'; }).join(' ') + ' <button class="btn small" id="axdl">⬇️ تنزيل Excel</button></div>' +
          '<div class="card" style="overflow:auto;max-height:60vh"><table class="tbl" style="width:100%;font-size:13px"><tr>' + H.map(function (x) { return '<th>' + x + '</th>'; }).join('') + '</tr>' + j.rows.slice(0, 400).map(function (r) { return '<tr>' + r.map(function (x) { return '<td>' + esc(x) + '</td>'; }).join('') + '</tr>'; }).join('') + '</table>' + (j.rows.length > 400 ? '<div class="muted">يظهر أول 400 سجل، والملف فيه الكل.</div>' : '') + '</div>';
        document.getElementById('axdl').onclick = function () { csvDown('كشف الغياب ' + j.from + (j.to !== j.from ? ' إلى ' + j.to : ''), H, j.rows); };
      }).catch(apiErr('axb'));
    };
    document.getElementById('axgo').click();
  }
  function viewTchMonth() {
    var mo = todayISO().slice(0, 7);
    h(BK + '<h1>🗂️ تقرير المعلمين الشهري (الموارد البشرية)</h1><div class="card"><label>الشهر <input type="month" id="tmm" value="' + mo + '"></label> <button class="btn small" id="tmgo">عرض</button><div class="muted" style="font-size:13px;margin-top:4px">من غياب المعلمين، وسجل حضور الدوام والمناوبة، ورصد دخول الحصص، والاستئذانات المعتمدة.</div></div><div id="tmb"></div>');
    var go = function () {
      var b = document.getElementById('tmb'); b.innerHTML = '<div class="loading">جارٍ التحميل…</div>';
      api('tchMonth', { m: document.getElementById('tmm').value }, 90000).then(function (j) {
        b.innerHTML = '<div class="card"><button class="btn small" id="tmdl">⬇️ تنزيل Excel</button></div><div class="card" style="overflow:auto"><table class="tbl" style="width:100%;font-size:13px"><tr>' + j.head.map(function (x) { return '<th>' + esc(x) + '</th>'; }).join('') + '</tr>' +
          j.rows.map(function (r) { var any = r.slice(1).some(function (v) { return +v > 0; }); return '<tr' + (any ? '' : ' style="opacity:.55"') + '>' + r.map(function (x, i) { return '<td' + (i && +x > 0 ? ' style="font-weight:800;color:#c0392b"' : '') + '>' + esc(x) + '</td>'; }).join('') + '</tr>'; }).join('') + '</table></div>';
        document.getElementById('tmdl').onclick = function () { csvDown('تقرير المعلمين الشهري ' + j.m, j.head, j.rows); };
      }).catch(apiErr('tmb'));
    };
    document.getElementById('tmgo').onclick = go; go();
  }
  // ---------- محاضر الاجتماعات والقرارات (قوالب جاهزة قابلة للتعديل + حضور بالاختيار + توقيع المسؤول) ----------
  var MTG = { tab: 'min' };
  var MTG_ADM = ['المدير العام', 'مدير الأقسام', 'الوكيل', 'المشرف التعليمي'];
  var MTG_TPL = [
    { type: 'اجتماع الإدارة الأسبوعي', title: 'متابعة رصد الغياب والتزام المعلمين بالرصد', att: ['adm'],
      agenda: 'مراجعة نسبة رصد الغياب الأسبوعية من «حصر عدم رصد الغياب» والتقرير اليومي\nالحصص غير المرصودة حسب المعلم والفصل\nتسجيل الفعاليات والرحلات في التطبيق\nإجراءات المتابعة والمساءلة عند التكرار',
      cause: 'عدم رصد الغياب في بداية الحصة\nانشغال بعض المعلمين بالشرح ونسيان الرصد\nرصد حصة واحدة عن حصتين غير متتاليتين مع الفصل نفسه\nعدم تسجيل الفعاليات والرحلات في التطبيق قبل تنفيذها',
      mech: 'التقرير اليومي وحصر عدم رصد الغياب في التطبيق\nتذكير المعلم بالبريد وواتساب من صفحة الحصر\nمرآة المعلم التي تعرض له حصصه غير المرصودة',
      sol: 'رصد الغياب في أول خمس دقائق من كل حصة\nتذكير يومي لمن لم يرصد قبل نهاية الحصة الرابعة\nتسجيل الفعالية أو الرحلة في التطبيق يوم تنفيذها\nعرض نسبة التزام كل معلم أسبوعياً، ومساءلة عند التكرار ثلاث مرات',
      res: 'نسبة التزام المعلمين بالرصد 95% فأكثر\nأقل من 5 حصص غير مرصودة أسبوعياً\nتقرير يومي دقيق يُعتمد عليه في مخاطبة أولياء الأمور',
      decs: [['إرسال تذكير يومي لمن لم يرصد الغياب', 'الوكيل', 7], ['عرض نسبة الالتزام بالرصد في اجتماع المعلمين القادم', 'مدير الأقسام', 7], ['تسجيل الفعاليات والرحلات في التطبيق قبل تنفيذها', 'جميع المعلمين', 3]] },
    { type: 'لجنة التوجيه والإرشاد', title: 'الطلاب المعرّضون للخطر: الغياب المتكرر والسلوك', att: ['adm', 'cns'],
      agenda: 'استعراض قائمة الطلاب المعرّضين للخطر من التطبيق\nتصنيف الحالات (غياب، غياب حصص، تأخر، خروج من الفصل، سلوك)\nخطط علاجية فردية للحالات الحمراء\nالتواصل مع أولياء الأمور',
      cause: 'تكرار الغياب الكامل أو غياب حصص بعينها\nالتأخر الصباحي المتكرر\nكثرة الخروج من الفصل\nمشكلات سلوكية متكررة وضعف المتابعة الأسرية',
      mech: 'ملف الطالب الموحد في التطبيق (الغياب، الحصص، التأخر، الخروج، السلوك، النقاط)\nقائمة الطلاب المعرّضين للخطر\nإنذارات الغياب لأولياء الأمور',
      sol: 'خطة علاجية فردية لكل حالة حمراء يتابعها الموجه الطلابي\nاستدعاء ولي الأمر للحالات المتكررة وتوقيع تعهد\nتحفيز الطلاب المنضبطين بنقاط التحفيز ونجم الأسبوع\nمتابعة أسبوعية للحالات حتى خروجها من القائمة',
      res: 'خفض عدد الطلاب في القائمة الحمراء 30% خلال شهر\nتحسن نسبة حضور الطلاب إلى 95%\nتوثيق كل حالة بخطة ومتابعة (شاهد للهيئة)',
      decs: [['إعداد خطة علاجية فردية لكل طالب في القائمة الحمراء', 'الموجه الطلابي', 7], ['استدعاء أولياء أمور الحالات المتكررة', 'الوكيل', 10], ['مراجعة القائمة في الاجتماع القادم', 'الموجه الطلابي', 14]] },
    { type: 'لجنة التميز', title: 'الاستعداد لمراجعة هيئة تقويم التعليم والتدريب', att: ['adm'],
      agenda: 'حالة شواهد المؤشرات في مجلد التقويم الذاتي\nنسبة تنفيذ الخطة التشغيلية وخطة التحسين 1448\nتوزيع المؤشرات الناقصة على المسؤولين\nالجدول الزمني للاكتمال',
      cause: 'شواهد ناقصة أو غير مرتبة لبعض المؤشرات\nبرامج في الخطة التشغيلية بلا شاهد تنفيذ\nعدم وضوح المسؤول عن كل مؤشر',
      mech: 'مجلد الشواهد في Drive مرتب حسب المؤشر\nتقارير التطبيق (الغياب، السلوك، الزيارات، النظافة، السلامة، المحاضر) شواهد جاهزة\nرموز QR للتقويم الذاتي',
      sol: 'تكليف مسؤول لكل مجال بشواهده وموعد تسليم\nتصدير تقارير التطبيق شهرياً إلى مجلد المؤشر\nمراجعة أسبوعية لنسبة الاكتمال',
      res: 'اكتمال شواهد 100% من المؤشرات قبل الموعد\nلكل برنامج في الخطة شاهد تنفيذ موثق',
      decs: [['حصر المؤشرات الناقصة وتوزيعها على المسؤولين', 'الوكيل', 7], ['رفع تقارير التطبيق الشهرية إلى مجلد الشواهد', 'المشرف التعليمي', 14]] },
    { type: 'اجتماع المعلمين', title: 'الالتزام بالخطة الأسبوعية وكتابة عنوان الدرس وأهدافه', att: ['adm', 'tch'],
      agenda: 'نتائج الزيارات الصفية الأخيرة\nالالتزام بالخطة الأسبوعية وموعد تسليمها (الثلاثاء 12:30)\nكتابة عنوان الدرس وأهدافه على السبورة\nتوظيف الاستراتيجيات وأوراق العمل',
      cause: 'تنفيذ دروس تختلف عما في الخطة الأسبوعية\nعدم كتابة العنوان والأهداف في بداية الحصة\nالاعتماد على ورقة العمل بدل الشرح\nتأخر تسليم الخطة الأسبوعية',
      mech: 'تقارير الزيارات الصفية بالتوقيع الحي\nمتابعة تسليم الخطة الأسبوعية في التطبيق\nالجولات الصفية القصيرة',
      sol: 'مطابقة كل حصة مع الخطة، وتعديل الخطة مسبقاً عند التغيير\nكتابة العنوان والأهداف أول كل حصة\nربط ورقة العمل بالأهداف واستخدامها للتقويم بعد الشرح\nتسليم الخطة قبل الثلاثاء 12:30',
      res: 'التزام 100% بتسليم الخطة في موعدها\nتحسن متوسط الزيارات الصفية في بند التخطيط\nكتابة العنوان والأهداف في كل الجولات القادمة',
      decs: [['تسليم الخطة الأسبوعية قبل الثلاثاء 12:30', 'جميع المعلمين', 7], ['جولات صفية للتحقق من العنوان والأهداف', 'مدير الأقسام', 14]] },
    { type: 'مجتمع التعلم المهني', title: 'توظيف استراتيجيات التعلّم النشط والتقويم التكويني', att: ['tch', 'sup'],
      agenda: 'تبادل الخبرات في استراتيجيات التعلّم النشط\nأمثلة تقويم تكويني سريع داخل الحصة\nدرس تطبيقي وزيارات تبادلية',
      cause: 'غلبة الإلقاء على الحصة\nضعف التحقق من فهم الطلاب أثناء الدرس\nقلة تبادل الخبرات بين المعلمين',
      mech: 'درس تطبيقي من معلم متميز\nزيارات تبادلية بين معلمي القسم\nمشاركة نماذج أوراق العمل والأنشطة',
      sol: 'استراتيجية تعلّم نشط واحدة على الأقل في كل حصة\nتقويم تكويني قصير بعد كل جزء من الدرس\nزيارة تبادلية واحدة لكل معلم خلال الشهر',
      res: 'تحسن بنود الاستراتيجيات والتقويم في الزيارات الصفية\nبنك أنشطة مشترك لكل قسم',
      decs: [['تنفيذ درس تطبيقي في التعلّم النشط', 'المشرف التعليمي', 14], ['زيارة تبادلية لكل معلم', 'جميع المعلمين', 30]] },
    { type: 'اجتماع الخدمات المساندة', title: 'النظافة والصيانة والنقل والسلامة', att: ['adm', 'log'],
      agenda: 'البلاغات المفتوحة في التطبيق وزمن إغلاقها\nنتائج جولات النظافة اليومية والأسبوعية\nالحافلات والنقل: الأعطال والسلامة والمرافقون\nنتائج جولة السلامة الشهرية والطفايات ومخارج الطوارئ',
      cause: 'تأخر إغلاق بعض البلاغات\nانخفاض نظافة بعض المرافق في أوقات معينة\nأعطال في الحافلات أو نقص المرافقين\nبنود سلامة تحتاج معالجة (طفايات، إنارة طوارئ)',
      mech: 'بلاغات الخدمات المساندة بالصور في التطبيق\nجولات النظافة وتقاريرها\nجولة السلامة الشهرية التي تحوّل كل خلل إلى بلاغ',
      sol: 'إغلاق البلاغ العاجل خلال 24 ساعة والعادي خلال 3 أيام\nجدول نظافة واضح لكل عامل ومتابعة حمادة اليومية\nفحص أسبوعي للحافلات وكشف بأسماء الطلاب مع المرافق\nمعالجة بنود السلامة قبل الجولة القادمة',
      res: 'متوسط نظافة 90% فأكثر\nإغلاق 95% من البلاغات في موعدها\nجولة سلامة بنسبة 100%',
      decs: [['معالجة البلاغات المفتوحة المتأخرة', 'إبراهيم أيوب', 3], ['فحص الحافلات وتوثيقه', 'إبراهيم أيوب', 7], ['تنفيذ جولة السلامة الشهرية', 'إبراهيم أيوب', 30]] },
    { type: 'اجتماع الإدارة الأسبوعي', title: 'انضباط المعلمين: الحضور ودخول الحصص والمناوبة', att: ['adm'],
      agenda: 'تقرير غياب وتأخر المعلمين الشهري\nرصد دخول المعلمين الحصص\nالمناوبة والإشراف والطابور\nحصص الانتظار وعدالة توزيعها',
      cause: 'التأخر عن بداية الحصة\nالغياب عن المناوبة أو الإشراف\nكثرة حصص الانتظار على معلمين بعينهم',
      mech: 'رصد دخول الحصص في التطبيق\nسجل المناوبة والإشراف\nتقرير المعلمين الشهري للموارد البشرية',
      sol: 'تنبيه المعلم عند أول تأخر ومساءلة عند التكرار\nتوزيع حصص الانتظار آلياً حسب النصاب\nمتابعة المناوبين يومياً',
      res: 'انخفاض التأخر عن الحصص 50%\nالتزام كامل بالمناوبة والإشراف',
      decs: [['متابعة يومية لدخول الحصص', 'الوكيل', 7], ['رفع التقرير الشهري للموارد البشرية', 'الوكيل', 30]] },
    { type: 'لجنة التوجيه والإرشاد', title: 'التأخر الصباحي وخروج الطلاب من الفصل', att: ['adm', 'cns'],
      agenda: 'إحصائية التأخر الصباحي الأسبوعية\nخروج الطلاب من الفصل ومدته\nالطلاب الأكثر تكراراً',
      cause: 'تأخر النقل أو الاستيقاظ\nكثرة الخروج لدورات المياه والمقصف أثناء الحصص',
      mech: 'سجل المتأخرين الصباحي في التطبيق\nسجل الخروج من الفصل ومدته في ملف الطالب',
      sol: 'إشعار ولي الأمر عند التأخر الثالث\nتحديد الخروج بطالب واحد في الحصة\nتحفيز الفصول الأكثر انضباطاً',
      res: 'خفض التأخر الصباحي 40%\nخفض متوسط مدة الخروج من الفصل',
      decs: [['إشعار أولياء أمور المتأخرين المتكررين', 'الموجه الطلابي', 7]] },
    { type: 'اجتماع المعلمين', title: 'التعليم عن بُعد للمرحلة الابتدائية عبر كلاسيرا', att: ['adm', 'tch'],
      agenda: 'الجدول الطارئ وأوقات الحصص\nحضور الطلاب في الفصول الافتراضية\nالواجبات والتقويم عن بُعد',
      cause: 'ضعف حضور بعض الطلاب في الفصول الافتراضية\nمشكلات تقنية في الدخول',
      mech: 'تقارير كلاسيرا اليومية والفصول الافتراضية\nالتواصل مع أولياء الأمور',
      sol: 'بدء الحصة في وقتها وتسجيل الحضور\nواجب قصير لكل حصة\nالتواصل مع ولي أمر الطالب الغائب',
      res: 'حضور 90% في الفصول الافتراضية',
      decs: [['متابعة تقرير كلاسيرا اليومي', 'الوكيل', 7]] },
    { type: 'لجنة التميز', title: 'تفعيل الشراكة مع الأسرة (برنامج وصل)', att: ['adm', 'cns'],
      agenda: 'تشكيل مجلس أولياء الأمور «وصل»\nقنوات التواصل مع الأسرة\nاستبانة رضا أولياء الأمور',
      cause: 'ضعف مشاركة بعض الأسر في متابعة أبنائهم',
      mech: 'رسائل واتساب من التطبيق\nصفحة ولي الأمر ونقاط التحفيز',
      sol: 'لقاء شهري لمجلس وصل\nاستبانة رضا في نهاية كل فصل',
      res: 'نسبة رضا أولياء الأمور 85% فأكثر',
      decs: [['الإعداد لأول لقاء لمجلس وصل', 'الوكيل', 14]] },
    { type: 'اجتماع الإدارة الأسبوعي', title: 'تجربة الإخلاء الوهمي والاستعداد للاختبارات', att: ['adm', 'log'],
      agenda: 'خطة الإخلاء ونقاط التجمع والمسؤوليات\nموعد التجربة وتقييمها\nجداول الاختبارات واللجان والملاحظين',
      cause: 'الحاجة لتوثيق تجربة إخلاء كل فصل دراسي\nتنظيم اللجان والملاحظين',
      mech: 'جولة السلامة الشهرية\nتوزيع الملاحظين حسب الجدول',
      sol: 'تنفيذ تجربة إخلاء وتوثيقها بالصور والزمن\nجدول ملاحظة عادل',
      res: 'إخلاء المبنى في أقل من 3 دقائق\nاختبارات منظمة بلا ملاحظات',
      decs: [['تنفيذ تجربة الإخلاء وتوثيقها', 'إبراهيم أيوب', 14], ['إعداد جدول الملاحظين', 'مدير الأقسام', 14]] }
  ];
  function viewMtg() {
    h(BK + '<h1>📝 محاضر الاجتماعات واللجان</h1><div id="mtb"><div class="loading">جارٍ التحميل…</div></div>');
    var draw = function (j) {
      var b = document.getElementById('mtb'); if (!b) return;
      var late = j.decs.filter(function (d) { return d.late; }).length, open = j.decs.filter(function (d) { return d.st !== 'منفّذ'; }).length;
      var html = '<div class="ptabs">' + [['new', '➕ محضر جديد'], ['min', 'المحاضر (' + j.mins.length + ')'], ['dec', 'متابعة القرارات (' + open + (late ? ' · متأخر ' + late : '') + ')']].map(function (t) { return '<button class="btn small ' + (MTG.tab === t[0] ? '' : 'ghost') + '" data-mt="' + t[0] + '">' + t[1] + '</button>'; }).join('') + '</div>';
      var names = j.people.map(function (p) { return p.n; });
      if (MTG.tab === 'new') {
        var ta = function (id, ph, h) { return '<label class="q">' + ph + '</label><textarea id="' + id + '" style="width:100%;min-height:' + (h || 70) + 'px;box-sizing:border-box" placeholder="كل نقطة في سطر"></textarea>'; };
        html += '<datalist id="mtnames">' + names.concat(['جميع المعلمين']).map(function (n) { return '<option value="' + esc(n) + '">'; }).join('') + '</datalist><datalist id="mttitles">' + MTG_TPL.map(function (t) { return '<option value="' + esc(t.title) + '">'; }).join('') + '</datalist>' +
          '<div class="card"><label class="q">📋 قالب جاهز (اختياري)</label><select id="mttp" style="width:100%"><option value="">— بدون قالب —</option>' + MTG_TPL.map(function (t, i) { return '<option value="' + i + '">' + esc(t.type + ': ' + t.title) + '</option>'; }).join('') + '</select>' +
          '<div class="muted" style="font-size:12.5px">القالب يعبّئ العنوان وجدول الأعمال والأسباب والآليات والحلول والنتائج والقرارات والحضور، وكلها قابلة للتعديل.</div></div>' +
          '<div class="card"><div class="toolbar" style="gap:6px;flex-wrap:wrap"><label>النوع <select id="mty">' + j.types.map(function (t) { return '<option>' + esc(t) + '</option>'; }).join('') + '</select></label><label>التاريخ <input type="date" id="mtd" value="' + todayISO() + '"></label><label>الوقت <input type="time" id="mtt"></label>' +
          '<label>المكان <select id="mtp">' + j.places.map(function (p) { return '<option>' + esc(p) + '</option>'; }).join('') + '</select></label></div>' +
          '<label class="q">✏️ عنوان الاجتماع (اكتبه يدوياً أو اختر عنواناً جاهزاً)</label><input id="mtti" placeholder="اكتب عنوان الاجتماع هنا" autocomplete="off" style="width:100%;margin:4px 0;box-sizing:border-box"><select id="mtts" style="width:100%;margin-bottom:8px"><option value="">— أو اختر عنواناً جاهزاً —</option>' + MTG_TPL.map(function (t) { return '<option>' + esc(t.title) + '</option>'; }).join('') + '</select>' +
          '<label>رئيس / المسؤول عن الاجتماع <select id="mth">' + names.map(function (n) { return '<option' + (n === j.me ? ' selected' : '') + '>' + esc(n) + '</option>'; }).join('') + '</select></label>' +
          '<label class="q">👥 الحضور (اختر المعنيين)</label><div class="toolbar" style="gap:5px;flex-wrap:wrap"><button class="btn small ghost" data-pk="adm">الإدارة</button><button class="btn small ghost" data-pk="tch">كل المعلمين</button><button class="btn small ghost" data-pk="all">الكل</button><button class="btn small ghost" data-pk="none">إلغاء التحديد</button></div>' +
          '<div id="mtpl" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:2px 10px;margin:6px 0;max-height:260px;overflow:auto;border:1px solid #e3e8ec;border-radius:10px;padding:6px">' + j.people.map(function (p, i) { return '<label style="font-size:14px"><input type="checkbox" class="mpc" value="' + i + '"> ' + esc(p.n) + ' <small class="muted">' + esc(p.r) + '</small></label>'; }).join('') + '</div>' +
          '<input id="mtx" placeholder="الغائبون (اختياري)" style="width:100%;margin:6px 0;box-sizing:border-box">' +
          ta('mtg', '🗂️ جدول الأعمال') + ta('mtc', '❓ الأسباب') + ta('mtm', '⚙️ الآليات') + ta('mts', '💡 الحلول') + ta('mtn', '💬 المناقشات (اختياري)', 50) + ta('mtr', '📈 النتائج المتوقعة / مؤشرات القياس') +
          '<h3 style="margin:10px 0 4px">✅ القرارات (تتحول لمهام متابعة)</h3><div id="mtdl"></div><button class="btn small ghost" id="mtadd">➕ قرار</button>' +
          '<div class="muted" style="font-size:12.5px;margin-top:8px">عند الحفظ تظهر لوحة التوقيع الحي للمسؤول عن الاجتماع، ثم يُنشأ المحضر PDF بتوقيعه.</div>' +
          '<div><button class="btn" id="mtsv" style="margin-top:8px">✍️ توقيع المسؤول وحفظ المحضر</button></div></div>';
      } else if (MTG.tab === 'min') {
        html += j.mins.length ? j.mins.map(function (m) { return '<div class="card" style="padding:9px 12px"><b>' + esc(m.type) + '</b>' + (m.title ? ' – ' + esc(m.title) : '') + ' · ' + esc(m.d) + ' <small class="muted">' + esc(m.no) + ' · ' + esc(m.place) + '</small><div style="font-size:13px" class="muted">الحضور: ' + esc(m.att) + '</div><div class="vbtns" style="margin-top:5px"><a class="btn small ghost" target="_blank" rel="noopener" href="' + safeUrl(m.pdf) + '">📄 المحضر PDF</a></div></div>'; }).join('') : '<div class="infoline">لا توجد محاضر بعد.</div>';
      } else {
        html += j.decs.length ? j.decs.map(function (d) {
          return '<div class="card" style="padding:9px 12px;border-inline-start:5px solid ' + (d.st === 'منفّذ' ? 'var(--green)' : d.late ? '#c0392b' : '#d4a017') + '"><div style="font-size:14.5px">' + esc(d.txt) + '</div><small class="muted">' + esc(d.type) + ' ' + esc(d.d) + ' · المسؤول: <b>' + esc(d.who || '—') + '</b> · الموعد: ' + esc(d.due || '—') + (d.late ? ' · <b style="color:#c0392b">متأخر</b>' : '') + '</small>' +
            (d.note ? '<div style="font-size:13px">📝 ' + esc(d.note) + '</div>' : '') + '<div class="vbtns" style="gap:5px;margin-top:5px">' + j.st.map(function (s) { return '<button class="btn small ' + (d.st === s ? '' : 'ghost') + '" data-dd="' + esc(d.id) + '" data-st="' + esc(s) + '">' + esc(s) + '</button>'; }).join('') + '</div></div>';
        }).join('') : '<div class="infoline">لا توجد قرارات بعد.</div>';
      }
      b.innerHTML = html;
      b.querySelectorAll('[data-mt]').forEach(function (x) { x.onclick = function () { MTG.tab = x.dataset.mt; draw(j); }; });
      b.querySelectorAll('[data-dd]').forEach(function (x) { x.onclick = function () { var note = prompt('ملاحظة المتابعة (اختياري):', ''); if (note === null) return; api('mtgDec', { id: x.dataset.dd, st: x.dataset.st, note: note }, 60000).then(function (r) { toast('✓ حُدّث القرار'); draw(r); }).catch(apiErr('mtb')); }; });
      if (MTG.tab !== 'new') return;
      var box = document.getElementById('mtdl'), row = function (v) { v = v || []; var d = document.createElement('div'); d.className = 'mtr'; d.style.cssText = 'display:flex;gap:5px;flex-wrap:wrap;margin-bottom:5px';
        d.innerHTML = '<input class="mdt" placeholder="نص القرار" style="flex:3;min-width:180px"><input class="mdw" list="mtnames" placeholder="المسؤول" style="flex:1;min-width:120px"><input class="mdd" type="date" style="flex:1;min-width:130px">';
        d.querySelector('.mdt').value = v[0] || ''; d.querySelector('.mdw').value = v[1] || ''; d.querySelector('.mdd').value = v[2] || ''; box.appendChild(d); };
      row(); row(); document.getElementById('mtadd').onclick = function () { row(); };
      var cbs = b.querySelectorAll('.mpc'), pick = function (k, on) {
        cbs.forEach(function (c) { var p = j.people[+c.value], m = k === 'all' || (k === 'adm' && MTG_ADM.indexOf(p.r) >= 0) || (k === 'tch' && /^معلم/.test(p.r)) || (k === 'log' && /الخدمات المساندة/.test(p.r)) || (k === 'cns' && /الموجه/.test(p.r)) || (k === 'sup' && p.r === 'المشرف التعليمي'); if (k === 'none') c.checked = false; else if (m) c.checked = on !== false; });
      };
      b.querySelectorAll('[data-pk]').forEach(function (x) { x.onclick = function () { pick(x.dataset.pk); }; });
      var set = function (id, v) { var e = document.getElementById(id); if (e) e.value = v || ''; };
      document.getElementById('mtts').onchange = function () { if (this.value) { set('mtti', this.value); document.getElementById('mtti').focus(); } };
      document.getElementById('mttp').onchange = function () {
        var t = MTG_TPL[+this.value]; if (!t) return;
        set('mty', t.type); set('mtti', t.title); set('mtg', t.agenda); set('mtc', t.cause); set('mtm', t.mech); set('mts', t.sol); set('mtr', t.res);
        pick('none'); (t.att || []).forEach(function (k) { pick(k); });
        box.innerHTML = ''; (t.decs || []).forEach(function (dc) { var dd = rNow(); dd.setDate(dd.getDate() + (dc[2] || 7)); row([dc[0], dc[1], myIso(dd)]); }); row();
        toast('✓ عُبّئ القالب، عدّله كما تريد');
      };
      document.getElementById('mtsv').onclick = function () {
        var v = function (id) { return document.getElementById(id).value; };
        var att = Array.prototype.filter.call(cbs, function (c) { return c.checked; }).map(function (c) { return j.people[+c.value].n; });
        if (!att.length) return toast('اختر الحضور');
        var decs = Array.prototype.map.call(box.querySelectorAll('.mtr'), function (r) { return { txt: r.querySelector('.mdt').value, who: r.querySelector('.mdw').value, due: r.querySelector('.mdd').value }; }).filter(function (x) { return x.txt.trim(); });
        if (!v('mtg').trim() && !decs.length) return toast('اكتب جدول الأعمال أو القرارات');
        sigPad('توقيع المسؤول عن الاجتماع – ' + v('mth'), function (img) {
          return api('mtgSave', { type: v('mty'), title: v('mtti'), d: v('mtd'), at: v('mtt'), place: v('mtp'), head: v('mth'), att: att, absn: v('mtx'), agenda: v('mtg'), cause: v('mtc'), mech: v('mtm'), sol: v('mts'), disc: v('mtn'), res: v('mtr'), decs: decs, img: img }, 120000)
            .then(function (r) { toast('✓ حُفظ المحضر وأُنشئ PDF بالتوقيع'); MTG.tab = 'min'; draw(r); });
        });
      };
    };
    api('mtgList', {}, 60000).then(draw).catch(apiErr('mtb'));
  }
  // ---------- نماذج الخدمات المساندة (صرف مواد، تأمين باص، استلام مواد) بتوقيع حي ----------
  var RQ = { tab: 'list', type: 'mat' };
  function viewRq() {
    h(BK + '<h1>📑 نماذج الخدمات المساندة</h1><div id="rqb"><div class="loading">جارٍ التحميل…</div></div>');
    var SEC = ['الابتدائي', 'المتوسط', 'الثانوي', 'الإدارة', 'الخدمات'];
    var draw = function (j) {
      var b = document.getElementById('rqb'); if (!b) return;
      var stC = function (s) { return s === 'جديد' ? '#d4a017' : s === 'مرفوض' ? '#c0392b' : 'var(--green)'; };
      var html = '<div class="ptabs">' + [['new', '➕ نموذج جديد'], ['list', 'النماذج (' + j.list.length + ')']].map(function (t) { return '<button class="btn small ' + (RQ.tab === t[0] ? '' : 'ghost') + '" data-rt="' + t[0] + '">' + t[1] + '</button>'; }).join('') + '</div>';
      if (RQ.tab === 'new') {
        var it = RQ.type !== 'bus';
        html += '<div class="card"><div class="ptabs">' + Object.keys(j.types).map(function (k) { return '<button class="btn small ' + (RQ.type === k ? '' : 'ghost') + '" data-ry="' + k + '">' + esc(j.types[k]) + '</button>'; }).join('') + '</div>' +
          '<label>القسم <select id="rqs">' + SEC.map(function (s) { return '<option>' + s + '</option>'; }).join('') + '</select></label>' +
          (RQ.type === 'rcv' ? ' <label>النوع <select id="rqk"><option>مواد مستهلكة</option><option>عهدة دائمة</option></select></label><div class="toolbar" style="gap:6px;flex-wrap:wrap;margin-top:6px"><input id="rqrn" placeholder="اسم المستلم" value="' + esc((state.user || {}).name || '') + '"><input id="rqrj" placeholder="الوظيفة"></div>' : '') +
          (RQ.type === 'bus' ? '<div class="toolbar" style="gap:6px;flex-wrap:wrap;margin-top:8px"><label>التاريخ <input type="date" id="bd"></label><label>الساعة <input type="time" id="bt"></label><input id="bj" placeholder="الوظيفة"><input id="bp" placeholder="رقم الجوال" inputmode="tel"><input id="bn" placeholder="عدد الطلاب" inputmode="numeric" style="width:110px"><input id="bl" placeholder="المكان"></div><textarea id="bg" placeholder="الغرض من تأمين الباص" style="width:100%;min-height:60px;margin-top:6px;box-sizing:border-box"></textarea>' : '') +
          (it ? '<h3 style="margin:10px 0 4px">' + (RQ.type === 'mat' ? 'المواد المطلوب صرفها' : 'المواد المستلمة') + '</h3><div id="rqi"></div><button class="btn small ghost" id="rqadd">➕ سطر</button>' : '') +
          '<div class="muted" style="font-size:13px;margin-top:8px">عند الضغط على «توقيع وإرسال» تظهر لوحة التوقيع الحي، ثم يُنشأ النموذج PDF ويصل لمسؤول الخدمات المساندة بالبريد وفي التطبيق.</div>' +
          '<button class="btn" id="rqsv" style="margin-top:8px">✍️ توقيع وإرسال</button></div>';
      } else {
        html += j.list.length ? j.list.map(function (x) {
          var sig = Object.keys(x.sig).map(function (k) { var s = x.sig[k]; return '<span class="chip ' + (s.done ? 'ok' : '') + '" style="margin:2px">' + (s.done ? '✓ ' : '') + esc(s.label) + '</span>' + (s.can && !s.done ? '<button class="btn small ghost" data-rs="' + esc(x.no) + '" data-rr="' + k + '">✍️ توقيع ' + esc(s.label) + '</button>' : ''); }).join(' ');
          var d = x.data || {}, sum = x.type === 'bus' ? esc((d.date || '') + ' ' + (d.time || '') + ' – ' + (d.purpose || '') + (d.place ? ' – ' + d.place : '')) : esc((d.items || []).map(function (r) { return r.a + (r.q ? ' × ' + r.q + (r.u ? ' ' + r.u : '') : ''); }).join('، '));
          return '<div class="card" style="padding:9px 12px;border-inline-start:5px solid ' + stC(x.st) + '"><div style="display:flex;justify-content:space-between;gap:6px;flex-wrap:wrap"><b>' + esc(x.title) + ' · ' + esc(x.no) + '</b><span class="chip">' + esc(x.st) + '</span></div>' +
            '<div style="font-size:14px">' + sum + '</div><small class="muted">' + esc(x.d + ' ' + x.at) + ' · ' + esc(x.sec) + ' · ' + esc(x.by) + '</small>' + (x.op ? '<div style="font-size:13px">📝 ' + esc(x.op) + '</div>' : '') +
            '<div style="margin-top:5px">' + sig + '</div><div class="vbtns" style="gap:5px;margin-top:6px"><a class="btn small ghost" target="_blank" rel="noopener" href="' + safeUrl(x.pdf) + '">📄 النموذج PDF</a>' +
            (j.srv && x.st !== 'منفّذ' ? '<button class="btn small" data-rd="' + esc(x.no) + '" data-v="ok">✅ لا مانع / جاري التنفيذ</button><button class="btn small ghost" data-rd="' + esc(x.no) + '" data-v="reject">✖ رفض</button>' + (x.st !== 'جديد' ? '<button class="btn small ghost" data-rd="' + esc(x.no) + '" data-v="done">✔ تم التنفيذ</button>' : '') : '') +
            (j.srv && x.type === 'bus' && x.st !== 'مرفوض' ? '<button class="btn small ghost" data-rb="' + esc(x.no) + '">🚌 أمر خروج السيارة</button>' : '') + '</div></div>';
        }).join('') : '<div class="infoline">لا توجد نماذج بعد.</div>';
      }
      b.innerHTML = html;
      b.querySelectorAll('[data-rt]').forEach(function (x) { x.onclick = function () { RQ.tab = x.dataset.rt; draw(j); }; });
      b.querySelectorAll('[data-ry]').forEach(function (x) { x.onclick = function () { RQ.type = x.dataset.ry; draw(j); }; });
      var act = function (o, ok) { return api('rqAct', o, 120000).then(function (r) { toast(ok || '✓ تم'); draw(r); }); };
      b.querySelectorAll('[data-rs]').forEach(function (x) {
        x.onclick = function () { var role = x.dataset.rr, lbl = x.textContent.replace('✍️ توقيع ', ''), nm = role === 'drv' ? prompt('اسم السائق:', '') : (state.user || {}).name || ''; if (nm === null) return;
          sigPad('توقيع ' + lbl + ' – ' + x.dataset.rs, function (img) { return act({ no: x.dataset.rs, role: role, name: nm, img: img }, '✓ حُفظ التوقيع وحُدّث النموذج'); }); };
      });
      b.querySelectorAll('[data-rd]').forEach(function (x) {
        x.onclick = function () { var v = x.dataset.v, op = prompt(v === 'reject' ? 'سبب الرفض:' : 'ملاحظة (اختياري):', ''); if (op === null) return; if (v === 'reject' && !op.trim()) return toast('اكتب سبب الرفض');
          var sv = function (img) { return act({ no: x.dataset.rd, dec: v, op: op, role: img ? 'srv' : '', img: img || '' }, '✓ حُفظ القرار وأُبلغ مقدم الطلب'); };
          if (v !== 'done' && confirm('توقيع مدير الخدمات الآن على النموذج؟')) sigPad('توقيع مدير الخدمات – ' + x.dataset.rd, sv); else sv('').catch(apiErr('rqb')); };
      });
      b.querySelectorAll('[data-rb]').forEach(function (x) {
        x.onclick = function () { var drv = prompt('اسم السائق:', ''); if (drv === null) return; var no = prompt('رقم الباص:', '') || '', out = prompt('توقيت الخروج:', '') || '', back = prompt('توقيت عودة السيارة (اتركه فارغاً إن لم تعد بعد):', '') || '';
          api('rqAct', { no: x.dataset.rb, dec: 'ok', op: '', bus: { drv: drv, busNo: no, out: out, back: back } }, 120000).then(function (r) { toast('✓ حُفظ أمر الخروج'); draw(r); }).catch(apiErr('rqb')); };
      });
      if (RQ.tab === 'new') {
        var box = document.getElementById('rqi'), row = function () { if (!box) return; var d = document.createElement('div'); d.className = 'rqr'; d.style.cssText = 'display:flex;gap:5px;flex-wrap:wrap;margin-bottom:5px';
          d.innerHTML = RQ.type === 'mat' ? '<input class="ra" placeholder="الصنف" style="flex:3;min-width:150px"><input class="rq" placeholder="الكمية" inputmode="numeric" style="width:80px"><select class="ru"><option>حبة</option><option>كرتون</option><option>علبة</option><option>رزمة</option></select><input class="rn" placeholder="ملاحظات" style="flex:2;min-width:110px">'
            : '<input class="ra" placeholder="البيان" style="flex:3;min-width:150px"><input class="rq" placeholder="الكمية رقماً" inputmode="numeric" style="width:100px"><input class="rw" placeholder="الكمية كتابةً" style="width:130px"><input class="rn" placeholder="ملاحظات" style="flex:2;min-width:110px">';
          box.appendChild(d); };
        row(); row(); row(); var ad = document.getElementById('rqadd'); if (ad) ad.onclick = row;
        document.getElementById('rqsv').onclick = function () {
          var v = function (id) { var e = document.getElementById(id); return e ? e.value : ''; }, data = {};
          if (RQ.type === 'bus') { var dt = v('bd'); data = { day: dt ? new Date(dt + 'T12:00').toLocaleDateString('ar-SA', { weekday: 'long' }) : '', date: dt, time: v('bt'), purpose: v('bg'), job: v('bj'), phone: v('bp'), n: v('bn'), place: v('bl') }; if (!dt || !data.time || !data.purpose.trim()) return toast('اكتب التاريخ والساعة والغرض'); }
          else { data.items = Array.prototype.map.call(box.querySelectorAll('.rqr'), function (r) { var g = function (c) { var e = r.querySelector(c); return e ? e.value : ''; }; return { a: g('.ra'), q: g('.rq'), u: g('.ru'), w: g('.rw'), n: g('.rn') }; }).filter(function (x) { return x.a.trim(); });
            if (!data.items.length) return toast('أضف سطراً واحداً على الأقل'); if (RQ.type === 'rcv') { data.kind = v('rqk'); data.rname = v('rqrn'); data.rjob = v('rqrj'); } }
          sigPad('توقيع ' + (RQ.type === 'rcv' ? 'المستلم' : 'مقدم الطلب') + ' – ' + j.types[RQ.type], function (img) {
            return api('rqAdd', { type: RQ.type, sec: v('rqs'), data: data, img: img }, 120000).then(function (r) { toast('✓ أُرسل النموذج لمسؤول الخدمات المساندة'); RQ.tab = 'list'; draw(r); });
          });
        };
      }
    };
    api('rqList', {}, 60000).then(draw).catch(apiErr('rqb'));
  }
  // ---------- تقارير زياراتي (المعلم): الاطلاع والتوقيع الحي ----------
  function viewMyVis() {
    h('<button class="back" data-go="#/home">→ الرئيسية</button><h1>📄 تقارير زياراتي الصفية</h1><div class="card muted" style="font-size:13px">افتح تقرير الزيارة واطّلع عليه، ثم وقّع بإصبعك أو بالقلم. يُضاف توقيعك إلى التقرير PDF مباشرة.</div><div id="mvb"><div class="loading">جارٍ التحميل…</div></div>');
    api('visMine', {}, 60000).then(function (j) {
      var b = document.getElementById('mvb'); if (!b) return;
      b.innerHTML = j.list.length ? j.list.map(function (x) {
        return '<div class="card" style="border-inline-start:5px solid ' + (x.signed ? 'var(--green)' : '#d4a017') + '"><div style="display:flex;justify-content:space-between;gap:6px;flex-wrap:wrap"><b>' + esc(x.day + ' ' + x.date) + ' · الحصة ' + esc(x.p) + ' · ' + esc(x.c) + '</b><span class="chip ' + (x.signed ? 'ok' : 'warn') + '">' + (x.signed ? '✓ وقّعت' : 'بانتظار توقيعك') + '</span></div>' +
          '<div style="font-size:14px">' + esc(x.s) + (x.topic ? ' – ' + esc(x.topic) : '') + ' · النسبة ' + esc(x.pct) + '% – ' + esc(x.grade) + '</div><div class="muted" style="font-size:13px">الزائر: ' + esc(x.by) + (x.bySigned ? ' (وقّع)' : '') + '</div>' +
          '<div class="vbtns" style="gap:6px;margin-top:6px"><a class="btn small ghost" target="_blank" rel="noopener" href="' + safeUrl(x.pdf) + '">📄 فتح التقرير</a><button class="btn small" data-mvs="' + esc(x.id) + '">' + (x.signed ? '✍️ إعادة التوقيع' : '✍️ توقيع المعلم') + '</button></div></div>';
      }).join('') : '<div class="infoline">لا توجد تقارير زيارات معتمدة لك بعد.</div>';
      b.querySelectorAll('[data-mvs]').forEach(function (btn) {
        btn.onclick = function () {
          var id = btn.dataset.mvs;
          sigPad('توقيع المعلم – ' + ((state.user || {}).name || ''), function (img) {
            return api('sigSave', { doc: 'vis', id: id, role: 't', name: (state.user || {}).name || '', img: img }, 90000).then(function () { toast('✓ حُفظ توقيعك وأُضيف إلى التقرير'); viewMyVis(); });
          });
        };
      });
    }).catch(function (e) { if (e.auth) return logout(true); var b = document.getElementById('mvb'); if (b) b.innerHTML = '<div class="err">' + esc(e.net ? 'تعذر الاتصال' : e.message) + '</div>'; });
  }
  // ---------- فعالية/رحلة: حصص لا يُرصد فيها الغياب بعذر (لا تُحسب «لم تُرصد») ----------
  var EVT_TYPES = ['رحلة مدرسية', 'احتفال اليوم الوطني', 'يوم التأسيس', 'فعالية / نشاط مدرسي', 'اختبار', 'برنامج أو زيارة خارجية', 'أخرى'];
  function viewEvt() {
    var d = get('evt_d_d', '') === todayISO() ? get('evt_d', todayISO()) : todayISO();
    h('<button class="back" data-go="#/home">→ الرئيسية</button><h1>📌 فعالية / رحلة – حصص بلا رصد غياب</h1><div class="card"><label>اليوم <input type="date" id="evd" value="' + esc(d) + '"></label>' +
      '<div class="muted" style="font-size:13px;margin-top:6px">إذا كان الفصل في رحلة أو احتفال أو فعالية فلم يُرصد الغياب، سجّل ذلك هنا: تُحسب هذه الحصص مرصودة، ويظهر سببها في حصر عدم رصد الغياب وفي التقرير اليومي.</div></div><div id="evb"><div class="loading">جارٍ التحميل…</div></div>');
    document.getElementById('evd').onchange = function () { set('evt_d', this.value || todayISO()); set('evt_d_d', todayISO()); viewEvt(); };
    var fail = function (e, btn) { if (btn) btn.disabled = false; if (e.auth) return logout(true); toast(e.net ? 'تعذر الاتصال' : e.message, 5000); };
    var draw = function (j) {
      var b = document.getElementById('evb'); if (!b) return;
      if (j.holiday) { b.innerHTML = '<div class="infoline">هذا اليوم إجازة أو عطلة نهاية الأسبوع.</div>'; return; }
      var po = function (id, v) { var s = '<select id="' + id + '">'; for (var i = 1; i <= 7; i++) s += '<option' + (i === v ? ' selected' : '') + '>' + i + '</option>'; return s + '</select>'; };
      var html = '<div class="card"><h3 style="margin:0 0 8px">➕ تسجيل فعالية</h3>' +
        '<label>النوع <select id="evt">' + EVT_TYPES.map(function (t) { return '<option>' + esc(t) + '</option>'; }).join('') + '</select></label>' +
        '<input id="evs" placeholder="الوصف (مثال: رحلة إلى متحف …)" style="width:100%;margin:8px 0;box-sizing:border-box">' +
        '<div class="toolbar" style="gap:10px;flex-wrap:wrap"><label>من الحصة ' + po('ev1', 1) + '</label><label>إلى الحصة ' + po('ev2', 7) + '</label></div>' +
        (j.all ? '' : (j.lessons.length ? '<div class="muted" style="font-size:13px;margin-top:6px">حصصك هذا اليوم: ' + j.lessons.map(function (x) { return 'ح' + x.p + ' ' + esc(x.c); }).join(' · ') + '</div>' : '<div class="infoline">لا توجد لك حصص في هذا اليوم.</div>')) +
        '<div style="margin:8px 0"><b>الفصول:</b> <label><input type="checkbox" id="evall"> الكل</label><div style="display:flex;flex-wrap:wrap;gap:4px 14px;margin-top:4px">' +
        j.classes.map(function (c) { return '<label><input type="checkbox" class="evc" value="' + esc(c) + '"> ' + esc(c) + '</label>'; }).join('') + '</div></div>' +
        '<div class="muted" style="font-size:12.5px">' + (j.all ? 'تسجيل الإدارة يشمل كل المعلمين في هذه الفصول والحصص.' : 'تسجيلك يشمل حصصك أنت فقط في هذه الفصول والحصص.') + '</div>' +
        '<button class="btn" id="evsv" style="margin-top:8px">💾 تسجيل الفعالية</button></div>';
      html += '<h3>فعاليات ' + esc(j.day + ' ' + j.txt) + ' (' + j.list.length + ')</h3>' + (j.list.length ? j.list.map(function (e) {
        return '<div class="card" style="border-inline-start:5px solid #1A9BD7;padding:9px 12px"><b>📌 ' + esc(e.type) + '</b>' + (e.desc ? ' – ' + esc(e.desc) : '') +
          '<div style="font-size:13.5px">الحصص ' + e.p1 + (e.p2 !== e.p1 ? '–' + e.p2 : '') + ' · الفصول: ' + esc(e.cls.join('، ')) + ' · ' + (e.t ? 'حصص أ. ' + esc(e.t) : 'كل المعلمين') + '</div>' +
          '<small class="muted">سجّلها ' + esc(e.by) + ' · ' + esc(e.at) + '</small>' + (e.can ? ' <button class="btn small ghost" data-evx="' + esc(e.id) + '">✖ إلغاء</button>' : '') + '</div>';
      }).join('') : '<div class="infoline">لا توجد فعاليات مسجّلة في هذا اليوم.</div>');
      b.innerHTML = html;
      document.getElementById('evall').onchange = function () { var v = this.checked; Array.prototype.forEach.call(document.querySelectorAll('.evc'), function (x) { x.checked = v; }); };
      document.getElementById('evsv').onclick = function () {
        var btn = this, cls = Array.prototype.filter.call(document.querySelectorAll('.evc'), function (x) { return x.checked; }).map(function (x) { return x.value; });
        if (!cls.length) return toast('اختر فصلاً واحداً على الأقل');
        btn.disabled = true;
        api('evtAdd', { d: j.d, type: document.getElementById('evt').value, desc: document.getElementById('evs').value, p1: document.getElementById('ev1').value, p2: document.getElementById('ev2').value, cls: cls }, 60000)
          .then(function (r) { toast('✓ سُجّلت الفعالية'); draw(r); }).catch(function (e) { fail(e, btn); });
      };
      Array.prototype.forEach.call(document.querySelectorAll('[data-evx]'), function (x) {
        x.onclick = function () {
          if (!confirm('إلغاء هذه الفعالية؟ ستعود حصصها تُحسب «لم تُرصد» إن لم يُرصد غيابها.')) return;
          x.disabled = true;
          api('evtCancel', { id: x.getAttribute('data-evx'), d: j.d }, 60000).then(function (r) { toast('✓ أُلغيت الفعالية'); draw(r); }).catch(function (e) { fail(e, x); });
        };
      });
    };
    api('evtGet', { d: d }, 60000).then(draw).catch(function (e) { if (e.auth) return logout(true); var b = document.getElementById('evb'); if (b) b.innerHTML = '<div class="err">' + esc(e.net ? 'تعذر الاتصال' : e.message) + '</div>'; });
  }
  // ---------- سجل الحالات السلوكية ليوم (المفتوحة والمغلقة) ----------
  function viewBehDay() {
    var d = get('behday', '') || todayISO();
    h('<button class="back" data-go="#/home">→ الرئيسية</button><h1>📚 سجل الحالات السلوكية ليوم</h1><div class="card"><label>التاريخ <input type="date" id="bdd" value="' + esc(d) + '"></label></div><div id="bdb"><div class="loading">جارٍ التحميل…</div></div>');
    document.getElementById('bdd').onchange = function () { set('behday', this.value); viewBehDay(); };
    api('behDay', { d: d }, 60000).then(function (j) {
      var b = document.getElementById('bdb'); if (!b) return;
      var cnt = {}; j.list.forEach(function (x) { cnt[x.type] = (cnt[x.type] || 0) + 1; });
      var col = function (t) { return t === 'مشكلة سلوكية' ? '#c0392b' : t === 'سلوك متميز' ? '#3d6b22' : '#1A9BD7'; };
      b.innerHTML = '<div class="card"><b>' + j.list.length + ' حالة</b> ' + Object.keys(cnt).map(function (t) { return '<span class="chip">' + esc(t) + ' ' + cnt[t] + '</span>'; }).join(' ') + '</div>' +
        (j.list.length ? j.list.map(function (x) {
          return '<div class="card" style="border-inline-start:5px solid ' + col(x.type) + ';padding:9px 12px"><div style="display:flex;justify-content:space-between;gap:6px;flex-wrap:wrap"><b>' + esc(x.key) + '</b><small class="muted">رقم ' + esc(x.no) + ' · ' + esc(x.at) + (x.p ? ' · الحصة ' + esc(x.p) : '') + '</small></div>' +
            '<div style="font-size:14px;margin-top:3px"><b style="color:' + col(x.type) + '">' + esc(x.type) + '</b>' + (x.item && x.item !== x.type ? ' – ' + esc(x.item) : '') + (x.deg ? ' <small class="muted">(الدرجة ' + esc(x.deg) + ')</small>' : '') + ' · أ. ' + esc(x.t) + '</div>' +
            (x.desc ? '<div style="font-size:13.5px">' + esc(x.desc) + '</div>' : '') + (x.did ? '<div class="muted" style="font-size:13px">إجراء المعلم: ' + esc(x.did) + '</div>' : '') +
            '<div style="font-size:13px;margin-top:3px"><span class="chip ' + (/مغلق|تم/.test(x.st) ? 'ok' : 'warn') + '">' + esc(x.st || 'مفتوحة') + '</span></div></div>';
        }).join('') : '<div class="infoline">لا توجد حالات مسجّلة في هذا اليوم.</div>');
    }).catch(function (e) { if (e.auth) return logout(true); var b = document.getElementById('bdb'); if (b) b.innerHTML = '<div class="err">' + esc(e.message) + '</div>'; });
  }
  var HON = { per: 'w', c: '' };
  function viewHonor() {
    var back = '<button class="back" data-go="#/home">→ الرئيسية</button>';
    h(back + '<h1>🏆 لوحة الشرف ونقاط التحفيز</h1><div class="ptabs" id="hper">' + ['w', 'm', 't', 'lw'].map(function (p) { return '<button class="btn small ' + (p === HON.per ? '' : 'ghost') + '" data-hp="' + p + '">' + PTS_PER[p] + '</button>'; }).join('') + '</div><div id="hb"><div class="loading">جارٍ التحميل…</div></div>');
    Array.prototype.forEach.call(document.querySelectorAll('[data-hp]'), function (x) { x.onclick = function () { HON.per = x.dataset.hp; viewHonor(); }; });
    honLoad();
  }
  function honLoad(k) {
    api('ptsBoard', { per: HON.per, c: HON.c, k: k || '' }, 90000).then(function (j) {
      var b = document.getElementById('hb'); if (!b) return;
      var md = ['🥇', '🥈', '🥉'], mx = Math.max.apply(null, j.classes.map(function (c) { return c.avg; }).concat([1]));
      var html = '<details class="card" style="font-size:13px"><summary style="cursor:pointer;font-weight:bold">ℹ️ كيف تُجمع النقاط؟</summary><div style="line-height:1.9;margin-top:6px">' +
        '• <b>تلقائياً:</b> +' + j.auto.DAY + ' لكل يوم حضور دون غياب أو تأخر، و+' + j.auto.WEEK + ' لكل أسبوع كامل منضبط بلا مشكلة سلوكية، و+' + j.auto.GOOD + ' لكل ملاحظة «سلوك متميز».<br>' +
        '• <b>من المعلم أثناء الحصة:</b> 🥇 ذهبية ' + j.star['ذهبية'] + ' · 🥈 فضية ' + j.star['فضية'] + ' · 🥉 برونزية ' + j.star['برونزية'] + '، بحد ' + j.max + ' نجوم لكل حصة.<br>' +
        '• <b>المستويات:</b> ' + j.lv.map(function (l) { return l[2] + ' ' + l[1] + ' (' + l[0] + '+)'; }).join(' ← ') + '<br>• لا خصم من النقاط أبداً · بدأ الاحتساب ' + esc(String(j.start).split('-').reverse().join('/')) + '</div></details>';
      if (j.screen) html += '<div class="vbtns" style="gap:6px;flex-wrap:wrap;margin-bottom:6px"><a class="btn small ghost" target="_blank" rel="noopener" href="' + esc(j.screen) + '">📺 شاشة العرض في المدرسة</a><button class="btn small ghost" id="hcp" type="button">📋 نسخ رابط الشاشة</button></div>';
      html += '<h2 class="sec">🏫 ترتيب الفصول <small class="muted">(متوسط نقاط الطالب – ' + PTS_PER[j.per] + ')</small></h2><div class="card">' + j.classes.map(function (c, i) {
        return '<div style="display:flex;align-items:center;gap:8px;margin:6px 0"><b style="width:30px">' + (md[i] || i + 1) + '</b><div style="flex:1;background:#eef3f6;border-radius:10px;overflow:hidden;position:relative;height:26px;cursor:pointer" data-hc="' + esc(c.c) + '">' +
          '<i style="display:block;height:100%;width:' + Math.max(4, Math.round(c.avg / mx * 100)) + '%;background:linear-gradient(90deg,#8DB56B,#1A9BD7)"></i><b style="position:absolute;inset-inline-start:10px;top:3px">' + esc(c.c) + '</b></div><b style="min-width:60px;text-align:end">' + c.avg + '</b></div>';
      }).join('') + '<div class="muted" style="font-size:12px">اضغط الفصل لعرض ترتيب طلابه.</div></div>';
      html += '<h2 class="sec">⭐ أبطال المدرسة – ' + PTS_PER[j.per] + '</h2>' + (j.top.length ? '<div class="card">' + j.top.map(function (s, i) {
        return '<div style="display:flex;justify-content:space-between;gap:6px;padding:5px 0;border-bottom:1px solid #eee;cursor:pointer" data-hs="' + esc(s.k) + '" data-hsc="' + esc(s.c) + '"><span><b>' + (md[i] || (i + 1) + '.') + '</b> ' + esc(s.name) + ' <small class="muted">' + esc(s.c) + '</small> ' + s.ic + '</span><b>' + s.v + '</b></div>';
      }).join('') + '</div>' : '<div class="infoline">لا نقاط في هذه الفترة بعد.</div>');
      var sk = Object.keys(j.stars).sort(function (a, c) { return parseInt(a, 10) - parseInt(c, 10) || a.localeCompare(c); });
      html += '<h2 class="sec">🌟 نجوم الفصول – ' + PTS_PER[j.per] + '</h2>' + (sk.length ? '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:8px">' + sk.map(function (c) {
        var s = j.stars[c]; return '<div class="card" style="border-top:4px solid #d4a017;margin:0"><b style="color:#3d6b22">نجم فصل ' + esc(c) + '</b><div>' + esc(s.name) + ' ' + s.ic + '</div><div style="font-weight:800;color:#b8860b">' + s.v + ' نقطة</div>' +
          '<button class="btn small ghost" style="margin-top:6px" data-cert="' + esc(c) + '">🖨️ شهادة نجم ' + (j.per === 'm' ? 'الشهر' : j.per === 't' ? 'الفصل' : 'الأسبوع') + '</button></div>';
      }).join('') + '</div>' : '<div class="infoline">لا يوجد بعد.</div>');
      if (HON.c && j.list) {
        html += '<h2 class="sec" id="hcl">👥 طلاب فصل ' + esc(HON.c) + ' – ' + PTS_PER[j.per] + '</h2><div class="card" style="overflow-x:auto"><table style="width:100%;font-size:13px;border-collapse:collapse"><tr style="background:#f3f7ef"><th>#</th><th style="text-align:start">الطالب</th><th>' + PTS_PER[j.per] + '</th><th>المجموع</th><th>المستوى</th><th>🥇</th><th>🥈</th><th>🥉</th></tr>' +
          j.list.map(function (s, i) { return '<tr style="border-bottom:1px solid #eee;cursor:pointer" data-hs="' + esc(s.k) + '" data-hsc="' + esc(s.c) + '"><td style="text-align:center">' + (i + 1) + '</td><td style="padding:4px">' + esc(s.name) + '</td><td style="text-align:center"><b>' + s.v + '</b></td><td style="text-align:center">' + s.t + '</td><td style="text-align:center">' + s.ic + ' ' + esc(s.lv) + '</td><td style="text-align:center">' + s.g + '</td><td style="text-align:center">' + s.s + '</td><td style="text-align:center">' + s.b + '</td></tr>'; }).join('') + '</table></div>';
      }
      if (j.detail) {
        html += '<div class="card" id="hdt" style="border:2px solid #d4a017"><b>نجوم الطالب (آخر ' + j.detail.length + ')</b>' + (j.detail.length ? j.detail.map(function (x) {
          return '<div style="font-size:13px;padding:4px 0;border-bottom:1px solid #eee;display:flex;justify-content:space-between;gap:6px;flex-wrap:wrap"><span>' + PTS_IC[x.star] + ' ' + esc(x.cat) + ' · ' + esc(x.day) + ' ' + esc(String(x.date).split('-').reverse().join('/')) + ' · الحصة ' + esc(x.p) + ' · أ. ' + esc(x.t) + '</span>' +
            (j.admin ? '<button class="btn small ghost" data-hd="' + esc(x.no) + '">🗑</button>' : '') + '</div>';
        }).join('') : '<div class="muted">لا نجوم بعد. نقاطه من الحضور والانضباط.</div>') + '</div>';
      }
      b.innerHTML = html;
      var on = function (sel, fn) { Array.prototype.forEach.call(b.querySelectorAll(sel), function (x) { x.onclick = function () { fn(x); }; }); };
      on('[data-hc]', function (x) { HON.c = x.dataset.hc; honLoad(); setTimeout(function () { var e = document.getElementById('hcl'); if (e) e.scrollIntoView({ behavior: 'smooth' }); }, 1500); });
      on('[data-hs]', function (x) { HON.c = x.dataset.hsc; honLoad(x.dataset.hs); setTimeout(function () { var e = document.getElementById('hdt'); if (e) e.scrollIntoView({ behavior: 'smooth' }); }, 1500); });
      on('[data-cert]', function (x) { honCert(j.stars[x.dataset.cert], j.per, j.P); });
      on('[data-hd]', function (x) { if (!confirm('حذف هذه النجمة نهائياً؟')) return; x.disabled = true; api('ptsDel', { no: x.dataset.hd }, 60000).then(function () { toast('✓ حُذفت'); honLoad(); }).catch(function (e) { x.disabled = false; toast(e.message, 5000); }); });
      var cp = document.getElementById('hcp'); if (cp) cp.onclick = function () { try { navigator.clipboard.writeText(j.screen); toast('✓ نُسخ رابط الشاشة. افتحه على شاشة المدرسة'); } catch (e) { prompt('انسخ الرابط:', j.screen); } };
    }).catch(function (e) { if (e.auth) return logout(true); var b = document.getElementById('hb'); if (b) b.innerHTML = '<div class="err">' + esc(e.message) + '</div>'; });
  }
  function honCert(s, per, P) {
    var w = window.open('', '_blank'); if (!w) return toast('اسمح بالنوافذ المنبثقة لطباعة الشهادة', 6000);
    var base = location.href.split('#')[0].split('?')[0].replace(/[^\/]*$/, ''), f = function (d) { return String(d || '').split('-').reverse().join('/'); };
    var title = per === 'm' ? 'نجم الشهر' : per === 't' ? 'نجم الفصل' : 'نجم الأسبوع';
    var when = per === 'm' ? 'لشهر ' + f(P.m).slice(3) : per === 'lw' ? 'للأسبوع الذي يبدأ ' + f(P.lw) : per === 'w' ? 'للأسبوع الذي يبدأ ' + f(P.w) : 'منذ بداية المنافسة';
    var today = rNow(), td = ('0' + today.getDate()).slice(-2) + '/' + ('0' + (today.getMonth() + 1)).slice(-2) + '/' + today.getFullYear();
    w.document.write('<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>شهادة ' + title + ' – ' + esc(s.name) + '</title><link href="https://fonts.googleapis.com/css2?family=Tajawal:wght@400;700;800&display=swap" rel="stylesheet"><style>' +
      '@page{size:A4 landscape;margin:0}*{box-sizing:border-box}body{margin:0;font-family:Tajawal,Tahoma,Arial,sans-serif;color:#1f2a33}.pg{width:297mm;height:210mm;padding:12mm;position:relative}' +
      '.fr{height:100%;border:6px double #8DB56B;outline:3px solid #1A9BD7;outline-offset:-14px;border-radius:14px;padding:12mm 16mm;text-align:center;display:flex;flex-direction:column}' +
      '.hd{display:flex;align-items:center;justify-content:center;gap:14px}.hd img{width:78px;height:78px;object-fit:contain}.ar{color:#1A9BD7;font-weight:800;font-size:24px}.en{color:#1A9BD7;font-size:13px}.box{background:#8DB56B;color:#fff;font-weight:bold;padding:2px 8px;border-radius:4px}.tg{color:#8DB56B;font-style:italic;font-size:13px}' +
      '.of{margin-top:4px;color:#555;font-size:15px}h1{font-size:46px;color:#b8860b;margin:10px 0 0}.st{font-size:42px;margin:0}.p{font-size:22px;line-height:1.9;margin:6px 0}.nm{font-size:40px;font-weight:800;color:#0b4f72;margin:4px 0}' +
      '.pts{display:inline-block;background:#fdf6dd;border:2px solid #d4a017;border-radius:30px;padding:4px 22px;font-size:22px;font-weight:800;color:#8a6d00}.sg{margin-top:auto;display:flex;justify-content:space-between;font-size:17px}.sg div{width:30%}.sg .l{border-top:1.5px solid #333;margin-top:34px;padding-top:4px}' +
      '</style></head><body><div class="pg"><div class="fr"><div class="hd"><img src="' + base + 'icons/logo.png" alt=""><div><div class="ar">مدارس الأمجاد العالمية – قسم البنين</div><div class="en"><span class="box">AL-AMJAD</span> AL-AMJAD INTERNATIONAL SCHOOLS</div><div class="tg">Learning for the life</div></div></div>' +
      '<div class="of">وكالة شؤون الطلاب</div><h1>شهادة تميّز</h1><div class="st">🌟 ' + title + ' 🌟</div>' +
      '<div class="p">تتشرف إدارة مدارس الأمجاد العالمية بمنح الطالب</div><div class="nm">' + esc(s.name) + '</div>' +
      '<div class="p">من الصف <b>' + esc(s.c) + '</b> لقب <b>' + title + '</b> ' + when + '،<br>تقديراً لانضباطه وتميّزه وحصوله على أعلى نقاط التحفيز في فصله.</div>' +
      '<div><span class="pts">' + s.v + ' نقطة · المستوى ' + s.ic + ' ' + esc(s.lv) + '</span></div><div class="p" style="font-size:18px">مع تمنياتنا له بدوام التفوق والنجاح</div>' +
      '<div class="sg"><div>التاريخ: ' + td + '</div><div>وكيل شؤون الطلاب<div class="l"></div></div><div>مدير المدرسة<div class="l"></div></div></div></div></div></body></html>');
    w.document.close();
    var pr = function () { try { w.focus(); w.print(); } catch (e) {} }, t = setTimeout(pr, 4000);
    try { w.document.fonts.ready.then(function () { clearTimeout(t); setTimeout(pr, 300); }); } catch (e) {}
  }
  function parPts() {
    var p = (PAR.H || {}).pts; if (!p) return '';
    var nx = p.next != null ? Math.min(100, Math.round(p.t / p.next * 100)) : 100, RK = ['', 'الأول', 'الثاني', 'الثالث', 'الرابع', 'الخامس'];
    return '<div class="card" style="border-top:4px solid #d4a017"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap"><b style="font-size:17px">⭐ نقاط التحفيز</b><span style="font-size:26px">' + p.ic + ' <b style="font-size:16px">' + esc(p.lv) + '</b></span></div>' +
      '<div style="display:flex;gap:6px;flex-wrap:wrap;margin:8px 0">' + [[p.t, 'مجموع النقاط'], [p.w, 'هذا الأسبوع'], [p.m, 'هذا الشهر']].map(function (x) { return '<div style="flex:1;min-width:28%;background:#fdf6dd;border-radius:12px;padding:8px;text-align:center"><div style="font-size:24px;font-weight:800;color:#8a6d00">' + x[0] + '</div><div class="muted" style="font-size:12px">' + x[1] + '</div></div>'; }).join('') + '</div>' +
      '<div style="font-size:14px">🥇 ' + p.g + ' ذهبية · 🥈 ' + p.s + ' فضية · 🥉 ' + p.b + ' برونزية · ✅ ' + p.auto + ' نقطة من الحضور والانضباط</div>' +
      (p.next != null ? '<div style="margin-top:8px;font-size:13px">بقي ' + (p.next - p.t) + ' نقطة للوصول إلى المستوى ' + esc(p.nextName) + '<div style="background:#eee;border-radius:8px;height:10px;margin-top:4px;overflow:hidden"><i style="display:block;height:100%;width:' + nx + '%;background:linear-gradient(90deg,#8DB56B,#d4a017)"></i></div></div>' : '<div style="margin-top:6px">💎 وصل إلى أعلى مستوى، أحسنت!</div>') +
      (p.rank && p.rank <= 5 && p.t > 0 ? '<div style="margin-top:8px;font-weight:bold;color:#3d6b22">🎉 ترتيبه ' + RK[p.rank] + ' في فصله</div>' : '') +
      (p.recent && p.recent.length ? '<details style="margin-top:8px"><summary style="cursor:pointer;font-size:13px">آخر النجوم من المعلمين</summary><div style="font-size:13px;line-height:1.9">' + p.recent.map(function (x) { return PTS_IC[x.star] + ' ' + esc(x.cat) + ' · ' + esc(parFmtD(x.date)) + ' · أ. ' + esc(x.t); }).join('<br>') + '</div></details>' : '') + '</div>';
  }
  // ---------- خروج الطلاب من الفصل (دورة المياه / المقصف / الإدارة) ----------
  var PASS = { dest: 'دورة المياه', c: '', q: '', emg: null, j: null, timer: null };
  function pnorm(s) { return String(s || '').replace(/\s+/g, ' ').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').trim(); }
  var PASS_IC = { 'دورة المياه': '🚻', 'المقصف': '🥤', 'الإدارة': '🏢' };
  function passClock(mins) { var t0 = Date.now() - (Number(mins) || 0) * 60000; return '<span class="pclk" data-t0="' + t0 + '">' + (Number(mins) || 0) + ' د</span>'; }
  function passColor(m) { return m >= 10 ? '#c0392b' : m >= 5 ? '#e67e22' : '#5a9b3c'; }
  setInterval(function () {
    Array.prototype.forEach.call(document.querySelectorAll('.pclk'), function (x) {
      var m = Math.floor((Date.now() - Number(x.dataset.t0)) / 60000); x.textContent = m + ' د';
      var card = x.closest('[data-pcard]'); if (card) card.style.borderInlineStartColor = passColor(m);
    });
  }, 15000);
  function passOpenCard(x, canBack, mine) {
    return '<div data-pcard="1" class="card" style="border-inline-start:6px solid ' + passColor(x.mins) + ';padding:8px 10px;margin:6px 0">' +
      '<div style="display:flex;justify-content:space-between;gap:6px;flex-wrap:wrap;align-items:center"><b>' + (PASS_IC[x.dest] || '🚪') + ' ' + esc(x.name) + ' <small class="muted">(' + esc(x.c) + ')</small></b>' +
      '<span style="font-weight:700">⏱ ' + passClock(x.mins) + '</span></div>' +
      '<div class="muted" style="font-size:12.5px">' + esc(x.dest) + ' · خرج ' + esc(x.out) + (x.p ? ' · الحصة ' + esc(x.p) : '') + ' · أ. ' + esc(x.t) + (x.emg ? ' · <b style="color:#c0392b">🚨 طارئ: ' + esc(x.why) + '</b>' : '') + '</div>' +
      (canBack ? '<div class="vbtns" style="gap:6px;margin-top:6px"><button class="btn small green" data-pback="' + esc(x.no) + '">✓ عاد الطالب</button>' +
        (mine && x.mins <= 3 ? '<button class="btn small ghost" data-pundo="' + esc(x.no) + '">✕ إلغاء (ضغطة خاطئة)</button>' : '') + '</div>' : '') + '</div>';
  }
  function loadMyPass() {
    var box = document.getElementById('mypass'); if (!box || !state.token) return;
    apiB('passGet', { lite: 1 }).then(function (j) {
      if (j.holiday || j.role === 'mgr') { box.innerHTML = ''; return; }
      var mine = (j.cur || []).map(function (x) { return x.c; }), o = '';
      if (mine.length) {
        var op = j.open.filter(function (x) { return mine.indexOf(x.c) >= 0; });
        o += '<a class="card" href="#/pass" style="display:block;border-inline-start:5px solid #1A9BD7;text-decoration:none;color:inherit"><b>🚻 خروج طالب من الفصل</b> <small class="muted">الحصة ' + j.cur[0].p + ' · ' + esc(mine.join(' / ')) + '</small>' +
          (op.length ? op.map(function (x) { return '<div style="font-size:13px;margin-top:4px">' + (PASS_IC[x.dest] || '') + ' <b>' + esc(x.name) + '</b> خارج الفصل منذ ' + passClock(x.mins) + '</div>'; }).join('')
            : '<div class="muted" style="font-size:13px">لا يوجد طالب خارج الفصل · اضغط لتسجيل خروج طالب</div>') + '</a>';
      }
      if (j.role === 'board') o += '<a class="card" href="#/pass" style="display:block;border-inline-start:5px solid #e67e22;text-decoration:none;color:inherit"><b>👀 الطلاب خارج الفصول الآن: ' + j.n + '</b><div class="muted" style="font-size:13px">اضغط لعرض اللوحة وسجل خروج الطلاب</div></a>';
      box.innerHTML = o;
    }).catch(function () {});
  }
  // شريط مباشر في الرئيسية (الإدارة والموجه والمناوب): الفصل · الطالب · الوجهة · منذ كم دقيقة
  function passLiveHtml(open, link) {
    if (!open || !open.length) return '';
    var L = open.slice().sort(function (a, c) { return String(a.c).localeCompare(String(c.c), undefined, { numeric: true }) || c.mins - a.mins; });
    return '<a href="#/pass" class="card" style="display:block;text-decoration:none;color:inherit;border:2px solid ' + passColor(Math.max.apply(null, L.map(function (x) { return x.mins; }))) + '"><b>🚻 الطلاب خارج الفصول الآن (' + L.length + ')</b>' +
      L.map(function (x) {
        return '<div data-pcard="1" style="display:flex;justify-content:space-between;gap:6px;align-items:center;margin-top:5px;padding:5px 8px;border-radius:8px;background:#f7f9fa;border-inline-start:5px solid ' + passColor(x.mins) + ';font-size:13.5px">' +
          '<span>' + (x.emg ? '🚨' : (PASS_IC[x.dest] || '🚪')) + ' <b>' + esc(x.c) + '</b> – ' + esc(x.name) + ' – ' + esc(x.dest) + (x.emg ? ' (طارئ)' : '') + '</span><b style="white-space:nowrap">' + passClock(x.mins) + '</b></div>';
      }).join('') + '</a>';
  }
  // ===== طالب غير موجود في الفصل (المعلم يبلّغ، والإدارة فقط ترى) =====
  function canMis() { return !!state.token && /admin|director|supervisor|counselor/.test(((state.user || {}).roles || []).join(',')); }
  function absClass() {
    if (F.preC) return F.preC;
    var it = (F.def.pages[0].items || []).filter(function (x) { return x.choices && /الصف|الفصل/.test(String(x.title)) && F.answers[x.id]; })[0];
    return it ? String(F.answers[it.id]) : '';
  }
  function bindAbsMis(names) {
    Array.prototype.forEach.call($app.querySelectorAll('[data-mis]'), function (b) {
      b.onclick = function () {
        var n = names[+b.dataset.mis], c = absClass();
        if (!confirm('إبلاغ الإدارة أن «' + n + '» غير موجود في الفصل رغم حضوره المدرسة؟')) return;
        b.disabled = true;
        api('misAdd', { c: c, name: n, p: F.preP || '' }).then(function (j) {
          if (j.done) { b.textContent = '✓ أُبلغت الإدارة'; b.classList.add('on'); toast('✓ أُبلغت الإدارة عن ' + n.split(' ')[0]); }
          else { b.disabled = false; toast(j.info, 7000); if (/سبق/.test(j.info || '')) { b.textContent = '✓ أُبلغت الإدارة'; b.classList.add('on'); } }
        }).catch(function (e) { b.disabled = false; toast(e.net ? 'تعذر الاتصال' : e.message, 6000); });
      };
    });
  }
  // ===== الحضور عن بُعد: حاضر غير متفاعل (يُسجَّل غياب حصة مع السبب) =====
  var RMT_R = ['لم يرد على النداء', 'الكاميرا والمايك مغلقان طوال الحصة', 'نائم / غير موجود أمام الجهاز', 'خرج من الحصة قبل نهايتها', 'دخل متأخراً كثيراً', 'لم يشارك ولم يحل المطلوب'];
  function rmtClass() { var m = String(absClass()).match(/(\d+)/); return !!m && +m[1] <= 6; }
  function bindAbsRmt(cols, names, sum) {
    var pc = cols.filter(function (c) { return c.k === 'p'; })[0]; if (!pc) return;
    Array.prototype.forEach.call($app.querySelectorAll('[data-rmt]'), function (b) {
      b.onclick = function () {
        var ri = +b.dataset.rmt, n = names[ri], box = $app.querySelector('[data-rb="' + ri + '"]'), R = F.answers.__rmt || {};
        if (R[n]) { // إلغاء
          delete R[n]; F.answers.__rmt = R;
          var a0 = (F.answers[pc.it.id] || []).filter(function (x) { return x !== n; }); if (a0.length) F.answers[pc.it.id] = a0; else delete F.answers[pc.it.id];
          saveDraft(); return renderPage();
        }
        if (box.innerHTML) { box.innerHTML = ''; return; }
        box.innerHTML = '<div style="border:1.5px solid #8e44ad;border-radius:10px;padding:8px;margin-top:6px;background:#faf5fd"><div style="font-size:13px;font-weight:700;margin-bottom:6px">اختر السبب (تُحسب الحصة غياباً):</div>' +
          '<div style="display:grid;grid-template-columns:1fr 1fr;gap:6px">' + RMT_R.map(function (x, i) { return '<button type="button" class="absb" data-rr="' + i + '" style="font-size:12.5px;padding:8px 4px">' + esc(x) + '</button>'; }).join('') + '</div>' +
          '<input type="text" class="rmtn" maxlength="300" placeholder="ملاحظة إضافية (اختياري)" style="width:100%;margin-top:6px;box-sizing:border-box"></div>';
        Array.prototype.forEach.call(box.querySelectorAll('[data-rr]'), function (x) {
          x.onclick = function () {
            cols.forEach(function (c) { var a = F.answers[c.it.id]; if (Array.isArray(a)) { a = a.filter(function (y) { return y !== n; }); if (a.length) F.answers[c.it.id] = a; else delete F.answers[c.it.id]; } });
            F.answers[pc.it.id] = (F.answers[pc.it.id] || []).concat([n]);
            R[n] = { r: RMT_R[+x.dataset.rr], note: box.querySelector('.rmtn').value.trim() }; F.answers.__rmt = R;
            saveDraft(); renderPage(); toast('😴 سُجّل ' + n.split(' ')[0] + ' حاضراً غير متفاعل (غياب حصة)', 3500);
          };
        });
      };
    });
  }
  function rmtPayload(ans) {
    var R = F.answers.__rmt || {}, all = []; Object.keys(ans).forEach(function (k) { if (Array.isArray(ans[k])) all = all.concat(ans[k]); });
    var L = Object.keys(R).filter(function (n) { return all.indexOf(n) >= 0; }).map(function (n) { return { name: n, r: R[n].r, note: R[n].note || '' }; });
    return L.length ? { rmt: L, rmtC: absClass(), rmtP: F.preP || '' } : null;
  }
  function rmtWaText(name, c, reason, p) {
    var u = state.user || {};
    return 'السلام عليكم ورحمة الله وبركاته،\nولي أمر الطالب ' + name + ' (' + c + ') المحترم،\nنفيدكم بأن ابنكم دخل ' + (p ? 'الحصة ' + p + ' ' : 'الحصة ') + 'عن بُعد اليوم لكنه لم يكن متفاعلاً: ' + reason + '، لذا سُجّلت الحصة غياباً.\nنرجو متابعته وحثّه على الحضور الفعلي والمشاركة.\n' + (u.name ? 'أ. ' + u.name + ' – ' : '') + 'مدارس الأمجاد العالمية' +
      '\n────────────\nDear Parent of ' + name + ' (' + c + '),\nYour son joined ' + (p ? 'period ' + p : 'the lesson') + ' online today but was not actively present (' + reason + '), so it was recorded as an absence.\nPlease follow up and encourage him to attend and participate.\nAl-Amjad International Schools';
  }
  function rmtDoneHtml(R, c) {
    if (!R || !R.parents || !R.parents.length) return '';
    return '<div class="card" style="text-align:start;border:2px solid #8e44ad"><b>😴 حاضرون غير متفاعلين (سُجّلوا غياب حصة)</b><div class="muted" style="font-size:13px">أبلغ ولي الأمر بضغطة (من واتسابك):</div>' + R.parents.map(function (x) {
      return '<div style="margin-top:8px"><b>' + esc(x.name) + '</b> <small class="muted">' + esc(x.r) + '</small><div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:4px">' +
        (x.ph.length ? x.ph.map(function (p, k) { return '<a class="btn small" style="background:#25D366;border-color:#25D366" target="_blank" rel="noopener" href="https://wa.me/' + esc(p) + '?text=' + encodeURIComponent(rmtWaText(x.name, c, x.r, R.p)) + '">📲 واتساب ولي الأمر' + (x.ph.length > 1 ? ' ' + (k + 1) : '') + '</a>'; }).join('') : '<span class="muted" style="font-size:12px">لا يوجد رقم لولي الأمر</span>') + '</div></div>';
    }).join('') + '</div>';
  }
  function viewRmt() {
    h('<button class="back" data-go="#/home">→ الرئيسية</button><h1>😴 الحضور عن بُعد – غير المتفاعلين</h1><div class="card muted" style="font-size:13px">طلاب دخلوا الحصة عن بُعد ولم يكونوا متفاعلين (نائم، لم يرد، الكاميرا مغلقة…). يسجّلهم المعلم من رصد الغياب، وتُحسب الحصة غياباً.</div>' +
      '<div class="toolbar" style="display:flex;gap:8px;align-items:center"><input type="date" id="rmd"><button class="btn small ghost" id="rmtd" type="button">اليوم</button></div><div id="rmb"><div class="loading">جارٍ التحميل…</div></div>');
    var cur = '';
    var load = function () {
      api('rmtList', { date: cur }, 60000).then(function (j) {
        var d = document.getElementById('rmd'); if (d && !d.value) d.value = j.date; var b = document.getElementById('rmb'); if (!b) return;
        b.innerHTML = j.list.length ? '<div class="card"><span class="chip">' + j.list.length + ' حالة في اليوم</span></div>' + j.list.map(function (x) {
          return '<div class="card" style="border-inline-start:5px solid #8e44ad"><div style="display:flex;justify-content:space-between;gap:6px;flex-wrap:wrap"><b>' + esc(x.name) + ' <small class="muted">' + esc(x.c) + '</small></b><span class="chip' + (x.month >= 3 ? ' bad' : '') + '">' + x.month + ' هذا الشهر</span></div>' +
            '<div style="font-size:14px;line-height:1.9">🕘 ' + esc(x.at) + (x.p ? ' · الحصة ' + esc(x.p) : '') + ' · أ. ' + esc(x.t) + '<br><b style="color:#8e44ad">' + esc(x.r) + '</b>' + (x.note ? ' – ' + esc(x.note) : '') + '</div>' +
            '<div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px">' + x.parents.map(function (p, k) { return '<a class="btn small" style="background:#25D366;border-color:#25D366" target="_blank" rel="noopener" href="https://wa.me/' + esc(p) + '?text=' + encodeURIComponent(rmtWaText(x.name, x.c, x.r, x.p)) + '">📲 ولي الأمر' + (x.parents.length > 1 ? ' ' + (k + 1) : '') + '</a>'; }).join('') + '</div></div>';
        }).join('') : '<div class="infoline">✓ لا توجد حالات في هذا اليوم.</div>';
      }).catch(function (e) { if (e.auth) return logout(true); var b = document.getElementById('rmb'); if (b) b.innerHTML = '<div class="err">' + esc(e.message) + '</div>'; });
    };
    document.getElementById('rmd').onchange = function () { cur = this.value; load(); };
    document.getElementById('rmtd').onclick = function () { cur = ''; document.getElementById('rmd').value = ''; load(); };
    load();
  }
  function viewMissing() {
    var back = '<button class="back" data-go="#/home">→ الرئيسية</button>';
    h(back + '<h1>🔍 طلاب غير موجودين في الفصل</h1><div class="card muted" style="font-size:13px">يبلّغ المعلم بضغطة من شاشة رصد الغياب عن طالب حاضر في المدرسة لكنه غير موجود في حصته. تظهر البلاغات للإدارة فقط، ولا تظهر لولي الأمر. إذا كان الطالب خارج الفصل بإذن (دورة المياه…) أو مستأذناً، يُخبَر المعلم بذلك ولا يُسجَّل بلاغ.</div>' +
      '<div class="toolbar" style="display:flex;gap:8px;align-items:center"><input type="date" id="md"><button class="btn small ghost" id="mtd" type="button">اليوم</button></div><div id="mb"><div class="loading">جارٍ التحميل…</div></div>');
    var J = null, cur = '';
    var CL = { 'لم يُعثر عليه بعد': '#c0392b', 'وُجد': '#e67e22', 'تم الإجراء': 'var(--green)' };
    function render() {
      var b = document.getElementById('mb'); if (!b || !J) return;
      if (!J.list.length) { b.innerHTML = '<div class="infoline">✓ لا توجد بلاغات في هذا اليوم.</div>'; return; }
      b.innerHTML = '<div class="card"><span class="chip ' + (J.open ? 'bad' : 'ok') + '">' + J.open + ' لم يُعثر عليه بعد</span> <span class="chip">' + J.list.length + ' بلاغ في اليوم</span></div>' + J.list.map(function (x, i) {
        return '<div class="card" style="border-inline-start:5px solid ' + (CL[x.st] || '#999') + '"><div style="display:flex;justify-content:space-between;gap:6px;flex-wrap:wrap"><b>' + esc(x.name) + ' <small class="muted">' + esc(x.c) + '</small></b>' +
          '<span class="chip' + (x.month >= 2 ? ' bad' : '') + '">' + x.month + ' هذا الشهر</span></div>' +
          '<div style="font-size:14px;line-height:1.9">🕘 ' + esc(x.at) + (x.p ? ' · الحصة ' + esc(x.p) : '') + ' · أبلغ: أ. ' + esc(x.t) + '<br><b style="color:' + (CL[x.st] || '#333') + '">' + esc(x.st) + '</b>' +
          (x.note ? ' – ' + esc(x.note) : '') + (x.by ? ' <small class="muted">(' + esc(x.by) + ' ' + esc(x.byAt) + ')</small>' : '') + '</div>' +
          '<div class="vbtns" style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px">' +
          (x.st === 'لم يُعثر عليه بعد' ? '<button class="btn small" data-op="found" data-i="' + i + '">✅ وُجد</button>' : '') +
          (x.st !== 'تم الإجراء' ? '<button class="btn small ghost" data-op="done" data-i="' + i + '">📝 تم الإجراء</button>' : '') +
          x.parents.map(function (p, k) { return '<a class="btn small ghost" href="tel:+' + esc(p) + '">📞 ولي الأمر ' + (x.parents.length > 1 ? k + 1 : '') + '</a>'; }).join('') +
          '<a class="btn small ghost" href="#/form/behavior">⚠️ ملاحظة سلوكية</a></div></div>';
      }).join('');
      Array.prototype.forEach.call(b.querySelectorAll('button[data-op]'), function (btn) {
        btn.onclick = function () {
          var x = J.list[+btn.dataset.i], op = btn.dataset.op;
          var note = prompt(op === 'found' ? 'أين وُجد الطالب؟' : 'ما الإجراء الذي اتُّخذ؟', x.note || ''); if (note == null) return;
          btn.disabled = true; api('misSet', { no: x.no, op: op, note: note }).then(function () { toast('✓ تم'); load(); }).catch(function (e) { btn.disabled = false; toast(e.message, 6000); });
        };
      });
    }
    function load() { api('misList', { date: cur }, 60000).then(function (j) { J = j; var d = document.getElementById('md'); if (d && !d.value) d.value = j.date; render(); }).catch(function (e) { if (e.auth) return logout(true); var b = document.getElementById('mb'); if (b) b.innerHTML = '<div class="err">' + esc(e.net ? 'تعذر الاتصال' : e.message) + '</div>'; }); }
    document.getElementById('md').onchange = function () { cur = this.value; load(); };
    document.getElementById('mtd').onclick = function () { cur = ''; document.getElementById('md').value = ''; load(); };
    load();
  }
  function loadMisLive(fresh) {
    var box = document.getElementById('mislive'); if (!box || !canMis()) return;
    var draw = function (j) {
      var L = (j.list || []).filter(function (x) { return x.st === 'لم يُعثر عليه بعد'; });
      box.innerHTML = L.length ? '<a href="#/missing" class="card" style="display:block;border:2px solid #c0392b;text-decoration:none;color:inherit"><b style="color:#c0392b">🔍 غير موجود في الفصل الآن (' + L.length + ')</b>' +
        L.map(function (x) { return '<div style="font-size:13px;margin-top:4px">' + esc(x.c) + ' – <b>' + esc(x.name) + '</b>' + (x.p ? ' · الحصة ' + esc(x.p) : '') + ' · منذ ' + esc(x.at) + ' · أ. ' + esc(x.t) + '</div>'; }).join('') + '</a>' : '';
    };
    var c = get('live_mis', null); if (!fresh && c && c.u === (state.user || {}).email && c.d === todayISO() && Date.now() - (c.at || 0) < 6e5) draw(c.j); // آخر ما عُرف (أقل من 10 دقائق) يظهر فوراً
    apiB('misList', {}, fresh).then(function (j) { set('live_mis', { u: (state.user || {}).email, d: todayISO(), at: Date.now(), j: { list: j.list } }); if (document.getElementById('mislive') === box) draw(j); }).catch(function () {});
  }
  function loadPassLive(fresh) {
    var box = document.getElementById('passlive'); if (!box || !state.token) return;
    var draw = function (j) { box.innerHTML = j.role === 'mgr' || j.role === 'board' ? passLiveHtml(j.open) : ''; };
    var c = get('live_pass', null); if (!fresh && c && c.u === (state.user || {}).email && c.d === todayISO() && Date.now() - (c.at || 0) < 6e5) { var el = Math.floor((Date.now() - c.at) / 6e4); draw({ role: c.j.role, open: (c.j.open || []).map(function (x) { return Object.assign({}, x, { mins: (Number(x.mins) || 0) + el }); }) }); } // آخر ما عُرف يظهر فوراً
    apiB('passGet', { lite: 1 }, fresh).then(function (j) { set('live_pass', { u: (state.user || {}).email, d: todayISO(), at: Date.now(), j: { role: j.role, open: j.open } }); if (document.getElementById('passlive') === box) draw(j); }).catch(function () {});
  }
  // تحديث واحد كل دقيقة للاثنين معاً (طلب مجمّع) بدل 3 طلبات في الدقيقة
  setInterval(function () { if (document.visibilityState === 'visible' && document.getElementById('passlive')) { loadPassLive(true); loadMisLive(true); } }, 60000);
  function viewPass() {
    var back = '<button class="back" data-go="#/home">→ الرئيسية</button>';
    h(back + '<h1>🚻 خروج الطلاب من الفصل</h1><div id="passb"><div class="loading">جارٍ التحميل…</div></div>');
    if (PASS.timer) clearInterval(PASS.timer);
    PASS.timer = setInterval(function () {
      if (!document.getElementById('passb')) { clearInterval(PASS.timer); PASS.timer = null; return; }
      if (document.visibilityState === 'visible' && !PASS.emg && PASS.j && PASS.j.role !== 'teacher') passLoad(true);
    }, 30000);
    passLoad();
  }
  function passLoad(quiet) {
    api('passGet', {}, 60000).then(function (j) { PASS.j = j; passDraw(); })
      .catch(function (e) { if (e.auth) return logout(true); if (quiet) return; var b = document.getElementById('passb'); if (b) b.innerHTML = '<div class="err">' + esc(e.message) + '</div>'; });
  }
  function passDraw() {
    var b = document.getElementById('passb'), j = PASS.j; if (!b || !j) return;
    if (j.holiday) { b.innerHTML = '<div class="infoline">اليوم إجازة.</div>'; return; }
    var html = '', cls = (j.cur || []).map(function (x) { return x.c; }), board = j.role !== 'teacher';
    if (cls.length) {
      if (cls.indexOf(PASS.c) < 0) PASS.c = cls[0];
      var L = j.cur.filter(function (x) { return x.c === PASS.c; })[0], open = j.open.filter(function (x) { return x.c === PASS.c; });
      html += '<div class="card" style="border-inline-start:5px solid #1A9BD7"><b>الحصة ' + L.p + ' · فصل ' + esc(L.c) + '</b> <small class="muted">' + esc(L.s) + ' · ' + esc(L.a) + '–' + esc(L.b) + '</small>' +
        (cls.length > 1 ? '<div class="ptabs">' + cls.map(function (c) { return '<button class="btn small ' + (c === PASS.c ? '' : 'ghost') + '" data-pc="' + esc(c) + '">' + esc(c) + '</button>'; }).join('') + '</div>' : '') + '</div>';
      html += open.length ? open.map(function (x) { return passOpenCard(x, true, pnorm(x.t) === pnorm((state.user || {}).name)); }).join('')
        : '<div class="infoline">✓ لا يوجد طالب خارج الفصل الآن</div>';
      if (PASS.emg) {
        html += '<div class="card" style="border:2px solid #c0392b"><b>🚨 يوجد طالب خارج الفصل الآن</b><div style="font-size:13px;margin:4px 0">لخروج <b>' + esc(PASS.emg.name) + '</b> كحالة طارئة اختر السبب:</div>' +
          '<div class="vbtns" style="gap:6px;flex-wrap:wrap">' + ['حالة صحية', 'حاجة ضرورية لدورة المياه', 'استدعاء من الإدارة'].map(function (r) { return '<button class="btn small ghost" data-pwhy="' + esc(r) + '">' + esc(r) + '</button>'; }).join('') + '</div>' +
          '<input id="pwhy" placeholder="أو اكتب السبب…" style="width:100%;margin-top:6px" value="' + esc(PASS.emg.why || '') + '">' +
          '<div class="vbtns" style="gap:6px;margin-top:8px"><button class="btn" id="pemgok" style="background:#c0392b">🚨 سماح طارئ</button><button class="btn ghost" id="pemgno">رجوع</button></div></div>';
      } else if (open.length >= 2) {
        html += '<div class="warnbox">يوجد طالبان خارج الفصل. لا يمكن خروج طالب آخر حتى يعود أحدهما.</div>';
      } else {
        html += '<div class="ptabs">' + j.dest.map(function (d) { return '<button class="btn small ' + (d === PASS.dest ? '' : 'ghost') + '" data-pd="' + esc(d) + '">' + (PASS_IC[d] || '') + ' ' + esc(d) + '</button>'; }).join('') + '</div>' +
          '<div class="muted" style="font-size:12.5px;margin:2px 0 6px">' + (open.length ? '⚠️ يوجد طالب خارج الفصل؛ الطالب الثاني يُسمح له في حالة طارئة فقط.' : 'اضغط اسم الطالب ليُسجَّل خروجه فوراً.') + '</div>' +
          '<div class="toolbar"><input type="search" id="pq" placeholder="🔎 ابحث باسم الطالب…" value="' + esc(PASS.q) + '"></div>' +
          '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:6px">' + ((j.roster || {})[PASS.c] || []).map(function (s) {
            return '<button class="btn ghost prow" data-pn="' + esc(s.n) + '" style="text-align:start;justify-content:space-between;display:flex;gap:4px"><span>' + esc(s.n) + '</span>' + (s.k ? '<small class="chip warn">' + s.k + '×</small>' : '') + '</button>';
          }).join('') + '</div>';
      }
    } else if (!board) {
      html += '<div class="infoline">لا توجد لديك حصة الآن. يُسجَّل خروج الطالب أثناء حصتك فقط.</div>';
    }
    if (board) {
      html += '<h2 class="sec">👀 الطلاب خارج الفصول الآن (' + j.open.length + ')</h2>' + (j.open.length ? j.open.slice().sort(function (a, c) { return c.mins - a.mins; }).map(function (x) { return passOpenCard(x, false, false); }).join('') : '<div class="infoline">✓ لا يوجد طالب خارج الفصول الآن</div>');
      html += '<div class="vbtns" style="margin:8px 0"><button class="btn ghost" id="pstat">📊 سجل خروج الطلاب (يوم / أسبوع / شهر)</button></div>';
      var td = j.today || [];
      html += '<h2 class="sec">عادوا اليوم (' + td.length + ')</h2>' + (td.length ? '<div class="card" style="font-size:13px">' + td.map(function (x) {
        return '<div style="padding:4px 0;border-bottom:1px solid #eee">' + (PASS_IC[x.dest] || '') + ' <b>' + esc(x.name) + '</b> (' + esc(x.c) + ') · ' + esc(x.out) + '–' + esc(x.back) + ' · <b style="color:' + passColor(x.mins) + '">' + x.mins + ' د</b>' + (x.emg ? ' · 🚨' : '') + ' · أ. ' + esc(x.t) + '</div>';
      }).join('') + '</div>' : '<div class="infoline">لا يوجد.</div>');
    }
    b.innerHTML = html;
    var on = function (sel, fn) { Array.prototype.forEach.call(b.querySelectorAll(sel), function (x) { x.onclick = function () { fn(x); }; }); };
    on('[data-pc]', function (x) { PASS.c = x.dataset.pc; PASS.emg = null; passDraw(); });
    on('[data-pd]', function (x) { PASS.dest = x.dataset.pd; passDraw(); });
    on('[data-pn]', function (x) { passGo(x.dataset.pn, false, '', x); });
    on('[data-pwhy]', function (x) { var i = document.getElementById('pwhy'); if (i) i.value = x.dataset.pwhy; });
    on('[data-pback]', function (x) { x.disabled = true; api('passBack', { no: x.dataset.pback }, 60000).then(function (r) { toast('✓ عاد الطالب بعد ' + r.mins + ' دقيقة'); passLoad(); }).catch(function (e) { x.disabled = false; toast(e.message, 5000); }); });
    on('[data-pundo]', function (x) { x.disabled = true; api('passBack', { no: x.dataset.pundo, undo: 1 }, 60000).then(function () { toast('✓ أُلغي التسجيل'); passLoad(); }).catch(function (e) { x.disabled = false; toast(e.message, 5000); }); });
    var pq = document.getElementById('pq');
    if (pq) { pq.oninput = function () { PASS.q = pq.value.trim(); Array.prototype.forEach.call(b.querySelectorAll('.prow'), function (r) { r.style.display = !PASS.q || r.dataset.pn.indexOf(PASS.q) >= 0 ? '' : 'none'; }); }; if (PASS.q) pq.oninput(); }
    var ok = document.getElementById('pemgok'); if (ok) ok.onclick = function () { var w = (document.getElementById('pwhy') || {}).value || ''; if (w.trim().length < 3) return toast('اختر أو اكتب سبب الحالة الطارئة'); PASS.emg.why = w; passGo(PASS.emg.name, true, w.trim(), ok); };
    var no = document.getElementById('pemgno'); if (no) no.onclick = function () { PASS.emg = null; passDraw(); };
    var st = document.getElementById('pstat'); if (st) st.onclick = function () { passStats(''); };
  }
  function passGo(name, emg, why, btn) {
    if (btn) btn.disabled = true;
    api('passOut', { c: PASS.c, name: name, dest: PASS.dest, emg: emg ? 1 : 0, why: why }, 60000).then(function (r) {
      if (r.need === 'emg') { PASS.emg = { name: name, why: '' }; passDraw(); return; }
      PASS.emg = null; PASS.q = ''; toast('✓ خرج ' + name + ' إلى ' + PASS.dest + ' الساعة ' + r.at, 3500); passLoad();
    }).catch(function (e) { if (btn) btn.disabled = false; if (e.auth) return logout(true); toast(e.message, 6000); });
  }
  function passStats(c, name) {
    var b = document.getElementById('passb'); if (!b) return;
    b.innerHTML = '<div class="loading">جارٍ التحميل…</div>';
    api('passStats', { c: c, name: name || '' }, 60000).then(function (j) {
      var html = '<div class="vbtns" style="margin-bottom:6px"><button class="btn small ghost" id="pbk">→ لوحة الخروج</button></div>' +
        '<div class="ptabs" style="flex-wrap:wrap"><button class="btn small ' + (c ? 'ghost' : '') + '" data-sc="">الأكثر خروجاً هذا الشهر</button>' +
        j.classes.map(function (k) { return '<button class="btn small ' + (k === c ? '' : 'ghost') + '" data-sc="' + esc(k) + '">' + esc(k) + '</button>'; }).join('') + '</div>';
      if (j.detail) {
        html += '<div class="card"><b>' + esc(name) + ' (' + esc(c) + ')</b>' + (j.detail.length ? j.detail.map(function (x) {
          return '<div style="font-size:13px;padding:4px 0;border-bottom:1px solid #eee">' + esc(x.day) + ' ' + esc(String(x.date).split('-').reverse().join('/')) + ' · الحصة ' + esc(x.p || '—') + ' · ' + (PASS_IC[x.dest] || '') + ' ' + esc(x.dest) + ' · ' + esc(x.out) + '–' + esc(x.back || '؟') + (x.back ? ' (' + esc(x.mins) + ' د)' : '') + (x.emg ? ' · 🚨 ' + esc(x.why) : '') + ' · أ. ' + esc(x.t) + '</div>';
        }).join('') : '<div class="muted">لا يوجد خروج مسجل.</div>') + '</div>';
      }
      html += '<div class="card" style="overflow-x:auto"><table style="width:100%;font-size:13px;border-collapse:collapse"><tr style="background:#f3f7ef"><th style="text-align:start;padding:4px">الطالب</th><th>اليوم</th><th>الأسبوع</th><th>الشهر</th><th>العام</th><th>طارئ</th></tr>' +
        (j.list.length ? j.list.map(function (o) {
          return '<tr data-sn="' + esc(o.name) + '" data-scc="' + esc(o.c) + '" style="border-bottom:1px solid #eee;cursor:pointer"><td style="padding:4px">' + esc(o.name) + (c ? '' : ' <small class="muted">' + esc(o.c) + '</small>') + '</td><td style="text-align:center">' + o.d + '</td><td style="text-align:center">' + o.w + '</td><td style="text-align:center"><b style="color:' + (o.m >= 8 ? '#c0392b' : '#222') + '">' + o.m + '</b></td><td style="text-align:center">' + o.y + '</td><td style="text-align:center">' + (o.emg || '') + '</td></tr>';
        }).join('') : '<tr><td colspan="6" class="muted" style="padding:6px">لا يوجد خروج مسجل.</td></tr>') + '</table><div class="muted" style="font-size:12px;margin-top:4px">اضغط اسم الطالب لعرض تفاصيل كل خروج.</div></div>';
      b.innerHTML = html;
      document.getElementById('pbk').onclick = function () { passDraw(); };
      Array.prototype.forEach.call(b.querySelectorAll('[data-sc]'), function (x) { x.onclick = function () { passStats(x.dataset.sc); }; });
      Array.prototype.forEach.call(b.querySelectorAll('[data-sn]'), function (x) { x.onclick = function () { passStats(x.dataset.scc, x.dataset.sn); }; });
    }).catch(function (e) { b.innerHTML = '<div class="err">' + esc(e.message) + '</div>'; });
  }
  // ---------- سجل المتأخرين الصباحي (المناوب رقم 1 + الإدارة) ----------
  function loadMyLate() {
    var box = document.getElementById('mylate'); if (!box || !state.token) return;
    apiB('lateGet', { lite: 1 }).then(function (j) {
      if (!j.can || j.holiday || j.mgr) { box.innerHTML = ''; return; }
      box.innerHTML = '<a class="card" href="#/late" style="display:block;border-inline-start:5px solid #e67e22;text-decoration:none;color:inherit"><b>🕗 ' + (j.deleg ? 'أنت مفوَّض برصد التأخر الصباحي' : 'أنت المناوب رقم 1 اليوم') + '</b><div class="muted" style="font-size:13px">اضغط هنا لرصد الطلاب المتأخرين عن الطابور الصباحي وعن الحصة الأولى</div></a>';
    }).catch(function () {});
  }
  var LATE = { type: 'a', c: '', sel: {} };
  function viewLate() {
    var back = '<button class="back" data-go="#/home">→ الرئيسية</button>', T = '<h1>🕗 سجل المتأخرين الصباحي</h1>';
    h(back + T + '<div id="lateb"><div class="loading">جارٍ التحميل…</div></div>');
    api('lateGet', {}, 60000).then(function (j) {
      var b = document.getElementById('lateb'); if (!b) return;
      if (j.holiday) { b.innerHTML = '<div class="infoline">اليوم إجازة.</div>'; return; }
      var cls = Object.keys(j.classes).sort(function (x, y) { return (parseInt(x, 10) - parseInt(y, 10)) || x.localeCompare(y); });
      if (!LATE.c || !j.classes[LATE.c]) LATE.c = cls[0];
      var done = {}; j.today.forEach(function (x) { done[x.c + '|' + x.name] = x; });
      var draw = function () {
        var list = j.classes[LATE.c] || [], q = (document.getElementById('lq') || {}).value || '';
        var html = '<div class="card muted" style="font-size:13px">' + esc(j.day) + ' ' + esc(String(j.date).split('-').reverse().join('/')) + ' · المناوب رقم 1 اليوم: <b>أ. ' + esc(j.duty1 || '—') + '</b>. يظهر التأخر في التقرير اليومي ورصيد المواظبة.</div>' +
          '<div class="ptabs"><button class="btn small ' + (LATE.type === 'a' ? '' : 'ghost') + '" data-lt="a">🧍 تأخر عن الطابور</button><button class="btn small ' + (LATE.type === 'p1' ? '' : 'ghost') + '" data-lt="p1">📘 تأخر عن الحصة الأولى</button></div>' +
          '<div class="ptabs" style="flex-wrap:wrap">' + cls.map(function (c) { var n = j.today.filter(function (x) { return x.c === c; }).length; return '<button class="btn small ' + (c === LATE.c ? '' : 'ghost') + '" data-lc="' + esc(c) + '">' + esc(c) + (n ? ' <small>(' + n + ')</small>' : '') + '</button>'; }).join('') + '</div>' +
          '<div class="toolbar"><input type="search" id="lq" placeholder="🔎 ابحث باسم الطالب…" value="' + esc(q) + '"></div><div class="card">' +
          list.map(function (n, i) { var d = done[LATE.c + '|' + n]; return '<label class="lrow" data-n="' + esc(n) + '" style="display:flex;gap:8px;align-items:center;padding:6px 2px;border-bottom:1px solid #eee"><input type="checkbox" data-li="' + i + '"' + (LATE.sel[LATE.c + '|' + n] ? ' checked' : '') + (d ? ' disabled' : '') + '> <span>' + esc(n) + '</span>' + (d ? ' <span class="chip warn" style="margin-inline-start:auto">' + esc(d.note) + '</span>' : '') + '</label>'; }).join('') +
          '</div><button class="btn" id="lsave" style="width:100%">💾 حفظ المتأخرين (' + (LATE.type === 'a' ? 'الطابور' : 'الحصة الأولى') + ')</button>';
        html += '<h2 class="sec">متأخرو اليوم (' + j.today.length + ')</h2>' + (j.today.length ? j.today.map(function (x, i) {
          return '<div class="card" style="border-inline-start:4px solid #e67e22;padding:8px 10px"><div style="display:flex;justify-content:space-between;gap:6px;flex-wrap:wrap"><b>' + esc(x.c) + ' · ' + esc(x.name) + '</b><small class="muted">' + esc(x.at) + ' · أ. ' + esc(x.by) + '</small></div><div style="font-size:13px">' + esc(x.note) + '</div>' +
            '<div class="vbtns" style="gap:6px;margin-top:6px;flex-wrap:wrap">' + (x.wa || []).map(function (u, k) { return '<a class="btn small green" target="_blank" rel="noopener" href="' + safeUrl(u) + '">📲 واتساب ولي الأمر' + ((x.wa || []).length > 1 ? ' ' + (k + 1) : '') + '</a>'; }).join('') +
            '<button class="btn small ghost" data-ld="' + i + '">✕ حذف (رصد خاطئ)</button></div></div>';
        }).join('') : '<div class="infoline">لا متأخرين مسجلين اليوم.</div>');
        b.innerHTML = html;
        var lq = document.getElementById('lq'); lq.oninput = function () { var t = lq.value.trim(); Array.prototype.forEach.call(b.querySelectorAll('.lrow'), function (r) { r.style.display = !t || r.dataset.n.indexOf(t) >= 0 ? '' : 'none'; }); }; if (q) lq.oninput();
        Array.prototype.forEach.call(b.querySelectorAll('[data-lt]'), function (x) { x.onclick = function () { LATE.type = x.dataset.lt; draw(); }; });
        Array.prototype.forEach.call(b.querySelectorAll('[data-lc]'), function (x) { x.onclick = function () { LATE.c = x.dataset.lc; draw(); }; });
        Array.prototype.forEach.call(b.querySelectorAll('[data-li]'), function (x) { x.onchange = function () { var k = LATE.c + '|' + list[+x.dataset.li]; if (x.checked) LATE.sel[k] = 1; else delete LATE.sel[k]; }; });
        Array.prototype.forEach.call(b.querySelectorAll('[data-ld]'), function (x) {
          x.onclick = function () { var r = j.today[+x.dataset.ld]; if (!confirm('حذف تأخر ' + r.name + ' من سجل اليوم؟')) return; x.disabled = true;
            api('lateDel', { c: r.c, name: r.name }, 60000).then(function () { toast('✓ حُذف'); viewLate(); }).catch(function (e) { x.disabled = false; toast(e.message, 5000); }); };
        });
        document.getElementById('lsave').onclick = function () {
          var names = Object.keys(LATE.sel).filter(function (k) { return k.indexOf(LATE.c + '|') === 0; }).map(function (k) { return k.slice(LATE.c.length + 1); });
          if (!names.length) return toast('اختر الطلاب المتأخرين من فصل ' + LATE.c);
          var btn = this; btn.disabled = true; btn.textContent = '⏳ جارٍ الحفظ…';
          api('lateSave', { c: LATE.c, names: names, type: LATE.type }, 60000).then(function (r) {
            names.forEach(function (n) { delete LATE.sel[LATE.c + '|' + n]; });
            toast('✓ حُفظ ' + (r.added + r.updated) + ' طالب متأخر من ' + LATE.c, 4000); viewLate();
          }).catch(function (e) { btn.disabled = false; btn.textContent = '💾 حفظ المتأخرين'; if (e.auth) return logout(true); toast(e.message, 6000); });
        };
      };
      draw();
    }).catch(function (e) { if (e.auth) return logout(true); var b = document.getElementById('lateb'); if (b) b.innerHTML = '<div class="err">' + esc(e.message) + '</div>'; });
  }
  // ---------- رصد دخول المعلمين الحصص (للإدارة) ----------
  var ENT = { d: null, p: null };
  function viewEnt() {
    var back = '<button class="back" data-go="#/home">→ الرئيسية</button>';
    h(back + '<h1>🚪 رصد دخول المعلمين الحصص</h1><div id="entb"><div class="loading">جارٍ تحميل حصص اليوم…</div></div>');
    api('entBoard', {}, 60000).then(function (j) { ENT.d = j; if (ENT.p == null || !j.list.some(function (x) { return x.p === ENT.p; })) ENT.p = entCur(j); drawEnt(); })
      .catch(function (e) { if (e.auth) return logout(true); var b = document.getElementById('entb'); if (b) b.innerHTML = '<div class="err">' + esc(e.message) + '</div>'; });
  }
  function entCur(j) {
    var n = riyadhMins(), cur = null, next = null;
    j.list.forEach(function (x) { if (x.from == null) return; if (cur == null && x.from <= n && n < x.to) cur = x.p; if (next == null && x.from > n) next = x.p; });
    return cur != null ? cur : next != null ? next : (j.list[j.list.length - 1] || {}).p;
  }
  function drawEnt() {
    var j = ENT.d, b = document.getElementById('entb'); if (!b || !j) return;
    if (j.holiday) { b.innerHTML = '<div class="infoline">اليوم إجازة.</div>'; return; }
    var ps = [], n = riyadhMins(); j.list.forEach(function (x) { if (ps.indexOf(x.p) < 0) ps.push(x.p); });
    var rows = j.list.filter(function (x) { return x.p === ENT.p; });
    var cnt = function (p) { var a = j.list.filter(function (x) { return x.p === p; }); return a.filter(function (x) { return x.m; }).length + '/' + a.length; };
    var hm = function (m) { return ('0' + Math.floor(m / 60)).slice(-2) + ':' + ('0' + (m % 60)).slice(-2); };
    var html = '<div class="card muted" style="font-size:13px">' + esc(j.day) + ' ' + esc(String(j.date).split('-').reverse().join('/')) + ' · يُعتبر المعلم متأخراً إذا دخل الفصل بعد ' + j.late + ' دقائق من بداية الحصة، ويصله تنبيه في مرآته. تأخره مرتين في الأسبوع يُصدر له مساءلة «التأخر عن بداية الحصة» تلقائياً.</div>' +
      '<div class="ptabs">' + ps.map(function (p) { return '<button class="btn small ' + (p === ENT.p ? '' : 'ghost') + '" data-ep="' + p + '">الحصة ' + p + ' <small>(' + cnt(p) + ')</small></button>'; }).join('') + '</div>';
    rows.forEach(function (x, i) {
      var m = x.m, live = x.from != null && x.from <= n && n < x.to;
      var chip = !m ? '<span class="chip">لم يُرصد</span>' : m.st === 'في وقته' ? '<span class="chip ok">✓ في وقته' + (m.inT ? ' ' + esc(m.inT) : '') + '</span>' : m.st === 'متأخر' ? '<span class="chip warn">⏱ متأخر ' + m.late + ' د – دخل ' + esc(m.inT) + '</span>' : '<span class="chip bad">✗ لم يدخل</span>';
      html += '<div class="card" style="border-inline-start:5px solid ' + (!m ? '#bbb' : m.st === 'في وقته' ? '#5a9b3c' : m.st === 'متأخر' ? '#e67e22' : '#c0392b') + '">' +
        '<div style="display:flex;justify-content:space-between;gap:6px;flex-wrap:wrap;align-items:center"><b>فصل ' + esc(x.c) + ' · ' + esc(x.s) + '</b>' + chip + '</div>' +
        '<div class="muted" style="font-size:13px;margin:3px 0 6px">أ. ' + esc(x.t) + (x.orig ? ' (انتظار بدل أ. ' + esc(x.orig) + ')' : '') + ' · ' + esc(x.a) + '–' + esc(x.b) + (live ? ' · <b style="color:#1A9BD7">جارية الآن</b>' : '') + (m && m.viol ? ' · 📄 مساءلة ' + esc(m.viol) : '') + '</div>' +
        '<div class="vbtns" style="gap:6px;flex-wrap:wrap"><button class="btn small green" data-em="' + i + '" data-st="في وقته">✓ دخل في وقته</button><button class="btn small" style="background:#e67e22;border-color:#e67e22" data-el="' + i + '">⏱ تأخر</button><button class="btn small" style="background:#c0392b;border-color:#c0392b" data-em="' + i + '" data-st="لم يدخل">✗ لم يدخل</button></div>' +
        '<div id="elate' + i + '" hidden style="margin-top:8px"><label>وقت دخوله الفصل <input type="time" id="eat' + i + '" value="' + hm(n) + '"></label> <button class="btn small" data-em="' + i + '" data-st="متأخر">حفظ التأخر</button></div></div>';
    });
    if (!rows.length) html += '<div class="infoline">لا حصص في هذه الفترة.</div>';
    b.innerHTML = html;
    Array.prototype.forEach.call(b.querySelectorAll('[data-ep]'), function (x) { x.onclick = function () { ENT.p = +x.dataset.ep; drawEnt(); }; });
    Array.prototype.forEach.call(b.querySelectorAll('[data-el]'), function (x) { x.onclick = function () { var d = document.getElementById('elate' + x.dataset.el); d.hidden = !d.hidden; }; });
    Array.prototype.forEach.call(b.querySelectorAll('[data-em]'), function (x) {
      x.onclick = function () {
        var r = rows[+x.dataset.em], st = x.dataset.st, at = st === 'متأخر' ? (document.getElementById('eat' + x.dataset.em) || {}).value : '';
        if (st === 'متأخر' && !at) return toast('اكتب وقت دخوله الفصل');
        x.disabled = true; toast(st === 'متأخر' ? '⏳ جارٍ الحفظ… (حتى 30 ثانية إن صدرت مساءلة)' : '⏳ جارٍ الحفظ…', 5000);
        api('entMark', { p: r.p, c: r.c, st: st, at: at }, 120000).then(function (res) {
          var msg = '✓ ' + res.st + (res.late ? ' (' + res.late + ' دقيقة)' : '') + ' – أ. ' + res.t;
          if (st === 'متأخر' && res.st === 'في وقته') msg += ' · التأخر ' + j.late + ' دقائق أو أقل لا يُحتسب';
          if (res.viol) msg += ' · 📄 صدرت مساءلة رقم ' + res.viol + ' (التأخر الثاني هذا الأسبوع)';
          else if (res.violPending) msg += ' · المساءلة قيد الإصدار، تظهر في «رصد المخالفات» خلال دقيقة';
          else if (res.violErr) msg += ' · تعذر إصدار المساءلة: ' + res.violErr;
          else if (res.weekLates) msg += ' · تأخره رقم ' + res.weekLates + ' هذا الأسبوع';
          toast(msg, 8000); viewEnt();
        }).catch(function (e) { x.disabled = false; if (e.auth) return logout(true); toast(e.message, 6000); });
      };
    });
  }
  // ---------- قرار المدير العام للمجمع في المساءلات (آخر مسار للمساءلة) ----------
  function viewGm() {
    var back = '<button class="back" data-go="#/home">→ الرئيسية</button>', T = '<h1>⚖️ قرار المدير العام في المساءلات</h1>';
    var f = get('gmFilter', 'pend');
    h(back + T + '<div class="loading">جارٍ التحميل…</div>');
    api('gmList', {}, 60000).then(function (j) {
      var draw = function () {
        var pend = j.list.filter(function (x) { return !x.gm; }), done = j.list.filter(function (x) { return x.gm; }), shown = f === 'done' ? done : pend;
        var html = back + T + '<div class="card muted" style="font-size:13px">بعد أن تتخذ الإدارة قرارها في المساءلة تُحال تلقائياً إلى المدير العام للمجمع أ. ' + esc(j.gmName) + '، فيبدي رأيه ويتخذ القرار النهائي ويوقّع. هذا آخر مسار للمساءلة.' + (j.isGm ? '' : ' <b>(للعرض فقط – القرار والتوقيع من حساب المدير العام)</b>') + '</div>' +
          '<div class="ptabs"><button class="btn small ' + (f === 'pend' ? '' : 'ghost') + '" data-gf="pend">بانتظار القرار النهائي (' + pend.length + ')</button><button class="btn small ' + (f === 'done' ? '' : 'ghost') + '" data-gf="done">صدر القرار النهائي (' + done.length + ')</button></div>';
        if (!shown.length) html += '<div class="infoline">لا توجد مساءلات هنا ✓</div>';
        shown.forEach(function (x) {
          var i = j.list.indexOf(x);
          html += '<div class="card" style="border-inline-start:5px solid ' + (x.gm ? 'var(--green)' : x.sent ? '#e67e22' : '#bbb') + '">' +
            '<div style="display:flex;justify-content:space-between;gap:6px;flex-wrap:wrap"><b>رقم ' + esc(x.no) + ' · أ. ' + esc(x.t) + '</b><small class="muted">' + esc(x.date) + (x.sent ? ' · أُحيلت ' + esc(x.sent) : '') + '</small></div>' +
            '<div style="font-size:14px;margin-top:4px"><b>المخالفة:</b> ' + esc(x.vio) + '</div>' +
            (x.desc ? '<div style="font-size:13px;white-space:pre-line"><b>الوصف:</b> ' + esc(x.desc) + '</div>' : '') +
            '<div style="font-size:13px;white-space:pre-line"><b>إفادة المعلم:</b> ' + (x.reply ? esc(x.reply) : '<span class="muted">لم يرد</span>') + '</div>' +
            '<div style="font-size:14px;margin-top:4px"><b>قرار الإدارة:</b> ' + esc(x.dec) + (x.decDate ? ' <small class="muted">(' + esc(x.decDate) + ')</small>' : '') + '</div>' +
            (x.gm ? '<div style="background:#e7f4e1;border-radius:8px;padding:8px;margin-top:6px;font-size:14px"><b>رأي المدير العام:</b> ' + esc(x.gm.op || '—') + '<br><b>القرار النهائي:</b> ' + esc(x.gm.dec) + ' <small>(' + esc(x.gm.date) + ')</small></div>' : '') +
            (j.isGm ? '<div style="margin-top:8px"><label>رأي المدير العام<textarea id="gop' + i + '" rows="2">' + esc(x.gm ? x.gm.op : '') + '</textarea></label><label>القرار النهائي<input id="gdc' + i + '" value="' + esc(x.gm ? x.gm.dec : x.dec) + '"></label>' +
              '<div class="vbtns" style="gap:6px;margin-top:6px"><button class="btn small" data-gs="' + i + '">' + (x.gm ? '💾 تعديل القرار' : '✓ اعتماد القرار النهائي') + '</button><button class="btn small ghost" data-gsg="' + i + '">✍️ التوقيع</button></div></div>' : '') +
            '</div>';
        });
        h(html);
        var sign = function (x) { sigPad('توقيع المدير العام للمجمع – ' + j.gmName + ' (المساءلة ' + x.no + ')', function (img) { return api('sigSave', { doc: 'viol', id: x.no, role: 'gm', name: j.gmName, img: img }, 90000).then(function () { toast('✓ حُفظ توقيع المدير العام'); }); }); };
        Array.prototype.forEach.call($app.querySelectorAll('[data-gf]'), function (b) { b.onclick = function () { f = b.dataset.gf; set('gmFilter', f); draw(); }; });
        Array.prototype.forEach.call($app.querySelectorAll('[data-gsg]'), function (b) { b.onclick = function () { sign(j.list[+b.dataset.gsg]); }; });
        Array.prototype.forEach.call($app.querySelectorAll('[data-gs]'), function (b) {
          b.onclick = function () {
            var i = +b.dataset.gs, x = j.list[i], op = document.getElementById('gop' + i).value, dc = document.getElementById('gdc' + i).value.trim();
            if (!dc) return toast('اكتب القرار النهائي');
            b.disabled = true;
            api('gmSave', { no: x.no, op: op, dec: dc }, 60000).then(function (r) { x.gm = { op: op, dec: dc, date: r.date }; toast('✓ اعتُمد القرار النهائي – وقّع الآن', 5000); draw(); sign(x); })
              .catch(function (e) { b.disabled = false; if (e.auth) return logout(true); toast(e.message, 6000); });
          };
        });
      };
      draw();
    }).catch(function (e) { if (e.auth) return logout(true); h(back + T + '<div class="err">' + esc(e.message) + '</div>'); });
  }
  // ---------- شاشة العمليات: كل فصل الآن – الحصة والمادة والمعلم والوقت المتبقي ----------
  var opsTimer = null, opsData = null, opsAt = 0, opsPass = [], opsPassAt = 0;
  function opsPassLoad() { opsPassAt = Date.now(); api('passGet', { lite: 1 }, 45000).then(function (j) { opsPass = j.open || []; renderOps(); }).catch(function () {}); }
  function viewOps() {
    var back = '<button class="back" data-go="#/home">→ الرئيسية</button>';
    h('<div class="opsw">' + back + '<div class="opsbar"><h1>🖥️ شاشة العمليات</h1><button class="btn small ghost" id="opsfs">⛶ ملء الشاشة</button></div><div id="opshd"></div><div id="opsb"><div class="loading">جارٍ تحميل الجدول…</div></div></div>');
    document.body.classList.add('wide');
    document.getElementById('opsfs').onclick = function () { var el = document.documentElement; try { document.fullscreenElement ? document.exitFullscreen() : el.requestFullscreen(); } catch (e) {} };
    var load = function () {
      return api('opsBoard', {}, 60000).then(function (j) { opsData = j; opsAt = Date.now(); renderOps(); }).catch(function (e) {
        var b = document.getElementById('opsb'); if (b) b.innerHTML = '<div class="err">' + esc(e.message) + '</div>';
      });
    };
    if (opsData && Date.now() - opsAt < 300000) renderOps();
    load(); opsPassLoad();
    clearInterval(opsTimer);
    opsTimer = setInterval(function () {
      if (!document.getElementById('opsb')) { clearInterval(opsTimer); return; }
      if (Date.now() - opsPassAt > 30000) opsPassLoad();
      if (Date.now() - opsAt > 300000) load(); else renderOps();
    }, 20000);
  }
  function renderOps() {
    var j = opsData, b = document.getElementById('opsb'), hd = document.getElementById('opshd'); if (!j || !b) return;
    var n = riyadhMins();
    var mk = function (arr) { return (arr || []).map(function (x) { return { p: String(x.p), a: hm2m(x.a), e: hm2m(x.b), ta: x.a, tb: x.b }; }).filter(function (x) { return x.a != null && x.e != null; }); };
    var B = { s: mk((j.bells && j.bells.s) || j.bell), p: mk((j.bells && j.bells.p) || j.bell) };
    var state_ = function (bell) {
      var per = bell.filter(function (x) { return /^\d+$/.test(x.p); });
      var cur = bell.filter(function (x) { return x.a <= n && n < x.e; })[0], nx = per.filter(function (x) { return x.a > n; })[0];
      return { per: per, cur: cur, pNow: cur && /^\d+$/.test(cur.p) ? cur : null, next: nx };
    };
    var line = function (lbl, st) {
      if (st.cur) return '<div class="opsnow"><b>' + lbl + ':</b> ' + (/^\d+$/.test(st.cur.p) ? 'الحصة ' + st.cur.p : esc(st.cur.p)) + ' <span>' + st.cur.ta + '–' + st.cur.tb + '</span> · بقي <b>' + (st.cur.e - n) + ' د</b>' + (st.next ? ' · الحصة ' + st.next.p + ' بعد <b>' + (st.next.a - n) + ' د</b>' : ' · آخر حصة') + '</div>';
      if (st.next) return '<div class="opsnow"><b>' + lbl + ':</b> ' + (st.next.p === (st.per[0] || {}).p ? 'يبدأ اليوم' : 'بين الحصص – تبدأ الحصة ' + st.next.p) + ' بعد <b>' + (st.next.a - n) + ' د</b> (' + st.next.ta + ')</div>';
      return '<div class="opsnow"><b>' + lbl + ':</b> ✓ انتهى اليوم الدراسي</div>';
    };
    var SS = { s: state_(B.s), p: state_(B.p) };
    var same = JSON.stringify(B.s) === JSON.stringify(B.p);
    var modeTxt = j.bells && j.bells.mode ? ' · التوقيت: ' + esc(j.bells.mode) : '';
    var head = j.holiday ? '<div class="opsnow">🌴 اليوم إجازة – لا توجد حصص</div>' : same ? line('المدرسة', SS.s) : line('المتوسط والثانوي', SS.s) + line('الابتدائي', SS.p);
    hd.innerHTML = '<div class="opshead"><div class="opsclock">' + m2hm(n) + '</div><div>' + esc(dualDate(j.date).g) + modeTxt + head + '</div></div>';
    if (j.holiday) { b.innerHTML = ''; return; }
    var key = function (p, c) { return p + '|' + c; }, R = {}, SB = {};
    (j.rows || []).forEach(function (x) { R[key(x.p, x.c)] = x; });
    (j.subs || []).forEach(function (x) { String(x.c).split(/\s*\/\s*/).forEach(function (c) { SB[key(x.p, c.trim())] = x; }); });
    var onLeave = function (t) { return (j.leaves || []).some(function (l) { var f = hm2m(l.from), e = l.to ? hm2m(l.to) : 24 * 60; return l.t === t && f != null && f <= n && n < e; }); };
    var cards = (j.classes || []).map(function (c) {
      var st = SS[stageOf(c)], pNow = st.pNow, pShow = pNow || st.next;
      if (!pShow) return '<div class="opsc free"><div class="opscl">' + esc(c) + '</div><div class="opss muted">انتهى اليوم</div></div>';
      var idx = -1; st.per.forEach(function (x, i) { if (x.p === pShow.p) idx = i; });
      var nx = st.per[idx + 1], x = R[key(pShow.p, c)], sb = SB[key(pShow.p, c)], nxt = nx ? R[key(nx.p, c)] : null, cls = '', body;
      if (sb) { cls = 'sub'; body = '<div class="opss">' + esc(sb.s || (x && x.s) || '') + '</div><div class="opst">🔄 انتظار: أ. ' + esc(sb.sub) + '</div><small>بدلاً من أ. ' + esc(sb.t) + '</small>'; }
      else if (x) { cls = onLeave(x.t) ? 'bad' : ''; body = '<div class="opss">' + esc(x.s) + '</div><div class="opst">أ. ' + esc(x.t) + '</div>' + (cls ? '<small>⚠️ المعلم مستأذن الآن</small>' : ''); }
      else { cls = 'free'; body = '<div class="opss muted">لا حصة</div>'; }
      var pct = pNow ? Math.round(100 * (n - pNow.a) / (pNow.e - pNow.a)) : 0;
      return '<div class="opsc ' + cls + '"><div class="opscl">' + esc(c) + '</div><div class="opsp">' + (pNow ? 'الحصة ' + pNow.p : 'القادمة: الحصة ' + pShow.p) + (stageOf(c) === 'p' && !same ? ' · عن بُعد' : '') + '</div>' + body +
        (pNow ? '<div class="opsbar2"><i style="width:' + pct + '%"></i></div><div class="opsrem">' + (x || sb ? 'بقي ' + (pNow.e - n) + ' د' : '') + '</div>' : '<div class="opsrem">تبدأ ' + pShow.ta + ' (بعد ' + (pShow.a - n) + ' د)</div>') +
        (nxt ? '<div class="opsnx">التالي: ' + esc(nxt.s) + ' – ' + esc(nxt.t) + '</div>' : '') +
        opsPass.filter(function (o) { return o.c === c; }).map(function (o) { return '<div style="margin-top:4px;padding:3px 6px;border-radius:6px;background:#fff;border-inline-start:4px solid ' + passColor(o.mins) + ';font-size:12.5px">' + (o.emg ? '🚨' : (PASS_IC[o.dest] || '🚪')) + ' ' + esc(o.name) + ' · ' + passClock(o.mins) + '</div>'; }).join('') + '</div>';
    }).join('');
    b.innerHTML = '<div class="muted" style="font-size:13px;margin:4px 0 8px">🔄 انتظار · ⚠️ معلم مستأذن · 🚻 طالب خارج الفصل · كل فصل حسب توقيت مرحلته · يتحدث تلقائياً</div><div class="opsg">' + cards + '</div>';
  }
  // ---------- الإدارة: يوم معلم محدد ----------
  var tdayT = '';
  function viewTDay() {
    var back = '<button class="back" data-go="#/home">→ الرئيسية</button>';
    h(back + '<h1>👨‍🏫 يوم المعلم الآن</h1><div class="card"><label>المعلم <select id="tdt"><option value="">— اختر المعلم —</option></select></label></div><div id="tdb"></div>');
    var sel = document.getElementById('tdt'), box = document.getElementById('tdb');
    var show = function (t) {
      tdayT = t; if (!t) { box.innerHTML = ''; return; }
      box.innerHTML = '<div class="loading">جارٍ التحميل…</div>';
      api('tchDay', { t: t }, 60000).then(function (j) {
        if (tdayT !== t) return;
        if (sel.options.length < 2) fill(j.teachers);
        if (j.previewErr) { box.innerHTML = '<div class="infoline">' + esc(j.previewErr) + '</div>'; return; }
        box.innerHTML = nowCardHtml(dayTimeline(j, { list: j.subs || [] }), { list: true, who: 1 });
      }).catch(function (e) { box.innerHTML = '<div class="err">' + esc(e.message) + '</div>'; });
    };
    var fill = function (L) { sel.innerHTML = '<option value="">— اختر المعلم —</option>' + (L || []).map(function (t) { return '<option' + (t === tdayT ? ' selected' : '') + '>' + esc(t) + '</option>'; }).join(''); };
    sel.onchange = function () { show(sel.value); };
    api('opsBoard', {}, 60000).then(function (j) { var T = {}; (j.rows || []).forEach(function (x) { T[x.t] = 1; }); if (sel.options.length < 2) fill(Object.keys(T).sort(function (a, b) { return a.localeCompare(b); })); if (tdayT) show(tdayT); }).catch(function () {});
  }
  // ---------- الأقسام العلمية: كل قسم بمعلميه وموادهم وحصصهم ----------
  var DEPTS = [
    { k: 'eng', n: 'قسم اللغة الإنجليزية', i: '🇬🇧', s: ['إنجليزي', 'فرنسي'] },
    { k: 'math', n: 'قسم الرياضيات', i: '📐', s: ['رياضيات', 'نشاط رياضيات'] },
    { k: 'sci', n: 'قسم العلوم', i: '🔬', s: ['علوم', 'فيزياء', 'كيمياء', 'أحياء'] },
    { k: 'id', n: 'قسم الهوية (العربية والإسلامية والاجتماعيات)', i: '🕌', s: ['عربي', 'إسلامية', 'اجتماعيات', 'اجتماعيات E', 'نور البيان', 'قرآن'] },
    { k: 'ict', n: 'قسم الحاسب والتقنية', i: '💻', s: ['حاسب', 'روبوتكس'] },
    { k: 'pe', n: 'قسم البدنية والفنية', i: '⚽', s: ['بدنية', 'فنية'] }
  ];
  var DAYN = ['', 'الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس'];
  var ttData = null, ttAt = 0, deptCur = '';
  function deptOf(subj) { subj = String(subj || '').trim(); for (var i = 0; i < DEPTS.length; i++) if (DEPTS[i].s.indexOf(subj) >= 0) return DEPTS[i].k; return ''; }
  function buildDepts(j) {
    var T = {};
    (j.sch || []).forEach(function (r) {
      var t = r[0], x = T[t] = T[t] || { t: t, rows: [], subj: {}, cnt: {} };
      x.rows.push({ wd: +r[1], p: +r[2], s: r[3], c: r[4] });
      (x.subj[r[3]] = x.subj[r[3]] || {})[r[4]] = (x.subj[r[3]][r[4]] || 0) + 1;
      var d = deptOf(r[3]); if (d) x.cnt[d] = (x.cnt[d] || 0) + 1;
    });
    var D = {}; DEPTS.forEach(function (d) { D[d.k] = { d: d, tch: [], per: 0, cls: {} }; }); D.other = { d: { k: 'other', n: 'مواد أخرى', i: '📚', s: [] }, tch: [], per: 0, cls: {} };
    Object.keys(T).forEach(function (t) {
      var x = T[t], best = '', bn = 0;
      Object.keys(x.cnt).forEach(function (k) { if (x.cnt[k] > bn) { bn = x.cnt[k]; best = k; } });
      var dk = best || 'other'; x.dept = dk; D[dk].tch.push(x);
      x.rows.forEach(function (r) { D[dk].per++; String(r.c).split(/\s*\/\s*/).forEach(function (c) { D[dk].cls[c.trim()] = 1; }); });
    });
    Object.keys(D).forEach(function (k) { D[k].tch.sort(function (a, b) { return b.rows.length - a.rows.length; }); });
    return D;
  }
  // ---------- جدول الفصول (أسبوعي لكل فصل، مع الطباعة) ----------
  var CTT_DAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس'], cttCur = '';
  function cttClasses(j) {
    var S = {}; j.sch.forEach(function (x) { String(x[4]).split(/\s*\/\s*/).forEach(function (c) { c = c.trim(); if (c) S[c] = 1; }); });
    return Object.keys(S).sort(function (a, b) { return (parseInt(a, 10) - parseInt(b, 10)) || a.localeCompare(b); });
  }
  function cttGrid(j, cls) {
    var G = {}, maxP = 0;
    j.sch.forEach(function (x) {
      var cs = String(x[4]).split(/\s*\/\s*/).map(function (c) { return c.trim(); }); if (cs.indexOf(cls) < 0) return;
      var k = x[1] + '|' + x[2]; (G[k] = G[k] || []).push({ t: x[0], s: x[3], with: cs.length > 1 ? cs.join(' / ') : '' }); if (+x[2] > maxP) maxP = +x[2];
    });
    var n = 0; Object.keys(G).forEach(function (k) { n += G[k].length; });
    return { G: G, maxP: Math.max(maxP, 6), n: n };
  }
  function cttTime(j, cls, p) { if (parseInt(cls, 10) <= 6) return ''; var b = (j.bell || []).filter(function (x) { return String(x.p) === String(p); })[0]; return b ? b.a + '–' + b.b : ''; }
  function viewCtt() {
    h('<button class="back" data-go="#/home">→ الرئيسية</button><h1>🗓️ جدول الفصول</h1><div id="ctb"><div class="loading">جارٍ تحميل الجدول…</div></div>');
    document.body.classList.add('wide');
    var draw = function () {
      var b = document.getElementById('ctb'); if (!b || !ttData) return;
      var j = ttData, L = cttClasses(j); if (!cttCur || L.indexOf(cttCur) < 0) cttCur = L[0] || '';
      var g = cttGrid(j, cttCur), todayWd = j.holiday ? 0 : j.wd, nowM = (function () { var d = rNow(); return d.getHours() * 60 + d.getMinutes(); })();
      var curP = ''; (j.bell || []).forEach(function (x) { var a = String(x.a).split(':'), e = String(x.b).split(':'); if (a.length > 1 && nowM >= +a[0] * 60 + +a[1] && nowM < +e[0] * 60 + +e[1]) curP = String(x.p); });
      var html = '<div class="vtools" style="flex-wrap:wrap;margin-bottom:8px">' + L.map(function (c) { return '<button class="btn small' + (c === cttCur ? '' : ' ghost') + '" data-c="' + esc(c) + '">' + esc(c) + '</button>'; }).join('') + '</div>' +
        '<div class="vtools" style="flex-wrap:wrap;margin-bottom:8px"><button class="btn small ghost" id="ctp">🖨️ طباعة جدول ' + esc(cttCur) + '</button><button class="btn small ghost" id="cta">🖨️ طباعة جداول كل الفصول</button></div>' +
        '<div class="card"><b>فصل ' + esc(cttCur) + '</b> <span class="muted" style="font-size:13px">· ' + g.n + ' حصة في الأسبوع' + (parseInt(cttCur, 10) <= 6 ? ' · ابتدائي (عن بُعد)' : '') + '</span>' +
        '<div class="tscroll" style="overflow-x:auto;margin-top:8px"><table class="vt" style="width:100%;font-size:13px;font-weight:400;border-collapse:collapse;min-width:640px"><thead><tr><th style="padding:6px">اليوم</th>';
      for (var p = 1; p <= g.maxP; p++) html += '<th style="padding:6px">الحصة ' + p + (cttTime(j, cttCur, p) ? '<br><small class="muted" dir="ltr" style="unicode-bidi:isolate">' + esc(cttTime(j, cttCur, p)) + '</small>' : '') + '</th>';
      html += '</tr></thead><tbody>';
      CTT_DAYS.forEach(function (dn, i) {
        var wd = i + 1, today = wd === todayWd;
        html += '<tr' + (today ? ' style="background:#eef7fc"' : '') + '><td style="padding:6px;font-weight:700;white-space:nowrap">' + dn + (today ? ' <span class="chip ok" style="font-size:11px">اليوم</span>' : '') + '</td>';
        for (var p = 1; p <= g.maxP; p++) {
          var L2 = g.G[wd + '|' + p] || [], now = today && curP === String(p);
          html += '<td style="padding:6px;border:1px solid #e3e9ee;vertical-align:top;' + (now ? 'outline:3px solid #8DB56B;' : '') + (L2.length ? '' : 'background:#fafafa;') + '">' + (L2.length ? L2.map(function (x) { return '<b>' + esc(x.s) + '</b><br><span class="muted" style="font-size:12px">أ. ' + esc(x.t) + '</span>' + (x.with ? '<br><small style="color:#8e44ad">مع ' + esc(x.with) + '</small>' : ''); }).join('<hr style="margin:4px 0;border:0;border-top:1px dashed #ccc">') : '<span class="muted">—</span>') + '</td>';
        }
        html += '</tr>';
      });
      html += '</tbody></table></div></div>';
      b.innerHTML = html;
      Array.prototype.forEach.call(b.querySelectorAll('[data-c]'), function (x) { x.onclick = function () { cttCur = x.getAttribute('data-c'); draw(); }; });
      document.getElementById('ctp').onclick = function () { cttPrint(j, [cttCur]); };
      document.getElementById('cta').onclick = function () { cttPrint(j, L); };
    };
    if (ttData && Date.now() - ttAt < 600000) draw();
    api('ttAll', {}, 60000).then(function (j) { ttData = j; ttAt = Date.now(); draw(); }).catch(function (e) { if (e.auth) return logout(true); var b = document.getElementById('ctb'); if (b) b.innerHTML = '<div class="err">' + esc(e.message) + '</div>'; });
  }
  function cttPrint(j, classes) {
    var w = window.open('', '_blank'); if (!w) return toast('اسمح بالنوافذ المنبثقة للطباعة', 6000);
    var base = location.href.split('#')[0].split('?')[0].replace(/[^\/]*$/, '');
    var body = classes.map(function (cls) {
      var g = cttGrid(j, cls), rows = '';
      var head = '<tr><th>اليوم</th>'; for (var p = 1; p <= g.maxP; p++) head += '<th>الحصة ' + p + (cttTime(j, cls, p) ? '<br><small dir="ltr" style="unicode-bidi:isolate">' + esc(cttTime(j, cls, p)) + '</small>' : '') + '</th>'; head += '</tr>';
      CTT_DAYS.forEach(function (dn, i) {
        rows += '<tr><td class="d">' + dn + '</td>';
        for (var p = 1; p <= g.maxP; p++) { var L2 = g.G[(i + 1) + '|' + p] || []; rows += '<td>' + L2.map(function (x) { return '<b>' + esc(x.s) + '</b><br><span>' + esc(x.t) + '</span>'; }).join('<hr>') + '</td>'; }
        rows += '</tr>';
      });
      return '<div class="pg"><div class="hd"><img src="' + logoData(base) + '" alt=""><div><div class="ar">مدارس الأمجاد العالمية – قسم البنين</div><div class="en"><span class="box">AL-AMJAD</span> AL-AMJAD INTERNATIONAL SCHOOLS</div><div class="tg">Learning for the life</div></div><div style="margin-inline-start:auto;font-size:12px;color:#3d6b22;font-weight:bold">وكالة شؤون الطلاب<br>العام الدراسي 2026 – 2027</div></div>' +
        '<h1>الجدول الدراسي – فصل ' + esc(cls) + '</h1><div class="sub">' + g.n + ' حصة في الأسبوع' + (parseInt(cls, 10) <= 6 ? ' · ابتدائي (عن بُعد)' : '') + '</div><table>' + head + rows + '</table></div>';
    }).join('');
    w.document.write('<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>جدول الفصول</title><style>@page{size:A4 landscape;margin:10mm}body{font-family:Tahoma,Arial,sans-serif;color:#1f2a33;margin:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}.pg{page-break-after:always}.pg:last-child{page-break-after:auto}' +
      '.hd{display:flex;align-items:center;gap:12px;border-bottom:3px solid #1A9BD7;padding-bottom:8px}.hd img{width:60px;height:60px;object-fit:contain}.ar{color:#1A9BD7;font-weight:bold;font-size:18px}.en{color:#1A9BD7;font-size:11px;font-family:Arial}.box{background:#8DB56B;color:#fff;font-weight:bold;padding:1px 6px;border-radius:3px}.tg{color:#8DB56B;font-style:italic;font-family:Arial;font-size:11px}' +
      'h1{text-align:center;color:#0b4f72;font-size:22px;margin:12px 0 2px}.sub{text-align:center;font-size:12px;margin-bottom:10px;color:#555}table{border-collapse:collapse;width:100%;table-layout:fixed}td,th{border:1px solid #9aa;padding:7px 4px;font-size:12.5px;text-align:center;vertical-align:middle;height:58px}th{background:#8DB56B;color:#fff;height:auto}td.d{background:#eef5e7;font-weight:bold}td span{font-size:11px;color:#555}hr{border:0;border-top:1px dashed #aaa;margin:3px 0}</style></head><body>' + body + '</body></html>');
    w.document.close(); setTimeout(function () { try { w.focus(); w.print(); } catch (e) {} }, 1200);
  }
  // ---------- بصمة المعلمين (جهاز ZKTeco) ----------
  var bioDate = '';
  function viewBio() {
    h('<button class="back" data-go="#/home">→ الرئيسية</button><h1>🖐️ بصمة المعلمين</h1><div id="bib"><div class="loading">جارٍ تحميل البصمات…</div></div>');
    document.body.classList.add('wide');
    var waited = false;
    bioWant(true);
    var load = function () {
      api('bioDay', { date: bioDate }, 60000).then(draw).catch(function (e) { if (e.auth) return logout(true); var b = document.getElementById('bib'); if (b) b.innerHTML = '<div class="err">' + esc(e.message) + '</div>'; });
    };
    var draw = function (j) {
      var b = document.getElementById('bib'); if (!b) return;
      bioDate = j.date;
      var L = j.list || [], cnt = { on: 0, late: 0, none: 0, early: 0 };
      L.forEach(function (x) { if (!x.in) cnt.none++; else if (x.late) cnt.late++; else cnt.on++; if (x.early) cnt.early++; });
      var last = j.last || {}, ago = j.ago, sync;
      var pend = !waited && j.date === j.today && ago != null && ago >= 2;   // طُلبت مزامنة: نعيد التحميل بعد دقيقة ونصف
      if (pend) { waited = true; setTimeout(function () { if (document.getElementById('bib') && /#\/bio/.test(location.hash)) load(); }, 90000); }
      if (!last.at) sync = '<span class="chip bad">لم يصل شيء من جهاز البصمة بعد</span> <span class="muted" style="font-size:13px">شغّل برنامج الربط على كمبيوتر المدرسة</span>';
      else sync = '<span class="chip ' + (ago != null && ago <= 15 ? 'ok' : 'warn') + '">آخر مزامنة: ' + esc(last.at) + (ago != null ? ' (قبل ' + ago + ' دقيقة)' : '') + '</span>' + (last.err ? ' <span class="chip bad" title="' + esc(last.err) + '">تعذّر الاتصال بالجهاز في آخر محاولة</span>' : '') + (last.devTime ? ' <span class="muted" style="font-size:12px">ساعة الجهاز: ' + esc(last.devTime) + '</span>' : '');
      if (pend) sync += ' <span class="chip">⏳ طُلبت مزامنة الآن من جهاز البصمة، تتحدث الصفحة وحدها خلال دقيقة ونصف</span>';
      var html = '<div class="card" style="display:flex;flex-wrap:wrap;gap:10px;align-items:center">' +
        '<label style="display:flex;gap:6px;align-items:center">اليوم: <input type="date" id="bid" value="' + esc(j.date) + '" max="' + esc(j.today) + '"></label>' +
        '<span class="muted" style="font-size:13px">الدوام ' + esc(j.cfg.start) + ' – ' + esc(j.cfg.end) + (j.cfg.grace ? ' · مهلة ' + j.cfg.grace + ' د' : '') + '</span>' +
        '<button class="btn small ghost" id="bir">↻ تحديث</button><div style="flex-basis:100%"></div>' + sync + '</div>' +
        '<div class="kpis" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px;margin:10px 0">' +
        [['في الوقت', cnt.on, '#3d6b22'], ['متأخر', cnt.late, '#b9770e'], ['لم يبصم', cnt.none, '#c0392b'], ['خرج مبكراً', cnt.early, '#8e44ad']].map(function (k) { return '<div class="card" style="text-align:center;margin:0"><div style="font-size:26px;font-weight:800;color:' + k[2] + '">' + k[1] + '</div><div class="muted" style="font-size:13px">' + k[0] + '</div></div>'; }).join('') + '</div>';
      if ((j.unmapped || []).length) {
        var opts = '<option value="">— اختر المعلم —</option>' + (j.teachers || []).map(function (t) { return '<option>' + esc(t) + '</option>'; }).join('') + '<option>غير معلم</option>';
        html += '<div class="card" style="border-inline-start:5px solid #b9770e"><b>بصمات لم تُربط بمعلم (' + j.unmapped.length + ')</b><div class="muted" style="font-size:13px;margin:4px 0 8px">اختر صاحب كل رقم بصمة مرة واحدة، وتُحسب بصماته تلقائياً بعد ذلك. اختر «غير معلم» للإداريين والعمال والحراس ليختفوا من التقرير.</div>' +
          j.unmapped.map(function (u) { return '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:6px 0"><span class="chip">رقم ' + esc(u.id) + '</span><span>' + esc(u.dev || 'بلا اسم في الجهاز') + '</span><select data-bm="' + esc(u.id) + '">' + opts + '</select></div>'; }).join('') + '</div>';
      }
      html += '<div class="card"><div class="tscroll" style="overflow-x:auto"><table class="vt" style="width:100%;border-collapse:collapse;font-size:14px;min-width:560px"><thead><tr><th style="padding:6px">المعلم</th><th>الدخول</th><th>الخروج</th><th>التأخر</th><th>الخروج المبكر</th><th>الحالة</th></tr></thead><tbody>' +
        L.map(function (x) {
          var c = !x.in ? '#c0392b' : x.late ? '#b9770e' : '#3d6b22';
          return '<tr style="border-top:1px solid #e3e9ee"><td style="padding:6px;font-weight:600">' + esc(x.t) + '</td><td dir="ltr" style="text-align:center">' + esc(x.in || '—') + '</td><td dir="ltr" style="text-align:center">' + esc(x.out || '—') + '</td><td style="text-align:center">' + (x.late ? x.late + ' د' : '—') + '</td><td style="text-align:center">' + (x.early ? x.early + ' د' : '—') + '</td><td style="color:' + c + ';font-weight:700">' + esc(x.st) + '</td></tr>';
        }).join('') + '</tbody></table></div></div>';
      if ((j.maps || []).length) html += '<details class="card"><summary><b>ربط أرقام البصمة بالمعلمين (' + j.maps.length + ')</b></summary><div style="margin-top:8px">' +
        j.maps.map(function (u) { var o = '<option value="">— غير مربوط —</option>' + (j.teachers || []).map(function (t) { return '<option' + (t === u.t ? ' selected' : '') + '>' + esc(t) + '</option>'; }).join('') + '<option' + (u.t === 'غير معلم' ? ' selected' : '') + '>غير معلم</option>'; return '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:6px 0"><span class="chip">رقم ' + esc(u.id) + '</span><span style="min-width:120px">' + esc(u.dev || '') + '</span><select data-bm="' + esc(u.id) + '">' + o + '</select></div>'; }).join('') + '</div></details>';
      b.innerHTML = html;
      document.getElementById('bid').onchange = function () { bioDate = this.value; b.innerHTML = '<div class="loading">جارٍ التحميل…</div>'; load(); };
      document.getElementById('bir').onclick = function () { load(); };
      Array.prototype.forEach.call(b.querySelectorAll('select[data-bm]'), function (sel) {
        sel.onchange = function () {
          sel.disabled = true;
          api('bioMapSet', { id: sel.getAttribute('data-bm'), t: sel.value }).then(function () { toast('تم الربط ✓'); load(); }).catch(function (e) { sel.disabled = false; toast(e.message, 6000); });
        };
      });
    };
    load();
  }
  function viewDepts() {
    var back = '<button class="back" data-go="#/home">→ الرئيسية</button>';
    h(back + '<h1>🏫 الأقسام العلمية</h1><div id="dpb"><div class="loading">جارٍ تحميل الجدول…</div></div>');
    document.body.classList.add('wide');
    if (ttData && Date.now() - ttAt < 600000) renderDepts();
    api('ttAll', {}, 60000).then(function (j) { ttData = j; ttAt = Date.now(); renderDepts(); }).catch(function (e) { var b = document.getElementById('dpb'); if (b) b.innerHTML = '<div class="err">' + esc(e.message) + '</div>'; });
  }
  function renderDepts() {
    var b = document.getElementById('dpb'); if (!b || !ttData) return;
    var j = ttData, D = buildDepts(j), me = String((state.user || {}).name || '').trim();
    var keys = DEPTS.map(function (d) { return d.k; }).concat(D.other.tch.length ? ['other'] : []).filter(function (k) { return D[k].tch.length; });
    if (!deptCur || keys.indexOf(deptCur) < 0) { deptCur = keys[0]; keys.forEach(function (k) { if (D[k].tch.some(function (x) { return x.t === me; })) deptCur = k; }); }
    var n = riyadhMins(), bell = {}; (j.bell || []).forEach(function (x) { bell[String(x.p)] = x; });
    var curOf = function (c) { var cp = ''; ((j.bells && j.bells[stageOf(c)]) || j.bell || []).forEach(function (x) { var a = hm2m(x.a), e = hm2m(x.b); if (/^\d+$/.test(String(x.p)) && a <= n && n < e) cp = String(x.p); }); return cp; };
    var maxP = 0; (j.sch || []).forEach(function (r) { if (+r[2] > maxP) maxP = +r[2]; });
    var X = D[deptCur], d = X.d;
    var subjPer = {}; X.tch.forEach(function (t) { t.rows.forEach(function (r) { subjPer[r.s] = (subjPer[r.s] || 0) + 1; }); });
    var html = '<div class="dptabs">' + keys.map(function (k) { return '<button class="btn small' + (k === deptCur ? '' : ' ghost') + '" data-dp="' + k + '">' + D[k].d.i + ' ' + esc(D[k].d.n.replace(/\s*\(.*\)$/, '')) + ' <small>(' + D[k].tch.length + ')</small></button>'; }).join('') + '</div>';
    html += '<div class="card dphead"><b>' + d.i + ' ' + esc(d.n) + '</b><div class="kpis" style="margin-top:8px">' +
      '<div class="kpi"><b>' + X.tch.length + '</b><span>معلم</span></div><div class="kpi"><b>' + X.per + '</b><span>حصة أسبوعياً</span></div>' +
      '<div class="kpi"><b>' + Object.keys(subjPer).length + '</b><span>مادة</span></div><div class="kpi"><b>' + Object.keys(X.cls).length + '</b><span>فصل</span></div></div>' +
      '<div class="dpsubj">' + Object.keys(subjPer).sort(function (a, c) { return subjPer[c] - subjPer[a]; }).map(function (s) { return '<span class="chip">' + esc(s) + ' · ' + subjPer[s] + '</span>'; }).join(' ') + '</div></div>';
    html += '<div class="dpg">' + X.tch.map(function (t) {
      var today = j.holiday ? [] : t.rows.filter(function (r) { return r.wd === j.wd; }).sort(function (a, c) { return a.p - c.p; });
      var subj = Object.keys(t.subj).map(function (s) { var cl = Object.keys(t.subj[s]); return '<div class="dps"><b>' + esc(s) + '</b> <small class="muted">' + cl.map(esc).join('، ') + '</small></div>'; }).join('');
      var grid = '<table class="dptt"><tr><th></th>' + [1, 2, 3, 4, 5, 6, 7].slice(0, maxP).map(function (p) { return '<th>' + p + '</th>'; }).join('') + '</tr>' +
        [1, 2, 3, 4, 5].map(function (wd) {
          return '<tr' + (wd === j.wd && !j.holiday ? ' class="td"' : '') + '><th>' + DAYN[wd] + '</th>' + [1, 2, 3, 4, 5, 6, 7].slice(0, maxP).map(function (p) {
            var r = t.rows.filter(function (y) { return y.wd === wd && y.p === p; })[0];
            var on = r && wd === j.wd && String(p) === curOf(r.c) && !j.holiday;
            return '<td class="' + (r ? 'f' : '') + (on ? ' on' : '') + '" title="' + (r ? esc(r.s + ' – ' + r.c) : '') + '">' + (r ? esc(r.c) : '') + '</td>';
          }).join('') + '</tr>';
        }).join('') + '</table>';
      var nowR = today.filter(function (r) { return String(r.p) === curOf(r.c); })[0];
      return '<div class="card dpt' + (t.t === me ? ' me' : '') + '"><div class="dpth"><b>أ. ' + esc(t.t) + '</b><span class="chip">' + t.rows.length + ' حصة/أسبوع</span></div>' + subj +
        '<div class="dptoday">' + (j.holiday ? 'اليوم إجازة' : nowR ? '📍 الآن: الحصة ' + nowR.p + ' – ' + esc(nowR.s) + ' – فصل ' + esc(nowR.c) : today.length ? 'اليوم: ' + today.map(function (r) { return 'ح' + r.p + ' ' + esc(r.c); }).join(' · ') : 'لا حصص له اليوم') + '</div>' +
        '<details><summary>الجدول الأسبوعي</summary>' + grid + '</details></div>';
    }).join('') + '</div>';
    html += '<div class="muted" style="font-size:12.5px;margin-top:8px">يُنسب المعلم للقسم الذي يدرّس فيه أكثر حصصه، وتظهر كل مواده تحت اسمه. المصدر: جدول المعلمين المعتمد.</div>';
    b.innerHTML = html;
    b.querySelectorAll('[data-dp]').forEach(function (x) { x.onclick = function () { deptCur = x.dataset.dp; renderDepts(); }; });
  }
  // ---------- الإدارة: التوقيت (شتوي / صيفي / طوارئ) ----------
  var bellD = null, bellEdit = '';
  function viewBells() {
    var back = '<button class="back" data-go="#/home">→ الرئيسية</button>';
    h(back + '<h1>⏰ التوقيت الزمني للحصص</h1><div id="blb"><div class="loading">جارٍ التحميل…</div></div>');
    api('bellGet', {}, 60000).then(function (j) { bellD = j; drawBells(); }).catch(function (e) { var b = document.getElementById('blb'); if (b) b.innerHTML = '<div class="err">' + esc(e.message) + '</div>'; });
  }
  function drawBells() {
    var b = document.getElementById('blb'); if (!b || !bellD) return;
    var j = bellD, mgr = (menu().subs || /admin|director|supervisor/.test(((state.user || {}).roles || []).join(',')));
    var DESC = { 'شتوي': 'التوقيت الشتوي المعتاد', 'صيفي': 'يبدأ 6:30 · الحصة ساعة · فسحة نصف ساعة بعد الثالثة', 'طوارئ': 'الابتدائي عن بُعد (كلاسيرا) · المتوسط والثانوي حضوري' };
    var html = '<div class="card"><b>التوقيت المعمول به الآن</b><div class="bmodes">' + j.modes.map(function (m) {
      return '<button class="bmode' + (m === j.mode ? ' on' : '') + '" data-mode="' + esc(m) + '"' + (mgr ? '' : ' disabled') + '><b>' + (m === 'شتوي' ? '❄️' : m === 'صيفي' ? '☀️' : '🚨') + ' التوقيت ' + (m === 'طوارئ' ? 'الطارئ' : 'ال' + esc(m)) + '</b><small>' + esc(DESC[m] || '') + '</small>' + (m === j.mode ? '<i>✓ المعمول به</i>' : '') + '</button>';
    }).join('') + '</div><div class="muted" style="font-size:12.5px">في الشتوي والصيفي: يومَي الأربعاء والخميس تنقص كل حصة بعد الفسحة 10 دقائق تلقائياً. يتغير التوقيت في التطبيق كله فوراً (شاشة العمليات، يومي، المهام، الاستئذان، الرصد).</div></div>';
    var today = j.today || {}, same = JSON.stringify(today.p) === JSON.stringify(today.s);
    var tbl = function (arr) { return '<table class="btbl"><tr><th>الحصة</th><th>من</th><th>إلى</th><th>المدة</th></tr>' + (arr || []).map(function (x) { var d = hm2m(x.b) - hm2m(x.a); return '<tr' + (/^\d+$/.test(x.p) ? '' : ' class="brk"') + '><td>' + (/^\d+$/.test(x.p) ? 'الحصة ' + esc(x.p) : esc(x.p)) + '</td><td>' + esc(x.a) + '</td><td>' + esc(x.b) + '</td><td>' + d + ' د</td></tr>'; }).join('') + '</table>'; };
    html += '<div class="card"><b>📅 توقيت اليوم (' + esc(j.mode) + ')</b>' + (same ? tbl(today.s) : '<div class="bcols"><div><div class="bst">المتوسط والثانوي</div>' + tbl(today.s) + '</div><div><div class="bst">الابتدائي</div>' + tbl(today.p) + '</div></div>') + '</div>';
    // الجداول الثلاثة
    j.modes.forEach(function (m) {
      var rows = j.rows.filter(function (r) { return r.m === m; }), stages = [];
      rows.forEach(function (r) { if (stages.indexOf(r.st) < 0) stages.push(r.st); });
      var ed = bellEdit === m;
      html += '<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap"><b>' + (m === 'شتوي' ? '❄️' : m === 'صيفي' ? '☀️' : '🚨') + ' التوقيت ' + (m === 'طوارئ' ? 'الطارئ' : 'ال' + esc(m)) + (m === j.mode ? ' <span class="chip ok">المعمول به</span>' : '') + '</b>' +
        (mgr ? (ed ? '<span><button class="btn small" data-bsave="' + esc(m) + '">💾 حفظ</button> <button class="btn small ghost" data-bcancel="1">إلغاء</button></span>' : '<button class="btn small ghost" data-bedit="' + esc(m) + '">✏️ تعديل الأوقات</button>') : '') + '</div>';
      html += '<div class="bcols">' + stages.map(function (st) {
        var rs = rows.filter(function (r) { return r.st === st; });
        return '<div>' + (stages.length > 1 || st !== 'الكل' ? '<div class="bst">' + esc(st === 'الكل' ? 'جميع المراحل' : st) + '</div>' : '') + '<table class="btbl"><tr><th>الحصة</th><th>من</th><th>إلى</th></tr>' + rs.map(function (r) {
          var k = j.rows.indexOf(r);
          return '<tr' + (/^\d+$/.test(r.p) ? '' : ' class="brk"') + '><td>' + (/^\d+$/.test(r.p) ? 'الحصة ' + esc(r.p) : esc(r.p)) + '</td>' +
            (ed ? '<td><input class="bin" data-k="' + k + '" data-f="a" value="' + esc(r.a) + '" inputmode="numeric"></td><td><input class="bin" data-k="' + k + '" data-f="b" value="' + esc(r.b) + '" inputmode="numeric"></td>' : '<td>' + esc(r.a) + '</td><td>' + esc(r.b) + '</td>') + '</tr>';
        }).join('') + '</table></div>';
      }).join('') + '</div>' + (m !== 'طوارئ' ? '<div class="muted" style="font-size:12px;margin-top:4px">الأربعاء والخميس: كل حصة بعد الفسحة أقصر 10 دقائق (تُحسب تلقائياً).</div>' : '') + '</div>';
    });
    if (j.url) html += '<div class="muted" style="font-size:12.5px">يمكن أيضاً تعديل الأوقات أو إضافة صفوف من ورقة <a href="' + esc(j.url) + '" target="_blank" rel="noopener">«جداول التوقيت»</a>.</div>';
    b.innerHTML = html;
    b.querySelectorAll('[data-mode]').forEach(function (x) {
      x.onclick = function () {
        var m = x.dataset.mode; if (m === j.mode) return;
        if (!confirm('تغيير التوقيت المعمول به إلى «' + m + '»؟ سيتغير في التطبيق لجميع المستخدمين.')) return;
        x.disabled = true; api('bellSet', { mode: m }, 60000).then(function (r) { bellD = r; opsData = null; ttData = null; drawBells(); toast('✓ صار التوقيت المعمول به: ' + m); }).catch(function (e) { x.disabled = false; toast(e.message, 6000); });
      };
    });
    b.querySelectorAll('[data-bedit]').forEach(function (x) { x.onclick = function () { bellEdit = x.dataset.bedit; drawBells(); }; });
    b.querySelectorAll('[data-bcancel]').forEach(function (x) { x.onclick = function () { bellEdit = ''; drawBells(); }; });
    b.querySelectorAll('[data-bsave]').forEach(function (x) {
      x.onclick = function () {
        var rows = j.rows.map(function (r) { return { m: r.m, st: r.st, p: r.p, a: r.a, b: r.b }; });
        b.querySelectorAll('.bin').forEach(function (inp) { rows[+inp.dataset.k][inp.dataset.f] = inp.value.trim().replace(/[٠-٩]/g, function (d) { return '٠١٢٣٤٥٦٧٨٩'.indexOf(d); }).replace(/[.٫]/g, ':'); });
        x.disabled = true; api('bellSet', { rows: rows }, 60000).then(function (r) { bellD = r; bellEdit = ''; opsData = null; ttData = null; drawBells(); toast('✓ حُفظت الأوقات'); }).catch(function (e) { x.disabled = false; toast(e.message, 7000); });
      };
    });
  }
  // ---------- متابعة النظافة: جولات يومية وأسبوعية وشهرية مع صور وفيديو (شاهد 4-2-1-3) ----------
  var CLN = { data: null, tab: 'new', type: 'يومية', area: '', vals: {}, files: [], note: '', last: null, busy: false };
  function viewClean() {
    var back = '<button class="back" data-go="#/home">→ الرئيسية</button>';
    h(back + '<h1>🧹 متابعة النظافة</h1><div id="clb"><div class="loading">جارٍ التحميل…</div></div>');
    api('clnGet', {}, 60000).then(function (j) { CLN.data = j; drawClean(); }).catch(function (e) { var b = document.getElementById('clb'); if (b) b.innerHTML = '<div class="err">' + esc(e.message) + '</div>'; });
  }
  function clnItemsOf(type) { var I = (CLN.data || {}).items || {}; return type === 'شهرية' ? (I['يومية'] || []).concat(I['أسبوعية'] || [], I['شهرية'] || []) : type === 'أسبوعية' ? (I['يومية'] || []).concat(I['أسبوعية'] || []) : (I['يومية'] || []); }
  function clnWaText(o) {
    var bad = (o.items || []).filter(function (x) { return x.v < 2; });
    return '🧹 *متابعة نظافة ' + (o.type === 'يومية' ? 'يومية' : o.type) + '* – مدارس الأمجاد العالمية (بنين)\n' +
      'المنطقة: ' + o.area + '\nالعامل: ' + o.w + '\nالتاريخ: ' + o.date + ' ' + (o.time || '') + '\nالنتيجة: *' + o.pct + '% – ' + o.grade + '*\n' +
      (bad.length ? '\n*بنود تحتاج معالجة:*\n' + bad.map(function (x) { return (x.v === 0 ? '✗ ' : '⚠ ') + x.i; }).join('\n') + '\n' : '\nجميع البنود نظيفة ✓\n') +
      (o.note ? '\nملاحظات: ' + o.note + '\n' : '') + ((o.att || []).length ? '\nالصور والفيديو:\n' + o.att.map(function (a) { return a.url; }).join('\n') + '\n' : '') +
      (o.pdf ? '\nالتقرير: ' + o.pdf + '\n' : '') + '\nنأمل المتابعة والمعالجة، وشكراً لكم.';
  }
  function clnWaUrl(o, wa) { return 'https://wa.me/' + (wa || '966532652549') + '?text=' + encodeURIComponent(clnWaText(o)); }
  function drawClean() {
    var b = document.getElementById('clb'), j = CLN.data; if (!b || !j) return;
    var today = todayISO(), sup = (j.areas[0] || {}).sup || 'حمادة', wa = (j.areas[0] || {}).wa || '966532652549';
    var html = '<div class="card clnhd"><div><b>المشرف على عمال النظافة: ' + esc(sup) + '</b> <a class="btn small ghost" href="https://wa.me/' + esc(wa) + '" target="_blank" rel="noopener">💬 واتساب</a></div>' +
      '<div class="muted" style="font-size:12.5px;margin-top:4px">كل جولة تُحفظ تقريراً PDF مع الصور والفيديو في مجلد الشاهد <a href="' + esc(j.evid) + '" target="_blank" rel="noopener">4-2-1-3 نظافة المبنى ومرافقه</a> (هيئة التقويم – المجال 4).</div></div>';
    html += '<div class="cltabs">' + [['new', '➕ جولة جديدة'], ['log', '📋 السجل'], ['rep', '📊 التقارير الدورية']].map(function (t) { return '<button class="btn small' + (CLN.tab === t[0] ? '' : ' ghost') + '" data-ctab="' + t[0] + '">' + t[1] + '</button>'; }).join('') + '</div>';
    if (CLN.tab === 'new') html += clnNewHtml(j, today);
    else if (CLN.tab === 'log') html += clnLogHtml(j);
    else html += clnRepHtml(j);
    b.innerHTML = html;
    b.querySelectorAll('[data-ctab]').forEach(function (x) { x.onclick = function () { CLN.tab = x.dataset.ctab; drawClean(); }; });
    if (CLN.tab === 'new') bindCleanNew(b, j);
    if (CLN.tab === 'rep') bindCleanRep(b, j);
    if (CLN.tab === 'log') b.querySelectorAll('[data-clf]').forEach(function (x) { x.onchange = function () { CLN[x.dataset.clf] = x.value; drawClean(); }; });
  }
  function clnNewHtml(j, today) {
    if (CLN.last) {
      var o = CLN.last, wa = o.wa || (j.areas[0] || {}).wa;
      return '<div class="card clres"><div class="clpct ' + (o.pct >= 75 ? 'ok' : o.pct >= 60 ? 'mid' : 'bad') + '">' + o.pct + '%</div><b>' + esc(o.grade) + ' – ' + esc(o.area) + ' (' + esc(o.w) + ')</b>' +
        '<div class="muted" style="font-size:13px">حُفظت الجولة رقم ' + esc(o.no) + ' مع ' + (o.att || []).length + ' مرفق في مجلد الشاهد.</div>' +
        '<div class="vbtns" style="gap:6px;flex-wrap:wrap;margin-top:10px"><a class="btn" href="' + esc(clnWaUrl(o, wa)) + '" target="_blank" rel="noopener">📲 إرسال للمشرف ' + esc(o.sup || 'حمادة') + ' واتساب</a>' +
        '<a class="btn ghost" href="' + esc(o.pdf) + '" target="_blank" rel="noopener">📄 التقرير PDF</a><a class="btn ghost" href="' + esc(o.folder) + '" target="_blank" rel="noopener">📁 مجلد الشواهد</a>' +
        '<button class="btn ghost" id="clagain">➕ جولة أخرى</button></div></div>';
    }
    var done = {}; (j.rows || []).forEach(function (r) { if (r.date === today && r.type === CLN.type && !done[r.area]) done[r.area] = r; });
    var html = '<div class="card"><b>نوع المتابعة</b><div class="cltypes">' + ['يومية', 'أسبوعية', 'شهرية'].map(function (t) {
      return '<button class="cltype' + (CLN.type === t ? ' on' : '') + '" data-ctype="' + t + '">' + (t === 'يومية' ? '📅 جولة يومية' : t === 'أسبوعية' ? '🗓️ متابعة أسبوعية' : '📆 متابعة شهرية') + '<small>' + clnItemsOf(t).length + ' بند</small></button>';
    }).join('') + '</div></div>';
    html += '<div class="card"><b>المنطقة والعامل المسؤول</b><div class="clareas">' + j.areas.map(function (a) {
      var d = done[a.a];
      return '<button class="clarea' + (CLN.area === a.a ? ' on' : '') + (d ? ' done' : '') + '" data-carea="' + esc(a.a) + '"><b>' + esc(a.a) + '</b><span>👷 ' + esc(a.w) + '</span>' + (d ? '<small>✓ اليوم ' + d.pct + '%</small>' : '<small>لم تُتابع ' + (CLN.type === 'يومية' ? 'اليوم' : '') + '</small>') + '</button>';
    }).join('') + '</div></div>';
    if (!CLN.area) return html + '<div class="infoline">اختر المنطقة لبدء الجولة.</div>';
    var items = clnItemsOf(CLN.type);
    html += '<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap"><b>بنود ' + esc(CLN.type === 'يومية' ? 'الجولة اليومية' : 'المتابعة ال' + CLN.type) + ' – ' + esc(CLN.area) + '</b><button class="btn small ghost" id="clall">✓ الكل نظيف</button></div>' +
      items.map(function (it, i) {
        var v = CLN.vals[it];
        return '<div class="clitem"><span>' + (i + 1) + '. ' + esc(it) + '</span><span class="clbtns">' +
          [[2, '✓ نظيف', 'ok'], [1, '⚠ يحتاج تحسين', 'mid'], [0, '✗ غير نظيف', 'bad']].map(function (o) { return '<button class="clv ' + o[2] + (v === o[0] ? ' on' : '') + '" data-ci="' + i + '" data-cv="' + o[0] + '">' + o[1] + '</button>'; }).join('') + '</span></div>';
      }).join('') + '</div>';
    html += '<div class="card"><b>📷 صور وفيديو (شاهد)</b><div class="muted" style="font-size:12.5px">التقط صوراً قبل/بعد أو فيديو قصيراً للمنطقة. تُضغط الصور تلقائياً، والفيديو حتى 25 ميغابايت.</div>' +
      '<label class="btn ghost small" style="margin-top:8px;display:inline-block">➕ إضافة صور أو فيديو<input type="file" id="clfile" accept="image/*,video/*" multiple style="display:none"></label>' +
      '<div class="clfiles">' + CLN.files.map(function (f, i) { return '<div class="clf">' + (f.kind === 'image' ? '<img src="' + f.prev + '">' : '<div class="clvid">🎬<small>' + Math.round(f.size / 1048576 * 10) / 10 + ' م.ب</small></div>') + '<button data-cdel="' + i + '" aria-label="حذف">✕</button>' + (f.st ? '<i>' + esc(f.st) + '</i>' : '') + '</div>'; }).join('') + '</div>' +
      '<label>ملاحظات (اختياري)<textarea id="clnote" rows="2" placeholder="مثال: دورة مياه الدور الثاني تحتاج تعقيم">' + esc(CLN.note) + '</textarea></label></div>';
    var rated = items.filter(function (it) { return CLN.vals[it] !== undefined; }).length;
    var pts = items.reduce(function (m, it) { return m + (CLN.vals[it] !== undefined ? CLN.vals[it] : 0); }, 0), pct = rated ? Math.round(100 * pts / (rated * 2)) : 0;
    html += '<div class="card clsave"><div>قيّمت <b>' + rated + '</b> من ' + items.length + ' بند' + (rated ? ' · النتيجة التقديرية <b>' + pct + '%</b>' : '') + '</div><button class="btn" id="clsave"' + (rated && !CLN.busy ? '' : ' disabled') + '>' + (CLN.busy ? '⏳ جارٍ الحفظ…' : '💾 حفظ الجولة وإنشاء التقرير') + '</button></div>';
    return html;
  }
  function clnShrink(file) {
    return new Promise(function (res, rej) {
      var r = new FileReader();
      r.onload = function () {
        var img = new Image();
        img.onload = function () {
          var mx = 1600, w = img.width, hh = img.height, k = Math.min(1, mx / Math.max(w, hh));
          var c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(hh * k);
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          var d = c.toDataURL('image/jpeg', 0.8); res({ b64: d.split(',')[1], mime: 'image/jpeg', prev: c.toDataURL('image/jpeg', 0.4) });
        };
        img.onerror = function () { rej(new Error('تعذر قراءة الصورة')); };
        img.src = r.result;
      };
      r.onerror = function () { rej(new Error('تعذر قراءة الملف')); };
      r.readAsDataURL(file);
    });
  }
  function clnB64(file) { return new Promise(function (res, rej) { var r = new FileReader(); r.onload = function () { res(String(r.result).split(',')[1]); }; r.onerror = function () { rej(new Error('تعذر قراءة الملف')); }; r.readAsDataURL(file); }); }
  function bindCleanNew(b, j) {
    var g = function (id) { return document.getElementById(id); };
    if (g('clagain')) { g('clagain').onclick = function () { CLN.last = null; CLN.area = ''; CLN.vals = {}; CLN.files = []; CLN.note = ''; drawClean(); }; return; }
    b.querySelectorAll('[data-ctype]').forEach(function (x) { x.onclick = function () { CLN.type = x.dataset.ctype; CLN.vals = {}; drawClean(); }; });
    b.querySelectorAll('[data-carea]').forEach(function (x) { x.onclick = function () { if (CLN.area !== x.dataset.carea) { CLN.vals = {}; CLN.files = []; CLN.note = ''; } CLN.area = x.dataset.carea; drawClean(); var c = b.querySelector('.clitem'); if (c) c.scrollIntoView({ block: 'center', behavior: 'smooth' }); }; });
    var items = clnItemsOf(CLN.type);
    var keepNote = function () { var n = g('clnote'); if (n) CLN.note = n.value; };
    b.querySelectorAll('[data-ci]').forEach(function (x) { x.onclick = function () { keepNote(); CLN.vals[items[+x.dataset.ci]] = +x.dataset.cv; var y = window.scrollY; drawClean(); window.scrollTo(0, y); }; });
    if (g('clall')) g('clall').onclick = function () { keepNote(); items.forEach(function (it) { CLN.vals[it] = 2; }); var y = window.scrollY; drawClean(); window.scrollTo(0, y); };
    b.querySelectorAll('[data-cdel]').forEach(function (x) { x.onclick = function () { keepNote(); CLN.files.splice(+x.dataset.cdel, 1); var y = window.scrollY; drawClean(); window.scrollTo(0, y); }; });
    if (g('clfile')) g('clfile').onchange = function () {
      keepNote(); var fl = Array.prototype.slice.call(this.files || []);
      Promise.all(fl.map(function (f) {
        if (/^image\//.test(f.type)) return clnShrink(f).then(function (r) { return { kind: 'image', mime: r.mime, b64: r.b64, prev: r.prev, size: r.b64.length * 0.75, name: f.name.replace(/\.\w+$/, '') + '.jpg' }; });
        if (/^video\//.test(f.type)) { if (f.size > 25 * 1048576) { toast('الفيديو ' + f.name + ' أكبر من 25 ميغابايت – صوّر مقطعاً أقصر', 6000); return null; } return { kind: 'video', mime: f.type, file: f, size: f.size, name: f.name }; }
        return null;
      })).then(function (arr) { arr.forEach(function (x) { if (x) CLN.files.push(x); }); var y = window.scrollY; drawClean(); window.scrollTo(0, y); }).catch(function (e) { toast(e.message, 5000); });
    };
    if (g('clsave')) g('clsave').onclick = function () {
      keepNote(); if (CLN.busy) return; CLN.busy = true; drawClean();
      var att = [], i = 0, area = CLN.area, type = CLN.type, date = todayISO();
      var next = function () {
        if (i >= CLN.files.length) return Promise.resolve();
        var f = CLN.files[i]; f.st = '⏳ رفع ' + (i + 1) + '/' + CLN.files.length; drawClean();
        return (f.b64 ? Promise.resolve(f.b64) : clnB64(f.file)).then(function (b64) {
          return api('clnUpload', { type: type, area: area, date: date, mime: f.mime, name: area + ' – ' + date + ' – ' + (i + 1) + (f.kind === 'video' ? '' : '.jpg'), b64: b64 }, 300000);
        }).then(function (r) { att.push(r); f.st = '✓'; i++; return next(); });
      };
      next().then(function () {
        return api('clnSave', { type: type, area: area, items: CLN.vals, note: CLN.note, att: att }, 120000);
      }).then(function (r) {
        CLN.busy = false; CLN.last = r.rec; CLN.vals = {}; CLN.files = []; CLN.note = '';
        CLN.data.rows.unshift(r.rec); drawClean(); window.scrollTo(0, 0); toast('✓ حُفظت الجولة وأُنشئ التقرير في مجلد الشاهد', 5000);
      }).catch(function (e) { CLN.busy = false; drawClean(); toast(e.net ? 'تعذر الاتصال – أعد المحاولة' : e.message, 7000); });
    };
  }
  function clnLogHtml(j) {
    var rows = (j.rows || []).filter(function (r) { return (!CLN.fa || r.area === CLN.fa) && (!CLN.ft || r.type === CLN.ft); });
    var html = '<div class="card toolbar" style="gap:8px;flex-wrap:wrap"><label>المنطقة <select data-clf="fa"><option value="">الكل</option>' + j.areas.map(function (a) { return '<option' + (CLN.fa === a.a ? ' selected' : '') + '>' + esc(a.a) + '</option>'; }).join('') + '</select></label>' +
      '<label>النوع <select data-clf="ft"><option value="">الكل</option>' + ['يومية', 'أسبوعية', 'شهرية'].map(function (t) { return '<option' + (CLN.ft === t ? ' selected' : '') + '>' + t + '</option>'; }).join('') + '</select></label></div>';
    if (!rows.length) return html + '<div class="infoline">لا توجد جولات مسجلة بعد.</div>';
    return html + '<div class="tablewrap pro"><table class="sheet pro"><thead><tr><th>التاريخ</th><th>النوع</th><th>المنطقة</th><th>العامل</th><th>النتيجة</th><th>المرفقات</th><th></th></tr></thead><tbody>' + rows.slice(0, 120).map(function (r) {
      return '<tr class="data"><td data-label="التاريخ">' + esc(r.date) + ' <small class="muted">' + esc(r.time) + '</small></td><td data-label="النوع">' + esc(r.type) + '</td><td data-label="المنطقة">' + esc(r.area) + '</td><td data-label="العامل">' + esc(r.w) + '</td>' +
        '<td data-label="النتيجة"><span class="chip ' + (r.pct >= 75 ? 'ok' : r.pct >= 60 ? 'warn' : 'bad') + '">' + r.pct + '% ' + esc(r.grade) + '</span></td><td data-label="المرفقات">' + (r.att || []).length + '</td>' +
        '<td>' + (r.pdf ? '<a class="btn small ghost" href="' + esc(r.pdf) + '" target="_blank" rel="noopener">📄</a> ' : '') + '<a class="btn small ghost" href="' + esc(clnWaUrl(r)) + '" target="_blank" rel="noopener">📲</a></td></tr>';
    }).join('') + '</tbody></table></div>';
  }
  function clnRepHtml(j) {
    var t = todayISO(), d = new Date(t + 'T12:00:00'), ws = new Date(d); ws.setDate(d.getDate() - d.getDay());
    var iso = function (x) { return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0'); };
    var wsI = iso(ws), we = new Date(ws); we.setDate(ws.getDate() + 4); var weI = iso(we), ms = t.slice(0, 8) + '01';
    var avg = function (from, to) { var r = (j.rows || []).filter(function (x) { return x.date >= from && x.date <= to; }); return r.length ? { n: r.length, a: Math.round(r.reduce(function (m, x) { return m + x.pct; }, 0) / r.length) } : { n: 0, a: 0 }; };
    var W = avg(wsI, weI), M = avg(ms, t);
    return '<div class="card"><b>📊 ملخص سريع</b><div class="kpis" style="margin-top:8px"><div class="kpi"><b>' + W.n + '</b><span>جولة هذا الأسبوع</span></div><div class="kpi"><b>' + (W.n ? W.a + '%' : '—') + '</b><span>متوسط الأسبوع</span></div>' +
      '<div class="kpi"><b>' + M.n + '</b><span>جولة هذا الشهر</span></div><div class="kpi"><b>' + (M.n ? M.a + '%' : '—') + '</b><span>متوسط الشهر</span></div></div></div>' +
      '<div class="card"><b>إنشاء تقرير دوري (شاهد PDF يُحفظ في مجلد 4-2-1-3)</b><div class="toolbar" style="gap:8px;flex-wrap:wrap;margin-top:8px">' +
      '<button class="btn small" data-crep="أسبوعي" data-from="' + wsI + '" data-to="' + weI + '">🗓️ تقرير هذا الأسبوع</button>' +
      '<button class="btn small" data-crep="شهري" data-from="' + ms + '" data-to="' + t + '">📆 تقرير هذا الشهر</button></div>' +
      '<div class="toolbar" style="gap:8px;flex-wrap:wrap;margin-top:8px"><label>من <input type="date" id="crf" value="' + wsI + '"></label><label>إلى <input type="date" id="crt" value="' + t + '"></label><button class="btn small ghost" id="crc">تقرير لفترة محددة</button></div>' +
      '<div id="crout"></div></div>';
  }
  function bindCleanRep(b, j) {
    var run = function (kind, from, to, btn) {
      var o = document.getElementById('crout'); btn.disabled = true; o.innerHTML = '<div class="loading">جارٍ إنشاء التقرير… (قد يستغرق دقيقة مع الصور)</div>';
      api('clnReport', { kind: kind, from: from, to: to }, 240000).then(function (r) {
        btn.disabled = false;
        var txt = '🧹 *تقرير النظافة ال' + kind + '* – مدارس الأمجاد العالمية (بنين)\nالفترة: ' + from + ' إلى ' + to + '\nعدد الجولات: ' + r.n + '\nالمتوسط العام: *' + r.avg + '%*\n\n' +
          Object.keys(r.areas).map(function (k) { var a = r.areas[k]; return '• ' + k + ' (' + a.w + '): ' + Math.round(a.s / a.n) + '%'; }).join('\n') + '\n\nالتقرير: ' + r.url;
        o.innerHTML = '<div class="clres" style="margin-top:10px"><b>✓ ' + esc(r.name) + '</b><div class="muted">' + r.n + ' جولة · المتوسط ' + r.avg + '%</div><div class="vbtns" style="gap:6px;flex-wrap:wrap;margin-top:8px">' +
          '<a class="btn" href="' + esc(r.url) + '" target="_blank" rel="noopener">📄 فتح التقرير</a><a class="btn ghost" href="https://wa.me/' + esc(r.wa || '966532652549') + '?text=' + encodeURIComponent(txt) + '" target="_blank" rel="noopener">📲 إرسال للمشرف ' + esc(r.sup || 'حمادة') + '</a></div></div>';
      }).catch(function (e) { btn.disabled = false; o.innerHTML = '<div class="err">' + esc(e.message) + '</div>'; });
    };
    b.querySelectorAll('[data-crep]').forEach(function (x) { x.onclick = function () { run(x.dataset.crep, x.dataset.from, x.dataset.to, x); }; });
    var c = document.getElementById('crc'); if (c) c.onclick = function () { var f = document.getElementById('crf').value, t = document.getElementById('crt').value; if (!f || !t || t < f) return toast('حدد الفترة'); run((new Date(t) - new Date(f)) / 864e5 > 8 ? 'شهري' : 'أسبوعي', f, t, c); };
  }
  var homeSeq = 0;
  var SEEN = { abs_daily: 1 }; // خانات يختفي إشعارها بمجرد فتحها
  function refreshHome() {
    var m = menu();
    if (!m.views.length || !state.token) return;
    var seq = ++homeSeq;
    api('home').then(function (j) { if (seq !== homeSeq) return; set('home', j.home); renderKpis(j.home); }).catch(function (e) { if (e.auth) logout(true); });
  }
  // تحديث الإشعارات عند الرجوع للتطبيق وكل دقيقتين أثناء فتح الرئيسية
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && /^#\/(home)?$/.test(location.hash || '#/home')) refreshHome();
  });
  setInterval(function () {
    if (document.visibilityState === 'visible' && /^#\/(home)?$/.test(location.hash || '#/home')) refreshHome();
  }, 120000);
  function renderBadges(home) {
    var b = (home && home.badges) || {}, total = 0, items = [];
    Array.prototype.forEach.call(document.querySelectorAll('.tile .badge'), function (x) { x.remove(); });
    Array.prototype.forEach.call(document.querySelectorAll('.tile.alert'), function (x) { x.classList.remove('alert'); var sm = x.querySelector('small'); if (sm) sm.textContent = 'عرض فقط'; });
    Object.keys(b).forEach(function (k) {
      var n = Number(b[k].n) || 0;
      if (SEEN[k] && b[k].k && get('seen_' + k, '') === b[k].k) n = 0; // فُتح هذا اليوم: لا إشعار حتى يوم دراسي جديد
      total += n;
      var t = document.getElementById('t_' + k); if (!t) return;
      var old = t.querySelector('.badge'); if (old) old.remove();
      t.classList.toggle('alert', n > 0);
      var sm = t.querySelector('small');
      if (n > 0) {
        t.insertAdjacentHTML('afterbegin', '<span class="badge" aria-label="' + n + ' ' + esc(b[k].label) + '">' + (n > 99 ? '99+' : n) + '</span>');
        if (sm) sm.textContent = n + ' ' + b[k].label;
        items.push('<a href="' + (b[k].href || '#/view/' + k) + '"><span class="badge in">' + n + '</span> ' + esc(b[k].label) + '</a>');
      } else if (sm) sm.textContent = 'لا يوجد ما يحتاج متابعة ✓';
    });
    Array.prototype.forEach.call(document.querySelectorAll('.homesec'), function (sec) {
      var n = 0; Array.prototype.forEach.call(sec.querySelectorAll('.tile .badge'), function (x) { n += parseInt(x.textContent, 10) || 0; });
      var el = document.getElementById('sbn_' + sec.dataset.hs); if (el) el.textContent = n ? (n > 99 ? '99+' : n) : '';
    });
    var box = document.getElementById('alerts');
    if (box) box.innerHTML = total ? '<div class="card alerts"><b>' + ic('bell') + ' يحتاج متابعتك (' + total + ')</b>' + items.join('') + '</div>' : '';
    try { if (navigator.setAppBadge) { total ? navigator.setAppBadge(total) : navigator.clearAppBadge(); } } catch (e) {}
    badgeCfg();
    try { document.title = (total ? '(' + total + ') ' : '') + document.title.replace(/^\(\d+\) /, ''); } catch (e) {}
  }
  // الرقم على أيقونة التطبيق خارجياً: يحدّثه عامل الخدمة كل ساعة تقريباً حتى والتطبيق مغلق (أندرويد/كمبيوتر)، وعند الفتح في الآيفون
  function badgeCfg() {
    try {
      if (!window.caches || !state.token) return;
      var seen = {}; Object.keys(SEEN).forEach(function (k) { seen[k] = get('seen_' + k, ''); });
      caches.open('amjad-badge').then(function (c) { return c.put('cfg', new Response(JSON.stringify({ api: API, token: state.token, seen: seen }), { headers: { 'Content-Type': 'application/json' } })); }).catch(function () {});
      badgeSync();
    } catch (e) {}
  }
  function badgeSync() {
    try {
      if (!('serviceWorker' in navigator)) return;
      navigator.serviceWorker.ready.then(function (reg) {
        if (!reg.periodicSync || !navigator.permissions) return;
        return navigator.permissions.query({ name: 'periodic-background-sync' }).then(function (p) {
          if (p.state === 'granted') return reg.periodicSync.register('badge', { minInterval: 60 * 60 * 1000 });
        });
      }).catch(function () {});
    } catch (e) {}
  }
  function badgeCard() {
    var can = 'Notification' in window && Notification.permission === 'default' && (navigator.setAppBadge || /iPhone|iPad/.test(navigator.userAgent));
    return can ? '<div class="card badgecard" id="bdgc"><span>🔴 <b>أظهر عدد الإشعارات على أيقونة التطبيق</b><br><small class="muted">يظهر الرقم الأحمر على أيقونة «الأمجاد» في شاشة الجوال الرئيسية.</small></span><button class="btn small" id="bdgon">تفعيل</button></div>' : '';
  }
  function bindBadgeCard() {
    var b = document.getElementById('bdgon'); if (!b) return;
    b.onclick = function () {
      Notification.requestPermission().then(function (p) {
        var c = document.getElementById('bdgc'); if (c) c.remove();
        if (p === 'granted') { toast('✓ سيظهر عدد الإشعارات على أيقونة التطبيق'); refreshHome(); badgeSync(); }
        else toast('لم يُسمح بالإشعارات. يمكنك تفعيلها لاحقاً من إعدادات الجوال للتطبيق.', 6000);
      });
    };
  }
  function formHint(k) { return { absence: 'الغائبون والمتأخرون والمستأذنون', behavior: 'مشكلة سلوكية أو سلوك متميز', violation: 'مساءلة إدارية تُرسل مباشرة لبريد المعلم' }[k] || ''; }
  function renderKpis(home) {
    renderBadges(home);
    var el = document.getElementById('kpis'); if (!el || !home) return;
    el.innerHTML = (home.cards || []).map(function (c) {
      return '<div class="card"><b>' + esc(c.title) + '</b><div class="kpis" style="margin-top:8px">' + c.items.map(function (i) {
        return '<div class="kpi"><b>' + esc(i.v) + '</b><span>' + esc(i.k) + '</span></div>';
      }).join('') + '</div></div>';
    }).join('');
  }

  // ---------- مشغّل النماذج (يتبع صفحات وتفرعات نموذج Google نفسه) ----------
  var F = null; // { def, page, history, answers, filters }

  // رصد الغياب للمعلم: يُحدَّد الفصل والحصة تلقائياً من جدوله ووقت الآن
  var ABS_AUTO = false;
  function absAuto(j) {
    var L = (j && j.list) || []; if (!L.length) return null;
    var x = L.filter(function (y) { return y.rec === 'now'; })[0];
    if (!x) { var m = L.filter(function (y) { return y.rec === 'miss'; }); x = m[m.length - 1]; }
    return x ? { c: x.c, p: x.p, auto: true } : null;
  }
  function viewForm(key) {
    if (key === 'absence' && !ABS_AUTO && !get('preset_absence', null) && !get('draft_absence', null) && /teacher/.test(((state.user || {}).roles || []).join(','))) {
      ABS_AUTO = true; h('<button class="back" data-go="#/home">→ الرئيسية</button><div class="loading">جارٍ تحديد حصتك الحالية…</div>');
      var done = false, fin = function (pre) { if (done) return; done = true; if (pre) set('preset_absence', pre); viewForm(key); ABS_AUTO = false; };
      setTimeout(function () { fin(null); }, 6000);
      api('myMirror', {}, 6000).then(function (j) { fin(absAuto(j)); }).catch(function () { fin(null); });
      return;
    }
    h('<button class="back" data-go="#/home">→ الرئيسية</button><div class="loading">جارٍ تحميل النموذج…</div>');
    var cached = get('form_' + key, null);
    var start = function (def, offline) {
      var draft = get('draft_' + key, null), pre = get('preset_' + key, null); del('preset_' + key);
      F = { key: key, def: def, page: 0, history: [], answers: {}, filters: {}, offline: offline };
      if (pre && pre.c) draft = null; // رصد حصة انتظار: نموذج جديد للفصل المحدد
      var isEdit = get('edit_' + key, 0); del('edit_' + key);
      if (isEdit && draft && draft.answers) toast('✏️ عدّل الرصد ثم اضغط إرسال، فيحلّ محل الرصد السابق لنفس الفصل في هذه الحصة', 6000);
      if (draft && draft.answers && (isEdit || confirm('لديك إدخال غير مكتمل لهذا النموذج. هل تريد إكماله؟'))) { F.answers = draft.answers; F.page = draft.page || 0; F.history = draft.history || []; }
      else del('draft_' + key);
      Object.keys(def.locked || {}).forEach(function (id) { F.answers[id] = def.locked[id]; });
      if (pre && pre.fill) def.pages.forEach(function (pg) { (pg.items || []).forEach(function (it) { Object.keys(pre.fill).forEach(function (k) {
        if (String(it.title).indexOf(k) < 0 || !isEmpty(F.answers[it.id])) return; var v = pre.fill[k];
        if (it.choices) { var c = it.choices.filter(function (c) { return c.v === v; })[0]; if (c) F.answers[it.id] = c.v; }
        else if (it.type === 'text' || it.type === 'paragraph') F.answers[it.id] = v;
      }); }); });
      if (pre && pre.c) {
        var ci = (def.pages[0] && def.pages[0].items || []).filter(function (it) { return it.choices && /الصف|الفصل/.test(String(it.title)) && it.choices.some(function (c) { return c.v === pre.c; }); })[0];
        if (ci) {
          F.answers[ci.id] = pre.c; F.preC = pre.c; F.preP = pre.p || '';
          var ch = ci.choices.filter(function (c) { return c.v === pre.c; })[0];
          var tch = (def.pages[0].items || []).filter(function (it) { return it.choices && /اسم المعلم/.test(String(it.title)) && isEmpty(F.answers[it.id]); })[0];
          if (!tch && ch.nav && ch.nav.type === 'GO_TO_PAGE' && typeof ch.nav.page === 'number') { F.history = [0]; F.page = ch.nav.page; }
          var pg = def.pages[ch.nav && ch.nav.page] || {}, note = (pg.items || []).filter(function (it) { return it.type === 'paragraph' && /ملاحظ/.test(String(it.title)); })[0];
          if (note && pre.t) F.answers[note.id] = 'حصة انتظار (الحصة ' + pre.p + ') بدلاً من أ. ' + pre.t;
          if (pre.p) { // اختيار الحصة تلقائياً إن كان في النموذج سؤال للحصة
            var ORD = ['', 'الأولى', 'الثانية', 'الثالثة', 'الرابعة', 'الخامسة', 'السادسة', 'السابعة', 'الثامنة'], pn = String(pre.p);
            def.pages.forEach(function (pg2) { (pg2.items || []).forEach(function (it) {
              if (!it.choices || !/الحصة/.test(String(it.title)) || !isEmpty(F.answers[it.id])) return;
              var c2 = it.choices.filter(function (c) { return String(c.v).replace(/[^0-9]/g, '') === pn || (ORD[+pn] && String(c.v).indexOf(ORD[+pn]) >= 0); })[0];
              if (c2) F.answers[it.id] = it.type === 'checkbox' ? [c2.v] : c2.v;
            }); });
          }
          toast(pre.t ? 'حصة انتظار: رصد غياب ' + pre.c + ' بدلاً من أ. ' + pre.t : (pre.auto ? '📍 حصتك الآن: ' : 'رصد غياب ') + pre.c + (pre.p ? ' – الحصة ' + pre.p : '') + (pre.auto ? ' (للتغيير اضغط «السابق»)' : ''), 5000);
        }
      }
      renderPage();
    };
    api('getForm', { formKey: key }).then(function (j) { set('form_' + key, j.form); start(j.form, false); })
      .catch(function (e) {
        if (e.auth) return logout(true);
        if (cached && e.net) { toast('بدون اتصال: تم فتح آخر نسخة محفوظة من النموذج'); start(cached, true); }
        else h('<button class="back" data-go="#/home">→ الرئيسية</button><div class="err">' + esc(e.message) + '</div><button class="btn" data-reload="1">إعادة المحاولة</button>');
      });
  }

  function saveDraft() { set('draft_' + F.key, { answers: F.answers, page: F.page, history: F.history }); }

  function isEmpty(v) { return v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length); }

  function nextTarget() {
    var page = F.def.pages[F.page], nav = null;
    page.items.forEach(function (it) {
      if (!it.choices || it.type === 'checkbox') return;
      var a = F.answers[it.id];
      var c = it.choices.filter(function (x) { return x.v === a; })[0];
      if (c && c.nav) nav = c.nav;
    });
    nav = nav || page.next || { type: 'CONTINUE' };
    if (nav.type === 'SUBMIT') return -1;
    if (nav.type === 'RESTART') return 0;
    if (nav.type === 'GO_TO_PAGE' && typeof nav.page === 'number') return nav.page;
    return F.page + 1 < F.def.pages.length ? F.page + 1 : -1;
  }

  function renderPage(errMsg) {
    var def = F.def, page = def.pages[F.page];
    var html = '<button class="back" id="home">→ الرئيسية</button><h1>' + esc(def.title) + '</h1>';
    if (F.offline) html += '<div class="warnbox" style="margin-bottom:8px">بدون اتصال — سيُحفظ الإدخال في الجهاز ويُرسل تلقائياً عند عودة الإنترنت.</div>';
    html += '<div class="pagehead">' + esc(F.page === 0 ? 'البيانات الأساسية' : page.title || ('الصفحة ' + (F.page + 1))) + '</div><div class="pagebody">';
    var abs = isAbsPage(page), noAbs = abs && F.answers['__noabs_' + F.page] === true;
    if (F.page > 0 && page.help && !abs) html += '<p class="help">' + esc(page.help) + '</p>';
    if (abs) html += '<button type="button" id="noAbs" class="btn ' + (noAbs ? 'green' : 'ghost') + '" style="width:100%;margin:4px 0 12px">' + (noAbs ? '✓ لا يوجد غياب — جميع الطلاب حاضرون' : 'لا يوجد غياب (جميع الطلاب حاضرون)') + '</button>';
    if (abs && !noAbs) { html += absMatrix(page); page.items.forEach(function (it) { if (it.type !== 'checkbox') html += renderItem(it); }); }
    else page.items.forEach(function (it) { if (noAbs && it.type === 'checkbox') return; html += renderItem(it); });
    html += '</div>';
    if (errMsg) html += '<div class="err">' + esc(errMsg) + '</div>';
    var nt = nextTarget();
    html += '<div class="actions">' + (F.history.length ? '<button class="btn ghost" id="prev">السابق</button>' : '') +
      '<button class="btn ' + (nt < 0 ? 'green' : '') + '" id="next">' + (nt < 0 ? 'إرسال ✓' : 'التالي ←') + '</button></div>';
    h(html);
    bindItems(page);
    if (abs && !noAbs) bindAbsMatrix(page);
    document.getElementById('home').onclick = function () { location.hash = '#/home'; };
    var prev = document.getElementById('prev');
    if (prev) prev.onclick = function () { F.page = F.history.pop(); saveDraft(); renderPage(); };
    document.getElementById('next').onclick = onNext;
    var nb = document.getElementById('noAbs');
    if (nb) nb.onclick = function () {
      var k = '__noabs_' + F.page, on = F.answers[k] !== true;
      if (on) page.items.forEach(function (it) { if (it.type === 'checkbox') delete F.answers[it.id]; });
      F.answers[k] = on; saveDraft(); renderPage();
    };
  }

  // نموذج الغياب: اسم الطالب وأمامه أزرار الحالة (غاب حصة / غاب يوم كامل / متأخر / مستأذن)
  // يكتب في قوائم النموذج نفسها، فلا يتغيّر شيء في نموذج Google أو في الملفات
  var ABS_COLS = [[/الغائبون عن الحصة/, 'غاب حصة', 'p'], [/اليوم/, 'غاب يوم كامل', 'd'], [/المتأخر/, 'متأخر', 'l'], [/المستأذن/, 'مستأذن', 'e']];
  function absCols(page) {
    var cbs = page.items.filter(function (it) { return it.type === 'checkbox'; }), cols = [];
    var used = function (x) { return cols.some(function (y) { return y.it === x; }); };
    ABS_COLS.forEach(function (c) { var it = cbs.filter(function (x) { return c[0].test(x.title) && !used(x); })[0]; if (it) cols.push({ it: it, t: c[1], k: c[2] }); });
    cbs.forEach(function (x) { if (!used(x)) cols.push({ it: x, t: x.title.replace(/\s*\([^)]*\)\s*$/, ''), k: 'o' }); });
    return cols;
  }
  function absNames(cols) { var n = []; cols.forEach(function (c) { c.it.choices.forEach(function (ch) { if (n.indexOf(ch.v) < 0) n.push(ch.v); }); }); return n; }
  function absState(cols, name) { for (var i = 0; i < cols.length; i++) { var a = F.answers[cols[i].it.id]; if (Array.isArray(a) && a.indexOf(name) >= 0) return i; } return -1; }
  function absCss() {
    if (document.getElementById('absCss')) return;
    var st = document.createElement('style'); st.id = 'absCss';
    st.textContent = '.abssum{background:var(--blue-l);color:var(--blue-d);border-radius:10px;padding:8px 12px;margin:6px 0 10px;font-weight:700;font-size:15px}' +
      '.absm{border:1px solid var(--line);border-radius:12px;overflow:hidden;background:#fff}' +
      '.absrow{padding:10px 10px 12px;border-bottom:1px solid #eef2f4}.absrow:last-child{border-bottom:0}.absrow.has{background:#fbfcf7}' +
      '.absname{font-weight:700;margin-bottom:8px;font-size:16px}' +
      '.absbtns{display:grid;grid-template-columns:repeat(4,1fr);gap:6px}' +
      '.absb{border:1.5px solid var(--line);background:#fff;border-radius:10px;padding:10px 2px;font:inherit;font-size:14px;font-weight:700;color:var(--muted);cursor:pointer;line-height:1.25}' +
      '.absb.kp.on{background:#e67e22;border-color:#e67e22;color:#fff}.absb.kd.on{background:var(--err);border-color:var(--err);color:#fff}' +
      '.absb.kl.on{background:#d4a017;border-color:#d4a017;color:#fff}.absb.ke.on{background:var(--blue);border-color:var(--blue);color:#fff}.absb.ko.on{background:var(--green);border-color:var(--green);color:#fff}' +
      '@media (max-width:360px){.absb{font-size:12.5px}}';
    document.head.appendChild(st);
  }
  function absMatrix(page) {
    absCss();
    var cols = absCols(page), names = absNames(cols), rmtOn = rmtClass(), rm = F.answers.__rmt || {};
    var html = '<div class="item"><label class="q">اضغط الحالة المناسبة أمام اسم الطالب. من لا تضغط له شيئاً يُعدّ حاضراً، والضغط مرة ثانية يلغي الاختيار.</label>';
    if (names.length > 12) html += '<input type="search" id="absFilter" placeholder="🔎 ابحث بالاسم…" value="' + esc(F.filters.__abs || '') + '" style="margin:6px 0">';
    html += '<div class="abssum" id="absSum"></div><div class="absm">';
    names.forEach(function (n, ri) {
      var s = absState(cols, n);
      html += '<div class="absrow' + (s >= 0 ? ' has' : '') + '" data-r="' + ri + '"><div class="absname">' + (ri + 1) + '. ' + esc(n) + '</div><div class="absbtns">' + cols.map(function (c, ci) {
        return '<button type="button" class="absb k' + c.k + (s === ci ? ' on' : '') + '" data-r="' + ri + '" data-c="' + ci + '">' + esc(c.t) + '</button>';
      }).join('') + '</div>' + (rmtOn ? '<button type="button" class="absb' + (rm[n] ? ' on' : '') + '" data-rmt="' + ri + '" style="margin-top:6px;width:100%;font-size:12.5px;padding:6px;border-style:dashed;color:#8e44ad' + (rm[n] ? ';background:#8e44ad;border-color:#8e44ad;color:#fff' : '') + '">' + (rm[n] ? '😴 حاضر غير متفاعل: ' + esc(rm[n].r) + ' (تُحسب غياب حصة)' : '😴 حاضر غير متفاعل (عن بُعد)') + '</button><div class="rmtbox" data-rb="' + ri + '"></div>' : '<button type="button" class="absb" data-mis="' + ri + '" style="margin-top:6px;width:100%;font-size:12.5px;padding:6px;border-style:dashed;color:#c0392b">🔍 غير موجود في الفصل (حاضر في المدرسة)</button>') + '</div>';
    });
    return html + '</div></div>';
  }
  function bindAbsMatrix(page) {
    var cols = absCols(page), names = absNames(cols);
    var sum = function () {
      var el = document.getElementById('absSum'); if (!el) return;
      var parts = cols.map(function (c) { var a = F.answers[c.it.id], k = Array.isArray(a) ? a.length : 0; return k ? c.t + ': ' + k : ''; }).filter(Boolean);
      el.textContent = parts.length ? parts.join('  •  ') : 'لم تحدّد أحداً بعد (الجميع حاضرون)';
    };
    sum();
    $app.querySelectorAll('.absb[data-c]').forEach(function (b) {
      b.onclick = function () {
        var ri = +b.dataset.r, ci = +b.dataset.c, n = names[ri], was = absState(cols, n), on = was !== ci;
        cols.forEach(function (c) { var a = F.answers[c.it.id]; if (Array.isArray(a)) { a = a.filter(function (x) { return x !== n; }); if (a.length) F.answers[c.it.id] = a; else delete F.answers[c.it.id]; } });
        if (on) F.answers[cols[ci].it.id] = (F.answers[cols[ci].it.id] || []).concat([n]);
        if (F.answers.__rmt && F.answers.__rmt[n]) { delete F.answers.__rmt[n]; var rb0 = $app.querySelector('[data-rmt="' + ri + '"]'); if (rb0) { rb0.classList.remove('on'); rb0.removeAttribute('style'); rb0.style.cssText = 'margin-top:6px;width:100%;font-size:12.5px;padding:6px;border-style:dashed;color:#8e44ad'; rb0.textContent = '😴 حاضر غير متفاعل (عن بُعد)'; } }
        var row = b.parentNode.parentNode;
        row.querySelectorAll('.absb[data-c]').forEach(function (x) { x.classList.toggle('on', on && +x.dataset.c === ci); });
        row.classList.toggle('has', on);
        saveDraft(); sum();
      };
    });
    var f = document.getElementById('absFilter');
    if (f) {
      var ap = function () { var q = f.value.trim(); F.filters.__abs = q; $app.querySelectorAll('.absrow').forEach(function (r) { r.style.display = !q || names[+r.dataset.r].indexOf(q) >= 0 ? '' : 'none'; }); };
      f.addEventListener('input', ap); ap();
    }
    slvMarkAbs(cols, names); bindAbsMis(names); bindAbsRmt(cols, names, sum);
  }
  // صفحة صف في نموذج الغياب: فيها قوائم طلاب (اختيار متعدد)
  function isAbsPage(page) {
    return F.key === 'absence' && F.page > 0 && page.items.some(function (it) { return it.type === 'checkbox'; });
  }

  function renderItem(it) {
    if (it.type === 'header') return '<div class="item"><b>' + esc(it.title) + '</b>' + (it.help ? '<div class="help">' + esc(it.help) + '</div>' : '') + '</div>';
    var a = F.answers[it.id], locked = F.def.locked && F.def.locked[it.id] !== undefined;
    var head = '<label class="q">' + esc(it.title) + (it.required ? ' <span class="req">*</span>' : '') + '</label>' + (it.help ? '<div class="help">' + esc(it.help) + '</div>' : '');
    var body = '';
    if (locked) {
      var lv = String(F.def.locked[it.id]);
      body = lv.indexOf('__MISSING__') === 0 ? '<div class="err">اسمك غير موجود في قائمة هذا النموذج. راجع الوكيل.</div>' : '<div class="locked">' + esc(lv) + '</div>';
    } else if (it.type === 'list' || (it.type === 'choice' && it.choices.length > 8)) {
      body = '<select data-id="' + it.id + '"><option value="">— اختر —</option>' + it.choices.map(function (c) {
        return '<option' + (a === c.v ? ' selected' : '') + '>' + esc(c.v) + '</option>';
      }).join('') + '</select>';
    } else if (it.type === 'choice') {
      body = '<div class="pills">' + it.choices.map(function (c, i) {
        return '<button type="button" class="pill' + (a === c.v ? ' on' : '') + '" data-id="' + it.id + '" data-i="' + i + '">' + esc(c.v) + '</button>';
      }).join('') + '</div>';
    } else if (it.type === 'checkbox') {
      var sel = Array.isArray(a) ? a : [];
      var filt = it.choices.length > 12 ? '<input type="search" placeholder="🔎 ابحث بالاسم…" data-filter="' + it.id + '" value="' + esc(F.filters[it.id] || '') + '" style="margin-bottom:6px">' : '';
      body = filt + '<div class="checks" data-checks="' + it.id + '">' + it.choices.map(function (c, i) {
        var on = sel.indexOf(c.v) >= 0;
        return '<div class="check' + (on ? ' on' : '') + '" data-id="' + it.id + '" data-i="' + i + '" role="checkbox" aria-checked="' + on + '" tabindex="0"><span class="box">' + (on ? '✓' : '') + '</span><span class="lbl">' + esc(c.v) + '</span></div>';
      }).join('') + '</div><div class="selcount" id="cnt_' + it.id + '">' + (sel.length ? 'تم اختيار ' + sel.length : '') + '</div>';
    } else if (it.type === 'paragraph') {
      body = '<textarea data-id="' + it.id + '">' + esc(a || '') + '</textarea>' + (F.key === 'behavior' && /^وصف الموقف/.test(it.title) ? '<div class="sugg" data-sugg="' + it.id + '"></div>' : '');
    } else if (it.type === 'date') {
      if (isEmpty(a)) { a = todayISO(); F.answers[it.id] = a; }
      body = '<input type="date" data-id="' + it.id + '" value="' + esc(a) + '">';
    } else if (it.type === 'time') {
      body = '<input type="time" data-id="' + it.id + '" value="' + esc(a || '') + '">';
    } else if (it.type === 'scale') {
      var opts = []; for (var s = it.min; s <= it.max; s++) opts.push(s);
      body = '<div class="pills">' + opts.map(function (s) { return '<button type="button" class="pill' + (String(a) === String(s) ? ' on' : '') + '" data-scale="' + it.id + '" data-v="' + s + '">' + s + '</button>'; }).join('') + '</div>';
    } else if (it.type === 'text') {
      body = '<input type="text" data-id="' + it.id + '" value="' + esc(a || '') + '">';
    } else {
      return '';
    }
    return '<div class="item">' + head + body + '</div>';
  }

  function bindItems(page) {
    var byId = {}; page.items.forEach(function (it) { byId[it.id] = it; });
    var refreshNext = function () {
      var b = document.getElementById('next'); if (!b) return;
      var nt = nextTarget(); b.textContent = nt < 0 ? 'إرسال ✓' : 'التالي ←'; b.className = 'btn ' + (nt < 0 ? 'green' : '');
    };
    $app.querySelectorAll('select[data-id],input[data-id],textarea[data-id]').forEach(function (el) {
      var ev = el.tagName === 'SELECT' || el.type === 'date' || el.type === 'time' ? 'change' : 'input';
      el.addEventListener(ev, function () { F.answers[el.dataset.id] = el.value; saveDraft(); refreshNext(); });
    });
    $app.querySelectorAll('.pill[data-i]').forEach(function (el) {
      el.onclick = function () {
        var it = byId[el.dataset.id], v = it.choices[+el.dataset.i].v;
        F.answers[it.id] = F.answers[it.id] === v ? '' : v; saveDraft();
        el.parentNode.querySelectorAll('.pill').forEach(function (p) { p.classList.toggle('on', p === el && F.answers[it.id] === v); });
        refreshNext();
      };
    });
    $app.querySelectorAll('.pill[data-scale]').forEach(function (el) {
      el.onclick = function () { F.answers[el.dataset.scale] = el.dataset.v; saveDraft(); el.parentNode.querySelectorAll('.pill').forEach(function (p) { p.classList.toggle('on', p === el); }); };
    });
    $app.querySelectorAll('.check').forEach(function (el) {
      var toggle = function () {
        var it = byId[el.dataset.id], v = it.choices[+el.dataset.i].v;
        var sel = Array.isArray(F.answers[it.id]) ? F.answers[it.id].slice() : [];
        var k = sel.indexOf(v); if (k >= 0) sel.splice(k, 1); else sel.push(v);
        // يحفظ ترتيب الخيارات كما في النموذج
        F.answers[it.id] = it.choices.map(function (c) { return c.v; }).filter(function (x) { return sel.indexOf(x) >= 0; });
        var on = k < 0; el.classList.toggle('on', on); el.setAttribute('aria-checked', on); el.querySelector('.box').textContent = on ? '✓' : '';
        document.getElementById('cnt_' + it.id).textContent = F.answers[it.id].length ? 'تم اختيار ' + F.answers[it.id].length : '';
        saveDraft();
      };
      el.onclick = toggle;
      el.onkeydown = function (e) { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); toggle(); } };
    });
    $app.querySelectorAll('input[data-filter]').forEach(function (inp) {
      var apply = function () {
        var q = inp.value.trim(); F.filters[inp.dataset.filter] = q;
        $app.querySelectorAll('[data-checks="' + inp.dataset.filter + '"] .check').forEach(function (c) {
          c.style.display = !q || c.textContent.indexOf(q) >= 0 ? '' : 'none';
        });
      };
      inp.oninput = apply; apply();
    });
    behSuggest(page);
  }

  // ===== مصنّف المشكلات السلوكية بالكلمات المفتاحية (بدون ذكاء اصطناعي) =====
  var AMJ_SYN = [
    ['تاخر متاخر اتاخر تاخير متاخرا', 'تاخر'],
    ['هرب هروب يهرب شرد زوغ تزويغ طفش', 'هروب'],
    ['ضرب ضربه يضرب لكم لكمه صفع كف ركل رفس دفع دفعه اعتدي اعتداء عض خنق', 'ضرب'],
    ['شتم يشتم سب يسب سبه شتيمه شتائم بذيء بذيئه بذيئا وقاحه لعن يلعن الفاظ', 'نابيه الفاظ'],
    ['سخر يسخر سخريه استهزا يستهزئ استهزاء يتمسخر تريق يتريق', 'سخريه'],
    ['تنمر يتنمر', 'تنمر'],
    ['هدد يهدد تهديد توعد', 'تهديد'],
    ['نام نايم ينام نوم نعسان', 'نوم'],
    ['اكل ياكل شرب يشرب علك علكه شيبس حلويات اكله سندويش عصير', 'اطعمه مشروبات'],
    ['زي ثوب شماغ غتره لبس ملابس بنطلون تيشيرت جاكيت قبعه كاب شعر قصه', 'زي'],
    ['صور يصور صوره تصوير فيديو مقطع سجل يسجل تسجيل جوال جواله موبايل هاتف تلفون', 'تصوير تسجيل'],
    ['سرق يسرق سرقه سارق', 'سرقه'],
    ['كسر يكسر خرب يخرب تخريب اتلف اتلاف حطم طاوله كرسي باب زجاج سبوره', 'اتلاف تجهيزات ضرر مباني'],
    ['خربش جدار الجدار جدران الجدران', 'جدران عبث تجهيزات'],
    ['حصه الحصه حصص الحصص', 'حصه حصص'],
    ['يتكلم يتحدث سوالف يسولف يقاطع مقاطعه', 'حديث جانبي مقاطعه'],
    ['فوضي ازعاج ازعج يزعج صراخ صرخ يصرخ شغب دوشه ضجه هرج لعب يلعب مشاغب', 'فوضي'],
    ['هوشه مضاربه تضارب عراك تعارك مشاجره تشاجر تهاوش اشتبك', 'شجار مضاربه'],
    ['دخان سيجاره سجائر سيجاره سيقاره فيب شيشه معسل', 'سجائر'],
    ['يدخن تدخين دخن مدخن', 'تدخين'],
    ['سكين سكينه سكاكين موس شفره مشرط', 'اله حاده سكاكين'],
    ['مسدس سلاح رصاص', 'اسلحه'],
    ['مخدرات حبوب حشيش مخدر', 'مخدرات'],
    ['طابور اصطفاف', 'اصطفاف'],
    ['خرج طلع يطلع خروج', 'خروج'],
    ['دخل يدخل', 'دخول'],
    ['اذن استئذان استاذان', 'استئذان'],
    ['مزق يمزق رمي', 'امتهان كتب'],
    ['وقع توقيع زور تزوير', 'توقيع'],
    ['تحرش يتحرش', 'تحرش'],
    ['نار ولع ولاعه حرق اشعل', 'اشعال النار'],
    ['مفرقعات طراطيع بخاخ العاب ناريه', 'خطره العاب'],
    ['بوابه البوابه', 'بوابه'],
    ['معلم المعلم معلمه الاستاذ استاذ مدرس اداري الوكيل المدير منسوبي', 'المعلمين'],
    ['افتراضي افتراضيه منصه مدرستي تيمز اونلاين بعد', 'افتراضيه'],
    ['ابتزاز ابتز يبتز', 'ابتزاز'],
    ['الدين الاسلام الصلاه القران', 'شعائر الاسلام'],
    ['الدوله الملك الوطن', 'الدوله رموزها'],
    ['عنصريه قبيله قبليه', 'عنصريه'],
    ['غاب يغب غياب حضر يحضر', 'حضور']
  ];
  var AMJ_STOP = ' في من علي عن الي الطالب طالب مع او و ثم كان قام بعد قبل اثناء هذا هذه ذلك التي الذي ما لا لم لن قد كل اي حال داخل اليوم وقت زميل زميله زملاء زملاءه ';
  var AMJ_PHR = [
    [/(طلع|خرج|هرب|شرد)\s+(من\s+)?(المدرسه|الدوام|المبني)/, 'هروب مدرسه', 'خروج طلع خرج استيذان اذن'],
    [/كتب\s+(علي\s+)?(ال)?جدار/, 'جدران عبث تجهيزات'],
    [/(بدون|بلا|غير|دون)\s+(اذن|استئذان)/, 'استئذان'],
    [/(ما|لم)\s+(يحضر|حضر|يدخل|دخل)\s+(ال)?(حصه|حصص)/, 'عدم حضور حصه'],
    [/(ما|لم)\s+(يحضر|حضر)\s+(ال)?(طابور|اصطفاف)/, 'عدم حضور اصطفاف'],
    [/تاخر\s+(عن|في|علي)?\s*(ال)?(حصه|حصص|درس)/, 'تاخر دخول حصص'],
    [/فصل\s+(اخر|ثاني|ثان)/, 'فصل اخر'],
    [/(معه|بحوزته|عنده|شنطته|جيبه|حقيبته)/, 'حيازه']
  ];
  function amjNorm_(s) {
    return String(s || '').replace(/[\u064B-\u0652\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
      .replace(/ؤ/g, 'و').replace(/ئ/g, 'ي').replace(/[^\u0621-\u064Aa-z0-9]+/gi, ' ').trim();
  }
  function amjStem_(w) {
    if (w.length > 4 && /^(وال|بال|فال|كال)/.test(w)) w = w.slice(3);
    else if (w.length > 3 && /^(ال|لل)/.test(w)) w = w.slice(2);
    else if (w.length > 4 && w[0] === 'و') w = w.slice(1);
    if (w.length > 5 && /(ات|ين|ون|هم|ها)$/.test(w)) w = w.slice(0, -2);
    else if (w.length > 4 && /[هي]$/.test(w)) w = w.slice(0, -1);
    return w;
  }
  function amjToks_(s, syn) {
    var ns = amjNorm_(s), words = ns.split(' ').filter(Boolean), out = [], drop = [], strong = [];
    if (syn) AMJ_PHR.forEach(function (p) { if (p[0].test(ns)) { amjNorm_(p[1]).split(' ').forEach(function (c) { out.push(c); strong.push(c); }); if (p[2]) drop = drop.concat(p[2].split(' ')); } });
    words.forEach(function (w) {
      if (syn) AMJ_SYN.forEach(function (p) {
        var keys = amjNorm_(p[0]).split(' ');
        if (keys.indexOf(w) >= 0 || keys.indexOf(amjStem_(w)) >= 0 || (w.length > 4 && keys.indexOf(w.replace(/^(و|ف|ب)/, '')) >= 0))
          amjNorm_(p[1]).split(' ').forEach(function (c) { out.push(c); });
      });
      out.push(w);
    });
    var res = out.map(amjStem_).filter(function (w) { return w.length > 1 && AMJ_STOP.indexOf(' ' + w + ' ') < 0 && drop.indexOf(w) < 0; })
      .filter(function (w, i, a) { return a.indexOf(w) === i; });
    res.strong = strong.map(amjStem_);
    return res;
  }
  function amjHit_(q, L) {
    for (var i = 0; i < L.length; i++) {
      var l = L[i];
      if (l === q) return true;
      if (q.length >= 3 && l.length >= 3 && (l.indexOf(q) === 0 || q.indexOf(l) === 0) && Math.abs(l.length - q.length) <= 2) return true;
    }
    return false;
  }
  /** يرجع أقرب المشكلات من القائمة لوصف الموقف: [{label, score}] */
  function amjSuggest(desc, labels, n) {
    var Q = amjToks_(desc, true); if (!Q.length) return [];
    var nd = amjNorm_(desc);
    var online = /افتراض|منصه|مدرستي|تيمز|اونلاين|عن بعد/.test(nd);
    var staff = /معلم|استاذ|مدرس|اداري|الوكيل|المدير|منسوب/.test(nd) && /ضرب|سخر|استهز|هدد|تهديد|شتم|سب|وقاح|صور|تصوير|ابتز|الفاظ|بذي|اعتد|وقع|توقيع|سرق|اتلف|كسر/.test(nd);
    var LT = labels.map(function (l) { return amjToks_(String(l).replace(/^\([^)]*\)\s*/, ''), false); });
    var df = {}; Q.forEach(function (q) { df[q] = 0; LT.forEach(function (L) { if (amjHit_(q, L)) df[q]++; }); });
    var N = labels.length;
    var res = labels.map(function (lab, i) {
      var L = LT[i], s = 0, hits = 0;
      Q.forEach(function (q) { if (df[q] && amjHit_(q, L)) { s += Math.log(1 + N / df[q]) * ((Q.strong || []).indexOf(q) >= 0 ? 1.8 : 1); hits++; } });
      if (!hits) return { label: lab, score: 0 };
      s = s / (1 + 0.04 * L.length);
      var isOn = /عن بعد/.test(lab), isStaff = /المعلمين|منسوبي المدرسه|منسوبي المدرسة/.test(lab);
      if (isOn !== online) s *= 0.45;
      if (isStaff && !staff) s *= 0.5;
      if (!isStaff && staff) s *= 0.5;
      return { label: lab, score: Math.round(s * 100) / 100 };
    }).filter(function (r) { return r.score >= 0.9; }).sort(function (a, b) { return b.score - a.score; });
    return res.slice(0, n || 3);
  }

  // ---------- اقتراح تصنيف المشكلة السلوكية من وصف المعلم (كلمات مفتاحية – بدون ذكاء اصطناعي) ----------
  function behSuggest(page) {
    if (F.key !== 'behavior') return;
    var pick = function (re, needChoices) { return page.items.filter(function (it) { return re.test(it.title || '') && (!needChoices || it.choices); })[0]; };
    var desc = pick(/^وصف الموقف/), prob = pick(/^المشكلة السلوكية/, true), typ = pick(/^نوع الملاحظة/, true);
    if (!desc || !prob) return;
    var ta = $app.querySelector('textarea[data-id="' + desc.id + '"]'), box = $app.querySelector('[data-sugg="' + desc.id + '"]');
    if (!ta || !box) return;
    var labels = prob.choices.map(function (c) { return c.v; });
    var draw = function () {
      var txt = ta.value.trim();
      if (txt.length < 4 || (typ && F.answers[typ.id] && !/مشكلة/.test(F.answers[typ.id]))) { box.innerHTML = ''; return; }
      var list = amjSuggest(txt, labels, 3);
      if (!list.length) { box.innerHTML = '<div class="help" style="margin-top:6px">لم يُعثر على تصنيف مناسب — اختر المشكلة من القائمة أعلاه.</div>'; return; }
      box.innerHTML = '<div class="help" style="margin-top:6px">🔎 تصنيف مقترح من الوصف — اضغط لاختياره:</div>' + list.map(function (r, i) {
        var on = F.answers[prob.id] === r.label;
        return '<button type="button" class="pill' + (on ? ' on' : '') + '" data-sg="' + i + '" style="display:block;width:100%;text-align:start;margin:4px 0;white-space:normal;line-height:1.5">' + (on ? '✓ ' : '') + esc(r.label) + '</button>';
      }).join('');
      Array.prototype.forEach.call(box.querySelectorAll('[data-sg]'), function (b) {
        b.onclick = function () {
          var lab = list[+b.getAttribute('data-sg')].label;
          F.answers[prob.id] = lab;
          var sel = $app.querySelector('select[data-id="' + prob.id + '"]'); if (sel) sel.value = lab;
          if (typ) {
            var pc = typ.choices.filter(function (c) { return /مشكلة/.test(c.v); })[0];
            if (pc && F.answers[typ.id] !== pc.v) {
              F.answers[typ.id] = pc.v;
              Array.prototype.forEach.call($app.querySelectorAll('.pill[data-id="' + typ.id + '"]'), function (p) { p.classList.toggle('on', typ.choices[+p.dataset.i].v === pc.v); });
              var ts = $app.querySelector('select[data-id="' + typ.id + '"]'); if (ts) ts.value = pc.v;
            }
          }
          saveDraft(); draw(); toast('تم اختيار المشكلة ✓');
        };
      });
    };
    var tmr; ta.addEventListener('input', function () { clearTimeout(tmr); tmr = setTimeout(draw, 300); });
    draw();
  }

  function validatePage() {
    var page = F.def.pages[F.page];
    for (var i = 0; i < page.items.length; i++) {
      var it = page.items[i];
      if (it.type === 'checkbox' && isAbsPage(page) && F.answers['__noabs_' + F.page] === true) continue;
      if (it.required && isEmpty(F.answers[it.id])) return 'الحقل «' + it.title + '» مطلوب';
      if (String(F.answers[it.id] || '').indexOf('__MISSING__') === 0) return 'اسمك غير موجود في قائمة النموذج. راجع الوكيل.';
    }
    if (isAbsPage(page) && F.answers['__noabs_' + F.page] !== true &&
        !page.items.some(function (it) { return it.type === 'checkbox' && !isEmpty(F.answers[it.id]); }))
      return 'حدّد الطلاب الغائبين أو المتأخرين، أو اضغط «لا يوجد غياب».';
    return '';
  }

  function onNext() {
    if (state.sending) return;
    var err = validatePage(); if (err) return renderPage(err);
    var nt = nextTarget();
    if (nt >= 0) { F.history.push(F.page); F.page = nt; saveDraft(); return renderPage(); }
    doSubmit();
  }

  function collect() {
    var visited = F.history.concat([F.page]).filter(function (v, i, a) { return a.indexOf(v) === i; }).sort(function (a, b) { return a - b; });
    var answers = {};
    visited.forEach(function (pi) { F.def.pages[pi].items.forEach(function (it) { if (!isEmpty(F.answers[it.id])) answers[it.id] = F.answers[it.id]; }); });
    return { visitedPages: visited, answers: answers };
  }

  function doSubmit() {
    var btn = document.getElementById('next');
    state.sending = true; btn.disabled = true; btn.textContent = 'جارٍ الحفظ…';
    var prev = document.getElementById('prev'); if (prev) prev.disabled = true;
    var c = collect();
    var entry = { clientId: uuid(), formKey: F.key, title: F.def.title, answers: c.answers, visitedPages: c.visitedPages, createdAt: new Date().toISOString(), status: 'sending', u: (state.user || {}).email || '', summary: summary(c.answers) };
    if (F.key === 'absence') { var rp = rmtPayload(c.answers); if (rp) { entry.rmt = rp.rmt; entry.rmtC = rp.rmtC; entry.rmtP = rp.rmtP; } }
    queue(entry);               // يُحفظ في الجهاز قبل الإرسال؛ لا يضيع حتى لو أُغلق التطبيق
    del('draft_' + F.key);
    inFlight[entry.clientId] = 1;
    if (F.key === 'absence' && !(state.user || {}).kiosk) return bgSubmit(entry);
    api('submit', { formKey: entry.formKey, answers: entry.answers, visitedPages: entry.visitedPages, clientId: entry.clientId, rmt: entry.rmt, rmtC: entry.rmtC, rmtP: entry.rmtP }, entry.formKey === 'violation' ? 120000 : 60000)
      .then(function (j) {
        delete inFlight[entry.clientId];
        dequeue(entry.clientId); state.sending = false;
        viewDone(true, j.savedAt, j);
      })
      .catch(function (e) {
        delete inFlight[entry.clientId];
        state.sending = false;
        if (e.auth) { markOutbox(entry.clientId, { status: 'pending' }); return logout(true); }
        if (e.server) {
          dequeue(entry.clientId); set('draft_' + F.key, { answers: F.answers, page: F.page, history: F.history });
          return renderPage(e.message);
        }
        markOutbox(entry.clientId, { status: 'pending' });
        viewDone(false);
      });
  }

  /** رصد الغياب: يكمل المعلم عمله فوراً والحفظ في الخلفية. لا تظهر «تم الحفظ» إلا بعد تأكيد الخادم. */
  function bgSubmit(entry) {
    var snap = { key: F.key, def: F.def, answers: F.answers, page: F.page, history: F.history };
    state.sending = false;
    h('<div class="okbox" id="bgs" data-id="' + entry.clientId + '"><div class="big">⏳</div><h1>جارٍ الحفظ…</h1><p>يمكنك متابعة عملك الآن، وسيصلك تأكيد الحفظ هنا.<br><span class="muted">الرصد محفوظ في جهازك ولن يضيع.</span></p></div>' +
      '<div class="actions"><a class="btn" href="#/home">متابعة – الرئيسية</a></div>');
    var here = function () { var b = document.getElementById('bgs'); return !!b && b.dataset.id === entry.clientId; };
    var mine = function () { return (state.user || {}).email === entry.u; };
    api('submit', { formKey: entry.formKey, answers: entry.answers, visitedPages: entry.visitedPages, clientId: entry.clientId, rmt: entry.rmt, rmtC: entry.rmtC, rmtP: entry.rmtP }, 60000).then(function (j) {
      delete inFlight[entry.clientId]; dequeue(entry.clientId);
      if (here()) { F = snap; return viewDone(true, j.savedAt, j); }
      if (mine()) { toast('✓ تم حفظ رصد الغياب', 4000); if (document.getElementById('myrec')) { loadMyRec(); loadMyMirror(); } }
    }).catch(function (e) {
      delete inFlight[entry.clientId];
      if (e.auth) { markOutbox(entry.clientId, { status: 'pending' }); if (mine()) logout(true); return; }
      if (e.server) {
        if (here()) { dequeue(entry.clientId); F = snap; set('draft_' + F.key, { answers: F.answers, page: F.page, history: F.history }); return renderPage(e.message); }
        markOutbox(entry.clientId, { status: 'error', error: e.message });
        if (mine()) toast('⚠️ لم يُحفظ رصد الغياب: ' + e.message + ' — افتح «بانتظار الإرسال»', 10000);
        return;
      }
      markOutbox(entry.clientId, { status: 'pending' });
      if (here()) { F = snap; viewDone(false); } else if (mine()) toast('📤 لم يصل الرصد بعد، سيُرسل تلقائياً', 6000);
    });
  }

  function summary(ans) {
    var parts = [];
    Object.keys(ans).forEach(function (k) { var v = ans[k]; if (Array.isArray(v)) parts.push(v.length + ' طالب'); });
    return parts.join('، ');
  }

  function viewDone(ok, savedAt, j) {
    var key = F.key;
    if (ok) {
      var vm = '';
      if (j && key === 'violation') vm = j.viol && j.queued ? '<p style="color:var(--ok);font-weight:700">🕐 صدرت المساءلة رقم ' + esc(j.viol) + '، وستُرسل لبريد المعلم ' + (j.at === '15' ? 'خلال 15 دقيقة' : 'آخر اليوم الدراسي الساعة 1:15 ظهراً') + '</p><p><a class="btn small ghost" href="#/violq">✏️ تعديلها قبل الإرسال</a></p>'
        : j.viol && j.to ? '<p style="color:var(--ok);font-weight:700">📧 أُرسلت المساءلة رقم ' + esc(j.viol) + ' إلى بريد المعلم (' + esc(j.to) + ')</p>'
        : j.viol ? '<p style="color:#a8322a;font-weight:700">صدرت المساءلة رقم ' + esc(j.viol) + ' ولم تُرسل: ' + esc(j.mailErr || '') + '</p>'
        : j.duplicate ? '' : '<p class="muted">ستظهر المساءلة في «رصد المخالفات» خلال دقيقة، ويمكنك إرسالها من «نماذج المساءلات».</p>';
      if (j && key === 'absence') vm = (j.edited ? '<p style="color:var(--ok);font-weight:700">✏️ عُدّل رصد هذا الفصل في هذه الحصة (حلّ محل الرصد السابق).</p>' : '') +
        '<p class="muted" style="font-size:13px">أخطأت في الرصد؟ يمكنك تعديله في نفس الحصة ولنفس الفصل.</p>';
      if (j && key === 'absence' && j.rmt) vm += rmtDoneHtml(j.rmt, (j.rmt && j.rmt.c) || (function () { try { return absClass(); } catch (e) { return ''; } })());
      var lastAns = F && F.key === key ? JSON.parse(JSON.stringify(F.answers || {})) : null;
      h('<div class="okbox"><div class="big">✓</div><h1 style="color:var(--ok)">تم الحفظ بنجاح</h1><p>تم تسجيل الإدخال في ملف المدرسة.<br><b>' + esc(fmtTime(savedAt)) + '</b></p>' + vm + '</div>' +
        '<div class="actions">' + (key === 'absence' && lastAns ? '<button class="btn" id="absed">✏️ تعديل هذا الرصد</button>' : '') + '<a class="btn' + (key === 'absence' ? ' ghost' : '') + '" href="#/form/' + key + '" id="again">إدخال جديد</a><a class="btn ghost" href="#/home">الرئيسية</a></div>');
      document.getElementById('again').onclick = function (e) { e.preventDefault(); viewForm(key); };
      var ab = document.getElementById('absed');
      if (ab) ab.onclick = function () { set('draft_' + key, { answers: lastAns, page: 0, history: [] }); set('edit_' + key, 1); viewForm(key); };
    } else {
      h('<div class="warnbox"><div style="font-size:40px">📤</div><h1 style="color:#8a5300">لم يصل بعد</h1><p>تعذر الاتصال بالخادم. <b>الإدخال محفوظ في هذا الجهاز</b> وسيُرسل تلقائياً عند عودة الإنترنت، أو اضغط «إعادة المحاولة».</p></div>' +
        '<div class="actions"><button class="btn" id="retry">إعادة المحاولة</button><a class="btn ghost" href="#/home">الرئيسية</a></div>');
      document.getElementById('retry').onclick = function () {
        this.disabled = true; this.textContent = 'جارٍ الإرسال…';
        flushOutbox().then(function () { if (!outbox().length) toast('✓ تم الإرسال والحفظ'); if (location.hash === '#/outbox') route(); else location.hash = '#/outbox'; });
      };
    }
  }

  // ---------- صندوق الإرسال ----------
  function viewOutbox() {
    var l = outbox();
    var html = '<button class="back" data-go="#/home">→ الرئيسية</button><h1>بانتظار الإرسال</h1>';
    if (!l.length) html += '<div class="okbox">✓ لا توجد إدخالات معلّقة — كل شيء وصل.</div>';
    else {
      html += '<div class="card">' + l.map(function (e) {
        return '<div class="outbox-item"><div><b>' + esc(e.title) + '</b><div class="muted">' + esc(fmtTime(e.createdAt)) + (e.summary ? ' • ' + esc(e.summary) : '') + '</div>' +
          (e.status === 'error' ? '<div class="err" style="margin:4px 0">' + esc(e.error) + '</div>' : '') + '</div>' +
          (e.status === 'error' ? '<button class="btn small ghost" data-del="' + e.clientId + '">حذف</button>' : '<span class="muted">معلّق</span>') + '</div>';
      }).join('') + '</div><button class="btn block" id="send">إرسال الآن</button>';
    }
    h(html);
    var s = document.getElementById('send');
    if (s) s.onclick = function () { s.disabled = true; s.textContent = 'جارٍ الإرسال…'; flushOutbox().then(viewOutbox); };
    $app.querySelectorAll('[data-del]').forEach(function (b) { b.onclick = function () { if (confirm('حذف هذا الإدخال نهائياً؟')) { dequeue(b.dataset.del); viewOutbox(); } }; });
  }

  // أدوات مشتركة لنموذج المساءلة (تُستعمل من لوحة «رصد المخالفات» ومن خانة «نماذج المساءلات»)
  function txt(c) { return c && typeof c === 'object' ? (c.t || '') : String(c == null ? '' : c); }
  function colVal(sec, row, re) { for (var i = 0; i < sec.header.length; i++) if (re.test(txt(sec.header[i].t))) return txt(row.cells[i]); return ''; }
  function clean(d) { return String(d || '').replace(/^[^\u0600-\u06FFA-Za-z0-9]+/, '').trim(); }
  // ---------- نموذج المساءلة: يُعرض مكتملاً (المخالفة + إفادة المعلم + القرار) للطباعة أو الحفظ PDF ----------
  function cleanReply(t) {
    t = String(t || '').replace(/[‎‏‪-‮]/g, '');
    var m = /\s*\((رد بالبريد[^)]*)\)\s*$/.exec(t), meta = '';
    if (m) { meta = m[1]; t = t.slice(0, m.index); }
    t = t.replace(/\s*(في|On)\s[^\n]{0,90}?(كتب|wrote)\s*[^\n]*$/, ''); // حذف سطر الاقتباس من رسالة البريد
    var d = /(\d{4}\/\d{1,2}\/\d{1,2})/.exec(meta);
    return { text: t.trim(), date: d ? d[1] : '', mail: !!meta };
  }
  function docCss() {
    if (document.getElementById('docCss')) return;
    var st = document.createElement('style'); st.id = 'docCss';
    st.textContent = '.docov{position:fixed;inset:0;z-index:60;background:#eef2f4;overflow:auto;-webkit-overflow-scrolling:touch}' +
      '.docbar{position:sticky;top:0;z-index:2;display:flex;gap:6px;flex-wrap:wrap;justify-content:center;background:#fff;border-bottom:2px solid var(--blue);padding:8px;padding-top:max(8px,env(safe-area-inset-top))}' +
      '.mdoc{background:#fff;color:#111;width:100%;max-width:794px;margin:10px auto;padding:22px 26px;box-sizing:border-box;font-size:16px;line-height:1.75;direction:rtl}' +
      '.mdoc .mh{display:flex;align-items:center;justify-content:space-between;gap:10px;border-bottom:3px solid #1A9BD7;padding-bottom:8px}' +
      '.mdoc .mh img{height:62px}.mdoc .mh .n{text-align:center;flex:1}.mdoc .mh .n b{display:block;color:#1A9BD7;font-size:20px}.mdoc .mh .n span{display:block;color:#1A9BD7;font-weight:700;font-size:13px;letter-spacing:.3px}.mdoc .mh .n i{color:#6f9a4e;font-size:12px}' +
      '.mdoc .mh .o{font-size:13px;font-weight:700;color:#137aab;text-align:left;line-height:1.5}' +
      '.mdoc h2{margin:12px 0 4px;text-align:center;font-size:22px;color:#137aab}' +
      '.mdoc .mt{width:100%;border-collapse:collapse;margin:4px 0;table-layout:fixed}.mdoc .mt td{border:1px solid #9fb3bf;padding:5px 8px;vertical-align:top;overflow-wrap:anywhere}.mdoc .mt td.k{background:#eef5e7;font-weight:700;width:22%;-webkit-print-color-adjust:exact;print-color-adjust:exact}' +
      '@media (max-width:600px){.mdoc{padding:14px 10px;font-size:14.5px}.mdoc .mh img{height:44px}.mdoc .mh .n b{font-size:16px}.mdoc .mh .n span{font-size:10px}.mdoc .mh .o{font-size:11px}.mdoc .mt td{padding:4px 5px}.mdoc .mt td.k{width:26%}}' +
      '.mdoc .sec{margin:12px 0 4px;background:#8DB56B;color:#fff;font-weight:800;padding:4px 10px;border-radius:4px;-webkit-print-color-adjust:exact;print-color-adjust:exact}' +
      '.mdoc .box{border:1px solid #9fb3bf;border-radius:4px;padding:8px 10px;min-height:44px;white-space:pre-wrap}.mdoc .dots{color:#8a99a3;white-space:pre-line}' +
      '.mdoc .sig{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;text-align:center;margin-top:10px}.mdoc .sig b{display:block;color:#137aab}.mdoc .sig small{display:block;margin-top:18px;color:#555}' +
      '.mdoc .ft{margin-top:12px;text-align:center;font-size:12px;color:#c0392b;font-weight:700}' +
      '@media print{body.printdoc>*:not(.docov){display:none!important}body.printdoc .docov{position:static;overflow:visible;background:#fff}body.printdoc .docbar{display:none!important}body.printdoc .mdoc{margin:0;max-width:none;padding:0}body.printdoc .mdoc{font-size:12.5px;line-height:1.45}body.printdoc .mdoc .mt td{padding:3px 6px}body.printdoc .mdoc .sec{margin:7px 0 3px;padding:2px 8px}body.printdoc .mdoc .box{padding:5px 8px;min-height:0}body.printdoc .mdoc h2{margin:6px 0 3px;font-size:19px}body.printdoc .mdoc .mh img{height:52px}body.printdoc .mdoc .sig small{margin-top:10px}@page{size:A4;margin:12mm}}';
    document.head.appendChild(st);
  }
  // المشرف التعليمي يظهر في المساءلة فقط إذا كانت المخالفة أكاديمية (البنود 1/4 – 13/4)
  function violAcad(v) { return /^\s*([1-9]|1[0-3])\/4(?!\d)/.test(String(v || '')); }
  function violDocHtml(sec, row) {
    var g = function (re) { return colVal(sec, row, re).trim(); };
    var no = g(/^رقم$/), tch = g(/^المعلم$/), sub = g(/^المادة$/), dt = g(/تاريخ المخالفة/), by = g(/الراصد/), vio = g(/^المخالفة$/),
      desc = g(/وصف الواقعة/), rep_ = g(/^التكرار$/), dec = clean(g(/القرار ▼|③ القرار|^القرار$/)), decD = g(/تاريخ القرار/), note = g(/^ملاحظات$/);
    var R = cleanReply(g(/إفادة المعلم/));
    if (!decD && dec) { // تاريخ القرار = تاريخ رد المعلم، وإن لم يرد فبعد إرسال المساءلة بـ 24 ساعة
      var rm = /رد بالبريد[^)]*?(\d{4})\/(\d{1,2})\/(\d{1,2})/.exec(g(/إفادة المعلم/)), vm = /(\d{4})[\/-](\d{1,2})[\/-](\d{1,2})/.exec(dt);
      if (rm) decD = rm[1] + '/' + ('0' + rm[2]).slice(-2) + '/' + ('0' + rm[3]).slice(-2);
      else if (vm) { var nd = new Date(+vm[1], +vm[2] - 1, +vm[3] + 1); decD = nd.getFullYear() + '/' + ('0' + (nd.getMonth() + 1)).slice(-2) + '/' + ('0' + nd.getDate()).slice(-2); }
    }
    var dots = '<div class="dots">..........................................................................................\n..........................................................................................\n..........................................................................................</div>';
    var td = function (k, v) { return '<td class="k">' + esc(k) + '</td><td>' + (v ? esc(v) : '&nbsp;') + '</td>'; };
    var today = todayISO().replace(/-/g, '/');
    return '<div class="mdoc" id="mdoc">' +
      '<div class="mh"><img src="icons/logo.png" alt="AL-AMJAD"><div class="n"><b>مدارس الأمجاد العالمية</b><span>AL-AMJAD INTERNATIONAL SCHOOLS</span><i>Learning for the life</i></div><div class="o">قسم البنين<br>وكالة شؤون المعلمين</div></div>' +
      '<h2>نموذج مساءلة إدارية</h2>' +
      '<table class="mt"><tr>' + td('رقم المساءلة', no) + td('تاريخ النموذج', dt || today) + '</tr></table>' +
      '<div class="sec">أولاً: بيانات المعلم</div><table class="mt"><tr>' + td('اسم المعلم', tch) + (sub ? td('المادة', sub) : '') + '</tr></table>' +
      '<div class="sec">ثانياً: بيانات المخالفة</div><table class="mt">' +
      '<tr>' + td('تاريخ المخالفة', dt) + td('جهة الرصد', by) + '</tr>' +
      '<tr><td class="k">المخالفة</td><td colspan="3">' + esc(vio) + '</td></tr>' +
      '<tr><td class="k">وصف الواقعة</td><td colspan="3">' + (desc ? esc(desc) : '&nbsp;') + '</td></tr>' +
      '<tr>' + td('رقم التكرار', rep_) + td('مدة احتساب التكرار', '180 يوماً') + '</tr></table>' +
      '<div class="sec">ثالثاً: طلب الإفادة</div><div class="box">المكرم الأستاذ/ ' + esc(tch) + '      المحترم\nالسلام عليكم ورحمة الله وبركاته، وبعد:\nعملاً بالمادة (71) من نظام العمل، نأمل إفادتنا خطياً عن أسباب المخالفة الموضحة أعلاه خلال (24 ساعة) من وقت استلامكم هذا النموذج، علماً بأنه في حال عدم الرد يُتخذ القرار وفق لائحة الجزاءات المعتمدة.</div>' +
      '<div class="sec">رابعاً: إفادة المعلم</div>' + (R.text ? '<div class="box">' + esc(R.text) + '</div>' : dots) +
      '<table class="mt"><tr>' + td('تاريخ الإفادة', R.date) + td('طريقة الرد', R.text ? (R.mail ? 'بالبريد الإلكتروني' : 'خطياً') : '') + '</tr></table>' +
      '<div class="sec">خامساً: قرار الإدارة</div><table class="mt">' +
      '<tr><td class="k">القرار</td><td colspan="3"><b>' + (dec ? esc(dec) : '&nbsp;') + '</b></td></tr>' +
      '<tr><td class="k">ملاحظات</td><td colspan="3">' + (note ? esc(note) : '&nbsp;') + '</td></tr>' +
      '<tr>' + td('تاريخ القرار', decD || (dec ? today : '')) + '<td class="k">الحالة</td><td>' + esc(clean(g(/^الحالة$/))) + '</td></tr></table>' +
      '<div class="sig"' + (violAcad(vio) ? '' : ' style="grid-template-columns:repeat(2,1fr)"') + '><div><b>وكيل شؤون المعلمين</b>نصير الماجري<small>التوقيع: <span data-sig="admin" data-dots="................">................</span></small></div>' + (violAcad(vio) ? '<div><b>المشرف التعليمي</b>محمد صابر رمضان<small>التوقيع: <span data-sig="sup" data-dots="................">................</span></small></div>' : '') + '<div><b>مدير الأقسام</b>سعد سعود العتيبي<small>التوقيع: <span data-sig="dir" data-dots="................">................</span></small></div></div>' +
      '<div style="border:2px solid #1A9BD7;border-radius:8px;padding:6px 10px;margin-top:10px"><div class="sec">سادساً: رأي وقرار المدير العام للمجمع (القرار النهائي)</div><table class="mt"><tr><td class="k">الرأي</td><td colspan="3" data-gm="op">&nbsp;</td></tr><tr><td class="k">القرار النهائي</td><td colspan="3"><b data-gm="dec">&nbsp;</b></td></tr><tr><td class="k">التاريخ</td><td data-gm="date">&nbsp;</td><td class="k">التوقيع</td><td><span data-sig="gm" data-dots="................">................</span></td></tr></table><div style="text-align:center;font-size:12px"><b>المدير العام للمجمع</b> – سعيد آل درعان</div></div>' +
      '<div class="box" style="margin-top:12px"><b>العلم بالجزاء (المادة 72 من نظام العمل):</b> أقرّ أنا الموقع أدناه بعلمي بالقرار المتخذ بحقي.\nاسم المعلم: ' + esc(tch) + '          التوقيع: <span data-sig="t" data-dots="........................">........................</span></div>' +
      '<div class="ft">سري – يُحفظ أصل هذا النموذج في الملف الخاص بالمعلم</div></div>';
  }
  function openViolDoc(sec, row) {
    docCss();
    var no = colVal(sec, row, /^رقم$/).trim(), tch = colVal(sec, row, /^المعلم$/).trim();
    var fname = ('مساءلة ' + no + ' - ' + tch).replace(/[\\/:*?"<>|]/g, '-') + '.pdf';
    var vdec = colVal(sec, row, /القرار ▼|③ القرار|^القرار$/), vkind = /إنذار|انذار/.test(vdec) ? 'إنذار كتابي' : /لفت\s*(ال)?نظر/.test(vdec) ? 'لفت نظر' : '';
    var ov = document.createElement('div'); ov.className = 'docov';
    ov.innerHTML = '<div class="docbar"><button class="btn small" id="dpr">🖨️ طباعة</button><button class="btn small green" id="dsh">📤 إرسال PDF</button><button class="btn small ghost" id="dml">📧 للمعلم بالبريد</button>' + (vkind ? '<button class="btn small" id="dlt" style="background:' + (vkind === 'إنذار كتابي' ? '#a8322a' : '#137aab') + ';border-color:transparent">📄 خطاب ' + vkind + ' (PDF)</button><button class="btn small ghost" id="dltm">📧 الخطاب للمعلم</button><button class="btn small ghost" id="dlts">✍️ توقيع الخطاب</button>' : '') + '<button class="btn small ghost" id="ddl">⬇ حفظ PDF</button><button class="btn small ghost" id="dsg">✍️ التوقيعات</button><button class="btn small ghost" id="dcl">✕ إغلاق</button></div>' + violDocHtml(sec, row);
    document.body.appendChild(ov); document.body.classList.add('printdoc');
    var close = function () { ov.remove(); document.body.classList.remove('printdoc'); };
    document.getElementById('dcl').onclick = close;
    document.getElementById('dpr').onclick = function () { window.print(); };
    var fillSig = function () {
      api('sigList', { doc: 'viol', id: no }).then(function (j) {
        Object.keys(j.roles).forEach(function (k) { var x = j.roles[k], el = ov.querySelector('[data-sig="' + k + '"]'); if (el) el.innerHTML = x.img ? '<img src="' + x.img + '" style="height:44px;max-width:160px;vertical-align:middle">' : el.getAttribute('data-dots'); });
      }).catch(function () {});
    };
    fillSig();
    api('gmList', {}, 60000).then(function (g) { var x = (g.list || []).filter(function (y) { return String(y.no) === String(no); })[0]; if (x && x.gm) ['op', 'dec', 'date'].forEach(function (k) { var el = ov.querySelector('[data-gm="' + k + '"]'); if (el) el.textContent = x.gm[k] || ''; }); }).catch(function () {});
    document.getElementById('dsg').onclick = function () { ready = null; sigManager('viol', no, { admin: 'نصير الماجري', sup: 'محمد صابر رمضان', dir: 'سعد سعود العتيبي', gm: 'سعيد آل درعان', t: tch }, function () { ready = null; fillSig(); }); };
    // ملف PDF يُنشأ في خادم المدرسة (Google) فيظهر الخط العربي سليماً، وتُحفظ نسخة سرية في درايف
    var make = function (btn) {
      var t = btn.textContent; btn.disabled = true; btn.textContent = '⏳ جارٍ إنشاء PDF…';
      return api('violPdf', { no: no }, 90000).then(function (r) {
        btn.disabled = false; btn.textContent = t;
        var bin = atob(r.b64), u = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
        return new Blob([u], { type: 'application/pdf' });
      }, function (e) { btn.disabled = false; btn.textContent = t; if (e.auth) { close(); logout(true); } throw e; });
    };
    var save = function (blob) {
      var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = fname;
      document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
    };
    var errMsg = function (e) { if (!e.auth) toast(e.net ? 'تعذر الاتصال، حاول مرة أخرى' : e.message, 5000); };
    document.getElementById('ddl').onclick = function () { make(this).then(save).catch(errMsg); };
    var letter = function (b, mail) {
      var t = b.textContent;
      if (mail && !confirm('إرسال خطاب ' + vkind + ' إلى بريد أ. ' + tch + '؟')) return;
      b.disabled = true; b.textContent = '⏳ جارٍ التجهيز…';
      api('violLetter', { no: no, mail: mail }, 90000).then(function (r) {
        b.disabled = false; b.textContent = t;
        if (mail) return toast('✓ أُرسل الخطاب إلى ' + r.to, 5000);
        var bin = atob(r.b64), u = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
        var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([u], { type: 'application/pdf' })); a.download = r.name.replace(/[\\/:*?"<>|]/g, '-');
        document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
        toast('✓ نُزّل الخطاب، وحُفظت نسخة في مجلد المساءلات (سري)', 5000);
      }).catch(function (e) { b.disabled = false; b.textContent = t; if (e.auth) { close(); return logout(true); } errMsg(e); });
    };
    if (document.getElementById('dlt')) { document.getElementById('dlt').onclick = function () { letter(this, 0); }; document.getElementById('dltm').onclick = function () { letter(this, 1); };
      document.getElementById('dlts').onclick = function () { sigManager('vlt', no, { admin: 'نصير الماجري', dir: 'سعد سعود العتيبي', t: tch }, function () { toast('✓ حُفظ التوقيع، وسيظهر في الخطاب عند إنشائه', 4000); }); }; }
    document.getElementById('dml').onclick = function () {
      var b = this; if (!confirm('إرسال نموذج المساءلة PDF إلى بريد أ. ' + tch + '؟')) return;
      b.disabled = true; var t = b.textContent; b.textContent = '⏳ جارٍ الإرسال…';
      api('violMail', { no: no }, 90000).then(function (r) { b.disabled = false; b.textContent = t; toast('✓ أُرسل النموذج إلى ' + r.to, 5000); })
        .catch(function (e) { b.disabled = false; b.textContent = t; if (e.auth) { close(); return logout(true); } errMsg(e); });
    };
    // المشاركة تحتاج ضغطة مباشرة من المستخدم؛ إن انتهت مهلتها أثناء تجهيز الملف يصبح الزر «مشاركة الملف الآن»
    var ready = null, shareBtn = document.getElementById('dsh');
    var share = function (blob) {
      var file = new File([blob], fname, { type: 'application/pdf' });
      if (!(navigator.canShare && navigator.canShare({ files: [file] }))) { save(blob); toast('تم حفظ الملف، أرفقه في واتساب أو البريد', 5000); return; }
      navigator.share({ files: [file], title: fname.replace(/\.pdf$/, '') }).then(function () { ready = null; shareBtn.textContent = '📤 إرسال PDF'; })
        .catch(function (e) {
          if (e && e.name === 'NotAllowedError') { shareBtn.textContent = '📤 الملف جاهز – اضغط للمشاركة'; toast('الملف جاهز، اضغط الزر مرة أخرى للمشاركة', 4000); }
          else if (e && e.name !== 'AbortError') save(blob);
        });
    };
    shareBtn.onclick = function () {
      if (ready) return share(ready);
      make(this).then(function (blob) { ready = blob; share(blob); }).catch(errMsg);
    };
  }

  // ---------- حصر عدم رصد الغياب: من لم يرصد، وأي الفصول لم تُرصد ----------
  function waNum(p) { p = String(p || '').replace(/\D/g, ''); if (/^05\d{8}$/.test(p)) return '966' + p.slice(1); if (/^5\d{8}$/.test(p)) return '966' + p; if (/^00/.test(p)) return p.slice(2); return p; }
  // ---------- المناوبة والإشراف اليومي ----------
  function viewDuty() {
    var back = '<button class="back" data-go="#/home">→ الرئيسية</button>';
    var D = { date: todayISO(), data: null };
    var TIC = { 'حضور الدوام': '🕕', 'الطابور الصباحي': '🧍', 'المناوبة الصباحية': '🌅', 'إشراف الفسحة': '☕', 'المناوبة المسائية': '🌇' };
    h(back + '<h1>🛡️ الحضور والمناوبة والطابور</h1>' +
      '<div class="card"><div class="toolbar" style="gap:8px;flex-wrap:wrap"><label>اليوم <input type="date" id="dud" value="' + D.date + '"></label>' +
      '<button class="btn small ghost" id="dur">↻ تحديث</button> <a class="btn small ghost" id="dus" target="_blank" rel="noopener" href="#">✏️ تعديل جدول المناوبة</a></div>' +
      '<div class="muted" style="font-size:13px">علّم على كل معلم: موجود أو غير موجود. عند «غير موجود» أو «متأخر» يمكنك إرسال مساءلة عدم الالتزام مباشرة إلى بريده. المعلم الغائب اليوم لا يظهر في الطابور ولا الإشراف ولا المناوبة.</div></div>' +
      '<div id="duack"></div><div id="dub"><div class="loading">جارٍ التحميل…</div></div>');
    ackCard();
    document.getElementById('dud').onchange = function () { D.date = this.value || todayISO(); load(); };
    document.getElementById('dur').onclick = load;
    function chip(s) {
      if (s.status === 'موجود') return '<span class="chip ok">✓ موجود' + (s.at ? ' ' + esc(s.at) : '') + '</span>';
      if (s.status === 'متأخر') return '<span class="chip warn">⏱ متأخر' + (s.at ? ' ' + esc(s.at) : '') + '</span>';
      if (s.status === 'غير موجود') return '<span class="chip bad">✗ غير موجود</span>';
      return '<span class="chip">لم يُرصد</span>';
    }
    function draw() {
      var j = D.data, b = document.getElementById('dub');
      if (j.sheetUrl) document.getElementById('dus').href = j.sheetUrl;
      if (j.weekend || !j.groups.length) { b.innerHTML = '<div class="infoline">' + esc(j.day) + ' – لا توجد مناوبات في هذا اليوم.</div>'; return; }
      // الأجزاء الخمسة بالترتيب، كل جزء في تبويب مستقل
      var PARTS = [['المناوبة الصباحية', '🌅 المناوبة الصباحية'], ['الطابور الصباحي', '🧍 الطابور الصباحي'], ['حضور الدوام', '🕕 الحضور والغياب والتأخر'], ['إشراف الفسحة', '☕ إشراف الفسح'], ['المناوبة المسائية', '🌇 المناوبة المسائية']];
      var known = PARTS.map(function (x) { return x[0]; });
      j.groups.forEach(function (g) { if (known.indexOf(g.type) < 0) { known.push(g.type); PARTS.push([g.type, '• ' + g.type]); } });
      var pst = function (k) { var t = 0, d = 0, bad = 0; j.groups.forEach(function (g) { if (g.type !== k) return; g.slots.forEach(function (s) { t++; if (s.status) d++; if (s.status && s.status !== 'موجود') bad++; }); }); return { t: t, d: d, bad: bad }; };
      var avail = PARTS.filter(function (x) { return pst(x[0]).t; });
      if (!D.tab || !avail.some(function (x) { return x[0] === D.tab; })) { var firstOpen = avail.filter(function (x) { var q = pst(x[0]); return q.d < q.t; })[0]; D.tab = (firstOpen || avail[0] || [''])[0]; }
      var left = j.sum.total - j.sum.here - j.sum.absent;
      var html = '<div class="card" style="text-align:center"><div style="font-size:15px">' + esc(j.day + ' ' + j.date.split('-').reverse().join('/')) + '</div>' +
        '<div class="kpis" style="margin-top:8px"><div class="kpi"><b style="color:var(--green)">' + j.sum.here + '</b><span>موجود</span></div>' +
        '<div class="kpi"><b style="color:#c0392b">' + j.sum.absent + '</b><span>غير موجود / متأخر</span></div><div class="kpi"><b>' + left + '</b><span>لم يُرصد</span></div></div></div>';
      html += '<div class="dutabs">' + avail.map(function (x, i) {
        var q = pst(x[0]), done = q.d >= q.t;
        return '<button class="dutab' + (x[0] === D.tab ? ' on' : '') + (done ? ' done' : '') + '" data-tab="' + esc(x[0]) + '"><span class="dun">' + (i + 1) + '</span>' + esc(x[1]) +
          '<small>' + (done ? '✓ ' : '') + q.d + ' / ' + q.t + (q.bad ? ' · ✗ ' + q.bad : '') + '</small></button>';
      }).join('') + '</div>';
      var cur = PARTS.filter(function (x) { return x[0] === D.tab; })[0] || ['', ''];
      html += '<div class="duhead">' + esc(cur[1]) + '</div>';
      if (D.tab !== 'حضور الدوام' && j.hid && j.hid[D.tab] && j.hid[D.tab].length) html += '<div class="card" style="border-inline-start:5px solid #95a5a6;font-size:13.5px">🚫 <b>غائبون اليوم – لا يُرصدون هنا:</b> ' + j.hid[D.tab].map(function (t) { var a = (j.absent || []).filter(function (x) { return x.t === t; })[0]; return 'أ. ' + esc(t) + (a ? ' <small class="muted">(' + esc(a.src === 'حضور الدوام' ? 'غير موجود في الحضور' : 'مسجّل في غياب المعلمين') + ')</small>' : ''); }).join('، ') + '<div class="muted" style="font-size:12px;margin-top:3px">حتى لا تصدر للمعلم الغائب أكثر من مساءلة. يكفي رصد غيابه في «الحضور والغياب والتأخر».</div></div>';
      j.groups.forEach(function (g, gi) {
        if (g.type !== D.tab) return;
        html += '<h2 class="sec">' + (TIC[g.type] || '•') + ' ' + esc(g.type) + (g.place && g.place !== 'جميع المراحل' ? ' – ' + esc(g.place) : '') + (g.type === 'الطابور الصباحي' || g.type === 'حضور الدوام' ? ' <small class="muted">' + g.slots.length + ' معلم</small>' : '') +
          (g.time ? ' <small class="muted">(' + esc(g.time) + ')</small>' : '') + '</h2>';
        g.slots.forEach(function (s, si) {
          var bd = s.status === 'موجود' ? 'var(--green)' : s.status ? '#c0392b' : 'var(--line)';
          html += '<div class="card" style="border-inline-start:5px solid ' + bd + '"><div style="display:flex;justify-content:space-between;gap:6px;flex-wrap:wrap;align-items:center">' +
            '<b>' + (g.place === 'جميع المعلمين' || g.type === 'الطابور الصباحي' ? (si + 1) : esc(s.no)) + ') أ. ' + esc(s.t) + '</b>' + chip(s) + '</div>' +
            (g.type === 'الطابور الصباحي' || g.type === 'حضور الدوام' ? '<div style="height:6px"></div>' : '<div class="muted" style="font-size:13px;margin:4px 0 8px">' + esc(s.task) + '</div>') +
            (s.viol ? '<div style="font-size:13px;font-weight:700;color:#a8322a;margin-bottom:6px">📄 صدرت مساءلة رقم ' + esc(s.viol) + '</div>' : '') +
            (s.note ? '<div style="font-size:13px;margin-bottom:6px">ملاحظة: ' + esc(s.note) + '</div>' : '') +
            '<div class="vbtns" style="flex-wrap:wrap;gap:6px">' +
            '<button class="btn small' + (s.status === 'موجود' ? '' : ' ghost') + '" data-m="موجود" data-g="' + gi + '" data-s="' + si + '">✓ موجود</button>' +
            '<button class="btn small' + (s.status === 'متأخر' ? '' : ' ghost') + '" data-m="متأخر" data-g="' + gi + '" data-s="' + si + '">⏱ متأخر</button>' +
            '<button class="btn small' + (s.status === 'غير موجود' ? '' : ' ghost') + '" data-m="غير موجود" data-g="' + gi + '" data-s="' + si + '">✗ غير موجود</button>' +
            (s.status && (s.status !== 'موجود') && !s.viol && s.inList ? '<button class="btn small" style="background:#c0392b;border-color:#c0392b" data-v="1" data-g="' + gi + '" data-s="' + si + '">📄 إرسال مساءلة</button>' : '') +
            (s.status && !s.viol ? '<button class="btn small ghost" data-m="" data-g="' + gi + '" data-s="' + si + '">↺ إلغاء</button>' : '') +
            '</div>' + (!s.inList ? '<div class="muted" style="font-size:12px;margin-top:4px">ليس في قائمة المعلمين، فلا تصدر له مساءلة من التطبيق.</div>' : '') + '</div>';
        });
      });
      var ix = -1; avail.forEach(function (x, i) { if (x[0] === D.tab) ix = i; });
      if (ix >= 0) html += '<div class="dunav">' + (ix > 0 ? '<button class="btn small ghost" data-tab="' + esc(avail[ix - 1][0]) + '">→ ' + esc(avail[ix - 1][1]) + '</button>' : '<span></span>') +
        (ix < avail.length - 1 ? '<button class="btn small" data-tab="' + esc(avail[ix + 1][0]) + '">' + esc(avail[ix + 1][1]) + ' ←</button>' : '') + '</div>';
      b.innerHTML = html;
      Array.prototype.forEach.call(b.querySelectorAll('[data-tab]'), function (x) { x.onclick = function () { D.tab = x.dataset.tab; draw(); var t = b.querySelector('.dutabs'); if (t) t.scrollIntoView({ block: 'start', behavior: 'smooth' }); }; });
      Array.prototype.forEach.call(b.querySelectorAll('[data-m]'), function (x) {
        x.onclick = function () { var s = j.groups[+x.dataset.g].slots[+x.dataset.s], st = x.dataset.m; if (st === s.status && st) return; if (st === 'موجود' || st === '') mark(x, s, st, false, ''); else ask(s, st); };
      });
      Array.prototype.forEach.call(b.querySelectorAll('[data-v]'), function (x) {
        x.onclick = function () { var s = j.groups[+x.dataset.g].slots[+x.dataset.s]; ask(s, s.status); };
      });
    }
    function ask(s, st) {
      var g = D.data.groups.filter(function (x) { return x.slots.indexOf(s) >= 0; })[0];
      var what = g.type === 'حضور الدوام' ? (st === 'متأخر' ? 'التأخر عن الدوام' : 'الغياب عن الدوام') : g.type === 'إشراف الفسحة' ? 'الإشراف في الفسحة' : g.type === 'الطابور الصباحي' ? (st === 'متأخر' ? 'التأخر عن الطابور الصباحي' : 'حضور الطابور الصباحي') : g.type;
      var ov = document.createElement('div'); ov.className = 'overlay';
      ov.innerHTML = '<div class="sheetbox" role="dialog" aria-modal="true"><div class="sheethead"><b>' + (st === 'متأخر' ? '⏱ تأخر' : '✗ عدم حضور') + ' أ. ' + esc(s.t) + '</b><button class="x" id="dcl" aria-label="إغلاق">✕</button></div>' +
        '<div style="padding:14px 16px;overflow:auto"><p style="margin-top:0">' + esc(what) + ' – ' + esc(s.task) + '</p>' +
        (g.type === 'حضور الدوام' && st === 'متأخر' ? '<label>مدة التأخر <select id="dlate"><option value="1">حتى 15 دقيقة (بند 1/1)</option><option value="3">من 15 إلى 30 دقيقة (بند 3/1)</option><option value="5">من 30 إلى 60 دقيقة (بند 5/1)</option><option value="7">أكثر من ساعة (بند 7/1)</option></select></label>' : '') +
        '<label>ملاحظة (اختياري)<textarea id="dnote" rows="2" placeholder="مثال: حضر 6:40 / أبلغ بعذر">' + esc(s.note) + '</textarea></label>' +
        (s.inList ? '<p class="muted" style="font-size:13px">«تسجيل وإرسال مساءلة» يرصد مخالفة «' + esc(g.type === 'حضور الدوام' ? (st === 'متأخر' ? 'التأخر عن مواعيد الحضور للعمل' : 'الغياب دون إذن كتابي أو عذر مقبول (11/1)') : g.type === 'الطابور الصباحي' ? (st === 'متأخر' ? 'التأخر عن حضور الطابور الصباحي' : 'عدم حضور الطابور الصباحي') : 'عدم الالتزام ب' + what) + '» في «رصد المخالفات» ويرسل نموذج المساءلة PDF إلى بريد المعلم' + (s.email ? '' : ' (لا يوجد بريد له في ورقة «المعلمون»، فستُسجَّل المساءلة دون إرسال)') + '.</p>' : '') +
        '</div><div class="actions" style="display:flex;gap:8px;flex-wrap:wrap">' +
        (s.inList && !s.viol ? '<button class="btn" id="dyes" style="background:#c0392b;border-color:#c0392b">📄 تسجيل وإرسال مساءلة</button>' : '') +
        '<button class="btn ghost" id="dno">تسجيل فقط دون مساءلة</button></div></div>';
      document.body.appendChild(ov);
      var close = function () { ov.remove(); };
      document.getElementById('dcl').onclick = close;
      ov.onclick = function (e) { if (e.target === ov) close(); };
      var go = function (viol) { var n = document.getElementById('dnote').value.trim(), lt = document.getElementById('dlate'), lv = lt ? lt.value : ''; if (lt) n = lt.options[lt.selectedIndex].text.replace(/ \(.*$/, '') + (n ? ' – ' + n : ''); close(); mark(null, s, st, viol, n, lv); };
      var y = document.getElementById('dyes'); if (y) y.onclick = function () { go(true); };
      document.getElementById('dno').onclick = function () { go(false); };
    }
    function mark(btn, s, st, viol, note, late) {
      if (btn) { btn.disabled = true; }
      var bx = document.getElementById('dub');
      toast(viol ? '⏳ جارٍ رصد المخالفة وإرسال المساءلة… (حتى 30 ثانية)' : '⏳ جارٍ الحفظ…', viol ? 30000 : 3000);
      api('dutyMark', { id: s.id, status: st, note: note, viol: !!viol, late: late || '' }, viol ? 120000 : 45000).then(function (r) {
        if (viol) {
          if (r.viol && r.queued) toast('✓ صدرت المساءلة رقم ' + r.viol + ' · تُرسل للمعلم ' + (r.at === '15' ? 'خلال 15 دقيقة' : 'الساعة 1:15 ظهراً') + ' · يمكنك تعديلها قبل ذلك من «نماذج المساءلات»', 7000);
          else if (r.viol && r.to) toast('✓ صدرت المساءلة رقم ' + r.viol + ' وأُرسلت إلى ' + r.to, 7000);
          else if (r.viol && r.already) toast('صدرت مساءلة رقم ' + r.viol + ' لهذه المناوبة من قبل', 6000);
          else if (r.viol) toast('✓ صدرت المساءلة رقم ' + r.viol + (r.mailErr ? ' · لم تُرسل: ' + r.mailErr : ''), 8000);
          else toast('✓ رُصدت المخالفة. ستظهر في «رصد المخالفات» خلال دقيقة، وأرسل المساءلة من «نماذج المساءلات»', 9000);
        } else toast('✓ تم الحفظ');
        load(true);
      }).catch(function (e) { if (btn) btn.disabled = false; if (e.auth) return logout(true); toast(e.net ? 'تعذر الاتصال' : e.message, 7000); if (bx && !D.data) load(); });
    }
    function load(quiet) {
      var b = document.getElementById('dub'); if (!b) return;
      if (!quiet) b.innerHTML = '<div class="loading">جارٍ التحميل…</div>';
      api('dutyGet', { date: D.date }, 60000).then(function (j) { if (j.date !== D.date) return; D.data = j; if (document.getElementById('dub')) draw(); }).catch(function (e) {
        if (e.auth) return logout(true);
        var b2 = document.getElementById('dub'); if (b2) b2.innerHTML = '<div class="err">' + esc(e.net ? 'تعذر الاتصال بالإنترنت' : e.message) + '</div>';
      });
    }
    load();
  }

  // إقرار المعلمين بالاطلاع على جدول المناوبة (رابط «اطّلعت» في البريد)
  function ackCard() {
    var box = document.getElementById('duack'); if (!box) return;
    api('dutyAckList', {}, 60000).then(function (j) {
      if (!document.getElementById('duack')) return;
      var tot = j.yes.length + j.no.length;
      box.innerHTML = '<div class="card"><div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;align-items:center">' +
        '<b>📑 الإقرار بالاطلاع على جدول المناوبة: ' + j.yes.length + ' من ' + tot + '</b>' +
        '<span style="display:flex;gap:6px;flex-wrap:wrap">' + (j.no.length ? '<button class="btn small" id="ackm">📧 إرسال الجدول لمن لم يُقر (' + j.no.length + ')</button>' : '') +
        '<button class="btn small ghost" id="acka">📧 إرسال للجميع</button></span></div>' +
        (j.no.length ? '<details style="margin-top:6px"><summary class="muted">لم يُقر بعد</summary><div style="font-size:14px;margin-top:4px">' + j.no.map(function (x) { return esc(x.t) + (x.noMail ? ' <small class="muted">(لا يوجد بريد)</small>' : ''); }).join('، ') + '</div></details>' : '') +
        (j.yes.length ? '<details style="margin-top:4px"><summary class="muted">أقرّوا</summary><div style="font-size:14px;margin-top:4px">' + j.yes.map(function (x) { return esc(x.t) + ' <small class="muted">' + esc(x.at) + '</small>'; }).join('، ') + '</div></details>' : '') +
        '<div class="muted" style="font-size:12px;margin-top:6px">يصل كل معلم بريد فيه مهامه في الجدول وزر «✓ اطّلعت»، ويُسجَّل اطلاعه في ورقة «إقرارات الاطلاع».</div></div>';
      var send = function (only, b) {
        if (!confirm(only === 'missing' ? 'إرسال جدول المناوبة بالبريد لمن لم يُقر بعد؟' : 'إرسال جدول المناوبة بالبريد لجميع المعلمين؟')) return;
        b.disabled = true; b.textContent = '⏳ جارٍ الإرسال…';
        api('dutyRosterSend', { only: only }, 240000).then(function (r) {
          toast('✓ أُرسل الجدول إلى ' + r.sent.length + ' معلم' + (r.noMail.length ? ' · بلا بريد: ' + r.noMail.join('، ') : ''), 8000); ackCard();
        }).catch(function (e) { b.disabled = false; toast(e.message, 7000); });
      };
      var m = document.getElementById('ackm'); if (m) m.onclick = function () { send('missing', m); };
      var a = document.getElementById('acka'); a.onclick = function () { send('all', a); };
    }).catch(function () { box.innerHTML = ''; });
  }

  // إنذارات الغياب المتكرر (3 / 5 / 10 أيام بدون عذر) – تُجهَّز وتُرسل بعد اعتماد الوكيل
  // ===== سجل استئذان الطلاب (الوكيل والمدير والموجه) =====
  function canSlv() { return !!state.token && /admin|director|counselor/.test(((state.user || {}).roles || []).join(',')); }
  function viewStdLeave() {
    var back = '<button class="back" data-go="#/home">→ الرئيسية</button>';
    h(back + '<h1>🚸 سجل استئذان الطلاب</h1><div class="card muted" style="font-size:13px">يُسجَّل هنا كل طالب يخرج أثناء الدوام: الصف والطالب، السبب، المستلم وصلته وهويته وجواله، ومن أذن بالخروج، مع توقيع المستلم على الشاشة. يظهر الطالب للمعلم «مستأذن» تلقائياً عند رصد الغياب. يطّلع على السجل الوكيل والمدير والموجه الطلابي، ويُطبع سجلاً رسمياً لأي فترة.</div>' +
      '<div class="card"><h2 class="sec" style="margin-top:0">➕ استئذان جديد</h2><div id="slf"><div class="loading">جارٍ التحميل…</div></div></div>' +
      '<div class="toolbar" style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">من <input type="date" id="sf"> إلى <input type="date" id="st"><button class="btn small ghost" id="sgo" type="button">عرض</button><button class="btn small ghost" id="sprint" type="button">🖨️ طباعة السجل</button><a class="btn small ghost" id="ssheet" target="_blank" rel="noopener" href="#">📄 الورقة</a></div>' +
      '<div id="slb"><div class="loading">جارٍ التحميل…</div></div>');
    var M = null, J = null, $ = function (id) { return document.getElementById(id); };
    var opt = function (L, ph) { return (ph ? '<option value="">' + ph + '</option>' : '') + L.map(function (x) { return '<option>' + esc(x) + '</option>'; }).join(''); };
    function nowHm() { var d = rNow(); return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); }
    function form() {
      $('slf').innerHTML = '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">' +
        '<label>الصف<select id="scl">' + opt(M.classes, '— الصف —') + '</select></label><label>الطالب<select id="snm"><option value="">— اختر الصف أولاً —</option></select></label>' +
        '<label>السبب<select id="srs">' + opt(M.reasons, '— السبب —') + '</select></label><label>وقت الخروج<input type="time" id="stm" value="' + nowHm() + '"></label></div>' +
        '<label>تفاصيل السبب <small class="muted">(إلزامية عند «أخرى»)</small><input id="sdt" maxlength="200"></label>' +
        '<details id="sopt" style="margin-top:6px"><summary style="cursor:pointer;font-weight:bold;color:#1A9BD7">➕ بيانات المستلم وموافقة ولي الأمر (اختياري)</summary><div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:6px"><label>من يستلمه؟<select id="srl">' + opt(M.rel, '— اختر —') + '</select></label><label id="srcw">اسم المستلم الكامل<input id="src" maxlength="80"></label>' +
        '<label><span id="sidl">هوية المستلم</span><input id="sid" inputmode="numeric" maxlength="10"></label><label><span id="sphl">جوال المستلم</span><input id="sph" inputmode="tel" maxlength="14" placeholder="05xxxxxxxx"></label>' +
        '<label id="strw" style="display:none">وسيلة الخروج<select id="str">' + opt(M.trans || [], '— الوسيلة —') + '</select></label><label>موافقة ولي الأمر<select id="scn">' + opt(M.consent || [], '— كيف وافق؟ —') + '</select></label><label>رقم أو اسم ولي الأمر الموافق<input id="scx" maxlength="100"></label></div></details>' +
        '<div id="serr" class="err" style="display:none"></div><button class="btn" id="ssave" type="button" style="margin-top:8px;width:100%">حفظ الاستئذان ✓</button>';
      $('scl').onchange = function () { $('snm').innerHTML = opt(M.roster[this.value] || [], '— الطالب —'); };
      $('srl').onchange = function () { var me = this.value === M.self; $('srcw').style.display = me ? 'none' : ''; $('strw').style.display = me ? '' : 'none'; $('sidl').textContent = me ? 'هوية الطالب (اختياري)' : 'هوية المستلم'; $('sphl').textContent = me ? 'جوال الطالب (اختياري)' : 'جوال المستلم'; };
      $('ssave').onclick = function () { save(false); };
    }
    function save(force) {
      var e = $('serr'); e.style.display = 'none';
      var d = { cls: $('scl').value, name: $('snm').value, reason: $('srs').value, det: $('sdt').value, tout: $('stm').value, rec: $('src').value, rel: $('srl').value, rid: $('sid').value, rph: $('sph').value, trans: $('str').value, consent: $('scn').value, cnote: $('scx').value, force: force };
      var b = $('ssave'); b.disabled = true;
      api('slvAdd', { d: d }).then(function (j) {
        b.disabled = false;
        if (!j.ok && j.dup) { if (confirm(j.error + '\nتسجيل استئذان آخر له؟')) save(true); return; }
        toast('✓ سُجّل الاستئذان ' + j.no); form(); if (d.rel === M.self || (d.rel && d.rec)) sign(j.no, d.rel === M.self ? d.name : d.rec, d.rel === M.self); else load();
      }).catch(function (x) { b.disabled = false; if (x.auth) return logout(true); e.textContent = x.message; e.style.display = 'block'; });
    }
    function sign(no, rec, self) {
      sigPad((self ? 'توقيع الطالب: ' : 'توقيع المستلم: ') + rec + ' (استئذان ' + no + ')', function (img) {
        return api('slvSet', { no: no, op: 'sig', img: img }).then(function () { toast('✓ حُفظ التوقيع'); load(); });
      });
      load();
    }
    function parentMsg(x) {
      return 'السلام عليكم ورحمة الله وبركاته\nولي أمر الطالب: ' + x.name + ' – الصف ' + x.cls + '\nنفيدكم بأنه تم استئذان ابنكم من المدرسة اليوم ' + x.day + ' ' + x.date.split('-').reverse().join('/') + ' الساعة ' + x.tout +
        '\nالسبب: ' + x.reason + (x.det ? ' – ' + x.det : '') + (x.rec ? '\nالمستلم: ' + x.rec + ' (' + x.rel + ')' : '') + '\n\nوكالة شؤون الطلاب – مدارس الأمجاد العالمية (قسم البنين)';
    }
    function render() {
      var b = $('slb'); if (!b || !J) return;
      if (!J.list.length) { b.innerHTML = '<div class="infoline">لا توجد استئذانات في هذه الفترة.</div>'; return; }
      var admin = /admin/.test(((state.user || {}).roles || []).join(','));
      b.innerHTML = '<div class="tcount"><span class="tc">' + J.list.length + '</span> استئذان</div>' + J.list.map(function (x, i) {
        return '<div class="card" style="border-inline-start:5px solid ' + (x.sig || !x.rec ? 'var(--green)' : '#e67e22') + '"><div style="display:flex;justify-content:space-between;gap:6px;flex-wrap:wrap">' +
          '<b>' + esc(x.name) + ' <small class="muted">' + esc(x.cls) + ' · #' + esc(x.no) + '</small></b><span class="chip' + (x.month >= 3 ? ' warn' : '') + '">' + x.month + ' هذا الشهر</span></div>' +
          '<div style="font-size:14px;line-height:1.9;margin-top:4px">🕘 ' + esc(x.day + ' ' + x.date.split('-').reverse().join('/')) + ' – خرج ' + esc(x.tout) + (x.back ? ' · عاد ' + esc(x.back) : '') +
          '<br>📝 ' + esc(x.reason + (x.det ? ' – ' + x.det : '')) + (/بمفرده/.test(x.how) ? '<br>🚶 خرج بمفرده (' + esc(x.how.replace(/^.*– /, '')) + ')' + (x.rph ? ' · 📞 <a href="tel:' + esc(x.rph) + '">' + esc(x.rph) + '</a>' : '') : !x.rec ? '<br>🏫 خرج بإذن الإدارة' : '<br>👤 المستلم: <b>' + esc(x.rec) + '</b> (' + esc(x.rel) + ') · 🪪 ' + esc(x.rid) + ' · 📞 <a href="tel:' + esc(x.rph) + '">' + esc(x.rph) + '</a>') +
          (x.consent ? '<br>☑️ موافقة ولي الأمر: ' + esc(x.consent) : '') +
          '<br>✅ أذن بالخروج: ' + esc(x.by) + (x.note ? '<br>🗒 ' + esc(x.note) : '') + '</div>' +
          (x.sig ? '<img src="' + x.sig + '" alt="توقيع" style="max-height:60px;background:#fff;border:1px solid #ddd;border-radius:6px;margin-top:4px">' : x.rec ? '<div class="chip warn" style="margin-top:4px">بلا توقيع</div>' : '') +
          '<div class="vbtns" style="display:flex;flex-wrap:wrap;gap:6px;margin-top:8px">' +
          (x.sig || !x.rec ? '' : '<button class="btn small" data-op="sig" data-i="' + i + '">✍️ توقيع المستلم</button>') +
          x.parents.map(function (p, k) { return '<a class="btn small ghost" target="_blank" rel="noopener" href="https://wa.me/' + esc(p) + '?text=' + encodeURIComponent(parentMsg(x)) + '">📲 إشعار ولي الأمر ' + (x.parents.length > 1 ? k + 1 : '') + '</a>'; }).join('') +
          (x.back ? '' : '<button class="btn small ghost" data-op="back" data-i="' + i + '">↩️ عاد إلى المدرسة</button>') +
          '<button class="btn small ghost" data-op="note" data-i="' + i + '">🗒 ملاحظة</button>' + (admin ? '<button class="btn small ghost" data-op="del" data-i="' + i + '">🗑 حذف</button>' : '') + '</div></div>';
      }).join('');
      Array.prototype.forEach.call(b.querySelectorAll('button[data-op]'), function (btn) {
        btn.onclick = function () {
          var x = J.list[+btn.dataset.i], op = btn.dataset.op, p = { no: x.no, op: op };
          if (op === 'sig') return sign(x.no, x.rec, /بمفرده/.test(x.how));
          if (op === 'note') { var n = prompt('ملاحظة على استئذان ' + x.name, x.note || ''); if (n == null) return; p.note = n; }
          if (op === 'del' && !confirm('حذف استئذان ' + x.name + ' نهائياً؟')) return;
          btn.disabled = true;
          api('slvSet', p).then(function () { toast('✓ تم'); load(); }).catch(function (e) { btn.disabled = false; if (e.auth) return logout(true); toast(e.message, 6000); });
        };
      });
    }
    function load() {
      api('slvList', { from: $('sf').value, to: $('st').value }, 60000).then(function (j) { J = j; if (!$('sf').value) $('sf').value = j.from; if (!$('st').value) $('st').value = j.to; render(); })
        .catch(function (e) { if (e.auth) return logout(true); var b = $('slb'); if (b) b.innerHTML = '<div class="err">' + esc(e.net ? 'تعذر الاتصال' : e.message) + '</div>'; });
    }
    function printReg() {
      if (!J) return;
      var w = window.open('', '_blank'); if (!w) return toast('اسمح بالنوافذ المنبثقة للطباعة', 6000);
      var base = location.href.split('#')[0].split('?')[0].replace(/[^\/]*$/, ''), f = function (d) { return d.split('-').reverse().join('/'); };
      var td = 'border:1px solid #9aa;padding:4px 5px;font-size:11px;vertical-align:middle';
      var rows = J.list.slice().reverse().map(function (x, i) {
        return '<tr><td style="' + td + '">' + (i + 1) + '</td><td style="' + td + '">' + esc(x.day) + '<br>' + esc(f(x.date)) + '</td><td style="' + td + '">' + esc(x.name) + '</td><td style="' + td + '">' + esc(x.cls) + '</td><td style="' + td + '">' + esc(x.tout) +
          '</td><td style="' + td + '">' + esc(x.reason + (x.det ? ' – ' + x.det : '')) + '</td><td style="' + td + '">' + esc(/بمفرده/.test(x.how) ? 'بمفرده – ' + x.how.replace(/^.*– /, '') : x.rec) + '</td><td style="' + td + '">' + esc(/بمفرده/.test(x.how) ? '—' : x.rel) + '</td><td style="' + td + '">' + esc(x.consent || '') + '</td><td style="' + td + '">' + esc(x.rid) +
          '</td><td style="' + td + '">' + esc(x.rph) + '</td><td style="' + td + '">' + esc(x.by) + '</td><td style="' + td + ';width:90px">' + (x.sig ? '<img src="' + x.sig + '" style="max-width:85px;max-height:38px">' : '') + '</td></tr>';
      }).join('');
      var th = 'border:1px solid #9aa;padding:5px;background:#8DB56B;color:#fff;font-size:11px';
      w.document.write('<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>سجل استئذان الطلاب</title><style>@page{size:A4 landscape;margin:10mm}body{font-family:Tahoma,Arial,sans-serif;color:#1f2a33;margin:0}' +
        '.hd{display:flex;align-items:center;gap:12px;border-bottom:3px solid #1A9BD7;padding-bottom:8px}.hd img{width:64px;height:64px;object-fit:contain}.ar{color:#1A9BD7;font-weight:bold;font-size:19px}.en{color:#1A9BD7;font-size:11px;font-family:Arial}' +
        '.box{background:#8DB56B;color:#fff;font-weight:bold;padding:1px 6px;border-radius:3px}.tg{color:#8DB56B;font-style:italic;font-family:Arial;font-size:11px}h1{text-align:center;color:#0b4f72;font-size:20px;margin:10px 0 2px}' +
        '.sub{text-align:center;font-size:12px;margin-bottom:8px}table{border-collapse:collapse;width:100%}thead{display:table-header-group}tr{page-break-inside:avoid}.sg{display:flex;justify-content:space-around;margin-top:26px;font-size:13px}</style></head><body>' +
        '<div class="hd"><img src="' + base + 'icons/logo.png" alt=""><div><div class="ar">مدارس الأمجاد العالمية – قسم البنين</div><div class="en"><span class="box">AL-AMJAD</span> AL-AMJAD INTERNATIONAL SCHOOLS</div><div class="tg">Learning for the life</div></div>' +
        '<div style="margin-inline-start:auto;font-size:12px;color:#3d6b22;font-weight:bold">وكالة شؤون الطلاب</div></div>' +
        '<h1>سجل استئذان الطلاب</h1><div class="sub">الفترة: من ' + esc(f(J.from)) + ' إلى ' + esc(f(J.to)) + ' · عدد الاستئذانات: ' + J.list.length + '</div>' +
        '<table><thead><tr>' + ['م', 'اليوم والتاريخ', 'اسم الطالب', 'الصف', 'وقت الخروج', 'سبب الاستئذان', 'المستلم', 'الصلة', 'موافقة ولي الأمر', 'الهوية', 'الجوال', 'أذن بالخروج', 'التوقيع'].map(function (t) { return '<th style="' + th + '">' + t + '</th>'; }).join('') +
        '</tr></thead><tbody>' + (rows || '<tr><td colspan="13" style="' + td + ';text-align:center">لا توجد استئذانات</td></tr>') + '</tbody></table>' +
        '<div class="sg"><div>وكيل شؤون الطلاب<br><br>..........................</div><div>الموجه الطلابي<br><br>..........................</div><div>مدير المدرسة<br><br>..........................</div></div></body></html>');
      w.document.close(); setTimeout(function () { try { w.focus(); w.print(); } catch (e) {} }, 1200);
    }
    $('sgo').onclick = load; $('sprint').onclick = printReg;
    api('slvMeta', {}, 60000).then(function (j) { M = j; $('ssheet').href = j.sheet; form(); })
      .catch(function (e) { if (e.auth) return logout(true); $('slf').innerHTML = '<div class="err">' + esc(e.net ? 'تعذر الاتصال' : e.message) + '</div>'; });
    load();
  }
  // ربط رصد الغياب بسجل الاستئذان: الطالب المستأذن اليوم يُحدَّد «مستأذن» تلقائياً مع وقت خروجه
  function slvMarkAbs(cols, names) {
    var ei = -1; cols.forEach(function (c, i) { if (c.k === 'e' && ei < 0) ei = i; }); if (ei < 0) return;
    var nn = function (s) { return String(s || '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/\s+/g, ' ').trim(); };
    api('slvToday', {}, 30000).then(function (j) {
      var L = j.list || []; if (!L.length) return;
      F.slvDone = F.slvDone || {};
      $app.querySelectorAll('.absrow').forEach(function (row) {
        var n = names[+row.dataset.r], x = L.filter(function (y) { return nn(y.name) === nn(n); })[0]; if (!x) return;
        var nm = row.querySelector('.absname');
        if (nm && !nm.querySelector('.slvtag')) nm.insertAdjacentHTML('beforeend', ' <span class="slvtag chip warn" style="font-size:12px">🚸 مستأذن منذ ' + esc(x.tout) + (x.back ? ' · عاد ' + esc(x.back) : '') + '</span>');
        if (!x.back && !F.slvDone[n] && absState(cols, n) < 0) { F.slvDone[n] = 1; var b = row.querySelector('.absb[data-c="' + ei + '"]'); if (b) b.click(); }
      });
    }).catch(function () {});
  }

  // ===================== تطبيق ولي الأمر =====================
  var PAR_KEY = 'amjad_par', PAR_DEV = 'amjad_dev';
  function parGet(k, d) { try { var v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } }
  function parSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function parTok() { return parGet(PAR_KEY, ''); }
  function parDev() {
    var d = parGet(PAR_DEV, '');
    if (!d) { var a = new Uint8Array(16); (window.crypto || window.msCrypto).getRandomValues(a); d = Array.prototype.map.call(a, function (x) { return ('0' + x.toString(16)).slice(-2); }).join(''); parSet(PAR_DEV, d); }
    return d;
  }
  function parIOS() { return /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); }
  function parStandalone() { return !!(window.navigator.standalone || (window.matchMedia && matchMedia('(display-mode: standalone)').matches)); }
  function parApi(action, p, ms) {
    return api(action, Object.assign({ token: parTok() }, p || {}), ms).catch(function (e) {
      if (e.auth) { try { localStorage.removeItem(PAR_KEY); } catch (x) {} location.hash = '#/home'; route(); }
      throw e;
    });
  }
  function parFmtD(d) { return String(d || '').split('-').reverse().join('/'); }
  var PAR_DAYS = ['', 'الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس'];

  // ---- التفعيل من الرابط ----
  function viewFam(id) {
    h('<h1>👨‍👩‍👦 تطبيق ولي الأمر</h1><div id="fmb"><div class="loading">جارٍ التحقق من الرابط…</div></div>');
    api('parInfo', { id: id }, 30000).then(function (j) {
      var b = document.getElementById('fmb'), kids = j.kids.join('، ');
      var ios = parIOS() && !parStandalone();
      b.innerHTML = '<div class="card"><b>مرحباً بكم 👋</b><div style="margin-top:6px">هذا الرابط خاص بمتابعة: <b>' + esc(kids) + '</b> في مدارس الأمجاد العالمية – قسم البنين.</div></div>' +
        (ios ? '<div class="card"><b>📲 ثبّت التطبيق على الآيفون (مرة واحدة):</b><ol style="line-height:2;margin:6px 0">' +
          '<li>تأكد أنك فتحت هذا الرابط في <b>Safari</b>.</li><li>اضغط زر <b>المشاركة</b> ⬆️ أسفل الشاشة.</li><li>اختر <b>«إضافة إلى الشاشة الرئيسية»</b> ثم «إضافة».</li>' +
          '<li>افتح التطبيق من الأيقونة الجديدة، واضغط «ولي أمر؟ فعّل بالرمز» واكتب الرمز:</li></ol>' +
          '<div style="font-size:34px;font-weight:800;letter-spacing:8px;text-align:center;color:#1A9BD7;background:#eef7fc;border-radius:12px;padding:10px;direction:ltr">' + esc(j.code) + '</div>' +
          '<div class="muted" style="font-size:13px;margin-top:6px">احتفظ بالرمز، فهو لتفعيل التطبيق على جوالك. يمكن تفعيل الحساب على جهازين كحد أقصى.</div></div>' +
          '<button class="btn ghost" id="fmnow" type="button" style="width:100%">أو تابع الآن في المتصفح دون تثبيت</button>'
          : '<button class="btn" id="fmnow" type="button" style="width:100%">✅ تفعيل الحساب على هذا الجوال</button><div class="muted" style="font-size:13px;margin-top:8px">بعد التفعيل ثبّت التطبيق من زر «⬇ تثبيت» أعلى الشاشة أو من قائمة المتصفح «إضافة إلى الشاشة الرئيسية».</div>');
      document.getElementById('fmnow').onclick = function () { parActivate({ id: id }, this); };
    }).catch(function (e) { var b = document.getElementById('fmb'); if (b) b.innerHTML = '<div class="err">' + esc(e.net ? 'تعذر الاتصال، أعد المحاولة' : e.message) + '</div>'; });
  }
  function parActivate(p, btn) {
    if (btn) btn.disabled = true;
    api('parActivate', Object.assign({ dev: parDev() }, p), 30000).then(function (j) {
      parSet(PAR_KEY, j.token); try { history.replaceState(null, '', location.pathname + '#/p'); } catch (e) { location.hash = '#/p'; }
      toast('✓ تم التفعيل'); route();
    }).catch(function (e) { if (btn) btn.disabled = false; toast(e.net ? 'تعذر الاتصال' : e.message, 7000); });
  }
  function viewParCode() {
    h('<button class="back" data-go="#/home">→ رجوع</button><h1>👨‍👩‍👦 تفعيل تطبيق ولي الأمر</h1><div class="card">اكتب رمز التفعيل المكوّن من 6 أرقام، الموجود في رسالة المدرسة بعد فتح الرابط.' +
      '<input id="pcd" inputmode="numeric" maxlength="6" style="font-size:28px;letter-spacing:8px;text-align:center;direction:ltr;margin:10px 0"><button class="btn" id="pcgo" type="button" style="width:100%">تفعيل</button></div>');
    document.getElementById('pcgo').onclick = function () { parActivate({ code: document.getElementById('pcd').value }, this); };
  }
  function parLoginHint() {
    if (document.getElementById('parhint')) return;
    $app.insertAdjacentHTML('beforeend', '<div class="card" id="parhint" style="text-align:center"><a href="#/pcode" class="btn ghost" style="display:inline-block">👨‍👩‍👦 ولي أمر؟ فعّل التطبيق بالرمز</a></div>');
  }

  // ---- واجهة ولي الأمر ----
  var PAR = { kids: null, k: '', H: null };
  function parKids() {
    if (PAR.kids) return Promise.resolve(PAR.kids);
    var c = parGet('amjad_par_kids', null); if (c) { PAR.kids = c; parApi('parMe').then(function (j) { PAR.kids = j.kids; parSet('amjad_par_kids', j.kids); }).catch(function () {}); return Promise.resolve(c); }
    return parApi('parMe').then(function (j) { PAR.kids = j.kids; parSet('amjad_par_kids', j.kids); return j.kids; });
  }
  function parLoad(fresh) {
    var key = 'amjad_par_h_' + PAR.k;
    if (!fresh) { var c = parGet(key, null); if (c) PAR.H = c; }
    return parApi('parHome', { k: PAR.k, fresh: !!fresh }, 60000).then(function (j) { PAR.H = j; parSet(key, j); return j; });
  }
  function viewParent(sub) {
    h('<div id="pb"><div class="loading">جارٍ التحميل…</div></div>');
    parKids().then(function (kids) {
      if (!kids.length) throw new Error('لا يوجد طالب مرتبط بهذا الحساب');
      PAR.k = parGet('amjad_par_k', '');
      if (!kids.some(function (x) { return x.k === PAR.k; })) { PAR.k = kids[0].k; parSet('amjad_par_k', PAR.k); }
      var draw = function () { parDraw(sub || 'home'); };
      if (parGet('amjad_par_h_' + PAR.k, null)) { PAR.H = parGet('amjad_par_h_' + PAR.k, null); draw(); }
      parLoad(false).then(draw).catch(function (e) { if (!PAR.H) document.getElementById('pb').innerHTML = '<div class="err">' + esc(e.net ? 'تعذر الاتصال، اسحب للتحديث أو أعد المحاولة' : e.message) + '</div>'; else toast('يُعرض آخر تحديث محفوظ', 3000); });
    }).catch(function (e) { var b = document.getElementById('pb'); if (b) b.innerHTML = '<div class="err">' + esc(e.net ? 'تعذر الاتصال' : e.message) + '</div>'; });
  }
  function parHeader() {
    var H = PAR.H, kids = PAR.kids || [];
    return '<div class="card" style="border-top:4px solid #1A9BD7"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap"><div><div class="muted" style="font-size:13px">ولي أمر الطالب</div>' +
      '<b style="font-size:18px">' + esc(H.name) + '</b> <span class="chip">' + esc(H.cls) + '</span></div><button class="btn small ghost" id="prf" type="button">🔄 تحديث</button></div>' +
      (kids.length > 1 ? '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px">' + kids.map(function (x) { return '<button type="button" class="pill' + (x.k === PAR.k ? ' on' : '') + '" data-kid="' + esc(x.k) + '">' + esc(x.name.split(' ')[0]) + ' · ' + esc(x.cls) + '</button>'; }).join('') + '</div>' : '') +
      '<div class="muted" style="font-size:12px;margin-top:6px">📅 ' + esc(H.day + ' ' + parFmtD(H.today)) + ' · آخر تحديث ' + esc(H.now) + '</div></div>';
  }
  function parBind() {
    var r = document.getElementById('prf'); if (r) r.onclick = function () { r.disabled = true; parLoad(true).then(function () { parDraw(parSub()); toast('✓ تم التحديث'); }).catch(function (e) { r.disabled = false; toast(e.message, 5000); }); };
    Array.prototype.forEach.call(document.querySelectorAll('[data-kid]'), function (b) {
      b.onclick = function () { PAR.k = b.dataset.kid; parSet('amjad_par_k', PAR.k); PAR.H = parGet('amjad_par_h_' + PAR.k, null); if (PAR.H) parDraw(parSub()); else h('<div id="pb"><div class="loading">جارٍ التحميل…</div></div>'); parLoad(false).then(function () { parDraw(parSub()); }).catch(function (e) { toast(e.message, 5000); }); };
    });
  }
  function parSub() { var m = (location.hash || '').match(/^#\/p\/(\w+)/); return m ? m[1] : 'home'; }
  function parEv(from, to) { return (PAR.H.events || []).filter(function (e) { return e.d >= from && (!to || e.d <= to); }); }
  function parSum(ev) {
    var s = { abs: 0, per: 0, late: 0, leave: 0, ex: 0, pass: 0, mins: 0 }, days = {};
    ev.forEach(function (e) {
      if (e.kind === 'att') { if (/اليوم|يوم كامل/.test(e.st)) { if (!days[e.d]) { days[e.d] = 1; s.abs++; } } else if (/متأخر|تأخر/.test(e.st)) s.late++; else if (/مستأذن/.test(e.st)) s.ex++; else s.per++; }
      if (e.kind === 'leave') s.leave++;
      if (e.kind === 'pass') { s.pass++; s.mins += Number(e.mins) || 0; }
    });
    return s;
  }
  function parSumHtml(s) {
    var c = function (n, t, cls) { return '<div style="flex:1;min-width:30%;background:#fff;border:1px solid var(--line);border-radius:12px;padding:8px;text-align:center"><div style="font-size:22px;font-weight:800;color:' + (n ? cls : 'var(--green)') + '">' + n + '</div><div class="muted" style="font-size:12px">' + t + '</div></div>'; };
    return '<div style="display:flex;gap:6px;flex-wrap:wrap;margin:6px 0">' + c(s.abs, 'غياب يوم', '#c0392b') + c(s.per, 'غياب حصص', '#e67e22') + c(s.late, 'تأخر', '#d4a017') +
      c(s.leave, 'استئذان', '#1A9BD7') + c(s.pass, 'خروج من الفصل', '#1A9BD7') + c(s.mins, 'دقيقة خارج الفصل', '#1A9BD7') + '</div>';
  }
  function parEvHtml(ev) {
    if (!ev.length) return '<div class="infoline">✓ لا يوجد غياب أو تأخر أو استئذان أو خروج من الفصل مسجّل في هذه الفترة.</div>';
    var by = {}; ev.forEach(function (e) { (by[e.d] = by[e.d] || []).push(e); });
    return Object.keys(by).sort().reverse().map(function (d) {
      return '<div class="card"><b>📅 ' + esc(parFmtD(d)) + '</b><div style="line-height:2;font-size:14px;margin-top:4px">' + by[d].map(function (e) {
        if (e.kind === 'att') return (/متأخر|تأخر/.test(e.st) ? '⏰ ' : /مستأذن/.test(e.st) ? '🚸 ' : '❌ ') + esc(e.st) + (e.p ? ' – الحصة ' + esc(e.p) : '') + (e.tm && /متأخر|تأخر/.test(e.st) ? ' (وصل ' + esc(e.tm) + ')' : '');
        if (e.kind === 'leave') return '🚸 استئذان: خرج ' + esc(e.out) + (e.back ? ' وعاد ' + esc(e.back) : '') + ' – ' + esc(e.reason) + ' – استلمه ' + esc(e.rec) + ' (' + esc(e.rel) + ')';
        if (e.kind === 'pass') return '🚻 خرج إلى ' + esc(e.dest) + ' في الحصة ' + esc(e.p) + ' من ' + esc(e.out) + (e.back ? ' إلى ' + esc(e.back) + ' (' + esc(e.mins) + ' دقيقة)' : ' (لم تُسجَّل عودته)') + (e.urg ? ' · طارئ: ' + esc(e.urg) : '');
        return '';
      }).join('<br>') + '</div></div>';
    }).join('');
  }
  function parToday() {
    var H = PAR.H, L = (H.tt || []).filter(function (x) { return x.wd === H.wd; }).sort(function (a, b) { return a.p - b.p; }), bell = {}, cur = '';
    (H.bell || []).forEach(function (b) { bell[b.p] = b; if (b.a && b.b && H.now >= b.a && H.now < b.b) cur = b.p; });
    if (!L.length) return '<div class="infoline">لا توجد حصص اليوم (عطلة أو نهاية أسبوع).</div>';
    return '<div class="tablewrap"><table class="sheet pro"><thead><tr><th>الحصة</th><th>الوقت</th><th>المادة</th><th>المعلم</th></tr></thead><tbody>' + L.map(function (x) {
      var b = bell[x.p] || {}; return '<tr class="data"' + (x.p === cur ? ' style="background:#eef7fc;font-weight:700"' : '') + '><td>' + esc(x.p) + (x.p === cur ? ' ◀ الآن' : '') + '</td><td>' + esc(b.a ? b.a + ' – ' + b.b : '') + '</td><td>' + esc(x.s) + '</td><td>' + esc(x.t) + '</td></tr>';
    }).join('') + '</tbody></table></div>';
  }
  function parWeek() {
    var T = PAR.H.tt || [], P = []; T.forEach(function (x) { if (P.indexOf(x.p) < 0) P.push(x.p); }); P.sort(function (a, b) { return a - b; });
    var cell = function (wd, p) { var x = T.filter(function (y) { return y.wd === wd && y.p === p; })[0]; return x ? esc(x.s) + '<br><small class="muted">' + esc(x.t) + '</small>' : '—'; };
    return '<div class="tablewrap"><table class="sheet pro"><thead><tr><th>اليوم</th>' + P.map(function (p) { return '<th>ح' + esc(p) + '</th>'; }).join('') + '</tr></thead><tbody>' +
      [1, 2, 3, 4, 5].map(function (wd) { return '<tr class="data"' + (wd === PAR.H.wd ? ' style="background:#eef7fc"' : '') + '><td><b>' + PAR_DAYS[wd] + '</b></td>' + P.map(function (p) { return '<td style="font-size:12px">' + cell(wd, p) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div>';
  }
  function parTeachers() {
    var seen = {}, L = []; (PAR.H.tt || []).forEach(function (x) { var k = x.s + '|' + x.t; if (!seen[k]) { seen[k] = 1; L.push(x); } });
    return (PAR.H.group ? '<a class="btn" style="display:block;text-align:center;margin-bottom:8px" target="_blank" rel="noopener" href="' + esc(PAR.H.group) + '">💬 مجموعة واتساب فصل ' + esc(PAR.H.cls) + '</a>' : '<div class="infoline">التواصل مع المعلمين عبر مجموعة واتساب الفصل.</div>') +
      L.map(function (x) { return '<div class="card" style="display:flex;justify-content:space-between;gap:8px"><b>' + esc(x.t) + '</b><span class="chip">' + esc(x.s) + '</span></div>'; }).join('');
  }
  function parMsgForm(type) {
    var mine = (PAR.H.msgs || []).filter(function (m) { return m.type === type; });
    return '<div class="card"><label>' + (type === 'شكوى' ? 'اكتب شكواك بوضوح، وستصل مباشرة إلى وكالة شؤون الطلاب.' : 'شاركنا مقترحك لتطوير المدرسة.') + '<textarea id="pmt" maxlength="1000" style="min-height:120px"></textarea></label>' +
      '<button class="btn" id="pms" type="button" style="width:100%;margin-top:6px">إرسال ' + type + '</button></div>' +
      (mine.length ? '<h2 class="sec">ما أرسلته سابقاً</h2>' + mine.map(function (m) { return '<div class="card"><small class="muted">' + esc(m.at) + ' · ' + esc(m.st) + '</small><div style="white-space:pre-wrap">' + esc(m.text) + '</div>' + (m.reply ? '<div class="infoline" style="margin-top:6px">💬 رد الوكالة: ' + esc(m.reply) + '</div>' : '') + '</div>'; }).join('') : '');
  }
  function parLeaveForm() {
    var H = PAR.H, opt = function (L) { return '<option value="">— اختر —</option>' + L.map(function (x) { return '<option>' + esc(x) + '</option>'; }).join(''); };
    return '<div class="card muted" style="font-size:13px">اطلب استئذان ابنك مسبقاً، وتعتمده الوكالة. عند الحضور يوقّع المستلم في المدرسة، ويظهر الاستئذان في متابعة اليوم.</div><div class="card">' +
      '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px"><label>التاريخ<input type="date" id="pld" value="' + esc(H.today) + '" min="' + esc(H.today) + '"></label><label>وقت الخروج<input type="time" id="plt"></label>' +
      '<label>السبب<select id="plr">' + opt(H.reasons || []) + '</select></label><label>تفاصيل<input id="plx" maxlength="200"></label>' +
      '<label>من يستلمه؟<select id="pll">' + opt(H.rel || []) + '</select></label><label id="plcw">اسم المستلم الكامل<input id="plc" maxlength="80"></label>' +
      '<label id="pltw" style="display:none">وسيلة الخروج<select id="plt2">' + opt(H.trans || []) + '</select></label><label id="pliw">هوية المستلم<input id="pli" inputmode="numeric" maxlength="10"></label><label><span id="plpl">جوال المستلم</span><input id="plp" inputmode="tel" maxlength="14" placeholder="05xxxxxxxx"></label></div>' +
      '<label class="chk" id="plaw" style="display:none;font-weight:normal;font-size:14px"><input type="checkbox" id="pla" style="width:auto"> أوافق على خروج ابني بمفرده من المدرسة في الوقت المحدد، وأتحمّل مسؤولية ذلك.</label>' +
      '<button class="btn" id="pls" type="button" style="width:100%;margin-top:8px">إرسال الطلب</button></div>' +
      ((H.reqs || []).length ? '<h2 class="sec">طلباتي</h2>' + H.reqs.map(function (r) { return '<div class="card" style="display:flex;justify-content:space-between;gap:6px;flex-wrap:wrap"><span>' + esc(parFmtD(r.date) + ' ' + r.time + ' – ' + r.reason) + '</span><span class="chip ' + (r.st === 'معتمد' || r.st === 'تم الخروج' ? 'ok' : r.st === 'مرفوض' ? 'bad' : 'warn') + '">' + esc(r.st) + '</span>' + (r.by ? '<div class="muted" style="width:100%;font-size:13px">' + (r.st === 'مرفوض' ? 'رفضه' : 'اعتمده') + ': ' + esc(r.by.split(' – ').slice(0, 2).join(' – ')) + '</div>' : '') + (r.note ? '<div class="muted" style="width:100%;font-size:13px">' + esc(r.note) + '</div>' : '') + '</div>'; }).join('') : '');
  }
  // ---- شاشة «الآن»: الحصة الحالية والوقت المتبقي وحالة الابن ----
  var PAR_TIMER = null;
  function parMin(t) { var m = String(t || '').match(/^(\d{1,2}):(\d{2})/); return m ? +m[1] * 60 + +m[2] : null; }
  function parNowMin() { var d = rNow(); return d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60; }
  function parLive() {
    var H = PAR.H, now = parNowMin(), bell = (H.bell || []).filter(function (b) { return parMin(b.a) != null && parMin(b.b) != null; }).sort(function (a, b) { return parMin(a.a) - parMin(b.a); });
    var tt = (H.tt || []).filter(function (x) { return x.wd === H.wd; }), cur = null, next = null;
    bell.forEach(function (b) { if (now >= parMin(b.a) && now < parMin(b.b)) cur = b; else if (!next && now < parMin(b.a)) next = b; });
    var lesson = function (p) { return tt.filter(function (x) { return x.p === String(p); })[0]; };
    var isToday = H.today === todayISO();
    var ev = isToday ? parEv(H.today, H.today) : [];
    // حالة الابن الآن
    var st = null, col = 'var(--green)';
    var absDay = ev.filter(function (e) { return e.kind === 'att' && /اليوم|يوم كامل/.test(e.st); })[0];
    var leave = ev.filter(function (e) { return e.kind === 'leave' && !e.back; })[0];
    var out = ev.filter(function (e) { return e.kind === 'pass' && !e.back; })[0];
    var absP = cur && ev.filter(function (e) { return e.kind === 'att' && String(e.p) === String(cur.p) && !/متأخر|تأخر/.test(e.st); })[0];
    if (absDay) { st = '❌ غائب اليوم'; col = '#c0392b'; }
    else if (leave) { st = '🚸 مستأذن منذ ' + esc(leave.out) + ' · استلمه ' + esc(leave.rec) + ' (' + esc(leave.rel) + ')'; col = '#1A9BD7'; }
    else if (out) { var since = Math.max(0, Math.round(now - (parMin(out.out) || now))); st = '🚻 خارج الفصل الآن: ' + esc(out.dest) + ' منذ ' + esc(out.out) + ' (' + since + ' دقيقة)'; col = since >= 15 ? '#c0392b' : '#e67e22'; }
    else if (absP) { st = (/مستأذن/.test(absP.st) ? '🚸 ' : '❌ ') + esc(absP.st) + ' في هذه الحصة'; col = '#e67e22'; }
    else if (cur && tt.length) st = '✅ لم يُسجَّل عليه غياب أو خروج من الفصل';
    // الحصة الحالية
    var box;
    if (!isToday || !tt.length || !bell.length) box = '<div class="muted">لا توجد حصص الآن (خارج الدوام أو يوم عطلة).</div>';
    else if (cur) {
      var L = lesson(cur.p), left = Math.max(0, Math.ceil(parMin(cur.b) - now)), tot = parMin(cur.b) - parMin(cur.a), pct = Math.min(100, Math.round(100 * (now - parMin(cur.a)) / tot));
      box = '<div style="display:flex;justify-content:space-between;align-items:baseline;gap:8px;flex-wrap:wrap"><b style="font-size:20px">الحصة ' + esc(cur.p) + (L ? ': ' + esc(L.s) : '') + '</b><span style="font-size:22px;font-weight:800;color:#1A9BD7">⏳ ' + left + ' دقيقة</span></div>' +
        (L ? '<div class="muted">أ. ' + esc(L.t) + ' · ' + esc(cur.a) + ' – ' + esc(cur.b) + '</div>' : '') +
        '<div style="height:8px;background:#e8eef2;border-radius:6px;margin-top:8px;overflow:hidden"><div style="height:100%;width:' + pct + '%;background:#8DB56B"></div></div>';
    } else if (next) { var Ln = lesson(next.p); box = '<b>استراحة / بين الحصص</b><div class="muted">التالية: الحصة ' + esc(next.p) + (Ln ? ' – ' + esc(Ln.s) : '') + ' الساعة ' + esc(next.a) + ' (بعد ' + Math.ceil(parMin(next.a) - now) + ' دقيقة)</div>'; }
    else box = '<b>انتهى الدوام اليوم</b>';
    return '<div class="card" id="plive" style="border-inline-start:6px solid ' + col + '"><div class="muted" style="font-size:12px">الآن · ' + rNow().toTimeString().slice(0, 5) + '</div>' + box +
      (st ? '<div style="margin-top:10px;padding:10px;border-radius:10px;background:#f6f9fb;font-weight:700;color:' + col + '">' + st + '</div>' : '') + '</div>';
  }
  function parLiveTick() {
    clearInterval(PAR_TIMER); var n = 0;
    PAR_TIMER = setInterval(function () {
      if (!/^#\/p\/?$/.test(location.hash || '')) { clearInterval(PAR_TIMER); return; }
      var el = document.getElementById('plive'); if (el && PAR.H) el.outerHTML = parLive();
      if (++n % 6 === 0 && document.visibilityState === 'visible') parLoad(false).then(function () { var e2 = document.getElementById('plive'); if (e2) e2.outerHTML = parLive(); }).catch(function () {});
    }, 15000);
  }
  function parDraw(sub) {
    var H = PAR.H; if (!H) return;
    var back = '<button class="back" data-go="#/p">→ الرئيسية</button>', body = '';
    if (sub === 'home') {
      var t = parSum(parEv(H.today, H.today)), ev = parEv(H.today, H.today);
      body = parHeader() + parLive() + parPts() + '<h2 class="sec">اليوم</h2>' + (ev.length ? parEvHtml(ev) : '<div class="infoline">✓ لم يُسجَّل اليوم غياب أو تأخر أو استئذان أو خروج من الفصل.</div>') +
        '<div class="grid">' + [tile('#/p/day', 'cal', 'متابعة اليوم', 'الحضور والتأخر والاستئذان والخروج من الفصل اليوم', 'tool'), tile('#/p/week', 'chart', 'الأسبوع', 'آخر 7 أيام مع الملخص', 'tool'),
          tile('#/p/month', 'chart', 'الشهر', 'ملخص الشهر ودرجة المواظبة والسلوك', 'tool'), tile('#/p/tt', 'clip', 'جدول اليوم', 'حصص اليوم وأوقاتها والحصة الحالية', 'tool'),
          tile('#/p/wk', 'cal', 'الجدول الأسبوعي', 'كل حصص الأسبوع ومعلميها', 'tool'), tile('#/p/tch', 'users', 'معلمو ابني والتواصل', 'المعلمون والمواد ومجموعة واتساب الفصل', 'tool'),
          tile('#/p/leave', 'calx', 'طلب استئذان', 'اطلب خروج ابنك مسبقاً وتابع اعتماده', 'form'), tile('#/p/sug', 'award', 'مقترح', 'شاركنا فكرة لتطوير المدرسة', 'form'),
          tile('#/p/comp', 'alert', 'شكوى', 'تصل مباشرة إلى وكالة شؤون الطلاب', 'form')].join('') + '</div>' +
        '<div style="text-align:center;margin:14px 0"><button class="btn small ghost" id="plo" type="button">خروج من الحساب</button></div>';
    } else if (sub === 'day') body = back + parHeader() + '<h1>متابعة اليوم</h1>' + parSumHtml(parSum(parEv(H.today, H.today))) + parEvHtml(parEv(H.today, H.today));
    else if (sub === 'week') body = back + parHeader() + '<h1>الأسبوع (آخر 7 أيام)</h1>' + parSumHtml(parSum(parEv(H.week))) + parEvHtml(parEv(H.week));
    else if (sub === 'month') body = back + parHeader() + '<h1>الشهر الحالي</h1>' + parSumHtml(parSum(parEv(H.month))) +
      (H.att ? '<div class="card"><b>المواظبة (الفصل الدراسي)</b><div style="line-height:2;font-size:14px">أيام الغياب: ' + esc(H.att.days) + ' (بعذر ' + esc(H.att.exc) + '، بدون عذر ' + esc(H.att.unexc) + ') · غياب حصص: ' + esc(H.att.periods) + ' · تأخر: ' + esc(H.att.late) + ' · استئذان: ' + esc(H.att.leave) + '<br>درجة المواظبة: <b>' + esc(H.att.score) + '</b> من 100 · ' + esc(H.att.status) + '</div></div>' : '') +
      (H.beh ? '<div class="card"><b>السلوك</b><div>الدرجة: <b>' + esc(H.beh.score || '—') + '</b> · ' + esc(H.beh.status || '') + '</div></div>' : '') + parEvHtml(parEv(H.month));
    else if (sub === 'tt') body = back + parHeader() + '<h1>جدول اليوم</h1>' + parToday();
    else if (sub === 'wk') body = back + parHeader() + '<h1>الجدول الأسبوعي</h1>' + parWeek();
    else if (sub === 'tch') body = back + parHeader() + '<h1>معلمو ابني</h1>' + parTeachers();
    else if (sub === 'sug') body = back + parHeader() + '<h1>💡 مقترح</h1>' + parMsgForm('مقترح');
    else if (sub === 'comp') body = back + parHeader() + '<h1>⚠️ شكوى</h1>' + parMsgForm('شكوى');
    else if (sub === 'leave') body = back + parHeader() + '<h1>🚸 طلب استئذان</h1>' + parLeaveForm();
    h(body); parBind(); if (sub === 'home') parLiveTick();
    var lo = document.getElementById('plo'); if (lo) lo.onclick = function () { if (!confirm('الخروج من حساب ولي الأمر على هذا الجوال؟')) return; ['amjad_par', 'amjad_par_kids', 'amjad_par_k'].forEach(function (k) { try { localStorage.removeItem(k); } catch (e) {} }); location.hash = '#/home'; route(); };
    var ms = document.getElementById('pms'); if (ms) ms.onclick = function () {
      ms.disabled = true; parApi('parMsg', { k: PAR.k, type: sub === 'comp' ? 'شكوى' : 'مقترح', text: document.getElementById('pmt').value }).then(function () { toast('✓ وصلت رسالتك إلى الوكالة، شكراً لك'); return parLoad(true); }).then(function () { parDraw(sub); }).catch(function (e) { ms.disabled = false; toast(e.message, 6000); });
    };
    var pll = document.getElementById('pll'); if (pll) pll.onchange = function () { var me = pll.value === PAR.H.self; ['plcw', 'pliw'].forEach(function (id) { document.getElementById(id).style.display = me ? 'none' : ''; }); document.getElementById('plaw').style.display = me ? 'flex' : 'none'; document.getElementById('pltw').style.display = me ? '' : 'none'; document.getElementById('plpl').textContent = me ? 'جوال الابن (اختياري)' : 'جوال المستلم'; };
    var ls = document.getElementById('pls'); if (ls) ls.onclick = function () {
      var v = function (id) { return document.getElementById(id).value; };
      ls.disabled = true; parApi('parLeave', { k: PAR.k, d: { date: v('pld'), time: v('plt'), reason: v('plr'), det: v('plx'), rec: v('plc'), rel: v('pll'), rid: v('pli'), rph: v('plp'), trans: v('plt2'), agree: document.getElementById('pla').checked } })
        .then(function () { toast('✓ أُرسل الطلب، وستصلك حالة الاعتماد هنا'); return parLoad(true); }).then(function () { parDraw(sub); }).catch(function (e) { ls.disabled = false; toast(e.message, 6000); });
    };
  }

  // ---- الإدارة: حسابات أولياء الأمور ----
  function viewFamAdmin() {
    var back = '<button class="back" data-go="#/home">→ الرئيسية</button>';
    h(back + '<h1>👨‍👩‍👦 حسابات أولياء الأمور (التطبيق)</h1><div class="card muted" style="font-size:13px">كل رقم في ورقة «الأرقام» حساب يضم جميع أبنائه. اضغط «إرسال» فتُفتح رسالة واتساب جاهزة فيها الرابط الخاص ورمز التفعيل. يعمل الحساب على جهازين كحد أقصى، ويمكنك إلغاؤه أو إعادة ضبط أجهزته.</div>' +
      '<div class="toolbar"><input type="search" id="fq" placeholder="🔎 ابحث باسم الطالب أو الرقم…"></div><div id="fb"><div class="loading">جارٍ التحميل…</div></div>');
    var J = null;
    function msg(x, link, code) {
      return 'السلام عليكم ورحمة الله وبركاته\nولي أمر: ' + x.kids.map(function (k) { return k.replace(/^\S+\s*-\s*/, '') + ' (' + k.split(' - ')[0] + ')'; }).join('، ') +
        '\nيسعدنا إطلاق تطبيق مدارس الأمجاد لأولياء الأمور: متابعة يومية وأسبوعية وشهرية لحضور ابنكم وتأخره واستئذانه وخروجه من الفصل، وجدول حصصه ومعلميه، وطلب الاستئذان، والمقترحات والشكاوى.\n\n' +
        'افتح الرابط الخاص بكم:\n' + link + '\nرمز التفعيل: ' + code + '\n\n(آيفون: افتحه في Safari ثم «مشاركة» ← «إضافة إلى الشاشة الرئيسية»، وافتح التطبيق واكتب الرمز)\nيمكن تفعيل الحساب على جوالين: أعيدوا توجيه هذه الرسالة للأم (أو ولي الأمر الآخر) ليفعّله على جوالها. نأمل عدم مشاركة الرابط مع غيركم.\n\nوكالة شؤون الطلاب – مدارس الأمجاد العالمية (قسم البنين)';
    }
    function render() {
      var b = document.getElementById('fb'); if (!b || !J) return; var q = (document.getElementById('fq').value || '').trim();
      var L = J.list.filter(function (x) { return !q || x.phone.indexOf(q) >= 0 || x.kids.join(' ').indexOf(q) >= 0; });
      b.innerHTML = '<div class="card"><span class="chip ok">' + J.active + ' حساب مفعّل</span> <span class="chip">' + J.total + ' رقم ولي أمر</span></div>' + L.map(function (x, i) {
        return '<div class="card"><div style="display:flex;justify-content:space-between;gap:6px;flex-wrap:wrap"><b>' + x.kids.map(function (k) { return esc(k); }).join('<br>') + '</b><span class="muted" style="direction:ltr">+' + esc(x.phone) + '</span></div>' +
          '<div style="font-size:13px;margin:4px 0">' + (x.link ? '🔑 ' + esc(x.code) + ' · 📱 ' + x.devs + '/2 جهاز' + (x.sent ? ' · أُرسل ' + esc(x.sent) : ' · لم يُرسل') + (x.last ? ' · آخر دخول ' + esc(x.last) : '') : '<span class="muted">لا يوجد حساب بعد</span>') + '</div>' +
          '<div class="vbtns" style="display:flex;gap:6px;flex-wrap:wrap"><button class="btn small" data-op="send" data-p="' + esc(x.phone) + '">📲 ' + (x.link ? 'إرسال الرابط' : 'إنشاء وإرسال') + '</button>' +
          (x.link ? '<button class="btn small ghost" data-op="reset" data-p="' + esc(x.phone) + '">↺ إعادة ضبط الأجهزة</button><button class="btn small ghost" data-op="revoke" data-p="' + esc(x.phone) + '">⛔ إلغاء</button>' : '') + '</div></div>';
      }).join('');
      Array.prototype.forEach.call(b.querySelectorAll('button[data-op]'), function (btn) {
        btn.onclick = function () {
          var p = btn.dataset.p, op = btn.dataset.op, x = J.list.filter(function (y) { return y.phone === p; })[0];
          if (op === 'revoke' && !confirm('إلغاء حساب هذا الرقم؟ سيتوقف التطبيق عنده فوراً.')) return;
          if (op === 'send') {
            var w = window.open('', '_blank');
            api('famLink', { phone: p }).then(function (j) { var u = 'https://wa.me/' + p + '?text=' + encodeURIComponent(msg(x, j.link, j.code)); waGo(u, w); return api('famLink', { phone: p, op: 'sent' }); }).then(load).catch(function (e) { if (w) w.close(); toast(e.message, 6000); });
            return;
          }
          btn.disabled = true; api('famLink', { phone: p, op: op }).then(function () { toast('✓ تم'); load(); }).catch(function (e) { btn.disabled = false; toast(e.message, 6000); });
        };
      });
    }
    function load() { api('famList', {}, 90000).then(function (j) { J = j; render(); }).catch(function (e) { if (e.auth) return logout(true); var b = document.getElementById('fb'); if (b) b.innerHTML = '<div class="err">' + esc(e.net ? 'تعذر الاتصال' : e.message) + '</div>'; }); }
    document.getElementById('fq').addEventListener('input', render); load();
  }
  // ---- الإدارة: رسائل وطلبات أولياء الأمور ----
  function viewParInbox() {
    var back = '<button class="back" data-go="#/home">→ الرئيسية</button>';
    h(back + '<h1>📥 رسائل وطلبات أولياء الأمور</h1><div id="ib"><div class="loading">جارٍ التحميل…</div></div>');
    var J = null;
    function render() {
      var b = document.getElementById('ib'); if (!b || !J) return;
      var CH = { 'بانتظار الاعتماد': 'warn', 'معتمد': 'ok', 'تم الخروج': 'ok', 'مرفوض': 'bad', 'جديد': 'warn', 'تم الرد': 'ok', 'مغلق': '' };
      b.innerHTML = '<h2 class="sec">🚸 طلبات الاستئذان</h2>' + (J.reqs.length ? J.reqs.map(function (r, i) {
        return '<div class="card"><div style="display:flex;justify-content:space-between;gap:6px;flex-wrap:wrap"><b>' + esc(r.k) + '</b><span class="chip ' + (CH[r.st] || '') + '">' + esc(r.st) + '</span></div>' +
          '<div style="font-size:14px;line-height:1.9">📅 ' + esc(parFmtD(r.date) + ' الساعة ' + r.time) + ' · ' + esc(r.reason + (r.det ? ' – ' + r.det : '')) + (/بمفرده/.test(r.rel) ? '<br>🚶 يخرج بمفرده بموافقة ولي الأمر' + (r.det ? ' · ' + esc(r.det) : '') + (r.rph ? ' · 📞 ' + esc(r.rph) : '') : '<br>👤 ' + esc(r.rec) + ' (' + esc(r.rel) + ') · 🪪 ' + esc(r.rid) + ' · 📞 ' + esc(r.rph)) + (r.note ? '<br>🗒 ' + esc(r.note) : '') + (r.by ? '<br>✅ ' + esc(r.by) : '') + '</div>' +
          '<div class="vbtns" style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">' + (r.st === 'بانتظار الاعتماد' ? '<button class="btn small" data-r="' + i + '" data-op="ok">✅ اعتماد</button><button class="btn small ghost" data-r="' + i + '" data-op="no">✖ رفض</button>' : '') +
          (r.st === 'معتمد' ? '<button class="btn small" data-r="' + i + '" data-op="done">🚪 خرج الآن: سجّل ووقّع</button>' : '') +
          (r.st === 'معتمد' || r.st === 'مرفوض' ? '<a class="btn small ghost" target="_blank" rel="noopener" href="https://wa.me/' + esc(r.phone) + '?text=' + encodeURIComponent('السلام عليكم ورحمة الله\nولي أمر الطالب: ' + r.k.replace(/^\S+\s*-\s*/, '') + ' – الصف ' + r.k.split(' - ')[0] + '\n' + (r.st === 'معتمد' ? 'تم اعتماد طلب الاستئذان بتاريخ ' + parFmtD(r.date) + ' الساعة ' + r.time + (/بمفرده/.test(r.rel) ? '. سيخرج ابنكم بمفرده في الوقت المحدد بعد التوقيع في الوكالة.' : '. نأمل حضور المستلم (' + r.rec + ') ومعه هويته للتوقيع عند الاستلام.') : 'نعتذر عن عدم اعتماد طلب الاستئذان بتاريخ ' + parFmtD(r.date) + (r.note ? '. السبب: ' + r.note : '.')) + '\n\nوكالة شؤون الطلاب – مدارس الأمجاد العالمية') + '">📲 إبلاغ ولي الأمر</a>' : '') + '</div></div>';
      }).join('') : '<div class="infoline">لا توجد طلبات.</div>') +
        '<h2 class="sec">💡 المقترحات و⚠️ الشكاوى</h2>' + (J.msgs.length ? J.msgs.map(function (m, i) {
          return '<div class="card" style="border-inline-start:5px solid ' + (m.type === 'شكوى' ? '#c0392b' : '#1A9BD7') + '"><div style="display:flex;justify-content:space-between;gap:6px;flex-wrap:wrap"><b>' + esc(m.type) + ' · ' + esc(m.k) + '</b><span class="chip ' + (CH[m.st] || '') + '">' + esc(m.st) + '</span></div>' +
            '<small class="muted">' + esc(m.at) + ' · +' + esc(m.phone) + '</small><div style="white-space:pre-wrap;margin:4px 0">' + esc(m.text) + '</div>' + (m.reply ? '<div class="infoline">💬 ' + esc(m.reply) + '</div>' : '') +
            '<div class="vbtns" style="display:flex;gap:6px;flex-wrap:wrap"><button class="btn small ghost" data-m="' + i + '">💬 رد يظهر لولي الأمر</button><a class="btn small ghost" target="_blank" rel="noopener" href="https://wa.me/' + esc(m.phone) + '">📲 واتساب</a></div></div>';
        }).join('') : '<div class="infoline">لا توجد رسائل.</div>');
      Array.prototype.forEach.call(b.querySelectorAll('button[data-r]'), function (btn) {
        btn.onclick = function () {
          var r = J.reqs[+btn.dataset.r], op = btn.dataset.op;
          if (op === 'done') {
            var cls = r.k.split(' - ')[0], name = r.k.replace(/^\S+\s*-\s*/, ''); btn.disabled = true;
            api('slvAdd', { d: { cls: cls, name: name, reason: r.reason, det: r.det, rec: r.rec, rel: r.rel, rid: r.rid, rph: r.rph, consent: 'طلب ولي الأمر عبر التطبيق', cnote: '+' + r.phone + ' (طلب ' + r.no + ')', force: true } }).then(function (j) {
              return api('parInboxSet', { kind: 'req', no: r.no, op: 'done', slv: j.no, note: r.note }).then(function () {
                sigPad((/بمفرده/.test(r.rel) ? 'توقيع الطالب: ' : 'توقيع المستلم: ') + r.rec + ' (استئذان ' + j.no + ')', function (img) { return api('slvSet', { no: j.no, op: 'sig', img: img }).then(function () { toast('✓ حُفظ التوقيع'); }); });
                load();
              });
            }).catch(function (e) { btn.disabled = false; toast(e.message, 6000); });
            return;
          }
          var note = op === 'no' ? prompt('سبب الرفض (يظهر لولي الأمر):', '') : ''; if (note == null) return;
          btn.disabled = true; api('parInboxSet', { kind: 'req', no: r.no, op: op, note: note }).then(function () { toast('✓ تم'); load(); }).catch(function (e) { btn.disabled = false; toast(e.message, 6000); });
        };
      });
      Array.prototype.forEach.call(b.querySelectorAll('button[data-m]'), function (btn) {
        btn.onclick = function () {
          var m = J.msgs[+btn.dataset.m], note = prompt('الرد على ' + m.type + ' (يظهر لولي الأمر في التطبيق):', m.reply || ''); if (note == null) return;
          btn.disabled = true; api('parInboxSet', { kind: 'msg', no: m.no, note: note }).then(function () { toast('✓ تم الرد'); load(); }).catch(function (e) { btn.disabled = false; toast(e.message, 6000); });
        };
      });
    }
    function load() { api('parInbox', {}, 60000).then(function (j) { J = j; render(); }).catch(function (e) { if (e.auth) return logout(true); var b = document.getElementById('ib'); if (b) b.innerHTML = '<div class="err">' + esc(e.net ? 'تعذر الاتصال' : e.message) + '</div>'; }); }
    load();
  }

  // ===== سجل زوار المدرسة (الزائر يسجّل بنفسه من رمز QR عند البوابة) =====
  var GST_QR = 'M2 2.5h7m4 0h1m1 0h1m2 0h2m3 0h1m3 0h1m1 0h2m1 0h1m2 0h1m2 0h1m1 0h7m-45 1h1m5 0h1m2 0h1m5 0h1m1 0h2m3 0h3m3 0h1m2 0h1m3 0h1m2 0h1m5 0h1m-45 1h1m1 0h3m1 0h1m1 0h1m1 0h2m2 0h1m2 0h3m3 0h1m2 0h2m3 0h3m1 0h1m2 0h1m1 0h3m1 0h1m-45 1h1m1 0h3m1 0h1m1 0h3m6 0h2m1 0h2m1 0h1m5 0h2m2 0h1m1 0h2m1 0h1m1 0h3m1 0h1m-45 1h1m1 0h3m1 0h1m1 0h3m1 0h14m1 0h1m1 0h3m2 0h3m1 0h1m1 0h3m1 0h1m-45 1h1m5 0h1m1 0h1m2 0h1m1 0h2m2 0h1m2 0h1m3 0h1m1 0h2m2 0h2m6 0h1m5 0h1m-45 1h7m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h7m-37 1h7m1 0h5m3 0h7m1 0h2m1 0h1m-36 1h1m1 0h5m2 0h2m1 0h1m1 0h3m1 0h1m1 0h5m5 0h2m2 0h2m2 0h5m-43 1h3m1 0h1m2 0h1m1 0h4m2 0h1m1 0h1m7 0h1m2 0h5m3 0h1m3 0h1m1 0h3m-43 1h2m2 0h1m1 0h3m1 0h1m1 0h3m1 0h3m2 0h2m1 0h1m6 0h3m1 0h3m1 0h1m1 0h1m-36 1h1m1 0h1m1 0h1m4 0h1m10 0h1m1 0h4m1 0h2m3 0h1m1 0h1m-42 1h3m1 0h2m1 0h1m1 0h4m1 0h4m2 0h1m1 0h2m1 0h1m2 0h1m1 0h1m2 0h1m2 0h1m1 0h1m4 0h1m-41 1h2m6 0h1m3 0h2m1 0h1m1 0h5m4 0h1m4 0h3m-38 1h1m2 0h2m1 0h2m2 0h2m2 0h2m2 0h2m3 0h2m4 0h1m2 0h5m6 0h1m-43 1h3m1 0h1m1 0h2m2 0h9m3 0h1m2 0h4m1 0h3m3 0h7m-40 1h3m3 0h1m1 0h1m1 0h1m2 0h2m1 0h1m1 0h2m2 0h1m4 0h1m1 0h1m1 0h1m1 0h2m2 0h2m-40 1h3m1 0h3m1 0h1m2 0h5m3 0h2m1 0h1m3 0h2m2 0h1m1 0h2m2 0h3m2 0h1m-45 1h1m2 0h5m3 0h1m5 0h4m2 0h3m8 0h2m1 0h2m1 0h1m2 0h1m-42 1h2m1 0h1m2 0h1m1 0h4m3 0h1m1 0h1m1 0h1m3 0h1m3 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h2m-43 1h2m1 0h7m1 0h1m3 0h1m2 0h8m3 0h1m1 0h1m1 0h2m1 0h5m2 0h1m-43 1h4m3 0h2m2 0h1m2 0h1m1 0h1m1 0h2m3 0h2m1 0h5m3 0h2m3 0h5m-44 1h1m2 0h1m1 0h1m1 0h5m2 0h1m2 0h1m1 0h1m1 0h1m1 0h1m1 0h2m3 0h6m1 0h1m1 0h1m1 0h2m-43 1h1m2 0h1m3 0h1m1 0h1m4 0h4m1 0h1m3 0h2m1 0h2m1 0h4m2 0h1m3 0h5m-45 1h1m1 0h1m1 0h5m1 0h5m3 0h1m1 0h6m3 0h1m1 0h1m2 0h1m1 0h6m1 0h2m-42 1h3m2 0h1m1 0h1m1 0h1m2 0h1m2 0h7m3 0h5m2 0h2m1 0h1m2 0h1m2 0h1m-42 1h1m1 0h6m2 0h1m6 0h1m5 0h1m1 0h2m4 0h1m2 0h1m2 0h2m1 0h1m-43 1h4m3 0h10m2 0h2m1 0h3m1 0h7m1 0h1m2 0h1m1 0h3m1 0h1m-41 1h3m1 0h1m1 0h2m2 0h3m1 0h3m2 0h1m1 0h1m5 0h1m1 0h2m1 0h1m1 0h1m1 0h2m2 0h1m-45 1h1m1 0h2m1 0h1m2 0h1m2 0h1m1 0h1m5 0h2m1 0h1m1 0h2m2 0h4m3 0h2m1 0h1m4 0h2m-45 1h2m1 0h5m3 0h3m1 0h1m1 0h1m2 0h4m2 0h1m1 0h2m2 0h1m1 0h1m4 0h1m2 0h1m-43 1h1m2 0h1m3 0h3m2 0h1m2 0h3m5 0h3m2 0h5m2 0h1m2 0h2m1 0h3m-44 1h2m4 0h1m2 0h5m1 0h3m1 0h1m3 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m2 0h1m1 0h5m-43 1h1m1 0h1m4 0h3m4 0h3m1 0h4m1 0h1m1 0h1m1 0h1m1 0h3m1 0h1m1 0h1m1 0h2m5 0h1m-41 1h1m1 0h1m3 0h3m1 0h1m1 0h2m3 0h1m2 0h1m1 0h2m4 0h1m1 0h1m1 0h2m1 0h2m2 0h1m-43 1h4m3 0h3m1 0h4m1 0h2m3 0h3m4 0h2m1 0h5m1 0h1m1 0h4m-44 1h1m2 0h2m1 0h4m2 0h3m1 0h2m1 0h8m3 0h2m2 0h1m1 0h5m1 0h2m-36 1h1m1 0h1m1 0h1m1 0h2m1 0h1m1 0h2m3 0h1m2 0h4m2 0h1m1 0h2m3 0h3m1 0h1m-45 1h7m2 0h1m3 0h1m1 0h1m2 0h3m1 0h1m1 0h3m2 0h1m4 0h3m1 0h1m1 0h1m1 0h2m-44 1h1m5 0h1m1 0h2m2 0h2m1 0h1m4 0h1m3 0h10m1 0h2m3 0h3m1 0h1m-45 1h1m1 0h3m1 0h1m1 0h1m1 0h2m2 0h1m1 0h1m1 0h1m1 0h5m1 0h1m2 0h2m2 0h9m-42 1h1m1 0h3m1 0h1m1 0h2m6 0h1m1 0h1m4 0h3m2 0h3m6 0h1m1 0h1m2 0h3m-45 1h1m1 0h3m1 0h1m1 0h2m2 0h2m1 0h3m3 0h2m1 0h1m1 0h1m1 0h3m2 0h4m4 0h1m1 0h1m-44 1h1m5 0h1m4 0h5m4 0h1m1 0h2m2 0h6m1 0h5m4 0h1m-43 1h7m1 0h1m1 0h2m3 0h5m2 0h1m1 0h1m2 0h1m1 0h1m1 0h1m1 0h4m1 0h1m4 0h1';
  function viewVisitors() {
    var back = '<button class="back" data-go="#/home">→ الرئيسية</button>';
    h(back + '<h1>🪪 سجل زوار المدرسة</h1><div class="card muted" style="font-size:13px">يسجّل الزائر دخوله بنفسه بمسح رمز QR عند البوابة: نوعه (ولي أمر، زائر من الشركة…)، اسمه، هويته، جواله، سبب الزيارة، ومن يريد مقابلته؛ فيصل بريد فوري لصاحب الشأن. من هنا تتابع من في المدرسة الآن، وتسجّل استقباله، وتُبلغ المقصود بواتساب، وتسجّل خروجه.</div>' +
      '<div class="toolbar" style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><input type="date" id="gd"><button class="btn small ghost" id="gtoday" type="button">اليوم</button><button class="btn small ghost" id="gpost" type="button">🖨️ ملصق البوابة (QR)</button><a class="btn small ghost" id="gsheet" target="_blank" rel="noopener" href="#">📄 الورقة</a></div><div id="gb"><div class="loading">جارٍ التحميل…</div></div>');
    var cur = '', J = null, timer = null;
    var CLR = { 'بالداخل': '#e67e22', 'استُقبل': '#1A9BD7', 'غادر': 'var(--green)' };
    function hostTxt(x) { return x.host + (x.teacher ? ' – ' + x.teacher : ''); }
    function waMsg(x) {
      return 'السلام عليكم ورحمة الله\nزائر في الاستقبال يرغب في مقابلتكم:\nالاسم: ' + x.name + '\nنوع الزائر: ' + x.type + (x.org ? '\nالجهة: ' + x.org : '') +
        (x.student ? '\nالطالب: ' + x.student + ' – ' + x.cls : '') + '\nسبب الزيارة: ' + x.reason + '\nوقت الدخول: ' + x.tin + ' (رقم الزيارة ' + x.no + ')\n\n' +
        (x.type === 'ولي أمر' ? 'وكالة شؤون الطلاب' : 'إدارة المدرسة') + ' – مدارس الأمجاد العالمية';
    }
    function render() {
      var b = document.getElementById('gb'); if (!b || !J) return;
      var L = J.list, today = J.date === J.today, inside = L.filter(function (x) { return x.st !== 'غادر'; }).length, by = {};
      L.forEach(function (x) { by[x.type] = (by[x.type] || 0) + 1; });
      var sl = document.getElementById('gsheet'); if (sl) sl.href = J.sheet;
      var head = '<div class="card"><div style="display:flex;gap:6px;flex-wrap:wrap"><span class="chip">' + L.length + ' زيارة' + (today ? ' اليوم' : '') + '</span>' +
        (today ? '<span class="chip ' + (inside ? 'warn' : 'ok') + '">' + inside + ' داخل المدرسة الآن</span>' : '') +
        Object.keys(by).map(function (k) { return '<span class="chip">' + esc(k) + ': ' + by[k] + '</span>'; }).join('') + '</div>' +
        (J.stale ? '<div class="infoline" style="margin-top:8px">⚠ ' + J.stale + ' زيارة في أيام سابقة لم يُسجَّل خروجها (' + J.staleDates.map(esc).join('، ') + ')، افتح ذلك اليوم وسجّل خروجها.</div>' : '') + '</div>';
      if (!L.length) { b.innerHTML = head + '<div class="infoline">لا توجد زيارات مسجّلة في هذا اليوم.</div>'; return; }
      b.innerHTML = head + L.map(function (x, i) {
        var wa = 'https://wa.me/' + (J.phones[x.host] || '') + '?text=' + encodeURIComponent(waMsg(x));
        return '<div class="card" style="border-inline-start:5px solid ' + (CLR[x.st] || '#999') + '"><div style="display:flex;justify-content:space-between;gap:6px;flex-wrap:wrap">' +
          '<b>' + esc(x.name) + ' <small class="muted">#' + esc(x.no) + '</small></b><span class="chip">' + esc(x.type) + '</span></div>' +
          '<div style="font-size:14px;line-height:1.9;margin-top:4px">🕘 دخل ' + esc(x.tin) + (x.tout ? ' · خرج ' + esc(x.tout) : '') + ' · <b>' + esc(x.st) + '</b>' + (x.by ? ' <small class="muted">(استقبله ' + esc(x.by) + ')</small>' : '') +
          '<br>👤 لمقابلة: <b>' + esc(hostTxt(x)) + '</b>' + (x.org ? '<br>🏢 ' + esc(x.org) : '') + (x.student ? '<br>🎒 الطالب: ' + esc(x.student) + ' – ' + esc(x.cls) : '') +
          '<br>📝 ' + esc(x.reason) + '<br>🪪 ' + esc(x.nid) + ' · 📞 <a href="tel:' + esc(x.phone) + '">' + esc(x.phone) + '</a>' + (x.note ? '<br>🗒 ' + esc(x.note) : '') + '</div>' +
          '<div class="vbtns" style="display:flex;flex-wrap:wrap;gap:6px;margin-top:8px">' +
          (x.st === 'بالداخل' ? '<button class="btn small" data-op="seen" data-i="' + i + '">✅ استقبلته</button>' : '') +
          (x.st !== 'غادر' ? '<a class="btn small ghost" target="_blank" rel="noopener" href="' + esc(wa) + '">📲 إبلاغ ' + esc(x.host) + ' واتساب</a><button class="btn small ghost" data-op="out" data-i="' + i + '">🚪 تسجيل الخروج</button>' : '') +
          '<button class="btn small ghost" data-op="note" data-i="' + i + '">🗒 ملاحظة</button></div></div>';
      }).join('');
      Array.prototype.forEach.call(b.querySelectorAll('button[data-op]'), function (btn) {
        btn.onclick = function () {
          var x = J.list[+btn.dataset.i], op = btn.dataset.op, p = { no: x.no, op: op };
          if (op === 'note') { var n = prompt('ملاحظة على زيارة ' + x.name, x.note || ''); if (n == null) return; p.note = n; }
          if (op === 'out' && !confirm('تسجيل خروج ' + x.name + '؟')) return;
          btn.disabled = true;
          api('gstSet', p).then(function () { toast('✓ تم'); load(); }).catch(function (e) { btn.disabled = false; if (e.auth) return logout(true); toast(e.message, 6000); });
        };
      });
    }
    function load() {
      api('gstList', { date: cur }, 60000).then(function (j) { J = j; var d = document.getElementById('gd'); if (d && !d.value) d.value = j.date; render(); })
        .catch(function (e) { if (e.auth) return logout(true); var b = document.getElementById('gb'); if (b) b.innerHTML = '<div class="err">' + esc(e.net ? 'تعذر الاتصال' : e.message) + '</div>'; });
    }
    document.getElementById('gd').onchange = function () { cur = this.value; load(); };
    document.getElementById('gtoday').onclick = function () { cur = ''; document.getElementById('gd').value = ''; load(); };
    document.getElementById('gpost').onclick = function () { gstPoster(); };
    load();
    timer = setInterval(function () { if (location.hash !== '#/visitors') return clearInterval(timer); if (document.visibilityState === 'visible' && !cur) load(); }, 60000);
  }
  function gstPosterHtml(base) {
    var qr = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 49 49" width="100%" height="100%" shape-rendering="crispEdges"><rect width="49" height="49" fill="#fff"/><path stroke="#0b4f72" d="' + GST_QR + '"/></svg>';
    var AR = ['امسح الرمز بكاميرا جوالك.', 'اختر لغة التسجيل: <b>العربية</b> أو <b>English</b>.', 'اختر نوعك: ولي أمر، أو زائر من الشركة، أو جهة رسمية، أو مورّد، أو أخرى.', 'اكتب اسمك ورقم هويتك وجوالك، ومن تريد مقابلته، وسبب الزيارة، ثم اضغط <b>«تسجيل الدخول»</b>.', 'احتفظ برقم الزيارة، وانتظر في الاستقبال.', 'عند المغادرة امسح الرمز نفسه، واختر <b>«تسجيل الخروج»</b>، واكتب رقم هويتك.'];
    var EN = ['Scan the code with your phone camera.', 'Choose your language: <b>العربية</b> or <b>English</b>.', 'Choose your visitor type: Parent, Company visitor, Official body, Supplier, or Other.', 'Enter your name, ID number, mobile, the person you want to meet and the purpose of your visit, then tap <b>“Check in”</b>.', 'Keep your visit number and wait at reception.', 'When leaving, scan the same code, choose <b>“Check out”</b> and enter your ID number.'];
    var ol = function (L) { return '<ol>' + L.map(function (x) { return '<li>' + x + '</li>'; }).join('') + '</ol>'; };
    return '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>ملصق تسجيل الزوار – Visitor Registration</title><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link href="https://fonts.googleapis.com/css2?family=Tajawal:wght@400;700;800&display=swap" rel="stylesheet"><style>@page{size:A4;margin:10mm}*{box-sizing:border-box}body{font-family:Tajawal,Tahoma,Arial,sans-serif;color:#1f2a33;text-align:center;margin:0}' +
      '.hd{display:flex;align-items:center;justify-content:center;gap:14px;border-bottom:4px solid #1A9BD7;padding-bottom:8px}.hd img{width:80px;height:80px;object-fit:contain}.ar{color:#1A9BD7;font-weight:800;font-size:26px}' +
      '.en{color:#1A9BD7;font-size:13px}.box{background:#8DB56B;color:#fff;font-weight:bold;padding:2px 8px;border-radius:4px}.tg{color:#8DB56B;font-style:italic;font-size:13px}' +
      'h1{font-size:38px;font-weight:800;color:#0b4f72;margin:14px 0 0}h2{font-size:24px;font-weight:700;color:#3d6b22;margin:0 0 8px}.qr{width:82mm;height:82mm;margin:4px auto;border:6px solid #8DB56B;border-radius:18px;padding:7px;background:#fff}' +
      '.lang{display:inline-block;margin:4px 0 8px;padding:5px 16px;border-radius:20px;background:#eef5e7;color:#3d6b22;font-weight:bold;font-size:15px}' +
      '.cols{display:flex;gap:10mm;text-align:start;margin-top:4px}.col{flex:1;border-top:3px solid #1A9BD7;padding-top:4px}.col h3{margin:4px 0;color:#1A9BD7;font-size:19px;font-weight:800}' +
      'ol{margin:0;padding-inline-start:22px;font-size:16px;line-height:1.7}.col.e{direction:ltr}.ft{margin-top:8px;font-size:12.5px;color:#555}</style></head><body>' +
      '<div class="hd"><img src="' + base + 'icons/logo.png" alt=""><div><div class="ar">مدارس الأمجاد العالمية – قسم البنين</div><div class="en"><span class="box">AL-AMJAD</span> AL-AMJAD INTERNATIONAL SCHOOLS</div><div class="tg">Learning for the life</div></div></div>' +
      '<h1>أهلاً بك، سجّل زيارتك</h1><h2>Welcome! Please register your visit</h2><div class="qr">' + qr + '</div>' +
      '<div class="lang">🌐 التسجيل بالعربية أو الإنجليزية · Register in Arabic or English</div>' +
      '<div class="cols"><div class="col"><h3>طريقة التسجيل</h3>' + ol(AR) + '</div><div class="col e"><h3>How to register</h3>' + ol(EN) + '</div></div>' +
      '<div class="ft">تُستخدم بيانات الزيارة لأغراض الأمن والسلامة فقط · Visit data is used only for school safety and security</div><div class="ft">إدارة المدرسة – مدارس الأمجاد العالمية · School Administration – Al-Amjad International Schools</div></body></html>';
  }
  function gstPoster() {
    var w = window.open('', '_blank'); if (!w) return toast('اسمح بالنوافذ المنبثقة لطباعة الملصق', 6000);
    var base = location.href.split('#')[0].split('?')[0].replace(/[^\/]*$/, '');
    w.document.write(gstPosterHtml(base));
    w.document.close();
    var pr = function () { try { w.focus(); w.print(); } catch (e) {} }, t = setTimeout(pr, 4000);
    try { w.document.fonts.ready.then(function () { clearTimeout(t); setTimeout(pr, 300); }); } catch (e) {}
  }

  function viewAbsWarn() {
    var back = '<button class="back" data-go="#/home">→ الرئيسية</button>';
    h(back + '<h1>⚠️ إنذارات الغياب المتكرر</h1><div class="card muted" style="font-size:13px">من «رصيد المواظبة»: كل طالب بلغ غيابه بدون عذر 3 أو 5 أو 10 أيام، مع الإجراء المستحق وفق قواعد السلوك والمواظبة. اضغط زر ولي الأمر لفتح رسالة الإنذار في واتساب، ويُسجَّل الإرسال في ورقة «إنذارات الغياب».</div><div id="awb"><div class="loading">جارٍ التحميل…</div></div>');
    function load() {
      api('absWarn', {}, 90000).then(function (j) {
        var b = document.getElementById('awb'); if (!b) return;
        if (!j.list.length) { b.innerHTML = '<div class="infoline">لا يوجد طالب بلغ 3 أيام غياب بدون عذر ✓</div>'; return; }
        var TC = { 3: 'warn', 5: 'bad', 10: 'bad' }, pend = j.list.filter(function (x) { return !x.sent; }).length;
        b.innerHTML = '<div class="card"><b>' + pend + ' إنذار بانتظار الإرسال</b> من ' + j.list.length + '</div>' + j.list.map(function (x, i) {
          return '<div class="card" style="border-inline-start:5px solid ' + (x.sent ? 'var(--green)' : '#c0392b') + '"><div style="display:flex;justify-content:space-between;gap:6px;flex-wrap:wrap">' +
            '<b>' + esc(x.name) + ' <small class="muted">' + esc(x.cls) + '</small></b><span class="chip ' + TC[x.tier] + '">' + x.days + ' أيام بدون عذر · مستوى ' + x.tier + '</span></div>' +
            '<details style="margin:4px 0"><summary class="muted" style="font-size:13px">الإجراء المستحق</summary><div style="font-size:13px">' + esc(x.action) + '</div></details>' +
            (x.sent ? '<div class="chip ok">✓ أُرسل الإنذار ' + esc(x.sent) + '</div> ' : '') +
            '<div class="vbtns" style="flex-wrap:wrap;gap:6px;margin-top:6px">' + (x.wa.length ? x.wa.map(function (u, k) { return '<a class="btn small' + (x.sent ? ' ghost' : '') + '" target="_blank" rel="noopener" href="' + safeUrl(u) + '" data-i="' + i + '" data-p="' + k + '">📲 ولي الأمر ' + (k + 1) + '</a>'; }).join('') : '<span class="muted">لا يوجد رقم لولي الأمر في ورقة «الأرقام»</span>') + '</div></div>';
        }).join('');
        Array.prototype.forEach.call(b.querySelectorAll('a[data-i]'), function (a) {
          a.addEventListener('click', function () {
            var x = j.list[+a.dataset.i]; if (x.sent) return;
            var ph = (a.href.match(/wa\.me\/(\d+)/) || [])[1] || '';
            api('absWarnMark', { key: x.key, tier: x.tier, days: x.days, phone: ph }).then(function () { x.sent = 'الآن'; setTimeout(load, 1500); }).catch(function (e) { toast(e.message, 6000); });
          });
        });
      }).catch(function (e) { if (e.auth) return logout(true); var b = document.getElementById('awb'); if (b) b.innerHTML = '<div class="err">' + esc(e.net ? 'تعذر الاتصال' : e.message) + '</div>'; });
    }
    load();
  }

  // روابط متابعة أولياء الأمور + تذكير كلاسيرا الشهري
  function viewParents() {
    var back = '<button class="back" data-go="#/home">→ الرئيسية</button>';
    var CL = 'السلام عليكم ورحمة الله وبركاته\nولي أمر الطالب: {n} – الصف {c}\nنذكّركم بمتابعة ابنكم على منصة كلاسيرا (الواجبات والاختبارات والفصول الافتراضية) عبر الرابط: https://me.classera.com\nسجّلوا الدخول بحساب ولي الأمر، وإن لم يكن لديكم حساب أو نسيتم كلمة المرور فتواصلوا مع المدرسة.\n\nوكالة شؤون الطلاب – مدارس الأمجاد العالمية (قسم البنين)\n\n━━━━━━━━━━\nDear Parent of: {n} – Class {c}\nWe kindly remind you to follow up on your son on the Classera platform (homework, tests and virtual classes) via: https://me.classera.com\nPlease log in with the parent account. If you do not have an account or forgot your password, please contact the school.\n\nStudent Affairs – Al-Amjad International Schools (Boys Section)';
    var PL = 'السلام عليكم ورحمة الله وبركاته\nولي أمر الطالب: {n} – الصف {c}\nهذا رابط خاص بكم لمتابعة غياب ابنكم وتأخره وسلوكه في مدارس الأمجاد العالمية (للاطلاع فقط):\n{u}\nنأمل عدم مشاركة الرابط مع غيركم.\n\nوكالة شؤون الطلاب – مدارس الأمجاد العالمية (قسم البنين)\n\n━━━━━━━━━━\nDear Parent of: {n} – Class {c}\nThis is your private link to follow your son\'s absence, lateness and behavior at Al-Amjad International Schools (view only):\n{u}\nPlease do not share this link with others.\n\nStudent Affairs – Al-Amjad International Schools (Boys Section)';
    h(back + '<h1>👨‍👩‍👦 روابط أولياء الأمور وتذكير كلاسيرا</h1>' +
      '<div class="card muted" style="font-size:13px">«رابط المتابعة»: صفحة خاصة لكل طالب يرى فيها ولي الأمر غيابه وتأخره ودرجة سلوكه (للاطلاع فقط)، ويمكن إلغاء الرابط في أي وقت. «تذكير كلاسيرا»: رسالة شهرية تحث ولي الأمر على الدخول إلى كلاسيرا، ويُتتبّع ما أُرسل منها هذا الشهر.</div>' +
      '<div class="toolbar"><input type="search" id="pq" placeholder="🔎 ابحث باسم الطالب أو الصف…"></div><div id="ppb"><div class="loading">جارٍ التحميل…</div></div>');
    api('parentList', {}, 90000).then(function (j) {
      var b = document.getElementById('ppb'); if (!b) return;
      var nm = function (k) { return k.replace(/^\S+\s*-\s*/, ''); }, cl = function (k) { return k.split(' - ')[0]; };
      b.innerHTML = '<div class="tcount"><span class="tc">' + j.list.length + '</span> طالب</div><div class="tablewrap pro"><table class="sheet pro"><thead><tr><th>الطالب</th><th>الصف</th><th>رابط المتابعة</th><th>تذكير كلاسيرا (هذا الشهر)</th></tr></thead><tbody>' +
        j.list.map(function (x, i) {
          var msg = CL.split('{n}').join(nm(x.key)).split('{c}').join(cl(x.key));
          return '<tr class="data"><td>' + esc(nm(x.key)) + '</td><td>' + esc(cl(x.key)) + '</td><td data-i="' + i + '">' + plCell(x, i) + '</td><td>' +
            x.phones.map(function (p) { return '<a class="linkbtn" target="_blank" rel="noopener" href="https://wa.me/' + p + '?text=' + encodeURIComponent(msg) + '">📲 إرسال</a>'; }).join(' ') + '</td></tr>';
        }).join('') + '</tbody></table></div>';
      function plCell(x, i) {
        return x.link ? '<button class="btn small" data-send="' + i + '">📲 إرسال الرابط</button> <button class="btn small ghost" data-rev="' + i + '">إلغاء</button>' + (x.sent ? ' <small class="muted">أُرسل ' + esc(x.sent) + '</small>' : '')
          : '<button class="btn small ghost" data-send="' + i + '">🔗 إنشاء وإرسال</button>';
      }
      function bind() {
        Array.prototype.forEach.call(b.querySelectorAll('[data-send]'), function (bt) {
          bt.onclick = function () {
            var x = j.list[+bt.dataset.send]; if (!x.phones.length) { toast('لا يوجد رقم لولي الأمر'); return; }
            var w = window.open('', '_blank'); bt.disabled = true;
            api('parentLink', { key: x.key }).then(function (r) {
              x.link = r.link; var t = PL.split('{n}').join(nm(x.key)).split('{c}').join(cl(x.key)).split('{u}').join(r.link);
              var u = 'https://wa.me/' + x.phones[0] + '?text=' + encodeURIComponent(t);
              waGo(u, w);
              api('parentLink', { key: x.key, op: 'sent' }).catch(function () {}); x.sent = 'الآن';
              var td = b.querySelector('td[data-i="' + bt.dataset.send + '"]'); td.innerHTML = plCell(x, +bt.dataset.send); bind();
            }).catch(function (e) { if (w) w.close(); bt.disabled = false; toast(e.message, 6000); });
          };
        });
        Array.prototype.forEach.call(b.querySelectorAll('[data-rev]'), function (bt) {
          bt.onclick = function () {
            var x = j.list[+bt.dataset.rev]; if (!confirm('إلغاء رابط المتابعة لـ ' + nm(x.key) + '؟ لن يعمل الرابط القديم بعد ذلك.')) return;
            api('parentLink', { key: x.key, op: 'revoke' }).then(function () { x.link = ''; x.sent = ''; var td = b.querySelector('td[data-i="' + bt.dataset.rev + '"]'); td.innerHTML = plCell(x, +bt.dataset.rev); bind(); toast('✓ أُلغي الرابط'); }).catch(function (e) { toast(e.message, 6000); });
          };
        });
      }
      bind();
      waTrack(b.querySelectorAll('td:last-child a[href*="wa.me/"]'), b.querySelector('.tcount'), j.month + '-01');
      document.getElementById('pq').oninput = function () { var q = this.value.trim(); Array.prototype.forEach.call(b.querySelectorAll('tr.data'), function (tr) { tr.style.display = !q || tr.textContent.indexOf(q) >= 0 ? '' : 'none'; }); };
    }).catch(function (e) { if (e.auth) return logout(true); var b = document.getElementById('ppb'); if (b) b.innerHTML = '<div class="err">' + esc(e.net ? 'تعذر الاتصال' : e.message) + '</div>'; });
  }

  // ---------- برنامج تمكين (التمكن القيمي والمهاري) ----------
  var TMK_GUIDE = '<details class="card" style="font-size:13px"><summary><b>📘 كيف يعمل برنامج تمكين؟</b></summary>' +
    '<p><b>المجموعات:</b> 17 مجموعة بأسماء القيم (الأمانة، الصدق، الوفاء…)، لكل مجموعة معلم مشرف وقائد ومساعد من الطلاب، من 8 إلى 12 طالباً.</p>' +
    '<p><b>يومياً:</b> 🎙️ <b>الإذاعة الصباحية</b> في الاصطفاف: قرآن كريم، قصة، أخبار المدرسة، أناشيد أو قصائد، فقرة ثقافية عن موضوع الأسبوع، وسؤال تفاعلي للجمهور. ' +
    '🕌 <b>كلمة بعد صلاة الظهر</b> في المصلى: مجال ديني وقيمي، فقرة ثقافية، مجال مدرسي، وسؤال تفاعلي.<br>تُقيَّم بـ: الإعداد الجيد، تنظيم المحتوى وتنوعه، مشاركة أغلب الأعضاء، الابتكار والجاذبية، كفاية الوقت، التفاعل، جودة الإلقاء.</p>' +
    '<p><b>نصف أسبوعي:</b> 🧭 <b>الاثنين</b> (الفسحة الأولى + 20 دقيقة) نقاش في مجال الأسبوع (إيماني، اجتماعي، صحي، عقلي، تقني، مالي، نفسي) في مكان تحدده المجموعة. ' +
    '🎯 <b>الأربعاء</b> حصة النشاط بعد الفسحة الأولى لكل الصفوف.</p>' +
    '<p><b>أسبوعياً:</b> 🏆 لكل مجموعة فعالية من 17 فعالية تتغير كل أسبوع وتستمر طوال الأسبوع. يرفع قائد المجموعة تقريراً أسبوعياً بالشواهد بإشراف المعلم، ويكرَّم أفضل خمس مجموعات.</p></details>';
  function tmkEvtCard(j, e, g, open) {
    var x = (j.guides || {})[e]; if (!x) return '';
    var li = function (a) { return '<ul style="margin:4px 0;padding-inline-start:18px">' + a.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ul>'; };
    return '<details class="card" style="font-size:13px;border-inline-start:4px solid #1A9BD7"' + (open ? ' open' : '') + '><summary><b>🏆 دليل فعالية «' + esc(e) + '»</b>' + (g ? ' <small class="muted">مجموعة ' + esc(g) + '</small>' : '') + '</summary>' +
      '<p><b>الفكرة:</b> ' + esc(x.idea) + '</p><p><b>طرق التنفيذ:</b> ' + esc(x.via) + '</p><p><b>المكان:</b> ' + esc(x.where) + '</p>' +
      '<b>آلية التنفيذ:</b>' + li(x.how) + '<b>عناصر التقييم الخاصة:</b>' + li(x.crit) +
      '<p class="muted"><b>معايير التقييم المشتركة:</b> ' + (j.common || []).map(esc).join(' • ') + '</p></details>';
  }
  function tmkD(iso) { return String(iso || '').split('-').reverse().slice(0, 2).join('/'); }
  function tmkMyTasks(x, wk) {
    var it = [];
    if (x.br === 'إجازة') return ['إجازة'];
    if (x.mineBr) it.push('🎙️ إذاعة مجموعة «' + x.br + '»');
    if (x.mineKl) it.push('🕌 كلمة بعد الصلاة – «' + x.kl + '»');
    if (x.day === 'الاثنين') it.push('🧭 برنامج الاثنين – المجال ' + (wk.dom || '') + (wk.topic ? ': ' + wk.topic : ''));
    if (x.day === 'الأربعاء') it.push('🎯 حصة النشاط مع المجموعة');
    return it;
  }
  function loadMyTmk() {
    if (TMK_OFF) return;
    var box = document.getElementById('mytmk'); if (!box || !state.token) return;
    apiB('tmkMine').then(function (j) {
      if (!j.groups || !j.groups.length || !j.week) { box.innerHTML = j.canFollow ? '<div class="card" style="border-inline-start:4px solid #8DB56B"><b>⭐ تمكين – رئيس البرنامج</b><div class="muted" style="font-size:13px">تابع من نفّذ مهامه ومن لم ينفّذ، وذكّر أو وجّه بالمساءلة.</div><a class="btn small" href="#/tmkfollow" style="margin-top:6px">📊 متابعة التنفيذ</a> <a class="btn small ghost" href="#/tamkeen" style="margin-top:6px">الروزنامة</a></div>' : j.canView ? '<div class="card" style="border-inline-start:4px solid #1A9BD7"><b>⭐ تمكين – لوحة المتابعة</b> <span class="chip">👁️ مشاهدة فقط</span><div class="muted" style="font-size:13px">اطّلع على تنفيذ المجموعات والمعلمين المشرفين أسبوعاً بأسبوع.</div><a class="btn small" href="#/tmkfollow" style="margin-top:6px">📊 لوحة تمكين</a></div>' : ''; return; }
      var t = todayISO(), tm = (function (d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); })(new Date(rNow().getTime() + 864e5)), wk = j.week, hit = [];
      wk.days.forEach(function (x) {
        if (x.date !== t && x.date !== tm) return;
        var it = tmkMyTasks(x, wk).filter(function (s) { return /إذاعة|كلمة|الاثنين/.test(s); });
        if (it.length) hit.push('<b>' + (x.date === t ? 'اليوم' : 'غداً') + ' (' + x.day + '):</b> ' + it.map(esc).join(' · '));
      });
      box.innerHTML = '<div class="card" style="border-inline-start:4px solid #8DB56B"><b>⭐ تمكين – الأسبوع ' + wk.w + ' من ' + j.total + '</b> <small class="muted">مجموعة ' + esc(j.groups.map(function (g) { return g.g; }).join(' و')) + '</small>' +
        (hit.length ? '<div style="margin-top:4px">' + hit.join('<br>') + '</div>' : '') +
        '<div class="muted" style="font-size:13px;margin-top:4px">🏆 فعالية الأسبوع: ' + esc(wk.evt.map(function (e) { return e.e; }).join('، ')) + '</div>' +
        (function () { var mi = (j.tasks || []).filter(function (x) { return x.s === 'missed'; }).length; return mi ? '<div class="warnbox" style="margin-top:6px">⚠️ ' + mi + ' مهام لم تسجّل تنفيذها</div>' : ''; })() +
        '<a class="btn small" href="#/tamkeen" style="margin-top:6px">روزنامتي في تمكين</a>' + (j.canFollow || j.canView ? ' <a class="btn small ghost" href="#/tmkfollow" style="margin-top:6px">📊 ' + (j.canFollow ? 'متابعة التنفيذ' : 'لوحة تمكين') + '</a>' : '') + '</div>';
    }).catch(function () {});
  }
  var tmkLast = null, tmkCurTask = null;
  var TMK_ST = { done: ['ok', '✓ منفذ'], notdone: ['bad', '✗ لم ينفذ'], missed: ['bad', '⚠️ لم يُسجَّل'], today: ['warn', 'اليوم'], soon: ['', 'قادم'], pre: ['', 'قبل بدء المتابعة'] };
  function tmkChip(s) { var c = TMK_ST[s] || ['', s]; return '<span class="chip ' + c[0] + '">' + c[1] + '</span>'; }
  function tmkTaskList(j) {
    var miss = j.tasks.filter(function (x) { return x.s === 'missed'; }).length;
    return '<h2 class="sec">مهامي هذا الأسبوع' + (j.mgr && j.t ? ' <small class="muted">(أ. ' + esc(j.t) + ')</small>' : '') + '</h2>' +
      (miss ? '<div class="warnbox">⚠️ ' + miss + ' مهام انتهى موعدها ولم يُسجَّل تنفيذها. سجّلها الآن، فرئيس البرنامج يتابعها.</div>' : '') +
      '<div class="tablewrap pro"><table class="sheet pro"><thead><tr><th>اليوم</th><th>المهمة</th><th>الحالة</th><th></th></tr></thead><tbody>' +
      j.tasks.map(function (x) {
        var can = x.s !== 'soon' || x.k === 'evt';
        return '<tr class="data"><td data-label="اليوم"><b>' + esc(x.day) + '</b> ' + tmkD(x.date) + '</td><td data-label="المهمة">' + esc(x.title) + (x.topic ? '<br><small class="muted">' + esc(x.topic) + '</small>' : '') +
          (x.rec && x.rec.score ? '<br><small>نتيجة الاستمارة: ' + esc(x.rec.score) + '</small>' : '') + '</td><td data-label="الحالة">' + tmkChip(x.s) + '</td><td>' +
          (can ? '<button class="btn small' + (x.rec ? ' ghost' : '') + '" data-tmktask="' + esc(x.id) + '">' + (x.rec ? '✏️ تعديل' : '📝 تسجيل التنفيذ') + '</button>' : '') + '</td></tr>';
      }).join('') + '</tbody></table></div>';
  }
  function viewTmkTask() {
    var x = tmkCurTask, back = '<button class="back" data-go="#/tamkeen">→ تمكين</button>';
    if (!x) { location.hash = '#/tamkeen'; return; }
    var f = x.form || { items: [] }, r = x.rec || {}, done = String(r.items || '').split('، ').filter(Boolean);
    var html = back + '<h1>📝 تسجيل تنفيذ</h1><div class="card"><b>' + esc(x.title) + '</b><div class="muted">' + esc(x.day) + ' ' + tmkD(x.date) + (x.topic ? ' · ' + esc(x.topic) : '') + '</div></div>' +
      '<div class="card"><label><input type="radio" name="tst" value="منفذ"' + (r.st !== 'لم ينفذ' ? ' checked' : '') + '> ✓ تم التنفيذ</label> &nbsp; <label><input type="radio" name="tst" value="لم ينفذ"' + (r.st === 'لم ينفذ' ? ' checked' : '') + '> ✗ لم يُنفذ</label></div>' +
      '<div class="card" id="titems"><b>البنود المنفذة</b> <small class="muted">(علّم ما تم فقط)</small>' + f.items.map(function (it, i) {
        var on = r.st ? done.indexOf(it) >= 0 : true;
        return '<label style="display:block;margin:6px 0"><input type="checkbox" data-ti="' + i + '"' + (on ? ' checked' : '') + '> ' + esc(it) + '</label>';
      }).join('') + '</div>';
    if (f.cl) {
      html += '<div class="card"><b>📋 استمارة المتابعة</b> <small class="muted">قيّم كل بند</small><div style="margin:6px 0"><button class="btn small ghost" id="tall">الكل «ممتاز»</button></div>' +
        f.cl.map(function (sec, si) {
          return '<h3 style="margin:10px 0 4px;color:#1A9BD7;font-size:15px">' + esc(sec[0]) + '</h3>' + sec[1].map(function (it, ii) {
            return '<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;border-bottom:1px solid #eee;padding:4px 0"><span style="font-size:14px">' + esc(it) + '</span><select data-tr="' + si + '.' + ii + '" style="max-width:110px"><option value="">—</option>' +
              f.rate.map(function (v) { return '<option>' + v + '</option>'; }).join('') + '</select></div>';
          }).join('');
        }).join('') + '</div>';
    }
    html += '<div class="card"><label>عدد الطلاب المشاركين <input type="number" id="tn" min="0" max="999" value="' + esc(r.n || '') + '" style="max-width:120px"></label>' +
      '<label style="display:block;margin-top:8px">ملاحظات <small class="muted" id="tnh">(اختياري)</small><textarea id="tnote" rows="3">' + esc(r.note || '') + '</textarea></label>' +
      '<label style="display:block;margin-top:8px">رابط الشواهد (صور / فيديو على Drive) <small class="muted">(اختياري)</small><input type="url" id="tlink" dir="ltr" placeholder="https://" value="' + esc(r.link || '') + '"></label></div>' +
      '<button class="btn" id="tsave">💾 حفظ التنفيذ</button>';
    h(html);
    var stv = function () { return (document.querySelector('[name=tst]:checked') || {}).value || 'منفذ'; };
    var upd = function () { var no = stv() === 'لم ينفذ'; document.getElementById('titems').style.opacity = no ? .4 : 1; document.getElementById('tnh').textContent = no ? '(اكتب سبب عدم التنفيذ – إلزامي)' : '(اختياري)'; };
    document.querySelectorAll('[name=tst]').forEach(function (e) { e.onchange = upd; }); upd();
    var ta = document.getElementById('tall'); if (ta) ta.onclick = function () { document.querySelectorAll('[data-tr]').forEach(function (s) { s.value = 'ممتاز'; }); };
    document.getElementById('tsave').onclick = function () {
      var btn = this, st = stv(), rate = {}, items = [];
      document.querySelectorAll('[data-ti]').forEach(function (c) { if (c.checked && st === 'منفذ') items.push(+c.dataset.ti); });
      document.querySelectorAll('[data-tr]').forEach(function (s) { if (s.value) rate[s.dataset.tr] = s.value; });
      btn.disabled = true; btn.textContent = 'جارٍ الحفظ…';
      api('tmkSave', { id: x.id, st: st, items: items, rate: rate, n: document.getElementById('tn').value, note: document.getElementById('tnote').value, link: document.getElementById('tlink').value.trim() }, 60000).then(function (j) {
        toast('✓ سُجّل: ' + j.st + (j.score ? ' · ' + j.score : '') + (j.bad ? ' · أُبلغت الإدارة بـ ' + j.bad + ' بنود تحتاج معالجة' : ''), 4000);
        var L = tmkLast; location.hash = '#/tamkeen'; if (L) setTimeout(function () { viewTamkeen(L.w, L.t); }, 0);
      }).catch(function (e) { if (e.auth) return logout(true); btn.disabled = false; btn.textContent = '💾 حفظ التنفيذ'; toast(e.net ? 'تعذر الاتصال' : e.message, 4000); });
    };
  }
  function viewTmkFollow(w) {
    var back = '<button class="back" data-go="#/tamkeen">→ تمكين</button>';
    h(back + '<h1>📊 متابعة تنفيذ تمكين</h1><div id="tfb"><div class="loading">جارٍ التحميل…</div></div>');
    var b = document.getElementById('tfb');
    api('tmkFollow', { w: w || '' }, 60000).then(function (j) {
      var idx = j.weeks.indexOf(j.w), S = j.sum, html = '';
      html += '<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;gap:6px"><button class="btn small ghost" id="fp"' + (idx <= 0 ? ' disabled' : '') + '>→ السابق</button><b>الأسبوع ' + j.w + '</b><button class="btn small ghost" id="fn"' + (idx >= j.weeks.length - 1 ? ' disabled' : '') + '>التالي ←</button></div>' +
        '<div class="muted" style="font-size:13px;margin-top:4px">رئيس البرنامج: ' + esc(j.head || '—') + (j.sheet ? ' · <a target="_blank" rel="noopener" href="' + safeUrl(j.sheet) + '">ورقة التنفيذ</a>' : '') + (j.ro ? ' · <span class="chip">👁️ مشاهدة فقط</span>' : ' · <a href="#/tmkswap">🔁 تأجيل لغياب مشرف</a>') + '</div></div>' +
        '<div class="kpis big"><div class="kpi"><b>' + S.done + ' / ' + S.due + '</b><span>منفذ مما حان موعده</span></div><div class="kpi"><b style="color:#a8322a">' + S.missed + '</b><span>لم يُسجَّل</span></div><div class="kpi"><b style="color:#a8322a">' + S.notdone + '</b><span>لم ينفذ</span></div></div>';
      html += '<h2 class="sec">المعلمون المشرفون</h2>' + j.rows.map(function (r, ri) {
        var bad = r.tasks.filter(function (x) { return x.s === 'missed' || x.s === 'notdone'; });
        var col = !r.due ? '#8DB56B' : (bad.length ? '#d9534f' : '#8DB56B');
        return '<details class="card" style="border-inline-start:4px solid ' + col + '"><summary><b>' + esc(r.t) + '</b> <small class="muted">' + esc(r.groups.join(' و')) + '</small> ' +
          '<span class="chip ' + (bad.length ? 'bad' : 'ok') + '">' + r.done + ' / ' + r.due + (r.pct != null ? ' (' + r.pct + '%)' : '') + '</span>' + (bad.length ? ' <span class="chip bad">' + bad.length + ' متأخرة</span>' : '') + '</summary>' +
          '<div class="tablewrap pro"><table class="sheet pro"><tbody>' + r.tasks.map(function (x) {
            return '<tr class="data"><td data-label="اليوم">' + esc(x.day) + ' ' + tmkD(x.date) + '</td><td data-label="المهمة">' + esc(x.title) +
              (x.n ? '<br><small>المشاركون: ' + esc(x.n) + '</small>' : '') + (x.score ? '<br><small>الاستمارة: ' + esc(x.score) + '</small>' : '') + (x.bad ? '<br><small style="color:#a8322a">يحتاج معالجة: ' + esc(x.bad).replace(/\n/g, '، ') + '</small>' : '') +
              (x.note ? '<br><small class="muted">' + esc(x.note) + '</small>' : '') + (x.link ? '<br><a target="_blank" rel="noopener" href="' + safeUrl(x.link) + '">📎 الشواهد</a>' : '') + '</td><td data-label="الحالة">' + tmkChip(x.s) + '</td></tr>';
          }).join('') + '</tbody></table></div>' +
          (bad.length && !j.ro ? '<div class="actions" style="margin-top:8px"><button class="btn small ghost" data-nudge="' + ri + '">🔔 تذكير بالبريد</button> <button class="btn small" data-direct="' + ri + '">⚖️ توجيه بالمساءلة</button></div>' : '') + '</details>';
      }).join('');
      var open = j.dirs.filter(function (d) { return d.st !== 'مغلق'; });
      html += '<h2 class="sec">⚖️ توجيهات المساءلة' + (open.length ? ' <span class="chip warn">' + open.length + ' بانتظار الوكيل</span>' : '') + '</h2>' +
        (j.dirs.length ? j.dirs.map(function (d) {
          return '<div class="card"><b>أ. ' + esc(d.t) + '</b> <small class="muted">الأسبوع ' + esc(d.w) + ' · ' + esc(d.at) + ' · من ' + esc(d.by) + '</small>' +
            '<div style="font-size:14px;margin-top:4px">' + esc(d.items).replace(/\n/g, '<br>') + '</div>' + (d.note ? '<div class="muted" style="font-size:13px">التوجيه: ' + esc(d.note) + '</div>' : '') +
            (d.st === 'مغلق' ? '<div style="margin-top:4px"><span class="chip ok">قرار الوكيل: ' + esc(d.dec) + '</span> <small class="muted">' + esc(d.decAt) + '</small></div>'
              : (j.mgr ? '<div class="actions" style="margin-top:6px"><button class="btn small" data-viol="' + esc(d.t) + '" data-vdesc="' + esc('عدم تنفيذ مهام برنامج تمكين (الأسبوع ' + d.w + '): ' + String(d.items).replace(/\n/g, '، ')) + '">📄 إصدار مساءلة</button>' +
                ['صدرت مساءلة', 'اكتُفي بالتنبيه', 'لا يلزم'].map(function (v) { return ' <button class="btn small ghost" data-dec="' + d.row + '" data-v="' + v + '">' + v + '</button>'; }).join('') + '</div>'
                : '<div style="margin-top:4px"><span class="chip warn">بانتظار قرار الوكيل</span></div>')) + '</div>';
        }).join('') : '<div class="infoline">لا توجد توجيهات بعد.</div>');
      b.innerHTML = html;
      var pv = document.getElementById('fp'), nx = document.getElementById('fn');
      if (pv) pv.onclick = function () { viewTmkFollow(j.weeks[idx - 1]); };
      if (nx) nx.onclick = function () { viewTmkFollow(j.weeks[idx + 1]); };
      var badOf = function (ri) { var r = j.rows[ri]; return r.tasks.filter(function (x) { return x.s === 'missed' || x.s === 'notdone'; }).map(function (x) { return x.title + ' (' + x.day + ' ' + tmkD(x.date) + ')' + (x.s === 'notdone' ? ' – لم ينفذ: ' + x.note : ' – لم يُسجَّل'); }); };
      b.querySelectorAll('[data-nudge]').forEach(function (x) { x.onclick = function () {
        var r = j.rows[+x.dataset.nudge]; if (!confirm('إرسال بريد تذكير إلى أ. ' + r.t + ' بالمهام غير المسجلة؟')) return;
        x.disabled = true; api('tmkNudge', { t: r.t, w: j.w, items: badOf(+x.dataset.nudge) }).then(function () { toast('✓ أُرسل التذكير إلى أ. ' + r.t); x.textContent = '✓ أُرسل'; }).catch(function (e) { x.disabled = false; toast(e.message || 'تعذر الإرسال', 4000); });
      }; });
      b.querySelectorAll('[data-direct]').forEach(function (x) { x.onclick = function () {
        var r = j.rows[+x.dataset.direct], note = prompt('توجيه بالمساءلة لـ أ. ' + r.t + ' (يصل للوكيل ليقرر).\nاكتب توجيهك أو ملاحظتك:', 'عدم تنفيذ مهام البرنامج في موعدها دون عذر');
        if (note === null) return;
        x.disabled = true; api('tmkDirect', { t: r.t, w: j.w, items: badOf(+x.dataset.direct), note: note }).then(function () { toast('✓ أُرسل التوجيه للوكيل'); viewTmkFollow(j.w); }).catch(function (e) { x.disabled = false; toast(e.message || 'تعذر الإرسال', 4000); });
      }; });
      b.querySelectorAll('[data-dec]').forEach(function (x) { x.onclick = function () {
        if (!confirm('قرار الوكيل: «' + x.dataset.v + '»؟')) return;
        x.disabled = true; api('tmkDirDecide', { row: +x.dataset.dec, dec: x.dataset.v }).then(function () { toast('✓ حُفظ القرار وأُبلغ رئيس البرنامج'); viewTmkFollow(j.w); }).catch(function (e) { x.disabled = false; toast(e.message || 'تعذر الحفظ', 4000); });
      }; });
      b.querySelectorAll('[data-viol]').forEach(function (x) { x.onclick = function () { set('preset_violation', { fill: { 'المعلم': x.dataset.viol, 'وصف': x.dataset.vdesc } }); location.hash = '#/form/violation'; }; });
    }).catch(function (e) { if (e.auth) return logout(true); b.innerHTML = '<div class="err">' + esc(e.net ? 'تعذر الاتصال' : e.message) + '</div>'; });
  }
  function viewTamkeen(w, t) {
    var back = '<button class="back" data-go="#/home">→ الرئيسية</button>';
    h(back + '<h1>⭐ برنامج تمكين</h1>' + TMK_GUIDE + '<div id="tmb"><div class="loading">جارٍ التحميل…</div></div>');
    var b = document.getElementById('tmb');
    api('tmkMine', { w: w || '', t: t || '' }, 60000).then(function (j) {
      var wk = j.week, html = '';
      tmkLast = { j: j, w: w, t: t };
      if (j.canFollow || j.canView) html += '<a class="btn" href="#/tmkfollow" style="margin-bottom:8px">📊 ' + (j.canFollow ? 'متابعة تنفيذ المعلمين' + (j.isHead ? ' (رئيس البرنامج)' : '') : 'لوحة تمكين (مشاهدة فقط)') + '</a>';
      if (j.mgr) {
        html += '<div class="card"><label>عرض روزنامة معلم: <select id="tmt"><option value="">— اختر معلماً —</option>' +
          j.teachers.map(function (n) { return '<option' + (n === j.t ? ' selected' : '') + '>' + esc(n) + '</option>'; }).join('') + '</select></label>' +
          (j.missing.length ? '<div class="warnbox" style="margin-top:6px">⚠️ ' + j.missing.length + ' مجموعة بلا معلم مشرف: ' + esc(j.missing.join('، ')) + '</div>' : '<div class="chip ok" style="margin-top:6px">✓ كل المجموعات لها معلم مشرف</div>') +
          (j.sheet ? ' <a class="btn small ghost" target="_blank" rel="noopener" href="' + safeUrl(j.sheet) + '">✏️ توزيع المعلمين على المجموعات</a>' : '') + '</div>';
      }
      if (!j.groups.length) html += '<div class="infoline">' + (j.mgr && !t ? 'اختر معلماً لعرض روزنامته، وتحتها جدول الأسبوع لكل المجموعات.' : 'لم تُسند لك مجموعة في برنامج تمكين بعد. راجع الوكيل.') + '</div>';
      else html += '<div class="card"><b>' + (j.mgr && t ? 'أ. ' + esc(j.t) + ' – ' : '') + 'مجموعتي: ' + j.groups.map(function (g) { return '«' + esc(g.g) + '»'; }).join(' و') + '</b>' +
        j.groups.map(function (g) { return '<div class="muted" style="font-size:13px">قائد المجموعة: ' + esc(g.lead || '—') + ' · المساعد: ' + esc(g.asst || '—') + (g.n ? ' · عدد الطلاب: ' + esc(g.n) : '') + '</div>'; }).join('') + '</div>';
      // شريط الأسابيع
      var idx = j.weeks.indexOf(j.w), pct = j.cur ? Math.round(100 * (j.total - j.left) / j.total) : 100;
      html += '<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;gap:6px">' +
        '<button class="btn small ghost" id="tmp"' + (idx <= 0 ? ' disabled' : '') + '>→ السابق</button><b>الأسبوع ' + wk.w + ' <small class="muted">(' + tmkD(wk.from) + ' – ' + tmkD(wk.to) + ')</small></b>' +
        '<button class="btn small ghost" id="tmn"' + (idx >= j.weeks.length - 1 ? ' disabled' : '') + '>التالي ←</button></div>' +
        '<div style="background:#eef3ea;border-radius:6px;height:8px;margin:8px 0 4px"><div style="background:#8DB56B;height:8px;border-radius:6px;width:' + pct + '%"></div></div>' +
        '<div class="muted" style="font-size:13px">' + (j.cur ? 'الأسبوع الحالي ' + j.cur + ' · متبقٍّ ' + j.left + ' أسابيع من ' + j.total + ' في الفصل الأول' : 'انتهت روزنامة الفصل الأول') + '</div></div>';
      if (j.groups.length) {
        html += '<div class="card"><b>🏆 الفعالية الأسبوعية:</b> ' + wk.evt.map(function (e) { return esc(e.e) + (j.groups.length > 1 ? ' (' + esc(e.g) + ')' : ''); }).join('، ') +
          '<br><b>🧭 مجال برنامج الاثنين:</b> ' + esc(wk.dom || '—') + (wk.topic ? ' – ' + esc(wk.topic) : '') + '</div>';
        html += wk.evt.map(function (e) { return tmkEvtCard(j, e.e, j.groups.length > 1 ? e.g : '', true); }).join('');
        if (j.tasks) html += tmkTaskList(j); else html += '<h2 class="sec">مهامي هذا الأسبوع</h2><div class="tablewrap pro"><table class="sheet pro"><thead><tr><th>اليوم</th><th>مهامي</th></tr></thead><tbody>' +
          wk.days.map(function (x) {
            var it = tmkMyTasks(x, wk), mine = x.mineBr || x.mineKl, now = x.date === todayISO();
            return '<tr class="data"' + (mine ? ' style="background:#f1f7ec"' : '') + '><td data-label="اليوم"><b>' + esc(x.day) + '</b> ' + tmkD(x.date) + (now ? ' <span class="chip ok">اليوم</span>' : '') + '</td><td data-label="مهامي">' + (it.length ? it.map(esc).join('<br>') : '<span class="muted">—</span>') + '</td></tr>';
          }).join('') + '</tbody></table></div>';
        html += '<h2 class="sec">روزنامتي للفصل الأول</h2><div class="tablewrap pro"><table class="sheet pro"><thead><tr><th>الأسبوع</th><th>🎙️ الإذاعة</th><th>🕌 كلمة بعد الصلاة</th><th>🏆 الفعالية</th><th>🧭 مجال الاثنين</th></tr></thead><tbody>' +
          j.cal.map(function (c) {
            var d = function (a) { return a.length ? a.map(function (s) { var p = s.split(' '); return esc(p[0]) + ' ' + tmkD(p[1]); }).join('<br>') : '<span class="muted">—</span>'; };
            return '<tr class="data"' + (c.w === j.cur ? ' style="background:#eaf6fc"' : '') + '><td data-label="الأسبوع"><b>' + c.w + '</b> <small class="muted">' + tmkD(c.from) + '</small></td><td data-label="🎙️ الإذاعة">' + d(c.br) + '</td><td data-label="🕌 كلمة بعد الصلاة">' + d(c.kl) + '</td><td data-label="🏆 الفعالية">' + esc(c.evt.join('، ')) + '</td><td data-label="🧭 مجال الاثنين">' + esc(c.dom) + '</td></tr>';
          }).join('') + '</tbody></table></div>';
      }
      if (j.mgr) {
        html += '<h2 class="sec">جدول الأسبوع ' + wk.w + ' لكل المجموعات</h2><div class="tablewrap pro"><table class="sheet pro"><thead><tr><th>اليوم</th><th>🎙️ الإذاعة</th><th>🕌 كلمة بعد الصلاة</th></tr></thead><tbody>' +
          wk.days.map(function (x) { return '<tr class="data"><td data-label="اليوم"><b>' + esc(x.day) + '</b> ' + tmkD(x.date) + '</td><td data-label="🎙️ الإذاعة">' + esc(x.br) + (x.brT ? '<br><small class="muted">أ. ' + esc(x.brT) + '</small>' : '') + '</td><td data-label="🕌 كلمة بعد الصلاة">' + esc(x.kl) + (x.klT ? '<br><small class="muted">أ. ' + esc(x.klT) + '</small>' : '') + '</td></tr>'; }).join('') +
          '</tbody></table></div><h2 class="sec">الفعاليات الأسبوعية للمجموعات</h2><div class="tablewrap pro"><table class="sheet pro"><thead><tr><th>المجموعة</th><th>المعلم المشرف</th><th>الفعالية</th></tr></thead><tbody>' +
          wk.allEvt.map(function (e) { return '<tr class="data"><td data-label="المجموعة">' + esc(e.g) + '</td><td data-label="المعلم المشرف">' + (e.t ? esc(e.t) : '<span class="chip warn">غير محدد</span>') + '</td><td data-label="الفعالية">' + esc(e.e) + '</td></tr>'; }).join('') + '</tbody></table></div>';
      }
      if (j.guides) html += '<h2 class="sec">📗 دليل الفعاليات الأسبوعية (17 فعالية)</h2>' + Object.keys(j.guides).map(function (e) { return tmkEvtCard(j, e, '', false); }).join('');
      b.innerHTML = html;
      b.querySelectorAll('[data-tmktask]').forEach(function (x) { x.onclick = function () { tmkCurTask = (j.tasks || []).filter(function (y) { return y.id === x.dataset.tmktask; })[0]; location.hash = '#/tmktask'; }; });
      var go = function (nw, nt) { viewTamkeen(nw, nt === undefined ? (j.mgr ? t : '') : nt); };
      var p = document.getElementById('tmp'), n = document.getElementById('tmn'), s = document.getElementById('tmt');
      if (p) p.onclick = function () { go(j.weeks[idx - 1]); };
      if (n) n.onclick = function () { go(j.weeks[idx + 1]); };
      if (s) s.onchange = function () { go(j.w, s.value); };
    }).catch(function (e) { if (e.auth) return logout(true); b.innerHTML = '<div class="err">' + esc(e.net ? 'تعذر الاتصال' : e.message) + '</div>'; });
  }

  // طلب استئذان (المعلم): خروج بدون عودة أو خروج مع عودة، ثم تسجيل الخروج والدخول الفعلي
  function lvPunchBtns(x) {
    if (x.st !== 'معتمد' || x.date !== todayISO()) return '';
    if (!x.outAt) return '<button class="btn" data-pn="out" data-no="' + esc(x.no) + '">🚪 تسجيل خروجي الآن</button>';
    if (x.kind === 'مع عودة' && !x.inAt) return '<span class="chip warn">خرجت ' + esc(x.outAt) + '</span> <button class="btn" data-pn="in" data-no="' + esc(x.no) + '">↩️ تسجيل دخولي الآن</button>';
    return '';
  }
  function lvBindPunch(root, after) {
    Array.prototype.forEach.call(root.querySelectorAll('[data-pn]'), function (b) {
      b.onclick = function () {
        var out = b.dataset.pn === 'out';
        if (!confirm(out ? 'تسجيل خروجك من المدرسة الآن؟' : 'تسجيل عودتك إلى المدرسة الآن؟')) return;
        b.disabled = true;
        api('lvPunch', { no: b.dataset.no, dir: b.dataset.pn }).then(function (r) {
          toast(out ? '✓ سُجّل خروجك الساعة ' + r.at : '✓ سُجّل دخولك الساعة ' + r.at + (r.late ? ' (بعد الموعد بـ ' + r.late + ' دقيقة)' : ''), 6000); after();
        }).catch(function (e) { b.disabled = false; if (e.auth) return logout(true); toast(e.message, 6000); });
      };
    });
  }
  function lvTimes(x) {
    return x.kind === 'بدون عودة' ? 'خروج بدون عودة ' + x.from : 'من ' + x.from + ' إلى ' + x.to;
  }
  function lvActual(x) {
    if (!x.outAt) return '';
    return '<div style="font-size:13px">🚪 خرج فعلياً ' + esc(x.outAt) + (x.kind === 'مع عودة' ? (x.inAt ? ' · ↩️ عاد ' + esc(x.inAt) + (x.late ? ' <span class="chip bad">تأخر عن العودة ' + x.late + ' د</span>' : ' <span class="chip ok">في الموعد</span>') : ' · <span class="chip warn">لم يعد بعد</span>') : '') + '</div>';
  }
  function lvPdfBtn(x, small) { return '<button class="btn ' + (small ? 'small ' : '') + 'ghost" data-pdf="' + esc(x.no) + '">🖨️ PDF للطباعة</button>'; }
  document.addEventListener('click', function (e) {
    var b = e.target && e.target.closest ? e.target.closest('[data-pdf]') : null; if (!b) return;
    e.preventDefault(); if (b.disabled) return;
    var w = window.open('', '_blank'), lbl = b.textContent; b.disabled = true; b.textContent = '⏳ جارٍ إنشاء PDF…';
    api('lvPdf', { no: b.getAttribute('data-pdf') }, 120000).then(function (r) {
      b.disabled = false; b.textContent = lbl;
      var bin = atob(r.b64), u8 = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      var url = URL.createObjectURL(new Blob([u8], { type: 'application/pdf' }));
      if (w) w.location.href = url;
      else { var a = document.createElement('a'); a.href = url; a.download = r.name; document.body.appendChild(a); a.click(); a.remove(); }
      if (r.url) toast('✓ حُفظت نسخة في مجلد «نماذج استئذان المعلمين»', 5000);
    }).catch(function (err) { if (w) w.close(); b.disabled = false; b.textContent = lbl; if (err.auth) return logout(true); toast(err.message, 6000); });
  });
  function loadMyLeave() {
    var box = document.getElementById('myleave'); if (!box || !state.token || !/teacher/.test(((state.user || {}).roles || []).join(','))) return;
    apiB('lvMine').then(function (j) {
      var td = j.list.filter(function (x) { return lvPunchBtns(x); });
      if (!td.length) { box.innerHTML = ''; return; }
      box.innerHTML = td.map(function (x) {
        return '<div class="card" style="border-inline-start:4px solid #1A9BD7"><b>🚪 استئذانك اليوم معتمد</b> — ' + esc(lvTimes(x)) + '<div class="vbtns" style="margin-top:6px;gap:6px;flex-wrap:wrap">' + lvPunchBtns(x) + '</div></div>';
      }).join('');
      lvBindPunch(box, loadMyLeave);
    }).catch(function () {});
  }
  // ---------- مهامي اليوم (مرآة المعلم) ----------
  // التاريخ بالهجري والميلادي معاً
  function dualDate(iso, wd) {
    var d = iso ? new Date(iso + 'T12:00:00') : rNow(), g = '', hj = '';
    try {
      g = d.toLocaleDateString('ar-SA-u-ca-gregory-nu-latn', wd === false ? { day: 'numeric', month: 'long', year: 'numeric' } : { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) + 'م';
      hj = d.toLocaleDateString('ar-SA-u-ca-islamic-umalqura-nu-latn', { day: 'numeric', month: 'long', year: 'numeric' });
    } catch (e) { g = iso || ''; }
    return { g: g, h: hj, both: g + (hj ? ' – ' + hj : '') };
  }
  var MY_TMK = { br: ['🎙️', 'قبل الحصة الأولى – أثناء الاصطفاف'], kl: ['🕌', 'بعد صلاة الظهر – في المصلى'], mon: ['💬', 'الفسحة الأولى'], wed: ['🎯', 'الحصة التي تلي الفسحة الأولى'], evt: ['🏆', 'طوال الأسبوع'] };
  function myIso(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function mySchoolDay(iso, step) {
    var d = new Date(iso + 'T12:00:00');
    if (step) d.setDate(d.getDate() + step);
    while (d.getDay() === 5 || d.getDay() === 6) d.setDate(d.getDate() + (step < 0 ? -1 : 1));
    return myIso(d);
  }
  var myTasksDate = null;
  function viewMyTasks() {
    var today = todayISO(), first = mySchoolDay(today, 0);
    if (!myTasksDate || myTasksDate < first) myTasksDate = first;
    var date = myTasksDate, isToday = date === today;
    var DN = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
    var dn = DN[new Date(date + 'T12:00:00').getDay()];
    var back = '<button class="back" data-go="#/home">→ الرئيسية</button>';
    h(back + '<h1>📋 مهامي اليوم</h1><div class="card"><div style="display:flex;justify-content:space-between;align-items:center;gap:6px">' +
      '<button class="btn small ghost" id="myp"' + (date <= first ? ' disabled' : '') + '>→ السابق</button>' +
      '<div style="text-align:center"><b>' + (isToday ? 'اليوم ' : date === mySchoolDay(today, 1) && first === today ? 'غداً ' : '') + esc(dualDate(date).g) + '</b><br><small class="muted">' + esc(dualDate(date).h) + '</small></div>' +
      '<button class="btn small ghost" id="myn">التالي ←</button></div></div><div id="myb"><div class="loading">جارٍ تجهيز مهامك…</div></div>');
    document.getElementById('myp').onclick = function () { myTasksDate = mySchoolDay(date, -1); viewMyTasks(); };
    document.getElementById('myn').onclick = function () { myTasksDate = mySchoolDay(date, 1); viewMyTasks(); };
    var b = document.getElementById('myb');
    var pLv = api('lvMine', { date: date, from: '05:00', to: '23:00', kind: 'ret' }).catch(function (e) { return { err: e.message }; });
    var pSub = isToday ? api('subMine').catch(function () { return { list: [] }; }) : Promise.resolve({ list: [] });
    var pTmk = TMK_OFF ? Promise.resolve(null) : api('tmkMine', { w: '', t: '' }, 60000).then(function (j) {
      var wk = j.week || {};
      if (j.weeks && wk.to && date > wk.to) {
        var i = j.weeks.indexOf(j.w);
        if (i >= 0 && i < j.weeks.length - 1) return api('tmkMine', { w: j.weeks[i + 1], t: '' }, 60000);
      }
      return j;
    }).catch(function () { return null; });
    var pAsg = api('asgMine', { date: date }).catch(function () { return null; });
    var pRec = isToday && /teacher/.test(((state.user || {}).roles || []).join(',')) ? api('recMine', {}, 60000).catch(function () { return null; }) : Promise.resolve(null);
    Promise.all([pLv, pSub, pTmk, pAsg, pRec]).then(function (R) {
      if (myTasksDate !== date) return;
      var L = R[0] || {}, S = R[1] || {}, T = R[2], items = [], bell = {};
      (L.bell || []).forEach(function (x) { bell[x.p] = x; });
      var mins = function (s) { var m = String(s || '').match(/(\d{1,2}):(\d{2})/); return m ? (+m[1]) * 60 + (+m[2]) : 9999; };
      var brk = bell['الفسحة'] || {}, p1 = bell['1'] || {};
      if (L.previewErr) {
        b.innerHTML = '<div class="infoline">' + esc(L.previewErr) + '</div>'; return;
      }
      if (L.err) b.dataset.err = L.err;
      var pv = L.preview || { periods: [], duty: [] };
      // المناوبة والإشراف والطابور
      pv.duty.forEach(function (x) {
        var icn = { 'الطابور الصباحي': '🧍', 'المناوبة الصباحية': '🌅', 'إشراف الفسحة': '☕', 'المناوبة المسائية': '🌇', 'حضور الدوام': '🕕' }[x.type] || '🛡️';
        items.push({ t: mins(x.time), time: x.time, icon: icn, kind: 'مناوبة وإشراف', cls: 'warn', title: x.type,
          sub: [x.place && x.place !== 'جميع المراحل' ? x.place : '', x.task || ''].filter(Boolean).join(' – ') });
      });
      // حصص الانتظار (اليوم)
      var subs = S.list || [];
      subs.forEach(function (r) {
        var bt = bellMapFor(L, r.c)[String(r.p)] || bell[String(r.p)] || {};
        items.push({ t: mins(bt.a), time: bt.a ? bt.a + '–' + bt.b : 'الحصة ' + r.p, icon: '🔄', kind: 'حصة انتظار', cls: 'bad', title: 'انتظار الحصة ' + r.p + ' – فصل ' + r.c,
          sub: esc(r.s) + ' بدلاً من أ. ' + esc(r.t), raw: true,
          act: '<button class="btn small" data-subabs="' + esc(JSON.stringify({ c: r.c, p: r.p, t: r.t })) + '">📝 رصد غياب ' + esc(r.c) + '</button>' });
      });
      // الحصص
      var RC = R[4], miss = {}; if (RC && RC.today) RC.today.items.forEach(function (y) { miss[y.p + '|' + y.c] = 1; });
      pv.periods.forEach(function (x) {
        var mc = String(x.c).split(/\s*\/\s*/).filter(function (c) { return miss[x.p + '|' + c.trim()]; });
        items.push({ t: mins(x.time), time: x.time, icon: '📘', kind: 'حصة', cls: mc.length ? 'bad' : '', title: 'الحصة ' + x.p + ' – ' + x.c, sub: x.s + (mc.length ? ' – ✗ لم ترصد الغياب' : ''),
          act: mc.map(function (c) { return '<button class="btn small" data-recabs="' + esc(JSON.stringify({ c: c.trim(), p: x.p, t: '' })) + '">📝 رصد غياب ' + esc(c.trim()) + '</button>'; }).join(' ') });
      });
      // تمكين
      var tmk = T && T.tasks ? T.tasks.filter(function (x) { return x.date === date && x.k !== 'evt'; }) : [];
      tmk.forEach(function (x) {
        var M = MY_TMK[x.k] || ['⭐', ''];
        var t = x.k === 'br' ? mins(p1.a) - 1 : x.k === 'mon' ? mins(brk.a) : x.k === 'wed' ? mins(brk.b) + 1 : x.k === 'kl' ? 12 * 60 + 30 : 9998;
        items.push({ t: t, time: M[1], icon: M[0], kind: 'تمكين', cls: 'ok', title: x.title, sub: x.topic || '',
          act: (x.s !== 'soon' ? '<button class="btn small' + (x.rec ? ' ghost' : '') + '" data-mytmk="' + esc(x.id) + '">' + (x.rec ? '✏️ تعديل التسجيل' : '📝 تسجيل التنفيذ') + '</button> ' : '') + tmkChip(x.s) });
      });
      var A = R[3], ASGI = { 'اجتماع': '👥', 'لجنة': '🗂️', 'تسليم': '📤', 'مناسبة أو نشاط': '🎉', 'أخرى': '📌', 'الخطة الأسبوعية': '🗓️' };
      var asgAct = function (x) {
        return (x.done ? '<span class="chip ok">✓ تم' + (x.done.link ? '' : '') + '</span> <button class="btn small ghost" data-asg="' + esc(x.id) + '">✏️ تعديل</button>'
          : '<button class="btn small" data-asg="' + esc(x.id) + '">' + (x.wp || x.type === 'تسليم' ? '📤 تسجيل التسليم' : '✓ تم') + '</button>');
      };
      var asgAll = A ? (A.list || []).concat(A.late || []) : [];
      if (A) (A.list || []).forEach(function (x) {
        items.push({ t: x.time ? mins(x.time) : 9997, time: x.time || (x.wp || x.type === 'تسليم' ? 'قبل نهاية اليوم' : '—'), icon: ASGI[x.type] || '📌', kind: x.wp ? 'الخطة الأسبوعية' : 'تكليف', cls: x.done ? 'ok' : 'warn',
          title: x.title, sub: x.wp && x.drive ? (x.drive.miss.length ? 'حسب ملفات Drive (Week ' + x.drive.week + ') لم تكتمل: ' + x.drive.miss.join('، ') : 'حسب ملفات Drive (Week ' + x.drive.week + '): خطتك مكتملة ✓') : [x.type !== x.title && !x.wp ? x.type : '', x.place, x.det].filter(Boolean).join(' – '), act: asgAct(x), aid: x.id });
      });
      items.sort(function (a, c) { return a.t - c.t; });
      var evt = T && T.tasks ? T.tasks.filter(function (x) { return x.k === 'evt'; }) : [];
      var leave = (L.list || []).filter(function (x) { return x.date === date && (x.st === 'معتمد' || x.st === 'بانتظار الاعتماد'); });
      var cnt = function (k) { return items.filter(function (x) { return x.kind === k; }).length; };
      var html = '<div class="card" style="display:flex;gap:6px;flex-wrap:wrap">' +
        '<span class="chip">📘 ' + cnt('حصة') + ' حصص</span>' +
        '<span class="chip warn">🛡️ ' + cnt('مناوبة وإشراف') + ' مناوبة وإشراف</span>' +
        '<span class="chip bad">🔄 ' + cnt('حصة انتظار') + ' انتظار</span>' +
        (TMK_OFF ? '' : '<span class="chip ok">⭐ ' + cnt('تمكين') + ' تمكين</span>') +
        '<span class="chip">📌 ' + (cnt('تكليف') + cnt('الخطة الأسبوعية')) + ' تكليفات</span></div>';
      if (A && A.late && A.late.length) html += '<div class="warnbox"><b>⚠️ مهام انتهى موعدها ولم تُسجَّل:</b>' + A.late.map(function (x) { return '<div style="margin-top:4px">' + (ASGI[x.type] || '📌') + ' ' + esc(x.title) + ' <small>(' + tmkD(x.date) + ')</small> ' + asgAct(x) + '</div>'; }).join('') + '</div>';
      if (R[4]) html += recWarn(R[4]);
      if (leave.length) html += leave.map(function (x) { return '<div class="warnbox">🚪 لديك استئذان ' + esc(x.st) + ': ' + esc(x.kind === 'بدون عودة' ? 'خروج بدون عودة ' + x.from : 'من ' + x.from + ' إلى ' + x.to) + '</div>'; }).join('');
      if (!isToday) html += '<div class="muted" style="font-size:13px;margin-bottom:6px">حصص الانتظار تُوزَّع صباح اليوم نفسه، فتظهر هنا في يومها.</div>';
      var DT = isToday ? dayTimeline(L, S) : null;
      if (DT) html = nowCardHtml(DT) + html;
      if (!items.length) html += '<div class="infoline">لا توجد مهام مسجلة لك في هذا اليوم.</div>';
      else html += '<div class="tablewrap pro"><table class="sheet pro"><thead><tr><th>الوقت</th><th>المهمة</th><th>النوع</th><th></th></tr></thead><tbody>' +
        items.map(function (x) {
          var ts = DT && x.t < 9000 ? (function () { var e = hm2m(String(x.time).split('–')[1]) || x.t + 30; return e <= DT.now ? ' past' : x.t <= DT.now ? ' nowrow' : ''; })() : '';
          return '<tr class="data' + ts + '"><td data-label="الوقت"><b>' + esc(x.time) + '</b>' + (ts === ' nowrow' ? ' <span class="chip ok">الآن</span>' : '') + '</td><td data-label="المهمة">' + x.icon + ' <b>' + esc(x.title) + '</b>' +
            (x.sub ? '<br><small class="muted">' + (x.raw ? x.sub : esc(x.sub)) + '</small>' : '') + '</td><td data-label="النوع"><span class="chip ' + x.cls + '">' + esc(x.kind) + '</span></td><td>' + (x.act || '') + '</td></tr>';
        }).join('') + '</tbody></table></div>';
      if (evt.length) html += '<div class="card" style="border-inline-start:4px solid #8DB56B"><b>🏆 فعالية الأسبوع مع مجموعتك:</b> ' +
        evt.map(function (x) { return esc(x.title) + ' ' + tmkChip(x.s) + (x.s !== 'soon' ? ' <button class="btn small ghost" data-mytmk="' + esc(x.id) + '">📝 تسجيل</button>' : ''); }).join('<br>') +
        '<div class="muted" style="font-size:13px">تُسجَّل مرة واحدة آخر الأسبوع.</div></div>';
      if (L.err) html += '<div class="err">تعذّر جلب الحصص والمناوبة: ' + esc(L.err) + '</div>';
      html += '<div class="muted" style="font-size:13px;margin-top:6px">الحصص من جدول المعلمين، والمناوبة والإشراف من جدول المناوبة، والانتظار من توزيع الوكالة، وتمكين من روزنامة البرنامج.</div>';
      b.innerHTML = html;
      b.querySelectorAll('[data-subabs]').forEach(function (x) { x.onclick = function () { set('preset_absence', JSON.parse(x.dataset.subabs)); location.hash = '#/form/absence'; }; });
      bindRecWarn(b);
      b.querySelectorAll('[data-asg]').forEach(function (btn) {
        btn.onclick = function () {
          var x = asgAll.filter(function (y) { return y.id === btn.dataset.asg; })[0]; if (!x) return;
          var need = x.wp || x.type === 'تسليم', d = x.done || {};
          if (!need && !x.done) { btn.disabled = true; api('asgDone', { id: x.id }).then(function () { toast('✓ سُجّلت المهمة منفذة'); viewMyTasks(); }).catch(function (e) { btn.disabled = false; toast(e.message, 5000); }); return; }
          var box = document.getElementById('asgbox'); if (box) box.remove();
          box = document.createElement('div'); box.id = 'asgbox'; box.className = 'card'; box.style.borderInlineStart = '4px solid #1A9BD7';
          box.innerHTML = '<b>' + esc(x.title) + '</b>' + (need ? '<label>رابط ' + (x.wp ? 'الخطة' : 'الملف') + ' (Drive أو كلاسيرا)<input id="asgl" type="url" dir="ltr" placeholder="https://" value="' + esc(d.link || '') + '"></label>' : '') +
            '<label>ملاحظة (اختياري)<input id="asgn" value="' + esc(d.note || '') + '"></label><div class="vbtns" style="gap:6px;margin-top:6px"><button class="btn" id="asgs">✓ حفظ</button>' +
            (x.done ? '<button class="btn ghost" id="asgu">↩️ إلغاء التسجيل</button>' : '') + '<button class="btn ghost" id="asgc">إغلاق</button></div>';
          (btn.closest('.tablewrap') || btn.parentNode).after(box); box.scrollIntoView({ block: 'center' });
          var save = function (undo) {
            var l = (document.getElementById('asgl') || {}).value || '';
            api('asgDone', { id: x.id, link: l.trim(), note: document.getElementById('asgn').value, undo: undo ? 1 : '' })
              .then(function () { toast(undo ? 'أُلغي التسجيل' : '✓ تم التسجيل'); viewMyTasks(); }).catch(function (e) { toast(e.message, 5000); });
          };
          document.getElementById('asgs').onclick = function () { save(false); };
          var u = document.getElementById('asgu'); if (u) u.onclick = function () { if (confirm('إلغاء تسجيل التنفيذ؟')) save(true); };
          document.getElementById('asgc').onclick = function () { box.remove(); };
        };
      });
      b.querySelectorAll('[data-mytmk]').forEach(function (x) {
        x.onclick = function () { tmkLast = { j: T, w: T.w, t: '' }; tmkCurTask = T.tasks.filter(function (y) { return y.id === x.dataset.mytmk; })[0]; location.hash = '#/tmktask'; };
      });
    });
  }

  // ---------- مهام المعلمين (الإدارة): تكليفات + الخطة الأسبوعية ----------
  var asgWeek = null, asgJustMade = null;
  function viewAsg() {
    var back = '<button class="back" data-go="#/home">→ الرئيسية</button>', $ = function (id) { return document.getElementById(id); };
    if (!asgWeek) asgWeek = todayISO();
    h(back + '<h1>📌 مهام المعلمين</h1><div class="card muted" style="font-size:13px">كلّف المعلمين باجتماع أو لجنة أو تسليم أو نشاط، فتظهر عند كل معلم في «مهامي» يوم موعدها، ويضغط «تم» بعد التنفيذ. والخطة الأسبوعية مهمة ثابتة لكل المعلمين، وموعدها يُعدَّل من ورقة «الإعدادات».</div><div id="asb"><div class="loading">جارٍ التحميل…</div></div>');
    var b = $('asb');
    api('asgList', { date: asgWeek }, 60000).then(function (j) {
      var wp = j.wp, tot = wp.done.length + wp.miss.length;
      var names = function (a) { return a.map(function (t) { return esc(typeof t === 'string' ? t : t.t); }).join('، '); };
      var PH = j.phones || {};
      var waLinks = function (arr, msg) {
        return '<div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:4px">' + arr.map(function (t) {
          var ph = PH[t];
          return ph ? '<a class="chip ok" target="_blank" rel="noopener" href="https://wa.me/' + ph + '?text=' + encodeURIComponent('الأستاذ ' + t + '، ' + msg) + '">💬 ' + esc(t) + '</a>'
            : '<span class="chip" title="لا يوجد رقم جوال في ورقة المعلمون">' + esc(t) + ' (بلا رقم)</span>';
        }).join('') + '</div>';
      };
      var taskMsg = function (x) { return 'السلام عليكم، نذكّركم بـ ' + x.type + ': ' + x.title + ' – ' + tmkD(x.date) + (x.time ? ' الساعة ' + x.time : '') + (x.place ? ' في ' + x.place : '') + '. بعد التنفيذ اضغط «تم» في «مهامي اليوم» بالتطبيق: https://noussayermajri-cpu.github.io/amjad/#/mytasks'; };
      var doneList = function (a) { return a.map(function (d) { return '<li>' + esc(d.t) + ' <small class="muted">' + esc(d.at) + '</small>' + (d.link ? ' – <a target="_blank" rel="noopener" href="' + safeUrl(d.link) + '">فتح</a>' : '') + (d.note ? ' – ' + esc(d.note) : '') + '</li>'; }).join(''); };
      var html = '<h2 class="sec">🗓️ الخطة الأسبوعية</h2><div class="card"><div style="display:flex;justify-content:space-between;align-items:center;gap:6px">' +
        '<button class="btn small ghost" id="wpp">→ السابق</button><div style="text-align:center"><b>موعد التسليم ' + esc(dualDate(wp.date).g) + ' – ' + esc(wp.time) + '</b><br><small class="muted">' + esc(dualDate(wp.date).h) + '</small></div><button class="btn small ghost" id="wpn">التالي ←</button></div>' +
        '<div style="margin:8px 0"><span class="chip ok">✓ سلّم ' + wp.done.length + ' من ' + tot + '</span> ' + (wp.miss.length ? '<span class="chip ' + (wp.past ? 'bad' : 'warn') + '">لم يسلّم ' + wp.miss.length + '</span>' : '') + '</div>' +
        (wp.miss.length ? '<div><b>لم يسلّم:</b> (اضغط الاسم لإرسال تذكير واتساب)</div>' + waLinks(wp.miss, 'السلام عليكم، نذكّركم بتسليم الخطة الأسبوعية (الموعد ' + tmkD(wp.date) + ' ' + wp.time + ') ورفع رابطها في «مهامي اليوم» بالتطبيق: https://noussayermajri-cpu.github.io/amjad/#/mytasks') + '<button class="btn small" data-nudge="' + esc(wp.id) + '" style="margin-top:6px">📧 تذكير بالبريد لمن لم يسلّم</button>' : '') +
        (wp.done.length ? '<details style="margin-top:6px"><summary>من سلّم (' + wp.done.length + ')</summary><ul>' + doneList(wp.done) + '</ul></details>' : '') + '</div>';
      html += '<div id="wpd" class="card"><div class="loading" style="padding:10px">📂 جارٍ فحص ملفات Weekly Plan في Drive…</div></div>';
      html += '<h2 class="sec">➕ تكليف جديد</h2><div class="card">' +
        '<label>النوع <select id="aty">' + j.types.map(function (t) { return '<option>' + esc(t) + '</option>'; }).join('') + '</select></label>' +
        '<label>المهمة <input id="ati" placeholder="مثال: اجتماع معلمي المرحلة المتوسطة"></label>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap"><label>التاريخ <input type="date" id="ada" value="' + todayISO() + '"></label><label>الوقت <input type="time" id="atm"></label><label>المكان <input id="apl" placeholder="غرفة الاجتماعات"></label></div>' +
        '<label>تفاصيل (اختياري) <input id="ade"></label>' +
        '<div style="margin:6px 0"><label style="display:inline"><input type="radio" name="awho" value="all" checked> جميع المعلمين</label> <label style="display:inline;margin-inline-start:12px"><input type="radio" name="awho" value="pick"> معلمون محددون</label></div>' +
        '<div id="apick" style="display:none;max-height:240px;overflow:auto;border:1px solid #e3e8df;border-radius:6px;padding:6px">' +
        j.teachers.map(function (t) { return '<label style="display:block"><input type="checkbox" value="' + esc(t) + '"> ' + esc(t) + '</label>'; }).join('') + '</div>' +
        '<label style="display:block;margin-top:6px"><input type="checkbox" id="aml" checked> إرسال بريد للمكلَّفين</label><div class="muted" style="font-size:13px">بعد الحفظ تظهر أسماؤهم لإرسال التكليف واتساب بضغطة.</div>' +
        '<button class="btn" id="asv" style="margin-top:6px">حفظ التكليف</button></div>';
      html += '<h2 class="sec">📋 التكليفات (آخر 3 أسابيع والقادمة)</h2>' + (j.list.length ? j.list.map(function (x) {
        var n = x.done.length + x.miss.length;
        return '<div class="card"><b>' + esc(x.type) + ': ' + esc(x.title) + '</b> <small class="muted">' + esc(x.id) + '</small>' +
          '<div class="muted" style="font-size:13px">' + tmkD(x.date) + (x.time ? ' – ' + esc(x.time) : '') + (x.place ? ' – ' + esc(x.place) : '') + ' · ' + esc(x.who) + '</div>' +
          (x.det ? '<div style="font-size:13px">' + esc(x.det) + '</div>' : '') +
          '<div style="margin:6px 0"><span class="chip ok">✓ ' + x.done.length + ' من ' + n + '</span>' + (x.miss.length ? ' <span class="chip ' + (x.past ? 'bad' : 'warn') + '">لم ينفّذ ' + x.miss.length + '</span>' : '') + '</div>' +
          (x.miss.length ? '<details><summary>لم ينفّذ (' + x.miss.length + ') – تذكير واتساب</summary>' + waLinks(x.miss, taskMsg(x)) + '</details>' : '') +
          (x.done.length ? '<details><summary>نفّذ</summary><ul>' + doneList(x.done) + '</ul></details>' : '') +
          '<div class="vbtns" style="gap:6px;margin-top:6px">' + (x.miss.length ? '<button class="btn small" data-nudge="' + esc(x.id) + '">📧 تذكير بالبريد لمن لم ينفّذ</button>' : '') +
          '<button class="btn small ghost" data-acancel="' + esc(x.id) + '">إلغاء التكليف</button></div></div>';
      }).join('') : '<div class="infoline">لا توجد تكليفات بعد.</div>');
      if (asgJustMade) { var JM = asgJustMade; asgJustMade = null;
        html = '<div class="card" style="border-inline-start:4px solid #8DB56B"><b>✓ حُفظ التكليف ' + esc(JM.id) + '</b>' + (JM.mailed ? ' <small>وأُرسل ' + JM.mailed + ' بريد</small>' : '') +
          '<div class="muted" style="font-size:13px">لإرساله واتساب اضغط اسم كل معلم:</div>' + waLinks(JM.who, taskMsg(JM)) + '</div>' + html; }
      b.innerHTML = html;
      var loadDrive = function (refresh) {
        var box = $('wpd'); if (!box) return;
        if (refresh) box.innerHTML = '<div class="loading" style="padding:10px">📂 جارٍ فحص ملفات Weekly Plan في Drive…</div>';
        api('wpDrive', { refresh: refresh ? 1 : '' }, 180000).then(function (d) {
          var late = d.teachers.filter(function (x) { return x.miss.length; }), ok = d.teachers.filter(function (x) { return !x.miss.length; });
          var dph = d.phones || PH;
          box.innerHTML = '<b>📂 حسب ملفات Drive – Week ' + d.week + (d.range ? ' <small class="muted">(' + esc(d.range) + ')</small>' : '') + '</b>' +
            '<div class="muted" style="font-size:13px">موعد التسليم ' + esc(dualDate(d.deadline).both) + ' – 12:30 · آخر فحص ' + esc(String(d.at).slice(11)) + ' <a target="_blank" rel="noopener" href="' + safeUrl(d.folder) + '">فتح المجلد</a></div>' +
            '<div style="margin:8px 0"><span class="chip ok">✓ أكمل ' + ok.length + '</span> <span class="chip ' + (late.length ? 'bad' : 'ok') + '">لم يُكمل ' + late.length + '</span> <button class="btn small ghost" id="wpdr">↻ فحص الآن</button></div>' +
            late.map(function (x) {
              var ph = dph[x.t], msg = 'الأستاذ ' + x.t + '، السلام عليكم. نذكّركم بإكمال الخطة الأسبوعية (Week ' + d.week + ') في مجلد Weekly Plan قبل الثلاثاء 12:30. الناقص: ' + x.miss.join('، ');
              return '<div style="border-top:1px solid var(--line);padding:6px 0"><b>' + esc(x.t) + '</b> ' + (ph ? '<a class="chip ok" target="_blank" rel="noopener" href="https://wa.me/' + ph + '?text=' + encodeURIComponent(msg) + '">💬 تذكير</a>' : '') +
                '<div class="muted" style="font-size:13px">' + esc(x.miss.join('، ')) + '</div></div>';
            }).join('') +
            (ok.length ? '<details style="margin-top:6px"><summary>أكملوا (' + ok.length + ')</summary>' + esc(ok.map(function (x) { return x.t; }).join('، ')) + '</details>' : '');
          var r = $('wpdr'); if (r) r.onclick = function () { loadDrive(true); };
        }).catch(function (e) { box.innerHTML = '<div class="err">تعذّر فحص Drive: ' + esc(e.message) + '</div>'; });
      };
      loadDrive(false);
      var shift = function (k) { var d = new Date(asgWeek + 'T12:00:00'); d.setDate(d.getDate() + k); asgWeek = myIso(d); viewAsg(); };
      $('wpp').onclick = function () { shift(-7); }; $('wpn').onclick = function () { shift(7); };
      b.querySelectorAll('[name=awho]').forEach(function (r) { r.onchange = function () { $('apick').style.display = r.value === 'pick' && r.checked ? '' : 'none'; }; });
      var missOf = function (id) { if (id === wp.id) return wp.miss; var x = j.list.filter(function (y) { return y.id === id; })[0]; return x ? x.miss : []; };
      b.querySelectorAll('[data-nudge]').forEach(function (x) {
        x.onclick = function () {
          var m = missOf(x.dataset.nudge); if (!confirm('إرسال تذكير بالبريد إلى ' + m.length + ' معلم؟')) return;
          x.disabled = true; api('asgNudge', { id: x.dataset.nudge, names: m }).then(function (r) { toast('✓ أُرسل ' + r.sent + ' تذكير'); }).catch(function (e) { x.disabled = false; toast(e.message, 5000); });
        };
      });
      b.querySelectorAll('[data-acancel]').forEach(function (x) {
        x.onclick = function () { if (!confirm('إلغاء التكليف ' + x.dataset.acancel + '؟ سيختفي من «مهامي» عند المعلمين، ويبقى سطره في الورقة بحالة «ملغاة».')) return;
          api('asgCancel', { id: x.dataset.acancel }).then(function () { toast('أُلغي التكليف'); viewAsg(); }).catch(function (e) { toast(e.message, 5000); }); };
      });
      $('asv').onclick = function () {
        var pick = b.querySelector('[name=awho]:checked').value === 'pick', who = pick ? Array.prototype.map.call(b.querySelectorAll('#apick input:checked'), function (c) { return c.value; }) : [];
        if (pick && !who.length) { toast('اختر المعلمين'); return; }
        if ($('ati').value.trim().length < 3) { toast('اكتب المهمة'); return; }
        var btn = $('asv'); btn.disabled = true;
        api('asgCreate', { type: $('aty').value, title: $('ati').value, date: $('ada').value, time: $('atm').value, place: $('apl').value, det: $('ade').value, who: who, mail: $('aml').checked ? 1 : '' }, 120000)
          .then(function (r) { asgJustMade = { id: r.id, mailed: r.mailed, who: r.who || [], type: $('aty').value, title: $('ati').value, date: $('ada').value, time: $('atm').value, place: $('apl').value }; viewAsg(); })
          .catch(function (e) { btn.disabled = false; toast(e.message, 5000); });
      };
    }).catch(function (e) { b.innerHTML = '<div class="err">' + esc(e.message) + '</div>'; });
  }

  // ---------- تمكين: تأجيل لغياب المشرف ----------
  var tmkSwapDate = null, tmkSwapLast = null;
  function viewTmkSwap() {
    var back = '<button class="back" data-go="#/tamkeen">→ تمكين</button>', $ = function (id) { return document.getElementById(id); };
    var today = todayISO(), first = riyadhMins() >= 720 ? mySchoolDay(today, 1) : mySchoolDay(today, 0);
    if (!tmkSwapDate || tmkSwapDate < today) tmkSwapDate = first;
    var date = tmkSwapDate, DD = dualDate(date);
    h(back + '<h1>🔁 تأجيل تمكين لغياب المشرف</h1>' +
      '<div class="card muted" style="font-size:13px">إذا غاب المعلم المشرف تتبادل مجموعته موعدها مع مجموعة اليوم الدراسي التالي، فلا يشرف على البرنامج إلا معلم من تمكين. ويُبلَّغ المشرفان بالبريد، وتتغير الروزنامة والتذكيرات تلقائياً.</div>' +
      '<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;gap:6px"><button class="btn small ghost" id="swp"' + (date <= today ? ' disabled' : '') + '>→ السابق</button>' +
      '<div style="text-align:center"><b>' + esc(DD.g) + '</b><br><small class="muted">' + esc(DD.h) + '</small></div><button class="btn small ghost" id="swn">التالي ←</button></div></div><div id="swb"><div class="loading">جارٍ التحميل…</div></div>' +
      '<h2 class="sec">↩️ التبديلات القائمة (يمكن إلغاؤها)</h2><div id="swlog"><div class="loading">جارٍ التحميل…</div></div>');
    tmkSwapLogLoad();
    $('swp').onclick = function () { tmkSwapDate = mySchoolDay(date, -1); viewTmkSwap(); };
    $('swn').onclick = function () { tmkSwapDate = mySchoolDay(date, 1); viewTmkSwap(); };
    var b = $('swb');
    api('tmkSwapInfo', { date: date }).then(function (j) {
      if (tmkSwapDate !== date) return;
      if (!j.items.length) { b.innerHTML = '<div class="infoline">لا توجد إذاعة أو كلمة في هذا اليوم.</div>'; return; }
      b.innerHTML = j.items.map(function (x, i) {
        return '<div class="card"><b>' + (x.k === 'br' ? '🎙️ ' : '🕌 ') + esc(x.label) + '</b><div style="margin:6px 0">مجموعة <b>' + esc(x.g) + '</b> – المشرف أ. ' + esc(x.t || '—') + '</div>' +
          (x.next ? '<div class="muted" style="font-size:13px">عند التأجيل: تقدّم <b>' + esc(x.next.g) + '</b> (أ. ' + esc(x.next.t || '—') + ') في هذا اليوم، وتنتقل <b>' + esc(x.g) + '</b> إلى ' + esc(x.next.day) + ' ' + esc(dualDate(x.next.date, false).g) + '.</div>' +
            '<label style="display:block;margin:8px 0"><input type="checkbox" id="swm' + i + '" checked> إبلاغ المشرفَين بالبريد والواتساب</label><button class="btn small" data-sw="' + i + '">🔁 تأجيل لغياب أ. ' + esc(x.t || 'المشرف') + '</button>' : '<div class="muted">لا يوجد يوم تالٍ في الروزنامة.</div>') + '</div>';
      }).join('');
      if (tmkSwapLast) {
        var L = tmkSwapLast;
        b.insertAdjacentHTML('afterbegin', '<div class="card" style="border-inline-start:5px solid #25D366"><b>✓ ' + (L.undo ? 'أُلغي التبديل وعادت المواعيد: «' + esc(L.B) + '» ' + esc(L.dayA) + ' و«' + esc(L.A) + '» ' + esc(L.dayB) : 'تم التبديل: «' + esc(L.B) + '» ' + esc(L.dayA) + ' و«' + esc(L.A) + '» ' + esc(L.dayB)) + '</b>' +
          (L.mailed ? '<div class="muted" style="font-size:13px">📧 أُرسل البريد إلى ' + L.mailed + ' معلم.</div>' : '') +
          '<div style="margin:8px 0 4px"><b>💬 أرسل الآن بالواتساب</b> <small class="muted">(تُفتح المحادثة والرسالة جاهزة، اضغط إرسال)</small></div>' +
          '<div class="vbtns" style="gap:8px">' + L.wa.join('') + '</div><button class="btn small ghost" id="swx" style="margin-top:8px">إخفاء</button></div>');
        var sx = $('swx'); if (sx) sx.onclick = function () { tmkSwapLast = null; viewTmkSwap(); };
        b.querySelectorAll('[data-wasent]').forEach(function (a) { a.addEventListener('click', function () { a.classList.add('wasent'); a.style.opacity = '.6'; }); });
      }
      b.querySelectorAll('[data-sw]').forEach(function (btn) {
        btn.onclick = function () {
          var x = j.items[+btn.dataset.sw];
          if (!confirm('تأجيل ' + x.label + ' لمجموعة ' + x.g + ' إلى ' + x.next.day + '، وتقدّم مجموعة ' + x.next.g + ' بدلاً منها؟')) return;
          btn.disabled = true;
          api('tmkSwap', { date: date, k: x.k, g: x.g, reason: 'غياب أ. ' + (x.t || 'المشرف'), mail: $('swm' + btn.dataset.sw).checked ? 1 : '' }, 120000).then(function (r) {
            var R = r.res, PH = r.phones || {}, wa = function (t, msg) { var ph = PH[t]; return ph ? '<a class="btn" data-wasent="1" style="background:#25D366" target="_blank" rel="noopener" href="https://wa.me/' + ph + '?text=' + encodeURIComponent(msg) + '">💬 واتساب أ. ' + esc(t) + '</a>' : '<span class="chip">أ. ' + esc(t) + ': لا يوجد رقم جوال</span>'; };
            var mB = 'السلام عليكم أستاذ ' + r.tB + '،\nنظراً لغياب أ. ' + r.tA + '، تم تبديل ' + x.label + ' في برنامج تمكين:\n• ' + R.dayA + ' ' + dualDate(R.dA, false).g + ': مجموعة ' + R.B + ' بإشرافكم.\n• ' + R.dayB + ': مجموعة ' + R.A + '.\nنرجو تجهيز الطلاب، وإن تعذّر فتكفي فقرة مختصرة. شاكرين تعاونكم.\nوكالة شؤون المعلمين';
            var mA = 'السلام عليكم أستاذ ' + r.tA + '،\nتم تأجيل ' + x.label + ' لمجموعة ' + R.A + ' إلى ' + R.dayB + ' ' + dualDate(R.dB, false).g + '، وتقدّم مجموعة ' + R.B + ' يوم ' + R.dayA + ' بدلاً منها. نرجو إبلاغ الطلاب، وإن استمر الغياب فأخبرنا. مع تمنياتنا لكم بالسلامة.\nوكالة شؤون المعلمين';
            var notify = $('swm' + btn.dataset.sw).checked, W = [];
            if (notify) { if (r.tB) W.push(wa(r.tB, mB)); if (r.tA && r.tA !== r.tB) W.push(wa(r.tA, mA)); }
            tmkSwapLast = { A: R.A, B: R.B, dayA: R.dayA, dayB: R.dayB, mailed: r.mailed, wa: W };
            toast('✓ تم التبديل' + (r.mailed ? ' وأُرسل ' + r.mailed + ' بريد' : ''), 4000);
            viewTmkSwap();
          }).catch(function (e) { btn.disabled = false; toast(e.message, 6000); });
        };
      });
    }).catch(function (e) { b.innerHTML = '<div class="err">' + esc(e.message) + '</div>'; });
  }
  function tmkSwapLogLoad() {
    var box = document.getElementById('swlog'); if (!box) return;
    api('tmkSwapLog', {}).then(function (j) {
      if (!j.list.length) { box.innerHTML = '<div class="infoline">لا توجد تبديلات قائمة.</div>'; return; }
      box.innerHTML = j.list.map(function (x, i) {
        return '<div class="card"><b>' + (x.k === 'br' ? '🎙️ ' : '🕌 ') + esc(x.label) + '</b>' +
          '<div style="margin:4px 0">' + esc(dualDate(x.dA, false).g) + ': «' + esc(x.B) + '» بدل «' + esc(x.A) + '» · ' + esc(dualDate(x.dB, false).g) + ': «' + esc(x.A) + '»</div>' +
          '<div class="muted" style="font-size:13px">' + esc(x.why) + ' · بواسطة ' + esc(x.by) + ' · ' + esc(x.at) + '</div>' +
          '<label style="display:block;margin:6px 0"><input type="checkbox" id="unm' + i + '" checked> إبلاغ المشرفَين بالبريد والواتساب</label>' +
          '<button class="btn small" data-undo="' + i + '">↩️ إلغاء هذا التبديل</button></div>';
      }).join('');
      box.querySelectorAll('[data-undo]').forEach(function (btn) {
        btn.onclick = function () {
          var x = j.list[+btn.dataset.undo], notify = document.getElementById('unm' + btn.dataset.undo).checked;
          if (!confirm('إلغاء التبديل وإرجاع «' + x.A + '» إلى ' + dualDate(x.dA, false).g + ' و«' + x.B + '» إلى ' + dualDate(x.dB, false).g + '؟')) return;
          btn.disabled = true;
          api('tmkUndo', { id: x.id, mail: notify ? 1 : '' }, 120000).then(function (r) {
            var R = r.res, PH = r.phones || {}, W = [];
            var msg = function (t) { return 'السلام عليكم أستاذ ' + t + '،\nتم إلغاء التبديل السابق في ' + r.label + ' ببرنامج تمكين، وتعود المواعيد كما كانت:\n• ' + R.dayA + ' ' + dualDate(R.dA, false).g + ': مجموعة ' + R.A + (r.tA ? ' (أ. ' + r.tA + ')' : '') + '.\n• ' + R.dayB + ' ' + dualDate(R.dB, false).g + ': مجموعة ' + R.B + (r.tB ? ' (أ. ' + r.tB + ')' : '') + '.\nنعتذر عن الإرباك، شاكرين تعاونكم.\nوكالة شؤون المعلمين'; };
            if (notify) [r.tA, r.tB].filter(function (t, k, a) { return t && a.indexOf(t) === k; }).forEach(function (t) {
              var ph = PH[t]; W.push(ph ? '<a class="btn" data-wasent="1" style="background:#25D366" target="_blank" rel="noopener" href="https://wa.me/' + ph + '?text=' + encodeURIComponent(msg(t)) + '">💬 واتساب أ. ' + esc(t) + '</a>' : '<span class="chip">أ. ' + esc(t) + ': لا يوجد رقم</span>');
            });
            tmkSwapLast = { A: R.B, B: R.A, dayA: R.dayA, dayB: R.dayB, mailed: r.mailed, wa: W, undo: 1 };
            toast('✓ أُلغي التبديل' + (r.mailed ? ' وأُرسل ' + r.mailed + ' بريد' : ''), 4000);
            viewTmkSwap();
          }).catch(function (e) { btn.disabled = false; toast(e.message, 6000); });
        };
      });
    }).catch(function (e) { box.innerHTML = '<div class="err">' + esc(e.message) + '</div>'; });
  }
  function viewMyLeave() {
    var back = '<button class="back" data-go="#/home">→ الرئيسية</button>';
    var L = { bell: [], limit: 3, month: 0 };
    h(back + '<h1>🚪 طلب استئذان</h1>' +
      '<div class="card"><div class="ptabs" style="margin-bottom:8px"><button class="btn small" data-k="ret">↩️ خروج مع عودة</button> <button class="btn small ghost" data-k="noreturn">🚪 خروج بدون عودة</button></div>' +
      '<div class="toolbar" style="gap:8px;flex-wrap:wrap"><label>اليوم <input type="date" id="lvd" value="' + todayISO() + '" min="' + todayISO() + '"></label>' +
      '<label>وقت الخروج <input type="time" id="lvf"></label><label id="lvtw">وقت العودة <input type="time" id="lvt"></label></div>' +
      '<label style="display:block;margin-top:8px">سبب الاستئذان <textarea id="lvr" rows="2" maxlength="400" style="width:100%" placeholder="مثال: مراجعة مستشفى"></textarea></label>' +
      '<div id="lvp" style="margin-top:8px"></div><div class="vtools"><button class="btn" id="lvs">📨 إرسال الطلب للوكيل</button></div>' +
      '<div class="muted" style="font-size:13px">بعد اعتماد الوكيل: اضغط «تسجيل خروجي» لحظة خروجك من المدرسة، وفي الخروج مع عودة اضغط «تسجيل دخولي» لحظة رجوعك.</div></div>' +
      '<h2 class="sec">طلباتي</h2><div id="lvl"><div class="loading">جارٍ التحميل…</div></div>');
    var $ = function (id) { return document.getElementById(id); }, kind = 'ret';
    var CH = { 'معتمد': 'ok', 'بانتظار الاعتماد': 'warn', 'مرفوض': 'bad' };
    Array.prototype.forEach.call(document.querySelectorAll('[data-k]'), function (b) {
      b.onclick = function () {
        kind = b.dataset.k;
        Array.prototype.forEach.call(document.querySelectorAll('[data-k]'), function (o) { o.classList.toggle('ghost', o !== b); });
        $('lvtw').style.display = kind === 'noreturn' ? 'none' : ''; later();
      };
    });
    function list(j) {
      $('lvl').innerHTML = (j.list.length ? j.list.map(function (x) {
        return '<div class="card" style="border-inline-start:5px solid ' + (x.st === 'معتمد' ? 'var(--green)' : x.st === 'مرفوض' ? '#c0392b' : '#d07a1f') + '"><div style="display:flex;justify-content:space-between;gap:6px;flex-wrap:wrap">' +
          '<b>' + esc(x.no) + ' · ' + esc(x.day + ' ' + x.date) + ' · ' + esc(lvTimes(x)) + '</b><span class="chip ' + (CH[x.st] || '') + '">' + esc(x.st) + '</span></div>' +
          '<div style="font-size:14px">' + esc(x.reason) + '</div>' + (x.note ? '<div class="muted" style="font-size:13px">ملاحظة الإدارة: ' + esc(x.note) + '</div>' : '') + lvActual(x) +
          '<div class="vbtns" style="margin-top:6px;gap:6px;flex-wrap:wrap">' + lvPunchBtns(x) + lvPdfBtn(x, true) + (x.st === 'بانتظار الاعتماد' ? '<button class="btn small ghost" data-cn="' + esc(x.no) + '">إلغاء الطلب</button>' : '') + '</div></div>';
      }).join('') : '<div class="infoline">لا توجد طلبات سابقة</div>');
      Array.prototype.forEach.call(document.querySelectorAll('[data-cn]'), function (b) {
        b.onclick = function () { if (!confirm('إلغاء طلب الاستئذان ' + b.dataset.cn + '؟')) return; b.disabled = true;
          api('lvCancel', { no: b.dataset.cn }).then(function () { toast('✓ أُلغي الطلب'); load(); }).catch(function (e) { b.disabled = false; toast(e.message, 6000); }); };
      });
      lvBindPunch($('lvl'), load);
    }
    function preview() {
      var d = $('lvd').value, f = $('lvf').value, t = kind === 'noreturn' ? '' : $('lvt').value, p = $('lvp');
      if (!d || !f || (kind !== 'noreturn' && !t)) { p.innerHTML = '<div class="muted" style="font-size:13px">هذا الشهر: ' + L.month + ' من ' + L.limit + ' استئذانات. حدّد الوقت لتظهر الحصص والمناوبة التي تقع وقت خروجك.</div>'; return; }
      p.innerHTML = '<div class="loading">جارٍ الفحص…</div>';
      var k0 = kind;
      api('lvMine', { date: d, from: f, to: t, kind: kind }).then(function (j) {
        if ($('lvd').value !== d || $('lvf').value !== f || kind !== k0) return;
        if (j.previewErr) { p.innerHTML = '<div class="err">' + esc(j.previewErr) + '</div>'; return; }
        var v = j.preview, n = v.month + 1, over = n > j.limit;
        p.innerHTML = '<div class="card" style="background:#f6faf2">' +
          '<b>الحصص وقت خروجك:</b> ' + (v.periods.length ? '<ul style="margin:4px 0">' + v.periods.map(function (x) { return '<li>الحصة ' + x.p + ' (' + esc(x.time) + ') – ' + esc(x.c) + ' – ' + esc(x.s) + '</li>'; }).join('') + '</ul>' : 'لا توجد ✓') +
          '<div><b>المناوبة وقت خروجك:</b> ' + (v.duty.length ? v.duty.map(function (x) { return '<span class="chip warn">' + esc(x.type + ' ' + x.time) + '</span>'; }).join(' ') : 'لا توجد ✓') + '</div>' +
          '<div style="margin-top:4px">' + (over ? '<span class="chip bad">⚠️ سيكون هذا الاستئذان رقم ' + n + ' هذا الشهر، والحد ' + j.limit + '</span>' : '<span class="chip ok">استئذان رقم ' + n + ' من ' + j.limit + ' هذا الشهر</span>') + '</div>' +
          (v.periods.length ? '<div class="muted" style="font-size:13px;margin-top:4px">نأمل تجهيز عمل للطلاب لمعلم الانتظار.</div>' : '') + '</div>';
      }).catch(function (e) { p.innerHTML = '<div class="err">' + esc(e.message) + '</div>'; });
    }
    var tmr; function later() { clearTimeout(tmr); tmr = setTimeout(preview, 500); }
    ['lvd', 'lvf', 'lvt'].forEach(function (id) { $(id).addEventListener('change', later); });
    $('lvs').onclick = function () {
      var b = this, d = $('lvd').value, f = $('lvf').value, t = kind === 'noreturn' ? '' : $('lvt').value, r = $('lvr').value.trim();
      if (!d || !f) { toast('حدّد اليوم ووقت الخروج'); return; }
      if (kind !== 'noreturn' && !t) { toast('حدّد وقت العودة'); return; }
      if (r.length < 3) { toast('اكتب سبب الاستئذان'); $('lvr').focus(); return; }
      b.disabled = true; b.textContent = '⏳ جارٍ الإرسال…';
      api('lvSubmit', { date: d, from: f, to: t, kind: kind, reason: r }, 60000).then(function (j) {
        b.disabled = false; b.textContent = '📨 إرسال الطلب للوكيل';
        toast('✓ أُرسل الطلب ' + j.no + ' للوكيل، وسيصلك القرار بالبريد', 7000);
        $('lvr').value = ''; $('lvf').value = ''; $('lvt').value = ''; load();
      }).catch(function (e) { b.disabled = false; b.textContent = '📨 إرسال الطلب للوكيل'; if (e.auth) return logout(true); toast(e.message, 7000); });
    };
    function load() {
      api('lvMine', {}, 60000).then(function (j) { L = j; list(j); preview(); })
        .catch(function (e) { if (e.auth) return logout(true); $('lvl').innerHTML = '<div class="err">' + esc(e.net ? 'تعذر الاتصال' : e.message) + '</div>'; });
    }
    load();
  }

  // اعتماد طلبات الاستئذان (الإدارة)
  function viewLeave() {
    var back = '<button class="back" data-go="#/home">→ الرئيسية</button>';
    h(back + '<h1>🚪 استئذان المعلمين</h1><div class="card muted" style="font-size:13px">يطلب المعلم الاستئذان من التطبيق، فيظهر هنا مع الحصص والمناوبة التي تقع وقت خروجه وعدد استئذاناته هذا الشهر. يصل المعلمَ قرارك بالبريد. الحد الشهري وتوقيت الحصص يُعدَّلان من ورقتي «الإعدادات» و«توقيت الحصص» في ملف متابعة المعلمين.</div><div id="lvb"><div class="loading">جارٍ التحميل…</div></div>');
    var b = document.getElementById('lvb');
    function card(x) {
      var nl = function (s) { return esc(s).replace(/\n/g, '<br>'); };
      return '<div class="card" style="border-inline-start:5px solid ' + (x.over ? '#c0392b' : '#d07a1f') + '"><div style="display:flex;justify-content:space-between;gap:6px;flex-wrap:wrap">' +
        '<b>أ. ' + esc(x.t) + ' <small class="muted">' + esc(x.no) + '</small></b><span class="chip ' + (x.over ? 'bad' : 'ok') + '">' + (x.over ? '⚠️ ' : '') + 'هذا الشهر ' + x.monthNow + ' من ' + L.limit + '</span></div>' +
        '<div style="font-size:15px;margin:4px 0"><b>' + esc(x.day + ' ' + x.date) + '</b> · ' + esc(lvTimes(x)) + ' <small class="muted">(' + x.mins + ' دقيقة)</small></div>' +
        '<div>السبب: ' + esc(x.reason) + '</div>' +
        '<div style="margin-top:4px"><b>الحصص وقت الخروج:</b><br>' + nl(x.periods) + '</div><div><b>المناوبة وقت الخروج:</b> ' + nl(x.duty) + '</div>' +
        '<input type="text" id="lvn_' + esc(x.no) + '" placeholder="ملاحظة للمعلم (اختياري)" style="width:100%;margin-top:6px">' +
        '<div class="vbtns" style="gap:6px;margin-top:6px"><button class="btn small" data-ok="' + esc(x.no) + '">✓ اعتماد</button><button class="btn small ghost" data-no="' + esc(x.no) + '">✗ عدم اعتماد</button>' + lvPdfBtn(x, true) + '</div></div>';
    }
    var L = {};
    function load() {
      api('lvList', {}, 60000).then(function (j) {
        L = j;
        var html = '';
        if (j.today.length) html += '<h2 class="sec">استئذانات اليوم المعتمدة (' + j.today.length + ')</h2>' + j.today.map(function (x) {
          var st = !x.outAt ? '<span class="chip">لم يخرج بعد</span>' : x.kind === 'بدون عودة' ? '<span class="chip">غادر ' + esc(x.outAt) + ' بدون عودة</span>' : !x.inAt ? '<span class="chip warn">خارج المدرسة منذ ' + esc(x.outAt) + ' · موعد عودته ' + esc(x.to) + '</span>' : '<span class="chip ' + (x.late ? 'bad' : 'ok') + '">خرج ' + esc(x.outAt) + ' · عاد ' + esc(x.inAt) + (x.late ? ' (تأخر ' + x.late + ' د)' : '') + '</span>';
          return '<div class="card" style="display:flex;justify-content:space-between;gap:6px;flex-wrap:wrap"><b>أ. ' + esc(x.t) + ' <small class="muted">' + esc(lvTimes(x)) + '</small></b><span>' + st + ' ' + lvPdfBtn(x, true) + '</span></div>';
        }).join('');
        html += '<h2 class="sec">بانتظار الاعتماد (' + j.wait.length + ')</h2>' + (j.wait.length ? j.wait.map(card).join('') : '<div class="infoline">لا توجد طلبات منتظرة ✓</div>');
        html += '<h2 class="sec">آخر 60 يوماً</h2>' + (j.recent.length ? '<div class="tablewrap pro"><table class="sheet pro"><thead><tr><th>الرقم</th><th>المعلم</th><th>اليوم</th><th>الوقت</th><th>السبب</th><th>الحالة</th><th>الخروج / العودة الفعلية</th><th>النموذج</th></tr></thead><tbody>' +
          j.recent.map(function (x) { return '<tr><td>' + esc(x.no) + '</td><td>' + esc(x.t) + '</td><td>' + esc(x.day + ' ' + x.date) + '</td><td>' + esc(lvTimes(x)) + '</td><td>' + esc(x.reason) + '</td><td><span class="chip ' + (x.st === 'معتمد' ? 'ok' : x.st === 'مرفوض' ? 'bad' : '') + '">' + esc(x.st) + '</span></td><td>' + (x.outAt ? esc(x.outAt) + (x.kind === 'مع عودة' ? ' / ' + (x.inAt ? esc(x.inAt) + (x.late ? ' <span class="chip bad">+' + x.late + ' د</span>' : '') : '<span class="chip warn">لم يعد</span>') : ' / بدون عودة') : '—') + '</td><td>' + lvPdfBtn(x, true) + '</td></tr>'; }).join('') + '</tbody></table></div>' : '<div class="infoline">لا يوجد</div>');
        b.innerHTML = html;
        Array.prototype.forEach.call(b.querySelectorAll('[data-ok],[data-no]'), function (bt) {
          bt.onclick = function () {
            var ok = !!bt.dataset.ok, no = bt.dataset.ok || bt.dataset.no, x = j.wait.filter(function (y) { return y.no === no; })[0];
            if (!confirm((ok ? 'اعتماد' : 'عدم اعتماد') + ' طلب أ. ' + x.t + '؟ سيصله القرار بالبريد.')) return;
            bt.disabled = true;
            api('lvDecide', { no: no, dec: ok ? 'approve' : 'reject', note: (document.getElementById('lvn_' + no) || {}).value || '' }, 60000).then(function (r) {
              toast('✓ ' + r.st + (r.mailed ? ' – أُبلغ المعلم بالبريد' : ' – لا يوجد بريد للمعلم'), 6000);
              if (ok && x.periods && !/^لا/.test(x.periods) && confirm('للمعلم حصص وقت خروجه. فتح «حصص الانتظار» ليوم ' + x.date + '؟')) { set('sub_preset', x.date); location.hash = '#/subs'; return; }
              load(); refreshHome();
            }).catch(function (e) { bt.disabled = false; toast(e.message, 6000); });
          };
        });
      }).catch(function (e) { if (e.auth) return logout(true); b.innerHTML = '<div class="err">' + esc(e.net ? 'تعذر الاتصال' : e.message) + '</div>'; });
    }
    load();
  }

  // ملف المعلم الشامل
  function viewTeacher() {
    var back = '<button class="back" data-go="#/home">→ الرئيسية</button>';
    h(back + '<h1>👤 ملف المعلم الشامل</h1><div class="card"><label>المعلم <select id="tsel"><option value="">… اختر المعلم</option></select></label></div><div id="tpb"></div>');
    var sel = document.getElementById('tsel');
    api('tchList', {}, 60000).then(function (j) {
      sel.innerHTML = '<option value="">… اختر المعلم</option>' + j.list.map(function (t) { return '<option>' + esc(t) + '</option>'; }).join('');
      var last = get('tch_last', ''); if (last && j.list.indexOf(last) >= 0) { sel.value = last; load(); }
    }).catch(function (e) { if (e.auth) return logout(true); toast(e.message, 6000); });
    sel.onchange = function () { set('tch_last', sel.value); load(); };
    function tbl(heads, rows) {
      if (!rows.length) return '<div class="infoline">لا يوجد ✓</div>';
      return '<div class="tablewrap pro"><table class="sheet pro"><thead><tr>' + heads.map(function (x) { return '<th>' + esc(x) + '</th>'; }).join('') + '</tr></thead><tbody>' +
        rows.map(function (r) { return '<tr>' + r.map(function (c, i) { return '<td data-label="' + esc(heads[i]) + '">' + (c && c.html ? c.html : esc(c == null ? '' : c)) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div>';
    }
    function load() {
      var b = document.getElementById('tpb'); if (!sel.value) { b.innerHTML = ''; return; }
      b.innerHTML = '<div class="loading">جارٍ التحميل…</div>';
      api('tchProfile', { t: sel.value }, 90000).then(function (j) {
        if (sel.value !== j.t) return;
        var dsum = function (x) { return (x || []).reduce(function (s, y) { return s + y.absent + y.late; }, 0); };
        var att = (j.duty || []).filter(function (x) { return x.type === 'حضور الدوام'; })[0] || { here: 0, late: 0, absent: 0 };
        var html = '<div class="card"><b style="font-size:18px">أ. ' + esc(j.t) + '</b><div class="muted">' + esc(j.subject) + ' · <span dir="ltr">' + esc(j.email) + '</span></div>' +
          '<div class="kpis" style="margin-top:8px"><div class="kpi"><b>' + att.absent + '</b><span>غياب عن الدوام</span></div><div class="kpi"><b>' + att.late + '</b><span>تأخر عن الدوام</span></div>' +
          '<div class="kpi"><b>' + j.viol.length + '</b><span>مساءلة</span></div><div class="kpi"><b>' + j.visits.filter(function (v) { return v.st !== 'مجدولة'; }).length + '</b><span>زيارة منفذة</span></div></div>' +
          '<div style="margin-top:6px;font-size:14px">📑 الإقرار بجدول المناوبة: ' + (j.ack ? '<span class="chip ok">✓ ' + esc(j.ack) + '</span>' : '<span class="chip warn">لم يُقر بعد</span>') + '</div></div>';
        html += '<h2 class="sec">🛡️ الالتزام بالحضور والمناوبة</h2>' + tbl(['النوع', 'موجود', 'متأخر', 'غير موجود'], (j.duty || []).map(function (x) { return [x.type, x.here, x.late, x.absent]; }));
        if (j.issues.length) html += '<h3 class="sub">حالات عدم الالتزام</h3>' + tbl(['التاريخ', 'النوع', 'الحالة', 'المساءلة', 'ملاحظة'], j.issues.map(function (x) { return [x.day + ' ' + x.date, x.type + (x.place && !/جميع/.test(x.place) ? ' – ' + x.place : ''), x.status, x.viol || '—', x.note]; }));
        html += '<h3 class="sub">مهامه في جدول المناوبة</h3>' + tbl(['اليوم', 'المهمة', 'الوقت', 'الموقع'], j.week.map(function (x) { return [x.day, x.type + (x.place && x.place !== 'جميع المراحل' ? ' – ' + x.place : ''), x.time, x.task]; }));
        html += '<h2 class="sec">📋 المساءلات</h2>' + tbl(['الرقم', 'التاريخ', 'المخالفة', 'التكرار', 'الحالة', 'القرار'], j.viol.map(function (x) { return [x.no, x.date, x.item, x.rep, x.status, x.dec]; }));
        html += '<h2 class="sec">🏫 الزيارات الصفية</h2>' + tbl(['التاريخ', 'الحصة', 'الفصل / المادة', 'النوع', 'الحالة', 'النتيجة'], j.visits.map(function (x) { return [x.date, x.p, x.c + ' / ' + x.s, x.type, x.st, x.pct !== '' && x.pct != null ? x.pct + '% ' + (x.grade || '') : '']; }));
        if (j.leave) { var lvm = todayISO().slice(0, 7), lvn = j.leave.filter(function (x) { return String(x.date).slice(0, 7) === lvm && (x.st === 'معتمد' || x.st === 'بانتظار الاعتماد'); }).length;
          html += '<h2 class="sec">🚪 الاستئذانات <small class="muted">(هذا الشهر ' + lvn + ' من ' + (j.leaveLimit || 3) + ')</small></h2>' + tbl(['الرقم', 'اليوم', 'الوقت', 'السبب', 'الحالة', 'الخروج / العودة الفعلية'], j.leave.map(function (x) { return [x.no, x.day + ' ' + x.date, lvTimes(x), x.reason, x.st, x.outAt ? x.outAt + (x.kind === 'مع عودة' ? ' / ' + (x.inAt || 'لم يعد') + (x.late ? ' (تأخر ' + x.late + ' د)' : '') : '') : '']; })); }
        if (j.classera) html += '<h2 class="sec">💻 كلاسيرا</h2><div class="kpis big">' + j.classera.map(function (x) { return '<div class="kpi"><b>' + esc(x.v) + '</b><span>' + esc(x.k) + '</span></div>'; }).join('') + '</div>';
        b.innerHTML = html;
      }).catch(function (e) { if (e.auth) return logout(true); b.innerHTML = '<div class="err">' + esc(e.net ? 'تعذر الاتصال' : e.message) + '</div>'; });
    }
  }

  function viewRecMiss() {
    var back = '<button class="back" data-go="#/home">→ الرئيسية</button>';
    var R = { date: get('rm_date_d', '') === todayISO() ? get('rm_date', todayISO()) : todayISO(), upTo: get('rm_upto_d', '') === todayISO() ? get('rm_upto', '') : '', tab: get('rm_tab', 't'), data: null };
    var shell = function (body) {
      var po = '<option value="">كل الحصص</option>'; for (var i = 1; i <= 7; i++) po += '<option value="' + i + '"' + (String(R.upTo) === String(i) ? ' selected' : '') + '>حتى الحصة ' + i + '</option>';
      h(back + '<h1>📋 حصر عدم رصد الغياب</h1>' +
        '<div class="card"><div class="toolbar" style="gap:8px;flex-wrap:wrap"><label>اليوم <input type="date" id="rmd" value="' + esc(R.date) + '"></label>' +
        '<label><select id="rmp">' + po + '</select></label><button class="btn small ghost" id="rmr">↻ تحديث</button><a class="btn small ghost" href="#/evt">📌 فعالية / رحلة</a></div>' +
        '<div class="muted" style="font-size:13px">يقارن جدول الحصص بإرسالات نموذج الغياب. حصص الانتظار تُحسب على المعلم المنتظر. لليوم الجاري اختر «حتى الحصة» الحالية حتى لا تظهر الحصص التي لم تبدأ.</div></div>' +
        '<div id="rmb">' + body + '</div>');
      document.getElementById('rmd').onchange = function () { R.date = this.value || todayISO(); set('rm_date', R.date); set('rm_date_d', todayISO()); load(); };
      document.getElementById('rmp').onchange = function () { R.upTo = this.value; set('rm_upto', R.upTo); set('rm_upto_d', todayISO()); load(); };
      document.getElementById('rmr').onclick = load;
    };
    var lineOf = function (x) { return 'الحصة ' + x.p + ' – ' + x.c + ' (' + x.s + ')' + (x.sub ? ' – انتظار بدل أ. ' + x.sub : ''); };
    var msgTeacher = function (t, L, j) {
      return 'السلام عليكم أ. ' + t + '،\nنأمل رصد غياب الطلاب في تطبيق المدرسة للحصص التالية (' + j.day + ' ' + j.txt + '):\n' +
        L.map(function (x) { return '• ' + lineOf(x); }).join('\n') + '\n\nرابط التطبيق: https://noussayermajri-cpu.github.io/amjad/\nشاكرين تعاونكم.\nوكالة شؤون المعلمين';
    };
    var msgAll = function (by, j) {
      return 'حصر الحصص التي لم يُرصد فيها الغياب – ' + j.day + ' ' + j.txt + (j.upTo ? ' (حتى الحصة ' + j.upTo + ')' : '') + '\n\n' +
        Object.keys(by).map(function (t) { return 'أ. ' + t + ':\n' + by[t].map(function (x) { return '  • ' + lineOf(x); }).join('\n'); }).join('\n\n') +
        '\n\nنأمل من الزملاء المذكورين رصد الغياب في التطبيق.\nوكالة شؤون المعلمين';
    };
    function draw() {
      var j = R.data;
      if (j.holiday) return (document.getElementById('rmb').innerHTML = '<div class="infoline">هذا اليوم إجازة أو عطلة نهاية الأسبوع.</div>');
      var by = {}, bc = {};
      j.miss.forEach(function (x) { (by[x.t] = by[x.t] || []).push(x); (bc[x.c] = bc[x.c] || []).push(x); });
      var nat = function (a, b) { return String(a).localeCompare(String(b), 'ar', { numeric: true }); };
      var pct = j.total ? Math.round(100 * j.done / j.total) : 100;
      var html = '<div class="card" style="text-align:center"><div style="font-size:15px">' + esc(j.day + ' ' + j.txt) + (j.upTo ? ' · حتى الحصة ' + j.upTo : '') + '</div>' +
        '<div style="font-size:26px;font-weight:800;color:' + (pct >= 90 ? 'var(--green)' : pct >= 70 ? '#d07a1f' : '#c0392b') + '">' + j.done + ' / ' + j.total + ' <small style="font-size:15px">(' + pct + '%)</small></div>' +
        '<div class="muted">حصة مرصودة · ' + j.miss.length + ' غير مرصودة · ' + Object.keys(by).length + ' معلم</div></div>';
      if (j.ev && j.ev.length) html += '<details class="card" style="border-inline-start:5px solid #1A9BD7"><summary style="cursor:pointer"><b>📌 ' + j.ev.length + ' حصة بعذر فعالية</b> <small class="muted">(تُحسب مرصودة)</small></summary><ul style="margin:6px 0">' + j.ev.map(function (x) { return '<li>' + esc(lineOf(x)) + ' – أ. ' + esc(x.t) + ' – <b>' + esc(x.ev) + '</b></li>'; }).join('') + '</ul></details>';
      if (!j.miss.length) { document.getElementById('rmb').innerHTML = html + '<div class="infoline">✓ كل الحصص مرصودة</div>'; return; }
      html += '<div class="vbtns" style="flex-wrap:wrap;gap:6px;margin:8px 0">' +
        '<a class="btn wa" target="_blank" rel="noopener" href="https://wa.me/?text=' + encodeURIComponent(msgAll(by, j)) + '">📲 إرسال الحصر كاملاً (واتساب)</a>' +
        '<button class="btn ghost" id="rmcp">📋 نسخ الحصر</button><button class="btn ghost" id="rmall">📧 تذكير الجميع بالبريد</button></div>' +
        '<div class="ptabs"><button class="btn small ' + (R.tab === 't' ? '' : 'ghost') + '" data-tb="t">حسب المعلم (' + Object.keys(by).length + ')</button>' +
        '<button class="btn small ' + (R.tab === 'c' ? '' : 'ghost') + '" data-tb="c">حسب الفصل (' + Object.keys(bc).length + ')</button></div>';
      if (R.tab === 't') {
        Object.keys(by).sort(function (a, b) { return by[b].length - by[a].length || nat(a, b); }).forEach(function (t) {
          var C = j.contacts[t] || {}, ph = waNum(C.phone), txt = msgTeacher(t, by[t], j);
          html += '<div class="card" style="border-inline-start:5px solid #c0392b"><div style="display:flex;justify-content:space-between;gap:6px;flex-wrap:wrap"><b>أ. ' + esc(t) + '</b><span class="chip bad">' + by[t].length + ' حصة</span></div>' +
            '<ul style="margin:6px 0">' + by[t].map(function (x) { return '<li>' + esc(lineOf(x)) + '</li>'; }).join('') + '</ul>' +
            '<div class="vbtns" style="flex-wrap:wrap;gap:6px"><a class="btn small wa" target="_blank" rel="noopener" href="https://wa.me/' + (ph || '') + '?text=' + encodeURIComponent(txt) + '">📲 واتساب' + (ph ? '' : ' (اختر جهة الاتصال)') + '</a>' +
            (C.email ? '<button class="btn small ghost" data-ml="' + esc(t) + '">📧 بريد</button>' : '<span class="muted" style="font-size:12px">لا يوجد بريد في «المعلمون»</span>') + '</div></div>';
        });
      } else {
        Object.keys(bc).sort(nat).forEach(function (c) {
          html += '<div class="card" style="border-inline-start:5px solid #d07a1f"><b>فصل ' + esc(c) + '</b> <span class="chip warn">' + bc[c].length + ' حصة</span><ul style="margin:6px 0">' +
            bc[c].sort(function (a, b) { return a.p - b.p; }).map(function (x) { return '<li>الحصة ' + x.p + ' – ' + esc(x.s) + ' – أ. ' + esc(x.t) + (x.sub ? ' (انتظار بدل أ. ' + esc(x.sub) + ')' : '') + '</li>'; }).join('') + '</ul></div>';
        });
      }
      document.getElementById('rmb').innerHTML = html;
      Array.prototype.forEach.call(document.querySelectorAll('[data-tb]'), function (b) { b.onclick = function () { R.tab = b.getAttribute('data-tb'); set('rm_tab', R.tab); draw(); }; });
      document.getElementById('rmcp').onclick = function () {
        var t = msgAll(by, j);
        (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(function () { toast('✓ نُسخ الحصر'); }, function () { prompt('انسخ النص:', t); });
      };
      var mail = function (b, t) {
        if (!confirm(t ? 'إرسال تذكير بالبريد إلى أ. ' + t + '؟' : 'إرسال تذكير بالبريد لكل المعلمين في الحصر (' + Object.keys(by).length + ')؟')) return;
        var lbl = b.textContent; b.disabled = true; b.textContent = '⏳ جارٍ الإرسال…';
        api('recMissMail', { date: j.date, upTo: j.upTo || '', t: t || '' }, 90000).then(function (r) {
          b.disabled = false; b.textContent = lbl;
          toast('✓ أُرسل التذكير إلى ' + r.sent.length + ' معلم' + (r.noMail.length ? ' · بلا بريد: ' + r.noMail.join('، ') : ''), 6000);
        }).catch(function (e) { b.disabled = false; b.textContent = lbl; if (e.auth) return logout(true); toast(e.net ? 'تعذر الاتصال' : e.message, 5000); });
      };
      document.getElementById('rmall').onclick = function () { mail(this, ''); };
      Array.prototype.forEach.call(document.querySelectorAll('[data-ml]'), function (b) { b.onclick = function () { mail(b, b.getAttribute('data-ml')); }; });
    }
    function load() {
      var b = document.getElementById('rmb'); if (b) b.innerHTML = '<div class="loading">جارٍ الحصر…</div>';
      api('recMiss', { date: R.date, upTo: R.upTo }, 60000).then(function (j) { R.data = j; draw(); }).catch(function (e) {
        if (e.auth) return logout(true);
        var b2 = document.getElementById('rmb'); if (b2) b2.innerHTML = '<div class="err">' + esc(e.net ? 'تعذر الاتصال بالإنترنت' : e.message) + '</div>';
      });
    }
    shell('<div class="loading">جارٍ الحصر…</div>'); load();
  }

  // ---------- خانة مستقلة: نماذج المساءلات (طباعة / PDF / بريد) ----------
  // ---------- التوقيع الحي ----------
  function sigPad(title, done) {
    var ov = document.createElement('div');
    ov.style.cssText = 'position:fixed;inset:0;z-index:99;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;padding:10px';
    ov.innerHTML = '<div class="card" style="max-width:560px;width:100%;margin:0"><b>✍️ ' + esc(title) + '</b><div class="muted" style="font-size:13px;margin:4px 0">وقّع بإصبعك أو بالقلم داخل المربع.</div>' +
      '<canvas id="sgc" style="width:100%;height:190px;border:2px dashed #1A9BD7;border-radius:10px;background:#fff;touch-action:none;display:block"></canvas>' +
      '<div class="vbtns" style="margin-top:8px;gap:6px"><button class="btn small" id="sgok">✓ حفظ التوقيع</button><button class="btn small ghost" id="sgclr">مسح</button><button class="btn small ghost" id="sgx">إلغاء</button></div></div>';
    document.body.appendChild(ov);
    var cv = ov.querySelector('#sgc'), r = cv.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2);
    cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr);
    var cx = cv.getContext('2d'); cx.scale(dpr, dpr); cx.lineWidth = 2.6; cx.lineCap = 'round'; cx.lineJoin = 'round'; cx.strokeStyle = '#0b2a5b';
    var drawing = false, ink = 0, last = null;
    var pt = function (e) { var b = cv.getBoundingClientRect(); return { x: e.clientX - b.left, y: e.clientY - b.top }; };
    cv.addEventListener('pointerdown', function (e) { e.preventDefault(); drawing = true; last = pt(e); try { cv.setPointerCapture(e.pointerId); } catch (x) {} });
    cv.addEventListener('pointermove', function (e) { if (!drawing) return; e.preventDefault(); var p = pt(e); cx.beginPath(); cx.moveTo(last.x, last.y); cx.lineTo(p.x, p.y); cx.stroke(); last = p; ink++; });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (k) { cv.addEventListener(k, function () { drawing = false; }); });
    ov.querySelector('#sgclr').onclick = function () { cx.clearRect(0, 0, cv.width, cv.height); ink = 0; };
    ov.querySelector('#sgx').onclick = function () { ov.remove(); };
    ov.querySelector('#sgok').onclick = function () {
      if (ink < 5) return toast('وقّع داخل المربع أولاً');
      var w = 420, hgt = Math.round(w * cv.height / cv.width), o = document.createElement('canvas'); o.width = w; o.height = hgt;
      o.getContext('2d').drawImage(cv, 0, 0, w, hgt);
      var img = o.toDataURL('image/png'); if (img.length > 47000) { o.width = 300; o.height = Math.round(300 * cv.height / cv.width); o.getContext('2d').drawImage(cv, 0, 0, o.width, o.height); img = o.toDataURL('image/png'); }
      var b = this; b.disabled = true; b.textContent = '⏳ جارٍ الحفظ…';
      done(img).then(function () { ov.remove(); }).catch(function (e) { b.disabled = false; b.textContent = '✓ حفظ التوقيع'; toast(e.message || 'تعذر الحفظ', 5000); });
    };
  }
  function sigManager(doc, id, names, after) {
    var ov = document.createElement('div');
    ov.style.cssText = 'position:fixed;inset:0;z-index:98;background:rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center;padding:10px';
    ov.innerHTML = '<div class="card" style="max-width:560px;width:100%;margin:0;max-height:90vh;overflow:auto"><b>✍️ التوقيعات</b><div id="sgl"><div class="loading">جارٍ التحميل…</div></div><button class="btn small ghost" id="sgcl" style="margin-top:8px">إغلاق</button></div>';
    document.body.appendChild(ov);
    ov.querySelector('#sgcl').onclick = function () { ov.remove(); };
    var load = function () {
      api('sigList', { doc: doc, id: id }).then(function (j) {
        var box = ov.querySelector('#sgl');
        box.innerHTML = Object.keys(j.roles).map(function (k) {
          var x = j.roles[k];
          return '<div style="border-bottom:1px solid #eee;padding:8px 0"><b>' + esc(x.label) + '</b>' + (names[k] ? ' – ' + esc(names[k]) : '') +
            (x.img ? '<div><img src="' + x.img + '" style="height:54px;max-width:220px;background:#fff"></div><small class="muted">' + esc(x.at) + '</small> ' : '<div class="muted" style="font-size:13px">لم يوقّع بعد</div>') +
            '<div class="vbtns" style="gap:6px;margin-top:4px"><button class="btn small" data-sg="' + k + '">' + (x.img ? '✍️ إعادة التوقيع' : '✍️ توقيع') + '</button>' + (x.img ? '<button class="btn small ghost" data-sgd="' + k + '">حذف</button>' : '') + '</div></div>';
        }).join('');
        box.querySelectorAll('[data-sg]').forEach(function (b) {
          b.onclick = function () {
            var k = b.dataset.sg, lb = j.roles[k].label + (names[k] ? ' – ' + names[k] : '');
            sigPad('توقيع ' + lb, function (img) {
              return api('sigSave', { doc: doc, id: id, role: k, name: names[k] || '', img: img }, 90000).then(function (r) { toast('✓ حُفظ التوقيع'); load(); if (after) after(r); });
            });
          };
        });
        box.querySelectorAll('[data-sgd]').forEach(function (b) {
          b.onclick = function () {
            if (!confirm('حذف هذا التوقيع؟')) return; b.disabled = true;
            api('sigSave', { doc: doc, id: id, role: b.dataset.sgd, del: 1 }, 90000).then(function (r) { load(); if (after) after(r); }).catch(function (e) { b.disabled = false; toast(e.message, 5000); });
          };
        });
      }).catch(function (e) { ov.querySelector('#sgl').innerHTML = '<div class="err">' + esc(e.message) + '</div>'; });
    };
    load();
  }
  function viewViolQ() {
    var back = '<button class="back" data-go="#/viol">→ نماذج المساءلات</button>';
    h(back + '<h1>✏️ تعديل مساءلة قبل إرسالها</h1><div class="loading">جارٍ التحميل…</div>');
    api('violQList', {}).then(function (j) {
      var html = back + '<h1>✏️ تعديل مساءلة قبل إرسالها</h1><div class="card muted" style="font-size:13px">هذه المساءلات صدرت ولم تُرسل للمعلم بعد. تُرسل ' + (j.soon ? 'خلال دقائق' : 'الساعة 1:15 ظهراً') + '. عدّل المخالفة أو الوصف أو التاريخ واضغط «حفظ التعديل»، فيُرسل للمعلم النص المعدّل.</div>';
      if (!j.list.length) html += '<div class="infoline">لا توجد مساءلات بانتظار الإرسال. كل المساءلات أُرسلت ✓</div>';
      j.list.forEach(function (x, i) {
        var d = String(x.date || '').replace(/\//g, '-');
        html += '<div class="card" style="border-inline-start:5px solid #d4a017"><b>رقم ' + esc(x.no) + ' · أ. ' + esc(x.t) + '</b> <small class="muted">(الراصد: ' + esc(x.by) + ')</small>' +
          '<label class="q" style="display:block;margin-top:8px">المخالفة</label><select id="qv' + i + '" style="width:100%">' +
          (j.choices.indexOf(x.vio) < 0 ? '<option selected>' + esc(x.vio) + '</option>' : '') +
          j.choices.map(function (c) { return '<option' + (c === x.vio ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select>' +
          '<label class="q" style="display:block;margin-top:8px">تاريخ المخالفة</label><input type="date" id="qd' + i + '" value="' + esc(d) + '">' +
          '<label class="q" style="display:block;margin-top:8px">وصف الواقعة</label><textarea id="qs' + i + '" rows="3" style="width:100%">' + esc(x.desc) + '</textarea>' +
          '<div class="vbtns" style="margin-top:8px"><button class="btn small" data-qe="' + i + '">💾 حفظ التعديل</button></div></div>';
      });
      h(html);
      Array.prototype.forEach.call($app.querySelectorAll('[data-qe]'), function (b) {
        b.onclick = function () {
          var i = +b.dataset.qe, x = j.list[i]; b.disabled = true; b.textContent = '⏳ جارٍ الحفظ…';
          api('violQEdit', { no: x.no, vio: document.getElementById('qv' + i).value, date: document.getElementById('qd' + i).value, desc: document.getElementById('qs' + i).value }, 60000)
            .then(function () { toast('✓ عُدّلت المساءلة رقم ' + x.no + '، وستُرسل بالنص الجديد', 5000); b.disabled = false; b.textContent = '💾 حفظ التعديل'; })
            .catch(function (e) { b.disabled = false; b.textContent = '💾 حفظ التعديل'; toast(e.message, 6000); });
        };
      });
    }).catch(function (e) { if (e.auth) return logout(true); h(back + '<div class="err">' + esc(e.message) + '</div>'); });
  }
  function viewViol() {
    var back = '<button class="back" data-go="#/home">→ الرئيسية</button>';
    var f = get('violFilter', 'all'), SEC = null;
    h(back + '<h1>📄 نماذج المساءلات</h1><div class="loading">جارٍ التحميل…</div>');
    function kindOf(r) { return /ملغاة/.test(colVal(SEC, r, /القرار ▼|③ القرار|^القرار$/)) ? 'cancel' : stKind(colVal(SEC, r, /^الحالة$/)); }
    function stKind(st) { return /مغلق|✅/.test(st) ? 'done' : /بانتظار قرار/.test(st) ? 'dec' : 'wait'; }
    function draw() {
      var rows = SEC.rows.filter(function (r) { return colVal(SEC, r, /^رقم$/).trim() && colVal(SEC, r, /^المعلم$/).trim() && kindOf(r) !== 'cancel'; }).map(function (r, i) { return { r: r, i: i, n: +((colVal(SEC, r, /^رقم$/).match(/\d+/) || [-1])[0]) }; }).sort(function (a, b) { return (b.n - a.n) || (b.i - a.i); }).map(function (x) { return x.r; });
      var cnt = { cancel: 0, all: rows.length, dec: 0, wait: 0, done: 0 };
      rows.forEach(function (r) { cnt[kindOf(r)]++; });
      var tabs = [['all', 'الكل'], ['dec', 'ردّ المعلم – بانتظار القرار'], ['wait', 'بانتظار رد المعلم'], ['done', 'مغلقة']];
      var q = (document.getElementById('vq') || {}).value || '';
      var html = back + '<h1>📄 نماذج المساءلات</h1>' +
        '<a class="btn small" href="#/violq" style="margin-bottom:8px">✏️ تعديل مساءلة قبل إرسالها</a>' +
        '<p class="help" style="margin:0 0 8px">افتح نموذج أي مساءلة لطباعته أو إرساله PDF. يظهر فيه رد المعلم وقرار الإدارة تلقائياً. لاتخاذ القرار افتح لوحة «رصد المخالفات».</p>' +
        '<div class="ptabs">' + tabs.map(function (t) { return '<button class="btn small ' + (t[0] === f ? '' : 'ghost') + '" data-f="' + t[0] + '">' + t[1] + ' (' + cnt[t[0]] + ')</button>'; }).join('') + '</div>' +
        '<div class="toolbar"><input type="search" id="vq" placeholder="🔎 ابحث باسم المعلم أو رقم المساءلة…" value="' + esc(q) + '"></div><div id="vlst">';
      var shown = rows.filter(function (r) { return f === 'all' || kindOf(r) === f; });
      if (!shown.length) html += '<div class="infoline">لا توجد مساءلات هنا ✓</div>';
      shown.forEach(function (r) {
        var i = SEC.rows.indexOf(r), st = colVal(SEC, r, /^الحالة$/), k = kindOf(r), dec = clean(colVal(SEC, r, /القرار ▼|③ القرار|^القرار$/));
        html += '<div class="card vrow2" data-s="' + esc(colVal(SEC, r, /^رقم$/) + ' ' + colVal(SEC, r, /^المعلم$/)) + '" style="border-inline-start:5px solid ' + (k === 'cancel' ? '#9aa5ad' : k === 'done' ? 'var(--green)' : k === 'dec' ? '#e67e22' : '#d4a017') + '">' +
          '<div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;align-items:center"><b>رقم ' + esc(colVal(SEC, r, /^رقم$/)) + ' · أ. ' + esc(colVal(SEC, r, /^المعلم$/)) + '</b>' + (k === 'cancel' ? '<span class="chip">🚫 ملغاة</span>' : '<span class="chip ' + (k === 'done' ? 'ok' : 'warn') + '">' + esc(st) + '</span>') + '</div>' +
          '<div class="muted" style="margin:4px 0">' + esc(colVal(SEC, r, /تاريخ المخالفة/)) + ' – ' + esc(colVal(SEC, r, /^المخالفة$/)) + '</div>' +
          (dec ? '<div style="margin:2px 0 4px"><b>القرار:</b> ' + esc(dec) + '</div>' : '') +
          '<button class="btn small" data-o="' + i + '">📄 فتح النموذج (طباعة / PDF)</button>' + (k !== 'cancel' ? ' <button class="btn small ghost" data-cx="' + esc(colVal(SEC, r, /^رقم$/)) + '">🚫 إلغاء المساءلة</button>' : '') + '</div>';
      });
      h(html + '</div>');
      Array.prototype.forEach.call($app.querySelectorAll('[data-f]'), function (b) { b.onclick = function () { f = b.getAttribute('data-f'); set('violFilter', f); draw(); }; });
      Array.prototype.forEach.call($app.querySelectorAll('[data-o]'), function (b) { b.onclick = function () { openViolDoc(SEC, SEC.rows[+b.getAttribute('data-o')]); }; });
      Array.prototype.forEach.call($app.querySelectorAll('[data-cx]'), function (b) { b.onclick = function () {
        var no = b.getAttribute('data-cx'), why = prompt('سبب إلغاء المساءلة رقم ' + no + ':'); if (why === null) return; if (!why.trim()) return toast('اكتب سبب الإلغاء');
        var notify = confirm('هل تريد إشعار المعلم بالبريد بإلغاء المساءلة؟\n(موافق = نعم، إلغاء = بدون إشعار)');
        b.disabled = true; b.textContent = '⏳ جارٍ الإلغاء…';
        api('violCancel', { no: no, why: why.trim(), notify: notify ? 1 : 0 }, 60000).then(function (j) { toast('✓ أُلغيت المساءلة رقم ' + no + (j.queued ? ' ولن تُرسل للمعلم' : j.mailed ? ' وأُشعر المعلم' : ''), 6000); viewViol(); })
          .catch(function (e) { b.disabled = false; b.textContent = '🚫 إلغاء المساءلة'; toast(e.message, 6000); });
      }; });
      var vq = document.getElementById('vq');
      var ap = function () { var t = vq.value.trim(); Array.prototype.forEach.call($app.querySelectorAll('.vrow2'), function (c) { c.style.display = !t || c.getAttribute('data-s').indexOf(t) >= 0 ? '' : 'none'; }); };
      vq.oninput = ap; ap();
    }
    api('view', { viewKey: 'tch_viol' }).then(function (j) {
      SEC = j.view.sections.filter(function (x) { return x.type === 'table' && x.header.some(function (hh) { return txt(hh.t) === 'المعلم'; }); })[0];
      if (!SEC) { h(back + '<div class="err">تعذر قراءة سجل المساءلات</div>'); return; }
      draw();
    }).catch(function (e) {
      if (e.auth) return logout(true);
      h(back + '<div class="err">' + esc(e.net ? 'تعذر الاتصال بالإنترنت' : e.message) + '</div><button class="btn" data-reload="1">إعادة المحاولة</button>');
    });
  }

  // ---------- لوحات المتابعة (عرض فقط) ----------
  function viewSheet(key) {
    var meta = (state.menu.views || []).filter(function (v) { return v.key === key; })[0];
    if (!meta) { location.hash = '#/home'; return; }
    try { var hb = (get('home', {}).badges || {})[key]; if (SEEN[key] && hb && hb.k) set('seen_' + key, hb.k); } catch (e) {}
    var back = '<button class="back" data-go="#/home">→ الرئيسية</button>';
    var V = null, refreshing = false;
    function txt(c) { return c && typeof c === 'object' ? (c.t || '') : String(c == null ? '' : c); }
    function tone(t) {
      if (/^(✅|✓|✔|🏁)|مغلق|تم /.test(t)) return 'ok';
      if (/^(⏳|🔁|📞|👤|👥|🗣)|بانتظار|مفتوح|قيد|متابعة/.test(t)) return 'warn';
      if (/^(❌|⚠|🔴|⛔)|إنذار|فصل/.test(t)) return 'bad';
      return '';
    }
    function cellHtml(c, head) {
      if (c && typeof c === 'object') return '<a class="linkbtn" href="' + safeUrl(c.l) + '" target="_blank" rel="noopener">' + esc(c.t || 'فتح') + '</a>';
      var t = String(c == null ? '' : c);
      if (t && /الحالة|تنبيه|القرار|قرار/.test(head) && t.length < 60) { var k = tone(t); if (k || /^\W/.test(t)) return '<span class="chip ' + k + '">' + esc(t) + '</span>'; }
      return esc(t);
    }
    function kpiTiles(sec) {
      return '<div class="kpis big">' + sec.header.map(function (h, i) {
        return '<div class="kpi"><b>' + cellHtml(sec.rows[0].cells[i], '') + '</b><span>' + esc(h.t) + '</span></div>';
      }).join('') + '</div>';
    }
    // عمود التاريخ في الجدول (للتصفية بيوم معيّن)، أو -1
    function dateCol(sec) {
      if (!sec.header) return -1;
      for (var i = 0; i < sec.header.length; i++) if (/تاريخ/.test(txt(sec.header[i].t))) return i;
      return -1;
    }
    // زر واتساب ولي الأمر: إن لم يصل الرابط جاهزاً من الملف نبنيه من «الجوال» و«نص الرسالة»
    function waFix(sec) {
      if (sec.type !== 'table') return sec;
      var hs = sec.header.map(function (h) { return txt(h.t); });
      var pi = hs.indexOf('الجوال'), mi = hs.indexOf('نص الرسالة'), wi = -1;
      hs.forEach(function (t, i) { if (wi < 0 && /^واتساب/.test(t)) wi = i; });
      if (pi < 0 || mi < 0 || wi < 0) return sec;
      sec.rows.forEach(function (r) {
        var c = r.cells[wi], ph = txt(r.cells[pi]).replace(/\D/g, ''), msg = txt(r.cells[mi]);
        if ((!c || typeof c !== 'object') && ph && msg) r.cells[wi] = { t: '📲 إرسال', l: 'https://wa.me/' + ph + '?text=' + encodeURIComponent(msg) };
        hs.forEach(function (t, i) { if (i !== wi && /^واتساب/.test(t) && typeof r.cells[i] !== 'object') r.cells[i] = ''; }); // لا نعرض زراً بلا رابط
      });
      return sec;
    }
    // قائمة الغائبين والمتأخرين مع زر الإرسال، تُعرض داخل «التقرير اليومي» و«لوحة المتابعة»
    var ABS_IN = { abs_daily: 1, beh_dash: 1 };
    function hasView(k) { return (state.menu.views || []).some(function (x) { return x.key === k; }); }
    function absBox(v) {
      var box = document.getElementById('absbox'); if (!box) return;
      box.innerHTML = '<h2 class="sub">📲 إشعار أولياء أمور الغائبين والمتأخرين</h2><div class="loading">جارٍ تحميل القائمة…</div>';
      api('view', { viewKey: 'abs_today' }).then(function (j) {
        if (V !== v || !document.getElementById('absbox')) return;
        var sec = null;
        j.view.sections.forEach(function (x) { if (!sec && x.type === 'table' && x.header.some(function (h) { return txt(h.t) === 'الطالب'; })) sec = waFix(x); });
        var d = j.view.date && j.view.date.value ? j.view.date.value.replace(/-/g, '/') : '';
        var head = '<h2 class="sub">📲 إشعار أولياء أمور الغائبين والمتأخرين' + (d ? ' – ' + esc(d) : '') + '</h2>';
        if (!sec || !sec.rows.length) { box.innerHTML = head + '<div class="infoline">لا يوجد غائبون أو متأخرون مرصودون في هذا اليوم ✓</div>'; return; }
        if (waInto(v, sec, d)) { box.innerHTML = ''; return; } // الزر صار داخل جدول التفصيل نفسه
        var keep = []; sec.header.forEach(function (h, i) { var t = txt(h.t); if (t !== 'نص الرسالة' && t !== 'الجوال') keep.push(i); });
        var small = { type: 'table', header: keep.map(function (i) { return sec.header[i]; }),
          rows: sec.rows.map(function (r) { return { r: r.r, key: r.key, cells: keep.map(function (i) { return r.cells[i]; }) }; }) };
        box.innerHTML = head + (key === 'beh_dash' ? '<div class="muted small">لتغيير اليوم افتح لوحة «اليوم» أو «التقرير اليومي» وغيّر التاريخ منها.</div>' : '') + tableHtml(small, 'abs');
        waTrack(box.querySelectorAll('a[href*="wa.me/"]'), box.querySelector('.tcount'), d);
        applyFilter();
      }).catch(function (e) {
        if (e.auth) return logout(true);
        var b = document.getElementById('absbox'); if (b) b.innerHTML = '<h2 class="sub">📲 إشعار أولياء أمور الغائبين والمتأخرين</h2><div class="err">تعذر تحميل القائمة، اضغط «تحديث».</div>';
      });
    }
    // يضع زر «📲 إرسال» لكل طالب داخل جدول «تفصيل الغائبين والمتأخرين» بدل قائمة منفصلة أسفل الصفحة
    // تتبّع ما أُرسل لأولياء الأمور (مشترك بين الوكيل والمدير والمشرف) + زر «إرسال التالي» يفتح الرسائل واحدة تلو الأخرى
    function waId(href) { var x = 5381; for (var i = 0; i < href.length; i++) x = ((x * 33) ^ href.charCodeAt(i)) >>> 0; return x.toString(36); }
    function waTrack(links, before, d) {
      links = Array.prototype.slice.call(links || []); if (!links.length || !before || !before.parentNode) return;
      var iso = String(d || '').replace(/\//g, '-'), sent = {};
      var bar = document.createElement('div'); bar.className = 'wabar';
      bar.innerHTML = '<button class="btn small" type="button"></button> <span class="muted small"></span>';
      before.parentNode.insertBefore(bar, before);
      var btn = bar.querySelector('button'), info = bar.querySelector('span');
      function paint() {
        var n = 0;
        links.forEach(function (a) { var t = sent[waId(a.href)]; if (t) n++; a.classList.toggle('wasent', !!t); a.title = t ? 'أُرسل ' + t : ''; });
        info.textContent = 'أُرسل ' + n + ' من ' + links.length;
        btn.disabled = n >= links.length;
        btn.textContent = n >= links.length ? '✓ أُرسلت كل الرسائل' : '▶️ إرسال التالي (' + (n + 1) + ' من ' + links.length + ')';
      }
      function mark(a) {
        var id = waId(a.href); if (sent[id]) return;
        sent[id] = rNow().toTimeString().slice(0, 5); paint();
        if (iso) api('waMark', { date: iso, id: id }).catch(function () {});
      }
      links.forEach(function (a) { a.addEventListener('click', function () { mark(a); }); });
      btn.onclick = function () {
        var a = links.filter(function (x) { return !sent[waId(x.href)]; })[0]; if (!a) return;
        waGo(a.href); mark(a);
        var tr = a.closest('tr'); if (tr) tr.scrollIntoView({ block: 'center', behavior: 'smooth' });
      };
      paint();
      if (iso) api('waSent', { date: iso }).then(function (r) { Object.keys(r.sent || {}).forEach(function (k) { sent[k] = r.sent[k]; }); paint(); }).catch(function () {});
    }
    function waInto(v, sec, d) {
      if (!(v._det >= 0)) return false;
      var tb = $app.querySelector('table.sheet[data-si="' + v._det + '"]'); if (!tb) return false;
      // في قائمة «اليوم» يأتي الاسم بصيغة «10A - اسم الطالب»
      var nm = function (x) { return String(x || '').replace(/^\s*\d+[A-Za-z]?\s*[-–]\s*/, '').replace(/\s+/g, ' ').trim(); };
      var hs = sec.header.map(function (x) { return txt(x.t); }), si = hs.indexOf('الطالب'), ws = [];
      hs.forEach(function (t, i) { if (/^واتساب/.test(t)) ws.push(i); });
      if (si < 0 || !ws.length) return false;
      var map = {};
      sec.rows.forEach(function (r) {
        var b = ws.map(function (i) { return r.cells[i]; }).filter(function (c) { return c && typeof c === 'object'; });
        if (b.length) map[nm(txt(r.cells[si]))] = b;
      });
      var trs = Array.prototype.slice.call(tb.querySelectorAll('tbody tr.data'));
      var hit = trs.filter(function (tr) { var td = tr.children[v._detStu]; return td && map[nm(td.textContent)]; });
      if (!hit.length) return false;
      var th = document.createElement('th'); th.textContent = '📲 إشعار ولي الأمر'; tb.querySelector('thead tr').appendChild(th);
      tb.querySelectorAll('tbody tr').forEach(function (tr) {
        var td = document.createElement('td'); td.setAttribute('data-label', 'إشعار ولي الأمر');
        var c = tr.classList.contains('data') && tr.children[v._detStu] ? map[nm(tr.children[v._detStu].textContent)] : null;
        if (c) td.innerHTML = c.map(function (x) { return cellHtml(x, ''); }).join(' '); else td.className = 'empty';
        tr.appendChild(td);
      });
      var wrap = tb.closest('.tablewrap'); waTrack(tb.querySelectorAll('a[href*="wa.me/"]'), wrap && wrap.previousElementSibling, d);
      return true;
    }
    // تصفية الصفوف: البحث + اليوم المختار
    function applyFilter() {
      var q = document.getElementById('q'), fs = document.getElementById('fsel');
      var s = q ? q.value.trim() : '', d = fs ? fs.value : '';
      var shown = 0, all = $app.querySelectorAll('tr.data');
      all.forEach(function (tr) {
        var on = (!s || tr.textContent.indexOf(s) >= 0) && (!d || !tr.hasAttribute('data-d') || tr.getAttribute('data-d') === d);
        tr.style.display = on ? '' : 'none'; if (on) shown++;
      });
      $app.querySelectorAll('table.sheet').forEach(function (tb) {
        var n = 0; tb.querySelectorAll('tr.data').forEach(function (tr) { if (tr.style.display !== 'none') n++; });
        var w = tb.parentNode.previousElementSibling, c = w && w.querySelector('.tc'); if (c) c.textContent = n;
      });
      var nr = document.getElementById('nores');
      if (nr) { nr.textContent = d && !s ? 'لا توجد سجلات في هذا اليوم' : 'لا توجد نتائج لهذا البحث في هذه اللوحة'; nr.classList.toggle('hidden', (!s && !d) || shown > 0 || !all.length); }
      if (key === 'beh_cases') { var bl = document.getElementById('behdl'); if (!bl && nr) { bl = document.createElement('div'); bl.id = 'behdl'; bl.style.margin = '8px 0'; nr.parentNode.insertBefore(bl, nr.nextSibling); } if (bl) { bl.innerHTML = '<div class="muted" style="font-size:13px">هذه اللوحة تعرض الحالات المفتوحة فقط؛ الحالة تختفي منها عند إغلاقها.</div><a class="btn small" href="#/behday" id="behdla">📚 كل حالات ' + (d ? 'يوم ' + esc(d) : 'اليوم') + ' (المفتوحة والمغلقة)</a>'; document.getElementById('behdla').onclick = function () { set('behday', d || todayISO()); }; } }
    }
    function filterBar(v) {
      var counts = {}, any = false;
      v.sections.forEach(function (sec) {
        if (sec.type !== 'table') return; var di = dateCol(sec); if (di < 0) return; any = true;
        sec.rows.forEach(function (r) { var d = toISO(txt(r.cells[di])); if (d) counts[d] = (counts[d] || 0) + 1; });
      });
      if (!any) return '';
      var opts = schoolDays(30); Object.keys(counts).forEach(function (d) { if (opts.indexOf(d) < 0) opts.push(d); });
      opts.sort().reverse();
      return '<div class="datebar"><label for="fsel">📅 عرض سجلات يوم</label><select id="fsel"><option value="">كل الأيام</option>' +
        opts.map(function (d) { return '<option value="' + d + '">' + dayLabel(d) + (counts[d] ? '  (' + counts[d] + ')' : '') + '</option>'; }).join('') + '</select></div>';
    }
    var DAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
    function dayLabel(s) { var p = s.split('-'), x = new Date(+p[0], +p[1] - 1, +p[2]); return DAYS[x.getDay()] + '  ' + p[0] + '/' + p[1] + '/' + p[2]; }
    function schoolDays(n) {
      var out = [], t = rNow();
      for (var k = 0; out.length < n && k < n * 2; k++) {
        var x = new Date(t.getFullYear(), t.getMonth(), t.getDate() - k);
        if (x.getDay() === 5 || x.getDay() === 6) continue;
        out.push(x.getFullYear() + '-' + ('0' + (x.getMonth() + 1)).slice(-2) + '-' + ('0' + x.getDate()).slice(-2));
      }
      return out;
    }
    // لوحة «رصد المخالفات»: المساءلات المفتوحة (بلا قرار) أولاً ثم المغلقة، مع بقاء الأحدث في الأعلى داخل كل جزء
    function violSplit(sec) {
      if (sec.type !== 'table' || !sec.rows) return false;
      var hs = sec.header.map(function (x) { return txt(x.t); }), si = hs.indexOf('الحالة');
      if (si < 0) return false;
      var closed = function (r) { return /مغلق|✅/.test(txt(r.cells[si])); };
      var op = sec.rows.filter(function (r) { return !closed(r); }), cl = sec.rows.filter(closed);
      sec.rows = op.concat(cl); sec._open = op.length;
      return true;
    }
    function tableHtml(sec, si, from, to) {
      var heads = sec.header.map(function (h) { return txt(h.t); });
      var di = dateCol(sec), rg = from != null;
      var html = '<div class="tcount"><span class="tc">' + (rg ? to - from : sec.rows.length) + '</span> سجل</div><div class="tablewrap pro"><table class="sheet pro" data-si="' + si + '"><thead><tr>' + (sec.edit ? '<th>إجراء</th>' : '') +
        heads.map(function (h) { return '<th>' + esc(h) + '</th>'; }).join('') + '</tr></thead><tbody>';
      if (!sec.rows.length) html += '<tr><td colspan="' + (heads.length + 1) + '" class="emptyrow">لا توجد سجلات حالياً ✓</td></tr>';
      sec.rows.forEach(function (r, ri) {
        if (rg && (ri < from || ri >= to)) return;
        html += '<tr class="data"' + (di >= 0 ? ' data-d="' + esc(toISO(txt(r.cells[di]))) + '"' : '') + '>' + (sec.edit ? '<td class="act"><button class="btn small" data-edit="' + si + ':' + ri + '">✏️ قرار / تعديل</button>' + (key === 'tch_viol' ? ' <button class="btn small ghost" data-doc="' + si + ':' + ri + '">📄 النموذج</button>' : '') + '</td>' : '') + r.cells.map(function (c, ci) {
          var t = txt(c);
          return '<td data-label="' + esc(heads[ci]) + '"' + (t === '' ? ' class="empty"' : '') + '>' + cellHtml(c, heads[ci]) + '</td>';
        }).join('') + '</tr>';
      });
      return html + '</tbody></table></div>';
    }
    // ---------- تقارير الطالب (بنفس شكل التقرير في الملف) ----------
    function repTable(s) {
      var heads = s.header.map(function (x) { return txt(x.t); });
      var rows = s.rows.filter(function (r) { return r.cells.some(function (c) { return txt(c).trim() !== ''; }); });
      var keep = heads.map(function (hh, i) { return hh.trim() !== '' || rows.some(function (r) { return txt(r.cells[i]).trim() !== ''; }); });
      var idx = []; keep.forEach(function (k, i) { if (k) idx.push(i); });
      if (!idx.length) return '';
      var kv = heads.length && /:$|^اسم الطالب/.test(heads[0].trim());
      if (kv) { // بيانات الطالب: أزواج (البيان ← القيمة) أسهل قراءة على الجوال
        var pairs = '';
        [heads].concat(rows.map(function (r) { return r.cells.map(txt); })).forEach(function (cells) {
          var ne = cells.map(function (x) { return String(x).trim(); }).filter(String);
          for (var q = 0; q < ne.length; q += 2) pairs += '<div><span>' + esc(ne[q].replace(/:$/, '')) + '</span><b>' + esc(ne[q + 1] || '') + '</b></div>';
        });
        return '<div class="kvgrid">' + pairs + '</div>';
      }
      var out = '<div class="repwrap"><table class="rept' + (kv ? ' kv' : '') + '"><thead><tr>' + idx.map(function (i) { return '<th>' + esc(heads[i]) + '</th>'; }).join('') + '</tr></thead><tbody>';
      rows.forEach(function (r) { out += '<tr>' + idx.map(function (i) { return '<td>' + cellHtml(r.cells[i], heads[i]) + '</td>'; }).join('') + '</tr>'; });
      return out + '</tbody></table></div>';
    }
    function drawReport(v) {
      V = v;
      var p = v.pick, secs = v.sections, ti = -1;
      secs.forEach(function (s, i) { if (ti < 0 && s.type === 'text' && /تقرير/.test(s.text)) ti = i; });
      var conf = secs.some(function (s) { return s.type === 'text' && /CONFIDENTIAL|سري للغاية/.test(s.text); });
      var body = '', sub = true;
      for (var i = ti + 1; i < secs.length; i++) {
        var s = secs[i];
        if (s.type !== 'text') { body += repTable(s); continue; }
        var t = s.text;
        if (/^الطالب:/.test(t)) continue;
        if (sub) { sub = false; if (!/^(أولاً|ثانياً)/.test(t)) { body += '<div class="repsub">' + esc(t) + '</div>'; continue; } }
        if (/^(أولاً|ثانياً|ثالثاً|رابعاً|خامساً|سادساً|سابعاً|ثامناً)/.test(t)) { body += '<div class="repbar">' + esc(t) + '</div>'; continue; }
        var nx = secs[i + 1];
        if (/\s·\s/.test(t) && nx && nx.type === 'text' && /\/\s*100/.test(nx.text)) {
          var L = t.split(/\s+·\s+/), S = nx.text.split(/\s+·\s+/), n2 = secs[i + 2], St = (n2 && n2.type === 'text' && !/^(أولاً|ثانياً|ثالثاً|رابعاً)/.test(n2.text)) ? n2.text.split(/\s+·\s+/) : [];
          body += '<div class="scores">' + L.map(function (l, k) { return '<div><span>' + esc(l) + '</span><b dir="ltr">' + esc(S[k] || '') + '</b><small>' + esc(St[k] || '') + '</small></div>'; }).join('') + '</div>';
          i += St.length ? 2 : 1; continue;
        }
        body += '<p class="repnote">' + esc(t) + '</p>';
      }
      var html = back + '<div class="vtools rtools"><button class="btn small ghost" id="ref">↻ تحديث</button>' +
        (meta.url ? '<a class="btn small ghost" target="_blank" rel="noopener" href="' + safeUrl(meta.url) + '">فتح الملف</a>' : '') + '</div>' +
        '<div class="reppick"><label for="pk">👤 ' + esc(p.label) + '</label><input id="pk" list="pkl" value="' + esc(p.value) + '" placeholder="اكتب اسم الطالب أو الصف…" autocomplete="off">' +
        '<datalist id="pkl">' + p.options.map(function (o) { return '<option value="' + esc(o) + '">'; }).join('') + '</datalist><button class="btn small" id="pkgo">عرض التقرير</button></div>' +
        (p.send ? '<button class="btn wa repsend" id="repsend">📲 إرسال التقرير لولي الأمر (PDF عبر واتساب)</button>' : '') +
        '<div class="rep"><div class="rephead"><img src="icons/icon-512.png" alt=""><div><b>مدارس الأمجاد العالمية</b><span>AL-AMJAD INTERNATIONAL SCHOOLS</span><i>Learning for the life</i></div>' +
        (conf ? '<em class="conf">سري للغاية<br>CONFIDENTIAL</em>' : '') + '</div>' +
        '<div class="reptitle">' + esc(ti >= 0 ? secs[ti].text : v.title) + '</div>' + body + '</div>' +
        '<div class="muted small">آخر تحديث: ' + esc(fmtTime(v.updatedAt)) + '</div>';
      h(html);
      document.getElementById('ref').onclick = load;
      var pk = document.getElementById('pk'), go = document.getElementById('pkgo');
      function pickNow() {
        var val = pk.value.trim();
        if (p.options.indexOf(val) < 0) { toast('اختر الطالب من القائمة'); return; }
        if (val === p.value) return;
        go.disabled = true; go.textContent = 'جارٍ التحميل…';
        api('pick', { viewKey: key, value: val }, 60000).then(function () { load(); })
          .catch(function (e) { go.disabled = false; go.textContent = 'عرض التقرير'; if (e.auth) return logout(true); toast(e.net ? 'تعذر الاتصال' : e.message); });
      }
      go.onclick = pickNow;
      pk.onchange = function () { if (p.options.indexOf(pk.value.trim()) >= 0) pickNow(); };
      pk.onkeydown = function (e) { if (e.key === 'Enter') pickNow(); };
      var sb = document.getElementById('repsend');
      if (sb) sb.onclick = function () {
        sb.disabled = true; sb.textContent = 'جارٍ تجهيز ملف PDF… (حتى 30 ثانية)';
        api('reportPdf', { value: p.value }, 120000).then(function (r) {
          sb.disabled = false; sb.textContent = '📲 إرسال التقرير لولي الأمر (PDF عبر واتساب)';
          var ov = document.createElement('div'); ov.className = 'overlay';
          ov.innerHTML = '<div class="sheetbox" role="dialog" aria-modal="true"><div class="sheethead"><b>✓ تقرير ' + esc(r.student || p.value) + ' جاهز</b><button class="x" id="rcl" aria-label="إغلاق">✕</button></div>' +
            '<div class="sheetbody"><p>تُفتح رسالة واتساب جاهزة لولي الأمر وفيها رابط ملف PDF، راجعها ثم اضغط إرسال.</p>' +
            (r.wa ? '<a class="btn wa" href="' + safeUrl(r.wa) + '" target="_blank" rel="noopener">📲 إرسال لولي الأمر (واتساب)</a>' : '<div class="warnbox">لا يوجد رقم لولي الأمر في الملف</div>') +
            '<a class="btn ghost" href="' + safeUrl(r.pdf) + '" target="_blank" rel="noopener">📄 فتح ملف PDF</a></div>' +
            '<div class="actions"><button class="btn ghost" id="rln">إغلاق</button></div></div>';
          document.body.appendChild(ov);
          var close = function () { ov.remove(); };
          ov.onclick = function (e) { if (e.target === ov) close(); };
          document.getElementById('rcl').onclick = close; document.getElementById('rln').onclick = close;
        }).catch(function (e) {
          sb.disabled = false; sb.textContent = '📲 إرسال التقرير لولي الأمر (PDF عبر واتساب)';
          if (e.auth) return logout(true); toast(e.net ? 'تعذر الاتصال، حاول مرة أخرى' : e.message);
        });
      };
    }
    // المساءلات والقرارات والحالات المحوّلة للوكيل والموجه: الأحدث في الأعلى والأقدم في الأسفل
    var NEWFIRST = { tch_viol: 1, beh_cases: 1, beh_couns: 1 };
    function newFirst(sec) {
      if (sec.type !== 'table' || !sec.rows || sec.rows.length < 2) return;
      var hs = sec.header.map(function (x) { return txt(x.t); }), di = dateCol(sec), ni = -1;
      hs.forEach(function (t, i) { if (ni < 0 && /^(رقم|م|الرقم|رقم المساءلة|رقم الحالة)$/.test(t.trim())) ni = i; });
      var num = function (r) { var m = ni >= 0 ? txt(r.cells[ni]).match(/\d+/) : null; return m ? +m[0] : -1; };
      sec.rows.forEach(function (r, i) { r._o = i; });
      sec.rows.sort(function (a, b) {
        var da = di >= 0 ? toISO(txt(a.cells[di])) : '', db = di >= 0 ? toISO(txt(b.cells[di])) : '';
        if (da !== db) return da && db ? (da < db ? 1 : -1) : (da ? -1 : 1);
        var na = num(a), nb = num(b); if (na !== nb) return nb - na;
        return (+b.r || b._o) - (+a.r || a._o);
      });
    }
    function draw(v) {
      if (v.pick) return drawReport(v);
      V = v;
      v.sections.forEach(waFix);
      if (NEWFIRST[key]) v.sections.forEach(newFirst);
      v._det = -1; // جدول «تفصيل الغائبين والمتأخرين» في التقرير اليومي: يُضاف إليه زر الإرسال لكل طالب
      if (key === 'abs_daily') v.sections.forEach(function (sec, si) {
        if (v._det >= 0 || sec.type !== 'table') return;
        var hs = sec.header.map(function (x) { return txt(x.t); }), k = hs.indexOf('الطالب');
        if (k >= 0 && hs.some(function (t) { return /الحالة/.test(t); })) { v._det = si; v._detStu = k + (sec.edit ? 1 : 0); }
      });
      var texts = [], body = '';
      v.sections.forEach(function (sec, si) {
        if (sec.type === 'text') { if (body) body += '<h2 class="sub">' + esc(sec.text) + '</h2>'; else texts.push(sec.text); return; }
        if (!sec.rows.length && sec.header.length <= 4) { body += '<div class="infoline">' + sec.header.map(function (h) { return esc(h.t); }).join(' ') + '</div>'; return; }
        if (sec.rows.length === 1 && !sec.edit && sec.header.length <= 12) { body += kpiTiles(sec); return; }
        if (key === 'tch_viol' && violSplit(sec)) {
          var nO = sec._open;
          body += '<h2 class="sub" style="color:#b9770e">⏳ مساءلات لم يُتخذ فيها قرار (' + nO + ')</h2>' +
            (nO ? tableHtml(sec, si, 0, nO) : '<div class="infoline">لا توجد مساءلات بانتظار القرار ✓</div>') +
            '<h2 class="sub" style="color:var(--green);margin-top:22px">✅ مساءلات مغلقة (' + (sec.rows.length - nO) + ')</h2>' +
            (sec.rows.length > nO ? tableHtml(sec, si, nO, sec.rows.length) : '<div class="infoline">لا توجد مساءلات مغلقة بعد</div>');
          return;
        }
        body += tableHtml(sec, si);
      });
      if (v.date) {
        texts = texts.filter(function (t) { return !/التاريخ/.test(t); });
        body = body.replace(/<div class="infoline">[^<]*التاريخ[^<]*<\/div>/g, '');
      }
      var lead = texts.shift();
      var ab = ABS_IN[key] && hasView('abs_today') ? '<div id="absbox"></div>' : '';
      var html = back + '<div class="vhead"><div><h1>' + esc(v.title) + '</h1>' + (lead ? '<div class="lead">' + esc(lead) + '</div>' : '') + '</div>' +
        '<div class="vtools"><button class="btn small ghost" id="ref">↻ تحديث</button>' +
        (meta.url ? '<a class="btn small ghost" target="_blank" rel="noopener" href="' + safeUrl(meta.url) + '">فتح الملف</a>' : '') + '</div></div>' +
        (texts.length ? '<details class="hint"><summary>ℹ️ طريقة الاستخدام</summary>' + texts.map(function (t) { return '<p>' + esc(t) + '</p>'; }).join('') + '</details>' : '') +
        (v.date ? dateBar(v.date) : filterBar(v)) +
        '<div class="toolbar"><input type="search" id="q" placeholder="🔎 ابحث في هذه اللوحة باسم طالب أو معلم…"></div><div id="nores" class="warnbox hidden">لا توجد نتائج لهذا البحث في هذه اللوحة</div>' +
        '<div class="muted small">آخر تحديث: ' + esc(fmtTime(v.updatedAt)) + '</div>' +
        (key === 'beh_dash' ? ab : '') + body + (key !== 'beh_dash' ? ab : ''); // في «لوحة المتابعة» قائمة الإرسال أعلى اللوحة
      h(html);
      absBox(v);
      var q = document.getElementById('q');
      q.oninput = applyFilter;
      var fs = document.getElementById('fsel'); if (fs) fs.onchange = applyFilter;
      document.getElementById('ref').onclick = function () {
        var b = this; b.disabled = true; b.textContent = '⏳ جارٍ التحديث…'; refreshing = true; load();
      };
      var ds = document.getElementById('dsel');
      if (ds) ds.onchange = function () {
        ds.disabled = true; toast('جارٍ تغيير التاريخ…');
        // لوحات الغياب كلها تتبع التاريخ نفسه (التقرير اليومي + اليوم + المعلمون اليوم)
        var ks = [key]; ['abs_daily', 'abs_today'].forEach(function (k) { if (k !== key && !(k === 'abs_today' && key === 'abs_teach') && hasView(k)) ks.push(k); });
        ks.reduce(function (p, k) { return p.then(function () { return api('setDate', { viewKey: k, date: ds.value }, 60000); }); }, Promise.resolve()).then(function () { load(); })
          .catch(function (e) { ds.disabled = false; if (e.auth) return logout(true); toast(e.net ? 'تعذر الاتصال' : e.message); });
      };
      $app.querySelectorAll('[data-doc]').forEach(function (b) {
        b.onclick = function () { var p = b.dataset.doc.split(':'); openViolDoc(v.sections[+p[0]], v.sections[+p[0]].rows[+p[1]]); };
      });
      $app.querySelectorAll('[data-edit]').forEach(function (b) {
        b.onclick = function () { var p = b.dataset.edit.split(':'); openEditor(v.sections[+p[0]], v.sections[+p[0]].rows[+p[1]]); };
      });
    }
    function dateBar(d) {
      var days = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
      var iso = function (x) { return x.getFullYear() + '-' + ('0' + (x.getMonth() + 1)).slice(-2) + '-' + ('0' + x.getDate()).slice(-2); };
      var lab = function (s) { var p = s.split('-'), x = new Date(+p[0], +p[1] - 1, +p[2]); return days[x.getDay()] + '  ' + p[0] + '/' + p[1] + '/' + p[2]; };
      var opts = [], seen = {}, t = rNow();
      for (var k = 0; opts.length < 30 && k < 60; k++) {
        var x = new Date(t.getFullYear(), t.getMonth(), t.getDate() - k);
        if (x.getDay() === 5 || x.getDay() === 6) continue;
        var s = iso(x); seen[s] = 1; opts.push(s);
      }
      if (d.value && !seen[d.value]) opts.unshift(d.value);
      return '<div class="datebar"><label for="dsel">📅 تاريخ التقرير</label><select id="dsel"><option value="today"' + (d.auto ? ' selected' : '') + '>آخر يوم دراسي (تلقائي)</option>' +
        opts.map(function (s) { return '<option value="' + s + '"' + (!d.auto && s === d.value ? ' selected' : '') + '>' + lab(s) + '</option>'; }).join('') + '</select></div>';
    }
    function toISO(t) { var m = String(t).match(/(\d{4})[\/-](\d{1,2})[\/-](\d{1,2})/); return m ? m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2) : ''; }
    // ---------- التواصل: واتساب ولي الأمر / بريد المعلم ----------
    function contactsOf(row) {
      var c = { wa: '', waLink: '', mailTo: '', mailCc: '', mailLink: '' };
      row.cells.forEach(function (x) {
        if (!x || typeof x !== 'object' || !x.l) return;
        var m = /wa\.me\/(\d+)/.exec(x.l); if (m) { c.wa = m[1]; c.waLink = x.l; }
        if (/mail\.google\.com|^mailto:/.test(x.l)) {
          c.mailLink = x.l;
          try { var q = new URL(x.l).searchParams; c.mailTo = q.get('to') || ''; c.mailCc = q.get('cc') || ''; } catch (e) {}
        }
      });
      return c;
    }
    function colVal(sec, row, re) {
      for (var i = 0; i < sec.header.length; i++) if (re.test(txt(sec.header[i].t))) return txt(row.cells[i]);
      return '';
    }
    function clean(d) { return String(d || '').replace(/^[^\u0600-\u06FFA-Za-z0-9]+/, '').trim(); }
    function decisionMessages(sec, row, values) {
      var dec = '', note = '';
      Object.keys(values).forEach(function (k) {
        if (/القرار ▼|قرار الموجه|③ القرار/.test(k)) dec = values[k];
        if (/ملاحظ/.test(k)) note = values[k];
      });
      if (!dec) return null;
      var c = contactsOf(row), out = { wa: '', mail: '' };
      var sign = key === 'tch_viol' ? 'وكالة شؤون المعلمين' : 'وكالة شؤون الطلاب';
      sign += ' – مدارس الأمجاد العالمية (قسم البنين)';
      if (c.wa && key !== 'tch_viol') {
        var st = colVal(sec, row, /^الطالب$/), cl = colVal(sec, row, /^الصف$/);
        var t = 'السلام عليكم ورحمة الله وبركاته\nولي أمر الطالب/ ' + st + (cl ? ' (' + cl + ')' : '') +
          '\nنفيدكم بأنه تم اتخاذ الإجراء التالي بخصوص ابنكم: «' + clean(dec) + '»';
        if (note) t += '\nملاحظة: ' + note;
        if (/استدعاء/.test(dec)) t += '\nنأمل التكرم بالحضور إلى المدرسة في أقرب وقت لمقابلة وكيل شؤون الطلاب.';
        else if (/إحالة/.test(dec)) t += '\nسيتواصل معكم الموجه الطلابي لمتابعة الحالة.';
        t += '\nشاكرين تعاونكم\n' + sign;
        t += '\n\n━━━━━━━━━━\nDear Parent of: ' + st + (cl ? ' (' + cl + ')' : '') + '\nWe would like to inform you that the following action has been taken regarding your son: «' + clean(dec) + '»';
        if (note) t += '\nNote: ' + note;
        if (/استدعاء/.test(dec)) t += '\nWe kindly request you to visit the school as soon as possible to meet the Student Affairs Vice Principal.';
        else if (/إحالة/.test(dec)) t += '\nThe student counselor will contact you to follow up on the case.';
        t += '\nThank you for your cooperation.\nStudent Affairs – Al-Amjad International Schools (Boys Section)';
        out.wa = 'https://wa.me/' + c.wa + '?text=' + encodeURIComponent(t);
      }
      if (c.mailTo && key === 'tch_viol') {
        var tch = colVal(sec, row, /^المعلم$/), no = colVal(sec, row, /^رقم$/);
        var body = 'المكرم الأستاذ/ ' + tch + '   المحترم\nالسلام عليكم ورحمة الله وبركاته،\n\n' +
          'بالإشارة إلى المساءلة الإدارية رقم ' + no + '، نفيدكم بأن الإدارة قررت ما يلي: «' + clean(dec) + '»' +
          (note ? '\nملاحظة: ' + note : '') + '\n\nشاكرين تعاونكم،\n' + sign;
        out.mail = 'https://mail.google.com/mail/?view=cm&fs=1&to=' + encodeURIComponent(c.mailTo) +
          (c.mailCc ? '&cc=' + encodeURIComponent(c.mailCc) : '') +
          '&su=' + encodeURIComponent('قرار بشأن المساءلة رقم ' + no + ' – الأستاذ ' + tch) + '&body=' + encodeURIComponent(body);
      }
      return (out.wa || out.mail) ? out : null;
    }
    function contactBar(row) {
      var c = contactsOf(row), b = '';
      if (c.waLink) b += '<a class="btn small wa" href="' + safeUrl(c.waLink) + '" target="_blank" rel="noopener">📲 واتساب ولي الأمر</a>';
      if (c.mailLink) b += '<a class="btn small ghost" href="' + safeUrl(c.mailLink) + '" target="_blank" rel="noopener">📧 إرسال المساءلة للمعلم</a>';
      return b ? '<div class="contactbar"><span class="muted small">تواصل:</span>' + b + '</div>' : '';
    }

    function followUp(msgs, onDoc) {
      var ov = document.createElement('div'); ov.className = 'overlay';
      ov.innerHTML = '<div class="sheetbox" role="dialog" aria-modal="true"><div class="sheethead"><b>✓ تم حفظ القرار</b><button class="x" id="fcl" aria-label="إغلاق">✕</button></div>' +
        '<div class="sheetbody">' + (msgs.wa || msgs.mail ? '<p>هل تريد إبلاغ ' + (msgs.mail ? 'المعلم' : 'ولي الأمر') + ' بالقرار الآن؟ تُفتح الرسالة جاهزة، وتراجعها ثم تضغط إرسال.</p>' : '') +
        (msgs.wa ? '<a class="btn wa" href="' + safeUrl(msgs.wa) + '" target="_blank" rel="noopener">📲 إرسال القرار لولي الأمر (واتساب)</a>' : '') +
        (msgs.mail ? '<a class="btn" href="' + safeUrl(msgs.mail) + '" target="_blank" rel="noopener">📧 إرسال القرار للمعلم (بريد)</a>' : '') +
        (onDoc ? '<button class="btn ghost" id="fdoc">📄 نموذج المساءلة بعد القرار (طباعة / PDF)</button>' : '') +
        '</div><div class="actions"><button class="btn ghost" id="fln">لاحقاً</button></div></div>';
      document.body.appendChild(ov);
      if (onDoc) document.getElementById('fdoc').onclick = function () { ov.remove(); onDoc(); };
      var close = function () { ov.remove(); };
      ov.onclick = function (e) { if (e.target === ov) close(); };
      document.getElementById('fcl').onclick = close; document.getElementById('fln').onclick = close;
      Array.prototype.forEach.call(ov.querySelectorAll('a.btn'), function (a) { a.addEventListener('click', function () { setTimeout(close, 300); }); });
    }

    function openEditor(sec, row) {
      var heads = sec.header.map(function (h) { return txt(h.t); });
      var editIdx = sec.edit.map(function (e) { return e.i; });
      var info = heads.map(function (h, i) {
        var t = txt(row.cells[i]); if (!t || editIdx.indexOf(i) >= 0 || typeof row.cells[i] === 'object') return '';
        return '<div class="kv"><span>' + esc(h) + '</span><b>' + esc(t) + '</b></div>';
      }).join('');
      var fields = sec.edit.map(function (e, n) {
        var cur = txt(row.cells[e.i]), id = 'ef' + n, f;
        if (e.type === 'list') {
          f = '<select id="' + id + '"><option value="">— اختر —</option>' + (e.options || []).map(function (o) { return '<option' + (o === cur ? ' selected' : '') + '>' + esc(o) + '</option>'; }).join('') +
            (cur && (e.options || []).indexOf(cur) < 0 ? '<option selected>' + esc(cur) + '</option>' : '') + '</select>';
        } else if (e.type === 'date') {
          f = '<input type="date" id="' + id + '" value="' + esc(toISO(cur)) + '">';
        } else {
          f = '<textarea id="' + id + '" rows="3">' + esc(cur) + '</textarea>';
        }
        return '<div class="item"><label class="q">' + esc(e.name.replace(/[▼③]/g, '').trim()) + (e.trigger ? ' <span class="chip warn">قرار</span>' : '') + '</label>' + f + '</div>';
      }).join('');
      var ov = document.createElement('div'); ov.className = 'overlay';
      ov.innerHTML = '<div class="sheetbox" role="dialog" aria-modal="true"><div class="sheethead"><b>اتخاذ قرار / تعديل</b><button class="x" id="ecl" aria-label="إغلاق">✕</button></div>' +
        '<div class="sheetbody">' + contactBar(row) + (key === 'tch_viol' ? '<button class="btn small ghost" id="edoc" style="margin:0 0 8px">📄 نموذج المساءلة (طباعة / PDF)</button>' : '') + '<div class="kvs">' + info + '</div>' + fields +
        '<div class="muted small">يُحفظ مباشرة في الملف، ويُنفَّذ القرار تلقائياً كما لو اخترته من الشيت.</div><div id="eerr"></div></div>' +
        '<div class="actions"><button class="btn ghost" id="ecn">إلغاء</button><button class="btn green" id="esv">حفظ ✓</button></div></div>';
      document.body.appendChild(ov);
      var close = function () { ov.remove(); };
      ov.onclick = function (e) { if (e.target === ov) close(); };
      document.getElementById('ecl').onclick = close; document.getElementById('ecn').onclick = close;
      var edoc = document.getElementById('edoc'); if (edoc) edoc.onclick = function () { close(); openViolDoc(sec, row); };
      var sv = document.getElementById('esv');
      sv.onclick = function () {
        var values = {}, n = 0;
        sec.edit.forEach(function (e, k) {
          var el = document.getElementById('ef' + k), val = el.value.trim(), cur = txt(row.cells[e.i]);
          var same = e.type === 'date' ? val === toISO(cur) : val === cur;
          if (!same) { values[e.name] = val; n++; }
        });
        if (!n) { close(); return; }
        sv.disabled = true; sv.textContent = 'جارٍ الحفظ…';
        api('edit', { viewKey: key, row: row.r, key: row.key, values: values }, 60000).then(function () {
          close(); toast('✓ تم الحفظ في الملف'); load();
          // نسخة من الصف بعد القرار، لطباعة النموذج مكتملاً مباشرة
          var row2 = { r: row.r, key: row.key, cells: row.cells.slice() };
          sec.edit.forEach(function (e) { if (values.hasOwnProperty(e.name)) row2.cells[e.i] = values[e.name]; });
          var msgs = decisionMessages(sec, row, values);
          if (msgs || key === 'tch_viol') followUp(msgs || {}, key === 'tch_viol' ? function () { openViolDoc(sec, row2); } : null);
        }).catch(function (e) {
          if (e.auth) { close(); return logout(true); }
          sv.disabled = false; sv.textContent = 'حفظ ✓';
          document.getElementById('eerr').innerHTML = '<div class="err">' + esc(e.net ? 'تعذر الاتصال، حاول مرة أخرى' : e.message) + '</div>';
        });
      };
    }
    function load() {
      if (!V) h(back + '<div class="loading">جارٍ تحميل «' + esc(meta.title) + '»…</div>');
      api('view', { viewKey: key }).then(function (j) {
        draw(j.view);
        if (refreshing) { refreshing = false; toast('✓ تم التحديث – ' + fmtTime(j.view.updatedAt)); }
      })
        .catch(function (e) {
          if (e.auth) return logout(true);
          h(back + '<div class="err">' + esc(e.net ? 'تعذر الاتصال بالإنترنت' : e.message) + '</div><button class="btn" id="r">إعادة المحاولة</button>');
          document.getElementById('r').onclick = load;
        });
    }
    load();
  }

  // ---------- الزيارات الصفية وتقييم أداء المعلمين ----------
  var VS = { month: '', data: null };
  function visCss() {
    if (document.getElementById('visCss')) return;
    var st = document.createElement('style'); st.id = 'visCss';
    st.textContent = '.vday{margin:14px 0 6px;font-weight:800;color:var(--blue-d)}.vday.today{color:var(--green-d)}' +
      '.vcard{background:#fff;border:1px solid var(--line);border-inline-start:5px solid var(--blue);border-radius:12px;padding:10px 12px;margin:6px 0}' +
      '.vcard.done{border-right-color:var(--green)}.vcard.draft{border-right-color:#e6a817}' +
      '.vrow{display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap}.vt{font-weight:800}.vm{color:var(--muted);font-size:14px}' +
      '.vbtns{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}' +
      '.vtabs{display:flex;gap:6px;margin:10px 0}.vtabs .btn{flex:1}' +
      '.vdom{margin:16px 0 6px;padding:6px 10px;background:var(--green-l);border-radius:8px;font-weight:800;color:#3d6b22;display:flex;justify-content:space-between}' +
      '.vitem{padding:8px 2px 10px;border-bottom:1px solid #eef2f4}.vitem .q{font-weight:700;margin-bottom:6px;font-size:15.5px}' +
      '.vsc{display:grid;grid-template-columns:repeat(6,1fr);gap:5px}' +
      '.vsc button{border:1.5px solid var(--line);background:#fff;border-radius:9px;padding:8px 0 6px;font:inherit;font-weight:800;font-size:16px;color:var(--ink);cursor:pointer;line-height:1.1}' +
      '.vsc button small{display:block;font-size:10.5px;font-weight:600;color:var(--muted)}' +
      '.vsc button.on{color:#fff}.vsc button.on small{color:#fff}.vsc .s5.on{background:#2e8b57;border-color:#2e8b57}.vsc .s4.on{background:#8DB56B;border-color:#8DB56B}' +
      '.vsc .s3.on{background:#1A9BD7;border-color:#1A9BD7}.vsc .s2.on{background:#e67e22;border-color:#e67e22}.vsc .s1.on{background:#c0392b;border-color:#c0392b}.vsc .s0.on{background:#7f8c8d;border-color:#7f8c8d}' +
      '.vscore{position:sticky;top:84px;z-index:3;background:var(--blue);color:#fff;border-radius:12px;padding:9px 12px;font-weight:800;text-align:center;margin:8px 0;box-shadow:0 2px 6px rgba(0,0,0,.12)}' +
      '.vsum td,.vsum th{padding:7px 6px;border-bottom:1px solid #eef2f4;text-align:start;font-size:15px}.vsum{width:100%;border-collapse:collapse}' +
      '.vbox{background:#fff;border:1.5px dashed var(--blue);border-radius:12px;padding:12px;margin:8px 0}' +
      '.wsc{display:grid;grid-template-columns:repeat(3,1fr);gap:6px}.wsc button{border:1.5px solid var(--line);background:#fff;border-radius:9px;padding:9px 2px;font:inherit;font-weight:800;font-size:14px;cursor:pointer;color:var(--ink)}' +
      '.wsc .k2.on{background:#2e8b57;border-color:#2e8b57;color:#fff}.wsc .k1.on{background:#e6a817;border-color:#e6a817;color:#fff}.wsc .k0.on{background:#c0392b;border-color:#c0392b;color:#fff}' +
      '.wles{display:flex;flex-wrap:wrap;gap:6px;margin:6px 0 10px}.wles .btn{font-size:13px;padding:7px 10px}details.wp{margin:6px 0}details.wp summary{font-weight:800;cursor:pointer;padding:6px 0;color:var(--blue-d)}';
    document.head.appendChild(st);
  }
  function numScores(o) { var r = {}; Object.keys(o || {}).forEach(function (k) { var n = Number(o[k]); if (o[k] !== '' && o[k] !== null && !isNaN(n)) r[k] = n; }); return r; }
  function visPct(scores) {
    var s = 0, n = 0; Object.keys(scores || {}).forEach(function (k) { var v = +scores[k]; if (v >= 1 && v <= 5) { s += v; n++; } });
    var p = n ? Math.round(s * 1000 / (n * 5)) / 10 : '';
    return { pct: p, n: n, grade: p === '' ? '' : p >= 90 ? 'A – ممتاز' : p >= 80 ? 'B – جيد جداً' : p >= 70 ? 'C – جيد' : p >= 60 ? 'D – مقبول' : 'يحتاج خطة تطوير' };
  }
  function visChip(v) {
    var k = /أُرسلت/.test(v.st) ? 'ok' : /معتمدة/.test(v.st) ? 'ok' : /مسودة/.test(v.st) ? 'warn' : '';
    return '<span class="chip ' + k + '">' + esc(v.st || 'مجدولة') + (v.pct !== '' && v.pct != null && v.st !== 'مجدولة' ? ' · ' + v.pct + '%' : '') + '</span>';
  }
  function viewVisits(id) {
    visCss();
    if (id) return viewVisitEval(id);
    var month = VS.month || todayISO().slice(0, 7), tab = 'agenda';
    h('<button class="back" data-go="#/home">→ الرئيسية</button><h1>🗓️ الزيارات الصفية وتقييم الأداء</h1>' +
      '<div class="card"><label class="q">الشهر</label><input type="month" id="vm" value="' + month + '">' +
      '<div class="vbtns"><button class="btn" id="vplan">⚙️ إنشاء أجندة الشهر</button><button class="btn ghost" id="vadd">➕ زيارة جديدة</button></div>' +
      '<p class="help" style="margin:8px 0 0">الأجندة تضع زيارة رسمية واحدة لكل معلم في الشهر: زيارتان كحد أقصى في اليوم، بدون الحصة الأولى والأخيرة، وبعد أسبوع على الأقل. يُبلَّغ المعلم بالبريد تلقائياً قبل الزيارة بأسبوع.</p></div>' +
      '<div id="vform"></div><div id="vkpi"></div><div class="vtabs"><button class="btn small" id="t1">الأجندة</button><button class="btn small ghost" id="t2">ملخص المعلمين</button><button class="btn small ghost" id="t3">🚶 الجولة اليومية</button></div><div id="vlist"><div class="loading">جارٍ التحميل…</div></div>');
    var $l = document.getElementById('vlist');
    function load() {
      $l.innerHTML = '<div class="loading">جارٍ التحميل…</div>';
      api('visList', { month: month }).then(function (j) { VS.month = month; VS.data = j; draw(); })
        .catch(function (e) { if (e.auth) return logout(true); $l.innerHTML = '<div class="err">' + esc(e.message) + '</div>'; });
    }
    function draw() {
      var j = VS.data, c = { 'مجدولة': 0, 'مسودة': 0, 'معتمدة': 0, 'أُرسلت': 0 };
      j.visits.forEach(function (v) { c[v.st] = (c[v.st] || 0) + 1; });
      document.getElementById('vkpi').innerHTML = '<div class="kpis">' + Object.keys(c).map(function (k) { return '<div class="kpi"><b>' + c[k] + '</b><span>' + k + '</span></div>'; }).join('') + '</div>';
      document.getElementById('t1').className = 'btn small' + (tab === 'agenda' ? '' : ' ghost');
      document.getElementById('t2').className = 'btn small' + (tab === 'sum' ? '' : ' ghost');
      document.getElementById('t3').className = 'btn small' + (tab === 'walk' ? '' : ' ghost');
      if (tab === 'walk') return walkView();
      if (tab === 'sum') {
        $l.innerHTML = '<div class="card"><table class="vsum"><tr><th>المعلم</th><th>زيارات معتمدة</th><th>آخر نسبة</th><th>المتوسط</th></tr>' +
          j.summary.sort(function (a, b) { return (a.avg === '' ? 999 : a.avg) - (b.avg === '' ? 999 : b.avg); }).map(function (s) {
            return '<tr><td>' + esc(s.t) + '</td><td>' + s.n + '</td><td>' + (s.last === '' ? '—' : s.last + '%') + '</td><td>' + (s.avg === '' ? '—' : '<b>' + s.avg + '%</b>') + '</td></tr>';
          }).join('') + '</table><p class="help">مرتب من الأقل متوسطاً، ليبدأ الدعم بمن يحتاجه أكثر.</p></div>';
        return;
      }
      if (!j.visits.length) { $l.innerHTML = '<div class="warnbox">لا توجد زيارات في هذا الشهر. اضغط «إنشاء أجندة الشهر».</div>'; return; }
      var html = '', last = '', td = todayISO().replace(/-/g, '/');
      j.visits.forEach(function (v) {
        if (v.date !== last) { last = v.date; html += '<div class="vday' + (v.date === td ? ' today' : '') + '">' + esc(v.day + ' ' + v.date) + (v.date === td ? ' — اليوم' : '') + '</div>'; }
        var fin = /معتمدة|أُرسلت/.test(v.st);
        html += '<div class="vcard ' + (fin ? 'done' : v.st === 'مسودة' ? 'draft' : '') + '"><div class="vrow"><div><div class="vt">الحصة ' + v.p + ' · ' + esc(v.c) + ' · أ. ' + esc(v.t) + '</div>' +
          '<div class="vm">' + esc(v.s) + (v.by ? ' · الزائر: ' + esc(v.by) : '') + '</div>' +
          (v.notified ? '<div class="vm">📧 أُبلغ المعلم: ' + esc(String(v.notified).split(' → ')[0]) + '</div>' : (v.st === 'مجدولة' ? '<div class="vm">⏳ يُبلَّغ المعلم بالبريد قبل الزيارة بأسبوع</div>' : '')) + '</div>' + visChip(v) + '</div><div class="vbtns">' +
          '<a class="btn small' + (fin ? ' ghost' : '') + '" href="#/visits/' + esc(v.id) + '">' + (fin ? '📄 التقرير' : v.st === 'مسودة' ? '📝 إكمال التقييم' : '📝 بدء التقييم') + '</a>' +
          (fin ? '' : '<button class="btn small ghost" data-mv="' + esc(v.id) + '">↔ نقل</button><button class="btn small ghost" data-del="' + esc(v.id) + '">🗑 حذف</button>') + '</div></div>';
      });
      $l.innerHTML = html;
      $l.querySelectorAll('[data-mv]').forEach(function (b) { b.onclick = function () { var v = j.visits.filter(function (x) { return x.id === b.dataset.mv; })[0]; slotForm(v); }; });
      $l.querySelectorAll('[data-del]').forEach(function (b) {
        b.onclick = function () {
          var v = j.visits.filter(function (x) { return x.id === b.dataset.del; })[0];
          if (!confirm('حذف زيارة أ. ' + v.t + ' يوم ' + v.date + '؟')) return;
          api('visDel', { id: v.id }).then(function () { toast('تم الحذف'); load(); }).catch(function (e) { if (e.auth) return logout(true); toast(e.message); });
        };
      });
    }
    // نموذج إضافة زيارة أو نقلها: المعلم + التاريخ + حصته في ذلك اليوم
    function slotForm(v) {
      var $f = document.getElementById('vform'), teachers = (VS.data && VS.data.summary || []).map(function (s) { return s.t; }).sort(function (a, b) { return a.localeCompare(b); });
      var minD = (VS.data && VS.data.minDate) || todayISO(), d0 = v ? v.date.replace(/\//g, '-') : minD;
      $f.innerHTML = '<div class="vbox"><b>' + (v ? '↔ نقل زيارة أ. ' + esc(v.t) : '➕ زيارة جديدة') + '</b>' +
        (v ? '' : '<label class="q">المعلم</label><select id="ft"><option value="">— اختر —</option>' + teachers.map(function (t) { return '<option>' + esc(t) + '</option>'; }).join('') + '</select>') +
        '<label class="q">التاريخ <small class="vm">(أقرب موعد ' + esc(minD) + ' لإبلاغ المعلم قبل أسبوع)</small></label><input type="date" id="fd" min="' + minD + '" value="' + d0 + '"><label class="q">الحصة</label><select id="fp"><option value="">— اختر المعلم والتاريخ —</option></select>' +
        '<div class="vbtns"><button class="btn green" id="fok">حفظ</button><button class="btn ghost" id="fx">إلغاء</button></div></div>';
      window.scrollTo(0, 0);
      var who = function () { return v ? v.t : document.getElementById('ft').value; };
      var slots = function () {
        var t = who(), d = document.getElementById('fd').value, $p = document.getElementById('fp');
        if (!t || !d) return;
        $p.innerHTML = '<option value="">جارٍ التحميل…</option>';
        api('visSlots', { t: t, date: d, id: v ? v.id : '' }).then(function (j) {
          if (j.holiday) { $p.innerHTML = '<option value="">' + esc(j.day) + ' إجازة</option>'; return; }
          if (j.early) { $p.innerHTML = '<option value="">أقرب موعد ' + esc(j.minDate) + ' (إبلاغ قبل أسبوع)</option>'; return; }
          if (j.full) { $p.innerHTML = '<option value="">اكتمل الحد: زيارتان في هذا اليوم</option>'; return; }
          $p.innerHTML = j.lessons.length ? '<option value="">— اختر —</option>' + j.lessons.map(function (l) {
            if (l.no) return '<option value="" disabled>الحصة ' + l.p + ' – ' + esc(l.c) + ' (الأولى/الأخيرة لا تُزار)</option>';
            return '<option value="' + l.p + '"' + (v && v.p === l.p && v.date.replace(/\//g, '-') === d ? ' selected' : '') + '>الحصة ' + l.p + ' – ' + esc(l.c) + ' – ' + esc(l.s) + (l.busy ? ' (فيها زيارة لـ ' + esc(l.busy) + ')' : '') + '</option>';
          }).join('') : '<option value="">لا حصص له يوم ' + esc(j.day) + '</option>';
        }).catch(function (e) { $p.innerHTML = '<option value="">' + esc(e.message) + '</option>'; });
      };
      if (!v) document.getElementById('ft').onchange = slots;
      document.getElementById('fd').onchange = slots; slots();
      document.getElementById('fx').onclick = function () { $f.innerHTML = ''; };
      document.getElementById('fok').onclick = function () {
        var t = who(), d = document.getElementById('fd').value, p = document.getElementById('fp').value;
        if (!t || !d || !p) return toast('اختر المعلم والتاريخ والحصة');
        this.disabled = true;
        api(v ? 'visMove' : 'visAdd', v ? { id: v.id, date: d, p: p } : { t: t, date: d, p: p }).then(function () {
          $f.innerHTML = ''; toast('تم الحفظ ✓'); var mo = d.slice(0, 7); if (mo !== month) { month = mo; document.getElementById('vm').value = mo; } load();
        }).catch(function (e) { if (e.auth) return logout(true); toast(e.message); var fb = document.getElementById('fok'); if (fb) fb.disabled = false; });
      };
    }
    document.getElementById('vm').onchange = function () { month = this.value || month; load(); };
    document.getElementById('t1').onclick = function () { tab = 'agenda'; if (VS.data) draw(); };
    document.getElementById('t2').onclick = function () { tab = 'sum'; if (VS.data) draw(); };
    document.getElementById('t3').onclick = function () { tab = 'walk'; if (VS.data) draw(); };
    // الجولة اليومية: زيارات تجوالية قصيرة بدون إبلاغ مسبق
    var WK = { date: todayISO(), data: null };
    function walkView() {
      $l.innerHTML = '<div class="card"><label class="q">تاريخ الجولة</label><input type="date" id="wd" value="' + WK.date + '">' +
        '<p class="help" style="margin:6px 0 0">جولة قصيرة (5–10 دقائق) بدون إبلاغ مسبق. اختر من المقترح أو من حصص اليوم، وقيّم 6 بنود سريعة.</p></div><div id="wform"></div><div id="wbody"><div class="loading">جارٍ التحميل…</div></div>';
      document.getElementById('wd').onchange = function () { WK.date = this.value || WK.date; walkLoad(); };
      walkLoad();
    }
    function walkLoad() {
      var $b = document.getElementById('wbody'); if (!$b) return;
      $b.innerHTML = '<div class="loading">جارٍ التحميل…</div>';
      api('visWalk', { date: WK.date }).then(function (j) { WK.data = j; walkDraw(); })
        .catch(function (e) { if (e.auth) return logout(true); $b.innerHTML = '<div class="err">' + esc(e.message) + '</div>'; });
    }
    function walkDraw() {
      var j = WK.data, $b = document.getElementById('wbody'); if (!$b) return;
      if (j.holiday) { $b.innerHTML = '<div class="warnbox">' + esc(j.day) + ' إجازة أو عطلة نهاية الأسبوع.</div>'; return; }
      var lbtn = function (x) { return '<button class="btn small ghost" data-wp="' + x.p + '" data-wt="' + esc(x.t) + '">ح' + x.p + ' · ' + esc(x.c) + ' · ' + esc(x.t) + '</button>'; };
      var html = '';
      // جولة يدوية: يختار الزائر الفصل والحصة، ويظهر المعلم والمادة من الجدول ويمكن تغييرهما
      var nat = function (a, b) { return String(a).localeCompare(String(b), 'ar', { numeric: true }); };
      var uniq = function (a) { return a.filter(function (x, i) { return x && a.indexOf(x) === i; }); };
      var classes = uniq(j.lessons.map(function (x) { return x.c; }).concat(j.classes || [])).sort(nat);
      var tchs = uniq(j.lessons.map(function (x) { return x.t; }).concat(((VS.data && VS.data.summary) || []).map(function (x) { return x.t; }))).sort(nat);
      var maxP = Math.max.apply(null, j.lessons.map(function (x) { return +x.p || 0; }).concat([7]));
      var pOpts = ''; for (var pi = 1; pi <= maxP; pi++) pOpts += '<option value="' + pi + '">الحصة ' + pi + '</option>';
      html += '<div class="card"><b>✍️ جولة يدوية</b> <small class="vm">اختر الفصل والحصة، ويظهر المعلم من الجدول (يمكنك تغييره)</small>' +
        '<label class="q">الفصل</label><select id="wmc"><option value="">— اختر الفصل —</option>' + classes.map(function (c) { return '<option>' + esc(c) + '</option>'; }).join('') + '</select>' +
        '<label class="q">الحصة</label><select id="wmp"><option value="">— اختر الحصة —</option>' + pOpts + '</select>' +
        '<label class="q">المعلم</label><select id="wmt"><option value="">— اختر المعلم —</option>' + tchs.map(function (t) { return '<option>' + esc(t) + '</option>'; }).join('') + '</select>' +
        '<label class="q">المادة</label><input type="text" id="wms" placeholder="تظهر من الجدول، أو اكتبها">' +
        '<div class="vm" id="wmh" style="margin-top:4px"></div>' +
        '<div class="vbtns"><button class="btn" id="wmgo">متابعة للتقييم ←</button></div></div>';
      html += '<div class="card"><b>🎯 مقترح جولة ' + esc(j.day) + '</b> <small class="vm">(الأقل زيارة تجوالية مؤخراً)</small><div class="wles">' +
        (j.suggest.length ? j.suggest.map(lbtn).join('') : '<span class="vm">لا مقترحات</span>') + '</div>';
      var byP = {}; j.lessons.forEach(function (x) { (byP[x.p] = byP[x.p] || []).push(x); });
      html += Object.keys(byP).sort(function (a, b) { return a - b; }).map(function (p) {
        return '<details class="wp"><summary>الحصة ' + p + ' (' + byP[p].length + ')</summary><div class="wles">' + byP[p].map(lbtn).join('') + '</div></details>';
      }).join('') + '</div>';
      html += '<h3>✅ جولات ' + esc(j.day + ' ' + j.date) + ' (' + j.done.length + ')</h3>';
      html += j.done.length ? j.done.map(function (o) {
        return '<div class="vcard done"><div class="vrow"><div><div class="vt">الحصة ' + o.p + ' · ' + esc(o.c) + ' · أ. ' + esc(o.t) + '</div><div class="vm">' + esc(o.s) + (o.by ? ' · ' + esc(o.by) : '') + '</div>' +
          (o.str ? '<div class="vm">📝 ' + esc(o.str) + '</div>' : '') + (o.mailed ? '<div class="vm">📧 أُرسلت للمعلم</div>' : '') + '</div><span class="chip ok">' + o.pct + '%</span></div>' +
          '<div class="vbtns"><button class="btn small ghost" data-we="' + esc(o.id) + '">✏️ تعديل</button>' + (o.mailed ? '' : '<button class="btn small" data-wm="' + esc(o.id) + '">📧 إرسال الملاحظات للمعلم</button>') +
          '<button class="btn small ghost" data-wx="' + esc(o.id) + '">🗑</button></div></div>';
      }).join('') : '<p class="vm">لا توجد جولات مسجلة في هذا اليوم.</p>';
      $b.innerHTML = html;
      var $mc = document.getElementById('wmc'), $mp = document.getElementById('wmp'), $mt = document.getElementById('wmt'), $ms = document.getElementById('wms'), $mh = document.getElementById('wmh');
      var fill = function () {
        var c = $mc.value, p = +$mp.value;
        if (!c || !p) { $mh.textContent = ''; return; }
        var x = j.lessons.filter(function (l) { return l.c === c && +l.p === p; })[0];
        if (x) { $mt.value = x.t; $ms.value = x.s || ''; $mh.textContent = '✓ من الجدول: أ. ' + x.t + (x.s ? ' – ' + x.s : ''); }
        else { $mh.textContent = 'لا توجد حصة لهذا الفصل في الجدول، اختر المعلم والمادة يدوياً.'; }
      };
      $mc.onchange = fill; $mp.onchange = fill;
      document.getElementById('wmgo').onclick = function () {
        var c = $mc.value, p = +$mp.value, t = $mt.value;
        if (!c || !p || !t) return toast('اختر الفصل والحصة والمعلم');
        walkForm({ p: p, t: t, c: c, s: $ms.value.trim(), manual: true });
      };
      $b.querySelectorAll('[data-wp]').forEach(function (b) { b.onclick = function () { walkForm({ p: +b.dataset.wp, t: b.dataset.wt }); }; });
      $b.querySelectorAll('[data-we]').forEach(function (b) { b.onclick = function () { walkForm(j.done.filter(function (o) { return o.id === b.dataset.we; })[0]); }; });
      $b.querySelectorAll('[data-wx]').forEach(function (b) { b.onclick = function () { if (!confirm('حذف هذه الجولة؟')) return; api('visDel', { id: b.dataset.wx }).then(function () { toast('تم الحذف'); walkLoad(); }).catch(function (e) { toast(e.message); }); }; });
      $b.querySelectorAll('[data-wm]').forEach(function (b) {
        b.onclick = function () {
          if (!confirm('إرسال ملاحظات الجولة إلى بريد المعلم؟')) return; b.disabled = true;
          api('visWalkMail', { id: b.dataset.wm }, 60000).then(function (r) { toast('أُرسلت إلى ' + r.to + ' ✓', 4000); walkLoad(); }).catch(function (e) { b.disabled = false; toast(e.message, 5000); });
        };
      });
    }
    function walkForm(o) {
      var j = WK.data, L = o.manual ? o : (j.lessons.filter(function (x) { return x.p === o.p && x.t === o.t; })[0] || o), sc = numScores(o.scores);
      var $f = document.getElementById('wform');
      $f.innerHTML = '<div class="vbox"><b>🚶 جولة: الحصة ' + L.p + ' · ' + esc(L.c || '') + ' · أ. ' + esc(L.t) + '</b><div class="vm">' + esc(L.s || '') + '</div>' +
        j.items.map(function (w) {
          return '<div class="vitem"><div class="q">' + esc(w[1]) + '</div><div class="wsc" data-w="' + w[0] + '">' +
            [[2, '✔ متحقق'], [1, '◐ جزئياً'], [0, '✘ غير متحقق']].map(function (k) { return '<button type="button" class="k' + k[0] + (sc[w[0]] === k[0] ? ' on' : '') + '" data-k="' + k[0] + '">' + k[1] + '</button>'; }).join('') + '</div></div>';
        }).join('') +
        '<label class="q">ملاحظة سريعة</label><textarea id="wnote" style="min-height:60px">' + esc(o.str || '') + '</textarea>' +
        '<div class="vbtns"><button class="btn green" id="wok">💾 حفظ الجولة</button><button class="btn ghost" id="wx">إلغاء</button></div></div>';
      $f.scrollIntoView({ behavior: 'smooth', block: 'start' });
      $f.querySelectorAll('.wsc button').forEach(function (b) {
        b.onclick = function () { var w = b.parentNode.dataset.w, k = +b.dataset.k; if (sc[w] === k) delete sc[w]; else sc[w] = k;
          b.parentNode.querySelectorAll('button').forEach(function (x) { x.classList.toggle('on', sc[w] === +x.dataset.k); }); };
      });
      document.getElementById('wx').onclick = function () { $f.innerHTML = ''; };
      document.getElementById('wok').onclick = function () {
        if (!Object.keys(sc).length) return toast('قيّم بنداً واحداً على الأقل');
        var b = this; b.disabled = true;
        api('visWalkSave', o.id ? { id: o.id, scores: sc, note: document.getElementById('wnote').value } : { date: WK.date, t: L.t, p: L.p, c: L.c || '', s: L.s || '', scores: sc, note: document.getElementById('wnote').value })
          .then(function () { $f.innerHTML = ''; toast('تم حفظ الجولة ✓'); walkLoad(); })
          .catch(function (e) { b.disabled = false; toast(e.message, 5000); });
      };
    }

    document.getElementById('vadd').onclick = function () { slotForm(null); };
    document.getElementById('vplan').onclick = function () {
      var b = this; b.disabled = true; b.textContent = 'جارٍ إنشاء الأجندة…';
      api('visPlan', { month: month }, 60000).then(function (j) {
        toast(j.msg || ('أُضيفت ' + j.added + ' زيارة' + (j.missed && j.missed.length ? ' — تعذّر جدولة: ' + j.missed.join('، ') : '')), 5000);
        b.disabled = false; b.textContent = '⚙️ إنشاء أجندة الشهر'; load();
      }).catch(function (e) { if (e.auth) return logout(true); toast(e.message, 5000); b.disabled = false; b.textContent = '⚙️ إنشاء أجندة الشهر'; });
    };
    load();
  }

  function viewVisitEval(id) {
    h('<button class="back" data-go="#/visits">→ الأجندة</button><div class="loading">جارٍ التحميل…</div>');
    var go = function (j) {
      var v = j.visits.filter(function (x) { return x.id === id; })[0];
      if (!v) { h('<button class="back" data-go="#/visits">→ الأجندة</button><div class="err">الزيارة غير موجودة في هذا الشهر.</div>'); return; }
      renderEval(v, j);
    };
    if (VS.data && VS.data.visits.some(function (x) { return x.id === id; })) return go(VS.data);
    api('visList', { month: VS.month || todayISO().slice(0, 7) }).then(function (j) { VS.data = j; VS.month = j.month; go(j); })
      .catch(function (e) { if (e.auth) return logout(true); h('<div class="err">' + esc(e.message) + '</div>'); });
  }

  // ---------- توليد تلقائي لنقاط القوة والضعف والخطة والتوصيات من الدرجات وملاحظات الزائر (قواعد ثابتة، بلا ذكاء اصطناعي) ----------
  var VIS_RULES = [
    [/عنوان|اهداف|أهداف|الهدف/, 'كتابة عنوان الدرس وأهدافه بوضوح', 'عدم كتابة عنوان الدرس وأهدافه على السبورة', 'كتابة عنوان الدرس وأهدافه على السبورة في بداية كل حصة، وربطها بما سيتعلمه الطالب', 'كتابة العنوان والأهداف في أول كل حصة | من الحصة القادمة | جولة صفية خلال أسبوع'],
    [/الخطة|خطة|تخطيط|التحضير|تحضير/, 'الالتزام بالخطة الأسبوعية', 'عدم الالتزام بالخطة الأسبوعية المعتمدة', 'الالتزام بالخطة الأسبوعية المعتمدة، وتعديلها مسبقاً وإبلاغ الوكيل عند تغيير موضوع الدرس', 'مطابقة الحصص مع الخطة الأسبوعية وتعويض الدروس المؤجلة | أسبوعياً | مقارنة الخطة بما يُنفّذ في الجولات'],
    [/استراتيج|التعلم النشط|التعلّم النشط|تعلم تعاوني|مجموعات/, 'تنويع الاستراتيجيات التعليمية', 'ضعف توظيف الاستراتيجيات التعليمية المتنوعة', 'توظيف استراتيجية تعلّم نشط واحدة على الأقل في كل حصة، وذكرها في الخطة', 'تطبيق استراتيجيات التعلّم النشط وتوثيقها في الخطة | أسبوعان | زيارة صفية متابعة'],
    [/ورقة عمل|اوراق عمل|أوراق عمل|ورقة العمل/, 'توظيف أوراق العمل', 'الاعتماد على ورقة العمل بدل شرح الدرس', 'ربط ورقة العمل بأهداف الدرس واستخدامها للتقويم بعد الشرح لا بديلاً عنه', 'إعداد أوراق عمل مرتبطة بأهداف الدرس | أسبوع | مراجعة أوراق العمل'],
    [/ضبط|انضباط|فوضى|فوضي|إزعاج|ازعاج|هدوء|سلوك الطلاب/, 'ضبط الصف وإدارته بفاعلية', 'ضعف ضبط الصف وإدارته', 'وضع قواعد صفية واضحة ومتابعة تطبيقها وتعزيز السلوك الإيجابي', 'الاتفاق مع الطلاب على قواعد الصف وتطبيقها | أسبوعان | جولة صفية قصيرة'],
    [/تفاعل|مشاركة|المشاركة|سلبي/, 'تفاعل الطلاب ومشاركتهم', 'ضعف تفاعل الطلاب ومشاركتهم', 'إشراك جميع الطلاب بالأسئلة والأنشطة وتوزيع الأدوار بينهم', 'تفعيل مشاركة الطلاب بأنشطة قصيرة في كل حصة | أسبوعان | زيارة صفية متابعة'],
    [/وسائل|وسيلة|تقنية|السبورة الذكية|الشاشة|عرض تقديمي|بوربوينت/, 'توظيف الوسائل والتقنية', 'ضعف توظيف الوسائل التعليمية والتقنية', 'توظيف الوسائل التعليمية والشاشة الذكية بما يخدم أهداف الدرس', 'إعداد وسيلة أو عرض مناسب لكل درس | أسبوعان | زيارة صفية متابعة'],
    [/الوقت|زمن|تأخر|متأخر|التأخر/, 'إدارة وقت الحصة', 'ضعف إدارة وقت الحصة', 'توزيع زمن الحصة على مراحل الدرس (تمهيد، شرح، تطبيق، تقويم، غلق)', 'تحديد زمن كل مرحلة في التحضير والالتزام به | أسبوع | جولة صفية'],
    [/تقويم|أسئلة|اسئلة|التحقق من الفهم/, 'التقويم المستمر أثناء الدرس', 'ضعف التقويم التكويني أثناء الدرس', 'استخدام أسئلة وتقويم تكويني قصير بعد كل جزء من الدرس للتحقق من الفهم', 'تقويم قصير في كل حصة وتسجيل نتائجه | أسبوعان | مراجعة سجل التقويم'],
    [/الفروق الفردية|ضعاف|المتعثر|المتفوق|متفاوت/, 'مراعاة الفروق الفردية', 'ضعف مراعاة الفروق الفردية بين الطلاب', 'تنويع الأنشطة والأسئلة بحسب مستويات الطلاب ومتابعة المتعثرين', 'خطة دعم للطلاب المتعثرين وإثراء للمتفوقين | شهر | متابعة نتائج الطلاب'],
    [/واجب|الواجبات/, 'متابعة الواجبات', 'ضعف متابعة الواجبات', 'تصحيح الواجبات ومتابعتها وتقديم تغذية راجعة مكتوبة للطلاب', 'متابعة الواجبات وتصحيحها أسبوعياً | أسبوعياً | مراجعة دفاتر الطلاب'],
    [/غلق|خاتمة|تلخيص|ملخص/, 'غلق الدرس وتلخيصه', 'عدم غلق الدرس وتلخيصه', 'تخصيص دقائق في نهاية الحصة لتلخيص الدرس وربطه بالأهداف', 'غلق الدرس بتلخيص أو سؤال ختامي في كل حصة | من الحصة القادمة | جولة صفية'],
    [/تغذية راجعة|التغذية الراجعة/, 'التغذية الراجعة للطلاب', 'ضعف التغذية الراجعة للطلاب', 'تقديم تغذية راجعة فورية ومحددة لإجابات الطلاب', 'تقديم تغذية راجعة فورية ومكتوبة | أسبوعان | زيارة صفية متابعة'],
    [/السبورة|خط المعلم|خطه|الخط غير/, 'تنظيم السبورة', 'ضعف تنظيم السبورة', 'تنظيم السبورة وكتابة العناصر الأساسية للدرس بخط واضح', 'تقسيم السبورة (العنوان، الأهداف، الشرح، التطبيق) | أسبوع | جولة صفية'],
    [/رصد الغياب|الغياب|التحضير الإلكتروني/, 'رصد الغياب في وقته', 'عدم رصد الغياب في وقته', 'رصد غياب الطلاب في التطبيق في أول الحصة', 'رصد الغياب في أول كل حصة | من الحصة القادمة | حصر عدم رصد الغياب'],
    [/نظافة|ترتيب الفصل|بيئة الفصل/, 'تنظيم بيئة الفصل ونظافتها', 'ضعف تنظيم بيئة الفصل ونظافتها', 'الاهتمام بنظافة الفصل وترتيبه قبل بدء الحصة', 'متابعة نظافة الفصل وترتيبه يومياً | أسبوع | جولة صفية'],
    [/لغة|الفصحى|النطق|المصطلح/, 'سلامة اللغة ووضوحها', 'ضعف سلامة اللغة المستخدمة في الشرح', 'استخدام لغة سليمة وواضحة ومصطلحات المادة الصحيحة', 'مراجعة لغة الشرح والمصطلحات | أسبوعان | زيارة صفية متابعة']
  ];
  var VIS_NEG = /(^|\s)(لم|لا|عدم|غير|ضعف|ضعيف|قلة|قلّة|بدون|دون|غياب|يحتاج|تحتاج|ناقص|نقص|مكتوب|بدلا|بدل|لكن|بينما|متأخر|تأخر|سلبي|فوضى)/;
  var VIS_POS = /(ممتاز|جيد|متميز|متميّز|رائع|واضح|ناجح|أحسن|أبدع|متمكن|متفاعل|منضبط|منظم|مميز)/;
  var VIS_DO = /^(كتابة|الالتزام|التزام|تفعيل|استخدام|توظيف|مراعاة|الاهتمام|اهتمام|ضبط|تنويع|ربط|متابعة|تحسين|تنظيم|إشراك|اشراك|تحضير|إعداد|اعداد|تقديم|رصد|غلق|تلخيص)/;
  function visGen(E, crit) {
    var all = []; crit.forEach(function (g) { g.items.forEach(function (it) { all.push(it); }); });
    var sc = function (it) { return E.scores[it.id]; };
    var str = [], imp = [], rec = [], plan = [], seen = {}, negR = [];
    var add = function (A, x) { x = String(x || '').trim(); if (x && !seen[A.length + '|' + x] && A.indexOf(x) < 0) A.push(x); };
    // 1) ملاحظات الزائر
    String(E.obs || '').split(/\n+|[.؛;]+|،\s+(?=[^\s])/).map(function (x) { return x.trim(); }).filter(function (x) { return x.length > 3; }).forEach(function (sn) {
      var neg = VIS_NEG.test(sn) || VIS_DO.test(sn), pos = !neg && VIS_POS.test(sn), hit = 0;
      VIS_RULES.forEach(function (R) {
        if (!R[0].test(sn)) return; hit++;
        if (pos) return add(str, R[1]);
        negR.push(R[0]); var w = R[2];
        if (/الخطة|خطة/.test(R[0].source) && /مكتوب|المكتوب/.test(sn)) { var m = sn.match(/في الخطة[\s\S]*/) || sn.match(/بالخطة[\s\S]*/); if (m) w += ': ' + m[0]; }
        add(imp, w); add(rec, R[3]); add(plan, R[4]);
      });
      if (!hit) {
        if (pos) add(str, sn);
        else if (VIS_DO.test(sn)) { add(imp, 'لوحظ الحاجة إلى ' + sn); add(rec, sn); add(plan, sn + ' | أسبوعان | زيارة صفية متابعة'); }
        else if (neg) { add(imp, sn); add(rec, 'معالجة ما لوحظ: ' + sn); add(plan, 'معالجة: ' + sn + ' | أسبوعان | زيارة صفية متابعة'); }
        else add(str, sn);
      }
    });
    // 2) الدرجات
    var hi = all.filter(function (it) { return sc(it) === 5; }); if (hi.length < 3) hi = hi.concat(all.filter(function (it) { return sc(it) === 4; }));
    hi.filter(function (it) { return !negR.some(function (re) { return re.test(it.t + ' ' + it.s); }); }).slice(0, 7).forEach(function (it) { add(str, it.s); }); // لا تُكتب قوةً ما لاحظه الزائر ضعفاً
    var low = all.filter(function (it) { return sc(it) >= 1 && sc(it) <= 2; }), mid = all.filter(function (it) { return sc(it) === 3; });
    low.forEach(function (it) { add(imp, it.t + ' (يحتاج تحسيناً)'); add(rec, it.r); add(plan, it.r + ' | أسبوعان | زيارة صفية متابعة'); });
    mid.forEach(function (it) { add(imp, it.t + ' (متمكن ويمكن تطويره)'); add(rec, it.r); });
    if (!plan.length && (imp.length || rec.length)) add(plan, 'تطبيق التوصيات الواردة في التقرير | أسبوعان | جولة صفية متابعة');
    if (!rec.length && str.length) add(rec, 'الاستمرار على هذا المستوى المتميز، ومشاركة الممارسات الناجحة مع الزملاء في مجتمع التعلّم المهني');
    return { str: str.join('\n'), imp: imp.join('\n'), rec: rec.join('\n'), plan: plan.slice(0, 8).join('\n') };
  }
  function renderEval(v, j) {
    var key = 'vis_' + v.id, loc = get(key, null);
    var E = loc && loc.scores ? loc : { scores: v.scores || {}, topic: v.topic || '', str: v.str || '', imp: v.imp || '', rec: v.rec || '' };
    if (E.obs == null) E.obs = v.obs || ''; if (E.plan == null) E.plan = v.plan || ''; if (E.auto == null) E.auto = !(E.str || E.imp || E.rec);
    E.scores = numScores(E.scores);
    var fin = /معتمدة|أُرسلت/.test(v.st), sent = /أُرسلت/.test(v.st);
    var save = function () { E.at = new Date().toISOString(); set(key, E); };
    var html = '<button class="back" data-go="#/visits">→ الأجندة</button><h1>📝 تقييم زيارة صفية</h1>' +
      '<div class="card"><div class="vt">أ. ' + esc(v.t) + ' — ' + esc(v.s) + '</div><div class="vm">' + esc(v.day + ' ' + v.date) + ' · الحصة ' + v.p + ' · ' + esc(v.c) + '</div>' +
      (v.mailed ? '<div class="vm">📧 أُرسل: ' + esc(v.mailed) + '</div>' : '') +
      '<label class="q">موضوع الدرس</label><input type="text" id="etopic" value="' + esc(E.topic) + '" placeholder="عنوان الدرس الذي حضرته"></div>' +
      '<div class="vscore" id="escore"></div>' +
      (fin ? '<div class="card" id="erep"><b>📄 التقرير جاهز</b><div class="vbtns"><a class="btn small" target="_blank" rel="noopener" href="' + safeUrl(v.pdf) + '">فتح التقرير PDF</a>' +
        '<button class="btn small" id="email">📧 إرسال بالبريد للمعلم</button><a class="btn small wa" id="ewa" target="_blank" rel="noopener" href="#">📲 واتساب</a><button class="btn small" id="esig">✍️ التوقيع الحي (المعلم والزائر)</button></div>' +
        '<p class="help" style="margin:6px 0 0">يمكنك تعديل التقييم وإعادة الاعتماد لإنشاء تقرير محدّث' + (sent ? ' (أُرسل سابقاً للمعلم)' : '') + '.</p></div>' : '');
    var lab = {}; j.scale.forEach(function (x) { lab[x[0]] = x[1]; });
    j.crit.forEach(function (g) {
      html += '<div class="vdom"><span>' + esc(g.d) + '</span><span class="vm">' + esc(g.k) + '</span></div>';
      g.items.forEach(function (it) {
        var cur = E.scores[it.id];
        html += '<div class="vitem"><div class="q">' + esc(it.t) + '</div><div class="vsc" data-it="' + it.id + '">' +
          [5, 4, 3, 2, 1, 0].map(function (n) {
            return '<button type="button" class="s' + n + (cur === n ? ' on' : '') + '" data-n="' + n + '">' + (n ? n : '—') + '<small>' + (n ? lab[n] : 'لا ينطبق') + '</small></button>';
          }).join('') + '</div></div>';
      });
    });
    html += '<div class="card"><label class="q">📝 ملاحظات الزائر أثناء الحصة</label><textarea id="eobs" style="min-height:90px" placeholder="اكتب ما لاحظته في الحصة، كل ملاحظة في سطر (مثال: لم يكتب عنوان الدرس وأهدافه، في الخطة مكتوب درس كذا وفي الحصة شرح ورقة عمل، تفاعل الطلاب ممتاز…)">' + esc(E.obs) + '</textarea>' +
      '<p class="help" style="margin:4px 0 8px">تُكتب نقاط القوة والضعف والخطة العلاجية والتوصيات <b>تلقائياً</b> من الدرجات وهذه الملاحظات، وتظهر في التقرير. يمكنك تعديلها بعد ذلك.</p>' +
      '<button class="btn ghost small" id="esug" style="width:100%">✨ إعادة كتابة الملاحظات والخطة والتوصيات تلقائياً</button>' +
      '<label class="q">✔ نقاط القوة</label><textarea id="estr" placeholder="كل ملاحظة في سطر">' + esc(E.str) + '</textarea>' +
      '<label class="q">● ما لوحظ ويحتاج تحسيناً</label><textarea id="eimp" placeholder="كل ملاحظة في سطر">' + esc(E.imp) + '</textarea>' +
      '<label class="q">📋 الخطة العلاجية</label><textarea id="eplan" placeholder="كل سطر: الإجراء | المدة | المتابعة">' + esc(E.plan) + '</textarea>' +
      '<label class="q">➜ التوصيات وما يجب على المعلم فعله</label><textarea id="erec" placeholder="كل توصية في سطر">' + esc(E.rec) + '</textarea></div>' +
      '<div class="actions"><button class="btn ghost" id="edraft">💾 حفظ مسودة</button><button class="btn green" id="efin">✅ اعتماد وإنشاء التقرير</button></div>';
    h(html);
    var score = function () {
      var P = visPct(E.scores);
      document.getElementById('escore').textContent = P.n ? 'النسبة: ' + P.pct + '% — ' + P.grade + ' (' + P.n + ' بنداً)' : 'اختر مستوى كل بند أثناء الحصة';
    };
    score();
    $app.querySelectorAll('.vsc button').forEach(function (b) {
      b.onclick = function () {
        var it = b.parentNode.dataset.it, n = +b.dataset.n;
        if (E.scores[it] === n) delete E.scores[it]; else E.scores[it] = n;
        b.parentNode.querySelectorAll('button').forEach(function (x) { x.classList.toggle('on', E.scores[it] === +x.dataset.n); });
        save(); score(); autoFill();
      };
    });
    var autoT = null, fillNow = function () { var G = visGen(E, j.crit); E.str = G.str; E.imp = G.imp; E.rec = G.rec; E.plan = G.plan;
      [['estr', 'str'], ['eimp', 'imp'], ['erec', 'rec'], ['eplan', 'plan']].forEach(function (p) { document.getElementById(p[0]).value = E[p[1]]; }); save(); };
    var autoFill = function () { if (!E.auto) return; clearTimeout(autoT); autoT = setTimeout(fillNow, 400); };
    [['etopic', 'topic'], ['estr', 'str'], ['eimp', 'imp'], ['erec', 'rec'], ['eplan', 'plan'], ['eobs', 'obs']].forEach(function (p) {
      document.getElementById(p[0]).addEventListener('input', function () { E[p[1]] = this.value; if (/^(str|imp|rec|plan)$/.test(p[1])) E.auto = false; save(); if (p[1] === 'obs') autoFill(); });
    });
    document.getElementById('esug').onclick = function () {
      var all = []; j.crit.forEach(function (g) { g.items.forEach(function (it) { all.push(it); }); });
      var sc = function (it) { return E.scores[it.id]; };
      var hi = all.filter(function (it) { return sc(it) === 5; });
      if (hi.length < 3) hi = hi.concat(all.filter(function (it) { return sc(it) === 4; })).slice(0, 5);
      var low = all.filter(function (it) { return sc(it) >= 1 && sc(it) <= 2; });
      var mid = all.filter(function (it) { return sc(it) === 3; });
      var recs = low.concat(mid).slice(0, 6);
      if (!hi.length && !recs.length && !String(E.obs || '').trim()) return toast('قيّم البنود أو اكتب ملاحظاتك أولاً');
      if (!E.auto && (E.str || E.imp || E.rec || E.plan) && !confirm('سيتم استبدال النصوص الحالية بما يُكتب تلقائياً. متابعة؟')) return;
      E.auto = true; fillNow(); toast('✓ كُتبت الملاحظات والخطة والتوصيات تلقائياً، ويمكنك تعديلها');
    };
    var send = function (final) {
      var b = document.getElementById(final ? 'efin' : 'edraft'), t = b.textContent;
      b.disabled = true; b.textContent = final ? 'جارٍ إنشاء التقرير…' : 'جارٍ الحفظ…';
      api('visSave', { id: v.id, scores: E.scores, topic: E.topic, str: E.str, imp: E.imp, rec: E.rec, obs: E.obs || '', plan: E.plan || '', final: !!final }, 90000).then(function (r) {
        del(key);
        var i = VS.data.visits.map(function (x) { return x.id; }).indexOf(v.id); if (i >= 0) VS.data.visits[i] = r.visit;
        toast(final ? 'تم اعتماد التقييم وإنشاء التقرير ✓' : 'تم حفظ المسودة ✓');
        renderEval(r.visit, VS.data);
        if (final) setTimeout(function () { var sb = document.getElementById('esig'); if (sb) sb.click(); }, 400); // التوقيع الحي بعد الاعتماد مباشرة
      }).catch(function (e) { b.disabled = false; b.textContent = t; if (e.auth) return logout(true); toast(e.message, 5000); });
    };
    document.getElementById('edraft').onclick = function () { send(false); };
    document.getElementById('efin').onclick = function () {
      if (visPct(E.scores).n < 10) return toast('قيّم 10 بنود على الأقل قبل الاعتماد');
      if (!String(E.rec || '').trim()) return toast('اكتب التوصيات وما يجب على المعلم فعله');
      send(true);
    };
    if (fin) {
      document.getElementById('esig').onclick = function () {
        sigManager('vis', v.id, { t: v.t, by: v.by || '', admin: '' }, function (r) {
          if (r && r.pdf) { v.pdf = r.pdf; var i = VS.data.visits.map(function (x) { return x.id; }).indexOf(v.id); if (i >= 0) VS.data.visits[i].pdf = r.pdf; var a = document.querySelector('#erep a.btn'); if (a) a.href = safeUrl(r.pdf); toast('✓ حُدّث التقرير PDF بالتوقيع'); }
        });
      };
      var wa = document.getElementById('ewa');
      api('visWa', { id: v.id }).then(function (r) { wa.href = r.url; }).catch(function () { wa.style.display = 'none'; });
      document.getElementById('email').onclick = function () {
        var b = this; if (!confirm('إرسال التقرير إلى بريد أ. ' + v.t + '؟')) return;
        b.disabled = true; b.textContent = 'جارٍ الإرسال…';
        api('visMail', { id: v.id }, 60000).then(function (r) {
          toast('أُرسل التقرير إلى ' + r.to + ' ✓', 4000);
          var i = VS.data.visits.map(function (x) { return x.id; }).indexOf(v.id); if (i >= 0) VS.data.visits[i] = r.visit;
          renderEval(r.visit, VS.data);
        }).catch(function (e) { if (e.auth) return logout(true); b.disabled = false; b.textContent = '📧 إرسال بالبريد للمعلم'; toast(e.message, 5000); });
      };
    }
  }

  // ---------- التوجيه ----------

  // ---------- نقرات عامة (بدل onclick داخل الصفحة: مطلوب لقواعد الحماية الصارمة) ----------
  document.addEventListener('click', function (e) {
    var g = e.target.closest && e.target.closest('[data-go]'); if (g) { e.preventDefault(); location.hash = g.getAttribute('data-go'); return; }
    var r = e.target.closest && e.target.closest('[data-reload]'); if (r) { e.preventDefault(); location.reload(); }
  });
  // ---------- اختيار اللغة ----------
  (function () {
    var b = document.getElementById('langBtn'); if (!b) return;
    var en = window.AMJAD_I18N && window.AMJAD_I18N.lang === 'en';
    b.innerHTML = ic('globe') + '<span>' + (en ? 'عربي' : 'English') + '</span>';
    b.classList.add('notr');
    b.onclick = function () { if (window.AMJAD_I18N) window.AMJAD_I18N.set(en ? 'ar' : 'en'); };
  })();
  // ---------- قفل تلقائي للإدارة بعد 30 دقيقة دون استخدام ----------
  var IDLE_MS = 30 * 60 * 1000, lastAct = Date.now(), lockedNow = false;
  ['pointerdown', 'keydown', 'touchstart', 'wheel', 'scroll'].forEach(function (ev) { document.addEventListener(ev, function () { if (!lockedNow) lastAct = Date.now(); }, { passive: true, capture: true }); });
  function isMgr() { return !!state.token && /admin|director|supervisor/.test(((state.user || {}).roles || []).join(',')); }
  function lockNow() {
    if (lockedNow || !isMgr() || state.sending) return;
    lockedNow = true;
    Array.prototype.forEach.call(document.querySelectorAll('.overlay,.docov'), function (x) { x.remove(); });
    document.body.classList.remove('printdoc');
    $app.innerHTML = '';                          // لا تبقى بيانات على الشاشة
    var ov = document.createElement('div'); ov.className = 'lockov';
    ov.innerHTML = '<div class="lockbox">' + ic('lock', 'big') + '<b>مقفل للحماية</b><div class="muted">أُقفلت الشاشة بعد 30 دقيقة دون استخدام</div><button class="btn block" id="unl">اضغط للمتابعة</button></div>';
    document.body.appendChild(ov);
    document.getElementById('unl').onclick = function () { ov.remove(); lockedNow = false; lastAct = Date.now(); route(); };
  }
  setInterval(function () { if (Date.now() - lastAct > IDLE_MS) lockNow(); }, 20000);
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible' && Date.now() - lastAct > IDLE_MS) lockNow(); });

  function route() {
    renderNetbar();
    if (kioskCfg() && kioskRoute()) return;
    document.body.classList.toggle('wide', /^#\/(view|report|subs|ops|depts)\b/.test(location.hash || ''));
    var hash = location.hash || '#/home';
    var fm = location.search.match(/[?&]fam=([0-9a-f]{32,})/); if (fm && !state.token) return viewFam(fm[1]);
    if (!state.token) { if (parTok()) { var pm = (location.hash || '').match(/^#\/p(?:\/(\w+))?/); return viewParent(pm && pm[1] || 'home'); } if (location.hash === '#/pcode') return viewParCode(); viewLogin('email'); parLoginHint(); return; }
    menu();
    var m = hash.match(/^#\/(\w+)(?:\/([\w-]+))?/) || [];
    if (m[1] === 'form' && m[2]) {
      if (!(state.menu.forms || []).some(function (f) { return f.key === m[2]; })) { location.hash = '#/home'; return; }
      return viewForm(m[2]);
    }
    if (m[1] === 'view' && m[2]) return viewSheet(m[2]);
    if (m[1] === 'outbox') return viewOutbox();
    if (m[1] === 'report') return viewReport();
    if (m[1] === 'subs') return viewSubs();
    if (m[1] === 'sublog') return viewSubLog();
    if (m[1] === 'sugg') return viewSugg();
    if (m[1] === 'rmt') return viewRmt();
    if (m[1] === 'ctt') return viewCtt();
    if (m[1] === 'bio') return viewBio();
    if (m[1] === 'exams') return viewExams();
    if (m[1] === 'visits') return viewVisits(m[2]);
    if (m[1] === 'late') return viewLate();
    if (m[1] === 'pass') return viewPass();
    if (m[1] === 'pts') return viewPtsGive();
    if (m[1] === 'honor') return viewHonor();
    if (m[1] === 'stu') return viewStu();
    if (m[1] === 'cir') return viewCir();
    if (m[1] === 'perabs') return (isMgr() || canSlv()) ? viewPerAbs() : viewHome();
    if (m[1] === 'passdur') return (isMgr() || canSlv()) ? viewPassDur() : viewHome();
    if (m[1] === 'risk') return (isMgr() || canSlv()) ? viewRisk() : viewHome();
    if (m[1] === 'kiosksetup') return /admin|director/.test(((state.user || {}).roles || []).join(',')) ? viewKioskSetup() : viewHome();
    if (m[1] === 'kiosk') return viewHome();
    if (m[1] === 'ent') return (isMgr() || ((state.user || {}).del || {}).ent) ? viewEnt() : viewHome();
    if (m[1] === 'deleg') return isMgr() ? viewDeleg() : viewHome();
    if (m[1] === 'behday') return (isMgr() || canSlv()) ? viewBehDay() : viewHome();
    if (m[1] === 'gm') return isMgr() ? viewGm() : viewHome();
    if (m[1] === 'viol') return viewViol();
    if (m[1] === 'violq') return viewViolQ();
    if (m[1] === 'recmiss') return viewRecMiss();
    if (m[1] === 'evt') return viewEvt();
    if (m[1] === 'myvis') return viewMyVis();
    if (m[1] === 'dsm') return viewDsm();
    if (m[1] === 'clinic') return viewClinic();
    if (m[1] === 'srv') return viewSrv();
    if (m[1] === 'rq') return viewRq();
    if (m[1] === 'safe') return viewSafe();
    if (m[1] === 'absexp') return viewAbsExp();
    if (m[1] === 'tchmonth') return viewTchMonth();
    if (m[1] === 'mtg') return viewMtg();
    if (m[1] === 'duty') return viewDuty();
    if (m[1] === 'teacher') return viewTeacher();
    if (m[1] === 'abswarn') return viewAbsWarn();
    if (m[1] === 'missing') return canMis() ? viewMissing() : viewHome();
    if (m[1] === 'fam') return isMgr() ? viewFamAdmin() : viewHome();
    if (m[1] === 'parin') return canSlv() ? viewParInbox() : viewHome();
    if (m[1] === 'visitors') return isMgr() ? viewVisitors() : viewHome();
    if (m[1] === 'stdleave') return canSlv() ? viewStdLeave() : viewHome();
    if (m[1] === 'parents') return viewParents();
    if (m[1] === 'mytasks') return viewMyTasks();
    if (/^(ops|depts|tday)$/.test(m[1]) && !isMgr()) return viewHome();
    if (m[1] === 'ops') return viewOps();
    if (m[1] === 'clean') return viewClean();
    if (m[1] === 'bells') return viewBells();
    if (m[1] === 'depts') return viewDepts();
    if (m[1] === 'tday') return viewTDay();
    if (m[1] === 'asg') return viewAsg();
    if (TMK_OFF && /^tmk|^tamkeen$/.test(m[1])) return viewHome();
    if (m[1] === 'tmkswap') return viewTmkSwap();
    if (m[1] === 'myleave') return viewMyLeave();
    if (m[1] === 'leave') return viewLeave();
    if (m[1] === 'tamkeen') return viewTamkeen();
    if (m[1] === 'tmktask') return viewTmkTask();
    if (m[1] === 'tmkfollow') return viewTmkFollow();
    return viewHome();
  }
  window.addEventListener('hashchange', function () { if (!state.sending) route(); });
  document.getElementById('brand').onclick = function () { location.hash = '#/home'; };

  // فتح التطبيق يطلب مزامنة فورية من جهاز البصمة (للإدارة؛ الخادم يتجاهل غيرهم). برنامج كمبيوتر المدرسة يلبّي الطلب خلال دقيقة
  function bioWant(force, viaMe) {
    if (!/admin|director|supervisor/.test(((state.user || {}).roles || []).join(','))) return false;
    try { var t = +(localStorage.getItem('amjad_bio_want') || 0); if (!force && Date.now() - t < 180000) return false; localStorage.setItem('amjad_bio_want', String(Date.now())); } catch (e) {}
    if (!viaMe) api('bioWant', {}).catch(function () {});
    return true;   // viaMe: الطلب يُرسل مع «me» نفسه بلا طلب إضافي
  }
  // تحديث الصلاحيات والقائمة عند كل فتح (لو أُضيف معلم أو حُذف)
  function refreshMe() {
    if (!state.token || !navigator.onLine) return;
    api('me', bioWant(false, true) ? { bio: 1 } : {}).then(function (j) {
      var same = JSON.stringify([state.user, state.menu]) === JSON.stringify([j.user, j.menu]); // لم يتغير شيء: لا نعيد تحميل الرئيسية
      state.user = j.user; state.menu = j.menu; set('user', j.user); set('menu', j.menu);
      if (!same && (/^#\/(home)?$/.test(location.hash || '#/home') || !location.hash)) viewHome();
    }).catch(function (e) { if (e.auth) logout(true); });
  }

  // ---------- التثبيت ----------
  var deferred = null, ib = document.getElementById('installBtn');
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); deferred = e; ib.classList.remove('hidden'); });
  ib.onclick = function () { if (!deferred) return; deferred.prompt(); deferred.userChoice.then(function () { deferred = null; ib.classList.add('hidden'); }); };
  if ('serviceWorker' in navigator) window.addEventListener('load', function () { navigator.serviceWorker.register('sw.js').catch(function () {}); });
  // تحديث تلقائي: عند نشر نسخة جديدة يُعاد تحميل التطبيق (إلا أثناء تعبئة نموذج فيُؤجَّل للعودة للرئيسية)
  if ('serviceWorker' in navigator) {
    var hadCtl = !!navigator.serviceWorker.controller, pendingReload = false;
    var atHome = function () { return /^(#\/(home|login)?)?$/.test(location.hash || ''); };
    var doReload = function () { if (!atHome() || state.sending || document.querySelector('.overlay')) { pendingReload = true; return; } location.reload(); };
    navigator.serviceWorker.addEventListener('controllerchange', function () { if (hadCtl) doReload(); hadCtl = true; });
    window.addEventListener('hashchange', function () { if (pendingReload && atHome() && !state.sending) location.reload(); });
    var checkUpd = function () { navigator.serviceWorker.getRegistration().then(function (r) { if (r) r.update(); }).catch(function () {}); };
    document.addEventListener('visibilitychange', function () { if (!document.hidden) checkUpd(); });
    setInterval(checkUpd, 10 * 60 * 1000);
  }

  route(); refreshMe(); flushOutbox();
  document.addEventListener('visibilitychange', function () { if (!document.hidden && state.token && navigator.onLine) bioWant(); }); // الرجوع إلى التطبيق من الخلفية
  window.__amjad = { state: state, outbox: outbox, flushOutbox: flushOutbox }; // للاختبار
})();
