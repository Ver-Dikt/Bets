import json, math, sys, collections as C, heapq
from pathlib import Path
from datetime import datetime
import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.preprocessing import StandardScaler
from sklearn.pipeline import make_pipeline
from sklearn.metrics import log_loss,brier_score_loss
from lightgbm import LGBMClassifier
root=Path(sys.argv[1]) if len(sys.argv)>1 else Path('/mnt/data/bets_audit')
def ts(s):
 try:return datetime.fromisoformat(s.replace('Z','+00:00')).timestamp()
 except:return None
D=86400; data={}; bad={'cs-91224','cs-91192','cs-91031','cs-134535'}; conflict=set(); count=C.Counter()
for p in sorted((root/'data/tmp/raw-cs2').glob('*.json')):
 z=json.load(open(p))
 for tier in z['data']['tiers'].values():
  for m in tier.get('matches',[]):
   count['raw']+=1;i='cs-'+str(m['id']);a,b,w=[str(m.get(k)) for k in ('team1_id','team2_id','winner_team_id')];s=[m.get(k) for k in ('team1_score','team2_score')];t=ts(m.get('start_date'));f=ts(m.get('end_date'))
   if m.get('status')!='finished':count['raw_nonfinished']+=1;bad.add(i);continue
   if all(isinstance(v,int) and v>=0 for v in s) and s[0]!=s[1] and w in (a,b) and (s[0]>s[1])!=(w==a):conflict.add(i);continue
   if not t or w not in (a,b) or a==b or 'None' in (a,b):count['invalid']+=1;continue
   bo=m.get('bo_type');data[i]=(i,t,f if f and f>t else t+D,a,b,int(w==a),bo)
snap=json.load(open(root/'data/tmp/end-30/snapshot.json'))['matches'];count['dota_maps']=sum(m['discipline']=='dota' for m in snap);count['dota_series_ids']=sum(m['discipline']=='dota' and bool(m.get('seriesId')) for m in snap)
for m in snap:
 if m['discipline']!='cs2':continue
 count['snapshot_cs2']+=1;i=m['id'];t=ts(m.get('date'));f=ts(m.get('finishedAt'));o=ts(m.get('resultObservedAt'));ids=m.get('providerTeamIds')
 if m.get('resultKind')=='technical':bad.add(i);count['snapshot_technical']+=1;continue
 if not t or not ids or len(ids)!=2 or not all(ids) or ids[0]==ids[1] or m['winner'] not in (m['a'],m['b']):count['invalid']+=1;continue
 a,b=map(str,ids);y=int(m['winner']==m['a']);fmt=m.get('format');bo=int(fmt[2:]) if fmt in ('Bo1','Bo3','Bo5','Bo7') else None
 if i in data:
  old=data[i];count['overlap']+=1
  if old[3 if old[5] else 4]!=(a if y else b) or set(old[3:5])!={a,b}:conflict.add(i)
 data[i]=(i,t,max(f if f and f>t else t+D,o or 0),a,b,y,bo)
rows=sorted([r for i,r in data.items() if i not in bad|conflict],key=lambda r:(r[1],r[0]));count['clean']=len(rows);count['conflicts']=len(conflict);count['quarantine']=len(bad|conflict)
def feats(cut):
 elo=C.defaultdict(float);dyn=C.defaultdict(float);last={};forms=C.defaultdict(lambda:C.deque(maxlen=12));heads=C.defaultdict(lambda:C.deque(maxlen=10));seen=C.Counter();q=[];out={}
 def sig(x):return 1/(1+10**(-x/400))
 def dec(a,t):return dyn[a]*2**(-max(0,t-last.get(a,t))/(200*D))
 for r in rows:
  i,t,k,a,b,y,bo=r
  if t<cut:continue
  while q and q[0][0]<t:
   _,_,(_,_,kt,aa,bb,yy,_)=heapq.heappop(q);d=24*(yy-sig(elo[aa]-elo[bb]));elo[aa]+=d;elo[bb]-=d;ra,rb=dec(aa,kt),dec(bb,kt);d=32*(yy-sig(ra-rb));dyn[aa]=ra+d;dyn[bb]=rb-d;last[aa]=last[bb]=kt;forms[aa].append(yy);forms[bb].append(1-yy);key=tuple(sorted((aa,bb)));heads[key].append(yy if aa==key[0] else 1-yy);seen[aa]+=1;seen[bb]+=1
  if min(seen[a],seen[b])>=10:
   ea=sig(elo[a]-elo[b]);da=sig(dec(a,t)-dec(b,t));fa=(sum(forms[a])+3)/(len(forms[a])+6);fb=(sum(forms[b])+3)/(len(forms[b])+6);key=tuple(sorted((a,b)));h=(sum(heads[key])+4)/(len(heads[key])+8);h=h if a==key[0] else 1-h;legacy=.65*ea+.25*(.5+.75*(fa-fb))+.10*h
   out[i]=(r,np.array([elo[a]-elo[b],dec(a,t)-dec(b,t),fa-fb,h-.5,math.log1p(seen[a])-math.log1p(seen[b]),min(60,(t-last[a])/D)-min(60,(t-last[b])/D),int(bo==3),int(bo==5)]),legacy,da)
  heapq.heappush(q,(k,i,r))
 return out
