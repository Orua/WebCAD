import test from 'node:test';
import assert from 'node:assert/strict';
import {runWorkbenchScript} from '../src/workbench/runtime.js';
import {sourceHash} from '../src/workbench/workbench-hash.js';
import {buildProvenanceRecord, resolveBodyProvenance} from '../src/workbench/provenance.js';
import {exportDefinitionPack, diffFieldDefinitions, upgradeInstanceParameters, validateDefinitionPack} from '../src/workbench/definition-pack.js';

const sample = `defineWorkbench({
  apiVersion:1,
  title:"t",
  fields(values,ui){return [ui.list("petals",{key:"id",fields:[ui.number("height_pct",{label:"h",unit:"%"})]})];},
  build(values, cad){
    for (const petal of values.petals||[]) {
      cad.output({key: String(petal.id), shape:cad.makeBSplineSolid({top:{},wall:{}})});
    }
  }
});
`;

test('cad.output stack maps to source range and stable petal parameter path', async () => {
  const values = {petals:[{id:1,parameters:{height_pct:100}},{id:2,parameters:{height_pct:102}}]};
  const {fields, outputs} = await runWorkbenchScript({source: sample, type: 'build', values});
  const out = outputs.map(({key, stack}) => buildProvenanceRecord({
    instanceId: 'wb1', outputKey: key, sourceHash: sourceHash(sample), source: sample, stack, fields, values,
  }));
  assert.equal(out.length, 2);
  assert.equal(out[0].sourceRange.start.line, out[1].sourceRange.start.line);
  assert.match(out[0].sourceRange.text, /cad\.output/);
  assert.equal(out[0].parameterPath.path, 'petals[id=1]');
  assert.equal(out[1].parameterPath.path, 'petals[id=2]');
  assert.equal(out[0].status, 'ok');
});

test('resolveBodyProvenance prefers outputKey disambiguation for shared ranges', async () => {
  const values = {petals:[{id:2,parameters:{height_pct:102}}]};
  const doc = {
    workbenches: {
      wb1: {
        workbenchId: 'wb1',
        title: 't',
        source: sample,
        sourceHash: sourceHash(sample),
        parameters: values,
        fields: (await runWorkbenchScript({source: sample, values})).fields,
        outputs: [
          {key: '1', featureId: 'wb1__1', provenance: {instanceId:'wb1', outputKey:'1', sourceHash: sourceHash(sample), sourceRange:{start:{line:7,column:7},end:{line:7,column:40},text:'cad.output(...)'}, parameterPath:{path:'petals[id=1]',fieldKey:'petals',itemKey:'id',itemId:'1'}, status:'ok'}},
          {key: '2', featureId: 'wb1__2', provenance: {instanceId:'wb1', outputKey:'2', sourceHash: sourceHash(sample), sourceRange:{start:{line:7,column:7},end:{line:7,column:40},text:'cad.output(...)'}, parameterPath:{path:'petals[id=2]',fieldKey:'petals',itemKey:'id',itemId:'2'}, status:'ok'}},
        ],
      },
    },
    features: [
      {id:'wb1__2', op:'jsWorkbenchSolid', params:{workbenchId:'wb1', outputKey:'2', provenance: null}},
    ],
  };
  const resolved = resolveBodyProvenance(doc, {bodyId: 'wb1__2'});
  assert.equal(resolved.status, 'ok');
  assert.equal(resolved.primary.outputKey, '2');
  assert.equal(resolved.primary.parameterPath.path, 'petals[id=2]');
});

test('definition pack export/import diff covers add rename unit and type conflict', () => {
  const pack = exportDefinitionPack({title:'t', source: sample, fields:[{type:'number', key:'height_pct', unit:'%'}], version:'1'});
  validateDefinitionPack(pack);
  const v2Fields = [
    {type:'number', key:'ridgeHeight', unit:'mm'},
    {type:'number', key:'oddTwistDeg', unit:'°', default:0},
  ];
  const diff = diffFieldDefinitions(pack.fields, v2Fields, {
    renameMap: {height_pct: 'ridgeHeight'},
    unitMapFrom: {height_pct: '%'},
    unitMapTo: {ridgeHeight: 'mm'},
  });
  assert.equal(diff.status, 'ok');
  assert.ok(diff.changes.some(c => c.kind === 'rename'));
  assert.ok(diff.changes.some(c => c.kind === 'add' && c.key === 'oddTwistDeg'));
  const conflict = diffFieldDefinitions(
    [{type:'number', key:'flag'}],
    [{type:'boolean', key:'flag'}],
  );
  assert.equal(conflict.status, 'needsMigration');
  const upgraded = upgradeInstanceParameters({height_pct: 102, petals:[{id:2, parameters:{height_pct:102}}]}, diff, {
    renameMap: {height_pct: 'ridgeHeight'},
    itemParameterKey: 'parameters',
  });
  assert.equal(upgraded.parameters.ridgeHeight, 102);
  assert.equal(upgraded.parameters.oddTwistDeg, 0);
});

test('resolveBodyProvenance works after features bake to import', () => {
  const doc = {
    workbenches: {
      wb1: {
        workbenchId: 'wb1',
        source: sample,
        sourceHash: sourceHash(sample),
        parameters: {petals:[{id:2}]},
        fields: [],
        outputs: [{
          key: '2',
          featureId: 'wb1__2',
          provenance: {
            instanceId: 'wb1',
            outputKey: '2',
            sourceHash: sourceHash(sample),
            sourceRange: {start:{line:7,column:7}, end:{line:7,column:40}, text:'cad.output(...)'},
            parameterPath: {path:'petals[id=2]', fieldKey:'petals', itemKey:'id', itemId:'2'},
            status: 'ok',
          },
        }],
      },
    },
    features: [{id:'wb1__2', op:'import', params:{}}],
  };
  const resolved = resolveBodyProvenance(doc, {bodyId: 'wb1__2'});
  assert.equal(resolved.status, 'ok');
  assert.equal(resolved.primary.outputKey, '2');
});

test('definition integrity binds field constraints and the library rejects same-version collisions',async()=>{
  const {saveDefinitionPack,readDefinitionPack}=await import('../src/workbench/service.js');
  const first=exportDefinitionPack({source:sample,title:'limited',fields:[{type:'number',key:'width',min:1,max:6}],definitionId:'limited',version:'1'});
  assert.throws(()=>validateDefinitionPack({...first,fields:[{type:'number',key:'width',min:1,max:30}]}),{code:'WORKBENCH_DEFINITION_HASH'});
  const doc={};
  saveDefinitionPack(doc,first);
  assert.equal(readDefinitionPack(doc,'limited','1').definitionHash,first.definitionHash);
  const collide=exportDefinitionPack({source:sample,title:'limited',fields:[{type:'number',key:'width',min:1,max:30}],definitionId:'limited',version:'1'});
  assert.throws(()=>saveDefinitionPack(doc,collide),{code:'WORKBENCH_DEFINITION_HASH'});
  assert.equal(readDefinitionPack(doc,'limited','1').fields[0].max,6);
});
