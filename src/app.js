const $ = id => document.getElementById(id);
const MODES = { 68: '標準', 67: '小さめ', 66: '最小' };
const kb = n => n < 1000 ? n + ' B' : n < 1e6 ? (n / 1000).toFixed(1) + ' KB' : (n / 1e6).toFixed(2) + ' MB';
const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const MOBILE = IOS || /Android/.test(navigator.userAgent);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const say = (id, msg, kind = '') => { $(id).textContent = msg; $(id).dataset.kind = kind; };

/* ---------- エンジンの読み込み ---------- */
let wasmModule, jsURL, workerURL;
async function loadEngine() {
  const b = Uint8Array.from(atob($('wasm').textContent.trim()), c => c.charCodeAt(0));
  const raw = await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  wasmModule = await WebAssembly.compile(raw);
  jsURL = URL.createObjectURL(new Blob([$('engine').textContent], { type: 'text/javascript' }));
  workerURL = URL.createObjectURL(new Blob([$('worker').textContent, '\n', $('engine').textContent], { type: 'text/javascript' }));
}
function spawn(role, onmsg) {
  return new Promise((ok, ng) => {
    const w = new Worker(workerURL);
    w.onerror = e => ng(new Error(e.message));
    w.onmessage = e => { if (e.data.t === 'ready') { w.onmessage = m => onmsg(w, m.data); ok(w); } };
    w.postMessage({ t: 'init', role, wasm: wasmModule });
  });
}

/* ---------- 送信 ---------- */
const Send = (() => {
  let up, interval = 1000 / 15, last = 0, running = false, mode = 68, wake;
  // このエンジンは画面全体のキー入力を横取りし、文字入力欄のBackspaceやTabを効かなくするため、登録させない
  const init = () => up ||= new Promise((ok, ng) => {
    const add = window.addEventListener;
    window.Module = {
      canvas: $('code'), print() {}, printErr() {},
      instantiateWasm(imports, cb) { WebAssembly.instantiate(wasmModule, imports).then(i => cb(i)); return {}; },
      onRuntimeInitialized() {
        window.addEventListener = function (t, ...a) { if (!/^key/.test(t)) add.call(window, t, ...a); };
        const r = Module._cimbare_init_window(0, 0);
        window.addEventListener = add;
        r < 0 ? ng(new Error('WebGLを使えません')) : ok();
      }
    };
    const s = el('script'); s.src = jsURL; s.onerror = () => ng(new Error('エンジンを読み込めません')); document.head.append(s);
  });

  function load(bytes) {
    // 送信ごとに識別番号を変え、受信側が前回のデータと取り違えないようにする
    let r = Module._cimbare_init_encode(0, 0, crypto.getRandomValues(new Uint8Array(1))[0] & 127);
    if (r < 0) throw new Error('準備に失敗しました ' + r);
    const step = Module._cimbare_encode_bufsize(), p = Module._malloc(step);
    r = 1;
    for (let o = 0; o < bytes.length; o += step) {
      const c = bytes.subarray(o, o + step);
      Module.HEAPU8.set(c, p);
      r = Module._cimbare_encode(p, c.length);
      if (r < 0) break;
    }
    if (r === 1) r = Module._cimbare_encode(p, 0);
    Module._free(p);
    if (r !== 0) throw new Error('この大きさは送れません ' + r);
  }

  function fit() {
    if ($('stage').hidden) return;
    const s = $('screen'), ratio = Module._cimbare_get_aspect_ratio(), w = s.clientWidth - 12, h = s.clientHeight - 12;
    const cw = Math.max(80, Math.min(w, h * ratio)), c = $('code');
    c.style.setProperty('width', cw + 'px', 'important');
    c.style.setProperty('height', cw / ratio + 'px', 'important');
  }

  function tick(now) {
    if (!running) return;
    requestAnimationFrame(tick);
    if (now - last < interval - 2) return;
    last = now - last > interval * 2 ? now : last + interval;
    Module._cimbare_render();
    Module._cimbare_next_frame(false);
  }

  async function start(bytes, meta) {
    const pass = $('enc').checked ? $('spass').value.trim() : '';
    if (!pass && $('enc').checked && meta.kind !== 'test') { say('smsg', '合言葉を入れるか、「暗号化する」を外してください。', 'bad'); $('spass').focus(); return; }
    say('smsg', '準備中…');
    try {
      await init();
      mode = +$('mode').value;
      const fps = +$('fps').value;
      interval = 1000 / fps;
      const all = await Envelope.pack(bytes, { ...meta, fps, mode, at: Date.now() }, meta.kind === 'test' ? '' : pass);
      if (all.length > 30e6) throw new Error('圧縮後30MBまでです');
      Module._cimbare_configure(mode, 1);
      load(all);
      stop(); running = true; last = 0;
      $('stage').hidden = false; $('compose').hidden = true;
      fit();
      say('smsg', '');
      $('sending').textContent = `${meta.kind === 'test' ? '速度テスト' : meta.kind === 'text' ? 'テキスト' : meta.name}(送信量 ${kb(all.length)}、${MODES[mode]}、毎秒${fps}コマ、${meta.kind === 'test' ? 'テスト用乱数' : pass ? '暗号化あり' : '暗号化なし'})`;
      requestAnimationFrame(tick);
      try { wake = await navigator.wakeLock?.request('screen'); } catch {}
    } catch (e) { say('smsg', e.message || String(e), 'bad'); }
  }
  function stop() { running = false; wake?.release?.(); wake = null; }
  function back() {
    stop();
    if (document.fullscreenElement) document.exitFullscreen();
    $('stage').hidden = true; $('compose').hidden = false;
  }
  return { start, back, fit };
})();

