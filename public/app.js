/* HR Platform — an HR system modelled on Sage HR (minus Documents and Onboarding).
   Organisation-specific settings (name, logos, default company, built-in admins) come from
   window.APP_CONFIG (see app-config.js); this file contains no organisation details.
   Sign-in: Firebase Auth email link. Data: Cloud Firestore (rules in /firestore.rules).
   The UI mutates the in-memory `state` and calls save(); save() writes only the documents that changed. */
(function () {
  'use strict';

  var LANG_KEY = 'hrp-lang', SIDE_KEY = 'hrp-side', SIGNIN_EMAIL_KEY = 'hrp-signin-email', SIGNIN_SENT_KEY = 'hrp-signin-sent', COMPANY_KEY = 'hrp-company', IOS_HINT_KEY = 'hrp-ios-hint';
  var CFG = Object.assign({
    appName: 'HR Platform',          // shown on the sign-in screen and messages
    org: 'the company',              // used in "3 years at {org}"
    logo: null, logoWhite: null,     // sign-in logo / top-bar logo (white on dark); null = text wordmark
    logoAlt: 'HR Platform',
    tag: 'HR',                       // small label next to the top-bar logo ('' = none)
    emailHint: 'name@company.com',
    defaultLang: 'ka',               // 'ka' or 'en' until the person picks one
    defaultCompany: { id: 'main', name: 'Main company' },
    superAdmins: []                  // must match isSuper() in firestore.rules
  }, window.APP_CONFIG || {});
  var DEFAULT_COMPANY = CFG.defaultCompany;
  /* Built-in admins — must match isSuper() in /firestore.rules. */
  var SUPER_ADMINS = CFG.superAdmins.map(function (x) { return String(x).toLowerCase(); });
  /* Leave policies — same set and colours as the Sage HR setup this replaces. allow = yearly allowance in days (null = tracked only). */
  var LT = [
    { id: 'annual', c: '#57AE62', allow: 24 },
    { id: 'sick', c: '#F59335', allow: null },
    { id: 'late', c: '#FA0000', allow: null },
    { id: 'early', c: '#24A8AC', allow: null },
    { id: 'business', c: '#84DD9A', allow: null },
    { id: 'bonus', c: '#7F4DD8', allow: null },
    { id: 'training', c: '#FAF2AC', allow: null },
    { id: 'unpaid', c: '#FF85CB', allow: 15 },
    { id: 'study', c: '#00C8F8', allow: 5 },
    { id: 'remote', c: '#02FF3E', allow: 10 },
    { id: 'maternity', c: '#E58FB2', allow: 183 },
    { id: 'matunpaid', c: '#C9A0DC', allow: null }
  ];
  var BUILTIN_LT = LT.map(function (x) { return Object.assign({}, x); });
  /* Organisation settings, kept in config/org and editable by admins: leave-type overrides and custom types,
     blackout dates, extra days off, working weekend days, automatic sign-out. */
  var CAL_DEFAULT = { weekStart: 1, weekend: [0, 6], bdays: true, anniv: true, hols: true, feedBday: true, feedAnniv: true, feedHol: true, order: 'team-first', longHide: 0 };
  var orgCfg = { blackout: [], extraHol: [], workdays: [], idleMin: 0, general: { lang: '', datefmt: 'dmy/' }, cal: Object.assign({}, CAL_DEFAULT), holGroups: [], perms: null };
  // Settings > Permissions: what people see and may change about themselves (the server rules still decide the rest)
  var PERSONAL_SHOWABLE = ['salutation', 'gender', 'marital', 'nationality', 'street', 'street2', 'city', 'region', 'postcode', 'country', 'homePhone', 'mobile', 'personalEmail', 'pid', 'tax', 'children', 'driving', 'linkedin'];
  var MODULES = ['assets', 'onboarding', 'offboarding', 'tasks', 'training', 'emergency', 'notes', 'comp'];
  function permsFrom(p) {
    p = p || {};
    var g = Object.assign({ personalTab: true, emergencyTab: true, widgetBalance: true, widgetAnniv: true, annivBdays: true, annivJobs: true }, p.global || {});
    g.modules = Object.assign(MODULES.reduce(function (o, k) { o[k] = true; return o; }, {}), (p.global || {}).modules || {});
    g.fields = Object.assign({}, PERSONAL_SHOWABLE.reduce(function (o, k) { o[k] = true; return o; }, {}), (p.global || {}).fields || {});
    var e = Object.assign({ showTeamLeads: true, seeEmails: true, cardManager: true, cardStart: false, selfPhoto: true, selfDob: false, selfStatus: false, selfNationality: true, selfBdayHide: false }, p.emp || {});
    return { global: g, emp: e };
  }
  function perm(path) { var pr = orgCfg.perms || permsFrom(null), k = path.split('.'); return k.length === 2 ? pr[k[0]][k[1]] : pr.global.fields[k[2]]; }
  function flowCfg(x, auto) { x = x || {}; var o = { tasks: Array.isArray(x.tasks) ? x.tasks : [], cats: Array.isArray(x.cats) ? x.cats : [], flows: Array.isArray(x.flows) ? x.flows : [] }; if (auto) o.autos = Array.isArray(x.autos) ? x.autos : []; return o; }
  var CAPS = ['announce', 'assets', 'trainings', 'reports', 'approve', 'personal', 'settings', 'scheduling', 'timesheets'];
  // subscription: Shift Scheduling and Timesheets are switched on per company
  function subOn(mod, cid) { return ((orgCfg.subs || {})[mod] || []).indexOf(cid) >= 0; }
  // onboarding ('on') / offboarding ('off') tasks only exist where that module is switched on
  function flowOn(kind, cid) { return subOn(kind === 'on' ? 'onboard' : 'offboard', cid); }
  function subAny(mod) { return ((orgCfg.subs || {})[mod] || []).length > 0; }
  var DEFAULT_ROLES = [{ id: 'r_announce', name: '', caps: ['announce'], std: 'announce' }, { id: 'r_assets', name: '', caps: ['assets'], std: 'assets' }, { id: 'r_trainings', name: '', caps: ['trainings'], std: 'trainings' }, { id: 'r_settings', name: '', caps: ['settings'], std: 'settings' }];
  function roleList() { return Array.isArray(orgCfg.roles) ? orgCfg.roles : DEFAULT_ROLES; }
  function roleName(r) { return r.name || t('crole.' + r.std); }
  function capsFor(roleIds) { var out = []; roleList().forEach(function (r) { if ((roleIds || []).indexOf(r.id) >= 0) (r.caps || []).forEach(function (c) { if (out.indexOf(c) < 0) out.push(c); }); }); return out.sort(); }
  function canSettings() { return isAdmin() || hasCap('settings'); }
  // Settings are for computers: hidden on phones (iPhone, Android) and wherever the phone layout is shown
  var PHONE_MQ = window.matchMedia ? window.matchMedia('(max-width:900px), (max-height:500px) and (hover:none)') : null;
  function onPhone() { return (PHONE_MQ && PHONE_MQ.matches) || /iPhone|iPod|Android.+Mobile|Windows Phone/i.test(navigator.userAgent || ''); }
  function showSettings() { return canSettings() && !onPhone(); }
  var PEOPLE_PAGES = ['subscription', 'schgroups', 'schareas', 'tsgroups', 'tszones', 'tsprojects', 'allowances', 'approvers', 'teams', 'orgchart', 'languages', 'massedit', 'holgroups', 'proles', 'pmatrix', 'padmins', 'pemployees', 'pglobal'];
  var DEFAULT_TOPICS = ['news', 'events', 'joiners', 'action', 'breaking'];
  function topicList() { return Array.isArray(orgCfg.topics) ? orgCfg.topics : DEFAULT_TOPICS.map(function (k) { return { id: k, name: '' }; }); }
  function topicName(id) { var x = topicList().filter(function (z) { return z.id === id; })[0]; return x ? (x.name || t('tp.' + x.id)) : ''; }
  function policyFrom(p) {
    var o = { id: String(p.id), c: /^#[0-9a-f]{6}$/i.test(p.c || '') ? p.c : '#7A879A', allow: p.allow == null || p.allow === '' ? null : Math.max(0, +p.allow),
      name: p.name ? String(p.name).slice(0, 60) : '', half: p.half !== false, mask: !!p.mask, active: p.active !== false, x: Object.assign({}, p.x || {}) };
    if (p.custom) o.custom = true;
    return o;
  }
  function applyOrg(d) {
    d = d || {};
    var saved = {}; (Array.isArray(d.policies) ? d.policies : []).forEach(function (p) { if (p && p.id) saved[p.id] = p; });
    LT = BUILTIN_LT.map(function (b) { return policyFrom(saved[b.id] ? Object.assign({}, b, saved[b.id], { custom: false }) : b); });
    (Array.isArray(d.policies) ? d.policies : []).forEach(function (p) { if (p && p.id && !BUILTIN_LT.some(function (b) { return b.id === p.id; })) LT.push(policyFrom(Object.assign({}, p, { custom: true }))); });
    orgCfg = { blackout: Array.isArray(d.blackout) ? d.blackout : [], extraHol: Array.isArray(d.extraHol) ? d.extraHol : [], workdays: Array.isArray(d.workdays) ? d.workdays : [], idleMin: +d.idleMin || 0,
      general: Object.assign({ lang: '', datefmt: 'dmy/' }, d.general || {}), cal: Object.assign({}, CAL_DEFAULT, d.cal || {}), holGroups: Array.isArray(d.holGroups) ? d.holGroups : [],
      empNo: Object.assign({ auto: false, start: 1 }, d.empNo || {}), perms: permsFrom(d.perms), rtw: !!d.rtw };
    ['teams', 'positions', 'jobCats', 'locations', 'customFields', 'diversity', 'reasons', 'statuses', 'patterns'].forEach(function (k) { orgCfg[k] = Array.isArray(d[k]) ? d[k] : []; });
    orgCfg.topics = Array.isArray(d.topics) ? d.topics : null;
    orgCfg.roles = Array.isArray(d.roles) ? d.roles : null; orgCfg.recipes = Array.isArray(d.recipes) ? d.recipes : [];
    orgCfg.subs = Object.assign({ shifts: [], timesheets: [], onboard: [], offboard: [] }, d.subs || {});
    orgCfg.sched = Object.assign({ avail: true, vis: 'own', midnight: 'prev', ruleBook: {}, ruleAdd: {}, groups: [], areas: [], templates: [] }, d.sched || {});
    orgCfg.ts = Object.assign({ period: 'monthly', monthStart: 1, prefill: 'pattern', holZero: true, showContract: true, showDiff: true, showOt: true, future: false, autoAway: false, reduce: true, editDays: true,
      startEnd: true, exactBreaks: false, maxBreak: 0, alertDiff: false, alertMore: false, alertOver: 0, comments: true, empExport: false, clockIn: false, empEditClock: false, dayHours: 8, minOtDay: 0,
      groups: [], otPolicies: [], otCats: [], zones: [], projects: [] }, d.ts || {});
    orgCfg.announce = Object.assign({ enabled: true, hrPost: true }, d.announce || {});
    orgCfg.onboard = flowCfg(d.onboard, true); orgCfg.offboard = flowCfg(d.offboard, false);
    if (!Array.isArray(orgCfg.cal.weekend)) orgCfg.cal.weekend = [0, 6];
    if (session.calStart && session.calPeriod !== 'month') session.calStart = weekStart(session.calStart);
    holCache = {};
    // the organisation's default language, unless this person picked one
    var own = null; try { own = localStorage.getItem(LANG_KEY); } catch (e) { /* ignore */ }
    if (!own && (orgCfg.general.lang === 'en' || orgCfg.general.lang === 'ka') && orgCfg.general.lang !== lang) lang = orgCfg.general.lang;
  }
  function orgDoc() {
    var auto = [], papr = {}, pover = [];
    LT.forEach(function (p) { var x = p.x || {}; if (x.auto) auto.push(p.id); if (Array.isArray(x.approvers) && x.approvers.length) papr[p.id] = x.approvers; if (x.override && papr[p.id]) pover.push(p.id); });
    return { autoApprove: auto, polApprovers: papr, polOverride: pover,
      policies: LT.map(function (p) { return { id: p.id, name: p.name || '', c: p.c, allow: p.allow == null ? null : +p.allow, half: p.half !== false, mask: !!p.mask, active: p.active !== false, custom: !!p.custom, x: p.x || {} }; }),
      blackout: orgCfg.blackout, extraHol: orgCfg.extraHol, workdays: orgCfg.workdays, idleMin: +orgCfg.idleMin || 0,
      general: orgCfg.general, cal: orgCfg.cal, holGroups: orgCfg.holGroups, empNo: orgCfg.empNo, perms: orgCfg.perms, rtw: !!orgCfg.rtw,
      teams: orgCfg.teams || [], positions: orgCfg.positions || [], jobCats: orgCfg.jobCats || [], locations: orgCfg.locations || [], customFields: orgCfg.customFields || [],
      diversity: orgCfg.diversity || [], reasons: orgCfg.reasons || [], statuses: orgCfg.statuses || [], patterns: orgCfg.patterns || [],
      topics: topicList(), roles: roleList(), recipes: orgCfg.recipes || [], subs: orgCfg.subs || {}, sched: orgCfg.sched || {}, ts: orgCfg.ts || {}, announce: orgCfg.announce || { enabled: true, hrPost: true }, onboard: orgCfg.onboard || flowCfg(null, true), offboard: orgCfg.offboard || flowCfg(null, false) };
  }
  function saveOrg() {
    if (!db || !canSettings()) return;
    var b = db.batch(); b.set(db.collection('config').doc('org'), orgDoc());
    b.commit().then(function () { toast(t('set.saved')); }).catch(function (err) { toast(t('m.saveFail', { msg: err.code || err.message })); });
  }
  function blackoutOn(s, type) { return (orgCfg.blackout || []).filter(function (b) { return b.from <= s && b.to >= s && (!type || (b.allow || []).indexOf(type) < 0); })[0]; }
  function blackoutHit(from, to, type) { return (orgCfg.blackout || []).filter(function (b) { return b.from <= to && b.to >= from && (b.allow || []).indexOf(type) < 0; })[0]; }
  function polX(type) { return (ltOf(type) || {}).x || {}; }
  function eligible(e, type) { var x = polX(type); return !Array.isArray(x.elig) || !e || x.elig.indexOf(e.id) >= 0; }
  function ltOf(id) { return LT.filter(function (x) { return x.id === id; })[0] || { id: id, c: '#7A879A', allow: null }; }
  // a type's display name: the admin's own name if set, else the built-in translation
  function ltName(id) { var p = ltOf(id); return p.name || t('lt.' + id); }
  function activeLT() { return LT.filter(function (x) { return x.active !== false; }); }
  var LOCATIONS = ['Tbilisi', 'Batumi', 'Kutaisi', 'Remote'];
  // values the app itself creates (default team names, the location list) are stored in English and shown translated
  var BUILTIN = { General: 'dept.general', People: 'dept.people', Tbilisi: 'loc.tbilisi', Batumi: 'loc.batumi', Kutaisi: 'loc.kutaisi', Remote: 'loc.remote' };
  function label(v) { return BUILTIN[v] ? t(BUILTIN[v]) : (v || ''); }
  var EMP_TYPES = ['full', 'part', 'contract', 'intern'];
  // employee-data lists kept in config/org; the built-in values are used until an admin edits them
  function locList() { return Array.isArray(orgCfg.locations) && orgCfg.locations.length ? orgCfg.locations : LOCATIONS; }
  function statusList() { return Array.isArray(orgCfg.statuses) && orgCfg.statuses.length ? orgCfg.statuses : EMP_TYPES.map(function (id) { return { id: id, name: '', fte: id === 'part' ? 0.5 : 1 }; }); }
  function statusName(id) { var x = statusList().filter(function (z) { return z.id === id; })[0]; return x ? (x.name || t('es.' + x.id)) : (id ? t('es.' + id) : ''); }
  function reasonList() { return Array.isArray(orgCfg.reasons) && orgCfg.reasons.length ? orgCfg.reasons : LEAVE_REASONS; }
  function reasonName(id) { var x = reasonList().filter(function (z) { return z.id === id; })[0]; return x ? (x.name || t('lr.' + x.id)) : ''; }
  // the working pattern in force on a date: the latest history entry starting on or before it, else the current pattern
  function patternOf(e, day) {
    if (!e) return null; var id = e.pattern;
    if (day && Array.isArray(e.patternHist) && e.patternHist.length) { var h = e.patternHist.filter(function (x) { return x.from <= day; }).sort(function (a, b) { return a.from < b.from ? 1 : -1; })[0]; if (h) id = h.pattern; }
    return id ? (orgCfg.patterns || []).filter(function (p) { return p.id === id; })[0] : null;
  }
  function bdayVisible(e) { return !e.hideBday || e.id === session.userId || canManage(e); }
  var COUNTRIES = ['GE', 'AM', 'AZ', 'TR', 'UA', 'DE', 'GB', 'US', 'OT'];

  /* ================= i18n ================= */
  var I18N = {
    en: {
      'nav.dashboard': 'Dashboard', 'nav.calendar': 'Calendar', 'nav.profile': 'My profile', 'nav.company': 'Company', 'nav.timeoff': 'Time off', 'nav.reports': 'Reports', 'rep.overview': 'Overview', 'rep.balances': 'Balances', 'rep.pending': 'Awaiting approval', 'rep.ledger': 'Time off ledger', 'rep.dates': 'Birthdays & anniversaries', 'rep.leavers': 'Leavers',
      'rep.export': 'Export to Excel', 'rep.left': 'left', 'rep.used': 'used', 'rep.days': 'Days', 'rep.requested': 'Requested', 'rep.decidedBy': 'Decided by', 'rep.event': 'Event', 'rep.when': 'When', 'rep.type': 'Type',
      'rep.headcount': 'Headcount', 'rep.hired30': 'Hired in the last 30 days', 'rep.left30': 'Left in the last 30 days', 'rep.turnover': 'Turnover this year', 'rep.turnoverSub': '{n} left this year',
      'rep.avgAge': 'Average age', 'rep.avgService': 'Average length of service', 'rep.yrs': 'yrs', 'rep.outToday': 'Out today', 'rep.awaiting': 'Awaiting approval', 'rep.byTeam': 'People by team',
      'rep.rows': '{n} rows', 'rep.empty': 'Nothing to show for these filters.', 'nav.profileS': 'Profile',
      'tb.quick': 'Quick actions', 'tb.newTimeOff': 'New time off', 'tb.signout': 'Sign out',
      'login.title': 'Sign in to {app}', 'login.sub': "Enter your work email and we'll send you a sign-in link. No password needed.", 'login.email': 'Work email', 'login.send': 'Send sign-in link',
      'login.sent': 'We sent a sign-in link to {email}. Open it on this device to sign in.', 'login.again': 'Use a different email', 'login.confirm': 'Confirm your work email to finish signing in.', 'login.finish': 'Sign in',
      'login.err': 'Could not send the link ({msg}).', 'login.badLink': 'This sign-in link is invalid or has expired. Please request a new one.', 'login.loading': 'Loading…',
      'login.sentApp': "We sent a sign-in link to {email}. Don't open it: in Mail, press and hold the link, tap Copy Link and paste it below.",
      'login.paste': 'Signing in to the app on your phone? In your mail app, press and hold the link, copy it and paste it here.',
      'login.pasteLabel': 'Sign-in link', 'login.pasteBtn': 'Sign in with this link',
      'login.pasteBad': "That doesn't look like a sign-in link. Copy the whole link from the email.",
      'ios.title': 'Install {app} on your iPhone', 'ios.body': 'Tap {share} Share, then “Add to Home Screen”.', 'ios.close': 'Close',
      'and.title': 'Install the {app} app', 'and.body': 'Opens full screen from your home screen.', 'and.install': 'Install', 'menu.install': 'Install the app',
      'noaccess.title': "You don't have access yet", 'noaccess.sub': '{email} is not in the {app} directory. Please ask HR to add you.',
      'm.emailReq': 'Work email is required.', 'm.emailExists': 'An employee with this email already exists.', 'm.hrOfReq': 'Select at least one company for this HR.', 'm.coNotYours': 'You can add people only to the companies you manage.', 'm.saveFail': 'Could not save ({msg}). Your change was undone.',
      'sb.search': 'Search employees', 'sb.none': 'No employees found',
      'role.admin': 'Admin', 'role.hr': 'HR', 'role.manager': 'Manager', 'role.employee': 'Employee',
      'st.active': 'Active', 'st.left': 'Left',
      'es.full': 'Full-time', 'es.part': 'Part-time', 'es.contract': 'Contractor',
      'ls.pending': 'Pending', 'ls.approved': 'Approved', 'ls.rejected': 'Rejected', 'ls.cancelled': 'Cancelled',
      'lt.annual': 'Annual Paid Leave', 'lt.sick': 'Sick Leave', 'lt.late': 'Late arrival', 'lt.early': 'Early leave', 'lt.business': 'Business Trip', 'lt.bonus': 'Bonus Day', 'lt.training': 'Training', 'lt.unpaid': 'Unpaid Leave', 'lt.study': 'Study leave', 'lt.maternity': 'Maternity leave (paid)', 'lt.matunpaid': 'Maternity leave (unpaid)', 'lt.masked': 'Out of office',
      'nav.settings': 'Settings', 'set.policies': 'Leave types', 'set.calendar': 'Calendar', 'set.security': 'Security',
      'set.policy': 'Leave type', 'set.allowance': 'Yearly allowance', 'set.unlimited': 'Unlimited (track only)', 'set.halfDays': 'Half days', 'set.inCalendar': 'In the calendar',
      'set.shownName': 'Name shown', 'set.active': 'Active', 'set.inactive': 'Switched off', 'set.addPolicy': 'Add leave type', 'set.editPolicy': 'Edit leave type', 'set.newPolicy': 'New leave type',
      'set.name': 'Name', 'set.nameHint': 'Leave empty to use the standard name: {name}', 'set.color': 'Colour', 'set.allowHint': 'Days per year. Leave empty for no limit (usage is only tracked).',
      'set.allowHalf': 'Allow half-day requests', 'set.mask': 'Colleagues see “Out of office” instead of the type', 'set.maskHint': 'The person, admins, HR and whoever approves the request still see the type.',
      'set.activeL': 'Active (can be requested)', 'set.delPolicy': 'Delete', 'set.delPolicyQ': 'Delete the leave type “{name}”?', 'set.inUse': 'This type is used by {n} requests; switch it off instead of deleting.',
      'set.blackout': 'Blackout dates', 'set.blackoutSub': 'Days when nobody may book leave (e.g. year-end closing).', 'set.from': 'From', 'set.to': 'To', 'set.note': 'Note', 'set.except': 'Still allowed',
      'set.add': 'Add', 'set.none': 'None yet.', 'set.extraHol': 'Public holidays', 'set.extraHolSub': 'Days off that do not count as working days. Tick “Every year” for holidays on the same date each year; enter moving ones (e.g. Easter) for each year.', 'set.yearly': 'Every year',
      'set.workdays': 'Working weekend days', 'set.workdaysSub': 'A Saturday or Sunday that is a working day; leave on it counts against the balance.', 'set.date': 'Date',
      'set.idle': 'Automatic sign-out', 'set.idleSub': 'Sign people out after this long without using the app.', 'set.idleOff': 'Off', 'set.minutes': '{n} minutes', 'set.hours': '{n} hours',
      'sg.employee': 'Employee data', 'sp.teams': 'Teams', 'sp.orgchart': 'Org chart', 'sp.positions': 'Positions', 'sp.jobcats': 'Job categories', 'sp.locations': 'Locations', 'sp.customfields': 'Custom fields',
      'sp.diversity': 'Diversity information', 'sp.reasons': 'Termination reasons', 'sp.statuses': 'Employment statuses & working patterns', 'sp.languages': 'Languages', 'sp.massedit': 'Mass editing',
      'sx.teamsSub': 'Teams per company, their members and team managers (mark someone as team manager on their profile).', 'sx.teamMemSub': 'Ticked people belong to this team; unticking moves them to “General”.',
      'sx.orgSub': 'The org chart is built from who reports to whom. Set each person’s direct manager here.', 'sx.posSub': 'Your organisation’s positions; suggested when entering a job title.',
      'sx.jobSub': 'Structure roles into job categories; pick one on each profile.', 'sx.locSub': 'Office locations people can be assigned to.', 'sx.divSub': 'Options for race and ethnicity, shown on the Personal tab.',
      'sx.cfSub': 'Extra fields on the Employment or Personal tab.', 'sx.cfType': 'Type', 'sx.cfSection': 'Tab', 'sx.cfOptions': 'Options (for a list)', 'sx.cfOptionsPh': 'Option 1, Option 2, …', 'sx.cfNeedOptions': 'Enter the options, separated by commas.',
      'sx.cf.text': 'Text', 'sx.cf.number': 'Number', 'sx.cf.date': 'Date', 'sx.cf.select': 'List',
      'sx.reasonsSub': 'Reasons that can be chosen when someone leaves.', 'sx.empNo': 'Employee # allocation', 'sx.empNoSub': 'Give new employees the next number automatically.', 'sx.empNoAuto': 'Allocate automatically, starting from',
      'sx.statuses': 'Employment statuses', 'sx.patterns': 'Working patterns', 'sx.patternsSub': 'Hours per weekday. People on a pattern work only on its days with hours; others follow the weekend setting.',
      'sx.perWeek': '{n} h/week', 'sx.pat.none': 'Everyone follows the standard week (weekend setting).', 'sx.pat.std': 'Standard week',
      'sx.langsSub': 'The language each person sees when they have not chosen one on their device.', 'sx.langMemSub': 'Ticked people get this language by default.',
      'sx.massSub': 'Update job title, team, location and employment status for many people at once.',
'tp.news': 'Company news', 'tp.events': 'Events', 'tp.joiners': 'New joiners', 'tp.action': 'Your action required', 'tp.breaking': 'Breaking news',
      'f.jobCat': 'Job category', 'f.pattern': 'Working pattern', 'f.empNo': 'Employee #', 'f.ethnicity': 'Race / ethnicity', 'es.intern': 'Intern',
      'sg.permissions': 'Permissions', 'sp.pglobal': 'Global', 'sp.proles': 'Roles', 'sp.pmatrix': 'Permissions', 'sp.padmins': 'Admin', 'sp.pemployees': 'Employees',
      'px.globalSub': 'These settings apply to everyone, admins included.', 'px.tabs': 'Show tabs in employee profile', 'px.fields': 'Show these fields on the Personal tab', 'px.widgets': 'Dashboard widgets',
      'px.annivJobs': 'Show job anniversaries in “Anniversaries”', 'px.annivBdays': 'Show birthdays in “Anniversaries”',
      'px.rolesSub': 'Access roles and who has them. What each role may do is enforced by the server (see Permissions).', 'px.noMembers': 'No one has this role', 'px.andMore': 'and {n} more',
      'px.hrOnProfile': 'Set on the person’s profile (needs companies)', 'px.roleMemSub': 'Ticked people get this role; unticked ones become employees (you keep your own admin role).',
      'px.role.employee': 'Requests time off, sees the team calendar and colleagues of their company.', 'px.role.manager': 'Also approves the requests of direct reports and sees their profiles.',
      'px.role.hr': 'Administers the companies assigned to them: people, personal details, time off, branding, reports.', 'px.role.admin': 'Full access to every company, roles and settings.',
      'px.matrixSub': 'What each role can do. These rules are enforced by the server and cannot be loosened from the app.',
      'px.m.request': 'Request own time off', 'px.m.calendar': 'See the team calendar', 'px.m.approveTeam': 'Approve requests (manager: direct reports; also individual approvers and team managers)',
      'px.m.seeTeamReq': 'See the requests they decide on', 'px.m.personalOthers': 'See others’ personal details', 'px.m.editPeople': 'Edit employee records', 'px.m.addPeople': 'Add and remove employees',
      'px.m.branding': 'Edit company logo and colours', 'px.m.reports': 'Reports and exports', 'px.m.allCompanies': 'Work across all companies', 'px.m.roles': 'Give admin and HR roles', 'px.m.settings': 'Change settings',
      'px.adminsSub': 'Admins can see and edit everything and change all settings. Be careful with this access level.', 'px.editAdmins': 'Change admins',
      'px.view': 'View access', 'px.showTeamLeads': 'Show team managers to all employees', 'px.seeEmails': 'Allow employees to see other employees’ email addresses',
      'px.seeEmailsHint': 'Managers, HR and admins always see the emails of the people they manage.', 'px.cards': 'Info cards', 'px.cardsSub': 'Shown when an employee opens a colleague in the directory.',
      'px.cardManager': 'Show the direct manager', 'px.cardStart': 'Show the employment start date', 'px.edit': 'Allow employees to edit', 'px.selfPhoto': 'Their profile picture', 'px.selfDob': 'Their date of birth',
      'sg.announcements': 'Announcements', 'sg.onboarding': 'Onboarding', 'sg.offboarding': 'Offboarding', 'sp.angeneral': 'General', 'sp.antopics': 'Topics',
      'sp.ontasks': 'Tasks', 'sp.oncats': 'Categories', 'sp.onflows': 'Workflows', 'sp.onautos': 'Automations', 'sp.offtasks': 'Tasks', 'sp.offcats': 'Categories', 'sp.offflows': 'Workflows',
      'an.title': 'Announcements', 'an.new': 'New announcement', 'an.none': 'No announcements yet.', 'an.titleF': 'Title', 'an.body': 'Text', 'an.topic': 'Topic', 'an.noTopic': 'No topic', 'an.audience': 'Who sees it',
      'an.publish': 'Publish', 'an.published': 'Announcement published', 'an.delQ': 'Delete this announcement?',
      'anx.enabled': 'Show announcements on the dashboard', 'anx.hrPost': 'HR may post to the companies they manage (admins can always post)', 'anx.topicsSub': 'Topics to group announcements by.', 'anx.used': 'Used {n} times',
      'ob.kind.on': 'Onboarding', 'ob.kind.off': 'Offboarding', 'ob.who.hr': 'HR', 'ob.who.manager': 'Manager', 'ob.who.employee': 'Employee', 'ob.due': 'due {date}', 'ob.task': 'Task',
      'ob.assignFlow': 'Assign workflow', 'ob.noFlows': 'No workflows yet (Settings > Onboarding/Offboarding).', 'ob.newTask': 'Add a single task…', 'ob.progress': '{done} of {n} tasks done', 'ob.none': 'No tasks assigned.', 'ob.delQ': 'Delete this task?',
      'obx.tasksSubOn': 'Task templates for new joiners. Assign them through workflows on the person’s Onboarding tab.', 'obx.tasksSubOff': 'Task templates for people leaving. Assign them through workflows on the Offboarding tab.',
      'obx.category': 'Category', 'obx.who': 'Responsible', 'obx.dueOn': 'Due (days after the start date)', 'obx.dueOff': 'Due (days from the last working day; negative = before)',
      'obx.daysAfterStart': '{n} days after start', 'obx.daysFromLeave': '{n} days from leaving', 'obx.catsSub': 'Group tasks into categories.', 'obx.nTasks': '{n} tasks',
      'obx.flowsSub': 'A workflow is a set of tasks assigned together.', 'obx.flowTasks': 'Tasks in this workflow', 'obx.addTasksFirst': 'Add tasks first.',
      'obx.autosSub': 'Assign a workflow automatically to new employees, by team.', 'obx.anyTeam': 'Any team', 'obx.flow': 'Workflow', 'obx.addFlowsFirst': 'Create a workflow first.',
      'prof.onboarding': 'Onboarding', 'prof.offboarding': 'Offboarding',
      'prof.emergency': 'Emergency contacts', 'prof.emergencyS': 'Emergency', 'prof.assets': 'Assets', 'prof.training': 'Training', 'prof.compensation': 'Compensation', 'prof.notes': 'Notes', 'prof.reports': 'Reports',
      'rc.none': 'Nothing recorded yet.', 'rc.delQ': 'Delete this record?', 'rc.current': 'Current pay', 'rc.since': 'since {date}', 'rc.expired': 'Expired', 'rc.onLoan': 'On loan',
      'rc.per.hour': 'per hour', 'rc.per.month': 'per month', 'rc.per.year': 'per year',
      'rc.f.name': 'Name', 'rc.f.relation': 'Relationship', 'rc.f.phone': 'Phone', 'rc.f.phone2': 'Other phone', 'rc.f.email': 'Email', 'rc.f.address': 'Address', 'rc.f.category': 'Category', 'rc.f.description': 'Description',
      'rc.f.serial': 'Serial number', 'rc.f.loaned': 'Date loaned', 'rc.f.returned': 'Date returned', 'rc.f.notes': 'Notes', 'rc.f.date': 'Date', 'rc.f.expires': 'Expiry date', 'rc.f.cost': 'Cost', 'rc.f.result': 'Result / certificate',
      'rc.f.text': 'Note', 'rc.f.effective': 'Effective date', 'rc.f.amount': 'Amount', 'rc.f.currency': 'Currency', 'rc.f.period': 'Pay period', 'rc.f.reason': 'Reason',
      'f.salutation': 'Title', 'sal.mr': 'Mr', 'sal.mrs': 'Mrs', 'sal.ms': 'Ms', 'sal.mx': 'Mx', 'sal.dr': 'Dr', 'f.gender': 'Gender', 'gen.male': 'Male', 'gen.female': 'Female', 'gen.other': 'Other', 'gen.na': 'Prefer not to say',
      'f.marital': 'Marital status', 'mar.single': 'Single', 'mar.married': 'Married', 'mar.partner': 'Civil partnership', 'mar.divorced': 'Divorced', 'mar.widowed': 'Widowed', 'f.nationality': 'Nationality',
      'f.street2': 'Street 2', 'f.region': 'Region / state', 'f.driving': 'Driving licence', 'f.linkedin': 'LinkedIn', 'f.hideBday': 'Hide my birthday from colleagues',
      'f.rtwStatus': 'Right to work', 'f.rtwExpiry': 'Right to work expires', 'rtw.citizen': 'Citizen', 'rtw.permit': 'Residence permit', 'rtw.visa': 'Work visa', 'rtw.none': 'Not confirmed',
      'f.kids': 'Children', 'f.addKid': 'Add child', 'f.approvers': 'Individual approvers', 'f.apprFlags': 'Requests also go to', 'af.admins': 'Admins', 'af.manager': 'Direct manager', 'af.team': 'Team manager', 'sx.no': 'No',
      'sx.patHist': 'Historical working patterns', 'sx.patHistSub': 'Pattern changes over time, e.g. part-time to full-time from a date.', 'sx.patFrom': 'from {date}',
      'sx.rtw': 'Right to work status', 'sx.rtwSub': 'Track each employee’s right to work and its expiry on the Personal tab.', 'sx.rtwTrack': 'Track right to work status',
      'px.modules': 'Enabled for everyone', 'px.modulesSub': 'Switched off, a module is visible only to admins and HR.', 'mod.assets': 'Assets', 'mod.onboarding': 'Onboarding', 'mod.offboarding': 'Offboarding', 'mod.tasks': 'Tasks',
      'mod.training': 'Training', 'mod.emergency': 'Emergency contacts', 'mod.notes': 'Notes', 'mod.comp': 'Compensation',
      'px.selfStatus': 'Their employment status', 'px.selfNationality': 'Their nationality', 'px.selfBdayHide': 'Whether their birthday is visible',
      'ps.general': 'General', 'ps.conditions': 'Conditions', 'ps.allowance': 'Allowance', 'ps.workflow': 'Workflow', 'ps.fields': 'Additional fields', 'ps.days': 'Working days and hours',
      'px2.desc': 'Description (shown when requesting)', 'px2.showCal': 'Show this policy in the calendar', 'px2.canRequest': 'Employees can request time off from this policy (otherwise only HR/admins add it)',
      'px2.timespan': 'Part-day requests need a specific time span', 'px2.probDays': 'No requests during the first … days of employment', 'px2.probHint': 'For a probation period; empty = no restriction.',
      'px2.noOver': 'Do not allow booking more days than remain', 'px2.minNotice': 'Minimum days’ notice', 'px2.minDays': 'Minimum days per request', 'px2.maxDays': 'Maximum days per request',
      'px2.maxConsec': 'Maximum consecutive calendar days', 'px2.maxBlocks': 'Maximum separate requests per period', 'px2.kit': 'Keeping-in-touch days allowed', 'px2.reqUsed': 'Another policy must be fully used first',
      'px2.evBefore': 'Leave may start at most … days before the event', 'px2.evAfter': 'Leave must end within … days after the event',
      'px2.accrual': 'Accrue', 'px2.acc.year': 'Annually', 'px2.acc.month': 'Monthly', 'px2.reset': 'Period resets', 'px2.reset.cal': 'On 1 January', 'px2.reset.fixed': 'On a fixed date', 'px2.reset.start': 'On each person’s start anniversary',
      'px2.resetDate': 'Fixed reset date', 'px2.monthStart': 'Monthly accrual: give each month’s days at the start of the month', 'px2.monthExpire': 'Monthly accrual: unused days expire at the end of each month',
      'px2.monthAttr': 'With expiring months, days count in the month the', 'px2.ma.happens': 'time off happens', 'px2.ma.request': 'request is made',
      'px2.carry': 'Unused days at period end', 'px2.carry.none': 'Do not carry over', 'px2.carry.cap': 'Carry over up to a limit', 'px2.carry.all': 'Carry over all', 'px2.carryCap': 'Carry-over limit (days)', 'px2.maxAcc': 'Maximum balance (days)',
      'px2.negCarry': 'Carry overused days into the next period as a negative balance', 'px2.keep': 'Never reset: count usage over the whole employment', 'px2.termRecalc': 'When someone leaves, recalculate their allowance to their last day',
      'px2.prorate': 'New starters get', 'px2.pr.start': 'A share by start date (month counts if started by the 15th)', 'px2.pr.fullMonths': 'A share for full months only', 'px2.pr.full': 'The full allowance',
      'px2.pr.quarter1': 'By start quarter: 3/4, 1/2, 1/4, 1/8', 'px2.pr.quarter2': 'By start quarter: full, 2/3, 1/3, none', 'px2.lateDay': 'Do not count the start month if started after day', 'px2.lateDayHint': 'Empty = the 15th (or the 1st for full months).',
      'px2.tiers': 'Extra days by length of service', 'px2.tiersHint': 'years:days, e.g. “5:2, 10:4” = +2 days after 5 years, +4 after 10.', 'px2.perChild': 'Extra days per child',
      'px2.shared': 'Allowance can be shared with another person', 'px2.sharedHint': 'Pick the partner on each person’s Employment tab; both draw from one allowance.', 'px2.noAccrue': 'Do not accrue while on these policies',
      'px2.auto': 'Approve requests automatically', 'px2.approvers': 'Specific approvers for this policy', 'px2.override': 'Only these approvers (not the usual managers)', 'px2.dupTo': 'Also record requests under another policy',
      'px2.rep': 'Allow adding a replacement person', 'px2.repReq': 'Replacement is mandatory', 'px2.repTeam': 'Replacement only from the same team', 'px2.repAway': 'People away on this policy can still be picked as a replacement',
      'px2.route': 'While the person is away, their approvals go to', 'px2.route.away': 'Them (no change)', 'px2.route.replacement': 'Their replacement', 'px2.route.specified': 'A specified person', 'px2.routeTo': 'Specified person',
      'px2.details': '“Details” field', 'px2.det.show': 'Show', 'px2.det.required': 'Show and require', 'px2.det.hide': 'Hide', 'px2.fields': 'Additional fields below “Details”', 'px2.fieldsPh': 'Destination, Phone while away',
      'px2.fieldsHint': 'Comma-separated labels.', 'px2.attachBlaze': 'File attachments need file storage (the Blaze plan).',
      'px2.basis': 'Working days come from', 'px2.basis.pattern': 'The person’s working pattern (else calendar settings)', 'px2.basis.calendar': 'Calendar settings only', 'px2.hours': 'Default working hours per day',
      'px2.wkWork': 'Count weekends as workdays', 'px2.holWork': 'Count public holidays as workdays', 'px2.eligibility': 'Eligibility', 'px2.everyone': 'Everyone',
      'mon.1': 'January', 'mon.2': 'February', 'mon.3': 'March', 'mon.4': 'April', 'mon.5': 'May', 'mon.6': 'June', 'mon.7': 'July', 'mon.8': 'August', 'mon.9': 'September', 'mon.10': 'October', 'mon.11': 'November', 'mon.12': 'December',
      'req.for': 'For', 'req.me': 'me', 'req.t1': 'From', 'req.t2': 'To', 'req.kit': 'Keeping-in-touch days', 'req.kitHint': 'Working days during the leave, up to {n}; they do not count.', 'req.event': 'Event date',
      'req.eventHint': 'Start up to {b} days before, end within {a} days after.', 'req.replacement': 'Replacement person', 'bal.carry': '{n} carried over', 'f.sharePartner': 'Shares “{name}” with',
      'm.timesReq': 'Enter the start and end time.', 'm.kitMax': 'At most {n} keeping-in-touch days.', 'm.notAllowed': 'You cannot request this type of leave.', 'm.probation': 'This leave can be requested from {date}.',
      'm.minNotice': 'Request at least {n} days in advance.', 'm.minDays': 'At least {n} days per request.', 'm.maxDays': 'At most {n} days per request.', 'm.maxConsec': 'At most {n} consecutive days.',
      'm.reqUsed': 'Use your “{name}” first ({n} days left).', 'm.maxBlocks': 'At most {n} separate requests per period.', 'm.detailsReq': 'Fill in the details.', 'm.eventReq': 'Enter the event date.',
      'm.evBefore': 'The leave can start at most {n} days before the event.', 'm.evAfter': 'The leave must end within {n} days after the event.', 'm.repReq': 'Choose a replacement person.',
      'm.noOver': 'Not enough days left ({left} available).', 't.autoApproved': 'Time off booked (approved automatically)',
      'rg.people': 'People', 'rg.timeoff': 'Time off', 'rg.onboarding': 'Onboarding & offboarding', 'rg.other': 'Other',
      'rep.movements': 'Headcount movements', 'rep.gender': 'Gender', 'rep.age': 'Age', 'rep.service': 'Length of service', 'rep.emergency': 'Emergency contacts',
      'rep.custom': 'Custom report', 'rep.tooverview': 'Time off overview', 'rep.tostatus': 'Time off status', 'rep.toreports': 'Time off reports', 'rep.empreport': 'Employee reports', 'rep.replacement': 'Replacement persons',
      'rep.unused': 'Unused days', 'rep.bradford': 'Bradford factor', 'rep.allowances': 'Individual allowances', 'rep.longterm': 'Long-term leave', 'rep.misuse': 'Potential time off misuse', 'rep.onoverview': 'Overview',
      'rep.ontasks': 'Onboarding tasks', 'rep.offtasks': 'Offboarding tasks', 'rep.assets': 'Assets', 'rep.trainings': 'Training', 'rep.access': 'Access logs',
      'rep.group': 'Group', 'rep.by.team': 'By team', 'rep.by.location': 'By location', 'rep.by.status': 'By employment status', 'rep.by.company': 'By company', 'rep.by.jobCat': 'By job category', 'rep.by.role': 'By access role',
      'rep.month': 'Month', 'rep.starters': 'Starters', 'rep.leaversN': 'Leavers', 'rep.headcountEnd': 'Headcount at month end', 'rep.avgHead': 'Average headcount', 'rep.turn12': 'Turnover, last 12 months',
      'rep.firstYear': 'First-year turnover (share of leavers)', 'rep.retention': 'Retention, last 12 months', 'rep.leavers12': 'Leavers, last 12 months', 'rep.unknown': 'Not set', 'rep.ageBands': 'Age profile', 'rep.svcBands': 'Years of service',
      'rep.years': 'Years', 'rep.columns': 'Columns', 'rep.total': 'Total', 'rep.allowance': 'Allowance', 'rep.pendingD': 'Pending', 'rep.leftD': 'Left', 'rep.spells': 'Spells (S)', 'rep.daysD': 'Days (D)', 'rep.bradford': 'Bradford (S²×D)',
      'rep.bradfordSub': 'Last 52 weeks. Frequent short absences score higher than one long one.', 'rep.standard': 'Standard', 'rep.individual': 'Individual', 'rep.calDays': 'Calendar days', 'rep.longMin': 'At least … calendar days:',
      'rep.auto': 'Automatic', 'rep.occasions': 'Occasions', 'rep.misuseSub': 'Absences next to a weekend, a holiday or other leave, in the last 52 weeks.', 'rep.kindCol': 'Type', 'rep.tasksN': 'Tasks',
      'rep.doneN': 'Done', 'rep.overdue': 'Overdue', 'rep.due': 'Due', 'rep.done': 'Done', 'rep.overdueS': 'Overdue', 'rep.open': 'Open', 'rep.expiring': 'Expires within 30 days', 'rep.valid': 'Valid', 'rep.device': 'Device',
      'rep.accessAdmins': 'Only administrators see the sign-in log.',
      'rcol.name': 'Full name', 'rcol.email': 'Work email', 'rcol.company': 'Company', 'rcol.team': 'Team', 'rcol.title': 'Job title', 'rcol.location': 'Location', 'rcol.status': 'Employment status', 'rcol.start': 'Start date',
      'rcol.manager': 'Manager', 'rcol.empNo': 'Employee #', 'rcol.jobCat': 'Job category', 'rcol.role': 'Access role', 'rcol.gender': 'Gender', 'rcol.nationality': 'Nationality', 'rcol.age': 'Age', 'rcol.service': 'Years of service',
      'rcol.mobile': 'Mobile', 'rcol.city': 'City', 'cal.ics': 'Export calendar', 'sx.showHols': 'Show public holidays', 'sx.feed': 'Calendar export', 'sx.feedSub': 'What the exported calendar file (.ics) includes besides approved leave.',
      'sx.holCounts': 'Counts against the allowance (a working day)', 'sx.holCountsS': 'counts', 'sx.holTpl': 'Add Georgia’s public holidays for', 'sx.holTplAdd': 'Add', 'sx.holTplQ': 'Add these {n} holidays for {y}? You can delete any of them afterwards.',
      'sx.holTplNone': 'These holidays are already in the list.', 'sx.posDl': 'Download positions', 'sx.massCols': 'Columns', 'dash.customize': 'Customise', 'dash.customizeSub': 'Choose what your dashboard shows (on this device).',
      'wdg.posts': 'Announcements', 'wdg.tasks': 'My tasks', 'wdg.upcoming': 'Upcoming time off', 'wdg.team': 'Team calendar', 'wdg.anniv': 'Anniversaries', 'wdg.balance': 'My balance', 'wdg.ooo': 'Who is out',
      'prof.tasks': 'Tasks', 'gt.new': 'New task…', 'gt.by': 'from {name}', 'sg.recipes': 'Recipes', 'sp.recipes': 'Recipes',
      'crole.title': 'Custom roles', 'crole.sub': 'Extra permissions on top of a person’s access role, within their own company.', 'crole.add': 'Add role', 'crole.caps': 'Permissions', 'crole.delQ': 'Delete the role “{name}”?',
      'crole.announce': 'Announcements Administrator', 'crole.assets': 'Assets Administrator', 'crole.trainings': 'Trainings Administrator', 'crole.settings': 'Settings Administrator',
      'cap.announce': 'Post announcements', 'cap.assets': 'Manage assets', 'cap.trainings': 'Manage training', 'cap.reports': 'See reports', 'cap.approve': 'Approve all time off', 'cap.personal': 'See personal details', 'cap.settings': 'Change settings',
      'capd.announce': 'Publish and edit announcements for their company.', 'capd.assets': 'Record equipment given to people in their company; asset report.', 'capd.trainings': 'Record training for people in their company; training report.',
      'capd.reports': 'Open Reports for their company.', 'capd.approve': 'Approve or reject any request in their company.', 'capd.personal': 'View (not edit) employees’ personal details in their company.',
      'capd.settings': 'Change organisation settings (not people, roles or permissions).',
      'rcp.sub': 'Create workflows that act when something happens, like Sage Recipes. Tasks are created right away; sending email needs the Blaze plan.', 'rcp.add': 'Add recipe', 'rcp.baked': 'baked {n} times',
      'rcp.activate': 'Activate', 'rcp.pause': 'Pause', 'rcp.dup': 'Duplicate', 'rcp.delQ': 'Delete this recipe?', 'rcp.when': 'When this happens…', 'rcp.o.leave': 'Time off', 'rcp.o.employee': 'Employee', 'rcp.policy': 'Policy',
      'rcp.cond': 'Condition', 'rcp.condHint': 'Requested/approved/rejected/cancelled are for time off; added/left are for employees.', 'rcp.c.requested': 'is requested', 'rcp.c.approved': 'is approved', 'rcp.c.rejected': 'is rejected',
      'rcp.c.cancelled': 'is cancelled', 'rcp.c.added': 'is added', 'rcp.c.left': 'leaves', 'rcp.action': 'Do this action…', 'rcp.a.task': 'Create a task', 'rcp.a.email': 'Send email', 'rcp.target': 'For', 'rcp.t.specific': 'A specific person',
      'rcp.t.employee': 'The employee', 'rcp.t.manager': 'Their direct manager', 'rcp.targetId': 'Specific person', 'rcp.title': 'Task text', 'rcp.vars': 'Variables:', 'rcp.due': 'Due in … days', 'rcp.scope': 'This recipe applies to',
      'rcp.needsBlaze': 'needs Blaze', 'rcp.needTarget': 'Choose the person.', 'rcp.condMismatch': 'This condition does not fit the event type.',
      'nav.schedule': 'Schedule', 'nav.timesheets': 'Timesheets', 'nav.timesheetsS': 'Timesheets', 'sg.subscription': 'Subscription', 'sg.scheduling': 'Shift Scheduling', 'sg.timesheets': 'Timesheets',
      'sp.subscription': 'Modules', 'sp.schgeneral': 'General', 'sp.schgroups': 'Schedule groups', 'sp.schareas': 'Areas', 'sp.schtemplates': 'Shift templates',
      'sp.tsgeneral': 'General', 'sp.tsgroups': 'Timesheet groups', 'sp.tsovertime': 'Overtime policies', 'sp.tscats': 'Overtime categories', 'sp.tszones': 'Work zones', 'sp.tsprojects': 'Projects',
      'mod2.shifts': 'Shift Scheduling', 'mod2.timesheets': 'Timesheets', 'mod2.onboard': 'Onboarding', 'mod2.offboard': 'Offboarding',
      'sub.onD': 'Onboarding task templates, categories and workflows, automatic workflows for new employees by team, an Onboarding tab on profiles and onboarding reports.',
      'sub.offD': 'Offboarding task templates, categories and workflows, an Offboarding tab on profiles and offboarding reports.', 'sub.sub': 'Switch modules on for each company. The menus and settings appear only where a module is on.', 'sub.on': 'On',
      'sub.shiftsD': 'Plan shifts and rotas (weekends included), open shifts employees can pick up, availability, rules with time off.', 'sub.tsD': 'Record hours (clock in/out or by hand), submit and approve timesheets, overtime and TOIL, project hours.',
      'cap.scheduling': 'Scheduling admin', 'cap.timesheets': 'Timesheets admin', 'capd.scheduling': 'Create and publish shifts for every schedule group in their company.', 'capd.timesheets': 'See and approve all timesheets in their company.',
      'sch.admins': 'Scheduling administrators', 'sch.adminsSub': 'Give someone the “Scheduling admin” permission with a custom role (Permissions › Roles). Admins and HR can always schedule.',
      'sch.availOpt': 'Employees can advise their availability', 'sch.showQuarter': 'Show “Hours in quarter”', 'sch.vis': 'Who sees which schedules', 'sch.vis.own': 'Employees see only their own schedule groups',
      'sch.vis.all': 'Employees in schedule groups see all schedule groups', 'sch.vis.everyone': 'Everyone in the company sees all schedule groups', 'sch.midnight': 'Shifts over midnight in reports',
      'sch.mid.prev': 'Count the whole shift on the day it starts', 'sch.mid.split': 'Split at midnight', 'sch.ruleBook': 'Rules when booking time off', 'sch.ruleBookSub': 'What happens when someone requests time off on a day they have a shift.',
      'sch.ruleAdd': 'Rules when adding shifts', 'sch.ruleAddSub': 'Whether a manager may add a shift on a day the person has time off.', 'sch.rule.allow': 'Allow', 'sch.rule.notify': 'Allow and notify the group manager',
      'sch.rule.remove': 'Allow and remove the shift', 'sch.rule.deny': 'Do not allow', 'sch.groupsSub': 'Groups of people (e.g. a site or team) with their own managers, who create the schedule.', 'sch.managers': 'Managers',
      'sch.openOn': 'open shifts on', 'sch.addGroup': 'Add schedule group', 'sch.delQ': 'Delete this?', 'sch.enableOpen': 'Enable open shifts (employees pick them up)', 'sch.limits': 'Limits', 'sch.limitsSub': 'All optional. Checked when shifts are added or picked up.',
      'sch.l.maxShift': 'Max shift length (h)', 'sch.l.minRest': 'Min rest between shifts (h)', 'sch.l.breakAfter': 'Break required after (h)', 'sch.l.breakMin': 'Minimum break (min)', 'sch.l.maxWeek': 'Max hours per week', 'sch.l.maxMonth': 'Max hours per month', 'sch.l.maxDays': 'Max consecutive days',
      'sch.night': 'Enable “Night hours”', 'sch.nightFrom': 'Night hours from', 'sch.nightTo': 'Night hours to', 'sch.areasSub': 'Places or duties a shift can be for. Shown on shifts and used for filters.', 'sch.defaultFor': 'default for {n} people', 'sch.defaultArea': 'Default for',
      'sch.tplSub': 'Ready-made shifts to add with one click. A template for open shifts is used in the open-shift row.', 'sch.openShift': 'Open shift', 'sch.brkMin': '{n} min break', 'sch.allGroups': 'all groups',
      'sch.start': 'Start', 'sch.end': 'End', 'sch.brk': 'Unpaid break (min)', 'sch.area': 'Area', 'sch.tplGroups': 'Schedule groups that can use it', 'sch.tplOpen': 'Template for open shifts',
      'ts.admins': 'Timesheet administrators', 'ts.adminsSub': 'Give someone the “Timesheets admin” permission with a custom role. Admins, HR and timesheet group managers can approve.', 'ts.empExport': 'Employees can export their own timesheets',
      'ts.period': 'Timesheet period', 'ts.periodLen': 'Period length', 'ts.p.weekly': 'Weekly', 'ts.p.biweekly': 'Bi-weekly', 'ts.p.semimonthly': 'Semi-monthly', 'ts.p.monthly': 'Monthly', 'ts.monthStart': 'Monthly period starts on day',
      'ts.prefill': 'Pre-filling', 'ts.pf.none': 'Don’t pre-fill', 'ts.pf.pattern': 'Pre-fill from working pattern', 'ts.pf.shifts': 'Pre-fill from scheduled shifts', 'ts.holZero': 'Public holidays have 0 expected hours',
      'ts.dayHours': 'Standard day (h) when no working pattern', 'ts.minOtDay': 'Overtime only after (h per day)', 'ts.minOtDayHint': 'For part-time staff: overtime counts only after this many hours in a day.',
      'ts.viewing': 'Timesheet viewing', 'ts.showContract': 'Show contract hours', 'ts.showDiff': 'Show the difference', 'ts.showOt': 'Show total overtime', 'ts.future': 'Employees can open future periods',
      'ts.editing': 'Editing and submitting', 'ts.clockIn': 'Clock in / clock out (dashboard and phone)', 'ts.empEditClock': 'Employees can edit their clocked times', 'ts.autoAway': 'Submit automatically when away the whole period',
      'ts.reduce': 'Employees can enter fewer hours than their pattern', 'ts.editDays': 'Employees can edit each workday', 'ts.comments': 'Comments per day', 'ts.exactBreaks': 'Exact break start and end', 'ts.maxBreak': 'Longest break allowed (min)',
      'ts.alerts': 'Alerts', 'ts.alertDiff': 'Mark days that differ from the working pattern', 'ts.alertMore': 'Mark days with more hours than the pattern', 'ts.alertOver': 'Mark days longer than (h)',
      'ts.groupsSub': 'People in a timesheet group use timesheets; group managers approve them. Each group follows one overtime policy.', 'ts.otPolicy': 'Overtime policy', 'ts.noOt': 'none', 'ts.oneGroup': 'A person is in one timesheet group; ticking moves them here.',
      'ot.sub': 'How overtime is counted for each timesheet group, and whether it can be moved to a leave balance (time off in lieu).', 'ot.add': 'Add overtime policy', 'ot.m.daily': 'Daily', 'ot.m.period': 'Per period', 'ot.m.periodHidden': 'Per period, hidden from timesheet',
      'ot.md.daily': 'hours above the day’s working pattern; short days don’t offset', 'ot.md.period': 'hours above the period’s total; short days offset long ones', 'ot.md.periodHidden': 'like per period, but employees don’t see overtime',
      'ot.toil.none': 'Paid only', 'ot.toil.all': 'All overtime goes to a leave balance', 'ot.toil.split': 'Employee splits overtime between pay and a leave balance', 'ot.method': 'Tracking method', 'ot.toilQ': 'Time off in lieu (TOIL)',
      'ot.toilPolicy': 'Leave balance for TOIL', 'ot.cats': 'Overtime categories (daily only)', 'ot.catsHint': 'Break daily overtime into ranges and rates.', 'ot.noCats': 'No overtime categories yet (Overtime categories page).', 'ot.groups': 'Timesheet groups',
      'ot.allGroups': 'All timesheet groups', 'ot.needPolicy': 'Choose the leave balance for TOIL.', 'ot.catsSub': 'Ranges of daily overtime with their rates, e.g. first 2 hours ×1.5, then ×2; weekends and holidays ×2.',
      'ot.range': 'overtime hours {a}–{b}', 'ot.d.work': 'Working days', 'ot.d.off': 'Non-working days and holidays', 'ot.d.custom': 'Custom working days', 'ot.from': 'From hour', 'ot.to': 'To hour', 'ot.days': 'Applies to', 'ot.rate': 'Pay rate (×)',
      'ot.uncat': 'Other overtime', 'ot.repSub': 'From approved timesheets in the range.',
      'zn.sub': 'Clocking in is allowed only inside the person’s work zone (the phone shares its location when clocking).', 'zn.radius': 'radius {n} m', 'zn.lat': 'Latitude', 'zn.lng': 'Longitude', 'zn.r': 'Radius (m)', 'zn.here': 'Use my location', 'zn.noLoc': 'The location could not be read. Allow location access and try again.',
      'zn.outside': 'You are outside the work zone “{name}” ({m} m away).',
      'pj.sub': 'Projects to log hours against, with work packages and project managers who approve them.', 'pj.pkgs': 'Work packages', 'pj.pkgsPh': 'Design, Build, Testing', 'pj.managers': 'Project managers', 'pj.close': 'Close',
      'pj.project': 'Project', 'pj.pkg': 'Work package', 'pj.hours': 'Hours', 'pj.noMember': 'You are not assigned to any project.', 'pj.review': 'Project hours to review', 'pj.nothing': 'Nothing waiting.', 'pj.approvedH': 'Approved hours',
      'pj.st.draft': 'Draft', 'pj.st.submitted': 'Submitted', 'pj.st.approved': 'Approved', 'pj.st.declined': 'Declined',
      'sch.noGroups': 'You are not in a schedule group yet.', 'sch.noGroupsAdmin': 'Create schedule groups in Settings › Shift Scheduling and add people to them.', 'sch.publish': 'Publish shifts ({n})', 'sch.more': 'More', 'sch.copy': 'Copy schedule',
      'sch.clear': 'Clear schedule', 'sch.download': 'Download schedule', 'sch.workload': 'View workload', 'sch.ics': 'Export to calendar', 'sch.week': 'Week', 'sch.2w': '2 weeks', 'sch.month': 'Month', 'sch.allAreas': 'All areas',
      'sch.openShifts': 'Open shifts', 'sch.freeN': '{n} free', 'sch.addOpen': 'Add open shift', 'sch.addShift': 'Add shift', 'sch.h': 'h', 'sch.noMembers': 'No one in this group yet.', 'sch.legend': 'Faded shifts are drafts: employees see them after publishing.',
      'sch.editShift': 'Edit shift', 'sch.fromTpl': 'Shift template', 'sch.newShift': 'New shift', 'sch.shiftName': 'Shift name', 'sch.slots': 'Places to fill', 'sch.takenBy': 'Picked up by', 'sch.saveTpl': 'Save as shift template',
      'sch.copyOne': 'Copy to another day', 'sch.copyToQ': 'Copy to date (YYYY-MM-DD):', 'sch.shift': 'Shift', 'sch.time': 'Time', 'sch.hours': 'Hours', 'sch.release': 'Release shift', 'sch.releaseQ': 'Release this shift? Tell your manager, as they are not notified.',
      'sch.pick': 'Pick up', 'sch.noOpen': 'No open shifts that day.', 'sch.picked': 'Shift added to your schedule', 'sch.delShiftQ': 'Delete this shift?', 'sch.overrideQ': 'Add it anyway?',
      'sch.publishT': 'Publish shifts', 'sch.notify': 'Notify employees', 'sch.notifyHint': 'Each person gets a task on their dashboard (email needs the Blaze plan).', 'sch.publishBtn': 'Publish', 'sch.publishedT': 'Shifts published',
      'sch.notifyTask': 'New shifts have been published for you', 'sch.copySub': 'Copy the week {from} – {to} to:', 'sch.copyBtn': 'Copy', 'sch.copied': '{n} shifts copied', 'sch.skipped': '{n} skipped (limits or overlaps)',
      'sch.clearBtn': 'Clear', 'sch.clearQ': 'Delete these shifts?', 'sch.scheduledShifts': 'Scheduled shifts', 'sch.scheduledHours': 'Scheduled hours', 'sch.hoursPerDay': 'Hours per day', 'sch.published': 'Published', 'sch.draft': 'Draft',
      'sch.myShifts': 'My shifts', 'sch.noShifts': 'No shifts in the next two weeks.', 'sch.nightHours': 'Night hours', 'sch.weekendHours': 'Weekend hours',
      'sch.e.overlap': 'This overlaps another shift of the same person.', 'sch.e.maxShift': 'Longer than the {n} h limit.', 'sch.e.break': 'Shifts over {h} h need at least a {m}-minute break.', 'sch.e.rest': 'Less than {n} h rest from another shift.',
      'sch.e.maxWeek': 'Over {n} h in the week.', 'sch.e.maxMonth': 'Over {n} h in the month.', 'sch.e.maxDays': 'More than {n} days in a row.', 'sch.e.leave': 'The person has {name} that day.', 'sch.e.bookDeny': 'You have {n} shifts on these dates; this leave type cannot be booked over shifts.',
      'sch.taskOverlap': '{name} requested time off over {n} shift(s): {dates}', 'sch.taskRemoved': '{name} booked time off; {n} shift(s) removed: {dates}',
      'av.title': 'Availability', 'av.kind': 'I am', 'av.able': 'Able to work', 'av.oncall': 'On call', 'av.unavailable': 'Unavailable', 'av.add': 'Advise availability', 'av.allDay': 'Leave the times empty for the whole day.',
      'px2.basis.shifts': 'The person’s scheduled shifts (shift workers)',
      'ts.tabSheets': 'Timesheets', 'ts.tabProjects': 'Projects', 'ts.notInGroup': 'You are not in a timesheet group.', 'ts.current': 'Current period', 'ts.st.open': 'Not submitted', 'ts.st.submitted': 'Submitted', 'ts.st.approved': 'Approved', 'ts.st.declined': 'Declined',
      'ts.declinedNote': 'Declined', 'ts.day': 'Day', 'ts.contract': 'Contract', 'ts.brk': 'Break (min)', 'ts.worked': 'Worked', 'ts.diff': 'Difference', 'ts.totalWorked': 'Total worked', 'ts.overtime': 'Overtime', 'ts.toilShort': 'To leave balance (h)',
      'ts.submit': 'Submit', 'ts.approveWithout': 'Approve without submission', 'ts.submitted': 'Timesheet submitted', 'ts.submitT': 'Submit timesheet', 'ts.toilQ': 'Hours to move to “{name}” (rest is paid)', 'ts.toilHint': 'Up to {n} h.',
      'ts.toilAll': 'All overtime goes to “{name}”.', 'ts.declineT': 'Decline timesheet', 'ts.declineSub': 'The person can correct and resubmit it. If it was already sent to accounting, tell them.', 'ts.notifyEmp': 'Notify the employee',
      'ts.approvedT': 'Timesheet approved', 'ts.declinedTask': 'Your timesheet from {from} was declined', 'ts.maxBreakW': 'Breaks capped at {n} min.', 'ts.noReduce': 'Hours below the working pattern are not allowed.', 'ts.periods': 'Periods',
      'clk.title': 'Time clock', 'clk.locked': 'This period is already approved. Ask your manager to reopen it.', 'mod.loading': 'Loading…',
      'set.search': 'Search settings', 'set.searchNone': 'Nothing found', 'su.title': 'What is left to set up', 'su.sub': 'A module works once these steps are done. Click a step to open its page.', 'su.left': '{n} left', 'su.open': 'See the setup steps',
      'su.sGroup': 'Create a schedule group', 'su.sMan': 'Choose its manager', 'su.sMem': 'Add its members', 'su.sTpl': 'Add a shift template', 'su.tGroup': 'Create a timesheet group', 'su.tMan': 'Choose its manager', 'su.tMem': 'Add its members', 'su.tOt': 'Give each group an overtime policy',
      'su.fTasks': 'Add tasks', 'su.fFlow': 'Put the tasks into a workflow', 'clk.in': 'Clock in', 'clk.out': 'Clock out', 'clk.since': 'Clocked in since {t}', 'clk.today': 'Today: {h}', 'clk.notYet': 'Not clocked in today', 'clk.inDone': 'Clocked in at {t}', 'clk.outDone': 'Clocked out at {t}',
      'rg.work': 'Shifts & timesheets', 'rep.tshours': 'Timesheet hours', 'rep.overtime': 'Overtime', 'rep.projects': 'Project hours', 'rep.shifthours': 'Shift hours',
      'sg.general': 'General', 'sg.timeoff': 'Time off', 'sg.calendar': 'Calendar', 'sg.security': 'Security',
      'sp.general': 'General', 'sp.policies': 'Policies', 'sp.allowances': 'Individual allowances', 'sp.approvers': 'Time off approvers', 'sp.calgen': 'Calendar settings', 'sp.holgroups': 'Public holiday groups',
      'sp.holidays': 'Public holidays', 'sp.workdays': 'Custom working days', 'sp.blackout': 'Blackout dates', 'sp.security': 'Security',
      'sx.lang': 'Default system language', 'sx.langUser': 'As each person chooses', 'sx.langHint': 'Used for people who have not picked a language themselves.', 'sx.datefmt': 'Date format',
      'sx.companies': 'Companies and logos', 'sx.companiesSub': 'Company names, logos and brand colours are managed per company.',
      'sx.allowSub': 'Edit individual allowances for specific employees. Empty fields use the policy’s standard allowance (shown in grey).',
      'sx.apprSub': 'Who receives each person’s time off requests for approval. Admins and the HR of their company can always approve.', 'sx.admins': 'Admins', 'sx.yes': 'Yes',
      'sx.weekStart': 'First day of the week', 'sx.weekStartSub': 'Calendars start on this day.', 'sx.monday': 'Monday', 'sx.sunday': 'Sunday',
      'sx.weekend': 'Weekend days', 'sx.weekendSub': 'These days are not working days and are not counted in requests.', 'sx.showBdays': 'Show birthdays', 'sx.showAnniv': 'Show work anniversaries',
      'sx.order': 'Calendar ordering', 'sx.ord.team-first': 'By teams & first name', 'sx.ord.team-last': 'By teams & last name', 'sx.ord.first': 'By first name (no teams)',
      'sx.longTerm': 'Long-term leave', 'sx.longAll': 'Show everyone who is on long-term leave', 'sx.longHide': 'Hide people whose current leave is longer than', 'sx.days': 'days',
      'sx.holGroupsSub': 'Groups of people who share the same public holidays (e.g. per company or country). A holiday without groups applies to everyone.', 'sx.eligibility': 'Members',
      'sx.hgMembersSub': 'A person belongs to one holiday group; ticking them here moves them from any other group.', 'sx.allGroups': 'Everyone', 'sx.groupsHint': 'Leave all unticked to apply it to everyone.',
      'cal.everyone': 'Everyone',
      'wd.0': 'Sunday', 'wd.1': 'Monday', 'wd.2': 'Tuesday', 'wd.3': 'Wednesday', 'wd.4': 'Thursday', 'wd.5': 'Friday', 'wd.6': 'Saturday',
      'set.saved': 'Settings saved', 'set.edit': 'Edit', 'to.requestsN': '{n} requests', 'set.dateReq': 'Choose the date(s) first.', 'set.adminsOnly': 'Only administrators can change settings.',
      'm.blackout': 'Leave cannot be booked on {dates}{note}.', 'm.idleOut': 'You were signed out after a period of inactivity.', 'lt.remote': 'Remote work',
      'c.GE': 'Georgia', 'c.AM': 'Armenia', 'c.AZ': 'Azerbaijan', 'c.TR': 'Turkey', 'c.UA': 'Ukraine', 'c.DE': 'Germany', 'c.GB': 'United Kingdom', 'c.US': 'United States', 'c.OT': 'Other',
      'dash.welcome': 'Welcome, {name}', 'dash.sPending': '{n} awaiting approval', 'dash.sOut': '{n} out today', 'dash.sLeft': '{n} days of leave left', 'dash.tasks': 'My tasks', 'dash.caughtUp': 'All caught up!', 'dash.upcoming': 'Upcoming time off', 'dash.noUpcoming': 'You have no upcoming time off', 'dash.history': 'History',
      'dash.twoWeeks': '{team} - Next two weeks', 'dash.anniv': 'Anniversaries', 'dash.noAnniv': 'No anniversaries in the next 30 days', 'dash.balance': 'My balance', 'dash.ooo': 'Out of office today', 'dash.allIn': 'Everyone is in the office today',
      'dash.taskApprove': '<b>{name}</b> requested {policy} · {dates}',
      'cel.bday': '<b>{name}</b> is celebrating a birthday {when} ({date})', 'cel.anniv': '<b>{name}</b> is celebrating {n} at {org} {when} ({date})',
      'when.today': 'today', 'when.tomorrow': 'tomorrow', 'when.in': 'in {n} days',
      'ooo.back': 'back after {n} days', 'ooo.back1': 'back tomorrow',
      'bal.available': '{n} days available', 'bal.nextYear': '{y}: {n} left', 'bal.used': '{n} days used', 'bal.updated': 'updated at {date}', 'bal.pending': '{n} pending', 'bal.prorated': 'prorated', 'to.prorated': 'Prorated from start date {date} (full year: {n} days)',
      'dept.general': 'General', 'dept.people': 'People', 'loc.tbilisi': 'Tbilisi', 'loc.batumi': 'Batumi', 'loc.kutaisi': 'Kutaisi', 'loc.remote': 'Remote',
      'cal.search': 'Search', 'cal.allTeams': 'All teams', 'cal.period': 'Period', 'cal.p2': 'Next 2 weeks', 'cal.p4': 'Next 4 weeks', 'cal.pm': 'Month', 'cal.holiday': 'Public holiday', 'cal.pendingLegend': 'Pending approval', 'cal.nobody': 'No people to show.', 'cal.bday': 'Birthday', 'cal.anniv': 'Work anniversary',
      'h.ny': 'New Year', 'h.xmas': 'Orthodox Christmas', 'h.epiph': 'Epiphany', 'h.mother': "Mother's Day", 'h.women': "International Women's Day", 'h.unity': 'National Unity Day', 'h.victory': 'Victory Day', 'h.andrew': "St. Andrew's Day", 'h.family': 'Family Sanctity Day', 'h.indep': 'Independence Day', 'h.mary': 'Mariamoba', 'h.svetitskhoveli': 'Svetitskhovloba', 'h.george': 'Giorgoba', 'h.easter': 'Orthodox Easter',
      'prof.employee': 'Employee', 'prof.personal': 'Personal', 'prof.timeoff': 'Time off',
      'f.picture': 'Profile picture', 'f.positions': 'Positions', 'f.mostRecent': 'Most recent', 'f.since': 'Since {date}', 'f.workEmail': 'Work email', 'f.workPhone': 'Work phone', 'f.start': 'Employment start date', 'f.empStatus': 'Employment status', 'f.manager': 'Direct manager', 'f.team': 'Team', 'f.current': 'current', 'f.location': 'Location', 'f.save': 'Save',
      'f.admin': 'Admin settings', 'f.name': 'Full name', 'f.title': 'Job title', 'f.role': 'Access role', 'f.teamLead': 'Team manager', 'f.teamLeadHint': 'Sees and approves the requests of everyone in their team ({team}).',
      'f.approver': 'Additional approver', 'f.approverHint': 'Also receives this person’s requests for approval, besides the direct manager and HR.',
      'f.allowances': 'Individual allowances', 'f.allowancesHint': 'Leave a field empty to use the standard allowance shown.', 'f.leftDate': 'Last working day', 'f.leftReason': 'Reason for leaving', 'f.leftReasonSel': 'Select a reason',
      'lr.voluntary': 'Voluntary', 'lr.involuntary': 'Involuntary', 'lr.new_job': 'New job', 'lr.relocation': 'Moving location', 'lr.retirement': 'Retirement', 'lr.abandonment': 'Job abandonment', 'lr.death': 'Death',
      'lr.misconduct': 'Misconduct', 'lr.absenteeism': 'Absenteeism', 'lr.performance': 'Unsatisfactory performance', 'lr.not_fit': 'Not fit for role', 'lr.layoff': 'Layoff', 'f.hrOf': 'Manages companies', 'f.hrOfHint': 'HR sees and manages only these companies: their people, personal details, time off and branding.', 'f.status': 'Status', 'f.none': 'None', 'f.reportsTo': 'Reports to', 'f.select': 'Select…',
      'f.dob': 'Date of birth', 'f.age': '{n} years old', 'f.street': 'Street 1', 'f.city': 'City', 'f.postcode': 'Postcode', 'f.country': 'Country', 'f.homePhone': 'Home phone', 'f.mobile': 'Mobile phone', 'f.personalEmail': 'Personal e-mail', 'f.pid': 'Personal Identification number', 'f.tax': 'Tax reference number', 'f.children': 'Children',
      'dur.y': '{n} year', 'dur.ys': '{n} years', 'dur.m': '{n} month', 'dur.ms': '{n} months', 'dur.d': '{n} day', 'dur.ds': '{n} days',
      'to.summary': 'Time off summary', 'to.balances': 'Time off balances', 'to.balancesSub': 'Select a policy to view detailed balance and information.', 'to.searchPolicy': 'Search by policy name',
      'to.available': 'Available', 'to.of': '<b>{n}</b> of {m} days', 'to.usedL': 'Used', 'to.days': '<b>{n}</b> days', 'to.viewDetails': 'View details', 'to.showMore': 'Show more', 'to.showLess': 'Show less',
      'to.requests': 'Time off requests', 'to.allPolicies': 'All policies', 'to.allYears': 'All years', 'to.allStatuses': 'All statuses', 'to.upcoming': 'Upcoming time off', 'to.past': 'Past time off',
      'to.dates': 'Time off dates', 'to.policy': 'Policy', 'to.status': 'Status', 'to.requestDate': 'Request date', 'to.details': 'Details',
      'to.allDay': 'All day', 'to.first': 'First part of the day, 4 hours', 'to.second': 'Second part of the day, 4 hours', 'to.nDays': '{n} working days',
      'to.allDayS': 'all day', 'to.firstS': 'first part of the day, 4 hours', 'to.secondS': 'second part of the day, 4 hours',
      'to.ago': '{n} days ago', 'to.agoToday': 'today', 'to.none': 'No time off requests', 'to.history': 'Time off history', 'to.awaiting': 'Awaiting your approval',
      'req.title': 'New time off request', 'req.required': 'indicates required information', 'req.policy': 'Time off policy', 'req.selectPolicy': 'Select a time off policy', 'req.single': 'Single day', 'req.multi': 'Multi date',
      'req.date': 'Date', 'req.start': 'Start date', 'req.end': 'End date', 'req.partDay': 'Part day', 'req.partOf': 'Part of the day', 'req.first': 'First half', 'req.second': 'Second half', 'req.hours': '4 hours', 'req.details': 'Details',
      'req.submit': 'Submit', 'req.cancel': 'Cancel', 'req.daysAvail': '{n} days available', 'req.daysAvailY': '{y}: {n} days available', 'req.uses': 'This request uses {n} working days.', 'req.split': 'Each year’s days come off that year’s allowance ({parts}).',
      'co.directory': 'Directory', 'co.org': 'Org Chart', 'co.title': 'Company directory', 'co.filters': 'Select filters', 'co.teams': 'Teams', 'co.allTeams': 'All teams', 'co.locations': 'Locations', 'co.allLocations': 'All locations',
      'co.working': 'Working status', 'co.everyone': 'Everyone', 'co.workingNow': 'Working', 'co.away': 'Away', 'co.count': '{n} employees', 'co.sortBy': 'Sort by: {x}', 'co.firstAZ': 'First name (A to Z)', 'co.firstZA': 'First name (Z to A)', 'co.lastAZ': 'Last name (A to Z)',
      'co.grid': 'Grid view', 'co.list': 'List view', 'co.add': 'Add employee', 'co.none': 'No employees match the filters.',
      'cos.all': 'All companies', 'cos.allMine': 'All my companies', 'cos.manage': 'Manage companies', 'cos.company': 'Company', 'cos.title': 'Companies', 'cos.sub': 'Companies managed by the HR team. Admins can switch between them in the top bar.',
      'cos.newName': 'New company name', 'cos.add': 'Add company', 'cos.people': '{n} employees', 'cos.del': 'Delete', 'cos.cantDel': 'Move its employees to another company first.', 'cos.delConfirm': 'Delete company "{name}"?', 'cos.nameReq': 'Company name is required.', 'cos.save': 'Save names', 'cos.view': 'View',
      'cos.edit': 'Edit company', 'cos.newTitle': 'New company', 'cos.name': 'Company name', 'cos.logo': 'Logo', 'cos.logoHint': 'PNG, JPG or SVG. Colours are picked from the logo automatically.', 'cos.upload': 'Upload logo', 'cos.change': 'Change logo',
      'cos.colors': 'Brand colours', 'cos.primary': 'Main colour', 'cos.accent': 'Accent colour', 'cos.auto': 'Detected from the logo — adjust if needed.', 'cos.preview': 'Preview', 'cos.logoReq': 'Please upload the company logo.', 'cos.logoBad': 'Could not read this image file.', 'cos.logoBig': 'The logo file is too large. Please use a smaller image.', 'cos.back': 'Back', 'cos.saveCo': 'Save company', 'cos.noLogo': 'No logo',
      'b.request': 'Request time off', 'b.approve': 'Approve', 'b.reject': 'Reject', 'b.withdraw': 'Cancel request', 'b.close': 'Close', 'b.delete': 'Delete employee', 'b.today': 'Today',
      'm.policyReq': 'Please select a time off policy.', 'm.dateReq': 'Please select the date(s).', 'm.endBeforeStart': 'End date must be on or after the start date.', 'm.noWorkdays': 'The selected dates have no working days.',
      'm.exceeds': 'This exceeds your balance ({left} days available). Submit anyway?', 'm.exceedsY': 'This exceeds your {y} balance ({left} days available). Submit anyway?', 'm.nameReq': 'Name is required.', 'm.delConfirm': 'Delete this employee and all of their records?',
      'ph.add': 'Add photo', 'ph.change': 'Change photo', 'ph.remove': 'Remove photo', 'ph.removeQ': 'Remove the profile photo?', 'ph.bad': 'This file could not be opened as a picture.', 'ph.saved': 'Photo saved', 'ph.gone': 'Photo removed',
      't.saved': 'Saved', 't.requested': 'Time off request submitted', 't.approved': 'Request approved', 't.rejected': 'Request rejected', 't.withdrawn': 'Request cancelled', 't.deleted': 'Employee deleted', 't.added': 'Employee added'
    },
    ka: {
      'nav.dashboard': 'მთავარი', 'nav.calendar': 'კალენდარი', 'nav.profile': 'ჩემი პროფილი', 'nav.company': 'კომპანია', 'nav.timeoff': 'შვებულება', 'nav.reports': 'რეპორტები', 'rep.overview': 'მიმოხილვა', 'rep.balances': 'ბალანსები', 'rep.pending': 'ელოდება დამტკიცებას', 'rep.ledger': 'შვებულებების რეესტრი', 'rep.dates': 'დაბადების დღეები და წლისთავები', 'rep.leavers': 'წასულები',
      'rep.export': 'Excel-ში ექსპორტი', 'rep.left': 'დარჩა', 'rep.used': 'გამოყენ.', 'rep.days': 'დღე', 'rep.requested': 'მოთხოვნის თარიღი', 'rep.decidedBy': 'გადაწყვიტა', 'rep.event': 'მოვლენა', 'rep.when': 'როდის', 'rep.type': 'ტიპი',
      'rep.headcount': 'თანამშრომლები', 'rep.hired30': 'აყვანილი ბოლო 30 დღეში', 'rep.left30': 'წასული ბოლო 30 დღეში', 'rep.turnover': 'დენადობა ამ წელს', 'rep.turnoverSub': 'ამ წელს წავიდა {n}',
      'rep.avgAge': 'საშუალო ასაკი', 'rep.avgService': 'საშუალო სტაჟი', 'rep.yrs': 'წ.', 'rep.outToday': 'დღეს არ არის', 'rep.awaiting': 'ელოდება დამტკიცებას', 'rep.byTeam': 'თანამშრომლები გუნდების მიხედვით',
      'rep.rows': '{n} ჩანაწერი', 'rep.empty': 'ამ ფილტრებით არაფერი მოიძებნა.', 'nav.profileS': 'პროფილი',
      'tb.quick': 'სწრაფი მოქმედებები', 'tb.newTimeOff': 'ახალი შვებულება', 'tb.signout': 'გასვლა',
      'login.title': '{app} — შესვლა', 'login.sub': 'შეიყვანეთ სამსახურის ელფოსტა და გამოგიგზავნით შესვლის ბმულს. პაროლი არ არის საჭირო.', 'login.email': 'სამსახურის ელფოსტა', 'login.send': 'ბმულის გაგზავნა',
      'login.sent': 'შესვლის ბმული გაიგზავნა მისამართზე {email}. გახსენით ის ამავე მოწყობილობაზე.', 'login.again': 'სხვა ელფოსტის გამოყენება', 'login.confirm': 'შესვლის დასასრულებლად დაადასტურეთ ელფოსტა.', 'login.finish': 'შესვლა',
      'login.err': 'ბმული ვერ გაიგზავნა ({msg}).', 'login.badLink': 'ბმული არასწორია ან ვადაგასულია. მოითხოვეთ ახალი.', 'login.loading': 'იტვირთება…',
      'login.sentApp': 'შესვლის ბმული გაიგზავნა მისამართზე {email}. ნუ გახსნით: Mail-ში ხანგრძლივად დააჭირეთ ბმულს, აირჩიეთ „Copy Link“ და ჩასვით ქვემოთ.',
      'login.paste': 'ტელეფონზე აპში შედიხართ? ფოსტის აპში ხანგრძლივად დააჭირეთ ბმულს, დააკოპირეთ და ჩასვით აქ.',
      'login.pasteLabel': 'შესვლის ბმული', 'login.pasteBtn': 'ამ ბმულით შესვლა',
      'login.pasteBad': 'ეს შესვლის ბმულს არ ჰგავს. დააკოპირეთ მთლიანი ბმული წერილიდან.',
      'ios.title': 'დააყენეთ {app} iPhone-ზე', 'ios.body': 'დააჭირეთ {share} Share-ს, შემდეგ „Add to Home Screen“-ს.', 'ios.close': 'დახურვა',
      'and.title': 'დააყენეთ {app} აპი', 'and.body': 'მთავარ ეკრანზე გამოჩნდება და სრულ ეკრანზე გაიხსნება.', 'and.install': 'დაყენება', 'menu.install': 'აპის დაყენება',
      'noaccess.title': 'წვდომა ჯერ არ გაქვთ', 'noaccess.sub': '{email} არ არის {app}-ის თანამშრომლების სიაში. სთხოვეთ HR-ს დაგამატოთ.',
      'm.emailReq': 'სამსახურის ელფოსტა სავალდებულოა.', 'm.emailExists': 'ამ ელფოსტით თანამშრომელი უკვე არსებობს.', 'm.hrOfReq': 'მონიშნეთ ერთი კომპანია მაინც.', 'm.coNotYours': 'თანამშრომლის დამატება მხოლოდ თქვენს კომპანიებში შეგიძლიათ.', 'm.saveFail': 'ვერ შეინახა ({msg}). ცვლილება გაუქმდა.',
      'sb.search': 'თანამშრომლის ძებნა', 'sb.none': 'ვერ მოიძებნა',
      'role.admin': 'ადმინისტრატორი', 'role.hr': 'HR', 'role.manager': 'მენეჯერი', 'role.employee': 'თანამშრომელი',
      'st.active': 'აქტიური', 'st.left': 'წასული',
      'es.full': 'სრული განაკვეთი', 'es.part': 'ნახევარი განაკვეთი', 'es.contract': 'კონტრაქტორი',
      'ls.pending': 'მოლოდინში', 'ls.approved': 'დამტკიცებული', 'ls.rejected': 'უარყოფილი', 'ls.cancelled': 'გაუქმებული',
      'lt.annual': 'ანაზღაურებადი შვებულება', 'lt.sick': 'ბიულეტენი', 'lt.late': 'დაგვიანება', 'lt.early': 'ადრე გასვლა', 'lt.business': 'მივლინება', 'lt.bonus': 'ბონუს დღე', 'lt.training': 'ტრენინგი', 'lt.unpaid': 'უხელფასო შვებულება', 'lt.study': 'სასწავლო შვებულება', 'lt.maternity': 'დეკრეტული შვებულება (ანაზღაურებადი)', 'lt.matunpaid': 'დეკრეტული შვებულება (უხელფასო)', 'lt.masked': 'ოფისში არ არის',
      'nav.settings': 'პარამეტრები', 'set.policies': 'შვებულების ტიპები', 'set.calendar': 'კალენდარი', 'set.security': 'უსაფრთხოება',
      'set.policy': 'შვებულების ტიპი', 'set.allowance': 'წლიური ლიმიტი', 'set.unlimited': 'ულიმიტო (მხოლოდ აღრიცხვა)', 'set.halfDays': 'ნახევარი დღე', 'set.inCalendar': 'კალენდარში',
      'set.shownName': 'ჩანს სახელი', 'set.active': 'აქტიური', 'set.inactive': 'გამორთული', 'set.addPolicy': 'ტიპის დამატება', 'set.editPolicy': 'ტიპის რედაქტირება', 'set.newPolicy': 'ახალი ტიპი',
      'set.name': 'სახელი', 'set.nameHint': 'ცარიელი = სტანდარტული სახელი: {name}', 'set.color': 'ფერი', 'set.allowHint': 'დღეები წელიწადში. ცარიელი = ლიმიტის გარეშე (მხოლოდ აღირიცხება).',
      'set.allowHalf': 'ნახევარი დღის მოთხოვნა დაშვებულია', 'set.mask': 'კოლეგები ტიპის ნაცვლად ხედავენ „ოფისში არ არის“', 'set.maskHint': 'თავად თანამშრომელი, ადმინისტრატორები, HR და დამმტკიცებელი ტიპს ისევ ხედავენ.',
      'set.activeL': 'აქტიური (შეიძლება მოთხოვნა)', 'set.delPolicy': 'წაშლა', 'set.delPolicyQ': 'წავშალოთ ტიპი „{name}“?', 'set.inUse': 'ეს ტიპი {n} მოთხოვნაშია გამოყენებული; წაშლის ნაცვლად გამორთეთ.',
      'set.blackout': 'აკრძალული დღეები', 'set.blackoutSub': 'დღეები, როცა შვებულების მოთხოვნა არ შეიძლება (მაგ. წლის დახურვა).', 'set.from': 'დან', 'set.to': 'მდე', 'set.note': 'შენიშვნა', 'set.except': 'მაინც დაშვებულია',
      'set.add': 'დამატება', 'set.none': 'ჯერ არაფერია.', 'set.extraHol': 'უქმე დღეები', 'set.extraHolSub': 'დასვენების დღეები, რომლებიც სამუშაო დღედ არ ითვლება. „ყოველ წელს“ მონიშნე, თუ უქმე ყოველ წელს ერთსა და იმავე თარიღზეა; მოძრავი (მაგ. აღდგომა) თითოეული წლისთვის ცალკე შეიყვანე.', 'set.yearly': 'ყოველ წელს',
      'set.workdays': 'სამუშაო შაბათ-კვირა', 'set.workdaysSub': 'შაბათი ან კვირა, რომელიც სამუშაო დღეა; ამ დღის შვებულება ბალანსს აკლდება.', 'set.date': 'თარიღი',
      'set.idle': 'ავტომატური გასვლა', 'set.idleSub': 'სისტემიდან გამოყვანა, თუ ამდენ ხანს არ იყენებენ აპს.', 'set.idleOff': 'გამორთული', 'set.minutes': '{n} წუთი', 'set.hours': '{n} საათი',
      'sg.employee': 'თანამშრომლის მონაცემები', 'sp.teams': 'გუნდები', 'sp.orgchart': 'ორგსტრუქტურა', 'sp.positions': 'პოზიციები', 'sp.jobcats': 'სამუშაო კატეგორიები', 'sp.locations': 'ლოკაციები', 'sp.customfields': 'დამატებითი ველები',
      'sp.diversity': 'მრავალფეროვნება', 'sp.reasons': 'წასვლის მიზეზები', 'sp.statuses': 'დასაქმების სტატუსები და გრაფიკები', 'sp.languages': 'ენები', 'sp.massedit': 'მასობრივი რედაქტირება',
      'sx.teamsSub': 'გუნდები კომპანიების მიხედვით, წევრები და გუნდის მენეჯერები (გუნდის მენეჯერს პროფილზე მონიშნავ).', 'sx.teamMemSub': 'მონიშნულები ამ გუნდში არიან; მოხსნილი გადადის „ზოგადში“.',
      'sx.orgSub': 'ორგსტრუქტურა იმის მიხედვით აიგება, ვინ ვის ექვემდებარება. აქ თითოეულს უშუალო ხელმძღვანელი მიუთითე.', 'sx.posSub': 'ორგანიზაციის პოზიციები; თანამდებობის ჩაწერისას შემოგთავაზებს.',
      'sx.jobSub': 'როლების დაჯგუფება კატეგორიებად; თითოეულ პროფილზე აირჩევ.', 'sx.locSub': 'ოფისების ლოკაციები, რომლებსაც თანამშრომლებს მიანიჭებ.', 'sx.divSub': 'რასის/ეთნიკური კუთვნილების ვარიანტები, ჩანს „პირადი“ ჩანართზე.',
      'sx.cfSub': 'დამატებითი ველები „სამსახურებრივი“ ან „პირადი“ ჩანართზე.', 'sx.cfType': 'ტიპი', 'sx.cfSection': 'ჩანართი', 'sx.cfOptions': 'ვარიანტები (სიისთვის)', 'sx.cfOptionsPh': 'ვარიანტი 1, ვარიანტი 2, …', 'sx.cfNeedOptions': 'შეიყვანე ვარიანტები მძიმით გამოყოფილი.',
      'sx.cf.text': 'ტექსტი', 'sx.cf.number': 'რიცხვი', 'sx.cf.date': 'თარიღი', 'sx.cf.select': 'სია',
      'sx.reasonsSub': 'მიზეზები, რომლებიც თანამშრომლის წასვლისას აირჩევა.', 'sx.empNo': 'თანამშრომლის ნომერი', 'sx.empNoSub': 'ახალ თანამშრომელს შემდეგი ნომერი ავტომატურად მიენიჭება.', 'sx.empNoAuto': 'ავტომატურად მინიჭება, დაწყებული ნომრიდან',
      'sx.statuses': 'დასაქმების სტატუსები', 'sx.patterns': 'სამუშაო გრაფიკები', 'sx.patternsSub': 'საათები კვირის დღეების მიხედვით. გრაფიკზე მყოფი მუშაობს მხოლოდ საათებიან დღეებში; დანარჩენებს დასვენების დღეების პარამეტრი ეხება.',
      'sx.perWeek': 'კვირაში {n} სთ', 'sx.pat.none': 'ყველა სტანდარტულ კვირაზეა (დასვენების დღეების პარამეტრით).', 'sx.pat.std': 'სტანდარტული კვირა',
      'sx.langsSub': 'ენა, რომელსაც თანამშრომელი ხედავს, თუ თავის მოწყობილობაზე თავად არ აურჩევია.', 'sx.langMemSub': 'მონიშნულებს ეს ენა ნაგულისხმევად ექნებათ.',
      'sx.massSub': 'თანამდებობის, გუნდის, ლოკაციის და დასაქმების სტატუსის შეცვლა ბევრ თანამშრომელზე ერთად.',
'tp.news': 'კომპანიის სიახლეები', 'tp.events': 'ღონისძიებები', 'tp.joiners': 'ახალი თანამშრომლები', 'tp.action': 'საჭიროა თქვენი მოქმედება', 'tp.breaking': 'მნიშვნელოვანი სიახლე',
      'f.jobCat': 'სამუშაო კატეგორია', 'f.pattern': 'სამუშაო გრაფიკი', 'f.empNo': 'თანამშრომლის №', 'f.ethnicity': 'რასა / ეთნიკური კუთვნილება', 'es.intern': 'სტაჟიორი',
      'sg.permissions': 'უფლებები', 'sp.pglobal': 'ზოგადი', 'sp.proles': 'როლები', 'sp.pmatrix': 'უფლებები', 'sp.padmins': 'ადმინისტრატორები', 'sp.pemployees': 'თანამშრომლები',
      'px.globalSub': 'ეს პარამეტრები ყველას ეხება, ადმინისტრატორების ჩათვლით.', 'px.tabs': 'პროფილის ჩანართები', 'px.fields': '„პირადი“ ჩანართზე ნაჩვენები ველები', 'px.widgets': 'მთავარი გვერდის ბლოკები',
      'px.annivJobs': 'სამსახურის წლისთავები „იუბილეებში“', 'px.annivBdays': 'დაბადების დღეები „იუბილეებში“',
      'px.rolesSub': 'წვდომის როლები და ვისაც აქვს. რისი უფლება აქვს თითოეულს, სერვერი წყვეტს (იხ. „უფლებები“).', 'px.noMembers': 'ეს როლი არავის აქვს', 'px.andMore': 'და კიდევ {n}',
      'px.hrOnProfile': 'ინიშნება პროფილზე (კომპანიების მითითებით)', 'px.roleMemSub': 'მონიშნულები ამ როლს მიიღებენ; მოხსნილები თანამშრომლები გახდებიან (შენი ადმინის როლი შენთან რჩება).',
      'px.role.employee': 'ითხოვს შვებულებას, ხედავს გუნდის კალენდარს და თავისი კომპანიის კოლეგებს.', 'px.role.manager': 'ასევე ამტკიცებს უშუალო დაქვემდებარებულების მოთხოვნებს და ხედავს მათ პროფილებს.',
      'px.role.hr': 'მართავს მისთვის მინიჭებულ კომპანიებს: თანამშრომლები, პირადი მონაცემები, შვებულებები, ბრენდინგი, რეპორტები.', 'px.role.admin': 'სრული წვდომა ყველა კომპანიაზე, როლებსა და პარამეტრებზე.',
      'px.matrixSub': 'რისი უფლება აქვს თითოეულ როლს. ამ წესებს სერვერი აკონტროლებს და აპიდან მათი შერბილება შეუძლებელია.',
      'px.m.request': 'საკუთარი შვებულების მოთხოვნა', 'px.m.calendar': 'გუნდის კალენდრის ნახვა', 'px.m.approveTeam': 'მოთხოვნების დამტკიცება (მენეჯერი: დაქვემდებარებულების; ასევე დამმტკიცებლები და გუნდის მენეჯერები)',
      'px.m.seeTeamReq': 'მათი მოთხოვნების ნახვა, ვისზეც წყვეტს', 'px.m.personalOthers': 'სხვების პირადი მონაცემების ნახვა', 'px.m.editPeople': 'თანამშრომლის ბარათის რედაქტირება', 'px.m.addPeople': 'თანამშრომლის დამატება/წაშლა',
      'px.m.branding': 'კომპანიის ლოგო და ფერები', 'px.m.reports': 'რეპორტები და ექსპორტი', 'px.m.allCompanies': 'ყველა კომპანიაზე მუშაობა', 'px.m.roles': 'ადმინისტრატორის/HR როლის მინიჭება', 'px.m.settings': 'პარამეტრების შეცვლა',
      'px.adminsSub': 'ადმინისტრატორი ყველაფერს ხედავს და ცვლის, მათ შორის პარამეტრებს. ფრთხილად მიანიჭე.', 'px.editAdmins': 'ადმინისტრატორების შეცვლა',
      'px.view': 'ნახვის უფლება', 'px.showTeamLeads': 'გუნდის მენეჯერები ყველასთვის ჩანდეს', 'px.seeEmails': 'თანამშრომლები ხედავდნენ კოლეგების ელფოსტას',
      'px.seeEmailsHint': 'მენეჯერები, HR და ადმინისტრატორები თავისი ხალხის ელფოსტას ყოველთვის ხედავენ.', 'px.cards': 'საინფორმაციო ბარათი', 'px.cardsSub': 'ჩანს, როცა თანამშრომელი კოლეგას გახსნის.',
      'px.cardManager': 'უშუალო ხელმძღვანელის ჩვენება', 'px.cardStart': 'სამსახურის დაწყების თარიღის ჩვენება', 'px.edit': 'თანამშრომელს შეუძლია შეცვალოს', 'px.selfPhoto': 'საკუთარი ფოტო', 'px.selfDob': 'საკუთარი დაბადების თარიღი',
      'sg.announcements': 'განცხადებები', 'sg.onboarding': 'ონბორდინგი', 'sg.offboarding': 'ოფბორდინგი', 'sp.angeneral': 'ზოგადი', 'sp.antopics': 'თემები',
      'sp.ontasks': 'დავალებები', 'sp.oncats': 'კატეგორიები', 'sp.onflows': 'სცენარები', 'sp.onautos': 'ავტომატიზაცია', 'sp.offtasks': 'დავალებები', 'sp.offcats': 'კატეგორიები', 'sp.offflows': 'სცენარები',
      'an.title': 'განცხადებები', 'an.new': 'ახალი განცხადება', 'an.none': 'განცხადებები ჯერ არ არის.', 'an.titleF': 'სათაური', 'an.body': 'ტექსტი', 'an.topic': 'თემა', 'an.noTopic': 'თემის გარეშე', 'an.audience': 'ვინ ხედავს',
      'an.publish': 'გამოქვეყნება', 'an.published': 'განცხადება გამოქვეყნდა', 'an.delQ': 'წავშალოთ განცხადება?',
      'anx.enabled': 'განცხადებები ჩანდეს მთავარ გვერდზე', 'anx.hrPost': 'HR-ს შეუძლია განცხადება თავის კომპანიებში (ადმინისტრატორს ყოველთვის)', 'anx.topicsSub': 'თემები, რომლებითაც განცხადებები ჯგუფდება.', 'anx.used': 'გამოყენებულია {n}-ჯერ',
      'ob.kind.on': 'ონბორდინგი', 'ob.kind.off': 'ოფბორდინგი', 'ob.who.hr': 'HR', 'ob.who.manager': 'მენეჯერი', 'ob.who.employee': 'თანამშრომელი', 'ob.due': 'ვადა {date}', 'ob.task': 'დავალება',
      'ob.assignFlow': 'სცენარის მინიჭება', 'ob.noFlows': 'სცენარები ჯერ არ არის (პარამეტრები > ონბორდინგი/ოფბორდინგი).', 'ob.newTask': 'ცალკე დავალების დამატება…', 'ob.progress': 'შესრულებულია {done} / {n}', 'ob.none': 'დავალებები არ არის.', 'ob.delQ': 'წავშალოთ დავალება?',
      'obx.tasksSubOn': 'დავალებების შაბლონები ახალი თანამშრომლებისთვის. ენიჭება სცენარით, თანამშრომლის „ონბორდინგი“ ჩანართზე.', 'obx.tasksSubOff': 'დავალებების შაბლონები წამსვლელებისთვის. ენიჭება სცენარით, „ოფბორდინგი“ ჩანართზე.',
      'obx.category': 'კატეგორია', 'obx.who': 'პასუხისმგებელი', 'obx.dueOn': 'ვადა (დღეები დაწყების თარიღიდან)', 'obx.dueOff': 'ვადა (დღეები ბოლო სამუშაო დღიდან; უარყოფითი = მანამდე)',
      'obx.daysAfterStart': 'დაწყებიდან {n} დღეში', 'obx.daysFromLeave': 'წასვლიდან {n} დღე', 'obx.catsSub': 'დავალებების კატეგორიები.', 'obx.nTasks': '{n} დავალება',
      'obx.flowsSub': 'სცენარი არის დავალებების ნაკრები, რომელიც ერთად ენიჭება.', 'obx.flowTasks': 'სცენარის დავალებები', 'obx.addTasksFirst': 'ჯერ დავალებები დაამატე.',
      'obx.autosSub': 'სცენარის ავტომატური მინიჭება ახალ თანამშრომლებზე, გუნდის მიხედვით.', 'obx.anyTeam': 'ნებისმიერი გუნდი', 'obx.flow': 'სცენარი', 'obx.addFlowsFirst': 'ჯერ სცენარი შექმენი.',
      'prof.onboarding': 'ონბორდინგი', 'prof.offboarding': 'ოფბორდინგი',
      'prof.emergency': 'საგანგებო კონტაქტები', 'prof.emergencyS': 'საგანგებო', 'prof.assets': 'ინვენტარი', 'prof.training': 'ტრენინგები', 'prof.compensation': 'ანაზღაურება', 'prof.notes': 'შენიშვნები', 'prof.reports': 'რეპორტები',
      'rc.none': 'ჯერ არაფერია ჩაწერილი.', 'rc.delQ': 'წავშალოთ ჩანაწერი?', 'rc.current': 'მიმდინარე ანაზღაურება', 'rc.since': '{date}-დან', 'rc.expired': 'ვადაგასული', 'rc.onLoan': 'გაცემულია',
      'rc.per.hour': 'საათში', 'rc.per.month': 'თვეში', 'rc.per.year': 'წელიწადში',
      'rc.f.name': 'სახელი', 'rc.f.relation': 'ნათესაობა', 'rc.f.phone': 'ტელეფონი', 'rc.f.phone2': 'სხვა ტელეფონი', 'rc.f.email': 'ელფოსტა', 'rc.f.address': 'მისამართი', 'rc.f.category': 'კატეგორია', 'rc.f.description': 'აღწერა',
      'rc.f.serial': 'სერიული ნომერი', 'rc.f.loaned': 'გაცემის თარიღი', 'rc.f.returned': 'დაბრუნების თარიღი', 'rc.f.notes': 'შენიშვნა', 'rc.f.date': 'თარიღი', 'rc.f.expires': 'ვადის გასვლა', 'rc.f.cost': 'ღირებულება', 'rc.f.result': 'შედეგი / სერტიფიკატი',
      'rc.f.text': 'შენიშვნა', 'rc.f.effective': 'მოქმედების თარიღი', 'rc.f.amount': 'თანხა', 'rc.f.currency': 'ვალუტა', 'rc.f.period': 'პერიოდი', 'rc.f.reason': 'მიზეზი',
      'f.salutation': 'მიმართვა', 'sal.mr': 'ბ-ნი', 'sal.mrs': 'ქ-ნი', 'sal.ms': 'ქ-ნი (Ms)', 'sal.mx': 'Mx', 'sal.dr': 'დოქტ.', 'f.gender': 'სქესი', 'gen.male': 'მამრობითი', 'gen.female': 'მდედრობითი', 'gen.other': 'სხვა', 'gen.na': 'არ მსურს მითითება',
      'f.marital': 'ოჯახური მდგომარეობა', 'mar.single': 'დაუოჯახებელი', 'mar.married': 'დაოჯახებული', 'mar.partner': 'თანაცხოვრება', 'mar.divorced': 'განქორწინებული', 'mar.widowed': 'ქვრივი', 'f.nationality': 'მოქალაქეობა',
      'f.street2': 'ქუჩა 2', 'f.region': 'რეგიონი', 'f.driving': 'მართვის მოწმობა', 'f.linkedin': 'LinkedIn', 'f.hideBday': 'ჩემი დაბადების დღე კოლეგებს არ ეჩვენოს',
      'f.rtwStatus': 'მუშაობის უფლება', 'f.rtwExpiry': 'მუშაობის უფლების ვადა', 'rtw.citizen': 'მოქალაქე', 'rtw.permit': 'ბინადრობის ნებართვა', 'rtw.visa': 'სამუშაო ვიზა', 'rtw.none': 'დაუდასტურებელი',
      'f.kids': 'შვილები', 'f.addKid': 'შვილის დამატება', 'f.approvers': 'ინდივიდუალური დამმტკიცებლები', 'f.apprFlags': 'მოთხოვნა ასევე მიდის', 'af.admins': 'ადმინისტრატორებთან', 'af.manager': 'უშუალო ხელმძღვანელთან', 'af.team': 'გუნდის მენეჯერთან', 'sx.no': 'არა',
      'sx.patHist': 'გრაფიკების ისტორია', 'sx.patHistSub': 'გრაფიკის ცვლილება თარიღიდან, მაგ. ნახევარი განაკვეთიდან სრულზე.', 'sx.patFrom': '{date}-დან',
      'sx.rtw': 'მუშაობის უფლება', 'sx.rtwSub': 'თითოეული თანამშრომლის მუშაობის უფლების და მისი ვადის აღრიცხვა „პირადი“ ჩანართზე.', 'sx.rtwTrack': 'მუშაობის უფლების აღრიცხვა',
      'px.modules': 'ყველასთვის ჩართული მოდულები', 'px.modulesSub': 'გამორთული მოდული მხოლოდ ადმინისტრატორებს და HR-ს უჩანს.', 'mod.assets': 'ინვენტარი', 'mod.onboarding': 'ონბორდინგი', 'mod.offboarding': 'ოფბორდინგი', 'mod.tasks': 'დავალებები',
      'mod.training': 'ტრენინგები', 'mod.emergency': 'საგანგებო კონტაქტები', 'mod.notes': 'შენიშვნები', 'mod.comp': 'ანაზღაურება',
      'px.selfStatus': 'საკუთარი დასაქმების სტატუსი', 'px.selfNationality': 'საკუთარი მოქალაქეობა', 'px.selfBdayHide': 'დაბადების დღის ხილვადობა',
      'ps.general': 'ზოგადი', 'ps.conditions': 'პირობები', 'ps.allowance': 'ლიმიტი', 'ps.workflow': 'დამტკიცება', 'ps.fields': 'დამატებითი ველები', 'ps.days': 'სამუშაო დღეები და საათები',
      'px2.desc': 'აღწერა (ჩანს მოთხოვნისას)', 'px2.showCal': 'ეს ტიპი ჩანდეს კალენდარში', 'px2.canRequest': 'თანამშრომლებს შეუძლიათ მოითხოვონ (თორემ მხოლოდ HR/ადმინისტრატორი ამატებს)',
      'px2.timespan': 'ნახევარ დღეს კონკრეტული საათები სჭირდება', 'px2.probDays': 'მოთხოვნა არ შეიძლება მუშაობის პირველ … დღეში', 'px2.probHint': 'გამოსაცდელი ვადისთვის; ცარიელი = შეზღუდვა არ არის.',
      'px2.noOver': 'დარჩენილზე მეტი დღის მოთხოვნა არ შეიძლება', 'px2.minNotice': 'მინიმუმ რამდენი დღით ადრე', 'px2.minDays': 'მინიმუმ დღე ერთ მოთხოვნაში', 'px2.maxDays': 'მაქსიმუმ დღე ერთ მოთხოვნაში',
      'px2.maxConsec': 'მაქსიმუმ ზედიზედ კალენდარული დღე', 'px2.maxBlocks': 'მაქსიმუმ ცალკე მოთხოვნა პერიოდში', 'px2.kit': 'დასაშვები „კავშირის“ სამუშაო დღეები', 'px2.reqUsed': 'ჯერ სხვა ტიპი უნდა ამოიწუროს',
      'px2.evBefore': 'შვებულება შეიძლება დაიწყოს მოვლენამდე მაქსიმუმ … დღით ადრე', 'px2.evAfter': 'შვებულება უნდა დასრულდეს მოვლენიდან … დღეში',
      'px2.accrual': 'დარიცხვა', 'px2.acc.year': 'წლიური', 'px2.acc.month': 'თვიური', 'px2.reset': 'პერიოდი იწყება', 'px2.reset.cal': '1 იანვარს', 'px2.reset.fixed': 'ფიქსირებულ თარიღზე', 'px2.reset.start': 'თითოეულის დაწყების წლისთავზე',
      'px2.resetDate': 'ფიქსირებული თარიღი', 'px2.monthStart': 'თვიური დარიცხვა: თვის დღეები თვის დასაწყისში ირიცხება', 'px2.monthExpire': 'თვიური დარიცხვა: გამოუყენებელი დღეები თვის ბოლოს იწვება',
      'px2.monthAttr': 'თვის ფარგლებში დღე ითვლება იმ თვეში, როცა', 'px2.ma.happens': 'შვებულებაა', 'px2.ma.request': 'მოთხოვნა გაკეთდა',
      'px2.carry': 'გამოუყენებელი დღეები პერიოდის ბოლოს', 'px2.carry.none': 'არ გადადის', 'px2.carry.cap': 'გადადის ლიმიტამდე', 'px2.carry.all': 'გადადის ყველა', 'px2.carryCap': 'გადატანის ლიმიტი (დღე)', 'px2.maxAcc': 'მაქსიმალური ბალანსი (დღე)',
      'px2.negCarry': 'გადახარჯული დღეები შემდეგ პერიოდზე უარყოფით ბალანსად გადადის', 'px2.keep': 'არასოდეს განულდეს: ითვლება მთელი მუშაობის განმავლობაში', 'px2.termRecalc': 'წასვლისას ლიმიტი ბოლო სამუშაო დღემდე გადაითვალოს',
      'px2.prorate': 'ახალი თანამშრომელი იღებს', 'px2.pr.start': 'წილს დაწყების თარიღით (თვე ითვლება, თუ 15-მდე დაიწყო)', 'px2.pr.fullMonths': 'წილს მხოლოდ სრული თვეებით', 'px2.pr.full': 'სრულ ლიმიტს',
      'px2.pr.quarter1': 'კვარტლით: 3/4, 1/2, 1/4, 1/8', 'px2.pr.quarter2': 'კვარტლით: სრული, 2/3, 1/3, არაფერი', 'px2.lateDay': 'დაწყების თვე არ ითვლება, თუ დაიწყო რიცხვის შემდეგ', 'px2.lateDayHint': 'ცარიელი = 15 (სრული თვეებისთვის 1).',
      'px2.tiers': 'დამატებითი დღეები სტაჟის მიხედვით', 'px2.tiersHint': 'წელი:დღე, მაგ. „5:2, 10:4“ = 5 წლის შემდეგ +2, 10-ის შემდეგ +4.', 'px2.perChild': 'დამატებითი დღე თითო შვილზე',
      'px2.shared': 'ლიმიტი შეიძლება გაიყოს სხვა ადამიანთან', 'px2.sharedHint': 'პარტნიორი თითოეულის „სამსახურებრივ“ ჩანართზე მიუთითე; ორივე ერთი ლიმიტიდან იყენებს.', 'px2.noAccrue': 'არ ირიცხება ამ ტიპებზე ყოფნისას',
      'px2.auto': 'მოთხოვნა ავტომატურად დამტკიცდეს', 'px2.approvers': 'ამ ტიპის სპეციალური დამმტკიცებლები', 'px2.override': 'მხოლოდ ეს დამმტკიცებლები (ჩვეულებრივი მენეჯერების ნაცვლად)', 'px2.dupTo': 'მოთხოვნა სხვა ტიპშიც ჩაიწეროს',
      'px2.rep': 'შემცვლელი პირის მითითება', 'px2.repReq': 'შემცვლელი სავალდებულოა', 'px2.repTeam': 'შემცვლელი მხოლოდ იმავე გუნდიდან', 'px2.repAway': 'ამ ტიპზე მყოფიც შეიძლება შემცვლელად აირჩეს',
      'px2.route': 'სანამ არ არის, მისი დასამტკიცებელი მოთხოვნები მიდის', 'px2.route.away': 'მასთან (ცვლილების გარეშე)', 'px2.route.replacement': 'შემცვლელთან', 'px2.route.specified': 'მითითებულ პირთან', 'px2.routeTo': 'მითითებული პირი',
      'px2.details': '„დეტალები“ ველი', 'px2.det.show': 'ჩანს', 'px2.det.required': 'ჩანს და სავალდებულოა', 'px2.det.hide': 'დამალულია', 'px2.fields': 'დამატებითი ველები „დეტალების“ ქვეშ', 'px2.fieldsPh': 'მიმართულება, ტელეფონი',
      'px2.fieldsHint': 'სახელები მძიმით.', 'px2.attachBlaze': 'ფაილის მიმაგრებას ფაილების საცავი სჭირდება (Blaze გეგმა).',
      'px2.basis': 'სამუშაო დღეები განისაზღვრება', 'px2.basis.pattern': 'თანამშრომლის სამუშაო გრაფიკით (თორემ კალენდრის პარამეტრებით)', 'px2.basis.calendar': 'მხოლოდ კალენდრის პარამეტრებით', 'px2.hours': 'სამუშაო საათები დღეში',
      'px2.wkWork': 'შაბათ-კვირა სამუშაო დღედ ითვლება', 'px2.holWork': 'უქმე დღეები სამუშაო დღედ ითვლება', 'px2.eligibility': 'ვის ეხება', 'px2.everyone': 'ყველას',
      'mon.1': 'იანვარი', 'mon.2': 'თებერვალი', 'mon.3': 'მარტი', 'mon.4': 'აპრილი', 'mon.5': 'მაისი', 'mon.6': 'ივნისი', 'mon.7': 'ივლისი', 'mon.8': 'აგვისტო', 'mon.9': 'სექტემბერი', 'mon.10': 'ოქტომბერი', 'mon.11': 'ნოემბერი', 'mon.12': 'დეკემბერი',
      'req.for': 'ვისთვის', 'req.me': 'მე', 'req.t1': 'დან', 'req.t2': 'მდე', 'req.kit': '„კავშირის“ სამუშაო დღეები', 'req.kitHint': 'შვებულებისას ნამუშევარი დღეები, მაქსიმუმ {n}; არ ითვლება.', 'req.event': 'მოვლენის თარიღი',
      'req.eventHint': 'დაწყება მაქსიმუმ {b} დღით ადრე, დასრულება {a} დღეში.', 'req.replacement': 'შემცვლელი პირი', 'bal.carry': 'გადმოტანილია {n}', 'f.sharePartner': '„{name}“ გაყოფილია',
      'm.timesReq': 'მიუთითე დაწყების და დასრულების დრო.', 'm.kitMax': 'მაქსიმუმ {n} „კავშირის“ დღე.', 'm.notAllowed': 'ამ ტიპის შვებულებას ვერ მოითხოვ.', 'm.probation': 'ამ შვებულების მოთხოვნა შეიძლება {date}-დან.',
      'm.minNotice': 'მოითხოვე მინიმუმ {n} დღით ადრე.', 'm.minDays': 'მინიმუმ {n} დღე ერთ მოთხოვნაში.', 'm.maxDays': 'მაქსიმუმ {n} დღე ერთ მოთხოვნაში.', 'm.maxConsec': 'მაქსიმუმ {n} ზედიზედ დღე.',
      'm.reqUsed': 'ჯერ „{name}“ გამოიყენე (დარჩა {n} დღე).', 'm.maxBlocks': 'მაქსიმუმ {n} ცალკე მოთხოვნა პერიოდში.', 'm.detailsReq': 'შეავსე დეტალები.', 'm.eventReq': 'მიუთითე მოვლენის თარიღი.',
      'm.evBefore': 'შვებულება შეიძლება დაიწყოს მოვლენამდე მაქსიმუმ {n} დღით ადრე.', 'm.evAfter': 'შვებულება უნდა დასრულდეს მოვლენიდან {n} დღეში.', 'm.repReq': 'აირჩიე შემცვლელი.',
      'm.noOver': 'საკმარისი დღე აღარ არის (ხელმისაწვდომია {left}).', 't.autoApproved': 'შვებულება დაიჯავშნა (ავტომატურად დამტკიცდა)',
      'rg.people': 'თანამშრომლები', 'rg.timeoff': 'შვებულება', 'rg.onboarding': 'ონბორდინგი და ოფბორდინგი', 'rg.other': 'სხვა',
      'rep.movements': 'რაოდენობის ცვლილება', 'rep.gender': 'სქესი', 'rep.age': 'ასაკი', 'rep.service': 'სტაჟი', 'rep.emergency': 'საგანგებო კონტაქტები',
      'rep.custom': 'საკუთარი რეპორტი', 'rep.tooverview': 'შვებულებების მიმოხილვა', 'rep.tostatus': 'შვებულებების სტატუსი', 'rep.toreports': 'შვებულებები თანამშრომლებით', 'rep.empreport': 'თანამშრომლის რეპორტი', 'rep.replacement': 'შემცვლელები',
      'rep.unused': 'გამოუყენებელი დღეები', 'rep.bradford': 'Bradford factor', 'rep.allowances': 'ინდივიდუალური ლიმიტები', 'rep.longterm': 'ხანგრძლივი შვებულება', 'rep.misuse': 'შესაძლო ბოროტად გამოყენება', 'rep.onoverview': 'მიმოხილვა',
      'rep.ontasks': 'ონბორდინგის დავალებები', 'rep.offtasks': 'ოფბორდინგის დავალებები', 'rep.assets': 'ინვენტარი', 'rep.trainings': 'ტრენინგები', 'rep.access': 'შესვლების ისტორია',
      'rep.group': 'ჯგუფი', 'rep.by.team': 'გუნდებით', 'rep.by.location': 'ლოკაციებით', 'rep.by.status': 'დასაქმების სტატუსით', 'rep.by.company': 'კომპანიებით', 'rep.by.jobCat': 'სამუშაო კატეგორიით', 'rep.by.role': 'წვდომის როლით',
      'rep.month': 'თვე', 'rep.starters': 'აყვანილი', 'rep.leaversN': 'წასული', 'rep.headcountEnd': 'რაოდენობა თვის ბოლოს', 'rep.avgHead': 'საშუალო რაოდენობა', 'rep.turn12': 'დენადობა, ბოლო 12 თვე',
      'rep.firstYear': 'პირველ წელს წასულები (წასულების წილი)', 'rep.retention': 'შენარჩუნება, ბოლო 12 თვე', 'rep.leavers12': 'წასული, ბოლო 12 თვე', 'rep.unknown': 'მითითებული არ არის', 'rep.ageBands': 'ასაკობრივი პროფილი', 'rep.svcBands': 'სტაჟი წლებში',
      'rep.years': 'წელი', 'rep.columns': 'სვეტები', 'rep.total': 'სულ', 'rep.allowance': 'ლიმიტი', 'rep.pendingD': 'მოლოდინში', 'rep.leftD': 'დარჩა', 'rep.spells': 'შემთხვევა (S)', 'rep.daysD': 'დღე (D)', 'rep.bradford': 'Bradford (S²×D)',
      'rep.bradfordSub': 'ბოლო 52 კვირა. ხშირი მოკლე გაცდენა მეტ ქულას იღებს, ვიდრე ერთი ხანგრძლივი.', 'rep.standard': 'სტანდარტული', 'rep.individual': 'ინდივიდუალური', 'rep.calDays': 'კალენდარული დღე', 'rep.longMin': 'მინიმუმ … კალენდარული დღე:',
      'rep.auto': 'ავტომატური', 'rep.occasions': 'შემთხვევა', 'rep.misuseSub': 'გაცდენები შაბათ-კვირის, უქმის ან სხვა შვებულების გვერდით, ბოლო 52 კვირაში.', 'rep.kindCol': 'ტიპი', 'rep.tasksN': 'დავალება',
      'rep.doneN': 'შესრულდა', 'rep.overdue': 'ვადაგადაცილებული', 'rep.due': 'ვადა', 'rep.done': 'შესრულებული', 'rep.overdueS': 'ვადაგადაცილებული', 'rep.open': 'ღია', 'rep.expiring': 'ვადა 30 დღეში იწურება', 'rep.valid': 'მოქმედი', 'rep.device': 'მოწყობილობა',
      'rep.accessAdmins': 'შესვლების ისტორიას მხოლოდ ადმინისტრატორები ხედავენ.',
      'rcol.name': 'სახელი და გვარი', 'rcol.email': 'ელფოსტა', 'rcol.company': 'კომპანია', 'rcol.team': 'გუნდი', 'rcol.title': 'თანამდებობა', 'rcol.location': 'ლოკაცია', 'rcol.status': 'დასაქმების სტატუსი', 'rcol.start': 'დაწყების თარიღი',
      'rcol.manager': 'ხელმძღვანელი', 'rcol.empNo': 'თანამშრომლის №', 'rcol.jobCat': 'სამუშაო კატეგორია', 'rcol.role': 'წვდომის როლი', 'rcol.gender': 'სქესი', 'rcol.nationality': 'მოქალაქეობა', 'rcol.age': 'ასაკი', 'rcol.service': 'სტაჟი',
      'rcol.mobile': 'მობილური', 'rcol.city': 'ქალაქი', 'cal.ics': 'კალენდრის ექსპორტი', 'sx.showHols': 'უქმე დღეების ჩვენება', 'sx.feed': 'კალენდრის ექსპორტი', 'sx.feedSub': 'რა შედის ექსპორტირებულ კალენდარში (.ics) დამტკიცებული შვებულებების გარდა.',
      'sx.holCounts': 'ბალანსს აკლდება (სამუშაო დღედ ითვლება)', 'sx.holCountsS': 'აკლდება', 'sx.holTpl': 'საქართველოს უქმეების დამატება წლისთვის', 'sx.holTplAdd': 'დამატება', 'sx.holTplQ': 'დავამატოთ ეს {n} უქმე {y} წლისთვის? შემდეგ ნებისმიერს წაშლი.',
      'sx.holTplNone': 'ეს უქმეები უკვე სიაშია.', 'sx.posDl': 'პოზიციების ჩამოტვირთვა', 'sx.massCols': 'სვეტები', 'dash.customize': 'მორგება', 'dash.customizeSub': 'აირჩიე, რა ჩანდეს მთავარ გვერდზე (ამ მოწყობილობაზე).',
      'wdg.posts': 'განცხადებები', 'wdg.tasks': 'ჩემი დავალებები', 'wdg.upcoming': 'მომავალი შვებულება', 'wdg.team': 'გუნდის კალენდარი', 'wdg.anniv': 'იუბილეები', 'wdg.balance': 'ჩემი ბალანსი', 'wdg.ooo': 'ვინ არ არის',
      'prof.tasks': 'დავალებები', 'gt.new': 'ახალი დავალება…', 'gt.by': '{name}-ისგან', 'sg.recipes': 'რეცეპტები', 'sp.recipes': 'რეცეპტები',
      'crole.title': 'დამატებითი როლები', 'crole.sub': 'დამატებითი უფლებები წვდომის როლის გარდა, თავისი კომპანიის ფარგლებში.', 'crole.add': 'როლის დამატება', 'crole.caps': 'უფლებები', 'crole.delQ': 'წავშალოთ როლი „{name}“?',
      'crole.announce': 'განცხადებების ადმინისტრატორი', 'crole.assets': 'ინვენტარის ადმინისტრატორი', 'crole.trainings': 'ტრენინგების ადმინისტრატორი', 'crole.settings': 'პარამეტრების ადმინისტრატორი',
      'cap.announce': 'განცხადებების გამოქვეყნება', 'cap.assets': 'ინვენტარის მართვა', 'cap.trainings': 'ტრენინგების მართვა', 'cap.reports': 'რეპორტების ნახვა', 'cap.approve': 'ყველა შვებულების დამტკიცება', 'cap.personal': 'პირადი მონაცემების ნახვა', 'cap.settings': 'პარამეტრების შეცვლა',
      'capd.announce': 'განცხადებების გამოქვეყნება და რედაქტირება თავის კომპანიაში.', 'capd.assets': 'გაცემული ინვენტარის აღრიცხვა თავის კომპანიაში; ინვენტარის რეპორტი.', 'capd.trainings': 'ტრენინგების აღრიცხვა თავის კომპანიაში; ტრენინგების რეპორტი.',
      'capd.reports': 'რეპორტები თავისი კომპანიისთვის.', 'capd.approve': 'ნებისმიერი მოთხოვნის დამტკიცება/უარყოფა თავის კომპანიაში.', 'capd.personal': 'თანამშრომლების პირადი მონაცემების ნახვა (არა რედაქტირება) თავის კომპანიაში.',
      'capd.settings': 'ორგანიზაციის პარამეტრების შეცვლა (არა თანამშრომლების, როლების ან უფლებების).',
      'rcp.sub': 'სცენარები, რომლებიც მოვლენისას მოქმედებენ, Sage-ის Recipes-ის მსგავსად. დავალება მაშინვე იქმნება; ელფოსტის გაგზავნას Blaze გეგმა სჭირდება.', 'rcp.add': 'რეცეპტის დამატება', 'rcp.baked': 'შესრულდა {n}-ჯერ',
      'rcp.activate': 'ჩართვა', 'rcp.pause': 'შეჩერება', 'rcp.dup': 'დუბლირება', 'rcp.delQ': 'წავშალოთ რეცეპტი?', 'rcp.when': 'როცა ხდება…', 'rcp.o.leave': 'შვებულება', 'rcp.o.employee': 'თანამშრომელი', 'rcp.policy': 'ტიპი',
      'rcp.cond': 'პირობა', 'rcp.condHint': 'მოთხოვნა/დამტკიცება/უარყოფა/გაუქმება შვებულებისთვისაა; დამატება/წასვლა თანამშრომლისთვის.', 'rcp.c.requested': 'მოთხოვნილია', 'rcp.c.approved': 'დამტკიცდა', 'rcp.c.rejected': 'უარყოფილია',
      'rcp.c.cancelled': 'გაუქმდა', 'rcp.c.added': 'დაემატა', 'rcp.c.left': 'წავიდა', 'rcp.action': 'მოქმედება…', 'rcp.a.task': 'დავალების შექმნა', 'rcp.a.email': 'ელფოსტის გაგზავნა', 'rcp.target': 'ვისთვის', 'rcp.t.specific': 'კონკრეტული პირი',
      'rcp.t.employee': 'თავად თანამშრომელი', 'rcp.t.manager': 'მისი ხელმძღვანელი', 'rcp.targetId': 'კონკრეტული პირი', 'rcp.title': 'დავალების ტექსტი', 'rcp.vars': 'ცვლადები:', 'rcp.due': 'ვადა … დღეში', 'rcp.scope': 'რეცეპტი ეხება',
      'rcp.needsBlaze': 'Blaze სჭირდება', 'rcp.needTarget': 'აირჩიე პირი.', 'rcp.condMismatch': 'ეს პირობა მოვლენის ტიპს არ ერგება.',
      'nav.schedule': 'განრიგი', 'nav.timesheets': 'სამუშაო დრო', 'nav.timesheetsS': 'აღრიცხვა', 'sg.subscription': 'გამოწერა', 'sg.scheduling': 'ცვლები', 'sg.timesheets': 'სამუშაო დრო',
      'sp.subscription': 'მოდულები', 'sp.schgeneral': 'ზოგადი', 'sp.schgroups': 'განრიგის ჯგუფები', 'sp.schareas': 'ზონები', 'sp.schtemplates': 'ცვლის შაბლონები',
      'sp.tsgeneral': 'ზოგადი', 'sp.tsgroups': 'აღრიცხვის ჯგუფები', 'sp.tsovertime': 'ზეგანაკვეთურის წესები', 'sp.tscats': 'ზეგანაკვეთურის კატეგორიები', 'sp.tszones': 'სამუშაო ზონები', 'sp.tsprojects': 'პროექტები',
      'mod2.shifts': 'ცვლების დაგეგმვა', 'mod2.timesheets': 'სამუშაო დროის აღრიცხვა', 'mod2.onboard': 'ონბორდინგი', 'mod2.offboard': 'ოფბორდინგი',
      'sub.onD': 'ონბორდინგის დავალებების შაბლონები, კატეგორიები და სცენარები, ახალი თანამშრომლებისთვის ავტომატური სცენარი გუნდის მიხედვით, „ონბორდინგის“ ჩანართი პროფილში და რეპორტები.',
      'sub.offD': 'ოფბორდინგის დავალებების შაბლონები, კატეგორიები და სცენარები, „ოფბორდინგის“ ჩანართი პროფილში და რეპორტები.', 'sub.sub': 'ჩართე მოდულები კომპანიების მიხედვით. მენიუ და პარამეტრები მხოლოდ იქ ჩანს, სადაც მოდული ჩართულია.', 'sub.on': 'ჩართული',
      'sub.shiftsD': 'ცვლებისა და განრიგის დაგეგმვა (შაბათ-კვირის ჩათვლით), ღია ცვლები, ხელმისაწვდომობა, წესები შვებულებასთან.', 'sub.tsD': 'ნამუშევარი საათების აღრიცხვა (მოსვლა/წასვლა ან ხელით), გაგზავნა და დამტკიცება, ზეგანაკვეთური და TOIL, პროექტის საათები.',
      'cap.scheduling': 'განრიგის ადმინისტრატორი', 'cap.timesheets': 'აღრიცხვის ადმინისტრატორი', 'capd.scheduling': 'ცვლების შექმნა და გამოქვეყნება თავისი კომპანიის ყველა ჯგუფში.', 'capd.timesheets': 'თავისი კომპანიის ყველა აღრიცხვის ნახვა და დამტკიცება.',
      'sch.admins': 'განრიგის ადმინისტრატორები', 'sch.adminsSub': 'უფლება „განრიგის ადმინისტრატორი“ დამატებითი როლით ენიჭება (უფლებები › როლები). ადმინისტრატორს და HR-ს ყოველთვის შეუძლიათ.',
      'sch.availOpt': 'თანამშრომლებს შეუძლიათ მიუთითონ ხელმისაწვდომობა', 'sch.showQuarter': '„საათები კვარტალში“ ჩვენება', 'sch.vis': 'ვინ რომელ განრიგს ხედავს', 'sch.vis.own': 'თანამშრომლები მხოლოდ თავის ჯგუფებს ხედავენ',
      'sch.vis.all': 'ჯგუფებში მყოფები ყველა ჯგუფს ხედავენ', 'sch.vis.everyone': 'კომპანიაში ყველა ხედავს ყველა ჯგუფს', 'sch.midnight': 'შუაღამეზე გადასული ცვლა რეპორტებში',
      'sch.mid.prev': 'მთელი ცვლა დაწყების დღეს ითვლება', 'sch.mid.split': 'შუაღამეზე იყოფა', 'sch.ruleBook': 'წესები შვებულების მოთხოვნისას', 'sch.ruleBookSub': 'რა ხდება, როცა ვინმე შვებულებას ითხოვს დღეზე, როცა ცვლა აქვს.',
      'sch.ruleAdd': 'წესები ცვლის დამატებისას', 'sch.ruleAddSub': 'შეუძლია თუ არა მენეჯერს ცვლის დამატება დღეზე, როცა ადამიანი შვებულებაშია.', 'sch.rule.allow': 'დაშვება', 'sch.rule.notify': 'დაშვება და ჯგუფის მენეჯერის ინფორმირება',
      'sch.rule.remove': 'დაშვება და ცვლის მოხსნა', 'sch.rule.deny': 'აკრძალვა', 'sch.groupsSub': 'ადამიანების ჯგუფები (მაგ. ობიექტი ან გუნდი) საკუთარი მენეჯერებით, რომლებიც განრიგს ადგენენ.', 'sch.managers': 'მენეჯერები',
      'sch.openOn': 'ღია ცვლები ჩართულია', 'sch.addGroup': 'ჯგუფის დამატება', 'sch.delQ': 'წავშალოთ?', 'sch.enableOpen': 'ღია ცვლები (თანამშრომლები თავად იღებენ)', 'sch.limits': 'ლიმიტები', 'sch.limitsSub': 'ყველა არასავალდებულოა. მოწმდება ცვლის დამატებისას ან აღებისას.',
      'sch.l.maxShift': 'ცვლის მაქს. ხანგრძლივობა (სთ)', 'sch.l.minRest': 'მინ. დასვენება ცვლებს შორის (სთ)', 'sch.l.breakAfter': 'შესვენება სავალდებულოა (სთ-ის შემდეგ)', 'sch.l.breakMin': 'მინ. შესვენება (წთ)', 'sch.l.maxWeek': 'მაქს. საათი კვირაში', 'sch.l.maxMonth': 'მაქს. საათი თვეში', 'sch.l.maxDays': 'მაქს. დღე ზედიზედ',
      'sch.night': '„ღამის საათების“ ჩართვა', 'sch.nightFrom': 'ღამის საათები დან', 'sch.nightTo': 'ღამის საათები მდე', 'sch.areasSub': 'ადგილები ან მოვალეობები, რომლისთვისაც ცვლაა. ჩანს ცვლაზე და ფილტრშიც.', 'sch.defaultFor': 'ნაგულისხმევი {n} ადამიანისთვის', 'sch.defaultArea': 'ნაგულისხმევი',
      'sch.tplSub': 'მზა ცვლები ერთი დაჭერით დასამატებლად. ღია ცვლის შაბლონი ღია ცვლების ხაზში გამოიყენება.', 'sch.openShift': 'ღია ცვლა', 'sch.brkMin': '{n} წთ შესვენება', 'sch.allGroups': 'ყველა ჯგუფი',
      'sch.start': 'დაწყება', 'sch.end': 'დასრულება', 'sch.brk': 'შესვენება (წთ, აუნაზღაურებელი)', 'sch.area': 'ზონა', 'sch.tplGroups': 'ჯგუფები, რომლებიც იყენებენ', 'sch.tplOpen': 'ღია ცვლის შაბლონი',
      'ts.admins': 'აღრიცხვის ადმინისტრატორები', 'ts.adminsSub': 'უფლება „აღრიცხვის ადმინისტრატორი“ დამატებითი როლით ენიჭება. დამტკიცება შეუძლიათ ადმინისტრატორს, HR-ს და ჯგუფის მენეჯერებს.', 'ts.empExport': 'თანამშრომლებს შეუძლიათ თავისი აღრიცხვის ექსპორტი',
      'ts.period': 'აღრიცხვის პერიოდი', 'ts.periodLen': 'პერიოდი', 'ts.p.weekly': 'კვირეული', 'ts.p.biweekly': 'ორკვირიანი', 'ts.p.semimonthly': 'ნახევართვიანი', 'ts.p.monthly': 'თვიური', 'ts.monthStart': 'თვიური პერიოდი იწყება რიცხვში',
      'ts.prefill': 'წინასწარ შევსება', 'ts.pf.none': 'არ შეივსოს', 'ts.pf.pattern': 'სამუშაო გრაფიკიდან', 'ts.pf.shifts': 'დაგეგმილი ცვლებიდან', 'ts.holZero': 'უქმე დღეს მოსალოდნელი საათები 0-ია',
      'ts.dayHours': 'სტანდარტული დღე (სთ), თუ გრაფიკი არ აქვს', 'ts.minOtDay': 'ზეგანაკვეთური მხოლოდ (სთ დღეში) შემდეგ', 'ts.minOtDayHint': 'ნახევარ განაკვეთზე მყოფებისთვის: ზეგანაკვეთური მხოლოდ ამდენი საათის შემდეგ ითვლება.',
      'ts.viewing': 'რა ჩანს', 'ts.showContract': 'საკონტრაქტო საათები', 'ts.showDiff': 'სხვაობა', 'ts.showOt': 'ზეგანაკვეთური ჯამურად', 'ts.future': 'თანამშრომლები მომავალ პერიოდებსაც ხსნიან',
      'ts.editing': 'შევსება და გაგზავნა', 'ts.clockIn': 'მოსვლა/წასვლის აღნიშვნა (მთავარ გვერდზე და ტელეფონზე)', 'ts.empEditClock': 'თანამშრომლებს შეუძლიათ აღნიშნული დროის შეცვლა', 'ts.autoAway': 'ავტომატური გაგზავნა, თუ მთელი პერიოდი არ იყო',
      'ts.reduce': 'შეიძლება გრაფიკზე ნაკლები საათის შეყვანა', 'ts.editDays': 'თანამშრომლებს შეუძლიათ თითოეული დღის რედაქტირება', 'ts.comments': 'კომენტარი თითო დღეზე', 'ts.exactBreaks': 'შესვენების ზუსტი დრო', 'ts.maxBreak': 'მაქს. შესვენება (წთ)',
      'ts.alerts': 'აღნიშვნები', 'ts.alertDiff': 'მოინიშნოს დღეები, რომლებიც გრაფიკისგან განსხვავდება', 'ts.alertMore': 'მოინიშნოს დღეები, სადაც გრაფიკზე მეტია', 'ts.alertOver': 'მოინიშნოს დღეები, რომლებიც აღემატება (სთ)',
      'ts.groupsSub': 'აღრიცხვის ჯგუფის წევრები ავსებენ სამუშაო დროს; ჯგუფის მენეჯერები ამტკიცებენ. თითოეულ ჯგუფს ერთი ზეგანაკვეთურის წესი აქვს.', 'ts.otPolicy': 'ზეგანაკვეთურის წესი', 'ts.noOt': 'არა', 'ts.oneGroup': 'ადამიანი ერთ ჯგუფშია; მონიშვნა აქ გადმოიყვანს.',
      'ot.sub': 'როგორ ითვლება ზეგანაკვეთური თითოეული ჯგუფისთვის და შეიძლება თუ არა მისი შვებულების ბალანსში გადატანა (TOIL).', 'ot.add': 'წესის დამატება', 'ot.m.daily': 'დღიური', 'ot.m.period': 'პერიოდით', 'ot.m.periodHidden': 'პერიოდით, აღრიცხვაში დამალული',
      'ot.md.daily': 'დღის გრაფიკზე მეტი საათები; მოკლე დღე არ აბალანსებს', 'ot.md.period': 'პერიოდის ჯამზე მეტი; მოკლე დღეები გრძელს აბალანსებს', 'ot.md.periodHidden': 'როგორც პერიოდით, მაგრამ თანამშრომელი ზეგანაკვეთურს ვერ ხედავს',
      'ot.toil.none': 'მხოლოდ ანაზღაურება', 'ot.toil.all': 'მთელი ზეგანაკვეთური შვებულების ბალანსში გადადის', 'ot.toil.split': 'თანამშრომელი ანაწილებს ანაზღაურებასა და ბალანსს შორის', 'ot.method': 'დათვლის წესი', 'ot.toilQ': 'შვებულებად გადატანა (TOIL)',
      'ot.toilPolicy': 'ბალანსი TOIL-ისთვის', 'ot.cats': 'ზეგანაკვეთურის კატეგორიები (მხოლოდ დღიური)', 'ot.catsHint': 'დღიური ზეგანაკვეთური ინტერვალებად და განაკვეთებად.', 'ot.noCats': 'კატეგორიები ჯერ არ არის (კატეგორიების გვერდი).', 'ot.groups': 'აღრიცხვის ჯგუფები',
      'ot.allGroups': 'ყველა ჯგუფი', 'ot.needPolicy': 'აირჩიე ბალანსი TOIL-ისთვის.', 'ot.catsSub': 'დღიური ზეგანაკვეთურის ინტერვალები განაკვეთებით, მაგ. პირველი 2 სთ ×1.5, შემდეგ ×2; შაბათ-კვირა და უქმე ×2.',
      'ot.range': 'ზეგანაკვეთური საათები {a}–{b}', 'ot.d.work': 'სამუშაო დღეები', 'ot.d.off': 'დასვენების და უქმე დღეები', 'ot.d.custom': 'სამუშაო შაბათ-კვირა', 'ot.from': 'საათიდან', 'ot.to': 'საათამდე', 'ot.days': 'ეხება', 'ot.rate': 'განაკვეთი (×)',
      'ot.uncat': 'სხვა ზეგანაკვეთური', 'ot.repSub': 'დამტკიცებული აღრიცხვებიდან, არჩეულ პერიოდში.',
      'zn.sub': 'მოსვლის აღნიშვნა მხოლოდ თავისი სამუშაო ზონის შიგნით შეიძლება (ტელეფონი აღნიშვნისას მდებარეობას აწვდის).', 'zn.radius': 'რადიუსი {n} მ', 'zn.lat': 'განედი', 'zn.lng': 'გრძედი', 'zn.r': 'რადიუსი (მ)', 'zn.here': 'ჩემი მდებარეობა', 'zn.noLoc': 'მდებარეობა ვერ წავიკითხეთ. დაუშვი მდებარეობაზე წვდომა და სცადე თავიდან.',
      'zn.outside': 'სამუშაო ზონის „{name}“ გარეთ ხარ ({m} მ).',
      'pj.sub': 'პროექტები საათების აღსარიცხად, სამუშაო პაკეტებით და პროექტის მენეჯერებით, რომლებიც ამტკიცებენ.', 'pj.pkgs': 'სამუშაო პაკეტები', 'pj.pkgsPh': 'დიზაინი, მშენებლობა, ტესტირება', 'pj.managers': 'პროექტის მენეჯერები', 'pj.close': 'დახურვა',
      'pj.project': 'პროექტი', 'pj.pkg': 'სამუშაო პაკეტი', 'pj.hours': 'საათი', 'pj.noMember': 'არცერთ პროექტში არ ხარ.', 'pj.review': 'დასამტკიცებელი პროექტის საათები', 'pj.nothing': 'არაფერი ელოდება.', 'pj.approvedH': 'დამტკიცებული საათები',
      'pj.st.draft': 'მონახაზი', 'pj.st.submitted': 'გაგზავნილი', 'pj.st.approved': 'დამტკიცებული', 'pj.st.declined': 'უარყოფილი',
      'sch.noGroups': 'განრიგის ჯგუფში ჯერ არ ხარ.', 'sch.noGroupsAdmin': 'შექმენი განრიგის ჯგუფები (პარამეტრები › ცვლები) და დაამატე ადამიანები.', 'sch.publish': 'გამოქვეყნება ({n})', 'sch.more': 'მეტი', 'sch.copy': 'განრიგის კოპირება',
      'sch.clear': 'განრიგის გასუფთავება', 'sch.download': 'განრიგის ჩამოტვირთვა', 'sch.workload': 'დატვირთვა', 'sch.ics': 'კალენდარში ექსპორტი', 'sch.week': 'კვირა', 'sch.2w': '2 კვირა', 'sch.month': 'თვე', 'sch.allAreas': 'ყველა ზონა',
      'sch.openShifts': 'ღია ცვლები', 'sch.freeN': '{n} თავისუფალი', 'sch.addOpen': 'ღია ცვლის დამატება', 'sch.addShift': 'ცვლის დამატება', 'sch.h': 'სთ', 'sch.noMembers': 'ამ ჯგუფში ჯერ არავინაა.', 'sch.legend': 'ღია ფერის ცვლები მონახაზია: თანამშრომლები გამოქვეყნების შემდეგ ხედავენ.',
      'sch.editShift': 'ცვლის რედაქტირება', 'sch.fromTpl': 'ცვლის შაბლონი', 'sch.newShift': 'ახალი ცვლა', 'sch.shiftName': 'ცვლის სახელი', 'sch.slots': 'ადგილების რაოდენობა', 'sch.takenBy': 'აიღეს', 'sch.saveTpl': 'შაბლონად შენახვა',
      'sch.copyOne': 'სხვა დღეზე კოპირება', 'sch.copyToQ': 'კოპირება თარიღზე (YYYY-MM-DD):', 'sch.shift': 'ცვლა', 'sch.time': 'დრო', 'sch.hours': 'საათი', 'sch.release': 'ცვლის დათმობა', 'sch.releaseQ': 'დავთმოთ ცვლა? მენეჯერს თავად შეატყობინე, ავტომატურად არ ეცნობება.',
      'sch.pick': 'აღება', 'sch.noOpen': 'ამ დღეს ღია ცვლა არ არის.', 'sch.picked': 'ცვლა შენს განრიგს დაემატა', 'sch.delShiftQ': 'წავშალოთ ცვლა?', 'sch.overrideQ': 'მაინც დავამატოთ?',
      'sch.publishT': 'ცვლების გამოქვეყნება', 'sch.notify': 'თანამშრომლების ინფორმირება', 'sch.notifyHint': 'თითოეულს მთავარ გვერდზე დავალება გამოუჩნდება (ელფოსტას Blaze სჭირდება).', 'sch.publishBtn': 'გამოქვეყნება', 'sch.publishedT': 'ცვლები გამოქვეყნდა',
      'sch.notifyTask': 'შენთვის ახალი ცვლები გამოქვეყნდა', 'sch.copySub': 'კვირის {from} – {to} კოპირება:', 'sch.copyBtn': 'კოპირება', 'sch.copied': 'დაკოპირდა {n} ცვლა', 'sch.skipped': '{n} გამოტოვებულია (ლიმიტი ან გადაფარვა)',
      'sch.clearBtn': 'გასუფთავება', 'sch.clearQ': 'წავშალოთ ეს ცვლები?', 'sch.scheduledShifts': 'დაგეგმილი ცვლები', 'sch.scheduledHours': 'დაგეგმილი საათები', 'sch.hoursPerDay': 'საათები დღეში', 'sch.published': 'გამოქვეყნებული', 'sch.draft': 'მონახაზი',
      'sch.myShifts': 'ჩემი ცვლები', 'sch.noShifts': 'მომდევნო ორ კვირაში ცვლა არ გაქვს.', 'sch.nightHours': 'ღამის საათები', 'sch.weekendHours': 'შაბათ-კვირის საათები',
      'sch.e.overlap': 'ეს იმავე ადამიანის სხვა ცვლას ემთხვევა.', 'sch.e.maxShift': '{n} სთ-იან ლიმიტზე გრძელია.', 'sch.e.break': '{h} სთ-ზე გრძელ ცვლას მინიმუმ {m} წუთიანი შესვენება სჭირდება.', 'sch.e.rest': 'სხვა ცვლიდან {n} სთ-ზე ნაკლები დასვენებაა.',
      'sch.e.maxWeek': 'კვირაში {n} სთ-ზე მეტი.', 'sch.e.maxMonth': 'თვეში {n} სთ-ზე მეტი.', 'sch.e.maxDays': '{n} დღეზე მეტი ზედიზედ.', 'sch.e.leave': 'ამ დღეს {name} აქვს.', 'sch.e.bookDeny': 'ამ თარიღებში {n} ცვლა გაქვს; ამ ტიპის შვებულება ცვლებზე ვერ დაიჯავშნება.',
      'sch.taskOverlap': '{name}-მა შვებულება მოითხოვა {n} ცვლაზე: {dates}', 'sch.taskRemoved': '{name}-მა შვებულება დაჯავშნა; მოიხსნა {n} ცვლა: {dates}',
      'av.title': 'ხელმისაწვდომობა', 'av.kind': 'მე ვარ', 'av.able': 'შემიძლია მუშაობა', 'av.oncall': 'გამოძახებით', 'av.unavailable': 'არ შემიძლია', 'av.add': 'ხელმისაწვდომობის მითითება', 'av.allDay': 'მთელი დღისთვის დრო ცარიელი დატოვე.',
      'px2.basis.shifts': 'თანამშრომლის დაგეგმილი ცვლებით (ცვლებში მომუშავეებისთვის)',
      'ts.tabSheets': 'აღრიცხვა', 'ts.tabProjects': 'პროექტები', 'ts.notInGroup': 'აღრიცხვის ჯგუფში არ ხარ.', 'ts.current': 'მიმდინარე პერიოდი', 'ts.st.open': 'არ არის გაგზავნილი', 'ts.st.submitted': 'გაგზავნილია', 'ts.st.approved': 'დამტკიცებულია', 'ts.st.declined': 'უარყოფილია',
      'ts.declinedNote': 'უარყოფილია', 'ts.day': 'დღე', 'ts.contract': 'საკონტრაქტო', 'ts.brk': 'შესვენება (წთ)', 'ts.worked': 'ნამუშევარი', 'ts.diff': 'სხვაობა', 'ts.totalWorked': 'სულ ნამუშევარი', 'ts.overtime': 'ზეგანაკვეთური', 'ts.toilShort': 'ბალანსში (სთ)',
      'ts.submit': 'გაგზავნა', 'ts.approveWithout': 'დამტკიცება გაგზავნის გარეშე', 'ts.submitted': 'აღრიცხვა გაიგზავნა', 'ts.submitT': 'აღრიცხვის გაგზავნა', 'ts.toilQ': 'რამდენი საათი გადავიდეს „{name}“-ში (დანარჩენი ანაზღაურდება)', 'ts.toilHint': 'მაქსიმუმ {n} სთ.',
      'ts.toilAll': 'მთელი ზეგანაკვეთური „{name}“-ში გადადის.', 'ts.declineT': 'აღრიცხვის უარყოფა', 'ts.declineSub': 'თანამშრომელი გაასწორებს და თავიდან გაგზავნის. თუ უკვე ბუღალტერიაში გაიგზავნა, აცნობე.', 'ts.notifyEmp': 'თანამშრომლის ინფორმირება',
      'ts.approvedT': 'აღრიცხვა დამტკიცდა', 'ts.declinedTask': 'შენი აღრიცხვა ({from}-დან) უარყოფილია', 'ts.maxBreakW': 'შესვენება შეიზღუდა {n} წთ-მდე.', 'ts.noReduce': 'გრაფიკზე ნაკლები საათის შეყვანა არ შეიძლება.', 'ts.periods': 'პერიოდები',
      'clk.title': 'სამუშაო დრო', 'clk.locked': 'ეს პერიოდი უკვე დამტკიცებულია. სთხოვე მენეჯერს, თავიდან გახსნას.', 'mod.loading': 'იტვირთება…',
      'set.search': 'ძიება პარამეტრებში', 'set.searchNone': 'ვერაფერი მოიძებნა', 'su.title': 'რა დარჩა მოსაწყობი', 'su.sub': 'მოდული ამ ნაბიჯების შემდეგ ამუშავდება. დააჭირე ნაბიჯს და მისი გვერდი გაიხსნება.', 'su.left': 'დარჩა {n}', 'su.open': 'მოწყობის ნაბიჯები',
      'su.sGroup': 'შექმენი განრიგის ჯგუფი', 'su.sMan': 'აირჩიე ჯგუფის მენეჯერი', 'su.sMem': 'დაამატე წევრები', 'su.sTpl': 'დაამატე ცვლის შაბლონი', 'su.tGroup': 'შექმენი აღრიცხვის ჯგუფი', 'su.tMan': 'აირჩიე ჯგუფის მენეჯერი', 'su.tMem': 'დაამატე წევრები', 'su.tOt': 'მიანიჭე თითო ჯგუფს ზეგანაკვეთურის წესი',
      'su.fTasks': 'დაამატე დავალებები', 'su.fFlow': 'გააერთიანე დავალებები სცენარში', 'clk.in': 'მოვედი', 'clk.out': 'წავედი', 'clk.since': 'აღნიშნულია {t}-დან', 'clk.today': 'დღეს: {h}', 'clk.notYet': 'დღეს ჯერ არ აღგინიშნავს', 'clk.inDone': 'მოსვლა აღინიშნა {t}', 'clk.outDone': 'წასვლა აღინიშნა {t}',
      'rg.work': 'ცვლები და აღრიცხვა', 'rep.tshours': 'ნამუშევარი საათები', 'rep.overtime': 'ზეგანაკვეთური', 'rep.projects': 'პროექტის საათები', 'rep.shifthours': 'ცვლების საათები',
      'sg.general': 'ზოგადი', 'sg.timeoff': 'შვებულება', 'sg.calendar': 'კალენდარი', 'sg.security': 'უსაფრთხოება',
      'sp.general': 'ზოგადი', 'sp.policies': 'შვებულების ტიპები', 'sp.allowances': 'ინდივიდუალური ლიმიტები', 'sp.approvers': 'დამმტკიცებლები', 'sp.calgen': 'კალენდრის პარამეტრები', 'sp.holgroups': 'უქმეების ჯგუფები',
      'sp.holidays': 'უქმე დღეები', 'sp.workdays': 'სამუშაო შაბათ-კვირა', 'sp.blackout': 'აკრძალული დღეები', 'sp.security': 'უსაფრთხოება',
      'sx.lang': 'სისტემის ნაგულისხმევი ენა', 'sx.langUser': 'როგორც თითოეული აირჩევს', 'sx.langHint': 'გამოიყენება მათთვის, ვისაც ენა თავად არ აურჩევია.', 'sx.datefmt': 'თარიღის ფორმატი',
      'sx.companies': 'კომპანიები და ლოგოები', 'sx.companiesSub': 'კომპანიის სახელი, ლოგო და ფერები თითოეული კომპანიისთვის ცალკე იმართება.',
      'sx.allowSub': 'კონკრეტული თანამშრომლების ინდივიდუალური ლიმიტები. ცარიელი ველი = ტიპის სტანდარტული ლიმიტი (ნაცრისფრად ჩანს).',
      'sx.apprSub': 'ვისთან მიდის თითოეული თანამშრომლის მოთხოვნა დასამტკიცებლად. ადმინისტრატორებს და მისი კომპანიის HR-ს ყოველთვის შეუძლიათ დამტკიცება.', 'sx.admins': 'ადმინისტრატორები', 'sx.yes': 'კი',
      'sx.weekStart': 'კვირის პირველი დღე', 'sx.weekStartSub': 'კალენდრები ამ დღიდან იწყება.', 'sx.monday': 'ორშაბათი', 'sx.sunday': 'კვირა',
      'sx.weekend': 'დასვენების დღეები', 'sx.weekendSub': 'ეს დღეები სამუშაოდ არ ითვლება და მოთხოვნაში არ ჯამდება.', 'sx.showBdays': 'დაბადების დღეების ჩვენება', 'sx.showAnniv': 'სამსახურის წლისთავების ჩვენება',
      'sx.order': 'კალენდარში დალაგება', 'sx.ord.team-first': 'გუნდებით და სახელით', 'sx.ord.team-last': 'გუნდებით და გვარით', 'sx.ord.first': 'მხოლოდ სახელით (გუნდების გარეშე)',
      'sx.longTerm': 'ხანგრძლივი შვებულება', 'sx.longAll': 'ხანგრძლივ შვებულებაში მყოფები ყველა ჩანდეს', 'sx.longHide': 'დაიმალოს, თუ მიმდინარე შვებულება აღემატება', 'sx.days': 'დღეს',
      'sx.holGroupsSub': 'ადამიანების ჯგუფები, რომლებსაც ერთი და იგივე უქმეები აქვთ (მაგ. კომპანიის ან ქვეყნის მიხედვით). ჯგუფის გარეშე უქმე ყველას ეხება.', 'sx.eligibility': 'წევრები',
      'sx.hgMembersSub': 'ადამიანი ერთ ჯგუფშია; აქ მონიშვნა სხვა ჯგუფიდან გადმოიყვანს.', 'sx.allGroups': 'ყველა', 'sx.groupsHint': 'თუ არაფერს მონიშნავ, უქმე ყველას ეხება.',
      'cal.everyone': 'ყველა',
      'wd.0': 'კვირა', 'wd.1': 'ორშაბათი', 'wd.2': 'სამშაბათი', 'wd.3': 'ოთხშაბათი', 'wd.4': 'ხუთშაბათი', 'wd.5': 'პარასკევი', 'wd.6': 'შაბათი',
      'set.saved': 'პარამეტრები შენახულია', 'set.edit': 'რედაქტირება', 'to.requestsN': '{n} მოთხოვნა', 'set.dateReq': 'ჯერ თარიღი აირჩიეთ.', 'set.adminsOnly': 'პარამეტრების შეცვლა მხოლოდ ადმინისტრატორს შეუძლია.',
      'm.blackout': '{dates} შვებულების მოთხოვნა არ შეიძლება{note}.', 'm.idleOut': 'დიდი ხნის უმოქმედობის გამო სისტემიდან გამოხვედით.', 'lt.remote': 'დისტანციური მუშაობა',
      'c.GE': 'საქართველო', 'c.AM': 'სომხეთი', 'c.AZ': 'აზერბაიჯანი', 'c.TR': 'თურქეთი', 'c.UA': 'უკრაინა', 'c.DE': 'გერმანია', 'c.GB': 'გაერთიანებული სამეფო', 'c.US': 'აშშ', 'c.OT': 'სხვა',
      'dash.welcome': 'მოგესალმებით, {name}', 'dash.sPending': '{n} ელოდება დამტკიცებას', 'dash.sOut': 'დღეს {n} არ არის ოფისში', 'dash.sLeft': '{n} დღე შვებულება დაგრჩა', 'dash.tasks': 'ჩემი დავალებები', 'dash.caughtUp': 'ყველაფერი შესრულებულია!', 'dash.upcoming': 'მომავალი შვებულება', 'dash.noUpcoming': 'მომავალი შვებულება არ გაქვთ', 'dash.history': 'ისტორია',
      'dash.twoWeeks': '{team} - მომდევნო ორი კვირა', 'dash.anniv': 'იუბილეები', 'dash.noAnniv': 'მომდევნო 30 დღეში იუბილე არ არის', 'dash.balance': 'ჩემი ბალანსი', 'dash.ooo': 'დღეს ოფისში არ არიან', 'dash.allIn': 'დღეს ყველა ოფისშია',
      'dash.taskApprove': '<b>{name}</b> ითხოვს: {policy} · {dates}',
      'cel.bday': '<b>{name}</b> · დაბადების დღე {when} ({date})', 'cel.anniv': '<b>{name}</b> · {org}-ში {n} {when} ({date})',
      'when.today': 'დღეს', 'when.tomorrow': 'ხვალ', 'when.in': '{n} დღეში',
      'ooo.back': 'ბრუნდება {n} დღეში', 'ooo.back1': 'ბრუნდება ხვალ',
      'bal.available': 'ხელმისაწვდომია {n} დღე', 'bal.nextYear': '{y} წელს: {n} დარჩა', 'bal.used': 'გამოყენებულია {n} დღე', 'bal.updated': 'განახლდა {date}', 'bal.pending': '{n} მოლოდინში', 'bal.prorated': 'პროპორციული', 'to.prorated': 'პროპორციულად, დაწყების თარიღიდან {date} (სრული წელი: {n} დღე)',
      'dept.general': 'ზოგადი', 'dept.people': 'ადამიანური რესურსები', 'loc.tbilisi': 'თბილისი', 'loc.batumi': 'ბათუმი', 'loc.kutaisi': 'ქუთაისი', 'loc.remote': 'დისტანციური',
      'cal.search': 'ძებნა', 'cal.allTeams': 'ყველა გუნდი', 'cal.period': 'პერიოდი', 'cal.p2': 'მომდევნო 2 კვირა', 'cal.p4': 'მომდევნო 4 კვირა', 'cal.pm': 'თვე', 'cal.holiday': 'უქმე დღე', 'cal.pendingLegend': 'ელოდება დამტკიცებას', 'cal.nobody': 'საჩვენებელი თანამშრომელი არ არის.', 'cal.bday': 'დაბადების დღე', 'cal.anniv': 'სამსახურის წლისთავი',
      'h.ny': 'ახალი წელი', 'h.xmas': 'შობა', 'h.epiph': 'ნათლისღება', 'h.mother': 'დედის დღე', 'h.women': 'ქალთა საერთაშორისო დღე', 'h.unity': 'ეროვნული ერთიანობის დღე', 'h.victory': 'ფაშიზმზე გამარჯვების დღე', 'h.andrew': 'ანდრია პირველწოდებულის დღე', 'h.family': 'ოჯახის სიწმინდის დღე', 'h.indep': 'დამოუკიდებლობის დღე', 'h.mary': 'მარიამობა', 'h.svetitskhoveli': 'სვეტიცხოვლობა', 'h.george': 'გიორგობა', 'h.easter': 'აღდგომა',
      'prof.employee': 'სამსახურებრივი', 'prof.personal': 'პირადი', 'prof.timeoff': 'შვებულება',
      'f.picture': 'პროფილის სურათი', 'f.positions': 'თანამდებობები', 'f.mostRecent': 'მიმდინარე', 'f.since': '{date}-დან', 'f.workEmail': 'სამსახურის ელფოსტა', 'f.workPhone': 'სამსახურის ტელეფონი', 'f.start': 'დასაქმების თარიღი', 'f.empStatus': 'დასაქმების ტიპი', 'f.manager': 'უშუალო ხელმძღვანელი', 'f.team': 'გუნდი', 'f.current': 'დღემდე', 'f.location': 'ლოკაცია', 'f.save': 'შენახვა',
      'f.admin': 'ადმინისტრირება', 'f.name': 'სახელი და გვარი', 'f.title': 'თანამდებობა', 'f.role': 'წვდომის როლი', 'f.teamLead': 'გუნდის მენეჯერი', 'f.teamLeadHint': 'ხედავს და ამტკიცებს თავისი გუნდის ({team}) ყველა წევრის მოთხოვნას.',
      'f.approver': 'დამატებითი დამმტკიცებელი', 'f.approverHint': 'ამ თანამშრომლის მოთხოვნები მასაც მიუვა დასამტკიცებლად, უშუალო ხელმძღვანელისა და HR-ის გარდა.',
      'f.allowances': 'ინდივიდუალური ლიმიტები', 'f.allowancesHint': 'ცარიელი ველი = ნაჩვენები სტანდარტული ლიმიტი.', 'f.leftDate': 'ბოლო სამუშაო დღე', 'f.leftReason': 'წასვლის მიზეზი', 'f.leftReasonSel': 'აირჩიეთ მიზეზი',
      'lr.voluntary': 'ნებაყოფლობითი', 'lr.involuntary': 'იძულებითი', 'lr.new_job': 'ახალი სამსახური', 'lr.relocation': 'საცხოვრებლის შეცვლა', 'lr.retirement': 'პენსია', 'lr.abandonment': 'სამსახურის მიტოვება', 'lr.death': 'გარდაცვალება',
      'lr.misconduct': 'დისციპლინის დარღვევა', 'lr.absenteeism': 'გაცდენები', 'lr.performance': 'არადამაკმაყოფილებელი შედეგები', 'lr.not_fit': 'არ შეესაბამება პოზიციას', 'lr.layoff': 'შტატის შემცირება', 'f.hrOf': 'მართავს კომპანიებს', 'f.hrOfHint': 'HR ხედავს და მართავს მხოლოდ ამ კომპანიებს: თანამშრომლებს, პირად მონაცემებს, შვებულებებს და ბრენდინგს.', 'f.status': 'სტატუსი', 'f.none': 'არცერთი', 'f.reportsTo': 'ექვემდებარება', 'f.select': 'აირჩიეთ…',
      'f.dob': 'დაბადების თარიღი', 'f.age': '{n} წლის', 'f.street': 'მისამართი', 'f.city': 'ქალაქი', 'f.postcode': 'საფოსტო ინდექსი', 'f.country': 'ქვეყანა', 'f.homePhone': 'სახლის ტელეფონი', 'f.mobile': 'მობილური ტელეფონი', 'f.personalEmail': 'პირადი ელფოსტა', 'f.pid': 'პირადი ნომერი', 'f.tax': 'საგადასახადო ნომერი', 'f.children': 'შვილები',
      'dur.y': '{n} წელი', 'dur.ys': '{n} წელი', 'dur.m': '{n} თვე', 'dur.ms': '{n} თვე', 'dur.d': '{n} დღე', 'dur.ds': '{n} დღე',
      'to.summary': 'შვებულების მიმოხილვა', 'to.balances': 'შვებულების ბალანსი', 'to.balancesSub': 'აირჩიეთ ტიპი დეტალური ინფორმაციის სანახავად.', 'to.searchPolicy': 'ძებნა ტიპის მიხედვით',
      'to.available': 'ხელმისაწვდომი', 'to.of': '<b>{n}</b> / {m} დღე', 'to.usedL': 'გამოყენებული', 'to.days': '<b>{n}</b> დღე', 'to.viewDetails': 'დეტალები', 'to.showMore': 'მეტის ნახვა', 'to.showLess': 'ნაკლების ნახვა',
      'to.requests': 'შვებულების მოთხოვნები', 'to.allPolicies': 'ყველა ტიპი', 'to.allYears': 'ყველა წელი', 'to.allStatuses': 'ყველა სტატუსი', 'to.upcoming': 'მომავალი შვებულება', 'to.past': 'წარსული შვებულება',
      'to.dates': 'თარიღები', 'to.policy': 'ტიპი', 'to.status': 'სტატუსი', 'to.requestDate': 'მოთხოვნის თარიღი', 'to.details': 'კომენტარი',
      'to.allDay': 'მთელი დღე', 'to.first': 'დღის პირველი ნახევარი, 4 საათი', 'to.second': 'დღის მეორე ნახევარი, 4 საათი', 'to.nDays': '{n} სამუშაო დღე',
      'to.allDayS': 'მთელი დღე', 'to.firstS': 'დღის პირველი ნახევარი, 4 საათი', 'to.secondS': 'დღის მეორე ნახევარი, 4 საათი',
      'to.ago': '{n} დღის წინ', 'to.agoToday': 'დღეს', 'to.none': 'მოთხოვნები არ არის', 'to.history': 'შვებულების ისტორია', 'to.awaiting': 'ელოდება თქვენს დამტკიცებას',
      'req.title': 'შვებულების ახალი მოთხოვნა', 'req.required': 'სავალდებულო ველი', 'req.policy': 'შვებულების ტიპი', 'req.selectPolicy': 'აირჩიეთ შვებულების ტიპი', 'req.single': 'ერთი დღე', 'req.multi': 'რამდენიმე დღე',
      'req.date': 'თარიღი', 'req.start': 'დაწყების თარიღი', 'req.end': 'დასრულების თარიღი', 'req.partDay': 'დღის ნაწილი', 'req.partOf': 'დღის რომელი ნაწილი', 'req.first': 'პირველი ნახევარი', 'req.second': 'მეორე ნახევარი', 'req.hours': '4 საათი', 'req.details': 'კომენტარი',
      'req.submit': 'გაგზავნა', 'req.cancel': 'გაუქმება', 'req.daysAvail': 'ხელმისაწვდომია {n} დღე', 'req.daysAvailY': '{y} წელს ხელმისაწვდომია {n} დღე', 'req.uses': 'მოთხოვნა მოიცავს {n} სამუშაო დღეს.', 'req.split': 'თითოეული წლის დღეები იმავე წლის ბალანსს აკლდება ({parts}).',
      'co.directory': 'თანამშრომლები', 'co.org': 'ორგსტრუქტურა', 'co.title': 'კომპანიის თანამშრომლები', 'co.filters': 'ფილტრები', 'co.teams': 'გუნდები', 'co.allTeams': 'ყველა გუნდი', 'co.locations': 'ლოკაციები', 'co.allLocations': 'ყველა ლოკაცია',
      'co.working': 'სამუშაო სტატუსი', 'co.everyone': 'ყველა', 'co.workingNow': 'სამსახურშია', 'co.away': 'არ არის', 'co.count': '{n} თანამშრომელი', 'co.sortBy': 'დალაგება: {x}', 'co.firstAZ': 'სახელი (A-Z)', 'co.firstZA': 'სახელი (Z-A)', 'co.lastAZ': 'გვარი (A-Z)',
      'co.grid': 'ბარათები', 'co.list': 'სია', 'co.add': 'თანამშრომლის დამატება', 'co.none': 'ფილტრებს არავინ შეესაბამება.',
      'cos.all': 'ყველა კომპანია', 'cos.allMine': 'ჩემი ყველა კომპანია', 'cos.manage': 'კომპანიების მართვა', 'cos.company': 'კომპანია', 'cos.title': 'კომპანიები', 'cos.sub': 'კომპანიები, რომლებსაც HR მართავს. ადმინისტრატორი მათ შორის ზედა ზოლიდან გადაერთვება.',
      'cos.newName': 'ახალი კომპანიის სახელი', 'cos.add': 'კომპანიის დამატება', 'cos.people': '{n} თანამშრომელი', 'cos.del': 'წაშლა', 'cos.cantDel': 'ჯერ თანამშრომლები სხვა კომპანიაში გადაიყვანეთ.', 'cos.delConfirm': 'წავშალოთ კომპანია „{name}“?', 'cos.nameReq': 'კომპანიის სახელი სავალდებულოა.', 'cos.save': 'სახელების შენახვა', 'cos.view': 'ნახვა',
      'cos.edit': 'კომპანიის რედაქტირება', 'cos.newTitle': 'ახალი კომპანია', 'cos.name': 'კომპანიის სახელი', 'cos.logo': 'ლოგო', 'cos.logoHint': 'PNG, JPG ან SVG. ფერები ლოგოდან ავტომატურად აირჩევა.', 'cos.upload': 'ლოგოს ატვირთვა', 'cos.change': 'ლოგოს შეცვლა',
      'cos.colors': 'ფირმული ფერები', 'cos.primary': 'მთავარი ფერი', 'cos.accent': 'დამატებითი ფერი', 'cos.auto': 'ლოგოდან ამოცნობილი — საჭიროების შემთხვევაში შეცვალეთ.', 'cos.preview': 'გადახედვა', 'cos.logoReq': 'ატვირთეთ კომპანიის ლოგო.', 'cos.logoBad': 'სურათის წაკითხვა ვერ მოხერხდა.', 'cos.logoBig': 'ლოგოს ფაილი ძალიან დიდია. გამოიყენეთ უფრო პატარა სურათი.', 'cos.back': 'უკან', 'cos.saveCo': 'კომპანიის შენახვა', 'cos.noLogo': 'ლოგო არ არის',
      'b.request': 'შვებულების მოთხოვნა', 'b.approve': 'დამტკიცება', 'b.reject': 'უარყოფა', 'b.withdraw': 'მოთხოვნის გაუქმება', 'b.close': 'დახურვა', 'b.delete': 'თანამშრომლის წაშლა', 'b.today': 'დღეს',
      'm.policyReq': 'აირჩიეთ შვებულების ტიპი.', 'm.dateReq': 'აირჩიეთ თარიღ(ებ)ი.', 'm.endBeforeStart': 'დასრულების თარიღი დაწყებამდე ვერ იქნება.', 'm.noWorkdays': 'არჩეულ თარიღებში სამუშაო დღე არ არის.',
      'm.exceeds': 'ეს აღემატება თქვენს ბალანსს (ხელმისაწვდომია {left} დღე). მაინც გავაგზავნოთ?', 'm.exceedsY': 'ეს აღემატება {y} წლის ბალანსს (ხელმისაწვდომია {left} დღე). მაინც გავაგზავნოთ?', 'm.nameReq': 'სახელი სავალდებულოა.', 'm.delConfirm': 'წავშალოთ თანამშრომელი და მისი ყველა ჩანაწერი?',
      'ph.add': 'ფოტოს დამატება', 'ph.change': 'ფოტოს შეცვლა', 'ph.remove': 'ფოტოს წაშლა', 'ph.removeQ': 'წავშალოთ პროფილის ფოტო?', 'ph.bad': 'ფაილი სურათად ვერ გაიხსნა.', 'ph.saved': 'ფოტო შენახულია', 'ph.gone': 'ფოტო წაიშალა',
      't.saved': 'შენახულია', 't.requested': 'მოთხოვნა გაიგზავნა', 't.approved': 'მოთხოვნა დამტკიცდა', 't.rejected': 'მოთხოვნა უარყოფილია', 't.withdrawn': 'მოთხოვნა გაუქმდა', 't.deleted': 'თანამშრომელი წაიშალა', 't.added': 'თანამშრომელი დაემატა'
    }
  };
  var lang = CFG.defaultLang === 'en' ? 'en' : 'ka';
  try { lang = localStorage.getItem(LANG_KEY) || lang; } catch (e) { /* ignore */ }
  function t(k, vars) {
    var s = (I18N[lang] && I18N[lang][k]) || I18N.en[k] || k;
    if (vars) Object.keys(vars).forEach(function (v) { s = s.split('{' + v + '}').join(vars[v]); });
    return s.split('{app}').join(CFG.appName).split('{org}').join(CFG.org);
  }

  /* ================= icons ================= */
  var ICONS = {
    dashboard: '<rect x="3.5" y="3.5" width="7" height="7" rx="1"/><rect x="13.5" y="3.5" width="7" height="7" rx="1"/><rect x="3.5" y="13.5" width="7" height="7" rx="1"/><rect x="13.5" y="13.5" width="7" height="7" rx="1"/>',
    calendar: '<rect x="3" y="4.5" width="18" height="16.5" rx="2"/><path d="M3 9.5h18M8 2.5v4M16 2.5v4"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M21.5 20a6.5 6.5 0 0 0-4-6"/>',
    plane: '<path d="M10.5 13.5 3 11l1.5-1.5 7 1 4-4.5c1-1 2.6-1.4 3.4-.6s.4 2.4-.6 3.4l-4.5 4 1 7L13.5 21l-2.5-7.5"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    download: '<path d="M12 3v12M7 10l5 5 5-5M5 21h14"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>', search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    left: '<path d="m15 18-6-6 6-6"/>', right: '<path d="m9 18 6-6-6-6"/>', down: '<path d="m6 9 6 6 6-6"/>', up: '<path d="m6 15 6-6 6 6"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>', x: '<path d="M6 6l12 12M18 6 6 18"/>',
    pin: '<path d="M9 3h6l-1 6 3 3v2H7v-2l3-3z"/><path d="M12 14v7"/>',
    calx: '<rect x="3" y="4.5" width="18" height="16.5" rx="2"/><path d="M3 9.5h18M8 2.5v4M16 2.5v4M9.5 13l5 5M14.5 13l-5 5"/>',
    cake: '<path d="M4 21h16v-7a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2z"/><path d="M4 16c2 1.5 4-1.5 6 0s4-1.5 6 0 4-1.5 4 0M12 12V8M12 5.5c-.8-1 .5-2.5 0-3 1 .8 1.5 2 0 3z"/>',
    megaphone: '<path d="M3 11v2a1 1 0 0 0 1 1h2l5 4V6L6 10H4a1 1 0 0 0-1 1zM15 8a5 5 0 0 1 0 8M18 5a9 9 0 0 1 0 14"/>',
    phone: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z"/>',
    box: '<path d="M3 7l9-4 9 4v10l-9 4-9-4z M3 7l9 4 9-4 M12 11v10"/>',
    cap: '<path d="M2 9l10-5 10 5-10 5z M6 11v5c3 2 9 2 12 0v-5"/>',
    coins: '<ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v6c0 1.7 3.1 3 7 3s7-1.3 7-3V6M5 12v6c0 1.7 3.1 3 7 3s7-1.3 7-3v-6"/>',
    timer: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2.5M9 2h6"/>',
    chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
    lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    id: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="11" r="2.2"/><path d="M5.8 16a3.4 3.4 0 0 1 6.4 0M14 10h4M14 13.5h3"/>',
    trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
    edit: '<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z"/>',
    camera: '<path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13.5" r="3.5"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    building: '<rect x="4" y="3" width="11" height="18" rx="1"/><path d="M15 9h4a1 1 0 0 1 1 1v11M8 7h3M8 11h3M8 15h3M9.5 21v-3"/>',
    blank: ''
  };
  function icon(n) { return '<svg class="i" viewBox="0 0 24 24">' + (ICONS[n] || '') + '</svg>'; }

  /* ================= helpers ================= */
  var state = { employees: [], leaves: [], personal: {}, companies: [], posts: [], tasks: [], records: [], delegations: [], logins: [], shifts: [], avail: [], time: [], tsheets: [], ptime: [] };
  var session = {
    userId: null, view: 'dashboard', profileId: null, profileTab: 'employee', companyTab: 'directory',
    filtersOpen: false, co: { team: '', loc: '', status: '' }, coSort: 'firstAZ', coView: 'grid',
    calStart: weekStart(new Date()), calPeriod: 28, calDept: '', calQ: '',
    to: { policy: '', year: '', status: '' }, balAll: false, balQ: '', balY: 0, dd: null, side: false, req: null
  };
  try { session.side = localStorage.getItem(SIDE_KEY) === '1'; } catch (e) { /* ignore */ }

  function uid() { return Math.random().toString(36).slice(2, 10); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function iso(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function parse(s) { var p = s.split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); }
  function monthStart(d) { return new Date(d.getFullYear(), d.getMonth(), 1); }
  function weekStart(d) { var ws = orgCfg.cal && orgCfg.cal.weekStart === 0 ? 0 : 1, x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() - (x.getDay() - ws + 7) % 7); return x; }
  function isWeekend(g) { return (orgCfg.cal && orgCfg.cal.weekend || [0, 6]).indexOf(g) >= 0; }
  function todayDate() { var n = new Date(); return new Date(n.getFullYear(), n.getMonth(), n.getDate()); }
  function todayIso() { return iso(todayDate()); }
  function addDays(s, n) { var d = parse(s); d.setDate(d.getDate() + n); return iso(d); }
  function daysBetween(a, b) { return Math.round((parse(b) - parse(a)) / 864e5); }
  function dateFmt() { return (orgCfg.general && orgCfg.general.datefmt) || 'dmy/'; }
  function fmtNum(s) {
    if (!s) return ''; var d = s.slice(8, 10), m = s.slice(5, 7), y = s.slice(0, 4), f = dateFmt();
    return f === 'dmy.' ? d + '.' + m + '.' + y : f === 'ymd' ? y + '-' + m + '-' + d : f === 'mdy' ? m + '/' + d + '/' + y : d + '/' + m + '/' + y;
  }
  function fmtDM(s) { var d = s.slice(8, 10), m = s.slice(5, 7), f = dateFmt(); return f === 'dmy.' ? d + '.' + m : f === 'ymd' ? m + '-' + d : f === 'mdy' ? m + '/' + d : d + '/' + m; }
  var KA = {
    mshort: ['იან', 'თებ', 'მარ', 'აპრ', 'მაი', 'ივნ', 'ივლ', 'აგვ', 'სექ', 'ოქტ', 'ნოე', 'დეკ'],
    dshort: ['კვ', 'ორ', 'სა', 'ოთ', 'ხუ', 'პა', 'შა']
  };
  function fmtDate(d, kind) {
    if (lang === 'ka') {
      if (kind === 'short') return d.getDate() + ' ' + KA.mshort[d.getMonth()];
      if (kind === 'wd') return KA.dshort[d.getDay()];
      return d.getDate() + ' ' + KA.mshort[d.getMonth()] + ' ' + d.getFullYear();
    }
    if (kind === 'wd') return d.toLocaleDateString('en-GB', { weekday: 'short' }).slice(0, 2);
    return d.toLocaleDateString('en-GB', kind === 'short' ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' });
  }
  function fmt(s, short) { return s ? fmtDate(parse(s), short ? 'short' : 'full') : ''; }
  function range(a, b) { return a === b ? fmt(a) : (a.slice(0, 4) === b.slice(0, 4) ? fmt(a, true) + ' – ' + fmt(b) : fmt(a) + ' – ' + fmt(b)); }
  function numRange(l) { return l.from === l.to ? fmtNum(l.from) : fmtNum(l.from) + ' - ' + fmtNum(l.to); }
  function initials(n) { return n.split(/\s+/).filter(Boolean).map(function (x) { return x[0]; }).join('').slice(0, 2).toUpperCase(); }
  var AV = [['#E3EEFA', '#1F4E8C'], ['#E4F3EA', '#1E6B3A'], ['#FCEBDD', '#9A4B12'], ['#F1E8FC', '#6B3FA0'], ['#FCE7EF', '#A3264F'], ['#DFF3F3', '#0E6B6B'], ['#FFF3D4', '#856000'], ['#E9EDF2', '#334155']];
  function avColor(id) { var h = 0; for (var i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0; return AV[h % AV.length]; }
  function avatar(e, cls) {
    if (e.photo && /^data:image\/(jpeg|png|webp);base64,/.test(e.photo)) return '<span class="avatar has-photo ' + (cls || '') + '"><img src="' + esc(e.photo) + '" alt=""></span>';
    var c = avColor(e.id); return '<span class="avatar ' + (cls || '') + '" style="background:' + c[0] + ';color:' + c[1] + '">' + esc(initials(e.name)) + '</span>';
  }
  function plural(n, one, many) { return t(n === 1 ? one : many, { n: n }); }
  function dur(fromIso) {
    var a = parse(fromIso), b = todayDate(); if (b < a) return '';
    var y = b.getFullYear() - a.getFullYear(), m = b.getMonth() - a.getMonth(), d = b.getDate() - a.getDate();
    if (d < 0) { m--; d += new Date(b.getFullYear(), b.getMonth(), 0).getDate(); }
    if (m < 0) { y--; m += 12; }
    var out = [];
    if (y) out.push(plural(y, 'dur.y', 'dur.ys')); if (m) out.push(plural(m, 'dur.m', 'dur.ms')); if (d || !out.length) out.push(plural(d, 'dur.d', 'dur.ds'));
    return out.join(' ');
  }
  function age(dob) { var a = parse(dob), b = todayDate(), y = b.getFullYear() - a.getFullYear(); if (b.getMonth() < a.getMonth() || (b.getMonth() === a.getMonth() && b.getDate() < a.getDate())) y--; return y; }
  function $(id) { return document.getElementById(id); }
  var toastTimer;
  function toast(msg) { var el = $('toast'); el.textContent = msg; el.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(function () { el.classList.remove('show'); }, 2200); }

  /* ---------- public holidays: only what admins enter in Settings (a one-off date, or the same date every year) ---------- */
  var holCache = {};
  // a holiday with no groups applies to everyone; otherwise only to people in one of its holiday groups (no person: any holiday)
  function holApplies(h, e) { return !e || !Array.isArray(h.groups) || !h.groups.length || h.groups.indexOf(e.holGroup || '') >= 0; }
  function holidayObj(s, e) { var md = s.slice(5); return (orgCfg.extraHol || []).filter(function (h) { return (h.date === s || (h.yearly && h.date && h.date.slice(5) === md)) && holApplies(h, e); })[0] || null; }
  function holidayName(s, e) { var x = holidayObj(s, e); return x ? (x.name || t('cal.holiday')) : ''; }
  // whether a day counts against the allowance for this person and policy (no policy: the plain working-day rule)
  function isWorkday(s, e, type) {
    var x = polX(type);
    if ((orgCfg.workdays || []).some(function (w) { return w.date === s; })) return true;
    if (x.basis === 'shifts' && e) return state.shifts.some(function (sh) { return sh.date === s && sh.published && (sh.empId === e.id || (sh.takers || []).indexOf(e.id) >= 0); });
    var hol = holidayObj(s, e); if (hol && !hol.counts && !x.holWork) return false;
    var g = parse(s).getDay();
    if (x.basis !== 'calendar') { var pat = patternOf(e, s); if (pat && Array.isArray(pat.hours)) return +pat.hours[g] > 0 || !!x.wkWork; }
    return !isWeekend(g) || !!x.wkWork;
  }
  function workdays(from, to, e, type) { var n = 0, s = from; while (s <= to) { if (isWorkday(s, e, type)) n++; s = addDays(s, 1); } return n; }
  function nextWorkday(s) { var d = addDays(s, 1); while (!isWorkday(d)) d = addDays(d, 1); return d; }

  /* ================= Firestore sync ================= */
  var EMP_FIELDS = ['name', 'email', 'companyId', 'title', 'dept', 'managerId', 'role', 'startDate', 'birthday', 'location', 'workPhone', 'empType', 'status', 'photo', 'hrOf', 'approvers', 'allow', 'teamLead', 'leftDate', 'leftReason', 'holGroup', 'jobCat', 'custom', 'lang', 'pattern', 'empNo', 'hideBday', 'apprFlags', 'patternHist', 'share', 'caps', 'roles', 'area', 'sgroups', 'sgManage', 'tgroup', 'tgManage', 'zone', 'pmanage'];
  var SHIFT_FIELDS = ['companyId', 'groupId', 'empId', 'date', 'start', 'end', 'brk', 'area', 'name', 'color', 'published', 'slots', 'takers', 'by', 'created'];
  var AVAIL_FIELDS = ['empId', 'companyId', 'date', 'start', 'end', 'kind', 'note'];
  var TIME_FIELDS = ['empId', 'companyId', 'date', 'start', 'end', 'brk', 'clocks', 'note', 'by'];
  var TSHEET_FIELDS = ['empId', 'companyId', 'from', 'to', 'status', 'worked', 'contract', 'ot', 'cats', 'toil', 'toilPolicy', 'comment', 'submitted', 'decidedBy', 'decided'];
  var PTIME_FIELDS = ['empId', 'companyId', 'project', 'pkg', 'date', 'hours', 'note', 'status', 'decidedBy'];
  var MOD_COLS = { shifts: SHIFT_FIELDS, avail: AVAIL_FIELDS, time: TIME_FIELDS, tsheets: TSHEET_FIELDS, ptime: PTIME_FIELDS };
  var COMPANY_FIELDS = ['name', 'logo', 'primary', 'accent'];
  var PERSONAL_FIELDS = ['birthDate', 'street', 'city', 'postcode', 'country', 'homePhone', 'mobile', 'personalEmail', 'pid', 'tax', 'children', 'custom', 'ethnicity', 'salutation', 'gender', 'marital', 'nationality', 'street2', 'region', 'driving', 'linkedin', 'rtwStatus', 'rtwExpiry', 'kids'];
  var LEAVE_FIELDS = ['empId', 'companyId', 'type', 'from', 'to', 'part', 'days', 'note', 'status', 'created', 'updated', 'decidedBy', 'replacement', 'times', 'event', 'kit', 'extra', 'dupOf', 'by'];
  function pick(o, fields) { var r = {}; fields.forEach(function (k) { r[k] = o[k] === undefined ? null : o[k]; }); return r; }
  function canon(o) { return JSON.stringify(Object.keys(o).sort().map(function (k) { return [k, o[k]]; })); }
  var synced = { employees: {}, personal: {}, leaves: {}, companies: {}, posts: {}, tasks: {}, records: {}, delegations: {}, shifts: {}, avail: {}, time: {}, tsheets: {}, ptime: {} };
  var DELEG_FIELDS = ['who', 'leaveId', 'start', 'end', 'fromMs', 'untilMs'];
  var REC_FIELDS = ['empId', 'companyId', 'kind', 'data', 'created', 'by', 'restricted'];
  var POST_FIELDS = ['title', 'body', 'topic', 'companyId', 'author', 'created'];
  var TASK_FIELDS = ['empId', 'companyId', 'kind', 'title', 'cat', 'who', 'due', 'done', 'doneBy', 'doneAt', 'created', 'by', 'recipe'];
  var db = null, auth = null, unsubs = [], ready = {}, started = false, renderPending = false;

  /* Write only what changed since the last server snapshot (rules reject anything else). */
  function save() {
    if (!db || !me()) return;
    var batch = db.batch(), n = 0;
    function sync(col, map, fields) {
      Object.keys(map).forEach(function (id) {
        var data = pick(map[id], fields);
        if (synced[col][id] !== canon(data)) { batch.set(db.collection(col).doc(id), data); synced[col][id] = canon(data); n++; }
      });
      Object.keys(synced[col]).forEach(function (id) { if (!(id in map)) { batch['delete'](db.collection(col).doc(id)); delete synced[col][id]; n++; } });
    }
    var emps = {}; state.employees.forEach(function (e) { emps[e.id] = e; });
    var lvs = {}; state.leaves.forEach(function (l) { lvs[l.id] = l; });
    var cos = {}; state.companies.forEach(function (c) { cos[c.id] = c; });
    if (hasHrTools()) sync('companies', cos, COMPANY_FIELDS);
    sync('employees', emps, EMP_FIELDS); sync('leaves', lvs, LEAVE_FIELDS); sync('personal', state.personal, PERSONAL_FIELDS);
    var pts = {}; state.posts.forEach(function (x) { pts[x.id] = x; }); sync('posts', pts, POST_FIELDS);
    var tks = {}; state.tasks.forEach(function (x) { tks[x.id] = x; }); sync('tasks', tks, TASK_FIELDS);
    var rcs = {}; state.records.forEach(function (x) { rcs[x.id] = x; }); sync('records', rcs, REC_FIELDS);
    var dls = {}; state.delegations.forEach(function (x) { if (x.id === session.userId) dls[x.id] = x; }); sync('delegations', dls, DELEG_FIELDS);
    // approving (or declining) a timesheet locks (or frees) its days for the employee; checked by the security rules
    var lk = {}; state.tsheets.forEach(function (x) {
      var was = synced.tsheets[x.id], wasA = !!was && was.indexOf('["status","approved"]') >= 0;
      if (wasA !== (x.status === 'approved')) datesIn(x.from, x.to).forEach(function (d) { lk[x.empId + '_' + d.slice(0, 7)] = x; });
    });
    Object.keys(lk).forEach(function (id) {
      var x = lk[id], mo = id.slice(-7), days = [];
      state.tsheets.forEach(function (z) { if (z.empId === x.empId && z.status === 'approved') datesIn(z.from, z.to).forEach(function (d) { if (d.slice(0, 7) === mo && days.indexOf(d) < 0) days.push(d); }); });
      batch.set(db.collection('tlocks').doc(id), { empId: x.empId, companyId: x.companyId, days: days.sort() }); n++;
    });
    Object.keys(MOD_COLS).forEach(function (col) { var mp = {}; state[col].forEach(function (x) { mp[x.id] = x; }); sync(col, mp, MOD_COLS[col]); });
    if (n) batch.commit().catch(function (err) { toast(t('m.saveFail', { msg: err.code || err.message })); resubscribe(); });
  }
  function newLeaveId() { return db ? db.collection('leaves').doc().id : uid(); }
  function newId(col) { return db ? db.collection(col).doc().id : uid(); }
  /* ================= lookups / permissions ================= */
  function emp(id) { return state.employees.filter(function (e) { return e.id === id; })[0]; }
  function me() { return emp(session.userId); }
  function isAdmin() { var u = me(); return !!u && u.role === 'admin'; }
  function isManager() { var u = me(); return !!u && u.role === 'manager'; }
  /* HR administers only the companies listed in their hrOf; admins administer all companies. */
  function hrCompanies() { var u = me(); return u && u.role === 'hr' && Array.isArray(u.hrOf) ? u.hrOf : []; }
  function managesCo(cid) { return isAdmin() || hrCompanies().indexOf(cid) >= 0; }
  function isStaff(e) { return !e.role || e.role === 'employee' || e.role === 'manager'; }
  // may administer this person's record: admins anyone; HR the staff (employees, managers) of their companies, never themselves
  function canManage(e) { return !!e && (isAdmin() || (e.id !== session.userId && managesCo(e.companyId) && isStaff(e))); }
  function hasHrTools() { return isAdmin() || hrCompanies().length > 0; }
  // companies whose people are loaded and can be picked in the top bar: all for admins, own + HR companies otherwise
  function myCompanies() {
    var u = me(); if (!u) return [];
    if (isAdmin()) return state.companies.map(function (c) { return c.id; });
    var list = hrCompanies().slice(); if (list.indexOf(u.companyId) < 0) list.push(u.companyId);
    return list;
  }
  function hasCap(cap, cid) { var u = me(); return !!u && Array.isArray(u.caps) && u.caps.indexOf(cap) >= 0 && (!cid || cid === u.companyId); }
  var myCapsCache = { caps: [], co: '' };
  function capQueries(myId, cids) {
    var q = [], co = myCapsCache.co; if (!co) return q;
    if (myCapsCache.caps.indexOf('assets') >= 0) q.push(['cap:asset', db.collection('records').where('companyId', '==', co).where('kind', '==', 'asset')]);
    if (myCapsCache.caps.indexOf('trainings') >= 0) q.push(['cap:training', db.collection('records').where('companyId', '==', co).where('kind', '==', 'training')]);
    return q;
  }
  // someone covering for an away manager: the manager's replacement or the policy's named person, while the manager's leave lasts
  function delegateFor(e) {
    if (!e || !e.managerId) return false;
    var d = state.delegations.filter(function (z) { return z.id === e.managerId && z.who === session.userId; })[0], now = Date.now();
    if (!d || now < d.fromMs || now > d.untilMs) return false;
    var lv = state.leaves.filter(function (z) { return z.id === d.leaveId; })[0]; return !!lv && lv.status === 'approved';
  }
  function hasSwitcher() { return isAdmin() || myCompanies().length > 1; }
  function reports(id) { return state.employees.filter(function (e) { return e.managerId === id && e.status !== 'left'; }); }
  function allActive() { return state.employees.filter(function (e) { return e.status !== 'left'; }); }
  /* Admins and multi-company HR pick a company in the top bar ('' = all of theirs); everyone else is fixed to their own company. */
  function curCompany() {
    var u = me(); if (!u) return '';
    if (!hasSwitcher()) return u.companyId;
    return session.company && myCompanies().indexOf(session.company) >= 0 ? session.company : '';
  }
  function inScope(e) { var c = curCompany(); return !!e && (!c || e.companyId === c); }
  function activeEmps() { return allActive().filter(inScope); }
  function company(id) { return state.companies.filter(function (c) { return c.id === id; })[0]; }
  function companyName(id) { var c = company(id); return c ? c.name : ''; }
  // decides on this person's requests besides admins/HR: their manager, their individual approver(s), their team manager
  function approvesFor(e) {
    var u = me(); if (!e || !u || e.id === u.id) return false;
    var fl = e.apprFlags || {};
    return (u.role === 'manager' && e.managerId === u.id && fl.manager !== false) || (Array.isArray(e.approvers) && e.approvers.indexOf(u.id) >= 0)
      || (u.teamLead === true && fl.team !== false && e.companyId === u.companyId && !!e.dept && e.dept === u.dept) || hasCap('approve', e.companyId) || delegateFor(e);
  }
  function canApprove(l) {
    if (l.empId === session.userId) return false; if (managesCo(l.companyId)) return true;
    var x = polX(l.type), pa = Array.isArray(x.approvers) ? x.approvers : [];
    if (pa.indexOf(session.userId) >= 0) return true;
    if (x.override && pa.length) return false;
    return approvesFor(emp(l.empId));
  }
  // colleagues see "Out of office" for leave types that hide their name; the person and those who decide see the type
  function seesType(l) { if (l.empId === session.userId || managesCo(l.companyId)) return true; return approvesFor(emp(l.empId)); }
  function leaveLook(l) { var p = ltOf(l.type); return p.mask && !seesType(l) ? { c: '#9AA6B2', name: t('lt.masked') } : { c: p.c, name: ltName(l.type) }; }
  // admins see a person's requests in their queue unless that person's "Admins" approver option is off
  function pendingForMe() {
    return state.leaves.filter(function (l) {
      var e = emp(l.empId); if (l.status !== 'pending' || !inScope(e) || !canApprove(l)) return false;
      if (isAdmin() && e && (e.apprFlags || {}).admins === false && !approvesFor(e)) return false;
      return true;
    });
  }
  function canSeeLeavesOf(id) { var e = emp(id); return id === session.userId || isAdmin() || (!!e && managesCo(e.companyId)) || approvesFor(e); }
  /* Allowances are per calendar year and unused days do not carry over. A leave's days count against the year
     they fall in: booking January in December uses next year's allowance, and a leave across New Year is split. */
  function p2(n) { return ('0' + n).slice(-2); }
  // the allowance period of a policy that starts in year y (calendar year, a fixed reset date, or the person's start anniversary)
  function periodOf(e, type, y) {
    var x = polX(type), m = 1, d = 1;
    if (x.keep) return { a: '1900-01-01', z: '2999-12-31' };
    if (x.reset === 'start' && e && e.startDate) { m = +e.startDate.slice(5, 7); d = +e.startDate.slice(8, 10); }
    else if (x.reset === 'fixed') { m = Math.min(12, Math.max(1, +x.rm || 1)); d = Math.min(28, Math.max(1, +x.rd || 1)); }
    return { a: y + '-' + p2(m) + '-' + p2(d), z: addDays((y + 1) + '-' + p2(m) + '-' + p2(d), -1) };
  }
  function periodYear(e, type, day) { var y = +day.slice(0, 4); return day < periodOf(e, type, y).a ? y - 1 : y; }
  function yearPart(l, y) {
    var e = l.empId ? emp(l.empId) : null, pr = periodOf(e, l.type, y);
    if (l.to < pr.a || l.from > pr.z) return 0;
    if (l.from >= pr.a && l.to <= pr.z) return l.days;
    return workdays(l.from > pr.a ? l.from : pr.a, l.to < pr.z ? l.to : pr.z, e, l.type);
  }
  function curYear() { return new Date().getFullYear(); }
  function monthsDiff(a, b) { return (+b.slice(0, 4) - +a.slice(0, 4)) * 12 + (+b.slice(5, 7) - +a.slice(5, 7)); }
  function kidsOf(e) { var pd = e ? state.personal[e.id] : null; if (!pd) return 0; return Array.isArray(pd.kids) ? pd.kids.length : (+pd.children || 0); }
  // extra days: length-of-service tiers ("5:2, 10:4") and days per child
  function extraDays(e, x) {
    var add = 0;
    if (x.tiers && e && e.startDate) {
      var yrs = (todayDate() - parse(e.startDate)) / (365.25 * 864e5);
      String(x.tiers).split(',').forEach(function (tk) { var q = tk.split(':'); if (q.length === 2 && yrs >= +q[0]) add = Math.max(add, +q[1] || 0); });
    }
    if (+x.perChild) add += +x.perChild * kidsOf(e);
    return add;
  }
  // allowance in the period someone joins (or leaves), by the policy's proration rule
  function prorate(e, x, full, pr) {
    if (!e || !e.startDate || x.keep) return full;
    var sd = e.startDate, out = full;
    if (sd > pr.z) return 0;
    if (sd > pr.a) {
      var mode = x.prorate || 'start', q = Math.floor(monthsDiff(pr.a, sd) / 3);
      if (mode === 'quarter1') out = full * [0.75, 0.5, 0.25, 0.125][Math.min(3, q)];
      else if (mode === 'quarter2') out = full * [1, 2 / 3, 1 / 3, 0][Math.min(3, q)];
      else if (mode !== 'full') {
        var day = +sd.slice(8, 10), cut = +x.lateDay ? +x.lateDay : mode === 'fullMonths' ? 1 : 15;
        var months = 12 - monthsDiff(pr.a, sd) - (day > cut ? 1 : 0);
        out = full * Math.max(0, months) / 12;
      }
    }
    if (x.termRecalc && e.status === 'left' && e.leftDate && e.leftDate >= pr.a && e.leftDate < pr.z) {
      var st = sd > pr.a ? sd : pr.a, span = (parse(pr.z) - parse(pr.a)) / 864e5 + 1, worked = Math.max(0, (parse(e.leftDate) - parse(st)) / 864e5 + 1);
      out = Math.min(out, full * worked / span);
    }
    return Math.round(out * 2) / 2;
  }
  function balance(empId, type, year, depth) {
    var e = emp(empId), x = polX(type), y = year || periodYear(e, type, todayIso()), pr = periodOf(e, type, y), used = 0, pend = 0, upd = '', today = todayIso();
    if (x.basis === 'shifts') modReady(pr.a);   // days are counted by the shifts of the whole leave year
    var who = [empId]; if (x.shared && e && e.share && e.share[type]) who.push(e.share[type]);
    var monthly = x.accrual === 'month' && x.monthExpire && today >= pr.a && today <= pr.z, mo = today.slice(0, 7);
    state.leaves.forEach(function (l) {
      if (who.indexOf(l.empId) < 0 || l.type !== type || (l.status !== 'approved' && l.status !== 'pending')) return;
      var dd;
      if (monthly) { var key = x.monthAttr === 'request' ? (l.created || l.from) : l.from; if (key.slice(0, 7) !== mo) return; dd = l.days; }
      else { dd = yearPart(l, y); if (!dd) return; }
      if (l.status === 'approved') used += dd; else pend += dd;
      var u = l.updated || l.created || l.from; if (u > upd) upd = u;
    });
    var base = ltOf(type).allow;
    if (base != null && e && e.allow && e.allow[type] != null && e.allow[type] !== '') base = +e.allow[type];   // individual allowance
    if (base == null) return { year: y, period: pr, allow: null, base: null, prorated: false, used: used, pending: pend, left: null, updated: upd };
    var full = base + extraDays(e, x), allow = prorate(e, x, full, pr);
    if (Array.isArray(x.noAccrue) && x.noAccrue.length && e) {   // no accrual while on these policies
      var off = 0; state.leaves.forEach(function (l) { if (l.empId === empId && l.status === 'approved' && x.noAccrue.indexOf(l.type) >= 0) off += yearPart(Object.assign({}, l, { type: type }), y); });
      var wd = workdays(pr.a, pr.z, e) || 1; allow = Math.round(Math.max(0, allow - full * off / wd) * 2) / 2;
    }
    if (monthly) { var pm = Math.round(full / 12 * 2) / 2; return { year: y, period: pr, allow: pm, base: pm, prorated: false, used: used, pending: pend, left: pm - used - pend, updated: upd, monthly: true }; }
    var carry = 0;
    if (!x.keep && (depth || 0) < 3 && ((x.carry && x.carry !== 'none') || x.negCarry) && e && e.startDate && e.startDate < pr.a) {
      var pb = balance(empId, type, y - 1, (depth || 0) + 1);
      if (pb.allow != null) { var lf = pb.left; if (lf > 0 && x.carry === 'all') carry = lf; else if (lf > 0 && x.carry === 'cap') carry = Math.min(lf, +x.carryCap || 0); else if (lf < 0 && x.negCarry) carry = lf; }
    }
    var accrued = allow;
    if (x.accrual === 'month' && today >= pr.a && today <= pr.z) accrued = Math.round(allow * Math.min(12, Math.max(0, monthsDiff(pr.a, today) + (x.monthStart ? 1 : 0))) / 12 * 2) / 2;
    var tot = accrued + carry + Math.round(toilDays(empId, type, pr) * 100) / 100; if (+x.maxAcc) tot = Math.min(tot, +x.maxAcc);
    return { year: y, period: pr, allow: tot, base: base, prorated: allow !== full, carry: carry, used: used, pending: pend, left: tot - used - pend, updated: upd };
  }
  function outOn(day) { return state.leaves.filter(function (l) { var e = emp(l.empId); return l.status === 'approved' && l.from <= day && l.to >= day && e && e.status !== 'left' && inScope(e); }); }
  function isAway(id) { return outOn(todayIso()).some(function (l) { return l.empId === id; }); }
  function celebrations(ahead) {
    var today = todayDate(), out = [];
    activeEmps().forEach(function (e) {
      function next(s) { var p = parse(s), d = new Date(today.getFullYear(), p.getMonth(), p.getDate()); if (d < today) d.setFullYear(d.getFullYear() + 1); return d; }
      if (e.birthday && bdayVisible(e)) { var b = next('2000-' + e.birthday), dd = Math.round((b - today) / 864e5); if (dd <= ahead) out.push({ e: e, kind: 'bday', date: b, diff: dd }); }
      if (e.startDate) { var a = next(e.startDate), yrs = a.getFullYear() - parse(e.startDate).getFullYear(), da = Math.round((a - today) / 864e5); if (yrs >= 1 && da <= ahead) out.push({ e: e, kind: 'anniv', date: a, diff: da, years: yrs }); }
    });
    return out.sort(function (x, y) { return x.diff - y.diff; });
  }
  function whenLabel(diff) { return diff === 0 ? t('when.today') : diff === 1 ? t('when.tomorrow') : t('when.in', { n: diff }); }

  /* ================= modal ================= */
  function openModal(html) { $('modal-box').innerHTML = html; $('modal').classList.remove('hidden'); }
  function closeModal() { $('modal').classList.add('hidden'); $('modal-box').innerHTML = ''; session.req = null; session.coEdit = null; }

  /* ================= shell ================= */
  var NAV = [
    { id: 'dashboard', icon: 'dashboard' }, { id: 'calendar', icon: 'calendar' }, { id: 'profile', icon: 'user' },
    { id: 'company', icon: 'users' }, { id: 'timeoff', icon: 'plane' },
    { id: 'schedule', icon: 'clock', only: function () { return canSeeSchedule(); } }, { id: 'timesheets', icon: 'timer', only: function () { return canSeeTs(); } },
    { id: 'reports', icon: 'chart', only: function () { return canReports(); } }, { id: 'settings', icon: 'gear', only: function () { return showSettings(); } }
  ];
  function navItems() { return NAV.filter(function (n) { return !n.only || n.only(); }); }
  function allLabel() { return isAdmin() ? t('cos.all') : t('cos.allMine'); }
  function renderTopbar() {
    var u = me(); if (!u) return;
    var tc = themeCompany();
    var logo = tc && tc.logo ? '<span class="tb-logo"><img src="' + esc(tc.logo) + '" alt="' + esc(tc.name) + '"></span>' : (CFG.logoWhite ? '<img src="' + esc(CFG.logoWhite) + '" alt="' + esc(CFG.logoAlt) + '">' : '<span class="tb-word">' + esc(CFG.appName) + '</span>');
    var h = '<a class="tb-left" data-go="dashboard" title="' + esc(t('nav.dashboard')) + '">' + logo + (CFG.tag ? '<span class="tb-sep"></span><b>' + esc(CFG.tag) + '</b>' : '') + '</a><div class="tb-right">';
    h += '<div class="tb-lang"><button data-lang="ka" class="' + (lang === 'ka' ? 'on' : '') + '">ქარ</button><button data-lang="en" class="' + (lang === 'en' ? 'on' : '') + '">ENG</button></div>';
    h += '<div class="dd' + (session.dd === 'qa' ? ' open' : '') + '"><button class="tb-btn" data-dd="qa">' + icon('plus') + '<span>' + t('tb.quick') + '</span>' + icon('down') + '</button>';
    h += '<div class="dd-menu"><a data-act="new-leave">' + icon('calendar') + t('tb.newTimeOff') + '</a></div></div>';
    h += '<div class="dd' + (session.dd === 'user' ? ' open' : '') + '"><button class="tb-btn" data-dd="user">' + avatar(u, 'xs') + '<span>' + esc(u.name) + '</span>' + icon('down') + '</button>';
    h += '<div class="dd-menu right"><div class="dd-label"><b class="dd-name">' + esc(u.name) + '</b>' + esc(u.email) + ' · ' + t('role.' + u.role) + '</div>' +
      (installEvt ? '<a data-act="app-install">' + icon('download') + t('menu.install') + '</a>' : '') + '<a data-go="profile">' + icon('user') + t('nav.profile') + '</a>' +
      ['calendar', 'company', 'schedule', 'timesheets'].filter(function (v) { return tabIds().indexOf(v) < 0 && (v !== 'schedule' || canSeeSchedule()) && (v !== 'timesheets' || canSeeTs()); })
        .map(function (v) { return '<a data-go="' + v + '" class="dd-phone">' + icon(NAV.filter(function (n) { return n.id === v; })[0].icon) + t('nav.' + v) + '</a>'; }).join('') +
      (canReports() ? '<a data-go="reports" class="dd-phone">' + icon('chart') + t('nav.reports') + '</a>' : '') + (showSettings() ? '<a data-go="settings" class="dd-phone">' + icon('gear') + t('nav.settings') + '</a>' : '') +
      '<div class="dd-sep"></div><a data-act="signout">' + icon('left') + t('tb.signout') + '</a></div></div>';
    if (hasSwitcher()) {
      var cur = curCompany(), mine = myCompanies(), n = function (id) { return allActive().filter(function (e) { return !id || e.companyId === id; }).length; };
      h += '<div class="dd' + (session.dd === 'co' ? ' open' : '') + '"><button class="tb-btn tb-co-btn" data-dd="co">' + icon('building') + '<span>' + esc(cur ? companyName(cur) : allLabel()) + '</span>' + icon('down') + '</button>';
      h += '<div class="dd-menu right co-menu"><a data-co="" class="' + (!cur ? 'on' : '') + '">' + icon(!cur ? 'check' : 'blank') + '<span class="grow">' + allLabel() + '</span><small>' + n('') + '</small></a>';
      h += state.companies.filter(function (c) { return mine.indexOf(c.id) >= 0; }).map(function (c) { return '<a data-co="' + esc(c.id) + '" class="' + (cur === c.id ? 'on' : '') + '">' + icon(cur === c.id ? 'check' : 'blank') + '<span class="grow">' + esc(c.name) + '</span><small>' + n(c.id) + '</small></a>'; }).join('');
      h += hasHrTools() ? '<div class="dd-sep"></div><a data-act="manage-companies">' + icon('gear') + t('cos.manage') + '</a></div></div>' : '</div></div>';
    } else {
      h += '<span class="tb-co">' + esc(companyName(u.companyId)) + '</span>';
    }
    h += '</div>';
    $('topbar').innerHTML = h;
  }
  function renderSide() {
    var collapsed = session.side;
    $('app').classList.toggle('collapsed', collapsed);
    var h = '<div class="sb-search">' + (collapsed ? '<button class="sb-ico" data-act="expand-search" title="' + esc(t('sb.search')) + '">' + icon('search') + '</button>' : '<input id="emp-search" autocomplete="off" placeholder="' + esc(t('sb.search')) + '">' + icon('search') + '<div class="sb-results" id="sb-results"></div>') + '</div>';
    h += '<button class="sb-toggle" data-act="toggle-side">' + icon(collapsed ? 'right' : 'left') + '</button><nav class="sb-nav">';
    h += navItems().map(function (n) {
      var active = session.view === n.id && (n.id !== 'profile' || session.profileId === session.userId);
      var cnt = pendingForMe().length, badge = n.id === 'timeoff' && cnt ? '<span class="sb-count">' + cnt + '</span>' : '';
      return '<a data-go="' + n.id + '" class="' + (active ? 'active' : '') + '" title="' + esc(t('nav.' + n.id)) + '">' + icon(n.icon) + '<span>' + t('nav.' + n.id) + '</span>' + badge + '</a>';
    }).join('') + '</nav>';
    $('side').innerHTML = h;
  }
  /* phones and tablets in portrait: bottom tab bar (shown by CSS up to 900px wide, or a phone turned sideways; the side bar is hidden there) */
  // people who work with a rota or timesheets get those in the bar; what makes room for them moves to the profile menu
  function tabIds() {
    var u = me(), has = function (k) { return (u[k] || []).length > 0; };
    var s0 = canSeeSchedule() && (has('sgroups') || has('sgManage')), w0 = canSeeTs() && (!!u.tgroup || has('tgManage') || has('pmanage'));
    if (s0 && w0) return ['dashboard', 'schedule', 'timesheets', 'timeoff', 'profile'];
    if (s0 || w0) return ['dashboard', 'calendar', s0 ? 'schedule' : 'timesheets', 'timeoff', 'profile'];
    return ['dashboard', 'calendar', 'timeoff', 'company', 'profile'];
  }
  function renderTabbar() {
    var bar = $('tabbar');
    if (!bar) { bar = document.createElement('nav'); bar.id = 'tabbar'; bar.className = 'tabbar'; document.body.appendChild(bar); }
    var cnt = pendingForMe().length;
    bar.innerHTML = tabIds().map(function (id) {
      var n = NAV.filter(function (x) { return x.id === id; })[0];
      var active = session.view === id && (id !== 'profile' || session.profileId === session.userId);
      return '<a data-go="' + id + '" class="' + (active ? 'active' : '') + '"><span class="tab-ic">' + icon(n.icon) + (id === 'timeoff' && cnt ? '<span class="tab-badge">' + cnt + '</span>' : '') + '</span><span class="tab-l">' + t(id === 'profile' ? 'nav.profileS' : id === 'timesheets' ? 'nav.timesheetsS' : 'nav.' + id) + '</span></a>';
    }).join('');
  }
  function themeCompany() { var c = company(curCompany()); return c && c.primary ? c : null; }
  var THEME_VARS = ['--green', '--green-d', '--green-50', '--dark', '--navy', '--sky', '--sky-2'];
  function applyTheme(c) {
    var root = document.documentElement.style;
    if (!c) { THEME_VARS.forEach(function (v) { root.removeProperty(v); }); return; }   // default theme (styles.css)
    var p = c.primary, a = c.accent || cMix(p, '#ffffff', 0.45);
    root.setProperty('--green', p); root.setProperty('--dark', p); root.setProperty('--navy', p);
    root.setProperty('--green-d', cMix(p, '#ffffff', 0.15)); root.setProperty('--green-50', cMix(p, '#ffffff', 0.92));
    root.setProperty('--sky', a); root.setProperty('--sky-2', cMix(a, '#ffffff', 0.35));
  }
  function render() {
    renderPending = false; hideTip();
    if (!me()) { showNoAccess(auth && auth.currentUser ? auth.currentUser.email : ''); return; }
    showApp();
    applyTheme(themeCompany());
    if (session.view === 'profile' && !emp(session.profileId)) session.profileId = session.userId;
    document.documentElement.lang = lang;
    renderTopbar(); renderSide(); renderTabbar();
    if ((session.view === 'reports' && !canReports()) || (session.view === 'settings' && !showSettings())) session.view = 'dashboard';
    if ((session.view === 'schedule' && !canSeeSchedule()) || (session.view === 'timesheets' && !canSeeTs())) session.view = 'dashboard';
    var fn = { dashboard: vDashboard, calendar: vCalendar, profile: vProfile, company: vCompany, timeoff: vTimeoff, reports: vReports, settings: vSettings, schedule: vSchedule, timesheets: vTimesheets }[session.view] || vDashboard;
    var cobar = hasSwitcher() ? '<button type="button" class="m-cobar" data-dd="co">' + icon('building') + '<span>' + esc(curCompany() ? companyName(curCompany()) : allLabel()) + '</span>' + icon('down') + '</button>' : '';
    var html = '<div class="page">' + cobar + fn() + '</div>', was = scrollNow();
    $('main').innerHTML = html; scrollBack(was);
  }
  // the page is redrawn on every change: lists that scroll on their own stay where they were (while the same thing is shown)
  var SCROLLERS = ['.set-nav', '.sc-wrap', '.ts-people', '.psub', '.org-wrap', '.rep-wrap'];
  function scrollKey(sel) {
    var k = session.view; if (sel === '.set-nav' || sel === '.ts-people') return k;
    if (sel === '.psub') return k + '|' + session.profileId;
    return [k, session.setPage, session.rep, session.profileId, session.profileTab, (session.sch || {}).group, (session.ts || {}).tab, curCompany()].join('|');
  }
  function scrollNow() {
    var out = []; SCROLLERS.forEach(function (sel) { [].forEach.call($('main').querySelectorAll(sel), function (el, i) { if (el.scrollTop || el.scrollLeft) out.push([sel, i, el.scrollTop, el.scrollLeft, el.getAttribute('data-sk')]); }); });
    return out;
  }
  function scrollBack(was) {
    SCROLLERS.forEach(function (sel) { [].forEach.call($('main').querySelectorAll(sel), function (el) { el.setAttribute('data-sk', scrollKey(sel)); }); });
    was.forEach(function (w) { var el = $('main').querySelectorAll(w[0])[w[1]]; if (el && el.getAttribute('data-sk') === w[4]) { el.scrollTop = w[2]; el.scrollLeft = w[3]; } });
  }
  // (a search result moves when the full list comes back, so there the position is not kept)
  function navY(a) { var n = a.closest('.set-nav'), q = n && n.querySelector('#set-q'); return n && !(q && q.value) ? a.getBoundingClientRect().top : null; }
  // another settings page or report was chosen: its beginning comes into view, while the side menu stays where it is
  function pageChosen(y0) {   // y0: where the clicked menu item was on screen
    var nav = document.querySelector('.set-nav'), box = document.querySelector('.set-layout'); if (!nav || !box) return;
    if (!nav.offsetParent) { window.scrollTo(0, 0); return; }   // phone layout: no side menu
    var y = box.getBoundingClientRect().top + window.pageYOffset - (parseFloat(getComputedStyle(nav).top) || 0);
    if (window.pageYOffset > y) window.scrollTo(0, Math.max(0, y));
    var a = nav.querySelector('a.on'); if (!a) return;
    if (y0 != null) nav.scrollTop += a.getBoundingClientRect().top - y0;
    var r = a.getBoundingClientRect(), n = nav.getBoundingClientRect();
    if (r.top < n.top || r.bottom > n.bottom) nav.scrollTop += r.top - n.top - n.height / 2;   // reached from elsewhere (search, a setup step)
  }
  function go(view, extra) {
    session.view = view; session.dd = null;
    if (view === 'profile') { session.profileId = (extra && extra.id) || session.userId; session.profileTab = (extra && extra.tab) || 'employee'; }
    render(); window.scrollTo(0, 0);
  }

  /* ================= shared bits ================= */
  function chip(s) { return '<span class="chip-st s-' + s + '">' + t('ls.' + s) + '</span>'; }
  function pol(type) { return '<span class="pol"><i style="background:' + ltOf(type).c + '"></i>' + ltName(type) + '</span>'; }
  function darken(hex) { var r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16); var l = 0.299 * r + 0.587 * g + 0.114 * b; var k = l > 140 ? 0.58 : 1; return 'rgb(' + Math.round(r * k) + ',' + Math.round(g * k) + ',' + Math.round(b * k) + ')'; }
  function lookText(l) { var k = leaveLook(l); return '<span class="pol-t" style="color:' + darken(k.c) + '">' + esc(k.name) + '</span>'; }
  function polText(type) { return '<span class="pol-t" style="color:' + darken(ltOf(type).c) + '">' + ltName(type) + '</span>'; }
  function textOn(hex) { var r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16); return 0.299 * r + 0.587 * g + 0.114 * b > 185 ? '#3B3B2A' : '#fff'; }
  function card(iconName, title, body, extra) { return '<section class="wcard"><div class="wcard-h"><span class="wcard-ic">' + icon(iconName) + '</span><h3>' + title + '</h3>' + (extra || '') + '</div><div class="wcard-b">' + body + '</div></section>'; }
  function personLink(e, sub) { return '<div class="person" data-act="profile" data-id="' + e.id + '">' + avatar(e) + '<div class="person-t"><div class="pname">' + esc(e.name) + '</div><div class="pmeta">' + (sub == null ? esc(e.title) : sub) + '</div></div></div>'; }
  function partShort(l) { return l.part === 'first' ? t('to.firstS') : l.part === 'second' ? t('to.secondS') : t('to.allDayS'); }
  function partLong(l) { return l.part === 'first' ? t('to.first') : l.part === 'second' ? t('to.second') : l.from === l.to ? t('to.allDay') : t('to.nDays', { n: l.days }); }
  function ago(s) { var n = daysBetween(s, todayIso()); return n <= 0 ? t('to.agoToday') : t('to.ago', { n: n }); }
  function leaveActions(l) {
    var a = '';
    if (l.status === 'pending' && canApprove(l)) a += '<button class="btn sm" data-act="approve" data-id="' + l.id + '">' + icon('check') + t('b.approve') + '</button><button class="btn sm outline danger" data-act="reject" data-id="' + l.id + '">' + t('b.reject') + '</button>';
    if ((l.status === 'pending' || (l.status === 'approved' && l.to >= todayIso())) && l.empId === session.userId) a += '<button class="btn sm link" data-act="cancel" data-id="' + l.id + '">' + t('b.withdraw') + '</button>';
    return a;
  }

  /* ================= dashboard ================= */
  function balanceList(empId) {
    return activeLT().filter(function (tp) { return eligible(emp(empId), tp.id); }).map(function (tp) {
      var b = balance(empId, tp.id), big = b.allow == null ? b.used : b.left, meta = [];
      if (b.allow != null) meta.push('<b>' + t('bal.available', { n: b.left }) + '</b>' + (b.prorated ? ' <span class="pro">' + t('bal.prorated') + '</span>' : ''));
      if (b.updated) meta.push(t('bal.updated', { date: fmtNum(b.updated) }));
      meta.push(t('bal.used', { n: b.used }));
      if (b.pending) meta.push('<span class="pend">' + t('bal.pending', { n: b.pending }) + '</span>');
      var nb = balance(empId, tp.id, periodYear(emp(empId), tp.id, todayIso()) + 1);
      if (nb.allow != null && (nb.used || nb.pending)) meta.push('<span class="next">' + t('bal.nextYear', { y: nb.year, n: nb.left }) + '</span>');
      return '<div class="bi"><div class="n" style="color:' + tp.c + '">' + big + '</div><div class="nm">' + ltName(tp.id) + '</div><div class="meta">' + meta.join(' · ') + '</div></div>';
    }).join('');
  }
  /* ---- announcements ---- */
  function canPost() { return isAdmin() || hasCap('announce') || (orgCfg.announce && orgCfg.announce.hrPost !== false && hrCompanies().length > 0); }
  function canEditPost(x) { return isAdmin() || (x.companyId && managesCo(x.companyId) && orgCfg.announce.hrPost !== false) || (x.companyId && hasCap('announce', x.companyId)) || x.author === session.userId; }
  function postCard() {
    var list = state.posts.filter(function (x) { return !x.companyId || !curCompany() || x.companyId === curCompany(); }).slice(0, 5);
    var body = list.length ? list.map(function (x) {
      var a = emp(x.author);
      return '<div class="post" data-act="post-view" data-id="' + esc(x.id) + '">' + (x.topic ? '<span class="post-topic">' + esc(topicName(x.topic)) + '</span>' : '') + '<b>' + esc(x.title) + '</b>' +
        '<div class="post-body">' + esc((x.body || '').slice(0, 180)) + ((x.body || '').length > 180 ? '…' : '') + '</div><div class="muted post-meta">' + (a ? esc(a.name) + ' · ' : '') + fmtNum(x.created) + (x.companyId ? ' · ' + esc(companyName(x.companyId)) : '') + '</div></div>';
    }).join('') : '<div class="empty">' + t('an.none') + '</div>';
    return card('megaphone', t('an.title'), body, canPost() ? '<button type="button" class="btn sm outline wcard-act-btn" data-act="post-new">' + icon('plus') + '<span>' + t('an.new') + '</span></button>' : '');
  }
  function postForm(x) {
    var isNew = !x, cos = isAdmin() ? state.companies : state.companies.filter(function (c) { return managesCo(c.id) || hasCap('announce', c.id); });
    x = x || { title: '', body: '', topic: '', companyId: isAdmin() ? '' : (cos[0] || {}).id };
    return '<div class="m-head"><h2>' + t(isNew ? 'an.new' : 'set.edit') + '</h2><button class="m-x" data-act="close">' + icon('x') + '</button></div><form id="f-post" class="mform" data-id="' + esc(x.id || '') + '">' +
      fld(t('an.titleF') + ' *', '<input name="title" maxlength="200" required value="' + esc(x.title) + '">') + fld(t('an.body'), '<textarea name="body" rows="6" maxlength="5000">' + esc(x.body) + '</textarea>') +
      '<div class="two">' + fld(t('an.topic'), '<select name="topic">' + opt('', t('an.noTopic'), x.topic || '') + topicList().map(function (z) { return opt(z.id, topicName(z.id), x.topic || ''); }).join('') + '</select>') +
      fld(t('an.audience'), '<select name="companyId">' + (isAdmin() ? opt('', t('cos.all'), x.companyId || '') : '') + cos.map(function (c) { return opt(c.id, c.name, x.companyId || ''); }).join('') + '</select>') + '</div>' +
      '<div class="m-foot"><button type="button" class="btn link" data-act="close">' + t('req.cancel') + '</button><button class="btn" type="submit">' + t(isNew ? 'an.publish' : 'f.save') + '</button></div></form>';
  }
  function postView(x) {
    var a = emp(x.author);
    return '<div class="m-head"><h2>' + esc(x.title) + '</h2><button class="m-x" data-act="close">' + icon('x') + '</button></div><div class="mform">' + (x.topic ? '<span class="post-topic">' + esc(topicName(x.topic)) + '</span>' : '') +
      '<div class="post-full">' + esc(x.body || '').replace(/\n/g, '<br>') + '</div><div class="muted post-meta">' + (a ? esc(a.name) + ' · ' : '') + fmtNum(x.created) + '</div>' +
      '<div class="m-foot">' + (canEditPost(x) ? '<button type="button" class="btn link danger" data-act="post-del" data-id="' + esc(x.id) + '">' + icon('trash') + t('b.delete') + '</button><button type="button" class="btn outline" data-act="post-edit" data-id="' + esc(x.id) + '">' + icon('edit') + t('set.edit') + '</button>' : '') +
      '<span class="grow"></span><button type="button" class="btn" data-act="close">' + t('b.close') + '</button></div></div>';
  }
  /* ---- onboarding / offboarding tasks ---- */
  function canAssign(e) { return !!e && (e.id === session.userId || canManage(e) || isAdmin() || e.managerId === session.userId); }
  function canTick(k) {
    var e = emp(k.empId); if (!e) return false;
    if (k.kind === 'gen') return k.empId === session.userId || k.by === session.userId || canManage(e);
    if (canManage(e) || (isAdmin())) return true;
    return (k.who === 'employee' && k.empId === session.userId) || (k.who === 'manager' && e.managerId === session.userId);
  }
  function myTasks() {
    return state.tasks.filter(function (k) {
      if (k.done) return false; var e = emp(k.empId); if (!e || !inScope(e)) return false;
      if (k.kind === 'gen') return k.empId === session.userId;
      if (!flowOn(k.kind, e.companyId)) return false;
      return (k.who === 'employee' && k.empId === session.userId) || (k.who === 'manager' && e.managerId === session.userId) || (k.who === 'hr' && e.id !== session.userId && canManage(e));
    }).sort(function (a, b) { return (a.due || '') < (b.due || '') ? -1 : 1; });
  }
  function taskRow(k, showWho) {
    var e = emp(k.empId), late = !k.done && k.due && k.due < todayIso();
    return '<div class="tk' + (k.done ? ' done' : '') + '"><label class="tk-ck"><input type="checkbox" data-task="' + esc(k.id) + '"' + (k.done ? ' checked' : '') + (canTick(k) ? '' : ' disabled') + '></label><div class="grow"><b>' + esc(k.title) + '</b>' +
      '<div class="muted">' + (showWho && e ? esc(e.name) + ' · ' : '') + t('ob.kind.' + k.kind) + (k.cat ? ' · ' + esc(k.cat) : '') + ' · ' + t('ob.who.' + k.who) + (k.due ? ' · <span class="' + (late ? 'late' : '') + '">' + t('ob.due', { date: fmtNum(k.due) }) + '</span>' : '') + '</div></div>' +
      (canManage(e) || (k.kind === 'gen' && k.by === session.userId) ? '<button type="button" class="btn sm outline danger icon" title="' + esc(t('b.delete')) + '" data-act="task-del" data-id="' + esc(k.id) + '">' + icon('trash') + '</button>' : '') + '</div>';
  }
  function flowTasks(kind, flowId, e) {
    var cfg = kind === 'on' ? orgCfg.onboard : orgCfg.offboard, f = cfg.flows.filter(function (x) { return x.id === flowId; })[0]; if (!f || !e) return [];
    var base = kind === 'on' ? (e.startDate || todayIso()) : (e.leftDate || todayIso()), now = todayIso();
    return (f.tasks || []).map(function (tid) { return cfg.tasks.filter(function (x) { return x.id === tid; })[0]; }).filter(Boolean).map(function (tk) {
      return { id: newId('tasks'), empId: e.id, companyId: e.companyId, kind: kind, title: tk.title, cat: tk.cat || '', who: tk.who || 'hr', due: addDays(base, +tk.days || 0), done: false, doneBy: null, doneAt: null, created: now, by: session.userId, recipe: null };
    });
  }
  function profReports(e) { return profReportsTab(e); }
  function profGenTasks(e) {
    var list = state.tasks.filter(function (k) { return k.empId === e.id && k.kind === 'gen'; }).sort(function (a, b) { return (a.done ? 1 : 0) - (b.done ? 1 : 0) || ((a.due || '9') < (b.due || '9') ? -1 : 1); });
    var h = '<div class="to-head"><h1>' + t('prof.tasks') + '</h1></div>';
    if (canAssign(e)) h += '<div class="set-sec tk-assign"><form class="f-gentask set-inline-row" data-id="' + esc(e.id) + '"><input name="title" maxlength="200" placeholder="' + esc(t('gt.new')) + '" required><input type="date" name="due" class="w-date"><button class="btn sm" type="submit">' + icon('plus') + t('set.add') + '</button></form></div>';
    return h + (list.length ? '<div class="tk-list">' + list.map(function (k) { var by = emp(k.by); return taskRow(k, false).replace('</div></div>', (by && k.by !== k.empId ? ' · ' + t('gt.by', { name: esc(by.name) }) : '') + '</div></div>'); }).join('') + '</div>' : '<div class="wcard"><div class="empty">' + t('ob.none') + '</div></div>');
  }
  function profTasks(e, kind) {
    var list = state.tasks.filter(function (k) { return k.empId === e.id && k.kind === kind; }).sort(function (a, b) { return (a.due || '') < (b.due || '') ? -1 : 1; });
    var cfg = kind === 'on' ? orgCfg.onboard : orgCfg.offboard, h = '';
    if (canManage(e)) {
      h += '<div class="set-sec tk-assign"><form class="f-assign set-inline-row" data-kind="' + kind + '" data-id="' + esc(e.id) + '">' + (cfg.flows.length ? '<select name="flow">' + cfg.flows.map(function (f) { return opt(f.id, f.name, ''); }).join('') + '</select><button class="btn sm" type="submit">' + icon('plus') + t('ob.assignFlow') + '</button>' : '<span class="muted">' + t('ob.noFlows') + '</span>') + '</form>' +
        '<form class="f-adhoc set-inline-row" data-kind="' + kind + '" data-id="' + esc(e.id) + '"><input name="title" maxlength="200" placeholder="' + esc(t('ob.newTask')) + '" required><select name="who">' + ['hr', 'manager', 'employee'].map(function (w) { return opt(w, t('ob.who.' + w), 'hr'); }).join('') + '</select><input type="date" name="due" class="w-date"><button class="btn sm outline" type="submit">' + icon('plus') + t('set.add') + '</button></form></div>';
    }
    var open = list.filter(function (k) { return !k.done; }).length;
    h += '<div class="muted sub">' + t('ob.progress', { done: list.length - open, n: list.length }) + '</div>';
    return h + (list.length ? '<div class="tk-list">' + list.map(function (k) { return taskRow(k, false); }).join('') + '</div>' : '<div class="wcard"><div class="empty">' + t('ob.none') + '</div></div>');
  }
  /* ---- profile modules: emergency contacts, assets, training, notes, compensation ---- */
  var REC_KINDS = {
    emergency: { tab: 'emergency', icon: 'phone', fields: [['name', 'text', 1], ['relation', 'text'], ['phone', 'tel', 1], ['phone2', 'tel'], ['email', 'email'], ['address', 'text']] },
    asset: { tab: 'assets', icon: 'box', fields: [['category', 'text'], ['description', 'text', 1], ['serial', 'text'], ['loaned', 'date'], ['returned', 'date'], ['notes', 'text']] },
    training: { tab: 'training', icon: 'cap', fields: [['name', 'text', 1], ['date', 'date'], ['expires', 'date'], ['cost', 'number'], ['result', 'text']] },
    note: { tab: 'notes', icon: 'edit', fields: [['text', 'textarea', 1]] },
    comp: { tab: 'compensation', icon: 'coins', fields: [['effective', 'date', 1], ['amount', 'number', 1], ['currency', 'text'], ['period', 'select'], ['reason', 'text'], ['notes', 'text']] }
  };
  function modOn(m) { var g = (orgCfg.perms || permsFrom(null)).global.modules || {}; return g[m] !== false; }
  // who may see / change a person's records of a kind
  function recRead(e, kind) {
    if (!e) return false; if (canManage(e) || isAdmin()) return true;
    if (kind === 'asset' && hasCap('assets', e.companyId)) return true;
    if (kind === 'training' && hasCap('trainings', e.companyId)) return true;
    if (kind === 'note') return false;
    var self = e.id === session.userId, modKey = { emergency: 'emergency', asset: 'assets', training: 'training', comp: 'comp' }[kind];
    if (!modOn(modKey)) return false;
    if (self) return true;
    return (kind === 'asset' || kind === 'training') && e.managerId === session.userId;
  }
  function recWrite(e, kind) {
    if (!e) return false; if (isAdmin() || (canManage(e) && e.id !== session.userId)) return true;
    if (kind === 'asset' && hasCap('assets', e.companyId)) return true;
    if (kind === 'training' && hasCap('trainings', e.companyId)) return true;
    return kind === 'emergency' && e.id === session.userId && modOn('emergency');
  }
  function recsOf(e, kind) {
    var key = { comp: 'effective', training: 'date', asset: 'loaned', note: 'created' }[kind];
    return state.records.filter(function (r) { return r.empId === e.id && r.kind === kind; }).sort(function (a, b) { var x = (a.data || {})[key] || a.created || '', y = (b.data || {})[key] || b.created || ''; return x < y ? 1 : -1; });
  }
  function recVal(kind, f, v) {
    if (v == null || v === '') return '';
    if (REC_KINDS[kind].fields.filter(function (x) { return x[0] === f; })[0][1] === 'date') return fmtNum(v);
    if (f === 'period') return t('rc.per.' + v);
    return String(v);
  }
  function profRecords(e, kind) {
    var list = recsOf(e, kind), can = recWrite(e, kind), def = REC_KINDS[kind], today = todayIso();
    var h = '<div class="to-head"><h1>' + t('prof.' + def.tab) + '</h1>' + (can ? '<button class="btn" data-act="rec-new" data-kind="' + kind + '" data-id="' + esc(e.id) + '">' + icon('plus') + t('set.add') + '</button>' : '') + '</div>';
    if (kind === 'comp') { var cur = list.filter(function (r) { return (r.data || {}).effective <= today; })[0]; if (cur) h += '<div class="kpi comp-cur"><div class="kpi-v">' + esc(Number(cur.data.amount).toLocaleString('en-US')) + ' ' + esc(cur.data.currency || 'GEL') + '</div><div class="kpi-l">' + t('rc.current') + ' · ' + t('rc.per.' + (cur.data.period || 'month')) + ' · ' + t('rc.since', { date: fmtNum(cur.data.effective) }) + '</div></div>'; }
    if (!list.length) return h + '<div class="wcard"><div class="empty">' + t('rc.none') + '</div></div>';
    return h + '<div class="rec-list">' + list.map(function (r) {
      var d = r.data || {}, main = def.fields[0][0] === 'text' && kind === 'note' ? 'text' : (kind === 'comp' ? 'amount' : def.fields.filter(function (f) { return f[2]; })[0][0]);
      var title = kind === 'comp' ? esc(Number(d.amount || 0).toLocaleString('en-US')) + ' ' + esc(d.currency || 'GEL') + ' · ' + t('rc.per.' + (d.period || 'month')) : esc(d[main] || '');
      var meta = def.fields.filter(function (f) { return f[0] !== main && !(kind === 'comp' && (f[0] === 'currency' || f[0] === 'period')) && d[f[0]] != null && d[f[0]] !== ''; }).map(function (f) { return '<span><em>' + t('rc.f.' + f[0]) + ':</em> ' + esc(recVal(kind, f[0], d[f[0]])) + '</span>'; });
      if (kind === 'note') { var a = emp(r.by); meta = [(a ? esc(a.name) + ' · ' : '') + fmtNum(r.created)]; }
      if (kind === 'training' && d.expires && d.expires < today) meta.push('<span class="late">' + t('rc.expired') + '</span>');
      if (kind === 'asset' && !d.returned) meta.push('<span class="chip-st s-approved">' + t('rc.onLoan') + '</span>');
      return '<div class="rec' + (kind === 'note' ? ' note' : '') + '"><div class="grow"><b class="rec-t">' + (kind === 'note' ? esc(d.text || '').replace(/\n/g, '<br>') : title) + '</b><div class="rec-m">' + meta.join('') + '</div></div>' +
        (can ? '<button type="button" class="btn sm outline icon" title="' + esc(t('set.edit')) + '" data-act="rec-edit" data-id="' + esc(r.id) + '">' + icon('edit') + '</button><button type="button" class="btn sm outline danger icon" title="' + esc(t('b.delete')) + '" data-act="rec-del" data-id="' + esc(r.id) + '">' + icon('trash') + '</button>' : '') + '</div>';
    }).join('') + '</div>';
  }
  function recForm(kind, empId, r) {
    var def = REC_KINDS[kind], d = (r && r.data) || (kind === 'comp' ? { currency: 'GEL', period: 'month', effective: todayIso() } : {});
    return '<div class="m-head"><h2>' + t('prof.' + def.tab) + '</h2><button class="m-x" data-act="close">' + icon('x') + '</button></div><form id="f-rec" class="mform" data-kind="' + kind + '" data-emp="' + esc(empId) + '" data-id="' + esc(r ? r.id : '') + '">' +
      def.fields.map(function (f) {
        var nm = f[0], lab = t('rc.f.' + nm) + (f[2] ? ' *' : ''), v = d[nm] == null ? '' : d[nm];
        if (f[1] === 'textarea') return fld(lab, '<textarea name="' + nm + '" rows="5" maxlength="4000"' + (f[2] ? ' required' : '') + '>' + esc(v) + '</textarea>');
        if (f[1] === 'select') return fld(lab, '<select name="' + nm + '">' + ['hour', 'month', 'year'].map(function (x) { return opt(x, t('rc.per.' + x), v || 'month'); }).join('') + '</select>');
        return fld(lab, '<input name="' + nm + '" type="' + f[1] + '"' + (f[1] === 'number' ? ' step="0.01" min="0"' : ' maxlength="200"') + ' value="' + esc(v) + '"' + (f[2] ? ' required' : '') + '>');
      }).join('') + '<div class="m-foot"><button type="button" class="btn link" data-act="close">' + t('req.cancel') + '</button><button class="btn" type="submit">' + t('f.save') + '</button></div></form>';
  }
  var WIDGETS = ['posts', 'tasks', 'upcoming', 'team', 'anniv', 'balance', 'ooo'];
  function widgetsOff() { try { return JSON.parse(localStorage.getItem('hrp-widgets-off') || '{}') || {}; } catch (e) { return {}; } }
  function widgetForm() {
    var off = widgetsOff();
    return '<div class="m-head"><h2>' + t('dash.customize') + '</h2><button class="m-x" data-act="close">' + icon('x') + '</button></div><form id="f-widgets" class="mform"><div class="muted sub">' + t('dash.customizeSub') + '</div>' +
      WIDGETS.map(function (w) { return '<label class="cb"><input type="checkbox" name="' + w + '"' + (off[w] ? '' : ' checked') + '> ' + t('wdg.' + w) + '</label>'; }).join('') +
      '<div class="m-foot"><button type="button" class="btn link" data-act="close">' + t('req.cancel') + '</button><button class="btn" type="submit">' + t('f.save') + '</button></div></form>';
  }
  function vDashboard() {
    var u = me(), today = todayIso();
    var annual = balance(u.id, 'annual'), pendN = pendingForMe().length, outN = outOn(today).length;
    var h = '<button type="button" class="btn sm outline dash-custom" data-act="dash-custom">' + icon('gear') + '<span>' + t('dash.customize') + '</span></button><div class="dhead"><div><h1 class="welcome">' + t('dash.welcome', { name: esc(u.name.split(' ')[0]) }) + ' <span class="wave">👋</span></h1><div class="dsub">' + fmt(today) + (curCompany() ? ' · ' + esc(companyName(curCompany())) : '') + '</div></div><div class="dstats">' +
      (pendN ? '<a class="dstat warn" data-go="timeoff">' + icon('clock') + t('dash.sPending', { n: pendN }) + '</a>' : '') +
      '<span class="dstat">' + icon('users') + t('dash.sOut', { n: outN }) + '</span>' +
      (annual.left != null ? '<a class="dstat ok" data-go="profile" data-tab="timeoff">' + icon('plane') + t('dash.sLeft', { n: annual.left }) + '</a>' : '') + '</div></div><div class="dgrid"><div class="dcol">';
    var tasks = pendingForMe(), mt = myTasks(), wo = widgetsOff();
    if (orgCfg.announce && orgCfg.announce.enabled !== false && !wo.posts) h += postCard();
    if (canSeeSchedule()) h += upcomingShiftsCard();
    if (canSeeTs() && orgCfg.ts.clockIn && subOn('timesheets', me().companyId) && me().tgroup) h += clockCard();
    if (!wo.tasks) h += card('pin', t('dash.tasks'), (tasks.length || mt.length) ? mt.map(function (k) { return taskRow(k, true); }).join('') + tasks.map(function (l) {
      var e = emp(l.empId);
      return '<div class="task">' + avatar(e, 'sm') + '<div class="grow">' + t('dash.taskApprove', { name: esc(e.name), policy: polText(l.type), dates: numRange(l) }) + '</div><button class="btn sm icon" title="' + t('b.approve') + '" data-act="approve" data-id="' + l.id + '">' + icon('check') + '</button><button class="btn sm outline danger icon" title="' + t('b.reject') + '" data-act="reject" data-id="' + l.id + '">' + icon('x') + '</button></div>';
    }).join('') : '<div class="empty">' + t('dash.caughtUp') + '</div>');
    var up = state.leaves.filter(function (l) { return l.empId === u.id && (l.status === 'pending' || l.status === 'approved') && l.to >= today; }).sort(function (a, b) { return a.from < b.from ? -1 : 1; });
    if (!wo.upcoming) h += card('calx', t('dash.upcoming'), up.length ? up.map(function (l) {
      return '<div class="urow"><div class="grow"><b>' + numRange(l) + '</b><div class="pmeta">' + partLong(l) + '</div></div>' + pol(l.type) + chip(l.status) + '</div>';
    }).join('') : '<div class="empty">' + t('dash.noUpcoming') + '</div>', '<div class="wcard-act"><button class="btn" data-act="new-leave">' + icon('plus') + t('b.request') + '</button><button class="btn outline" data-go="timeoff">' + icon('calendar') + t('dash.history') + '</button></div>');
    // Another company selected in the top bar: show that company's people. Own company / all companies: my own team.
    var cc = curCompany(), other = cc && cc !== u.companyId;
    var team = other ? activeEmps() : allActive().filter(function (e) { return e.dept === u.dept && e.companyId === u.companyId; });
    var teamLabel = other ? companyName(cc) : label(u.dept);
    if (!wo.team) h += card('calendar', '<a class="ul" data-go="calendar">' + t('dash.twoWeeks', { team: esc(teamLabel) }) + '</a>', team.length ? calTable({ start: weekStart(new Date()), days: 14 }, team, true) : '<div class="empty">' + t('cal.nobody') + '</div>');
    h += '</div><div class="dcol dright">';
    var cel = celebrations(30).filter(function (c) { return c.kind === 'bday' ? perm('global.annivBdays') !== false : perm('global.annivJobs') !== false; });
    if (perm('global.widgetAnniv') !== false && !wo.anniv) h += card('cake', t('dash.anniv'), cel.length ? cel.map(function (c) {
      var txt = c.kind === 'bday' ? t('cel.bday', { name: esc(c.e.name), when: whenLabel(c.diff), date: fmtNum(iso(c.date)) }) : t('cel.anniv', { name: esc(c.e.name), org: esc(companyName(c.e.companyId) || CFG.org), n: plural(c.years, 'dur.y', 'dur.ys'), when: whenLabel(c.diff), date: fmtNum(iso(c.date)) });
      return '<div class="arow' + (c.diff === 0 ? ' now' : '') + '" data-act="profile" data-id="' + c.e.id + '">' + avatar(c.e) + '<div>' + txt + '</div></div>';
    }).join('') : '<div class="empty">' + t('dash.noAnniv') + '</div>', '<span class="wcard-gear">' + icon('gear') + '</span>');
    if (perm('global.widgetBalance') !== false && !wo.balance) h += card('calendar', '<a class="ul" data-go="profile" data-tab="timeoff">' + t('dash.balance') + '</a>', '<div class="balist">' + balanceList(u.id) + '</div>', '<span class="wcard-gear">' + icon('gear') + '</span>');
    var out = outOn(today);
    if (!wo.ooo) h += card('users', t('dash.ooo'), out.length ? out.map(function (l) {
      var e = emp(l.empId), back = daysBetween(today, nextWorkday(l.to));
      return '<div class="orow" data-act="profile" data-id="' + e.id + '">' + avatar(e) + '<div><b>' + esc(e.name) + '</b><div class="pmeta">' + lookText(l) + ' ' + (back <= 1 ? t('ooo.back1') : t('ooo.back', { n: back })) + '</div></div></div>';
    }).join('') : '<div class="empty">' + t('dash.allIn') + '</div>', '<span class="wcard-gear">' + icon('gear') + '</span>');
    return h + '</div></div>';
  }

  /* ================= calendar ================= */
  function calRange() {
    var s = session.calStart, p = session.calPeriod;
    if (p === 'month') { var ms = new Date(s.getFullYear(), s.getMonth(), 1); return { start: ms, days: new Date(ms.getFullYear(), ms.getMonth() + 1, 0).getDate() }; }
    return { start: s, days: p };
  }
  function shiftCal(dir) {
    var s = session.calStart;
    if (session.calPeriod === 'month') session.calStart = new Date(s.getFullYear(), s.getMonth() + dir, 1);
    else { var n = new Date(s); n.setDate(n.getDate() + dir * session.calPeriod); session.calStart = n; }
  }
  function vCalendar() {
    var depts = Array.from(new Set(activeEmps().map(function (e) { return e.dept; }))).sort();
    var rg = calRange(), end = new Date(rg.start); end.setDate(end.getDate() + rg.days - 1);
    var q = session.calQ.toLowerCase();
    var people = activeEmps().filter(function (e) { return (!session.calDept || e.dept === session.calDept) && (!q || (e.name + ' ' + e.title).toLowerCase().indexOf(q) >= 0); });
    var h = '<div class="sc-top"><button class="btn" data-act="new-leave">' + icon('plus') + t('b.request') + '</button><button class="btn outline" data-act="cal-ics">' + icon('download') + t('cal.ics') + '</button></div>';
    h += '<div class="sc-bar"><div class="uline-search">' + icon('search') + '<input type="search" id="cal-q" placeholder="' + esc(t('cal.search')) + '" value="' + esc(session.calQ) + '"></div>';
    h += '<select id="cal-dept" class="sel"><option value="">' + t('cal.allTeams') + '</option>' + depts.map(function (d) { return '<option value="' + esc(d) + '"' + (d === session.calDept ? ' selected' : '') + '>' + esc(label(d)) + '</option>'; }).join('') + '</select>';
    h += '<div class="sp"></div><div class="sc-period"><label>' + t('cal.period') + '</label><div class="sc-pnav"><button class="sc-arrow" data-act="prev">' + icon('left') + '</button>';
    h += '<select id="cal-period" class="sel">' + [[14, 'cal.p2'], [28, 'cal.p4'], ['month', 'cal.pm']].map(function (o) { return '<option value="' + o[0] + '"' + (String(o[0]) === String(session.calPeriod) ? ' selected' : '') + '>' + t(o[1]) + '</option>'; }).join('') + '</select>';
    h += '<button class="sc-arrow" data-act="next">' + icon('right') + '</button></div><div class="sc-range">' + range(iso(rg.start), iso(end)) + ' · <a data-act="today">' + t('b.today') + '</a></div></div></div>';
    h += people.length ? calTable(rg, people, false) : '<div class="wcard"><div class="empty">' + t('cal.nobody') + '</div></div>';
    h += '<div class="sc-legend">' + activeLT().map(function (x) { return '<span><i style="background:' + x.c + '"></i>' + esc(ltName(x.id)) + '</span>'; }).join('') +
      '<span><i class="pend"></i>' + t('cal.pendingLegend') + '</span><span><i style="background:#FFC0C3"></i>' + t('cal.holiday') + '</span><span><i style="background:rgba(0,128,0,.17)"></i>' + t('cal.bday') + '</span><span><i style="background:rgba(128,0,128,.17)"></i>' + t('cal.anniv') + '</span></div>';
    return h;
  }
  /* ---- calendar tooltips: what a coloured day is (hover with a mouse, tap on a phone) ---- */
  function holTip(x) { return { c: '#F0626B', t: x.hol, s: t('cal.holiday') + ' · ' + fmtNum(x.s) }; }
  function tipAttr(list) { return ' data-tip="' + esc(JSON.stringify(list)) + '"'; }
  var tipEl = null, tipFor = null;
  function showTip(cell) {
    var list; try { list = JSON.parse(cell.getAttribute('data-tip')); } catch (e) { return; }
    if (!tipEl) { tipEl = document.createElement('div'); tipEl.className = 'tip'; tipEl.setAttribute('role', 'tooltip'); document.body.appendChild(tipEl); }
    tipEl.innerHTML = list.map(function (x) { return '<div class="tip-row"><i style="background:' + esc(x.c) + '"></i><div><b>' + esc(x.t) + '</b>' + (x.s ? '<span>' + esc(x.s) + '</span>' : '') + '</div></div>'; }).join('');
    tipEl.className = 'tip show'; tipFor = cell;
    var r = cell.getBoundingClientRect(), w = tipEl.offsetWidth, hh = tipEl.offsetHeight, cx = r.left + r.width / 2;
    var left = Math.min(Math.max(8, cx - w / 2), window.innerWidth - w - 8), top = r.top - hh - 10;
    if (top < 64) { top = r.bottom + 10; tipEl.classList.add('below'); }
    tipEl.style.left = left + 'px'; tipEl.style.top = top + 'px'; tipEl.style.setProperty('--ax', Math.round(cx - left) + 'px');
  }
  function hideTip() { if (tipEl) tipEl.className = 'tip'; tipFor = null; }
  document.addEventListener('pointerover', function (ev) {
    if (ev.pointerType !== 'mouse') return;
    var c = ev.target.closest && ev.target.closest('[data-tip]');
    if (c && c !== tipFor) showTip(c); else if (!c && tipFor) hideTip();
  });
  document.addEventListener('click', function (ev) {      // touch screens: tap a day to see it, tap again or elsewhere to close
    var c = ev.target.closest && ev.target.closest('[data-tip]');
    if (c && c !== tipFor) showTip(c); else hideTip();
  });
  window.addEventListener('scroll', hideTip, true);
  window.addEventListener('resize', hideTip);
  // switching into the phone layout (rotation, narrow window) leaves Settings, which phones don't show
  if (PHONE_MQ && PHONE_MQ.addEventListener) PHONE_MQ.addEventListener('change', function () { if (started) render(); });

  /* Sage-style table: per-team header rows, date numbers in every cell, leave days as coloured pills */
  function calTable(rg, people, mini) {
    var today = todayIso(), days = [];
    for (var i = 0; i < rg.days; i++) { var d = new Date(rg.start); d.setDate(d.getDate() + i); var ds = iso(d); days.push({ d: d, s: ds, wk: isWeekend(d.getDay()) && !isWorkday(ds), hol: orgCfg.cal.hols !== false ? holidayName(ds) : '', blk: blackoutOn(ds) }); }
    var first = days[0].s, last = days[days.length - 1].s;
    var leaves = state.leaves.filter(function (l) { return (l.status === 'approved' || l.status === 'pending') && l.from <= last && l.to >= first && (polX(l.type).showCal !== false || seesType(l)); });
    function colCls(x) { return (x.wk ? ' wk' : '') + (x.hol ? ' hol' : '') + (x.blk ? ' blk' : '') + (x.s === today ? ' today' : ''); }
    function dayTips(x) { var a = []; if (x.hol) a.push(holTip(x)); if (x.blk) a.push({ c: '#64748B', t: t('set.blackout') + (x.blk.note ? ' · ' + x.blk.note : ''), s: fmtNum(x.blk.from) + (x.blk.to !== x.blk.from ? ' – ' + fmtNum(x.blk.to) : '') }); return a; }
    var groups = {};
    var byCo = !mini && !curCompany();
    var ord = orgCfg.cal.order || 'team-first', noTeams = ord === 'first' && !mini;
    if (!mini && +orgCfg.cal.longHide > 0) {   // long-term leave: hide people away for longer than the set number of days
      people = people.filter(function (e) { return !state.leaves.some(function (l) { return l.empId === e.id && l.status === 'approved' && l.from <= today && l.to >= today && (parse(l.to) - parse(l.from)) / 864e5 + 1 > +orgCfg.cal.longHide; }); });
    }
    people.forEach(function (e) { var g = noTeams ? (byCo ? companyName(e.companyId) : t('cal.everyone')) : byCo ? companyName(e.companyId) + ' · ' + label(e.dept) : label(e.dept); (groups[g] = groups[g] || []).push(e); });
    // phones (CSS): the name column is hidden; the team label and each person's full name get a row of their own above the days
    var span = days.length + 1;
    var h = '<div class="sc-wrap' + (mini ? ' mini' : '') + '"><table class="sc">';
    Object.keys(groups).sort().forEach(function (dept) {
      if (!mini) h += '<tr class="sc-glabel"><th colspan="' + span + '"><span>' + esc(dept) + '</span></th></tr>';
      h += '<tr class="sc-group"><th class="sc-name">' + (mini ? '' : esc(dept)) + '</th>' + days.map(function (x) { return '<th class="' + colCls(x).trim() + '"' + (x.hol || x.blk ? tipAttr(dayTips(x)) : '') + '>' + fmtDate(x.d, 'wd') + '</th>'; }).join('') + '</tr>';
      var lastName = function (x) { return x.name.split(' ').slice(-1)[0]; };
      groups[dept].sort(function (a, b) { return ord === 'team-last' ? lastName(a).localeCompare(lastName(b)) || a.name.localeCompare(b.name) : a.name.localeCompare(b.name); }).forEach(function (e) {
        var mine = leaves.filter(function (l) { return l.empId === e.id; });
        var bd = e.birthday || '', an = e.startDate ? e.startDate.slice(5) : '', anY = e.startDate ? +e.startDate.slice(0, 4) : 0;
        h += '<tr class="sc-who"><td colspan="' + span + '"><div class="sc-who-in" data-act="profile" data-id="' + e.id + '">' + avatar(e, 'xs') + '<b>' + esc(e.name) + '</b>' + (e.title ? '<span>' + esc(e.title) + '</span>' : '') + '</div></td></tr>';
        h += '<tr class="sc-days"><td class="sc-name">' + personLink(e) + '</td>';
        days.forEach(function (x) {
          var l = mine.filter(function (y) { return y.from <= x.s && y.to >= x.s; })[0];
          var md = x.s.slice(5), cls = colCls(x), tips = [];
          var look = l ? leaveLook(l) : null;
          if (l) tips.push({ c: look.c, t: look.name + (l.status === 'pending' ? ' · ' + t('ls.pending') : ''), s: e.name + ' · ' + numRange(l) + (l.part ? ' · ' + partLong(l) : '') });
          if (x.hol) tips.push(holTip(x));
          if (orgCfg.cal.bdays !== false && bd === md && bdayVisible(e)) { cls += ' bday'; tips.push({ c: '#3DAA5C', t: t('cal.bday'), s: e.name }); }
          else if (orgCfg.cal.anniv !== false && an === md && x.d.getFullYear() > anY) { cls += ' anniv'; tips.push({ c: '#9B4DCA', t: t('cal.anniv') + ' · ' + plural(x.d.getFullYear() - anY, 'dur.y', 'dur.ys'), s: e.name }); }
          var num = String(x.d.getDate()).padStart(2, '0'), tip = tips.length ? tipAttr(tips) : '';
          if (l) {
            var c = look.c, prevIn = l.from < x.s && x.s !== first, nextIn = l.to > x.s && x.s !== last;
            h += '<td class="' + cls.trim() + '"' + tip + '><span class="pill' + (l.status === 'pending' ? ' pending' : '') + (l.part ? ' half' : '') + (prevIn ? ' jl' : '') + (nextIn ? ' jr' : '') + '" style="--c:' + c + ';color:' + textOn(c) + '">' + num + '</span></td>';
          } else {
            h += '<td class="' + cls.trim() + '"' + tip + '><span class="num">' + num + '</span></td>';
          }
        });
        h += '</tr>';
      });
    });
    return h + '</table></div>';
  }

  /* ================= profile ================= */
  function fld(label, inner, sub) { return '<div class="fld"><label>' + label + '</label>' + inner + (sub ? '<div class="fld-sub">' + sub + '</div>' : '') + '</div>'; }
  function opt(v, label, cur) { return '<option value="' + esc(v) + '"' + (String(v) === String(cur == null ? '' : cur) ? ' selected' : '') + '>' + esc(label) + '</option>'; }
  function vProfile() {
    var e = emp(session.profileId), self = e.id === session.userId, mgr = approvesFor(e);
    var capView = hasCap('assets', e.companyId) || hasCap('trainings', e.companyId) || hasCap('personal', e.companyId);
    if (!self && !canManage(e) && !mgr && !capView) return employeeCard(e);
    var tabs = [['employee', 'id'], ['personal', 'user'], ['timeoff', 'clock'], ['emergency', 'phone'], ['assets', 'box'], ['training', 'cap'], ['compensation', 'coins'], ['notes', 'edit'], ['tasks', 'pin'], ['onboarding', 'check'], ['offboarding', 'left'], ['reports', 'chart']].filter(function (x) {
      if (x[0] === 'personal') return canManage(e) || hasCap('personal', e.companyId) || (self && perm('global.personalTab') !== false);
      var rk = { emergency: 'emergency', assets: 'asset', training: 'training', compensation: 'comp', notes: 'note' }[x[0]];
      if (rk) return recRead(e, rk) && (x[0] !== 'emergency' || canManage(e) || perm('global.emergencyTab') !== false);
      if (x[0] === 'reports') return self || canManage(e) || approvesFor(e);
      if (x[0] === 'timeoff') return self || canManage(e) || approvesFor(e) || hasCap('approve', e.companyId);
      if (x[0] === 'tasks') return (modOn('tasks') || canManage(e)) && (self || canAssign(e) || state.tasks.some(function (k) { return k.kind === 'gen' && k.empId === e.id && k.by === session.userId; }));
      if (x[0] === 'onboarding' || x[0] === 'offboarding') { var kd = x[0] === 'onboarding' ? 'on' : 'off'; if (!flowOn(kd, e.companyId)) return false; return canManage(e) || (modOn(x[0]) && state.tasks.some(function (k) { return k.empId === e.id && k.kind === kd; })); }
      return true; });
    if (!tabs.some(function (x) { return x[0] === session.profileTab; })) session.profileTab = 'employee';
    var h = '<div class="prof"><aside class="psub"><div class="psub-h">' + avatar(e, 'sm') + '<b>' + esc(e.name) + '</b></div>';
    h += tabs.map(function (x) { return '<a data-ptab="' + x[0] + '" class="' + (session.profileTab === x[0] ? 'active' : '') + '">' + icon(x[1]) + '<span>' + t(x[0] === 'emergency' ? 'prof.emergencyS' : 'prof.' + x[0]) + '</span>' + (session.profileTab === x[0] ? icon('right') : '') + '</a>'; }).join('');
    h += '</aside><section class="pbody">';
    var canPhoto = canManage(e) || (e.id === session.userId && perm('emp.selfPhoto') !== false);
    h += '<div class="phead"><div class="ph-av"><div class="ph-pic">' + avatar(e, 'xl') +
      (canPhoto ? '<label class="ph-cam" title="' + esc(t(e.photo ? 'ph.change' : 'ph.add')) + '">' + icon('camera') + '<span class="sr">' + t(e.photo ? 'ph.change' : 'ph.add') + '</span><input type="file" id="photo-file" data-id="' + esc(e.id) + '" accept="image/*"></label>' : '') + '</div>' +
      (canPhoto && e.photo ? '<button type="button" class="ph-del" data-act="photo-del" data-id="' + esc(e.id) + '">' + t('ph.remove') + '</button>' : '') + '</div><div class="phead-t"><h1>' + esc(e.name) + '</h1><div class="phead-sub">' + esc(e.title || '') + '</div><div class="phead-tags">' +
      (companyName(e.companyId) ? '<span class="tag">' + icon('building') + esc(companyName(e.companyId)) + '</span>' : '') +
      (e.dept ? '<span class="tag">' + icon('users') + esc(label(e.dept)) + '</span>' : '') +
      '<span class="tag">' + icon('user') + roleText(e) + '</span>' + (e.location ? '<span class="tag">' + esc(label(e.location)) + '</span>' : '') +
      (e.teamLead ? '<span class="tag">' + icon('users') + t('f.teamLead') + '</span>' : '') + (isAway(e.id) ? '<span class="tag away-tag">' + t('co.away') + '</span>' : '') + '</div></div></div>';
    h += session.profileTab === 'personal' ? profPersonal(e) : session.profileTab === 'timeoff' ? profTimeoff(e) : session.profileTab === 'onboarding' ? profTasks(e, 'on') : session.profileTab === 'offboarding' ? profTasks(e, 'off') : session.profileTab === 'reports' ? profReports(e) : session.profileTab === 'tasks' ? profGenTasks(e) :
      { emergency: 'emergency', assets: 'asset', training: 'training', compensation: 'comp', notes: 'note' }[session.profileTab] ? profRecords(e, { emergency: 'emergency', assets: 'asset', training: 'training', compensation: 'comp', notes: 'note' }[session.profileTab]) : profEmployee(e);
    return h + '</section></div>';
  }
  // "HR · Company A, Company B" for HR; the plain role otherwise
  var LEAVE_REASONS = [{ id: 'new_job', g: 'voluntary' }, { id: 'relocation', g: 'voluntary' }, { id: 'retirement', g: 'voluntary' }, { id: 'abandonment', g: 'voluntary' }, { id: 'death', g: 'voluntary' },
    { id: 'misconduct', g: 'involuntary' }, { id: 'absenteeism', g: 'involuntary' }, { id: 'performance', g: 'involuntary' }, { id: 'not_fit', g: 'involuntary' }, { id: 'layoff', g: 'involuntary' }];
  function reasonGroup(id) { var r = reasonList().filter(function (x) { return x.id === id; })[0]; return r ? r.g : ''; }
  function withCur(list, cur) { return cur && list.indexOf(cur) < 0 ? list.concat([cur]) : list; }
  function posDatalist() { return '<datalist id="dl-pos">' + (orgCfg.positions || []).map(function (x) { return '<option value="' + esc(x) + '">'; }).join('') + '</datalist>'; }
  function allTeams() { return Array.from(new Set((orgCfg.teams || []).map(function (x) { return x.name; }).concat(state.employees.map(function (e) { return e.dept; })).filter(Boolean))).sort(); }
  function teamDatalist() { return '<datalist id="dl-teams">' + allTeams().map(function (x) { return '<option value="' + esc(x) + '">'; }).join('') + '</datalist>'; }
  // custom fields (Settings > Employee data > Custom fields) on the employment or personal tab
  function customFieldsHtml(rec, section, can, store) {
    var vals = (store || rec || {}).custom || {}, dis = can ? '' : ' disabled';
    return (orgCfg.customFields || []).filter(function (c) { return c.section === section; }).map(function (c) {
      var v = vals[c.id] == null ? '' : vals[c.id], nm = 'cf_' + c.id, inp;
      if (c.type === 'select') inp = '<select name="' + nm + '"' + dis + '>' + opt('', t('f.select'), v) + (c.options || []).map(function (o) { return opt(o, o, v); }).join('') + '</select>';
      else inp = '<input name="' + nm + '" type="' + (c.type === 'number' ? 'number' : c.type === 'date' ? 'date' : 'text') + '" value="' + esc(v) + '"' + dis + '>';
      return fld(esc(c.name), inp);
    }).join('');
  }
  function readCustom(f, section, prev) {
    var out = Object.assign({}, prev || {});
    (orgCfg.customFields || []).filter(function (c) { return c.section === section; }).forEach(function (c) { var el = f.elements['cf_' + c.id]; if (!el) return; if (el.value === '') delete out[c.id]; else out[c.id] = c.type === 'number' ? +el.value : el.value; });
    return Object.keys(out).length ? out : null;
  }
  function roleText(e) {
    var r = t('role.' + (e.role || 'employee'));
    if (e.role !== 'hr' || !Array.isArray(e.hrOf)) return r;
    var names = e.hrOf.map(companyName).filter(Boolean);
    return names.length ? r + ' · ' + esc(names.join(', ')) : r;
  }
  // role picker (+ HR company checkboxes for admins); HR can hand out only the employee and manager roles
  function roleFields(e) {
    var roles = isAdmin() ? ['employee', 'manager', 'hr', 'admin'] : ['employee', 'manager'], cur = e.role || 'employee';
    var h = fld(t('f.role'), '<select name="role">' + roles.map(function (x) { return opt(x, t('role.' + x), cur); }).join('') + '</select>');
    if (isAdmin()) {
      var list = Array.isArray(e.hrOf) ? e.hrOf : [e.companyId || curCompany() || me().companyId];
      h += '<div class="hrof"' + (cur === 'hr' ? '' : ' hidden') + '>' + fld(t('f.hrOf'), '<div class="cks">' + state.companies.map(function (c) {
        return '<label class="cb"><input type="checkbox" name="hrOf" value="' + esc(c.id) + '"' + (list.indexOf(c.id) >= 0 ? ' checked' : '') + '> ' + esc(c.name) + '</label>';
      }).join('') + '</div>', t('f.hrOfHint')) + '</div>';
    }
    return h;
  }
  // role (+ HR companies) from a submitted form; false when the form is not acceptable
  function readRole(f, d, target) {
    var allowed = isAdmin() ? ['employee', 'manager', 'hr', 'admin'] : ['employee', 'manager'];
    var role = allowed.indexOf(d.role) >= 0 ? d.role : (target.role || 'employee');
    var hrOf = null;
    if (role === 'hr') {
      hrOf = [].map.call(f.querySelectorAll('input[name="hrOf"]:checked'), function (x) { return x.value; });
      if (!hrOf.length) { alert(t('m.hrOfReq')); return false; }
    }
    target.role = role; target.hrOf = hrOf;
    return true;
  }
  // colleagues' work emails: always for admins, HR, managers/approvers and oneself; for everyone else only when allowed
  function seesEmailOf(e) { return perm('emp.seeEmails') !== false || e.id === session.userId || canManage(e) || approvesFor(e); }
  function employeeCard(e) {
    var m = e.managerId ? emp(e.managerId) : null;
    var h = '<div class="ecard"><div class="ecard-h">' + avatar(e) + '<div><b>' + esc(e.name) + '</b><div class="pmeta">' + esc(e.title) + '</div></div></div><table class="kv">';
    var rows = [[t('f.team'), esc(label(e.dept))]];
    if (perm('emp.cardManager') !== false) rows.push([t('f.reportsTo'), m ? esc(m.name) : '—']);
    if (perm('emp.showTeamLeads') !== false) { var tls = teamLeadsOf(e); if (tls.length) rows.push([t('f.teamLead'), tls.map(function (x) { return esc(x.name); }).join(', ')]); }
    if (perm('emp.cardStart')) rows.push([t('f.start'), fmtNum(e.startDate)]);
    rows.push([t('f.location'), esc(label(e.location))]);
    if (seesEmailOf(e)) rows.push([t('f.workEmail'), esc(e.email)]);
    rows.push([t('f.workPhone'), esc(e.workPhone || '—')]);
    rows.forEach(function (r) { h += '<tr><th>' + r[0] + '</th><td>' + r[1] + '</td></tr>'; });
    return h + '</table><a class="ecard-close" data-go="company">' + t('b.close') + '</a></div>';
  }
  function profEmployee(e) {
    var admin = canManage(e), self = e.id === session.userId, dis = admin ? '' : ' disabled', selfDis = admin || self ? '' : ' disabled';
    var m = e.managerId ? emp(e.managerId) : null;
    var h = '<form class="pform" id="f-emp" data-id="' + e.id + '">';
    h += fld(t('f.positions'), '<div class="pos-box"><div class="pos"><span class="pos-dot"></span><div><b>' + esc(e.title) + '</b> <span class="mr">' + t('f.mostRecent') + '</span><div>' + t('f.since', { date: fmtNum(e.startDate) }) + '</div><div class="muted">' + dur(e.startDate) + '</div></div></div></div>');
    h += fld(t('f.workEmail'), '<div class="ro">' + esc(e.email) + '</div>');
    h += fld(t('f.workPhone'), '<input name="workPhone" value="' + esc(e.workPhone) + '"' + selfDis + '>');
    h += fld(t('f.start'), '<div class="inline"><input type="date" name="startDate" class="w-date" value="' + esc(e.startDate) + '"' + dis + '><span class="muted">' + dur(e.startDate) + '</span>' + (admin ? '' : '<span class="lock">' + icon('lock') + '</span>') + '</div>');
    h += fld(t('f.empStatus'), '<select name="empType"' + (admin || (self && perm('emp.selfStatus')) ? '' : ' disabled') + '>' + statusList().map(function (x) { return opt(x.id, statusName(x.id), e.empType); }).join('') + '</select>');
    h += fld(t('f.manager'), admin ? '<select name="managerId">' + opt('', t('f.none'), e.managerId || '') + activeEmps().filter(function (x) { return x.id !== e.id; }).map(function (x) { return opt(x.id, x.name, e.managerId); }).join('') + '</select>' : '<div class="ro person-ro">' + (m ? avatar(m, 'xs') + esc(m.name) : '—') + '</div>');
    h += fld(t('f.team'), '<input name="dept" list="dl-teams" value="' + esc(e.dept) + '"' + dis + '>' + teamDatalist(), fmtNum(e.startDate) + ' - ' + t('f.current') + '<br>' + dur(e.startDate));
    h += fld(t('cos.company'), admin ? '<select name="companyId">' + state.companies.filter(function (c) { return managesCo(c.id); }).map(function (c) { return opt(c.id, c.name, e.companyId); }).join('') + '</select>' : '<div class="ro">' + esc(companyName(e.companyId)) + '</div>');
    h += fld(t('f.location'), '<select name="location"' + selfDis + '>' + withCur(locList(), e.location).map(function (x) { return opt(x, label(x), e.location); }).join('') + '</select>');
    h += customFieldsHtml(e, 'employment', admin);
    if (admin) {
      h += '<div class="admin-box"><h3>' + t('f.admin') + '</h3>';
      h += fld(t('f.name'), '<input name="name" value="' + esc(e.name) + '" required>');
      h += fld(t('f.title'), '<input name="title" list="dl-pos" value="' + esc(e.title) + '">' + posDatalist());
      if ((orgCfg.jobCats || []).length) h += fld(t('f.jobCat'), '<select name="jobCat">' + opt('', t('f.none'), e.jobCat || '') + orgCfg.jobCats.map(function (x) { return opt(x, x, e.jobCat || ''); }).join('') + '</select>');
      if ((orgCfg.patterns || []).length) h += fld(t('f.pattern'), '<select name="pattern">' + opt('', t('sx.pat.std'), e.pattern || '') + orgCfg.patterns.map(function (x) { return opt(x.id, x.name, e.pattern || ''); }).join('') + '</select>');
      h += fld(t('f.empNo'), '<input name="empNo" value="' + esc(e.empNo || '') + '" maxlength="20">');
      h += roleFields(e);
      h += '<label class="cb"><input type="checkbox" name="teamLead"' + (e.teamLead ? ' checked' : '') + '> ' + t('f.teamLead') + '</label><div class="fld-sub cb-sub">' + t('f.teamLeadHint', { team: esc(label(e.dept) || '—') }) + '</div>';
      var cand = allActive().filter(function (x) { return x.id !== e.id && x.companyId === e.companyId; }).sort(function (a, b) { return a.name.localeCompare(b.name); });
      h += fld(t('f.approvers'), '<div class="ap-multi">' + [0, 1, 2].map(function (k) { var cur = (e.approvers || [])[k] || ''; return '<select name="approver' + k + '">' + opt('', t('f.none'), cur) + cand.map(function (x) { return opt(x.id, x.name, cur); }).join('') + '</select>'; }).join('') + '</div>', t('f.approverHint'));
      var fl = e.apprFlags || {};
      h += fld(t('f.apprFlags'), '<div class="cks">' + ['admins', 'manager', 'team'].map(function (k) { return '<label class="cb"><input type="checkbox" name="af_' + k + '"' + (fl[k] !== false ? ' checked' : '') + '> ' + t('af.' + k) + '</label>'; }).join('') + '</div>');
      var lim = activeLT().filter(function (p) { return p.allow != null; });
      h += '<details class="ind-allow"' + (e.allow && Object.keys(e.allow).length ? ' open' : '') + '><summary>' + t('f.allowances') + '</summary><div class="fld-sub">' + t('f.allowancesHint') + '</div><div class="ind-grid">' + lim.map(function (p) {
        var v = e.allow && e.allow[p.id] != null ? e.allow[p.id] : '';
        return '<label class="ind-row"><span class="pol"><i style="background:' + p.c + '"></i>' + esc(ltName(p.id)) + '</span><input type="number" name="allow_' + esc(p.id) + '" min="0" max="366" step="0.5" value="' + esc(v) + '" placeholder="' + p.allow + '"></label>';
      }).join('') + '</div></details>';
      var shp = activeLT().filter(function (z) { return (z.x || {}).shared; });
      if (shp.length) h += shp.map(function (z) { var cur = (e.share || {})[z.id] || ''; return fld(t('f.sharePartner', { name: esc(ltName(z.id)) }), '<select name="share_' + esc(z.id) + '">' + opt('', t('f.none'), cur) + allActive().filter(function (c) { return c.id !== e.id; }).map(function (c) { return opt(c.id, c.name, cur); }).join('') + '</select>'); }).join('');
      h += fld(t('f.status'), '<select name="status">' + ['active', 'left'].map(function (x) { return opt(x, t('st.' + x), e.status); }).join('') + '</select>');
      h += '<div class="left-box"' + (e.status === 'left' ? '' : ' hidden') + '><div class="two">' + fld(t('f.leftDate'), '<input type="date" name="leftDate" class="w-date" value="' + esc(e.leftDate || '') + '">') +
        fld(t('f.leftReason'), '<select name="leftReason">' + opt('', t('f.leftReasonSel'), e.leftReason || '') + ['voluntary', 'involuntary'].map(function (g) {
          return '<optgroup label="' + esc(t('lr.' + g)) + '">' + reasonList().filter(function (r) { return r.g === g; }).map(function (r) { return opt(r.id, reasonName(r.id), e.leftReason || ''); }).join('') + '</optgroup>';
        }).join('') + '</select>') + '</div></div>';
      if (e.id !== session.userId) h += '<button type="button" class="btn outline danger" data-act="del-emp" data-id="' + e.id + '">' + icon('trash') + t('b.delete') + '</button>';
      h += '</div>';
    }
    if (admin || self) h += '<div class="psave"><button class="btn" type="submit">' + t('f.save') + '</button></div>';
    return h + '</form>';
  }
  function profPersonal(e) {
    var can = canManage(e) || e.id === session.userId, dis = can ? '' : ' disabled';
    if (!personalLoaded(e.id)) return '<div class="wcard"><div class="empty"><span class="spin"></span> ' + t('login.loading') + '</div></div>';
    var pe = state.personal[e.id] || {};
    function inp(n, label, type) { if (perm('global.fields.' + n) === false) return ''; return fld(t(label), '<input name="' + n + '" type="' + (type || 'text') + '" value="' + esc(pe[n]) + '"' + dis + '>'); }
    function sel(n, label, vals, lab) { if (perm('global.fields.' + n) === false) return ''; return fld(t(label), '<select name="' + n + '"' + dis + '>' + opt('', t('f.select'), pe[n] || '') + vals.map(function (v) { return opt(v, lab(v), pe[n] || ''); }).join('') + '</select>'); }
    var h = '<form class="pform" id="f-personal" data-id="' + e.id + '">';
    h += sel('salutation', 'f.salutation', ['mr', 'mrs', 'ms', 'mx', 'dr'], function (v) { return t('sal.' + v); });
    h += fld(t('f.dob'), '<div class="inline"><input type="date" name="birthDate" class="w-date" value="' + esc(pe.birthDate) + '"' + (canManage(e) || (e.id === session.userId && perm('emp.selfDob')) ? '' : ' disabled') + '>' + (canManage(e) || (e.id === session.userId && perm('emp.selfDob')) ? '' : '<span class="lock">' + icon('lock') + '</span>') + '</div>', pe.birthDate ? t('f.age', { n: age(pe.birthDate) }) : '');
    if (e.id === session.userId && perm('emp.selfBdayHide')) h += '<label class="cb"><input type="checkbox" name="hideBday"' + (e.hideBday ? ' checked' : '') + '> ' + t('f.hideBday') + '</label>';
    h += sel('gender', 'f.gender', ['male', 'female', 'other', 'na'], function (v) { return t('gen.' + v); }) + sel('marital', 'f.marital', ['single', 'married', 'partner', 'divorced', 'widowed'], function (v) { return t('mar.' + v); });
    if (perm('global.fields.nationality') !== false) h += fld(t('f.nationality'), '<select name="nationality"' + (can && (canManage(e) || perm('emp.selfNationality') !== false) ? '' : ' disabled') + '>' + opt('', t('f.select'), pe.nationality || '') + COUNTRIES.map(function (c) { return opt(c, t('c.' + c), pe.nationality || ''); }).join('') + '</select>');
    h += inp('street', 'f.street') + inp('street2', 'f.street2') + inp('city', 'f.city') + inp('region', 'f.region') + inp('postcode', 'f.postcode');
    h += fld(t('f.country'), '<select name="country"' + dis + '>' + opt('', t('f.select'), pe.country) + COUNTRIES.map(function (c) { return opt(c, t('c.' + c), pe.country); }).join('') + '</select>');
    h += inp('homePhone', 'f.homePhone', 'tel') + inp('mobile', 'f.mobile', 'tel') + inp('personalEmail', 'f.personalEmail', 'email') + inp('pid', 'f.pid') + inp('tax', 'f.tax') + inp('children', 'f.children', 'number');
    h += inp('driving', 'f.driving') + inp('linkedin', 'f.linkedin', 'url');
    if (orgCfg.rtw) h += '<div class="two">' + fld(t('f.rtwStatus'), '<select name="rtwStatus"' + dis + '>' + opt('', t('f.select'), pe.rtwStatus || '') + ['citizen', 'permit', 'visa', 'none'].map(function (v) { return opt(v, t('rtw.' + v), pe.rtwStatus || ''); }).join('') + '</select>') + fld(t('f.rtwExpiry'), '<input type="date" name="rtwExpiry" value="' + esc(pe.rtwExpiry || '') + '"' + dis + '>') + '</div>';
    var kids = Array.isArray(pe.kids) ? pe.kids : [], ccf = (orgCfg.customFields || []).filter(function (c) { return c.section === 'child'; });
    h += '<div class="kids"><h3>' + t('f.kids') + '</h3>' + kids.map(function (k, i) {
      return '<div class="kid-row"><input name="kname_' + i + '" placeholder="' + esc(t('f.name')) + '" value="' + esc(k.name || '') + '"' + dis + '><input type="date" name="kdob_' + i + '" value="' + esc(k.dob || '') + '"' + dis + '>' +
        ccf.map(function (c) { var v = (k.custom || {})[c.id] || ''; return c.type === 'select' ? '<select name="kc_' + i + '_' + c.id + '"' + dis + '>' + opt('', esc(c.name), v) + (c.options || []).map(function (o) { return opt(o, o, v); }).join('') + '</select>' : '<input name="kc_' + i + '_' + c.id + '" type="' + (c.type === 'number' ? 'number' : c.type === 'date' ? 'date' : 'text') + '" placeholder="' + esc(c.name) + '" value="' + esc(v) + '"' + dis + '>'; }).join('') +
        (can ? '<button type="button" class="btn sm outline danger icon" data-act="kid-del" data-i="' + i + '" title="' + esc(t('b.delete')) + '">' + icon('trash') + '</button>' : '') + '</div>'; }).join('') +
      (can ? '<button type="button" class="btn sm outline" data-act="kid-add">' + icon('plus') + t('f.addKid') + '</button>' : '') + '<input type="hidden" name="kidsN" value="' + kids.length + '"></div>';
    if ((orgCfg.diversity || []).length) h += fld(t('f.ethnicity'), '<select name="ethnicity"' + dis + '>' + opt('', t('f.select'), pe.ethnicity || '') + orgCfg.diversity.map(function (x) { return opt(x, x, pe.ethnicity || ''); }).join('') + '</select>');
    h += customFieldsHtml(null, 'personal', can, pe);
    if (can) h += '<div class="psave"><button class="btn" type="submit">' + t('f.save') + '</button></div>';
    return h + '</form>';
  }
  function profTimeoff(e) {
    var self = e.id === session.userId, y = session.balY === curYear() + 1 ? session.balY : curYear();
    var h = '<div class="to-head"><h1>' + t('to.summary') + '</h1>' + (self ? '<button class="btn" data-act="new-leave">' + icon('plus') + t('b.request') + '</button>' : '') + '</div>';
    h += '<div class="bal-head"><div><h2 class="h2">' + t('to.balances') + '</h2><div class="muted sub">' + t('to.balancesSub') + '</div></div><div class="seg bal-y">' +
      [curYear(), curYear() + 1].map(function (x) { return '<button type="button" data-act="bal-year" data-y="' + x + '" class="' + (x === y ? 'on' : '') + '">' + x + '</button>'; }).join('') + '</div></div>';
    h += '<div class="uline-search" style="max-width:280px;margin:18px 0">' + icon('search') + '<input type="search" id="bal-q" placeholder="' + esc(t('to.searchPolicy')) + '" value="' + esc(session.balQ) + '"></div>';
    var list = activeLT().filter(function (x) { return !session.balQ || ltName(x.id).toLowerCase().indexOf(session.balQ.toLowerCase()) >= 0; });
    var shown = session.balAll || session.balQ ? list : list.slice(0, 4);
    h += '<div class="bcards">' + shown.map(function (tp) {
      var b = balance(e.id, tp.id, y), body;
      if (b.allow != null) body = '<div class="bc-l">' + t('to.available') + '</div><div class="bc-v">' + t('to.of', { n: b.left, m: b.allow }) + '</div><div class="pbar"><i style="width:' + (b.allow ? Math.max(0, Math.min(100, b.left / b.allow * 100)) : 0) + '%"></i></div>' +
        (b.prorated ? '<div class="bc-pro">' + t('to.prorated', { date: fmtNum(e.startDate), n: b.base }) + '</div>' : '');
      else body = '<div class="bc-l">' + t('to.usedL') + '</div><div class="bc-v">' + t('to.days', { n: b.used }) + '</div>';
      return '<div class="bc"><div class="bc-h"><i style="background:' + tp.c + '"></i><b>' + ltName(tp.id) + '</b></div><div class="bc-p">' + fmtNum(b.period.a) + ' - ' + fmtNum(b.period.z) + (b.carry ? ' · ' + t('bal.carry', { n: b.carry }) : '') + '</div><div class="bc-b">' + body + '</div><a class="bc-d" data-act="pol-details" data-id="' + tp.id + '">' + icon('eye') + t('to.viewDetails') + '</a></div>';
    }).join('') + '</div>';
    if (!session.balQ && list.length > 4) h += '<div class="center"><button class="btn outline pill" data-act="bal-more">' + (session.balAll ? t('to.showLess') : t('to.showMore')) + '</button></div>';
    var years = Array.from(new Set(state.leaves.filter(function (l) { return l.empId === e.id; }).map(function (l) { return l.from.slice(0, 4); }))).sort().reverse();
    h += '<div class="to-head" id="to-requests" style="margin-top:36px"><h1 class="h1s">' + t('to.requests') + '</h1></div>';
    h += '<div class="to-filters"><select id="to-policy" class="bare">' + opt('', t('to.allPolicies'), session.to.policy) + LT.map(function (x) { return opt(x.id, ltName(x.id), session.to.policy); }).join('') + '</select>';
    h += '<select id="to-year" class="bare">' + opt('', t('to.allYears'), session.to.year) + years.map(function (x) { return opt(x, x, session.to.year); }).join('') + '</select>';
    h += '<select id="to-status" class="bare">' + opt('', t('to.allStatuses'), session.to.status) + ['pending', 'approved', 'rejected', 'cancelled'].map(function (x) { return opt(x, t('ls.' + x), session.to.status); }).join('') + '</select></div>';
    var mine = state.leaves.filter(function (l) { return l.empId === e.id && (!session.to.policy || l.type === session.to.policy) && (!session.to.year || l.from.slice(0, 4) === session.to.year) && (!session.to.status || l.status === session.to.status); });
    var today = todayIso();
    var upc = mine.filter(function (l) { return l.to >= today; }).sort(function (a, b) { return a.from < b.from ? -1 : 1; });
    var past = mine.filter(function (l) { return l.to < today; }).sort(function (a, b) { return a.from < b.from ? 1 : -1; });
    if (!mine.length) return h + '<div class="wcard"><div class="empty">' + t('to.none') + '</div></div>';
    if (upc.length) h += '<h3 class="h3">' + t('to.upcoming') + '</h3>' + upc.map(reqRow).join('');
    if (past.length) h += '<h3 class="h3">' + t('to.past') + '</h3>' + past.map(reqRow).join('');
    return h;
  }
  function reqRow(l) {
    function col(label, v, cls) { return '<div class="rq-c ' + (cls || '') + '"><div class="rq-l">' + label + '</div>' + v + '</div>'; }
    return '<div class="rq">' + col(t('to.dates'), '<b>' + numRange(l) + '</b><div>' + partLong(l) + '</div>') + col(t('to.policy'), pol(l.type)) + col(t('to.status'), chip(l.status)) +
      col(t('to.requestDate'), '<b>' + fmtNum(l.created || l.from) + '</b><div>' + ago(l.created || l.from) + '</div>') + col(t('to.details'), esc(l.note || ''), 'grow') + '<div class="rq-a">' + leaveActions(l) + '</div></div>';
  }

  /* ================= company ================= */
  function vCompany() {
    var h = '<div class="tabs"><a data-cotab="directory" class="' + (session.companyTab === 'directory' ? 'on' : '') + '">' + t('co.directory') + '</a><a data-cotab="org" class="' + (session.companyTab === 'org' ? 'on' : '') + '">' + t('co.org') + '</a></div>';
    return h + (session.companyTab === 'org' ? orgChart() : directory());
  }
  function directory() {
    var all = activeEmps(), teams = Array.from(new Set(all.map(function (e) { return e.dept; }))).sort(), locs = Array.from(new Set(all.map(function (e) { return e.location; }))).sort();
    var f = session.co;
    var list = all.filter(function (e) { return (!f.team || e.dept === f.team) && (!f.loc || e.location === f.loc) && (!f.status || (f.status === 'away') === isAway(e.id)); });
    var key = session.coSort;
    list.sort(function (a, b) {
      if (key === 'lastAZ') { var la = a.name.split(' ').slice(-1)[0], lb = b.name.split(' ').slice(-1)[0]; return la.localeCompare(lb); }
      return key === 'firstZA' ? b.name.localeCompare(a.name) : a.name.localeCompare(b.name);
    });
    var h = '<div class="co-head"><h1>' + t('co.title') + '</h1>' + (hasHrTools() ? '<button class="btn" data-act="add-emp">' + icon('plus') + t('co.add') + '</button>' : '') + '</div>';
    h += '<a class="filters-tg" data-act="toggle-filters">' + icon(session.filtersOpen ? 'up' : 'down') + t('co.filters') + '</a>';
    if (session.filtersOpen) {
      h += '<div class="filters">' + fld(t('co.teams'), '<select id="co-team">' + opt('', t('co.allTeams'), f.team) + teams.map(function (x) { return opt(x, label(x), f.team); }).join('') + '</select>');
      h += fld(t('co.locations'), '<select id="co-loc">' + opt('', t('co.allLocations'), f.loc) + locs.map(function (x) { return opt(x, label(x), f.loc); }).join('') + '</select>');
      h += fld(t('co.working'), '<select id="co-status">' + opt('', t('co.everyone'), f.status) + opt('working', t('co.workingNow'), f.status) + opt('away', t('co.away'), f.status) + '</select>') + '</div>';
    }
    h += '<div class="co-bar"><span>' + t('co.count', { n: list.length }) + '</span><div class="sp"></div>';
    h += '<select id="co-sort" class="sel pillsel">' + ['firstAZ', 'firstZA', 'lastAZ'].map(function (x) { return opt(x, t('co.sortBy', { x: t('co.' + x) }), key); }).join('') + '</select>';
    h += '<select id="co-view" class="sel pillsel">' + opt('grid', t('co.grid'), session.coView) + opt('list', t('co.list'), session.coView) + '</select></div>';
    if (!list.length) return h + '<div class="wcard"><div class="empty">' + t('co.none') + '</div></div>';
    if (session.coView === 'grid') {
      h += '<div class="dir-grid">' + list.map(function (e) { return '<div class="dcard" data-act="profile" data-id="' + e.id + '">' + (isAway(e.id) ? '<span class="away">' + t('co.away') + '</span>' : '') + avatar(e, 'lg') + '<b>' + esc(e.name) + '</b><div class="pmeta">' + esc(e.title) + '</div>' + (curCompany() ? '' : '<div class="co-tag">' + esc(companyName(e.companyId)) + '</div>') + '</div>'; }).join('') + '</div>';
    } else {
      h += '<div class="wcard flush"><table class="list"><thead><tr><th>' + t('f.name') + '</th><th>' + t('f.team') + '</th><th>' + t('f.location') + '</th><th>' + t('f.workEmail') + '</th><th>' + t('f.workPhone') + '</th></tr></thead><tbody>';
      h += list.map(function (e) { return '<tr><td>' + personLink(e) + (isAway(e.id) ? ' <span class="away away-in">' + t('co.away') + '</span>' : '') + '</td><td>' + esc(label(e.dept)) + '</td><td>' + esc(label(e.location)) + '</td><td>' + (seesEmailOf(e) ? esc(e.email) : '—') + '</td><td>' + esc(e.workPhone || '') + '</td></tr>'; }).join('') + '</tbody></table></div>';
    }
    return h;
  }
  function orgChart() {
    var all = activeEmps();
    function node(e) { var n = kidsOf(e.id).length; return '<div class="onode" data-act="profile" data-id="' + e.id + '">' + avatar(e) + '<div class="on-n">' + esc(e.name) + '</div><div class="on-t">' + esc(e.title) + '</div>' + (n ? '<span class="on-c">' + n + '</span>' : '') + '</div>'; }
    function kidsOf(id) { return reports(id).filter(inScope); }
    function desc(e) { var out = []; kidsOf(e.id).sort(function (a, b) { return a.name.localeCompare(b.name); }).forEach(function (r) { out.push(r); out = out.concat(desc(r)); }); return out; }
    var roots = all.filter(function (e) { var m = e.managerId ? emp(e.managerId) : null; return !m || m.status === 'left' || !inScope(m); });
    var h = '<div class="org-wrap">';
    roots.forEach(function (r) {
      var kids = kidsOf(r.id).sort(function (a, b) { return a.name.localeCompare(b.name); });
      h += '<div class="org"><div class="org-root">' + node(r) + '</div>';
      if (kids.length) {
        h += '<div class="org-l1' + (kids.length === 1 ? ' single' : '') + '">' + kids.map(function (k) {
          var d = desc(k);
          return '<div class="org-col">' + node(k) + (d.length ? '<div class="org-desc">' + d.map(function (x) { return '<div class="org-d">' + node(x) + '</div>'; }).join('') + '</div>' : '') + '</div>';
        }).join('') + '</div>';
      }
      h += '</div>';
    });
    return h + '</div>';
  }
  function addEmpForm() {
    var h = '<div class="m-head"><h2>' + t('co.add') + '</h2><button class="m-x" data-act="close">' + icon('x') + '</button></div><form id="f-add" class="mform">';
    h += fld(t('f.name') + ' *', '<input name="name" required>') + fld(t('f.workEmail') + ' *', '<input name="email" type="email" required>');
    var cos = state.companies.filter(function (c) { return managesCo(c.id); }), def = managesCo(curCompany()) ? curCompany() : managesCo(me().companyId) ? me().companyId : (cos[0] || {}).id;
    h += fld(t('cos.company'), '<select name="companyId">' + cos.map(function (c) { return opt(c.id, c.name, def); }).join('') + '</select>');
    h += '<div class="two">' + fld(t('f.title'), '<input name="title" list="dl-pos">' + posDatalist()) + fld(t('f.team'), '<input name="dept" list="dl-teams">' + teamDatalist()) + '</div>';
    h += '<div class="two">' + fld(t('f.start'), '<input type="date" name="startDate" value="' + todayIso() + '">') + fld(t('f.dob'), '<input type="date" name="birthDate">') + '</div>';
    h += '<div class="two">' + fld(t('f.manager'), '<select name="managerId">' + opt('', t('f.none'), '') + activeEmps().map(function (x) { return opt(x.id, x.name, ''); }).join('') + '</select>') + fld(t('f.location'), '<select name="location">' + locList().map(function (x) { return opt(x, label(x), locList()[0]); }).join('') + '</select>') + '</div>';
    h += roleFields({ role: 'employee', companyId: def });
    return h + '<div class="m-foot"><button type="button" class="btn link" data-act="close">' + t('req.cancel') + '</button><button class="btn" type="submit">' + t('f.save') + '</button></div></form>';
  }

  /* ================= shift scheduling ================= */
  function hm(v) { if (!v) return 0; var q = String(v).split(':'); return (+q[0] || 0) * 60 + (+q[1] || 0); }
  function minsToH(m) { return Math.round(m / 6) / 10; }
  function hhmm(m) { m = Math.round(m); var neg = m < 0; m = Math.abs(m); return (neg ? '-' : '') + Math.floor(m / 60) + ':' + ('0' + (m % 60)).slice(-2); }
  function spanMins(start, end) { var d = hm(end) - hm(start); return d <= 0 ? d + 1440 : d; }
  function shiftMins(sh) { return Math.max(0, spanMins(sh.start, sh.end) - (+sh.brk || 0)); }
  function mySchedGroups() {   // groups I can manage
    var u = me(); if (!u) return [];
    return (orgCfg.sched.groups || []).filter(function (g) { return subOn('shifts', g.companyId) && (isAdmin() || managesCo(g.companyId) || hasCap('scheduling', g.companyId) || (u.sgManage || []).indexOf(g.id) >= 0); });
  }
  function schedMan(gid) { return mySchedGroups().some(function (g) { return g.id === gid; }); }
  function visibleGroups() {
    var u = me(), vis = orgCfg.sched.vis || 'own'; if (!u) return [];
    return (orgCfg.sched.groups || []).filter(function (g) {
      if (!subOn('shifts', g.companyId) || (curCompany() && g.companyId !== curCompany())) return false;
      if (schedMan(g.id) || (u.sgroups || []).indexOf(g.id) >= 0) return true;
      if (vis === 'everyone') return g.companyId === u.companyId;
      if (vis === 'all') return g.companyId === u.companyId && (u.sgroups || []).length > 0;
      return false;
    });
  }
  // is the module on for the company being viewed (or, in the "all companies" view, for any of mine)?
  function modHere(mod) { var c = curCompany(); return c ? subOn(mod, c) : myCompanies().some(function (id) { return subOn(mod, id); }); }
  function canSeeSchedule() { return modHere('shifts') && (isAdmin() || visibleGroups().length > 0); }
  function groupMembers(gid) { return allActive().filter(function (e) { return (e.sgroups || []).indexOf(gid) >= 0; }).sort(function (a, b) { return a.name.localeCompare(b.name); }); }
  function schPeriod() {
    var sc = session.sch = session.sch || {}, per = sc.period || 'week';
    if (!sc.start) sc.start = iso(weekStart(new Date()));
    if (per === 'month') { var m = sc.start.slice(0, 7) + '-01'; return { per: per, from: m, to: iso(new Date(+m.slice(0, 4), +m.slice(5, 7), 0)) }; }
    var from = iso(weekStart(parse(sc.start))); return { per: per, from: from, to: addDays(from, per === '2w' ? 13 : 6) };
  }
  function datesIn(from, to) { var out = [], d = from; while (d <= to) { out.push(d); d = addDays(d, 1); } return out; }
  function shiftsOf(empId, day, gid) {
    var own = state.shifts.filter(function (sh) { return sh.empId === empId && sh.date === day && (!gid || sh.groupId === gid); });
    var picked = state.shifts.filter(function (sh) { return !sh.empId && sh.date === day && (sh.takers || []).indexOf(empId) >= 0 && (!gid || sh.groupId === gid); }).map(function (sh) { return Object.assign({}, sh, { empId: empId, openOf: sh.id }); });
    return own.concat(picked).sort(function (a, b) { return hm(a.start) - hm(b.start); });
  }
  function openShiftsOn(gid, day) { return state.shifts.filter(function (sh) { return !sh.empId && sh.groupId === gid && sh.date === day; }); }
  function slotsLeft(sh) { return Math.max(0, (+sh.slots || 1) - (sh.takers || []).length); }
  function leaveOn(empId, day) { return state.leaves.filter(function (l) { return l.empId === empId && (l.status === 'approved' || l.status === 'pending') && l.from <= day && l.to >= day; })[0]; }
  // checks a shift for one person against overlaps, the group's limits and time-off rules; returns a message or ''
  function shiftProblem(sh, ignoreId) {
    if (!sh.empId) return '';
    var g = schGroup(sh.groupId) || {}, L = g.limits || {}, mins = shiftMins(sh), s0 = hm(sh.start), e0 = s0 + spanMins(sh.start, sh.end);
    var mine = state.shifts.filter(function (x) { return x.empId === sh.empId && x.id !== ignoreId && x.id !== sh.id; });
    var abs = function (x) { var b = parse(x.date).getTime() / 6e4 + hm(x.start); return [b, b + spanMins(x.start, x.end)]; }, me0 = abs(sh);
    if (mine.some(function (x) { var a = abs(x); return a[0] < me0[1] && me0[0] < a[1]; })) return t('sch.e.overlap');
    if (L.maxShift && mins / 60 > L.maxShift) return t('sch.e.maxShift', { n: L.maxShift });
    if (L.breakAfter && mins / 60 > L.breakAfter && (+sh.brk || 0) < (+L.breakMin || 1)) return t('sch.e.break', { h: L.breakAfter, m: L.breakMin || 1 });
    if (L.minRest && mine.some(function (x) { var a = abs(x), gap = a[0] >= me0[1] ? a[0] - me0[1] : me0[0] >= a[1] ? me0[0] - a[1] : 0; return gap > 0 && gap < L.minRest * 60; })) return t('sch.e.rest', { n: L.minRest });
    var ws = iso(weekStart(parse(sh.date))), we = addDays(ws, 6), mo = sh.date.slice(0, 7);
    var wk = mine.filter(function (x) { return x.date >= ws && x.date <= we; }).reduce(function (q, x) { return q + shiftMins(x); }, 0) + mins;
    if (L.maxWeek && wk / 60 > L.maxWeek) return t('sch.e.maxWeek', { n: L.maxWeek });
    var mt = mine.filter(function (x) { return x.date.slice(0, 7) === mo; }).reduce(function (q, x) { return q + shiftMins(x); }, 0) + mins;
    if (L.maxMonth && mt / 60 > L.maxMonth) return t('sch.e.maxMonth', { n: L.maxMonth });
    if (L.maxDays) { var run = 1, d = addDays(sh.date, -1); while (mine.some(function (x) { return x.date === d; })) { run++; d = addDays(d, -1); } d = addDays(sh.date, 1); while (mine.some(function (x) { return x.date === d; })) { run++; d = addDays(d, 1); } if (run > L.maxDays) return t('sch.e.maxDays', { n: L.maxDays }); }
    var lv = leaveOn(sh.empId, sh.date); if (lv && (orgCfg.sched.ruleAdd || {})[lv.type] === 'deny') return t('sch.e.leave', { name: ltName(lv.type) });
    return '';
  }
  function shiftChip(sh, man) {
    var a = sh.area ? areaName(sh.area) : '', c = sh.color || ((orgCfg.sched.areas || []).filter(function (x) { return x.id === sh.area; })[0] || {}).color || '#3B82F6';
    return '<button type="button" class="shf' + (sh.published ? '' : ' draft') + '" data-act="shift-open" data-id="' + esc(sh.id) + '" style="--c:' + esc(c) + '"><b>' + esc(sh.start) + '–' + esc(sh.end) + '</b><span>' + esc(sh.name || '') + (a ? ' · ' + esc(a) : '') + '</span></button>';
  }
  function vSchedule() {
    var gs = visibleGroups(), sc = session.sch = session.sch || {};
    if (!gs.length) return '<div class="co-head"><h1>' + t('nav.schedule') + '</h1></div><div class="wcard"><div class="empty">' + t(isAdmin() ? 'sch.noGroupsAdmin' : 'sch.noGroups') + (showSettings() && isAdmin() ? '<br><br><button type="button" class="btn" data-act="open-set" data-page="subscription">' + t('su.open') + '</button>' : '') + '</div></div>';
    if (!sc.group || !gs.some(function (g) { return g.id === sc.group; })) sc.group = gs[0].id;
    var g = schGroup(sc.group), man = schedMan(g.id), u = me(), P = schPeriod(), days = datesIn(P.from, P.to), today = todayIso();
    var drafts = state.shifts.filter(function (sh) { return !sh.published && mySchedGroups().some(function (x) { return x.id === sh.groupId; }); }).length;
    var h = '<div class="co-head"><h1>' + t('nav.schedule') + '</h1><div class="sch-acts">' + (man ? '<button class="btn" data-act="sch-publish">' + icon('check') + t('sch.publish', { n: drafts }) + '</button>' : '') +
      '<div class="dd' + (session.dd === 'schmore' ? ' open' : '') + '"><button class="btn outline" data-dd="schmore">' + t('sch.more') + icon('down') + '</button><div class="dd-menu right">' +
      (man ? '<a data-act="sch-copy">' + icon('plus') + t('sch.copy') + '</a><a data-act="sch-clear">' + icon('trash') + t('sch.clear') + '</a>' : '') + '<a data-act="sch-download">' + icon('download') + t('sch.download') + '</a><a data-act="sch-workload">' + icon('chart') + t('sch.workload') + '</a><a data-act="sch-ics">' + icon('calendar') + t('sch.ics') + '</a></div></div></div></div>';
    h += '<div class="sc-bar sch-bar"><select id="sch-group" class="sel">' + gs.map(function (x) { return opt(x.id, x.name + (curCompany() ? '' : ' · ' + companyName(x.companyId)), g.id); }).join('') + '</select>' +
      '<select id="sch-period" class="sel">' + [['week', 'sch.week'], ['2w', 'sch.2w'], ['month', 'sch.month']].map(function (x) { return opt(x[0], t(x[1]), P.per); }).join('') + '</select>' +
      '<select id="sch-area" class="sel">' + opt('', t('sch.allAreas'), sc.area || '') + (orgCfg.sched.areas || []).map(function (a) { return opt(a.id, a.name, sc.area || ''); }).join('') + '</select>' +
      '<div class="sc-pnav"><button class="btn icon outline" data-act="sch-prev">' + icon('left') + '</button><span class="sc-range">' + fmtNum(P.from) + ' – ' + fmtNum(P.to) + '</span><button class="btn icon outline" data-act="sch-next">' + icon('right') + '</button><a class="ul" data-act="sch-today">' + t('b.today') + '</a></div></div>';
    if (!modReady(addDays(P.from.slice(0, 7) + '-01', -14))) return h + loadingHtml();
    var rows = groupMembers(g.id), showAll = man;
    h += '<div class="sc-wrap"><table class="sc sch"><tr class="sc-group"><th class="sc-name">' + esc(g.name) + '</th>' + days.map(function (d) { var hol = holidayName(d); return '<th class="' + (isWeekend(parse(d).getDay()) ? 'wk' : '') + (hol ? ' hol' : '') + (d === today ? ' today' : '') + '"' + (hol ? ' title="' + esc(hol) + '"' : '') + '>' + fmtDate(parse(d), 'wd') + '<br>' + d.slice(8) + '</th>'; }).join('') + '</tr>';
    if (g.open) h += '<tr class="sch-open"><th class="sc-name">' + t('sch.openShifts') + '</th>' + days.map(function (d) {
      var os = openShiftsOn(g.id, d).filter(function (sh) { return (showAll || sh.published) && (!sc.area || sh.area === sc.area); }), free = os.reduce(function (q, sh) { return q + slotsLeft(sh); }, 0);
      return '<td>' + (os.length ? '<button type="button" class="open-btn" data-act="open-day" data-d="' + d + '">' + t('sch.freeN', { n: free }) + '</button>' : '') + (man ? '<button type="button" class="sch-add" data-act="shift-new" data-d="' + d + '" data-emp="" title="' + esc(t('sch.addOpen')) + '">+</button>' : '') + '</td>'; }).join('') + '</tr>';
    rows.forEach(function (e) {
      var self = e.id === u.id;
      h += '<tr><th class="sc-name"><div class="person">' + avatar(e, 'sm') + '<div><b>' + esc(e.name) + '</b><div class="pmeta">' + hhmm(days.reduce(function (q, d) { return q + shiftsOf(e.id, d, g.id).filter(function (sh) { return showAll || sh.published; }).reduce(function (q2, sh) { return q2 + shiftMins(sh); }, 0); }, 0)) + ' ' + t('sch.h') + '</div></div></div></th>' + days.map(function (d) {
        var sh = shiftsOf(e.id, d, g.id).filter(function (x) { return (showAll || x.published) && (!sc.area || x.area === sc.area); }), av = orgCfg.sched.avail !== false ? state.avail.filter(function (a) { return a.empId === e.id && a.date === d; }) : [], lv = leaveOn(e.id, d);
        return '<td class="' + (isWeekend(parse(d).getDay()) ? 'wk' : '') + '">' + (lv && lv.status === 'approved' ? '<div class="sch-leave" style="--c:' + leaveLook(lv).c + '">' + esc(leaveLook(lv).name) + '</div>' : '') + sh.map(function (x) { return shiftChip(x, man); }).join('') +
          av.map(function (a) { return '<button type="button" class="avl avl-' + a.kind + '" data-act="avail-open" data-id="' + esc(a.id) + '">' + t('av.' + a.kind) + (a.start ? ' ' + esc(a.start) + '–' + esc(a.end) : '') + '</button>'; }).join('') +
          (man ? '<button type="button" class="sch-add" data-act="shift-new" data-d="' + d + '" data-emp="' + esc(e.id) + '" title="' + esc(t('sch.addShift')) + '">+</button>' : (self && orgCfg.sched.avail !== false ? '<button type="button" class="sch-add" data-act="avail-new" data-d="' + d + '" title="' + esc(t('av.add')) + '">+</button>' : '')) + '</td>';
      }).join('') + '</tr>';
    });
    if (!rows.length) h += '<tr><td colspan="' + (days.length + 1) + '"><div class="empty">' + t('sch.noMembers') + '</div></td></tr>';
    return h + '</table></div>' + (man ? '<div class="muted sch-legend">' + t('sch.legend') + '</div>' : '');
  }
  function shiftForm(sh, isNew) {
    var g = schGroup(sh.groupId) || {}, tpls = (orgCfg.sched.templates || []).filter(function (x) { return !!x.open === !sh.empId && (!(x.groups || []).length || x.groups.indexOf(g.id) >= 0); }), e = sh.empId ? emp(sh.empId) : null;
    var h = '<div class="m-head"><h2>' + t(isNew ? (sh.empId ? 'sch.addShift' : 'sch.addOpen') : 'sch.editShift') + '</h2><button class="m-x" data-act="close">' + icon('x') + '</button></div><form id="f-shift" class="mform" data-id="' + esc(sh.id || '') + '">';
    h += '<div class="muted sub">' + (e ? esc(e.name) + ' · ' : t('sch.openShift') + ' · ') + fmtNum(sh.date) + ' · ' + esc(g.name || '') + '</div><input type="hidden" name="groupId" value="' + esc(sh.groupId) + '">';
    if (isNew && tpls.length) h += fld(t('sch.fromTpl'), '<select name="tpl" id="shift-tpl">' + opt('', t('sch.newShift'), '') + tpls.map(function (x) { return opt(x.id, x.name + ' (' + x.start + '–' + x.end + ')', ''); }).join('') + '</select>');
    if (!isNew) h += '<div class="two">' + fld(t('f.name'), '<select name="empId">' + (g.open ? opt('', t('sch.openShift'), sh.empId || '') : '') + groupMembers(g.id).map(function (m) { return opt(m.id, m.name, sh.empId || ''); }).join('') + '</select>') + fld(t('set.date'), '<input type="date" name="date" value="' + esc(sh.date) + '">') + '</div>';
    else h += '<input type="hidden" name="empId" value="' + esc(sh.empId || '') + '"><input type="hidden" name="date" value="' + esc(sh.date) + '">';
    h += fld(t('sch.shiftName'), '<input name="name" maxlength="60" value="' + esc(sh.name || '') + '">') + '<div class="two">' + fld(t('sch.start') + ' *', '<input type="time" name="start" required value="' + esc(sh.start || '09:00') + '">') + fld(t('sch.end') + ' *', '<input type="time" name="end" required value="' + esc(sh.end || '17:00') + '">') + '</div>';
    h += '<div class="two">' + fld(t('sch.brk'), '<input type="number" name="brk" min="0" max="240" value="' + (+sh.brk || 0) + '">') + fld(t('sch.area'), '<select name="area">' + opt('', t('f.none'), sh.area || (e && e.area) || '') + (orgCfg.sched.areas || []).map(function (a) { return opt(a.id, a.name, sh.area || (e && e.area) || ''); }).join('') + '</select>') + '</div>';
    h += '<div class="two">' + fld(t('set.color'), '<input type="color" name="color" class="w-color" value="' + esc(sh.color || '#3B82F6') + '">') + (!sh.empId ? fld(t('sch.slots'), '<input type="number" name="slots" min="1" max="50" value="' + (+sh.slots || 1) + '">') : '') + '</div>';
    if (!sh.empId && (sh.takers || []).length) h += '<div class="muted">' + t('sch.takenBy') + ': ' + sh.takers.map(function (x) { var te = emp(x); return te ? esc(te.name) : x; }).join(', ') + '</div>';
    if (isNew) h += '<label class="cb"><input type="checkbox" name="saveTpl"> ' + t('sch.saveTpl') + '</label>';
    var del = !isNew ? '<button type="button" class="btn link danger" data-act="shift-del" data-id="' + esc(sh.id) + '">' + icon('trash') + t('b.delete') + '</button><button type="button" class="btn link" data-act="shift-copy" data-id="' + esc(sh.id) + '">' + t('sch.copyOne') + '</button>' : '';
    return h + '<div class="m-foot">' + del + '<span class="grow"></span><button type="button" class="btn link" data-act="close">' + t('req.cancel') + '</button><button class="btn" type="submit">' + t(isNew ? 'set.add' : 'f.save') + '</button></div></form>';
  }
  function shiftView(sh) {
    var mine = (sh.takers || []).indexOf(session.userId) >= 0 || sh.empId === session.userId, picked = sh.openOf;
    return '<div class="m-head"><h2>' + esc(sh.name || t('sch.shift')) + '</h2><button class="m-x" data-act="close">' + icon('x') + '</button></div><div class="mform"><div class="kv-list"><div><b>' + t('set.date') + '</b> ' + fmtNum(sh.date) + '</div><div><b>' + t('sch.time') + '</b> ' + esc(sh.start) + '–' + esc(sh.end) + (sh.brk ? ' (' + t('sch.brkMin', { n: sh.brk }) + ')' : '') + '</div>' + (sh.area ? '<div><b>' + t('sch.area') + '</b> ' + esc(areaName(sh.area)) + '</div>' : '') + '<div><b>' + t('sch.hours') + '</b> ' + hhmm(shiftMins(sh)) + '</div></div>' +
      '<div class="m-foot"><span class="grow"></span>' + (mine && picked ? '<button type="button" class="btn outline danger" data-act="shift-release" data-id="' + esc(sh.id) + '">' + t('sch.release') + '</button>' : '') + '<button type="button" class="btn" data-act="close">' + t('b.close') + '</button></div></div>';
  }
  function openDayForm(gid, day) {
    var os = openShiftsOn(gid, day).filter(function (sh) { return sh.published || schedMan(gid); }), u = me(), member = (u.sgroups || []).indexOf(gid) >= 0;
    return '<div class="m-head"><h2>' + t('sch.openShifts') + ' · ' + fmtNum(day) + '</h2><button class="m-x" data-act="close">' + icon('x') + '</button></div><div class="mform">' + (os.length ? '<div class="set-list">' + os.map(function (sh) {
      var left = slotsLeft(sh), took = (sh.takers || []).indexOf(u.id) >= 0, prob = member && !took ? shiftProblem({ id: '_', empId: u.id, groupId: gid, date: day, start: sh.start, end: sh.end, brk: sh.brk }) : '';
      return '<div class="set-row"><div class="grow"><b>' + esc(sh.start) + '–' + esc(sh.end) + ' ' + esc(sh.name || '') + '</b><div class="muted">' + (sh.area ? esc(areaName(sh.area)) + ' · ' : '') + t('sch.freeN', { n: left }) + (prob ? ' · <span class="late">' + esc(prob) + '</span>' : '') + '</div></div>' +
        (schedMan(gid) ? '<button type="button" class="btn sm outline" data-act="shift-open" data-id="' + esc(sh.id) + '">' + icon('edit') + '</button>' : '') +
        (member && !took && left > 0 && !prob && sh.published ? '<button type="button" class="btn sm" data-act="shift-pick" data-id="' + esc(sh.id) + '">' + t('sch.pick') + '</button>' : '') + (took ? '<button type="button" class="btn sm outline danger" data-act="shift-release-open" data-id="' + esc(sh.id) + '">' + t('sch.release') + '</button>' : '') + '</div>'; }).join('') + '</div>' : '<div class="empty">' + t('sch.noOpen') + '</div>') +
      '<div class="m-foot"><span class="grow"></span><button type="button" class="btn" data-act="close">' + t('b.close') + '</button></div></div>';
  }
  function availForm(a, day) {
    a = a || { date: day, start: '', end: '', kind: 'able', note: '' };
    return '<div class="m-head"><h2>' + t('av.title') + '</h2><button class="m-x" data-act="close">' + icon('x') + '</button></div><form id="f-avail" class="mform" data-id="' + esc(a.id || '') + '"><input type="hidden" name="date" value="' + esc(a.date) + '"><div class="muted sub">' + fmtNum(a.date) + '</div>' +
      fld(t('av.kind'), ['able', 'oncall', 'unavailable'].map(function (k) { return '<label class="rb-line"><input type="radio" name="kind" value="' + k + '"' + (a.kind === k ? ' checked' : '') + '> ' + t('av.' + k) + '</label>'; }).join('')) +
      '<div class="two">' + fld(t('sch.start'), '<input type="time" name="start" value="' + esc(a.start || '') + '">') + fld(t('sch.end'), '<input type="time" name="end" value="' + esc(a.end || '') + '">') + '</div><div class="fld-sub">' + t('av.allDay') + '</div>' +
      fld(t('set.note'), '<input name="note" maxlength="200" value="' + esc(a.note || '') + '">') +
      '<div class="m-foot">' + (a.id ? '<button type="button" class="btn link danger" data-act="avail-del" data-id="' + esc(a.id) + '">' + icon('trash') + t('b.delete') + '</button>' : '') + '<span class="grow"></span><button type="button" class="btn link" data-act="close">' + t('req.cancel') + '</button><button class="btn" type="submit">' + t('f.save') + '</button></div></form>';
  }
  function publishForm() {
    var gs = mySchedGroups();
    return '<div class="m-head"><h2>' + t('sch.publishT') + '</h2><button class="m-x" data-act="close">' + icon('x') + '</button></div><form id="f-publish" class="mform"><div class="cks cks-1">' + gs.map(function (g) { var n = state.shifts.filter(function (sh) { return sh.groupId === g.id && !sh.published; }).length; return '<label class="cb"><input type="checkbox" name="g" value="' + esc(g.id) + '"' + (n ? ' checked' : '') + '> ' + esc(g.name) + ' <small class="muted">(' + n + ')</small></label>'; }).join('') + '</div>' +
      '<label class="cb"><input type="checkbox" name="notify" checked> ' + t('sch.notify') + '</label><div class="fld-sub cb-sub">' + t('sch.notifyHint') + '</div><div class="m-foot"><span class="grow"></span><button type="button" class="btn link" data-act="close">' + t('req.cancel') + '</button><button class="btn" type="submit">' + t('sch.publishBtn') + '</button></div></form>';
  }
  function copyForm() {
    var P = schPeriod();
    return '<div class="m-head"><h2>' + t('sch.copy') + '</h2><button class="m-x" data-act="close">' + icon('x') + '</button></div><form id="f-schcopy" class="mform"><div class="muted sub">' + t('sch.copySub', { from: fmtNum(P.from), to: fmtNum(addDays(P.from, 6)) }) + '</div><div class="cks cks-1">' +
      [1, 2, 3, 4, 5, 6, 7, 8].map(function (k) { var w = addDays(P.from, 7 * k); return '<label class="cb"><input type="checkbox" name="w" value="' + w + '"' + (k === 1 ? ' checked' : '') + '> ' + fmtNum(w) + ' – ' + fmtNum(addDays(w, 6)) + '</label>'; }).join('') + '</div>' +
      '<div class="m-foot"><span class="grow"></span><button type="button" class="btn link" data-act="close">' + t('req.cancel') + '</button><button class="btn" type="submit">' + t('sch.copyBtn') + '</button></div></form>';
  }
  function clearForm() {
    var P = schPeriod(), g = schGroup(session.sch.group);
    return '<div class="m-head"><h2>' + t('sch.clear') + '</h2><button class="m-x" data-act="close">' + icon('x') + '</button></div><form id="f-schclear" class="mform"><div class="muted sub">' + fmtNum(P.from) + ' – ' + fmtNum(P.to) + ' · ' + esc(g.name) + '</div><div class="cks">' +
      groupMembers(g.id).map(function (e) { return '<label class="cb"><input type="checkbox" name="m" value="' + esc(e.id) + '" checked> ' + esc(e.name) + '</label>'; }).join('') + '<label class="cb"><input type="checkbox" name="m" value="__open"> ' + t('sch.openShifts') + '</label></div>' +
      '<div class="m-foot"><span class="grow"></span><button type="button" class="btn link" data-act="close">' + t('req.cancel') + '</button><button class="btn danger-btn" type="submit">' + t('sch.clearBtn') + '</button></div></form>';
  }
  function workloadForm() {
    var P = schPeriod(), g = schGroup(session.sch.group), days = datesIn(P.from, P.to), per = {}, cnt = {};
    days.forEach(function (d) { var xs = state.shifts.filter(function (sh) { return sh.groupId === g.id && sh.date === d && sh.empId; }); per[fmtDM(d)] = minsToH(xs.reduce(function (q, sh) { return q + shiftMins(sh); }, 0)); cnt[d] = xs.length; });
    var totS = days.reduce(function (q, d) { return q + cnt[d]; }, 0), totH = Object.keys(per).reduce(function (q, k) { return q + per[k]; }, 0);
    return '<div class="m-head"><h2>' + t('sch.workload') + '</h2><button class="m-x" data-act="close">' + icon('x') + '</button></div><div class="mform"><div class="kpis kpis-2"><div class="kpi"><div class="kpi-v">' + totS + '</div><div class="kpi-l">' + t('sch.scheduledShifts') + '</div></div><div class="kpi"><div class="kpi-v">' + Math.round(totH * 10) / 10 + '</div><div class="kpi-l">' + t('sch.scheduledHours') + '</div></div></div>' +
      barsHtml(t('sch.hoursPerDay'), per, Object.keys(per)) + '<div class="m-foot"><span class="grow"></span><button type="button" class="btn" data-act="close">' + t('b.close') + '</button></div></div>';
  }
  // minutes of a shift inside its group's night window (e.g. 21:00–06:00)
  function nightMins(sh) {
    var L = (schGroup(sh.groupId) || {}).limits || {}; if (!L.night) return 0;
    var s0 = hm(sh.start), e0 = s0 + spanMins(sh.start, sh.end), n0 = hm(L.nightFrom || '21:00'), n1 = hm(L.nightTo || '06:00'), win = n1 > n0 ? [[n0, n1], [n0 + 1440, n1 + 1440]] : [[n0, n1 + 1440], [n0 - 1440, n1]];
    return win.reduce(function (q, w) { return q + Math.max(0, Math.min(e0, w[1]) - Math.max(s0, w[0])); }, 0);
  }
  function exportShiftIcs() {
    var gs = visibleGroups().map(function (g) { return g.id; }), sc = session.sch || {}, ev = [], stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
    state.shifts.forEach(function (sh) { if (!sh.published || gs.indexOf(sh.groupId) < 0 || !sh.empId || (sc.area && sh.area !== sc.area)) return; var e = emp(sh.empId); if (!e) return;
      var endD = hm(sh.end) <= hm(sh.start) ? addDays(sh.date, 1) : sh.date; ev.push([sh.date.replace(/-/g, '') + 'T' + sh.start.replace(':', '') + '00', endD.replace(/-/g, '') + 'T' + sh.end.replace(':', '') + '00', e.name + ' — ' + (sh.name || t('sch.shift')) + (sh.area ? ' (' + areaName(sh.area) + ')' : ''), 'shift-' + sh.id]); });
    var lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//HR Platform//Shifts//EN'];
    ev.forEach(function (x) { lines.push('BEGIN:VEVENT', 'UID:' + x[3] + '@hr-platform', 'DTSTAMP:' + stamp, 'DTSTART:' + x[0], 'DTEND:' + x[1], 'SUMMARY:' + String(x[2]).replace(/[,;]/g, ' '), 'END:VEVENT'); });
    lines.push('END:VCALENDAR');
    var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([lines.join('\r\n')], { type: 'text/calendar;charset=utf-8' })); a.download = 'shifts.ics'; document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  function upcomingShiftsCard() {
    var u = me(), today = todayIso(), end = addDays(today, 13), mine = state.shifts.filter(function (sh) { return sh.published && sh.empId === u.id && sh.date >= today && sh.date <= end; }).sort(function (a, b) { return (a.date + a.start) < (b.date + b.start) ? -1 : 1; });
    if (!mine.length && !(u.sgroups || []).length) return '';
    return card('clock', '<a class="ul" data-go="schedule">' + t('sch.myShifts') + '</a>', mine.length ? mine.map(function (sh) { return '<div class="urow"><div class="grow"><b>' + fmtNum(sh.date) + '</b><div class="pmeta">' + esc(sh.start) + '–' + esc(sh.end) + (sh.name ? ' · ' + esc(sh.name) : '') + (sh.area ? ' · ' + esc(areaName(sh.area)) : '') + '</div></div></div>'; }).join('') : '<div class="empty">' + t('sch.noShifts') + '</div>');
  }

  /* ================= timesheets and overtime ================= */
  var TS_ANCHOR = '2024-01-01';   // a Monday: bi-weekly periods count from here
  function tsPeriodOf(day) {
    var c = orgCfg.ts, per = c.period || 'monthly';
    if (per === 'weekly') { var w = iso(weekStart(parse(day))); return { from: w, to: addDays(w, 6) }; }
    if (per === 'biweekly') { var w2 = iso(weekStart(parse(day))), k = Math.floor(Math.round((parse(w2) - parse(TS_ANCHOR)) / 864e5) / 14), f2 = addDays(TS_ANCHOR, k * 14); return { from: f2, to: addDays(f2, 13) }; }
    if (per === 'semimonthly') { var m = day.slice(0, 8); return +day.slice(8) <= 15 ? { from: m + '01', to: m + '15' } : { from: m + '16', to: iso(new Date(+day.slice(0, 4), +day.slice(5, 7), 0)) }; }
    var ms = Math.min(28, Math.max(1, +c.monthStart || 1)), y = +day.slice(0, 4), mo = +day.slice(5, 7);
    if (+day.slice(8) < ms) { mo--; if (mo < 1) { mo = 12; y--; } }
    var from = y + '-' + p2(mo) + '-' + p2(ms); return { from: from, to: addDays(iso(new Date(y, mo, ms)), -1) };
  }
  function tsApprover(e) { var u = me(); return !!e && !!u && e.id !== u.id && (isAdmin() || managesCo(e.companyId) || hasCap('timesheets', e.companyId) || (!!e.tgroup && (u.tgManage || []).indexOf(e.tgroup) >= 0)); }
  function tsPeople() {
    var u = me(); if (!u) return [];
    var list = allActive().filter(function (e) { return inScope(e) && subOn('timesheets', e.companyId) && e.tgroup && (e.id === u.id || tsApprover(e)); });
    return list.sort(function (a, b) { return a.id === u.id ? -1 : b.id === u.id ? 1 : a.name.localeCompare(b.name); });
  }
  function canSeeTs() { var u = me(); if (!u || !modHere('timesheets')) return false; return isAdmin() || (inScope(u) && !!u.tgroup) || tsPeople().length > 0 || (u.pmanage || []).length > 0; }
  function tEntry(empId, day) { return state.time.filter(function (x) { return x.id === empId + '_' + day; })[0]; }
  function sheetOf(empId, from) { return state.tsheets.filter(function (x) { return x.id === empId + '_' + from; })[0]; }
  function expectedMins(e, day) {
    var hol = holidayObj(day, e); if (hol && !hol.counts && orgCfg.ts.holZero !== false) return 0;
    if (orgCfg.ts.prefill === 'shifts' && subOn('shifts', e.companyId)) return shiftsOf(e.id, day).filter(function (sh) { return sh.published; }).reduce(function (q, sh) { return q + shiftMins(sh); }, 0);
    var pat = patternOf(e, day), g = parse(day).getDay(); if (pat && Array.isArray(pat.hours)) return Math.round((+pat.hours[g] || 0) * 60);
    if (!isWorkday(day, e)) return 0;
    return Math.round((+orgCfg.ts.dayHours || 8) * 60);
  }
  function workedMins(x) {
    if (!x) return 0;
    if (Array.isArray(x.clocks) && x.clocks.length) return x.clocks.reduce(function (q, c) { return q + (c.in && c.out ? spanMins(c.in, c.out) : 0); }, 0);
    return x.start && x.end ? Math.max(0, spanMins(x.start, x.end) - (+x.brk || 0)) : 0;
  }
  function prefillOf(e, day, exp) {
    if (!exp || orgCfg.ts.prefill === 'none') return null;
    if (orgCfg.ts.prefill === 'shifts') { var xs = shiftsOf(e.id, day).filter(function (sh) { return sh.published; }); if (xs.length) return { start: xs[0].start, end: xs[xs.length - 1].end, brk: xs.reduce(function (q, sh) { return q + (+sh.brk || 0); }, 0) }; }
    var st = 9 * 60; return { start: hhmm(st).padStart(5, '0'), end: hhmm(st + exp).padStart(5, '0'), brk: 0 };
  }
  function otPolicyOf(e) { return otPolicyForGroup(e.tgroup) || { id: '', method: 'daily', toil: 'none', cats: [] }; }
  // a person's period: each day's expected and worked minutes, totals and overtime (by category for daily policies)
  function calcSheet(e, from, to) {
    var op = otPolicyOf(e), cats = (orgCfg.ts.otCats || []).filter(function (c) { return (op.cats || []).indexOf(c.id) >= 0; }), minDay = (+orgCfg.ts.minOtDay || 0) * 60;
    var rows = [], W = 0, C = 0, OT = 0, byCat = {};
    datesIn(from, to).forEach(function (day) {
      var x = tEntry(e.id, day), lv = leaveOn(e.id, day), lvA = lv && lv.status === 'approved' ? lv : null, exp = lvA ? 0 : expectedMins(e, day), pre = !x && !lvA ? prefillOf(e, day, exp) : null;
      var wk = x ? workedMins(x) : pre ? Math.max(0, spanMins(pre.start, pre.end) - (+pre.brk || 0)) : 0, ot = 0, hol = holidayObj(day, e);
      if (op.method === 'daily' && wk > 0) {
        var custom = (orgCfg.workdays || []).some(function (w) { return w.date === day; }), kind = exp > 0 ? (custom ? 'custom' : 'work') : 'off';
        ot = exp > 0 ? Math.max(0, wk - Math.max(exp, minDay)) : wk;
        if (ot > 0) { var left = ot, pool = cats.filter(function (c) { return c.days === kind || (kind === 'custom' && c.days === 'work'); });
          pool.sort(function (a, b) { return (+a.from || 0) - (+b.from || 0); }).forEach(function (c) { var a = (+c.from || 0) * 60, b = c.to == null || c.to === '' ? Infinity : +c.to * 60, take = Math.max(0, Math.min(ot, b) - a); if (take > 0) { take = Math.min(take, left); byCat[c.id] = (byCat[c.id] || 0) + take; left -= take; } });
          if (left > 0) byCat._ = (byCat._ || 0) + left; }
      }
      rows.push({ day: day, exp: exp, worked: wk, ot: ot, entry: x, pre: pre, leave: lvA, hol: hol }); W += wk; C += exp; OT += ot;
    });
    if (op.method !== 'daily') OT = Math.max(0, W - C);
    return { rows: rows, worked: W, contract: C, diff: W - C, ot: OT, cats: byCat, policy: op, hidden: op.method === 'periodHidden' };
  }
  function tsStatus(e, from) { var sh = sheetOf(e.id, from); return sh ? sh.status : 'open'; }
  function tsEditable(e, from) { var st = tsStatus(e, from), self = e.id === session.userId; return self ? st === 'open' || st === 'declined' : tsApprover(e) && st !== 'approved'; }
  function catName(id) { if (id === '_') return t('ot.uncat'); var c = (orgCfg.ts.otCats || []).filter(function (z) { return z.id === id; })[0]; return c ? c.name + (c.rate ? ' (×' + c.rate + ')' : '') : id; }
  function vTimesheets() {
    var st = session.ts = session.ts || {}, tab = st.tab === 'projects' ? 'projects' : 'sheets';
    var h = '<div class="co-head"><h1>' + t('nav.timesheets') + '</h1></div><div class="tabs pill-tabs"><a data-tstab="sheets" class="' + (tab === 'sheets' ? 'on' : '') + '">' + t('ts.tabSheets') + '</a><a data-tstab="projects" class="' + (tab === 'projects' ? 'on' : '') + '">' + t('ts.tabProjects') + '</a></div>';
    return h + (tab === 'projects' ? projectsView() : sheetsView());
  }
  function sheetsView() {
    var st = session.ts, people = tsPeople(), u = me();
    if (!people.length) return '<div class="wcard"><div class="empty">' + t('ts.notInGroup') + '</div></div>';
    var e = people.filter(function (x) { return x.id === st.emp; })[0] || people[0]; st.emp = e.id;
    var cur = tsPeriodOf(todayIso()), P = tsPeriodOf(st.day || todayIso()), approver = tsApprover(e), self = e.id === u.id;
    if (!orgCfg.ts.future && self && !approver && P.from > cur.from) P = cur;
    if (!modReady(P.from)) return loadingHtml();   // never offer empty days for hours that exist but are not loaded yet
    var R = calcSheet(e, P.from, P.to), sheet = sheetOf(e.id, P.from), status = sheet ? sheet.status : 'open', edit = tsEditable(e, P.from), c = orgCfg.ts;
    if (self && c.autoAway && !sheet && R.rows.every(function (r) { return r.leave || !r.exp; }) && R.rows.some(function (r) { return r.leave; }) && P.to < todayIso()) setTimeout(function () { submitSheet(e, P, R, 0, true); }, 0);
    var h = '<div class="ts-layout">';
    if (people.length > 1) h += '<aside class="ts-people">' + people.map(function (x) { var s2 = tsStatus(x, P.from); return '<a data-tsemp="' + esc(x.id) + '" class="' + (x.id === e.id ? 'on' : '') + '"><i class="dot dot-' + s2 + '"></i>' + esc(x.name) + '</a>'; }).join('') + '</aside>';
    h += '<section class="ts-main"><div class="ts-head"><div class="sc-pnav"><button class="btn icon outline" data-act="ts-prev">' + icon('left') + '</button><span class="sc-range">' + fmtNum(P.from) + ' – ' + fmtNum(P.to) + '</span><button class="btn icon outline" data-act="ts-next">' + icon('right') + '</button><a class="ul" data-act="ts-today">' + t('ts.current') + '</a></div>' +
      '<span class="chip-st ts-st-' + status + '">' + t('ts.st.' + status) + '</span></div>';
    if (sheet && sheet.status === 'declined' && sheet.comment) h += '<div class="ts-note">' + t('ts.declinedNote') + ': ' + esc(sheet.comment) + '</div>';
    var cols = '<th>' + t('ts.day') + '</th>' + (c.showContract !== false ? '<th>' + t('ts.contract') + '</th>' : '') + '<th>' + t('sch.start') + '</th><th>' + t('sch.end') + '</th><th>' + t('ts.brk') + '</th><th>' + t('ts.worked') + '</th>' + (c.showDiff !== false ? '<th>' + t('ts.diff') + '</th>' : '') + (c.comments ? '<th>' + t('set.note') + '</th>' : '');
    h += '<form id="f-ts" data-emp="' + esc(e.id) + '" data-from="' + P.from + '"><div class="wcard flush rep-wrap"><table class="list rep-table ts-table"><thead><tr>' + cols + '</tr></thead><tbody>' + R.rows.map(function (r) {
      var x = r.entry || {}, v = r.entry || r.pre || {}, clocked = Array.isArray(x.clocks) && x.clocks.length, canClockEdit = isAdmin() || approver || c.empEditClock;
      var alert = (c.alertDiff && r.worked !== r.exp && (r.worked || r.exp)) || (c.alertMore && r.worked > r.exp) || (+c.alertOver && r.worked > +c.alertOver * 60);
      var dis = !edit || (clocked && !canClockEdit) || (!c.editDays && self && !approver) ? ' disabled' : '';
      return '<tr class="' + (r.exp ? '' : 'ts-off') + (r.exp || r.worked ? '' : ' ts-empty') + (r.day === todayIso() ? ' ts-now' : '') + (r.pre && !r.entry ? ' ts-pre' : '') + (alert ? ' ts-alert' : '') + '"><td><b>' + fmtDate(parse(r.day), 'wd') + ' ' + fmtDM(r.day) + '</b>' + (r.leave ? '<div class="ts-tag" style="--c:' + leaveLook(r.leave).c + '">' + esc(leaveLook(r.leave).name) + '</div>' : '') + (r.hol ? '<div class="ts-tag hol">' + esc(r.hol.name) + '</div>' : '') + (clocked ? '<div class="ts-tag clk">' + icon('timer') + ' ' + x.clocks.map(function (k) { return esc(k.in) + '–' + esc(k.out || '…'); }).join(', ') + '</div>' : '') + '</td>' +
        (c.showContract !== false ? '<td class="ts-sum" data-l="' + esc(t('ts.contract')) + '">' + (r.exp ? hhmm(r.exp) : '—') + '</td>' : '') +
        '<td data-l="' + esc(t('sch.start')) + '"><input type="time" name="s|' + r.day + '" value="' + esc(v.start || '') + '"' + dis + '></td><td data-l="' + esc(t('sch.end')) + '"><input type="time" name="e|' + r.day + '" value="' + esc(v.end || '') + '"' + dis + '></td>' +
        '<td data-l="' + esc(t('ts.brk')) + '"><input type="number" class="num-in" min="0" max="' + (+c.maxBreak || 600) + '" name="b|' + r.day + '" value="' + (v.brk || v.brk === 0 ? v.brk : '') + '"' + dis + ' placeholder="0"></td><td class="ts-sum" data-l="' + esc(t('ts.worked')) + '"><b>' + (r.worked ? hhmm(r.worked) : '—') + '</b></td>' +
        (c.showDiff !== false ? '<td data-l="' + esc(t('ts.diff')) + '" class="ts-sum ' + (r.worked - r.exp > 0 ? 'pos' : r.worked - r.exp < 0 ? 'neg' : '') + '">' + (r.worked || r.exp ? hhmm(r.worked - r.exp) : '') + '</td>' : '') +
        (c.comments ? '<td class="ts-notec" data-l="' + esc(t('set.note')) + '"><input name="n|' + r.day + '" maxlength="200" value="' + esc(x.note || '') + '"' + (edit ? '' : ' disabled') + '></td>' : '') + '</tr>';
    }).join('') + '</tbody></table></div>';
    var showOt = c.showOt !== false && (!R.hidden || approver);
    h += '<div class="ts-totals"><div><span>' + t('ts.totalWorked') + '</span><b>' + hhmm(R.worked) + '</b></div>' + (c.showContract !== false ? '<div><span>' + t('ts.contract') + '</span><b>' + hhmm(R.contract) + '</b></div>' : '') + (c.showDiff !== false ? '<div><span>' + t('ts.diff') + '</span><b>' + hhmm(R.diff) + '</b></div>' : '') +
      (showOt ? '<div><span>' + t('ts.overtime') + '</span><b>' + hhmm(R.ot) + '</b>' + (Object.keys(R.cats).length ? '<small>' + Object.keys(R.cats).map(function (k) { return esc(catName(k)) + ': ' + hhmm(R.cats[k]); }).join(' · ') + '</small>' : '') + '</div>' : '') +
      (sheet && sheet.toil ? '<div><span>' + t('ts.toilShort') + '</span><b>' + sheet.toil + ' ' + t('sch.h') + '</b><small>' + esc(ltName(sheet.toilPolicy)) + '</small></div>' : '') + '</div>';
    h += '<div class="ts-btns">' + (edit ? '<button class="btn outline" type="submit">' + t('f.save') + '</button>' : '') + (self && edit ? '<button type="button" class="btn" data-act="ts-submit">' + t('ts.submit') + '</button>' : '') +
      (approver && status === 'submitted' ? '<button type="button" class="btn" data-act="ts-approve">' + icon('check') + t('b.approve') + '</button>' : '') + (approver && (status === 'submitted' || status === 'approved') ? '<button type="button" class="btn outline danger" data-act="ts-decline">' + t('b.reject') + '</button>' : '') +
      (approver && status === 'open' ? '<button type="button" class="btn" data-act="ts-approve">' + icon('check') + t('ts.approveWithout') + '</button>' : '') +
      (approver || c.empExport ? '<button type="button" class="btn outline" data-act="ts-export">' + icon('download') + t('rep.export') + '</button>' : '') + '</div></form></section></div>';
    return h;
  }
  function submitSheet(e, P, R, toilH, auto) {
    // keep the pre-filled days as entries, so the submitted sheet stays as it was
    R.rows.forEach(function (r) { if (!r.entry && r.pre && r.worked) state.time.push({ id: e.id + '_' + r.day, empId: e.id, companyId: e.companyId, date: r.day, start: r.pre.start, end: r.pre.end, brk: r.pre.brk || 0, clocks: null, note: '', by: session.userId }); });
    var op = R.policy, id = e.id + '_' + P.from, ex = sheetOf(e.id, P.from), doc = { empId: e.id, companyId: e.companyId, from: P.from, to: P.to, status: 'submitted', worked: R.worked, contract: R.contract, ot: R.hidden ? R.ot : R.ot, cats: R.cats,
      toil: op.toil && op.toil !== 'none' && op.toilPolicy ? (op.toil === 'all' ? minsToH(R.ot) : Math.max(0, Math.min(minsToH(R.ot), +toilH || 0))) : 0, toilPolicy: op.toilPolicy || '', comment: '', submitted: todayIso(), decidedBy: null, decided: null };
    if (ex) Object.assign(ex, doc); else state.tsheets.push(Object.assign({ id: id }, doc));
    save(); render(); if (!auto) toast(t('ts.submitted'));
  }
  function submitForm(e, P, R) {
    var op = R.policy, otH = minsToH(R.ot);
    return '<div class="m-head"><h2>' + t('ts.submitT') + '</h2><button class="m-x" data-act="close">' + icon('x') + '</button></div><form id="f-tssubmit" class="mform"><div class="kv-list"><div><b>' + t('ts.totalWorked') + '</b> ' + hhmm(R.worked) + '</div>' + (!R.hidden ? '<div><b>' + t('ts.overtime') + '</b> ' + hhmm(R.ot) + '</div>' : '') +
      (!R.hidden && Object.keys(R.cats).length ? Object.keys(R.cats).map(function (k) { return '<div><b>' + esc(catName(k)) + '</b> ' + hhmm(R.cats[k]) + '</div>'; }).join('') : '') + '</div>' +
      (otH > 0 && op.toil === 'split' && op.toilPolicy ? fld(t('ts.toilQ', { name: esc(ltName(op.toilPolicy)) }), '<input type="number" name="toil" min="0" max="' + otH + '" step="0.25" value="0">', t('ts.toilHint', { n: otH })) : '') +
      (otH > 0 && op.toil === 'all' && op.toilPolicy ? '<div class="muted">' + t('ts.toilAll', { name: esc(ltName(op.toilPolicy)) }) + '</div>' : '') +
      '<div class="m-foot"><span class="grow"></span><button type="button" class="btn link" data-act="close">' + t('req.cancel') + '</button><button class="btn" type="submit">' + t('ts.submit') + '</button></div></form>';
  }
  function declineForm() {
    return '<div class="m-head"><h2>' + t('ts.declineT') + '</h2><button class="m-x" data-act="close">' + icon('x') + '</button></div><form id="f-tsdecline" class="mform"><div class="muted sub">' + t('ts.declineSub') + '</div>' + fld(t('set.note') + ' *', '<textarea name="comment" rows="3" maxlength="500" required></textarea>') +
      '<label class="cb"><input type="checkbox" name="notify" checked> ' + t('ts.notifyEmp') + '</label><div class="m-foot"><span class="grow"></span><button type="button" class="btn link" data-act="close">' + t('req.cancel') + '</button><button class="btn danger-btn" type="submit">' + t('b.reject') + '</button></div></form>';
  }
  function tsCtx() { var st = session.ts || {}, e = emp(st.emp) || me(), P = tsPeriodOf(st.day || todayIso()); return { e: e, P: P, R: calcSheet(e, P.from, P.to) }; }
  // approved overtime moved to a leave balance, in days of that policy's working hours
  function toilDays(empId, type, pr) {
    return state.tsheets.filter(function (x) { return x.empId === empId && x.status === 'approved' && x.toilPolicy === type && +x.toil > 0 && x.to >= pr.a && x.to <= pr.z; })
      .reduce(function (q, x) { return q + (+x.toil) / ((polX(type).hours || +orgCfg.ts.dayHours || 8)); }, 0);
  }
  /* ---- clock in / out ---- */
  function nowHM() { var d = new Date(); return p2(d.getHours()) + ':' + p2(d.getMinutes()); }
  function clockCard() {
    var u = me(), x = tEntry(u.id, todayIso()), cl = x && Array.isArray(x.clocks) ? x.clocks : [], open = cl.length && !cl[cl.length - 1].out, z = u.zone ? (orgCfg.ts.zones || []).filter(function (q) { return q.id === u.zone; })[0] : null;
    return card('timer', t('clk.title'), '<div class="clk"><div class="clk-st">' + (open ? t('clk.since', { t: cl[cl.length - 1].in }) : cl.length ? t('clk.today', { h: hhmm(workedMins(x)) }) : t('clk.notYet')) + '</div>' +
      '<button type="button" class="btn ' + (open ? 'outline danger' : '') + '" data-act="clock">' + icon('timer') + t(open ? 'clk.out' : 'clk.in') + '</button>' + (z ? '<div class="muted clk-z">' + icon('pin') + ' ' + esc(z.name) + '</div>' : '') + '</div>');
  }
  function distM(a, b, c, d) { var R0 = 6371000, r = Math.PI / 180, x = Math.sin((c - a) * r / 2), y = Math.sin((d - b) * r / 2), h = x * x + Math.cos(a * r) * Math.cos(c * r) * y * y; return 2 * R0 * Math.asin(Math.sqrt(h)); }
  function doClock(pos) {
    var u = me(), day = todayIso(), id = u.id + '_' + day, x = tEntry(u.id, day), t0 = nowHM();
    if (tsStatus(u, tsPeriodOf(day).from) === 'approved') { alert(t('clk.locked')); return; }
    if (!modReady(day)) { alert(t('mod.loading')); return; }
    if (!x) { x = { id: id, empId: u.id, companyId: u.companyId, date: day, start: '', end: '', brk: 0, clocks: [], note: '', by: u.id }; state.time.push(x); }
    x.clocks = Array.isArray(x.clocks) ? x.clocks.slice() : [];
    var last = x.clocks[x.clocks.length - 1];
    if (last && !last.out) last.out = t0; else x.clocks.push({ in: t0, out: null });
    x.start = x.clocks[0].in; x.end = x.clocks[x.clocks.length - 1].out || ''; x.brk = 0;
    save(); render(); toast(t(last && last.out === t0 ? 'clk.outDone' : 'clk.inDone', { t: t0 }));
  }
  /* ---- project timesheets ---- */
  function myProjects() { var u = me(); return (orgCfg.ts.projects || []).filter(function (pj) { return pj.active !== false && subOn('timesheets', pj.companyId) && ((pj.members || []).indexOf(u.id) >= 0 || (u.pmanage || []).indexOf(pj.id) >= 0 || isAdmin()); }); }
  function projectsView() {
    if (!modReady(tsPeriodOf((session.ts || {}).day || todayIso()).from)) return loadingHtml();
    var u = me(), P = tsPeriodOf((session.ts || {}).day || todayIso()), mine = state.ptime.filter(function (x) { return x.empId === u.id && x.date >= P.from && x.date <= P.to; }).sort(function (a, b) { return a.date < b.date ? 1 : -1; });
    var pjs = myProjects().filter(function (pj) { return (pj.members || []).indexOf(u.id) >= 0; }), managed = (orgCfg.ts.projects || []).filter(function (pj) { return (u.pmanage || []).indexOf(pj.id) >= 0 || isAdmin(); });
    var h = '<div class="ts-head"><div class="sc-pnav"><button class="btn icon outline" data-act="ts-prev">' + icon('left') + '</button><span class="sc-range">' + fmtNum(P.from) + ' – ' + fmtNum(P.to) + '</span><button class="btn icon outline" data-act="ts-next">' + icon('right') + '</button></div></div>';
    if (pjs.length) h += '<form id="f-ptime" class="set-sec ptime-form"><div class="set-inline">' + fld(t('set.date'), '<input type="date" name="date" value="' + todayIso() + '" required>') + fld(t('pj.project'), '<select name="project" id="pt-project">' + pjs.map(function (pj) { return opt(pj.id, pj.name, ''); }).join('') + '</select>') +
      fld(t('pj.pkg'), '<select name="pkg">' + opt('', t('f.none'), '') + (pjs[0].packages || []).map(function (k) { return opt(k, k, ''); }).join('') + '</select>') + '</div><div class="set-inline">' + fld(t('pj.hours'), '<input type="number" name="hours" min="0.25" max="24" step="0.25" required>') + fld(t('set.note'), '<input name="note" maxlength="200">') + '</div><button class="btn outline" type="submit">' + icon('plus') + t('set.add') + '</button></form>';
    else h += '<div class="muted sub">' + t('pj.noMember') + '</div>';
    if (mine.length) h += '<div class="wcard flush rep-wrap"><table class="list rep-table"><thead><tr><th>' + t('set.date') + '</th><th>' + t('pj.project') + '</th><th>' + t('pj.pkg') + '</th><th>' + t('pj.hours') + '</th><th>' + t('to.status') + '</th><th></th></tr></thead><tbody>' + mine.map(function (x) {
      return '<tr><td>' + fmtNum(x.date) + '</td><td>' + esc((project(x.project) || {}).name || '') + '</td><td>' + esc(x.pkg || '') + '</td><td>' + x.hours + '</td><td>' + t('pj.st.' + x.status) + '</td><td>' + (x.status === 'draft' || x.status === 'declined' ? '<button type="button" class="btn sm outline danger icon" data-act="pt-del" data-id="' + esc(x.id) + '">' + icon('trash') + '</button>' : '') + '</td></tr>'; }).join('') + '</tbody></table></div>' +
      (mine.some(function (x) { return x.status === 'draft' || x.status === 'declined'; }) ? '<div class="ts-btns"><button type="button" class="btn" data-act="pt-submit">' + t('ts.submit') + '</button></div>' : '');
    var toReview = state.ptime.filter(function (x) { return x.status === 'submitted' && managed.some(function (pj) { return pj.id === x.project; }) && x.empId !== u.id; });
    if (managed.length) h += '<h2 class="h2 rep-h2">' + t('pj.review') + '</h2>' + (toReview.length ? '<div class="wcard flush rep-wrap"><table class="list rep-table"><thead><tr><th>' + t('f.name') + '</th><th>' + t('set.date') + '</th><th>' + t('pj.project') + '</th><th>' + t('pj.pkg') + '</th><th>' + t('pj.hours') + '</th><th>' + t('set.note') + '</th><th></th></tr></thead><tbody>' + toReview.map(function (x) {
      return '<tr><td>' + esc(emName(x.empId)) + '</td><td>' + fmtNum(x.date) + '</td><td>' + esc((project(x.project) || {}).name || '') + '</td><td>' + esc(x.pkg || '') + '</td><td>' + x.hours + '</td><td>' + esc(x.note || '') + '</td><td class="nowrap"><button type="button" class="btn sm icon" data-act="pt-ok" data-id="' + esc(x.id) + '" title="' + esc(t('b.approve')) + '">' + icon('check') + '</button><button type="button" class="btn sm outline danger icon" data-act="pt-no" data-id="' + esc(x.id) + '" title="' + esc(t('b.reject')) + '">' + icon('x') + '</button></td></tr>'; }).join('') + '</tbody></table></div>' : '<div class="wcard"><div class="empty">' + t('pj.nothing') + '</div></div>');
    return h;
  }

  /* ================= reports (admins, HR and the "reports" role; scoped by the company picker) ================= */
  var REP_TREE = [
    { g: 'people', items: ['overview', 'headcount', 'movements', 'turnover', 'gender', 'age', 'service', 'leavers', 'emergency', 'custom'] },
    { g: 'timeoff', items: ['tooverview', 'tostatus', 'toreports', 'pending', 'empreport', 'replacement', 'unused', 'bradford', 'allowances', 'dates', 'longterm', 'ledger', 'misuse', 'balances'] },
    { g: 'onboarding', items: ['onoverview', 'ontasks', 'offtasks'] },
    { g: 'other', items: ['assets', 'trainings', 'access'] },
    { g: 'work', items: ['tshours', 'overtime', 'projects', 'shifthours'] }
  ];
  var REPORTS = [].concat.apply([], REP_TREE.map(function (g) { return g.items; }));
  function canReports() { return hasHrTools() || hasCap('reports'); }
  function scopedAll() { return state.employees.filter(inScope); }
  function daysAgo(n) { var d = todayDate(); d.setDate(d.getDate() - n); return iso(d); }
  function monthsBack(n) { var out = [], d = todayDate(); d.setDate(1); for (var i = n - 1; i >= 0; i--) { var x = new Date(d); x.setMonth(d.getMonth() - i); out.push(iso(x).slice(0, 7)); } return out; }
  function headAt(day) { return scopedAll().filter(function (e) { return (e.startDate || '0000') <= day && (e.status !== 'left' || (e.leftDate || '9999') > day); }).length; }
  function ageOf(e) { var pd = state.personal[e.id]; return pd && pd.birthDate ? age(pd.birthDate) : null; }
  function yrsOf(e) { return e.startDate ? (todayDate() - parse(e.startDate)) / (365.25 * 864e5) : null; }
  function band(v, cuts, labels) { if (v == null) return t('rep.unknown'); for (var i = 0; i < cuts.length; i++) if (v < cuts[i]) return labels[i]; return labels[labels.length - 1]; }
  var AGE_CUTS = [18, 26, 35, 45, 55], AGE_L = ['<18', '18–25', '26–34', '35–44', '45–54', '55+'], SVC_CUTS = [1, 2, 5, 10], SVC_L = ['<1', '1–2', '2–5', '5–10', '10+'];
  function countBy(list, fn) { var m = {}; list.forEach(function (x) { var k = fn(x); m[k] = (m[k] || 0) + 1; }); return m; }
  function barsHtml(title, m, order) {
    var keys = order || Object.keys(m).sort(), max = Math.max.apply(null, keys.map(function (k) { return m[k] || 0; }).concat([1]));
    return '<div class="wcard"><div class="wcard-h"><h3>' + title + '</h3></div><div class="wcard-b bars">' + (keys.length ? keys.map(function (k) {
      return '<div class="bar-row"><span class="bar-l">' + esc(k) + '</span><span class="bar"><i style="width:' + Math.round((m[k] || 0) / max * 100) + '%"></i></span><b>' + (m[k] || 0) + '</b></div>'; }).join('') : '<div class="empty">' + t('cal.nobody') + '</div>') + '</div></div>';
  }
  function emName(id) { var e = emp(id); return e ? e.name : id; }
  function spells(list) { return list.length; }
  var CUSTOM_COLS = ['name', 'email', 'company', 'team', 'title', 'location', 'status', 'start', 'manager', 'empNo', 'jobCat', 'role', 'gender', 'nationality', 'age', 'service', 'mobile', 'city'];
  function customVal(e, c) {
    var pd = state.personal[e.id] || {}, m = e.managerId ? emp(e.managerId) : null;
    switch (c) {
      case 'name': return e.name; case 'email': return e.email; case 'company': return companyName(e.companyId); case 'team': return label(e.dept); case 'title': return e.title || '';
      case 'location': return label(e.location); case 'status': return statusName(e.empType || 'full'); case 'start': return fmtNum(e.startDate); case 'manager': return m ? m.name : '';
      case 'empNo': return e.empNo || ''; case 'jobCat': return e.jobCat || ''; case 'role': return t('role.' + (e.role || 'employee')); case 'gender': return pd.gender ? t('gen.' + pd.gender) : '';
      case 'nationality': return pd.nationality ? t('c.' + pd.nationality) : ''; case 'age': var a = ageOf(e); return a == null ? '' : a; case 'service': var y = yrsOf(e); return y == null ? '' : Math.floor(y * 10) / 10;
      case 'mobile': return pd.mobile || ''; case 'city': return pd.city || '';
    }
    if (c.indexOf('cf:') === 0) { var v = ((e.custom || {})[c.slice(3)]); if (v == null) v = ((pd.custom || {})[c.slice(3)]); return v == null ? '' : v; }
    return '';
  }
  function customColName(c) { if (c.indexOf('cf:') === 0) { var cf = (orgCfg.customFields || []).filter(function (z) { return z.id === c.slice(3); })[0]; return cf ? cf.name : c; } return t('rcol.' + c); }
  function reportData(kind) {
    var today = todayIso(), y = curYear(), emps = activeEmps().slice().sort(function (a, b) { return a.name.localeCompare(b.name); }), lim = activeLT(), cols = [], rows = [], extra = '', wait = false;
    var LV = state.leaves.filter(function (l) { return inScope(emp(l.empId)); }), REC = state.records.filter(function (r) { return inScope(emp(r.empId)); });
    if (kind === 'headcount') {
      var by = session.repBy || 'team', fn = { team: function (e) { return label(e.dept || '—'); }, location: function (e) { return label(e.location || '—'); }, status: function (e) { return statusName(e.empType || 'full'); },
        company: function (e) { return companyName(e.companyId); }, jobCat: function (e) { return e.jobCat || '—'; }, role: function (e) { return t('role.' + (e.role || 'employee')); } }[by] || function (e) { return label(e.dept || '—'); };
      var m = countBy(emps, fn); cols = [t('rep.group'), t('rep.headcount')]; rows = Object.keys(m).sort().map(function (k) { return [k, m[k]]; });
      extra = '<div class="rep-filters"><select id="rep-by" class="sel">' + ['team', 'location', 'status', 'company', 'jobCat', 'role'].map(function (k) { return opt(k, t('rep.by.' + k), by); }).join('') + '</select></div>' + barsHtml(t('rep.by.' + by), m);
    } else if (kind === 'movements') {
      cols = [t('rep.month'), t('rep.starters'), t('rep.leaversN'), t('rep.headcountEnd')];
      rows = monthsBack(12).map(function (mo) { var st = scopedAll().filter(function (e) { return (e.startDate || '').slice(0, 7) === mo; }).length, lf = scopedAll().filter(function (e) { return e.status === 'left' && (e.leftDate || '').slice(0, 7) === mo; }).length;
        var end = iso(new Date(+mo.slice(0, 4), +mo.slice(5, 7), 0)); return [mo, st, lf, headAt(end > today ? today : end)]; });
    } else if (kind === 'turnover') {
      cols = [t('rep.month'), t('rep.leaversN'), t('rep.avgHead'), t('rep.turnover')];
      rows = monthsBack(12).map(function (mo) { var a0 = mo + '-01', z0 = iso(new Date(+mo.slice(0, 4), +mo.slice(5, 7), 0)); var lf = scopedAll().filter(function (e) { return e.status === 'left' && (e.leftDate || '').slice(0, 7) === mo; }).length, avg = (headAt(a0) + headAt(z0 > today ? today : z0)) / 2;
        return [mo, lf, Math.round(avg * 10) / 10, avg ? Math.round(lf / avg * 1000) / 10 + '%' : '0%']; });
      var start = daysAgo(365), h0 = headAt(start), stay = scopedAll().filter(function (e) { return (e.startDate || '') <= start && (e.status !== 'left' || (e.leftDate || '9999') > today); }).length;
      var lf12 = scopedAll().filter(function (e) { return e.status === 'left' && e.leftDate > start && e.leftDate <= today; }), fy = lf12.filter(function (e) { return e.startDate && (parse(e.leftDate) - parse(e.startDate)) / 864e5 < 365; }).length;
      var avg12 = (h0 + headAt(today)) / 2;
      extra = '<div class="kpis">' + [[t('rep.turn12'), avg12 ? Math.round(lf12.length / avg12 * 1000) / 10 + '%' : '0%'], [t('rep.firstYear'), lf12.length ? Math.round(fy / lf12.length * 1000) / 10 + '%' : '0%'], [t('rep.retention'), h0 ? Math.round(stay / h0 * 1000) / 10 + '%' : '—'], [t('rep.leavers12'), lf12.length]].map(function (c) { return '<div class="kpi"><div class="kpi-v">' + c[1] + '</div><div class="kpi-l">' + c[0] + '</div></div>'; }).join('') + '</div>';
    } else if (kind === 'gender') {
      var gm = countBy(emps, function (e) { var g = (state.personal[e.id] || {}).gender; return g ? t('gen.' + g) : t('rep.unknown'); });
      cols = [t('f.gender'), t('rep.headcount'), '%']; rows = Object.keys(gm).sort().map(function (k) { return [k, gm[k], Math.round(gm[k] / Math.max(1, emps.length) * 100) + '%']; }); extra = barsHtml(t('f.gender'), gm);
    } else if (kind === 'age') {
      var am = countBy(emps, function (e) { return band(ageOf(e), AGE_CUTS, AGE_L); }); extra = barsHtml(t('rep.ageBands'), am, AGE_L.concat(am[t('rep.unknown')] ? [t('rep.unknown')] : []));
      var teams = Array.from(new Set(emps.map(function (e) { return label(e.dept || '—'); }))).sort();
      cols = [t('f.team')].concat(AGE_L, [t('rep.unknown')]); rows = teams.map(function (tm) { var ts = emps.filter(function (e) { return label(e.dept || '—') === tm; }); return [tm].concat(AGE_L.concat([t('rep.unknown')]).map(function (bl) { return ts.filter(function (e) { return band(ageOf(e), AGE_CUTS, AGE_L) === bl; }).length; })); });
    } else if (kind === 'service') {
      var sm = countBy(emps, function (e) { return band(yrsOf(e), SVC_CUTS, SVC_L); }); extra = barsHtml(t('rep.svcBands'), sm, SVC_L);
      cols = [t('f.name'), t('cos.company'), t('f.start'), t('rep.years')]; rows = emps.map(function (e) { var yy = yrsOf(e); return [e.name, companyName(e.companyId), fmtNum(e.startDate), yy == null ? '' : Math.floor(yy * 10) / 10]; });
    } else if (kind === 'leavers') {
      cols = [t('f.name'), t('cos.company'), t('f.team'), t('f.title'), t('f.start'), t('f.leftDate'), t('f.leftReason'), t('rep.type')];
      rows = scopedAll().filter(function (e) { return e.status === 'left'; }).sort(function (a, b) { return (b.leftDate || '') < (a.leftDate || '') ? -1 : 1; })
        .map(function (e) { return [e.name, companyName(e.companyId), label(e.dept), e.title || '', fmtNum(e.startDate), fmtNum(e.leftDate), e.leftReason ? reasonName(e.leftReason) : '', e.leftReason ? t('lr.' + reasonGroup(e.leftReason)) : '']; });
    } else if (kind === 'emergency') {
      cols = [t('f.name'), t('rc.f.name'), t('rc.f.relation'), t('rc.f.phone'), t('rc.f.phone2'), t('rc.f.email')];
      rows = REC.filter(function (r) { return r.kind === 'emergency'; }).sort(function (a, b) { return emName(a.empId).localeCompare(emName(b.empId)); }).map(function (r) { var d = r.data || {}; return [emName(r.empId), d.name || '', d.relation || '', d.phone || '', d.phone2 || '', d.email || '']; });
    } else if (kind === 'custom') {
      var cc = Array.isArray(session.repCols) && session.repCols.length ? session.repCols : ['name', 'company', 'team', 'title', 'start'];
      cols = cc.map(customColName); rows = emps.map(function (e) { return cc.map(function (c) { return customVal(e, c); }); });
      var all = CUSTOM_COLS.concat((orgCfg.customFields || []).filter(function (c) { return c.section !== 'child'; }).map(function (c) { return 'cf:' + c.id; }));
      extra = '<details class="rep-cols"><summary>' + t('rep.columns') + '</summary><div class="cks">' + all.map(function (c) { return '<label class="cb"><input type="checkbox" data-repcol="' + esc(c) + '"' + (cc.indexOf(c) >= 0 ? ' checked' : '') + '> ' + esc(customColName(c)) + '</label>'; }).join('') + '</div></details>';
    } else if (kind === 'tooverview') {
      var yr = session.repYear || y; cols = [t('to.policy')].concat([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(function (m2) { return t('mon.' + m2).slice(0, 3); }), [t('rep.total')]);
      rows = activeLT().map(function (tp) { var per = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(function (m2) { var a1 = yr + '-' + p2(m2) + '-01', z1 = iso(new Date(yr, m2, 0)); return LV.filter(function (l) { return l.type === tp.id && l.status === 'approved' && l.to >= a1 && l.from <= z1; }).reduce(function (sum, l) { return sum + (l.from >= a1 && l.to <= z1 ? l.days : workdays(l.from > a1 ? l.from : a1, l.to < z1 ? l.to : z1, emp(l.empId), l.type)); }, 0); });
        return [ltName(tp.id)].concat(per, [per.reduce(function (q, v) { return q + v; }, 0)]); }).filter(function (r) { return r[r.length - 1] > 0; });
      extra = yearPicker(yr);
    } else if (kind === 'tostatus') {
      var w0 = iso(weekStart(new Date())), w1 = addDays(w0, 13);
      cols = [t('f.name'), t('cos.company'), t('to.policy'), t('to.dates'), t('rep.days'), t('to.status')];
      rows = LV.filter(function (l) { return (l.status === 'approved' || l.status === 'pending') && l.to >= today && l.from <= w1; }).sort(function (a, b) { return a.from < b.from ? -1 : 1; }).map(function (l) { return [emName(l.empId), companyName(l.companyId), leaveLook(l).name, numRange(l), l.days, t('ls.' + l.status)]; });
    } else if (kind === 'toreports') {
      var f = session.led || {}, from = f.from || (y + '-01-01'), to = f.to || (y + '-12-31');
      cols = [t('f.name')].concat(lim.map(function (p) { return ltName(p.id); }), [t('rep.total')]);
      rows = emps.map(function (e) { var per = lim.map(function (p) { return LV.filter(function (l) { return l.empId === e.id && l.type === p.id && l.status === 'approved' && l.to >= from && l.from <= to; }).reduce(function (q, l) { return q + (l.from >= from && l.to <= to ? l.days : workdays(l.from > from ? l.from : from, l.to < to ? l.to : to, e, l.type)); }, 0); }); return [e.name].concat(per, [per.reduce(function (q, v) { return q + v; }, 0)]); });
      extra = rangePicker(from, to);
    } else if (kind === 'empreport') {
      var pick = emp(session.repEmp) && inScope(emp(session.repEmp)) ? emp(session.repEmp) : emps[0];
      extra = '<div class="rep-filters"><select id="rep-emp" class="sel">' + emps.map(function (e) { return opt(e.id, e.name, pick ? pick.id : ''); }).join('') + '</select></div>';
      if (pick) { var er = empReportData(pick); cols = er.cols; rows = er.rows; extra += er.head; }
    } else if (kind === 'replacement') {
      cols = [t('f.name'), t('to.policy'), t('to.dates'), t('req.replacement'), t('to.status')];
      rows = LV.filter(function (l) { return l.replacement; }).sort(function (a, b) { return a.from < b.from ? 1 : -1; }).map(function (l) { return [emName(l.empId), ltName(l.type), numRange(l), emName(l.replacement), t('ls.' + l.status)]; });
    } else if (kind === 'unused') {
      cols = [t('f.name'), t('to.policy'), t('rep.allowance'), t('rep.used'), t('rep.pendingD'), t('rep.leftD')]; rows = [];
      emps.forEach(function (e) { lim.filter(function (p) { return p.allow != null && eligible(e, p.id); }).forEach(function (p) { var bl = balance(e.id, p.id); if (bl.left > 0) rows.push([e.name, ltName(p.id), bl.allow, bl.used, bl.pending, bl.left]); }); });
      rows.sort(function (a, b) { return b[5] - a[5]; });
    } else if (kind === 'bradford') {
      var pol = session.repPol || 'sick', since = daysAgo(364);
      cols = [t('f.name'), t('rep.spells'), t('rep.daysD'), t('rep.bradford')];
      rows = emps.map(function (e) { var ls = LV.filter(function (l) { return l.empId === e.id && l.type === pol && l.status === 'approved' && l.to >= since; }), dd = ls.reduce(function (q, l) { return q + l.days; }, 0); return [e.name, ls.length, dd, ls.length * ls.length * dd]; }).filter(function (r) { return r[1] > 0; }).sort(function (a, b) { return b[3] - a[3]; });
      extra = '<div class="rep-filters"><select id="rep-pol" class="sel">' + LT.map(function (x) { return opt(x.id, ltName(x.id), pol); }).join('') + '</select></div><div class="muted sub">' + t('rep.bradfordSub') + '</div>';
    } else if (kind === 'allowances') {
      cols = [t('f.name'), t('to.policy'), t('rep.standard'), t('rep.individual')]; rows = [];
      emps.forEach(function (e) { Object.keys(e.allow || {}).forEach(function (k) { if (ltOf(k)) rows.push([e.name, ltName(k), ltOf(k).allow == null ? '∞' : ltOf(k).allow, e.allow[k]]); }); });
    } else if (kind === 'dates') {
      cols = [t('f.name'), t('cos.company'), t('rep.event'), t('set.date'), t('rep.when')];
      rows = celebrations(90).map(function (c) { return [c.e.name, companyName(c.e.companyId), c.kind === 'bday' ? t('cal.bday') : t('cal.anniv') + ' · ' + plural(c.years, 'dur.y', 'dur.ys'), fmtNum(iso(c.date)), whenLabel(c.diff)]; });
    } else if (kind === 'longterm') {
      var minL = +session.repLong || 20;
      cols = [t('f.name'), t('to.policy'), t('to.dates'), t('rep.calDays'), t('to.status')];
      rows = LV.filter(function (l) { return l.status === 'approved' && l.to >= today && (parse(l.to) - parse(l.from)) / 864e5 + 1 >= minL; }).map(function (l) { return [emName(l.empId), leaveLook(l).name, numRange(l), (parse(l.to) - parse(l.from)) / 864e5 + 1, t('ls.' + l.status)]; });
      extra = '<div class="rep-filters"><label class="rb-line">' + t('rep.longMin') + ' <input type="number" id="rep-long" class="num-in" min="1" value="' + minL + '"></label></div>';
    } else if (kind === 'ledger') {
      var f2 = session.led || {}, from2 = f2.from || (y + '-01-01'), to2 = f2.to || (y + '-12-31');
      cols = [t('f.name'), t('cos.company'), t('to.policy'), t('set.from'), t('set.to'), t('rep.days'), t('to.status'), t('rep.decidedBy'), t('rep.requested')];
      rows = LV.filter(function (l) { return l.to >= from2 && l.from <= to2 && (!f2.type || l.type === f2.type) && (!f2.status || l.status === f2.status); }).sort(function (a, b) { return a.from < b.from ? -1 : 1; })
        .map(function (l) { var dby = l.decidedBy ? emp(l.decidedBy) : null; return [emName(l.empId), companyName(l.companyId), ltName(l.type), fmtNum(l.from), fmtNum(l.to), l.days, t('ls.' + l.status), dby ? dby.name : (l.decidedBy || (l.status === 'approved' ? t('rep.auto') : '')), fmtNum(l.created)]; });
      extra = rangePicker(from2, to2) + '<div class="rep-filters">' + fld(t('to.policy'), '<select id="led-type">' + opt('', t('to.allPolicies'), f2.type || '') + LT.map(function (x) { return opt(x.id, ltName(x.id), f2.type || ''); }).join('') + '</select>') +
        fld(t('to.status'), '<select id="led-status">' + opt('', t('to.allStatuses'), f2.status || '') + ['pending', 'approved', 'rejected', 'cancelled'].map(function (x) { return opt(x, t('ls.' + x), f2.status || ''); }).join('') + '</select>') + '</div>';
    } else if (kind === 'misuse') {
      var pol2 = session.repPol || 'sick', since2 = daysAgo(364);
      cols = [t('f.name'), t('rep.occasions'), t('rep.dates')];
      rows = emps.map(function (e) {
        var hits = LV.filter(function (l) { if (l.empId !== e.id || l.type !== pol2 || l.status !== 'approved' || l.to < since2) return false;
          var before = addDays(l.from, -1), after = addDays(l.to, 1); return !isWorkday(before, e) || !isWorkday(after, e) || LV.some(function (o) { return o.empId === e.id && o.id !== l.id && o.status === 'approved' && (o.to === before || o.from === after); }); });
        return [e.name, hits.length, hits.map(numRange).join(', ')];
      }).filter(function (r) { return r[1] > 0; }).sort(function (a, b) { return b[1] - a[1]; });
      extra = '<div class="rep-filters"><select id="rep-pol" class="sel">' + LT.map(function (x) { return opt(x.id, ltName(x.id), pol2); }).join('') + '</select></div><div class="muted sub">' + t('rep.misuseSub') + '</div>';
    } else if (kind === 'balances') {
      var yr2 = session.repYear || y;
      cols = [t('f.name'), t('cos.company'), t('f.team')].concat(lim.map(function (p) { return ltName(p.id) + (p.allow != null ? ' (' + t('rep.left') + ')' : ' (' + t('rep.used') + ')'); }));
      rows = emps.map(function (e) { return [e.name, companyName(e.companyId), label(e.dept)].concat(lim.map(function (p) { if (!eligible(e, p.id)) return '—'; var bl = balance(e.id, p.id, yr2); return bl.allow != null ? bl.left + ' / ' + bl.allow : bl.used; })); });
      extra = yearPicker(yr2);
    } else if (kind === 'pending') {
      cols = [t('f.name'), t('cos.company'), t('to.policy'), t('to.dates'), t('rep.days'), t('rep.requested')];
      rows = LV.filter(function (l) { return l.status === 'pending'; }).sort(function (a, b) { return a.from < b.from ? -1 : 1; }).map(function (l) { return [emName(l.empId), companyName(l.companyId), ltName(l.type), numRange(l), l.days, fmtNum(l.created)]; });
    } else if (kind === 'onoverview') {
      cols = [t('f.name'), t('rep.kindCol'), t('rep.tasksN'), t('rep.doneN'), t('rep.overdue')]; rows = [];
      emps.concat(scopedAll().filter(function (e) { return e.status === 'left'; })).forEach(function (e) { ['on', 'off'].forEach(function (kd) { if (!flowOn(kd, e.companyId)) return; var ks = state.tasks.filter(function (k) { return k.empId === e.id && k.kind === kd; }); if (ks.length) rows.push([e.name, t('ob.kind.' + kd), ks.length, ks.filter(function (k) { return k.done; }).length, ks.filter(function (k) { return !k.done && k.due && k.due < today; }).length]); }); });
    } else if (kind === 'ontasks' || kind === 'offtasks') {
      var kd2 = kind === 'ontasks' ? 'on' : 'off';
      cols = [t('f.name'), t('ob.task'), t('obx.category'), t('obx.who'), t('rep.due'), t('to.status')];
      rows = state.tasks.filter(function (k) { return k.kind === kd2 && inScope(emp(k.empId)) && flowOn(kd2, (emp(k.empId) || {}).companyId); }).sort(function (a, b) { return (a.due || '') < (b.due || '') ? -1 : 1; }).map(function (k) { return [emName(k.empId), k.title, k.cat || '', t('ob.who.' + k.who), fmtNum(k.due), k.done ? t('rep.done') : (k.due && k.due < today ? t('rep.overdueS') : t('rep.open'))]; });
    } else if (kind === 'assets') {
      cols = [t('f.name'), t('rc.f.category'), t('rc.f.description'), t('rc.f.serial'), t('rc.f.loaned'), t('rc.f.returned')];
      rows = REC.filter(function (r) { return r.kind === 'asset'; }).sort(function (a, b) { return emName(a.empId).localeCompare(emName(b.empId)); }).map(function (r) { var d = r.data || {}; return [emName(r.empId), d.category || '', d.description || '', d.serial || '', fmtNum(d.loaned), fmtNum(d.returned)]; });
    } else if (kind === 'trainings') {
      cols = [t('f.name'), t('rc.f.name'), t('rc.f.date'), t('rc.f.expires'), t('rc.f.cost'), t('to.status')];
      rows = REC.filter(function (r) { return r.kind === 'training'; }).sort(function (a, b) { return ((a.data || {}).expires || '9') < ((b.data || {}).expires || '9') ? -1 : 1; }).map(function (r) { var d = r.data || {}; return [emName(r.empId), d.name || '', fmtNum(d.date), fmtNum(d.expires), d.cost == null ? '' : d.cost, d.expires ? (d.expires < today ? t('rc.expired') : d.expires <= addDays(today, 30) ? t('rep.expiring') : t('rep.valid')) : '']; });
    } else if (kind === 'tshours') {
      var Pr = tsPeriodOf(session.repDay || todayIso()); wait = !modReady(Pr.from);
      cols = [t('f.name'), t('cos.company'), t('ts.totalWorked'), t('ts.contract'), t('ts.diff'), t('ts.overtime'), t('to.status')];
      rows = emps.filter(function (e) { return e.tgroup && subOn('timesheets', e.companyId); }).map(function (e) { var R = calcSheet(e, Pr.from, Pr.to); return [e.name, companyName(e.companyId), minsToH(R.worked), minsToH(R.contract), minsToH(R.diff), minsToH(R.ot), t('ts.st.' + tsStatus(e, Pr.from))]; });
      extra = '<div class="rep-filters"><div class="sc-pnav"><button class="btn icon outline" data-act="rep-tsprev">' + icon('left') + '</button><span class="sc-range">' + fmtNum(Pr.from) + ' – ' + fmtNum(Pr.to) + '</span><button class="btn icon outline" data-act="rep-tsnext">' + icon('right') + '</button></div></div>';
    } else if (kind === 'overtime') {
      var f3 = session.led || {}, a3 = f3.from || (y + '-01-01'), z3 = f3.to || (y + '-12-31'), catIds = (orgCfg.ts.otCats || []).map(function (c) { return c.id; }).concat(['_']);
      var sh3 = state.tsheets.filter(function (x) { return x.status === 'approved' && inScope(emp(x.empId)) && x.to >= a3 && x.from <= z3; });
      var used = catIds.filter(function (c) { return sh3.some(function (x) { return (x.cats || {})[c]; }); });
      cols = [t('f.name'), t('ts.periods'), t('ts.overtime')].concat(used.map(catName), [t('ts.toilShort')]);
      var byE = {}; sh3.forEach(function (x) { var b0 = byE[x.empId] = byE[x.empId] || { n: 0, ot: 0, cats: {}, toil: 0 }; b0.n++; b0.ot += +x.ot || 0; b0.toil += +x.toil || 0; Object.keys(x.cats || {}).forEach(function (c) { b0.cats[c] = (b0.cats[c] || 0) + x.cats[c]; }); });
      rows = Object.keys(byE).map(function (eid) { var b0 = byE[eid]; return [emName(eid), b0.n, minsToH(b0.ot)].concat(used.map(function (c) { return minsToH(b0.cats[c] || 0); }), [Math.round(b0.toil * 100) / 100]); }).sort(function (a, b) { return b[2] - a[2]; });
      extra = rangePicker(a3, z3) + '<div class="muted sub">' + t('ot.repSub') + '</div>';
    } else if (kind === 'projects') {
      var f4 = session.led || {}, a4 = f4.from || (y + '-01-01'), z4 = f4.to || (y + '-12-31'), agg = {}; wait = !modReady(a4);
      state.ptime.filter(function (x) { return (x.status === 'approved' || x.status === 'submitted') && inScope(emp(x.empId)) && x.date >= a4 && x.date <= z4; }).forEach(function (x) { var k = x.project + '|' + (x.pkg || '') + '|' + x.empId; var g0 = agg[k] = agg[k] || { h: 0, ap: 0 }; g0.h += +x.hours; if (x.status === 'approved') g0.ap += +x.hours; });
      cols = [t('pj.project'), t('pj.pkg'), t('f.name'), t('pj.hours'), t('pj.approvedH')];
      rows = Object.keys(agg).map(function (k) { var q = k.split('|'); return [(project(q[0]) || {}).name || q[0], q[1], emName(q[2]), Math.round(agg[k].h * 100) / 100, Math.round(agg[k].ap * 100) / 100]; }).sort(function (a, b) { return (a[0] + a[1]).localeCompare(b[0] + b[1]); });
      extra = rangePicker(a4, z4);
    } else if (kind === 'shifthours') {
      var f5 = session.led || {}, a5 = f5.from || iso(new Date(y, today.slice(5, 7) - 1, 1)), z5 = f5.to || iso(new Date(y, +today.slice(5, 7), 0)), agg5 = {}; wait = !modReady(a5);
      state.shifts.filter(function (x) { return x.published && x.date >= a5 && x.date <= z5; }).forEach(function (x) {
        var takers = x.empId ? [x.empId] : (x.takers || []); takers.forEach(function (eid) { if (!inScope(emp(eid))) return; var g1 = agg5[eid] = agg5[eid] || { n: 0, m: 0, night: 0, wk: 0 }, mins = shiftMins(x); g1.n++; g1.m += mins; g1.night += nightMins(x); if (isWeekend(parse(x.date).getDay())) g1.wk += mins; }); });
      cols = [t('f.name'), t('sch.scheduledShifts'), t('sch.scheduledHours'), t('sch.nightHours'), t('sch.weekendHours')];
      rows = Object.keys(agg5).map(function (eid) { var g1 = agg5[eid]; return [emName(eid), g1.n, minsToH(g1.m), minsToH(g1.night), minsToH(g1.wk)]; }).sort(function (a, b) { return b[2] - a[2]; });
      extra = rangePicker(a5, z5);
    } else if (kind === 'access') {
      cols = [t('f.name'), t('f.workEmail'), t('rep.when'), t('rep.device')];
      rows = (state.logins || []).filter(function (x) { var e = emp(x.email); return !e || inScope(e); }).map(function (x) { return [emName(x.email), x.email, (x.at || '').replace('T', ' ').slice(0, 16), x.ua || '']; });
      if (!isAdmin()) extra = '<div class="muted sub">' + t('rep.accessAdmins') + '</div>';
    }
    return { cols: cols, rows: wait ? [] : rows, extra: extra, wait: wait };
  }
  function yearPicker(v) { return '<div class="rep-filters"><select id="rep-year" class="sel">' + [curYear() - 2, curYear() - 1, curYear(), curYear() + 1].map(function (x) { return opt(x, x, v); }).join('') + '</select></div>'; }
  function rangePicker(from, to) { return '<div class="rep-filters">' + fld(t('set.from'), '<input type="date" id="led-from" class="w-date" value="' + esc(from) + '">') + fld(t('set.to'), '<input type="date" id="led-to" class="w-date" value="' + esc(to) + '">') + '</div>'; }
  // one person: balances per policy, then their requests (used on the profile "Reports" tab and in Employee reports)
  function empReportData(e) {
    var lim = activeLT().filter(function (p) { return eligible(e, p.id); });
    var head = '<div class="wcard flush rep-wrap"><table class="list rep-table"><thead><tr><th>' + t('to.policy') + '</th><th>' + t('rep.allowance') + '</th><th>' + t('rep.used') + '</th><th>' + t('rep.pendingD') + '</th><th>' + t('rep.leftD') + '</th></tr></thead><tbody>' +
      lim.map(function (p) { var b = balance(e.id, p.id); return '<tr><td>' + esc(ltName(p.id)) + '</td><td>' + (b.allow == null ? '∞' : b.allow) + '</td><td>' + b.used + '</td><td>' + b.pending + '</td><td>' + (b.left == null ? '—' : b.left) + '</td></tr>'; }).join('') + '</tbody></table></div>';
    var cols = [t('to.policy'), t('to.dates'), t('rep.days'), t('to.status'), t('rep.requested')];
    var rows = state.leaves.filter(function (l) { return l.empId === e.id; }).sort(function (a, b) { return a.from < b.from ? 1 : -1; }).map(function (l) { return [ltName(l.type), numRange(l), l.days, t('ls.' + l.status), fmtNum(l.created)]; });
    return { head: head, cols: cols, rows: rows };
  }
  function profReportsTab(e) {
    var r = empReportData(e);
    return '<div class="to-head"><h1>' + t('prof.reports') + '</h1></div>' + r.head + '<h2 class="h2 rep-h2">' + t('to.history') + '</h2>' + (r.rows.length ? '<div class="wcard flush rep-wrap"><table class="list rep-table"><thead><tr>' + r.cols.map(function (c) { return '<th>' + esc(c) + '</th>'; }).join('') + '</tr></thead><tbody>' +
      r.rows.map(function (row) { return '<tr>' + row.map(function (c) { return '<td>' + esc(c) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div>' : '<div class="wcard"><div class="empty">' + t('rep.empty') + '</div></div>');
  }
  function overviewStats() {
    var y = curYear(), jan1 = y + '-01-01', today = todayIso(), act = activeEmps(), all = scopedAll();
    var left = all.filter(function (e) { return e.status === 'left' && e.leftDate; });
    var atJan1 = all.filter(function (e) { return (e.startDate || '') < jan1 && (e.status !== 'left' || (e.leftDate || '9999') >= jan1); }).length;
    var leftYear = left.filter(function (e) { return e.leftDate >= jan1 && e.leftDate <= today; }).length, avgHead = (atJan1 + act.length) / 2;
    var ages = act.map(ageOf).filter(function (x) { return x != null; }), svc = act.map(yrsOf).filter(function (x) { return x != null; });
    var avg = function (a) { return a.length ? a.reduce(function (s2, x) { return s2 + x; }, 0) / a.length : null; };
    return { head: act.length, hired30: act.filter(function (e) { return (e.startDate || '') > daysAgo(30) && e.startDate <= today; }).length,
      left30: left.filter(function (e) { return e.leftDate > daysAgo(30) && e.leftDate <= today; }).length, leftYear: leftYear,
      turnover: avgHead ? Math.round(leftYear / avgHead * 1000) / 10 : 0, age: avg(ages), service: avg(svc), out: outOn(today).length,
      pending: state.leaves.filter(function (l) { return l.status === 'pending' && inScope(emp(l.empId)); }).length };
  }
  function vReports() {
    var kind = REPORTS.indexOf(session.rep) >= 0 ? session.rep : 'overview';
    var need = { onoverview: ['onboard', 'offboard'], ontasks: ['onboard'], offtasks: ['offboard'], tshours: ['timesheets'], overtime: ['timesheets'], projects: ['timesheets'], shifthours: ['shifts'] };   // reports of a module show only where it is on
    var tree = REP_TREE.map(function (g) { return { g: g.g, items: g.items.filter(function (k) { return !need[k] || need[k].some(modHere); }) }; }).filter(function (g) { return g.items.length; });
    if (need[kind] && !need[kind].some(modHere)) kind = 'overview';
    var nav = tree.map(function (g) { return '<div class="sn-g"><div class="sn-gt">' + t('rg.' + g.g) + '</div>' + g.items.map(function (k) { return '<a data-rep="' + k + '" class="' + (k === kind ? 'on' : '') + '">' + t('rep.' + k) + '</a>'; }).join('') + '</div>'; }).join('');
    var pick = '<select id="rep-page" class="set-pick">' + tree.map(function (g) { return '<optgroup label="' + esc(t('rg.' + g.g)) + '">' + g.items.map(function (k) { return opt(k, t('rep.' + k), kind); }).join('') + '</optgroup>'; }).join('') + '</select>';
    var body = '';
    if (kind === 'overview') {
      var st = overviewStats(), num = function (v, unit) { return v == null ? '—' : (Math.round(v * 10) / 10) + (unit || ''); };
      var cards = [['rep.headcount', st.head], ['rep.hired30', st.hired30], ['rep.left30', st.left30], ['rep.turnover', st.turnover + '%', t('rep.turnoverSub', { n: st.leftYear })],
        ['rep.avgAge', num(st.age)], ['rep.avgService', num(st.service, ' ' + t('rep.yrs'))], ['rep.outToday', st.out], ['rep.awaiting', st.pending]];
      body = '<div class="kpis">' + cards.map(function (c) { return '<div class="kpi"><div class="kpi-v">' + c[1] + '</div><div class="kpi-l">' + t(c[0]) + '</div>' + (c[2] ? '<div class="kpi-s">' + c[2] + '</div>' : '') + '</div>'; }).join('') + '</div>' +
        barsHtml(t('rep.byTeam'), countBy(activeEmps(), function (e) { return (curCompany() ? '' : companyName(e.companyId) + ' · ') + label(e.dept || '—'); }));
    } else {
      var r = reportData(kind);
      if (r.wait) body = r.extra + loadingHtml();
      else body = r.extra + '<div class="muted rep-count">' + t('rep.rows', { n: r.rows.length }) + '</div>' + (r.rows.length ? '<div class="wcard flush rep-wrap"><table class="list rep-table"><thead><tr>' + r.cols.map(function (c) { return '<th>' + esc(c) + '</th>'; }).join('') + '</tr></thead><tbody>' +
        r.rows.map(function (row) { return '<tr>' + row.map(function (c) { return '<td>' + esc(c) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div>' : '<div class="wcard"><div class="empty">' + t('rep.empty') + '</div></div>');
    }
    return '<div class="co-head"><h1>' + t('nav.reports') + '</h1>' + (kind !== 'overview' ? '<button class="btn outline" data-act="rep-export">' + icon('download') + t('rep.export') + '</button>' : '') + '</div>' +
      '<div class="set-layout"><nav class="set-nav">' + nav + '</nav><section class="set-body">' + pick + '<h2 class="set-title">' + t('rep.' + kind) + '</h2>' + body + '</section></div>';
  }
  // Excel-friendly export: UTF-16 text with tabs opens in Excel with columns and Georgian letters intact, whatever the regional settings
  // calendar file for Outlook / Google Calendar: visible approved leave, plus holidays, birthdays and anniversaries per the feed settings
  function exportIcs() {
    var c = orgCfg.cal || {}, from = addDays(todayIso(), -31), to = addDays(todayIso(), 366), ev = [], stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
    var d8 = function (sd) { return sd.replace(/-/g, ''); }, esc2 = function (v) { return String(v).replace(/[\\;,]/g, function (m) { return '\\' + m; }).replace(/\n/g, ' '); };
    state.leaves.forEach(function (l) { var e = emp(l.empId); if (l.status !== 'approved' || !e || !inScope(e) || l.to < from || l.from > to) return; if (polX(l.type).showCal === false && !seesType(l)) return; ev.push([l.from, addDays(l.to, 1), e.name + ' — ' + leaveLook(l).name, 'leave-' + l.id]); });
    if (c.feedHol !== false) { for (var y = +from.slice(0, 4); y <= +to.slice(0, 4); y++) (orgCfg.extraHol || []).forEach(function (h, i) { var dt = h.yearly ? y + h.date.slice(4) : h.date; if (dt >= from && dt <= to && (h.yearly || dt.slice(0, 4) === String(y))) ev.push([dt, addDays(dt, 1), h.name, 'hol-' + i + '-' + y]); }); }
    activeEmps().forEach(function (e) {
      for (var y2 = +from.slice(0, 4); y2 <= +to.slice(0, 4); y2++) {
        if (c.feedBday !== false && e.birthday && bdayVisible(e)) { var bd = y2 + '-' + e.birthday; if (bd >= from && bd <= to) ev.push([bd, addDays(bd, 1), t('cal.bday') + ': ' + e.name, 'bd-' + e.id + '-' + y2]); }
        if (c.feedAnniv !== false && e.startDate && y2 > +e.startDate.slice(0, 4)) { var ad = y2 + e.startDate.slice(4); if (ad >= from && ad <= to) ev.push([ad, addDays(ad, 1), t('cal.anniv') + ': ' + e.name, 'an-' + e.id + '-' + y2]); }
      }
    });
    var lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//HR Platform//Calendar//EN', 'CALSCALE:GREGORIAN'];
    ev.forEach(function (x) { lines.push('BEGIN:VEVENT', 'UID:' + x[3] + '@hr-platform', 'DTSTAMP:' + stamp, 'DTSTART;VALUE=DATE:' + d8(x[0]), 'DTEND;VALUE=DATE:' + d8(x[1]), 'SUMMARY:' + esc2(x[2]), 'TRANSP:TRANSPARENT', 'END:VEVENT'); });
    lines.push('END:VCALENDAR');
    var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([lines.join('\r\n')], { type: 'text/calendar;charset=utf-8' })); a.download = 'calendar.ics'; document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  function downloadTable(name, cols, rows) {
    var cell = function (v) { return String(v == null ? '' : v).replace(/[\t\r\n]+/g, ' '); };
    var txt = [cols].concat(rows).map(function (row) { return row.map(cell).join('\t'); }).join('\r\n');
    var buf = new Uint8Array(2 + txt.length * 2); buf[0] = 0xFF; buf[1] = 0xFE;
    for (var i = 0; i < txt.length; i++) { var c = txt.charCodeAt(i); buf[2 + i * 2] = c & 255; buf[3 + i * 2] = c >> 8; }
    var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([buf], { type: 'text/csv;charset=utf-16le' }));
    a.download = name.replace(/[\\/:*?"<>|]+/g, '') + ' ' + todayIso() + '.csv'; document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  function exportReport() {
    var kind = REPORTS.indexOf(session.rep) >= 0 ? session.rep : 'overview'; if (kind === 'overview') return;
    var r = reportData(kind); downloadTable(t('rep.' + kind), r.cols, r.rows);
  }
  /* Settings, laid out like Sage HR: groups in a side menu, one page each (a picker on phones). */
  var SET_TREE = [
    { g: 'general', pages: ['general'] },
    { g: 'timeoff', pages: ['policies', 'allowances', 'approvers'] },
    { g: 'calendar', pages: ['calgen', 'holgroups', 'holidays', 'workdays', 'blackout'] },
    { g: 'employee', pages: ['teams', 'orgchart', 'positions', 'jobcats', 'locations', 'customfields', 'diversity', 'reasons', 'statuses', 'languages', 'massedit'] },
    { g: 'onboarding', pages: ['ontasks', 'oncats', 'onflows', 'onautos'] },
    { g: 'offboarding', pages: ['offtasks', 'offcats', 'offflows'] },
    { g: 'announcements', pages: ['angeneral', 'antopics'] },
    { g: 'permissions', pages: ['pglobal', 'proles', 'pmatrix', 'padmins', 'pemployees'] },
    { g: 'security', pages: ['security'] },
    { g: 'recipes', pages: ['recipes'] },
    { g: 'subscription', pages: ['subscription'] },
    { g: 'scheduling', pages: ['schgeneral', 'schgroups', 'schareas', 'schtemplates'] },
    { g: 'timesheets', pages: ['tsgeneral', 'tsgroups', 'tsovertime', 'tscats', 'tszones', 'tsprojects'] }
  ];
  var SET_PAGES = { general: setGeneral, policies: setPolicies, allowances: setAllowances, approvers: setApprovers, calgen: setCalGeneral, holgroups: setHolGroups,
    holidays: setHolidays, workdays: setWorkdays, blackout: setBlackout, security: setSecurity,
    teams: setTeams, orgchart: setOrgChart, positions: function () { return nameListPage('positions', 'title', 'sx.posSub'); }, jobcats: function () { return nameListPage('jobCats', 'jobCat', 'sx.jobSub'); },
    locations: function () { return nameListPage('locations', 'location', 'sx.locSub'); }, customfields: setCustomFields, diversity: function () { return nameListPage('diversity', null, 'sx.divSub'); },
    reasons: setReasons, statuses: setStatuses, languages: setLanguages, massedit: setMassEdit,
    pglobal: setPermGlobal, proles: setPermRoles, pmatrix: setPermMatrix, padmins: setPermAdmins, pemployees: setPermEmployees,
    angeneral: setAnGeneral, antopics: setAnTopics, recipes: setRecipes,
    subscription: setSubscription, schgeneral: setSchGeneral, schgroups: setSchGroups, schareas: setSchAreas, schtemplates: setSchTemplates,
    tsgeneral: setTsGeneral, tsgroups: setTsGroups, tsovertime: setTsOvertime, tscats: setTsCats, tszones: setTsZones, tsprojects: setTsProjects,
    ontasks: function () { return flowTasksPage('onboard'); }, oncats: function () { return flowCatsPage('onboard'); }, onflows: function () { return flowsPage('onboard'); }, onautos: setOnAutos,
    offtasks: function () { return flowTasksPage('offboard'); }, offcats: function () { return flowCatsPage('offboard'); }, offflows: function () { return flowsPage('offboard'); } };
  // the Shift Scheduling and Timesheets settings show once the module is switched on for at least one company
  function setTree() {
    var on = SET_TREE.filter(function (g) { return (g.g !== 'scheduling' || subAny('shifts')) && (g.g !== 'timesheets' || subAny('timesheets'))
      && (g.g !== 'onboarding' || subAny('onboard')) && (g.g !== 'offboarding' || subAny('offboard')); });
    return isAdmin() ? on : on.map(function (g) { return { g: g.g, pages: g.pages.filter(function (pg) { return PEOPLE_PAGES.indexOf(pg) < 0; }) }; }).filter(function (g) { return g.pages.length; });
  }
  function vSettings() {
    var tree = setTree(), allowed = [].concat.apply([], tree.map(function (g) { return g.pages; }));
    var cur = SET_PAGES[session.setPage] && allowed.indexOf(session.setPage) >= 0 ? session.setPage : 'general';
    var nav = tree.map(function (grp) {
      return '<div class="sn-g"><div class="sn-gt">' + t('sg.' + grp.g) + '</div>' + grp.pages.map(function (pg) {
        return '<a data-setpage="' + pg + '" class="' + (pg === cur ? 'on' : '') + '">' + t('sp.' + pg) + '</a>'; }).join('') + '</div>';
    }).join('');
    var pick = '<select id="set-page" class="set-pick">' + tree.map(function (grp) {
      return '<optgroup label="' + esc(t('sg.' + grp.g)) + '">' + grp.pages.map(function (pg) { return opt(pg, t('sp.' + pg), cur); }).join('') + '</optgroup>'; }).join('') + '</select>';
    return '<div class="co-head"><h1>' + t('nav.settings') + '</h1></div><div class="set-layout"><nav class="set-nav"><input type="search" id="set-q" class="set-q" autocomplete="off" placeholder="' + esc(t('set.search')) + '" aria-label="' + esc(t('set.search')) + '">' + nav + '<div class="empty set-none" hidden>' + t('set.searchNone') + '</div></nav><section class="set-body">' + pick +
      '<h2 class="set-title">' + t('sp.' + cur) + '</h2>' + SET_PAGES[cur]() + '</section></div>';
  }
  // finds pages by name (Georgian or English), by group, and from three letters also by the headings and field names on them
  var setWords = null;
  function setFind(q) {
    q = q.trim().toLowerCase(); var nav = document.querySelector('.set-nav'); if (!nav) return;
    if (setWords && setWords._lang !== lang) setWords = null;
    if (q.length >= 3 && !setWords) {
      setWords = { _lang: lang }; Object.keys(SET_PAGES).forEach(function (pg) {
        if (pg === 'massedit') return;
        try { var d = document.createElement('template'); d.innerHTML = SET_PAGES[pg](); setWords[pg] = [].map.call(d.content.querySelectorAll('h3, th, .fld > label, .set-sec > .sub, .sub'), function (x) { return x.textContent; }).join(' ').toLowerCase(); } catch (e) { setWords[pg] = ''; }
      });
    }
    var any = false;
    [].forEach.call(nav.querySelectorAll('.sn-g'), function (g) {
      var gHit = !!q && g.querySelector('.sn-gt').textContent.toLowerCase().indexOf(q) >= 0, seen = false;
      [].forEach.call(g.querySelectorAll('a'), function (a) {
        var pg = a.getAttribute('data-setpage'), names = [I18N.en['sp.' + pg], I18N.ka['sp.' + pg]].join(' ').toLowerCase();
        var hit = !q || gHit || names.indexOf(q) >= 0 || (q.length >= 3 && ((setWords || {})[pg] || '').indexOf(q) >= 0);
        a.hidden = !hit; if (hit) { seen = true; any = true; }
      });
      g.hidden = !seen;
    });
    nav.querySelector('.set-none').hidden = any;
  }
  // what is left to do before a module can be used; [text, done, settings page]
  function setupSteps(mod, cid) {
    var inC = function (l) { return (l || []).filter(function (x) { return x.companyId === cid; }); }, ppl = allActive();
    var hasG = function (f, gs) { return ppl.some(function (e) { var v = e[f]; return gs.some(function (g) { return Array.isArray(v) ? v.indexOf(g.id) >= 0 : v === g.id; }); }); };
    if (mod === 'shifts') { var a = inC(orgCfg.sched.groups); return [['su.sGroup', a.length > 0, 'schgroups'], ['su.sMan', hasG('sgManage', a), 'schgroups'], ['su.sMem', hasG('sgroups', a), 'schgroups'], ['su.sTpl', (orgCfg.sched.templates || []).length > 0, 'schtemplates']]; }
    if (mod === 'timesheets') { var b = inC(orgCfg.ts.groups); return [['su.tGroup', b.length > 0, 'tsgroups'], ['su.tMan', hasG('tgManage', b), 'tsgroups'], ['su.tMem', hasG('tgroup', b), 'tsgroups'], ['su.tOt', b.length > 0 && b.every(function (g) { return !!otPolicyForGroup(g.id); }), 'tsovertime']]; }
    var c = mod === 'onboard' ? orgCfg.onboard : orgCfg.offboard, pre = mod === 'onboard' ? 'on' : 'off';
    return [['su.fTasks', (c.tasks || []).length > 0, pre + 'tasks'], ['su.fFlow', (c.flows || []).length > 0, pre + 'flows']];
  }
  function setupCards() {
    var out = []; SUB_MODS.forEach(function (m) {
      var on = state.companies.filter(function (co) { return subOn(m[0], co.id); });
      // onboarding and offboarding tasks are shared by all companies: one card for all of them
      if (on.length && (m[0] === 'onboard' || m[0] === 'offboard')) on = [{ id: on[0].id, name: on.map(function (co) { return co.name; }).join(', ') }];
      on.forEach(function (co) { var st = setupSteps(m[0], co.id), left = st.filter(function (x) { return !x[1]; }).length; if (!left) return;
      out.push('<div class="su-card"><b>' + t('mod2.' + m[0]) + ' · ' + esc(co.name) + '</b><div class="muted">' + t('su.left', { n: left }) + '</div><ol>' + st.map(function (x) {
        return '<li class="' + (x[1] ? 'ok' : '') + '">' + (x[1] ? '<span>' + icon('check') + t(x[0]) + '</span>' : '<a class="ul" data-setpage="' + x[2] + '">' + t(x[0]) + '</a>') + '</li>'; }).join('') + '</ol></div>');
    }); });
    return out.length ? '<section class="set-sec"><h3>' + t('su.title') + '</h3><div class="muted sub">' + t('su.sub') + '</div><div class="su-cards">' + out.join('') + '</div></section>' : '';
  }
  function setGeneral() {
    var g = orgCfg.general || {};
    return '<section class="set-sec"><form id="f-general" class="set-grid2">' +
      fld(t('sx.lang'), '<select name="lang">' + opt('', t('sx.langUser'), g.lang || '') + opt('ka', 'ქართული', g.lang || '') + opt('en', 'English', g.lang || '') + '</select>', t('sx.langHint')) +
      fld(t('sx.datefmt'), '<select name="datefmt">' + [['dmy/', 'DD/MM/YYYY'], ['dmy.', 'DD.MM.YYYY'], ['ymd', 'YYYY-MM-DD'], ['mdy', 'MM/DD/YYYY']].map(function (x) { return opt(x[0], x[1], g.datefmt || 'dmy/'); }).join('') + '</select>') +
      '<div class="set-save"><button class="btn" type="submit">' + t('f.save') + '</button></div></form></section>' +
      '<section class="set-sec"><h3>' + t('sx.companies') + '</h3><div class="muted sub">' + t('sx.companiesSub') + '</div><button type="button" class="btn outline" data-act="manage-companies">' + icon('building') + t('cos.manage') + '</button></section>';
  }
  function teamOptions(cur) {
    var teams = Array.from(new Set(activeEmps().map(function (e) { return e.dept; }).filter(Boolean))).sort();
    return opt('', t('cal.allTeams'), cur || '') + teams.map(function (d) { return opt(d, label(d), cur || ''); }).join('');
  }
  function setAllowances() {
    var lim = activeLT().filter(function (p) { return p.allow != null; }), team = session.setTeam || '';
    var list = activeEmps().filter(function (e) { return !team || e.dept === team; }).sort(function (a, b) { return a.name.localeCompare(b.name); });
    var h = '<div class="muted sub">' + t('sx.allowSub') + '</div><div class="rep-filters"><select id="set-team" class="sel">' + teamOptions(team) + '</select></div>';
    h += '<form id="f-allow"><div class="wcard flush rep-wrap"><table class="list rep-table set-table"><thead><tr><th>' + t('f.name') + '</th>' + lim.map(function (p) { return '<th><span class="pol"><i style="background:' + p.c + '"></i>' + esc(ltName(p.id)) + '</span></th>'; }).join('') + '</tr></thead><tbody>' +
      list.map(function (e) { return '<tr><td><b>' + esc(e.name) + '</b><div class="muted">' + esc(e.title || '') + '</div></td>' + lim.map(function (p) {
        var v = e.allow && e.allow[p.id] != null ? e.allow[p.id] : '';
        return '<td><input type="number" class="num-in" name="a|' + esc(e.id) + '|' + esc(p.id) + '" min="0" max="366" step="0.5" value="' + esc(v) + '" placeholder="' + p.allow + '"></td>'; }).join('') + '</tr>'; }).join('') +
      '</tbody></table></div><div class="set-save"><button class="btn" type="submit">' + t('f.save') + '</button></div></form>';
    return h;
  }
  function teamLeadsOf(e) { return allActive().filter(function (x) { return x.teamLead && x.id !== e.id && x.companyId === e.companyId && x.dept && x.dept === e.dept; }); }
  function setApprovers() {
    var team = session.setTeam || '', list = activeEmps().filter(function (e) { return !team || e.dept === team; }).sort(function (a, b) { return a.name.localeCompare(b.name); });
    var h = '<div class="muted sub">' + t('sx.apprSub') + '</div><div class="rep-filters"><select id="set-team" class="sel">' + teamOptions(team) + '</select></div>';
    h += '<form id="f-approvers"><div class="wcard flush rep-wrap"><table class="list rep-table set-table"><thead><tr><th>' + t('f.name') + '</th><th>' + t('sx.admins') + '</th><th>' + t('f.manager') + '</th><th>' + t('f.teamLead') + '</th><th>' + t('f.approver') + '</th></tr></thead><tbody>' +
      list.map(function (e) {
        var m = e.managerId ? emp(e.managerId) : null, tl = teamLeadsOf(e), cand = allActive().filter(function (x) { return x.id !== e.id && x.companyId === e.companyId; }).sort(function (a, b) { return a.name.localeCompare(b.name); });
        var fl2 = e.apprFlags || {}, yn = function (k, extra) { return '<select name="af|' + esc(e.id) + '|' + k + '" class="yn">' + opt('1', t('sx.yes'), fl2[k] === false ? '0' : '1') + opt('0', t('sx.no'), fl2[k] === false ? '0' : '1') + '</select>' + (extra ? '<div class="muted">' + extra + '</div>' : ''); };
        return '<tr><td><b>' + esc(e.name) + '</b><div class="muted">' + esc(e.title || '') + '</div></td><td>' + yn('admins') + '</td><td>' + yn('manager', m ? esc(m.name) : '—') + '</td><td>' + yn('team', tl.length ? tl.map(function (x) { return esc(x.name); }).join(', ') : '—') + '</td>' +
          '<td class="ap-multi">' + [0, 1, 2].map(function (k) { var cur = (e.approvers || [])[k] || ''; return '<select name="ap|' + esc(e.id) + '|' + k + '">' + opt('', t('f.none'), cur) + cand.map(function (x) { return opt(x.id, x.name, cur); }).join('') + '</select>'; }).join('') + '</td></tr>';
      }).join('') + '</tbody></table></div><div class="set-save"><button class="btn" type="submit">' + t('f.save') + '</button></div></form>';
    return h;
  }
  function setCalGeneral() {
    var c = orgCfg.cal, wd = [1, 2, 3, 4, 5, 6, 0];
    return '<form id="f-calgen"><section class="set-sec"><h3>' + t('sx.weekStart') + '</h3><div class="muted sub">' + t('sx.weekStartSub') + '</div>' +
      ['1', '0'].map(function (v) { return '<label class="rb-line"><input type="radio" name="weekStart" value="' + v + '"' + (String(c.weekStart === 0 ? 0 : 1) === v ? ' checked' : '') + '> ' + t(v === '1' ? 'sx.monday' : 'sx.sunday') + '</label>'; }).join('') + '</section>' +
      '<section class="set-sec"><h3>' + t('sx.weekend') + '</h3><div class="muted sub">' + t('sx.weekendSub') + '</div><div class="cks">' + wd.map(function (g) {
        return '<label class="cb"><input type="checkbox" name="weekend" value="' + g + '"' + ((c.weekend || []).indexOf(g) >= 0 ? ' checked' : '') + '> ' + t('wd.' + g) + '</label>'; }).join('') + '</div></section>' +
      '<section class="set-sec"><h3>' + t('nav.calendar') + '</h3><label class="cb"><input type="checkbox" name="bdays"' + (c.bdays !== false ? ' checked' : '') + '> ' + t('sx.showBdays') + '</label>' +
      '<label class="cb"><input type="checkbox" name="anniv"' + (c.anniv !== false ? ' checked' : '') + '> ' + t('sx.showAnniv') + '</label><label class="cb"><input type="checkbox" name="hols"' + (c.hols !== false ? ' checked' : '') + '> ' + t('sx.showHols') + '</label></section>' +
      '<section class="set-sec"><h3>' + t('sx.feed') + '</h3><div class="muted sub">' + t('sx.feedSub') + '</div><label class="cb"><input type="checkbox" name="feedBday"' + (c.feedBday !== false ? ' checked' : '') + '> ' + t('sx.showBdays') + '</label>' +
      '<label class="cb"><input type="checkbox" name="feedAnniv"' + (c.feedAnniv !== false ? ' checked' : '') + '> ' + t('sx.showAnniv') + '</label><label class="cb"><input type="checkbox" name="feedHol"' + (c.feedHol !== false ? ' checked' : '') + '> ' + t('sx.showHols') + '</label></section>' +
      '<section class="set-sec"><h3>' + t('sx.order') + '</h3>' + ['team-first', 'team-last', 'first'].map(function (v) { return '<label class="rb-line"><input type="radio" name="order" value="' + v + '"' + ((c.order || 'team-first') === v ? ' checked' : '') + '> ' + t('sx.ord.' + v) + '</label>'; }).join('') + '</section>' +
      '<section class="set-sec"><h3>' + t('sx.longTerm') + '</h3><label class="rb-line"><input type="radio" name="longMode" value="all"' + (+c.longHide > 0 ? '' : ' checked') + '> ' + t('sx.longAll') + '</label>' +
      '<label class="rb-line"><input type="radio" name="longMode" value="hide"' + (+c.longHide > 0 ? ' checked' : '') + '> ' + t('sx.longHide') + ' <input type="number" name="longHide" class="num-in" min="1" max="365" value="' + (+c.longHide || 30) + '"> ' + t('sx.days') + '</label></section>' +
      '<div class="set-save"><button class="btn" type="submit">' + t('f.save') + '</button></div></form>';
  }
  function orgList(items, kind, line) {
    return items.length ? '<div class="set-list">' + items.map(function (x, i) { return '<div class="set-row">' + line(x) + '<button type="button" class="btn sm outline danger icon" title="' + esc(t('b.delete')) + '" data-act="org-del" data-kind="' + kind + '" data-i="' + i + '">' + icon('trash') + '</button></div>'; }).join('') + '</div>' : '<div class="muted set-empty">' + t('set.none') + '</div>';
  }
  function groupName(id) { var g = (orgCfg.holGroups || []).filter(function (x) { return x.id === id; })[0]; return g ? g.name : ''; }
  function setHolGroups() {
    var gs = orgCfg.holGroups || [];
    var h = '<div class="muted sub">' + t('sx.holGroupsSub') + '</div>';
    h += gs.length ? '<div class="set-list">' + gs.map(function (g, i) {
      var n = allActive().filter(function (e) { return e.holGroup === g.id; }).length;
      return '<div class="set-row"><div class="grow"><b>' + esc(g.name) + '</b><div class="muted">' + t('cos.people', { n: n }) + '</div></div><button type="button" class="btn sm outline" data-act="hg-members" data-id="' + esc(g.id) + '">' + icon('users') + '<span>' + t('sx.eligibility') + '</span></button>' +
        '<button type="button" class="btn sm outline danger icon" title="' + esc(t('b.delete')) + '" data-act="org-del" data-kind="holGroups" data-i="' + i + '">' + icon('trash') + '</button></div>'; }).join('') + '</div>' : '<div class="muted set-empty">' + t('set.none') + '</div>';
    return h + '<form id="f-hgroup" class="set-form"><div class="set-inline">' + fld(t('set.name'), '<input name="name" maxlength="60" required>') + '</div><button class="btn outline" type="submit">' + icon('plus') + t('set.add') + '</button></form>';
  }
  function hgMembersForm(id) {
    var list = allActive().slice().sort(function (a, b) { return a.name.localeCompare(b.name); });
    return '<div class="m-head"><h2>' + esc(groupName(id)) + '</h2><button class="m-x" data-act="close">' + icon('x') + '</button></div><form id="f-hgmem" class="mform" data-id="' + esc(id) + '">' +
      '<div class="muted sub">' + t('sx.hgMembersSub') + '</div><div class="cks hg-list">' + list.map(function (e) { return '<label class="cb"><input type="checkbox" name="m" value="' + esc(e.id) + '"' + (e.holGroup === id ? ' checked' : '') + '> ' + esc(e.name) + (e.holGroup && e.holGroup !== id ? ' <small class="muted">(' + esc(groupName(e.holGroup)) + ')</small>' : '') + '</label>'; }).join('') + '</div>' +
      '<div class="m-foot"><button type="button" class="btn link" data-act="close">' + t('req.cancel') + '</button><button class="btn" type="submit">' + t('f.save') + '</button></div></form>';
  }
  /* ---- Settings > Employee data ---- */
  function rowBtns(act, key, i, extra) {
    return (extra || '') + '<button type="button" class="btn sm outline icon" title="' + esc(t('set.edit')) + '" data-act="' + act + '" data-key="' + key + '" data-i="' + i + '">' + icon('edit') + '</button>' +
      '<button type="button" class="btn sm outline danger icon" title="' + esc(t('b.delete')) + '" data-act="org-del" data-kind="' + key + '" data-i="' + i + '">' + icon('trash') + '</button>';
  }
  // a list of names (positions, job categories, locations, diversity options); field = the employee field it fills
  function nameListPage(key, field, sub) {
    var items = key === 'locations' && !(orgCfg.locations || []).length ? LOCATIONS.slice() : (orgCfg[key] || []);
    var h = '<div class="muted sub">' + t(sub) + '</div>' + (key === 'positions' && items.length ? '<button type="button" class="btn sm outline set-dl" data-act="pos-dl">' + icon('download') + t('sx.posDl') + '</button>' : '');
    h += items.length ? '<div class="set-list">' + items.map(function (nm, i) {
      var n = field ? allActive().filter(function (e) { return e[field] === nm; }).length : null;
      return '<div class="set-row"><div class="grow"><b>' + esc(key === 'locations' ? label(nm) : nm) + '</b>' + (n != null ? '<div class="muted">' + t('cos.people', { n: n }) + '</div>' : '') + '</div>' +
        rowBtns('name-edit', key, i, field ? '<button type="button" class="btn sm outline" data-act="name-members" data-key="' + key + '" data-i="' + i + '">' + icon('users') + '<span>' + t('sx.eligibility') + '</span></button>' : '') + '</div>';
    }).join('') + '</div>' : '<div class="muted set-empty">' + t('set.none') + '</div>';
    return h + '<form class="set-form f-name" data-key="' + key + '"><div class="set-inline">' + fld(t('set.name'), '<input name="name" maxlength="80" required>') + '</div><button class="btn outline" type="submit">' + icon('plus') + t('set.add') + '</button></form>';
  }
  function renameForm(key, i, cur) {
    return '<div class="m-head"><h2>' + t('set.edit') + '</h2><button class="m-x" data-act="close">' + icon('x') + '</button></div><form id="f-rename" class="mform" data-key="' + key + '" data-i="' + i + '">' +
      fld(t('set.name'), '<input name="name" maxlength="80" required value="' + esc(cur) + '">') + '<div class="m-foot"><button type="button" class="btn link" data-act="close">' + t('req.cancel') + '</button><button class="btn" type="submit">' + t('f.save') + '</button></div></form>';
  }
  function teamRows() {
    var rows = {};
    allActive().forEach(function (e) { if (!e.dept) return; var k = e.companyId + '|' + e.dept; (rows[k] = rows[k] || { co: e.companyId, name: e.dept, n: 0 }).n++; });
    (orgCfg.teams || []).forEach(function (x) { var k = (x.companyId || '') + '|' + x.name; if (!rows[k]) rows[k] = { co: x.companyId || '', name: x.name, n: 0, empty: true }; });
    return Object.keys(rows).map(function (k) { return rows[k]; }).filter(function (r) { return !curCompany() || r.co === curCompany(); }).sort(function (a, b) { return (companyName(a.co) + a.name).localeCompare(companyName(b.co) + b.name); });
  }
  function setTeams() {
    var rows = teamRows(), multi = !curCompany() && state.companies.length > 1;
    var h = '<div class="muted sub">' + t('sx.teamsSub') + '</div>';
    h += rows.length ? '<div class="set-list">' + rows.map(function (r) {
      var leads = allActive().filter(function (e) { return e.teamLead && e.companyId === r.co && e.dept === r.name; });
      return '<div class="set-row"><div class="grow"><b>' + esc(label(r.name)) + '</b>' + (multi ? ' · <span class="muted">' + esc(companyName(r.co)) + '</span>' : '') +
        '<div class="muted">' + t('cos.people', { n: r.n }) + ' · ' + t('f.teamLead') + ': ' + (leads.length ? leads.map(function (x) { return esc(x.name); }).join(', ') : '—') + '</div></div>' +
        '<button type="button" class="btn sm outline" data-act="team-members" data-tco="' + esc(r.co) + '" data-name="' + esc(r.name) + '">' + icon('users') + '<span>' + t('sx.eligibility') + '</span></button>' +
        '<button type="button" class="btn sm outline icon" title="' + esc(t('set.edit')) + '" data-act="team-rename" data-tco="' + esc(r.co) + '" data-name="' + esc(r.name) + '">' + icon('edit') + '</button></div>';
    }).join('') + '</div>' : '<div class="muted set-empty">' + t('set.none') + '</div>';
    var cos = state.companies.filter(function (c) { return !curCompany() || c.id === curCompany(); });
    return h + '<form id="f-team" class="set-form"><div class="set-inline">' + fld(t('set.name'), '<input name="name" maxlength="60" required>') +
      fld(t('cos.company'), '<select name="companyId">' + cos.map(function (c) { return opt(c.id, c.name, curCompany() || me().companyId); }).join('') + '</select>') + '</div><button class="btn outline" type="submit">' + icon('plus') + t('set.add') + '</button></form>';
  }
  function teamMembersForm(co, name) {
    var list = allActive().filter(function (e) { return e.companyId === co; }).sort(function (a, b) { return a.name.localeCompare(b.name); });
    return '<div class="m-head"><h2>' + esc(label(name)) + '</h2><button class="m-x" data-act="close">' + icon('x') + '</button></div><form id="f-teammem" class="mform" data-tco="' + esc(co) + '" data-name="' + esc(name) + '">' +
      '<div class="muted sub">' + t('sx.teamMemSub') + '</div><div class="cks hg-list">' + list.map(function (e) { return '<label class="cb"><input type="checkbox" name="m" value="' + esc(e.id) + '"' + (e.dept === name ? ' checked' : '') + '> ' + esc(e.name) + (e.dept && e.dept !== name ? ' <small class="muted">(' + esc(label(e.dept)) + ')</small>' : '') + '</label>'; }).join('') + '</div>' +
      '<div class="m-foot"><button type="button" class="btn link" data-act="close">' + t('req.cancel') + '</button><button class="btn" type="submit">' + t('f.save') + '</button></div></form>';
  }
  function setOrgChart() {
    var list = activeEmps().slice().sort(function (a, b) { return a.name.localeCompare(b.name); });
    return '<div class="muted sub">' + t('sx.orgSub') + '</div><form id="f-orgchart"><div class="wcard flush rep-wrap"><table class="list rep-table set-table"><thead><tr><th>' + t('f.name') + '</th><th>' + t('f.manager') + '</th></tr></thead><tbody>' +
      list.map(function (e) { var cand = allActive().filter(function (x) { return x.id !== e.id && x.companyId === e.companyId; }).sort(function (a, b) { return a.name.localeCompare(b.name); });
        return '<tr><td><b>' + esc(e.name) + '</b><div class="muted">' + esc(e.title || '') + '</div></td><td><select name="mg|' + esc(e.id) + '">' + opt('', t('f.none'), e.managerId || '') + cand.map(function (x) { return opt(x.id, x.name, e.managerId || ''); }).join('') + '</select></td></tr>'; }).join('') +
      '</tbody></table></div><div class="set-save"><button class="btn" type="submit">' + t('f.save') + '</button></div></form>';
  }
  function setCustomFields() {
    var cf = orgCfg.customFields || [];
    var h = '<div class="muted sub">' + t('sx.cfSub') + '</div>';
    h += cf.length ? '<div class="set-list">' + cf.map(function (c, i) { return '<div class="set-row"><div class="grow"><b>' + esc(c.name) + '</b><div class="muted">' + t('sx.cf.' + c.type) + ' · ' + t(c.section === 'personal' ? 'prof.personal' : c.section === 'child' ? 'f.kids' : 'prof.employee') + (c.type === 'select' ? ' · ' + (c.options || []).map(esc).join(', ') : '') + '</div></div>' +
      '<button type="button" class="btn sm outline danger icon" title="' + esc(t('b.delete')) + '" data-act="org-del" data-kind="customFields" data-i="' + i + '">' + icon('trash') + '</button></div>'; }).join('') + '</div>' : '<div class="muted set-empty">' + t('set.none') + '</div>';
    return h + '<form id="f-cf" class="set-form"><div class="set-inline">' + fld(t('set.name'), '<input name="name" maxlength="60" required>') +
      fld(t('sx.cfType'), '<select name="type">' + ['text', 'number', 'date', 'select'].map(function (x) { return opt(x, t('sx.cf.' + x), 'text'); }).join('') + '</select>') +
      fld(t('sx.cfSection'), '<select name="section">' + opt('employment', t('prof.employee'), 'employment') + opt('personal', t('prof.personal'), 'employment') + opt('child', t('f.kids'), 'employment') + '</select>') + '</div>' +
      fld(t('sx.cfOptions'), '<input name="options" maxlength="400" placeholder="' + esc(t('sx.cfOptionsPh')) + '">') + '<button class="btn outline" type="submit">' + icon('plus') + t('set.add') + '</button></form>';
  }
  function setReasons() {
    var list = reasonList();
    var h = '<div class="muted sub">' + t('sx.reasonsSub') + '</div><div class="set-list">' + list.map(function (r, i) {
      return '<div class="set-row"><div class="grow"><b>' + esc(reasonName(r.id)) + '</b><div class="muted">' + t('lr.' + r.g) + '</div></div>' + rowBtns('reason-edit', 'reasons', i) + '</div>'; }).join('') + '</div>';
    return h + '<form id="f-reason" class="set-form"><div class="set-inline">' + fld(t('set.name'), '<input name="name" maxlength="60" required>') +
      fld(t('rep.type'), '<select name="g">' + opt('voluntary', t('lr.voluntary'), 'voluntary') + opt('involuntary', t('lr.involuntary'), 'voluntary') + '</select>') + '</div><button class="btn outline" type="submit">' + icon('plus') + t('set.add') + '</button></form>';
  }
  function setStatuses() {
    var st = statusList(), en = orgCfg.empNo || {}, pats = orgCfg.patterns || [], wd = [1, 2, 3, 4, 5, 6, 0];
    var h = '<section class="set-sec"><h3>' + t('sx.empNo') + '</h3><div class="muted sub">' + t('sx.empNoSub') + '</div><form id="f-empno" class="set-inline-row"><label class="cb"><input type="checkbox" name="auto"' + (en.auto ? ' checked' : '') + '> ' + t('sx.empNoAuto') + '</label>' +
      '<input type="number" name="start" class="num-in" min="1" value="' + (+en.start || 1) + '"><button class="btn sm" type="submit">' + t('f.save') + '</button></form></section>';
    h += '<section class="set-sec"><h3>' + t('sx.statuses') + '</h3><div class="set-list">' + st.map(function (x, i) {
      var n = allActive().filter(function (e) { return (e.empType || 'full') === x.id; }).length;
      return '<div class="set-row"><div class="grow"><b>' + esc(statusName(x.id)) + '</b><div class="muted">FTE ' + (x.fte == null ? 1 : x.fte) + ' · ' + t('cos.people', { n: n }) + '</div></div>' + rowBtns('status-edit', 'statuses', i) + '</div>'; }).join('') + '</div>' +
      '<form id="f-status" class="set-form"><div class="set-inline">' + fld(t('set.name'), '<input name="name" maxlength="60" required>') + fld('FTE', '<input type="number" name="fte" min="0" max="1" step="0.05" value="1">') + '</div><button class="btn outline" type="submit">' + icon('plus') + t('set.add') + '</button></form></section>';
    h += '<section class="set-sec"><h3>' + t('sx.patterns') + '</h3><div class="muted sub">' + t('sx.patternsSub') + '</div>' + (pats.length ? '<div class="set-list">' + pats.map(function (x, i) {
      var tot = (x.hours || []).reduce(function (a, b) { return a + (+b || 0); }, 0), n = allActive().filter(function (e) { return e.pattern === x.id; }).length;
      return '<div class="set-row"><div class="grow"><b>' + esc(x.name) + '</b><div class="muted">' + wd.map(function (g) { return t('wd.' + g).slice(0, 2) + ' ' + (+x.hours[g] || 0); }).join(' · ') + ' · ' + t('sx.perWeek', { n: tot }) + ' · ' + t('cos.people', { n: n }) + '</div></div>' +
        '<button type="button" class="btn sm outline" data-act="pat-members" data-id="' + esc(x.id) + '">' + icon('users') + '<span>' + t('sx.eligibility') + '</span></button>' +
        '<button type="button" class="btn sm outline danger icon" title="' + esc(t('b.delete')) + '" data-act="org-del" data-kind="patterns" data-i="' + i + '">' + icon('trash') + '</button></div>'; }).join('') + '</div>' : '<div class="muted set-empty">' + t('sx.pat.none') + '</div>');
    var hist = [];
    allActive().forEach(function (e) { (e.patternHist || []).forEach(function (x, i) { hist.push({ e: e, x: x, i: i }); }); });
    var histHtml = '<section class="set-sec"><h3>' + t('sx.patHist') + '</h3><div class="muted sub">' + t('sx.patHistSub') + '</div>' + (hist.length ? '<div class="set-list">' + hist.sort(function (a, b) { return a.x.from < b.x.from ? 1 : -1; }).map(function (z) {
      var pn = (orgCfg.patterns || []).filter(function (q) { return q.id === z.x.pattern; })[0];
      return '<div class="set-row"><div class="grow"><b>' + esc(z.e.name) + '</b><div class="muted">' + t('sx.patFrom', { date: fmtNum(z.x.from) }) + ' → ' + esc(pn ? pn.name : t('sx.pat.std')) + '</div></div><button type="button" class="btn sm outline danger icon" data-act="ph-del" data-id="' + esc(z.e.id) + '" data-i="' + z.i + '" title="' + esc(t('b.delete')) + '">' + icon('trash') + '</button></div>'; }).join('') + '</div>' : '<div class="muted set-empty">' + t('set.none') + '</div>') +
      '<form id="f-phist" class="set-form"><div class="set-inline">' + fld(t('f.name'), '<select name="emp">' + activeEmps().sort(function (a, b) { return a.name.localeCompare(b.name); }).map(function (e) { return opt(e.id, e.name, ''); }).join('') + '</select>') +
      fld(t('f.pattern'), '<select name="pattern">' + opt('', t('sx.pat.std'), '') + (orgCfg.patterns || []).map(function (x) { return opt(x.id, x.name, ''); }).join('') + '</select>') + fld(t('set.from'), '<input type="date" name="from" class="w-date" required>') + '</div><button class="btn outline" type="submit">' + icon('plus') + t('set.add') + '</button></form></section>' +
      '<section class="set-sec"><h3>' + t('sx.rtw') + '</h3><div class="muted sub">' + t('sx.rtwSub') + '</div><form id="f-rtw" class="set-inline-row">' + permCheck('rtw', !!orgCfg.rtw, t('sx.rtwTrack')) + '<button class="btn sm" type="submit">' + t('f.save') + '</button></form></section>';
    return h + '<form id="f-pattern" class="set-form">' + fld(t('set.name'), '<input name="name" maxlength="60" required>') + '<div class="pat-grid">' + wd.map(function (g) {
      return '<label><span>' + t('wd.' + g) + '</span><input type="number" name="h' + g + '" class="num-in" min="0" max="24" step="0.5" value="' + (isWeekend(g) ? 0 : 8) + '"></label>'; }).join('') + '</div><button class="btn outline" type="submit">' + icon('plus') + t('set.add') + '</button></form></section>' + histHtml;
  }
  function memberPicker(title, formId, attrs, isOn, note) {
    var list = allActive().slice().sort(function (a, b) { return a.name.localeCompare(b.name); });
    return '<div class="m-head"><h2>' + esc(title) + '</h2><button class="m-x" data-act="close">' + icon('x') + '</button></div><form id="' + formId + '" class="mform"' + attrs + '>' + (note ? '<div class="muted sub">' + note + '</div>' : '') +
      '<div class="cks hg-list">' + list.map(function (e) { return '<label class="cb"><input type="checkbox" name="m" value="' + esc(e.id) + '"' + (isOn(e) ? ' checked' : '') + '> ' + esc(e.name) + '</label>'; }).join('') + '</div>' +
      '<div class="m-foot"><button type="button" class="btn link" data-act="close">' + t('req.cancel') + '</button><button class="btn" type="submit">' + t('f.save') + '</button></div></form>';
  }
  function setLanguages() {
    var langs = [['ka', 'ქართული'], ['en', 'English']];
    return '<div class="muted sub">' + t('sx.langsSub') + '</div><div class="set-list">' + langs.map(function (l) {
      var n = allActive().filter(function (e) { return e.lang === l[0]; }).length;
      return '<div class="set-row"><div class="grow"><b>' + l[1] + '</b><div class="muted">' + t('cos.people', { n: n }) + '</div></div><button type="button" class="btn sm outline" data-act="lang-members" data-id="' + l[0] + '">' + icon('users') + '<span>' + t('sx.eligibility') + '</span></button></div>'; }).join('') + '</div>';
  }
  var MASS_COLS = ['title', 'dept', 'location', 'empType', 'jobCat', 'managerId', 'empNo', 'startDate'];
  function massCell(e, c) {
    var v = e[c] == null ? '' : e[c], nm = 'm|' + c + '|' + e.id;
    if (c === 'title') return '<input name="' + nm + '" list="dl-pos" value="' + esc(v) + '">';
    if (c === 'dept') return '<input name="' + nm + '" list="dl-teams" value="' + esc(v) + '">';
    if (c === 'location') return '<select name="' + nm + '">' + withCur(locList(), e.location).map(function (x) { return opt(x, label(x), e.location); }).join('') + '</select>';
    if (c === 'empType') return '<select name="' + nm + '">' + statusList().map(function (x) { return opt(x.id, statusName(x.id), e.empType || 'full'); }).join('') + '</select>';
    if (c === 'jobCat') return '<select name="' + nm + '">' + opt('', t('f.none'), v) + (orgCfg.jobCats || []).map(function (x) { return opt(x, x, v); }).join('') + '</select>';
    if (c === 'managerId') return '<select name="' + nm + '">' + opt('', t('f.none'), v) + allActive().filter(function (x) { return x.id !== e.id && x.companyId === e.companyId; }).map(function (x) { return opt(x.id, x.name, v); }).join('') + '</select>';
    if (c === 'startDate') return '<input type="date" name="' + nm + '" value="' + esc(v) + '">';
    return '<input name="' + nm + '" value="' + esc(v) + '">';
  }
  function setMassEdit() {
    var team = session.setTeam || '', list = activeEmps().filter(function (e) { return !team || e.dept === team; }).sort(function (a, b) { return a.name.localeCompare(b.name); });
    var cols = Array.isArray(session.massCols) && session.massCols.length ? session.massCols : ['title', 'dept', 'location', 'empType'];
    var labs = { title: t('f.title'), dept: t('f.team'), location: t('f.location'), empType: t('f.empStatus'), jobCat: t('f.jobCat'), managerId: t('f.manager'), empNo: t('f.empNo'), startDate: t('f.start') };
    return '<div class="muted sub">' + t('sx.massSub') + '</div><div class="rep-filters"><select id="set-team" class="sel">' + teamOptions(team) + '</select></div>' +
      '<details class="rep-cols"><summary>' + t('sx.massCols') + '</summary><div class="cks">' + MASS_COLS.map(function (c) { return '<label class="cb"><input type="checkbox" data-masscol="' + c + '"' + (cols.indexOf(c) >= 0 ? ' checked' : '') + '> ' + labs[c] + '</label>'; }).join('') + '</div></details>' + posDatalist() + teamDatalist() +
      '<form id="f-mass"><div class="wcard flush rep-wrap"><table class="list rep-table set-table mass"><thead><tr><th>' + t('f.name') + '</th>' + cols.map(function (c) { return '<th>' + labs[c] + '</th>'; }).join('') + '</tr></thead><tbody>' +
      list.map(function (e) { return '<tr><td><b>' + esc(e.name) + '</b></td>' + cols.map(function (c) { return '<td>' + massCell(e, c) + '</td>'; }).join('') + '</tr>'; }).join('') +
      '</tbody></table></div><div class="set-save"><button class="btn" type="submit">' + t('f.save') + '</button></div></form>';
  }
  /* ---- Settings > Subscription, Shift Scheduling, Timesheets ---- */
  var SUB_MODS = [['shifts', 'sub.shiftsD'], ['timesheets', 'sub.tsD'], ['onboard', 'sub.onD'], ['offboard', 'sub.offD']];
  function setSubscription() {
    return '<div class="muted sub">' + t('sub.sub') + '</div><form id="f-subs"><div class="wcard flush rep-wrap"><table class="list rep-table set-table"><thead><tr><th>' + t('cos.company') + '</th>' + SUB_MODS.map(function (m) { return '<th>' + t('mod2.' + m[0]) + '</th>'; }).join('') + '</tr></thead><tbody>' +
      state.companies.map(function (c) { return '<tr><td><b>' + esc(c.name) + '</b></td>' + SUB_MODS.map(function (m) { return '<td><label class="cb sw-cb"><input type="checkbox" name="' + m[0] + '|' + esc(c.id) + '"' + (subOn(m[0], c.id) ? ' checked' : '') + '> ' + t('sub.on') + '</label></td>'; }).join('') + '</tr>'; }).join('') +
      '</tbody></table></div><div class="sub-cards">' + SUB_MODS.map(function (m) { return '<div class="kpi"><div class="kpi-l"><b>' + t('mod2.' + m[0]) + '</b></div><div class="kpi-s">' + t(m[1]) + '</div></div>'; }).join('') + '</div>' +
      '<div class="set-save"><button class="btn" type="submit">' + t('f.save') + '</button></div></form>' + setupCards();
  }
  function polRuleSel(name, cur, opts) { return '<select name="' + name + '">' + opts.map(function (o) { return opt(o, t('sch.rule.' + o), cur || opts[0]); }).join('') + '</select>'; }
  function setSchGeneral() {
    var c = orgCfg.sched;
    return '<form id="f-schgen"><section class="set-sec"><h3>' + t('sch.admins') + '</h3><div class="muted sub">' + t('sch.adminsSub') + '</div></section>' +
      '<section class="set-sec">' + permCheck('avail', c.avail, t('sch.availOpt')) + permCheck('showQuarter', c.showQuarter, t('sch.showQuarter')) + '</section>' +
      '<section class="set-sec"><h3>' + t('sch.vis') + '</h3>' + ['own', 'all', 'everyone'].map(function (v) { return '<label class="rb-line"><input type="radio" name="vis" value="' + v + '"' + ((c.vis || 'own') === v ? ' checked' : '') + '> ' + t('sch.vis.' + v) + '</label>'; }).join('') + '</section>' +
      '<section class="set-sec"><h3>' + t('sch.midnight') + '</h3>' + ['prev', 'split'].map(function (v) { return '<label class="rb-line"><input type="radio" name="midnight" value="' + v + '"' + ((c.midnight || 'prev') === v ? ' checked' : '') + '> ' + t('sch.mid.' + v) + '</label>'; }).join('') + '</section>' +
      '<section class="set-sec"><h3>' + t('sch.ruleBook') + '</h3><div class="muted sub">' + t('sch.ruleBookSub') + '</div><div class="rule-grid">' + LT.map(function (p) { return '<label><span>' + esc(ltName(p.id)) + '</span>' + polRuleSel('rb|' + p.id, (c.ruleBook || {})[p.id], ['allow', 'notify', 'remove', 'deny']) + '</label>'; }).join('') + '</div></section>' +
      '<section class="set-sec"><h3>' + t('sch.ruleAdd') + '</h3><div class="muted sub">' + t('sch.ruleAddSub') + '</div><div class="rule-grid">' + LT.map(function (p) { return '<label><span>' + esc(ltName(p.id)) + '</span>' + polRuleSel('ra|' + p.id, (c.ruleAdd || {})[p.id], ['allow', 'deny']) + '</label>'; }).join('') + '</div></section>' +
      '<div class="set-save"><button class="btn" type="submit">' + t('f.save') + '</button></div></form>';
  }
  function schGroup(id) { return (orgCfg.sched.groups || []).filter(function (g) { return g.id === id; })[0]; }
  function setSchGroups() {
    var gs = orgCfg.sched.groups || [];
    return '<div class="muted sub">' + t('sch.groupsSub') + '</div>' + (gs.length ? '<div class="set-list">' + gs.map(function (g, i) {
      var mem = allActive().filter(function (e) { return (e.sgroups || []).indexOf(g.id) >= 0; }), mgr = allActive().filter(function (e) { return (e.sgManage || []).indexOf(g.id) >= 0; });
      return '<div class="set-row"><div class="grow"><b>' + esc(g.name) + '</b> · <span class="muted">' + esc(companyName(g.companyId)) + (g.open ? ' · ' + t('sch.openOn') : '') + '</span><div class="muted">' + t('cos.people', { n: mem.length }) + ' · ' + t('sch.managers') + ': ' + (mgr.length ? mgr.map(function (e) { return esc(e.name); }).join(', ') : '—') + '</div></div>' +
        '<button type="button" class="btn sm outline" data-act="sg-members" data-id="' + esc(g.id) + '">' + icon('users') + '<span>' + t('sx.eligibility') + '</span></button><button type="button" class="btn sm outline" data-act="sg-managers" data-id="' + esc(g.id) + '">' + t('sch.managers') + '</button>' +
        '<button type="button" class="btn sm outline icon" data-act="sg-edit" data-i="' + i + '" title="' + esc(t('set.edit')) + '">' + icon('edit') + '</button><button type="button" class="btn sm outline danger icon" data-act="org-del2" data-path="sched.groups" data-i="' + i + '" title="' + esc(t('b.delete')) + '">' + icon('trash') + '</button></div>'; }).join('') + '</div>' : '<div class="muted set-empty">' + t('set.none') + '</div>') +
      '<button type="button" class="btn outline set-add" data-act="sg-new">' + icon('plus') + t('sch.addGroup') + '</button>';
  }
  function sgForm(i) {
    var g = i == null ? { name: '', companyId: curCompany() || me().companyId, open: false, limits: {} } : orgCfg.sched.groups[i], L = g.limits || {};
    function n(k, lab) { return fld(lab, '<input type="number" name="' + k + '" class="num-in" min="0" step="0.5" value="' + (L[k] == null ? '' : L[k]) + '">'); }
    return '<div class="m-head"><h2>' + t(i == null ? 'sch.addGroup' : 'set.edit') + '</h2><button class="m-x" data-act="close">' + icon('x') + '</button></div><form id="f-sg" class="mform" data-i="' + (i == null ? '' : i) + '">' +
      '<div class="two">' + fld(t('set.name') + ' *', '<input name="name" maxlength="60" required value="' + esc(g.name) + '">') + fld(t('cos.company'), '<select name="companyId">' + state.companies.filter(function (c) { return isAdmin() || managesCo(c.id); }).map(function (c) { return opt(c.id, c.name, g.companyId); }).join('') + '</select>') + '</div>' +
      '<label class="cb"><input type="checkbox" name="open"' + (g.open ? ' checked' : '') + '> ' + t('sch.enableOpen') + '</label>' +
      '<h3 class="crole-h">' + t('sch.limits') + '</h3><div class="muted sub">' + t('sch.limitsSub') + '</div><div class="pol-grid">' + n('maxShift', t('sch.l.maxShift')) + n('minRest', t('sch.l.minRest')) + n('breakAfter', t('sch.l.breakAfter')) + n('breakMin', t('sch.l.breakMin')) +
      n('maxWeek', t('sch.l.maxWeek')) + n('maxMonth', t('sch.l.maxMonth')) + n('maxDays', t('sch.l.maxDays')) + '</div>' +
      '<label class="cb"><input type="checkbox" name="night"' + (L.night ? ' checked' : '') + '> ' + t('sch.night') + '</label><div class="pol-grid">' + fld(t('sch.nightFrom'), '<input type="time" name="nightFrom" value="' + esc(L.nightFrom || '21:00') + '">') + fld(t('sch.nightTo'), '<input type="time" name="nightTo" value="' + esc(L.nightTo || '06:00') + '">') + '</div>' +
      '<div class="m-foot"><button type="button" class="btn link" data-act="close">' + t('req.cancel') + '</button><button class="btn" type="submit">' + t('f.save') + '</button></div></form>';
  }
  function setSchAreas() {
    var as = orgCfg.sched.areas || [];
    return '<div class="muted sub">' + t('sch.areasSub') + '</div>' + (as.length ? '<div class="set-list">' + as.map(function (a, i) { var n = allActive().filter(function (e) { return e.area === a.id; }).length;
      return '<div class="set-row"><span class="sw" style="background:' + esc(a.color || '#94A3B8') + '"></span><div class="grow"><b>' + esc(a.name) + '</b><div class="muted">' + t('sch.defaultFor', { n: n }) + '</div></div><button type="button" class="btn sm outline" data-act="area-members" data-id="' + esc(a.id) + '">' + icon('users') + '<span>' + t('sch.defaultArea') + '</span></button>' +
        '<button type="button" class="btn sm outline danger icon" data-act="org-del2" data-path="sched.areas" data-i="' + i + '" title="' + esc(t('b.delete')) + '">' + icon('trash') + '</button></div>'; }).join('') + '</div>' : '<div class="muted set-empty">' + t('set.none') + '</div>') +
      '<form id="f-area" class="set-form"><div class="set-inline">' + fld(t('set.name'), '<input name="name" maxlength="60" required>') + fld(t('set.color'), '<input type="color" name="color" value="#60A5FA" class="w-color">') + '</div><button class="btn outline" type="submit">' + icon('plus') + t('set.add') + '</button></form>';
  }
  function areaName(id) { var a = (orgCfg.sched.areas || []).filter(function (x) { return x.id === id; })[0]; return a ? a.name : ''; }
  function setSchTemplates() {
    var ts2 = orgCfg.sched.templates || [], gs = orgCfg.sched.groups || [];
    return '<div class="muted sub">' + t('sch.tplSub') + '</div>' + (ts2.length ? '<div class="set-list">' + ts2.map(function (x, i) {
      return '<div class="set-row"><span class="sw" style="background:' + esc(x.color || '#3B82F6') + '"></span><div class="grow"><b>' + esc(x.name) + '</b>' + (x.open ? ' <span class="chip-st s-pending">' + t('sch.openShift') + '</span>' : '') + '<div class="muted">' + esc(x.start) + '–' + esc(x.end) + (x.brk ? ' · ' + t('sch.brkMin', { n: x.brk }) : '') + (x.area ? ' · ' + esc(areaName(x.area)) : '') + ' · ' + ((x.groups || []).length ? x.groups.map(function (g) { var gg = schGroup(g); return gg ? esc(gg.name) : ''; }).join(', ') : t('sch.allGroups')) + '</div></div>' +
        '<button type="button" class="btn sm outline danger icon" data-act="org-del2" data-path="sched.templates" data-i="' + i + '" title="' + esc(t('b.delete')) + '">' + icon('trash') + '</button></div>'; }).join('') + '</div>' : '<div class="muted set-empty">' + t('set.none') + '</div>') +
      '<form id="f-tpl" class="set-form"><div class="set-inline">' + fld(t('set.name'), '<input name="name" maxlength="60" required>') + fld(t('sch.start'), '<input type="time" name="start" value="09:00" required>') + fld(t('sch.end'), '<input type="time" name="end" value="17:00" required>') + '</div>' +
      '<div class="set-inline">' + fld(t('sch.brk'), '<input type="number" name="brk" min="0" max="240" value="0">') + fld(t('sch.area'), '<select name="area">' + opt('', t('f.none'), '') + (orgCfg.sched.areas || []).map(function (a) { return opt(a.id, a.name, ''); }).join('') + '</select>') + fld(t('set.color'), '<input type="color" name="color" value="#3B82F6" class="w-color">') + '</div>' +
      fld(t('sch.tplGroups'), '<div class="cks">' + gs.map(function (g) { return '<label class="cb"><input type="checkbox" name="groups" value="' + esc(g.id) + '"> ' + esc(g.name) + '</label>'; }).join('') + '</div>', t('sx.groupsHint')) +
      '<label class="cb"><input type="checkbox" name="open"> ' + t('sch.tplOpen') + '</label><button class="btn outline" type="submit">' + icon('plus') + t('set.add') + '</button></form>';
  }
  function setTsGeneral() {
    var c = orgCfg.ts, ck = function (k, lab) { return permCheck(k, c[k], t(lab)); };
    return '<form id="f-tsgen"><section class="set-sec"><h3>' + t('ts.admins') + '</h3><div class="muted sub">' + t('ts.adminsSub') + '</div>' + ck('empExport', 'ts.empExport') + '</section>' +
      '<section class="set-sec"><h3>' + t('ts.period') + '</h3><div class="pol-grid">' + fld(t('ts.periodLen'), '<select name="period">' + ['weekly', 'biweekly', 'semimonthly', 'monthly'].map(function (v) { return opt(v, t('ts.p.' + v), c.period); }).join('') + '</select>') +
        fld(t('ts.monthStart'), '<input type="number" name="monthStart" class="num-in" min="1" max="28" value="' + (+c.monthStart || 1) + '">') + '</div></section>' +
      '<section class="set-sec"><h3>' + t('ts.prefill') + '</h3>' + ['none', 'pattern', 'shifts'].map(function (v) { return '<label class="rb-line"><input type="radio" name="prefill" value="' + v + '"' + (c.prefill === v ? ' checked' : '') + '> ' + t('ts.pf.' + v) + '</label>'; }).join('') + ck('holZero', 'ts.holZero') +
        '<div class="pol-grid">' + fld(t('ts.dayHours'), '<input type="number" name="dayHours" class="num-in" min="1" max="24" step="0.5" value="' + (+c.dayHours || 8) + '">') + fld(t('ts.minOtDay'), '<input type="number" name="minOtDay" class="num-in" min="0" max="24" step="0.5" value="' + (+c.minOtDay || '') + '">', t('ts.minOtDayHint')) + '</div></section>' +
      '<section class="set-sec"><h3>' + t('ts.viewing') + '</h3>' + ck('showContract', 'ts.showContract') + ck('showDiff', 'ts.showDiff') + ck('showOt', 'ts.showOt') + ck('future', 'ts.future') + '</section>' +
      '<section class="set-sec"><h3>' + t('ts.editing') + '</h3>' + ck('clockIn', 'ts.clockIn') + ck('empEditClock', 'ts.empEditClock') + ck('autoAway', 'ts.autoAway') + ck('reduce', 'ts.reduce') + ck('editDays', 'ts.editDays') + ck('comments', 'ts.comments') + ck('exactBreaks', 'ts.exactBreaks') +
        fld(t('ts.maxBreak'), '<input type="number" name="maxBreak" class="num-in" min="0" max="480" value="' + (+c.maxBreak || '') + '">') + '</section>' +
      '<section class="set-sec"><h3>' + t('ts.alerts') + '</h3>' + ck('alertDiff', 'ts.alertDiff') + ck('alertMore', 'ts.alertMore') + fld(t('ts.alertOver'), '<input type="number" name="alertOver" class="num-in" min="0" max="24" step="0.5" value="' + (+c.alertOver || '') + '">') + '</section>' +
      '<div class="set-save"><button class="btn" type="submit">' + t('f.save') + '</button></div></form>';
  }
  function tsGroup(id) { return (orgCfg.ts.groups || []).filter(function (g) { return g.id === id; })[0]; }
  function setTsGroups() {
    var gs = orgCfg.ts.groups || [];
    return '<div class="muted sub">' + t('ts.groupsSub') + '</div>' + (gs.length ? '<div class="set-list">' + gs.map(function (g, i) {
      var mem = allActive().filter(function (e) { return e.tgroup === g.id; }), mgr = allActive().filter(function (e) { return (e.tgManage || []).indexOf(g.id) >= 0; }), op = otPolicyForGroup(g.id);
      return '<div class="set-row"><div class="grow"><b>' + esc(g.name) + '</b> · <span class="muted">' + esc(companyName(g.companyId)) + '</span><div class="muted">' + t('cos.people', { n: mem.length }) + ' · ' + t('sch.managers') + ': ' + (mgr.length ? mgr.map(function (e) { return esc(e.name); }).join(', ') : '—') + ' · ' + t('ts.otPolicy') + ': ' + esc(op ? op.name : t('ts.noOt')) + '</div></div>' +
        '<button type="button" class="btn sm outline" data-act="tg-members" data-id="' + esc(g.id) + '">' + icon('users') + '<span>' + t('sx.eligibility') + '</span></button><button type="button" class="btn sm outline" data-act="tg-managers" data-id="' + esc(g.id) + '">' + t('sch.managers') + '</button>' +
        '<button type="button" class="btn sm outline danger icon" data-act="org-del2" data-path="ts.groups" data-i="' + i + '" title="' + esc(t('b.delete')) + '">' + icon('trash') + '</button></div>'; }).join('') + '</div>' : '<div class="muted set-empty">' + t('set.none') + '</div>') +
      '<form id="f-tg" class="set-form"><div class="set-inline">' + fld(t('set.name'), '<input name="name" maxlength="60" required>') + fld(t('cos.company'), '<select name="companyId">' + state.companies.filter(function (c) { return isAdmin() || managesCo(c.id); }).map(function (c) { return opt(c.id, c.name, curCompany() || me().companyId); }).join('') + '</select>') + '</div><button class="btn outline" type="submit">' + icon('plus') + t('set.add') + '</button></form>';
  }
  function otPolicyForGroup(gid) { return (orgCfg.ts.otPolicies || []).filter(function (p) { return (p.groups || []).indexOf(gid) >= 0 || p.allGroups; })[0] || null; }
  function setTsOvertime() {
    var ps = orgCfg.ts.otPolicies || [];
    return '<div class="muted sub">' + t('ot.sub') + '</div>' + (ps.length ? '<div class="set-list">' + ps.map(function (op, i) {
      return '<div class="set-row"><div class="grow"><b>' + esc(op.name) + '</b><div class="muted">' + t('ot.m.' + op.method) + ' · ' + t('ot.toil.' + (op.toil || 'none')) + (op.toil && op.toil !== 'none' && op.toilPolicy ? ' → ' + esc(ltName(op.toilPolicy)) : '') +
        (op.method === 'daily' && (op.cats || []).length ? ' · ' + op.cats.map(function (c) { var cc = (orgCfg.ts.otCats || []).filter(function (z) { return z.id === c; })[0]; return cc ? esc(cc.name) : ''; }).join(', ') : '') + ' · ' + (op.allGroups ? t('ot.allGroups') : (op.groups || []).map(function (g) { var gg = tsGroup(g); return gg ? esc(gg.name) : ''; }).join(', ') || '—') + '</div></div>' +
        '<button type="button" class="btn sm outline icon" data-act="ot-edit" data-i="' + i + '" title="' + esc(t('set.edit')) + '">' + icon('edit') + '</button><button type="button" class="btn sm outline danger icon" data-act="org-del2" data-path="ts.otPolicies" data-i="' + i + '" title="' + esc(t('b.delete')) + '">' + icon('trash') + '</button></div>'; }).join('') + '</div>' : '<div class="muted set-empty">' + t('set.none') + '</div>') +
      '<button type="button" class="btn outline set-add" data-act="ot-new">' + icon('plus') + t('ot.add') + '</button>';
  }
  function otForm(i) {
    var op = i == null ? { name: '', method: 'daily', toil: 'none', toilPolicy: '', cats: [], groups: [], allGroups: false } : orgCfg.ts.otPolicies[i];
    return '<div class="m-head"><h2>' + t(i == null ? 'ot.add' : 'set.edit') + '</h2><button class="m-x" data-act="close">' + icon('x') + '</button></div><form id="f-ot" class="mform" data-i="' + (i == null ? '' : i) + '">' +
      fld(t('set.name') + ' *', '<input name="name" maxlength="60" required value="' + esc(op.name) + '">') +
      fld(t('ot.method'), ['daily', 'period', 'periodHidden'].map(function (v) { return '<label class="rb-line"><input type="radio" name="method" value="' + v + '"' + (op.method === v ? ' checked' : '') + '> <span><b>' + t('ot.m.' + v) + '</b> — <small>' + t('ot.md.' + v) + '</small></span></label>'; }).join('')) +
      fld(t('ot.toilQ'), '<select name="toil">' + ['none', 'all', 'split'].map(function (v) { return opt(v, t('ot.toil.' + v), op.toil || 'none'); }).join('') + '</select>') +
      fld(t('ot.toilPolicy'), '<select name="toilPolicy">' + opt('', t('f.none'), op.toilPolicy || '') + LT.map(function (p) { return opt(p.id, ltName(p.id), op.toilPolicy || ''); }).join('') + '</select>') +
      fld(t('ot.cats'), (orgCfg.ts.otCats || []).length ? '<div class="cks">' + orgCfg.ts.otCats.map(function (c) { return '<label class="cb"><input type="checkbox" name="cats" value="' + esc(c.id) + '"' + ((op.cats || []).indexOf(c.id) >= 0 ? ' checked' : '') + '> ' + esc(c.name) + '</label>'; }).join('') + '</div>' : '<div class="muted">' + t('ot.noCats') + '</div>', t('ot.catsHint')) +
      fld(t('ot.groups'), '<label class="cb"><input type="checkbox" name="allGroups"' + (op.allGroups ? ' checked' : '') + '> ' + t('ot.allGroups') + '</label><div class="cks">' + (orgCfg.ts.groups || []).map(function (g) { return '<label class="cb"><input type="checkbox" name="groups" value="' + esc(g.id) + '"' + ((op.groups || []).indexOf(g.id) >= 0 ? ' checked' : '') + '> ' + esc(g.name) + '</label>'; }).join('') + '</div>') +
      '<div class="m-foot"><button type="button" class="btn link" data-act="close">' + t('req.cancel') + '</button><button class="btn" type="submit">' + t('f.save') + '</button></div></form>';
  }
  function setTsCats() {
    var cs = orgCfg.ts.otCats || [];
    return '<div class="muted sub">' + t('ot.catsSub') + '</div>' + (cs.length ? '<div class="set-list">' + cs.map(function (c, i) {
      return '<div class="set-row"><div class="grow"><b>' + esc(c.name) + '</b><div class="muted">' + t('ot.range', { a: c.from || 0, b: c.to == null || c.to === '' ? '∞' : c.to }) + ' · ' + t('ot.d.' + c.days) + (c.rate ? ' · ×' + c.rate : '') + '</div></div>' +
        '<button type="button" class="btn sm outline danger icon" data-act="org-del2" data-path="ts.otCats" data-i="' + i + '" title="' + esc(t('b.delete')) + '">' + icon('trash') + '</button></div>'; }).join('') + '</div>' : '<div class="muted set-empty">' + t('set.none') + '</div>') +
      '<form id="f-otcat" class="set-form"><div class="set-inline">' + fld(t('set.name'), '<input name="name" maxlength="60" required>') + fld(t('ot.from'), '<input type="number" name="from" min="0" max="24" step="0.5" value="0">') + fld(t('ot.to'), '<input type="number" name="to" min="0" max="24" step="0.5" placeholder="∞">') + '</div>' +
      '<div class="set-inline">' + fld(t('ot.days'), '<select name="days">' + ['work', 'off', 'custom'].map(function (v) { return opt(v, t('ot.d.' + v), 'work'); }).join('') + '</select>') + fld(t('ot.rate'), '<input type="number" name="rate" min="1" max="5" step="0.05" placeholder="1.5">') + '</div><button class="btn outline" type="submit">' + icon('plus') + t('set.add') + '</button></form>';
  }
  function setTsZones() {
    var zs = orgCfg.ts.zones || [];
    return '<div class="muted sub">' + t('zn.sub') + '</div>' + (zs.length ? '<div class="set-list">' + zs.map(function (z, i) { var n = allActive().filter(function (e) { return e.zone === z.id; }).length;
      return '<div class="set-row"><div class="grow"><b>' + esc(z.name) + '</b><div class="muted">' + (+z.lat).toFixed(5) + ', ' + (+z.lng).toFixed(5) + ' · ' + t('zn.radius', { n: z.r }) + ' · ' + t('cos.people', { n: n }) + '</div></div><button type="button" class="btn sm outline" data-act="zone-members" data-id="' + esc(z.id) + '">' + icon('users') + '<span>' + t('sx.eligibility') + '</span></button>' +
        '<button type="button" class="btn sm outline danger icon" data-act="org-del2" data-path="ts.zones" data-i="' + i + '" title="' + esc(t('b.delete')) + '">' + icon('trash') + '</button></div>'; }).join('') + '</div>' : '<div class="muted set-empty">' + t('set.none') + '</div>') +
      '<form id="f-zone" class="set-form"><div class="set-inline">' + fld(t('set.name'), '<input name="name" maxlength="60" required>') + fld(t('zn.lat'), '<input type="number" name="lat" step="0.000001" required>') + fld(t('zn.lng'), '<input type="number" name="lng" step="0.000001" required>') + '</div>' +
      '<div class="set-inline">' + fld(t('zn.r'), '<input type="number" name="r" min="20" max="5000" value="150">') + '</div><div class="set-inline-row"><button type="button" class="btn sm outline" data-act="zone-here">' + icon('pin') + t('zn.here') + '</button><button class="btn outline" type="submit">' + icon('plus') + t('set.add') + '</button></div></form>';
  }
  function project(id) { return (orgCfg.ts.projects || []).filter(function (x) { return x.id === id; })[0]; }
  function setTsProjects() {
    var ps = orgCfg.ts.projects || [];
    return '<div class="muted sub">' + t('pj.sub') + '</div>' + (ps.length ? '<div class="set-list">' + ps.map(function (x, i) {
      var mgr = allActive().filter(function (e) { return (e.pmanage || []).indexOf(x.id) >= 0; });
      return '<div class="set-row' + (x.active === false ? ' off' : '') + '"><div class="grow"><b>' + esc(x.name) + '</b> · <span class="muted">' + esc(companyName(x.companyId)) + '</span><div class="muted">' + t('pj.pkgs') + ': ' + ((x.packages || []).map(esc).join(', ') || '—') + ' · ' + t('pj.managers') + ': ' + (mgr.map(function (e) { return esc(e.name); }).join(', ') || '—') + ' · ' + t('cos.people', { n: (x.members || []).length }) + '</div></div>' +
        '<button type="button" class="btn sm outline" data-act="pj-members" data-i="' + i + '">' + icon('users') + '<span>' + t('sx.eligibility') + '</span></button><button type="button" class="btn sm outline" data-act="pj-managers" data-id="' + esc(x.id) + '">' + t('pj.managers') + '</button>' +
        '<button type="button" class="btn sm outline" data-act="pj-toggle" data-i="' + i + '">' + t(x.active === false ? 'rcp.activate' : 'pj.close') + '</button><button type="button" class="btn sm outline danger icon" data-act="org-del2" data-path="ts.projects" data-i="' + i + '" title="' + esc(t('b.delete')) + '">' + icon('trash') + '</button></div>'; }).join('') + '</div>' : '<div class="muted set-empty">' + t('set.none') + '</div>') +
      '<form id="f-pj" class="set-form"><div class="set-inline">' + fld(t('set.name'), '<input name="name" maxlength="80" required>') + fld(t('cos.company'), '<select name="companyId">' + state.companies.filter(function (c) { return isAdmin() || managesCo(c.id); }).map(function (c) { return opt(c.id, c.name, curCompany() || me().companyId); }).join('') + '</select>') + '</div>' +
      fld(t('pj.pkgs'), '<input name="packages" maxlength="400" placeholder="' + esc(t('pj.pkgsPh')) + '">') + '<button class="btn outline" type="submit">' + icon('plus') + t('set.add') + '</button></form>';
  }
  /* ---- Settings > Permissions ---- */
  function permCheck(name, on, label) { return '<label class="cb"><input type="checkbox" name="' + name + '"' + (on !== false ? ' checked' : '') + '> ' + label + '</label>'; }
  function setPermGlobal() {
    var g = (orgCfg.perms || permsFrom(null)).global;
    return '<div class="muted sub">' + t('px.globalSub') + '</div><form id="f-pglobal">' +
      '<section class="set-sec"><h3>' + t('px.modules') + '</h3><div class="muted sub">' + t('px.modulesSub') + '</div><div class="cks">' + MODULES.filter(function (k) { return (k !== 'onboarding' || subAny('onboard')) && (k !== 'offboarding' || subAny('offboard')); }).map(function (k) { return permCheck('mod_' + k, g.modules[k], t('mod.' + k)); }).join('') + '</div></section>' +
      '<section class="set-sec"><h3>' + t('px.tabs') + '</h3>' + permCheck('personalTab', g.personalTab, t('prof.personal')) + permCheck('emergencyTab', g.emergencyTab, t('prof.emergency')) + '</section>' +
      '<section class="set-sec"><h3>' + t('px.fields') + '</h3><div class="cks">' + PERSONAL_SHOWABLE.map(function (k) { return permCheck('fld_' + k, g.fields[k], t('f.' + k)); }).join('') + '</div></section>' +
      '<section class="set-sec"><h3>' + t('px.widgets') + '</h3>' + permCheck('widgetBalance', g.widgetBalance, t('dash.balance')) + permCheck('widgetAnniv', g.widgetAnniv, t('dash.anniv')) +
      permCheck('annivJobs', g.annivJobs, t('px.annivJobs')) + permCheck('annivBdays', g.annivBdays, t('px.annivBdays')) + '</section>' +
      '<div class="set-save"><button class="btn" type="submit">' + t('f.save') + '</button></div></form>';
  }
  var ROLE_DESC = ['employee', 'manager', 'hr', 'admin'];
  function setPermRoles() {
    return '<div class="muted sub">' + t('px.rolesSub') + '</div><div class="set-list">' + ROLE_DESC.map(function (r) {
      var mem = allActive().filter(function (e) { return (e.role || 'employee') === r; });
      return '<div class="set-row"><div class="grow"><b>' + t('role.' + r) + '</b><div class="muted">' + t('px.role.' + r) + '</div><div class="muted role-mem">' +
        (mem.length ? mem.slice(0, 6).map(function (e) { return esc(e.name); }).join(', ') + (mem.length > 6 ? ' ' + t('px.andMore', { n: mem.length - 6 }) : '') : t('px.noMembers')) + '</div></div>' +
        (r === 'hr' ? '<span class="muted role-note">' + t('px.hrOnProfile') + '</span>' : '<button type="button" class="btn sm outline" data-act="role-members" data-id="' + r + '">' + icon('users') + '<span>' + t('sx.eligibility') + '</span></button>') + '</div>';
    }).join('') + '</div>' + customRolesHtml();
  }
  function customRolesHtml() {
    var rl = roleList();
    return '<h3 class="crole-h">' + t('crole.title') + '</h3><div class="muted sub">' + t('crole.sub') + '</div><div class="set-list">' + rl.map(function (r, i) {
      var mem = allActive().filter(function (e) { return (e.roles || []).indexOf(r.id) >= 0; });
      return '<div class="set-row"><div class="grow"><b>' + esc(roleName(r)) + '</b><div class="muted">' + (r.caps || []).map(function (c) { return t('cap.' + c); }).join(' · ') + '</div><div class="muted role-mem">' + (mem.length ? mem.map(function (e) { return esc(e.name); }).join(', ') : t('px.noMembers')) + '</div></div>' +
        '<button type="button" class="btn sm outline" data-act="crole-members" data-i="' + i + '">' + icon('users') + '<span>' + t('sx.eligibility') + '</span></button><button type="button" class="btn sm outline icon" data-act="crole-edit" data-i="' + i + '" title="' + esc(t('set.edit')) + '">' + icon('edit') + '</button>' +
        '<button type="button" class="btn sm outline danger icon" data-act="crole-del" data-i="' + i + '" title="' + esc(t('b.delete')) + '">' + icon('trash') + '</button></div>'; }).join('') + '</div>' +
      '<button type="button" class="btn outline set-add" data-act="crole-new">' + icon('plus') + t('crole.add') + '</button>';
  }
  function croleForm(i) {
    var r = i == null ? { name: '', caps: [] } : roleList()[i];
    return '<div class="m-head"><h2>' + t(i == null ? 'crole.add' : 'set.edit') + '</h2><button class="m-x" data-act="close">' + icon('x') + '</button></div><form id="f-crole" class="mform" data-i="' + (i == null ? '' : i) + '">' +
      fld(t('set.name') + ' *', '<input name="name" maxlength="60" required value="' + esc(i == null ? '' : roleName(r)) + '">') + fld(t('crole.caps'), '<div class="cks cks-1">' + CAPS.map(function (c) { return '<label class="cb"><input type="checkbox" name="cap" value="' + c + '"' + ((r.caps || []).indexOf(c) >= 0 ? ' checked' : '') + '> <span><b>' + t('cap.' + c) + '</b><br><small class="muted">' + t('capd.' + c) + '</small></span></label>'; }).join('') + '</div>') +
      '<div class="m-foot"><button type="button" class="btn link" data-act="close">' + t('req.cancel') + '</button><button class="btn" type="submit">' + t('f.save') + '</button></div></form>';
  }
  // members' capabilities are stored on their records (what the server rules read); recompute after a role or its members change
  function syncCaps() { state.employees.forEach(function (e) { var c = capsFor(e.roles); var cur = Array.isArray(e.caps) ? e.caps.slice().sort() : []; if (JSON.stringify(c) !== JSON.stringify(cur)) e.caps = c.length ? c : null; }); }
  function setPermMatrix() {
    var caps = [['m.request', 1, 1, 1, 1], ['m.calendar', 1, 1, 1, 1], ['m.approveTeam', 0, 1, 1, 1], ['m.seeTeamReq', 0, 1, 1, 1], ['m.personalOthers', 0, 0, 1, 1], ['m.editPeople', 0, 0, 1, 1],
      ['m.addPeople', 0, 0, 1, 1], ['m.branding', 0, 0, 1, 1], ['m.reports', 0, 0, 1, 1], ['m.allCompanies', 0, 0, 0, 1], ['m.roles', 0, 0, 0, 1], ['m.settings', 0, 0, 0, 1]];
    return '<div class="muted sub">' + t('px.matrixSub') + '</div><div class="wcard flush rep-wrap"><table class="list rep-table perm-table"><thead><tr><th></th>' + ROLE_DESC.map(function (r) { return '<th>' + t('role.' + r) + '</th>'; }).join('') + '</tr></thead><tbody>' +
      caps.map(function (c) { return '<tr><td>' + t('px.' + c[0]) + '</td>' + c.slice(1).map(function (v) { return '<td class="pm-' + (v ? 'y' : 'n') + '">' + (v ? '✓' : '–') + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div>' +
      '<h3 class="crole-h">' + t('crole.title') + '</h3><div class="wcard flush rep-wrap"><table class="list rep-table perm-table"><thead><tr><th></th>' + roleList().map(function (r) { return '<th>' + esc(roleName(r)) + '</th>'; }).join('') + '</tr></thead><tbody>' +
      CAPS.map(function (c) { return '<tr><td>' + t('cap.' + c) + '<div class="muted">' + t('capd.' + c) + '</div></td>' + roleList().map(function (r) { var on = (r.caps || []).indexOf(c) >= 0; return '<td class="pm-' + (on ? 'y' : 'n') + '">' + (on ? '✓' : '–') + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div>';
  }
  function setPermAdmins() {
    var ad = allActive().filter(function (e) { return e.role === 'admin'; });
    return '<div class="muted sub">' + t('px.adminsSub') + '</div><div class="set-list">' + ad.map(function (e) { return '<div class="set-row">' + avatar(e, 'sm') + '<div class="grow"><b>' + esc(e.name) + '</b><div class="muted">' + esc(e.title || '') + '</div></div></div>'; }).join('') + '</div>' +
      '<button type="button" class="btn outline set-add" data-act="role-members" data-id="admin">' + icon('users') + t('px.editAdmins') + '</button>';
  }
  function setPermEmployees() {
    var e = (orgCfg.perms || permsFrom(null)).emp;
    return '<form id="f-pemp"><section class="set-sec"><h3>' + t('px.view') + '</h3>' + permCheck('showTeamLeads', e.showTeamLeads, t('px.showTeamLeads')) + permCheck('seeEmails', e.seeEmails, t('px.seeEmails')) +
      '<div class="fld-sub cb-sub">' + t('px.seeEmailsHint') + '</div></section>' +
      '<section class="set-sec"><h3>' + t('px.cards') + '</h3><div class="muted sub">' + t('px.cardsSub') + '</div>' + permCheck('cardManager', e.cardManager, t('px.cardManager')) + permCheck('cardStart', e.cardStart, t('px.cardStart')) + '</section>' +
      '<section class="set-sec"><h3>' + t('px.edit') + '</h3>' + permCheck('selfStatus', e.selfStatus, t('px.selfStatus')) + permCheck('selfNationality', e.selfNationality, t('px.selfNationality')) + permCheck('selfPhoto', e.selfPhoto, t('px.selfPhoto')) + permCheck('selfDob', e.selfDob, t('px.selfDob')) + permCheck('selfBdayHide', e.selfBdayHide, t('px.selfBdayHide')) + '</section>' +
      '<div class="set-save"><button class="btn" type="submit">' + t('f.save') + '</button></div></form>';
  }
  /* ---- Settings > Announcements ---- */
  function setAnGeneral() {
    var a = orgCfg.announce || {};
    return '<form id="f-angen"><section class="set-sec">' + permCheck('enabled', a.enabled, t('anx.enabled')) + permCheck('hrPost', a.hrPost, t('anx.hrPost')) + '</section><div class="set-save"><button class="btn" type="submit">' + t('f.save') + '</button></div></form>';
  }
  function setAnTopics() {
    var tl = topicList();
    return '<div class="muted sub">' + t('anx.topicsSub') + '</div><div class="set-list">' + tl.map(function (x, i) {
      var n = state.posts.filter(function (p) { return p.topic === x.id; }).length;
      return '<div class="set-row"><div class="grow"><b>' + esc(topicName(x.id)) + '</b><div class="muted">' + t('anx.used', { n: n }) + '</div></div>' + rowBtns('topic-edit', 'topics', i) + '</div>'; }).join('') + '</div>' +
      '<form id="f-topic" class="set-form"><div class="set-inline">' + fld(t('set.name'), '<input name="name" maxlength="60" required>') + '</div><button class="btn outline" type="submit">' + icon('plus') + t('set.add') + '</button></form>';
  }
  /* ---- Settings > Onboarding / Offboarding ---- */
  function flowTasksPage(key) {
    var c = orgCfg[key];
    return '<div class="muted sub">' + t(key === 'onboard' ? 'obx.tasksSubOn' : 'obx.tasksSubOff') + '</div>' + (c.tasks.length ? '<div class="set-list">' + c.tasks.map(function (x, i) {
      return '<div class="set-row"><div class="grow"><b>' + esc(x.title) + '</b><div class="muted">' + (x.cat ? esc(x.cat) + ' · ' : '') + t('ob.who.' + (x.who || 'hr')) + ' · ' + t(key === 'onboard' ? 'obx.daysAfterStart' : 'obx.daysFromLeave', { n: +x.days || 0 }) + '</div></div>' +
        '<button type="button" class="btn sm outline danger icon" title="' + esc(t('b.delete')) + '" data-act="flow-del" data-key="' + key + '" data-what="tasks" data-i="' + i + '">' + icon('trash') + '</button></div>'; }).join('') + '</div>' : '<div class="muted set-empty">' + t('set.none') + '</div>') +
      '<form class="set-form f-ftask" data-key="' + key + '"><div class="set-inline">' + fld(t('ob.task'), '<input name="title" maxlength="200" required>') +
      fld(t('obx.category'), '<select name="cat">' + opt('', t('f.none'), '') + c.cats.map(function (z) { return opt(z, z, ''); }).join('') + '</select>') +
      fld(t('obx.who'), '<select name="who">' + ['hr', 'manager', 'employee'].map(function (w) { return opt(w, t('ob.who.' + w), 'hr'); }).join('') + '</select>') + '</div>' +
      fld(t(key === 'onboard' ? 'obx.dueOn' : 'obx.dueOff'), '<input type="number" name="days" class="num-in" min="-365" max="365" value="0">') + '<button class="btn outline" type="submit">' + icon('plus') + t('set.add') + '</button></form>';
  }
  function flowCatsPage(key) {
    var c = orgCfg[key];
    return '<div class="muted sub">' + t('obx.catsSub') + '</div>' + (c.cats.length ? '<div class="set-list">' + c.cats.map(function (x, i) {
      var n = c.tasks.filter(function (z) { return z.cat === x; }).length;
      return '<div class="set-row"><div class="grow"><b>' + esc(x) + '</b><div class="muted">' + t('obx.nTasks', { n: n }) + '</div></div><button type="button" class="btn sm outline danger icon" title="' + esc(t('b.delete')) + '" data-act="flow-del" data-key="' + key + '" data-what="cats" data-i="' + i + '">' + icon('trash') + '</button></div>'; }).join('') + '</div>' : '<div class="muted set-empty">' + t('set.none') + '</div>') +
      '<form class="set-form f-fcat" data-key="' + key + '"><div class="set-inline">' + fld(t('set.name'), '<input name="name" maxlength="60" required>') + '</div><button class="btn outline" type="submit">' + icon('plus') + t('set.add') + '</button></form>';
  }
  function flowsPage(key) {
    var c = orgCfg[key];
    return '<div class="muted sub">' + t('obx.flowsSub') + '</div>' + (c.flows.length ? '<div class="set-list">' + c.flows.map(function (f, i) {
      return '<div class="set-row"><div class="grow"><b>' + esc(f.name) + '</b><div class="muted">' + (f.tasks || []).map(function (tid) { var x = c.tasks.filter(function (z) { return z.id === tid; })[0]; return x ? esc(x.title) : ''; }).filter(Boolean).join(' · ') + '</div></div>' +
        '<button type="button" class="btn sm outline danger icon" title="' + esc(t('b.delete')) + '" data-act="flow-del" data-key="' + key + '" data-what="flows" data-i="' + i + '">' + icon('trash') + '</button></div>'; }).join('') + '</div>' : '<div class="muted set-empty">' + t('set.none') + '</div>') +
      (c.tasks.length ? '<form class="set-form f-flow" data-key="' + key + '">' + fld(t('set.name'), '<input name="name" maxlength="60" required>') + fld(t('obx.flowTasks'), '<div class="cks">' + c.tasks.map(function (x) { return '<label class="cb"><input type="checkbox" name="t" value="' + esc(x.id) + '" checked> ' + esc(x.title) + '</label>'; }).join('') + '</div>') +
        '<button class="btn outline" type="submit">' + icon('plus') + t('set.add') + '</button></form>' : '<div class="muted">' + t('obx.addTasksFirst') + '</div>');
  }
  function setOnAutos() {
    var c = orgCfg.onboard, teams = allTeams();
    return '<div class="muted sub">' + t('obx.autosSub') + '</div>' + (c.autos.length ? '<div class="set-list">' + c.autos.map(function (a, i) {
      var f = c.flows.filter(function (z) { return z.id === a.flow; })[0];
      return '<div class="set-row"><div class="grow"><b>' + (a.team ? esc(label(a.team)) : t('obx.anyTeam')) + '</b> → ' + esc(f ? f.name : '—') + '</div><button type="button" class="btn sm outline danger icon" title="' + esc(t('b.delete')) + '" data-act="flow-del" data-key="onboard" data-what="autos" data-i="' + i + '">' + icon('trash') + '</button></div>'; }).join('') + '</div>' : '<div class="muted set-empty">' + t('set.none') + '</div>') +
      (c.flows.length ? '<form id="f-auto" class="set-form"><div class="set-inline">' + fld(t('f.team'), '<select name="team">' + opt('', t('obx.anyTeam'), '') + teams.map(function (x) { return opt(x, label(x), ''); }).join('') + '</select>') +
        fld(t('obx.flow'), '<select name="flow">' + c.flows.map(function (f) { return opt(f.id, f.name, ''); }).join('') + '</select>') + '</div><button class="btn outline" type="submit">' + icon('plus') + t('set.add') + '</button></form>' : '<div class="muted">' + t('obx.addFlowsFirst') + '</div>');
  }
  function setHolidays() {
    var gs = orgCfg.holGroups || [];
    var h = '<div class="muted sub">' + t('set.extraHolSub') + '</div>';
    h += orgList(orgCfg.extraHol, 'extraHol', function (x) { return '<div class="grow"><b>' + (x.yearly ? fmtDM(x.date) + ' · ' + t('set.yearly') : fmtNum(x.date)) + '</b> · ' + esc(x.name) + (x.counts ? ' <span class="chip-st s-pending">' + t('sx.holCountsS') + '</span>' : '') +
      (Array.isArray(x.groups) && x.groups.length ? '<div class="muted">' + x.groups.map(groupName).filter(Boolean).map(esc).join(', ') + '</div>' : (gs.length ? '<div class="muted">' + t('sx.allGroups') + '</div>' : '')) + '</div>'; });
    h += '<form id="f-holtpl" class="set-inline-row hol-tpl"><span>' + t('sx.holTpl') + '</span><input type="number" name="year" class="num-in" min="2000" max="2100" value="' + (curYear() + 1) + '"><button class="btn sm outline" type="submit">' + icon('plus') + t('sx.holTplAdd') + '</button></form>';
    return h + '<form id="f-xhol" class="set-form"><div class="set-inline">' + fld(t('set.date'), '<input type="date" name="date" class="w-date">') + fld(t('set.name'), '<input name="name" maxlength="60" required>') + '</div>' +
      '<label class="cb"><input type="checkbox" name="yearly"> ' + t('set.yearly') + '</label><label class="cb"><input type="checkbox" name="counts"> ' + t('sx.holCounts') + '</label>' +
      (gs.length ? fld(t('sp.holgroups'), '<div class="cks">' + gs.map(function (g) { return '<label class="cb"><input type="checkbox" name="groups" value="' + esc(g.id) + '"> ' + esc(g.name) + '</label>'; }).join('') + '</div>', t('sx.groupsHint')) : '') +
      '<button class="btn outline" type="submit">' + icon('plus') + t('set.add') + '</button></form>';
  }
  function setWorkdays() {
    return '<div class="muted sub">' + t('set.workdaysSub') + '</div>' + orgList(orgCfg.workdays, 'workdays', function (x) { return '<div class="grow"><b>' + fmtNum(x.date) + '</b>' + (x.note ? ' · ' + esc(x.note) : '') + '</div>'; }) +
      '<form id="f-wday" class="set-form"><div class="set-inline">' + fld(t('set.date'), '<input type="date" name="date" class="w-date">') + fld(t('set.note'), '<input name="note" maxlength="60">') + '</div><button class="btn outline" type="submit">' + icon('plus') + t('set.add') + '</button></form>';
  }
  function setBlackout() {
    var pols = activeLT();
    return '<div class="muted sub">' + t('set.blackoutSub') + '</div>' + orgList(orgCfg.blackout, 'blackout', function (b) { return '<div class="grow"><b>' + fmtNum(b.from) + (b.to !== b.from ? ' – ' + fmtNum(b.to) : '') + '</b>' + (b.note ? ' · ' + esc(b.note) : '') +
      ((b.allow || []).length ? '<div class="muted">' + t('set.except') + ': ' + b.allow.map(function (x) { return esc(ltName(x)); }).join(', ') + '</div>' : '') + '</div>'; }) +
      '<form id="f-blk" class="set-form"><div class="set-inline">' + fld(t('set.from'), '<input type="date" name="from" class="w-date">') + fld(t('set.to'), '<input type="date" name="to" class="w-date">') + fld(t('set.note'), '<input name="note" maxlength="80">') + '</div>' +
      fld(t('set.except'), '<div class="cks">' + pols.map(function (p) { return '<label class="cb"><input type="checkbox" name="allow" value="' + esc(p.id) + '"> ' + esc(ltName(p.id)) + '</label>'; }).join('') + '</div>') +
      '<button class="btn outline" type="submit">' + icon('plus') + t('set.add') + '</button></form>';
  }
  function setPolicies() {
    var h = '<div class="set-list">' + LT.map(function (p) {
      var used = state.leaves.filter(function (l) { return l.type === p.id; }).length;
      return '<div class="set-row' + (p.active === false ? ' off' : '') + '"><span class="sw" style="background:' + p.c + '"></span><div class="grow"><b>' + esc(ltName(p.id)) + '</b>' +
        '<div class="muted">' + (p.allow == null ? t('set.unlimited') : t('set.allowance') + ': ' + t('to.days', { n: p.allow })) + ' · ' + (p.half !== false ? t('set.halfDays') + ' ✓' : t('set.halfDays') + ' ✗') +
        (p.mask ? ' · ' + t('set.inCalendar') + ': „' + t('lt.masked') + '“' : '') + ' · ' + t('to.requestsN', { n: used }) + '</div></div>' +
        '<span class="chip-st ' + (p.active === false ? 's-cancelled' : 's-approved') + '">' + t(p.active === false ? 'set.inactive' : 'set.active') + '</span>' +
        '<button type="button" class="btn sm outline" data-act="pol-elig" data-id="' + esc(p.id) + '">' + icon('users') + '<span>' + t('px2.eligibility') + (Array.isArray((p.x || {}).elig) ? ' (' + p.x.elig.length + ')' : '') + '</span></button>' +
        '<button type="button" class="btn sm outline" data-act="pol-edit" data-id="' + esc(p.id) + '">' + icon('edit') + '<span>' + t('set.edit') + '</span></button></div>';
    }).join('') + '</div>';
    return h + '<button type="button" class="btn outline set-add" data-act="pol-new">' + icon('plus') + t('set.addPolicy') + '</button>';
  }
  function policyForm(id) {
    var p = id ? ltOf(id) : { id: '', c: '#3B82F6', allow: null, name: '', half: true, mask: false, active: true, custom: true, x: {} }, isNew = !id, x = p.x || {};
    var std = !p.custom ? t('lt.' + p.id) : '', others = LT.filter(function (z) { return z.id !== p.id; });
    function ck(n, on, lab, hint) { return '<label class="cb"><input type="checkbox" name="' + n + '"' + (on ? ' checked' : '') + '> ' + lab + '</label>' + (hint ? '<div class="fld-sub cb-sub">' + hint + '</div>' : ''); }
    function num(n, v, lab, hint, ph) { return fld(lab, '<input type="number" name="' + n + '" class="num-in" min="0" step="0.5" value="' + (v == null || v === '' ? '' : v) + '"' + (ph ? ' placeholder="' + ph + '"' : '') + '>', hint); }
    function selP(n, v, lab, none) { return fld(lab, '<select name="' + n + '">' + opt('', none || t('f.none'), v || '') + others.map(function (z) { return opt(z.id, ltName(z.id), v || ''); }).join('') + '</select>'); }
    function sec(key, inner, open) { return '<details class="pol-sec"' + (open ? ' open' : '') + '><summary>' + t('ps.' + key) + '</summary><div class="pol-sec-b">' + inner + '</div></details>'; }
    var people = allActive().slice().sort(function (a, b) { return a.name.localeCompare(b.name); });
    var h = '<div class="m-head"><h2>' + t(isNew ? 'set.newPolicy' : 'set.editPolicy') + '</h2><button class="m-x" data-act="close">' + icon('x') + '</button></div><form id="f-pol" class="mform pol-form" data-id="' + esc(p.id) + '">';
    h += '<div class="two">' + fld(t('set.name') + (p.custom ? ' *' : ''), '<input name="name" maxlength="60" value="' + esc(p.name) + '"' + (std ? ' placeholder="' + esc(std) + '"' : ' required') + '>', std ? t('set.nameHint', { name: esc(std) }) : '') +
      fld(t('set.color'), '<input type="color" name="c" value="' + esc(p.c) + '" class="w-color">') + '</div>';
    h += fld(t('px2.desc'), '<textarea name="desc" rows="2" maxlength="500">' + esc(x.desc || '') + '</textarea>');
    h += sec('general', ck('active', p.active !== false, t('set.activeL')) + ck('showCal', x.showCal !== false, t('px2.showCal')) + ck('mask', p.mask, t('set.mask'), t('set.maskHint')), true);
    h += sec('conditions',
      ck('canRequest', x.canRequest !== false, t('px2.canRequest')) + ck('half', p.half !== false, t('set.allowHalf')) + ck('timespan', x.timespan, t('px2.timespan')) +
      num('probDays', x.probDays, t('px2.probDays'), t('px2.probHint')) + ck('noOver', x.noOver !== false, t('px2.noOver')) +
      '<div class="pol-grid">' + num('minNotice', x.minNotice, t('px2.minNotice')) + num('minDays', x.minDays, t('px2.minDays')) + num('maxDays', x.maxDays, t('px2.maxDays')) + num('maxConsec', x.maxConsec, t('px2.maxConsec')) + num('maxBlocks', x.maxBlocks, t('px2.maxBlocks')) + num('kit', x.kit, t('px2.kit')) + '</div>' +
      selP('reqUsed', x.reqUsed, t('px2.reqUsed')) + '<div class="pol-grid">' + num('evBefore', x.evBefore, t('px2.evBefore')) + num('evAfter', x.evAfter, t('px2.evAfter')) + '</div>');
    h += sec('allowance',
      fld(t('set.allowance'), '<input type="number" name="allow" min="0" max="366" step="0.5" value="' + (p.allow == null ? '' : p.allow) + '" placeholder="∞">', t('set.allowHint')) +
      '<div class="pol-grid">' + fld(t('px2.accrual'), '<select name="accrual">' + opt('year', t('px2.acc.year'), x.accrual || 'year') + opt('month', t('px2.acc.month'), x.accrual || 'year') + '</select>') +
      fld(t('px2.reset'), '<select name="reset">' + ['cal', 'fixed', 'start'].map(function (z) { return opt(z, t('px2.reset.' + z), x.reset || 'cal'); }).join('') + '</select>') +
      fld(t('px2.resetDate'), '<span class="inline2"><input type="number" name="rd" class="num-in" min="1" max="28" value="' + (+x.rd || 1) + '"><select name="rm">' + [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(function (m) { return opt(m, t('mon.' + m), +x.rm || 1); }).join('') + '</select></span>') + '</div>' +
      ck('monthStart', x.monthStart, t('px2.monthStart')) + ck('monthExpire', x.monthExpire, t('px2.monthExpire')) +
      fld(t('px2.monthAttr'), '<select name="monthAttr">' + opt('happens', t('px2.ma.happens'), x.monthAttr || 'happens') + opt('request', t('px2.ma.request'), x.monthAttr || 'happens') + '</select>') +
      '<div class="pol-grid">' + fld(t('px2.carry'), '<select name="carry">' + ['none', 'cap', 'all'].map(function (z) { return opt(z, t('px2.carry.' + z), x.carry || 'none'); }).join('') + '</select>') + num('carryCap', x.carryCap, t('px2.carryCap')) + num('maxAcc', x.maxAcc, t('px2.maxAcc')) + '</div>' +
      ck('negCarry', x.negCarry, t('px2.negCarry')) + ck('keep', x.keep, t('px2.keep')) + ck('termRecalc', x.termRecalc, t('px2.termRecalc')) +
      fld(t('px2.prorate'), '<select name="prorate">' + ['start', 'fullMonths', 'full', 'quarter1', 'quarter2'].map(function (z) { return opt(z, t('px2.pr.' + z), x.prorate || 'start'); }).join('') + '</select>') +
      num('lateDay', x.lateDay, t('px2.lateDay'), t('px2.lateDayHint')) +
      fld(t('px2.tiers'), '<input name="tiers" maxlength="100" value="' + esc(x.tiers || '') + '" placeholder="5:2, 10:4">', t('px2.tiersHint')) + num('perChild', x.perChild, t('px2.perChild')) +
      ck('shared', x.shared, t('px2.shared'), t('px2.sharedHint')) +
      fld(t('px2.noAccrue'), '<div class="cks">' + others.map(function (z) { return '<label class="cb"><input type="checkbox" name="noAccrue" value="' + esc(z.id) + '"' + ((x.noAccrue || []).indexOf(z.id) >= 0 ? ' checked' : '') + '> ' + esc(ltName(z.id)) + '</label>'; }).join('') + '</div>'));
    h += sec('workflow',
      ck('auto', x.auto, t('px2.auto')) +
      fld(t('px2.approvers'), '<div class="ap-multi">' + [0, 1, 2].map(function (k) { var cur = (x.approvers || [])[k] || ''; return '<select name="papr' + k + '">' + opt('', t('f.none'), cur) + people.map(function (e) { return opt(e.id, e.name, cur); }).join('') + '</select>'; }).join('') + '</div>') +
      ck('override', x.override, t('px2.override')) + selP('dupTo', x.dupTo, t('px2.dupTo')) +
      ck('rep', x.rep, t('px2.rep')) + ck('repReq', x.repReq, t('px2.repReq')) + ck('repTeam', x.repTeam, t('px2.repTeam')) + ck('repAway', x.repAway, t('px2.repAway')) +
      fld(t('px2.route'), '<select name="route">' + ['away', 'replacement', 'specified'].map(function (z) { return opt(z, t('px2.route.' + z), x.route || 'away'); }).join('') + '</select>') +
      fld(t('px2.routeTo'), '<select name="routeTo">' + opt('', t('f.none'), x.routeTo || '') + people.map(function (e) { return opt(e.id, e.name, x.routeTo || ''); }).join('') + '</select>'));
    h += sec('fields', fld(t('px2.details'), '<select name="details">' + ['show', 'required', 'hide'].map(function (z) { return opt(z, t('px2.det.' + z), x.details || 'show'); }).join('') + '</select>') +
      fld(t('px2.fields'), '<input name="fields" maxlength="300" value="' + esc((x.fields || []).join(', ')) + '" placeholder="' + esc(t('px2.fieldsPh')) + '">', t('px2.fieldsHint')) + '<div class="muted">' + t('px2.attachBlaze') + '</div>');
    h += sec('days', fld(t('px2.basis'), '<select name="basis">' + opt('pattern', t('px2.basis.pattern'), x.basis || 'pattern') + opt('calendar', t('px2.basis.calendar'), x.basis || 'pattern') + opt('shifts', t('px2.basis.shifts'), x.basis || 'pattern') + '</select>') +
      num('hours', x.hours == null ? 8 : x.hours, t('px2.hours')) + ck('wkWork', x.wkWork, t('px2.wkWork')) + ck('holWork', x.holWork, t('px2.holWork')));
    var del = !isNew && p.custom ? '<button type="button" class="btn link danger" data-act="pol-del" data-id="' + esc(p.id) + '">' + icon('trash') + t('set.delPolicy') + '</button>' : '';
    return h + '<div class="m-foot">' + del + '<span class="grow"></span><button type="button" class="btn link" data-act="close">' + t('req.cancel') + '</button><button class="btn" type="submit">' + t('f.save') + '</button></div></form>';
  }
  function readPolicyX(f, d) {
    var nb = function (k) { return d[k] === '' || d[k] == null ? null : Math.max(0, +d[k]); }, ck = function (k) { return !!(f[k] && f[k].checked); };
    return { desc: (d.desc || '').trim().slice(0, 500), showCal: ck('showCal'), canRequest: ck('canRequest'), timespan: ck('timespan'), probDays: nb('probDays'), noOver: ck('noOver'),
      minNotice: nb('minNotice'), minDays: nb('minDays'), maxDays: nb('maxDays'), maxConsec: nb('maxConsec'), maxBlocks: nb('maxBlocks'), kit: nb('kit'), reqUsed: d.reqUsed || '', evBefore: nb('evBefore'), evAfter: nb('evAfter'),
      accrual: d.accrual === 'month' ? 'month' : 'year', reset: d.reset || 'cal', rd: +d.rd || 1, rm: +d.rm || 1, monthStart: ck('monthStart'), monthExpire: ck('monthExpire'), monthAttr: d.monthAttr || 'happens',
      carry: d.carry || 'none', carryCap: nb('carryCap'), maxAcc: nb('maxAcc'), negCarry: ck('negCarry'), keep: ck('keep'), termRecalc: ck('termRecalc'), prorate: d.prorate || 'start', lateDay: nb('lateDay'),
      tiers: (d.tiers || '').trim().slice(0, 100), perChild: nb('perChild'), shared: ck('shared'), noAccrue: [].map.call(f.querySelectorAll('input[name="noAccrue"]:checked'), function (z) { return z.value; }),
      auto: ck('auto'), approvers: [d.papr0, d.papr1, d.papr2].filter(function (z, i, a) { return z && a.indexOf(z) === i; }), override: ck('override'), dupTo: d.dupTo || '',
      rep: ck('rep'), repReq: ck('repReq'), repTeam: ck('repTeam'), repAway: ck('repAway'), route: d.route || 'away', routeTo: d.routeTo || '',
      details: d.details || 'show', fields: (d.fields || '').split(',').map(function (z) { return z.trim().slice(0, 60); }).filter(Boolean).slice(0, 10),
      basis: d.basis || 'pattern', hours: d.hours === '' ? 8 : +d.hours, wkWork: ck('wkWork'), holWork: ck('holWork'), elig: null };
  }
  function setSecurity() {
    var cur = +orgCfg.idleMin || 0, opts = [0, 30, 60, 120, 240, 480, 1440];
    return '<section class="set-sec"><h3>' + t('set.idle') + '</h3><div class="muted sub">' + t('set.idleSub') + '</div>' +
      '<select id="set-idle" class="sel">' + opts.map(function (m) { return opt(m, m === 0 ? t('set.idleOff') : m < 60 ? t('set.minutes', { n: m }) : t('set.hours', { n: m / 60 }), cur); }).join('') + '</select></section>';
  }
  function readDates(f) { return { from: f.from ? f.from.value : '', to: f.to ? f.to.value : '', date: f.date ? f.date.value : '' }; }

  /* ================= time off page ================= */
  function vTimeoff() {
    var h = '<div class="sc-top"><button class="btn" data-act="new-leave">' + icon('plus') + t('b.request') + '</button></div>';
    var pend = pendingForMe().sort(function (a, b) { return a.from < b.from ? -1 : 1; });
    if (pend.length) h += '<h2 class="h2">' + t('to.awaiting') + '</h2><div class="hist">' + pend.map(histRow).join('') + '</div>';
    var list = state.leaves.filter(function (l) { return inScope(emp(l.empId)) && canSeeLeavesOf(l.empId) && pend.indexOf(l) < 0; }).sort(function (a, b) { return a.from < b.from ? 1 : -1; });
    h += '<h2 class="h2">' + t('to.history') + '</h2>';
    return h + (list.length ? '<div class="hist">' + list.map(histRow).join('') + '</div>' : '<div class="wcard"><div class="empty">' + t('to.none') + '</div></div>');
  }
  function histRow(l) {
    var e = emp(l.empId);
    var when = l.from === l.to ? fmtNum(l.from) + ', ' + partShort(l) : numRange(l);
    return '<div class="hrow"><div class="person" data-act="profile" data-id="' + e.id + '">' + avatar(e) + '<div class="person-t"><div class="pname">' + esc(e.name) + '</div><div class="pmeta">' + ltName(l.type) + '</div></div></div>' +
      '<div class="hdate">' + icon('calendar') + '<span>' + when + '</span></div>' + chip(l.status) + '<div class="hact">' + leaveActions(l) + '</div></div>';
  }

  /* ================= request time off modal (Sage form) ================= */
  function newReq() { var d = todayIso(); session.req = { type: '', mode: 'single', date: d, start: d, end: d, part: false, half: 'first', note: '', forId: session.userId, rep: '', t1: '', t2: '', event: '', kit: '', extra: {} }; }
  function reqWho() { return emp(session.req.forId) || me(); }
  // people HR/admins may book leave for (themselves included)
  function bookable() { return allActive().filter(function (e) { return e.id === session.userId || canManage(e); }).sort(function (a, b) { return a.name.localeCompare(b.name); }); }
  function reqRange(r) { var from = r.mode === 'single' ? r.date : r.start, to = r.mode === 'single' ? r.date : r.end; return { from: from, to: to }; }
  function reqDays(r) {
    var g = reqRange(r), e = reqWho(); if (!g.from || !g.to || g.to < g.from) return 0;
    if (r.mode === 'single') return isWorkday(g.from, e, r.type) ? (r.part ? 0.5 : 1) : 0;
    return Math.max(0, workdays(g.from, g.to, e, r.type) - (Math.max(0, +r.kit || 0)));
  }
  /* the requested days split by allowance period: [{ y, days }] */
  function reqYears(r) {
    var g = reqRange(r), e = reqWho();
    if (!g.from || !g.to || g.to < g.from) return [{ y: periodYear(e, r.type, todayIso()), days: 0 }];
    var lv = { empId: e.id, type: r.type, from: g.from, to: g.to, days: reqDays(r) }, out = [];
    for (var y = periodYear(e, r.type, g.from); y <= periodYear(e, r.type, g.to); y++) { var dd = yearPart(lv, y); if (dd || y === periodYear(e, r.type, g.from)) out.push({ y: y, days: dd }); }
    return out;
  }
  function availText(type, ys) {
    var e = reqWho();
    return ys.map(function (p) { var b = balance(e.id, type, p.y); return b.allow == null ? '' : ys.length === 1 && p.y === periodYear(e, type, todayIso()) ? t('req.daysAvail', { n: b.left }) : t('req.daysAvailY', { y: p.y, n: b.left }); }).filter(Boolean).join(' · ');
  }
  // colleagues who can stand in: same company (or team), not away on those dates unless away on a policy that allows it
  function replacementCands(r) {
    var e = reqWho(), x = polX(r.type), g = reqRange(r);
    return allActive().filter(function (c) {
      if (c.id === e.id || c.companyId !== e.companyId || (x.repTeam && c.dept !== e.dept)) return false;
      return !state.leaves.some(function (l) { return l.empId === c.id && (l.status === 'approved' || l.status === 'pending') && l.from <= g.to && l.to >= g.from && !polX(l.type).repAway; });
    }).sort(function (a, b) { return a.name.localeCompare(b.name); });
  }
  function reqPolicies() { var e = reqWho(), admin = e.id !== session.userId; return activeLT().filter(function (x) { return eligible(e, x.id) && (admin || (x.x || {}).canRequest !== false || hasHrTools()); }); }
  function reqForm() {
    var r = session.req, x = polX(r.type), b = r.type ? availText(r.type, reqYears(r)) : '', star = ' <span class="star">*</span>';
    var h = '<div class="m-head"><h2>' + t('req.title') + '</h2><button class="m-x" data-act="close">' + icon('x') + '</button></div><form id="f-req" class="mform">';
    h += '<div class="req-note"><span class="star">*</span> ' + t('req.required') + '</div>';
    if (hasHrTools()) h += fld(t('req.for'), '<select name="forId" id="req-for">' + bookable().map(function (e) { return opt(e.id, e.id === session.userId ? e.name + ' (' + t('req.me') + ')' : e.name, r.forId); }).join('') + '</select>');
    h += fld(t('req.policy') + star, '<select name="type" id="req-type">' + opt('', t('req.selectPolicy'), r.type) + reqPolicies().map(function (z) { return opt(z.id, ltName(z.id), r.type); }).join('') + '</select>', (x.desc ? esc(x.desc) + (b ? '<br>' : '') : '') + b);
    h += '<div class="m-sep"></div><div class="segbig"><button type="button" data-mode="single" class="' + (r.mode === 'single' ? 'on' : '') + '">' + t('req.single') + '</button><button type="button" data-mode="multi" class="' + (r.mode === 'multi' ? 'on' : '') + '">' + t('req.multi') + '</button></div>';
    if (r.mode === 'single') {
      h += fld(t('req.date') + star, '<input type="date" name="date" class="w-date" value="' + esc(r.date) + '">');
      if (r.type && ltOf(r.type).half === false) r.part = false;
      else h += '<label class="cb"><input type="checkbox" name="part"' + (r.part ? ' checked' : '') + '> ' + t('req.partDay') + '</label>';
      if (r.part) {
        h += '<div class="part"><div class="part-l">' + t('req.partOf') + '</div>' + ['first', 'second'].map(function (z) { return '<label class="rb"><input type="radio" name="half" value="' + z + '"' + (r.half === z ? ' checked' : '') + '><span><b>' + t('req.' + z) + '</b><small>' + t('req.hours') + '</small></span></label>'; }).join('') + '</div>';
        if (x.timespan) h += '<div class="two narrow">' + fld(t('req.t1') + star, '<input type="time" name="t1" value="' + esc(r.t1) + '">') + fld(t('req.t2') + star, '<input type="time" name="t2" value="' + esc(r.t2) + '">') + '</div>';
      }
    } else {
      h += '<div class="two narrow">' + fld(t('req.start') + star, '<input type="date" name="start" class="w-date" value="' + esc(r.start) + '">') + fld(t('req.end') + star, '<input type="date" name="end" class="w-date" value="' + esc(r.end) + '">') + '</div>';
      if (+x.kit) h += fld(t('req.kit'), '<input type="number" name="kit" min="0" max="' + (+x.kit) + '" value="' + esc(r.kit) + '">', t('req.kitHint', { n: +x.kit }));
      if (r.start && r.end && r.end >= r.start) { var ys = reqYears(r); h += '<div class="fld-sub">' + t('req.uses', { n: reqDays(r) }) + (ys.length > 1 ? ' ' + t('req.split', { parts: ys.map(function (q) { return q.y + ': ' + q.days; }).join(', ') }) : '') + '</div>'; }
    }
    if (+x.evBefore || +x.evAfter) h += fld(t('req.event') + star, '<input type="date" name="event" class="w-date" value="' + esc(r.event) + '">', t('req.eventHint', { b: +x.evBefore || 0, a: +x.evAfter || 0 }));
    if (x.rep) h += fld(t('req.replacement') + (x.repReq ? star : ''), '<select name="rep">' + opt('', t('f.none'), r.rep) + replacementCands(r).map(function (c) { return opt(c.id, c.name, r.rep); }).join('') + '</select>');
    if (x.details !== 'hide') h += fld(t('req.details') + (x.details === 'required' ? star : ''), '<textarea name="note" rows="2">' + esc(r.note) + '</textarea>');
    (Array.isArray(x.fields) ? x.fields : []).forEach(function (lab, i) { h += fld(esc(lab), '<input name="xf' + i + '" maxlength="300" value="' + esc((r.extra || {})[lab] || '') + '">'); });
    return h + '<div class="m-sep"></div><div class="m-foot"><button type="button" class="btn link" data-act="close">' + t('req.cancel') + '</button><button class="btn" type="submit">' + t('req.submit') + '</button></div></form>';
  }
  function readReq() {
    var f = $('f-req'); if (!f) return;
    var r = session.req, x = polX(f.type.value);
    if (f.forId) r.forId = f.forId.value || session.userId;
    r.type = f.type.value; r.note = f.note ? f.note.value : '';
    if (r.mode === 'single') { r.date = f.date.value; r.part = !!(f.part && f.part.checked); var hf = f.querySelector('input[name=half]:checked'); if (hf) r.half = hf.value; r.t1 = f.t1 ? f.t1.value : ''; r.t2 = f.t2 ? f.t2.value : ''; }
    else { r.start = f.start.value; r.end = f.end.value; r.kit = f.kit ? f.kit.value : ''; }
    r.event = f.event ? f.event.value : ''; r.rep = f.rep ? f.rep.value : '';
    r.extra = {}; (Array.isArray(x.fields) ? x.fields : []).forEach(function (lab, i) { var el = f['xf' + i]; if (el && el.value.trim()) r.extra[lab] = el.value.trim().slice(0, 300); });
  }
  function submitReq() {
    readReq();
    var r = session.req, e = reqWho(), x = polX(r.type), forOther = e.id !== session.userId, g = reqRange(r), from = g.from, to = g.to, part = null, days, today = todayIso();
    if (!r.type) { alert(t('m.policyReq')); return; }
    if (forOther && !canManage(e)) return;
    if (r.mode === 'single') {
      if (!r.date) { alert(t('m.dateReq')); return; }
      if (!isWorkday(r.date, e, r.type)) { alert(t('m.noWorkdays')); return; }
      if (r.part) { part = r.half; days = 0.5; if (x.timespan && (!r.t1 || !r.t2 || r.t2 <= r.t1)) { alert(t('m.timesReq')); return; } } else days = 1;
    } else {
      if (!r.start || !r.end) { alert(t('m.dateReq')); return; }
      if (r.end < r.start) { alert(t('m.endBeforeStart')); return; }
      if (+r.kit > +x.kit) { alert(t('m.kitMax', { n: +x.kit })); return; }
      days = reqDays(r); if (!days) { alert(t('m.noWorkdays')); return; }
    }
    var admin = forOther || canManage(e);   // HR/admins booking are not held to the request rules
    if (!admin) {
      if (!eligible(e, r.type) || x.canRequest === false) { alert(t('m.notAllowed')); return; }
      if (+x.probDays && e.startDate && from < addDays(e.startDate, +x.probDays)) { alert(t('m.probation', { date: fmtNum(addDays(e.startDate, +x.probDays)) })); return; }
      if (+x.minNotice && from < addDays(today, +x.minNotice)) { alert(t('m.minNotice', { n: +x.minNotice })); return; }
      if (+x.minDays && days < +x.minDays) { alert(t('m.minDays', { n: +x.minDays })); return; }
      if (+x.maxDays && days > +x.maxDays) { alert(t('m.maxDays', { n: +x.maxDays })); return; }
      if (+x.maxConsec && (parse(to) - parse(from)) / 864e5 + 1 > +x.maxConsec) { alert(t('m.maxConsec', { n: +x.maxConsec })); return; }
      if (x.reqUsed && ltOf(x.reqUsed)) { var rb = balance(e.id, x.reqUsed, periodYear(e, x.reqUsed, from)); if (rb.left != null && rb.left > 0) { alert(t('m.reqUsed', { name: ltName(x.reqUsed), n: rb.left })); return; } }
      if (+x.maxBlocks) { var py = periodYear(e, r.type, from), pr = periodOf(e, r.type, py), nb = state.leaves.filter(function (l) { return l.empId === e.id && l.type === r.type && (l.status === 'approved' || l.status === 'pending') && l.from >= pr.a && l.from <= pr.z; }).length; if (nb >= +x.maxBlocks) { alert(t('m.maxBlocks', { n: +x.maxBlocks })); return; } }
      if (x.details === 'required' && !r.note.trim()) { alert(t('m.detailsReq')); return; }
      var blk = blackoutHit(from, to, r.type);
      if (blk) { alert(t('m.blackout', { dates: fmtNum(blk.from) + (blk.to !== blk.from ? ' – ' + fmtNum(blk.to) : ''), note: blk.note ? ' (' + blk.note + ')' : '' })); return; }
    }
    if (+x.evBefore || +x.evAfter) {
      if (!r.event) { alert(t('m.eventReq')); return; }
      if (+x.evBefore && from < addDays(r.event, -x.evBefore)) { alert(t('m.evBefore', { n: +x.evBefore })); return; }
      if (+x.evAfter && to > addDays(r.event, +x.evAfter)) { alert(t('m.evAfter', { n: +x.evAfter })); return; }
    }
    if (x.rep && x.repReq && !r.rep) { alert(t('m.repReq')); return; }
    if (subOn('shifts', e.companyId) && !modReady(from)) { alert(t('mod.loading')); return; }
    var shRule = (orgCfg.sched.ruleBook || {})[r.type] || 'allow', onShifts = subOn('shifts', e.companyId) ? state.shifts.filter(function (sh) { return sh.empId === e.id && sh.published && sh.date >= from && sh.date <= to; }) : [];
    if (onShifts.length && shRule === 'deny' && !forOther) { alert(t('sch.e.bookDeny', { n: onShifts.length })); return; }
    var over = reqYears(r).filter(function (q) { var bb = balance(e.id, r.type, q.y); return bb.left != null && q.days > bb.left; })[0];
    if (over) {
      var ob = balance(e.id, r.type, over.y);
      if (x.noOver !== false && !admin) { alert(t('m.noOver', { left: ob.left })); return; }
      if (!confirm(over.y === periodYear(e, r.type, today) ? t('m.exceeds', { left: ob.left }) : t('m.exceedsY', { y: over.y, left: ob.left }))) return;
    }
    var now = today, status = forOther ? 'approved' : (x.auto ? 'approved' : 'pending');
    var lv = { id: newLeaveId(), empId: e.id, companyId: e.companyId, type: r.type, from: from, to: to, part: part, days: days, note: r.note, status: status, created: now, updated: now,
      decidedBy: forOther ? session.userId : null, replacement: r.rep || null, times: part && x.timespan ? r.t1 + '-' + r.t2 : null, event: r.event || null, kit: +r.kit || null,
      extra: Object.keys(r.extra || {}).length ? r.extra : null, dupOf: null, by: forOther ? session.userId : null };
    state.leaves.push(lv);
    if (x.dupTo && ltOf(x.dupTo) && x.dupTo !== r.type) state.leaves.push(Object.assign({}, lv, { id: newLeaveId(), type: x.dupTo, dupOf: lv.id, status: forOther ? 'approved' : (polX(x.dupTo).auto ? 'approved' : 'pending') }));
    // cover while away: the replacement, or the policy's named person, takes this person's approvals
    if (!forOther && (x.route === 'replacement' && r.rep || x.route === 'specified' && x.routeTo)) {
      state.delegations = state.delegations.filter(function (z) { return z.id !== e.id; }).concat([{ id: e.id, who: x.route === 'replacement' ? r.rep : x.routeTo, leaveId: lv.id, start: from, end: to, fromMs: parse(from).getTime(), untilMs: parse(to).getTime() + 864e5 - 1 }]);
    }
    if (onShifts.length && shRule === 'remove') { var gone3 = onShifts.map(function (z) { return z.id; }); state.shifts = state.shifts.filter(function (z) { return gone3.indexOf(z.id) < 0; }); }
    if (onShifts.length && (shRule === 'notify' || shRule === 'remove')) {
      var mgrs = {}; onShifts.forEach(function (sh) { state.employees.forEach(function (m) { if ((m.sgManage || []).indexOf(sh.groupId) >= 0 && m.id !== e.id) mgrs[m.id] = m; }); });
      Object.keys(mgrs).forEach(function (mid) { state.tasks.push({ id: newId('tasks'), empId: mid, companyId: mgrs[mid].companyId, kind: 'gen', title: t(shRule === 'remove' ? 'sch.taskRemoved' : 'sch.taskOverlap', { name: e.name, dates: numRange(lv), n: onShifts.length }).slice(0, 200), cat: '', who: 'employee', due: null, done: false, doneBy: null, doneAt: null, created: today, by: session.userId, recipe: null }); });
    }
    save(); closeModal(); render(); toast(t(status === 'approved' ? (forOther ? 't.added' : 't.autoApproved') : 't.requested'));
    runRecipes('leave', lv, status === 'approved' ? 'approved' : 'requested');
  }
  // Recipes: when something happens, create a task (sending email needs the Blaze plan and is not run)
  function recipeText(tpl, ctx) {
    var e = ctx.e, l = ctx.l, m = e && e.managerId ? emp(e.managerId) : null, dby = l && l.decidedBy ? emp(l.decidedBy) : null;
    var v = { employee: e ? e.name : '', employee_team: e ? label(e.dept) : '', employee_direct_manager: m ? m.name : '', employee_work_email: e ? e.email : '', employee_current_position: e ? (e.title || '') : '',
      timeoff_dates: l ? numRange(l) : '', timeoff_policy: l ? ltName(l.type) : '', timeoff_status: l ? t('ls.' + l.status) : '', timeoff_details: l ? (l.note || '') : '', timeoff_approved_by_full_name: dby ? dby.name : '', current_date: fmtNum(todayIso()) };
    return String(tpl || '').replace(/\[([a-z_]+)\]/g, function (all, k) { return k in v ? v[k] : all; });
  }
  function runRecipes(obj, rec, cond) {
    var e = obj === 'leave' ? emp(rec.empId) : rec; if (!e || !db) return;
    var made = false;
    (orgCfg.recipes || []).forEach(function (r) {
      if (r.active === false || r.action !== 'task' || r.object !== obj || r.cond !== cond) return;
      if (obj === 'leave' && r.policy && r.policy !== rec.type) return;
      if (r.scope && r.scope !== e.companyId) return;
      var target = r.target === 'employee' ? e.id : r.target === 'manager' ? e.managerId : r.targetId; if (!target || !emp(target)) return;
      var te = emp(target);
      state.tasks.push({ id: newId('tasks'), empId: te.id, companyId: te.companyId, kind: 'gen', title: recipeText(r.title, { e: e, l: obj === 'leave' ? rec : null }).slice(0, 200) || r.name, cat: '', who: 'employee',
        due: +r.dueDays ? addDays(todayIso(), +r.dueDays) : null, done: false, doneBy: null, doneAt: null, created: todayIso(), by: session.userId, recipe: r.id });
      made = true;
    });
    if (made) save();
  }
  var RECIPE_VARS = ['employee', 'employee_team', 'employee_direct_manager', 'employee_work_email', 'employee_current_position', 'timeoff_dates', 'timeoff_policy', 'timeoff_status', 'timeoff_details', 'timeoff_approved_by_full_name', 'current_date'];
  function setRecipes() {
    var rs = orgCfg.recipes || [];
    var h = '<div class="muted sub">' + t('rcp.sub') + '</div>' + (rs.length ? '<div class="set-list">' + rs.map(function (r, i) {
      var n = state.tasks.filter(function (k) { return k.recipe === r.id; }).length;
      return '<div class="set-row' + (r.active === false ? ' off' : '') + '"><div class="grow"><b>' + esc(r.name) + '</b> <span class="muted">(' + t('rcp.baked', { n: n }) + ')</span><div class="muted">' + recipeSummary(r) + '</div></div>' +
        '<button type="button" class="btn sm outline" data-act="rcp-toggle" data-i="' + i + '">' + t(r.active === false ? 'rcp.activate' : 'rcp.pause') + '</button><button type="button" class="btn sm outline icon" data-act="rcp-dup" data-i="' + i + '" title="' + esc(t('rcp.dup')) + '">' + icon('plus') + '</button>' +
        '<button type="button" class="btn sm outline icon" data-act="rcp-edit" data-i="' + i + '" title="' + esc(t('set.edit')) + '">' + icon('edit') + '</button><button type="button" class="btn sm outline danger icon" data-act="rcp-del" data-i="' + i + '" title="' + esc(t('b.delete')) + '">' + icon('trash') + '</button></div>'; }).join('') + '</div>' : '<div class="muted set-empty">' + t('set.none') + '</div>');
    return h + '<button type="button" class="btn outline set-add" data-act="rcp-new">' + icon('plus') + t('rcp.add') + '</button>';
  }
  function recipeSummary(r) {
    var who = r.target === 'employee' ? t('rcp.t.employee') : r.target === 'manager' ? t('rcp.t.manager') : (emp(r.targetId) ? emp(r.targetId).name : '—');
    return esc((r.object === 'leave' ? (r.policy ? ltName(r.policy) : t('to.allPolicies')) + ' · ' + t('rcp.c.' + r.cond) : t('rcp.o.employee') + ' · ' + t('rcp.c.' + r.cond)) + ' → ' + t('rcp.a.' + r.action) + ' · ' + who) + (r.action === 'email' ? ' <span class="chip-st s-cancelled">' + t('rcp.needsBlaze') + '</span>' : '');
  }
  function recipeForm(i) {
    var r = i == null ? { name: '', object: 'leave', policy: '', cond: 'approved', action: 'task', target: 'specific', targetId: '', title: '[employee]: [timeoff_policy] [timeoff_dates]', dueDays: 1, scope: '' } : (orgCfg.recipes || [])[i];
    var people = allActive().slice().sort(function (a, b) { return a.name.localeCompare(b.name); });
    return '<div class="m-head"><h2>' + t(i == null ? 'rcp.add' : 'set.edit') + '</h2><button class="m-x" data-act="close">' + icon('x') + '</button></div><form id="f-recipe" class="mform" data-i="' + (i == null ? '' : i) + '">' +
      fld(t('set.name') + ' *', '<input name="name" maxlength="80" required value="' + esc(r.name) + '">') +
      '<div class="two">' + fld(t('rcp.when'), '<select name="object">' + opt('leave', t('rcp.o.leave'), r.object) + opt('employee', t('rcp.o.employee'), r.object) + '</select>') +
      fld(t('rcp.policy'), '<select name="policy">' + opt('', t('to.allPolicies'), r.policy || '') + LT.map(function (z) { return opt(z.id, ltName(z.id), r.policy || ''); }).join('') + '</select>') + '</div>' +
      fld(t('rcp.cond'), '<select name="cond">' + ['requested', 'approved', 'rejected', 'cancelled', 'added', 'left'].map(function (c) { return opt(c, t('rcp.c.' + c), r.cond); }).join('') + '</select>', t('rcp.condHint')) +
      '<div class="two">' + fld(t('rcp.action'), '<select name="action">' + opt('task', t('rcp.a.task'), r.action) + opt('email', t('rcp.a.email') + ' (' + t('rcp.needsBlaze') + ')', r.action) + '</select>') +
      fld(t('rcp.target'), '<select name="target">' + ['specific', 'employee', 'manager'].map(function (z) { return opt(z, t('rcp.t.' + z), r.target); }).join('') + '</select>') + '</div>' +
      fld(t('rcp.targetId'), '<select name="targetId">' + opt('', t('f.none'), r.targetId || '') + people.map(function (e) { return opt(e.id, e.name, r.targetId || ''); }).join('') + '</select>') +
      fld(t('rcp.title'), '<input name="title" maxlength="200" value="' + esc(r.title || '') + '">', t('rcp.vars') + ' ' + RECIPE_VARS.map(function (v) { return '[' + v + ']'; }).join(' ')) +
      '<div class="two">' + fld(t('rcp.due'), '<input type="number" name="dueDays" class="num-in" min="0" max="365" value="' + (r.dueDays == null ? '' : r.dueDays) + '">') +
      fld(t('rcp.scope'), '<select name="scope">' + opt('', t('cos.all'), r.scope || '') + state.companies.map(function (c) { return opt(c.id, c.name, r.scope || ''); }).join('') + '</select>') + '</div>' +
      '<div class="m-foot"><button type="button" class="btn link" data-act="close">' + t('req.cancel') + '</button><button class="btn" type="submit">' + t('f.save') + '</button></div></form>';
  }

  /* ================= companies ================= */
  function setCompany(id) { session.company = id || ''; try { localStorage.setItem(COMPANY_KEY, session.company); } catch (e) { /* ignore */ } }
  /* ---- colour helpers ---- */
  function cRgb(h) { h = h.replace('#', ''); if (h.length === 3) h = h.replace(/(.)/g, '$1$1'); return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]; }
  function cHex(rgb) { return '#' + rgb.map(function (v) { v = Math.max(0, Math.min(255, Math.round(v))); return (v < 16 ? '0' : '') + v.toString(16); }).join(''); }
  function cMix(a, b, f) { var x = cRgb(a), y = cRgb(b); return cHex([0, 1, 2].map(function (i) { return x[i] + (y[i] - x[i]) * f; })); }
  function cLum(h) { var c = cRgb(h).map(function (v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; }
  function cDist(a, b) { var x = cRgb(a), y = cRgb(b); return Math.sqrt(Math.pow(x[0] - y[0], 2) + Math.pow(x[1] - y[1], 2) + Math.pow(x[2] - y[2], 2)); }
  /* Darken until white text on it passes WCAG AA (contrast >= 4.5). */
  function ensureDark(h) { for (var i = 0; i < 20 && cLum(h) > 0.18; i++) h = cMix(h, '#000000', 0.1); return h; }

  /* Pick the brand colours out of a logo: the most common strong colour, plus a clearly different second one. */
  function extractColors(img) {
    var w = 80, hgt = Math.max(1, Math.round(img.height * w / img.width)), cv = document.createElement('canvas');
    cv.width = w; cv.height = hgt;
    var ctx = cv.getContext('2d'); ctx.drawImage(img, 0, 0, w, hgt);
    var px = ctx.getImageData(0, 0, w, hgt).data, b = {};
    for (var i = 0; i < px.length; i += 4) {
      if (px[i + 3] < 160) continue;
      var r = px[i], g = px[i + 1], bl = px[i + 2], mx = Math.max(r, g, bl), mn = Math.min(r, g, bl);
      if (mn > 225) continue;                                    // background white / near white
      var k = (r >> 4) + ',' + (g >> 4) + ',' + (bl >> 4), e = b[k] || (b[k] = { n: 0, r: 0, g: 0, b: 0, s: 0 });
      e.n++; e.r += r; e.g += g; e.b += bl; e.s += mx ? (mx - mn) / mx : 0;
    }
    var list = Object.keys(b).map(function (k) { var e = b[k]; return { hex: cHex([e.r / e.n, e.g / e.n, e.b / e.n]), score: e.n * (0.35 + e.s / e.n) }; })
      .sort(function (x, y) { return y.score - x.score; });
    if (!list.length) return { primary: '#0D2951', accent: '#6F99C3' };
    var p = list[0].hex, a = null;
    for (var j = 1; j < list.length; j++) if (cDist(list[j].hex, p) > 90) { a = list[j].hex; break; }
    if (!a) a = cMix(p, '#ffffff', 0.45);
    if (cLum(a) < cLum(p)) { var tmp = p; p = a; a = tmp; }          // the darker one drives bars and buttons
    return { primary: ensureDark(p), accent: a };
  }
  /* Shrink the uploaded logo so it fits comfortably inside the company's Firestore document. */
  function logoDataUrl(img) {
    var scale = Math.min(1, 360 / img.width, 160 / img.height), cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(img.width * scale)); cv.height = Math.max(1, Math.round(img.height * scale));
    cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
    var url = cv.toDataURL('image/png');
    if (url.length > 250000) url = cv.toDataURL('image/webp', 0.85);
    return url.length > 350000 ? null : url;
  }
  function handleLogoFile(file) {
    if (!file || !session.coEdit) return;
    var nm = $('coe-name'); if (nm) session.coEdit.name = nm.value;
    var fr = new FileReader();
    fr.onload = function () {
      var img = new Image();
      img.onload = function () {
        var url = logoDataUrl(img); if (!url) { alert(t('cos.logoBig')); return; }
        var cols = extractColors(img);
        session.coEdit.logo = url; session.coEdit.primary = cols.primary; session.coEdit.accent = cols.accent;
        openModal(companyForm());
      };
      img.onerror = function () { alert(t('cos.logoBad')); };
      img.src = fr.result;
    };
    fr.readAsDataURL(file);
  }
  /* Profile photo: centre-cropped to a square, shrunk to 256 px JPEG (~15 KB) and kept on the employee record. */
  function photoDataUrl(img) {
    var side = Math.min(img.naturalWidth || img.width, img.naturalHeight || img.height), cv = document.createElement('canvas'), n = 256;
    cv.width = n; cv.height = n;
    var g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, n, n);
    g.drawImage(img, ((img.naturalWidth || img.width) - side) / 2, ((img.naturalHeight || img.height) - side) / 2, side, side, 0, 0, n, n);
    var url = cv.toDataURL('image/jpeg', 0.85);
    if (url.length > 90000) url = cv.toDataURL('image/jpeg', 0.7);
    return url.length > 110000 ? null : url;
  }
  function handlePhotoFile(file, id) {
    var e = emp(id); if (!file || !e || !(e.id === session.userId || canManage(e))) return;
    var fr = new FileReader();
    fr.onload = function () {
      var img = new Image();
      img.onload = function () {
        var url = photoDataUrl(img); if (!url) { alert(t('ph.bad')); return; }
        e.photo = url; save(); render(); toast(t('ph.saved'));
      };
      img.onerror = function () { alert(t('ph.bad')); };
      img.src = fr.result;
    };
    fr.onerror = function () { alert(t('ph.bad')); };
    fr.readAsDataURL(file);
  }
  function logoThumb(c) { return c.logo ? '<span class="co-logo"><img src="' + esc(c.logo) + '" alt=""></span>' : '<span class="co-logo empty">' + icon('building') + '</span>'; }
  function swatches(c) { return c.primary ? '<span class="co-sw"><i style="background:' + esc(c.primary) + '"></i><i style="background:' + esc(c.accent || c.primary) + '"></i></span>' : ''; }
  function companiesForm() {
    var h = '<div class="m-head"><h2>' + t('cos.title') + '</h2><button class="m-x" data-act="close">' + icon('x') + '</button></div><div class="mform">';
    h += '<p class="muted sub" style="margin:0 0 14px">' + t('cos.sub') + '</p><div class="co-list">';
    h += state.companies.filter(function (c) { return managesCo(c.id); }).map(function (c) {
      var n = state.employees.filter(function (e) { return e.companyId === c.id && e.status !== 'left'; }).length;
      return '<div class="co-row">' + logoThumb(c) + '<div class="grow"><b>' + esc(c.name) + '</b><div class="co-meta"><span class="muted">' + t('cos.people', { n: n }) + '</span>' + swatches(c) + '</div></div><div class="co-acts">' +
        '<button type="button" class="btn sm outline" data-act="co-view" data-id="' + esc(c.id) + '">' + t('cos.view') + '</button>' +
        '<button type="button" class="btn sm outline icon" title="' + esc(t('cos.edit')) + '" data-act="co-edit" data-id="' + esc(c.id) + '">' + icon('edit') + '</button>' +
        (isAdmin() ? '<button type="button" class="btn sm outline danger icon" title="' + esc(t('cos.del')) + '" data-act="co-del" data-id="' + esc(c.id) + '"' + (n ? ' disabled' : '') + '>' + icon('trash') + '</button>' : '') + '</div></div>';
    }).join('');
    h += '</div>' + (isAdmin() ? '<button type="button" class="btn outline" style="margin-top:14px" data-act="co-new">' + icon('plus') + t('cos.add') + '</button>' : '');
    return h + '<div class="m-sep" style="margin-top:18px"></div><div class="m-foot"><button type="button" class="btn" data-act="close">' + t('b.close') + '</button></div></div>';
  }
  function companyForm() {
    var c = session.coEdit, isNew = !c.id;
    var h = '<div class="m-head"><h2>' + (isNew ? t('cos.newTitle') : t('cos.edit')) + '</h2><button class="m-x" data-act="close">' + icon('x') + '</button></div><div class="mform">';
    h += fld(t('cos.name') + ' <span class="star">*</span>', '<input id="coe-name" value="' + esc(c.name) + '" placeholder="' + esc(t('cos.newName')) + '">');
    h += fld(t('cos.logo') + ' <span class="star">*</span>', '<label class="co-drop">' + (c.logo ? '<img src="' + esc(c.logo) + '" alt="">' : icon('building') + '<span>' + t('cos.noLogo') + '</span>') +
      '<span class="btn sm outline">' + (c.logo ? t('cos.change') : t('cos.upload')) + '</span><input type="file" id="coe-file" accept="image/*"></label>', t('cos.logoHint'));
    if (c.logo) {
      h += fld(t('cos.colors'), '<div class="co-colors"><label><input type="color" id="coe-primary" value="' + esc(c.primary) + '"><span>' + t('cos.primary') + '<small>' + esc(c.primary) + '</small></span></label>' +
        '<label><input type="color" id="coe-accent" value="' + esc(c.accent) + '"><span>' + t('cos.accent') + '<small>' + esc(c.accent) + '</small></span></label></div>', t('cos.auto'));
      h += fld(t('cos.preview'), '<div class="co-prev" style="--p:' + esc(c.primary) + ';--a:' + esc(c.accent) + '"><div class="co-prev-bar"><span class="tb-logo"><img src="' + esc(c.logo) + '" alt=""></span><b>HR</b></div>' +
        '<div class="co-prev-body"><span class="co-prev-nav">' + t('nav.dashboard') + '</span><span class="co-prev-btn">+ ' + t('b.request') + '</span><span class="co-prev-chip">' + t('cos.view') + '</span></div></div>');
    }
    return h + '<div class="m-sep"></div><div class="m-foot"><button type="button" class="btn link" data-act="co-back">' + t('cos.back') + '</button><button type="button" class="btn" data-act="co-save-one">' + t('cos.saveCo') + '</button></div></div>';
  }
  /* One-time upgrade of data created before companies existed (runs for admins). */
  function migrateCompanies() {
    if (!isAdmin()) return;
    var changed = false;
    if (!state.companies.length) { state.companies.push({ id: DEFAULT_COMPANY.id, name: DEFAULT_COMPANY.name }); changed = true; }
    var def = company(DEFAULT_COMPANY.id) ? DEFAULT_COMPANY.id : state.companies[0].id;
    state.employees.forEach(function (e) { if (!e.companyId) { e.companyId = def; changed = true; } });
    state.leaves.forEach(function (l) { if (!l.companyId) { var e = emp(l.empId); l.companyId = e ? e.companyId : def; changed = true; } });
    if (session.company && !company(session.company)) setCompany('');
    if (changed) save();
  }

  /* ================= employee search ================= */
  function updateSearch(q) {
    var box = $('sb-results'); if (!box) return;
    q = q.trim().toLowerCase();
    if (!q) { box.innerHTML = ''; box.classList.remove('show'); return; }
    var res = activeEmps().filter(function (e) { return e.name.toLowerCase().split(/\s+/).some(function (w) { return w.indexOf(q) === 0; }) || e.name.toLowerCase().indexOf(q) === 0; }).slice(0, 8);
    box.innerHTML = res.length ? res.map(function (e) { return '<a data-act="profile" data-id="' + e.id + '">' + avatar(e, 'xs') + '<span><b>' + esc(e.name) + '</b><small>' + esc(e.title) + '</small></span></a>'; }).join('') : '<div class="sb-none">' + t('sb.none') + '</div>';
    box.classList.add('show');
  }

  /* ================= events ================= */
  function findLeave(id) { return state.leaves.filter(function (x) { return x.id === id; })[0]; }
  function setStatus(l, s) { l.status = s; l.updated = todayIso(); if (s === 'approved' || s === 'rejected') l.decidedBy = session.userId; }

  document.addEventListener('click', function (ev) {
    var el = ev.target;
    var ddBtn = el.closest('[data-dd]');
    if (ddBtn) { var k = ddBtn.getAttribute('data-dd'); session.dd = session.dd === k ? null : k; if (ddBtn.closest('#main')) render(); else renderTopbar(); return; }
    if (session.dd === 'schmore') { session.dd = null; var ddo = document.querySelector('#main .dd.open'); if (ddo) ddo.classList.remove('open'); }   // menus inside the page close on any click
    if (session.dd && !el.closest('.dd-menu')) { session.dd = null; renderTopbar(); }
    if (!el.closest('.sb-search')) { var sr = $('sb-results'); if (sr) sr.classList.remove('show'); }
    var x;
    if ((x = el.closest('[data-lang]'))) { lang = x.getAttribute('data-lang'); try { localStorage.setItem(LANG_KEY, lang); } catch (e) { /* ignore */ } if (started) render(); else drawAuth(); return; }
    if ((x = el.closest('[data-co]'))) { setCompany(x.getAttribute('data-co')); session.dd = null; render(); return; }
    if ((x = el.closest('[data-go]'))) { go(x.getAttribute('data-go'), x.getAttribute('data-tab') ? { tab: x.getAttribute('data-tab') } : null); return; }
    if ((x = el.closest('[data-ptab]'))) { session.profileTab = x.getAttribute('data-ptab'); render(); return; }
    if ((x = el.closest('[data-rep]'))) { session.rep = x.getAttribute('data-rep'); var ry = navY(x); render(); pageChosen(ry); return; }
    if ((x = el.closest('[data-tstab]'))) { session.ts = session.ts || {}; session.ts.tab = x.getAttribute('data-tstab'); render(); return; }
    if ((x = el.closest('[data-tsemp]'))) { session.ts.emp = x.getAttribute('data-tsemp'); render(); return; }
    if ((x = el.closest('[data-setpage]'))) { session.setPage = x.getAttribute('data-setpage'); var sy = navY(x); render(); pageChosen(sy); return; }
    if ((x = el.closest('[data-cotab]'))) { session.companyTab = x.getAttribute('data-cotab'); render(); return; }
    if ((x = el.closest('#f-req [data-mode]'))) { readReq(); session.req.mode = x.getAttribute('data-mode'); openModal(reqForm()); return; }
    if (el.id === 'modal') { closeModal(); return; }
    x = el.closest('[data-act]');
    if (!x) return;
    var act = x.getAttribute('data-act'), id = x.getAttribute('data-id'), l = id ? findLeave(id) : null;
    switch (act) {
      case 'close': closeModal(); break;
      case 'manage-companies': if (!hasHrTools()) break; session.dd = null; renderTopbar(); openModal(companiesForm()); break;
      case 'co-new': if (!isAdmin()) break; session.coEdit = { id: null, name: '', logo: null, primary: null, accent: null }; openModal(companyForm()); break;
      case 'co-edit': { var ce = company(id); if (!ce || !managesCo(ce.id)) break; session.coEdit = { id: ce.id, name: ce.name, logo: ce.logo, primary: ce.primary, accent: ce.accent }; openModal(companyForm()); break; }
      case 'co-back': session.coEdit = null; openModal(companiesForm()); break;
      case 'co-save-one': {
        var ed = session.coEdit; if (!ed) break;
        ed.name = ($('coe-name') || {}).value ? $('coe-name').value.trim() : '';
        if (!ed.name) { alert(t('cos.nameReq')); break; }
        if (!ed.logo) { alert(t('cos.logoReq')); break; }
        if (ed.id ? !managesCo(ed.id) : !isAdmin()) break;
        var target = ed.id ? company(ed.id) : null;
        if (!target) { target = { id: db.collection('companies').doc().id }; state.companies.push(target); }
        target.name = ed.name; target.logo = ed.logo; target.primary = ed.primary; target.accent = ed.accent;
        state.companies.sort(function (a, b) { return a.name.localeCompare(b.name); });
        session.coEdit = null;
        save(); openModal(companiesForm()); render(); toast(t('t.saved')); break;
      }
      case 'co-del': {
        var co = company(id); if (!co || !isAdmin()) break;
        if (state.employees.some(function (e) { return e.companyId === id; })) { alert(t('cos.cantDel')); break; }
        if (!confirm(t('cos.delConfirm', { name: co.name }))) break;
        state.companies = state.companies.filter(function (c) { return c.id !== id; });
        if (session.company === id) setCompany('');
        save(); openModal(companiesForm()); render(); break;
      }
      case 'co-view': if (myCompanies().indexOf(id) < 0) break; setCompany(id); closeModal(); go(session.view === 'dashboard' ? 'dashboard' : 'company'); break;
      case 'signout': session.dd = null; if (auth) auth.signOut(); break;
      case 'profile': closeModal(); go('profile', { id: id }); break;
      case 'new-leave': session.dd = null; renderTopbar(); newReq(); openModal(reqForm()); break;
      case 'approve': if (l && canApprove(l)) { setStatus(l, 'approved'); save(); render(); toast(t('t.approved')); runRecipes('leave', l, 'approved'); } break;
      case 'reject': if (l && canApprove(l)) { setStatus(l, 'rejected'); save(); render(); toast(t('t.rejected')); runRecipes('leave', l, 'rejected'); } break;
      case 'cancel': if (l && l.empId === session.userId) { setStatus(l, 'cancelled'); state.delegations = state.delegations.filter(function (z) { return !(z.id === session.userId && z.leaveId === l.id); }); save(); render(); toast(t('t.withdrawn')); runRecipes('leave', l, 'cancelled'); } break;
      case 'prev': shiftCal(-1); render(); break;
      case 'next': shiftCal(1); render(); break;
      case 'today': session.calStart = session.calPeriod === 'month' ? monthStart(new Date()) : weekStart(new Date()); render(); break;
      case 'toggle-side': session.side = !session.side; try { localStorage.setItem(SIDE_KEY, session.side ? '1' : '0'); } catch (e) { /* ignore */ } renderSide(); break;
      case 'expand-search': session.side = false; try { localStorage.setItem(SIDE_KEY, '0'); } catch (e) { /* ignore */ } renderSide(); var s = $('emp-search'); if (s) s.focus(); break;
      case 'toggle-filters': session.filtersOpen = !session.filtersOpen; render(); break;
      case 'photo-del': { var pe = emp(id); if (pe && (pe.id === session.userId || canManage(pe)) && confirm(t('ph.removeQ'))) { pe.photo = null; save(); render(); toast(t('ph.gone')); } break; }
      case 'pol-edit': if (canSettings()) openModal(policyForm(id)); break;
      case 'pol-new': if (canSettings()) openModal(policyForm(null)); break;
      case 'pol-elig': { var pe5 = ltOf(id); if (!canSettings() || !pe5) break; var el = (pe5.x || {}).elig;
        openModal(memberPicker(ltName(id), 'f-elig', ' data-id="' + esc(id) + '"', function (e) { return Array.isArray(el) && el.indexOf(e.id) >= 0; }, '<label class="cb elig-all"><input type="checkbox" name="all"' + (Array.isArray(el) ? '' : ' checked') + '> ' + t('px2.everyone') + '</label>')); break; }
      case 'pol-del': {
        var pd = ltOf(id); if (!canSettings() || !pd.custom) break;
        var nUse = state.leaves.filter(function (z) { return z.type === id; }).length;
        if (nUse) { alert(t('set.inUse', { n: nUse })); break; }
        if (!confirm(t('set.delPolicyQ', { name: ltName(id) }))) break;
        LT = LT.filter(function (z) { return z.id !== id; }); closeModal(); saveOrg(); render(); break;
      }
      case 'hg-members': if (isAdmin()) openModal(hgMembersForm(id)); break;
      case 'sch-prev': case 'sch-next': { var P2 = schPeriod(), dir = act === 'sch-prev' ? -1 : 1; session.sch.start = P2.per === 'month' ? iso(new Date(+P2.from.slice(0, 4), +P2.from.slice(5, 7) - 1 + dir, 1)) : addDays(P2.from, dir * (P2.per === '2w' ? 14 : 7)); render(); break; }
      case 'sch-today': session.sch.start = iso(weekStart(new Date())); render(); break;
      case 'ts-prev': case 'ts-next': { session.ts = session.ts || {}; var Pt = tsPeriodOf(session.ts.day || todayIso()); session.ts.day = act === 'ts-prev' ? addDays(Pt.from, -1) : addDays(Pt.to, 1); render(); break; }
      case 'open-set': if (showSettings()) { session.setPage = x.getAttribute('data-page'); go('settings'); pageChosen(); } break;
      case 'ts-today': session.ts.day = todayIso(); render(); break;
      case 'rep-tsprev': case 'rep-tsnext': { var Pq2 = tsPeriodOf(session.repDay || todayIso()); session.repDay = act === 'rep-tsprev' ? addDays(Pq2.from, -1) : addDays(Pq2.to, 1); render(); break; }
      case 'ts-submit': { var cx = tsCtx(); if (cx.e.id !== session.userId) break; openModal(submitForm(cx.e, cx.P, cx.R)); break; }
      case 'ts-approve': { var ca = tsCtx(); if (!tsApprover(ca.e)) break; var sa = sheetOf(ca.e.id, ca.P.from);
        if (!sa) { submitSheet(ca.e, ca.P, ca.R, 0, true); sa = sheetOf(ca.e.id, ca.P.from); }
        Object.assign(sa, { status: 'approved', decidedBy: session.userId, decided: todayIso(), worked: ca.R.worked, contract: ca.R.contract, ot: ca.R.ot, cats: ca.R.cats }); save(); render(); toast(t('ts.approvedT')); break; }
      case 'ts-decline': { var cd = tsCtx(); if (tsApprover(cd.e) && sheetOf(cd.e.id, cd.P.from)) openModal(declineForm()); break; }
      case 'ts-export': { var ce = tsCtx(); if (!tsApprover(ce.e) && !orgCfg.ts.empExport) break;
        downloadTable(t('nav.timesheets') + ' ' + ce.e.name, [t('ts.day'), t('ts.contract'), t('sch.start'), t('sch.end'), t('ts.brk'), t('ts.worked'), t('ts.diff'), t('ts.overtime'), t('set.note')], ce.R.rows.map(function (r) { var v = r.entry || r.pre || {}; return [fmtNum(r.day), minsToH(r.exp), v.start || '', v.end || '', v.brk || 0, minsToH(r.worked), minsToH(r.worked - r.exp), minsToH(r.ot), (r.entry || {}).note || (r.leave ? leaveLook(r.leave).name : '')]; })); break; }
      case 'clock': { var cu = me(), cz = cu.zone ? (orgCfg.ts.zones || []).filter(function (q) { return q.id === cu.zone; })[0] : null;
        if (!cz) { doClock(null); break; }
        if (!navigator.geolocation) { alert(t('zn.noLoc')); break; }
        navigator.geolocation.getCurrentPosition(function (pos) { var dm = distM(pos.coords.latitude, pos.coords.longitude, +cz.lat, +cz.lng); if (dm > +cz.r + (pos.coords.accuracy || 0)) { alert(t('zn.outside', { name: cz.name, m: Math.round(dm) })); return; } doClock(pos); }, function () { alert(t('zn.noLoc')); }, { enableHighAccuracy: true, timeout: 15000 }); break; }
      case 'pt-del': { var pd2 = state.ptime.filter(function (z) { return z.id === id && z.empId === session.userId; })[0]; if (pd2 && confirm(t('sch.delQ'))) { state.ptime = state.ptime.filter(function (z) { return z.id !== id; }); save(); render(); } break; }
      case 'pt-submit': { var Pp = tsPeriodOf((session.ts || {}).day || todayIso()); state.ptime.forEach(function (z) { if (z.empId === session.userId && z.date >= Pp.from && z.date <= Pp.to && (z.status === 'draft' || z.status === 'declined')) z.status = 'submitted'; }); save(); render(); toast(t('ts.submitted')); break; }
      case 'pt-ok': case 'pt-no': { var pz = state.ptime.filter(function (z) { return z.id === id; })[0]; if (!pz || !((me().pmanage || []).indexOf(pz.project) >= 0 || isAdmin())) break; pz.status = act === 'pt-ok' ? 'approved' : 'declined'; pz.decidedBy = session.userId; save(); render(); break; }
      case 'shift-new': { var gid = session.sch.group; if (!schedMan(gid)) break; var ne2 = x.getAttribute('data-emp') || null; openModal(shiftForm({ groupId: gid, empId: ne2, date: x.getAttribute('data-d'), start: '09:00', end: '17:00', brk: 0, slots: 1 }, true)); break; }
      case 'shift-release': { var op4 = state.shifts.filter(function (z) { return z.id === id; })[0]; if (op4 && confirm(t('sch.releaseQ'))) { op4.takers = (op4.takers || []).filter(function (z) { return z !== session.userId; }); closeModal(); save(); render(); } break; }
      case 'shift-open': { var sh = state.shifts.filter(function (z) { return z.id === id; })[0]; if (!sh) break; if (!sh.empId && (sh.takers || []).indexOf(session.userId) >= 0 && !schedMan(sh.groupId)) { openModal(shiftView(Object.assign({}, sh, { openOf: sh.id, empId: session.userId }))); break; } if (schedMan(sh.groupId)) openModal(shiftForm(sh, false)); else openModal(shiftView(sh)); break; }
      case 'shift-del': { var sd = state.shifts.filter(function (z) { return z.id === id; })[0]; if (sd && schedMan(sd.groupId) && confirm(t('sch.delShiftQ'))) { state.shifts = state.shifts.filter(function (z) { return z.id !== id; }); closeModal(); save(); render(); } break; }
      case 'shift-copy': { var sc3 = state.shifts.filter(function (z) { return z.id === id; })[0]; if (!sc3 || !schedMan(sc3.groupId)) break; var tgt = prompt(t('sch.copyToQ'), addDays(sc3.date, 1)); if (!tgt || !/^\d{4}-\d{2}-\d{2}$/.test(tgt)) break;
        var cp = Object.assign({}, sc3, { id: newId('shifts'), date: tgt, published: false, takers: sc3.empId ? null : [], created: todayIso(), by: session.userId }); var pb = shiftProblem(cp); if (pb) { alert(pb); break; } state.shifts.push(cp); closeModal(); save(); render(); toast(t('t.saved')); break; }
      case 'open-day': openModal(openDayForm(session.sch.group, x.getAttribute('data-d'))); break;
      case 'shift-pick': { var op2 = state.shifts.filter(function (z) { return z.id === id; })[0]; if (!op2 || slotsLeft(op2) < 1) break; var pr = shiftProblem({ id: '_', empId: session.userId, groupId: op2.groupId, date: op2.date, start: op2.start, end: op2.end, brk: op2.brk }); if (pr) { alert(pr); break; }
        op2.takers = (op2.takers || []).concat([session.userId]); save(); openModal(openDayForm(op2.groupId, op2.date)); render(); toast(t('sch.picked')); break; }
      case 'shift-release-open': { var op3 = state.shifts.filter(function (z) { return z.id === id; })[0]; if (!op3 || !confirm(t('sch.releaseQ'))) break; op3.takers = (op3.takers || []).filter(function (z) { return z !== session.userId; }); save(); openModal(openDayForm(op3.groupId, op3.date)); render(); break; }
      case 'avail-new': if (orgCfg.sched.avail !== false) openModal(availForm(null, x.getAttribute('data-d'))); break;
      case 'avail-open': { var av2 = state.avail.filter(function (z) { return z.id === id; })[0]; if (av2 && av2.empId === session.userId) openModal(availForm(av2)); else if (av2) toast(t('av.' + av2.kind) + (av2.note ? ': ' + av2.note : '')); break; }
      case 'avail-del': { if (confirm(t('sch.delQ'))) { state.avail = state.avail.filter(function (z) { return !(z.id === id && z.empId === session.userId); }); closeModal(); save(); render(); } break; }
      case 'sch-publish': if (mySchedGroups().length) openModal(publishForm()); break;
      case 'sch-copy': if (schedMan(session.sch.group)) { session.sch.period = 'week'; openModal(copyForm()); } break;
      case 'sch-clear': if (schedMan(session.sch.group)) openModal(clearForm()); break;
      case 'sch-download': { session.dd = null; var Pd = schPeriod(), gd = schGroup(session.sch.group), man2 = schedMan(gd.id);
        downloadTable(t('nav.schedule') + ' ' + gd.name, [t('f.name'), t('set.date'), t('sch.start'), t('sch.end'), t('sch.brk'), t('sch.hours'), t('sch.shiftName'), t('sch.area'), t('to.status')], state.shifts.filter(function (sh) { return sh.groupId === gd.id && sh.date >= Pd.from && sh.date <= Pd.to && (man2 || sh.published); }).sort(function (a, b) { return (a.date + a.start) < (b.date + b.start) ? -1 : 1; })
          .map(function (sh) { return [sh.empId ? (emp(sh.empId) || {}).name : t('sch.openShift'), fmtNum(sh.date), sh.start, sh.end, sh.brk || 0, minsToH(shiftMins(sh)), sh.name || '', areaName(sh.area), sh.published ? t('sch.published') : t('sch.draft')]; })); break; }
      case 'sch-workload': session.dd = null; openModal(workloadForm()); break;
      case 'sch-ics': session.dd = null; exportShiftIcs(); break;
      case 'org-del2': { if (!canSettings()) break; var pth = x.getAttribute('data-path').split('.'), arr = orgCfg[pth[0]][pth[1]], gi = +x.getAttribute('data-i'); if (!Array.isArray(arr) || !confirm(t('sch.delQ'))) break; orgCfg[pth[0]][pth[1]] = arr.filter(function (z, i) { return i !== gi; }); saveOrg(); render(); break; }
      case 'sg-new': if (canSettings()) openModal(sgForm(null)); break;
      case 'sg-edit': if (canSettings()) openModal(sgForm(+x.getAttribute('data-i'))); break;
      case 'sg-members': { var sg = schGroup(id); if (sg && isAdmin()) openModal(memberPicker(sg.name, 'f-sgmem', ' data-id="' + esc(id) + '" data-f="sgroups"', function (e) { return (e.sgroups || []).indexOf(id) >= 0; })); break; }
      case 'sg-managers': { var sg2 = schGroup(id); if (sg2 && isAdmin()) openModal(memberPicker(sg2.name + ' · ' + t('sch.managers'), 'f-sgmem', ' data-id="' + esc(id) + '" data-f="sgManage"', function (e) { return (e.sgManage || []).indexOf(id) >= 0; })); break; }
      case 'tg-members': { var tg2 = tsGroup(id); if (tg2 && isAdmin()) openModal(memberPicker(tg2.name, 'f-tgmem', ' data-id="' + esc(id) + '"', function (e) { return e.tgroup === id; }, t('ts.oneGroup'))); break; }
      case 'tg-managers': { var tg3 = tsGroup(id); if (tg3 && isAdmin()) openModal(memberPicker(tg3.name + ' · ' + t('sch.managers'), 'f-sgmem', ' data-id="' + esc(id) + '" data-f="tgManage"', function (e) { return (e.tgManage || []).indexOf(id) >= 0; })); break; }
      case 'area-members': if (isAdmin()) openModal(memberPicker(areaName(id), 'f-areamem', ' data-id="' + esc(id) + '"', function (e) { return e.area === id; })); break;
      case 'zone-members': { var zz = (orgCfg.ts.zones || []).filter(function (z) { return z.id === id; })[0]; if (zz && isAdmin()) openModal(memberPicker(zz.name, 'f-zonemem', ' data-id="' + esc(id) + '"', function (e) { return e.zone === id; })); break; }
      case 'zone-here': if (navigator.geolocation) navigator.geolocation.getCurrentPosition(function (pos) { var zf = $('f-zone'); if (zf) { zf.lat.value = pos.coords.latitude.toFixed(6); zf.lng.value = pos.coords.longitude.toFixed(6); } }, function () { alert(t('zn.noLoc')); }); break;
      case 'ot-new': if (canSettings()) openModal(otForm(null)); break;
      case 'ot-edit': if (canSettings()) openModal(otForm(+x.getAttribute('data-i'))); break;
      case 'pj-members': { var pj = orgCfg.ts.projects[+x.getAttribute('data-i')]; if (pj && isAdmin()) openModal(memberPicker(pj.name, 'f-pjmem', ' data-i="' + x.getAttribute('data-i') + '"', function (e) { return (pj.members || []).indexOf(e.id) >= 0; })); break; }
      case 'pj-managers': { var pj2 = project(id); if (pj2 && isAdmin()) openModal(memberPicker(pj2.name + ' · ' + t('pj.managers'), 'f-sgmem', ' data-id="' + esc(id) + '" data-f="pmanage"', function (e) { return (e.pmanage || []).indexOf(id) >= 0; })); break; }
      case 'pj-toggle': { var pj3 = orgCfg.ts.projects[+x.getAttribute('data-i')]; if (pj3 && canSettings()) { pj3.active = pj3.active === false; saveOrg(); render(); } break; }
      case 'rec-new': { var re = emp(id), rk = x.getAttribute('data-kind'); if (re && recWrite(re, rk)) openModal(recForm(rk, re.id, null)); break; }
      case 'rec-edit': { var rr = state.records.filter(function (z) { return z.id === id; })[0]; if (rr && recWrite(emp(rr.empId), rr.kind)) openModal(recForm(rr.kind, rr.empId, rr)); break; }
      case 'rec-del': { var rd = state.records.filter(function (z) { return z.id === id; })[0]; if (rd && recWrite(emp(rd.empId), rd.kind) && confirm(t('rc.delQ'))) { state.records = state.records.filter(function (z) { return z.id !== id; }); save(); render(); } break; }
      case 'kid-add': {   // add an empty row in place, so edits not yet saved stay in the form
        var kf = $('f-personal'); if (!kf) break; var kn = kf.querySelector('input[name="kidsN"]'), i5 = +kn.value || 0, ccf5 = (orgCfg.customFields || []).filter(function (c) { return c.section === 'child'; });
        var row = document.createElement('div'); row.className = 'kid-row';
        row.innerHTML = '<input name="kname_' + i5 + '" placeholder="' + esc(t('f.name')) + '"><input type="date" name="kdob_' + i5 + '">' + ccf5.map(function (c) { return c.type === 'select' ? '<select name="kc_' + i5 + '_' + c.id + '">' + opt('', esc(c.name), '') + (c.options || []).map(function (o) { return opt(o, o, ''); }).join('') + '</select>' : '<input name="kc_' + i5 + '_' + c.id + '" type="' + (c.type === 'number' ? 'number' : c.type === 'date' ? 'date' : 'text') + '" placeholder="' + esc(c.name) + '">'; }).join('');
        x.parentNode.insertBefore(row, x); kn.value = i5 + 1; row.querySelector('input').focus(); break;
      }
      case 'kid-del': { var kf2 = $('f-personal'); if (!kf2) break; var kp2 = emp(kf2.getAttribute('data-id')), pd3 = state.personal[kp2.id]; if (pd3 && Array.isArray(pd3.kids)) { pd3.kids = pd3.kids.filter(function (z, i) { return i !== +x.getAttribute('data-i'); }); save(); render(); } break; }
      case 'ph-del': { var pe4 = emp(id); if (isAdmin() && pe4 && Array.isArray(pe4.patternHist)) { pe4.patternHist = pe4.patternHist.filter(function (z, i) { return i !== +x.getAttribute('data-i'); }); if (!pe4.patternHist.length) pe4.patternHist = null; holCache = {}; save(); render(); } break; }
      case 'post-new': if (canPost()) openModal(postForm(null)); break;
      case 'post-view': { var pv = state.posts.filter(function (z) { return z.id === id; })[0]; if (pv) openModal(postView(pv)); break; }
      case 'post-edit': { var pe2 = state.posts.filter(function (z) { return z.id === id; })[0]; if (pe2 && canEditPost(pe2)) openModal(postForm(pe2)); break; }
      case 'post-del': { var pd2 = state.posts.filter(function (z) { return z.id === id; })[0]; if (pd2 && canEditPost(pd2) && confirm(t('an.delQ'))) { state.posts = state.posts.filter(function (z) { return z.id !== id; }); closeModal(); save(); render(); } break; }
      case 'task-del': { var td = state.tasks.filter(function (z) { return z.id === id; })[0]; if (td && (canManage(emp(td.empId)) || (td.kind === 'gen' && td.by === session.userId)) && confirm(t('ob.delQ'))) { state.tasks = state.tasks.filter(function (z) { return z.id !== id; }); save(); render(); } break; }
      case 'topic-edit': { var ti = +x.getAttribute('data-i'), tt = topicList()[ti]; if (canSettings() && tt) openModal(renameForm('topics', ti, topicName(tt.id))); break; }
      case 'flow-del': {
        var fk = x.getAttribute('data-key'), fw = x.getAttribute('data-what'), fi = +x.getAttribute('data-i'); if (!canSettings()) break;
        var gone2 = orgCfg[fk][fw][fi]; orgCfg[fk][fw] = orgCfg[fk][fw].filter(function (z, i) { return i !== fi; });
        if (fw === 'tasks' && gone2) orgCfg[fk].flows.forEach(function (f) { f.tasks = (f.tasks || []).filter(function (z) { return z !== gone2.id; }); });
        if (fw === 'flows' && gone2 && orgCfg[fk].autos) orgCfg[fk].autos = orgCfg[fk].autos.filter(function (a) { return a.flow !== gone2.id; });
        saveOrg(); render(); break;
      }
      case 'rcp-new': if (canSettings()) openModal(recipeForm(null)); break;
      case 'rcp-edit': if (canSettings()) openModal(recipeForm(+x.getAttribute('data-i'))); break;
      case 'rcp-toggle': { var ri3 = +x.getAttribute('data-i'); if (canSettings() && orgCfg.recipes[ri3]) { orgCfg.recipes[ri3].active = orgCfg.recipes[ri3].active === false; saveOrg(); render(); } break; }
      case 'rcp-dup': { var ri4 = +x.getAttribute('data-i'), rc4 = orgCfg.recipes[ri4]; if (canSettings() && rc4) { orgCfg.recipes = orgCfg.recipes.concat([Object.assign({}, rc4, { id: 'c' + Date.now().toString(36), name: rc4.name + ' (2)' })]); saveOrg(); render(); } break; }
      case 'rcp-del': { var ri5 = +x.getAttribute('data-i'); if (canSettings() && orgCfg.recipes[ri5] && confirm(t('rcp.delQ'))) { orgCfg.recipes = orgCfg.recipes.filter(function (z, i) { return i !== ri5; }); saveOrg(); render(); } break; }
      case 'crole-new': if (isAdmin()) openModal(croleForm(null)); break;
      case 'crole-edit': if (isAdmin()) openModal(croleForm(+x.getAttribute('data-i'))); break;
      case 'crole-del': { var ci = +x.getAttribute('data-i'), cr = roleList()[ci]; if (!isAdmin() || !cr || !confirm(t('crole.delQ', { name: roleName(cr) }))) break;
        orgCfg.roles = roleList().filter(function (z, i) { return i !== ci; }); state.employees.forEach(function (e) { if ((e.roles || []).indexOf(cr.id) >= 0) { e.roles = e.roles.filter(function (z) { return z !== cr.id; }); if (!e.roles.length) e.roles = null; } }); syncCaps(); saveOrg(); save(); render(); break; }
      case 'crole-members': { var cm = roleList()[+x.getAttribute('data-i')]; if (isAdmin() && cm) openModal(memberPicker(roleName(cm), 'f-cromem', ' data-id="' + esc(cm.id) + '"', function (e) { return (e.roles || []).indexOf(cm.id) >= 0; })); break; }
      case 'role-members': if (isAdmin()) openModal(memberPicker(t('role.' + id), 'f-rolemem', ' data-id="' + esc(id) + '"', function (e) { return (e.role || 'employee') === id; }, t('px.roleMemSub'))); break;
      case 'name-edit': { var nk = x.getAttribute('data-key'), ni = +x.getAttribute('data-i'), nl = nk === 'locations' && !(orgCfg.locations || []).length ? LOCATIONS : (orgCfg[nk] || []); if (canSettings()) openModal(renameForm(nk, ni, nl[ni] || '')); break; }
      case 'name-members': { var mk = x.getAttribute('data-key'), mi = +x.getAttribute('data-i'), ml = mk === 'locations' && !(orgCfg.locations || []).length ? LOCATIONS : (orgCfg[mk] || []), mf = { positions: 'title', jobCats: 'jobCat', locations: 'location' }[mk];
        if (isAdmin() && mf && ml[mi] != null) openModal(memberPicker(mk === 'locations' ? label(ml[mi]) : ml[mi], 'f-namemem', ' data-key="' + mk + '" data-i="' + mi + '"', function (e) { return e[mf] === ml[mi]; })); break; }
      case 'pos-dl': downloadTable(t('sp.positions'), [t('sp.positions'), t('rep.headcount')], (orgCfg.positions || []).map(function (n2) { return [n2, allActive().filter(function (e) { return e.title === n2; }).length]; })); break;
      case 'reason-edit': { var ri = +x.getAttribute('data-i'), rr = reasonList()[ri]; if (canSettings() && rr) openModal(renameForm('reasons', ri, reasonName(rr.id))); break; }
      case 'status-edit': { var si = +x.getAttribute('data-i'), ss = statusList()[si]; if (canSettings() && ss) openModal(renameForm('statuses', si, statusName(ss.id))); break; }
      case 'team-members': if (isAdmin()) openModal(teamMembersForm(x.getAttribute('data-tco'), x.getAttribute('data-name'))); break;
      case 'team-rename': if (isAdmin()) openModal('<div class="m-head"><h2>' + t('set.edit') + '</h2><button class="m-x" data-act="close">' + icon('x') + '</button></div><form id="f-teamren" class="mform" data-tco="' + esc(x.getAttribute('data-co')) + '" data-name="' + esc(x.getAttribute('data-name')) + '">' + fld(t('set.name'), '<input name="name" maxlength="60" required value="' + esc(x.getAttribute('data-name')) + '">') + '<div class="m-foot"><button type="button" class="btn link" data-act="close">' + t('req.cancel') + '</button><button class="btn" type="submit">' + t('f.save') + '</button></div></form>'); break;
      case 'pat-members': if (isAdmin()) openModal(memberPicker((orgCfg.patterns.filter(function (z) { return z.id === id; })[0] || {}).name || '', 'f-patmem', ' data-id="' + esc(id) + '"', function (e) { return e.pattern === id; })); break;
      case 'lang-members': if (isAdmin()) openModal(memberPicker(id === 'ka' ? 'ქართული' : 'English', 'f-langmem', ' data-id="' + esc(id) + '"', function (e) { return e.lang === id; }, t('sx.langMemSub'))); break;
      case 'org-del': {
        var kind = x.getAttribute('data-kind'), ix = +x.getAttribute('data-i');
        if (kind === 'locations' && !(orgCfg.locations || []).length) orgCfg.locations = LOCATIONS.slice();
        if (kind === 'topics' && !Array.isArray(orgCfg.topics)) orgCfg.topics = topicList().slice();
        if (kind === 'reasons' && !(orgCfg.reasons || []).length) orgCfg.reasons = LEAVE_REASONS.map(function (r) { return { id: r.id, g: r.g, name: '' }; });
        if (kind === 'statuses' && !(orgCfg.statuses || []).length) orgCfg.statuses = statusList().map(function (r) { return Object.assign({}, r); });
        if (!canSettings() || (kind === 'holGroups' && !isAdmin())) break;
        if (!Array.isArray(orgCfg[kind]) && ['locations', 'reasons', 'statuses', 'topics'].indexOf(kind) < 0) break;
        var gone = orgCfg[kind][ix];
        orgCfg[kind] = orgCfg[kind].filter(function (z, i) { return i !== ix; }); holCache = {};
        if (kind === 'holGroups' && gone) { state.employees.forEach(function (e) { if (e.holGroup === gone.id) e.holGroup = null; }); orgCfg.extraHol.forEach(function (h) { if (Array.isArray(h.groups)) h.groups = h.groups.filter(function (g) { return g !== gone.id; }); }); save(); }
        saveOrg(); render(); break;
      }
      case 'rep-export': if (canReports()) exportReport(); break;
      case 'cal-ics': exportIcs(); break;
      case 'dash-custom': openModal(widgetForm()); break;
      case 'bal-more': session.balAll = !session.balAll; render(); break;
      case 'bal-year': session.balY = +x.getAttribute('data-y'); render(); break;
      case 'pol-details': session.to.policy = id; render(); var rq = $('to-requests'); if (rq) rq.scrollIntoView({ behavior: 'smooth' }); break;
      case 'add-emp': if (hasHrTools()) openModal(addEmpForm()); break;
      case 'del-emp':
        if (canManage(emp(id)) && id !== session.userId && confirm(t('m.delConfirm'))) {
          state.employees = state.employees.filter(function (e) { return e.id !== id; });
          state.employees.forEach(function (e) { if (e.managerId === id) e.managerId = null; });
          state.leaves = state.leaves.filter(function (z) { return z.empId !== id; });
          state.records = state.records.filter(function (z) { return z.empId !== id; }); state.tasks = state.tasks.filter(function (z) { return z.empId !== id; });
          delete state.personal[id];
          save(); go('company'); toast(t('t.deleted'));
        }
        break;
    }
  });

  document.addEventListener('change', function (ev) {
    var tg = ev.target, id = tg.id;
    if (tg.hasAttribute && tg.hasAttribute('data-task')) {
      var tk = state.tasks.filter(function (z) { return z.id === tg.getAttribute('data-task'); })[0];
      if (tk && canTick(tk)) { tk.done = !!tg.checked; tk.doneBy = tk.done ? session.userId : null; tk.doneAt = tk.done ? todayIso() : null; save(); render(); }
      return;
    }
    if (tg.name === 'role' && tg.form) { var hb = tg.form.querySelector('.hrof'); if (hb) hb.hidden = tg.value !== 'hr'; return; }
    if (tg.name === 'status' && tg.form) { var lb = tg.form.querySelector('.left-box'); if (lb) lb.hidden = tg.value !== 'left'; return; }
    if (id === 'cal-dept') { session.calDept = tg.value; render(); return; }
    if (id === 'sch-group') { session.sch.group = tg.value; render(); return; }
    if (id === 'pt-project') { var pjx = project(tg.value), pk = tg.form && tg.form.pkg; if (pk && pjx) pk.innerHTML = opt('', t('f.none'), '') + (pjx.packages || []).map(function (k) { return opt(k, k, ''); }).join(''); return; }
    if (id === 'sch-period') { session.sch.period = tg.value; render(); return; }
    if (id === 'sch-area') { session.sch.area = tg.value; render(); return; }
    if (id === 'shift-tpl') { var tp = (orgCfg.sched.templates || []).filter(function (z) { return z.id === tg.value; })[0], sf = tg.form; if (tp && sf) { sf.name.value = tp.name; sf.start.value = tp.start; sf.end.value = tp.end; sf.brk.value = tp.brk || 0; if (tp.area && sf.area) sf.area.value = tp.area; if (tp.color) sf.color.value = tp.color; } return; }
    if (id === 'rep-year') { session.repYear = +tg.value; render(); return; }
    if (id === 'rep-page') { session.rep = tg.value; render(); window.scrollTo(0, 0); return; }
    if (id === 'rep-by') { session.repBy = tg.value; render(); return; }
    if (id === 'rep-emp') { session.repEmp = tg.value; render(); return; }
    if (id === 'rep-pol') { session.repPol = tg.value; render(); return; }
    if (id === 'rep-long') { session.repLong = +tg.value || 20; render(); return; }
    if (tg.hasAttribute && tg.hasAttribute('data-masscol')) { var mc = Array.isArray(session.massCols) && session.massCols.length ? session.massCols.slice() : ['title', 'dept', 'location', 'empType']; var mn = tg.getAttribute('data-masscol'); mc = tg.checked ? mc.concat(mc.indexOf(mn) < 0 ? [mn] : []) : mc.filter(function (z) { return z !== mn; }); session.massCols = mc; render(); var dm = document.querySelector('.rep-cols'); if (dm) dm.open = true; return; }
    if (tg.hasAttribute && tg.hasAttribute('data-repcol')) { var rc2 = Array.isArray(session.repCols) && session.repCols.length ? session.repCols.slice() : ['name', 'company', 'team', 'title', 'start']; var cn2 = tg.getAttribute('data-repcol'); rc2 = tg.checked ? rc2.concat(rc2.indexOf(cn2) < 0 ? [cn2] : []) : rc2.filter(function (z) { return z !== cn2; }); session.repCols = rc2; render(); var dd2 = document.querySelector('.rep-cols'); if (dd2) dd2.open = true; return; }
    if (id === 'led-from' || id === 'led-to' || id === 'led-type' || id === 'led-status') { session.led = session.led || {}; session.led[id.slice(4)] = tg.value; render(); return; }
    if (id === 'set-page') { session.setPage = tg.value; render(); window.scrollTo(0, 0); return; }
    if (id === 'set-team') { session.setTeam = tg.value; render(); return; }
    if (id === 'set-idle' && canSettings()) { orgCfg.idleMin = +tg.value || 0; saveOrg(); render(); return; }
    if ((id === 'req-type' || id === 'req-for') && session.req) { readReq(); if (id === 'req-for' && !reqPolicies().some(function (z) { return z.id === session.req.type; })) session.req.type = ''; openModal(reqForm()); return; }
    if (id === 'cal-period') { session.calPeriod = tg.value === 'month' ? 'month' : +tg.value; session.calStart = session.calPeriod === 'month' ? monthStart(new Date()) : weekStart(new Date()); render(); return; }
    if (id === 'co-team') { session.co.team = tg.value; render(); return; }
    if (id === 'co-loc') { session.co.loc = tg.value; render(); return; }
    if (id === 'co-status') { session.co.status = tg.value; render(); return; }
    if (id === 'co-sort') { session.coSort = tg.value; render(); return; }
    if (id === 'co-view') { session.coView = tg.value; render(); return; }
    if (id === 'to-policy') { session.to.policy = tg.value; render(); return; }
    if (id === 'to-year') { session.to.year = tg.value; render(); return; }
    if (id === 'to-status') { session.to.status = tg.value; render(); return; }
    if (tg.closest('#f-req')) { readReq(); openModal(reqForm()); return; }
    if (id === 'coe-file') { handleLogoFile(tg.files && tg.files[0]); return; }
    if (id === 'photo-file') { handlePhotoFile(tg.files && tg.files[0], tg.getAttribute('data-id')); tg.value = ''; return; }
    if ((id === 'coe-primary' || id === 'coe-accent') && session.coEdit) {
      var nm2 = $('coe-name'); if (nm2) session.coEdit.name = nm2.value;
      if (id === 'coe-primary') session.coEdit.primary = ensureDark(tg.value); else session.coEdit.accent = tg.value;
      openModal(companyForm());
    }
  });

  document.addEventListener('input', function (ev) {
    var id = ev.target.id;
    if (id === 'emp-search') { updateSearch(ev.target.value); return; }
    if (id === 'set-q') { setFind(ev.target.value); return; }
    if (id === 'cal-q' || id === 'bal-q') {
      if (id === 'cal-q') session.calQ = ev.target.value; else session.balQ = ev.target.value;
      var pos = ev.target.selectionStart;
      render();
      var q = $(id); q.focus(); q.setSelectionRange(pos, pos);
    }
  });

  document.addEventListener('submit', function (ev) {
    ev.preventDefault();
    var f = ev.target, d = {};
    new FormData(f).forEach(function (v, k) { d[k] = v; });
    if (f.id === 'f-req') { submitReq(); return; }
    if (f.id === 'f-pol' && canSettings()) {
      var pid = f.getAttribute('data-id'), np = { name: (d.name || '').trim(), c: d.c, allow: d.allow === '' || d.allow == null ? null : Math.max(0, +d.allow), half: !!f.half.checked, mask: !!f.mask.checked, active: !!f.active.checked, x: readPolicyX(f, d) };
      if (!pid) {
        if (!np.name) { alert(t('m.nameReq')); return; }
        LT.push(policyFrom(Object.assign(np, { id: 'p' + Date.now().toString(36), custom: true })));
      } else {
        var pp = ltOf(pid); if (!pp) return;
        if (pp.custom && !np.name) { alert(t('m.nameReq')); return; }
        np.x.elig = (pp.x || {}).elig || null;
        Object.assign(pp, policyFrom(Object.assign({}, pp, np)));
      }
      closeModal(); saveOrg(); render(); return;
    }
    if (f.classList.contains('f-name') && canSettings()) {
      var key = f.getAttribute('data-key'), nm = (d.name || '').trim().slice(0, 80); if (!nm) return;
      var base = key === 'locations' && !(orgCfg.locations || []).length ? LOCATIONS.slice() : (orgCfg[key] || []).slice();
      if (base.indexOf(nm) < 0) base.push(nm); orgCfg[key] = base; saveOrg(); render(); return;
    }
    if (f.id === 'f-rename' && canSettings()) {
      var rk = f.getAttribute('data-key'), ri2 = +f.getAttribute('data-i'), nn = (d.name || '').trim().slice(0, 80); if (!nn) return;
      if (rk === 'topics') { if (!Array.isArray(orgCfg.topics)) orgCfg.topics = topicList().slice(); orgCfg.topics[ri2] = Object.assign({}, orgCfg.topics[ri2], { name: nn }); closeModal(); saveOrg(); render(); return; }
      if (rk === 'reasons' || rk === 'statuses') {
        if (!(orgCfg[rk] || []).length) orgCfg[rk] = (rk === 'reasons' ? LEAVE_REASONS : statusList()).map(function (r) { return Object.assign({ name: '' }, r); });
        orgCfg[rk][ri2].name = nn;
      } else {
        if (rk === 'locations' && !(orgCfg.locations || []).length) orgCfg.locations = LOCATIONS.slice();
        var old = orgCfg[rk][ri2], fieldOf = { positions: 'title', jobCats: 'jobCat', locations: 'location' }[rk];
        orgCfg[rk][ri2] = nn;
        if (fieldOf && old && old !== nn && isAdmin()) { state.employees.forEach(function (e) { if (e[fieldOf] === old) e[fieldOf] = nn; }); save(); }
      }
      closeModal(); saveOrg(); render(); return;
    }
    if (f.id === 'f-team' && canSettings()) {
      var tn = (d.name || '').trim().slice(0, 60); if (!tn) return;
      orgCfg.teams = (orgCfg.teams || []).filter(function (z) { return !(z.name === tn && z.companyId === d.companyId); }).concat([{ name: tn, companyId: d.companyId }]); saveOrg(); render(); return;
    }
    if (f.id === 'f-teammem' && isAdmin()) {
      var tco = f.getAttribute('data-tco'), tnm = f.getAttribute('data-name'), ton = [].map.call(f.querySelectorAll('input[name="m"]:checked'), function (z) { return z.value; });
      state.employees.forEach(function (e) { if (e.companyId !== tco) return; if (ton.indexOf(e.id) >= 0) e.dept = tnm; else if (e.dept === tnm) e.dept = 'General'; });
      closeModal(); save(); render(); toast(t('t.saved')); return;
    }
    if (f.id === 'f-teamren' && isAdmin()) {
      var rco = f.getAttribute('data-tco'), rold = f.getAttribute('data-name'), rnew = (d.name || '').trim().slice(0, 60); if (!rnew) return;
      state.employees.forEach(function (e) { if (e.companyId === rco && e.dept === rold) e.dept = rnew; });
      (orgCfg.teams || []).forEach(function (z) { if (z.companyId === rco && z.name === rold) z.name = rnew; });
      closeModal(); save(); saveOrg(); render(); return;
    }
    if (f.id === 'f-orgchart' && isAdmin()) {
      [].forEach.call(f.querySelectorAll('select[name^="mg|"]'), function (z) { var e4 = emp(z.name.slice(3)); if (e4) e4.managerId = z.value && z.value !== e4.id ? z.value : null; });
      save(); render(); toast(t('t.saved')); return;
    }
    if (f.id === 'f-cf' && canSettings()) {
      var cfn = (d.name || '').trim().slice(0, 60); if (!cfn) return;
      var opts = d.type === 'select' ? (d.options || '').split(',').map(function (z) { return z.trim(); }).filter(Boolean).slice(0, 40) : [];
      if (d.type === 'select' && !opts.length) { alert(t('sx.cfNeedOptions')); return; }
      orgCfg.customFields = (orgCfg.customFields || []).concat([{ id: 'c' + Date.now().toString(36), name: cfn, type: d.type || 'text', section: d.section === 'personal' || d.section === 'child' ? d.section : 'employment', options: opts }]); saveOrg(); render(); return;
    }
    if (f.id === 'f-reason' && canSettings()) {
      var rn = (d.name || '').trim().slice(0, 60); if (!rn) return;
      if (!(orgCfg.reasons || []).length) orgCfg.reasons = LEAVE_REASONS.map(function (r) { return { id: r.id, g: r.g, name: '' }; });
      orgCfg.reasons.push({ id: 'r' + Date.now().toString(36), g: d.g === 'involuntary' ? 'involuntary' : 'voluntary', name: rn }); saveOrg(); render(); return;
    }
    if (f.id === 'f-status' && canSettings()) {
      var sn = (d.name || '').trim().slice(0, 60); if (!sn) return;
      if (!(orgCfg.statuses || []).length) orgCfg.statuses = statusList().map(function (r) { return Object.assign({}, r); });
      orgCfg.statuses.push({ id: 's' + Date.now().toString(36), name: sn, fte: Math.min(1, Math.max(0, +d.fte || 1)) }); saveOrg(); render(); return;
    }
    if (f.id === 'f-empno' && canSettings()) { orgCfg.empNo = { auto: !!f.auto.checked, start: Math.max(1, +d.start || 1) }; saveOrg(); render(); return; }
    if (f.id === 'f-pattern' && canSettings()) {
      var pn = (d.name || '').trim().slice(0, 60); if (!pn) return;
      orgCfg.patterns = (orgCfg.patterns || []).concat([{ id: 'w' + Date.now().toString(36), name: pn, hours: [0, 1, 2, 3, 4, 5, 6].map(function (g) { return Math.max(0, Math.min(24, +d['h' + g] || 0)); }) }]); holCache = {}; saveOrg(); render(); return;
    }
    if (f.id === 'f-namemem' && isAdmin()) {
      var nk2 = f.getAttribute('data-key'), ni2 = +f.getAttribute('data-i'), nl2 = nk2 === 'locations' && !(orgCfg.locations || []).length ? LOCATIONS : (orgCfg[nk2] || []), nf = { positions: 'title', jobCats: 'jobCat', locations: 'location' }[nk2], nv = nl2[ni2];
      var non = [].map.call(f.querySelectorAll('input[name="m"]:checked'), function (z) { return z.value; });
      state.employees.forEach(function (e) { if (non.indexOf(e.id) >= 0) e[nf] = nv; else if (e[nf] === nv) e[nf] = nf === 'location' ? null : ''; });
      closeModal(); save(); render(); toast(t('t.saved')); return;
    }
    if ((f.id === 'f-patmem' || f.id === 'f-langmem') && isAdmin()) {
      var mid = f.getAttribute('data-id'), fld2 = f.id === 'f-patmem' ? 'pattern' : 'lang', mon = [].map.call(f.querySelectorAll('input[name="m"]:checked'), function (z) { return z.value; });
      state.employees.forEach(function (e) { if (mon.indexOf(e.id) >= 0) e[fld2] = mid; else if (e[fld2] === mid) e[fld2] = null; });
      closeModal(); save(); render(); toast(t('t.saved')); return;
    }
    if (f.id === 'f-mass' && isAdmin()) {
      [].forEach.call(f.querySelectorAll('[name^="m|"]'), function (z) { var k = z.name.split('|'), e5 = emp(k[2]); if (!e5) return; var v = z.value.trim(); if (k[1] === 'dept' && !v) v = 'General'; e5[k[1]] = v === '' && (k[1] === 'managerId' || k[1] === 'jobCat' || k[1] === 'empNo') ? null : v; });
      save(); render(); toast(t('t.saved')); return;
    }
    if (f.id === 'f-post' && canPost()) {
      var pid2 = f.getAttribute('data-id'), ttl = (d.title || '').trim().slice(0, 200); if (!ttl) return;
      var aud = d.companyId || ''; if (!isAdmin() && !managesCo(aud) && !hasCap('announce', aud)) { alert(t('m.coNotYours')); return; }
      if (pid2) { var px2 = state.posts.filter(function (z) { return z.id === pid2; })[0]; if (px2 && canEditPost(px2)) Object.assign(px2, { title: ttl, body: (d.body || '').slice(0, 5000), topic: d.topic || '', companyId: aud }); }
      else state.posts.unshift({ id: newId('posts'), title: ttl, body: (d.body || '').slice(0, 5000), topic: d.topic || '', companyId: aud, author: session.userId, created: todayIso() });
      closeModal(); save(); render(); toast(t('an.published')); return;
    }
    if (f.id === 'f-angen' && canSettings()) { orgCfg.announce = { enabled: !!f.enabled.checked, hrPost: !!f.hrPost.checked }; saveOrg(); render(); return; }
    if (f.id === 'f-topic' && canSettings()) {
      var tpn = (d.name || '').trim().slice(0, 60); if (!tpn) return;
      orgCfg.topics = topicList().concat([{ id: 't' + Date.now().toString(36), name: tpn }]); saveOrg(); render(); return;
    }
    if (f.classList.contains('f-ftask') && canSettings()) {
      var fk2 = f.getAttribute('data-key'), tt2 = (d.title || '').trim().slice(0, 200); if (!tt2) return;
      orgCfg[fk2].tasks = orgCfg[fk2].tasks.concat([{ id: 'k' + Date.now().toString(36), title: tt2, cat: d.cat || '', who: d.who || 'hr', days: Math.max(-365, Math.min(365, +d.days || 0)) }]); saveOrg(); render(); return;
    }
    if (f.classList.contains('f-fcat') && canSettings()) {
      var fk3 = f.getAttribute('data-key'), cn = (d.name || '').trim().slice(0, 60); if (!cn) return;
      if (orgCfg[fk3].cats.indexOf(cn) < 0) orgCfg[fk3].cats = orgCfg[fk3].cats.concat([cn]); saveOrg(); render(); return;
    }
    if (f.classList.contains('f-flow') && canSettings()) {
      var fk4 = f.getAttribute('data-key'), fn2 = (d.name || '').trim().slice(0, 60), ids = [].map.call(f.querySelectorAll('input[name="t"]:checked'), function (z) { return z.value; }); if (!fn2 || !ids.length) return;
      orgCfg[fk4].flows = orgCfg[fk4].flows.concat([{ id: 'f' + Date.now().toString(36), name: fn2, tasks: ids }]); saveOrg(); render(); return;
    }
    if (f.id === 'f-auto' && canSettings()) { orgCfg.onboard.autos = orgCfg.onboard.autos.filter(function (a) { return a.team !== (d.team || ''); }).concat([{ team: d.team || '', flow: d.flow }]); saveOrg(); render(); return; }
    if (f.classList.contains('f-assign')) {
      var ae = emp(f.getAttribute('data-id')); if (!ae || !canManage(ae) || !flowOn(f.getAttribute('data-kind'), ae.companyId)) return;
      state.tasks = state.tasks.concat(flowTasks(f.getAttribute('data-kind'), d.flow, ae)); save(); render(); toast(t('t.saved')); return;
    }
    if (f.classList.contains('f-gentask')) {
      var ge = emp(f.getAttribute('data-id')), gtl = (d.title || '').trim().slice(0, 200); if (!ge || !canAssign(ge) || !gtl) return;
      state.tasks.push({ id: newId('tasks'), empId: ge.id, companyId: ge.companyId, kind: 'gen', title: gtl, cat: '', who: 'employee', due: d.due || null, done: false, doneBy: null, doneAt: null, created: todayIso(), by: session.userId, recipe: null });
      save(); render(); return;
    }
    if (f.classList.contains('f-adhoc')) {
      var he = emp(f.getAttribute('data-id')), htl = (d.title || '').trim().slice(0, 200); if (!he || !canManage(he) || !htl || (f.getAttribute('data-kind') !== 'gen' && f.getAttribute('data-kind') && !flowOn(f.getAttribute('data-kind'), he.companyId))) return;
      state.tasks.push({ id: newId('tasks'), empId: he.id, companyId: he.companyId, kind: f.getAttribute('data-kind'), title: htl, cat: '', who: d.who || 'hr', due: d.due || null, done: false, doneBy: null, doneAt: null, created: todayIso(), by: session.userId, recipe: null });
      save(); render(); return;
    }
    if (f.id === 'f-elig' && canSettings()) {
      var ep = ltOf(f.getAttribute('data-id')); if (!ep) return; ep.x = ep.x || {};
      ep.x.elig = f.all && f.all.checked ? null : [].map.call(f.querySelectorAll('input[name="m"]:checked'), function (z) { return z.value; });
      closeModal(); saveOrg(); render(); return;
    }
    if (f.id === 'f-widgets') { var wo2 = {}; WIDGETS.forEach(function (w) { if (!f[w].checked) wo2[w] = true; }); try { localStorage.setItem('hrp-widgets-off', JSON.stringify(wo2)); } catch (e6) { /* ignore */ } closeModal(); render(); return; }
    if (f.id === 'f-rec') {
      var rkind = f.getAttribute('data-kind'), remp = emp(f.getAttribute('data-emp')), rid = f.getAttribute('data-id'); if (!remp || !recWrite(remp, rkind)) return;
      var data = {}; REC_KINDS[rkind].fields.forEach(function (fd) { var v = d[fd[0]]; if (v == null || v === '') return; data[fd[0]] = fd[1] === 'number' ? +v : String(v).slice(0, fd[1] === 'textarea' ? 4000 : 200); });
      if (rid) { var rx = state.records.filter(function (z) { return z.id === rid; })[0]; if (rx) rx.data = data; }
      else state.records.push({ id: newId('records'), empId: remp.id, companyId: remp.companyId, kind: rkind, data: data, created: todayIso(), by: session.userId, restricted: !isStaff(remp) });
      closeModal(); save(); render(); toast(t('t.saved')); return;
    }
    if (f.id === 'f-phist' && isAdmin()) {
      var he2 = emp(d.emp); if (!he2 || !d.from) return;
      he2.patternHist = (he2.patternHist || []).filter(function (z) { return z.from !== d.from; }).concat([{ pattern: d.pattern || '', from: d.from }]); holCache = {}; save(); render(); toast(t('t.saved')); return;
    }
    if (f.id === 'f-holtpl' && canSettings()) {
      var hy = +d.year; if (!hy) return;
      var tpl = [['01-01', 'ახალი წელი'], ['01-02', 'ახალი წელი'], ['01-07', 'შობა'], ['01-19', 'ნათლისღება'], ['03-03', 'დედის დღე'], ['03-08', 'ქალთა საერთაშორისო დღე'], ['04-09', 'ეროვნული ერთიანობის დღე'], ['05-09', 'გამარჯვების დღე'],
        ['05-12', 'ანდრიაობა'], ['05-26', 'დამოუკიდებლობის დღე'], ['08-28', 'მარიამობა'], ['10-14', 'მცხეთობა'], ['11-23', 'გიორგობა']];
      var aa = hy % 4, bb = hy % 7, cc2 = hy % 19, dd3 = (19 * cc2 + 15) % 30, ee = (2 * aa + 4 * bb - dd3 + 34) % 7, ea = new Date(hy, Math.floor((dd3 + ee + 114) / 31) - 1, ((dd3 + ee + 114) % 31) + 1); ea.setDate(ea.getDate() + 13);
      [-2, -1, 0, 1].forEach(function (o) { var x2 = new Date(ea); x2.setDate(x2.getDate() + o); tpl.push([iso(x2).slice(5), 'აღდგომა']); });
      var list = tpl.map(function (q) { return { date: hy + '-' + q[0], name: q[1], yearly: false, counts: false, groups: [] }; }).filter(function (q) { return !(orgCfg.extraHol || []).some(function (z) { return z.date === q.date || (z.yearly && z.date.slice(5) === q.date.slice(5)); }); });
      if (!list.length) { alert(t('sx.holTplNone')); return; }
      if (!confirm(t('sx.holTplQ', { n: list.length, y: hy }) + '\n\n' + list.map(function (q) { return fmtNum(q.date) + ' — ' + q.name; }).join('\n'))) return;
      orgCfg.extraHol = (orgCfg.extraHol || []).concat(list).sort(function (a2, b2) { return a2.date < b2.date ? -1 : 1; }); holCache = {}; saveOrg(); render(); return;
    }
    if (f.id === 'f-rtw' && canSettings()) { orgCfg.rtw = !!f.rtw.checked; saveOrg(); render(); return; }
    if (f.id === 'f-ts') {
      var te3 = emp(f.getAttribute('data-emp')), tfrom = f.getAttribute('data-from'); if (!te3 || !tsEditable(te3, tfrom)) return;
      var tP = tsPeriodOf(tfrom), maxB = +orgCfg.ts.maxBreak || 0, warn = '';
      datesIn(tP.from, tP.to).forEach(function (day) {
        var sv = f['s|' + day], ev = f['e|' + day], bv = f['b|' + day], nv = f['n|' + day]; if (!sv || sv.disabled) return;
        var ex2 = tEntry(te3.id, day), st2 = sv.value, en2 = ev.value, br2 = Math.max(0, +bv.value || 0), note2 = nv ? nv.value.slice(0, 200) : (ex2 ? ex2.note || '' : '');
        if (maxB && br2 > maxB) { br2 = maxB; warn = t('ts.maxBreakW', { n: maxB }); }
        var exp2 = expectedMins(te3, day), wk2 = st2 && en2 ? Math.max(0, spanMins(st2, en2) - br2) : 0;
        if (orgCfg.ts.reduce === false && te3.id === session.userId && wk2 < exp2 && wk2 > 0) { warn = t('ts.noReduce'); return; }
        if (!st2 && !en2 && !ex2 && !note2) return;
        if (ex2) Object.assign(ex2, { start: st2, end: en2, brk: br2, note: note2 }); else state.time.push({ id: te3.id + '_' + day, empId: te3.id, companyId: te3.companyId, date: day, start: st2, end: en2, brk: br2, clocks: null, note: note2, by: session.userId });
      });
      save(); render(); toast(warn || t('t.saved')); return;
    }
    if (f.id === 'f-tssubmit') { var cs3 = tsCtx(); if (cs3.e.id !== session.userId) return; closeModal(); submitSheet(cs3.e, cs3.P, cs3.R, d.toil); return; }
    if (f.id === 'f-tsdecline') {
      var cdl = tsCtx(), sdl = sheetOf(cdl.e.id, cdl.P.from); if (!sdl || !tsApprover(cdl.e) || !(d.comment || '').trim()) return;
      Object.assign(sdl, { status: 'declined', comment: d.comment.trim().slice(0, 500), decidedBy: session.userId, decided: todayIso() });
      if (f.notify.checked) state.tasks.push({ id: newId('tasks'), empId: cdl.e.id, companyId: cdl.e.companyId, kind: 'gen', title: (t('ts.declinedTask', { from: fmtNum(cdl.P.from) }) + ': ' + d.comment.trim()).slice(0, 200), cat: '', who: 'employee', due: null, done: false, doneBy: null, doneAt: null, created: todayIso(), by: session.userId, recipe: null });
      closeModal(); save(); render(); return;
    }
    if (f.id === 'f-ptime') {
      var pjp = project(d.project), u4 = me(); if (!pjp || (pjp.members || []).indexOf(u4.id) < 0 || !(+d.hours > 0)) return;
      state.ptime.push({ id: newId('ptime'), empId: u4.id, companyId: u4.companyId, project: pjp.id, pkg: d.pkg || '', date: d.date, hours: Math.min(24, +d.hours), note: (d.note || '').slice(0, 200), status: 'draft', decidedBy: null }); save(); render(); return;
    }
    if (f.id === 'f-shift') {
      var sid2 = f.getAttribute('data-id'), gid2 = d.groupId; if (!schedMan(gid2)) return;
      var shv = { groupId: gid2, companyId: (schGroup(gid2) || {}).companyId, empId: d.empId || null, date: d.date, start: d.start, end: d.end, brk: Math.max(0, +d.brk || 0), area: d.area || '', name: (d.name || '').trim().slice(0, 60), color: d.color };
      if (!shv.empId) shv.slots = Math.max(1, +d.slots || 1);
      var base2 = sid2 ? state.shifts.filter(function (z) { return z.id === sid2; })[0] : null, pb2 = shiftProblem(Object.assign({ id: sid2 || '_' }, shv), sid2);
      if (pb2 && !confirm(pb2 + '\n\n' + t('sch.overrideQ'))) return;
      if (base2) Object.assign(base2, shv, { takers: shv.empId ? null : (base2.takers || []) });
      else state.shifts.push(Object.assign({ id: newId('shifts'), published: false, takers: shv.empId ? null : [], by: session.userId, created: todayIso() }, shv));
      if (f.saveTpl && f.saveTpl.checked) orgCfg.sched.templates = (orgCfg.sched.templates || []).concat([{ id: 'tp' + Date.now().toString(36), name: shv.name || (shv.start + '–' + shv.end), start: shv.start, end: shv.end, brk: shv.brk, area: shv.area, color: shv.color, open: !shv.empId, groups: [gid2] }]), canSettings() && saveOrg();
      closeModal(); save(); render(); toast(t('t.saved')); return;
    }
    if (f.id === 'f-avail') {
      var aid2 = f.getAttribute('data-id'), av3 = { empId: session.userId, companyId: me().companyId, date: d.date, start: d.start || '', end: d.end || '', kind: d.kind || 'able', note: (d.note || '').slice(0, 200) };
      if (aid2) { var ax = state.avail.filter(function (z) { return z.id === aid2; })[0]; if (ax) Object.assign(ax, av3); } else state.avail.push(Object.assign({ id: newId('avail') }, av3));
      closeModal(); save(); render(); return;
    }
    if (f.id === 'f-publish') {
      var pg2 = [].map.call(f.querySelectorAll('input[name="g"]:checked'), function (z) { return z.value; }).filter(schedMan), who2 = {};
      state.shifts.forEach(function (sh) { if (!sh.published && pg2.indexOf(sh.groupId) >= 0) { sh.published = true; if (sh.empId) who2[sh.empId] = 1; } });
      if (f.notify.checked) Object.keys(who2).forEach(function (eid) { var te2 = emp(eid); if (te2 && te2.id !== session.userId) state.tasks.push({ id: newId('tasks'), empId: eid, companyId: te2.companyId, kind: 'gen', title: t('sch.notifyTask'), cat: '', who: 'employee', due: null, done: false, doneBy: null, doneAt: null, created: todayIso(), by: session.userId, recipe: null }); });
      closeModal(); save(); render(); toast(t('sch.publishedT')); return;
    }
    if (f.id === 'f-schcopy') {
      var Pc = schPeriod(), gc = session.sch.group, weeks = [].map.call(f.querySelectorAll('input[name="w"]:checked'), function (z) { return z.value; }), src = state.shifts.filter(function (sh) { return sh.groupId === gc && sh.date >= Pc.from && sh.date <= addDays(Pc.from, 6); }), made = 0, skipped = 0;
      weeks.forEach(function (w) { var off = Math.round((parse(w) - parse(Pc.from)) / 864e5); src.forEach(function (sh) { var cp2 = Object.assign({}, sh, { id: newId('shifts'), date: addDays(sh.date, off), published: false, takers: sh.empId ? null : [], created: todayIso(), by: session.userId }); if (shiftProblem(cp2)) { skipped++; return; } state.shifts.push(cp2); made++; }); });
      closeModal(); save(); render(); toast(t('sch.copied', { n: made }) + (skipped ? ' · ' + t('sch.skipped', { n: skipped }) : '')); return;
    }
    if (f.id === 'f-schclear') {
      var Pq = schPeriod(), gq = session.sch.group, who3 = [].map.call(f.querySelectorAll('input[name="m"]:checked'), function (z) { return z.value; });
      if (!confirm(t('sch.clearQ'))) return;
      state.shifts = state.shifts.filter(function (sh) { return !(sh.groupId === gq && sh.date >= Pq.from && sh.date <= Pq.to && (who3.indexOf(sh.empId || '__open') >= 0)); }); closeModal(); save(); render(); return;
    }
    if (f.id === 'f-subs' && isAdmin()) {
      var sb = { shifts: [], timesheets: [], onboard: [], offboard: [] }; [].forEach.call(f.querySelectorAll('input[type=checkbox]:checked'), function (z) { var k = z.name.split('|'); if (sb[k[0]]) sb[k[0]].push(k[1]); });
      orgCfg.subs = sb; saveOrg(); render(); return;
    }
    if (f.id === 'f-schgen' && canSettings()) {
      var rb = {}, ra = {}; LT.forEach(function (p2) { if (f['rb|' + p2.id]) rb[p2.id] = f['rb|' + p2.id].value; if (f['ra|' + p2.id]) ra[p2.id] = f['ra|' + p2.id].value; });
      orgCfg.sched = Object.assign({}, orgCfg.sched, { avail: !!f.avail.checked, showQuarter: !!f.showQuarter.checked, vis: d.vis || 'own', midnight: d.midnight || 'prev', ruleBook: rb, ruleAdd: ra }); saveOrg(); render(); return;
    }
    if (f.id === 'f-sg' && canSettings()) {
      var gnm2 = (d.name || '').trim().slice(0, 60); if (!gnm2) return; var ix4 = f.getAttribute('data-i'), lm = {};
      ['maxShift', 'minRest', 'breakAfter', 'breakMin', 'maxWeek', 'maxMonth', 'maxDays'].forEach(function (k) { if (d[k] !== '' && d[k] != null) lm[k] = +d[k]; });
      if (f.night.checked) { lm.night = true; lm.nightFrom = d.nightFrom || '21:00'; lm.nightTo = d.nightTo || '06:00'; }
      var gl = (orgCfg.sched.groups || []).slice(), gv = { name: gnm2, companyId: d.companyId, open: !!f.open.checked, limits: lm };
      if (ix4 === '') gl.push(Object.assign({ id: 'sg' + Date.now().toString(36) }, gv)); else gl[+ix4] = Object.assign({}, gl[+ix4], gv);
      orgCfg.sched.groups = gl; closeModal(); saveOrg(); render(); return;
    }
    if (f.id === 'f-sgmem' && isAdmin()) {
      var sid = f.getAttribute('data-id'), fld3 = f.getAttribute('data-f'), son = [].map.call(f.querySelectorAll('input[name="m"]:checked'), function (z) { return z.value; });
      state.employees.forEach(function (e) { var arr2 = (e[fld3] || []).filter(function (z) { return z !== sid; }); if (son.indexOf(e.id) >= 0) arr2.push(sid); e[fld3] = arr2.length ? arr2 : null; });
      closeModal(); save(); render(); toast(t('t.saved')); return;
    }
    if (f.id === 'f-tgmem' && isAdmin()) {
      var tgid = f.getAttribute('data-id'), ton2 = [].map.call(f.querySelectorAll('input[name="m"]:checked'), function (z) { return z.value; });
      state.employees.forEach(function (e) { if (ton2.indexOf(e.id) >= 0) e.tgroup = tgid; else if (e.tgroup === tgid) e.tgroup = null; }); closeModal(); save(); render(); toast(t('t.saved')); return;
    }
    if ((f.id === 'f-areamem' || f.id === 'f-zonemem') && isAdmin()) {
      var aid = f.getAttribute('data-id'), fk5 = f.id === 'f-areamem' ? 'area' : 'zone', aon = [].map.call(f.querySelectorAll('input[name="m"]:checked'), function (z) { return z.value; });
      state.employees.forEach(function (e) { if (aon.indexOf(e.id) >= 0) e[fk5] = aid; else if (e[fk5] === aid) e[fk5] = null; }); closeModal(); save(); render(); toast(t('t.saved')); return;
    }
    if (f.id === 'f-pjmem' && isAdmin()) {
      var pji = +f.getAttribute('data-i'); orgCfg.ts.projects[pji].members = [].map.call(f.querySelectorAll('input[name="m"]:checked'), function (z) { return z.value; }); closeModal(); saveOrg(); render(); return;
    }
    if (f.id === 'f-area' && canSettings()) { var an = (d.name || '').trim().slice(0, 60); if (!an) return; orgCfg.sched.areas = (orgCfg.sched.areas || []).concat([{ id: 'a' + Date.now().toString(36), name: an, color: d.color }]); saveOrg(); render(); return; }
    if (f.id === 'f-tpl' && canSettings()) {
      var tn2 = (d.name || '').trim().slice(0, 60); if (!tn2 || !d.start || !d.end) return;
      orgCfg.sched.templates = (orgCfg.sched.templates || []).concat([{ id: 'tp' + Date.now().toString(36), name: tn2, start: d.start, end: d.end, brk: Math.max(0, +d.brk || 0), area: d.area || '', color: d.color, open: !!f.open.checked, groups: [].map.call(f.querySelectorAll('input[name="groups"]:checked'), function (z) { return z.value; }) }]);
      saveOrg(); render(); return;
    }
    if (f.id === 'f-tsgen' && canSettings()) {
      var bools = ['empExport', 'holZero', 'showContract', 'showDiff', 'showOt', 'future', 'clockIn', 'empEditClock', 'autoAway', 'reduce', 'editDays', 'comments', 'exactBreaks', 'alertDiff', 'alertMore'], c2 = Object.assign({}, orgCfg.ts);
      bools.forEach(function (k) { c2[k] = !!(f[k] && f[k].checked); });
      c2.period = d.period; c2.monthStart = Math.min(28, Math.max(1, +d.monthStart || 1)); c2.prefill = d.prefill || 'pattern'; c2.dayHours = +d.dayHours || 8; c2.minOtDay = +d.minOtDay || 0; c2.maxBreak = +d.maxBreak || 0; c2.alertOver = +d.alertOver || 0;
      orgCfg.ts = c2; saveOrg(); render(); return;
    }
    if (f.id === 'f-tg' && canSettings()) { var tgn = (d.name || '').trim().slice(0, 60); if (!tgn) return; orgCfg.ts.groups = (orgCfg.ts.groups || []).concat([{ id: 'tg' + Date.now().toString(36), name: tgn, companyId: d.companyId }]); saveOrg(); render(); return; }
    if (f.id === 'f-ot' && canSettings()) {
      var otn = (d.name || '').trim().slice(0, 60); if (!otn) return; var oix = f.getAttribute('data-i');
      var ov = { name: otn, method: d.method || 'daily', toil: d.toil || 'none', toilPolicy: d.toilPolicy || '', cats: [].map.call(f.querySelectorAll('input[name="cats"]:checked'), function (z) { return z.value; }),
        allGroups: !!f.allGroups.checked, groups: [].map.call(f.querySelectorAll('input[name="groups"]:checked'), function (z) { return z.value; }) };
      if (ov.toil !== 'none' && !ov.toilPolicy) { alert(t('ot.needPolicy')); return; }
      var ol = (orgCfg.ts.otPolicies || []).slice();
      ol = ol.map(function (z, i) { return String(i) === oix ? z : Object.assign({}, z, { groups: (z.groups || []).filter(function (g) { return ov.groups.indexOf(g) < 0; }) }); });   // a group belongs to one policy
      if (oix === '') ol.push(Object.assign({ id: 'op' + Date.now().toString(36) }, ov)); else ol[+oix] = Object.assign({}, ol[+oix], ov);
      orgCfg.ts.otPolicies = ol; closeModal(); saveOrg(); render(); return;
    }
    if (f.id === 'f-otcat' && canSettings()) {
      var ocn = (d.name || '').trim().slice(0, 60); if (!ocn) return;
      orgCfg.ts.otCats = (orgCfg.ts.otCats || []).concat([{ id: 'oc' + Date.now().toString(36), name: ocn, from: +d.from || 0, to: d.to === '' ? null : +d.to, days: d.days || 'work', rate: d.rate === '' ? null : +d.rate }]); saveOrg(); render(); return;
    }
    if (f.id === 'f-zone' && canSettings()) { var zn = (d.name || '').trim().slice(0, 60); if (!zn || d.lat === '' || d.lng === '') return; orgCfg.ts.zones = (orgCfg.ts.zones || []).concat([{ id: 'z' + Date.now().toString(36), name: zn, lat: +d.lat, lng: +d.lng, r: Math.max(20, +d.r || 150) }]); saveOrg(); render(); return; }
    if (f.id === 'f-pj' && canSettings()) {
      var pjn = (d.name || '').trim().slice(0, 80); if (!pjn) return;
      orgCfg.ts.projects = (orgCfg.ts.projects || []).concat([{ id: 'pj' + Date.now().toString(36), name: pjn, companyId: d.companyId, packages: (d.packages || '').split(',').map(function (z) { return z.trim().slice(0, 60); }).filter(Boolean).slice(0, 30), members: [], active: true }]); saveOrg(); render(); return;
    }
    if (f.id === 'f-pglobal' && isAdmin()) {
      var pg0 = permsFrom(orgCfg.perms); pg0.global.personalTab = !!f.personalTab.checked; pg0.global.widgetBalance = !!f.widgetBalance.checked; pg0.global.widgetAnniv = !!f.widgetAnniv.checked;
      pg0.global.annivJobs = !!f.annivJobs.checked; pg0.global.annivBdays = !!f.annivBdays.checked; pg0.global.emergencyTab = !!f.emergencyTab.checked;
      MODULES.forEach(function (k) { if (f['mod_' + k]) pg0.global.modules[k] = !!f['mod_' + k].checked; });
      PERSONAL_SHOWABLE.forEach(function (k) { pg0.global.fields[k] = !!f['fld_' + k].checked; }); orgCfg.perms = pg0; saveOrg(); render(); return;
    }
    if (f.id === 'f-pemp' && isAdmin()) {
      var pe0 = permsFrom(orgCfg.perms); ['showTeamLeads', 'seeEmails', 'cardManager', 'cardStart', 'selfPhoto', 'selfDob', 'selfStatus', 'selfNationality', 'selfBdayHide'].forEach(function (k) { pe0.emp[k] = !!f[k].checked; }); orgCfg.perms = pe0; saveOrg(); render(); return;
    }
    if (f.id === 'f-recipe' && canSettings()) {
      var rcn = (d.name || '').trim().slice(0, 80); if (!rcn) return;
      if (d.target === 'specific' && !d.targetId && d.action === 'task') { alert(t('rcp.needTarget')); return; }
      var rcix = f.getAttribute('data-i'), rec2 = { name: rcn, object: d.object === 'employee' ? 'employee' : 'leave', policy: d.object === 'leave' ? (d.policy || '') : '', cond: d.cond, action: d.action === 'email' ? 'email' : 'task',
        target: d.target, targetId: d.targetId || '', title: (d.title || '').slice(0, 200), dueDays: d.dueDays === '' ? null : +d.dueDays, scope: d.scope || '' };
      if ((rec2.object === 'leave') !== (['requested', 'approved', 'rejected', 'cancelled'].indexOf(rec2.cond) >= 0)) { alert(t('rcp.condMismatch')); return; }
      var lst = (orgCfg.recipes || []).slice();
      if (rcix === '') lst.push(Object.assign({ id: 'c' + Date.now().toString(36), active: true }, rec2)); else lst[+rcix] = Object.assign({}, lst[+rcix], rec2);
      orgCfg.recipes = lst; closeModal(); saveOrg(); render(); return;
    }
    if (f.id === 'f-crole' && isAdmin()) {
      var cn = (d.name || '').trim().slice(0, 60), cc3 = [].map.call(f.querySelectorAll('input[name="cap"]:checked'), function (z) { return z.value; }), ix3 = f.getAttribute('data-i'); if (!cn) return;
      var rl3 = roleList().map(function (z) { return Object.assign({}, z); });
      if (ix3 === '') rl3.push({ id: 'r' + Date.now().toString(36), name: cn, caps: cc3 }); else { rl3[+ix3].name = cn; rl3[+ix3].caps = cc3; delete rl3[+ix3].std; }
      orgCfg.roles = rl3; syncCaps(); closeModal(); saveOrg(); save(); render(); return;
    }
    if (f.id === 'f-cromem' && isAdmin()) {
      var crid = f.getAttribute('data-id'), con = [].map.call(f.querySelectorAll('input[name="m"]:checked'), function (z) { return z.value; });
      if (!Array.isArray(orgCfg.roles)) orgCfg.roles = roleList().map(function (z) { return Object.assign({}, z); });
      state.employees.forEach(function (e) { var rs = (e.roles || []).filter(function (z) { return z !== crid; }); if (con.indexOf(e.id) >= 0) rs.push(crid); e.roles = rs.length ? rs : null; });
      syncCaps(); closeModal(); saveOrg(); save(); render(); toast(t('t.saved')); return;
    }
    if (f.id === 'f-rolemem' && isAdmin()) {
      var role = f.getAttribute('data-id'), ron = [].map.call(f.querySelectorAll('input[name="m"]:checked'), function (z) { return z.value; });
      state.employees.forEach(function (e) {
        var has = (e.role || 'employee') === role;
        if (ron.indexOf(e.id) >= 0 && !has) { e.role = role; e.hrOf = null; }
        else if (ron.indexOf(e.id) < 0 && has && role !== 'employee' && e.id !== session.userId) { e.role = 'employee'; e.hrOf = null; }   // never takes away one's own admin role
      });
      state.records.forEach(function (r) { var re2 = emp(r.empId); if (re2) r.restricted = !isStaff(re2); });
      closeModal(); save(); render(); toast(t('t.saved')); return;
    }
    if (f.id === 'f-general' && canSettings()) { orgCfg.general = { lang: d.lang || '', datefmt: d.datefmt || 'dmy/' }; saveOrg(); render(); return; }
    if (f.id === 'f-calgen' && canSettings()) {
      orgCfg.cal = { weekStart: d.weekStart === '0' ? 0 : 1, weekend: [].map.call(f.querySelectorAll('input[name="weekend"]:checked'), function (z) { return +z.value; }),
        bdays: !!f.bdays.checked, anniv: !!f.anniv.checked, hols: !!f.hols.checked, feedBday: !!f.feedBday.checked, feedAnniv: !!f.feedAnniv.checked, feedHol: !!f.feedHol.checked, order: d.order || 'team-first', longHide: d.longMode === 'hide' ? Math.max(1, +d.longHide || 30) : 0 };
      holCache = {}; session.calStart = session.calPeriod === 'month' ? monthStart(new Date()) : weekStart(new Date()); saveOrg(); render(); return;
    }
    if (f.id === 'f-hgroup' && canSettings()) {
      var gnm = (d.name || '').trim().slice(0, 60); if (!gnm) return;
      orgCfg.holGroups = (orgCfg.holGroups || []).concat([{ id: 'g' + Date.now().toString(36), name: gnm }]); saveOrg(); render(); return;
    }
    if (f.id === 'f-hgmem' && isAdmin()) {
      var gid = f.getAttribute('data-id'), on = [].map.call(f.querySelectorAll('input[name="m"]:checked'), function (z) { return z.value; });
      state.employees.forEach(function (e) { if (on.indexOf(e.id) >= 0) e.holGroup = gid; else if (e.holGroup === gid) e.holGroup = null; });
      closeModal(); save(); render(); toast(t('t.saved')); return;
    }
    if (f.id === 'f-allow' && isAdmin()) {
      var al2 = {};
      [].forEach.call(f.querySelectorAll('input[name^="a|"]'), function (z) { var k = z.name.split('|'); (al2[k[1]] = al2[k[1]] || {}); if (z.value !== '') al2[k[1]][k[2]] = Math.max(0, +z.value); });
      Object.keys(al2).forEach(function (eid) {
        var e2 = emp(eid); if (!e2) return;
        var merged = Object.assign({}, e2.allow || {});
        [].forEach.call(f.querySelectorAll('input[name^="a|' + eid + '|"]'), function (z) { delete merged[z.name.split('|')[2]]; });
        Object.assign(merged, al2[eid]); e2.allow = Object.keys(merged).length ? merged : null;
      });
      save(); render(); toast(t('t.saved')); return;
    }
    if (f.id === 'f-approvers' && isAdmin()) {
      var apm = {}, afm = {};
      [].forEach.call(f.querySelectorAll('select[name^="ap|"]'), function (z) { var k = z.name.split('|'); (apm[k[1]] = apm[k[1]] || []); if (z.value && z.value !== k[1] && apm[k[1]].indexOf(z.value) < 0) apm[k[1]].push(z.value); });
      [].forEach.call(f.querySelectorAll('select[name^="af|"]'), function (z) { var k = z.name.split('|'); (afm[k[1]] = afm[k[1]] || {}); if (z.value === '0') afm[k[1]][k[2]] = false; });
      Object.keys(apm).forEach(function (id3) { var e3 = emp(id3); if (!e3) return; e3.approvers = apm[id3].length ? apm[id3] : null; e3.apprFlags = afm[id3] && Object.keys(afm[id3]).length ? afm[id3] : null; });
      save(); render(); toast(t('t.saved')); return;
    }
    if ((f.id === 'f-blk' || f.id === 'f-xhol' || f.id === 'f-wday') && canSettings()) {
      var dd = readDates(f);
      if (f.id === 'f-blk') {
        if (!dd.from) { alert(t('set.dateReq')); return; }
        var to2 = dd.to && dd.to >= dd.from ? dd.to : dd.from;
        orgCfg.blackout = orgCfg.blackout.concat([{ from: dd.from, to: to2, note: (d.note || '').trim().slice(0, 80), allow: [].map.call(f.querySelectorAll('input[name="allow"]:checked'), function (z) { return z.value; }) }]).sort(function (a, b) { return a.from < b.from ? -1 : 1; });
      } else {
        if (!dd.date) { alert(t('set.dateReq')); return; }
        var key = f.id === 'f-xhol' ? 'extraHol' : 'workdays', item = f.id === 'f-xhol' ? { date: dd.date, name: (d.name || '').trim().slice(0, 60), yearly: !!(f.yearly && f.yearly.checked), counts: !!(f.counts && f.counts.checked), groups: [].map.call(f.querySelectorAll('input[name="groups"]:checked'), function (z) { return z.value; }) } : { date: dd.date, note: (d.note || '').trim().slice(0, 60) };
        orgCfg[key] = orgCfg[key].filter(function (z) { return z.date !== dd.date; }).concat([item]).sort(function (a, b) { var ka = (a.yearly ? '0000' : a.date.slice(0, 4)) + a.date.slice(4), kb = (b.yearly ? '0000' : b.date.slice(0, 4)) + b.date.slice(4); return ka < kb ? -1 : 1; });
      }
      holCache = {}; saveOrg(); render(); return;
    }
    if (f.id === 'f-emp') {
      var e = emp(f.getAttribute('data-id')), self = e.id === session.userId;
      if (canManage(e)) {
        if (!d.name || !d.name.trim()) { alert(t('m.nameReq')); return; }
        if ('role' in d && !readRole(f, d, e)) return;
        state.records.forEach(function (r) { if (r.empId === e.id) r.restricted = !isStaff(e); });
        ['workPhone', 'startDate', 'empType', 'dept', 'location', 'title', 'status'].forEach(function (k) { if (k in d) e[k] = d[k]; });
        e.teamLead = f.teamLead && f.teamLead.checked ? true : null;
        var shm = {}; [].forEach.call(f.querySelectorAll('select[name^="share_"]'), function (z) { if (z.value) shm[z.name.slice(6)] = z.value; }); e.share = Object.keys(shm).length ? shm : null;
        if ('jobCat' in d) e.jobCat = d.jobCat || null;
        if ('pattern' in d) e.pattern = d.pattern || null;
        if ('empNo' in d) e.empNo = (d.empNo || '').trim() || null;
        e.custom = readCustom(f, 'employment', e.custom);
        var aps = [d.approver0, d.approver1, d.approver2].filter(function (z, i, a) { return z && z !== e.id && a.indexOf(z) === i; });
        e.approvers = aps.length ? aps : null;
        var af = {}; ['admins', 'manager', 'team'].forEach(function (k) { if (f['af_' + k] && !f['af_' + k].checked) af[k] = false; }); e.apprFlags = Object.keys(af).length ? af : null;
        var al = {}; [].forEach.call(f.querySelectorAll('input[name^="allow_"]'), function (z) { if (z.value !== '') al[z.name.slice(6)] = Math.max(0, +z.value); });
        e.allow = Object.keys(al).length ? al : null;
        var wasLeft = !!e.leftDate;
        if (e.status === 'left') { e.leftDate = d.leftDate || e.leftDate || todayIso(); e.leftReason = d.leftReason || e.leftReason || null; if (!wasLeft) setTimeout(function () { runRecipes('employee', e, 'left'); }, 0); } else { e.leftDate = null; e.leftReason = null; }
        if (d.companyId && d.companyId !== e.companyId && managesCo(d.companyId)) {   // moving companies: their requests move too
          e.companyId = d.companyId;
          state.leaves.forEach(function (l) { if (l.empId === e.id) l.companyId = d.companyId; });
          state.records.forEach(function (r) { if (r.empId === e.id) r.companyId = d.companyId; });
          state.tasks.forEach(function (k) { if (k.empId === e.id) k.companyId = d.companyId; });
        }
        e.name = d.name.trim(); e.managerId = d.managerId || null;
      } else if (self) { e.workPhone = d.workPhone; e.location = d.location; if (perm('emp.selfStatus') && d.empType) e.empType = d.empType; }
      save(); render(); toast(t('t.saved')); return;
    }
    if (f.id === 'f-personal') {
      var p = emp(f.getAttribute('data-id'));
      if (canManage(p) || p.id === session.userId) {
        var pd = state.personal[p.id] = Object.assign({}, state.personal[p.id] || {});
        ['street', 'city', 'postcode', 'country', 'homePhone', 'mobile', 'personalEmail', 'pid', 'tax', 'children', 'ethnicity', 'salutation', 'gender', 'marital', 'street2', 'region', 'driving', 'linkedin', 'rtwStatus', 'rtwExpiry'].forEach(function (k) { if (k in d) pd[k] = d[k]; });
        if ('nationality' in d && (canManage(p) || perm('emp.selfNationality') !== false)) pd.nationality = d.nationality;
        var kn = +d.kidsN || 0, kl = [], ccf2 = (orgCfg.customFields || []).filter(function (c) { return c.section === 'child'; });
        for (var ki = 0; ki < kn; ki++) { var kname = (d['kname_' + ki] || '').trim(), kc = {}; ccf2.forEach(function (c) { var v = d['kc_' + ki + '_' + c.id]; if (v) kc[c.id] = v; }); if (kname || d['kdob_' + ki]) kl.push({ name: kname, dob: d['kdob_' + ki] || '', custom: kc }); }
        pd.kids = kl.length ? kl : null; if (kl.length) pd.children = String(kl.length);
        if (p.id === session.userId && perm('emp.selfBdayHide')) p.hideBday = f.hideBday && f.hideBday.checked ? true : null;
        pd.custom = readCustom(f, 'personal', pd.custom);
        if ((canManage(p) || (p.id === session.userId && perm('emp.selfDob'))) && 'birthDate' in d) { pd.birthDate = d.birthDate; p.birthday = d.birthDate ? d.birthDate.slice(5) : ''; }
        save(); render(); toast(t('t.saved'));
      }
      return;
    }
    if (f.id === 'f-add' && hasHrTools()) {
      if (!d.name || !d.name.trim()) { alert(t('m.nameReq')); return; }
      if (!managesCo(d.companyId)) { alert(t('m.coNotYours')); return; }
      var em = (d.email || '').trim().toLowerCase();
      if (!em) { alert(t('m.emailReq')); return; }
      if (emp(em)) { alert(t('m.emailExists')); return; }
      var ne = { id: em, name: d.name.trim(), email: em, companyId: d.companyId || curCompany() || me().companyId, title: d.title, dept: (d.dept || '').trim() || 'General', managerId: d.managerId || null, role: d.role, startDate: d.startDate || todayIso(), birthday: d.birthDate ? d.birthDate.slice(5) : '', location: d.location, status: 'active', empType: 'full', workPhone: '' };
      if (!readRole(f, d, ne)) return;
      if (orgCfg.empNo && orgCfg.empNo.auto) { var nums = state.employees.map(function (z) { return parseInt(z.empNo, 10) || 0; }); ne.empNo = String(Math.max(+orgCfg.empNo.start || 1, Math.max.apply(null, nums.concat([0])) + 1)); }
      state.employees.push(ne);
      var auto = (orgCfg.onboard.autos || []).filter(function (a) { return a.team === ne.dept; })[0] || (orgCfg.onboard.autos || []).filter(function (a) { return !a.team; })[0];
      if (auto && flowOn('on', ne.companyId)) state.tasks = state.tasks.concat(flowTasks('on', auto.flow, ne));
      setTimeout(function () { runRecipes('employee', ne, 'added'); }, 0);
      if (d.birthDate) { state.personal[em] = { birthDate: d.birthDate, country: 'GE' }; personalReady[em] = true; }
      save(); closeModal(); go('profile', { id: ne.id }); toast(t('t.added'));
    }
  });

  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') { closeModal(); if (session.dd) { session.dd = null; renderTopbar(); } } });

  /* ================= auth screens ================= */
  function showScreen(html) {
    applyTheme(null);
    $('topbar').style.display = 'none'; $('app').style.display = 'none';
    var a = $('auth'); a.style.display = 'flex'; document.body.classList.remove('in-app'); installHint();
    a.innerHTML = '<div class="auth-lang tb-lang"><button data-lang="ka" class="' + (lang === 'ka' ? 'on' : '') + '">ქარ</button><button data-lang="en" class="' + (lang === 'en' ? 'on' : '') + '">ENG</button></div>' +
      '<div class="auth-card">' + (CFG.logo ? '<img src="' + esc(CFG.logo) + '" alt="' + esc(CFG.logoAlt) + '" class="auth-logo">' : '<div class="auth-word">' + esc(CFG.appName) + '</div>') + html + '</div>';
  }
  function showApp() { document.body.classList.add('in-app'); $('auth').style.display = 'none'; $('topbar').style.display = ''; $('app').style.display = ''; installHint(); }

  /* ---- installed app (home-screen web app) ----
     iOS keeps a home-screen app's storage apart from Safari's: a sign-in link opened from Mail signs in Safari, not the app.
     So on phones the "link sent" screen also takes the link pasted in (Mail: press and hold → Copy Link). */
  function standalone() { return window.navigator.standalone === true || !!(window.matchMedia && window.matchMedia('(display-mode: standalone)').matches); }
  function isIOS() { return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); }
  function touchDevice() { return standalone() || isIOS() || navigator.maxTouchPoints > 0; }
  // Android Chrome (and other Chromium browsers) announce that the app can be installed; keep the event to install on a tap
  var installEvt = null;
  window.addEventListener('beforeinstallprompt', function (ev) { ev.preventDefault(); installEvt = ev; installHint(); if (started) renderTopbar(); });
  window.addEventListener('appinstalled', function () { installEvt = null; var h = $('ios-hint'); if (h) h.remove(); if (started) renderTopbar(); });
  function installApp() {
    if (!installEvt) return;
    var ev = installEvt; installEvt = null;      // the browser allows prompt() only once per event
    var h = $('ios-hint'); if (h) h.remove();
    ev.prompt();
    if (started) renderTopbar();
  }
  function installHint() {
    var old = $('ios-hint'), icon180 = document.querySelector('link[rel="apple-touch-icon"]');
    var android = !!installEvt && navigator.maxTouchPoints > 0 && !isIOS(), key = lang + (android ? '-a' : '-i');
    if (old && old.getAttribute('data-lang') === key) return;
    if (old) old.remove();
    // only where the page is installable (manifest + icon), not yet installed, not dismissed: iPhone/iPad Safari, or a phone whose browser offers to install
    if (!icon180 || !document.querySelector('link[rel="manifest"]') || standalone() || !(android || isIOS())) return;
    try { if (localStorage.getItem(IOS_HINT_KEY)) return; } catch (e) { /* ignore */ }
    if (android) {
      var a = document.createElement('div'); a.id = 'ios-hint'; a.className = 'ios-hint and-hint'; a.setAttribute('data-lang', key); a.setAttribute('role', 'note');
      a.innerHTML = '<img src="' + esc(icon180.href) + '" alt=""><div class="grow"><b>' + t('and.title') + '</b><span>' + t('and.body') + '</span></div>' +
        '<button type="button" class="btn sm" data-act="app-install">' + t('and.install') + '</button>' +
        '<button type="button" class="x" data-act="ios-hint-close" aria-label="' + esc(t('ios.close')) + '">×</button>';
      document.body.appendChild(a);
      return;
    }
    var share = '<svg class="share" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V3M8 7l4-4 4 4"/><path d="M7 10H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8a2 2 0 0 0-2-2h-1"/></svg>';
    var d = document.createElement('div'); d.id = 'ios-hint'; d.className = 'ios-hint'; d.setAttribute('data-lang', key); d.setAttribute('role', 'note');
    d.innerHTML = '<img src="' + esc(icon180.href) + '" alt=""><div><b>' + t('ios.title') + '</b><span>' + t('ios.body', { share: share }) + '</span></div>' +
      '<button type="button" data-act="ios-hint-close" aria-label="' + esc(t('ios.close')) + '">×</button>';
    document.body.appendChild(d);
  }
  document.addEventListener('click', function (ev) {
    if (ev.target.closest('[data-act="app-install"]')) { ev.stopPropagation(); session.dd = null; installApp(); return; }
    if (!ev.target.closest('[data-act="ios-hint-close"]')) return;
    try { localStorage.setItem(IOS_HINT_KEY, '1'); } catch (e) { /* ignore */ }
    var h = $('ios-hint'); if (h) h.remove();
  }, true);
  function pasteForm(v) {
    if (!touchDevice()) return '';
    return '<form id="f-paste" class="auth-paste">' + (standalone() && isIOS() ? '' : '<p class="auth-sub">' + t('login.paste') + '</p>') + (v.msgKey ? '<div class="auth-err">' + esc(t(v.msgKey)) + '</div>' : '') +
      '<label for="paste-link">' + t('login.pasteLabel') + '</label><input id="paste-link" name="link" type="url" inputmode="url" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="https://…" required>' +
      '<button class="btn outline" type="submit">' + t('login.pasteBtn') + '</button></form>';
  }
  // the sign-in link as pasted; mail filters (e.g. Outlook Safe Links) may wrap it as ?url=<the real link>
  function emailLinkFrom(raw) {
    var s = String(raw || '').trim();
    for (var i = 0; i < 3 && s; i++) {
      if (/^https:\/\//i.test(s) && auth.isSignInWithEmailLink(s)) return s;
      var m = /[?&](?:url|link)=([^&#]+)/.exec(s);
      try { s = m ? decodeURIComponent(m[1]) : ''; } catch (e) { s = ''; }
    }
    return '';
  }
  // a link was requested in the last hour: come back to the "link sent" screen (iOS may restart the app while you are in Mail)
  function pendingSignIn() {
    try {
      var at = +localStorage.getItem(SIGNIN_SENT_KEY) || 0, em = localStorage.getItem(SIGNIN_EMAIL_KEY);
      return em && Date.now() - at < 3600e3 ? em : '';
    } catch (e) { return ''; }
  }
  function clearSignIn() { try { localStorage.removeItem(SIGNIN_EMAIL_KEY); localStorage.removeItem(SIGNIN_SENT_KEY); } catch (e) { /* ignore */ } }
  var authView = { kind: 'loading', msg: '', email: '' };
  function showLogin(msg) { authView = { kind: 'login', msg: msg || '' }; drawAuth(); }
  function showNoAccess(email) { authView = { kind: 'noaccess', email: email }; drawAuth(); }
  function drawAuth() {
    var v = authView;
    if (v.kind === 'loading') return showScreen('<div class="auth-loading"><span class="spin"></span>' + t('login.loading') + '</div>');
    if (v.kind === 'sent') return showScreen('<h1>' + t('login.title') + '</h1><div class="auth-ok">' + icon('check') + '<span>' + t(standalone() && isIOS() ? 'login.sentApp' : 'login.sent', { email: '<b>' + esc(v.email) + '</b>' }) + '</span></div>' + pasteForm(v) + '<a class="auth-link" data-act="auth-again">' + t('login.again') + '</a>');
    if (v.kind === 'noaccess') return showScreen('<h1>' + t('noaccess.title') + '</h1><p class="auth-sub">' + t('noaccess.sub', { email: '<b>' + esc(v.email) + '</b>' }) + '</p><button class="btn" data-act="signout">' + t('tb.signout') + '</button>');
    var confirm = v.kind === 'confirm';
    showScreen('<h1>' + t('login.title') + '</h1><p class="auth-sub">' + t(confirm ? 'login.confirm' : 'login.sub') + '</p>' + (v.msg ? '<div class="auth-err">' + esc(v.msg) + '</div>' : '') +
      '<form id="f-login" data-mode="' + (confirm ? 'confirm' : 'send') + '"><label>' + t('login.email') + '</label><input type="email" name="email" required autocomplete="email" placeholder="' + esc(CFG.emailHint) + '" value="' + esc(v.email || '') + '"><button class="btn" type="submit">' + t(confirm ? 'login.finish' : 'login.send') + '</button></form>');
  }
  document.addEventListener('submit', function (ev) {
    var f = ev.target;
    if (f.id === 'f-paste') {
      ev.preventDefault(); ev.stopImmediatePropagation();
      var em = authView.email, link = emailLinkFrom(f.link.value);
      if (!link) { authView = { kind: 'sent', email: em, msgKey: 'login.pasteBad' }; drawAuth(); return; }
      f.querySelector('button').disabled = true;
      auth.signInWithEmailLink(em, link).then(function () { clearSignIn(); touchActivity(true); }).catch(function () { authView = { kind: 'sent', email: em, msgKey: 'login.badLink' }; drawAuth(); });
      return;
    }
    if (f.id !== 'f-login') return;
    ev.preventDefault(); ev.stopImmediatePropagation();
    var email = f.email.value.trim().toLowerCase(), btn = f.querySelector('button'); btn.disabled = true;
    if (f.getAttribute('data-mode') === 'confirm') { finishLink(email); return; }
    auth.sendSignInLinkToEmail(email, { url: location.origin + location.pathname, handleCodeInApp: true }).then(function () {
      try { localStorage.setItem(SIGNIN_EMAIL_KEY, email); localStorage.setItem(SIGNIN_SENT_KEY, String(Date.now())); } catch (e) { /* ignore */ }
      authView = { kind: 'sent', email: email }; drawAuth();
    }).catch(function (err) { authView = { kind: 'login', msg: t('login.err', { msg: err.code || err.message }), email: email }; drawAuth(); });
  }, true);
  document.addEventListener('click', function (ev) { if (ev.target.closest('[data-act="auth-again"]')) { clearSignIn(); showLogin(); } }, true);

  function finishLink(email) {
    auth.signInWithEmailLink(email, location.href).then(function () {
      clearSignIn(); touchActivity(true);
      history.replaceState(null, '', location.pathname);
    }).catch(function () { history.replaceState(null, '', location.pathname); showLogin(t('login.badLink')); });
  }

  /* ================= data subscriptions ================= */
  var pSubs = {}, personalReady = {};   // HR: one listener per person whose private details they may see
  function stopData() {
    unsubs.forEach(function (u) { u(); }); unsubs = [];
    Object.keys(pSubs).forEach(function (id) { pSubs[id](); }); pSubs = {}; personalReady = {};
    ready = {}; started = false; state = { employees: [], leaves: [], personal: {}, companies: [], posts: [], tasks: [], records: [], delegations: [], logins: [], shifts: [], avail: [], time: [], tsheets: [], ptime: [] }; applyOrg(null); synced = { employees: {}, personal: {}, leaves: {}, companies: {}, posts: {}, tasks: {}, records: {}, delegations: {}, shifts: {}, avail: {}, time: {}, tsheets: {}, ptime: {} };
    Object.keys(mSubs).forEach(function (k) { mSubs[k].forEach(function (u) { u(); }); }); mSubs = {}; mParts = {}; modBase = []; modRanges = [];
    Object.keys(rSubs).forEach(function (k) { rSubs[k](); }); rSubs = {}; recParts = {};
    Object.keys(tSubs).forEach(function (k) { tSubs[k](); }); tSubs = {}; taskParts = {};
  }
  function resubscribe() { var u = auth && auth.currentUser; stopData(); if (u) startData(u); }
  function denied(err) { if (err && err.code === 'permission-denied') { stopData(); showNoAccess(auth.currentUser ? auth.currentUser.email : ''); } else toast(String(err && (err.code || err.message))); }
  // private details are on screen only once loaded (so an empty form is never saved over them)
  function personalLoaded(id) { return isAdmin() || id === session.userId ? !!ready.personalLoaded : !!personalReady[id]; }
  function onPersonalDoc(d) {
    if (d.exists) { state.personal[d.id] = d.data(); synced.personal[d.id] = canon(pick(d.data(), PERSONAL_FIELDS)); }
    else { delete state.personal[d.id]; delete synced.personal[d.id]; }
  }
  function startData(user) {
    var myId = (user.email || '').toLowerCase(), superAdmin = SUPER_ADMINS.indexOf(myId) >= 0;
    session.userId = myId; if (!session.profileId) session.profileId = myId;
    try { session.company = localStorage.getItem(COMPANY_KEY) || ''; } catch (e) { session.company = ''; }
    authView = { kind: 'loading' }; drawAuth();
    // 1) my own record decides what I may load (admin: everything; HR: own company + the companies they run; others: own company)
    unsubs.push(db.collection('employees').doc(myId).onSnapshot(function (d) {
      var mine = d.exists ? d.data() : null;
      if (!mine && superAdmin) {
        if (ready.bootstrapping) return;
        ready.bootstrapping = true;   // built-in admin on an empty directory: create the default company and their own record
        var b = db.batch();
        b.set(db.collection('companies').doc(DEFAULT_COMPANY.id), { name: DEFAULT_COMPANY.name }, { merge: true });
        b.set(db.collection('employees').doc(myId), { name: myId.split('@')[0], email: myId, companyId: DEFAULT_COMPANY.id, title: 'HR', dept: 'People', managerId: null, role: 'admin', startDate: todayIso(), birthday: '', location: 'Tbilisi', workPhone: '', empType: 'full', status: 'active' });
        b.commit().catch(denied);
        return;
      }
      if (!mine || mine.status === 'left') { stopData(); showNoAccess(user.email); return; }
      var admin = superAdmin || mine.role === 'admin', hr = !admin && mine.role === 'hr' && Array.isArray(mine.hrOf) ? mine.hrOf.slice().sort() : [];
      var cids = [mine.companyId || '-'].concat(hr.filter(function (c) { return c !== mine.companyId; }));
      var caps = Array.isArray(mine.caps) ? mine.caps.slice().sort() : [];
      myCapsCache = { caps: caps, co: mine.companyId || '' };
      var scope = admin ? '*' : cids.join(',') + (hr.length ? '|hr:' + hr.join(',') : '') + (caps.length ? '|caps:' + caps.join(',') : '');
      if (ready.scope && ready.scope !== scope) { resubscribe(); return; }   // role or companies changed: reload with the new scope
      if (!ready.scope) { ready.scope = scope; subscribeAll(myId, admin, cids, hr); }
      var ownLang = null; try { ownLang = localStorage.getItem(LANG_KEY); } catch (e2) { /* ignore */ }
      if (!ownLang && (mine.lang === 'ka' || mine.lang === 'en') && mine.lang !== lang) { lang = mine.lang; if (started) render(); }
    }, denied));
  }
  // listen to several queries as one list (HR: one query per company, since rules are checked per company)
  function listenAll(queries, onDocs, onErr) {
    var parts = queries.map(function () { return null; });
    queries.forEach(function (q, i) {
      unsubs.push(q.onSnapshot(function (snap) { parts[i] = snap.docs; if (parts.every(Boolean)) onDocs([].concat.apply([], parts)); }, onErr || denied));
    });
  }
  // tasks arrive from several listeners (own, HR companies, each direct report); kept per source and merged
  var tSubs = {}, taskParts = {};
  function setTaskPart(key, docs) {
    taskParts[key] = docs; var seen = {}, all = [];
    Object.keys(taskParts).forEach(function (k) { taskParts[k].forEach(function (d) { if (!seen[d.id]) { seen[d.id] = 1; all.push(d); } }); });
    state.tasks = all.map(function (d) { return Object.assign({ id: d.id }, d.data()); });
    synced.tasks = {}; all.forEach(function (d) { synced.tasks[d.id] = canon(pick(d.data(), TASK_FIELDS)); });
    ready.tasks = true; dataChanged();
  }
  // profile records (emergency contacts, assets, training, notes, compensation), merged from several listeners
  var rSubs = {}, recParts = {};
  function setRecPart(key, docs) {
    recParts[key] = docs; var seen = {}, all = [];
    Object.keys(recParts).forEach(function (k) { recParts[k].forEach(function (d) { if (!seen[d.id]) { seen[d.id] = 1; all.push(d); } }); });
    state.records = all.map(function (d) { return Object.assign({ id: d.id }, d.data()); });
    synced.records = {}; all.forEach(function (d) { synced.records[d.id] = canon(pick(d.data(), REC_FIELDS)); });
    ready.records = true; dataChanged();
  }
  // module collections arrive from several listeners each (company, own, people I manage); merged per collection
  var mSubs = {}, mParts = {};
  function setModPart(col, key, docs) {
    mParts[col] = mParts[col] || {}; mParts[col][key] = docs; var seen = {}, all = [];
    Object.keys(mParts[col]).forEach(function (k) { mParts[col][k].forEach(function (d) { if (!seen[d.id]) { seen[d.id] = 1; all.push(d); } }); });
    state[col] = all.map(function (d) { return Object.assign({ id: d.id }, d.data()); });
    synced[col] = {}; all.forEach(function (d) { synced[col][d.id] = canon(pick(d.data(), MOD_COLS[col])); });
    if (started) dataChanged();
  }
  // Shifts, availability, hours and project hours pile up day by day, so only the last months are loaded at sign-in; older
  // months load when a screen asks for them (modReady). Timesheet periods are few and feed leave balances: always loaded.
  var MOD_DATED = { shifts: 1, avail: 1, time: 1, ptime: 1 }, modBase = [], modRanges = [];
  function monthBack(day, n) { var d = parse(day); return iso(new Date(d.getFullYear(), d.getMonth() - n, 1)); }
  function modQ(col, key, q) {
    if (!MOD_DATED[col]) return q.onSnapshot(function (snap) { setModPart(col, key, snap.docs); }, function () { setModPart(col, key, []); });
    var base = { col: col, key: key, q: q, uns: [], full: false }; modBase.push(base);
    modRanges.forEach(function (r) { modLoad(base, r); });
    // hours waiting for a project manager stay in view however old they are
    if (col === 'ptime') base.uns.push(q.where('status', '==', 'submitted').onSnapshot(function (snap) { setModPart(col, key + '@wait', snap.docs); }, function () {}));
    return function () {
      base.uns.forEach(function (u) { u(); }); base.uns = []; modBase = modBase.filter(function (x) { return x !== base; });
      if (mParts[col]) Object.keys(mParts[col]).forEach(function (k) { if (k.indexOf(key + '@') === 0) delete mParts[col][k]; });
    };
  }
  function modLoad(base, r) {
    if (base.full) return;
    var k = base.key + '@' + r.from, waiting = true, q = base.q.where('date', '>=', r.from); if (r.to) q = q.where('date', '<', r.to);
    function done() { if (waiting) { waiting = false; r.wait--; } }
    r.wait++;
    base.uns.push(q.onSnapshot(function (snap) {
      if (waiting && !snap.docs.length && snap.metadata && snap.metadata.fromCache) return;   // offline: not known to be empty
      done(); setModPart(base.col, k, snap.docs);
    }, function (err) {
      if (err && err.code === 'failed-precondition') {   // the index is still being built: load without the date limit meanwhile
        if (base.full) { done(); return; }
        base.full = true;
        base.uns.push(base.q.onSnapshot(function (snap) { done(); setModPart(base.col, base.key + '@full', snap.docs); }, function () { done(); setModPart(base.col, base.key + '@full', []); }));
        return;
      }
      done(); setModPart(base.col, k, []);
    }));
  }
  // is everything from this day on loaded? If not, starts loading it; the screen redraws when it arrives
  function modReady(day) {
    if (!modRanges.length) return true;
    var last = modRanges[modRanges.length - 1];
    if (day < last.from) { var r = { from: monthBack(day, 1), to: last.from, wait: 0 }; modRanges.push(r); modBase.slice().forEach(function (b) { modLoad(b, r); }); }
    return modRanges.every(function (x) { return x.wait <= 0 || (x.to && x.to <= day); });
  }
  function loadingHtml() { return '<div class="wcard"><div class="empty">' + t('mod.loading') + '</div></div>'; }
  // people whose time records I see as a timesheet group manager; projects I manage
  function syncTimeSubs(myId, admin, hr) {
    if (admin) return;
    var me2 = state.employees.filter(function (e) { return e.id === myId; })[0] || {}, want = {};
    (me2.tgManage || []).forEach(function (g) { state.employees.forEach(function (e) { if (e.tgroup === g && e.id !== myId && hr.indexOf(e.companyId) < 0) want['e:' + e.id] = e.id; }); });
    (me2.pmanage || []).forEach(function (pj) { want['p:' + pj] = pj; });
    Object.keys(mSubs).forEach(function (k) { if (!want[k]) { mSubs[k].forEach(function (u) { u(); }); delete mSubs[k]; ['time', 'tsheets', 'ptime'].forEach(function (c) { if (mParts[c]) delete mParts[c][k]; }); } });
    Object.keys(want).forEach(function (k) {
      if (mSubs[k]) return; var v = want[k];
      mSubs[k] = k.indexOf('e:') === 0 ? ['time', 'tsheets', 'ptime'].map(function (c) { return modQ(c, k, db.collection(c).where('empId', '==', v)); }) : [modQ('ptime', k, db.collection('ptime').where('project', '==', v))];
    });
  }
  function recQ(key, q) { return q.onSnapshot(function (snap) { setRecPart(key, snap.docs); }, function () { setRecPart(key, []); }); }
  function syncReportTaskSubs(myId, hr) {
    var want = {};
    state.employees.forEach(function (e) { if (e.managerId === myId && hr.indexOf(e.companyId) < 0 && e.status !== 'left') want[e.id] = 1; });
    Object.keys(tSubs).forEach(function (id) { if (!want[id]) { tSubs[id](); delete tSubs[id]; delete taskParts['r:' + id]; } });
    Object.keys(want).forEach(function (id) {
      if (tSubs[id]) return;
      tSubs[id] = db.collection('tasks').where('empId', '==', id).onSnapshot(function (snap) { setTaskPart('r:' + id, snap.docs); }, function () { setTaskPart('r:' + id, []); });
    });
    // a manager also sees the assets and training of direct reports
    Object.keys(rSubs).forEach(function (k) { var id = k.split('|')[0]; if (!want[id]) { rSubs[k](); delete rSubs[k]; delete recParts['r:' + k]; } });
    Object.keys(want).forEach(function (id) { ['asset', 'training'].forEach(function (kd) { var k = id + '|' + kd; if (!rSubs[k]) rSubs[k] = recQ('r:' + k, db.collection('records').where('empId', '==', id).where('kind', '==', kd)); }); });
  }
  function subscribeAll(myId, admin, cids, hr) {
    modBase = []; modRanges = [{ from: monthBack(todayIso(), 2), to: null, wait: 0 }];
    function per(col) { return admin ? [db.collection(col)] : cids.map(function (c) { return db.collection(col).where('companyId', '==', c); }); }
    listenAll(per('employees'), function (docs) {
      state.employees = docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); });
      synced.employees = {}; docs.forEach(function (d) { synced.employees[d.id] = canon(pick(d.data(), EMP_FIELDS)); });
      ready.employees = true;
      var pscope = hr.concat(myCapsCache.caps.indexOf('personal') >= 0 && hr.indexOf(myCapsCache.co) < 0 ? [myCapsCache.co] : []);
      if (pscope.length) syncPersonalSubs(myId, pscope);
      if (!admin) syncReportTaskSubs(myId, hr);
      syncTimeSubs(myId, admin, hr);
      dataChanged();
    });
    listenAll(per('leaves'), function (docs) {
      state.leaves = docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); });
      synced.leaves = {}; docs.forEach(function (d) { synced.leaves[d.id] = canon(pick(d.data(), LEAVE_FIELDS)); });
      ready.leaves = true; dataChanged();
    });
    // shift scheduling and timesheets
    if (admin) Object.keys(MOD_COLS).forEach(function (c) { unsubs.push(modQ(c, 'all', db.collection(c))); });
    else {
      cids.forEach(function (c) { unsubs.push(modQ('shifts', 'c:' + c, db.collection('shifts').where('companyId', '==', c))); unsubs.push(modQ('avail', 'c:' + c, db.collection('avail').where('companyId', '==', c))); });
      ['time', 'tsheets', 'ptime'].forEach(function (c) { unsubs.push(modQ(c, 'own', db.collection(c).where('empId', '==', myId))); });
      var tsCos = hr.concat(myCapsCache.caps.indexOf('timesheets') >= 0 && hr.indexOf(myCapsCache.co) < 0 ? [myCapsCache.co] : []);
      tsCos.forEach(function (c) { ['time', 'tsheets', 'ptime'].forEach(function (col) { unsubs.push(modQ(col, 'c:' + c, db.collection(col).where('companyId', '==', c))); }); });
    }
    // announcements: for everyone, or for one company
    var postQs = admin ? [db.collection('posts')] : [db.collection('posts').where('companyId', '==', '')].concat(cids.map(function (c) { return db.collection('posts').where('companyId', '==', c); }));
    listenAll(postQs, function (docs) {
      state.posts = docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); }).sort(function (a, b) { return (b.created || '') < (a.created || '') ? -1 : 1; });
      synced.posts = {}; docs.forEach(function (d) { synced.posts[d.id] = canon(pick(d.data(), POST_FIELDS)); }); ready.posts = true; dataChanged();
    }, function () { state.posts = []; ready.posts = true; dataChanged(); });
    // onboarding / offboarding tasks: admins all; HR their companies; everyone their own (and, below, their direct reports')
    // delegations: my own (while I am away) and those that name me
    var dParts = {}, dSet = function (k, docs) {
      dParts[k] = docs; var all = [], seen = {}; Object.keys(dParts).forEach(function (q) { dParts[q].forEach(function (d) { if (!seen[d.id]) { seen[d.id] = 1; all.push(d); } }); });
      state.delegations = all.map(function (d) { return Object.assign({ id: d.id }, d.data()); }); synced.delegations = {}; all.forEach(function (d) { if (d.id === myId) synced.delegations[d.id] = canon(pick(d.data(), DELEG_FIELDS)); });
      ready.delegations = true; dataChanged();
    };
    unsubs.push(db.collection('delegations').doc(myId).onSnapshot(function (d) { dSet('own', d.exists ? [d] : []); }, function () { dSet('own', []); }));
    unsubs.push(db.collection('delegations').where('who', '==', myId).onSnapshot(function (snap) { dSet('mine', snap.docs); }, function () { dSet('mine', []); }));
    if (admin) unsubs.push(db.collection('logins').where('at', '>=', addDays(todayIso(), -90)).onSnapshot(function (snap) { state.logins = snap.docs.map(function (d) { return d.data(); }).sort(function (a, b) { return (b.at || '') < (a.at || '') ? -1 : 1; }).slice(0, 2000); if (started) dataChanged(); }, function () { state.logins = []; }));
    try { if (!sessionStorage.getItem('hrp-login-logged')) { sessionStorage.setItem('hrp-login-logged', '1'); var lb = db.batch(); lb.set(db.collection('logins').doc(), { email: myId, at: new Date().toISOString().slice(0, 19), ua: (navigator.userAgent || '').replace(/\s+/g, ' ').slice(0, 160) }); lb.commit().catch(function () {}); } } catch (e3) { /* ignore */ }
    if (admin) unsubs.push(recQ('all', db.collection('records')));
    else {
      ['emergency', 'asset', 'training', 'comp'].forEach(function (kd) { unsubs.push(recQ('own:' + kd, db.collection('records').where('empId', '==', myId).where('kind', '==', kd))); });
      // HR sees the records of staff only: records of admins and HR people are marked restricted
      hr.forEach(function (c) { unsubs.push(recQ('c:' + c, db.collection('records').where('companyId', '==', c).where('restricted', '==', false))); });
      capQueries(myId, cids).forEach(function (q) { unsubs.push(recQ(q[0], q[1])); });
    }
    if (admin) unsubs.push(db.collection('tasks').onSnapshot(function (snap) { setTaskPart('all', snap.docs); }, function () { setTaskPart('all', []); }));
    else {
      unsubs.push(db.collection('tasks').where('empId', '==', myId).onSnapshot(function (snap) { setTaskPart('own', snap.docs); }, function () { setTaskPart('own', []); }));
      unsubs.push(db.collection('tasks').where('by', '==', myId).onSnapshot(function (snap) { setTaskPart('by', snap.docs); }, function () { setTaskPart('by', []); }));
      hr.forEach(function (c) { unsubs.push(db.collection('tasks').where('companyId', '==', c).onSnapshot(function (snap) { setTaskPart('c:' + c, snap.docs); }, function () { setTaskPart('c:' + c, []); })); });
    }
    unsubs.push(db.collection('config').doc('org').onSnapshot(function (d) { applyOrg(d.exists ? d.data() : null); ready.org = true; dataChanged(); checkIdle(); },
      function () { applyOrg(null); ready.org = true; dataChanged(); }));   // unreadable settings: run on the built-in defaults
    unsubs.push(db.collection('companies').onSnapshot(function (snap) {
      state.companies = snap.docs.map(function (d) { var x = d.data(); return { id: d.id, name: x.name || d.id, logo: x.logo || null, primary: x.primary || null, accent: x.accent || null }; }).sort(function (a, b) { return a.name.localeCompare(b.name); });
      synced.companies = {}; snap.docs.forEach(function (d) { synced.companies[d.id] = canon(pick(d.data(), COMPANY_FIELDS)); });
      ready.companies = true; dataChanged();
    }, denied));
    // admins see everyone's private details; everyone else their own document (HR also their companies' staff, below)
    if (admin) unsubs.push(db.collection('personal').onSnapshot(function (ps) {
      state.personal = {}; synced.personal = {}; ps.docs.forEach(onPersonalDoc); ready.personalLoaded = true; dataChanged();
    }, denied));
    else unsubs.push(db.collection('personal').doc(myId).onSnapshot(function (d) { onPersonalDoc(d); ready.personalLoaded = true; dataChanged(); }, denied));
  }
  // HR: keep one listener per staff member of their companies (private details carry no company field to query by)
  function syncPersonalSubs(myId, hr) {
    var want = {};
    state.employees.forEach(function (e) { if (e.id !== myId && hr.indexOf(e.companyId) >= 0 && isStaff(e)) want[e.id] = true; });
    Object.keys(pSubs).forEach(function (id) {
      if (want[id]) return;
      pSubs[id](); delete pSubs[id]; delete personalReady[id]; delete state.personal[id]; delete synced.personal[id];
    });
    Object.keys(want).forEach(function (id) {
      if (pSubs[id]) return;
      pSubs[id] = db.collection('personal').doc(id).onSnapshot(function (d) { onPersonalDoc(d); personalReady[id] = true; dataChanged(); },
        function () { personalReady[id] = true; });   // access ended (role or company just changed): the next directory update drops it
    });
  }
  /* Re-render on remote changes, but never while the user is typing or has a dialog open. */
  function busy() { var a = document.activeElement; return !$('modal').classList.contains('hidden') || (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && a.closest('#main')); }
  function dataChanged() {
    if (!ready.employees || !ready.leaves || !ready.personalLoaded || !ready.companies || !ready.org || !ready.posts || !ready.tasks || !ready.records || !ready.delegations) return;
    if (!started) { started = true; if (me()) migrateCompanies(); render(); return; }
    // several listeners often report one change (HR: one per company), so redraw once after they have all arrived
    if (renderTimer) return;
    renderTimer = setTimeout(function () { renderTimer = null; if (!started) return; if (busy()) { renderPending = true; return; } render(); }, 30);
  }
  var renderTimer = null;
  document.addEventListener('focusout', function () { setTimeout(function () { if (renderPending && started && !busy()) render(); }, 0); });

  /* ---- automatic sign-out: the last activity is kept in this browser, so it also covers an app left closed ---- */
  var IDLE_KEY = 'hrp-last-act', idleOut = false, lastTouch = 0;
  function touchActivity(force) {
    var now = Date.now(); if (!force && now - lastTouch < 15000) return; lastTouch = now;
    try { localStorage.setItem(IDLE_KEY, String(now)); } catch (e) { /* ignore */ }
  }
  function checkIdle() {
    var mins = +orgCfg.idleMin || 0; if (!mins || !started || !auth || !auth.currentUser) return;
    var last = 0; try { last = +localStorage.getItem(IDLE_KEY) || 0; } catch (e) { /* ignore */ }
    if (!last) { touchActivity(true); return; }
    if (Date.now() - last > mins * 60000) { idleOut = true; auth.signOut(); }
  }
  ['pointerdown', 'keydown', 'touchstart', 'wheel'].forEach(function (n) { document.addEventListener(n, function () { if (started) touchActivity(); }, { passive: true }); });
  document.addEventListener('visibilitychange', function () { if (!document.hidden) checkIdle(); });
  setInterval(checkIdle, 30000);

  /* ================= boot ================= */
  if (!window.firebase || !window.FIREBASE_CONFIG) { showScreen('<h1>' + esc(CFG.appName) + '</h1><p class="auth-sub">Firebase SDK failed to load.</p>'); return; }
  firebase.initializeApp(window.FIREBASE_CONFIG);
  auth = firebase.auth(); db = firebase.firestore();
  drawAuth();
  var linkPending = auth.isSignInWithEmailLink(location.href);
  if (linkPending) {
    var saved = null; try { saved = localStorage.getItem(SIGNIN_EMAIL_KEY); } catch (e) { /* ignore */ }
    if (saved) finishLink(saved); else { authView = { kind: 'confirm', msg: '' }; drawAuth(); }
  }
  auth.onAuthStateChanged(function (user) {
    stopData();
    if (user) { clearSignIn(); startData(user); return; }
    session.profileId = null;
    if (idleOut) { idleOut = false; showLogin(t('m.idleOut')); return; }
    if (linkPending && authView.kind !== 'login') { linkPending = false; if (authView.kind === 'confirm') return; }
    var pend = pendingSignIn();
    if (pend) { authView = { kind: 'sent', email: pend }; drawAuth(); } else showLogin();
  });
})();
