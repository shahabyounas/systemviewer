import test from 'node:test';
import assert from 'node:assert/strict';
import metrics from '../ui/metrics.js';

const processes = [
  { pid: 21, app: 'Edit', name: 'Edit', cpu: 78.5, memory: 150 },
  { pid: 22, app: 'Edit', name: 'Helper', cpu: 30, memory: 100 },
  { pid: 27, app: 'Edit Pro', name: 'Edit Pro', cpu: null, memory: 350 },
  { pid: 1, app: null, name: 'launchd', cpu: 0.5, memory: 10 },
];
const defaults = { apps: true, query: '', sort: 'memory', desc: true, limit: '10' };

test('apps aggregate helper processes and CPU across cores', () => {
  const apps = metrics.ranked(processes, defaults);
  assert.equal(apps.length, 2);
  assert.equal(apps[0].cpu, null);
  assert.deepEqual(apps[1], { name: 'Edit', app: 'Edit', pid: 21, count: 2, memory: 250, cpu: 108.5 });
});

test('app selection returns all and only processes of that bundle', () => {
  const rows = metrics.ranked(processes, { ...defaults, apps: false, bundle: 'Edit', limit: 'all' });
  assert.deepEqual(rows.map(p => p.pid), [21, 22]);
});

test('search includes daemons and process IDs and handles empty results', () => {
  const search = query => metrics.ranked(processes, { ...defaults, apps: false, query });
  assert.equal(search(' LaunchD ')[0].pid, 1);
  assert.equal(search('22')[0].name, 'Helper');
  assert.equal(search('unknown').length, 0);
});

test('rank first then take a count or a rounded-up decile', () => {
  const rows = Array.from({length: 101}, (_,i) => ({pid: i, cpu: i, memory: 101-i, name: 'worker'}));
  const options = { ...defaults, apps: false, sort: 'cpu' };
  const ten = metrics.ranked(rows, options);
  const decile = metrics.ranked(rows, { ...options, limit: 'percent' });
  assert.equal(ten.length, 10);
  assert.equal(ten[0].pid, 100);
  assert.equal(decile.length, 11);
  assert.equal(decile.at(-1).pid, 90);
  assert.equal(metrics.ranked(rows, {...options, limit: 'all'}).length, 101);
});

test('memory map preserves 256 blocks across fractional boundaries', () => {
  const blocks = metrics.memoryBlocks({apps: 333, wired: 167, compressed: 250, available: 250}, 1000, 256);
  assert.equal(blocks.length, 256);
  assert.equal(blocks[127], 'wired');
  assert.equal(blocks[128], 'compressed');
  assert.equal(blocks[192], 'available');
});

test('formatting handles idle, missing, and multi-day readings', () => {
  assert.equal(metrics.pct(null), '—');
  assert.equal(metrics.pct(0), '0.0%');
  assert.equal(metrics.gb(16 * 1024 ** 3), '16 GB');
  assert.equal(metrics.bytes(1500 * 1024 ** 2), '1.46 GB');
  assert.equal(metrics.uptime(91000), '1d 1h 16m');
});
