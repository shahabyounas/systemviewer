import test from 'node:test';
import assert from 'node:assert/strict';
import Swarm from '../ui/swarm.js';

const scenarios = Object.keys(Swarm.SCENARIOS);
const run = (w, limit = 600000) => { while (!w.complete && w.t < limit) Swarm.advance(w, 1000); return w; };

test('agent count is limited to 5 through 100', () => {
  assert.equal(Swarm.clampCount(1), 5);
  assert.equal(Swarm.clampCount(250), 100);
  assert.equal(Swarm.clampCount('42'), 42);
  assert.equal(Swarm.clampCount('nope'), 5);
  for (const scenario of scenarios) for (const count of [5, 6, 25, 37, 100]) {
    const w = Swarm.create({count, scenario});
    assert.equal(w.agents.length, count, scenario + ' ' + count);
    // Agents are created lane by lane so the renderer can place them in order.
    assert.ok(w.agents.every((a,i) => i === 0 || a.lane >= w.agents[i-1].lane));
  }
});

test('every scenario finishes at 5 and 100 agents, with and without failures', () => {
  for (const scenario of scenarios) for (const count of [5, 100]) for (const failure of [0, 0.08]) {
    const w = run(Swarm.create({count, scenario, failure, seed:7}));
    assert.ok(w.complete, `${scenario} ${count} failure=${failure} stalled at ${w.jobs.done}/${w.jobs.total}`);
    assert.equal(w.jobs.done, w.jobs.total);
    if (failure) assert.ok(w.stats.failures > 0, scenario + ' should fail sometimes');
  }
});

test('the same seed and settings replay the same run', () => {
  const settings = {count:40, scenario:'fanout', failure:0.08, seed:12};
  const a = Swarm.create(settings), b = Swarm.create(settings);
  for (const step of [16, 33, 250, 1000, 7]) { Swarm.advance(a, step); Swarm.advance(b, step); }
  run(a); run(b);
  assert.deepEqual(a.log.map(e => [e.t, e.type, e.text]), b.log.map(e => [e.t, e.type, e.text]));
  const c = run(Swarm.create({...settings, seed:13}));
  assert.notDeepEqual(a.log.map(e => e.text), c.log.map(e => e.text));
});

test('a failed agent recovers and queued work moves to another agent', () => {
  const w = Swarm.create({count:30, scenario:'pipeline', seed:3});
  Swarm.advance(w, 1500);
  const target = w.agents.find(a => a.lane === 1 && a.work);
  assert.equal(Swarm.inject(w, target.id), target.id);
  assert.equal(Swarm.describe(w, target.id).state, 'failed');
  assert.equal(Swarm.inject(w, target.id), null, 'an agent that is down cannot fail again');
  run(w);
  assert.ok(w.complete);
  assert.ok(w.log.some(e => e.type === 'recover' && e.from === target.id));
});

test('the bottleneck scenario shows a queue and blocked workers', () => {
  const w = Swarm.create({count:60, scenario:'bottleneck', seed:2});
  Swarm.advance(w, 8000);
  const s = Swarm.summary(w);
  assert.equal(s.bottleneck, 0);
  assert.ok(s.counts.blocked > 10);
  assert.equal(s.states.length, 60);
  assert.equal(Object.values(s.counts).reduce((a,b) => a + b, 0), 60);
});

test('step advances to the next event and describe reports an agent', () => {
  const w = Swarm.create({count:5, scenario:'review', seed:1});
  const before = w.logged;
  Swarm.stepEvent(w);
  assert.ok(w.logged > before && w.t <= 1000);
  const d = Swarm.describe(w, 0);
  assert.equal(d.name, 'Coordinator');
  assert.equal(Swarm.describe(w, 99), null);
});

test('layout fits 5 to 100 agents without overlap', () => {
  for (const [width, height] of [[760, 300], [1100, 420], [1600, 560]]) {
    for (const counts of [[1,3,1], [1,24], [4,88,8], [1,25,25,25,24], [1,49,50], [1,99]]) {
      const {cell, points} = Swarm.layout(counts, width, height);
      const n = counts.reduce((a,b) => a + b, 0);
      assert.equal(points.length, n);
      assert.ok(cell >= 14, `cell ${cell} too small for ${n} in ${width}x${height}`);
      for (const [x,y] of points) assert.ok(x > 0 && x < width && y > 0 && y < height);
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
        const d = Math.hypot(points[i][0]-points[j][0], points[i][1]-points[j][1]);
        assert.ok(d >= cell - 0.01, 'nodes overlap');
      }
    }
  }
});
