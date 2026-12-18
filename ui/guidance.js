'use strict';

const guidance = {
  gpu: {
    title: 'Graphics activity', alert: 'Sustained high GPU usage',
    tip: 'Check for demanding graphics tasks or video exports.',
    rule: 'System Viewer flags a GPU that stays at 95% or more for 30 seconds. This can be expected when rendering or playing a game.',
    steps: ['Review the GPU chart for a sustained workload.', 'If the Mac feels slow, pause optional exports or reduce preview quality.'],
    prevention: 'Queue demanding graphics jobs so they run at different times.',
    action: 'gpu'
  },
  network: {
    title: 'Network errors', alert: 'Repeated network errors',
    tip: 'Check the affected interface and its connection.',
    rule: 'A warning appears if the same interface records at least one send or receive error per second for 10 seconds.',
    steps: ['Expand the interface to compare receive and send errors.', 'For Wi-Fi, try moving nearer the access point. For Ethernet, check the cable and adapter when transfers finish.'],
    prevention: 'Monitor the error counters after changing cables, adapters or networks.',
    action: 'network'
  },
  drives: {
    title: 'Drive errors', alert: 'Disk I/O error detected', urgent: 'Drive reports a S.M.A.R.T. failure',
    tip: 'Check your backups and review the affected disk.',
    rule: 'New read or write errors remain flagged for one minute. An explicit S.M.A.R.T. failure is critical. Some drives provide only partial information.',
    steps: ['Identify the disk under Storage and verify that important files are backed up.', 'Review the drive in Disk Utility. If it reports impending failure, arrange service or replacement.'],
    prevention: 'Maintain regular backups and eject external disks before unplugging them.',
    action: 'storage'
  },
  battery: {
    title: 'Battery', alert: 'Check battery charge or condition',
    tip: 'Review power and battery health under Hardware.',
    rule: 'The viewer checks for a battery service message from macOS or 15% charge or less while on battery power.',
    steps: ['If the charge is low, save your work and connect the power adapter.', 'For a condition warning, open System Settings → Battery → Battery Health. Contact Apple if reduced runtime affects your work.'],
    prevention: 'Check the charge before long unplugged sessions. Maximum capacity describes battery wear separately from current charge.',
    action: 'hardware'
  },
  memory: {
    title: 'Memory pressure', alert: 'Memory pressure is elevated', urgent: 'Critical memory pressure',
    tip: 'Save your work and close unused apps or tabs.',
    rule: 'macOS evaluates available RAM, caching and swap activity. An elevated or critical reading can mean slower app switching.',
    steps: [
      'Check the apps using the most memory. Save any open work.',
      'Quit an app you no longer need or close unused browser tabs. Watch for pressure to return to normal.'
    ],
    prevention: 'Before opening a large project, close other projects and virtual machines you no longer need.',
    action: 'memory'
  },
  cpu: {
    title: 'Overall CPU', alert: 'Sustained high CPU usage',
    tip: 'Check which apps are busy and pause optional work.',
    rule: 'A warning appears at 85% or more across all cores for 15 seconds. This can be expected during a build or export.',
    steps: [
      'Review the top CPU users. If you started a demanding task, let it finish or pause it in its app.',
      'If an app stays busy while idle, save your work and reopen that app.'
    ],
    prevention: 'Schedule large exports, builds and backups at different times.',
    action: 'cpu'
  },
  core: {
    title: 'Individual cores', alert: 'Sustained load on a CPU core',
    tip: 'Review per-core usage and check for a busy task.',
    rule: 'A warning appears if the same core stays at 95% or more for 30 seconds. A single task can slow down even with spare capacity on other cores.',
    steps: [
      'Open Cores to find the highlighted processors.',
      'Sort Processes by CPU. If a task is taking longer than expected, check its progress in the app that started it.'
    ],
    prevention: 'Split large jobs into smaller batches when the app supports it.',
    action: 'cores'
  },
  kernel: {
    title: 'Kernel CPU', alert: 'High kernel CPU usage',
    tip: 'Check for intensive file transfers or device activity.',
    rule: 'A warning appears when system work takes at least 40% of total CPU capacity for 20 seconds.',
    steps: [
      'Check for large transfers, backups or sync jobs. Pause optional jobs using their own controls.',
      'Check the thermal reading. Leave kernel_task and other system services running.'
    ],
    prevention: 'Run disk-heavy jobs separately and keep macOS and device software up to date.',
    action: 'processes'
  },
  load: {
    title: 'System load', alert: 'High system load',
    tip: 'Reduce the number of jobs running at once.',
    rule: 'When both the 1-minute and 5-minute load averages exceed the logical core count, tasks may be waiting for CPU time.',
    steps: [
      'Look for overlapping workloads such as virtual machines, exports and builds.',
      'Pause a lower-priority job. Give the averages a few minutes to settle.'
    ],
    prevention: 'Limit the number of simultaneous jobs or workers in the apps that run them.',
    action: 'processes'
  },
  swap: {
    title: 'Swap activity', alert: 'Frequent swaps to disk',
    tip: 'Reduce the number of memory-intensive tasks.',
    rule: 'The warning threshold is an estimated 4 MB/s of memory moved to swap for 15 seconds. The total already on disk can stay high after activity drops.',
    steps: [
      'Save your work. Review the apps with the largest memory footprints.',
      'Close idle projects or stop unused virtual machines through their own apps. Check whether the swap rate drops.'
    ],
    prevention: 'Leave room in RAM for macOS when assigning memory to virtual machines.',
    action: 'memory'
  },
  thermal: {
    title: 'Thermal state', alert: 'Your Mac is running hot', urgent: 'Critical thermal state',
    tip: 'Pause intensive tasks and let your Mac cool down.',
    rule: 'macOS reports a serious or critical thermal state when heat is affecting performance.',
    steps: [
      'Save your work and pause demanding tasks, including video rendering or games.',
      'Keep the vents clear and use a hard, flat surface. Allow the Mac to cool before resuming.'
    ],
    prevention: 'Keep air flowing around the Mac. If the alert keeps returning during light use, contact Apple Support.',
    action: 'cpu'
  },
  disk: {
    title: 'Startup disk', alert: 'Low disk space', urgent: 'Critically low disk space',
    tip: 'Review Storage in System Settings before starting large jobs.',
    rule: 'System Viewer warns below 10 GB free on the data volume and marks less than 2 GB as critical. macOS needs room for swap and temporary files.',
    steps: [
      'Open System Settings → General → Storage to find the largest categories.',
      'Move completed projects or large media to another drive. Verify your copies before removing originals.'
    ],
    prevention: 'Check free space before a major download, update or export.',
    action: 'storage'
  }
};

