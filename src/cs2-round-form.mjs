import {knownTime} from './evidence-time.mjs';

const day = 86_400_000;
const halfLife = 45 * day;
const priorMaps = 6;

export function cs2RoundForm(series, maps, ratings) {
  const parents = new Map(series.map(row => [row.id, row]));
  const events = maps.flatMap(map => {
    const parent = parents.get(map.seriesId);
    if (!parent || parent.resultKind === 'technical' ||
        ![parent.a, parent.b].includes(map.a) || ![parent.a, parent.b].includes(map.b) ||
        map.a === map.b || ![map.scoreA, map.scoreB].every(score => Number.isInteger(score) && score >= 0) ||
        map.scoreA === map.scoreB) return [];
    const start = Date.parse(map.date);
    const finished = Date.parse(map.finishedAt);
    const observed = Date.parse(map.resultObservedAt);
    const available = Math.max(knownTime(parent), finished > start ? finished : start,
      Number.isFinite(observed) ? observed : 0);
    if (!Number.isFinite(available)) return [];
    const share = (map.scoreA - map.scoreB) / (map.scoreA + map.scoreB);
    const p = ratings.get(parent.id);
    const teamA = parent.a === map.a ? p : 1 - p;
    const adjusted = Number.isFinite(teamA) ? share - (teamA - .5) : share;
    return [{available, a:map.a, b:map.b, share, adjusted}];
  }).sort((a,b) => a.available - b.available);
  const recent = new Map();
  const decay = (at, since) => 2 ** (-(at - since) / halfLife);
  function update(team, share, adjusted, at) {
    const old = recent.get(team) ?? {at, weight:0, share:0, adjusted:0};
    const scale = decay(at, old.at);
    recent.set(team, {at, weight:1 + old.weight * scale,
      share:share + old.share * scale, adjusted:adjusted + old.adjusted * scale});
  }
  function aggregate(team, at) {
    const form = recent.get(team);
    if (!form) return {weight:0, share:0, adjusted:0};
    const scale = decay(at, form.at);
    const weight = form.weight * scale;
    return {weight, share:form.share * scale / (weight + priorMaps),
      adjusted:form.adjusted * scale / (weight + priorMaps)};
  }
  const features = new Map();
  let cursor = 0;
  for (const match of [...series].sort((a,b) => Date.parse(a.date) - Date.parse(b.date))) {
    const at = Date.parse(match.date);
    while (cursor < events.length && events[cursor].available < at) {
      const {available, a, b, share, adjusted} = events[cursor++];
      update(a, share, adjusted, available);
      update(b, -share, -adjusted, available);
    }
    const a = aggregate(match.a, at), b = aggregate(match.b, at);
    features.set(match.id, {share:a.share - b.share, adjusted:a.adjusted - b.adjusted,
      both:Math.min(a.weight, b.weight)});
  }
  return features;
}
