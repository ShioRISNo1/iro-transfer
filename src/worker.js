// 画像の解読(scan)と、断片の結合(sink)を担当するワーカー
// file:// で開いたページでは importScripts が使えないため、エンジン本体はこのファイルの直後に連結して実行する。
// エンジンと名前が衝突しないよう、こちらの変数は関数内に閉じ込める。
var Module = (() => {
let ready = false, imgPtr = 0, imgCap = 0, outPtr = 0, outCap = 0, role = '';
let gotWasm; const wasm = new Promise(ok => gotWasm = ok);
const u8 = (p, n) => new Uint8Array(Module.HEAPU8.buffer, p, n);

function out() {
  const n = Module._cimbard_get_bufsize();
  if (n > outCap) { if (outPtr) Module._free(outPtr); outPtr = Module._malloc(n); outCap = n; }
  return n;
}

function scan(d) {
  Module._cimbard_configure_decode(d.mode);
  const n = out(), px = new Uint8Array(d.pixels);
  if (px.length > imgCap) { if (imgPtr) Module._free(imgPtr); imgPtr = Module._malloc(px.length); imgCap = px.length; }
  u8(imgPtr, px.length).set(px);
  const type = d.format === 'NV12' ? 12 : d.format === 'I420' ? 420 : 4;
  const t0 = performance.now();
  const len = Module._cimbard_scan_extract_decode(imgPtr, d.w, d.h, type, outPtr, n);
  const ms = performance.now() - t0;
  const buf = len > 0 ? u8(outPtr, len).slice().buffer : null;
  // len: 正=読めたバイト数, 0=枠は見つかったが中身が読めない, -3=枠が見つからない
  postMessage({ t: 'scan', len, max: n, mode: d.mode, ts: d.ts, ms, buf }, buf ? [buf] : []);
}

function sink(d) {
  Module._cimbard_configure_decode(d.mode);
  const n = out(), b = new Uint8Array(d.buf);
  if (b.length > n) return;
  u8(outPtr, b.length).set(b);
  const res = Module._cimbard_fountain_decode(outPtr, b.length);
  if (res <= 0) return;
  const id = Number(BigInt.asUintN(32, BigInt(res))) | 0;
  const cap = Module._cimbard_get_decompress_bufsize(), p = Module._malloc(cap), parts = [];
  let total = 0, r;
  while ((r = Module._cimbard_decompress_read(id, p, cap)) > 0) {
    parts.push(u8(p, r).slice()); total += r;
    if (total > 64e6) break;
  }
  Module._free(p);
  const all = new Uint8Array(total); let o = 0;
  for (const x of parts) { all.set(x, o); o += x.length; }
  postMessage({ t: 'done', ts: d.ts, data: all.buffer }, [all.buffer]);
}

onmessage = e => {
  const d = e.data;
  if (d.t === 'init') { role = d.role; return gotWasm(d.wasm); }
  if (!ready) return;
  try { d.t === 'scan' ? scan(d) : sink(d); }
  catch (x) { postMessage({ t: 'error', role, msg: String(x) }); }
};

return {
  print() {}, printErr() {},
  instantiateWasm(imports, cb) { wasm.then(m => WebAssembly.instantiate(m, imports)).then(i => cb(i)); return {}; },
  onRuntimeInitialized() { ready = true; postMessage({ t: 'ready' }); }
};
})();
