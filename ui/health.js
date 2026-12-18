'use strict';

// macOS supplies pressure and thermal levels. The remaining limits are local
// guidelines, with elapsed-time checks independent of the refresh setting.
const Health = (() => {
  const MB = 1024 ** 2, GB = 1024 ** 3;
  const active = level => level === 'warning' || level === 'critical';
  const severity = level => ({critical: 3, warning: 2, unavailable: 1})[level] || 0;
  const grade = (value, critical, warning, normal) =>
    critical.includes(value) ? 'critical' : warning.includes(value) ? 'warning' :
    normal.includes(value) ? 'ok' : 'unavailable';

  function monitor() {
    let last = null, driveError = null;
    const since = new Map();
    return function read({cpu, memory, thermal, disk_available, load, devices}, now, reset = false) {
      const dt = last ? (now - last.t) / 1000 : 0;
      // Time asleep, paused or without samples cannot prove sustained load.
      if (reset || dt <= 0 || dt > 8) {
        since.clear();
        driveError = null;
        last = null;
      }
      const swap = memory.swapout_bytes;
      const rate = last && swap != null && last.swap != null && swap >= last.swap
        ? (swap - last.swap) / MB / dt : null;
      last = { t: now, swap };

      function sustained(key, reading, limit, seconds) {
        if (reading == null || reading < limit) {
          since.delete(key);
          return reading == null ? 'pending' : 'ok';
        }
        if (!since.has(key)) since.set(key, now);
        return now - since.get(key) >= seconds * 1000 ? 'warning' : 'ok';
      }

      const cores = cpu?.cores || [];
      if (!cores.length) {
        for (const key of since.keys()) if (key.startsWith('core-')) since.delete(key);
      }
      const busyCores = [];
      cores.forEach((usage, index) => {
        if (active(sustained('core-' + index, usage, 95, 30))) busyCores.push(index);
      });
      const levels = {
        thermal: grade(thermal, ['Critical'], ['Serious'], ['Nominal', 'Fair']),
        memory: grade(memory.pressure, ['Critical'], ['Warning'], ['Normal']),
        disk: disk_available == null ? 'unavailable' : disk_available < 2 * GB ? 'critical'
          : disk_available < 10 * GB ? 'warning' : 'ok',
        cpu: sustained('cpu', cpu && cpu.user + cpu.system, 85, 15),
        core: !cores.length ? 'pending' : busyCores.length ? 'warning' : 'ok',
        kernel: sustained('kernel', cpu?.system, 40, 20),
        load: !load ? 'unavailable' : !cores.length ? 'pending'
          : load[0] > cores.length && load[1] > cores.length ? 'warning' : 'ok',
        swap: sustained('swap', rate, 4, 15)
      };
      const readings = {};
      if (devices) {
        const {gpus, interfaces, disks, io, power, inventory} = devices;
        const present = new Set();
        const alerting = (key, value, limit, seconds) => {
          present.add(key);
          return active(sustained(key, value, limit, seconds));
        };
        const high = gpus.filter(g => alerting('gpu:' + g.id, g.usage, 95, 30));
        const peak = Math.max(...gpus.map(g => g.usage ?? -1));
        levels.gpu = high.length ? 'warning' : peak < 0 ? 'unavailable' : 'ok';
        readings.gpu = high.length ? high[0].name + ' · ' + Math.round(high[0].usage) + '%' : Math.round(peak) + '% busy';
        const noisy = interfaces.filter(i => alerting('net:' + i.index + i.name, i.errors, 1, 10));
        levels.network = noisy.length ? 'warning' : interfaces.some(i => i.errors != null) ? 'ok' :
          interfaces.some(i => i.counters) ? 'pending' : 'unavailable';
        readings.network = noisy.length ? noisy.map(i => i.name).join(', ') : interfaces.length + ' interfaces';
        for (const key of since.keys()) {
          if (key.includes(':') && !present.has(key)) since.delete(key);
        }
        const failed = disks.find(d => /fail/i.test(d.SMARTStatus || ''));
        const fault = Object.keys(io).find(id => io[id].newErrors);
        if (fault) driveError = { id: fault, driver: io[fault].id, t: now };
        if (driveError && (now - driveError.t > 60000 || io[driveError.id]?.id !== driveError.driver)) driveError = null;
        levels.drives = failed ? 'critical' : driveError ? 'warning' : !inventory ? 'pending' :
          Object.keys(io).length || disks.some(d=>d.SMARTStatus === 'Verified') ? 'ok' : 'unavailable';
        readings.drives = failed ? failed.id + ' · S.M.A.R.T. failure' : driveError ?
          driveError.id + ' · I/O error' : 'No new errors';
        if (power) {
          const condition = /check battery|service|replace|poor|failing/i.test(power.condition || '');
          const low = power.onBattery && power.percent <= 15;
          levels.battery = low || condition ? 'warning' : 'ok';
          readings.battery = [power.percent + '% charge', power.condition].filter(Boolean).join(' · ');
        }
      }
      const order = Object.keys(levels).sort((a,b) => severity(levels[b]) - severity(levels[a]));
      const warnings = order.filter(key => active(levels[key]));
      return { levels, order, warnings, busyCores, rate, readings };
    };
  }
  return { monitor, active };
})();

if (typeof module !== 'undefined') module.exports = Health;
