import {readFile} from 'node:fs/promises';
import {auditChallengers} from '../src/research-challenger.mjs';
const [file='data/public/journal.json',model='research-v1-46aa17d8f34f',at=new Date().toISOString()]=process.argv.slice(2);
const cutoff=Date.parse(at);
if(!Number.isFinite(cutoff))throw Error('Use an ISO timestamp for the cutoff.');
const j=JSON.parse(await readFile(file,'utf8'));
console.log(JSON.stringify(auditChallengers(j.events,model,cutoff),null,2));
