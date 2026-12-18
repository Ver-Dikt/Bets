import {seriesUpdate} from './live.mjs';
import {polymarketSeriesURL,refreshPolymarketStatus} from './polymarket-live.mjs';
import {dailyRows,dailyWinnerBuckets,pairedFixedWindow,plusOneHalfMapOutcome,tally,reviewPeriod,totalTally,errorReview,
 confidenceBreakdown,verifiedForecastRows,forecastPrice,pricedResults,comparePublishedCs2Prices,compareCs2Market,compareCs2Blend,compareCs2Live,
 inPlayFixtures,completedToday,compareScheduleStart,todaysSchedule,agreedCs2Pick,hasConfirmedCs2Format,distinctScheduleCards,publishedWinnerPick,hasPublishedTotalPick,compareCs2Forecast,cs2ComparisonResults,cs2ReservePick,cs2CoverageResults,replayDailySelection,pariScreenshotSelections,todayWatchlist,newestSchedule,losingStreaks,newerCs2Journal} from './daily.mjs';
import {analyzeFixture,probabilitySteps} from './analysis.mjs';
const modelNames={lightGBM:'Лайв',legacy:'Контролька'};
const $=id=>document.getElementById(id);
const el=(tag,cls='',text=null)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==null)n.textContent=String(text);return n};
const moscow='Europe/Moscow';
const dayFmt=new Intl.DateTimeFormat('sv-SE',{timeZone:moscow,year:'numeric',month:'2-digit',day:'2-digit'});
const clockFmt=new Intl.DateTimeFormat('ru-RU',{hour:'2-digit',minute:'2-digit',timeZone:moscow});
const dateFmt=new Intl.DateTimeFormat('ru-RU',{timeZone:moscow,day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
const shortTime=x=>Number.isFinite(Date.parse(x))?dateFmt.format(new Date(x)):'Время неизвестно';
const dateLong=x=>Number.isFinite(Date.parse(x))?new Intl.DateTimeFormat('ru-RU',{timeZone:moscow,day:'numeric',month:'long',year:'numeric',hour:'2-digit',minute:'2-digit'}).format(new Date(x)):'Время неизвестно';
const pct=x=>typeof x==='number'&&Number.isFinite(x)?(x*100).toFixed(1)+'%':'—';
const asNum=x=>x==null?'—':Number(x).toFixed(1);
let matches=[],fixtures=[],journal=[],pariScreenshots=[],report=null,research=null,mapInsights=null,filters={view:(['#brief','#daily'].includes(location.hash)||new URLSearchParams(location.search).has('selection'))?'daily':'today',period:'today',confidence:'all'},selected=null,expanded=false,loading=false,fixtureStatus=null;
const assessments=new Map();
const published=new Map();
let playing=[],finished=[],scheduleResults=[];
const ratingModelHelp='Рассчитывает шансы по рейтингу силы, форме и очным встречам. При наличии данных учитывает карты и состав.';
const comparisonLabels={agreement:'Обе модели за одну команду от 55%',weak:'Хотя бы одна модель ниже 55%',different:'Модели выбрали разные команды'};
const modelFavorite=choice=>choice.team?choice.team+' · '+pct(choice.probability):'Равные шансы · 50%';
function forecastFor(fixture){
 if(!hasConfirmedCs2Format(fixture.format))return;
 const forecast=published.get(fixture.id);
 if(forecast?.kickoff===(fixture.forecastKickoff??fixture.date)&&forecast.a===fixture.a&&forecast.b===fixture.b&&forecast.format===fixture.format&&
    forecast.probabilityBasis!=='map')return forecast;
}

function forecastSkip(fixture){
 return journal.findLast(e=>e.type==='skip'&&e.fixtureId===fixture.id&&e.a===fixture.a&&e.b===fixture.b&&
  e.format===fixture.format&&e.kickoff===(fixture.forecastKickoff??fixture.date));
}

function assessment(fixture) {
 if(Date.parse(fixture.date)<=Date.now())return {status:'live'};
 if(!assessments.has(fixture.id)){
  let value;
  try{value=analyzeFixture(fixture,matches,'','',Date.now(),mapInsights?.insights?.[fixture.id],report?.games?.[fixture.game]?.calibration)}
  catch{value={status:'identity-conflict'}}
  assessments.set(fixture.id,value);
 }
 return assessments.get(fixture.id);
}
const errorBlock=(title,sub)=>{const root=el('div','empty');root.append(el('strong','',title));if(sub){root.append(el('p','',sub))}return root};
function sourceText(){
 const sources=fixtureStatus?.sources;
 const backup=sources?.['dust-schedule']?.ok||sources?.['oddslink-events']?.ok||sources?.['agenda-cs2']?.ok||sources?.['polymarket-fixtures']?.ok;
 const source=sources?.cs2;
 if(!source)return 'CS2: данные не получены';
 return source.ok?'CS2: '+source.fixtures+' матчей · снимок':backup?'CS2: резервное расписание':'CS2: источник недоступен';
}
function activeFixtures(){
 const now=Date.now(), tomorrow=dayFmt.format(now+86400000);
 const upcoming=fixtures.filter(f=>f.status==='upcoming'&&Date.parse(f.date)>now&&
  (filters.period==='all'||dayFmt.format(new Date(f.date))===tomorrow));
 const pool=filters.period==='live'?playing:filters.period==='today'?todaysSchedule(fixtures,playing,finished,now):upcoming;
 const query=$('team-search').value.trim().toLocaleLowerCase();
 return distinctScheduleCards(pool).filter(f=>!query||[f.a,f.b,f.tournament].some(name=>name?.toLocaleLowerCase().includes(query)))
  .filter(f=>filters.confidence==='all'||(filters.confidence==='agreed'
   ?Boolean(agreedCs2Pick(forecastFor(f))):Boolean(publishedWinnerPick(forecastFor(f)))))
  .sort(compareScheduleStart);
}
const isCompleted=f=>f.status==='finished'||f.status==='technical';
function badge(text,cls=''){return el('span','tag'+(cls?' '+cls:''),text)}
function renderSources(){
 $('cs2-source').textContent=sourceText();
 const root=$('source-warning');root.replaceChildren();
 if(!fixtureStatus){root.append(el('div','source-warning','Нет опубликованного снимка расписания. Придумывать матчи нельзя.'));return}
 if(fixtureStatus.sources?.cs2?.ok===false)root.append(el('div','source-warning','Расписание CS2 может быть неполным.'));
 const byDate=fixtureStatus.sources?.['cs2-results'];
 if(byDate?.ok===false){
  const last=byDate.lastSuccessAt;
  const agenda=fixtureStatus.sources?.['agenda-results'];
  const available=agenda?.available??agenda?.results;
  const fallback=Number.isInteger(available)&&available>0?' Esport Agenda: '+available+' недавних итогов.':'';
  root.append(el('div','source-warning','Дневная выгрузка результатов bo3.gg недоступна. Счётчик может быть неполным.'+fallback+
   (last?' Последняя загрузка bo3.gg · '+shortTime(last):'')));
 }
 const now=Date.now();
 const upcoming=fixtures.filter(f=>f.status==='upcoming'&&Date.parse(f.date)>now);
 const priced=upcoming.filter(f=>[f.bookPrice,f.pari].some(board=>board?.mode==='feed'&&Date.parse(board.freshUntil)>now));
 const details=el('details');
 details.append(el('summary','','Свежая линия · '+priced.length+' из '+upcoming.length+' предстоящих серий'));
 for(const key of ['dust-schedule','dust-lineups','dust-results','exchange','agenda-cs2','pari','oddslink','oddslink-events','oddslink-scores','polymarket-fixtures','polymarket-results','agenda-results','reviewed-schedule','apiSport','cs2-results']){
  const status=fixtureStatus.sources?.[key];
  if(status)details.append(paragraph('muted',(status.source??key)+' · '+shortTime(status.checkedAt)+' · '+
   (status.ok?(Number.isInteger(status.fixtures)?status.fixtures+' матчей'+(Number.isInteger(status.live)?', в игре '+status.live:'')
    :Number.isInteger(status.results)?status.results+' подтверждённых результатов':'Данные получены'):status.error??'Источник недоступен')));
 }
 root.append(details);
 if(Number.isFinite(Date.parse(fixtureStatus.generatedAt))){
  const mins=(Date.now()-Date.parse(fixtureStatus.generatedAt))/60000;
  $('fixture-update').textContent=(mins>scheduleFreshness/60000?'Устаревший снимок · ':'Обновлено · ')+shortTime(fixtureStatus.generatedAt);
 }else $('fixture-update').textContent='Время обновления неизвестно';
}
function renderFixtures(){
 for(const tab of document.querySelectorAll('[data-period]'))tab.setAttribute('aria-pressed',String(tab.dataset.period===filters.period));
 const items=activeFixtures(),root=$('fixture-list');root.replaceChildren();
 const count=$('schedule-count');
 if(count){
  count.hidden=!fixtureStatus;
  const upcoming=items.filter(f=>f.status==='upcoming'&&!f.inPlay&&!f.awaitingStatus).length;
  const completed=items.filter(isCompleted).length;
  const live=items.filter(f=>f.confirmed).length;
  const waiting=items.length-upcoming-live-completed;
  const counts=['Предстоит · '+upcoming];
  if(live||filters.period==='live')counts.push('В игре · '+live);
  if(waiting)counts.push('Ждём статус · '+waiting);
  if(completed)counts.push('Завершились · '+completed);
  count.textContent='Время МСК (UTC+3) · '+(filters.period==='live'?counts.slice(1):counts).join('   /   ');
 }
 if(!items.length){
  const showAll=()=>{
   if(filters.confidence==='all')return;
   const reset=el('button','tab','Показать все матчи');
   reset.type='button';
   reset.onclick=()=>setConfidence('all');
   root.append(reset);
  };
  if($('team-search').value.trim()){root.append(errorBlock('По запросу нет матчей','Проверь период или название команды.'));$('show-more').hidden=true;return}
  if(filters.period==='live'){
   const feed=fixtureStatus?.sources?.['polymarket-fixtures'];
   root.append(errorBlock('Нет текущих матчей по расписанию',
    feed?.ok===false?'Статус Polymarket · '+feed.error:null));
   $('show-more').hidden=true;
   return;
  }
  const broken=fixtureStatus?.sources?.cs2?.ok===false;
  const title=filters.confidence==='agreed'?'Нет матчей с согласием обеих моделей от 55%':
   filters.confidence==='picked'?'Нет матчей с выбором победителя':'Нет матчей в выбранном периоде';
  root.append(errorBlock(title,
   broken?'Источник расписания сообщил об ошибке.':null));
  showAll();
  $('show-more').hidden=true;
  return;
 }
 const shown=expanded||filters.period==='today'?items:items.slice(0,10);
 for(const f of shown){
  const button=el('button','fixture'+(f.id===selected?.id?' selected':''));
  button.type='button';button.setAttribute('aria-label','Открыть анализ '+f.a+' против '+f.b);
  const meta=el('div','fixture-top');
  meta.append(el('span','clock',filters.period==='all'?shortTime(f.date):clockFmt.format(new Date(f.date))),el('span','tourney',f.tournament||'CS2'),badge(f.format||'Формат уточняется'));
  if(isCompleted(f))meta.append(badge(f.status==='technical'?'Технический итог':'Завершён'));
  if(f.inPlay||f.awaitingStatus)meta.append(badge(f.confirmed?'В игре':'Ждём статус',f.confirmed?'live':'weak'));
  button.append(meta);
  const saved=forecastFor(f),pair=compareCs2Forecast(saved);
  const table=el('div','match-table');
  const cols=el('div','team-line caps');
  cols.append(el('span','','Команды'),el('span','','Лайв'),el('span','','Контролька'));
  table.append(cols);
  for(const [i,name] of [f.a,f.b].entries()){
   const row=el('div','team-line');
   const team=el('span','team-label');
   team.append(el('i','monogram',name.replace(/[^\p{L}\p{N}]/gu,'').slice(0,2).toUpperCase()),el('span','',name));
   row.append(team);
   for(const p of [pair?saved.probabilityA:null,pair?saved.control.probabilityA:saved?.probabilityA]){
    const value=Number.isFinite(p)?(i?1-p:p):null;
    row.append(el('span',pair?.group==='agreement'&&value>=.55?'leader':'',pct(value)));
   }
   table.append(row);
  }
  button.append(table);
  if(f.winner)button.append(el('div','meta','Победитель · '+f.winner+(f.score?' · '+f.score.join(' : '):'')));
  if(f.confirmation?.length)button.append(el('div','meta','Сопоставлено с '+f.confirmation.join(', ')));
  if(pair){
   const foot=el('div','match-note');
   foot.append(el('span',pair.group,pair.group==='agreement'?'Обе за '+pair.primary.team+' · от 55%':pair.group==='different'?'Разные фавориты':'Нет согласия от 55%'),
    el('span','',f.scouting?'Составы  •  Разбор ›':'Разбор ›'));
   button.append(foot);
  }else if(!saved){
   const skip=forecastSkip(f);
   button.append(el('div','meta',skip?assessmentMessage(skip.reason):f.format?'Оценка пока недоступна':'Ждём формат серии'));
  }
  button.addEventListener('click',()=>{selected=f;renderFixtures();renderAnalysis();openAnalysis()});
  root.append(button);
 }
 $('show-more').hidden=filters.period==='today'||items.length<=10;
 $('show-more').textContent=expanded?'Свернуть':'Показать ещё · '+(items.length-10);
}
function compBox(label,value,help=''){const b=el('div','comp-box');b.append(el('small','',label),el('strong','',value));if(help)b.append(el('small','',help));return b}
function paragraph(cls,text){return el('p',cls,text)}
function addMeta(root,f){
 const wrap=el('div','match-hero'),meta=el('div','match-meta');
 meta.append(badge('CS2'),el('span','',f.format||'Формат не указан'));
 const teams=el('div','versus');
 teams.append(el('div','team',f.a),el('span','vs','VS'),el('div','team',f.b));
 wrap.append(meta,teams,el('div','time',(f.tournament||'Турнир не указан')+' · '+dateLong(f.date)));
 root.append(wrap);
}
function assessmentMessage(status){
 return {'identity-conflict':'Неоднозначное название команды',insufficient:'Мало подтверждённой истории',
  live:'Матч уже начался',error:'Ошибка расчёта'}[status]??'Нет данных для расчёта';
}
function explainMissing(root,r){
 const missing=el('div','selection');
 missing.append(el('b','','Прогноз не опубликован'),paragraph('',assessmentMessage(r.status)));
 root.append(missing);
 if(r?.comparisons){const stats=el('div','comp-grid');
 stats.append(compBox(r.comparisons.a.id+' · матчей',r.comparisons.a.count),compBox(r.comparisons.b.id+' · матчей',r.comparisons.b.count));
 root.append(el('h3','analysis-head','Что известно'),stats);
 }
 root.append(el('div','help','Для оценки нужны минимум 10 прошлых результатов каждой команды. Неизвестные составы и отсутствующие данные не заменяются предположениями.'));
}
function drawFactors(root,analysis){
 root.append(el('h3','analysis-head','На чём основано решение'));
 for(const reason of analysis.reasons){
  const f=el('div','factor'),head=el('div','factor-title');
  head.append(el('span','',reason.name),el('span','contribution','Вес '+Math.round(reason.weight*100)+'%'));
  f.append(head,paragraph('factor-description',reason.description));
  const grid=el('div','factor-title');grid.style.marginTop='9px';
  grid.append(el('span','muted','Оценка для '+selected.a),el('span','',pct(reason.a)));
  f.append(grid);
  const bar=el('div','factor-progress'),fill=el('div');fill.style.width=Math.max(0,Math.min(100,reason.a*100))+'%';bar.append(fill);f.append(bar);
  root.append(f);
 }
 const c=analysis.comparisons;
 root.append(el('h3','analysis-head','Подтверждённые факторы'));
 const g=el('div','comp-grid');
 g.append(compBox('Elo · '+selected.a,asNum(c.a.rating),'История: '+c.a.count),
          compBox('Elo · '+selected.b,asNum(c.b.rating),'История: '+c.b.count),
          compBox('Последние 10 · '+selected.a,c.a.wins+'W / '+c.a.losses+'L','Из '+c.a.last+' матчей'),
          compBox('Последние 10 · '+selected.b,c.b.wins+'W / '+c.b.losses+'L','Из '+c.b.last+' матчей'),
          compBox('Форма '+selected.a,[5,10,20].map(n=>c.a.form[n].wins+'/'+c.a.form[n].played).join(' · '),'Последние 5 / 10 / 20'),
          compBox('Форма '+selected.b,[5,10,20].map(n=>c.b.form[n].wins+'/'+c.b.form[n].played).join(' · '),'Последние 5 / 10 / 20'),
          compBox('Личные встречи',c.h2h.count,c.h2h.winsA+' побед '+selected.a+' · '+c.h2h.winsB+' побед '+selected.b+(c.h2h.lastPlayed?' · '+shortTime(c.h2h.lastPlayed):'')),
          compBox('История дисциплины',c.dataCount,'До начала встречи'));
 root.append(g);
}
function drawReasonSummary(root,forecast){
 const {a,b,probabilityA}=forecast;
 const steps=probabilitySteps(forecast);
 if(!steps.length)return;
 const head=el('div','selection');
 head.append(el('small','','КАК ПОЛУЧИЛАСЬ ВЕРОЯТНОСТЬ'),el('b','',a+' '+pct(probabilityA)+' · '+b+' '+pct(1-probabilityA)),
  paragraph('','Расчёт для '+a+' начинается с 50%. Поправки показаны в порядке применения.'));
 const list=el('ul');
 for(const {name,delta} of steps){
  const pp=delta*100;
  list.append(el('li','',name+' · '+(pp>=0?'+':'')+pp.toFixed(2)+' п.п.'));
 }
 head.append(list);
 root.append(head);
}
function drawMapInsight(root,f){
 if(f.game!=='cs2')return;
 const record=mapInsights?.insights?.[f.id];
 root.append(el('h3','analysis-head','Карты серии'));
 if(!record){root.append(paragraph('muted','История карт для этого матча недоступна.'));return}
 if(record.status==='insufficient-maps'){
  root.append(paragraph('muted','Сыгранных карт в источнике: '+f.a+' — '+record.teamAMaps+', '+f.b+' — '+record.teamBMaps+'. Для модели нужно минимум '+record.required+' карт каждой команде.'));return;
 }
 if(record.status!=='map-analysis'){
  root.append(paragraph('muted','Отдельный расчёт карт недоступен: '+(record.status||'нет данных')+'.'));return;
 }
 root.append(paragraph('muted','Собранные результаты карт: '+f.a+' — '+record.teamAMaps+', '+f.b+' — '+record.teamBMaps+'. Последняя карта архива · '+(record.lastMap?dateLong(record.lastMap):'дата неизвестна')));
 const scenarios=record.scenarios??[];
 if(scenarios.length)root.append(compBox(record.confirmedVeto?'Выбор карт · Dust2.us':'Симуляция выбора карт',
  [...new Set(scenarios.map(arr=>arr.join(' → ')))].join(' / '),record.caution));
 const names=new Set(scenarios.flat());
 for(const m of (record.maps||[]).slice().sort((a,b)=>Math.abs(b.probA-.5)-Math.abs(a.probA-.5)).slice(0,7)){
  const box=el('div','factor'),head=el('div','factor-title');
  const known=m.mapsA>0&&m.mapsB>0;
  head.append(el('span','',m.map+(names.has(m.map)?record.confirmedVeto?' · в серии':' · сценарий':'')),el('span','contribution',known?pct(m.probA):'—'));
  box.append(head,paragraph('factor-description','История карты: '+f.a+' '+m.mapsA+' · '+f.b+' '+m.mapsB));
  if(!known){root.append(box);continue}
  const bar=el('div','factor-progress'),fill=el('div');fill.style.width=(m.probA*100)+'%';bar.append(fill);box.append(bar);root.append(box);
 }
 if(Number.isFinite(record.seriesProbabilityA))root.append(el('div','help','Оценка по картам для '+f.a+' — '+pct(record.seriesProbabilityA)+'. Влияние на прогноз допускается после проверки на завершённых матчах.'));
 if(!scenarios.length&&record.caution)root.append(paragraph('warn',record.caution));
}
function drawObservedCs2Lineups(root, fixture){
 if(fixture.game!=='cs2'||!research?.cs2Lineups)return;
 const sample=research.cs2Lineups;
 const ids=fixture.providerIds??[];
 const teams=ids.map(id=>sample.teams[String(id)]);
 if(!teams.some(Boolean))return;
 const details=el('details');
 details.append(el('summary','','История составов и карт CS2'));
 details.append(paragraph('muted','Архивная выборка. Вход и выход игрока означают отличие между двумя наблюдавшимися пятёрками.'));
 for(const [index,name] of [fixture.a,fixture.b].entries()){
  details.append(el('h3','analysis-head',name));
  const team=teams[index];
  if(!team){details.append(paragraph('muted','В выборке нет карт команды'));continue}
  details.append(paragraph('muted','Серий с подтверждённой пятёркой · '+team.series));
  for(const entry of [...team.lineups].reverse()){
   const change=entry.joined.length?' Вошли: '+entry.joined.join(', ')+' · Вышли: '+entry.left.join(', '):'';
   details.append(compBox(entry.first.slice(0,10)+' — '+entry.last.slice(0,10),entry.played+' карт',
    'ID игроков · '+entry.players.join(', ')+'.'+change));
  }
  const stats=el('div','comp-grid');
  for(const [map,{wins,played}] of Object.entries(team.maps).sort(([a],[b])=>a.localeCompare(b)))
   stats.append(compBox(map,wins+' / '+played,'Победы / карты с известным составом'));
  details.append(stats);
  const veto=research.cs2Veto?.teams[String(ids[index])];
  if(veto){
   const picks=el('details');
   picks.append(el('summary','','Фактические пики и баны · '+veto.series+' серий'));
   for(const [map,{pick,ban}] of Object.entries(veto.maps).sort(([a],[b])=>a.localeCompare(b)))
    picks.append(compBox(map,'Пики '+pick+' · Баны '+ban));
   details.append(picks);
  }
  const individual=el('details');
  individual.append(el('summary','','Карты и победы по игрокам'));
  const statsByPlayer=research.cs2Players?.teams[String(ids[index])];
  for(const [id,{wins,played}] of Object.entries(team.players)){
   const box=statsByPlayer?.[id];
   const figures=box?[
    [box.kills,box.deaths,box.assists].every(Number.isFinite)?'K/D/A '+[box.kills,box.deaths,box.assists].join('/'):'',
    Number.isFinite(box.adr)?'ADR '+box.adr.toFixed(1)+' ('+box.samples.adr+' карт)':'',
    Number.isFinite(box.kast)?'KAST '+pct(box.kast)+' ('+box.samples.kast+' карт)':'',
    Number.isFinite(box.rating)?'Rating '+box.rating.toFixed(2)+' ('+box.samples.rating+' карт)':''
   ].filter(Boolean):[];
   individual.append(compBox(box?.name||'ID '+id,wins+' / '+played+' побед на картах',
    figures.length?box.maps+' карт с индивидуальной статистикой · '+figures.join(' · '):''));
  }
  details.append(individual);
 }
 const source=el('a','',sample.source);source.href=sample.url;
 const license=el('a','','CC BY 4.0');license.href='https://creativecommons.org/licenses/by/4.0/';
 details.append(source,document.createTextNode(' · '),license);
 root.append(details);
}

const paperLiveKey='bets-live-paper-v1';
function paperLive(){
 try{const saved=JSON.parse(localStorage.getItem(paperLiveKey)??'[]');return Array.isArray(saved)?saved:[]}catch{return []}
}
function renderPaperLiveForm(root,f){
 if(!f.confirmed||f.game!=='cs2'||!f.liveScore)return;
 const panel=el('details');
 panel.append(el('summary','','Записать лайв для проверки'));
 const form=el('form','tabs'),team=el('select'),odds=el('input'),rounds=el('input');
 const message=paragraph('muted','Сохраняется в этом браузере. Счёт раундов введи в порядке команд.');
 team.setAttribute('aria-label','Победитель серии');
 team.append(new Option(f.a),new Option(f.b));
 odds.type='number';odds.step='.01';odds.min='1.01';odds.required=true;
 odds.placeholder='Коэффициент';odds.setAttribute('aria-label','Коэффициент на победу в серии');
 rounds.placeholder='Раунды, например 3:6';rounds.setAttribute('aria-label','Счёт раундов');
 rounds.pattern='[0-9]{1,2}:[0-9]{1,2}';rounds.required=true;
 const submit=el('button','tab','Записать');submit.type='submit';
 form.append(team,odds,rounds,submit);
 form.onsubmit=event=>{
  event.preventDefault();
  const entry={id:f.id,a:f.a,b:f.b,team:team.value,odds:Number(odds.value),maps:f.liveScore,
   rounds:rounds.value,at:new Date().toISOString()};
  try{
   localStorage.setItem(paperLiveKey,JSON.stringify([...paperLive(),entry]));
   message.textContent='Записано: '+entry.team+' · '+entry.odds+' · '+entry.rounds;
   odds.value='';rounds.value='';
  }catch{message.textContent='Не удалось сохранить запись в браузере'}
 };
 panel.append(form,message);root.append(panel);
}
function renderPaperLiveResults(root,day){
 const entries=paperLive().filter(entry=>dayFmt.format(new Date(entry.at))===day);
 if(!entries.length)return;
 const panel=el('details');
 panel.append(el('summary','','Лайв · мои наблюдения'));
 for(const entry of entries){
  const archiveId=entry.id.replace(/^bo3-/,'cs-');
  const result=[...(fixtureStatus?.completed??[]),...matches].find(row=>
   row.id===archiveId&&[row.a,row.b].includes(entry.a)&&[row.a,row.b].includes(entry.b));
  const status=result?.resultKind==='technical'?'возврат':result?.winner?
   (result.winner===entry.team?'попадание':'промах'):'ждём итог';
  panel.append(compBox(entry.a+' — '+entry.b,entry.team+' · '+entry.odds.toFixed(2),
   shortTime(entry.at)+' МСК · карты '+entry.maps.join(':')+' · раунды '+entry.rounds+' · '+status));
 }
 root.append(panel);
}

function openAnalysis(){
 const panel=$('analysis-panel');
 if(!matchMedia('(max-width:820px)').matches){
  const top=panel.getBoundingClientRect().top;
  if(top<0||top>=innerHeight)panel.scrollIntoView({block:'start'});
  return;
 }
 const dialog=$('sheet');
 if(!dialog.open){
  dialog.append(panel);
  dialog.showModal();
 }
 $('match-detail').scrollTop=0;
}
$('sheet').onclose=()=>$('analysis-home').append($('analysis-panel'));
$('close-sheet').onclick=()=>$('sheet').close();
function extraEvidence(root,f){
 const quote=f.exchange;
 if(quote&&Date.parse(f.date)>Date.now()&&Date.now()-Date.parse(quote.observedAt)<900000){
  root.append(compBox('Polymarket · '+shortTime(quote.observedAt),f.a+' '+quote.odds[0].toFixed(2)+'  /  '+f.b+' '+quote.odds[1].toFixed(2),
   'Эквивалент по ценам покупки до комиссий. Отдельно от линии букмекеров.'));
 }
 const data=forecastFor(f)?.scouting??f.scouting;
 if(!data)return;
 const panel=el('details');
 panel.append(el('summary','','Пятёрки, форма игроков и карты'),paragraph('muted','Dust2.us · '+dateLong(data.observedAt)+' МСК. Предварительные составы. Сравнение с последней доступной пятёркой, до пяти прошлых серий за 14 дней.'));
 if(data.veto?.length)panel.append(paragraph('muted','Выбор карт по данным Dust2.us · '+data.veto.map(v=>v.map+' ('+(v.side===null?'решающая':[f.a,f.b][v.side]+(v.action==='picked'?' выбрала':' исключила'))+')').join(' · ')));
 for(const [i,team] of data.teams.entries()){
  panel.append(el('h3','analysis-head',[f.a,f.b][i]),paragraph('muted',team.series?'Серий в выборке · '+team.series:'Предыдущая пятёрка неизвестна'));
  if(team.joined.length)panel.append(paragraph('warn','Вошли '+team.joined.join(', ')+' · выбыли '+team.left.join(', ')));
  for(const player of team.players)panel.append(el('div','player',player.name+'   ·   '+(player.count?'рейтинг '+player.rating.toFixed(2)+' за '+player.count+' сер.':'нет рейтинга')));
  if(team.maps.length)panel.append(paragraph('muted','Победы по картам · '+team.maps.map(([map,m])=>map+' '+m.won+'/'+m.played).join(' · ')));
 }
 panel.append(paragraph('muted','Поправки на форму и замены допускаются только после проверки на завершённых матчах.'));
 root.append(panel);
}
function renderMarkets(root,f,saved){
 if(!hasConfirmedCs2Format(f.format))return;
 const price=forecastPrice(saved??{});
 const handicap=plusOneHalfMapOutcome(f);
 const panel=el('details'),grid=el('div','comp-grid');
 panel.append(el('summary','','Рынки: серия, карта, фора'));
 grid.append(compBox('Победа в серии',saved?saved.a+' '+pct(saved.probabilityA)+' / '+saved.b+' '+pct(1-saved.probabilityA):'Нет сохранённого прогноза',
  price?'Линия '+price.bookmaker+' · '+dateLong(price.observedAt)+' МСК · '+saved.pick+' '+price.odds.toFixed(2):'Нет подтверждённой предматчевой линии'));
 grid.append(compBox('Победа на отдельной карте','Серия не равна карте',
   'Смотри разбор карт отдельно. Коэффициент на победу в серии сюда не переносится.'));
 if(f.format!=='Bo1')grid.append(compBox('Фора +1,5 карты',handicap?
  [f.a,f.b].map((team,i)=>team+': '+(handicap[i]?'зашла':'не зашла')).join(' · '):'Нет прогноза или линии',
  handicap?'Проверка по подтверждённому счёту карт. Не результат купона.':'Доступна проверка по счёту после завершения серии.'));
 panel.append(grid);root.append(panel);
}
function renderAnalysis(){
 const root=$('match-detail');root.replaceChildren();
 if(!selected){root.append(errorBlock('Выбери игру из расписания','Подробный разбор сформируется по истории именно этих команд.'));return}
 const f=selected;
 addMeta(root,f);
 if(f.inPlay){
  const live=el('div','comp-grid');
  const observed=shortTime(f.fetchedAt);
  const mapScore=f.confirmed&&f.liveScore;
  const kills=f.confirmed&&f.liveState?.kills?.every(Number.isSafeInteger)&&f.liveState.kills;
  const score=mapScore||kills;
  const metric=mapScore?'Счёт по картам · ':kills?'Убийства на текущей карте · ':'';
  live.append(compBox(f.confirmed?'Последний снимок матча':'Статус матча',
   score?f.a+' '+score.join(' : ')+' '+f.b:f.confirmed?'В игре':f.awaitingResult?'Матч завершён':'Время старта прошло',
   f.confirmed?metric+observed+' · '+(f.liveSource??f.source):f.awaitingResult?'Ждём проверенный итог.':'Подтверждение старта или результата ещё не поступило.'));
  const liveUrl=f.liveSourceUrl??f.sourceUrl;
  if(f.confirmed&&f.liveSource==='Polymarket'&&/^https:\/\/polymarket\.com\/event\/cs2-[a-z\d-]+$/.test(liveUrl??'')){
   const link=el('a','','Счёт и статус на Polymarket');
   link.href=liveUrl;
   live.append(link);
  }
  const saved=forecastFor(f);
  if(mapScore&&mapScore.some(n=>n>0)&&saved&&saved.probabilityBasis==='series'){
   const pa=seriesUpdate(saved.probabilityA,f.format,mapScore);
   if(pa!==null)live.append(compBox('В игре · победа в серии',f.a+' '+pct(pa)+' / '+f.b+' '+pct(1-pa),
    'Экспериментальная оценка по завершённым картам. Раунды текущей карты не учитываются.'));
  }
  if(!f.confirmed)live.append(paragraph('muted','Снимок расписания: '+shortTime(fixtureStatus?.generatedAt)+'.'));
  root.append(live);
  renderPaperLiveForm(root,f);
 }
 if(isCompleted(f))root.append(compBox(f.status==='technical'?'Технический итог':'Итог серии',
  f.winner?f.winner+(f.score?' · '+f.a+' '+f.score.join(' : ')+' '+f.b:''):'Технический результат',f.resultSource??''));
 extraEvidence(root,f);
 drawObservedCs2Lineups(root,f);
 const saved=forecastFor(f);
 renderMarkets(root,f,saved);
 if(!hasConfirmedCs2Format(f.format)){
  if(!isCompleted(f))root.append(paragraph('muted','Ждём подтверждённый формат серии. Прогноз временно скрыт.'));
  return;
 }
 const r=assessment(f);
 if(!saved){
  if(isCompleted(f))return;
  if(r.status==='ok'&&r.probabilityBasis==='series'&&Number.isFinite(r.result.pa)){
   const grid=el('div','comp-grid');
   grid.append(compBox(f.a,pct(r.result.pa)),compBox(f.b,pct(r.result.pb)));
   root.append(el('h3','analysis-head','Предварительная рейтинговая оценка'),grid,
    paragraph('muted','Сохранённый прогноз Лайва пока отсутствует. Эта оценка в итогах не учитывается.'));
  }else explainMissing(root,r.status==='live'?{status:forecastSkip(f)?.reason??r.status}:r);
  return;
 }
 const a=saved.probabilityA,b=1-a;
 const labels=el('div','prob-labels');
 labels.append(el('div','',pct(a)),el('div','',pct(b)));
 const bar=el('div','prob');bar.setAttribute('role','img');bar.setAttribute('aria-label',pct(a)+' '+f.a+', '+pct(b)+' '+f.b);
 const ba=el('div','prob-a'),bb=el('div','prob-b');ba.style.width=(a*100)+'%';bb.style.width=(b*100)+'%';bar.append(ba,bb);
 root.append(labels,bar);
 const verdict=el('div','selection');
 const favoriteProbability=Math.max(a,b);
 const pick=publishedWinnerPick(saved);
 const reserve=cs2ReservePick(saved);
 const paired=compareCs2Forecast(saved);
 const title=agreedCs2Pick(saved)?'СОГЛАСИЕ МОДЕЛЕЙ':
  pick?'ВЫБОР БЕЗ СОГЛАСИЯ МОДЕЛЕЙ':reserve?'РЕЗЕРВНАЯ ОЦЕНКА':'ПРЕДМАТЧЕВАЯ ОЦЕНКА';
 const explanation=reserve
  ?(paired.group==='different'?'Модели склоняются к разным командам. ':'')+'Главная модель ниже 55%, выбор дала Контролька.'
  :pick&&!agreedCs2Pick(saved)?'Нет подтверждения от обеих моделей на пороге 55%.':modelNames[saved.model.split('@')[0]]??'Контролька';
 verdict.append(el('small','',title),
  el('b','',pick?pick+' · '+pct(favoriteProbability):reserve?modelFavorite(reserve):'Без выбора победителя'),
  paragraph('',explanation+' · Снимок '+shortTime(saved.createdAt)));
 root.append(verdict);
 if(paired){
  const comparison=el('div','comp-grid');
  const primaryDescription=saved.research.selected==='lightGBM'
   ?'LightGBM учится на истории матчей и учитывает сочетания факторов.' :'Вероятность по активной модели.';
  comparison.append(compBox('Лайв',modelFavorite(paired.primary),primaryDescription),
   compBox('Контролька',modelFavorite(paired.reference),ratingModelHelp));
  root.append(comparison,paragraph('muted',comparisonLabels[paired.group]));

 }
 const price=forecastPrice(saved);
 if(pick||price){
  const prices=el('div','comp-grid');
  if(pick)prices.append(compBox('Расчётный порог BETS', (1/favoriteProbability).toFixed(2),'1 ÷ вероятность BETS · '+pick));
  if(price){
   prices.append(compBox('Победа в серии · '+price.bookmaker+' · '+shortTime(price.observedAt),price.odds.toFixed(2),
    saved.pick+' · '+(price.provider?price.provider+' · ':'')+'Снимок до старта · Для безубыточности нужно '+pct(price.breakEven)),
    compBox('Ожидаемая доходность по модели',pct(price.expectedReturn)));
  }else prices.append(compBox('Коэффициент на серию','—','Снимок линии до матча отсутствует'));
  root.append(prices);
 }
 const total=saved.total;
 if(total){
  root.append(el('h3','analysis-head','Количество карт · '+f.format));
  if(hasPublishedTotalPick(total)){
   const line=String(total.line).replace('.',',');
   const grid=el('div','comp-grid');
   grid.append(compBox('ТБ '+line,pct(total.over),f.format==='Bo3'?'Будет 3-я карта':'Будет 5-я карта'),
               compBox('ТМ '+line,pct(total.under),f.format==='Bo3'?'Две карты':'Три или четыре карты'));
   root.append(grid);
  }else root.append(paragraph('muted','По тоталу есть только оценка модели. Выбора ТБ или ТМ нет.'));
 }
 const detail=el('details');detail.append(el('summary','','Данные и факторы прогноза'));root.append(detail);
 if(total&&!hasPublishedTotalPick(total)){
  const line=String(total.line).replace('.',',');
  detail.append(compBox('Предматчевая оценка тотала','ТБ '+line+' '+pct(total.over)+' / ТМ '+line+' '+pct(total.under),
   total.validated?'Вероятности слишком близки':'Исследовательская оценка'));
 }
 if(saved.research){
  const {evidence}=saved.research;
  if(saved.learning)detail.append(paragraph('muted','Автокалибровка для '+f.a+' · Лайв '+pct(saved.learning.base.primary)+' → '+pct(saved.probabilityA)+' · Контролька '+pct(saved.learning.base.control)+' → '+pct(saved.control.probabilityA)));
  if(saved.adjustment){
   const shift=(p,q)=>((p-q)*100).toFixed(1)+' п. п.';
   detail.append(paragraph('muted','Поправка для '+f.a+' на силу соперников за последние 10 серий. Лайв '+shift(saved.learning?.base.primary??saved.probabilityA,saved.adjustment.primary)+' · Контролька '+shift(saved.learning?.base.control??saved.control.probabilityA,saved.adjustment.control)));
  }
  const evidenceGrid=el('div','comp-grid');
  if(Math.min(evidence.seriesA,evidence.seriesB)<20)detail.append(paragraph('muted','У одной из команд в архиве меньше 20 серий. Объём истории указан ниже.'));
  evidenceGrid.append(compBox('Завершённые серии',evidence.seriesA+' / '+evidence.seriesB),compBox('История карт',evidence.mapsA+' / '+evidence.mapsB),
   compBox('Текущий турнир',evidence.tournamentA+' / '+evidence.tournamentB),compBox('Последний общий патч',evidence.patchA&&evidence.patchB?evidence.patchA+' / '+evidence.patchB:'Нет данных'),
   compBox('Карты с известным составом',evidence.lineupsA+' / '+evidence.lineupsB),compBox('Форма за 10 серий',pct(evidence.formA)+' / '+pct(evidence.formB)));
  detail.append(el('h3','analysis-head','Что было известно до матча'),evidenceGrid);
 }else{
  drawReasonSummary(detail,{...saved,map:saved.evidence?.map,roster:saved.evidence?.roster});
  if(r.status==='ok')drawFactors(detail,r);
 }
 const veto=research?.cs2Veto?.byMatch?.[f.id.replace(/^bo3-/,'cs-')];
 if(veto?.actions?.length&&veto.actions.filter(action=>action.teamId).every(action=>f.providerIds?.map(String).includes(String(action.teamId)))){
  const picks=el('details');
  picks.append(el('summary','','Подтверждённое veto · '+research.cs2Veto.source));
  for(const action of veto.actions){
   const team=[f.a,f.b][f.providerIds?.map(String).indexOf(String(action.teamId))];
   const label={pick:'пик',ban:'бан',leftover:'осталась'}[action.action]??action.action;
   picks.append(paragraph('muted',action.map+' · '+label+(team?' · '+team:'')));
  }
  detail.append(picks);
 }
 drawMapInsight(detail,f);
 detail.append(el('h3','analysis-head','Профили игроков до прогноза'));
 for(const [index,team] of [f.a,f.b].entries()){
  const snapshot=(saved.profileEvidence??f.rosters)?.[index];
  const roster=Date.parse(snapshot?.observedAt)<=Date.parse(saved.createdAt)?snapshot:null;
  const players=roster?.players.map(player=>player.name+(player.metric==null?'':' '+player.metric.toFixed(2)));
  detail.append(compBox(team,players?.join(' · ')??'Предматчевый профиль недоступен',
   roster?roster.source+' · '+shortTime(roster.observedAt)+' · состав на матч не подтверждён':''));
 }
 if(saved.evidence?.roster)detail.append(compBox('Профили игроков',pct(saved.evidence.roster.a),'Поправка рейтинговой модели по профилям команд.'));

 detail.append(paragraph('muted','Данные встречи: '+f.source+'. Время получения: '+shortTime(f.fetchedAt)+'. Расчёт использует только исходы до старта этого матча.'));
}
const scheduleFreshness=45*60_000;
const backupData='https://raw.githubusercontent.com/Ver-Dikt/Bets/main/data/public/';
function reportRefresh(message){
 const status=$('refresh-status');
 status.hidden=!message;
 status.textContent=message;
}
async function load({manual=false}={}){
 if(loading){
  if(manual)reportRefresh('Проверка уже идёт…');
  return;
 }
 loading=true;
 const button=$('refresh'),previous=fixtureStatus;
 button.disabled=true;
 if(manual)reportRefresh('Проверяем расписание…');
 try{
  await loadSnapshots(manual);
 }catch{
  if(manual)reportRefresh('Не удалось обновить страницу. Попробуй ещё раз.');
 }finally{
  loading=false;
  button.disabled=false;
  if(!manual&&previous!==fixtureStatus&&$('refresh-status').textContent)
   reportRefresh('Расписание получено · '+shortTime(fixtureStatus.generatedAt)+' МСК.');
 }
}
async function loadSnapshots(manual){
 const read=async(name)=>{const r=await fetch(name+'?v='+Date.now(),{cache:'no-store',signal:AbortSignal.timeout(12_000)});if(!r.ok)throw Error(name+' HTTP '+r.status);return r.json()};
 const previous=fixtureStatus,previousJournal=journal;
 const live=fetch(polymarketSeriesURL,{signal:AbortSignal.timeout(4500)}).then(response=>response.ok?response.json():null).catch(()=>null);
 const [matchesResult,fixtureResult,reportResult,mapResult,journalResult,researchResult,pariScreenshotsResult]=await Promise.allSettled([read('./snapshot.json'),read('./fixtures.json'),read('./report.json'),read('./map-insights.json'),read('./journal.json'),read('./research.json'),read('./pari-screenshots.json')]);
 const checkedAt=Date.now();
 let incoming=newestSchedule(null,fixtureResult.value,checkedAt), fromBackup=false;
 let nextJournal=newerCs2Journal(previousJournal,journalResult.value);
 if(!incoming||checkedAt-Date.parse(incoming.generatedAt)>20*60000||journalResult.status==='rejected'||
  manual&&(!previous||Date.parse(incoming.generatedAt)<=Date.parse(previous.generatedAt))){
  const [backupSchedule,backupJournal]=await Promise.allSettled([read(backupData+'fixtures.json'),read(backupData+'journal.json')]);
  const backup=newestSchedule(incoming,backupSchedule.value,Date.now());
  fromBackup=backup!==incoming;
  incoming=backup;
  nextJournal=newerCs2Journal(nextJournal,backupJournal.value);
 }
 fixtureStatus=newestSchedule(previous,incoming,Date.now());
 const base=(fixtureStatus?.fixtures??[]).filter(f=>f&&f.id&&f.a&&f.b&&Number.isFinite(Date.parse(f.date))&&f.game==='cs2');
 fixtures=refreshPolymarketStatus(base,await live,Date.now());
 if(matchesResult.status==='fulfilled'&&matchesResult.value?.schemaVersion===1&&Array.isArray(matchesResult.value.matches))
  matches=matchesResult.value.matches.filter(m=>m&&m.id&&m.a&&m.b&&(m.winner===m.a||m.winner===m.b)&&Number.isFinite(Date.parse(m.date))).sort((a,b)=>Date.parse(a.date)-Date.parse(b.date));
 if(reportResult.status==='fulfilled'&&reportResult.value?.games)report=reportResult.value;
 if(fixtureStatus?.mapInsights)mapInsights=fixtureStatus.mapInsights;
 else if(mapResult.status==='fulfilled'&&mapResult.value?.schemaVersion===1)mapInsights=mapResult.value;
 if(nextJournal!==previousJournal){
  journal=nextJournal;
  published.clear();
  for(const {type,record} of journal){
   if(type==='forecast'&&record?.fixtureId&&record.probabilityBasis!=='map'&&Date.parse(record.createdAt)<Date.parse(record.kickoff)&&
    !(Date.parse(published.get(record.fixtureId)?.createdAt)>Date.parse(record.createdAt)))published.set(record.fixtureId,record);
  }
 }
 if(researchResult.status==='fulfilled')research=researchResult.value;
 if(pariScreenshotsResult.status==='fulfilled'&&pariScreenshotsResult.value?.schemaVersion===1&&Array.isArray(pariScreenshotsResult.value.quotes))pariScreenshots=pariScreenshotsResult.value.quotes;
 assessments.clear();
 const now=Date.now();
 const freshResults=Array.isArray(fixtureStatus?.completed)?fixtureStatus.completed:[];
 const recentResults=new Map(matches.map(row=>[row.id,row]));
 for(const row of freshResults)if(row?.id)recentResults.set(row.id,row);
 scheduleResults=[...recentResults.values()];
 finished=completedToday(fixtures,journal,scheduleResults,now);
 const finishedIds=new Set(finished.map(f=>f.id));
 playing=inPlayFixtures(fixtures,journal,scheduleResults,now).filter(f=>!finishedIds.has(f.id));
 renderSources();
 const available=activeFixtures();
 if(!selected&&available.length)selected=available[0];
 if(selected&&!available.some(f=>f.id===selected.id))selected=available[0]||null;
 if(selected){const fresh=available.find(f=>f.id===selected.id);if(fresh)selected=fresh}
 renderFixtures();renderAnalysis();renderWorkspace();
 if(manual){
  const age=now-Date.parse(fixtureStatus?.generatedAt);
  const at=fixtureStatus?' · снимок '+shortTime(fixtureStatus.generatedAt)+' МСК.':'.';
  if(!incoming)reportRefresh('Источник не ответил'+at);
  else if(journal!==previousJournal&&fixtureStatus===previous)reportRefresh('Журнал прогнозов обновлён'+at);
  else if(age>scheduleFreshness)reportRefresh('Более свежего снимка пока нет'+at);
  else if(fixtureStatus!==previous)reportRefresh((fromBackup?'Расписание получено из репозитория':'Расписание обновлено')+at);
  else reportRefresh('Новых данных нет'+at);
 }
}
$('show-more').onclick=()=>{expanded=!expanded;renderFixtures()};
$('refresh').onclick=()=>load({manual:true});
function historicalResearch(root){
 if(!research?.version)return;
 const details=el('details');details.append(el('summary','','Историческая проверка моделей'));root.append(details);
 details.append(paragraph('muted','Модели обучались, отбирались и калибровались до финального тестового периода. Историческая рейтинговая модель использует рейтинг, форму и очные встречи. В текущих прогнозах рейтинговая модель может дополнительно учитывать карты и состав.'));
 for(const [game,report] of Object.entries(research.games)){
  const label=game.toUpperCase();
  for(const [name,value] of [['Победитель',report.winner]]){
   details.append(el('h3','analysis-head',label+' · '+name));
   if(value.status!=='evaluated'){
    details.append(paragraph('muted','Недостаточно данных для проверки · '+value.eligible+' подтверждённых серий'));continue;
   }
   const {models,splits}=value;
   const since=splits.starts[3].slice(0,10);
   details.append(paragraph('muted','Финальный тест с '+since+' · '+splits.counts[3]+' серий из '+value.eligible+
    ' прошедших фильтр данных · '+(value.approved?'прошла порог публикации':'исследовательское сравнение')));
   const grid=el('div','comp-grid');
   for(const [model,quality] of Object.entries(models)){
    if(!['lightGBM','legacy'].includes(model))continue;
    grid.append(compBox((modelNames[model]??model)+(model===value.selected?' · выбрана':''),pct(quality.accuracy),
     quality.correct+' / '+quality.decided+' · Brier '+quality.brier.toFixed(3)+' · Log loss '+quality.logLoss.toFixed(3)+' · ECE '+pct(quality.ece)));
   }
   details.append(grid);
   if(name==='Победитель'){
    const reliability=el('details');
    reliability.append(el('summary','','Калибровка · '+(modelNames[value.selected]??value.selected)));
    const verdict=models[value.selected];
    const calibration=el('div','comp-grid');
    for(const bin of verdict.reliability)calibration.append(compBox('Прогноз '+pct(bin.expected),pct(bin.observed),bin.count+' серий · фактическая доля побед'));
    reliability.append(calibration);
    for(const [threshold,test] of Object.entries(verdict.confidence??{})){
     reliability.append(paragraph('muted','Уверенность от '+pct(Number(threshold))+' · '+test.correct+' / '+test.count+' попаданий · охват '+pct(test.coverage)));
    }
    details.append(reliability);
   }
  }
 }
}
const dailySelectionThreshold=.01;
const selectionStatus={won:'попадание',lost:'промах',pending:'ждём результат',void:'возврат'};

function renderTodaySelection(){
 const now=Date.now(),day=dayFmt.format(now),root=$('today-selection');
 const rows=dailyRows({day,fixtures,journal,matches:scheduleResults,now});
 const replay=replayDailySelection({journal,rows,from:day,day,source:'pari',now});
 const automatic=replay.scenarios.find(({threshold})=>threshold===dailySelectionThreshold).two.picks;
 const screenshots=pariScreenshotSelections({quotes:pariScreenshots,journal,rows,day,now,minReturn:dailySelectionThreshold});
 const picks=automatic.concat(screenshots.filter(pick=>!automatic.some(saved=>saved.id===pick.id))).slice(0,2);
 const title=el('div','panel-heading');
 const historyLink=el('a','','Бэктест');
 historyLink.href='?selection=1#daily';
 title.append(el('h2','','Выбор на сегодня'),historyLink);
 root.replaceChildren(title,paragraph('muted',
  new Intl.DateTimeFormat('ru-RU',{timeZone:moscow,day:'numeric',month:'long'}).format(now)+
  ' · PARI · до двух матчей · расчётный запас от +1%'));
 const updated=Date.parse(fixtureStatus?.generatedAt);
 if(Number.isFinite(updated))root.append(paragraph('muted',
  (now-updated>scheduleFreshness?'Расписание устарело · ':'Расписание обновлено · ')+shortTime(fixtureStatus.generatedAt)+' МСК'));
 const grid=el('div','comp-grid');
 for(const pick of picks){
  const status=pick.state==='pending'&&Date.parse(pick.kickoff)>now?'до старта':selectionStatus[pick.state];
  grid.append(compBox(pick.a+' — '+pick.b,pick.team+' · '+pick.odds.toFixed(2),
   shortTime(pick.kickoff)+' МСК · '+pct(pick.probability)+' по модели · '+status+
   (pick.screenshot?' · скрин PARI '+shortTime(new Date(pick.at).toISOString())+' МСК':'')));
 }
 if(picks.length)root.append(grid);
 else{
  const upcoming=todayWatchlist(rows,now);
  root.append(paragraph('muted',!fixtureStatus&&!journal.length?'Загружаем расписание и журнал…':
   replay.covered?'Ни одна сохранённая цена PARI не прошла порог +1%.':'Нет подходящих предматчевых цен PARI.'));
  if(upcoming.length){
   root.append(el('h3','analysis-head','Матчи для наблюдения'),
    paragraph('muted','Предстоит по расписанию BETS: '+upcoming.length+'. Подтверждённого преимущества по цене нет.'));
   for(const {event,pair,pick,recorded} of upcoming.slice(0,3)){
    const prediction=pair?'Лайв: '+(pair.primary.team??'равные шансы')+' '+pct(pair.primary.probability)+
     ' · Контролька: '+(pair.reference.team??'равные шансы')+' '+pct(pair.reference.probability):
     pick?'Сохранённый выбор: '+pick:recorded?'Оценка записана, победитель не выбран':'Прогноз не записан';
    const card=compBox(shortTime(event.date)+' МСК',event.a+' — '+event.b,
     (pair?comparisonLabels[pair.group]+' · ':'')+prediction);
    const open=el('button','tab','Разбор матча');
    open.type='button';
    open.onclick=()=>{
     $('team-search').value='';
     filters.period='today';
     selected=fixtures.find(f=>f.id===event.id)??null;
     setConfidence('all');
     openAnalysis();
    };
    card.append(open);grid.append(card);
   }
   root.append(grid);
  }else if(fixtureStatus)root.append(paragraph('muted','По опубликованному расписанию на сегодня новых стартов нет.'));
 }
 if(pariScreenshots.length){
  const archive=el('details');
  archive.append(el('summary','','Цены со скриншотов PARI · '+pariScreenshots.length+' матчей'));
  for(const quote of pariScreenshots){
   archive.append(paragraph('muted',shortTime(quote.kickoff)+' МСК · '+quote.a+' — '+quote.b+' · '+
    quote.odds.map(price=>price.toFixed(2)).join(' / ')+' · скрин '+shortTime(quote.observedAt)+
    (quote.fixtureId?'':' · матч пока без привязки к расписанию BETS')));
  }
  root.append(archive);
 }
}
function renderSelectionReplay(root,{day,game,format,now}){
 const from='2026-11-24';
 if(day<from)return;
 const rows=dailyRows({day,from,fixtures,journal,matches:scheduleResults,now});
 const source=filters.replaySource??'pari';
 const {covered,baseline,scenarios}=replayDailySelection({journal,rows,from,day,game,format,source,now});
 const panel=el('details');
 panel.id='selection';
 panel.open=filters.replayOpen??new URLSearchParams(location.search).has('selection');
 panel.ontoggle=()=>{filters.replayOpen=panel.open};
 const feed=el('select');
 feed.setAttribute('aria-label','Котировки для бэктеста');
 feed.append(new Option('Только PARI','pari'),new Option('PARI и OddsLink','all'));
 feed.value=source;
 feed.onchange=()=>{filters.replaySource=feed.value;filters.replayOpen=true;renderWorkspace()};
 panel.append(el('summary','','Бэктест · до двух выборов в день'),feed,
  paragraph('muted','С 24.11.2026 по '+day+' включительно, по Москве. Матчи с прогнозом от 55% и сохранённой ценой: '+covered+'.'),
  paragraph('muted','На каждом обновлении берём подходящие цены, которым меньше 45 минут. Внутри обновления сначала идёт наибольшая расчётная доходность. Уже сделанный выбор занимает дневное место. Размер — 1 условная единица. Источники: PARI и другие букмекеры через OddsLink.'));
 const grid=el('div','comp-grid');
 const describe=(label,result)=>{
  const {closed,won,pending,voids,profit,roi,drawdown,maxStreak}=result;
  return compBox(label,closed?((profit>0?'+':'')+profit.toFixed(2)+' ед. · ROI '+pct(roi)):'—',
   won+' / '+closed+' попаданий · ждут '+pending+' · возвратов '+voids+
   (closed?' · серия промахов '+maxStreak:'')+
   (drawdown===null?'':' · просадка '+drawdown.toFixed(2)+' ед.'));
 };
 grid.append(describe('Все прогнозы от 55% с ценой',baseline));
 for(const {threshold,one,two} of scenarios){
  const label=pct(threshold)+' мин. расчётной доходности';
  grid.append(describe('До одного · '+label,one),describe('До двух · '+label,two));
 }
 panel.append(grid);
 const log=el('details');
 log.append(el('summary','','Матчи · до двух при запасе от +1%'));
 const {picks}=scenarios.find(({threshold})=>threshold===dailySelectionThreshold).two;
 for(const pick of picks){
  log.append(paragraph('muted',pick.day+' · '+shortTime(new Date(pick.at).toISOString())+' · '+pick.a+' — '+pick.b+
   ' · '+pick.team+' '+pick.odds.toFixed(2)+' ('+pick.bookmaker+') · '+selectionStatus[pick.state]));
 }
 if(!picks.length)log.append(paragraph('muted','Подходящих цен за период нет.'));
 panel.append(log,paragraph('muted','Исторический прогон. Разные правила используют одни и те же доступные записи, но выбирают разное число матчей.'));
 root.append(panel);
}
function renderMarketSplits(root,comparison){
 if(!comparison.matches)return;
 const panel=el('section','market-split');
 panel.append(el('h3','','Как часто модели идут против фаворита?'),
  paragraph('muted','Сравнили '+comparison.matches+' серий с линией. Учитываем выборы от 55% при разных коэффициентах. Фаворит — команда с меньшим коэффициентом.'));
 for(const [key,label] of [['primary','Лайв'],['control','Контролька']]){
  const {favorite,underdog,below,even,examples}=comparison.splits[key];
  const count=favorite.n+underdog.n;
  const heading=el('div','split-heading');
  heading.append(el('strong','',label),el('span','',count?underdog.n+' из '+count+' · '+pct(underdog.n/count):'Нет выборов'));
  panel.append(heading);
  if(count){
   const bar=el('div','chance-line'),fill=el('span');
   fill.style.width=100*favorite.n/count+'%';
   bar.append(fill);
   const stats=el('div','chance-labels');
   const hits=({won,n})=>n?won+' / '+n+' верно':'Нет выборов';
   stats.append(el('span','','За фаворита · '+hits(favorite)),el('span','','Против · '+hits(underdog)));
   panel.append(bar,stats);
  }
  panel.append(el('small','muted','Ниже порога · '+below+'   /   Равные коэффициенты · '+even));
  if(examples.length){
   const log=el('details');
   log.append(el('summary','','Выборы против фаворита · '+examples.length));
   for(const e of [...examples].sort((a,b)=>Date.parse(b.kickoff)-Date.parse(a.kickoff))){
    const won=e.team===e.winner;
    const line=el('div','against-row');
    line.append(el('strong',won?'win':'loss',(won?'Угадано':'Промах')+' · '+e.team+' ('+e.odds.toFixed(2)+')'),
     el('small','',dateLong(e.kickoff)+' · Фаворит — '+e.favorite),
     el('small','muted',e.source+' · линия '+dateLong(e.observedAt)+' МСК'));
    log.append(line);
   }
   panel.append(log);
  }
 }
 root.append(panel);
}
function renderPublishedPrices(root,audit){
 const priced=audit.bands.reduce((count,b)=>count+b.priced,0);
 if(!priced&&!audit.pairs.length)return;
 const panel=el('details'),grid=el('div','comp-grid');
 panel.append(el('summary','','Коэффициенты · '+priced+' из '+audit.settled+' сверенных'),
  paragraph('muted','Основные выборы от 55%. Расчёт по одной условной единице на выбор. Восстановили из более ранних записей того же матча · '+audit.recovered+'.'));
 for(const band of audit.bands){
  grid.append(compBox(band.label,pct(band.roi),band.wins+' попаданий из '+band.priced));
 }
 if(audit.model.priced){
  grid.append(compBox('Выбор BETS',pct(audit.model.roi),audit.model.wins+' из '+audit.model.priced),
   compBox('Фаворит букмекера',pct(audit.favorite.roi),audit.favorite.wins+' из '+audit.favorite.priced+' на тех же матчах'));
 }
 panel.append(grid);
 const test=el('details');
 test.append(el('summary','','История пар с кэфами 1,30–1,50'),
  paragraph('muted','Два разных матча одного дня, один букмекер. Оба прогноза должны быть известны до первого старта. Каждый матч используется один раз. Пары с техническим исходом пропускаются. Цены взяты из снимков и могли измениться к моменту первого старта.'));
 const result=audit.pairStats;
 test.append(paragraph('muted',result.priced?'Оба прогноза зашли в '+result.wins+' из '+result.priced+' пар · условный ROI '+pct(result.roi):'Пока нет рассчитанных пар.'));
 for(const {day,legs,odds,actual,technical,bookmaker} of audit.pairs){
  test.append(paragraph('muted',day+' · '+legs.map(l=>l.team+' '+l.odds.toFixed(2)).join(' + ')+
   ' · '+bookmaker+' · '+odds.toFixed(2)+' · '+(technical?'технический исход':actual===null?'ждём итог':actual?'зашло':'промах')));
 }
 panel.append(test);
 root.append(panel);
}
function renderDaily(root){
 const chooser=el('input');chooser.type='date';chooser.value=filters.reviewDay??dayFmt.format(Date.now());
 chooser.setAttribute('aria-label','Конец периода');
 chooser.onchange=()=>{if(chooser.value)filters.reviewDay=chooser.value;renderWorkspace()};
 const period=el('select');period.setAttribute('aria-label','Период итогов');
 period.replaceChildren(...[1,2,7,14,30,90].map(n=>new Option(n===1?'Один день':n===2?'Два дня':n+' дней',n)));
 period.value=filters.reviewPeriod??1;
 period.onchange=()=>{filters.reviewPeriod=Number(period.value);renderWorkspace()};
 const format=el('select');format.setAttribute('aria-label','Формат серии');
 format.replaceChildren(new Option('Все форматы','all'),...['Bo1','Bo3','Bo5','Bo7'].map(name=>new Option(name,name)));
 format.value=filters.reviewFormat??'all';
 format.onchange=()=>{filters.reviewFormat=format.value;renderWorkspace()};
 const reload=el('button','tab','Обновить');reload.type='button';reload.onclick=()=>load({manual:true});
 const controls=el('div','tabs');controls.append(chooser,period,format,reload);root.append(controls);
 const audit=fixtureStatus?.learning;
 if(audit?.models){
  const panel=el('details'),cards=el('div','comp-grid');
  panel.append(el('summary','','Автокалибровка · '+audit.available+' матчей'),
   paragraph('muted','На '+dateLong(audit.cutoff)+' МСК за последние 180 дней. Только текущая версия. Период итогов на расчёт не влияет.'));
  for(const [key,name] of [['primary','Лайв'],['control','Контролька']]){
   const m=audit.models[key];
   cards.append(compBox(name,m.enabled?'Поправка включена':m.reason==='sample'?'Копим результаты':'Поправка отклонена',
    m.before?'Ошибка Брайера '+m.before.brier.toFixed(4)+' → '+m.after.brier.toFixed(4)+' · попадания '+m.before.correct+' → '+m.after.correct+' из '+audit.test:
    'Обучение '+audit.train+' из 150 · проверка '+audit.test+' из 80'));
  }
  panel.append(cards,paragraph('muted','Чем меньше ошибка Брайера, тем точнее проценты. Для включения поправки должны улучшиться обе метрики ошибки без потери попаданий. Минимум пять дней проверки.'));
  root.append(panel);
 }
 const recordedRows=dailyRows({day:chooser.value,from:reviewPeriod(chooser.value,Number(period.value)),
  fixtures,journal,matches:scheduleResults,now:Date.now()}).filter(({forecast})=>forecast?.game==='cs2'&&
   forecast.probabilityBasis!=='map'&&(format.value==='all'||forecast.format===format.value));
 const rows=verifiedForecastRows(recordedRows,'cs2');
 const status=tally(recordedRows);
 root.append(paragraph('muted','Записано: '+status.total+' · Сверено: '+rows.length+
  ' · До старта: '+status.upcoming+' · Ждут результата: '+status.pending+
  (status.technical?' · Технический результат: '+status.technical:'')));
 const sourceRows=['cs2-results','cs2-results-by-id','agenda-results'].map(key=>fixtureStatus?.sources?.[key]).filter(Boolean);
 const resultStamp=sourceRows.map(s=>s.lastSuccessAt??(s.ok?s.checkedAt:null)).filter(Boolean).sort().at(-1);
 const dateFeed=fixtureStatus?.sources?.['cs2-results'];
 const resultHealth=dateFeed?.ok===false||dateFeed?.partial===true;
 root.append(paragraph('muted','Итоги источников: '+(resultStamp?dateLong(resultStamp)+' МСК':'нет подтверждённого обновления')+
  (resultHealth?' · Дневная лента неполная, часть результатов может запаздывать.':'')));
 const buckets=dailyWinnerBuckets(recordedRows);
 const picks=rows.filter(({forecast})=>hasConfirmedCs2Format(forecast.format)&&publishedWinnerPick(forecast));
 const t=tally(picks), grid=el('div','comp-grid');
 grid.append(compBox('Сверенные прогнозы победителя',t.total),compBox('Точность',t.total?pct(t.won/t.total):'—'));
 const labels={won:'Попадания',lost:'Промахи',pending:'Ждут результата',technical:'Технический итог',upcoming:'До старта',noPick:'Без опубликованного выбора'};
 for(const [key,label] of Object.entries(labels)){
  const group=buckets[key];const section=el('details');
  section.append(el('summary','',''+label+' · '+group.length));
  if(!group.length)section.append(paragraph('muted','Нет матчей в выбранном периоде.'));
  for(const {forecast:f,winner,source} of group){
   const detail=(key==='noPick'?'Без выбора':f.pick+' · '+pct(f.probability))+
    (winner?' · Победитель: '+winner:'')+(source?' · '+source:'');
   section.append(compBox(shortTime(f.kickoff)+' · '+f.a+' — '+f.b,detail));
  }
  grid.append(section);
 }
 root.append(grid);
 const activeWinner=research?.games?.cs2?.winner;
 const activeVersion=activeWinner?.approved&&research.version?activeWinner.selected+'@'+research.version:null;
 const currentModelRows=rows.filter(({forecast})=>forecast.model===activeVersion);
 const changed=currentModelRows.filter(row=>row.forecast.adjustment?.version==='opponents-v1'&&compareCs2Forecast(row.forecast));
 if(changed.length){
  const check=el('details'),grid=el('div','comp-grid');
  check.append(el('summary','','Сила соперников · проверка на '+changed.length+' сериях'));
  for(const [key,label] of [['primary','Лайв'],['control','Контролька']]){
   const scores=[0,1].map(after=>{
    let hits=0,brier=0;
    for(const {forecast:f,winner} of changed){
     const p=after?(f.learning?.base[key]??(key==='primary'?f.probabilityA:f.control.probabilityA)):f.adjustment[key];
     const actual=Number(winner===f.a);
     hits+=Number(p!==.5&&Number(p>.5)===actual);
     brier+=(p-actual)**2;
    }
    return hits+' верно · Brier '+(brier/changed.length).toFixed(4);
   });
   grid.append(compBox(label,scores[1],'До поправки · '+scores[0]));
  }
  check.append(grid,paragraph('muted','Сравнение на одних и тех же сериях без порога 55%. При равных шансах попадание не засчитывается. Для Brier меньше — лучше.'));
  root.append(check);
 }
 const fixed=pairedFixedWindow(currentModelRows,journal);
 const fixedPanel=el('details'),fixedGrid=el('div','comp-grid');
 fixedPanel.append(el('summary','','Снимок за 60–120 минут до старта · '+fixed.all.n+' серий'),
  paragraph('muted','Одна сохранённая запись на серию, ближайшая к 90 минутам. Сравнение на одних и тех же матчах. Brier: меньше значит точнее вероятности.'));
 for(const [label,x,market] of [['Обе модели',fixed.all,false],['Модели и линия без маржи',fixed.priced,true],
  ['Есть данные по обоим составам',fixed.lineups.confirmed,false],['Не хватает составов',fixed.lineups.missing,false],
  ['Доступен выбор карт или учтены карты',fixed.maps.observed,false],['Нет этих данных по картам',fixed.maps.missing,false]]){
  fixedGrid.append(compBox(label,x.n+' серий',x.n?'Лайв '+(x.primary/x.n).toFixed(3)+' · Контролька '+(x.control/x.n).toFixed(3)+
   (market?' · Линия '+(x.market/x.n).toFixed(3):''):'Пока нет сверенных записей'));
 }
 fixedPanel.append(fixedGrid,paragraph('muted','Наличие данных по составам и картам не доказывает, что они улучшили модель. Для этого нужна отдельная проверка на новых сериях.'));
 root.append(fixedPanel);
 const marketComparison=compareCs2Market(currentModelRows,journal);
 renderMarketSplits(root,marketComparison);
 renderPublishedPrices(root,comparePublishedCs2Prices(recordedRows,journal));
 const priced=pricedResults(picks);
 const control=forecast=>{
  const ref=compareCs2Forecast(forecast)?.reference;
  return ref?.probability>=.55?ref:null;
 };
 if(rows.length){
  const streaks=el('details'),streakCards=el('div','comp-grid');
  streaks.append(el('summary','','Промахи подряд'),
   paragraph('muted','Сверенные выборы от 55% в выбранном периоде. Порядок по времени старта, при одинаковом старте — по ID серии.'));
  for(const [label,pick] of [
   ['Лайв',row=>publishedWinnerPick(row.forecast)],
   ['Контролька',row=>control(row.forecast)?.team],
  ]){
   const {settled,losses,current,longest,runsOfAtLeast}=losingStreaks(rows,pick);
   if(!settled)continue;
   streakCards.append(compBox(label,'Максимум подряд · '+longest,
    losses+' промахов из '+settled+' · текущая серия '+current+' · 2+ подряд '+runsOfAtLeast[2]+
    ' · 3+ подряд '+runsOfAtLeast[3]+' · 4+ подряд '+runsOfAtLeast[4]+' · 5+ подряд '+runsOfAtLeast[5]));
  }
  if(streakCards.childElementCount){streaks.append(streakCards);root.append(streaks);}
 }
 const controlCount=rows.filter(({forecast})=>control(forecast)).length;
 const controlPriced=pricedResults(rows,control);
 const returns=el('div','comp-grid');
 returns.append(compBox('С предматчевым коэффициентом',priced.all.priced+' из '+t.total),
  compBox('ROI по всем прогнозам с ценой',pct(priced.all.roi),priced.all.priced?'Расчёт по 1 условной единице на прогноз':'Пока нет сверенных прогнозов с ценой'),
  compBox('ROI Контрольки по сохранённой линии',pct(controlPriced.all.roi),
   controlPriced.all.priced+' из '+controlCount+' прогнозов с ценой · 1 единица на выбор'),
  compBox('ROI при положительной оценке доходности',pct(priced.positive.roi),priced.positive.priced+' сверенных прогнозов'));
 root.append(returns);
 renderSelectionReplay(root,{day:chooser.value,game:'cs2',format:format.value,now:Date.now()});
 const bands=confidenceBreakdown(rows);
 if(bands.some(band=>band.settled)){
  const details=el('details'),grid=el('div','comp-grid');
  details.append(el('summary','','Оценка модели и фактические попадания'));
  for(const {min,max,settled,won,expectedWins} of bands){
   const label=max===null?'От '+pct(min):pct(min)+' — менее '+pct(max);
   const summary=settled?won+' из '+settled+' · модель в среднем дала '+pct(expectedWins/settled):'Нет завершённых матчей';
   grid.append(compBox(label,settled?pct(won/settled):'—',summary+(max===.55?' · без выбора победителя':'')));
  }
  details.append(grid);
  root.append(details);
 }
 const recordedTotals=totalTally(rows);
 const totals=totalTally(rows.filter(({total})=>hasPublishedTotalPick(total)));
 if(recordedTotals.resolved){
  const grid=el('div','comp-grid');
  grid.append(compBox('Количество карт · сверенные прогнозы',totals.resolved),
   compBox('Точность',totals.decisive?pct(totals.correct/totals.decisive):'—',totals.correct+' / '+totals.decisive+' прогнозов с выбором'),
   compBox('Оценки без выбора тотала',recordedTotals.resolved-totals.resolved));
  root.append(grid);
 }
 const review=errorReview(picks);
 if(review.misses){
  const details=el('details');details.append(el('summary','','Разбор промахов · '+review.misses),
   paragraph('muted',review.confident+' ошибок при вероятности от 65% · '+review.disagreement+' с расхождением с рейтинговой моделью'));
  for(const {forecast,winner,error} of review.latest)details.append(compBox(forecast.a+' — '+forecast.b,
   forecast.pick+' · '+pct(forecast.probability),'Победитель '+winner+(error?.disagreement?' · рейтинговая модель выбрала иначе':'')));
  root.append(details);
 }
 const blend=compareCs2Blend(currentModelRows);
 if(blend.matches){
  const section=el('details'),grid=el('div','comp-grid');
  section.append(el('summary','','Лайв и Контролька · '+blend.matches+' общих серий'));
  for(const [key,label] of [['primary','Лайв'],['control','Контролька'],]){
   const stat=blend.totals[key];
   grid.append(compBox(label,stat.correct+' попаданий · '+(stat.decided-stat.correct)+' промахов',
    'Brier '+stat.brier.toFixed(3)+(blend.matches>stat.decided?' · Равные шансы: '+(blend.matches-stat.decided):'')));
  }
  const calibration=el('details');
  calibration.append(el('summary','','Уверенность и фактические попадания'),
   paragraph('muted','Диапазон определяется оценкой каждой модели. Число серий внутри диапазона может различаться.'));
  for(const [key,label] of [['primary','Лайв'],['control','Контролька'],]){
   const bands=el('div','comp-grid');
   calibration.append(el('h3','analysis-head',label),bands);
   for(const {min,max,n,correct,expected} of blend.totals[key].bands){
    if(!n)continue;
    const title=max===null?'От '+pct(min):pct(min)+' — менее '+pct(max);
    bands.append(compBox(title,correct+' из '+n+' · '+pct(correct/n),
     'Средний прогноз '+pct(expected/n)));
   }
   if(!bands.childElementCount)bands.append(paragraph('muted','В этом периоде были только оценки 50/50.'));
  }
  section.append(grid,calibration);root.append(section);
 }
 const liveComparison=compareCs2Live(rows,journal);
 const liveSection=el('details');
 liveSection.append(el('summary','','CS2 Bo3 · Проверка live-оценок'));
 for(const [maps,label] of [[1,'После первой карты'],[2,'При счёте 1:1']]){
  const stat=liveComparison.get(maps);
  liveSection.append(stat?compBox(label,stat.n+' серий','Brier · live '+(stat.live/stat.n).toFixed(3)+' · до матча '+(stat.prematch/stat.n).toFixed(3))
   :paragraph('muted',label+' · пока нет сверенных записей.'));
 }
 root.append(liveSection);
 renderPaperLiveResults(root,chooser.value);
 const marketSection=el('details');
 marketSection.append(el('summary','','CS2 · Лайв, Контролька и рынок'));
 if(marketComparison.matches){
  const grid=el('div','comp-grid');
  for(const [key,label] of [['primary','Лайв'],['control','Контролька'],['market','Рынок']]){
   const {correct,decided,brier}=marketComparison.totals[key];
   grid.append(compBox(label,correct+' / '+decided,'Попадания · Brier '+brier.toFixed(3)));
  }
  const recovered=marketComparison.recovered;
  marketSection.append(grid,paragraph('muted','Общая выборка · '+marketComparison.matches+' из '+currentModelRows.length+' завершённых серий текущей модели. '+
   (recovered?'С более ранней линией из журнала: '+recovered+'. ':'')+
   'Вероятности рынка нормализованы без маржи. При 50% фаворита нет. Меньше Brier — лучше.'));
 }else marketSection.append(paragraph('muted','За этот период нет завершённых серий с обеими оценками и проверенной предматчевой линией.'));
 root.append(marketSection);
 const coverage=cs2CoverageResults(currentModelRows);
 if(coverage.matches){
  const section=el('details');
  section.append(el('summary','','CS2 · что даёт резервный отбор'));
  const grid=el('div','comp-grid');
  for(const [label,stats] of [['Основной выбор',coverage.primary],['Резервный выбор рейтинговой модели',coverage.reserve],['Вместе',coverage.expanded]]){
   grid.append(compBox(label,stats.won+' / '+stats.total,stats.total?pct(stats.won/stats.total)+' точность':'Нет выборов'));
  }
  const {reserve,conflicts}=coverage;
  grid.append(compBox('Резерв при разногласии',conflicts.won+' / '+conflicts.total),
   compBox('Резерв без разногласия',(reserve.won-conflicts.won)+' / '+(reserve.total-conflicts.total)));
  section.append(grid,paragraph('muted','Проверка правила по '+coverage.matches+' завершённым матчам с сохранёнными предматчевыми оценками обеих моделей.'));
  root.append(section);
 }
 const paired=cs2ComparisonResults(currentModelRows);
 if(paired.size){
  const section=el('details');
  const name='Лайв';
  section.append(el('summary','','CS2 · '+name+' и Контролька на одних и тех же матчах'));
  const all=[...paired.values()].reduce((sum,group)=>({
   matches:sum.matches+group.matches,primaryWins:sum.primaryWins+group.primaryWins,
   referenceWins:sum.referenceWins+group.referenceWins,
   primaryError:sum.primaryError+group.primaryError,
   referenceError:sum.referenceError+group.referenceError
  }),{matches:0,primaryWins:0,referenceWins:0,primaryError:0,referenceError:0});
  const grid=el('div','comp-grid');
  grid.append(compBox('Ошибка вероятностей · Brier',
   (all.primaryError/all.matches).toFixed(3)+' / '+(all.referenceError/all.matches).toFixed(3),
   'Основная / рейтинговая на тех же '+all.matches+' матчах. Ниже — лучше.'));
  for(const [label,group] of [['Все общие матчи',all],...Object.entries(comparisonLabels).map(([key,label])=>[label,paired.get(key)])]){
   if(!group)continue;
   grid.append(compBox(label,group.matches+' матчей','Попадания · основная '+group.primaryWins+' / '+group.matches+
    ' · рейтинговая '+group.referenceWins+' / '+group.matches));
  }
  section.append(grid,paragraph('muted','Сравнение включает оценки ниже 55%. При 50% фаворита нет. У резервного отбора своя статистика.'));
  root.append(section);
 }
 if(format.value==='all')historicalResearch(root);
 if(!rows.length)root.append(paragraph('muted','За этот период нет прогнозов с подтверждённым результатом.'));
 for(const {forecast,winner,total,totalSaved,totalActual,actualMaps,source} of rows){
  const pick=publishedWinnerPick(forecast);
  const label=pick?pick+' · '+pct(forecast.probability):'Без выбора победителя';
  const result=(pick?(winner===pick?'Попадание':'Промах')+' · ':'')+'Победитель '+winner;
  const row=compBox(shortTime(forecast.kickoff)+' · '+forecast.a+' — '+forecast.b,label,result);
  const reserve=cs2ReservePick(forecast);
  if(reserve)row.append(paragraph('muted','Резерв · '+modelFavorite(reserve)+' · '+(reserve.team===winner?'попадание':'промах')));
  if(totalSaved){
   const line=String(total.line).replace('.',',');
   row.append(paragraph('muted',(hasPublishedTotalPick(total)?'Предматчевый тотал':'Оценка без выбора тотала')+
    ' · ТБ '+line+' '+pct(total.over)+' / ТМ '+line+' '+pct(total.under)));
   if(typeof totalActual==='boolean')row.append(paragraph('muted','Итог · '+actualMaps+' карт · '+(totalActual?'ТБ ':'ТМ ')+line));
   else row.append(paragraph('muted','Итог по картам не подтверждён'));
  }else if(actualMaps!==null)row.append(paragraph('muted','Итог · '+actualMaps+' карт'));
  if(source)row.append(paragraph('muted','Источник итога · '+source));
  root.append(row);
 }
}
function renderWorkspace(){
 const isDaily=filters.view==='daily';
 $('page-name').textContent=isDaily?'Итоги':'Матчи';
 $('shortlist').hidden=isDaily;
 $('today-date').textContent=new Intl.DateTimeFormat('ru-RU',{timeZone:moscow,weekday:'long',day:'numeric',month:'long'}).format(Date.now())+' · МСК';
 $('workspace-matches').hidden=isDaily;
 $('workspace-report').hidden=!isDaily;
 for(const button of document.querySelectorAll('[data-view]')){
  const active=button.dataset.view===filters.view;
  button.classList.toggle('active',active);
  button.setAttribute('aria-pressed',String(active));
 }
 $('today-selection').hidden=isDaily;
 if(!isDaily){renderTodaySelection();return}
 const root=$('workspace-content');root.replaceChildren();renderDaily(root);
}
function updateFilters(){
 expanded=false;
 const rows=activeFixtures();
 if(!rows.some(row=>row.id===selected?.id))selected=rows[0]??null;
 renderFixtures();renderAnalysis();renderWorkspace();
}
for(const btn of document.querySelectorAll('[data-view]'))btn.onclick=()=>{
 filters.view=btn.dataset.view;
 const url=new URL(location.href);
 if(filters.view==='today')url.searchParams.delete('selection');
 url.hash=filters.view==='daily'?'daily':'';
 history.replaceState(null,'',url);
 updateFilters();
};
$('team-search').oninput=updateFilters;
for(const btn of document.querySelectorAll('[data-period]'))btn.onclick=()=>{
 filters.period=btn.dataset.period;
 updateFilters();
};
function setConfidence(value){
 filters.confidence=value;
 $('prematch-confidence').value=value;
 updateFilters();
}
$('prematch-confidence').onchange=event=>setConfidence(event.target.value);
load();
let pwaRegistration;
function refreshVisible(){
 if(document.visibilityState!=='visible')return;
 load();
 pwaRegistration?.update().catch(()=>{});
}
setInterval(refreshVisible,90000);
if('serviceWorker' in navigator){
 const workers=navigator.serviceWorker;
 let hadController=Boolean(workers.controller);
 workers.addEventListener('controllerchange',()=>{
  if(hadController)location.reload();
  hadController=true;
 });
 window.addEventListener('load',async()=>{
  try{pwaRegistration=await workers.register('./sw.js',{scope:'./',updateViaCache:'none'})}catch{}
 });
 document.addEventListener('visibilitychange',refreshVisible);
 window.addEventListener('online',refreshVisible);
}
