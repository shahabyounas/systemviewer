'use strict';

const DeviceView = (() => {
  const {speed, capacity} = Devices;
  const monitor = Devices.monitor();
  let page = 'gpu', data, inventory, loaded = 0, loading = false, failure = false;
  const selected = { network: 'All', storage: 'Disks', hardware: 'All' };
  const titles = {gpu:'Graphics processors', network:'Network interfaces', storage:'Storage', hardware:'Hardware & power'};
  const groups = {
    network:['All','Hardware','Active','Virtual'],
    storage:['Disks','Mounted volumes','All partitions'],
    hardware:['All','Power','Displays & audio','USB & Thunderbolt','Other']
  };
  const escape = v => String(v ?? '—').replace(/[&<>"']/g, c =>
    ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const join = (...parts) => parts.filter(v => v != null && v !== '' && v !== false).join(' · ');
  const img = key => '<i>' + icon(key) + '</i>';
  const amount = n => n == null ? '—' : bytes(n);
  const integer = n => n == null ? '—' : n.toLocaleString();
  const field = (name,value) => '<div><span>' + escape(name) + '</span><b>' + escape(value) + '</b></div>';
  const tag = (text,style='') => '<span class="resource-tag ' + style + '">' + escape(text) + '</span>';
  const blank = message => '<p class="device-empty">' + escape(message) + '</p>';
  const level = (value) => '<div class="level"><div style="width:' +
    Math.max(0,Math.min(100,value || 0)) + '%"></div></div>';

  function chart(points, full = false) {
    if (points?.length < 2 || !points) return '';
    const w = full ? 600 : 100, h = full ? 132 : 34;
    const time = points.at(-1).t - points[0].t;
    if (time <= 0) return '';
    const maximum = full ? 100 : Math.max(1,...points.map(p => p.value));
    const path = points.map((p,i) => {
      const x = (p.t - points[0].t) * w / time;
      const y = (1-p.value/maximum)*(h-4)+2;
      return (i ? 'L' : 'M') + x.toFixed(1) + ',' + y.toFixed(1);
    }).join(' ');
    return `<svg class="spark" aria-hidden="true" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
      <path d="${path} L${w} ${h} H0Z" fill="currentColor" opacity="${full ? '.12' : '.1'}"/>
      <path d="${path}" fill="none" stroke="currentColor" stroke-width="${full ? 2.2 : 1.7}"
        stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg>`;
  }

  function tile(id, value, caption, points, usage) {
    const button = document.querySelector('[data-page="' + id + '"]');
    button.querySelector('strong').textContent = value;
    button.querySelector('small').textContent = caption;
    button.title = caption;
    const visual = button.querySelector('.tile-visual');
    visual.innerHTML = usage != null
      ? '<div class="dial" style="--amount:' + usage + '%"></div>' : chart(points);
  }

  function tiles() {
    const {gpus,primary,interfaces,boot,power,hardware} = data;
    const gpu = gpus.find(g => g.usage != null) || gpus[0];
    tile('gpu', gpu?.usage != null ? pct(gpu.usage) : gpus.length + ' GPUs',
      join(gpu?.name, gpu?.cores && gpu.cores + ' cores') || 'No driver reading',gpu?.points);
    tile('network', speed(primary?.rx), primary ? join(primary.label, primary.name, '↓ Receive') :
      interfaces.length + ' interfaces · No primary route', primary?.points);
    tile('storage', speed(boot?.io?.readRate), boot ? join(boot.id, boot.kind, 'Read') : data.disks.length + ' disks',
      boot?.io?.points);
    tile('hardware', power ? power.percent + '%' : String(hardware.length),
      power ? join('Battery', power.charging ? 'Charging' : power.onBattery ? 'On battery' : 'Plugged in') :
      'Reported devices', null, power?.percent);
  }

  function graphics() {
    const panels = data.gpus.map(gpu => {
      const hasData = gpu.usage != null;
      const span = gpu.points.length > 1 ? Math.round((gpu.points.at(-1).t-gpu.points[0].t)/1000) : 0;
      const series = span > 0 && hasData ? chart(gpu.points,true) : blank(hasData ? 'Collecting samples…' : 'No live utilization counter from this driver.');
      return `<article class="gpu-panel">
        <div class="gpu-heading"><div class="device-symbol">${img('gpu')}</div>
          <div><h3>${escape(gpu.name)}</h3><p>${escape(join(gpu.cores && gpu.cores + ' GPU cores',gpu.metal,
            gpu.unified ? 'Unified memory' : gpu.unified === false ? 'Discrete memory' : '',gpu.removable && 'External'))}</p></div>
          <strong>${pct(gpu.usage)}</strong></div>
        <div class="gpu-body"><div class="graph-wrap">
          <div class="gpu-graph" role="img" aria-label="GPU usage over the last ${span} seconds">
          ${[100,75,50,25,0].map(v => '<span style="top:'+ (100-v) +'%">'+v+'%</span>').join('')}${series}</div>
          <div class="time-range"><span>${span ? span+'s ago' : ''}</span><span>Now</span></div></div>
          <div class="gpu-data">${field('Renderer',pct(gpu.renderer))}${level(gpu.renderer)}
            ${field('Tiler',pct(gpu.tiler))}${level(gpu.tiler)}
            ${field('Memory in use',amount(gpu.used))}${field('Allocated',amount(gpu.allocated))}</div>
        </div></article>`;
    }).join('');
    const displays = data.hardware.filter(h => h.category === 'Display');
    return (panels || blank('No graphics processor reported.')) +
      displays.map(h => hardwareLine(h)).join('') +
      '<p class="device-foot">On a Mac with unified memory, the GPU and CPU share RAM. A dash means the driver does not report that counter.</p>';
  }

  function item(key, header, fields, extra='') {
    return `<details class="resource" data-key="${escape(key)}">
      <summary>${header}<i class="indicator">${icon('chevron')}</i></summary>
      <div class="resource-details">${fields}</div>${extra}</details>`;
  }
  function identity(type, title, subtitle) {
    return `<div class="identity">${img(type)}<div><strong>${escape(title)}</strong>
      <small>${escape(subtitle)}</small></div></div>`;
  }
  function columnLabels(type, labels) {
    return '<div class="resource-head '+type+'">' + labels.map(v=>'<span>'+v+'</span>').join('')+'</div>';
  }

  function network() {
    const rows = data.interfaces.filter(i => ({All:true, Hardware:i.hardware, Active:i.active, Virtual:!i.hardware})[selected.network]);
    if (!rows.length) return blank('No matching network interfaces.');
    return columnLabels('net-row',['Interface','Status','Receive ↓','Send ↑','Errors']) +
      rows.map(i => {
        const c = i.counters;
        const errors = c ? c.errors_in + c.errors_out : null;
        const name = i.label.replace(' ('+i.name+')','');
        const header = identity(/Wi-Fi/.test(name) ? 'wifi' : 'network',name,i.name) +
          tag(i.state, i.active ? 'green' : '') + '<b>' + speed(i.rx) + '</b><b>' + speed(i.tx) + '</b><b>' + integer(errors) + '</b>';
        const fields = field('IP addresses',i.addresses.join(' · ') || 'None assigned') +
          field('Link address',i.mac) + field('MTU',c?.mtu) +
          field('Received',amount(c?.received)) + field('Sent',amount(c?.sent)) +
          field('Packets in / out',integer(c?.packets_in)+' / '+integer(c?.packets_out)) +
          field('Receive errors',integer(c?.errors_in)) + field('Send errors',integer(c?.errors_out)) +
          field('Interface index',i.index);
        return item(i.name,header,fields);
      }).join('') + '<p class="device-foot">Rates apply to each local interface. Traffic may pass through more than one interface. Errors are cumulative.</p>';
  }

  function partitions(disk) {
    return disk.children.map(child => {
      const mount = data.mounts.find(m => m.device === child.DeviceIdentifier);
      const label = child.VolumeName || child.Content || 'Partition';
      const used = child.CapacityInUse != null;
      return `<div class="partition">${identity('layers',label,join(child.DeviceIdentifier, mount?.filesystem?.toUpperCase()))}
        <span>${escape(mount?.path || child.MountPoint || '—')}</span>
        <b>${escape(capacity(used ? child.CapacityInUse : child.Size))}${used ? ' used' : ''}</b></div>`;
    }).join('');
  }
  function storage() {
    if (selected.storage === 'Mounted volumes') {
      return data.mounts.map(m => {
        const used = m.size ? Math.max(0,100 * (1 - m.available/m.size)) : null;
        const title = m.path === '/' ? 'Startup volume' : m.path.split('/').at(-1);
        const description = join(m.device, m.filesystem.toUpperCase(),m.readonly ? 'Read-only' : '', !m.local && m.filesystem !== 'autofs' ? 'Remote' : '');
        return `<div class="mount">${identity('disk', title, description)}
          <span>${escape(m.path)}</span>
          <div>${m.size ? escape(capacity(m.available)+' free of '+capacity(m.size))+level(used) : 'No capacity reported'}</div></div>`;
      }).join('') || blank('Mount information unavailable.');
    }
    if (!data.disks.length) return blank(loading ? 'Reading disk inventory…' : 'Disk inventory unavailable. Try Mounted volumes.');
    const full = selected.storage === 'All partitions';
    const volume = data.data;
    const space = volume?.size ? '<div class="space-summary"><div><strong>Startup storage</strong><span>' +
      capacity(volume.size-volume.available) + ' used of ' + capacity(volume.size) + '</span><b>' +
      capacity(volume.available) + ' available</b></div>' +
      level(100*(1-volume.available/volume.size)) + '</div>' : '';
    return space + '<p class="device-foot">APFS volumes share container space. Capacities can overlap.' +
      (full ? '' : ' Select a disk to see its partitions.') + '</p>' +
      (full ? '' : columnLabels('disk-row',['Disk','Type','Capacity','Read','Write'])) +
      [...data.disks].sort((a,b)=> Number(a.container)-Number(b.container)).map(d => {
        const io = d.io;
        const label = d.container ? 'APFS container' : d.image ? d.children[0]?.VolumeName || d.VolumeName || d.kind :
          d.MediaName || d.VolumeName || d.kind;
        const place = d.container ? d.stores.join(', ') : d.Internal ? 'Internal' : d.image ? 'Virtual' : d.Internal === false ? 'External' : '';
        const title = identity('disk',label,join(d.id,place));
        if (full) return '<div class="parent-drive">'+title+'<b>'+escape(capacity(d.Size))+'</b></div>' +
          (partitions(d) || '<p class="device-foot">No child partitions reported.</p>');
        const header = title + tag(d.container ? 'APFS' : d.kind) + '<b>'+escape(capacity(d.Size))+'</b><b>'+
          speed(io?.readRate)+'</b><b>'+speed(io?.writeRate)+'</b>';
        let fields = field('Format',d.Content?.replaceAll('_',' ')) + field('Connection',d.BusProtocol || d.stores.join(', ') || '—') +
          field('S.M.A.R.T.',d.SMARTStatus || 'Unavailable');
        if (!d.container) fields += field('Read total',amount(io?.read)) + field('Write total',amount(io?.write)) +
          field('I/O errors',io?.readErrors == null || io?.writeErrors == null ? null : integer(io.readErrors + io.writeErrors)) +
          field('Removable',d.Removable == null ? null : d.Removable ? 'Yes' : 'No') +
          field('Access',d.Writable == null ? null : d.Writable ? 'Writable' : 'Read-only') +
          field('Operations',io?.reads == null || io?.writes == null ? null : integer(io.reads + io.writes));
        return item(d.id,header,fields,partitions(d));
      }).join('');
  }

  function hardwareLine(h) {
    const glyph = {Display:'monitor',Audio:'audio',Camera:'camera',Bluetooth:'bluetooth', 'Card reader':'disk'}[h.category] || 'plug';
    return '<div class="hardware-line">'+identity(glyph,h.name,h.category)+'<span>'+escape(h.detail)+'</span></div>';
  }
  function hardware() {
    const filter = selected.hardware;
    const battery = data.power;
    let out = '';
    if (battery && ['Power','All'].includes(filter)) {
      out = '<div class="power-row">'+field('Charge',battery.percent+'%') + field('Maximum capacity',battery.capacity) +
        field('Charge cycles',battery.cycles) + field('Condition',battery.condition)+'</div>';
    }
    for (const h of data.hardware) {
      const group = ['Display','Camera','Audio'].includes(h.category) ? 'Displays & audio' :
        ['USB','Thunderbolt'].includes(h.category) ? 'USB & Thunderbolt' : 'Other';
      if (filter === 'All' || filter === group) out += hardwareLine(h);
    }
    return out || blank(loading ? 'Reading hardware inventory…' : 'No matching hardware reported.');
  }

  function draw() {
    if ($('device-view').hidden || !data) return;
    tiles();
    const body = $('device-content');
    const html = {gpu:graphics, network, storage, hardware}[page]();
    // Preserve native open state, focus, text selection and pending clicks.
    const fragment = document.createElement('template');
    fragment.innerHTML = html;
    const incoming = [...fragment.content.children];
    const stable = body.children.length === incoming.length && incoming.every((node,i) =>
      node.tagName === body.children[i].tagName && node.dataset.key === body.children[i].dataset.key);
    if (!stable) {
      const open = new Set([...body.querySelectorAll('details[open]')].map(e=>e.dataset.key));
      for (const row of incoming) if (open.has(row.dataset.key)) row.open = true;
      body.replaceChildren(fragment.content);
      return;
    }
    incoming.forEach((node,i) => {
      const old = body.children[i];
      if (old.matches('details')) {
        const summary = old.firstElementChild;
        [...node.firstElementChild.children].forEach((cell,j) => {
          const current = summary.children[j];
          if (!current.isEqualNode(cell)) current.replaceWith(cell);
        });
        const fields = node.children[1];
        const parts = [...node.children].slice(2);
        if (!old.children[1].isEqualNode(fields)) old.children[1].replaceWith(fields);
        if (old.children.length !== parts.length + 2 || parts.some((p,j) => !old.children[j+2].isEqualNode(p))) {
          [...old.children].slice(2).forEach(p => p.remove());
          old.append(...parts);
        }
      } else if (!old.isEqualNode(node)) old.replaceWith(node);
    });
  }

  function showPage(id) {
    page = id;
    $('device-content').dataset.section = id;
    for (const button of all('[data-page]')) button.setAttribute('aria-pressed',String(button.dataset.page === id));
    set('device-title', titles[id]);
    $('device-filter-wrap').hidden = !groups[id];
    $('device-filter').replaceChildren(...(groups[id] || []).map(name => new Option(name,name)));
    $('device-filter').value = selected[id] || '';
    $('device-content').replaceChildren();
    draw();
  }

  function notice(message) {
    $('device-notice').hidden = !message;
    set('device-notice', message);
  }
  async function refresh() {
    if (loading || !bridge || paused) return;
    loading = true;
    $('refresh-devices').disabled = true;
    notice('');
    try {
      inventory = await bridge.postMessage('inventory');
      failure = !inventory.hardware || !inventory.disks;
    } catch {
      failure = true;
    } finally {
      loaded = Date.now();
      loading = false;
      $('refresh-devices').disabled = paused;
      notice(failure ? 'Some inventory details could not be refreshed. Live counters are still available.' : '');
      // Request a fresh reading to pair the updated inventory with live counters.
      if (!paused && !$('device-view').hidden) restart(false);
    }
  }

  function sample(snapshot, live, time, reset) {
    if (time-loaded >= 60000) refresh();
    data = monitor(snapshot,live,inventory,time,reset);
    return data;
  }
  function navigate(id) {
    if (id === 'overview') { $('overview').click(); return; }
    selected[id] = groups[id]?.[0];
    page = id;
    $('devices').click();
  }
  function init() {
    for (const button of all('[data-page]')) {
      button.onclick = () => showPage(button.dataset.page);
      const visual = document.createElement('div');
      visual.className = 'tile-visual';
      button.append(visual);
    }
    $('device-filter').onchange = e => {
      selected[page] = e.target.value;
      $('device-content').replaceChildren();
      draw();
    };
    $('refresh-devices').onclick = refresh;
    $('system-info').onclick = async () => {
      try {
        if (await bridge.postMessage('system-info')) return;
      } catch {}
      notice('Open System Information from the Utilities folder.');
    };
  }
  return {init, sample, draw, show: () => showPage(page), navigate, pause: () => { $('refresh-devices').disabled = paused || loading; }};
})();
