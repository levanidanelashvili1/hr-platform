/* DEMO ONLY — an in-memory stand-in for Firebase Auth + Firestore with fictional sample data.
   Lets the real app.js run with no backend: nothing is stored, a reload resets everything.
   ?as=<email> opens the demo as another sample person (admin / manager / employee). */
(function () {
  'use strict';
  var y = new Date().getFullYear(), today = new Date();
  function iso(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function rel(n) { var d = new Date(today); d.setDate(d.getDate() + n); while (n !== 0 && (d.getDay() === 0 || d.getDay() === 6)) d.setDate(d.getDate() + 1); return iso(d); }
  // Orthodox Easter (Good Friday to Easter Monday) for the sample holiday list
  function easter(yy) {
    var a = yy % 4, b = yy % 7, c = yy % 19, d = (19 * c + 15) % 30, e = (2 * a + 4 * b - d + 34) % 7;
    var dt = new Date(yy, Math.floor((d + e + 114) / 31) - 1, ((d + e + 114) % 31) + 1); dt.setDate(dt.getDate() + 13);
    return [-2, -1, 0, 1].map(function (o) { var x = new Date(dt); x.setDate(x.getDate() + o); return iso(x); });
  }
  function md(n) { var d = new Date(today); d.setDate(d.getDate() + n); return iso(d).slice(5); }
  function svgLogo(text, c1, c2) {
    var s = '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="96" viewBox="0 0 320 96"><rect width="320" height="96" fill="#fff"/>' +
      '<circle cx="48" cy="48" r="30" fill="' + c2 + '"/><path d="M28 60 Q48 20 68 60" stroke="' + c1 + '" stroke-width="8" fill="none"/>' +
      '<text x="92" y="60" font-family="Arial, sans-serif" font-size="34" font-weight="700" fill="' + c1 + '">' + text + '</text></svg>';
    return 'data:image/svg+xml;base64,' + btoa(s);
  }

  /* ---- fictional sample data ---- */
  var data = {
    companies: {
      aurora: { name: 'Aurora Holdings', logo: null, primary: null, accent: null },
      kwind: { name: 'Kartli Wind Energy', logo: svgLogo('KARTLI', '#0B5A57', '#5CC8B8'), primary: '#0B5A57', accent: '#5CC8B8' },
      mlog: { name: 'Mtkvari Logistics', logo: svgLogo('MTKVARI', '#7A2E0E', '#F59A3C'), primary: '#7A2E0E', accent: '#F59A3C' }
    },
    employees: {}, leaves: {}, personal: {},
    // sample settings as an admin would enter them: public holidays (fixed dates every year, Easter for this year)
    config: { org: { policies: [], blackout: [], workdays: [], idleMin: 0, extraHol: [
      ['01-01', 'New Year'], ['01-02', 'New Year'], ['01-07', 'Orthodox Christmas'], ['01-19', 'Epiphany'], ['03-03', "Mother's Day"], ['03-08', "Women's Day"],
      ['04-09', 'National Unity Day'], ['05-09', 'Victory Day'], ['05-12', "St. Andrew's Day"], ['05-26', 'Independence Day'], ['08-28', 'Assumption'],
      ['10-14', 'Svetitskhovloba'], ['11-23', "St. George's Day"]
    ].map(function (h) { return { date: y + '-' + h[0], name: h[1], yearly: true }; }).concat(easter(y).map(function (d) { return { date: d, name: 'Easter', yearly: false }; })) } }
  };
  function E(id, o) { data.employees[id] = Object.assign({ email: id, companyId: 'aurora', managerId: null, role: 'employee', birthday: '', location: 'Tbilisi', workPhone: '+995 32 200 00 00', empType: 'full', status: 'active' }, o); }
  E('nino@aurora.example', { name: 'Nino Beridze', title: 'HR Director', dept: 'People', role: 'admin', startDate: (y - 4) + '-03-01', birthday: md(20) });
  E('giorgi@aurora.example', { name: 'Giorgi Kapanadze', title: 'Investment Director', dept: 'Investments', managerId: 'nino@aurora.example', role: 'manager', startDate: (y - 3) + '-' + md(6), birthday: md(-60) });
  E('mariam@aurora.example', { name: 'Mariam Lomidze', title: 'Investment Analyst', dept: 'Investments', managerId: 'giorgi@aurora.example', startDate: (y - 1) + '-09-01', birthday: md(3) });
  E('luka@aurora.example', { name: 'Luka Javakhishvili', title: 'Associate', dept: 'Investments', managerId: 'giorgi@aurora.example', startDate: (y - 2) + '-04-20', birthday: md(0), location: 'Batumi' });
  E('davit@aurora.example', { name: 'Davit Gelashvili', title: 'Financial Analyst', dept: 'Finance', managerId: 'nino@aurora.example', startDate: (y - 2) + '-' + md(25), birthday: md(45) });
  E('ana@aurora.example', { name: 'Ana Tsiklauri', title: 'Legal Counsel', dept: 'Legal', managerId: 'nino@aurora.example', startDate: y + '-09-01', birthday: md(11) });
  E('sofia@aurora.example', { name: 'Sofia Khelashvili', title: 'Office Manager', dept: 'Administration', managerId: 'nino@aurora.example', startDate: (y - 5) + '-02-14', birthday: md(7) });
  E('irakli@kartli.example', { name: 'Irakli Chkheidze', title: 'CEO', dept: 'Management', companyId: 'kwind', role: 'manager', startDate: (y - 6) + '-05-02' });
  E('tamar@kartli.example', { name: 'Tamar Gogua', title: 'Site Engineer', dept: 'Operations', companyId: 'kwind', managerId: 'irakli@kartli.example', startDate: (y - 1) + '-11-10', birthday: md(15) });
  E('nika@kartli.example', { name: 'Nika Abashidze', title: 'Accountant', dept: 'Finance', companyId: 'kwind', managerId: 'irakli@kartli.example', startDate: y + '-03-01' });
  E('eka@mtkvari.example', { name: 'Eka Mchedlishvili', title: 'Managing Director', dept: 'Management', companyId: 'mlog', role: 'manager', startDate: (y - 3) + '-01-09', birthday: md(2) });
  E('levan@mtkvari.example', { name: 'Levan Kiknadze', title: 'Dispatcher', dept: 'Operations', companyId: 'mlog', managerId: 'eka@mtkvari.example', startDate: (y - 1) + '-06-01' });
  // HR for two of the three companies (sees and runs only those)
  E('salome@kartli.example', { name: 'Salome Tsereteli', title: 'HR Manager', dept: 'People', companyId: 'kwind', role: 'hr', hrOf: ['kwind', 'mlog'], managerId: 'irakli@kartli.example', startDate: (y - 2) + '-02-01', birthday: md(28) });
  var n = 0;
  function L(empId, type, from, to, status, part, note) {
    var e = data.employees[empId], days = 0, d = new Date(from), end = new Date(to);
    while (d <= end) { if (d.getDay() % 6) days++; d.setDate(d.getDate() + 1); }
    data.leaves['l' + (++n)] = { empId: empId, companyId: e.companyId, type: type, from: from, to: to, part: part || null, days: part ? 0.5 : days, note: note || '', status: status || 'approved', created: rel(-10), updated: rel(-9), decidedBy: null };
  }
  L('nino@aurora.example', 'annual', rel(-60), rel(-50)); L('nino@aurora.example', 'sick', rel(-20), rel(-19)); L('nino@aurora.example', 'remote', rel(1), rel(1));
  L('giorgi@aurora.example', 'business', rel(2), rel(4)); L('giorgi@aurora.example', 'bonus', rel(12), rel(12));
  L('mariam@aurora.example', 'annual', rel(5), rel(9), 'pending', null, 'Family trip'); L('mariam@aurora.example', 'late', rel(0), rel(0), 'approved', 'first');
  L('davit@aurora.example', 'annual', rel(-1), rel(2)); L('ana@aurora.example', 'training', rel(7), rel(8));
  L('luka@aurora.example', 'sick', rel(0), rel(0)); L('luka@aurora.example', 'study', rel(15), rel(17), 'pending');
  L('sofia@aurora.example', 'unpaid', rel(9), rel(10), 'pending');
  L('tamar@kartli.example', 'annual', rel(0), rel(4)); L('nika@kartli.example', 'remote', rel(3), rel(3), 'pending');
  L('levan@mtkvari.example', 'sick', rel(-2), rel(1)); L('levan@mtkvari.example', 'annual', rel(6), rel(8), 'pending', null, 'Wedding');
  L('salome@kartli.example', 'annual', rel(20), rel(24));
  // sample profile records, a task and an announcement, so the newer modules are not empty
  function R(id, empId, kind, d) { var e = data.employees[empId]; data.records[id] = { empId: empId, companyId: e.companyId, kind: kind, data: d, created: rel(-30), by: 'nino@aurora.example', restricted: false }; }
  data.records = {};
  R('ra1', 'mariam@aurora.example', 'asset', { category: 'Laptop', description: 'Dell Latitude 5440', serial: 'DL-5440-118', loaned: rel(-90) });
  R('ra2', 'mariam@aurora.example', 'asset', { category: 'Phone', description: 'iPhone 15', serial: 'IP15-0093', loaned: rel(-60) });
  R('re1', 'mariam@aurora.example', 'emergency', { name: 'Lela Lomidze', relation: 'Mother', phone: '+995 599 12 34 56' });
  R('rt1', 'luka@aurora.example', 'training', { name: 'CFA Level I', date: rel(-200), expires: rel(500), result: 'Passed' });
  R('rt2', 'giorgi@aurora.example', 'training', { name: 'First aid', date: rel(-700), expires: rel(-5), result: 'Certificate' });
  data.tasks = { tg1: { empId: 'mariam@aurora.example', companyId: 'aurora', kind: 'gen', title: 'Send the Q4 portfolio summary', cat: '', who: 'employee', due: rel(3), done: false, doneBy: null, doneAt: null, created: rel(-1), by: 'giorgi@aurora.example', recipe: null } };
  data.posts = { p1: { title: 'Office closed on 30 December', body: 'The office will be closed for year-end cleaning. Remote work is fine that day.', topic: 'news', companyId: '', author: 'nino@aurora.example', created: rel(-2) } };
  data.personal['tamar@kartli.example'] = { birthDate: '1994-' + md(15), street: '12 Wind Farm Road', city: 'Gori', postcode: '1400', country: 'GE', homePhone: '', mobile: '+995 555 11 22 33', personalEmail: '', pid: '', tax: '', children: '0' };
  data.personal['nino@aurora.example'] = { birthDate: '1988-' + md(20), street: '1 Sample Street', city: 'Tbilisi', postcode: '0100', country: 'GE', homePhone: '', mobile: '+995 555 00 00 00', personalEmail: '', pid: '', tax: '', children: '2' };

  /* ---- tiny Firestore stand-in with live listeners ---- */
  var listeners = [];
  function clone(o) { return o == null ? o : JSON.parse(JSON.stringify(o)); }
  function matches(doc, filters) { return filters.every(function (f) { return doc[f[0]] === f[2]; }); }
  function fire(l) {
    setTimeout(function () {
      if (l.dead) return;
      if (l.docId !== undefined) { var x = data[l.col][l.docId]; l.cb({ id: l.docId, exists: !!x, data: function () { return clone(x); } }); return; }
      var docs = Object.keys(data[l.col]).filter(function (id) { return matches(data[l.col][id], l.filters); })
        .map(function (id) { return { id: id, exists: true, data: function () { return clone(data[l.col][id]); } }; });
      l.cb({ docs: docs });
    });
  }
  function query(col, filters) {
    return {
      where: function (field, op, val) { return query(col, filters.concat([[field, op, val]])); },
      onSnapshot: function (cb) { var l = { col: col, filters: filters, cb: cb }; listeners.push(l); fire(l); return function () { l.dead = true; }; },
      doc: function (id) {
        id = id || ('d' + Math.random().toString(36).slice(2, 10));
        return { id: id, _col: col, onSnapshot: function (cb) { var l = { col: col, docId: id, cb: cb }; listeners.push(l); fire(l); return function () { l.dead = true; }; } };
      }
    };
  }
  var db = {
    collection: function (col) { if (!data[col]) data[col] = {}; return query(col, []); },
    batch: function () {
      var ops = [];
      return {
        set: function (ref, d, opt) { ops.push(['set', ref, d, opt]); },
        'delete': function (ref) { ops.push(['del', ref]); },
        commit: function () {
          ops.forEach(function (o) {
            var col = data[o[1]._col];
            if (o[0] === 'del') delete col[o[1].id];
            else col[o[1].id] = o[3] && o[3].merge ? Object.assign({}, col[o[1].id], clone(o[2])) : clone(o[2]);
          });
          listeners.forEach(function (l) { if (!l.dead) fire(l); });
          return Promise.resolve();
        }
      };
    }
  };

  /* ---- auth stand-in: already signed in as the chosen sample person ---- */
  var ROLES = [
    { email: 'nino@aurora.example', label: 'Admin' },
    { email: 'salome@kartli.example', label: 'HR (2 companies)' },
    { email: 'giorgi@aurora.example', label: 'Manager' },
    { email: 'mariam@aurora.example', label: 'Employee' },
    { email: 'tamar@kartli.example', label: 'Other company' }
  ];
  var params = new URLSearchParams(location.search);
  var asEmail = params.get('as');
  if (!data.employees[asEmail]) asEmail = ROLES[0].email;
  var user = { email: asEmail }, authCb = null;
  var auth = {
    currentUser: user,
    isSignInWithEmailLink: function () { return false; },
    onAuthStateChanged: function (cb) { authCb = cb; setTimeout(function () { cb(auth.currentUser); }); },
    sendSignInLinkToEmail: function () { return Promise.resolve(); },
    signInWithEmailLink: function () { return Promise.resolve(); },
    signOut: function () { auth.currentUser = null; if (authCb) authCb(null); return Promise.resolve(); }
  };
  window.firebase = {
    initializeApp: function () {},
    auth: function () { return auth; },
    firestore: Object.assign(function () { return db; }, { FieldPath: { documentId: function () {} } })
  };
  window.FIREBASE_CONFIG = { demo: true };

  /* ---- demo bar: what this is + switch role ---- */
  window.addEventListener('DOMContentLoaded', function () {
    var css = document.createElement('style');
    css.textContent =
      '.demo-bar{position:fixed;left:50%;bottom:14px;transform:translateX(-50%);z-index:95;display:flex;align-items:center;gap:6px;flex-wrap:wrap;justify-content:center;' +
      'max-width:calc(100vw - 24px);background:rgba(17,24,39,.92);backdrop-filter:blur(6px);color:#E5E7EB;font:500 12px/1.2 Inter,system-ui,sans-serif;padding:6px 8px 6px 12px;border-radius:999px;box-shadow:0 10px 30px rgba(0,0,0,.3)}' +
      '.demo-bar b{color:#fff;font-weight:700;margin-right:4px}.demo-bar .sep{opacity:.35;margin:0 4px}' +
      '.demo-bar a{color:#E5E7EB;text-decoration:none;padding:5px 10px;border-radius:999px}.demo-bar a:hover{background:rgba(255,255,255,.12)}' +
      '.demo-bar a.on{background:#fff;color:#111827;font-weight:700}' +
      '@media(max-width:640px){.demo-bar .txt,.demo-bar .sep{display:none}.demo-bar{flex-wrap:nowrap;overflow-x:auto;gap:2px;padding:4px 6px 4px 10px;bottom:10px;font-size:11.5px}.demo-bar a{padding:5px 8px;white-space:nowrap}}';
    document.head.appendChild(css);
    var bar = document.createElement('div');
    bar.className = 'demo-bar';
    bar.innerHTML = '<b>Live demo</b><span class="txt">sample data · resets on reload</span><span class="sep">|</span><span class="txt">View as:</span>' +
      ROLES.map(function (r) { return '<a href="?as=' + encodeURIComponent(r.email) + '" class="' + (r.email === asEmail ? 'on' : '') + '">' + r.label + '</a>'; }).join('');
    document.body.appendChild(bar);
  });
})();
