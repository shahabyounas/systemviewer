'use strict';

const $ = id => document.getElementById(id);
const all = selector => [...document.querySelectorAll(selector)];
const set = (id, text) => { if ($(id).textContent !== text) $(id).textContent = text; };
const bridge = window.webkit?.messageHandlers.viewer || BrowserBridge;
const { gb, bytes, pct, uptime, memoryBlocks, ranked } = Metrics;
const readHealth = Health.monitor();
let health;
const icons = {
  gpu: '<rect x="2" y="5" width="20" height="13" rx="2"/><circle cx="9" cy="11.5" r="3.5"/><path d="M15.5 9H19m-3.5 4H19M6 18v2h9v-2"/>',
  wifi: '<path d="M2 8a15 15 0 0 1 20 0M5 12a11 11 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0M12 20h.01"/>',
  network: '<rect x="8" y="3" width="8" height="6" rx="1"/><rect x="2" y="16" width="8" height="5" rx="1"/><rect x="14" y="16" width="8" height="5" rx="1"/><path d="M6 16v-4h12v4M12 9v3"/>',
  disk: '<rect x="2" y="12" width="20" height="8" rx="2"/><path d="m2 14 3-9q.5-1 2-1h10q1.5 0 2 1l3 9M6 16h.1M10 16h.1"/>',
  plug: '<path d="M8 3v5m8-5v5M5 8h14v3a7 7 0 0 1-14 0ZM12 18v4"/>',
  audio: '<path d="m3 9 4 0 5-5v16l-5-5H3Zm13-1a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/>',
  camera: '<rect x="2" y="6" width="14" height="12" rx="2"/><path d="m16 10 6-4v12l-6-4"/>',
  bluetooth: '<path d="m5 6 14 11-7 5V2l7 5L5 18"/>',
  refresh: '<path d="M20 10a8 8 0 0 0-14-4L3 9m0-5v5h5M4 14a8 8 0 0 0 14 4l3-3m0 5v-5h-5"/>',
  external: '<path d="M14 4h6v6m0-6-9 9m-1-8H5v14h14v-5"/>',
  check: '<circle cx="12" cy="12" r="9.25"/><path d="m8 12 2.8 2.8 5.6-6"/>',
  warning: '<path d="M10.3 4a2 2 0 0 1 3.4 0l8.1 14A2 2 0 0 1 20 21H4a2 2 0 0 1-1.8-3ZM12 9v4m0 3.5v.25"/>',
  forward: '<path d="M4 12h16m-6-6 6 6-6 6"/>',
  timer: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  arrow: '<path d="M12 4v16m-6-6 6 6 6-6"/>',
  pause: '<path d="M8.5 5v14m7-14v14"/>',
  play: '<path d="M7 5v14l11-7Z" fill="currentColor" stroke-width="1"/>',
  ram: '<rect x="2" y="5" width="20" height="12" rx="2.4"/><path d="M6 17v3m4-3v3m4-3v3m4-3v3M7 9v4m5-4v4m5-4v4"/>',
  cpu: '<rect x="5" y="5" width="14" height="14" rx="3"/><rect x="9" y="9" width="6" height="6" rx="1"/><path d="M9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-9v.5"/>',
  search: '<circle cx="10" cy="10" r="7"/><path d="m15.2 15.2 5.3 5.3"/>',
  monitor: '<rect x="2" y="4" width="20" height="13" rx="2"/><path d="M12 17v4m-4 0h8"/>',
  layers: '<path d="m12 3 10 5-10 5L2 8Zm-10 9 10 5 10-5M2 16l10 5 10-5"/>',
  uptime: '<path d="M3 10a9 9 0 1 1 1.5 7M3 4v6h6m3-2v5l3 2"/>',
  list: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M7 9h.2m3.8 0h6M7 15h.2m3.8 0h6"/>',
  activity: '<path d="M2 12h5l3-9 4 18 3-9h5"/>',
  swap: '<path d="M3 8h17l-4-4m5 12H4l4 4"/>',
  close: '<path d="m5 5 14 14M5 19 19 5"/>',
  terminal: '<rect x="2" y="3" width="20" height="18" rx="4"/><path d="m6 9 3 3-3 3m6 0h5"/>'
};
const icon = key => '<svg viewBox="0 0 24 24" aria-hidden="true">' + icons[key] + '</svg>';
all('[data-icon]').forEach(i => { i.innerHTML = icon(i.dataset.icon); });