const inspectLabels = {
  gpu:'Show graphics', network:'Show interfaces', storage:'Show storage', hardware:'Show battery health',
  memory: 'Show apps by memory', cpu: 'Show apps by CPU',
  cores: 'Show CPU cores', processes: 'Show processes by CPU'
};

function inspectMetric(action) {
  $('health-panel').close();
  if (['gpu','network','storage','hardware'].includes(action)) return DeviceView.navigate(action);
  DeviceView.navigate('overview');
  if (action === 'cores') {
    $('cores').click();
    $('cores').focus();
    return;
  }
  Object.assign(filter, { bundle: null, query: '', sort: action === 'memory' ? 'memory' : 'cpu', desc: true, limit: '10' });
  $('search').value = '';
  $('limit').value = '10';
  $(action === 'processes' ? 'processes' : 'applications').click();
  document.querySelector('[data-sort="' + filter.sort + '"]').focus();
}

function createCheck(key) {
  const guide = guidance[key];
  const row = $('check-template').content.firstElementChild.cloneNode(true);
  row.dataset.check = key;
  row.querySelector('.caret').innerHTML = icon('chevron');
  row.querySelector('.rule').textContent = guide.rule;
  for (const step of guide.steps) {
    const li = document.createElement('li');
    li.textContent = step;
    row.querySelector('ol').append(li);
  }
  row.querySelector('.prevention span').textContent = guide.prevention;
  const inspect = row.querySelector('button');
  if (guide.action) {
    inspect.querySelector('span').textContent = inspectLabels[guide.action];
    inspect.querySelector('i').innerHTML = icon('forward');
    inspect.onclick = () => inspectMetric(guide.action);
  } else inspect.remove();
  return row;
}

