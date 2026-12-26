import {contractError, validateSchema} from '../contracts/operation-schema.js';
import {WORKBENCH_API_VERSION} from './contracts.js';
import {readDefinitionPack} from './service.js';
import {sourceHash} from './workbench-hash.js';
import {checkWorkbenchProgram, WORKBENCH_MODEL_LIMITS} from './model-program.js';

const string = {type: 'string'};
const nullableString = {type: ['string', 'null']};
const sourceHashPattern = '^wbh1_[a-f0-9]{16}_[0-9]+$';
const sourcePosition = {
  type: 'object', additionalProperties: false, required: ['line', 'column'],
  properties: {line: {type: 'integer', minimum: 1}, column: {type: 'integer', minimum: 1}},
};
const provenanceSchema = {
  type: 'object', additionalProperties: false,
  required: ['instanceId', 'outputKey', 'sourceHash', 'status'],
  properties: {
    instanceId: string,
    outputKey: string,
    sourceHash: {type: 'string', pattern: sourceHashPattern},
    status: {enum: ['ok', 'missing', 'stale']},
    revision: nullableString,
    reason: nullableString,
    featureId: string,
    bodyId: string,
    parameterPath: {
      type: ['object', 'null'], additionalProperties: false,
      properties: {fieldKey: nullableString, itemKey: nullableString, itemId: nullableString, path: nullableString},
    },
    sourceRange: {
      type: ['object', 'null'], additionalProperties: false, required: ['start', 'end'],
      properties: {start: sourcePosition, end: sourcePosition, text: string},
    },
  },
};

function plainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value));
}

function ownValue(map, key) {
  return typeof key === 'string' && plainObject(map) && Object.hasOwn(map, key) ? map[key] : undefined;
}

function invalid(path, message) {
  contractError('HISTORY_INVALID', path, message);
}

function verifySource(workbench, path, field, hashField) {
  const source = workbench[field], hash = workbench[hashField];
  if (typeof source !== 'string' || !source.trim() || hash !== sourceHash(source)) {
    invalid(path + '.' + hashField, '工作台源码与保存的版本指纹不一致。');
  }
}

function verifyDefinition(document, workbench, path) {
  const {definitionId, definitionVersion, definitionSourceHash} = workbench;
  if ([definitionId, definitionVersion, definitionSourceHash].every(value => value === undefined)) return;
  const entry = ownValue(document.workbenchDefinitions, definitionId);
  const version = ownValue(entry?.versions, definitionVersion);
  const versionPath = path + '.definitionVersion';
  if (typeof definitionId !== 'string' || typeof definitionVersion !== 'string' ||
      entry?.definitionId !== definitionId || version?.version !== definitionVersion) {
    invalid(versionPath, '工作台关联的不可变定义版本缺失或不一致。');
  }
  let definition;
  try {
    definition = readDefinitionPack(document, definitionId, definitionVersion);
  } catch (error) {
    error.path ??= versionPath;
    throw error;
  }
  if (definitionSourceHash !== definition.sourceHash || version.sourceHash !== definition.sourceHash) {
    invalid(path + '.definitionSourceHash', '工作台关联定义的源码指纹不一致。');
  }
}

function verifyProvenance(value, workbench, feature, path) {
  validateSchema(provenanceSchema, value, path);
  if (value.instanceId !== workbench.workbenchId || value.outputKey !== feature.params.outputKey ||
      (value.featureId !== undefined && value.featureId !== feature.id) ||
      (value.bodyId !== undefined && value.bodyId !== feature.id) ||
      (value.revision != null && value.revision !== value.sourceHash)) {
    invalid(path, '输出源码定位与工作台、特征或版本不一致。');
  }
}

