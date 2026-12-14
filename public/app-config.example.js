/* Copy to app-config.js and adjust for your organisation.
   superAdmins must match isSuper() in firestore.rules (they bootstrap an empty database). */
window.APP_CONFIG = {
  appName: 'HR Platform',
  org: 'Your Company',
  logo: null,          // e.g. 'assets/logo.png' (sign-in screen)
  logoWhite: null,     // e.g. 'assets/logo-white.png' (top bar, white on dark)
  logoAlt: 'Your Company',
  tag: 'HR',
  emailHint: 'name@yourcompany.com',
  defaultLang: 'en',   // 'en' or 'ka'
  defaultCompany: { id: 'main', name: 'Your Company' },
  superAdmins: ['admin@yourcompany.com']
};