function warningTitle(key) {
  if (key === 'battery') {
    const power = snapshot.devices.power;
    return power.onBattery && power.percent <= 15 ? 'Low battery charge' : 'Battery condition needs attention';
  }
  const guide = guidance[key];
  return health.levels[key] === 'critical' ? guide.urgent : guide.alert;
}

function readings() {
  const { cpu, memory, load, thermal, disk_available } = snapshot;
  const hot = health.busyCores.map(i => i + 1);
  const cores = cpu?.cores.length;
  return {
    ...health.readings,
    cpu: cpu && pct(cpu.user + cpu.system) + ' total',
    core: hot.length ? (hot.length === 1 ? 'Core ' : 'Cores ') +
      (hot.length > 3 ? hot.slice(0,3).join(', ') + ' +' + (hot.length - 3) : hot.join(', '))
      : cores && pct(Math.max(...cpu.cores)) + ' peak',
    kernel: cpu && pct(cpu.system) + ' system',
    load: load && cores && load.slice(0,2).map(n => n.toFixed(2)).join(' / ') + ' · ' + cores + ' cores',
    memory: memory.pressure + ' · ' + gb(memory.available) + ' available',
    swap: health.rate == null ? null : health.rate.toFixed(1) + ' MB/s',
    disk: disk_available == null ? null : gb(disk_available) + ' free',
    thermal
  };
}

function updateChecks() {
  const values = readings();
  for (const row of $('checks').children) {
    const key = row.dataset.check;
    const level = health.levels[key];
    const alert = Health.active(level);
    row.querySelector('strong').textContent = alert ? warningTitle(key) : guidance[key].title;
    if (row.dataset.level !== level) {
      row.dataset.level = level;
      row.querySelector('.check-icon').innerHTML = icon(alert ? 'warning' : level === 'ok' ? 'check' : 'info');
      if (alert) row.open = true;
    }
    row.querySelector('.reading-value').textContent = level === 'unavailable' ? 'Unavailable'
      : level === 'pending' ? 'Measuring…' : values[key];
  }
}

function renderHealth() {
  if (!health) return;
  const { warnings, levels, order } = health;
  const [key] = order;
  const count = warnings.length;
  const unavailable = order.filter(k => levels[k] === 'unavailable').length;
  const pending = order.some(k => levels[k] === 'pending');
  const level = count || unavailable ? levels[key] : pending ? 'pending' : 'ok';
  const brief = count ? warningTitle(key) : unavailable ? 'Some readings unavailable'
    : pending ? 'Checking system health' : 'No active warnings';
  const note = key === 'battery' && count ? (brief === 'Low battery charge' ? 'Save your work and connect the power adapter.' :
    'Review Battery Health in System Settings.') : count ? guidance[key].tip : unavailable ? 'Open the checks to see which readings are missing.'
    : pending ? 'Collecting live samples…' : 'Review all checks and prevention tips.';
  const badge = count ? count + (count === 1 ? ' active warning' : ' active warnings') : brief;
  $('health').disabled = false;
  $('health').dataset.level = level;
  $('health-icon').innerHTML = icon(count ? 'warning' : level === 'ok' ? 'check' : 'info');
  set('headline', brief);
  set('suggestion', note);
  $('more').hidden = count < 2;
  set('more', '+' + (count - 1) + ' more');
  set('health-action', count ? 'View steps' : 'View checks');
  set('health-summary', (paused ? 'Paused · ' : '') + badge + ' · Select a check for guidance.');
  for (const [id, check] of [['busy','cpu'], ['system','kernel'], ['swap','swap'], ['load','load']]) {
    $(id).dataset.level = levels[check];
  }
  if ($('health-panel').open) updateChecks();
}

function openHealth(focusKey) {
  if (!health) return;
  const first = focusKey || health.order[0];
  const order = [first, ...health.order.filter(k => k !== first)];
  // Keep the order stable while the user is reading, even as values change.
  $('checks').replaceChildren(...order.map(createCheck));
  updateChecks();
  if (focusKey) $('checks').firstElementChild.open = true;
  $('health-panel').showModal();
  $('checks').scrollTop = 0;
}
