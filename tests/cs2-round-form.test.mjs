import {test} from 'node:test';
import assert from 'node:assert/strict';
import {cs2RoundForm} from '../src/cs2-round-form.mjs';

test('round form uses past results strictly after observation and is symmetric', () => {
  const match = (id, date, a = 'A', b = 'B') => ({id, date, a, b});
  const first = {...match('one', '2026-09-01T10:00:00Z'), finishedAt:'2026-09-01T11:00:00Z'};
  const map = {seriesId:'one', date:first.date, a:'B', b:'A', scoreA:13, scoreB:7,
    resultObservedAt:'2026-09-01T12:00:00Z'};
  const group = [first, match('at', '2026-09-01T12:00:00Z'),
    match('after', '2026-09-01T12:01:00Z'), match('swapped', '2026-09-01T12:01:00Z','B','A')];
  const output = cs2RoundForm(group, [map,{...map,a:'C'}], new Map([['one',.6]]));
  assert.deepEqual(output.get('at'), {share:0, adjusted:0, both:0});
  const after = output.get('after'), reverse = output.get('swapped');
  assert.ok(after.both > .99 && after.both < 1);
  assert.ok(after.share < 0 && after.adjusted < after.share);
  assert.deepEqual(reverse, {share:-after.share, adjusted:-after.adjusted, both:after.both});
});
