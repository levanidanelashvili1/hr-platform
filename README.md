# HR Platform

An HR system for a team that manages **several companies** from one place: employee directory and org chart, leave requests with approvals, a team calendar, leave balances, and per-company branding. It was built as a replacement for a Sage HR subscription; this repository contains the code with all organisation-specific details removed.

**▶ Live demo: [hr-platform-demo.web.app](https://hr-platform-demo.web.app)**
No sign-up needed. The demo runs on fictional sample data (nothing is stored; a reload resets it). Use the bar at the bottom to view it as an **Admin**, an **HR** person who runs two of the three companies, a **Manager**, an **Employee**, or someone from **another company**. The UI is available in English and Georgian.

**🎬 2-minute walkthrough** (click to play):

[![2-minute walkthrough of HR Platform](docs/walkthrough-thumbnail.png)](https://hr-platform-demo.web.app/walkthrough.html)

## Features

- **Sign-in without passwords**: Firebase Auth email links; access is limited to people in the directory.
- **Roles**: admin (all companies), HR (only the companies assigned to them), manager, employee, each enforced by Firestore security rules on the server, not only hidden in the UI.
- **Multi-company**: admins and multi-company HR switch companies from the top bar or view all of theirs at once; everyone else only ever loads their own company's data.
- **Per-company branding**: upload a logo and the app extracts the brand colours from it (canvas sampling, colour bucketing, WCAG contrast check) and re-themes itself with CSS variables.
- **Leave management**: ten leave policies, single day / date range / half days, manager approval flow, balances with yearly allowances **prorated by start date**, cancellations.
- **Team calendar**: Sage-style timeline with leave pills, weekends, birthdays and work anniversaries, public holidays, blackout days and working weekend days. Holidays are excluded from working-day counts.
- **Settings for admins**, laid out like Sage HR's (a side menu of groups and pages): general (default language, date format), time off (policies, individual allowances, approvers), calendar (week start, weekend days, ordering, long-term leave, public holiday groups, holidays, working weekend days, blackout dates), employee data (teams, org chart, positions, job categories, locations, custom fields, diversity options, termination reasons, employment statuses with FTE, working patterns, employee numbers, languages, mass editing), announcements and topics, onboarding/offboarding (task templates, categories, workflows, automation by team), permissions (global visibility, roles, a capability matrix, admins, employee view/edit options) and security. Earlier: editable leave types (name, colour, yearly allowance, half days, shown as “Out of office” to colleagues, on/off, custom types), public holidays entered by hand (one-off or every year), blackout dates with per-type exceptions, working weekend days, and automatic sign-out after inactivity.
- **Approvals**: direct manager, an optional individual approver per person, and team managers for their team, besides HR and admins. Individual allowances per person, and leavers recorded with a last day and a reason.
- **Reports** (34, as in Sage): headcount and movements, turnover and retention, gender, age, length of service, leavers, emergency contacts, a custom column report, time-off overview/status/totals, per-employee reports, replacements, unused days, Bradford factor, individual allowances, long-term leave, ledger, potential misuse, balances, onboarding/offboarding, assets, training and a sign-in log; each exports to Excel (UTF-16 tab-separated, so Georgian text and columns survive any regional setting). The calendar also exports to .ics.
- **Dashboard**: announcements, onboarding/offboarding tasks and requests awaiting approval, who is out today, upcoming birthdays and anniversaries, personal balance, the team's next two weeks.
- **Profiles**: employee, personal (private), time off, emergency contacts, assets, training, compensation, HR notes, tasks, onboarding/offboarding and a per-person report, plus a profile photo; private details, notes and pay are only visible to the people allowed to see them, enforced by the rules.
- **Leave types with Sage's options**: notice periods, min/max days, consecutive-day and request-count limits, probation, event-based leave, keeping-in-touch days, monthly or annual accrual, custom reset dates or start anniversaries, carry-over (capped, all, negative), proration rules, service and per-child extra days, shared allowances, auto-approval, per-type approvers, replacement persons with approval cover while away, extra request fields, and per-type rules for weekends and holidays.
- **Custom roles and recipes**: extra permissions (announcements, assets, training, reports, approve all, personal details, settings) checked by the server, and recipes that create tasks when time off or employee events happen.
- **Modules per company**: shift scheduling, timesheets, onboarding and offboarding are switched on company by company. Until then their menus, settings, profile tabs and reports stay hidden, and the security rules refuse new data for them. A checklist shows what is left to set up for each module.
- **Shift scheduling** (a module switched on per company): schedule groups with managers, week / two-week / month rotas that include weekends, shift templates, areas, open shifts that employees pick up or release, availability (able / on call / unavailable), limits checked as shifts are added (overlaps, maximum shift length, rest between shifts, required breaks, weekly and monthly hours, consecutive days, night hours), draft and publish, copy week, clear, download, workload and .ics export. Per leave type, booking time off on shift days can be allowed, notify the group manager, remove the shifts or be refused, and leave can be counted by the person's scheduled shifts.
- **Timesheets and overtime** (a second module): weekly, bi-weekly, semi-monthly or monthly periods, days pre-filled from the working pattern or the published shifts, clock in / clock out with optional geofenced work zones, submit, approve or decline with a comment. Overtime policies count overtime daily or per period (optionally hidden from employees), split it into categories by hour range and day type with pay rates, and can move it to a leave balance as time off in lieu. Project timesheets log hours against projects and work packages, approved by project managers. Four more reports cover timesheet hours, overtime by category, project hours and scheduled hours.
- **Directory and org chart**, filters, grid/list views, employee search.
- **Phone layout**: on small screens the app switches to a bottom tab bar, one-column pages and bottom-sheet dialogs. People who work with a rota or timesheets get those in the bar, and timesheet days turn into cards. Settings are left to computers and are not shown on phones. It also runs as an iPhone home-screen app (safe-area insets, an install hint, and a paste-the-sign-in-link flow, because iOS keeps a home-screen app's storage apart from Safari's).
- **Bilingual** (English / Georgian) with built-in Georgian date names, since many browsers lack `ka-GE` locale data.
- Responsive down to phone width.

## Tech stack and architecture

- **Vanilla JavaScript, HTML and CSS, no framework and no build step.** The whole client is `public/app.js` (~1,200 lines) and `public/styles.css`. This was a deliberate choice: it deploys as static files and has zero dependencies to maintain.
- **Firebase**: Hosting, Authentication (email link), Cloud Firestore (live `onSnapshot` listeners).
- **State and sync**: the UI mutates one in-memory `state` and calls `save()`. `save()` diffs each document against the last server snapshot (canonical JSON) and writes only what changed, in one batch. Writes the rules reject are rolled back by re-subscribing. Remote changes re-render the page, but never while the user is typing or has a dialog open.
- **Bounded reads**: shifts, availability and hours are loaded for the last months only; older months are fetched when a screen or report needs them, and the screen waits for them instead of showing empty days. Approving a timesheet locks its days in the security rules.
- **Images without Cloud Storage**: company logos are downscaled in the browser and stored inline as data URLs in Firestore (well under the 1 MB document limit), which keeps the project on the free Spark plan.
- **Organisation settings** (name, logos, default company, built-in admins) live in `public/app-config.js`, so the same code serves different deployments and this demo.

### Data model

| Collection | Contents | Who can read |
|---|---|---|
| `companies/{id}` | name, logo (data URL), primary and accent colour | all staff |
| `employees/{email}` | directory card: company, title, team, manager, role (+ HR companies), work contacts, birthday (MM-DD), photo | admins: all; HR: own + assigned companies; staff: own company |
| `personal/{email}` | address, phones, personal IDs, full date of birth | the person, admins, HR of the person's company |
| `leaves/{id}` | type, dates, part-day, days, status, company, who decided | admins: all; HR: own + assigned companies; staff: own company |

### Security rules highlights (`firestore.rules`)

- Users only exist if HR added them: no employee record means no access, even with a valid sign-in.
- Non-admins can read colleagues only **within their own company**; queries must be scoped to `companyId`, which the rules verify.
- Employees can edit only their own work phone and location (`diff().affectedKeys().hasOnly(...)`).
- A leave request can only be created for yourself, in your company, as `pending`. A manager can approve or reject **only** pending requests of direct reports, and change nothing else. The requester can only cancel. Whoever approves or rejects is recorded as the decider, so it cannot be forged.
- HR is scoped by an `hrOf` list of companies: they manage employees and managers there, but cannot touch admins or other HR, grant roles above manager, move people to companies outside their list, approve their own requests, or create and delete companies.
- Profile photos must be small JPEG/PNG/WebP data URLs, written only by the person or someone who administers them.
- Company documents are schema-checked, with a size limit on the inline logo.

## Project structure

```
public/
  index.html                 production page (loads Firebase SDK + config files)
  app.js                     the whole client app
  styles.css                 styles (Sage-style layout, theme via CSS variables)
  firebase-config.example.js copy to firebase-config.js
  app-config.example.js      copy to app-config.js
  preview.html               local preview on sample data (no Firebase needed)
  demo/                      in-memory Firebase stand-in, demo config, neutral logo
firestore.rules              server-side access control
firebase.json                hosting + rules config (production)
firebase.demo.json           hosting config for the public demo
tools/build_demo.py          builds the static demo into demo-dist/
```

## Running it

**Try it locally on sample data (no Firebase account needed):**

```bash
python -m http.server 5500 --directory public
# open http://localhost:5500/preview.html
```

**Run it against your own Firebase project:**

1. Create a Firebase project; enable **Authentication → Email/Password → Email link** and create a **Firestore** database.
2. Copy `public/firebase-config.example.js` to `public/firebase-config.js` and fill in your web app config.
3. Copy `public/app-config.example.js` to `public/app-config.js`. Put your email in `superAdmins` **and** in `isSuper()` in `firestore.rules`.
4. Deploy with `firebase deploy --only "firestore:rules,hosting" --project <your-project>`, then sign in with your email. The first admin's record and a default company are created automatically.

**Build and deploy the demo:**

```bash
python tools/build_demo.py
firebase deploy --only hosting --config firebase.demo.json --project <demo-project>
```

## Notes

- On the free Spark plan, Firebase sends at most 5 sign-in link emails per day; the Blaze plan raises this to 25,000.
