import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {analyzeFixture} from '../src/analysis.mjs';
import {mergeArchive} from '../src/archive.mjs';
import {projectResearch} from '../src/research-inference.mjs';
import {researchArchive} from '../scripts/research-archive.mjs';

const read = async path => JSON.parse(await readFile(path, 'utf8'));
const date = '2026-12-01T14:15:00.000Z';
const cutoff = Date.parse(date) - 1000;
const tournament = 'Journey Winter 2026';
const fixtures = [
 {id:'bo3-134597',a:'Sangal',b:'PURE',providerIds:['36','23113']},
 {id:'bo3-134598',a:'Iberian Soul',b:'B8',providerIds:['19100','1539']}
].map(row=>({...row,game:'cs2',status:'upcoming',date,format:'Bo3',tournament}));
const finals = [
 {id:'cs-134595',a:'Sangal',b:'Iberian Soul',winner:'Iberian Soul',providerTeamIds:['36','19100'],wins:[0,2],finishedAt:'2026-12-01T12:41:57.000Z'},
 {id:'cs-134596',a:'B8',b:'PURE',winner:'B8',providerTeamIds:['1539','23113'],wins:[2,1],finishedAt:'2026-12-01T13:42:55.000Z'}
].map(row=>({...row,discipline:'cs2',kind:'series',date:'2026-12-01T11:00:00.000Z',format:'Bo3',source:'bo3.gg (unofficial)',tournament}));

test('Journey Winter Group B pre-kickoff retrospective replay', async()=>{
 const [archive,maps,bundle,report]=await Promise.all([
  read('data/private/matches.json').then(researchArchive),
  read('data/private/maps.json'),read('data/private/research-models.json'),read('data/private/report.json')
 ]);
 const earlyArchive={...archive,matches:archive.matches.filter(row=>!finals.some(final=>final.id===row.id))};
 const withFinals=mergeArchive(earlyArchive,finals).archive;
 for(const [scenario,history] of [['without-opening-finals',earlyArchive.matches],['opening-finals-known-at-finish',withFinals.matches]]){
  const research=projectResearch({...bundle,games:{cs2:bundle.games.cs2}},history,maps.matches,fixtures,cutoff);
  const rows=fixtures.map(fixture=>{
   const rating=analyzeFixture(fixture,history,'','',cutoff,null,report.games.cs2.calibration);
   const full=research.get(fixture.id);
   return {id:fixture.id,teams:[fixture.a,fixture.b],control:rating.result?.pa??null,
      controlStatus:rating.status,lightGBM:full?.probabilities.lightGBM??null,
      evidence:full?.evidence,version:full?.version};
  });
  assert.equal(rows.length,2);
  assert.ok(rows.every(row=>[row.control,row.lightGBM].some(Number.isFinite)));
  console.log('JOURNEY_REPLAY '+JSON.stringify({scenario,cutoff:new Date(cutoff).toISOString(),rows}));
 }
});
