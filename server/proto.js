// Loads sc_telemetry_v1.proto once, for the bridge (gRPC client), the mock game (gRPC server)
// and the /api/schema endpoint (field tree for the explorer page).
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import protobuf from 'protobufjs';

const here = path.dirname(fileURLToPath(import.meta.url));
export const PROTO_PATH = path.join(here, '..', 'proto', 'sc_telemetry_v1.proto');

// keepCase: field names exactly as CIG declares them (snake_case).
// defaults: proto3 leaves default values (0, false, "") out of the wire; filling them back means every
//           frame has every non-optional field. Fields declared `optional` stay absent when not sent,
//           which is meaningful (e.g. no `gear` = this vehicle has no landing gear).
// enums: String → "VEHICLE_MASTER_MODE_SCM" rather than 2.
export const LOADER_OPTIONS = {
  keepCase: true,
  longs: Number,
  enums: String,
  defaults: true,
  oneofs: false,
};

const definition = protoLoader.loadSync(PROTO_PATH, LOADER_OPTIONS);
const loaded = grpc.loadPackageDefinition(definition);
export const GameTelemetryService = loaded.sc.game.telemetry.v1.GameTelemetryService;

// ---- Schema tree (for documentation / explorer) ----------------------------------------------
const root = new protobuf.Root().loadSync(PROTO_PATH, { keepCase: true });
root.resolveAll();

function describeType(type, seen = new Set()) {
  if (type instanceof protobuf.Enum) {
    return { kind: 'enum', name: type.name, values: Object.keys(type.values) };
  }
  if (seen.has(type.fullName)) return { kind: 'message', name: type.name, recursive: true };
  const nextSeen = new Set(seen).add(type.fullName);
  return {
    kind: 'message',
    name: type.name,
    fields: type.fieldsArray.map((f) => ({
      name: f.name,
      id: f.id,
      repeated: f.repeated,
      optional: Boolean(f.options?.proto3_optional || f.proto3Optional || (f.partOf && f.partOf.name.startsWith('_'))),
      type: f.resolvedType ? describeType(f.resolvedType, nextSeen) : { kind: 'scalar', name: f.type },
    })),
  };
}

export function getSchema() {
  const service = root.lookupService('sc.game.telemetry.v1.GameTelemetryService');
  return {
    package: 'sc.game.telemetry.v1',
    service: 'GameTelemetryService',
    methods: Object.values(service.methods).map((m) => ({
      name: m.name,
      request: m.requestType,
      response: m.responseType,
      responseStream: Boolean(m.responseStream),
    })),
    frame: describeType(root.lookupType('sc.game.telemetry.v1.TelemetryStreamResponse')),
    triggerStatus: Object.keys(root.lookupEnum('sc.game.telemetry.v1.TriggerGameActionStatus').values),
  };
}
