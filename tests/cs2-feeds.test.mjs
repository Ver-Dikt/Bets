import test from 'node:test';
import assert from 'node:assert/strict';
import {exchangeLines,attachExchange,dustDetail,dustDirectBo1,dustList,dustEvidence} from '../src/cs2-feeds.mjs';
import {adjustOpponents} from '../scripts/journal.mjs';
import {parseAgenda} from '../src/esportagenda.mjs';
import {sameTeams} from '../src/team-names.mjs';

const at=Date.parse('2026-12-12T10:00:00Z'),iso=t=>new Date(t).toISOString();
const slug='cs2-alpha-beta-2026-12-12';
const market={slug,sportsMarketType:'moneyline',closed:false,acceptingOrders:true,
 outcomes:'["Beta","Alpha"]',bestBid:.4,bestAsk:.5,updatedAt:iso(at)};
const event={slug,title:'Counter-Strike: Alpha vs Beta (BO3) - Test',startTime:iso(at+3600000),markets:[market]};
test('exchange asks are aligned twice and never become bookmaker lines',()=>{
 const lines=exchangeLines([event],at);
 assert.deepEqual(lines[0].quote.odds,[1/.6,2]);
 const fixture={...lines[0],a:'Beta',b:'Alpha'};
 const [row]=attachExchange([fixture],lines);
 assert.deepEqual(row.exchange.odds,[2,1/.6]);
 assert.equal(row.bookPrice,undefined);
 assert.ok(attachExchange([fixture,fixture],lines).every(x=>!x.exchange));
 for(const change of [{closed:true},{sportsMarketType:'child_moneyline'},{bestAsk:.3},{updatedAt:iso(at-900000)},{updatedAt:iso(at+10)},{outcomes:'["Alpha","Gamma"]'}])
  assert.deepEqual(exchangeLines([{...event,markets:[{...market,...change}]}],at),[]);
});
test('opponent strength correction is symmetric and never changes missing evidence',()=>{
 for(const w of [.15,.65]){
  assert.ok(Math.abs(adjustOpponents(.7,.4,w)+adjustOpponents(.3,-.4,w)-1)<1e-12);
  assert.equal(adjustOpponents(.7,null,w),.7);
  assert.ok(adjustOpponents(.7,.4,w)>.7);
 }
});
const names=['Alpha','Beta'];
const header='<div class="match text-ellipsis team-1-won" data-item-entry-time="'+(at-3600000)+'"><a href="/matches/123/alpha-vs-beta" class="match-time-info">';
const list=header+names.map((n,i)=>'<div class="match-team-name text-ellipsis">'+n+'</div><a class="match-team match-result team-'+(i+1)+'">'+(i?0:2)+'</a>').join('');
const teams=names.map(n=>'<div class="lineup-team-name text-ellipsis">'+n+'</div>'+[1,2,3,4,5].map(i=>'<div class="lineup-player-nickname text-ellipsis">'+n+i+'</div>').join('')).join('');
const maps=['Nuke','Mirage'].map(n=>'<div class="map-container-map-name">'+n+'</div><div class="map-container-score-left">13</div><div class="map-container-score-right">7</div>').join('');
test('Dust2 checks winner, five players per side and all played maps before linking outcomes',async()=>{
 const finals=dustList(list,true,at);
 assert.equal(finals.length,1);
 assert.equal(dustList(list.replace('team-1-won','team-2-won'),true,at).length,0);
 assert.equal(dustDetail(teams+maps,finals[0]).maps.length,2);
 for(const body of [teams+maps.replace('13','10'),teams.replace('Beta5','Alpha1')+maps,teams+maps+' forfeit'])
  assert.equal(dustDetail(body,finals[0]),null);
 const record={game:'cs2',a:'Beta',b:'Alpha',kickoff:iso(at-3600000),createdAt:iso(at-4000000),fixtureId:'oddslink-cs2-x',format:null};
 const check=tracked=>dustEvidence({schedule:[],finals},[],tracked,null,at,async()=>teams+maps);
 assert.equal((await check([record])).reviewed[0].winner,'Alpha');
 assert.equal((await check([record,record])).reviewed.length,0);
 assert.equal((await check([{...record,format:'Bo5'}])).reviewed.length,0);
});
test('Singapore Major alias is tournament-specific and placeholders are skipped',()=>{
 const page=(name,title)=>'<script type="application/ld+json">'+JSON.stringify({'@graph':[{'@type':'WebPage'},
  {'@type':'SportsEvent',url:'https://www.esportagenda.com/match/123',sport:'Counter-Strike 2',eventStatus:'https://schema.org/EventScheduled',
   startDate:iso(at+100000),competitor:[{name},{name:'FURIA'}],organizer:{name:title}}]})+'</script>';
 const parse=(name,title)=>parseAgenda(page(name,title),'cs2',iso(at));
 assert.equal(parse('TBD','Open').length,0);
 assert.equal(parse('THE ONE','Open')[0].a,'THE ONE');
 assert.equal(sameTeams(parse('THE ONE','PGL Major')[0],{game:'cs2',a:'1W',b:'Furia'}),1);
});

