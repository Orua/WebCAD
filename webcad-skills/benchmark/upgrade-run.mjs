import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {appendFile,mkdir,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {launchDeliveryBrowser,openDeliveryPage} from '../../scripts/agent-delivery-browser.mjs';
import {upgradeCases} from './input/upgrade-cases.mjs';
import {exportUpgradeCase,modelUpgradeCase,openArtifact,state} from './adapters/upgrade-page.mjs';
import {sha256} from './runner.mjs';

const tool = fileURLToPath(new URL('./oracle/upgrade-check.py',import.meta.url));
const execute=promisify(execFile);
export function deliveryGeometryComparison(caseInput, pageMeasurement, oracle) {
  const bounds=pageMeasurement.bounds;
  const expected=oracle.exact.bounds;
  const axes=['X','Y','Z'];
  const boundDifferenceMm=Math.max(...['min','max'].flatMap(side=>axes.map((axis,i)=>Math.abs(bounds[side][i]-expected[side+axis]))));
  const volumeDifference=caseInput.target.solidCount ? Math.abs(pageMeasurement.volume-oracle.exact.volumeMm3)/oracle.exact.volumeMm3 : null;
  return {boundDifferenceMm,volumeDifference, pass:boundDifferenceMm<.01&&(volumeDifference===null||volumeDifference<1e-5)};
}

// Mirror the v2 frame oracle's required evidence. The runner validates the
// witness itself before accepting its reported decision.
const frameMeasurements = {
  frameEnvelope: {target:[35,25], samples:2, positions:2, unit:'mm', tolerance:.05},
  frameWidth: {target:4, samples:4, positions:4, unit:'mm', tolerance:.05},
  frameThickness: {target:4, samples:4, positions:4, unit:'mm', tolerance:.05},
  holeDiameter: {target:1.2, positions:1, unit:'mm', tolerance:2e-5, strict:true},
  holeAxis: {target:0, positions:1, unit:'deg', tolerance:.001},
  holeCenter: {target:[0,10.5], samples:2, positions:1, unit:'mm', tolerance:.05},
  holeThrough: {target:0, samples:9, positions:9, unit:'intersections', tolerance:0},
  holeSurroundingMaterial: {target:1, samples:8, positions:8, unit:'occupied', tolerance:0},
};

function verifiedMeasurement(measurement, rule) {
  if (measurement?.pass !== true || measurement.unit !== rule.unit ||
      measurement.tolerance !== rule.tolerance || !Array.isArray(measurement.positions) ||
      measurement.positions.length !== rule.positions ||
      !measurement.positions.every(position => position != null)) return false;
  const {actual,target,maxDeviation} = measurement;
  if (Array.isArray(rule.target)) {
    if (!Array.isArray(target) || target.length !== rule.target.length ||
        !rule.target.every((value,index) => target[index] === value)) return false;
  } else if (target !== rule.target) return false;
  if (rule.samples !== undefined) {
    if (!Array.isArray(actual) || actual.length !== rule.samples) return false;
  } else if (!Number.isFinite(actual)) return false;
  const values = rule.samples === undefined ? [actual] : Array.from(actual);
  if (!values.every(Number.isFinite)) return false;
  const deviation = Math.max(...values.map((value,index) =>
    Math.abs(value - (Array.isArray(rule.target) ? rule.target[index] : rule.target))));
  return Number.isFinite(maxDeviation) && maxDeviation >= 0 &&
    Math.abs(deviation-maxDeviation) <= 1e-10 &&
    (rule.strict ? deviation < rule.tolerance && maxDeviation < rule.tolerance :
      deviation <= rule.tolerance && maxDeviation <= rule.tolerance);
}

export function deliveryOraclePassed(caseId, oracle) {
  if (oracle?.status !== 'PASS' || !oracle.exact || !oracle.checks ||
      ['valid','closed','solidCount','envelope'].some(key => oracle.checks[key] !== true) ||
      Object.values(oracle.checks).some(value => value !== true)) return false;
  if (caseId !== 'frame') return true;
  const dimensions = oracle.exact.deliveryDimensions;
  return dimensions?.version === 2 &&
    ['throughHole','oneBore','originalOpening'].every(key => oracle.checks[key] === true) &&
    Object.entries(frameMeasurements).every(([key,rule]) =>
      oracle.checks[key] === true && verifiedMeasurement(dimensions.measurements?.[key], rule));
}

export async function runUpgradeBenchmark({sourceFiles,caseIds,url,output,decisionFile,python,expectedBuild}) {
  const decisions=JSON.parse(await readFile(decisionFile,'utf8'));
  assert.equal(decisions.suiteVersion,1);
  assert.ok(['current-codex-session','framework-selftest'].includes(decisions.source));
  assert.ok(python&&expectedBuild,'Use a pinned candidate build and an explicit independent STEP reader');
  await mkdir(output,{recursive:true});
  let browser,cold;
  const reports=[];
  try {
    browser=await launchDeliveryBrowser();
    cold=await launchDeliveryBrowser();
    for (const caseId of caseIds) {
      const caseInput=upgradeCases.find(item=>item.id===caseId);
      assert.ok(caseInput,`Unknown workflow ${caseId}`);
      const decision=decisions.cases[caseId];
      assert.ok(decision,`No modeling decision for ${caseId}`);
      const caseOutput=join(output,caseId);
      await mkdir(caseOutput,{recursive:true});
      const fixture=await openDeliveryPage(browser,url);
      const info=await fixture.api.info();
      assert.equal(info.buildId,expectedBuild);
      const report={caseInput,inputHash:sha256(caseInput),decisionHash:sha256(decision),decisionSource:decisions.source,
        reportedModel:decisions.source==='current-codex-session'?decisions.model:null,buildId:info.buildId,startedAt:new Date().toISOString()};
      await writeFile(join(caseOutput,'task.json'),JSON.stringify({caseInput,decision},null,2));
      const observe=event=>appendFile(join(caseOutput,'receipts.ndjson'),JSON.stringify(event)+'\n');
      try {
        const model=await modelUpgradeCase({fixture,caseInput,decision,source:sourceFiles[caseInput.source?.argument],output:caseOutput,observe});
        report.operationalChecks=model.notes;
        report.delivery=await exportUpgradeCase({fixture,caseInput,model,output:caseOutput,readback:async ({artifacts,measurement,reference})=>{
          const oracleArgs=[tool,caseId,artifacts[2].written.path,reference?.path??''];
          if(caseId==='moon') oracleArgs.push(JSON.stringify(model.notes.moon.worst.pointMm));
          const {stdout}=await execute(python,oracleArgs,{timeout:120000});
          const oracle=JSON.parse(stdout);
          const comparison=deliveryGeometryComparison(caseInput,measurement.exact,oracle);
          if(caseId==='moon') {
            const marked=model.notes.moon.worst;
            const independent=oracle.exact.seams.worst;
            const separationMm=Math.hypot(...marked.pointMm.map((value,i)=>value-independent.pointMm[i]));
            comparison.marker={separationMm, angleDifferenceDeg:Math.abs(marked.angleDeg-independent.angleDeg),
              worstPhysicalEdgeDistanceMm:oracle.exact.seams.markerToWorstEdgeMm};
          }
          const projects=[];
          for (const item of artifacts.slice(0,2)) {
            const reopened=await openDeliveryPage(cold,url);
            try {
              const opened=await openArtifact(reopened,item.descriptor.name,await readFile(item.written.path));
              const current=await state(reopened.api);
              assert.notEqual(current.context.documentInstanceId,model.current.context.documentInstanceId);
              assert.ok(current.bodies.some(body=>body.id===model.finalId));
              const measured=await reopened.api.measure({context:current.requestContext,bodyId:model.finalId});
              const geometry=deliveryGeometryComparison(caseInput,measured,oracle);
              assert.equal(measured.status,'read',JSON.stringify(measured));
              assert.equal(geometry.pass,true,JSON.stringify(geometry));
              const operations=current.features.map(feature=>feature.op);
              if (item.kind==='editable') assert.deepEqual(operations,model.current.features.map(feature=>feature.op));
              if (item.kind==='final') assert.ok(operations.every(op=>op==='import'));
              projects.push({kind:item.kind,instanceId:current.context.documentInstanceId,opened:opened.status,geometry,operations});
            } finally {await reopened.close();}
          }
          return {status:deliveryOraclePassed(caseId,oracle)&&comparison.pass?'PASS':'FAIL',oracle,comparison,projects};
        }});
        report.status=report.delivery.status==='delivered'?'PASS':'FAIL';
      } catch (error) {
        report.status='FAIL';
        report.error={message:error.message,code:error.code,stack:error.stack};
        await fixture.page.screenshot({path:join(caseOutput,'failure.png')}).catch(()=>{});
      } finally {
        await fixture.close();
        await writeFile(join(caseOutput,'report.json'),JSON.stringify(report,null,2));
      }
      reports.push({id:caseId,status:report.status,error:report.error?.message});
      console.log(JSON.stringify(reports.at(-1)));
    }
  } finally {await cold?.close();await browser?.close();}
  await writeFile(join(output,'summary.json'),JSON.stringify({reports,expectedBuild,decisionSource:decisions.source},null,2));
  return reports;
}

if (process.argv[1] && fileURLToPath(import.meta.url).toLowerCase()===process.argv[1].toLowerCase()) {
  const env=process.env;
  const reports=await runUpgradeBenchmark({caseIds:process.argv.slice(2).length?process.argv.slice(2):upgradeCases.map(item=>item.id),url:env.WEBCAD_TEST_URL??'http://127.0.0.1:18678/',output:env.WEBCAD_DELIVERY_OUTPUT,decisionFile:env.WEBCAD_DELIVERY_MODEL_DECISIONS,
    expectedBuild:env.WEBCAD_DELIVERY_EXPECTED_BUILD,python:env.WEBCAD_ORACLE_PYTHON,sourceFiles:{rectangleSource:env.WEBCAD_DELIVERY_RECTANGLE_SOURCE,fairSource:env.WEBCAD_DELIVERY_FAIR_SOURCE}});
  if(reports.some(report=>report.status!=='PASS')) process.exitCode=1;
}
