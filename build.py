"""src/ と vendor/ から、PC用の単一HTML(iro-transfer.html)と、スマホ用Webアプリ(docs/)を作る: python3 build.py"""
import base64, gzip, hashlib, pathlib, shutil
d = pathlib.Path(__file__).parent
r = lambda p: (d / p).read_text(encoding='utf-8')
base = {'WASM': base64.b64encode(gzip.compress((d/'vendor/cimbar_js.wasm').read_bytes(), 9, mtime=0)).decode(),
        'ENGINE': r('vendor/cimbar_js.js'), 'WORKER': r('src/worker.js'), 'ENVELOPE': r('src/envelope.js'), 'APP': r('src/app.js')}
def make(extra):
    h = r('src/index.html')
    for k, v in {**extra, **base}.items():
        if k in base or k == 'PWAJS':
            assert '</script' not in v.lower() and '<!--' not in v, k
        h = h.replace(f'@@{k}@@', v)
    return h
(d/'iro-transfer.html').write_text(make(dict.fromkeys(['PWACSP', 'PWAHEAD', 'PWABODY', 'PWAJS'], '')), encoding='utf-8')
html = make({
    'PWACSP': " manifest-src 'self'; img-src 'self';", 'PWAJS': r('src/pwa/pwa.js'),
    'PWAHEAD': '<link rel="manifest" href="manifest.json"><link rel="icon" href="icon-192.png"><link rel="apple-touch-icon" href="icon-180.png">'
               '<meta name="robots" content="noindex"><meta name="mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="画面で送る">\n',
    'PWABODY': '<section class="card" id="update" hidden><h2>新しい版があります</h2><p class="note" style="margin-top:0">更新すると画面を開き直します。受け取ったデータは先に保存してください。</p><div class="row"><button class="go" id="doupdate">更新する</button></div></section>'
               '<section class="card" id="install"><h2>ホーム画面に追加</h2><p class="note" id="howto" style="margin-top:0">Safariの共有ボタンから「ホーム画面に追加」を選び、追加したアイコンから開いてください。</p><p class="msg" id="offline" role="status"></p></section>',
}).replace("worker-src blob:", "worker-src 'self' blob:")
o = d/'docs'; o.mkdir(exist_ok=True)
(o/'index.html').write_text(html, encoding='utf-8')
files = [d/'src/pwa/manifest.json', *sorted((d/'src/pwa').glob('*.png'))]
for f in files: shutil.copyfile(f, o/f.name)
ver = hashlib.sha256(html.encode() + b''.join(f.read_bytes() for f in files)).hexdigest()[:12]
(o/'sw.js').write_text(r('src/pwa/sw.js').replace('@@VER@@', ver), encoding='utf-8')
shutil.copyfile(d/'vendor/LICENSE-MPL-2.0.txt', o/'LICENSE-MPL-2.0.txt')
print(ver)