let snapshot, samples = [], paused = false, perCore = false, timeout, generation = 0;
const filter = { apps: true, query: '', sort: 'memory', desc: true, limit: '10' };
const blocks = Array.from({length: 256}, () => $('memory-map').appendChild(document.createElement('div')));

function highlight(kind) {
  blocks.forEach(b => b.classList.toggle('dim', kind && b.dataset.kind !== kind));
}
for (const target of [...all('#memory-legend > div'), $('memory-map')]) {
  target.addEventListener('mouseover', e => highlight(e.target.closest('[data-kind]')?.dataset.kind));
  target.addEventListener('mouseleave', () => highlight(null));
}

function renderMemory({ memory: m, machine: { ram } }) {
  const used = ram - m.available;
  set('used', gb(used));
  set('total', '/ ' + gb(ram));
  set('percent', Math.round(100 * used / ram) + '% used');
  $('pressure').hidden = !m.pressure;
  $('pressure').dataset.level = health.levels.memory;
  set('pressure', m.pressure === 'Normal' ? 'Normal pressure' : 'Pressure ' + m.pressure?.toLowerCase());
  for (const key of ['apps', 'wired', 'compressed', 'available']) set(key, gb(m[key]));
  const kinds = memoryBlocks(m, ram, blocks.length);
  blocks.forEach((block, i) => {
    if (block.dataset.kind !== kinds[i]) block.dataset.kind = kinds[i];
  });
  $('memory-map').setAttribute('aria-label', gb(used) + ' of ' + gb(ram) + ' in use');
}

function renderSystem({ machine, processes, memory, load, uptime: seconds, cpu }) {
  const cores = cpu?.cores.length || (machine.performance + machine.efficiency);
  set('chip', machine.chip);
  set('configuration', (cores ? cores + ' cores  ·  ' : '') + gb(machine.ram) + ' RAM');
  $('chip').title = machine.model + ' · ' + machine.arch;
  set('os', 'macOS ' + machine.macos);
  set('kernel', 'Darwin ' + machine.kernel);
  set('uptime', uptime(seconds));
  set('count', String(processes.length));
  set('swap', memory.swap == null ? '—' : bytes(memory.swap));
  set('load', load ? load.map(l => l.toFixed(2)).join(' ') : '—');
}

const plot = $('plot');
const left = 34, right = 6;
let pointer = null;

function showPoint() {
  const width = plot.clientWidth - left - right;
  const visible = pointer != null && pointer >= left && pointer <= width + left + right && samples.length;
  $('cursor').hidden = $('tooltip').hidden = !visible;
  if (!visible) return;
  const start = samples[0].t;
  const span = samples.at(-1).t - start || 1;
  const pointX = p => samples.length === 1 ? width + left : left + width * (p.t - start) / span;
  const closest = samples.reduce((a,b) => Math.abs(pointX(a)-pointer) < Math.abs(pointX(b)-pointer) ? a : b);
  const x = pointX(closest);
  $('cursor').style.left = x + 'px';
  set('tooltip', new Date(closest.t).toLocaleTimeString() + '\nUser  ' + pct(closest.user) + '\nSystem  ' + pct(closest.system));
  $('tooltip').style.left = (x > width / 2 ? x - $('tooltip').offsetWidth - 9 : x + 9) + 'px';
}
plot.addEventListener('mousemove', event => {
  pointer = event.clientX - plot.getBoundingClientRect().left;
  showPoint();
});
plot.addEventListener('mouseleave', () => { pointer = null; showPoint(); });

