"""Build the public portfolio demo into ./demo-dist (run from the project root: python tools/build_demo.py).

The demo runs the real app.js and styles.css against an in-memory stand-in for Firebase (public/demo/firebase-stub.js)
with fictional sample data. It deliberately leaves out everything organisation-specific:
public/assets/ (logos), public/firebase-config.js and public/app-config.js are never copied.
Deploy with:  firebase deploy --only hosting --config firebase.demo.json --project <demo-project-id>
"""
import hashlib
import pathlib


ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = ROOT / 'public'
OUT = ROOT / 'demo-dist'

FILES = ['app.js', 'styles.css']
DEMO_FILES = ['firebase-stub.js', 'demo-config.js', 'brand.svg', 'brand-white.svg', 'favicon.svg']

INDEX = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>HR Platform — live demo</title>
<meta name="description" content="Live demo of an HR platform: leave management, team calendar, org chart, multi-company branding. Firebase Auth + Firestore, vanilla JS. Sample data only.">
<meta property="og:title" content="HR Platform — live demo">
<meta property="og:description" content="Leave requests and approvals, Sage-style team calendar, multi-company theming, role-based access. Sample data only.">
<link rel="icon" type="image/svg+xml" href="demo/favicon.svg?v={v}">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=Noto+Sans+Georgian:wght@400;500;600;700;800&display=swap" rel="stylesheet">
<link rel="stylesheet" href="styles.css?v={v}">
</head>
<body>
<div id="auth" class="auth"></div>
<header class="topbar" id="topbar" style="display:none"></header>
<div class="app" id="app" style="display:none">
  <aside class="side" id="side"></aside>
  <main id="main"></main>
</div>
<div id="modal" class="modal hidden"><div class="modal-box" id="modal-box"></div></div>
<div id="toast" class="toast"></div>
<!-- Demo: no backend. Firebase is replaced by an in-memory stand-in with fictional data. -->
<script src="demo/firebase-stub.js?v={v}"></script>
<script src="demo/demo-config.js?v={v}"></script>
<script src="app.js?v={v}"></script>
</body>
</html>
"""


def main():
    # Empty the folder file by file (the folder itself may be held open by a local server or OneDrive).
    if OUT.exists():
        for f in sorted(OUT.rglob('*'), reverse=True):
            if f.is_file():
                f.unlink()
            else:
                try:
                    f.rmdir()
                except OSError:
                    pass
    (OUT / 'demo').mkdir(parents=True, exist_ok=True)
    digest = hashlib.sha1()
    for name in FILES:
        data = (SRC / name).read_bytes()
        digest.update(data)
        (OUT / name).write_bytes(data)
    for name in DEMO_FILES:
        data = (SRC / 'demo' / name).read_bytes()
        digest.update(data)
        (OUT / 'demo' / name).write_bytes(data)
    version = digest.hexdigest()[:10]
    (OUT / 'index.html').write_text(INDEX.replace('{v}', version), encoding='utf-8')
    # guard: nothing organisation-specific may end up in the demo.
    # The terms live in tools/private-terms.txt (one per line, git-ignored), so the list itself is never published.
    terms_file = ROOT / 'tools' / 'private-terms.txt'
    terms = [t.strip().lower() for t in terms_file.read_text(encoding='utf-8').splitlines() if t.strip()] if terms_file.exists() else []
    for f in OUT.rglob('*'):
        if f.is_file() and f.suffix in ('.js', '.css', '.html', '.svg'):
            text = f.read_text(encoding='utf-8', errors='ignore').lower()
            for bad in terms:
                if bad in text:
                    raise SystemExit('Refusing to build: a private term was found in %s' % f.relative_to(ROOT))
    print('Demo built in %s (version %s): %s' % (OUT.relative_to(ROOT), version, ', '.join(sorted(str(p.relative_to(OUT)) for p in OUT.rglob('*') if p.is_file()))))


if __name__ == '__main__':
    main()
