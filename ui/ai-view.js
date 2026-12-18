'use strict';

const AIView = (() => {
  const read = AI.monitor();
  let data;
  const elements = new Map(), manual = new Map();
  function detect(processes) {
    const alive = new Set(processes.map(AI.id));
    for (const key of manual.keys()) if (!alive.has(key)) manual.delete(key);
    return AI.detect(processes,manual);
  }
  const signalKey = signal => !signal ? '' : signal.startsWith('Child') ? 'child' : signal.toLowerCase();
  const plural = (n, word, suffix='s') => n + ' ' + word + (n === 1 ? '' : suffix);
  function age(seconds) {
    if (seconds == null) return '—';
    if (seconds < 60) return seconds+'s';
    if (seconds < 3600) return Math.floor(seconds/60)+'m';
    if (seconds < 86400) return Math.floor(seconds/3600)+'h '+Math.floor(seconds/60%60)+'m';
    return Math.floor(seconds/86400)+'d '+Math.floor(seconds/3600%24)+'h';
  }

  async function extra(rows) {
    if ($('ai-view').hidden || !rows.length) return null;
    const ollama = rows.find(p=>p.match.name === 'Ollama' && p.name.toLowerCase() === 'ollama');
    try {
      return await bridge.postMessage({activity:rows.map(p=>p.pid), ollama:ollama ? [ollama.pid] : [],
        agents:rows.filter(p=>p.match.agent).map(p=>p.pid)});
    } catch { return null; } // Supplementary counters must never disable the main sampler.
  }

  function overview() {
    const n = data.agents.length;
    set('ai-runtimes', String(n));
    set('ai-count', 'Local estimate · ' + plural(new Set(data.agents.map(g=>g.name)).size, 'tool'));
    set('ai-active', String(data.activeAgents));
    set('ai-total', 'of ' + plural(n,'agent'));
    set('ai-agents', 'Based on local activity');
    set('ai-cpu', pct(data.agentCpu));
    set('ai-memory', bytes(data.agentMemory));
    set('ai-mem-caption', 'Includes child processes');
    const points = data.totals.filter(p=>p.cpu != null);
    const max = Math.max(3,...points.map(p=>p.cpu));
    const duration = points.length ? points.at(-1).t - points[0].t : 0;
    const coords = points.map(p=> ((p.t-points[0].t)*100/(duration || 1)).toFixed(1)+','+(30-28*p.cpu/max).toFixed(1));
    $('ai-spark').innerHTML = !duration ? '' :
      '<path d="M'+coords.join(' L')+' V32 H0 Z" fill="currentColor" opacity=".11"/>' +
      '<polyline points="'+coords.join(' ')+'" stroke="currentColor" stroke-width="2" fill="none" stroke-linejoin="round"/>';
    set('ai-scope',data.trafficAvailable || !data.count ? 'Local activity only. Cloud tasks may be invisible.' :
      'CPU and child activity only. Network readings pending or unavailable.');
  }

  // Right-align the last minute, including blank time before first sample.
  function timeline(target, group) {
    const points = Array(30).fill(null);
    const rank = {'':0, cpu:1, network:2, child:3};
    for (const p of group.points) {
      const i = 29 - Math.floor((data.now-p.t)/2000);
      if (!points[i] || rank[signalKey(p.signal)] >= rank[signalKey(points[i].signal)]) points[i] = p;
    }
    if (!target.children.length) target.replaceChildren(...points.map(()=>document.createElement('span')));
    points.forEach((p,i) => {
      const bar = target.children[i];
      bar.dataset.signal = p ? signalKey(p.signal) : 'empty';
      bar.title = p ? new Date(p.t).toLocaleTimeString() + ' · ' + (p.signal || 'Quiet') + ' · ' + pct(p.cpu) + ' CPU' : 'No sample';
    });
    target.setAttribute('aria-label',group.name+' activity over the last minute. '+points.filter(p=>p?.signal).length+' active intervals.');
  }

  function appendLine(parent, className, ...values) {
    const line = document.createElement('div');
    line.className = className;
    for (const value of values) {
      const span = document.createElement('span');
      span.textContent = value;
      span.title = value;
      line.appendChild(span);
    }
    parent.appendChild(line);
    return line;
  }

  function breakdown(node, group) {
    const panel = node.querySelector('.ai-breakdown');
    if (!node.open) return;
    const result = document.createDocumentFragment();
    if (group.root) {
      const p = group.root;
      const title = appendLine(result,'agent-extra',Playground.origin(group),
        p.match.manual ? 'User label' : 'Executable match',
        data.connectionStatus === 'ok' ? plural(group.connections.length,'visible TCP connection') :
        data.connectionStatus === 'pending' ? 'Scanning TCP connections…' : 'TCP connections unavailable');
      const explore = document.createElement('button');
      explore.className = 'outline';
      explore.textContent = 'Explore live map';
      explore.onclick = () => Playground.open(group.key);
      title.appendChild(explore);
      if (p.match.manual) {
        const remove = document.createElement('button');
        remove.className = 'remove-tag';
        remove.textContent = 'Stop tracking';
        remove.onclick = () => { manual.delete(p.key); restart(false); };
        remove.disabled = paused;
        title.appendChild(remove);
      }
      appendLine(result,'agent-origin',p.path || p.name, Playground.capability(group));
    }
    if (group.name === 'Ollama') {
      const text = data.models ? data.models.length ? 'Loaded in Ollama' : 'No models loaded in Ollama' :
        'Model list unavailable on the local Ollama port';
      appendLine(result,'ai-models',text,...(data.models || []).map(m=>m.name + (m.size != null ? ' · '+bytes(m.size) : '')));
    }
    appendLine(result,'ai-line ai-labels','Executable','PID','Role','Activity','Running for','Network','CPU','Memory');
    for (const p of group.rows) {
      const role = p.parent ? 'Child of '+p.parent : p.role;
      const state = p.state === 'T' ? 'Stopped' : p.cpu == null ? 'Measuring' : 'Quiet';
      const signal = p.signal || (p.seen != null ? age(Math.floor((data.now-p.seen)/1000))+' ago' : state);
      const row = appendLine(result,'ai-line',p.name,String(p.pid),role,signal,age(p.age),
        Devices.speed(p.network),pct(p.cpu),bytes(p.memory));
      row.dataset.signal = signalKey(p.signal);
    }
    // Keep live-map buttons stable during refreshes.
    if (group.root && panel.firstElementChild?.classList.contains('agent-extra')) {
      const top = panel.firstElementChild;
      const incoming = result.firstElementChild;
      [...incoming.querySelectorAll('span')].forEach((el,i)=>top.children[i].textContent=el.textContent);
      if (top.querySelector('.remove-tag')) top.querySelector('.remove-tag').disabled=paused;
      incoming.remove();
      while (top.nextElementSibling) top.nextElementSibling.remove();
      panel.append(result);
    } else panel.replaceChildren(result);
  }

  function row(group) {
    let node = elements.get(group.key);
    if (!node) {
      node = $('ai-group').content.firstElementChild.cloneNode(true);
      elements.set(group.key,node);
      node.querySelector('.indicator').innerHTML = icon('chevron');
      node.querySelector('.identity strong').textContent = group.name;
      node.ontoggle = () => {
        const current = data.groups.find(g=>g.key===group.key);
        if (current) breakdown(node,current);
      };
    }
    node.dataset.kind = group.type;
    node.dataset.status = group.state;
    const symbol = node.querySelector('.identity > i');
    const glyph = {agent:'terminal', local:'gpu', app:'layers', system:'cpu'}[group.type];
    if (symbol.dataset.glyph !== glyph) {
      symbol.dataset.glyph = glyph;
      symbol.innerHTML = icon(glyph);
    }
    let label = group.root ? 'PID ' + group.root.pid + ' · ' + Playground.source(group)
      : group.category + ' · ' + plural(group.rows.length, 'process', 'es');
    if (group.name === 'Ollama' && data.models) label += ' · ' + plural(data.models.length, 'model') + ' loaded';
    node.querySelector('.identity small').textContent = label;
    node.querySelector('.ai-state b').textContent = group.state;
    node.querySelector('.ai-state small').textContent = group.signal === 'Network' ? Devices.speed(group.network) :
      group.signal === 'CPU' ? 'CPU usage' : group.signal || (group.last != null ? age(Math.floor((data.now-group.last)/1000))+' ago' :
      group.state === 'Quiet' ? 'Low activity' : 'Sampling…');
    timeline(node.querySelector('.ai-timeline'),group);
    node.querySelector('.ai-cpu').textContent = pct(group.cpu);
    node.querySelector('.ai-memory').textContent = bytes(group.memory);
    breakdown(node,group);
    return node;
  }

  function draw() {
    if (!data || $('ai-view').hidden) return;
    if (!$('playground').hidden) { Playground.draw(); return; }
    overview();
    const query = $('ai-search').value.trim().toLowerCase();
    const filter = $('ai-filter').value;
    const agentsOnly = filter==='agent' || filter==='active';
    set('ai-heading',agentsOnly ? 'AI agents' : 'AI processes');
    set('ai-first',agentsOnly ? 'Agent · PID' : 'Tool or service');
    $('track-open').disabled = paused;
    const list = $('ai-list');
    const names = new Set();
    let visible = 0;
    const shown = agentsOnly ? data.agents : data.groups;
    shown.forEach((g,i) => {
      const node = row(g);
      names.add(g.key);
      node.hidden = !(filter==='all' || filter===g.type || (filter==='active' && g.signal)) ||
        !(g.name.toLowerCase().includes(query) || g.rows.some(p=>p.name.toLowerCase().includes(query) || String(p.pid).includes(query)));
      if (!node.hidden) visible++;
      if (list.children[i] !== node) list.insertBefore(node, list.children[i] || null);
    });
    for (const [name,node] of elements) if (!names.has(name)) { node.remove(); elements.delete(name); }
    $('ai-empty').hidden = visible > 0;
    if (!visible) set('ai-empty', agentsOnly && !data.agents.length ? 'No known agents detected. Use Track process to add one.' :
      !data.count ? 'No recognized AI tools are running on this Mac.' :
      filter==='active' && !query ? 'No agents show local activity right now.' : 'No matching AI processes.');
  }
  function tracking() {
    let candidates = [];
    const selector = $('track-pid');
    function refresh() {
      const term = $('track-query').value.trim().toLowerCase();
      const filtered = candidates.filter(p=>p.name.toLowerCase().includes(term) || String(p.pid).includes(term));
      selector.replaceChildren(...filtered.map(p=>new Option(p.name + ' · PID ' + p.pid, AI.id(p))));
      selector.selectedIndex = filtered.length === 1 ? 0 : -1;
      selector.onchange();
    }
    selector.onchange = () => {
      $('track-add').disabled = !selector.value;
      set('track-message', selector.value ? 'Tracked only on this Mac' : 'Select a process');
    };
    $('track-query').oninput = refresh;
    $('track-open').onclick = () => {
      if (!snapshot || paused) return;
      const known = new Set(data.agents.map(g=>g.root.key));
      candidates = snapshot.processes.filter(p=>p.pid>1 && p.state!=='Z' && p.name!=='SystemViewer' &&
        p.app!=='System Viewer' && !known.has(AI.id(p))).sort((a,b)=>a.name.localeCompare(b.name));
      $('track-query').value = $('track-name').value = '';
      refresh();
      $('track-dialog').showModal();
    };
    $('track-add').onclick = () => {
      const p = snapshot.processes.find(p=>AI.id(p)===selector.value);
      if (!p) return set('track-message','Process exited. Choose another.');
      manual.set(AI.id(p),$('track-name').value.trim() || p.name);
      $('track-dialog').close();
      $('ai-search').value = '';
      $('ai-filter').value = 'agent';
      restart(false);
    };
  }
  function init() {
    Playground.init(()=>data,draw);
    tracking();
    const filter = () => { $('ai-scroll').scrollTop = 0; draw(); };
    $('ai-search').oninput = filter;
    $('ai-filter').onchange = filter;
  }
  return {init, detect, extra, sample: (...args) => { data = read(...args); }, draw};
})();