function drawGraph() {
  if (perCore || !plot.clientWidth) return;
  const w = plot.clientWidth - left - right, floor = plot.clientHeight - 22;
  const peak = Math.max(0, ...samples.map(p => Math.max(p.user, p.system)));
  const ceiling = Math.min(100, Math.max(20, Math.ceil((peak + 2) / 20) * 20));
  const y = n => floor - n / ceiling * (floor - 9);
  let svg = '';
  for (let i = 0; i <= 4; i += floor < 72 ? 2 : 1) {
    const level = i * ceiling / 4, h = y(level);
    svg += `<text x="0" y="${h + 4}">${level}%</text>
      <path d="M${left} ${h}h${w}" stroke="#e4e5ed" stroke-dasharray="${i ? '3 4' : 'none'}"/>`;
  }
  if (samples.length) {
    const span = samples.at(-1).t - samples[0].t;
    const ticks = Math.max(1, Math.min(4, Math.floor(span / 4000)));
    for (let i = 0; i <= ticks; ++i) {
      const seconds = Math.round(span / 1000 * (1 - i / ticks));
      if (!seconds && i !== ticks) continue;
      const anchor = !i ? 'start' : i === ticks ? 'end' : 'middle';
      svg += `<text text-anchor="${anchor}" x="${left + w*i/ticks}" y="${floor+19}">${seconds ? seconds + 's' : 'Now'}</text>`;
    }
    for (const [key, color] of [['user', '#7252f4'], ['system', '#19b9a5']]) {
      let lastX, line = '';
      const points = samples.map(p => [span ? left + w * (p.t - samples[0].t) / span : left + w, y(p[key])]);
      // Short, horizontal tangent handles keep the curve inside the observed range.
      points.forEach(([x, h], i) => {
        if (!i) line = `M${x} ${h}`;
        else {
          const step = (x - lastX) * .32;
          line += `C${lastX + step} ${points[i-1][1]} ${x - step} ${h} ${x} ${h}`;
        }
        lastX = x;
      });
      svg += `<defs><linearGradient id="${key}-fade" x1="0" y1="0" x2="0" y2="1">
        <stop stop-color="${color}" stop-opacity=".23"/><stop offset="1" stop-color="${color}" stop-opacity=".025"/>
        </linearGradient></defs>
        <path d="${line}V${floor}H${points[0][0]}Z" fill="url(#${key}-fade)"/>
        <path d="${line}" fill="none" stroke="${color}" stroke-width="2.2" stroke-linejoin="round"/>
        <circle cx="${left+w}" cy="${points.at(-1)[1]}" r="3.7" fill="${color}" stroke="white" stroke-width="1.6"/>`;
    }
  }
  plot.innerHTML = svg;
  showPoint();
}
new ResizeObserver(drawGraph).observe(plot);

function renderCpu() {
  const cpu = snapshot?.cpu;
  $('chart').hidden = perCore;
  $('core-grid').hidden = !perCore;
  const mini = $('mini-cores');
  mini.hidden = perCore || !cpu;
  if (!cpu) {
    for (const id of ['busy', 'user', 'system', 'idle']) set(id, '—');
    set('core-count', 'Measuring…');
    $('core-grid').replaceChildren();
    return drawGraph();
  }
  const total = cpu.user + cpu.system;
  set('busy', pct(total));
  set('user', pct(cpu.user));
  set('system', pct(cpu.system));
  set('idle', pct(Math.max(0,100-total)));
  const {performance, efficiency} = snapshot.machine;
  set('core-count', perCore && performance && efficiency ? performance + ' performance · ' + efficiency + ' efficiency' : 'across ' + cpu.cores.length + ' cores');
  if (!perCore) {
    if (mini.children.length !== cpu.cores.length) {
      mini.replaceChildren(...cpu.cores.map(() => document.createElement('span')));
      if (cpu.cores.length > 16) mini.style.gap = '1px';
    }
    cpu.cores.forEach((value, index) => {
      const bar = mini.children[index];
      bar.style.setProperty('--busy', value + '%');
      bar.title = 'Core ' + (index + 1) + ' · ' + pct(value) + ' busy';
      bar.dataset.level = health.busyCores.includes(index) ? 'warning' : '';
    });
    return drawGraph();
  }
  if ($('core-grid').children.length !== cpu.cores.length) {
    $('core-grid').innerHTML = cpu.cores.map((_, i) =>
      `<div class="core" data-kind="user"><span>Core ${i+1}<b></b></span><div class="track"><div></div></div></div>`).join('');
  }
  [...$('core-grid').children].forEach((cell, i) => {
    cell.dataset.level = health.busyCores.includes(i) ? 'warning' : '';
    cell.querySelector('b').textContent = Math.round(cpu.cores[i]) + '%';
    cell.querySelector('.track div').style.width = cpu.cores[i] + '%';
  });
}