// The editable document stores source-location metadata alongside a replayable
// solid recipe. Public modeling requests continue to use the operation schema.
export function createPersistedWorkbenchValidation(document) {
  const checkedWorkbenches = new Map();
  const nodeCounts = new Map();
  return feature => {
    const params = feature.params;
    if (!plainObject(params)) return params;
    const recipe = {...params};
    if (recipe.color === undefined) delete recipe.color;
    if (recipe.placement === undefined) delete recipe.placement;
    delete recipe.provenance;

    const {workbenchId, outputKey, provenance} = params;
    // Both the page normalizer and the file validator call this before replay.
    // Never let a compiled checkpoint hide a foreign or mixed input recipe.
    const program = Object.hasOwn(recipe, 'program');
    if (program && ['top', 'wall', 'placement', 'mirror'].some(key => Object.hasOwn(recipe, key))) {
      invalid('params.program', '工作台输出不能同时使用程序和样条配方。');
    }
    const inputs = program ? checkWorkbenchProgram(recipe.program) : [];
    if (!Array.isArray(feature.refs) || inputs.length !== feature.refs.length ||
        inputs.some((id, i) => id !== feature.refs[i])) {
      invalid('refs', '工作台配方来源与历史引用不一致。');
    }
    if (program) {
      const count = (nodeCounts.get(workbenchId) || 0) + recipe.program.nodes.length;
      if (count > WORKBENCH_MODEL_LIMITS.totalNodes) invalid('params.program', '工作台建模步骤超出容量。');
      nodeCounts.set(workbenchId, count);
    }
    const workbench = ownValue(document.workbenches, workbenchId);
    if (workbench === undefined && provenance === undefined) return recipe;
    if (!plainObject(workbench) || workbench.workbenchId !== workbenchId || !Array.isArray(workbench.outputs)) {
      invalid('params.workbenchId', '工作台输出未关联有效的原始工作台。');
    }
    const path = 'workbenches.' + workbenchId;
    if (!checkedWorkbenches.has(workbenchId)) {
      if (workbench.apiVersion !== undefined && workbench.apiVersion !== WORKBENCH_API_VERSION) {
        invalid(path + '.apiVersion', '工程中的脚本工作台 API 版本不受支持。');
      }
      verifySource(workbench, path, 'source', 'sourceHash');
      if (workbench.draftSource !== undefined || workbench.draftSourceHash !== undefined) {
        verifySource(workbench, path, 'draftSource', 'draftSourceHash');
      }
      verifyDefinition(document, workbench, path);

      const outputs = new Map(), featureIds = new Set();
      for (const output of workbench.outputs) {
        if (!plainObject(output) || typeof output.key !== 'string' || typeof output.featureId !== 'string' ||
            outputs.has(output.key) || featureIds.has(output.featureId)) {
          invalid(path + '.outputs', '工作台输出记录无效或重复。');
        }
        outputs.set(output.key, output);
        featureIds.add(output.featureId);
      }
      checkedWorkbenches.set(workbenchId, outputs);
    }

    const output = checkedWorkbenches.get(workbenchId).get(outputKey);
    if (output?.featureId !== feature.id) {
      invalid('params.outputKey', '工程特征与工作台输出配方不一致。');
    }
    const stored = output.provenance;
    for (const [field, expected] of [['inputIds', inputs], ['replaceInputs', recipe.program?.replaceInputs ?? []]]) {
      if (Object.hasOwn(output, field) && JSON.stringify(output[field]) !== JSON.stringify(expected)) {
        invalid(path + '.outputs.' + field, '保存的工作台输出与配方来源不一致。');
      }
    }
    if (stored != null) verifyProvenance(stored, workbench, feature, path + '.outputs.provenance');
    if (provenance !== undefined) {
      verifyProvenance(provenance, workbench, feature, 'params.provenance');
      if (stored?.sourceHash !== provenance.sourceHash) {
        invalid('params.provenance.sourceHash', '工程特征与工作台输出使用了不同的源码指纹。');
      }
    }
    if (stored != null && stored.sourceHash !== workbench.sourceHash && stored.sourceHash !== workbench.draftSourceHash) {
      // Replacing a draft after recomputing source locations leaves a stale
      // historical marker. No source range from that marker is treated as current.
      if (stored.status !== 'stale' || stored.reason !== 'SOURCE_REWRITTEN' ||
          stored.sourceHash !== workbench.provenanceRevision) {
        invalid(path + '.outputs.provenance.sourceHash', '工作台输出引用了未知的源码版本。');
      }
    }
    return recipe;
  };
}
