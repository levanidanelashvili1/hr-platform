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
  var CAL_DEFAULT = { weekStart: 1, weekend: [0, 6], bdays: true, anniv: true, order: 'team-first', longHide: 0 };
  var orgCfg = { blackout: [], extraHol: [], workdays: [], idleMin: 0, general: { lang: '', datefmt: 'dmy/' }, cal: Object.assign({}, CAL_DEFAULT), holGroups: [], perms: null };
  // Settings > Permissions: what people see and may change about themselves (the server rules still decide the rest)
  var PERSONAL_SHOWABLE = ['street', 'city', 'postcode', 'country', 'homePhone', 'mobile', 'personalEmail', 'pid', 'tax', 'children'];
  function permsFrom(p) {
    p = p || {};
    var g = Object.assign({ personalTab: true, widgetBalance: true, widgetAnniv: true, annivBdays: true, annivJobs: true }, p.global || {});
    g.fields = Object.assign({}, PERSONAL_SHOWABLE.reduce(function (o, k) { o[k] = true; return o; }, {}), (p.global || {}).fields || {});
    var e = Object.assign({ showTeamLeads: true, seeEmails: true, cardManager: true, cardStart: false, selfPhoto: true, selfDob: false }, p.emp || {});
    return { global: g, emp: e };
  }
  function perm(path) { var pr = orgCfg.perms || permsFrom(null), k = path.split('.'); return k.length === 2 ? pr[k[0]][k[1]] : pr.global.fields[k[2]]; }
  function flowCfg(x, auto) { x = x || {}; var o = { tasks: Array.isArray(x.tasks) ? x.tasks : [], cats: Array.isArray(x.cats) ? x.cats : [], flows: Array.isArray(x.flows) ? x.flows : [] }; if (auto) o.autos = Array.isArray(x.autos) ? x.autos : []; return o; }
  var DEFAULT_TOPICS = ['news', 'events', 'joiners', 'action', 'breaking'];
  function topicList() { return Array.isArray(orgCfg.topics) ? orgCfg.topics : DEFAULT_TOPICS.map(function (k) { return { id: k, name: '' }; }); }
  function topicName(id) { var x = topicList().filter(function (z) { return z.id === id; })[0]; return x ? (x.name || t('tp.' + x.id)) : ''; }
  function policyFrom(p) {
    var o = { id: String(p.id), c: /^#[0-9a-f]{6}$/i.test(p.c || '') ? p.c : '#7A879A', allow: p.allow == null || p.allow === '' ? null : Math.max(0, +p.allow),
      name: p.name ? String(p.name).slice(0, 60) : '', half: p.half !== false, mask: !!p.mask, active: p.active !== false };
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
      empNo: Object.assign({ auto: false, start: 1 }, d.empNo || {}), perms: permsFrom(d.perms) };
    ['teams', 'positions', 'jobCats', 'locations', 'customFields', 'diversity', 'reasons', 'statuses', 'patterns'].forEach(function (k) { orgCfg[k] = Array.isArray(d[k]) ? d[k] : []; });
    orgCfg.topics = Array.isArray(d.topics) ? d.topics : null;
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
    return { policies: LT.map(function (p) { return { id: p.id, name: p.name || '', c: p.c, allow: p.allow == null ? null : +p.allow, half: p.half !== false, mask: !!p.mask, active: p.active !== false, custom: !!p.custom }; }),
      blackout: orgCfg.blackout, extraHol: orgCfg.extraHol, workdays: orgCfg.workdays, idleMin: +orgCfg.idleMin || 0,
      general: orgCfg.general, cal: orgCfg.cal, holGroups: orgCfg.holGroups, empNo: orgCfg.empNo, perms: orgCfg.perms,
      teams: orgCfg.teams || [], positions: orgCfg.positions || [], jobCats: orgCfg.jobCats || [], locations: orgCfg.locations || [], customFields: orgCfg.customFields || [],
      diversity: orgCfg.diversity || [], reasons: orgCfg.reasons || [], statuses: orgCfg.statuses || [], patterns: orgCfg.patterns || [],
      topics: topicList(), announce: orgCfg.announce || { enabled: true, hrPost: true }, onboard: orgCfg.onboard || flowCfg(null, true), offboard: orgCfg.offboard || flowCfg(null, false) };
  }
  function saveOrg() {
    if (!db || !isAdmin()) return;
    var b = db.batch(); b.set(db.collection('config').doc('org'), orgDoc());
    b.commit().then(function () { toast(t('set.saved')); }).catch(function (err) { toast(t('m.saveFail', { msg: err.code || err.message })); });
  }
  function blackoutOn(s, type) { return (orgCfg.blackout || []).filter(function (b) { return b.from <= s && b.to >= s && (!type || (b.allow || []).indexOf(type) < 0); })[0]; }
  function blackoutHit(from, to, type) { return (orgCfg.blackout || []).filter(function (b) { return b.from <= to && b.to >= from && (b.allow || []).indexOf(type) < 0; })[0]; }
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
  function patternOf(e) { return e && e.pattern ? (orgCfg.patterns || []).filter(function (p) { return p.id === e.pattern; })[0] : null; }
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
  var state = { employees: [], leaves: [], personal: {}, companies: [], posts: [], tasks: [] };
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
  function holidayName(s, e) {
    var md = s.slice(5), x = (orgCfg.extraHol || []).filter(function (h) { return (h.date === s || (h.yearly && h.date && h.date.slice(5) === md)) && holApplies(h, e); })[0];
    return x ? (x.name || t('cal.holiday')) : '';
  }
  function isWorkday(s, e) {
    if ((orgCfg.workdays || []).some(function (w) { return w.date === s; })) return true;
    var g = parse(s).getDay(), pat = patternOf(e);
    if (pat && Array.isArray(pat.hours)) return +pat.hours[g] > 0 && !holidayName(s, e);
    return !isWeekend(g) && !holidayName(s, e);
  }
  function workdays(from, to, e) { var n = 0, s = from; while (s <= to) { if (isWorkday(s, e)) n++; s = addDays(s, 1); } return n; }
  function nextWorkday(s) { var d = addDays(s, 1); while (!isWorkday(d)) d = addDays(d, 1); return d; }

  /* ================= Firestore sync ================= */
  var EMP_FIELDS = ['name', 'email', 'companyId', 'title', 'dept', 'managerId', 'role', 'startDate', 'birthday', 'location', 'workPhone', 'empType', 'status', 'photo', 'hrOf', 'approvers', 'allow', 'teamLead', 'leftDate', 'leftReason', 'holGroup', 'jobCat', 'custom', 'lang', 'pattern', 'empNo'];
  var COMPANY_FIELDS = ['name', 'logo', 'primary', 'accent'];
  var PERSONAL_FIELDS = ['birthDate', 'street', 'city', 'postcode', 'country', 'homePhone', 'mobile', 'personalEmail', 'pid', 'tax', 'children', 'custom', 'ethnicity'];
  var LEAVE_FIELDS = ['empId', 'companyId', 'type', 'from', 'to', 'part', 'days', 'note', 'status', 'created', 'updated', 'decidedBy'];
  function pick(o, fields) { var r = {}; fields.forEach(function (k) { r[k] = o[k] === undefined ? null : o[k]; }); return r; }
  function canon(o) { return JSON.stringify(Object.keys(o).sort().map(function (k) { return [k, o[k]]; })); }
  var synced = { employees: {}, personal: {}, leaves: {}, companies: {}, posts: {}, tasks: {} };
  var POST_FIELDS = ['title', 'body', 'topic', 'companyId', 'author', 'created'];
  var TASK_FIELDS = ['empId', 'companyId', 'kind', 'title', 'cat', 'who', 'due', 'done', 'doneBy', 'doneAt', 'created'];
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
    return (u.role === 'manager' && e.managerId === u.id) || (Array.isArray(e.approvers) && e.approvers.indexOf(u.id) >= 0)
      || (u.teamLead === true && e.companyId === u.companyId && !!e.dept && e.dept === u.dept);
  }
  function canApprove(l) { if (l.empId === session.userId) return false; if (managesCo(l.companyId)) return true; return approvesFor(emp(l.empId)); }
  // colleagues see "Out of office" for leave types that hide their name; the person and those who decide see the type
  function seesType(l) { if (l.empId === session.userId || managesCo(l.companyId)) return true; return approvesFor(emp(l.empId)); }
  function leaveLook(l) { var p = ltOf(l.type); return p.mask && !seesType(l) ? { c: '#9AA6B2', name: t('lt.masked') } : { c: p.c, name: ltName(l.type) }; }
  function pendingForMe() { return state.leaves.filter(function (l) { return l.status === 'pending' && inScope(emp(l.empId)) && canApprove(l); }); }
  function canSeeLeavesOf(id) { var e = emp(id); return id === session.userId || isAdmin() || (!!e && managesCo(e.companyId)) || approvesFor(e); }
  /* Allowances are per calendar year and unused days do not carry over. A leave's days count against the year
     they fall in: booking January in December uses next year's allowance, and a leave across New Year is split. */
  function yearPart(l, y) {
    var a = y + '-01-01', z = y + '-12-31';
    if (l.to < a || l.from > z) return 0;
    if (l.from >= a && l.to <= z) return l.days;
    return workdays(l.from > a ? l.from : a, l.to < z ? l.to : z, l.empId ? emp(l.empId) : null);
  }
  function curYear() { return new Date().getFullYear(); }
  function balance(empId, type, year) {
    var y = year || curYear(), used = 0, pend = 0, upd = '';
    state.leaves.forEach(function (l) {
      if (l.empId !== empId || l.type !== type || (l.status !== 'approved' && l.status !== 'pending')) return;
      var d = yearPart(l, y); if (!d) return;
      if (l.status === 'approved') used += d; else pend += d;
      var u = l.updated || l.created || l.from; if (u > upd) upd = u;
    });
    var who = emp(empId), base = ltOf(type).allow;
    if (base != null && who && who.allow && who.allow[type] != null && who.allow[type] !== '') base = +who.allow[type];   // individual allowance
    var allow = allowanceFor(who, base, y);
    return { year: y, allow: allow, base: base, prorated: allow != null && allow !== base, used: used, pending: pend, left: allow == null ? null : allow - used - pend, updated: upd };
  }
  /* Yearly allowance prorated by start date: in the year someone joins they get the share of the year
     still ahead (the start month counts if they start on or before the 15th), rounded to the nearest half day.
     Full allowance from the following year; a start date in a later year gives 0 for this year. */
  function allowanceFor(e, base, year) {
    if (base == null) return null;
    if (!e || !e.startDate) return base;
    var s = parse(e.startDate);
    if (s.getFullYear() < year) return base;
    if (s.getFullYear() > year) return 0;
    var months = 12 - s.getMonth() - (s.getDate() > 15 ? 1 : 0);
    return Math.round(base * months / 12 * 2) / 2;
  }
  function outOn(day) { return state.leaves.filter(function (l) { var e = emp(l.empId); return l.status === 'approved' && l.from <= day && l.to >= day && e && e.status !== 'left' && inScope(e); }); }
  function isAway(id) { return outOn(todayIso()).some(function (l) { return l.empId === id; }); }
  function celebrations(ahead) {
    var today = todayDate(), out = [];
    activeEmps().forEach(function (e) {
      function next(s) { var p = parse(s), d = new Date(today.getFullYear(), p.getMonth(), p.getDate()); if (d < today) d.setFullYear(d.getFullYear() + 1); return d; }
      if (e.birthday) { var b = next('2000-' + e.birthday), dd = Math.round((b - today) / 864e5); if (dd <= ahead) out.push({ e: e, kind: 'bday', date: b, diff: dd }); }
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
    { id: 'reports', icon: 'chart', only: function () { return hasHrTools(); } }, { id: 'settings', icon: 'gear', only: function () { return isAdmin(); } }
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
      (hasHrTools() ? '<a data-go="reports" class="dd-phone">' + icon('chart') + t('nav.reports') + '</a>' : '') + (isAdmin() ? '<a data-go="settings" class="dd-phone">' + icon('gear') + t('nav.settings') + '</a>' : '') +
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
  var TABS = ['dashboard', 'calendar', 'timeoff', 'company', 'profile'];
  function renderTabbar() {
    var bar = $('tabbar');
    if (!bar) { bar = document.createElement('nav'); bar.id = 'tabbar'; bar.className = 'tabbar'; document.body.appendChild(bar); }
    var cnt = pendingForMe().length;
    bar.innerHTML = TABS.map(function (id) {
      var n = NAV.filter(function (x) { return x.id === id; })[0];
      var active = session.view === id && (id !== 'profile' || session.profileId === session.userId);
      return '<a data-go="' + id + '" class="' + (active ? 'active' : '') + '"><span class="tab-ic">' + icon(n.icon) + (id === 'timeoff' && cnt ? '<span class="tab-badge">' + cnt + '</span>' : '') + '</span><span class="tab-l">' + t(id === 'profile' ? 'nav.profileS' : 'nav.' + id) + '</span></a>';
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
    if ((session.view === 'reports' && !hasHrTools()) || (session.view === 'settings' && !isAdmin())) session.view = 'dashboard';
    var fn = { dashboard: vDashboard, calendar: vCalendar, profile: vProfile, company: vCompany, timeoff: vTimeoff, reports: vReports, settings: vSettings }[session.view] || vDashboard;
    var cobar = hasSwitcher() ? '<button type="button" class="m-cobar" data-dd="co">' + icon('building') + '<span>' + esc(curCompany() ? companyName(curCompany()) : allLabel()) + '</span>' + icon('down') + '</button>' : '';
    $('main').innerHTML = '<div class="page">' + cobar + fn() + '</div>';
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
    return activeLT().map(function (tp) {
      var b = balance(empId, tp.id), big = b.allow == null ? b.used : b.left, meta = [];
      if (b.allow != null) meta.push('<b>' + t('bal.available', { n: b.left }) + '</b>' + (b.prorated ? ' <span class="pro">' + t('bal.prorated') + '</span>' : ''));
      if (b.updated) meta.push(t('bal.updated', { date: fmtNum(b.updated) }));
      meta.push(t('bal.used', { n: b.used }));
      if (b.pending) meta.push('<span class="pend">' + t('bal.pending', { n: b.pending }) + '</span>');
      var nb = balance(empId, tp.id, curYear() + 1);
      if (nb.allow != null && (nb.used || nb.pending)) meta.push('<span class="next">' + t('bal.nextYear', { y: nb.year, n: nb.left }) + '</span>');
      return '<div class="bi"><div class="n" style="color:' + tp.c + '">' + big + '</div><div class="nm">' + ltName(tp.id) + '</div><div class="meta">' + meta.join(' · ') + '</div></div>';
    }).join('');
  }
  /* ---- announcements ---- */
  function canPost() { return isAdmin() || (orgCfg.announce && orgCfg.announce.hrPost !== false && hrCompanies().length > 0); }
  function canEditPost(x) { return isAdmin() || (x.companyId && managesCo(x.companyId) && orgCfg.announce.hrPost !== false) || x.author === session.userId; }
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
    var isNew = !x, cos = isAdmin() ? state.companies : state.companies.filter(function (c) { return managesCo(c.id); });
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
  function canTick(k) {
    var e = emp(k.empId); if (!e) return false;
    if (canManage(e) || (isAdmin())) return true;
    return (k.who === 'employee' && k.empId === session.userId) || (k.who === 'manager' && e.managerId === session.userId);
  }
  function myTasks() {
    return state.tasks.filter(function (k) {
      if (k.done) return false; var e = emp(k.empId); if (!e || !inScope(e)) return false;
      return (k.who === 'employee' && k.empId === session.userId) || (k.who === 'manager' && e.managerId === session.userId) || (k.who === 'hr' && e.id !== session.userId && canManage(e));
    }).sort(function (a, b) { return (a.due || '') < (b.due || '') ? -1 : 1; });
  }
  function taskRow(k, showWho) {
    var e = emp(k.empId), late = !k.done && k.due && k.due < todayIso();
    return '<div class="tk' + (k.done ? ' done' : '') + '"><label class="tk-ck"><input type="checkbox" data-task="' + esc(k.id) + '"' + (k.done ? ' checked' : '') + (canTick(k) ? '' : ' disabled') + '></label><div class="grow"><b>' + esc(k.title) + '</b>' +
      '<div class="muted">' + (showWho && e ? esc(e.name) + ' · ' : '') + t('ob.kind.' + k.kind) + (k.cat ? ' · ' + esc(k.cat) : '') + ' · ' + t('ob.who.' + k.who) + (k.due ? ' · <span class="' + (late ? 'late' : '') + '">' + t('ob.due', { date: fmtNum(k.due) }) + '</span>' : '') + '</div></div>' +
      (canManage(e) ? '<button type="button" class="btn sm outline danger icon" title="' + esc(t('b.delete')) + '" data-act="task-del" data-id="' + esc(k.id) + '">' + icon('trash') + '</button>' : '') + '</div>';
  }
  function flowTasks(kind, flowId, e) {
    var cfg = kind === 'on' ? orgCfg.onboard : orgCfg.offboard, f = cfg.flows.filter(function (x) { return x.id === flowId; })[0]; if (!f || !e) return [];
    var base = kind === 'on' ? (e.startDate || todayIso()) : (e.leftDate || todayIso()), now = todayIso();
    return (f.tasks || []).map(function (tid) { return cfg.tasks.filter(function (x) { return x.id === tid; })[0]; }).filter(Boolean).map(function (tk) {
      return { id: newId('tasks'), empId: e.id, companyId: e.companyId, kind: kind, title: tk.title, cat: tk.cat || '', who: tk.who || 'hr', due: addDays(base, +tk.days || 0), done: false, doneBy: null, doneAt: null, created: now };
    });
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
  function vDashboard() {
    var u = me(), today = todayIso();
    var annual = balance(u.id, 'annual'), pendN = pendingForMe().length, outN = outOn(today).length;
    var h = '<div class="dhead"><div><h1 class="welcome">' + t('dash.welcome', { name: esc(u.name.split(' ')[0]) }) + ' <span class="wave">👋</span></h1><div class="dsub">' + fmt(today) + (curCompany() ? ' · ' + esc(companyName(curCompany())) : '') + '</div></div><div class="dstats">' +
      (pendN ? '<a class="dstat warn" data-go="timeoff">' + icon('clock') + t('dash.sPending', { n: pendN }) + '</a>' : '') +
      '<span class="dstat">' + icon('users') + t('dash.sOut', { n: outN }) + '</span>' +
      (annual.left != null ? '<a class="dstat ok" data-go="profile" data-tab="timeoff">' + icon('plane') + t('dash.sLeft', { n: annual.left }) + '</a>' : '') + '</div></div><div class="dgrid"><div class="dcol">';
    var tasks = pendingForMe(), mt = myTasks();
    if (orgCfg.announce && orgCfg.announce.enabled !== false) h += postCard();
    h += card('pin', t('dash.tasks'), (tasks.length || mt.length) ? mt.map(function (k) { return taskRow(k, true); }).join('') + tasks.map(function (l) {
      var e = emp(l.empId);
      return '<div class="task">' + avatar(e, 'sm') + '<div class="grow">' + t('dash.taskApprove', { name: esc(e.name), policy: polText(l.type), dates: numRange(l) }) + '</div><button class="btn sm icon" title="' + t('b.approve') + '" data-act="approve" data-id="' + l.id + '">' + icon('check') + '</button><button class="btn sm outline danger icon" title="' + t('b.reject') + '" data-act="reject" data-id="' + l.id + '">' + icon('x') + '</button></div>';
    }).join('') : '<div class="empty">' + t('dash.caughtUp') + '</div>');
    var up = state.leaves.filter(function (l) { return l.empId === u.id && (l.status === 'pending' || l.status === 'approved') && l.to >= today; }).sort(function (a, b) { return a.from < b.from ? -1 : 1; });
    h += card('calx', t('dash.upcoming'), up.length ? up.map(function (l) {
      return '<div class="urow"><div class="grow"><b>' + numRange(l) + '</b><div class="pmeta">' + partLong(l) + '</div></div>' + pol(l.type) + chip(l.status) + '</div>';
    }).join('') : '<div class="empty">' + t('dash.noUpcoming') + '</div>', '<div class="wcard-act"><button class="btn" data-act="new-leave">' + icon('plus') + t('b.request') + '</button><button class="btn outline" data-go="timeoff">' + icon('calendar') + t('dash.history') + '</button></div>');
    // Another company selected in the top bar: show that company's people. Own company / all companies: my own team.
    var cc = curCompany(), other = cc && cc !== u.companyId;
    var team = other ? activeEmps() : allActive().filter(function (e) { return e.dept === u.dept && e.companyId === u.companyId; });
    var teamLabel = other ? companyName(cc) : label(u.dept);
    h += card('calendar', '<a class="ul" data-go="calendar">' + t('dash.twoWeeks', { team: esc(teamLabel) }) + '</a>', team.length ? calTable({ start: weekStart(new Date()), days: 14 }, team, true) : '<div class="empty">' + t('cal.nobody') + '</div>');
    h += '</div><div class="dcol dright">';
    var cel = celebrations(30).filter(function (c) { return c.kind === 'bday' ? perm('global.annivBdays') !== false : perm('global.annivJobs') !== false; });
    if (perm('global.widgetAnniv') !== false) h += card('cake', t('dash.anniv'), cel.length ? cel.map(function (c) {
      var txt = c.kind === 'bday' ? t('cel.bday', { name: esc(c.e.name), when: whenLabel(c.diff), date: fmtNum(iso(c.date)) }) : t('cel.anniv', { name: esc(c.e.name), org: esc(companyName(c.e.companyId) || CFG.org), n: plural(c.years, 'dur.y', 'dur.ys'), when: whenLabel(c.diff), date: fmtNum(iso(c.date)) });
      return '<div class="arow' + (c.diff === 0 ? ' now' : '') + '" data-act="profile" data-id="' + c.e.id + '">' + avatar(c.e) + '<div>' + txt + '</div></div>';
    }).join('') : '<div class="empty">' + t('dash.noAnniv') + '</div>', '<span class="wcard-gear">' + icon('gear') + '</span>');
    if (perm('global.widgetBalance') !== false) h += card('calendar', '<a class="ul" data-go="profile" data-tab="timeoff">' + t('dash.balance') + '</a>', '<div class="balist">' + balanceList(u.id) + '</div>', '<span class="wcard-gear">' + icon('gear') + '</span>');
    var out = outOn(today);
    h += card('users', t('dash.ooo'), out.length ? out.map(function (l) {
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
    var h = '<div class="sc-top"><button class="btn" data-act="new-leave">' + icon('plus') + t('b.request') + '</button></div>';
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

  /* Sage-style table: per-team header rows, date numbers in every cell, leave days as coloured pills */
  function calTable(rg, people, mini) {
    var today = todayIso(), days = [];
    for (var i = 0; i < rg.days; i++) { var d = new Date(rg.start); d.setDate(d.getDate() + i); var ds = iso(d); days.push({ d: d, s: ds, wk: isWeekend(d.getDay()) && !isWorkday(ds), hol: holidayName(ds), blk: blackoutOn(ds) }); }
    var first = days[0].s, last = days[days.length - 1].s;
    var leaves = state.leaves.filter(function (l) { return (l.status === 'approved' || l.status === 'pending') && l.from <= last && l.to >= first; });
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
          if (orgCfg.cal.bdays !== false && bd === md) { cls += ' bday'; tips.push({ c: '#3DAA5C', t: t('cal.bday'), s: e.name }); }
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
    if (!self && !canManage(e) && !mgr) return employeeCard(e);
    var tabs = [['employee', 'id'], ['personal', 'user'], ['timeoff', 'clock'], ['onboarding', 'check'], ['offboarding', 'left']].filter(function (x) {
      if (x[0] === 'personal') return canManage(e) || (self && perm('global.personalTab') !== false);
      if (x[0] === 'onboarding' || x[0] === 'offboarding') { var kd = x[0] === 'onboarding' ? 'on' : 'off'; return canManage(e) || state.tasks.some(function (k) { return k.empId === e.id && k.kind === kd; }); }
      return true; });
    if (!tabs.some(function (x) { return x[0] === session.profileTab; })) session.profileTab = 'employee';
    var h = '<div class="prof"><aside class="psub"><div class="psub-h">' + avatar(e, 'sm') + '<b>' + esc(e.name) + '</b></div>';
    h += tabs.map(function (x) { return '<a data-ptab="' + x[0] + '" class="' + (session.profileTab === x[0] ? 'active' : '') + '">' + icon(x[1]) + '<span>' + t('prof.' + x[0]) + '</span>' + (session.profileTab === x[0] ? icon('right') : '') + '</a>'; }).join('');
    h += '</aside><section class="pbody">';
    var canPhoto = canManage(e) || (e.id === session.userId && perm('emp.selfPhoto') !== false);
    h += '<div class="phead"><div class="ph-av"><div class="ph-pic">' + avatar(e, 'xl') +
      (canPhoto ? '<label class="ph-cam" title="' + esc(t(e.photo ? 'ph.change' : 'ph.add')) + '">' + icon('camera') + '<span class="sr">' + t(e.photo ? 'ph.change' : 'ph.add') + '</span><input type="file" id="photo-file" data-id="' + esc(e.id) + '" accept="image/*"></label>' : '') + '</div>' +
      (canPhoto && e.photo ? '<button type="button" class="ph-del" data-act="photo-del" data-id="' + esc(e.id) + '">' + t('ph.remove') + '</button>' : '') + '</div><div class="phead-t"><h1>' + esc(e.name) + '</h1><div class="phead-sub">' + esc(e.title || '') + '</div><div class="phead-tags">' +
      (companyName(e.companyId) ? '<span class="tag">' + icon('building') + esc(companyName(e.companyId)) + '</span>' : '') +
      (e.dept ? '<span class="tag">' + icon('users') + esc(label(e.dept)) + '</span>' : '') +
      '<span class="tag">' + icon('user') + roleText(e) + '</span>' + (e.location ? '<span class="tag">' + esc(label(e.location)) + '</span>' : '') +
      (e.teamLead ? '<span class="tag">' + icon('users') + t('f.teamLead') + '</span>' : '') + (isAway(e.id) ? '<span class="tag away-tag">' + t('co.away') + '</span>' : '') + '</div></div></div>';
    h += session.profileTab === 'personal' ? profPersonal(e) : session.profileTab === 'timeoff' ? profTimeoff(e) : session.profileTab === 'onboarding' ? profTasks(e, 'on') : session.profileTab === 'offboarding' ? profTasks(e, 'off') : profEmployee(e);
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
    h += fld(t('f.empStatus'), '<select name="empType"' + dis + '>' + statusList().map(function (x) { return opt(x.id, statusName(x.id), e.empType); }).join('') + '</select>');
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
      h += fld(t('f.approver'), '<select name="approver">' + opt('', t('f.none'), (e.approvers || [])[0] || '') + cand.map(function (x) { return opt(x.id, x.name, (e.approvers || [])[0] || ''); }).join('') + '</select>', t('f.approverHint'));
      var lim = activeLT().filter(function (p) { return p.allow != null; });
      h += '<details class="ind-allow"' + (e.allow && Object.keys(e.allow).length ? ' open' : '') + '><summary>' + t('f.allowances') + '</summary><div class="fld-sub">' + t('f.allowancesHint') + '</div><div class="ind-grid">' + lim.map(function (p) {
        var v = e.allow && e.allow[p.id] != null ? e.allow[p.id] : '';
        return '<label class="ind-row"><span class="pol"><i style="background:' + p.c + '"></i>' + esc(ltName(p.id)) + '</span><input type="number" name="allow_' + esc(p.id) + '" min="0" max="366" step="0.5" value="' + esc(v) + '" placeholder="' + p.allow + '"></label>';
      }).join('') + '</div></details>';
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
    var h = '<form class="pform" id="f-personal" data-id="' + e.id + '">';
    h += fld(t('f.dob'), '<div class="inline"><input type="date" name="birthDate" class="w-date" value="' + esc(pe.birthDate) + '"' + (canManage(e) || (e.id === session.userId && perm('emp.selfDob')) ? '' : ' disabled') + '>' + (canManage(e) || (e.id === session.userId && perm('emp.selfDob')) ? '' : '<span class="lock">' + icon('lock') + '</span>') + '</div>', pe.birthDate ? t('f.age', { n: age(pe.birthDate) }) : '');
    h += inp('street', 'f.street') + inp('city', 'f.city') + inp('postcode', 'f.postcode');
    h += fld(t('f.country'), '<select name="country"' + dis + '>' + opt('', t('f.select'), pe.country) + COUNTRIES.map(function (c) { return opt(c, t('c.' + c), pe.country); }).join('') + '</select>');
    h += inp('homePhone', 'f.homePhone', 'tel') + inp('mobile', 'f.mobile', 'tel') + inp('personalEmail', 'f.personalEmail', 'email') + inp('pid', 'f.pid') + inp('tax', 'f.tax') + inp('children', 'f.children', 'number');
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
      return '<div class="bc"><div class="bc-h"><i style="background:' + tp.c + '"></i><b>' + ltName(tp.id) + '</b></div><div class="bc-p">01/01/' + y + ' - 31/12/' + y + '</div><div class="bc-b">' + body + '</div><a class="bc-d" data-act="pol-details" data-id="' + tp.id + '">' + icon('eye') + t('to.viewDetails') + '</a></div>';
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

  /* ================= reports (admins and HR; scoped by the company picker) ================= */
  var REPORTS = ['overview', 'balances', 'pending', 'ledger', 'dates', 'leavers'];
  function scopedAll() { return state.employees.filter(inScope); }
  function daysAgo(n) { var d = todayDate(); d.setDate(d.getDate() - n); return iso(d); }
  function reportData(kind) {
    var today = todayIso(), y = curYear(), emps = activeEmps().slice().sort(function (a, b) { return a.name.localeCompare(b.name); });
    var cols = [], rows = [], lim = activeLT();
    if (kind === 'balances') {
      var yr = session.repYear || y;
      cols = [t('f.name'), t('cos.company'), t('f.team')].concat(lim.map(function (p) { return ltName(p.id) + (p.allow != null ? ' (' + t('rep.left') + ')' : ' (' + t('rep.used') + ')'); }));
      rows = emps.map(function (e) { return [e.name, companyName(e.companyId), label(e.dept)].concat(lim.map(function (p) { var b = balance(e.id, p.id, yr); return b.allow != null ? b.left + ' / ' + b.allow : b.used; })); });
    } else if (kind === 'pending') {
      cols = [t('f.name'), t('cos.company'), t('to.policy'), t('to.dates'), t('rep.days'), t('rep.requested')];
      rows = state.leaves.filter(function (l) { return l.status === 'pending' && inScope(emp(l.empId)); }).sort(function (a, b) { return a.from < b.from ? -1 : 1; })
        .map(function (l) { var e = emp(l.empId) || {}; return [e.name || l.empId, companyName(l.companyId), ltName(l.type), numRange(l), l.days, fmtNum(l.created)]; });
    } else if (kind === 'ledger') {
      var f = session.led || {}, from = f.from || (y + '-01-01'), to = f.to || (y + '-12-31');
      cols = [t('f.name'), t('cos.company'), t('to.policy'), t('set.from'), t('set.to'), t('rep.days'), t('to.status'), t('rep.decidedBy'), t('rep.requested')];
      rows = state.leaves.filter(function (l) { return inScope(emp(l.empId)) && l.to >= from && l.from <= to && (!f.type || l.type === f.type) && (!f.status || l.status === f.status); })
        .sort(function (a, b) { return a.from < b.from ? -1 : 1; })
        .map(function (l) { var e = emp(l.empId) || {}, dby = l.decidedBy ? emp(l.decidedBy) : null; return [e.name || l.empId, companyName(l.companyId), ltName(l.type), fmtNum(l.from), fmtNum(l.to), l.days, t('ls.' + l.status), dby ? dby.name : (l.decidedBy || ''), fmtNum(l.created)]; });
    } else if (kind === 'dates') {
      cols = [t('f.name'), t('cos.company'), t('rep.event'), t('set.date'), t('rep.when')];
      rows = celebrations(90).map(function (c) { return [c.e.name, companyName(c.e.companyId), c.kind === 'bday' ? t('cal.bday') : t('cal.anniv') + ' · ' + plural(c.years, 'dur.y', 'dur.ys'), fmtNum(iso(c.date)), whenLabel(c.diff)]; });
    } else if (kind === 'leavers') {
      cols = [t('f.name'), t('cos.company'), t('f.team'), t('f.title'), t('f.start'), t('f.leftDate'), t('f.leftReason'), t('rep.type')];
      rows = scopedAll().filter(function (e) { return e.status === 'left'; }).sort(function (a, b) { return (b.leftDate || '') < (a.leftDate || '') ? -1 : 1; })
        .map(function (e) { return [e.name, companyName(e.companyId), label(e.dept), e.title || '', fmtNum(e.startDate), fmtNum(e.leftDate), e.leftReason ? reasonName(e.leftReason) : '', e.leftReason ? t('lr.' + reasonGroup(e.leftReason)) : '']; });
    }
    return { cols: cols, rows: rows };
  }
  function overviewStats() {
    var y = curYear(), jan1 = y + '-01-01', today = todayIso(), act = activeEmps(), all = scopedAll();
    var left = all.filter(function (e) { return e.status === 'left' && e.leftDate; });
    var atJan1 = all.filter(function (e) { return (e.startDate || '') < jan1 && (e.status !== 'left' || (e.leftDate || '9999') >= jan1); }).length;
    var leftYear = left.filter(function (e) { return e.leftDate >= jan1 && e.leftDate <= today; }).length, avgHead = (atJan1 + act.length) / 2;
    var ages = act.map(function (e) { var pd = state.personal[e.id]; return pd && pd.birthDate ? age(pd.birthDate) : null; }).filter(function (x) { return x != null; });
    var svc = act.filter(function (e) { return e.startDate; }).map(function (e) { return (todayDate() - parse(e.startDate)) / (365.25 * 864e5); });
    var avg = function (a) { return a.length ? a.reduce(function (s, x) { return s + x; }, 0) / a.length : null; };
    return {
      head: act.length, hired30: act.filter(function (e) { return (e.startDate || '') > daysAgo(30) && e.startDate <= today; }).length,
      left30: left.filter(function (e) { return e.leftDate > daysAgo(30) && e.leftDate <= today; }).length, leftYear: leftYear,
      turnover: avgHead ? Math.round(leftYear / avgHead * 1000) / 10 : 0, age: avg(ages), service: avg(svc), out: outOn(today).length,
      pending: state.leaves.filter(function (l) { return l.status === 'pending' && inScope(emp(l.empId)); }).length
    };
  }
  function vReports() {
    var kind = REPORTS.indexOf(session.rep) >= 0 ? session.rep : 'overview';
    var h = '<div class="co-head"><h1>' + t('nav.reports') + '</h1>' + (kind !== 'overview' ? '<button class="btn outline" data-act="rep-export">' + icon('download') + t('rep.export') + '</button>' : '') + '</div>';
    h += '<div class="tabs pill-tabs">' + REPORTS.map(function (k) { return '<a data-rep="' + k + '" class="' + (k === kind ? 'on' : '') + '">' + t('rep.' + k) + '</a>'; }).join('') + '</div>';
    if (kind === 'overview') {
      var st = overviewStats(), num = function (v, unit) { return v == null ? '—' : (Math.round(v * 10) / 10) + (unit || ''); };
      var cards = [['rep.headcount', st.head], ['rep.hired30', st.hired30], ['rep.left30', st.left30], ['rep.turnover', st.turnover + '%', t('rep.turnoverSub', { n: st.leftYear })],
        ['rep.avgAge', num(st.age)], ['rep.avgService', num(st.service, ' ' + t('rep.yrs'))], ['rep.outToday', st.out], ['rep.awaiting', st.pending]];
      h += '<div class="kpis">' + cards.map(function (c) { return '<div class="kpi"><div class="kpi-v">' + c[1] + '</div><div class="kpi-l">' + t(c[0]) + '</div>' + (c[2] ? '<div class="kpi-s">' + c[2] + '</div>' : '') + '</div>'; }).join('') + '</div>';
      var by = {}, act = activeEmps();
      act.forEach(function (e) { var k = (curCompany() ? '' : companyName(e.companyId) + ' · ') + label(e.dept || '—'); by[k] = (by[k] || 0) + 1; });
      var keys = Object.keys(by).sort(), max = Math.max.apply(null, keys.map(function (k) { return by[k]; }).concat([1]));
      h += '<div class="wcard"><div class="wcard-h"><h3>' + t('rep.byTeam') + '</h3></div><div class="wcard-b bars">' + (keys.length ? keys.map(function (k) {
        return '<div class="bar-row"><span class="bar-l">' + esc(k) + '</span><span class="bar"><i style="width:' + Math.round(by[k] / max * 100) + '%"></i></span><b>' + by[k] + '</b></div>'; }).join('') : '<div class="empty">' + t('cal.nobody') + '</div>') + '</div></div>';
      return h;
    }
    if (kind === 'balances') h += '<div class="rep-filters"><select id="rep-year" class="sel">' + [curYear() - 1, curYear(), curYear() + 1].map(function (x) { return opt(x, x, session.repYear || curYear()); }).join('') + '</select></div>';
    if (kind === 'ledger') {
      var f = session.led || {}, y = curYear();
      h += '<div class="rep-filters">' + fld(t('set.from'), '<input type="date" id="led-from" class="w-date" value="' + esc(f.from || y + '-01-01') + '">') + fld(t('set.to'), '<input type="date" id="led-to" class="w-date" value="' + esc(f.to || y + '-12-31') + '">') +
        fld(t('to.policy'), '<select id="led-type">' + opt('', t('to.allPolicies'), f.type || '') + LT.map(function (x) { return opt(x.id, ltName(x.id), f.type || ''); }).join('') + '</select>') +
        fld(t('to.status'), '<select id="led-status">' + opt('', t('to.allStatuses'), f.status || '') + ['pending', 'approved', 'rejected', 'cancelled'].map(function (x) { return opt(x, t('ls.' + x), f.status || ''); }).join('') + '</select>') + '</div>';
    }
    var r = reportData(kind);
    h += '<div class="muted rep-count">' + t('rep.rows', { n: r.rows.length }) + '</div>';
    if (!r.rows.length) return h + '<div class="wcard"><div class="empty">' + t('rep.empty') + '</div></div>';
    return h + '<div class="wcard flush rep-wrap"><table class="list rep-table"><thead><tr>' + r.cols.map(function (c) { return '<th>' + esc(c) + '</th>'; }).join('') + '</tr></thead><tbody>' +
      r.rows.map(function (row) { return '<tr>' + row.map(function (c) { return '<td>' + esc(c) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div>';
  }
  // Excel-friendly export: UTF-16 text with tabs opens in Excel with columns and Georgian letters intact, whatever the regional settings
  function exportReport() {
    var kind = REPORTS.indexOf(session.rep) >= 0 ? session.rep : 'overview'; if (kind === 'overview') return;
    var r = reportData(kind), cell = function (v) { return String(v == null ? '' : v).replace(/[\t\r\n]+/g, ' '); };
    var txt = [r.cols].concat(r.rows).map(function (row) { return row.map(cell).join('\t'); }).join('\r\n');
    var buf = new Uint8Array(2 + txt.length * 2); buf[0] = 0xFF; buf[1] = 0xFE;
    for (var i = 0; i < txt.length; i++) { var c = txt.charCodeAt(i); buf[2 + i * 2] = c & 255; buf[3 + i * 2] = c >> 8; }
    var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([buf], { type: 'text/csv;charset=utf-16le' }));
    a.download = t('rep.' + kind).replace(/[\\/:*?"<>|]+/g, '') + ' ' + todayIso() + '.csv'; document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  /* ================= settings (admins) ================= */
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
    { g: 'security', pages: ['security'] }
  ];
  var SET_PAGES = { general: setGeneral, policies: setPolicies, allowances: setAllowances, approvers: setApprovers, calgen: setCalGeneral, holgroups: setHolGroups,
    holidays: setHolidays, workdays: setWorkdays, blackout: setBlackout, security: setSecurity,
    teams: setTeams, orgchart: setOrgChart, positions: function () { return nameListPage('positions', 'title', 'sx.posSub'); }, jobcats: function () { return nameListPage('jobCats', 'jobCat', 'sx.jobSub'); },
    locations: function () { return nameListPage('locations', 'location', 'sx.locSub'); }, customfields: setCustomFields, diversity: function () { return nameListPage('diversity', null, 'sx.divSub'); },
    reasons: setReasons, statuses: setStatuses, languages: setLanguages, massedit: setMassEdit,
    pglobal: setPermGlobal, proles: setPermRoles, pmatrix: setPermMatrix, padmins: setPermAdmins, pemployees: setPermEmployees,
    angeneral: setAnGeneral, antopics: setAnTopics,
    ontasks: function () { return flowTasksPage('onboard'); }, oncats: function () { return flowCatsPage('onboard'); }, onflows: function () { return flowsPage('onboard'); }, onautos: setOnAutos,
    offtasks: function () { return flowTasksPage('offboard'); }, offcats: function () { return flowCatsPage('offboard'); }, offflows: function () { return flowsPage('offboard'); } };
  function vSettings() {
    var cur = SET_PAGES[session.setPage] ? session.setPage : 'general';
    var nav = SET_TREE.map(function (grp) {
      return '<div class="sn-g"><div class="sn-gt">' + t('sg.' + grp.g) + '</div>' + grp.pages.map(function (pg) {
        return '<a data-setpage="' + pg + '" class="' + (pg === cur ? 'on' : '') + '">' + t('sp.' + pg) + '</a>'; }).join('') + '</div>';
    }).join('');
    var pick = '<select id="set-page" class="set-pick">' + SET_TREE.map(function (grp) {
      return '<optgroup label="' + esc(t('sg.' + grp.g)) + '">' + grp.pages.map(function (pg) { return opt(pg, t('sp.' + pg), cur); }).join('') + '</optgroup>'; }).join('') + '</select>';
    return '<div class="co-head"><h1>' + t('nav.settings') + '</h1></div><div class="set-layout"><nav class="set-nav">' + nav + '</nav><section class="set-body">' + pick +
      '<h2 class="set-title">' + t('sp.' + cur) + '</h2>' + SET_PAGES[cur]() + '</section></div>';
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
        return '<tr><td><b>' + esc(e.name) + '</b><div class="muted">' + esc(e.title || '') + '</div></td><td>' + t('sx.yes') + '</td><td>' + (m ? esc(m.name) : '—') + '</td><td>' + (tl.length ? tl.map(function (x) { return esc(x.name); }).join(', ') : '—') + '</td>' +
          '<td><select name="ap|' + esc(e.id) + '">' + opt('', t('f.none'), (e.approvers || [])[0] || '') + cand.map(function (x) { return opt(x.id, x.name, (e.approvers || [])[0] || ''); }).join('') + '</select></td></tr>';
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
      '<label class="cb"><input type="checkbox" name="anniv"' + (c.anniv !== false ? ' checked' : '') + '> ' + t('sx.showAnniv') + '</label></section>' +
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
    var h = '<div class="muted sub">' + t(sub) + '</div>';
    h += items.length ? '<div class="set-list">' + items.map(function (nm, i) {
      var n = field ? allActive().filter(function (e) { return e[field] === nm; }).length : null;
      return '<div class="set-row"><div class="grow"><b>' + esc(key === 'locations' ? label(nm) : nm) + '</b>' + (n != null ? '<div class="muted">' + t('cos.people', { n: n }) + '</div>' : '') + '</div>' + rowBtns('name-edit', key, i) + '</div>';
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
    h += cf.length ? '<div class="set-list">' + cf.map(function (c, i) { return '<div class="set-row"><div class="grow"><b>' + esc(c.name) + '</b><div class="muted">' + t('sx.cf.' + c.type) + ' · ' + t(c.section === 'personal' ? 'prof.personal' : 'prof.employee') + (c.type === 'select' ? ' · ' + (c.options || []).map(esc).join(', ') : '') + '</div></div>' +
      '<button type="button" class="btn sm outline danger icon" title="' + esc(t('b.delete')) + '" data-act="org-del" data-kind="customFields" data-i="' + i + '">' + icon('trash') + '</button></div>'; }).join('') + '</div>' : '<div class="muted set-empty">' + t('set.none') + '</div>';
    return h + '<form id="f-cf" class="set-form"><div class="set-inline">' + fld(t('set.name'), '<input name="name" maxlength="60" required>') +
      fld(t('sx.cfType'), '<select name="type">' + ['text', 'number', 'date', 'select'].map(function (x) { return opt(x, t('sx.cf.' + x), 'text'); }).join('') + '</select>') +
      fld(t('sx.cfSection'), '<select name="section">' + opt('employment', t('prof.employee'), 'employment') + opt('personal', t('prof.personal'), 'employment') + '</select>') + '</div>' +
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
    return h + '<form id="f-pattern" class="set-form">' + fld(t('set.name'), '<input name="name" maxlength="60" required>') + '<div class="pat-grid">' + wd.map(function (g) {
      return '<label><span>' + t('wd.' + g) + '</span><input type="number" name="h' + g + '" class="num-in" min="0" max="24" step="0.5" value="' + (isWeekend(g) ? 0 : 8) + '"></label>'; }).join('') + '</div><button class="btn outline" type="submit">' + icon('plus') + t('set.add') + '</button></form></section>';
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
  function setMassEdit() {
    var team = session.setTeam || '', list = activeEmps().filter(function (e) { return !team || e.dept === team; }).sort(function (a, b) { return a.name.localeCompare(b.name); });
    return '<div class="muted sub">' + t('sx.massSub') + '</div><div class="rep-filters"><select id="set-team" class="sel">' + teamOptions(team) + '</select></div>' + posDatalist() + teamDatalist() +
      '<form id="f-mass"><div class="wcard flush rep-wrap"><table class="list rep-table set-table mass"><thead><tr><th>' + t('f.name') + '</th><th>' + t('f.title') + '</th><th>' + t('f.team') + '</th><th>' + t('f.location') + '</th><th>' + t('f.empStatus') + '</th></tr></thead><tbody>' +
      list.map(function (e) { return '<tr><td><b>' + esc(e.name) + '</b></td><td><input name="ti|' + esc(e.id) + '" list="dl-pos" value="' + esc(e.title || '') + '"></td><td><input name="de|' + esc(e.id) + '" list="dl-teams" value="' + esc(e.dept || '') + '"></td>' +
        '<td><select name="lo|' + esc(e.id) + '">' + withCur(locList(), e.location).map(function (x) { return opt(x, label(x), e.location); }).join('') + '</select></td>' +
        '<td><select name="et|' + esc(e.id) + '">' + statusList().map(function (x) { return opt(x.id, statusName(x.id), e.empType || 'full'); }).join('') + '</select></td></tr>'; }).join('') +
      '</tbody></table></div><div class="set-save"><button class="btn" type="submit">' + t('f.save') + '</button></div></form>';
  }
  /* ---- Settings > Permissions ---- */
  function permCheck(name, on, label) { return '<label class="cb"><input type="checkbox" name="' + name + '"' + (on !== false ? ' checked' : '') + '> ' + label + '</label>'; }
  function setPermGlobal() {
    var g = (orgCfg.perms || permsFrom(null)).global;
    return '<div class="muted sub">' + t('px.globalSub') + '</div><form id="f-pglobal">' +
      '<section class="set-sec"><h3>' + t('px.tabs') + '</h3>' + permCheck('personalTab', g.personalTab, t('prof.personal')) + '</section>' +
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
    }).join('') + '</div>';
  }
  function setPermMatrix() {
    var caps = [['m.request', 1, 1, 1, 1], ['m.calendar', 1, 1, 1, 1], ['m.approveTeam', 0, 1, 1, 1], ['m.seeTeamReq', 0, 1, 1, 1], ['m.personalOthers', 0, 0, 1, 1], ['m.editPeople', 0, 0, 1, 1],
      ['m.addPeople', 0, 0, 1, 1], ['m.branding', 0, 0, 1, 1], ['m.reports', 0, 0, 1, 1], ['m.allCompanies', 0, 0, 0, 1], ['m.roles', 0, 0, 0, 1], ['m.settings', 0, 0, 0, 1]];
    return '<div class="muted sub">' + t('px.matrixSub') + '</div><div class="wcard flush rep-wrap"><table class="list rep-table perm-table"><thead><tr><th></th>' + ROLE_DESC.map(function (r) { return '<th>' + t('role.' + r) + '</th>'; }).join('') + '</tr></thead><tbody>' +
      caps.map(function (c) { return '<tr><td>' + t('px.' + c[0]) + '</td>' + c.slice(1).map(function (v) { return '<td class="pm-' + (v ? 'y' : 'n') + '">' + (v ? '✓' : '–') + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div>';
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
      '<section class="set-sec"><h3>' + t('px.edit') + '</h3>' + permCheck('selfPhoto', e.selfPhoto, t('px.selfPhoto')) + permCheck('selfDob', e.selfDob, t('px.selfDob')) + '</section>' +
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
    h += orgList(orgCfg.extraHol, 'extraHol', function (x) { return '<div class="grow"><b>' + (x.yearly ? fmtDM(x.date) + ' · ' + t('set.yearly') : fmtNum(x.date)) + '</b> · ' + esc(x.name) +
      (Array.isArray(x.groups) && x.groups.length ? '<div class="muted">' + x.groups.map(groupName).filter(Boolean).map(esc).join(', ') + '</div>' : (gs.length ? '<div class="muted">' + t('sx.allGroups') + '</div>' : '')) + '</div>'; });
    return h + '<form id="f-xhol" class="set-form"><div class="set-inline">' + fld(t('set.date'), '<input type="date" name="date" class="w-date">') + fld(t('set.name'), '<input name="name" maxlength="60" required>') + '</div>' +
      '<label class="cb"><input type="checkbox" name="yearly"> ' + t('set.yearly') + '</label>' +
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
        '<button type="button" class="btn sm outline" data-act="pol-edit" data-id="' + esc(p.id) + '">' + icon('edit') + '<span>' + t('set.edit') + '</span></button></div>';
    }).join('') + '</div>';
    return h + '<button type="button" class="btn outline set-add" data-act="pol-new">' + icon('plus') + t('set.addPolicy') + '</button>';
  }
  function policyForm(id) {
    var p = id ? ltOf(id) : { id: '', c: '#3B82F6', allow: null, name: '', half: true, mask: false, active: true, custom: true }, isNew = !id;
    var std = !p.custom ? t('lt.' + p.id) : '';
    var h = '<div class="m-head"><h2>' + t(isNew ? 'set.newPolicy' : 'set.editPolicy') + '</h2><button class="m-x" data-act="close">' + icon('x') + '</button></div><form id="f-pol" class="mform" data-id="' + esc(p.id) + '">';
    h += '<div class="two">' + fld(t('set.name') + (p.custom ? ' *' : ''), '<input name="name" maxlength="60" value="' + esc(p.name) + '"' + (std ? ' placeholder="' + esc(std) + '"' : ' required') + '>', std ? t('set.nameHint', { name: esc(std) }) : '') +
      fld(t('set.color'), '<input type="color" name="c" value="' + esc(p.c) + '" class="w-color">') + '</div>';
    h += fld(t('set.allowance'), '<input type="number" name="allow" min="0" max="366" step="0.5" value="' + (p.allow == null ? '' : p.allow) + '" placeholder="∞">', t('set.allowHint'));
    h += '<label class="cb"><input type="checkbox" name="half"' + (p.half !== false ? ' checked' : '') + '> ' + t('set.allowHalf') + '</label>';
    h += '<label class="cb"><input type="checkbox" name="mask"' + (p.mask ? ' checked' : '') + '> ' + t('set.mask') + '</label><div class="fld-sub cb-sub">' + t('set.maskHint') + '</div>';
    h += '<label class="cb"><input type="checkbox" name="active"' + (p.active !== false ? ' checked' : '') + '> ' + t('set.activeL') + '</label>';
    var del = !isNew && p.custom ? '<button type="button" class="btn link danger" data-act="pol-del" data-id="' + esc(p.id) + '">' + icon('trash') + t('set.delPolicy') + '</button>' : '';
    return h + '<div class="m-foot">' + del + '<span class="grow"></span><button type="button" class="btn link" data-act="close">' + t('req.cancel') + '</button><button class="btn" type="submit">' + t('f.save') + '</button></div></form>';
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
  function newReq() { var d = todayIso(); session.req = { type: '', mode: 'single', date: d, start: d, end: d, part: false, half: 'first', note: '' }; }
  /* the requested dates split by calendar year: [{ y, days }] */
  function reqYears(r) {
    var from = r.mode === 'single' ? r.date : r.start, to = r.mode === 'single' ? r.date : r.end;
    if (!from || !to || to < from) return [{ y: curYear(), days: 0 }];
    if (r.mode === 'single') return [{ y: +from.slice(0, 4), days: r.part ? 0.5 : 1 }];
    var out = [];
    for (var y = +from.slice(0, 4); y <= +to.slice(0, 4); y++) out.push({ y: y, days: yearPart({ empId: session.userId, from: from, to: to, days: workdays(from, to, me()) }, y) });
    return out;
  }
  function availText(type, ys) {
    return ys.map(function (p) {
      var b = balance(session.userId, type, p.y);
      return b.allow == null ? '' : p.y === curYear() && ys.length === 1 ? t('req.daysAvail', { n: b.left }) : t('req.daysAvailY', { y: p.y, n: b.left });
    }).filter(Boolean).join(' · ');
  }
  function reqForm() {
    var r = session.req, b = r.type ? availText(r.type, reqYears(r)) : '';
    var h = '<div class="m-head"><h2>' + t('req.title') + '</h2><button class="m-x" data-act="close">' + icon('x') + '</button></div><form id="f-req" class="mform">';
    h += '<div class="req-note"><span class="star">*</span> ' + t('req.required') + '</div>';
    h += fld(t('req.policy') + ' <span class="star">*</span>', '<select name="type" id="req-type">' + opt('', t('req.selectPolicy'), r.type) + activeLT().map(function (x) { return opt(x.id, ltName(x.id), r.type); }).join('') + '</select>', b);
    h += '<div class="m-sep"></div><div class="segbig"><button type="button" data-mode="single" class="' + (r.mode === 'single' ? 'on' : '') + '">' + t('req.single') + '</button><button type="button" data-mode="multi" class="' + (r.mode === 'multi' ? 'on' : '') + '">' + t('req.multi') + '</button></div>';
    if (r.mode === 'single') {
      h += fld(t('req.date') + ' <span class="star">*</span>', '<input type="date" name="date" class="w-date" value="' + esc(r.date) + '">');
      if (r.type && ltOf(r.type).half === false) r.part = false;
      else h += '<label class="cb"><input type="checkbox" name="part"' + (r.part ? ' checked' : '') + '> ' + t('req.partDay') + '</label>';
      if (r.part) h += '<div class="part"><div class="part-l">' + t('req.partOf') + '</div>' + ['first', 'second'].map(function (x) { return '<label class="rb"><input type="radio" name="half" value="' + x + '"' + (r.half === x ? ' checked' : '') + '><span><b>' + t('req.' + x) + '</b><small>' + t('req.hours') + '</small></span></label>'; }).join('') + '</div>';
    } else {
      h += '<div class="two narrow">' + fld(t('req.start') + ' <span class="star">*</span>', '<input type="date" name="start" class="w-date" value="' + esc(r.start) + '">') + fld(t('req.end') + ' <span class="star">*</span>', '<input type="date" name="end" class="w-date" value="' + esc(r.end) + '">') + '</div>';
      if (r.start && r.end && r.end >= r.start) {
        var ys = reqYears(r);
        h += '<div class="fld-sub">' + t('req.uses', { n: workdays(r.start, r.end, me()) }) + (ys.length > 1 ? ' ' + t('req.split', { parts: ys.map(function (p) { return p.y + ': ' + p.days; }).join(', ') }) : '') + '</div>';
      }
    }
    h += fld(t('req.details'), '<textarea name="note" rows="2">' + esc(r.note) + '</textarea>');
    return h + '<div class="m-sep"></div><div class="m-foot"><button type="button" class="btn link" data-act="close">' + t('req.cancel') + '</button><button class="btn" type="submit">' + t('req.submit') + '</button></div></form>';
  }
  function readReq() {
    var f = $('f-req'); if (!f) return;
    var r = session.req;
    r.type = f.type.value; r.note = f.note.value;
    if (r.mode === 'single') { r.date = f.date.value; r.part = !!(f.part && f.part.checked); var hf = f.querySelector('input[name=half]:checked'); if (hf) r.half = hf.value; }
    else { r.start = f.start.value; r.end = f.end.value; }
  }
  function submitReq() {
    readReq();
    var r = session.req, from, to, part = null, days;
    if (!r.type) { alert(t('m.policyReq')); return; }
    if (r.mode === 'single') {
      if (!r.date) { alert(t('m.dateReq')); return; }
      from = to = r.date;
      if (!isWorkday(r.date, me())) { alert(t('m.noWorkdays')); return; }
      if (r.part) { part = r.half; days = 0.5; } else days = 1;
    } else {
      if (!r.start || !r.end) { alert(t('m.dateReq')); return; }
      if (r.end < r.start) { alert(t('m.endBeforeStart')); return; }
      from = r.start; to = r.end; days = workdays(from, to, me());
      if (!days) { alert(t('m.noWorkdays')); return; }
    }
    var blk = blackoutHit(from, to, r.type);
    if (blk) { alert(t('m.blackout', { dates: fmtNum(blk.from) + (blk.to !== blk.from ? ' – ' + fmtNum(blk.to) : ''), note: blk.note ? ' (' + blk.note + ')' : '' })); return; }
    var over = reqYears(r).filter(function (p) { var b = balance(session.userId, r.type, p.y); return b.left != null && p.days > b.left; })[0];
    if (over) { var ob = balance(session.userId, r.type, over.y); if (!confirm(over.y === curYear() ? t('m.exceeds', { left: ob.left }) : t('m.exceedsY', { y: over.y, left: ob.left }))) return; }
    var now = todayIso();
    state.leaves.push({ id: newLeaveId(), empId: session.userId, companyId: me().companyId, type: r.type, from: from, to: to, part: part, days: days, note: r.note, status: 'pending', created: now, updated: now });
    save(); closeModal(); render(); toast(t('t.requested'));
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
    if (ddBtn) { var k = ddBtn.getAttribute('data-dd'); session.dd = session.dd === k ? null : k; renderTopbar(); return; }
    if (session.dd && !el.closest('.dd-menu')) { session.dd = null; renderTopbar(); }
    if (!el.closest('.sb-search')) { var sr = $('sb-results'); if (sr) sr.classList.remove('show'); }
    var x;
    if ((x = el.closest('[data-lang]'))) { lang = x.getAttribute('data-lang'); try { localStorage.setItem(LANG_KEY, lang); } catch (e) { /* ignore */ } if (started) render(); else drawAuth(); return; }
    if ((x = el.closest('[data-co]'))) { setCompany(x.getAttribute('data-co')); session.dd = null; render(); return; }
    if ((x = el.closest('[data-go]'))) { go(x.getAttribute('data-go'), x.getAttribute('data-tab') ? { tab: x.getAttribute('data-tab') } : null); return; }
    if ((x = el.closest('[data-ptab]'))) { session.profileTab = x.getAttribute('data-ptab'); render(); return; }
    if ((x = el.closest('[data-rep]'))) { session.rep = x.getAttribute('data-rep'); render(); return; }
    if ((x = el.closest('[data-setpage]'))) { session.setPage = x.getAttribute('data-setpage'); render(); window.scrollTo(0, 0); return; }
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
      case 'approve': if (l && canApprove(l)) { setStatus(l, 'approved'); save(); render(); toast(t('t.approved')); } break;
      case 'reject': if (l && canApprove(l)) { setStatus(l, 'rejected'); save(); render(); toast(t('t.rejected')); } break;
      case 'cancel': if (l && l.empId === session.userId) { setStatus(l, 'cancelled'); save(); render(); toast(t('t.withdrawn')); } break;
      case 'prev': shiftCal(-1); render(); break;
      case 'next': shiftCal(1); render(); break;
      case 'today': session.calStart = session.calPeriod === 'month' ? monthStart(new Date()) : weekStart(new Date()); render(); break;
      case 'toggle-side': session.side = !session.side; try { localStorage.setItem(SIDE_KEY, session.side ? '1' : '0'); } catch (e) { /* ignore */ } renderSide(); break;
      case 'expand-search': session.side = false; try { localStorage.setItem(SIDE_KEY, '0'); } catch (e) { /* ignore */ } renderSide(); var s = $('emp-search'); if (s) s.focus(); break;
      case 'toggle-filters': session.filtersOpen = !session.filtersOpen; render(); break;
      case 'photo-del': { var pe = emp(id); if (pe && (pe.id === session.userId || canManage(pe)) && confirm(t('ph.removeQ'))) { pe.photo = null; save(); render(); toast(t('ph.gone')); } break; }
      case 'pol-edit': if (isAdmin()) openModal(policyForm(id)); break;
      case 'pol-new': if (isAdmin()) openModal(policyForm(null)); break;
      case 'pol-del': {
        var pd = ltOf(id); if (!isAdmin() || !pd.custom) break;
        var nUse = state.leaves.filter(function (z) { return z.type === id; }).length;
        if (nUse) { alert(t('set.inUse', { n: nUse })); break; }
        if (!confirm(t('set.delPolicyQ', { name: ltName(id) }))) break;
        LT = LT.filter(function (z) { return z.id !== id; }); closeModal(); saveOrg(); render(); break;
      }
      case 'hg-members': if (isAdmin()) openModal(hgMembersForm(id)); break;
      case 'post-new': if (canPost()) openModal(postForm(null)); break;
      case 'post-view': { var pv = state.posts.filter(function (z) { return z.id === id; })[0]; if (pv) openModal(postView(pv)); break; }
      case 'post-edit': { var pe2 = state.posts.filter(function (z) { return z.id === id; })[0]; if (pe2 && canEditPost(pe2)) openModal(postForm(pe2)); break; }
      case 'post-del': { var pd2 = state.posts.filter(function (z) { return z.id === id; })[0]; if (pd2 && canEditPost(pd2) && confirm(t('an.delQ'))) { state.posts = state.posts.filter(function (z) { return z.id !== id; }); closeModal(); save(); render(); } break; }
      case 'task-del': { var td = state.tasks.filter(function (z) { return z.id === id; })[0]; if (td && canManage(emp(td.empId)) && confirm(t('ob.delQ'))) { state.tasks = state.tasks.filter(function (z) { return z.id !== id; }); save(); render(); } break; }
      case 'topic-edit': { var ti = +x.getAttribute('data-i'), tt = topicList()[ti]; if (isAdmin() && tt) openModal(renameForm('topics', ti, topicName(tt.id))); break; }
      case 'flow-del': {
        var fk = x.getAttribute('data-key'), fw = x.getAttribute('data-what'), fi = +x.getAttribute('data-i'); if (!isAdmin()) break;
        var gone2 = orgCfg[fk][fw][fi]; orgCfg[fk][fw] = orgCfg[fk][fw].filter(function (z, i) { return i !== fi; });
        if (fw === 'tasks' && gone2) orgCfg[fk].flows.forEach(function (f) { f.tasks = (f.tasks || []).filter(function (z) { return z !== gone2.id; }); });
        if (fw === 'flows' && gone2 && orgCfg[fk].autos) orgCfg[fk].autos = orgCfg[fk].autos.filter(function (a) { return a.flow !== gone2.id; });
        saveOrg(); render(); break;
      }
      case 'role-members': if (isAdmin()) openModal(memberPicker(t('role.' + id), 'f-rolemem', ' data-id="' + esc(id) + '"', function (e) { return (e.role || 'employee') === id; }, t('px.roleMemSub'))); break;
      case 'name-edit': { var nk = x.getAttribute('data-key'), ni = +x.getAttribute('data-i'), nl = nk === 'locations' && !(orgCfg.locations || []).length ? LOCATIONS : (orgCfg[nk] || []); if (isAdmin()) openModal(renameForm(nk, ni, nl[ni] || '')); break; }
      case 'reason-edit': { var ri = +x.getAttribute('data-i'), rr = reasonList()[ri]; if (isAdmin() && rr) openModal(renameForm('reasons', ri, reasonName(rr.id))); break; }
      case 'status-edit': { var si = +x.getAttribute('data-i'), ss = statusList()[si]; if (isAdmin() && ss) openModal(renameForm('statuses', si, statusName(ss.id))); break; }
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
        if (!isAdmin() || !Array.isArray(orgCfg[kind])) break;
        var gone = orgCfg[kind][ix];
        orgCfg[kind] = orgCfg[kind].filter(function (z, i) { return i !== ix; }); holCache = {};
        if (kind === 'holGroups' && gone) { state.employees.forEach(function (e) { if (e.holGroup === gone.id) e.holGroup = null; }); orgCfg.extraHol.forEach(function (h) { if (Array.isArray(h.groups)) h.groups = h.groups.filter(function (g) { return g !== gone.id; }); }); save(); }
        saveOrg(); render(); break;
      }
      case 'rep-export': if (hasHrTools()) exportReport(); break;
      case 'bal-more': session.balAll = !session.balAll; render(); break;
      case 'bal-year': session.balY = +x.getAttribute('data-y'); render(); break;
      case 'pol-details': session.to.policy = id; render(); var rq = $('to-requests'); if (rq) rq.scrollIntoView({ behavior: 'smooth' }); break;
      case 'add-emp': if (hasHrTools()) openModal(addEmpForm()); break;
      case 'del-emp':
        if (canManage(emp(id)) && id !== session.userId && confirm(t('m.delConfirm'))) {
          state.employees = state.employees.filter(function (e) { return e.id !== id; });
          state.employees.forEach(function (e) { if (e.managerId === id) e.managerId = null; });
          state.leaves = state.leaves.filter(function (z) { return z.empId !== id; });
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
    if (id === 'rep-year') { session.repYear = +tg.value; render(); return; }
    if (id === 'led-from' || id === 'led-to' || id === 'led-type' || id === 'led-status') { session.led = session.led || {}; session.led[id.slice(4)] = tg.value; render(); return; }
    if (id === 'set-page') { session.setPage = tg.value; render(); window.scrollTo(0, 0); return; }
    if (id === 'set-team') { session.setTeam = tg.value; render(); return; }
    if (id === 'set-idle' && isAdmin()) { orgCfg.idleMin = +tg.value || 0; saveOrg(); render(); return; }
    if (id === 'req-type' && session.req) { readReq(); openModal(reqForm()); return; }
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
    if (f.id === 'f-pol' && isAdmin()) {
      var pid = f.getAttribute('data-id'), np = { name: (d.name || '').trim(), c: d.c, allow: d.allow === '' || d.allow == null ? null : Math.max(0, +d.allow), half: !!f.half.checked, mask: !!f.mask.checked, active: !!f.active.checked };
      if (!pid) {
        if (!np.name) { alert(t('m.nameReq')); return; }
        LT.push(policyFrom(Object.assign(np, { id: 'p' + Date.now().toString(36), custom: true })));
      } else {
        var pp = ltOf(pid); if (!pp) return;
        if (pp.custom && !np.name) { alert(t('m.nameReq')); return; }
        Object.assign(pp, policyFrom(Object.assign({}, pp, np)));
      }
      closeModal(); saveOrg(); render(); return;
    }
    if (f.classList.contains('f-name') && isAdmin()) {
      var key = f.getAttribute('data-key'), nm = (d.name || '').trim().slice(0, 80); if (!nm) return;
      var base = key === 'locations' && !(orgCfg.locations || []).length ? LOCATIONS.slice() : (orgCfg[key] || []).slice();
      if (base.indexOf(nm) < 0) base.push(nm); orgCfg[key] = base; saveOrg(); render(); return;
    }
    if (f.id === 'f-rename' && isAdmin()) {
      var rk = f.getAttribute('data-key'), ri2 = +f.getAttribute('data-i'), nn = (d.name || '').trim().slice(0, 80); if (!nn) return;
      if (rk === 'topics') { if (!Array.isArray(orgCfg.topics)) orgCfg.topics = topicList().slice(); orgCfg.topics[ri2] = Object.assign({}, orgCfg.topics[ri2], { name: nn }); closeModal(); saveOrg(); render(); return; }
      if (rk === 'reasons' || rk === 'statuses') {
        if (!(orgCfg[rk] || []).length) orgCfg[rk] = (rk === 'reasons' ? LEAVE_REASONS : statusList()).map(function (r) { return Object.assign({ name: '' }, r); });
        orgCfg[rk][ri2].name = nn;
      } else {
        if (rk === 'locations' && !(orgCfg.locations || []).length) orgCfg.locations = LOCATIONS.slice();
        var old = orgCfg[rk][ri2], fieldOf = { positions: 'title', jobCats: 'jobCat', locations: 'location' }[rk];
        orgCfg[rk][ri2] = nn;
        if (fieldOf && old && old !== nn) { state.employees.forEach(function (e) { if (e[fieldOf] === old) e[fieldOf] = nn; }); save(); }
      }
      closeModal(); saveOrg(); render(); return;
    }
    if (f.id === 'f-team' && isAdmin()) {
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
    if (f.id === 'f-cf' && isAdmin()) {
      var cfn = (d.name || '').trim().slice(0, 60); if (!cfn) return;
      var opts = d.type === 'select' ? (d.options || '').split(',').map(function (z) { return z.trim(); }).filter(Boolean).slice(0, 40) : [];
      if (d.type === 'select' && !opts.length) { alert(t('sx.cfNeedOptions')); return; }
      orgCfg.customFields = (orgCfg.customFields || []).concat([{ id: 'c' + Date.now().toString(36), name: cfn, type: d.type || 'text', section: d.section === 'personal' ? 'personal' : 'employment', options: opts }]); saveOrg(); render(); return;
    }
    if (f.id === 'f-reason' && isAdmin()) {
      var rn = (d.name || '').trim().slice(0, 60); if (!rn) return;
      if (!(orgCfg.reasons || []).length) orgCfg.reasons = LEAVE_REASONS.map(function (r) { return { id: r.id, g: r.g, name: '' }; });
      orgCfg.reasons.push({ id: 'r' + Date.now().toString(36), g: d.g === 'involuntary' ? 'involuntary' : 'voluntary', name: rn }); saveOrg(); render(); return;
    }
    if (f.id === 'f-status' && isAdmin()) {
      var sn = (d.name || '').trim().slice(0, 60); if (!sn) return;
      if (!(orgCfg.statuses || []).length) orgCfg.statuses = statusList().map(function (r) { return Object.assign({}, r); });
      orgCfg.statuses.push({ id: 's' + Date.now().toString(36), name: sn, fte: Math.min(1, Math.max(0, +d.fte || 1)) }); saveOrg(); render(); return;
    }
    if (f.id === 'f-empno' && isAdmin()) { orgCfg.empNo = { auto: !!f.auto.checked, start: Math.max(1, +d.start || 1) }; saveOrg(); render(); return; }
    if (f.id === 'f-pattern' && isAdmin()) {
      var pn = (d.name || '').trim().slice(0, 60); if (!pn) return;
      orgCfg.patterns = (orgCfg.patterns || []).concat([{ id: 'w' + Date.now().toString(36), name: pn, hours: [0, 1, 2, 3, 4, 5, 6].map(function (g) { return Math.max(0, Math.min(24, +d['h' + g] || 0)); }) }]); holCache = {}; saveOrg(); render(); return;
    }
    if ((f.id === 'f-patmem' || f.id === 'f-langmem') && isAdmin()) {
      var mid = f.getAttribute('data-id'), fld2 = f.id === 'f-patmem' ? 'pattern' : 'lang', mon = [].map.call(f.querySelectorAll('input[name="m"]:checked'), function (z) { return z.value; });
      state.employees.forEach(function (e) { if (mon.indexOf(e.id) >= 0) e[fld2] = mid; else if (e[fld2] === mid) e[fld2] = null; });
      closeModal(); save(); render(); toast(t('t.saved')); return;
    }
    if (f.id === 'f-mass' && isAdmin()) {
      [].forEach.call(f.querySelectorAll('[name*="|"]'), function (z) { var k = z.name.split('|'), e5 = emp(k[1]); if (!e5) return; var map = { ti: 'title', de: 'dept', lo: 'location', et: 'empType' }; var v = z.value.trim(); if (k[0] === 'de' && !v) v = 'General'; e5[map[k[0]]] = v; });
      save(); render(); toast(t('t.saved')); return;
    }
    if (f.id === 'f-post' && canPost()) {
      var pid2 = f.getAttribute('data-id'), ttl = (d.title || '').trim().slice(0, 200); if (!ttl) return;
      var aud = d.companyId || ''; if (!isAdmin() && !managesCo(aud)) { alert(t('m.coNotYours')); return; }
      if (pid2) { var px2 = state.posts.filter(function (z) { return z.id === pid2; })[0]; if (px2 && canEditPost(px2)) Object.assign(px2, { title: ttl, body: (d.body || '').slice(0, 5000), topic: d.topic || '', companyId: aud }); }
      else state.posts.unshift({ id: newId('posts'), title: ttl, body: (d.body || '').slice(0, 5000), topic: d.topic || '', companyId: aud, author: session.userId, created: todayIso() });
      closeModal(); save(); render(); toast(t('an.published')); return;
    }
    if (f.id === 'f-angen' && isAdmin()) { orgCfg.announce = { enabled: !!f.enabled.checked, hrPost: !!f.hrPost.checked }; saveOrg(); render(); return; }
    if (f.id === 'f-topic' && isAdmin()) {
      var tpn = (d.name || '').trim().slice(0, 60); if (!tpn) return;
      orgCfg.topics = topicList().concat([{ id: 't' + Date.now().toString(36), name: tpn }]); saveOrg(); render(); return;
    }
    if (f.classList.contains('f-ftask') && isAdmin()) {
      var fk2 = f.getAttribute('data-key'), tt2 = (d.title || '').trim().slice(0, 200); if (!tt2) return;
      orgCfg[fk2].tasks = orgCfg[fk2].tasks.concat([{ id: 'k' + Date.now().toString(36), title: tt2, cat: d.cat || '', who: d.who || 'hr', days: Math.max(-365, Math.min(365, +d.days || 0)) }]); saveOrg(); render(); return;
    }
    if (f.classList.contains('f-fcat') && isAdmin()) {
      var fk3 = f.getAttribute('data-key'), cn = (d.name || '').trim().slice(0, 60); if (!cn) return;
      if (orgCfg[fk3].cats.indexOf(cn) < 0) orgCfg[fk3].cats = orgCfg[fk3].cats.concat([cn]); saveOrg(); render(); return;
    }
    if (f.classList.contains('f-flow') && isAdmin()) {
      var fk4 = f.getAttribute('data-key'), fn2 = (d.name || '').trim().slice(0, 60), ids = [].map.call(f.querySelectorAll('input[name="t"]:checked'), function (z) { return z.value; }); if (!fn2 || !ids.length) return;
      orgCfg[fk4].flows = orgCfg[fk4].flows.concat([{ id: 'f' + Date.now().toString(36), name: fn2, tasks: ids }]); saveOrg(); render(); return;
    }
    if (f.id === 'f-auto' && isAdmin()) { orgCfg.onboard.autos = orgCfg.onboard.autos.filter(function (a) { return a.team !== (d.team || ''); }).concat([{ team: d.team || '', flow: d.flow }]); saveOrg(); render(); return; }
    if (f.classList.contains('f-assign')) {
      var ae = emp(f.getAttribute('data-id')); if (!ae || !canManage(ae)) return;
      state.tasks = state.tasks.concat(flowTasks(f.getAttribute('data-kind'), d.flow, ae)); save(); render(); toast(t('t.saved')); return;
    }
    if (f.classList.contains('f-adhoc')) {
      var he = emp(f.getAttribute('data-id')), htl = (d.title || '').trim().slice(0, 200); if (!he || !canManage(he) || !htl) return;
      state.tasks.push({ id: newId('tasks'), empId: he.id, companyId: he.companyId, kind: f.getAttribute('data-kind'), title: htl, cat: '', who: d.who || 'hr', due: d.due || null, done: false, doneBy: null, doneAt: null, created: todayIso() });
      save(); render(); return;
    }
    if (f.id === 'f-pglobal' && isAdmin()) {
      var pg0 = permsFrom(orgCfg.perms); pg0.global.personalTab = !!f.personalTab.checked; pg0.global.widgetBalance = !!f.widgetBalance.checked; pg0.global.widgetAnniv = !!f.widgetAnniv.checked;
      pg0.global.annivJobs = !!f.annivJobs.checked; pg0.global.annivBdays = !!f.annivBdays.checked;
      PERSONAL_SHOWABLE.forEach(function (k) { pg0.global.fields[k] = !!f['fld_' + k].checked; }); orgCfg.perms = pg0; saveOrg(); render(); return;
    }
    if (f.id === 'f-pemp' && isAdmin()) {
      var pe0 = permsFrom(orgCfg.perms); ['showTeamLeads', 'seeEmails', 'cardManager', 'cardStart', 'selfPhoto', 'selfDob'].forEach(function (k) { pe0.emp[k] = !!f[k].checked; }); orgCfg.perms = pe0; saveOrg(); render(); return;
    }
    if (f.id === 'f-rolemem' && isAdmin()) {
      var role = f.getAttribute('data-id'), ron = [].map.call(f.querySelectorAll('input[name="m"]:checked'), function (z) { return z.value; });
      state.employees.forEach(function (e) {
        var has = (e.role || 'employee') === role;
        if (ron.indexOf(e.id) >= 0 && !has) { e.role = role; e.hrOf = null; }
        else if (ron.indexOf(e.id) < 0 && has && role !== 'employee' && e.id !== session.userId) { e.role = 'employee'; e.hrOf = null; }   // never takes away one's own admin role
      });
      closeModal(); save(); render(); toast(t('t.saved')); return;
    }
    if (f.id === 'f-general' && isAdmin()) { orgCfg.general = { lang: d.lang || '', datefmt: d.datefmt || 'dmy/' }; saveOrg(); render(); return; }
    if (f.id === 'f-calgen' && isAdmin()) {
      orgCfg.cal = { weekStart: d.weekStart === '0' ? 0 : 1, weekend: [].map.call(f.querySelectorAll('input[name="weekend"]:checked'), function (z) { return +z.value; }),
        bdays: !!f.bdays.checked, anniv: !!f.anniv.checked, order: d.order || 'team-first', longHide: d.longMode === 'hide' ? Math.max(1, +d.longHide || 30) : 0 };
      holCache = {}; session.calStart = session.calPeriod === 'month' ? monthStart(new Date()) : weekStart(new Date()); saveOrg(); render(); return;
    }
    if (f.id === 'f-hgroup' && isAdmin()) {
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
      [].forEach.call(f.querySelectorAll('select[name^="ap|"]'), function (z) { var e3 = emp(z.name.slice(3)); if (e3) e3.approvers = z.value && z.value !== e3.id ? [z.value] : null; });
      save(); render(); toast(t('t.saved')); return;
    }
    if ((f.id === 'f-blk' || f.id === 'f-xhol' || f.id === 'f-wday') && isAdmin()) {
      var dd = readDates(f);
      if (f.id === 'f-blk') {
        if (!dd.from) { alert(t('set.dateReq')); return; }
        var to2 = dd.to && dd.to >= dd.from ? dd.to : dd.from;
        orgCfg.blackout = orgCfg.blackout.concat([{ from: dd.from, to: to2, note: (d.note || '').trim().slice(0, 80), allow: [].map.call(f.querySelectorAll('input[name="allow"]:checked'), function (z) { return z.value; }) }]).sort(function (a, b) { return a.from < b.from ? -1 : 1; });
      } else {
        if (!dd.date) { alert(t('set.dateReq')); return; }
        var key = f.id === 'f-xhol' ? 'extraHol' : 'workdays', item = f.id === 'f-xhol' ? { date: dd.date, name: (d.name || '').trim().slice(0, 60), yearly: !!(f.yearly && f.yearly.checked), groups: [].map.call(f.querySelectorAll('input[name="groups"]:checked'), function (z) { return z.value; }) } : { date: dd.date, note: (d.note || '').trim().slice(0, 60) };
        orgCfg[key] = orgCfg[key].filter(function (z) { return z.date !== dd.date; }).concat([item]).sort(function (a, b) { var ka = (a.yearly ? '0000' : a.date.slice(0, 4)) + a.date.slice(4), kb = (b.yearly ? '0000' : b.date.slice(0, 4)) + b.date.slice(4); return ka < kb ? -1 : 1; });
      }
      holCache = {}; saveOrg(); render(); return;
    }
    if (f.id === 'f-emp') {
      var e = emp(f.getAttribute('data-id')), self = e.id === session.userId;
      if (canManage(e)) {
        if (!d.name || !d.name.trim()) { alert(t('m.nameReq')); return; }
        if ('role' in d && !readRole(f, d, e)) return;
        ['workPhone', 'startDate', 'empType', 'dept', 'location', 'title', 'status'].forEach(function (k) { if (k in d) e[k] = d[k]; });
        e.teamLead = f.teamLead && f.teamLead.checked ? true : null;
        if ('jobCat' in d) e.jobCat = d.jobCat || null;
        if ('pattern' in d) e.pattern = d.pattern || null;
        if ('empNo' in d) e.empNo = (d.empNo || '').trim() || null;
        e.custom = readCustom(f, 'employment', e.custom);
        e.approvers = d.approver && d.approver !== e.id ? [d.approver] : null;
        var al = {}; [].forEach.call(f.querySelectorAll('input[name^="allow_"]'), function (z) { if (z.value !== '') al[z.name.slice(6)] = Math.max(0, +z.value); });
        e.allow = Object.keys(al).length ? al : null;
        if (e.status === 'left') { e.leftDate = d.leftDate || e.leftDate || todayIso(); e.leftReason = d.leftReason || e.leftReason || null; } else { e.leftDate = null; e.leftReason = null; }
        if (d.companyId && d.companyId !== e.companyId && managesCo(d.companyId)) {   // moving companies: their requests move too
          e.companyId = d.companyId;
          state.leaves.forEach(function (l) { if (l.empId === e.id) l.companyId = d.companyId; });
        }
        e.name = d.name.trim(); e.managerId = d.managerId || null;
      } else if (self) { e.workPhone = d.workPhone; e.location = d.location; }
      save(); render(); toast(t('t.saved')); return;
    }
    if (f.id === 'f-personal') {
      var p = emp(f.getAttribute('data-id'));
      if (canManage(p) || p.id === session.userId) {
        var pd = state.personal[p.id] = Object.assign({}, state.personal[p.id] || {});
        ['street', 'city', 'postcode', 'country', 'homePhone', 'mobile', 'personalEmail', 'pid', 'tax', 'children', 'ethnicity'].forEach(function (k) { if (k in d) pd[k] = d[k]; });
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
      if (auto) state.tasks = state.tasks.concat(flowTasks('on', auto.flow, ne));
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
    ready = {}; started = false; state = { employees: [], leaves: [], personal: {}, companies: [], posts: [], tasks: [] }; applyOrg(null); synced = { employees: {}, personal: {}, leaves: {}, companies: {}, posts: {}, tasks: {} };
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
      var scope = admin ? '*' : cids.join(',') + (hr.length ? '|hr:' + hr.join(',') : '');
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
  function syncReportTaskSubs(myId, hr) {
    var want = {};
    state.employees.forEach(function (e) { if (e.managerId === myId && hr.indexOf(e.companyId) < 0 && e.status !== 'left') want[e.id] = 1; });
    Object.keys(tSubs).forEach(function (id) { if (!want[id]) { tSubs[id](); delete tSubs[id]; delete taskParts['r:' + id]; } });
    Object.keys(want).forEach(function (id) {
      if (tSubs[id]) return;
      tSubs[id] = db.collection('tasks').where('empId', '==', id).onSnapshot(function (snap) { setTaskPart('r:' + id, snap.docs); }, function () { setTaskPart('r:' + id, []); });
    });
  }
  function subscribeAll(myId, admin, cids, hr) {
    function per(col) { return admin ? [db.collection(col)] : cids.map(function (c) { return db.collection(col).where('companyId', '==', c); }); }
    listenAll(per('employees'), function (docs) {
      state.employees = docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); });
      synced.employees = {}; docs.forEach(function (d) { synced.employees[d.id] = canon(pick(d.data(), EMP_FIELDS)); });
      ready.employees = true;
      if (hr.length) syncPersonalSubs(myId, hr);
      if (!admin) syncReportTaskSubs(myId, hr);
      dataChanged();
    });
    listenAll(per('leaves'), function (docs) {
      state.leaves = docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); });
      synced.leaves = {}; docs.forEach(function (d) { synced.leaves[d.id] = canon(pick(d.data(), LEAVE_FIELDS)); });
      ready.leaves = true; dataChanged();
    });
    // announcements: for everyone, or for one company
    var postQs = admin ? [db.collection('posts')] : [db.collection('posts').where('companyId', '==', '')].concat(cids.map(function (c) { return db.collection('posts').where('companyId', '==', c); }));
    listenAll(postQs, function (docs) {
      state.posts = docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); }).sort(function (a, b) { return (b.created || '') < (a.created || '') ? -1 : 1; });
      synced.posts = {}; docs.forEach(function (d) { synced.posts[d.id] = canon(pick(d.data(), POST_FIELDS)); }); ready.posts = true; dataChanged();
    }, function () { state.posts = []; ready.posts = true; dataChanged(); });
    // onboarding / offboarding tasks: admins all; HR their companies; everyone their own (and, below, their direct reports')
    if (admin) unsubs.push(db.collection('tasks').onSnapshot(function (snap) { setTaskPart('all', snap.docs); }, function () { setTaskPart('all', []); }));
    else {
      unsubs.push(db.collection('tasks').where('empId', '==', myId).onSnapshot(function (snap) { setTaskPart('own', snap.docs); }, function () { setTaskPart('own', []); }));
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
    if (!ready.employees || !ready.leaves || !ready.personalLoaded || !ready.companies || !ready.org || !ready.posts || !ready.tasks) return;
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