const appIcons = new Map(), rowCache = new Map();
const rows = $('rows');
function rowFor(key) {
  if (!rowCache.has(key)) {
    const tr = document.createElement('tr');
    const tag = filter.apps ? 'button' : 'div';
    tr.innerHTML = `<td><${tag} class="name"><i class="generic">${icon('terminal')}</i><img alt="" hidden><span></span></${tag}></td>
      <td></td>
      <td><div class="measure" data-kind="system"><div class="track"><div></div></div><span></span></div></td>
      <td><div class="measure" data-kind="apps"><div class="track"><div></div></div><span></span></div></td>`;
    if (filter.apps) {
      const button = tr.querySelector('button');
      button.title = 'Show processes for ' + key;
      button.onclick = () => {
        filter.bundle = key;
        $('search').value = filter.query = key;
        $('limit').value = filter.limit = 'all';
        $('processes').click();
      };
    }
    rowCache.set(key, tr);
  }
  return rowCache.get(key);
}

function renderTable() {
  if (!snapshot) return;
  const data = ranked(snapshot.processes, filter);
  const highCpu = Math.max(1, ...data.map(p => p.cpu));
  const highMem = Math.max(1, ...data.map(p => p.memory));
  const pending = new Map(), shown = new Set();
  set('id-label', filter.apps ? 'Processes' : 'PID');
  $('empty').hidden = data.length !== 0;
  for (const button of all('th button')) {
    const th = button.parentElement;
    if (button.dataset.sort === filter.sort) th.setAttribute('aria-sort', filter.desc ? 'descending' : 'ascending');
    else th.removeAttribute('aria-sort');
  }
  data.forEach((p, index) => {
    const key = filter.apps ? p.app : p.pid;
    const tr = rowFor(key);
    shown.add(key);
    const [name, id, cpu, memory] = tr.cells;
    const img = name.querySelector('img');
    const url = appIcons.get(p.app);
    if (url && img.getAttribute('src') !== url) img.src = url;
    img.hidden = !url;
    name.querySelector('i').hidden = !!url;
    if (p.app && !appIcons.has(p.app)) pending.set(p.app, p.pid);
    name.querySelector('span').textContent = p.name;
    name.title = p.name;
    id.textContent = filter.apps ? p.count : p.pid;
    cpu.querySelector('span').textContent = pct(p.cpu);
    memory.querySelector('span').textContent = bytes(p.memory);
    cpu.querySelector('.track div').style.width = (p.cpu || 0) / highCpu * 100 + '%';
    memory.querySelector('.track div').style.width = p.memory / highMem * 100 + '%';
    if (rows.children[index] !== tr) rows.insertBefore(tr, rows.children[index] || null);
  });
  for (const [key, tr] of rowCache) {
    if (!shown.has(key)) { tr.remove(); rowCache.delete(key); }
  }
  if (pending.size) {
    const batch = [...pending].slice(0, 128);
    for (const [app] of batch) appIcons.set(app, null);
    bridge.postMessage(batch.map(([,pid]) => pid)).then(result => {
      for (const [app, pid] of batch) appIcons.set(app, result[pid] || null);
      renderTable();
    }).catch(() => {}); // System processes can lack a readable bundle icon.
  }
}

