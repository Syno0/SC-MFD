// Lecture seule des fichiers du jeu (outils de développement : extract-starmap.js). Rien n'est modifié ni chargé en entier.
// Data.p4k = ZIP64 (entrées stockées, deflate ou zstd = méthode 100) ; .socpak = ZIP ; .entxml / .xml = CryXmlB ; Game2.dcb = DataForge v8.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { pipeline } from 'node:stream/promises';

const inflate = (method, b) => (method === 100 ? zlib.zstdDecompressSync(b) : method === 8 ? zlib.inflateRawSync(b) : b);

export class P4k {
  /** keep(nom en minuscules, avec des /) → garder l'entrée (le p4k en contient plus d'un million). */
  constructor(file, keep) {
    this.file = file; this.fd = fs.openSync(file, 'r'); this.entries = new Map();
    const size = fs.fstatSync(this.fd).size, tail = this.#read(size - 65600, 65600);
    const loc = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 6, 7]));
    if (loc < 0) throw new Error('not a ZIP64 archive');
    const end = this.#read(Number(tail.readBigUInt64LE(loc + 8)), 56);
    const total = Number(end.readBigUInt64LE(32)), cdSize = Number(end.readBigUInt64LE(40)), cdStart = Number(end.readBigUInt64LE(48));
    // par morceaux de 32 Mo : le jeu tourne peut-être sur la même machine
    let buf = Buffer.alloc(0), p = 0, pos = 0;
    for (let i = 0; i < total; i++) {
      if (buf.length - p < 70000 && pos < cdSize) {
        const n = Math.min(32 << 20, cdSize - pos);
        buf = Buffer.concat([buf.subarray(p), this.#read(cdStart + pos, n)]); p = 0; pos += n;
      }
      if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error(`bad central directory entry ${i}`);
      const nameLen = buf.readUInt16LE(p + 28), extra = buf.readUInt16LE(p + 30), next = p + 46 + nameLen + extra + buf.readUInt16LE(p + 32);
      const name = buf.toString('latin1', p + 46, p + 46 + nameLen).replaceAll('\\', '/').toLowerCase();
      if (keep(name)) {
        const e = { method: buf.readUInt16LE(p + 10), size: buf.readUInt32LE(p + 20), offset: buf.readUInt32LE(p + 42) };
        const full = buf.readUInt32LE(p + 24);
        for (let q = p + 46 + nameLen, stop = q + extra; q + 4 <= stop;) {
          const id = buf.readUInt16LE(q), len = buf.readUInt16LE(q + 2);
          if (id === 1) {
            let r = q + 4;
            if (full === 0xffffffff) r += 8;
            if (e.size === 0xffffffff) { e.size = Number(buf.readBigUInt64LE(r)); r += 8; }
            if (e.offset === 0xffffffff) e.offset = Number(buf.readBigUInt64LE(r));
          }
          q += Math.max(len, 4);
        }
        this.entries.set(name, e);
      }
      p = next;
    }
  }
  #read(pos, n) { const b = Buffer.alloc(n); for (let o = 0; o < n;) { const k = fs.readSync(this.fd, b, o, n - o, pos + o); if (!k) throw new Error('unexpected end of file'); o += k; } return b; }
  #start(e) { const h = this.#read(e.offset, 30); return e.offset + 30 + h.readUInt16LE(26) + h.readUInt16LE(28); }
  has(name) { return this.entries.has(name.toLowerCase()); }
  get(name) { const e = this.entries.get(name.toLowerCase()); if (!e) throw new Error(`not found in Data.p4k: ${name}`); return inflate(e.method, this.#read(this.#start(e), e.size)); }
  /** Décompresse vers un fichier, sans passer par la mémoire. */
  async extract(name, out) {
    const e = this.entries.get(name.toLowerCase()), start = this.#start(e);
    await pipeline(fs.createReadStream(this.file, { start, end: start + e.size - 1 }), zlib.createZstdDecompress(), fs.createWriteStream(out));
  }
  close() { fs.closeSync(this.fd); }
}

/** Entrées d'un petit ZIP en mémoire (.socpak) : [nom, lire()]. */
export function* unzip(b) {
  let e = b.length - 22;
  while (e >= 0 && b.readUInt32LE(e) !== 0x06054b50) e--;
  for (let i = 0, p = b.readUInt32LE(e + 16), n = b.readUInt16LE(e + 10); i < n; i++) {
    const method = b.readUInt16LE(p + 10), size = b.readUInt32LE(p + 20), nameLen = b.readUInt16LE(p + 28), o = b.readUInt32LE(p + 42);
    const start = o + 30 + b.readUInt16LE(o + 26) + b.readUInt16LE(o + 28);
    yield [b.toString('utf8', p + 46, p + 46 + nameLen), () => inflate(method, b.subarray(start, start + size))];
    p += 46 + nameLen + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32);
  }
}

/** CryXmlB → { tag, attrs, children } (null si ce n'est pas du XML binaire). */
export function cryXml(b) {
  if (b.toString('latin1', 0, 7) !== 'CryXmlB') return null;
  const u = (i) => b.readUInt32LE(i), nodes = u(12), count = u(16), attrs = u(20), strings = u(36);
  const text = (o) => b.toString('utf8', strings + o, b.indexOf(0, strings + o));
  const all = [];
  for (let i = 0; i < count; i++) {
    const p = nodes + i * 28, n = { tag: text(u(p)), attrs: {}, children: [] }, first = u(p + 16);
    for (let j = 0; j < b.readUInt16LE(p + 8); j++) n.attrs[text(u(attrs + (first + j) * 8))] = text(u(attrs + (first + j) * 8 + 4));
    all.push(n);
    if (i) all[b.readInt32LE(p + 12)].children.push(n);
  }
  return all[0];
}

const guidAt = (b, p) => {
  const h = (x, n) => x.toString(16).padStart(n, '0'), t = [...b.subarray(p + 8, p + 16)].reverse().map((x) => h(x, 2)).join('');
  return `${h(b.readUInt32LE(p + 4), 8)}-${h(b.readUInt16LE(p + 2), 4)}-${h(b.readUInt16LE(p), 4)}-${t.slice(0, 4)}-${t.slice(4)}`;
};

/** Base DataForge (Game2.dcb) lue à la demande depuis le disque. */
export class DataForge {
  static #SIZES = [['bool', 1], ['i8', 1], ['i16', 2], ['i32', 4], ['i64', 8], ['u8', 1], ['u16', 2], ['u32', 4], ['u64', 8], ['f32', 4], ['f64', 8], ['guid', 16], ['str', 4], ['loc', 4], ['enum', 4], ['strong', 8], ['weak', 8], ['ref', 20], ['opt', 4]];
  static #ORDER = ['i8', 'i16', 'i32', 'i64', 'u8', 'u16', 'u32', 'u64', 'bool', 'f32', 'f64', 'guid', 'str', 'loc', 'enum', 'strong', 'weak', 'ref', 'opt'];
  static #TYPES = { 1: 'bool', 2: 'i8', 3: 'i16', 4: 'i32', 5: 'i64', 6: 'u8', 7: 'u16', 8: 'u32', 9: 'u64', 10: 'str', 11: 'f32', 12: 'f64', 13: 'loc', 14: 'guid', 15: 'enum', 0x110: 'strong', 0x210: 'weak', 0x310: 'ref' };
  constructor(file) {
    this.fd = fs.openSync(file, 'r');
    const h = this.#read(0, 124), version = h.readUInt32LE(4);
    if (version !== 8) throw new Error(`unsupported DataForge version ${version}`);
    const n = (i) => h.readUInt32LE(16 + i * 4), counts = {}, size = Object.fromEntries(DataForge.#SIZES);
    DataForge.#SIZES.forEach(([k], i) => { counts[k] = n(5 + i); });
    let p = 120;
    const table = (len) => { const b = this.#read(p, len); p += len; return b; };
    const structs = table(n(0) * 16), props = table(n(1) * 12); p += n(2) * 8;
    const maps = table(n(3) * 8), records = table(n(4) * 36);
    this.at = {};
    for (const k of DataForge.#ORDER) { this.at[k] = p; p += counts[k] * size[k]; }
    this.size = size; this.text = p; p += n(24);
    this.blob = this.#read(p, n(25)); p += n(25);
    this.structs = Array.from({ length: n(0) }, (_, i) => ({ name: this.#blobText(structs.readUInt32LE(i * 16)), parent: structs.readUInt32LE(i * 16 + 4), count: structs.readUInt16LE(i * 16 + 8), first: structs.readUInt16LE(i * 16 + 10), size: structs.readUInt32LE(i * 16 + 12) }));
    this.props = Array.from({ length: n(1) }, (_, i) => ({ name: this.#blobText(props.readUInt32LE(i * 12)), struct: props.readUInt16LE(i * 12 + 4), type: props.readUInt16LE(i * 12 + 6), array: props.readUInt16LE(i * 12 + 8) & 0xff }));
    for (let i = 0; i < n(3); i++) { const s = this.structs[maps.readUInt32LE(i * 8 + 4)]; s.data = p; p += maps.readUInt32LE(i * 8) * s.size; }
    this.records = Array.from({ length: n(4) }, (_, i) => ({ name: this.#blobText(records.readUInt32LE(i * 36)), struct: records.readUInt32LE(i * 36 + 12), id: guidAt(records, i * 36 + 16), variant: records.readUInt16LE(i * 36 + 32) }));
  }
  #read(pos, n) { const b = Buffer.alloc(n); fs.readSync(this.fd, b, 0, n, pos); return b; }
  #blobText(o) { return this.blob.toString('utf8', o, this.blob.indexOf(0, o)); }
  #string(o) { const b = this.#read(this.text + o, 512), e = b.indexOf(0); return b.toString('utf8', 0, e < 0 ? 512 : e); }
  fields(struct) { const s = this.structs[struct]; return [...(s.parent === 0xffffffff ? [] : this.fields(s.parent)), ...this.props.slice(s.first, s.first + s.count)]; }
  /** Fiche → objet simple. Les pointeurs sont suivis jusqu'à `depth`, les références restent des GUID. */
  read(rec, depth = 3) { return this.#struct(rec.struct, this.#read(this.structs[rec.struct].data + rec.variant * this.structs[rec.struct].size, this.structs[rec.struct].size), { p: 0 }, depth); }
  #struct(index, b, c, depth) {
    const out = {};
    for (const f of this.fields(index)) out[f.name] = f.array ? this.#array(f, b.readUInt32LE((c.p += 8) - 8), b.readUInt32LE(c.p - 4), depth) : this.#value(f, b, c, depth);
    return out;
  }
  #array(f, count, first, depth) {
    if (depth <= 0 || !count) return [];
    const list = [], s = this.structs[f.struct], k = DataForge.#TYPES[f.type];
    const step = f.type === 0x10 ? s.size : this.size[k], start = (f.type === 0x10 ? s.data : this.at[k]) + first * step, b = this.#read(start, count * step);
    for (let i = 0; i < count; i++) list.push(f.type === 0x10 ? this.#struct(f.struct, b, { p: i * step }, depth - 1) : this.#value(f, b, { p: i * step }, depth - 1));
    return list;
  }
  #value(f, b, c, depth) {
    if (f.type === 0x10) return this.#struct(f.struct, b, c, depth);
    const k = DataForge.#TYPES[f.type], p = c.p;
    if (!k) throw new Error(`unknown DataForge type ${f.type} (${f.name})`);
    c.p += this.size[k];
    switch (k) {
      case 'bool': return b[p] !== 0;
      case 'i8': return b.readInt8(p); case 'i16': return b.readInt16LE(p); case 'i32': return b.readInt32LE(p); case 'i64': return Number(b.readBigInt64LE(p));
      case 'u8': return b[p]; case 'u16': return b.readUInt16LE(p); case 'u32': return b.readUInt32LE(p); case 'u64': return Number(b.readBigUInt64LE(p));
      case 'f32': return b.readFloatLE(p); case 'f64': return b.readDoubleLE(p); case 'guid': return guidAt(b, p); case 'ref': return guidAt(b, p + 4);
      case 'str': case 'loc': case 'enum': return this.#string(b.readUInt32LE(p));
      default: {
        const s = b.readUInt32LE(p), v = b.readUInt32LE(p + 4);
        if (s === 0xffffffff || k === 'weak' || depth <= 0) return null;
        const d = this.structs[s];
        return { __type: d.name, ...this.#struct(s, this.#read(d.data + v * d.size, d.size), { p: 0 }, depth - 1) };
      }
    }
  }
  close() { fs.closeSync(this.fd); }
}
