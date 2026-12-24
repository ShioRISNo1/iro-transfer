/* ---------- ホーム画面アプリ(オフライン起動) ---------- */
(() => {
  const standalone = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  $('install').hidden = standalone;
  if (!IOS) $('howto').textContent = 'ブラウザのメニューから「インストール」または「ホーム画面に追加」を選んでください。';
  const show = (t, k) => say('offline', t, k);
  if (!navigator.serviceWorker) return show('このブラウザではオフライン起動を使えません。', 'bad');
  show('オフライン用に保存中…');
  navigator.serviceWorker.register('sw.js').then(() => navigator.serviceWorker.ready)
    .then(() => show('オフラインで使う準備ができました。'), () => show('オフライン用の保存に失敗しました。通信を確認して開き直してください。', 'bad'));
})();