function changeList() {
  document.querySelector('.table-scroll').scrollTop = 0;
  renderTable();
}
for (const button of all('th button')) {
  button.onclick = () => {
    const sort = button.dataset.sort;
    filter.desc = filter.sort === sort ? !filter.desc : sort !== 'name';
    filter.sort = sort;
    changeList();
  };
}
$('limit').onchange = e => { filter.limit = e.target.value; changeList(); };
$('search').oninput = e => { filter.bundle = null; filter.query = e.target.value; changeList(); };
function pair(first, second, change) {
  for (const id of [first, second]) {
    $(id).onclick = () => {
      $(first).setAttribute('aria-pressed', String(id === first));
      $(second).setAttribute('aria-pressed', String(id === second));
      change(id);
    };
  }
}
pair('applications', 'processes', id => {
  filter.apps = id === 'applications';
  if (filter.apps && filter.bundle) {
    filter.bundle = null;
    $('search').value = filter.query = '';
    $('limit').value = filter.limit = '10';
  }
  if (filter.sort === 'id') { filter.sort = 'memory'; filter.desc = true; }
  changeList();
});
pair('history', 'cores', id => {
  perCore = id === 'cores';
  renderCpu();
});
$('mini-cores').onclick = () => { $('cores').click(); $('cores').focus(); };
$('health').onclick = () => openHealth();
$('pressure').onclick = () => openHealth('memory');

