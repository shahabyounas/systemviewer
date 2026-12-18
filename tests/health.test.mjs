import test from 'node:test';
import assert from 'node:assert/strict';
import Health from '../ui/health.js';

const MB = 2 ** 20, GB = 2 ** 30;
const idle = {
  thermal: 'Nominal', disk_available: 20 * GB,
  memory: { pressure: 'Normal', swap: 12 * GB, swapout_bytes: 400 * GB },
  load: [1.5, 1.4, 1.2], cpu: { user: 12, system: 3, cores: [10,20] }
};
const busy = { ...idle, cpu: { user: 45, system: 40, cores: [98,72] } };

test('startup is pending until real counters arrive, and old swap alone stays quiet', () => {
  const read = Health.monitor();
  const first = read({ ...idle, cpu: null }, 0);
  assert.equal(first.levels.cpu, 'pending');
  assert.equal(first.levels.swap, 'pending');
  const next = read(idle, 1000);
  assert.equal(next.rate, 0);
  assert.equal(next.order.length, 8);
  assert.deepEqual(next.warnings, []);
});

test('pressure and thermal state are immediate, critical checks come first', () => {
  const read = Health.monitor();
  const s = { ...idle, thermal: 'Serious', memory: {...idle.memory, pressure:'Critical'} };
  assert.deepEqual(read(s, 0).warnings, ['memory','thermal']);
  assert.equal(read({...idle, thermal:'Critical'}, 1000).levels.thermal, 'critical');
  assert.deepEqual(read({...idle, memory:{...idle.memory, pressure:'Warning'}}, 2000).warnings, ['memory']);
  assert.deepEqual(read(idle, 3000).warnings, []);
});

test('disk alerts respect the thresholds and missing metrics remain unknown', () => {
  const read = Health.monitor();
  for (const [free,level] of [[10*GB, 'ok'], [2*GB, 'warning'], [GB, 'critical'], [null, 'unavailable']]) {
    assert.equal(read({ ...idle, disk_available: free }, 0).levels.disk, level);
  }
  const {levels} = read({...idle, memory:{}, thermal:'Unknown', load:null}, 1000);
  for (const name of ['memory', 'thermal', 'load']) assert.equal(levels[name], 'unavailable');
});

test('CPU, kernel and core durations use elapsed time and recover on the next low sample', () => {
  for (const interval of [1000, 2000, 5000]) {
    const read = Health.monitor();
    for (let t=0; t<=30000; t+=interval) {
      const { levels, busyCores } = read(busy, t);
      assert.equal(Health.active(levels.cpu), t >= 15000);
      assert.equal(Health.active(levels.kernel), t >= 20000);
      assert.deepEqual(busyCores, t < 30000 ? [] : [0]);
    }
    assert.deepEqual(read(idle, 31000).warnings, []);
  }
});

test('gaps, resumes and intermittent loads start a fresh duration', () => {
  const read = Health.monitor();
  for (const t of [0,5000,10000,25000,30000,35000]) assert.deepEqual(read(busy, t).warnings, []);
  assert.deepEqual(read(busy, 40000, true).warnings, []);
  read(busy, 45000);
  read(idle, 50000);
  assert.deepEqual(read(busy, 55000).warnings, []);
});

test('a busy task moving between cores does not flag a single core', () => {
  const read = Health.monitor();
  for (let i=0; i<20; ++i) {
    const cpu = { user:50, system:0, cores: i%2 ? [0,100] : [100,0] };
    assert.deepEqual(read({...idle, cpu}, i*5000).busyCores, []);
  }
});

test('the load check requires both averages above logical processor count', () => {
  const read = Health.monitor();
  assert.equal(read({...idle, load:[4,2,3]}, 0).levels.load, 'ok');
  assert.equal(read({...idle, load:[4,3,1]}, 1000).levels.load, 'warning');
});

test('swap warning needs sustained activity, and counter resets cannot trigger it', () => {
  const read = Health.monitor();
  for (let t=0; t<=20; t+=5) {
    const memory = {...idle.memory, swapout_bytes: t * 4 * MB };
    const next = read({...idle, memory}, t*1000);
    assert.equal(next.rate, t ? 4 : null);
    assert.equal(Health.active(next.levels.swap), t === 20);
  }
  const reset = read({...idle, memory: {...idle.memory, swapout_bytes:0}}, 25000);
  assert.equal(reset.rate, null);
  assert.deepEqual(reset.warnings, []);
});