/* ---------- 受信 ---------- */
const Recv = (() => {
  const video = $('video');
  let stream, workers = [], idle = [], sink, on = false, mode = 0, tryI = 0, lastGood = 0, cur = null, gen = 0;
  let sec = [], ignore = null, seen = new Set(), pending = null, canvas, log = [], track, wake, audio, noVF = typeof VideoFrame === 'undefined';

  const reset = () => { cur = null; };
  async function newSink() {
    sink?.terminate(); sink = null;
    const g = ++gen, w = await spawn('sink', (_, m) => g === gen && m.t === 'done' && finished(m));
    if (g === gen) sink = w; else w.terminate();
  }

  async function open() {
    say('rmsg', 'カメラを準備中…'); $('done').hidden = true;
    try { audio ||= new AudioContext(); audio.resume(); } catch {}
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('このブラウザではカメラを使えません。ChromeかEdgeで開いてください。');
      close();
      const [w, h] = $('res').value.split('x').map(Number), id = $('cam').value;
      stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: {
        ...(id ? { deviceId: { exact: id } } : MOBILE ? { facingMode: 'environment' } : {}), width: { ideal: w }, height: { ideal: h }, frameRate: { ideal: 30 } } });
      track = stream.getVideoTracks()[0];
      const cams = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput');
      $('cam').replaceChildren(...cams.map((c, i) => new Option(c.label || 'カメラ ' + (i + 1), c.deviceId)));
      $('cam').value = track.getSettings().deviceId || $('cam').value;
      video.srcObject = stream; await video.play();
      track.onended = () => { if (on) { close(); say('rmsg', 'カメラが止まりました。もう一度開始してください。', 'bad'); } };
      try { wake = await navigator.wakeLock?.request('screen'); } catch {}
      controls();
      if (!workers.length) {
        const n = Math.max(2, Math.min(MOBILE ? 3 : 6, (navigator.hardwareConcurrency || 4) - 1));
        workers = await Promise.all(Array.from({ length: n }, () => spawn('scan', scanned)));
        idle = [...workers];
      }
      if (!sink) await newSink();
      on = true; mode = 0; sec = []; reset();
      $('view').dataset.on = '1'; $('open').textContent = 'カメラを止める';
      say('rmsg', '');
      grabNext();
    } catch (e) {
      close();
      const m = { NotAllowedError: 'カメラの使用が許可されていません。ブラウザとOSの設定を確認してください。', NotFoundError: 'カメラが見つかりません。', NotReadableError: 'カメラを他のアプリが使用中のようです。' };
      say('rmsg', m[e.name] || e.message || String(e), 'bad');
    }
  }
  function close() {
    on = false; wake?.release?.(); wake = null; stream?.getTracks().forEach(t => t.stop()); stream = null; video.srcObject = null;
    delete $('view').dataset.on; $('open').textContent = 'カメラを開始'; $('tune').replaceChildren(); $('bar').style.width = '0'; status('idle');
  }

  // カメラが対応している項目だけ、手動調整を出す
  function controls() {
    const cap = track.getCapabilities?.() || {}, set = track.getSettings(), box = $('tune');
    box.replaceChildren();
    for (const [k, name, auto] of [['focusDistance', 'ピント', 'focusMode'], ['exposureTime', '露出時間', 'exposureMode'], ['exposureCompensation', '明るさ補正'], ['colorTemperature', '色温度', 'whiteBalanceMode'], ['zoom', 'ズーム']]) {
      const c = cap[k]; if (!c || !(c.max > c.min)) continue;
      const lab = el('label', 'slider', name), r = el('input'); r.type = 'range';
      r.min = c.min; r.max = c.max; r.step = c.step || 'any'; r.value = set[k] ?? c.min;
      r.oninput = () => track.applyConstraints({ advanced: [{ ...(auto && cap[auto]?.includes('manual') ? { [auto]: 'manual' } : {}), [k]: +r.value }] }).catch(() => {});
      lab.append(r); box.append(lab);
    }
    if (!box.children.length) box.append(el('p', 'note', 'このカメラにはブラウザから調整できる項目がありません。'));
  }

  const grabNext = () => on && (video.requestVideoFrameCallback ? video.requestVideoFrameCallback(grab) : requestAnimationFrame(grab));
  async function grab() {
    if (!on) return;
    grabNext();
    const ts = performance.now(), s = { ts, k: 'cam' }; sec.push(s);
    const w = idle.pop(); if (!w) { s.drop = 1; return; }
    const m = mode || [68, 67, 66][tryI++ % 3];
    try {
      const f = await pixels(ts);
      w.postMessage({ t: 'scan', mode: m, ts, ...f }, [f.pixels]);
    } catch (e) { idle.push(w); }
  }
  async function pixels(ts) {
    if (!noVF) {
      let vf;
      try {
        vf = new VideoFrame(video, { timestamp: Math.round(ts * 1000) });
        const w = vf.visibleRect.width, h = vf.visibleRect.height, native = (vf.format === 'NV12' || vf.format === 'I420') && !(w % 2 || h % 2);
        const opt = native ? {} : { format: 'RGBA' }, size = vf.allocationSize(opt);
        if (size === (native ? w * h * 1.5 : w * h * 4)) {
          const buf = new ArrayBuffer(size); await vf.copyTo(buf, opt);
          return { pixels: buf, w, h, format: native ? vf.format : 'RGBA' };
        }
      } catch {} finally { vf?.close(); }
      noVF = true; // この方法が使えないブラウザでは、以後canvas経由で読む
    }
    const w = video.videoWidth, h = video.videoHeight;
    canvas ||= document.createElement('canvas');
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    const c = canvas.getContext('2d', { willReadFrequently: true });
    c.drawImage(video, 0, 0);
    return { pixels: c.getImageData(0, 0, w, h).data.buffer, w, h, format: 'RGBA' };
  }

  function scanned(w, m) {
    idle.push(w);
    if (!on || m.t !== 'scan') return;
    sec.push({ ts: performance.now(), k: 'scan', found: m.len >= 0, frac: Math.max(0, m.len) / m.max, ms: m.ms });
    if (cur) { cur.tried++; if (m.len >= 0) cur.found++; }
    if (m.len <= 0) return;
    if (mode && m.mode !== mode) return;
    mode = m.mode; lastGood = m.ts;
    const b = new Uint8Array(m.buf), chunk = m.max / (m.mode === 66 ? 6 : 12);
    const id = b.slice(0, 4).join('.');
    if (ignore) { if (ignore.id === id) { ignore.ts = m.ts; return; } if (m.ts - ignore.ts > 0) ignore = null; }
    if (!cur || cur.id !== id) {
      const size = (b[0] & 128) << 17 | b[1] << 16 | b[2] << 8 | b[3];
      cur = { id, size, need: Math.ceil(size / (chunk - 6)), blocks: new Set(), t0: m.ts, frames: 0, tried: 1, found: 1, frac: 0, mode: m.mode, dup: 0 };
    }
    cur.frames++; cur.frac += m.len / m.max;
    for (let o = 0; o + 6 <= b.length; o += chunk) {
      const k = b[o + 4] << 8 | b[o + 5]; cur.blocks.has(k) ? cur.dup++ : cur.blocks.add(k);
    }
    sink?.postMessage({ t: 'sink', mode: m.mode, ts: m.ts, buf: m.buf }, [m.buf]);
  }

  async function finished(m) {
    const c = cur, data = new Uint8Array(m.data);
    if (!c) return;
    const set = track?.getSettings() || {};
    const r = { bytes: c.size, sec: Math.max(0, m.ts - c.t0) / 1000, frames: c.frames, tried: c.tried, found: c.found, frac: c.frac / c.frames, mode: c.mode,
      cam: `${video.videoWidth}x${video.videoHeight}@${Math.round(set.frameRate || 0)}`, camName: track?.label || '' };
    ignore = { id: c.id, ts: performance.now() }; cur = null;
    newSink();
    if (data.length >= Envelope.HEAD) {
      const n = Envelope.nonce(data);
      if (seen.has(n)) return;
      try { await accept(data, r); seen.add(n); }
      catch (e) {
        if (e.needPass) { seen.add(n); pending = { data, r }; celebrate('受信しました', '合言葉で保護されています', true); $('ask').hidden = false; say('askmsg', e.message, 'bad'); $('rpass').focus(); }
        else { ignore = null; say('rmsg', e.message + '。もう一度読み取ります。', 'bad'); }
      }
    }
  }
  // 受信が終わったらカメラを止め、画面・音・振動で知らせる
  function celebrate(title, detail, locked) {
    close(); $('bar').style.width = '100%';
    $('view').scrollIntoView({ block: 'center' });
    $('done').hidden = false; $('done').dataset.kind = locked ? 'lock' : 'ok';
    $('dtitle').textContent = title; $('ddetail').textContent = detail;
    $('state').textContent = locked ? '合言葉を入れると開けます' : 'カメラを止めました'; $('open').textContent = '続けて受け取る';
    navigator.vibrate?.([120, 60, 120]);
    try {
      [880, 1320].forEach((f, i) => {
        const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime + i * 0.15;
        o.frequency.value = f; g.gain.setValueAtTime(0.2, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
        o.connect(g).connect(audio.destination); o.start(t); o.stop(t + 0.3);
      });
    } catch {}
  }
  async function unlock() {
    if (!pending) return;
    say('askmsg', '確認中…');
    try { const p = pending; await accept(p.data, p.r); pending = null; $('ask').hidden = true; }
    catch (e) { say('askmsg', e.message, 'bad'); }
  }

  async function accept(data, r) {
    const { meta, data: body, encrypted } = await Envelope.unpack(data, $('rpass').value.trim());
    say('rmsg', '');
    const name = String(meta.name || 'data').replace(/[\\/:*?"<>|\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g, '_').slice(0, 200);
    const speed = r.sec > 0.2 ? (r.bytes / 1000 / r.sec).toFixed(1) + ' KB/秒' : '1コマ前後で完了';
    const li = el('li', 'item'), head = el('div', 'ihead');
    head.append(el('strong', '', meta.kind === 'text' ? 'テキスト' : meta.kind === 'test' ? '速度テスト' : name),
      el('span', 'tag ' + (encrypted ? 'ok' : 'warn'), encrypted ? '合言葉を確認済み' : meta.kind === 'test' ? 'テスト用データ' : '暗号化なし・送信者は未確認'));
    li.append(head);
    if (meta.kind === 'test') li.append(el('p', 'big', speed));
    if (meta.kind === 'text') {
      const t = new TextDecoder().decode(body), pre = el('pre', '', t), b = el('button', 'small', 'コピー');
      b.onclick = () => navigator.clipboard.writeText(t).then(() => b.textContent = 'コピーしました', () => getSelection().selectAllChildren(pre));
      li.append(pre, b);
    } else if (meta.kind === 'file') {
      const b = el('button', 'small', '保存');
      b.onclick = () => save(body, name);
      li.append(b);
    }
    li.append(el('p', 'note', `${kb(body.length)}(送信量 ${kb(r.bytes)})/${r.sec.toFixed(1)}秒/${speed}。読めたコマ ${r.frames}/${r.tried}、読めたコマの平均読取率 ${Math.round(r.frac * 100)}%。内容の照合 一致。`));
    const x = el('button', 'small del', '消去');
    x.onclick = () => { li.remove(); listed(); };
    li.append(x);
    $('list').prepend(li); listed();
    celebrate('受信しました', `${meta.kind === 'text' ? 'テキスト' : meta.kind === 'test' ? '速度テスト ' + speed : name}(${kb(body.length)})`);
    log.push([new Date().toISOString(), meta.kind, r.bytes, r.sec.toFixed(2), r.sec > 0.2 ? (r.bytes / 1000 / r.sec).toFixed(1) : '', MODES[r.mode], meta.fps, r.cam, r.frames, r.tried, r.found, (r.frac * 100).toFixed(0), r.camName.replace(/,/g, ' '), navigator.userAgent.replace(/,/g, ' ')].join(','));
    listed();
  }
  const listed = () => {
    const n = $('list').children.length;
    $('empty').hidden = n > 0; $('clear').hidden = !n && !log.length; $('copylog').hidden = !log.length;
  };
  // 受け取ったデータはメモリ上にしかないため、参照を外せば消える
  function clear() {
    $('list').replaceChildren(); log = []; pending = null; $('done').hidden = true;
    if (!on) { seen.clear(); ignore = null; status('idle'); $('open').textContent = 'カメラを開始'; } // 消した後は同じものを受け取り直せる
    $('ask').hidden = true; $('logtext').value = ''; $('logtext').hidden = true;
    listed();
  }

  function status(s) {
    $('view').dataset.state = s;
    $('state').textContent = { idle: 'カメラは停止中です', search: 'コードを探しています', found: 'コードは見えていますが、中身が読めません。近づけるか、ピントと反射を確認してください', recv: '受信中', done: '受信済みです。次のデータを待っています' }[s];
  }
  setInterval(() => {
    if (!on) return;
    const now = performance.now(); sec = sec.filter(s => now - s.ts < 2000);
    const cam = sec.filter(s => s.k === 'cam'), sc = sec.filter(s => s.k === 'scan'), good = sc.filter(s => s.frac > 0);
    if (mode && now - lastGood > 3000) mode = 0;
    status(good.length ? (cur ? 'recv' : 'done') : sc.some(s => s.found) ? 'found' : 'search');
    const p = cur ? Math.min(0.99, cur.blocks.size / cur.need) : 0, t = cur ? (now - cur.t0) / 1000 : 0;
    $('bar').style.width = p * 100 + '%';
    const got = cur ? Math.min(cur.size, cur.blocks.size * (cur.size / cur.need)) : 0;
    $('speed').textContent = cur && t > 0.5 ? (got / 1000 / t).toFixed(1) : '–';
    $('fcam').textContent = (cam.length / 2).toFixed(0);
    $('fgood').textContent = (good.length / 2).toFixed(0);
    $('frac').textContent = good.length ? Math.round(good.reduce((a, s) => a + s.frac, 0) / good.length * 100) + '%' : '–';
    $('drop').textContent = (cam.filter(s => s.drop).length / 2).toFixed(0);
    $('ms').textContent = sc.length ? Math.round(sc.reduce((a, s) => a + s.ms, 0) / sc.length) : '–';
    $('size').textContent = `${video.videoWidth}×${video.videoHeight}`;
  }, 300);

  const csv = () => 'time,kind,bytes,sec,KB_per_s,mode,send_fps,camera,frames_read,frames_tried,frames_found,read_pct,camera_name,browser\n' + log.join('\n');
  return { clear, toggle: () => on ? close() : open(), open, close, unlock, csv, isOn: () => on };
})();

// iPhoneとiPadではダウンロードが不安定なため、共有メニューから「ファイルに保存」してもらう
async function save(body, name) {
  if (IOS) {
    const f = new File([body], name, { type: 'application/octet-stream' });
    if (navigator.canShare?.({ files: [f] })) {
      try { await navigator.share({ files: [f] }); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
  }
  const a = el('a'); a.href = URL.createObjectURL(new Blob([body], { type: 'application/octet-stream' }));
  a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

/* ---------- 画面 ---------- */
function tab(t) {
  for (const k of ['send', 'recv']) { $(k).hidden = k !== t; $('t-' + k).setAttribute('aria-selected', k === t); }
  if (t !== 'recv') Recv.close(); else Send.back();
}
$('t-send').onclick = () => tab('send');
$('t-recv').onclick = () => tab('recv');
$('sendtext').onclick = () => { const t = $('text').value; t ? Send.start(new TextEncoder().encode(t), { kind: 'text' }) : say('smsg', 'テキストを入力してください。', 'bad'); };
async function sendFile(f) {
  if (!f) return;
  if (f.size > 100e6) return say('smsg', '大きすぎます。', 'bad');
  try { Send.start(new Uint8Array(await f.arrayBuffer()), { kind: 'file', name: f.name }); }
  catch { say('smsg', 'ファイルを読み込めませんでした。', 'bad'); }
}
$('file').onchange = e => { sendFile(e.target.files[0]); e.target.value = ''; };
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => { e.preventDefault(); if (!$('send').hidden && !$('compose').hidden) sendFile(e.dataTransfer.files[0]); });
$('test').onclick = () => { const b = new Uint8Array(500000); for (let o = 0; o < b.length; o += 65536) crypto.getRandomValues(b.subarray(o, o + 65536)); Send.start(b, { kind: 'test' }); };
$('gen').onclick = () => {
  const a = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', r = crypto.getRandomValues(new Uint8Array(20));
  $('spass').value = [...r].map((x, i) => (i && i % 5 === 0 ? '-' : '') + a[x & 31]).join(''); $('spass').type = 'text'; $('show').checked = true;
};
$('show').onchange = e => $('spass').type = e.target.checked ? 'text' : 'password';
const encUI = () => { $('encbox').hidden = !$('enc').checked; $('plain').hidden = $('enc').checked; };
$('enc').onchange = encUI; encUI();
$('stop').onclick = Send.back;
$('full').onclick = () => document.fullscreenElement ? document.exitFullscreen() : $('stage').requestFullscreen();
new ResizeObserver(Send.fit).observe($('screen'));
if (!document.fullscreenEnabled) $('full').hidden = true;
$('video').onresize = () => { const v = $('video'); if (v.videoWidth) $('view').style.aspectRatio = v.videoWidth + '/' + v.videoHeight; };
// スマホは画面を離れるとカメラが止まるため、戻ったときに開き直す
document.addEventListener('visibilitychange', () => { if (MOBILE && !document.hidden && Recv.isOn()) Recv.open(); });
$('open').onclick = Recv.toggle;
$('cam').onchange = $('res').onchange = () => Recv.isOn() && Recv.open();
$('unlock').onclick = Recv.unlock;
$('clear').onclick = () => { if (confirm('受け取ったデータと測定結果をすべて消去しますか？保存していないものは元に戻せません。')) Recv.clear(); };
$('copylog').onclick = async () => { try { await navigator.clipboard.writeText(Recv.csv()); $('copylog').textContent = 'コピーしました'; } catch { $('logtext').hidden = false; $('logtext').value = Recv.csv(); $('logtext').select(); } setTimeout(() => $('copylog').textContent = '測定結果をコピー', 2000); };

loadEngine().then(() => { document.body.dataset.ready = '1'; for (const b of document.querySelectorAll('button[disabled],input[disabled]')) b.disabled = false; say('smsg', ''); tab('send'); },
  e => say('smsg', 'このブラウザでは動きません。最新のChromeかEdgeで開いてください。(' + e.message + ')', 'bad'));
if (MOBILE) $('mode').value = '66'; // スマホの画面は小さいため、読みやすいコードを初期値にする