const help = {
  ai: ['Reading AI activity',
    '<b>Agents running</b> estimates local launches of recognized agent executables. A manager and its same-tool workers count once. Helpers, desktop apps, model servers and macOS services are excluded. Shared runtimes can host multiple sessions.',
    'Expand an agent for its origin and processes. Open <b>Playground</b> to inspect its connections or try a local simulation. Use <b>Track process</b> to label an unrecognized agent until it exits.', 
    '<b>Active</b> means at least 2% of one CPU core, 1 KB/s of combined network traffic, or evidence of a child process starting or finishing under a runtime. The timeline shows the strongest signal per two-second window.',
    '<b>Recent</b> means activity within the previous 15 seconds. <b>Quiet</b> means the process is present with little observable work. Network totals are sampled while this view is open.',
    'Runtimes can host multiple agents or wait for work. Background activity can trigger a reading. Cloud requests, browser tabs and scripts with generic names can be invisible.',
    'Ollama model names come from its local status endpoint. A loaded model can be idle. Memory totals can count shared pages more than once. No prompts, chat logs or command arguments are read.'],
  memory: ['Reading memory usage',
    'Each block represents 1/256 of physical RAM. Hover over a color to isolate it. Colors show the relative size of each category.',
    '<b>App memory</b> estimates memory in use by apps and processes, excluding reclaimable pages.',
    '<b>Wired</b> memory must stay in RAM. <b>Compressed</b> memory holds data macOS has packed to save space.',
    '<b>Available</b> includes free space and reclaimable cache. <b>Pressure</b> is the status macOS reports. Swap uses space on disk.',
    'The table shows resident memory. Shared pages can appear in multiple processes. Bars compare each row with the largest value in that column.'],
  cpu: ['Reading CPU usage',
    '<b>User</b> is time spent running apps and other programs. <b>System</b> is time spent running the kernel. Together they give the busy share of all cores.',
    'Each vertical bar represents a logical processor. Click the bars for exact readings. Amber marks cores at 95% or more for 30 seconds.',
    'History covers up to the last minute of live readings. Move over the chart to inspect a sample.',
    'In the table, 100% CPU means one fully occupied core. Multithreaded apps can exceed 100%. Bars compare each row with the highest visible value.'],
  load: ['Load average',
    'The three values show the average number of tasks running or ready to run over <b>1, 5 and 15 minutes</b>, from left to right.',
    'A sustained load higher than the number of logical cores can indicate work waiting for CPU time.']
};
all('[data-info]').forEach(button => {
  button.onclick = () => {
    const [title, ...paragraphs] = help[button.dataset.info];
    set('topic', title);
    $('details').innerHTML = paragraphs.map(text => '<p>' + text + '</p>').join('');
    $('explain').showModal();
  };
});
for (const dialog of all('dialog')) {
  dialog.querySelector('.close').onclick = () => dialog.close();
  dialog.onclick = e => {
    if (e.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (e.clientX < rect.left || e.clientX > rect.right ||
        e.clientY < rect.top || e.clientY > rect.bottom) dialog.close();
  };
}
document.addEventListener('keydown', e => {
  if (e.metaKey && e.key === 'f' && $('device-view').hidden && !document.querySelector('dialog[open]')) {
    e.preventDefault();
    if (!$('playground').hidden && !$('ai-view').hidden) return Playground.focusSearch();
    const field = $($('ai-view').hidden ? 'search' : 'ai-search');
    field.focus();
    field.select();
  }
});

function status(label, style = '') {
  set('status', label);
  $('status').className = style;
  $('status').title = '';
}
async function poll(reset = false) {
  const version = generation;
  const start = Date.now();
  try {
    if (!bridge) throw new Error('Open System Viewer.app to connect to macOS.');
    const result = await bridge.postMessage(reset ? 'start' : 'sample');
    const next = JSON.parse(result.sample);
    next.thermal = result.thermal;
    if (version !== generation) return;
    if (next.error) throw new Error(next.error);
    const detected = AIView.detect(next.processes);
    const activity = await AIView.extra(detected);
    if (version !== generation) return;
    snapshot = next;
    AIView.sample(detected,activity,start,reset || !$('error').hidden);
    next.devices = DeviceView.sample(next, result.devices, start, reset || !$('error').hidden);
    health = readHealth(next, start, reset || !$('error').hidden);
    if (reset) samples = [];
    if (next.cpu) {
      samples.push({ t: start, user: next.cpu.user, system: next.cpu.system });
      samples = samples.filter(p => start - p.t <= 60_500);
    }
    renderMemory(next);
    renderSystem(next);
    renderCpu();
    renderHealth();
    if (!$('ai-view').hidden) AIView.draw();
    else if (!$('device-view').hidden) DeviceView.draw();
    else renderTable();
    $('error').hidden = true;
    // Say so when collecting a sample takes longer than the chosen interval.
    const late = !reset && Date.now() - start > Number($('interval').value) + 100;
    status(late ? 'Live · slow' : 'Live', 'live');
    $('status').title = late ? 'Collecting readings took longer than the refresh interval, so updates arrive late.' : '';
  } catch (error) {
    if (version !== generation) return;
    status('Unavailable', 'error');
    $('error').hidden = false;
    set('error', error.message);
    $('health').dataset.level = 'unavailable';
    $('health-icon').innerHTML = icon('info');
    set('headline', 'Live readings unavailable');
    set('suggestion', 'Retrying automatically. Previous readings may be stale.');
    $('more').hidden = true;
    set('health-summary', 'Last available readings · Retrying automatically.');
  }
  const ms = reset ? 350 : Number($('interval').value);
  timeout = setTimeout(() => poll(), Math.max(100, ms - (Date.now() - start)));
}

function restart(reset) {
  clearTimeout(timeout);
  generation++;
  if (!paused) poll(reset);
}
$('interval').onchange = () => restart(false);
$('pause').onclick = () => {
  paused = !paused;
  DeviceView.pause();
  AIView.draw();
  $('pause').querySelector('i').innerHTML = icon(paused ? 'play' : 'pause');
  $('pause').querySelector('span').textContent = paused ? 'Resume' : 'Pause';
  status(paused ? 'Paused' : 'Starting');
  if ($('error').hidden) renderHealth();
  restart(true);
};
const pages = ['overview', 'devices', 'ai'];
for (const id of pages) {
  $(id).onclick = () => {
    for (const page of pages) $(page).setAttribute('aria-pressed',String(id === page));
    const main = document.querySelector('main');
    for (const page of ['devices','ai']) {
      const key = page === 'devices' ? 'device' : page;
      main.classList.toggle(key + '-mode', id === page);
      $(key + '-view').hidden = id !== page;
    }
    if (id !== 'ai') Playground.stop();
    if (id === 'devices') DeviceView.show();
    else if (id === 'ai') AIView.draw();
    else { renderTable(); renderCpu(); }
  };
}
if (window.webkit?.messageHandlers?.viewer) {
  $('open-browser').onclick = () => bridge.postMessage('browser').catch(() => {});
} else $('open-browser').hidden = true;
DeviceView.init();
AIView.init();
poll(true);
