"""Chronological paired test of two existing CS2 models. No deployment or retraining of the live bundle."""
import sys, json, heapq, importlib.util
from pathlib import Path
from collections import defaultdict
from datetime import datetime, timedelta
import numpy as np

spec = importlib.util.spec_from_file_location('rolling', Path(__file__).with_name('research-rolling-cs2.py'))
r = importlib.util.module_from_spec(spec)
spec.loader.exec_module(r)
t = r.load_trainer()
source = json.loads(Path(sys.argv[1]).read_text())
data = sorted(source['games']['cs2'], key=lambda x: (x['date'], x['id']))
assert len({x['id'] for x in data}) == len(data)
point = lambda x: t.epoch(x['date'])
ratings = defaultdict(float)
last = {}
queue = []
def strength(team, at):
    return ratings[team] * 2 ** (-(at-last.get(team, at)) / (150*r.MS_DAY))

for row in data:
    at = point(row)
    while queue and queue[0][0] < at:
        when, _, game = heapq.heappop(queue)
        a,b = game['teams']
        left,right = strength(a,when),strength(b,when)
        delta = 32 * (game['actual']-1/(1+10**((right-left)/400)))
        ratings[a],ratings[b] = left+delta,right-delta
        last[a] = last[b] = when
    a,b = row['teams']
    row['rating'] = 1/(1+10**((strength(b,at)-strength(a,at))/400))
    if row['available'] > at:
        heapq.heappush(queue,(row['available'],row['id'],row))
rows = [x for x in data if x['eligible'] and x['available'] > point(x)]
results = defaultdict(list)
timestamps,actual = [],[]
for month in range(3,12):
    start = datetime(2026,month,1,tzinfo=r.MOSCOW)
    prior,lower,upper = [int(x.timestamp()*1000) for x in (start-timedelta(days=28),start,start.replace(month=month+1))]
    train = [x for x in rows if x['available'] < prior]
    calibration = [x for x in rows if prior <= point(x) and x['available'] < lower]
    test = [x for x in rows if lower <= point(x) < upper]
    assert min(len(train),len(calibration),len(test)) >= 100
    for name in ['lightGBM','lightRegularized']:
        results[name].extend(r.train_model(name,train,calibration,test,prior,t))
    for x in test:
        v = dict(zip(source['featureNames'],x['vector']))
        results['control'].append(t.expit(t.logit(v['legacy'])/.85))
        results['controlRecent'].append(.8*x['rating']+.15*(.5+.75*v['form10'])+.05*v['h2h'])
        results['controlOpp'].append(t.expit(t.logit(v['legacy'])/.85 + .65*v['opponentForm']))
        results['lightOpp'].append(t.expit(t.logit(results['lightGBM'][len(results['lightOpp'])])+.15*v['opponentForm']))
    actual.extend(t.labels(test,None))
    timestamps.extend(map(point,test))
for period,mask in [('March-August',np.array(timestamps)<datetime(2026,9,1,tzinfo=r.MOSCOW).timestamp()*1000),
                    ('September-November',np.array(timestamps)>=datetime(2026,9,1,tzinfo=r.MOSCOW).timestamp()*1000),
                    ('All',np.ones(len(actual),dtype=bool))]:
    y = np.array(actual)[mask]
    for name,p in results.items():
        p = np.array(p)[mask]
        base = np.array(results['control' if name.startswith('control') else 'lightGBM'])[mask]
        metrics = t.metrics(p,y)
        print(period,name,*(metrics[k] for k in ['count','correct','brier','logLoss']),r.paired_interval(y,base,p,r.blocks(np.array(timestamps)[mask]))['ci95'])
if len(sys.argv)>2:
    frozen = json.loads(Path(sys.argv[2]).read_text())
    indexed = {x['id']:x for x in rows}
    pairs = [(indexed[k],p) for k,p in frozen['rows'] if k in indexed and point(indexed[k])>frozen['cutoff']]
    for name in ['lightGBM','lightOpp','control','controlOpp']:
        values = []
        for x,p in pairs:
            v = dict(zip(source['featureNames'],x['vector']))
            control = name.startswith('control')
            base = t.logit(v['legacy'])/.85 if control else t.logit(p)
            values.append(t.expit(base+((.65 if control else .15)*v['opponentForm'] if name.endswith('Opp') else 0)))
        result = t.metrics(np.array(values),np.array([x['actual'] for x,p in pairs]))
        print('Frozen',name,*(result[k] for k in ['count','correct','brier','logLoss']))
