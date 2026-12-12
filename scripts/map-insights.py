#!/usr/bin/env python3
"""Compute independent map-level CS2 estimates with actual MIT csgopred MapModel.
Uses only verified map events before each scheduled fixture. Observed veto and simulated scenarios are labelled separately.
"""
from __future__ import annotations
import json
import pathlib
import sys
from collections import Counter
from datetime import datetime, timedelta, timezone

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT / 'vendor' / 'csgopred'))
from map_elo import MapModel, _expected  # type: ignore

ARCHIVE = ROOT / 'data' / 'private' / 'maps.json'
FIXTURES = ROOT / 'data' / 'public' / 'fixtures.json'
OUTPUT = ROOT / 'data' / 'public' / 'map-insights.json'

def load(path: pathlib.Path, default: dict) -> dict:
    try:
        return json.loads(path.read_text(encoding='utf-8'))
    except FileNotFoundError:
        return default

def safe_time(value: str) -> datetime:
    return datetime.fromisoformat(value.replace('Z', '+00:00')).astimezone(timezone.utc)

def map_state(maps, before):
    # A day of delay for old map rows without a verified end time.
    rows = sorted((m for m in maps if m.get('resultKind') != 'technical'
                   and m.get('a') and m.get('b') and m['a'] != m['b']
                   and m.get('winner') in (m['a'], m['b']) and m.get('map')
                   and safe_time(m['date']) + timedelta(days=1) < before
                   and all(not m.get(field) or safe_time(m[field]) < before
                           for field in ('finishedAt','resultObservedAt'))),key=lambda m:m['date'])
    model, counts, recent = MapModel(), Counter(), Counter()
    seen=set()
    for m in rows:
        if m['id'] in seen:
            continue
        seen.add(m['id'])
        left,right=m['a'],m['b']
        model.update_map(left,right,m['map'],m['winner']==left,1500.,1500.)
        counts.update([left,right])
        if safe_time(m['date']) >= before-timedelta(days=45):
            recent[m['map']] += 1
    return model,counts,[name for name,n in recent.most_common(7) if n>=10],rows[-1]['date'] if rows else None

def simulate(pool, probs, first, size):
    remaining=list(pool)
    picks=[]
    # Two opening bans in Bo3 / Bo5, then alternating picks and remaining bans.
    order={1:'BBBBBB',3:'BBPPBB',5:'BBPPPP'}[size]
    for i,action in enumerate(order):
        side=(first+i)%2
        choose=max if (action=='P')==(side==0) else min
        item=choose(remaining,key=lambda name:probs[name])
        remaining.remove(item)
        if action=='P':
            picks.append(item)
    return picks+remaining

def win_probability(ps):
    dist=[1.]
    for p in ps:
        dist=[v*(1-p)+u*p for v,u in zip(dist+[0.],[0.]+dist)]
    return sum(dist[len(ps)//2+1:])

def build_insight(fixture, maps, state=None, now=None):
    ids=fixture.get('providerIds')
    if not ids or len(ids)!=2 or not all(ids) or str(ids[0])==str(ids[1]):
        return {'status':'missing-team-identifiers'}
    a,b=['bo3:'+str(x) for x in ids]
    before=min(safe_time(fixture['date']),now or datetime.now(timezone.utc))
    model,counts,pool,last=state or map_state(maps,before)
    if min(counts[a],counts[b])<10:
        return {'status':'insufficient-maps','teamAMaps':counts[a],'teamBMaps':counts[b],'required':10}
    scout=fixture.get('scouting') or {}
    veto=scout.get('veto',[]) if scout.get('observedAt') and safe_time(scout['observedAt'])<before else []
    fmt=(fixture.get('format') or '').lower()
    size={'bo1':1,'bo3':3,'bo5':5}.get(fmt)
    selected=[v['map'] for v in veto if v['action'] in ('picked','leftover')]
    confirmed=bool(size and len(veto)==7 and len(set(v['map'] for v in veto))==7 and len(selected)==size
                   and veto[-1]['action']=='leftover' and all(v['action'] in ('banned','picked') for v in veto[:-1])
                   and all(sum(v.get('side')==i for v in veto)==3 and
                           sum(v.get('side')==i and v['action']=='picked' for v in veto)==size//2 for i in [0,1]))
    if confirmed:
        pool=[v['map'] for v in veto]
    rows=[]
    for mp in pool:
        left,right=model.games.get((a,mp),0),model.games.get((b,mp),0)
        p=_expected(model.map_rating(a,mp,1500.),model.map_rating(b,mp,1500.))
        rows.append(dict(map=mp,probA=p,mapsA=left,mapsB=right))
    result=dict(status='map-analysis',teamAMaps=counts[a],teamBMaps=counts[b],teamIds=ids,
                availableAt=before.isoformat(),format=fixture.get('format'),maps=rows,
                lastMap=last,model='Map Elo v2',confirmedVeto=confirmed)
    if not size or len(pool)!=7:
        result['caution']='Недостаточно данных о формате или наборе карт.'
        return result
    probs={row['map']:row['probA'] for row in rows}
    scenarios=[selected] if confirmed else [simulate(pool,probs,i,size) for i in (0,1)]
    result.update(scenarios=scenarios,vetoEstimate=scenarios[0],
                  caution='Порядок карт взят с Dust2.us.' if confirmed else 'Набор карт оценён по архиву за 45 дней. Показаны оба варианта первого выбора.')
    if all(model.games.get((team,mp),0)>=1 for team in (a,b) for scenario in scenarios for mp in scenario):
        result['seriesProbabilityA']=sum(win_probability([probs[mp] for mp in scenario]) for scenario in scenarios)/len(scenarios)
    else:
        result['caution']+=' По одной из карт у команды нет истории. Поправка отключена.'
    return result

def main() -> None:
    raw=load(ARCHIVE,{'matches':[]})
    stream='--stdin' in sys.argv
    games=json.load(sys.stdin) if stream else load(FIXTURES,{'fixtures':[]})
    rows=raw.get('matches',[])
    if not isinstance(rows,list): raise ValueError('Corrupted map archive')
    fixtures=[f for f in games.get('fixtures',[])
              if f.get('game')=='cs2' and f.get('status')=='upcoming']
    now=datetime.now(timezone.utc)
    state=map_state(rows,now)
    insights={}
    for fixture in fixtures:
        try:
            if safe_time(fixture['date'])>now:
                insights[fixture['id']]=build_insight(fixture,rows,state,now)
        except (ValueError,TypeError,KeyError) as error:
            insights[fixture['id']]={'status':'bad-data','reason':str(error)[:150]}
    report={'schemaVersion':1,'generatedAt':datetime.now(timezone.utc).isoformat(),
            'source':'verified bo3.gg map scores via MIT Aokua/csgopred map model',
            'historicalMaps':len(rows),'insights':insights}
    if stream:
        print(json.dumps(report,ensure_ascii=False,allow_nan=False))
        return
    OUTPUT.parent.mkdir(parents=True,exist_ok=True)
    OUTPUT.write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    print('MapModel: historicalMaps',len(rows),'upcomingCS2',len(fixtures),
          'analysed',sum(x.get('status')=='map-analysis' for x in insights.values()))

if __name__=='__main__':
    main()
