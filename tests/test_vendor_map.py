import importlib.util
import pathlib
import sys
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT / 'vendor' / 'csgopred'))
from map_elo import MapModel

spec = importlib.util.spec_from_file_location('bets_map_insights',ROOT / 'scripts' / 'map-insights.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

def record(i, date):
    return {'id':f'bo3-map-{i}','date':date,'map':'Mirage',
            'a':'bo3:10','b':'bo3:20','winner':'bo3:10'}

class ActualImportedModelTest(unittest.TestCase):
    def test_vendor_map_model_updates_real_style_games(self):
        model=MapModel()
        model.update_map('bo3:10','bo3:20','Mirage',True,1500.,1500.)
        self.assertGreater(model.map_rating('bo3:10','Mirage',1500.),1500.)
        self.assertLess(model.map_rating('bo3:20','Mirage',1500.),1500.)

    def test_no_map_prediction_without_evidence(self):
        fixture={'id':'bo3-fixture','providerIds':['10','20'],
                 'format':'bo3','date':'2026-11-24T12:00:00Z'}
        result=module.build_insight(fixture,[])
        self.assertEqual(result['status'],'insufficient-maps')
        self.assertEqual(result['teamAMaps'],0)

    def test_predictions_use_only_maps_before_start(self):
        fixture={'id':'bo3-fixture','providerIds':['10','20'],
                 'format':'bo3','date':'2026-11-24T12:00:00Z'}
        past=[record(i,'2026-11-10T10:00:00Z') for i in range(12)]
        future=[record(i+100,'2026-12-01T10:00:00Z') for i in range(35)]
        self.assertNotIn('seriesProbabilityA',module.build_insight(fixture,past))
        pool=['Mirage','Ancient','Cache','Anubis','Dust2','Inferno','Nuke']
        past=[dict(record(i,'2026-11-10T10:00:00Z'),map=pool[i%7]) for i in range(84)]
        a=module.build_insight(fixture,past)
        b=module.build_insight(fixture,past+future)
        self.assertEqual(a['status'],'map-analysis')
        self.assertAlmostEqual(a['seriesProbabilityA'],b['seriesProbabilityA'])
        self.assertEqual(a['teamAMaps'],84)
        for size in (1,3,5):
            f=dict(fixture,format='Bo'+str(size))
            left=module.build_insight(f,past+past)
            right=module.build_insight(dict(f,providerIds=['20','10']),past)
            self.assertAlmostEqual(left['seriesProbabilityA']+right['seriesProbabilityA'],1.)
            self.assertEqual([len(set(x)) for x in left['scenarios']],[size,size])
        veto=[dict(map=m,action='leftover' if i==6 else 'picked' if i in (2,3) else 'banned',
                   side=None if i==6 else i%2) for i,m in enumerate(pool)]
        fixture['scouting']=dict(veto=veto,observedAt='2026-11-24T11:50:00Z')
        self.assertEqual(module.build_insight(fixture,past)['scenarios'],[['Cache','Anubis','Nuke']])
        fixture['scouting']['observedAt']=fixture['date']
        self.assertFalse(module.build_insight(fixture,past)['confirmedVeto'])

if __name__=='__main__':
    unittest.main()
