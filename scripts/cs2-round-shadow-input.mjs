import {readFile, writeFile} from 'node:fs/promises';
import {canonicalizeMatches} from '../src/identity.mjs';
import {projectFeatures, replayResearch, featureNames} from '../src/research.mjs';
import {cs2RoundForm} from '../src/cs2-round-form.mjs';
import {researchArchive} from './research-archive.mjs';

const read = async path => JSON.parse(await readFile(path,'utf8'));
const [archive, mapArchive, fixtureArchive] = await Promise.all([
 read('data/private/matches.json').then(researchArchive),read('data/private/maps.json'),read('data/public/fixtures.json')
]);
const at = Date.now();
const fixtures = fixtureArchive.fixtures.filter(f =>
 f.game==='cs2' && f.status==='upcoming' && Date.parse(f.date)>at &&
 f.providerIds?.length===2 && f.providerIds.every(id=>/^[1-9]\d*$/.test(String(id))));
const maps=mapArchive.matches;
const series=canonicalizeMatches(archive.matches.filter(row=>
 row.discipline==='cs2'&&row.kind==='series'&&row.resultKind!=='technical'));
const past=replayResearch(archive.matches,maps,'cs2');
const ratings=new Map(past.map(row=>[row.id,row.vector[featureNames.indexOf('dynamicElo')]]));
const projected=projectFeatures(archive.matches,maps,fixtures,'cs2',at);
const observedAt=new Date(at).toISOString();
const queries=fixtures.map(f=>({id:f.id,date:observedAt,a:'bo3:'+f.providerIds[0],b:'bo3:'+f.providerIds[1]}));
const margin=cs2RoundForm([...series,...queries],maps,ratings);
const rows=fixtures.flatMap(f=>{
 const features=projected.get(f.id);
 return features?.eligible?[{...features,id:f.id,a:f.a,b:f.b,kickoff:f.date,margin:margin.get(f.id)}]:[];
});
const history=past.map(row=>({...row,margin:margin.get(row.id)}));
await writeFile(process.argv[2],JSON.stringify({observedAt,games:{cs2:history},upcoming:rows})+'\n');
