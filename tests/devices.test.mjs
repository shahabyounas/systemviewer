import test from 'node:test';
import assert from 'node:assert/strict';
import Devices from '../ui/devices.js';
import Health from '../ui/health.js';

const host = {
  cpu: { cores:[11,15], user:10, system:3 }, memory: { pressure:'Normal', swapout_bytes:0 },
  load:[1,1,1], thermal:'Nominal', disk_available:20 * 1024 ** 3
};
const inventory = {
  ports:{ en0:'Wi-Fi', en2:'USB Ethernet' }, graphics:[{name:'GPU', cores:8}],
  disks:[
    {DeviceIdentifier:'disk0', Internal:true, SMARTStatus:'Verified'},
    {DeviceIdentifier:'disk1', SolidState:true},
    {DeviceIdentifier:'disk3', container:true, stores:['disk1s2']}
  ]
};
const sample = n => ({
  interfaces:['utun0','en0'].map((name,index) => ({
    index, name, up:true, running:true,
    counters:{ received:n, sent:n*2, errors_in:0, errors_out:0 }
  })),
  mounts:[{device:'disk3s5', path:'/System/Volumes/Data'}]
});
const live = (n, id='A') => ({
  gpus:[{id:'gpu1', name:'GPU', usage:0}], network:{ primary:'en0' },
  io:{disk0:{id:'B'}, disk1:{id, read:n, write:2*n, readErrors:0, writeErrors:0}}
});

test('primary adapter rates exclude tunnel traffic, and missing ports stay visible', () => {
  const read = Devices.monitor();
  assert.equal(read(sample(100), live(100), inventory, 0).primary.rx, null);
  const d = read(sample(300), live(300), inventory, 2000);
  assert.equal(d.interfaces.length, 3);
  assert.equal(d.interfaces[0].name, 'en0');
  assert.equal(d.primary.rx, 100);
  assert.equal(d.primary.tx, 200);
  assert.equal(d.interfaces.find(i=>i.name==='en2').state, 'Unavailable');
});

test('startup I/O follows APFS backing store and resets on driver replacement', () => {
  const read = Devices.monitor();
  read(sample(20), live(20), inventory, 0);
  const d = read(sample(40), live(40), inventory, 2000);
  assert.equal(d.boot.id, 'disk1');
  assert.equal(d.boot.io.readRate, 10);
  assert.equal(d.boot.io.writeRate, 20);
  assert.equal(read(sample(60), live(60,'C'), inventory, 4000).boot.io.readRate, null);
  assert.equal(read(sample(70), live(70,'C'), inventory, 14000).boot.io.readRate, null);
});

test('counter resets and disappearing interfaces do not generate spikes', () => {
  const read = Devices.monitor();
  read(sample(100), live(100), inventory, 0);
  const reset = read(sample(10), live(10), inventory, 1000);
  assert.equal(reset.primary.rx, null);
  assert.equal(reset.boot.io.readRate, null);
  read({}, live(20), inventory, 2000);
  assert.equal(read(sample(300), live(30), inventory, 3000).primary.rx, null);
});

test('an idle GPU has a real zero, while a profile-only GPU has no sample', () => {
  const read = Devices.monitor();
  const idle = read(sample(0), live(0), inventory, 0).gpus[0];
  assert.equal(idle.usage, 0);
  assert.equal(idle.cores, 8);
  const offline = read(sample(0), {...live(0),gpus:[]}, inventory, 2000).gpus[0];
  assert.equal(offline.usage, null);
  assert.deepEqual(offline.points, []);
});

test('GPU and network warnings require sustained activity on the same device', () => {
  const health = Health.monitor();
  const devices = Devices.monitor()(sample(0), live(0), inventory, 0);
  devices.gpus[0].usage = 95;
  devices.primary.errors = 1;
  const check = t => health({...host, devices}, t*1000).levels;
  check(0);
  assert.equal(check(5).network,'ok');
  assert.equal(check(10).network,'warning');
  devices.primary.index = 42;
  assert.equal(check(15).network,'ok');
  check(20);
  assert.equal(check(25).gpu,'ok');
  assert.equal(check(30).gpu,'warning');
  devices.gpus[0].id = 'gpu2';
  assert.equal(check(35).gpu,'ok');
});

test('drive errors expire, SMART failures are critical, battery health is separate from charge', () => {
  const health = Health.monitor();
  const devices = Devices.monitor()(sample(0), live(0), inventory, 0);
  devices.power = {onBattery:false, percent:10, condition:'Normal'};
  devices.io.disk1.newErrors = true;
  const check = t => health({...host, devices}, t*1000).levels;
  const first = check(0);
  assert.equal(first.drives,'warning');
  assert.equal(first.battery,'ok');
  devices.io.disk1.newErrors = false;
  devices.power.onBattery = true;
  for (let t=5; t<=60; t+=5) assert.equal(check(t).drives,'warning');
  const later = check(65);
  assert.equal(later.drives,'ok');
  assert.equal(later.battery,'warning');
  devices.disks[0].SMARTStatus = 'Failing';
  devices.power = {onBattery:false, percent:93, condition:'Check Battery'};
  const final = check(70);
  assert.equal(final.drives,'critical');
  assert.equal(final.battery,'warning');
});
