// Extrait le schéma de télémétrie intégré à StarCitizen.exe (FileDescriptorProto sérialisés) et l'écrit en .proto.
// node server/extract-proto.js <StarCitizen.exe> [dossier de sortie]
// Les descripteurs gRPC/protobuf compilés dans l'exe commencent par le champ 1 (name) = "sc/game/telemetry/v1/xxx.proto".
import fs from 'node:fs';
import path from 'node:path';
import protobuf from 'protobufjs';
import descriptor from 'protobufjs/ext/descriptor/index.js';

const exe = process.argv[2];
const out = process.argv[3] ?? '.';
if (!exe) { console.error('usage : node server/extract-proto.js <StarCitizen.exe> [sortie]'); process.exit(1); }
const buf = fs.readFileSync(exe);
const FDP = descriptor.FileDescriptorProto;

const found = new Map();
const needle = Buffer.from('sc/game/telemetry/v1/');
for (let i = buf.indexOf(needle); i !== -1; i = buf.indexOf(needle, i + 1)) {
  const end = buf.indexOf(0x6f, i) ; // rapide : on vérifie le nom complet plus bas
  const m = buf.subarray(i, i + 80).toString('latin1').match(/^sc\/game\/telemetry\/v1\/[a-z_]+\.proto/);
  if (!m) continue;
  const name = m[0], len = name.length;
  if (buf[i - 2] !== 0x0a || buf[i - 1] !== len || found.has(name)) continue; // tag 1, longueur sur 1 octet
  const start = i - 2;
  // longueur inconnue : on lit les champs de premier niveau tant qu'ils sont valides pour un FileDescriptorProto
  // (n° 1–14, type de fil attendu : 2 = longueur, 0 = varint pour rien ici), puis on décode la tranche
  const WIRE = { 1: 2, 2: 2, 3: 2, 4: 2, 5: 2, 6: 2, 7: 2, 8: 2, 9: 2, 10: 0, 11: 0, 12: 2, 14: 0 };
  const varint = (p) => { let x = 0, sh = 0, b; do { b = buf[p++]; x += (b & 0x7f) * 2 ** sh; sh += 7; } while (b & 0x80 && sh < 50); return [x, p]; };
  let p = start;
  while (p < buf.length) {
    const [key, q] = varint(p), no = Math.floor(key / 8), wt = key % 8;
    if (WIRE[no] === undefined || WIRE[no] !== wt) break;
    if (wt === 2) { const [len, r] = varint(q); if (len > 1e6) break; p = r + len; } else { p = varint(q)[1]; }
  }
  let best = null;
  try { best = FDP.decode(buf.subarray(start, p)); if (best.name !== name) best = null; } catch { best = null; }
  if (best) { found.set(name, best); console.log(`${name} : ${FDP.encode(best).finish().length} octets, ${best.messageType.length} messages, ${best.enumType.length} enums`); }
  void end;
}
if (!found.size) { console.log('aucun descripteur trouvé'); process.exit(1); }

// reconstruction en texte .proto (lisible, suffisant pour protobufjs)
const LABEL = { 3: 'repeated ' };
const TYPE = { 1: 'double', 2: 'float', 3: 'int64', 4: 'uint64', 5: 'int32', 6: 'fixed64', 7: 'fixed32', 8: 'bool', 9: 'string', 12: 'bytes', 13: 'uint32', 15: 'sfixed32', 16: 'sfixed64', 17: 'sint32', 18: 'sint64' };
const enumText = (e, ind) => `${ind}enum ${e.name} {\n${e.value.map((v) => `${ind}  ${v.name} = ${v.number};`).join('\n')}\n${ind}}\n`;
function msgText(m, ind = '') {
  let s = `${ind}message ${m.name} {\n`;
  for (const e of m.enumType ?? []) s += enumText(e, ind + '  ');
  for (const n of m.nestedType ?? []) s += msgText(n, ind + '  ');
  const synth = new Set((m.field ?? []).filter((f) => f.proto3Optional).map((f) => f.oneofIndex));
  for (const f of m.field ?? []) {
    const t = f.typeName ? f.typeName.replace(/^\.sc\.game\.telemetry\.v1\./, '') : TYPE[f.type];
    const opt = f.proto3Optional ? 'optional ' : LABEL[f.label] ?? '';
    s += `${ind}  ${opt}${t} ${f.name} = ${f.number};\n`;
  }
  void synth;
  return s + `${ind}}\n`;
}
let text = '// Extrait de StarCitizen.exe par server/extract-proto.js — ne pas éditer à la main.\nsyntax = "proto3";\n\npackage sc.game.telemetry.v1;\n\n';
for (const d of found.values()) {
  for (const e of d.enumType ?? []) text += enumText(e, '') + '\n';
  for (const m of d.messageType ?? []) text += msgText(m) + '\n';
  for (const sv of d.service ?? []) {
    text += `service ${sv.name} {\n${sv.method.map((md) => `  rpc ${md.name} (${md.inputType.replace(/^\.sc\.game\.telemetry\.v1\./, '')}) returns (${md.serverStreaming ? 'stream ' : ''}${md.outputType.replace(/^\.sc\.game\.telemetry\.v1\./, '')});`).join('\n')}\n}\n\n`;
  }
}
const file = path.join(out, `sc_telemetry_v1.extracted.proto`);
fs.writeFileSync(file, text);
console.log('écrit :', file);
void protobuf;
