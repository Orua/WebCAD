import {LIMITS} from './limits.js';
// Shared public-page argument names. Binary payloads and native file handles
// remain host objects; they must not pass through a JSON geometry validator.
export const FILE_ARGUMENT_KEYS=Object.freeze(Object.fromEntries(Object.entries({
  capabilities:[],register:['name','data','mime'],new:['context','name','unsaved'],open:['context','resourceId','unsaved','units'],
  import:['context','resourceId','placement','idempotencyKey','units','projectMode','scale','replaceFeatureId','partIds'],inspectInsert:['context','resourceId'],save:['context','name','mode'],
  export:['context','format','ids','name'],reattach:['context','resourceId'],read:['resourceId','as'],download:['resourceId'],
  write:['resourceId','handle'],confirmWritten:['resourceId','size','sha256'],release:['resourceId'],
}).map(([key,value])=>[key,Object.freeze(value)])));
export const FILE_LIMITS=Object.freeze({maxBytes:LIMITS.transport.maxInputBytes,maxResources:32,maxTotalBytes:1024*1024*1024,ttlSeconds:1800});
export const FILE_TYPED_BYTE_BUDGETS=Object.freeze({step:256*1024*1024,stp:256*1024*1024,brep:256*1024*1024,brp:256*1024*1024,stl:256*1024*1024,mesh:768*1024*1024,webcad:1024*1024*1024,sculta:256*1024});
export const CONTEXTUAL_FILE_METHODS=Object.freeze(['new','open','import','inspectInsert','save','export','reattach']);
const commandErrors=['CAPABILITY_UNAVAILABLE','REVISION_CONFLICT','INSTANCE_MISMATCH','DOCUMENT_MISMATCH','UNSAVED_REPLACEMENT','FILE_COMMAND_FAILED','SIZE_LIMIT'];
const resourceErrors=['RESOURCE_EXPIRED','ASSET_INVALID'];
const generatedErrors=[...commandErrors,'ASSET_INVALID','NAME_INVALID','RESOURCE_LIMIT'];
export const FILE_ERROR_CODES=Object.freeze(Object.fromEntries(Object.entries({
  capabilities:[],register:['NAME_INVALID','ASSET_INVALID','SIZE_LIMIT','RESOURCE_LIMIT'],
  new:commandErrors,open:[...commandErrors,...resourceErrors,'FORMAT_UNSUPPORTED','MESH_UNITS_REQUIRED','SCULTA_SOURCE_INVALID','RECONSTRUCTION_GEOMETRY_FAILED','UNSAFE_LEGACY_REFERENCE'],
  import:[...commandErrors,...resourceErrors,'FORMAT_UNSUPPORTED','IDEMPOTENCY_KEY_REUSED','MESH_UNITS_REQUIRED','MESH_SOURCE_INVALID','MESH_ASSET_CORRUPT','MESH_DISPLAY_CAPACITY','SCULTA_SOURCE_INVALID','RECONSTRUCTION_GEOMETRY_FAILED','UNSAFE_LEGACY_REFERENCE','STALE_REFERENCE'],
  inspectInsert:[...commandErrors,...resourceErrors,'FORMAT_UNSUPPORTED','ARTIFACT_CORRUPT','SCULTA_SOURCE_INVALID','UNSAFE_LEGACY_REFERENCE'],
  save:[...generatedErrors,'HISTORY_INVALID','PROJECT_SNAPSHOT_UNAVAILABLE','PROJECT_ENCODING_FAILED','PROJECT_ENCODING_TIMEOUT','PROJECT_ENCODING_MESSAGE_ERROR','PROJECT_ENCODING_SEND_FAILED'],
  export:[...generatedErrors,'FORMAT_UNSUPPORTED','EXPORT_EMPTY_SELECTION','STALE_REFERENCE','GEOMETRY_INVALID','MESH_BREP_UNAVAILABLE',
    'MESH_FACETED_STEP_INVALID','MESH_STEP_SCHEMA_UNSUPPORTED','MESH_EXPORT_PRECISION','MESH_NONFINITE','MESH_CODEC_INVALID','MESH_INDEX_INVALID'],
  reattach:resourceErrors,read:['RESOURCE_EXPIRED'],download:[...resourceErrors,'CAPABILITY_UNAVAILABLE'],
  write:[...resourceErrors,'RESOURCE_BUSY','HANDLE_REQUIRED','PERMISSION_REQUIRED','HASH_MISMATCH','SAVE_CONFIRMATION_FAILED'],
  confirmWritten:[...resourceErrors,'HASH_MISMATCH','INSTANCE_MISMATCH','REVISION_CONFLICT','SAVE_CONFIRMATION_FAILED'],
  release:['RESOURCE_EXPIRED','RESOURCE_BUSY'],
}).map(([key,value])=>[key,Object.freeze([...new Set(['PARAM_SCHEMA_INVALID',...value])])])));

export function fileByteBudget(name){return FILE_TYPED_BYTE_BUDGETS[String(name).split('.').pop().toLowerCase()]??FILE_LIMITS.maxBytes;}
