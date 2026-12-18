'use strict';

// A counter is comparable only while the same device is present. Rates are
// per interface or driver, so virtual layers are never added to physical I/O.
const Devices = (() => {
  function speed(bytes) {
    if (bytes == null || !Number.isFinite(bytes)) return '—';
    const unit = Math.min(4, Math.floor(Math.log(Math.max(1,bytes)) / Math.log(1024)));
    const n = bytes / 1024 ** unit;
    return n.toFixed(unit && n < 100 ? 1 : 0) + ' ' + ['B','KB','MB','GB','TB'][unit] + '/s';
  }

  function capacity(n) {
    if (n == null) return '—';
    const unit = Math.min(5, Math.floor(Math.log10(Math.max(1, n)) / 3));
    return Number((n / 1000 ** unit).toFixed(2)) + ' ' + ['B','KB','MB','GB','TB','PB'][unit];
  }

  function interfaceName(name) {
    return [/^lo\d/, /^utun/, /^bridge/, /^awdl/, /^llw/, /^ap\d/, /^anpi/, /^gif|^stf|^ipsec/, /^en\d/, /^vlan/]
      .map((pattern, i) => pattern.test(name) ? ['Loopback','Tunnel','Bridge','Apple Wireless Direct Link',
        'Low-latency Wi-Fi','Access point','Apple network interface','IP tunnel','Network adapter','VLAN'][i] : null)
      .find(Boolean) || 'Network interface';
  }

  function graphics(gpus, profile) {
    const cards = [...profile];
    const merged = gpus.map(gpu => {
      const index = cards.findIndex(card => card.name === gpu.name);
      const metadata = index < 0 ? {} : cards.splice(index,1)[0];
      const usage = gpu.usage >= 0 && gpu.usage <= 100 && Number.isFinite(gpu.usage) ? gpu.usage : null;
      return { ...metadata, ...gpu, usage };
    });
    // Different drivers can use different model strings for the same GPU.
    return merged.length ? merged : cards.map((card,i) => ({...card, id:'profile'+i, usage:null}));
  }

  function monitor() {
    let previous = new Map(), timestamp = null;
    let history = new Map();
    return function read(snapshot, live, inventory, now, reset = false) {
      const dt = timestamp == null ? 0 : (now - timestamp) / 1000;
      if (reset || dt <= 0 || dt > 8) { previous.clear(); history.clear(); }
      timestamp = now;
      const current = new Map(), series = new Map();
      function sample(id, data) {
        current.set(id, data);
        return key => {
          const a = previous.get(id)?.[key], b = data?.[key];
          return Number.isFinite(a) && Number.isFinite(b) && b >= a ? (b - a) / dt : null;
        };
      }
      function record(id, reading) {
        const points = (history.get(id) || []).filter(p => now - p.t <= 60500);
        if (reading != null) points.push({ t: now, value: reading });
        series.set(id, points);
        return points;
      }

      const gpus = graphics(live.gpus, inventory?.graphics || []);
      for (const gpu of gpus) gpu.points = record('gpu:' + gpu.id, gpu.usage);
      const ports = inventory?.ports || {};
      const raw = [...(snapshot.interfaces || [])];
      // Keep hardware ports present in SystemConfiguration even with no kernel interface.
      for (const name of Object.keys(ports)) {
        if (!raw.some(row => row.name === name)) raw.push({ name, addresses: [], missing: true });
      }
      const interfaces = raw.map(i => {
        const rate = sample('net:' + i.index + ':' + i.name, i.counters);
        const hardware = !!ports[i.name], primary = i.name === live.network.primary;
        const label = ports[i.name] || interfaceName(i.name);
        const link = live.network.links?.[i.name];
        const active = !!(primary || (i.up && (link ?? i.running)));
        const state = primary ? 'Primary' : i.missing ? 'Unavailable' : !i.up ? 'Down' :
          link === false ? 'Disconnected' : active ? 'Active' : 'Idle';
        const rx = rate('received'), tx = rate('sent');
        const errors = rate('errors_in') == null || rate('errors_out') == null ? null : rate('errors_in') + rate('errors_out');
        return {...i, hardware, primary, label, active, state, rx, tx, errors,
          points: record('net:' + i.index + ':' + i.name, rx)};
      });
      interfaces.sort((a,b) => b.primary-a.primary || b.hardware-a.hardware || b.active-a.active ||
        a.name.localeCompare(b.name, 'en', {numeric:true}));
      const primary = interfaces.find(i => i.primary);
      const io = {};
      for (const [id, counters] of Object.entries(live.io)) {
        const key = 'disk:' + id + ':' + counters.id;
        const rate = sample(key, counters);
        const read = rate('read'), write = rate('write');
        io[id] = { ...counters, readRate: read, writeRate: write,
          newErrors: rate('readErrors') > 0 || rate('writeErrors') > 0, points: record(key, read) };
      }
      const disks = inventory?.disks?.map(d => {
        const id = d.DeviceIdentifier;
        const image = d.BusProtocol === 'Disk Image';
        const kind = d.container ? 'APFS container' : image ? 'Disk image' :
          d.VirtualOrPhysical === 'Virtual' ? 'Virtual disk' :
          d.SolidState ? 'SSD' : d.Removable ? 'Removable disk' : 'Disk';
        return { ...d, id, image, kind, io: io[id] };
      }) || [];
      const mounts = snapshot.mounts || [];
      const data = mounts.find(m => m.path === '/System/Volumes/Data') || mounts.find(m => m.path === '/');
      const bootStore = disks.find(d => data?.device?.match(/^disk\d+/)?.[0] === d.id)?.stores?.[0];
      const boot = disks.find(d => d.id === bootStore?.match(/^disk\d+/)?.[0]) ||
        disks.find(d => d.Internal && d.io) || disks.find(d => d.io && !d.image);
      previous = current;
      history = series;
      return { gpus, interfaces, primary, io, disks, mounts, data, boot,
        power: live.power ? {...inventory?.battery, ...live.power} : null,
        hardware: inventory?.hardware || [], inventory };
    };
  }
  return { monitor, speed, capacity };
})();
if (typeof module !== 'undefined') module.exports = Devices;
