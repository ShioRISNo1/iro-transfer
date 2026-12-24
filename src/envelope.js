// 送信データの包み: 圧縮 → 暗号化(AES-256-GCM)。
// [ "IRO1" | flags(1) | salt(16) | iv(12) | 本体 ]  先頭33バイトは改ざん検知の対象(AAD)
// 本体の平文: [ u32 JSON長 | JSON | u32 データ長 | データ | 乱数の詰め物 ]
const Envelope = (() => {
  const MAGIC = [73, 82, 79, 49], HEAD = 33, ITER = 600000, MAX_OUT = 200e6;
  const enc = new TextEncoder(), dec = new TextDecoder();
  const rnd = n => crypto.getRandomValues(new Uint8Array(n));
  const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
  const sha = async b => hex(await crypto.subtle.digest('SHA-256', b));

  async function key(pass, salt) {
    const k = await crypto.subtle.importKey('raw', enc.encode(pass.normalize('NFKC').trim()), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITER }, k,
      { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  const gzip = async b => new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
  async function gunzip(b) {
    const r = new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip')).getReader(), parts = [];
    let n = 0;
    for (;;) {
      const { done, value } = await r.read();
      if (done) break;
      n += value.length;
      if (n > MAX_OUT) throw new Error('展開後のサイズが大きすぎます');
      parts.push(value);
    }
    return new Uint8Array(await new Blob(parts).arrayBuffer());
  }

  async function pack(bytes, meta, pass) {
    const z = await gzip(bytes), useZ = z.length < bytes.length, body = useZ ? z : bytes;
    const json = enc.encode(JSON.stringify({ ...meta, size: bytes.length, sha: await sha(bytes), gz: useZ }));
    const pad = rnd(1 + rnd(1)[0]);
    const plain = new Uint8Array(8 + json.length + body.length + pad.length), dv = new DataView(plain.buffer);
    dv.setUint32(0, json.length); plain.set(json, 4);
    dv.setUint32(4 + json.length, body.length); plain.set(body, 8 + json.length);
    plain.set(pad, 8 + json.length + body.length);
    const head = new Uint8Array(HEAD), salt = rnd(16), iv = rnd(12);
    head.set(MAGIC); head[4] = pass ? 1 : 0; head.set(salt, 5); head.set(iv, 21);
    const payload = pass
      ? new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: head }, await key(pass, salt), plain))
      : plain;
    const all = new Uint8Array(HEAD + payload.length);
    all.set(head); all.set(payload, HEAD);
    return all;
  }

  const nonce = all => hex(all.subarray(5, HEAD));

  async function unpack(all, pass) {
    if (all.length < HEAD || MAGIC.some((v, i) => all[i] !== v) || all[4] > 1) throw new Error('このツールのデータではありません');
    const head = all.slice(0, HEAD), encrypted = head[4] === 1;
    let plain = all.slice(HEAD);
    if (encrypted) {
      if (!pass) throw Object.assign(new Error('合言葉が必要です'), { needPass: true });
      try {
        plain = new Uint8Array(await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: head.slice(21), additionalData: head }, await key(pass, head.slice(5, 21)), plain));
      } catch { throw Object.assign(new Error('合言葉が違うか、データが改ざんされています'), { needPass: true }); }
    }
    const dv = new DataView(plain.buffer), jl = dv.getUint32(0), meta = JSON.parse(dec.decode(plain.subarray(4, 4 + jl)));
    const bl = dv.getUint32(4 + jl), body = plain.slice(8 + jl, 8 + jl + bl);
    const data = meta.gz ? await gunzip(body) : body;
    if (data.length !== meta.size || await sha(data) !== meta.sha) throw new Error('内容の照合に失敗しました');
    return { meta, data, encrypted };
  }
  return { pack, unpack, nonce, HEAD };
})();