test('fresh opponent evidence and prestart checks append once even inside six hours',async()=>{
 const {updateJournal}=await import('../scripts/journal.mjs');
 const history=Array.from({length:24},(_,i)=>({id:'h'+i,discipline:'cs2',a:'Alpha',b:'Beta',winner:i%2?'Alpha':'Beta',
  date:new Date(Date.UTC(2026,9,i+1)).toISOString(),source:'archive'}));
 const fixture={id:'agenda-cs2-45',game:'cs2',a:'Alpha',b:'Beta',date:iso(at+3600000),status:'upcoming',format:'Bo3'};
 function step(before,minutes,gap){
  const time=iso(at+minutes*60000);
  const research=new Map([[fixture.id,{approved:true,selected:'lightGBM',version:'x',probabilities:{lightGBM:.56},evidence:{opponentGap:gap}}]]);
  return updateJournal(before,[{...fixture,fetchedAt:time}],history,[],time,{},{},research);
 }
 const first=step({schemaVersion:1,events:[]},0,.1);
 assert.equal(first.events[0].record.adjustment.primary,.56);
 const changed=step(first,5,-.4);
 assert.equal(changed.events.length,2);
 assert.ok(changed.events[1].record.control.probabilityA<.5);
 const last=step(changed,16,-.4);
 assert.equal(last.events.length,3);
 assert.deepEqual(step(last,20,-.4),last);
 assert.deepEqual(step(last,60,.5),last);
});

test('a later model cannot reverse a published fallback pick just by becoming available',async()=>{
 const {updateJournal}=await import('../scripts/journal.mjs');
 const history=Array.from({length:24},(_,i)=>({id:'s'+i,discipline:'cs2',a:'Alpha',b:'Beta',winner:'Alpha',
  date:new Date(Date.UTC(2026,9,i+1)).toISOString(),source:'archive'}));
 const fixture={id:'agenda-cs2-45',game:'cs2',a:'Alpha',b:'Beta',date:iso(at+3600000),status:'upcoming',format:'Bo3'};
 function step(before,minutes,p){
  const time=iso(at+minutes*60000);
  const research=p==null?new Map():new Map([[fixture.id,{approved:true,selected:'lightGBM',version:'x',probabilities:{lightGBM:p}}]]);
  return updateJournal(before,[{...fixture,fetchedAt:time}],history,[],time,{},{},research);
 }
 const empty={schemaVersion:1,events:[]};
 const first=step(empty,0,null);
 const p=first.events.at(-1).record;
 assert.ok(p.probability>=.55);
 const opposite=p.pick==='Alpha'?.3:.7;
 const next=step(first,5,opposite).events.at(-1).record;
 assert.equal(next.model,p.model);
 assert.equal(next.pick,p.pick);
 assert.equal(next.modelSwitchHeld,true);
 assert.equal(step(first,5,1-opposite).events.at(-1).record.model,'lightGBM@x');
 assert.equal(step(empty,5,opposite).events.at(-1).record.model,'lightGBM@x');
});

test('missing Dust2 Bo1 can settle from its exact page and never from a mismatched score or URL',async()=>{
 const sourceUrl='https://www.dust2.us/matches/123/alpha-vs-beta';
 const record={game:'cs2',a:'Alpha',b:'Beta',kickoff:iso(at-3600000),createdAt:iso(at-4000000),
  fixtureId:'dust-cs2-123',format:'Bo1',sourceUrl};
 const page='<div class="match-page-header">'+names.map(n=>'<div class="team-name-container text-ellipsis">'+n+'</div>').join('')+
  '<div class="match-page-header-day"><span class="time" data-date="'+(at-3600000)+'"></span></div>'+
  '<div class="match-page-header-time">13 - 7</div><div class="navigation-sub-tabs"><a href="/matches/123/alpha-vs-beta" class="tab active">'+
  teams+maps.replace(/<div class="map-container-map-name">Mirage.*$/,'');
 assert.equal(dustDirectBo1(page,record,at)?.winner,'Alpha');
 assert.equal(dustDirectBo1(page.replace('13 - 7','13 - 9'),record,at),null);
 assert.equal(dustDirectBo1(page+' forfeit',record,at),null);
 assert.equal(dustDirectBo1(page,{...record,sourceUrl:sourceUrl.replace('123','124')},at),null);
 const result=await dustEvidence({schedule:[],finals:[]},[],[record],null,at,async url=>{
  assert.equal(url,sourceUrl);return page;
 });
 assert.equal(result.reviewed[0]?.winner,'Alpha');
});
