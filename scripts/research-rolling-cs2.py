"""Paired monthly CS2 evaluation with a fixed calibration window."""
import argparse
import importlib.util
import json
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import numpy as np
from lightgbm import LGBMClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

MS_DAY = 86_400_000
MOSCOW = ZoneInfo('Europe/Moscow')


def load_trainer():
    spec = importlib.util.spec_from_file_location('trainer', Path(__file__).with_name('train-research.py'))
    trainer = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(trainer)
    return trainer


def blocks(times):
    return np.array([datetime.fromtimestamp(t / 1000, MOSCOW).date().toordinal() // 7 for t in times])


def paired_interval(actual, base, candidate, week):
    difference = (candidate - actual) ** 2 - (base - actual) ** 2
    count = np.bincount(week - week.min())
    sums = np.bincount(week - week.min(), weights=difference)
    occupied = np.flatnonzero(count)
    if len(occupied) < 8:
        return {'delta': float(difference.mean()), 'weeks': len(occupied), 'ci95': None}
    rng = np.random.default_rng(20261210)
    sample = rng.choice(occupied, size=(10000, len(occupied)), replace=True)
    bootstrap = sums[sample].sum(axis=1) / count[sample].sum(axis=1)
    return {'delta': float(difference.mean()), 'weeks': len(occupied),
            'ci95': np.quantile(bootstrap, [.025, .975]).tolist()}


def model_for(name):
    if name == "lightRegularized":
        return LGBMClassifier(n_estimators=120, num_leaves=7, learning_rate=.03, reg_lambda=20.,
                              min_child_samples=60, random_state=2026, n_jobs=2, verbosity=-1,
                              deterministic=True, force_col_wise=True)
    if name == 'logistic':
        return make_pipeline(StandardScaler(), LogisticRegression(C=.05, max_iter=500, fit_intercept=False))
    return LGBMClassifier(n_estimators=96, num_leaves=5 if name == "light5" else 12, learning_rate=.035, reg_lambda=8.,
                          min_child_samples=12, random_state=2026, n_jobs=2, verbosity=-1,
                          deterministic=True, force_col_wise=True)


def train_model(name, train, calibration, test, calibration_start, trainer):
    x, reverse = trainer.arrays(train)
    actual = trainer.labels(train, None)
    model = model_for(name)
    kwargs = {}
    if name == 'light180':
        age = np.array([calibration_start - trainer.epoch(row['date']) for row in train])
        weights = np.exp2(-age / (180 * MS_DAY))
        weights /= weights.mean()
        kwargs['sample_weight'] = np.tile(weights, 2)
    if name == 'logistic':
        # A symmetric linear model uses orientation differences. Unsigned
        # features have no standalone effect on the direction of its pick.
        symmetric = (x - reverse) / 2
        model.fit(np.concatenate((symmetric, -symmetric)), np.concatenate((actual, 1 - actual)))
    else:
        model.fit(np.concatenate((x, reverse)), np.concatenate((actual, 1 - actual)), **kwargs)

    def predict(rows):
        direct, swapped = trainer.arrays(rows)
        if name == 'logistic':
            return model.predict_proba((direct - swapped) / 2)[:, 1]
        first = model.booster_.predict(direct, num_threads=2)
        second = model.booster_.predict(swapped, num_threads=2)
        return (first + (1 - second)) / 2

    slope, _ = trainer.calibrate(predict(calibration), trainer.labels(calibration, None), True)
    return trainer.expit(slope * trainer.logit(trainer.clip(predict(test))))



def evaluate_archive(directory, trainer):
    # Preserve the three old replay sets' common holdout as published on Nov 30.
    named = ('12-month', '18-month', '24-month', '24-month-lineups')
    datasets = {name: json.loads((directory / f'{name}.json').read_text())['rows'] for name in named}
    original = json.loads((directory / 'report.json').read_text())
    train_end, calibration_start, test_start = map(trainer.epoch, original['cutoffs'])
    test_end = int(datetime(2026, 11, 25, tzinfo=MOSCOW).timestamp() * 1000)
    excluded = set(original['excluded'])
    windows = {}
    for name, rows in datasets.items():
        eligible = [(row, trainer.epoch(row['date'])) for row in rows if row['eligible']]
        train = [row for row, at in eligible if at < train_end and row['available'] < train_end]
        calibration = [row for row, at in eligible if calibration_start <= at < test_start and row['available'] < test_start]
        test = {row['id']: row for row, at in eligible if test_start <= at < test_end and row['id'] not in excluded}
        windows[name] = (train, calibration, test)
    keys = ('12-month', '24-month', '24-month-lineups')
    match_ids = set.intersection(*(set(windows[name][2]) for name in keys))
    expected = original['windows']['holdout']['12-month']['matches']
    if len(match_ids) != expected or not match_ids.issubset(windows['18-month'][2]):
        raise ValueError('Historical sample differs from the original holdout')
    original_test = windows['12-month'][2]
    ids = sorted(match_ids, key=lambda match: (original_test[match]['date'], match))
    actual = trainer.labels([original_test[match] for match in ids], None)
    week = blocks([trainer.epoch(original_test[match]['date']) for match in ids])
    forecasts, training = {}, {}
    for name in named[:3]:
        train, calibration, test = windows[name]
        rows = [test[match] for match in ids]
        if any((row['date'], row['actual']) != (original_test[row['id']]['date'], original_test[row['id']]['actual'])
               for row in rows):
            raise ValueError('Historical sample has conflicting dates or winners')
        training[name] = {'train': len(train), 'calibration': len(calibration)}
        for model in ('lightGBM', 'logistic'):
            forecasts[f'{name}/{model}'] = train_model(model, train, calibration, rows, train_end, trainer)
    for name in ('12-month', '24-month'):
        metrics = trainer.metrics(forecasts[f'{name}/lightGBM'], actual)
        if abs(metrics['brier'] - original['windows']['holdout'][name]['brier']) > 1e-10:
            raise ValueError(f'Original {name} LightGBM result failed to reproduce')
    base = forecasts['12-month/lightGBM']
    return {'training': training, 'test': len(ids), 'metrics': {
        name: {**trainer.metrics(p, actual), 'versusOriginal': paired_interval(actual, base, p, week)}
        for name, p in forecasts.items()
    }}


def evaluate_frozen(rows, path, trainer):
    data = json.loads(path.read_text())
    cutoff = data['cutoff']
    if cutoff is None or not data['rows']:
        return {'status': 'no-eligible-frozen-forecasts'}
    calibration_start = cutoff - 28 * MS_DAY
    pairs = [(row, trainer.epoch(row['date'])) for row in rows if row['eligible']]
    train = [row for row, at in pairs if at < calibration_start and row['available'] < calibration_start]
    calibration = [row for row, at in pairs if calibration_start <= at < cutoff and row['available'] < cutoff]
    frozen = dict(data['rows'])
    test = [row for row, at in pairs if at > cutoff and row['available'] > at and row['id'] in frozen]
    if len(test) != len(frozen):
        raise ValueError('Frozen comparator rows do not match the archive')
    candidate = train_model('logistic', train, calibration, test, calibration_start, trainer)
    baseline = np.array([frozen[row['id']] for row in test])
    actual = trainer.labels(test, None)
    times = np.array([trainer.epoch(row['date']) for row in test])
    start_december = datetime(2026, 12, 1, tzinfo=MOSCOW).timestamp() * 1000
    report = {}
    for name, mask in [('all', times > cutoff), ('December', times >= start_december)]:
        y, p, q = actual[mask], baseline[mask], candidate[mask]
        if y.size:
            report[name] = {'lightGBM': trainer.metrics(p, y), 'logistic': trainer.metrics(q, y),
                            'versusProduction': paired_interval(y, p, q, blocks(times[mask]))}
    return {'train': len(train), 'calibration': len(calibration), 'windows': report}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('data', type=Path)
    parser.add_argument('report', type=Path)
    parser.add_argument('--archive-replay', type=Path, help='Reproduce the archived November 30 test on the same IDs')
    parser.add_argument('--frozen-predictions', type=Path, help='Pair with predictions from the published LightGBM bundle')
    args = parser.parse_args()
    trainer = load_trainer()
    data = json.loads(args.data.read_text())
    rows = data['games']['cs2']
    pairs = [(row, trainer.epoch(row['date'])) for row in rows
             if row['eligible'] and row['available'] > trainer.epoch(row['date'])]
    pairs.sort(key=lambda pair: (pair[1], pair[0]['id']))
    if len({row['id'] for row, _ in pairs}) != len(pairs):
        raise ValueError('Duplicate CS2 series')
    models = ('lightGBM', 'light180', 'logistic', 'light5')
    intervals, results, actual, times = [], {}, [], []
    legacy = data['featureNames'].index('legacy')
    for month in range(3, 12):
        start = datetime(2026, month, 1, tzinfo=MOSCOW)
        end = datetime(2026, month + 1, 1, tzinfo=MOSCOW)
        calibration_start = int((start - timedelta(days=28)).timestamp() * 1000)
        lower, upper = [int(point.timestamp() * 1000) for point in (start, end)]
        train = [row for row, at in pairs if at < calibration_start and row['available'] < calibration_start]
        calibration = [row for row, at in pairs if calibration_start <= at < lower and row['available'] < lower]
        test = [row for row, at in pairs if lower <= at < upper]
        if len(train) < 100 or len(calibration) < 100 or len(test) < 100:
            raise ValueError(f'Insufficient samples in {start:%Y-%m}')
        forecasts = {name: train_model(name, train, calibration, test, calibration_start, trainer) for name in models}
        forecasts['control'] = np.array([row['vector'][legacy] for row in test])
        # Fit only the confidence scale on the preceding 28 days, preserving the favorite.
        prior = np.array([row['vector'][legacy] for row in calibration])
        slope, _ = trainer.calibrate(prior, trainer.labels(calibration, None), True)
        forecasts['controlCalibrated'] = trainer.expit(slope * trainer.logit(trainer.clip(forecasts['control'])))
        forecasts['light75control25'] = .75 * forecasts['lightGBM'] + .25 * forecasts['control']
        labels = trainer.labels(test, None)
        for name, probabilities in forecasts.items():
            results.setdefault(name, []).extend(probabilities)
        actual.extend(labels)
        times.extend(trainer.epoch(row['date']) for row in test)
        intervals.append({'controlSlope': float(slope), 'month': start.strftime('%Y-%m'), 'train': len(train), 'calibration': len(calibration),
                          'test': len(test), 'brier': {name: trainer.metrics(p, labels)['brier'] for name, p in forecasts.items()}})

    actual = np.array(actual)
    base = np.array(results['lightGBM'])
    week = blocks(times)
    metrics = {name: {**trainer.metrics(p, actual),
                      'versusLightGBM': paired_interval(actual, base, np.array(p), week)}
               for name, p in results.items()}
    report = {'inputs': data['inputs'], 'archive': {'series': len(rows), 'eligible': len(pairs),
              'first': min(row['date'] for row in rows), 'last': max(row['date'] for row in rows)},
              'calendar': 'Europe/Moscow', 'calibrationDays': 28, 'folds': intervals, 'metrics': metrics}
    if args.archive_replay:
        report['originalHoldout'] = evaluate_archive(args.archive_replay, trainer)
    if args.frozen_predictions:
        report['publishedLightGBM'] = evaluate_frozen(rows, args.frozen_predictions, trainer)
    args.report.write_text(json.dumps(report, indent=2, allow_nan=False) + '\n')
    print('Paired CS2 series:', len(actual))


if __name__ == '__main__':
    main()