F={'short':feats(ts('2025-11-30')),'long':feats(ts('2024-11-30'))};start=ts('2026-05-01');end=ts('2026-12-01');tests=sorted([i for i in F['short'].keys()&F['long'].keys() if start<=F['long'][i][0][1]<end and F['long'][i][0][2]<end],key=lambda i:(F['long'][i][0][1],i));print(count,len(tests),flush=True)
pred={i:{} for i in tests};folds=[];sign=np.array([-1]*6+[1]*2)
for month in range(5,12):
 lo=ts(f'2026-{month:02}-01');hi=ts(f'2026-{month+1:02}-01');ids=[i for i in tests if lo<=F['long'][i][0][1]<hi];fold={'month':month,'n':len(ids),'train':{}};print('fold',month,len(ids),flush=True)
 for hist,f in F.items():
  avail=[v for v in f.values() if v[0][1]<lo and v[0][2]<lo];testX=np.array([f[i][1] for i in ids]);
  for window in ('365d','all'):
   train=[v for v in avail if window=='all' or v[0][1]>=lo-365*D];X=np.array([v[1] for v in train]);y=np.array([v[0][5] for v in train]);X=np.concatenate((X,X*sign));y=np.concatenate((y,1-y));fold['train'][hist+'_'+window]=len(train)
   for name,model in [('logistic',make_pipeline(StandardScaler(),LogisticRegression(C=1,max_iter=400))),('lgbm',LGBMClassifier(n_estimators=100,num_leaves=15,learning_rate=.04,min_child_samples=80,verbosity=-1,n_jobs=2,random_state=42))]:
    model.fit(X,y);p=(model.predict_proba(testX)[:,1]+1-model.predict_proba(testX*sign)[:,1])/2
    for i,prob in zip(ids,p):pred[i][f'{name}_{hist}_{window}']=float(prob)
  for i in ids:pred[i]['legacy_'+hist]=f[i][2];pred[i]['dynamic_'+hist]=f[i][3]
 folds.append(fold)
y=np.array([F['long'][i][0][5] for i in tests]);metrics={}
for m in sorted(pred[tests[0]]):
 p=np.array([pred[i][m] for i in tests]);hits=((p>.5)&(y==1))|((p<.5)&(y==0));metrics[m]={'n':len(y),'hits':int(hits.sum()),'accuracy':float(hits.mean()),'ties':int((p==.5).sum()),'brier':float(brier_score_loss(y,p)),'logloss':float(log_loss(y,p,labels=[0,1])),'confidence':{str(t):{'n':int((np.maximum(p,1-p)>=t).sum()),'hits':int((hits&(np.maximum(p,1-p)>=t)).sum())} for t in [.55,.6,.7]}}
report={'protocol':'Independent reduced-feature replay, not production model; monthly OOS; fixed history start; no odds; tie is no hit','counts':dict(count),'test_period':['2026-05-01','2026-11-30'],'folds':folds,'metrics':metrics,'conflict_ids':sorted(conflict),'test_candidates':sum(start<=r[1]<end and r[2]<end for r in rows),'test_rows':[{'id':i,'start':F['long'][i][0][1],'knownAt':F['long'][i][0][2],'actual':int(F['long'][i][0][5]),'probabilities':pred[i]} for i in tests]}
(root/'rolling_report.json').write_text(json.dumps(report,indent=2)); print(json.dumps({k:v for k,v in report.items() if k!='test_rows'},indent=2))
