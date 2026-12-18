'use strict';

const Playground = (() => {
  let getData, redraw, selected, inspected = 1, mode = 'live', liveView = 'overview', liveCount = 25;
  let steps = [], enabledAt = [true,true,true,true,true], index = 0, timer = null, dirty = false;
  let busy = false, task = 0, trace = [], modelStatus = '';
  let graph = null, lastEdges = null;
  const handlers = {};
  const localNodes = [
    ['You','Task and result','monitor'],['Planner','Writes a draft','terminal'],
    ['Reviewer','Improves the draft','terminal'],['Tools','No execution access','list'],
    ['Ollama','127.0.0.1 · 11434','network']
  ];
  const sampleNodes = [
    ['You','Input note','monitor'],['Planner','Coordinates the task','terminal'],
    ['Reviewer','Checks the draft','terminal'],['Text tool','Word counts & keywords','list'],
    ['Mock API','External service example','network']
  ];
  const descriptions = [
    'Edit the note and press Run or Step. Try changing a permission and running the same note again.',
    'The planner receives your note, chooses a reviewer or works alone, then returns a summary.',
    'The reviewer can receive a delegated note, request a text analysis and send results to the planner.',
    'This local function counts words and extracts frequent terms. Turning it off forces a manual fallback.',
    'This simulated endpoint acknowledges a draft. It uses no network connection and saves nothing.'
  ];
  const roles = {
    'Codex':'Review code, edit files and run development tools.',
    'Claude Code':'Explore a project, edit files and run commands.',
    'GitHub Copilot':'Suggest code, explain changes and assist with edits.',
    'OpenClaw':'Coordinate tasks and call configured tools.',
    'Gemini CLI':'Answer questions, edit files and run tools.',
    'Cursor Agent':'Explore code, apply edits and run commands.',
    'OpenCode':'Inspect projects, edit files and run development tools.',
    'Aider':'Discuss and edit code in a project.'
  };
  function capability(g) {
    const typical = !g.root.match.manual && roles[g.name];
    return typical ? 'Typical capabilities · '+typical+' Permissions unknown.' :
      'Capabilities and permissions are unknown. Check the agent configuration.';
  }
  function source(g) {
    const p = g.root;
    return p.terminal || p.app || p.match.launcher || (p.ppid===1 ? 'Background · launchd' : 'Unknown parent');
  }
  function origin(g) {
    const p = g.root;
    return (p.terminal ? 'Terminal · '+p.terminal+' · ' : '') +
      (p.match.launcher || (p.ppid===1 ? 'launchd' : 'Parent')) + ' · PID '+p.ppid;
  }
  // Peer addresses can identify machines, so they stay hidden unless shown.
  // Loopback stays readable because it never leaves this Mac.
  function address(value, show) {
    if (show || !value) return value;
    const port = value.slice(value.lastIndexOf(':') + 1);
    return (/^(127\.|\[::1\]|\[::ffff:127\.|localhost)/i.test(value) ? 'localhost' : 'Hidden address') + ':' + port;
  }
  // This is a local, deterministic teaching example. No bridge calls, remote
  // requests, credentials, or execution of note contents are involved.
  function simulate({note,delegate,tools,api}) {
    const events = [];
    const emit = (from,to,message) => events.push({from,to,message});
    const worker = delegate ? 2 : 1;
    const text = note.trim() || 'Review an empty note.';
    const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
    const counts = new Map();
    for (const word of words) if (word.length>3) counts.set(word,(counts.get(word)||0)+1);
    const terms = [...counts].sort((a,b)=>b[1]-a[1]).slice(0,3).map(([word])=>word).join(', ');
    emit(0,1,text);
    if (delegate) emit(1,2,'Review this note and return a short brief. “'+text+'”');
    else emit(1,1,'Delegation is disabled. I’ll review the note here.');
    let summary = 'Opening sentence · '+text.split(/[.!?\n]/)[0].slice(0,120);
    if (tools) {
      emit(worker,3,'Count the words and extract up to three keywords.');
      summary = words.length+' words'+(terms ? ' · Keywords include '+terms : '');
      emit(3,worker,summary);
    } else emit(worker,worker,'Text analysis is disabled. I’ll use the opening sentence.');
    if (delegate) emit(2,1,'Review complete. '+summary);
    if (api) {
      emit(1,4,'POST /drafts · '+summary);
      emit(4,1,'201 Created · Example draft accepted.');
    } else emit(1,1,'External calls are disabled. I’ll keep the draft here.');
    emit(1,0,summary+(api ? ' · Mock API acknowledged the draft.' : ' · Kept locally.'));
    return events;
  }

  const plural = (n,word) => n+' '+word+(n===1?'':'s');
  function line(box,title,detail,action) {
    const item = document.createElement(action ? 'button' : 'div');
    const strong = document.createElement('strong');
    strong.textContent = title;
    const text = document.createElement('span');
    text.textContent = detail;
    item.append(strong,text);
    if (action) item.onclick = action;
    box.append(item);
    return item;
  }
  function announce(text) {
    const box = $('lab-announce');
    box.textContent = '';
    requestAnimationFrame(() => { box.textContent = text; });
  }
  function clearPanels() {
    $('lab-info').replaceChildren();
    $('lab-events').replaceChildren();
  }

  // Five-card graph used by Focus, Guided demo and Local AI. Edges are drawn in
  // pixels from the cards' real positions, so any pair of cards can be joined.
  const edgeKind = ['', '', 'peer', '', 'net'];
  function showNodes(nodes,links,highlight = [],route = null) {
    const container = $('lab-nodes');
    nodes.forEach(([title,subtitle,kind],i)=>{
      let node = container.children[i];
      if (!node) {
        node = document.createElement('button');
        node.className = 'lab-node';
        node.innerHTML = '<i></i><span><strong></strong><small></small></span>';
        node.onclick = () => { inspected = i; draw(); };
        container.append(node);
      }
      if (node.dataset.kind !== kind) { node.dataset.kind = kind; node.querySelector('i').innerHTML = icon(kind); }
      node.querySelector('strong').textContent = title;
      node.querySelector('small').textContent = subtitle;
      node.title = title+' · '+subtitle;
      node.setAttribute('aria-pressed',String(inspected===i));
      node.classList.toggle('lit',highlight.includes(i));
      node.classList.toggle('muted',!links[i] && i!==1);
    });
    lastEdges = [links,route];
    edges();
    set('lab-info-title',nodes[inspected][0]);
    clearPanels();
  }
  function edges() {
    const area = $('lab-graph'), svg = $('lab-edges');
    if (!lastEdges || area.hidden) return;
    const box = area.getBoundingClientRect();
    const cards = $('lab-nodes').children;
    if (!box.width || cards.length < 5) return;
    const [links,route] = lastEdges;
    const rect = i => {
      const r = cards[i].getBoundingClientRect();
      return {l:r.left-box.left, r:r.right-box.left, t:r.top-box.top, cx:(r.left+r.right)/2-box.left, cy:(r.top+r.bottom)/2-box.top};
    };
    const n = v => v.toFixed(1);
    function path(from,to) {
      const a = rect(from);
      if (from===to) return `M${n(a.cx-22)} ${n(a.t)} C${n(a.cx-34)} ${n(a.t-38)} ${n(a.cx+34)} ${n(a.t-38)} ${n(a.cx+22)} ${n(a.t)}`;
      const b = rect(to);
      if (Math.abs(a.cx-b.cx) < 24) { // Same column: bend around the right side.
        const x = Math.min(box.width-4, Math.max(a.r,b.r)+34);
        return `M${n(a.r)} ${n(a.cy)} C${n(x)} ${n(a.cy)} ${n(x)} ${n(b.cy)} ${n(b.r)} ${n(b.cy)}`;
      }
      const forward = a.cx < b.cx, x1 = forward ? a.r : a.l, x2 = forward ? b.l : b.r, mid = (x1+x2)/2;
      return `M${n(x1)} ${n(a.cy)} C${n(mid)} ${n(a.cy)} ${n(mid)} ${n(b.cy)} ${n(x2)} ${n(b.cy)}`;
    }
    let html = '<defs><marker id="lab-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 10 5 0 10Z"/></marker></defs>';
    for (const i of [0,2,3,4])
      html += '<path class="edge '+edgeKind[i]+(links[i] ? ' lit' : '')+'" d="'+(i===0 ? path(0,1) : path(1,i))+'"/>';
    if (route) html += '<path class="route" marker-end="url(#lab-arrow)" d="'+path(route.from,route.to)+'"/>';
    svg.setAttribute('viewBox','0 0 '+n(box.width)+' '+n(box.height));
    svg.innerHTML = html;
  }

  // One plain-language line about what is happening, shared by My agents and Simulation.
  function story(info) {
    const box = $('lab-story');
    box.hidden = !info;
    if (!info) return;
    const icon = $('lab-story-icon');
    if (icon.dataset.state!==info.state) { icon.dataset.state = info.state; icon.innerHTML = GraphCanvas.robot(info.state,'agent',40); }
    set('lab-story-title',info.title);
    set('lab-story-text',info.text);
    const action = $('lab-story-action');
    action.hidden = !info.action;
    if (info.action) { set('lab-story-action',info.action.label); action.onclick = info.action.run; }
    const stats = $('lab-story-stats');
    const signature = (info.stats || []).map(x=>x.label).join('|');
    if (stats.dataset.labels!==signature) {
      stats.dataset.labels = signature;
      stats.replaceChildren(...(info.stats || []).map(x=>{
        const item = document.createElement('div');
        item.innerHTML = '<small></small><b></b>'+(x.bar!=null ? '<div class="sm-bar"><div></div></div>' : '');
        item.querySelector('small').textContent = x.label;
        return item;
      }));
    }
    (info.stats || []).forEach((x,i)=>{
      const item = stats.children[i];
      if (item.querySelector('b').textContent!==x.value) item.querySelector('b').textContent = x.value;
      if (x.bar!=null) item.querySelector('.sm-bar div').style.width = Math.round(x.bar*100)+'%';
    });
  }

  // Legend for the current view. Swarm draws its own interactive legend.
  function legend(kind) {
    const box = $('lab-legend');
    if (box.dataset.kind === kind) return;
    box.dataset.kind = kind;
    const swatch = (color,dashed) => '<i class="swatch'+(dashed?' dashed':'')+'" style="--c:'+color+'"></i>';
    const states = [['working','Working now'],['recent','Worked in the last 15 s'],['idle','Idle'],['measuring','Measuring']]
      .map(([s,text])=>'<span>'+GraphCanvas.glyph(s,'agent')+text+'</span>').join('');
    box.innerHTML = {
      overview: states+'<span>'+swatch('#2f9a7c')+'Agents talking</span><span>'+swatch('#b3a9ea',true)+'Launched by</span><span><i class="swatch arc"></i>CPU use</span>',
      focus: '<span>'+swatch('#9d91e7')+'Process relationship</span><span>'+swatch('#479882')+'Agent TCP link</span><span>'+swatch('#588fec')+'Network connection</span><span><i class="swatch card"></i>Dashed card · nothing observed</span>',
      guided: '<span>'+swatch('#cfc7f6')+'Available route</span><span>'+swatch('#6545e8',true)+'Current message</span><span><i class="swatch card"></i>Dashed card · role disabled</span><span class="legend-note">Highlighted cards send and receive the current message</span>',
      local: '<span>'+swatch('#cfc7f6')+'Available</span><span>'+swatch('#6545e8',true)+'Request in progress</span><span><i class="swatch card"></i>Dashed card · not available</span>'
    }[kind] || '';
  }

  // Real agents as robots. Active work maps to Working, and so on.
  const LIVE = {Active:'working', Recent:'recent', Quiet:'idle', Measuring:'measuring'};
  function matches(g,query) {
    return !query || g.name.toLowerCase().includes(query) || g.rows.some(r=>String(r.pid).includes(query) || r.name.toLowerCase().includes(query));
  }
  // Pick which real agents to draw: every search match, otherwise the most
  // active first, up to the chosen limit. The selected agent always stays.
  function visibleAgents(agents,limit,query,keep) {
    let chosen;
    if (query) chosen = agents.filter(g=>matches(g,query)).slice(0,100);
    else {
      const rank = g => (g.signal ? 2 : g.state==='Recent' ? 1 : 0);
      chosen = [...agents].sort((a,b)=>rank(b)-rank(a) || (b.cpu||0)-(a.cpu||0) || a.root.pid-b.root.pid).slice(0,limit);
    }
    const extra = agents.find(g=>g.key===keep);
    if (extra && !chosen.includes(extra)) chosen.push(extra);
    const names = [...new Set(chosen.map(g=>g.name))].sort((a,b)=>a.localeCompare(b));
    return names.flatMap(name=>chosen.filter(g=>g.name===name).sort((a,b)=>a.root.pid-b.root.pid));
  }
  function parentOf(agents,g) { return agents.find(a=>a!==g && a.rows.some(row=>row.pid===g.root.ppid)); }
  function overviewScene(agents,shown) {
    const visible = new Set(shown.map(g=>g.key)), seen = new Set(), links = [];
    for (const g of shown) {
      for (const c of g.connections) if (c.peer && visible.has(c.peer)) {
        const pair = [g.key,c.peer].sort().join('|');
        if (!seen.has(pair)) { seen.add(pair); links.push({from:g.key,to:c.peer,kind:'peer'}); }
      }
      const parent = parentOf(agents,g);
      if (parent && visible.has(parent.key)) links.push({from:parent.key,to:g.key,kind:'parent'});
    }
    const names = [...new Set(shown.map(g=>g.name))];
    return {
      nodes:shown.map(g=>({id:g.key, role:'agent', label:g.name+' · PID '+g.root.pid, short:'PID '+g.root.pid,
        sub:GraphCanvas.label(LIVE[g.state])+' · '+pct(g.cpu)+' CPU · '+bytes(g.memory)+' · running '+age(g.root.age),
        state:LIVE[g.state] || 'idle', ring:g.cpu==null ? 0 : Math.min(1,g.cpu/100)})),
      lanes:names.map(name=>({name,count:shown.filter(g=>g.name===name).length})),
      edges:links, messages:[], selected, filter:null, animate:false
    };
  }
  function age(seconds) {
    if (seconds == null) return '—';
    if (seconds < 60) return Math.round(seconds)+'s';
    if (seconds < 3600) return Math.floor(seconds/60)+'m';
    if (seconds < 86400) return Math.floor(seconds/3600)+'h '+Math.floor(seconds/60%60)+'m';
    return Math.floor(seconds/86400)+'d '+Math.floor(seconds/3600%24)+'h';
  }
  function liveStory(data,agents,shown,stale) {
    if (!agents.length) return null;
    const working = agents.filter(g=>g.signal);
    const pairs = new Set(agents.flatMap(g=>g.connections.filter(c=>c.peer).map(c=>[g.key,c.peer].sort().join('|')))).size;
    const busiest = [...working].sort((a,b)=>(b.cpu||0)-(a.cpu||0))[0];
    let title = plural(agents.length,'agent')+' running · '+working.length+' working now';
    if (shown.length<agents.length) title += ' · showing '+shown.length+', most active first';
    const notes = [];
    if (stale) notes.push('Paused at '+new Date(data.now).toLocaleTimeString()+'. Readings are not updating.');
    if (busiest) notes.push(busiest.name+' · PID '+busiest.root.pid+' is the busiest, at '+pct(busiest.cpu)+' CPU.');
    else notes.push('No agent is doing measurable work right now. Idle agents may be waiting for you.');
    if (pairs) notes.push(plural(pairs,'pair')+' of agents '+(pairs===1?'is':'are')+' connected to each other over TCP.');
    else if (data.connectionStatus!=='ok') notes.push(data.connectionStatus==='pending' ? 'Checking connections between agents…' : 'Connections between agents could not be read.');
    return {state:busiest ? 'working' : 'idle', title, text:notes.join(' '),
      action:busiest && busiest.key!==selected ? {label:'Show it', run:()=>choose(busiest.key)} : null,
      stats:[{label:'CPU, all agents',value:pct(data.agentCpu)},{label:'Memory',value:bytes(data.agentMemory)}]};
  }
  function liveSentence(g) {
    const last = [...g.points].reverse().find(p=>p.signal);
    const what = !last ? '' : last.signal==='CPU' ? pct(last.cpu)+' CPU' : last.signal==='Network' ?
      Devices.speed(last.network)+' network traffic' : (last.signal==='Child started' ? 'started ' : 'finished work in ')+last.command;
    if (g.state==='Active') return 'Working now · '+what+'.';
    if (g.state==='Recent') return 'Active '+age((g.points.at(-1).t-g.last)/1000)+' ago'+(what ? ' · '+what : '')+'.';
    if (g.state==='Measuring') return 'Measuring. The first comparable reading is on its way.';
    return 'Idle. No measurable work in the last 15 seconds. It may be waiting for you or for a remote service.';
  }
  function agentCard(box,g) {
    const card = document.createElement('div');
    card.className = 'agent-card';
    card.innerHTML = GraphCanvas.robot(LIVE[g.state] || 'idle','agent',44)+'<div><strong></strong><span></span></div>';
    card.querySelector('strong').textContent = GraphCanvas.label(LIVE[g.state] || 'idle');
    card.querySelector('span').textContent = liveSentence(g);
    box.append(card);
  }

  function live(data) {
    const all = data?.agents || [];
    const stale = typeof paused!=='undefined' && paused;
    const query = $('lab-search').value.trim().toLowerCase();
    const shown = visibleAgents(all,liveCount,query,selected);
    const g = all.find(item=>item.key===selected);
    $('lab-paused').hidden = !stale;
    const overview = liveView==='overview' || !g;
    $('lab-overview').setAttribute('aria-pressed',String(overview));
    $('lab-focus').setAttribute('aria-pressed',String(!overview));
    $('lab-focus').disabled = !g;
    $('lab-canvas-wrap').hidden = !overview;
    $('lab-empty').hidden = !overview || all.length>0;
    $('lab-graph').hidden = overview;
    $('lab-log-filter').hidden = true;
    legend(overview ? 'overview' : 'focus');
    story(liveStory(data,all,shown,stale));
    if (overview) {
      graph.setScene(overviewScene(all,shown));
      $('lab-canvas').setAttribute('aria-label',plural(all.length,'agent')+' running on this Mac, '+shown.length+' shown. '+
        all.filter(a=>a.signal).length+' working now. Use arrow keys to choose an agent and Enter to open its focus view.');
    }
    set('lab-events-title',stale ? 'Recent activity · paused' : 'Recent activity · last minute');
    const info = $('lab-info'), events = $('lab-events');
    if (!g) {
      clearPanels();
      if (!all.length) {
        set('lab-info-title','Waiting for agents');
        line(info,'What appears here','Coding agents such as Claude Code, Codex, Copilot, Cursor Agent, Gemini CLI, OpenCode and Aider, as soon as they start.');
        line(events,'Nothing yet','Activity appears once an agent is running.');
        return;
      }
      set('lab-info-title',selected ? 'That agent has exited' : 'Choose an agent');
      line(info,'Tip','Click a robot to see what it is doing. Double-click it for its processes and connections.');
      line(info,'Reading the map','Robots are grouped by tool. Purple robots are working now, blue ones worked in the last 15 seconds and grey ones are idle. The arc under a robot shows its CPU use.');
      if (query && !shown.length) line(info,'No match','No running agent matches “'+query+'”.');
      line(events,'Waiting','Select an agent to see its recent activity.');
      return;
    }
    const p = g.root, related = g.rows.filter(x=>x.pid!==p.pid);
    const scan = data.connectionStatus || 'ok', known = scan==='ok';
    const unknown = scan==='pending' ? 'Checking connections…' : 'Connections could not be read';
    const peers = g.connections.filter(c=>c.peer);
    const connections = g.connections.filter(c=>!c.peer);
    const children = all.filter(a=>a!==g && g.rows.some(row=>a.root.ppid===row.pid));
    const parent = parentOf(all,g);
    const network = connections.filter(c=>c.scope==='Network').length;
    const show = $('lab-addresses').checked;
    const jump = other=>()=>choose(other.key);
    if (overview) {
      clearPanels();
      set('lab-info-title',g.name+' · PID '+p.pid);
      agentCard(info,g);
      line(info,'Started from',origin(g),parent && jump(parent));
      line(info,'Running for',age(p.age));
      line(info,'Usage',pct(g.cpu)+' CPU · '+bytes(g.memory)+' memory'+(g.network!=null ? ' · '+Devices.speed(g.network)+' network' : ''));
      line(info,'Helpers',related.length ? plural(related.length,'child process')+': '+related.slice(0,4).map(r=>r.name).join(', ')+(related.length>4?'…':'') : 'None right now');
      line(info,'Talks to',!known ? unknown : peers.length ? peers.map(c=>all.find(a=>a.key===c.peer)).filter(Boolean).map(a=>a.name+' · PID '+a.root.pid).join(', ') :
        network ? plural(network,'outside connection')+', no other agents' : 'No visible connections');
      for (const child of children) line(info,'Launched',child.name+' · PID '+child.root.pid,jump(child));
      line(info,'Can usually',capability(g).replace(/^Typical capabilities · /,''));
      line(info,'More detail','Open the processes and connections view',()=>setLive('focus'));
    } else {
      const nodes = [
        [source(g),'Parent PID '+p.ppid,'monitor'],
        [g.name,'PID '+p.pid+' · '+GraphCanvas.label(LIVE[g.state]),'terminal'],
        ['Other agents',!known ? unknown : peers.length ? plural(peers.length,'TCP link') : 'No TCP link seen','layers'],
        ['Child processes',related.length+(related.length===1?' related process':' related processes'),'list'],
        ['Connections',!known ? unknown : connections.length ? network+' network · '+(connections.length-network)+' local' : 'No TCP link seen','network']
      ];
      showNodes(nodes,[true,true,peers.length>0,related.length>0,connections.length>0]);
      switch (inspected) {
        case 0:
          line(info,'Parent',origin(g),parent && jump(parent));
          line(info,'Start time',p.started);
          line(info,'Executable',p.path || p.name);
          line(info,'Detection',p.match.manual ? 'Labeled by you' : 'Matched '+p.name+' by executable name');
          break;
        case 1:
          agentCard(info,g);
          line(info,'Origin',origin(g));
          line(info,'Executable',p.path || p.name);
          line(info,'Capabilities',capability(g));
          line(info,'Network',Devices.speed(g.network)+' combined send and receive');
          break;
        case 2:
          if (!known) line(info,unknown,'Agent links appear after a successful scan. Scans repeat every few seconds.');
          for (const link of peers) {
            const other = all.find(a=>a.key===link.peer);
            if (other) line(info,other.name+' · PID '+other.root.pid,address(link.local,show)+' ↔ '+address(link.remote,show),jump(other));
          }
          if (known && !peers.length) line(info,'No direct TCP pair observed','Shared services, files and pipes can carry messages outside this view.');
          if (parent) line(info,'Parent agent',parent.name+' · PID '+parent.root.pid,jump(parent));
          for (const child of children) line(info,'Launched agent',child.name+' · PID '+child.root.pid,jump(child));
          break;
        case 3:
          for (const r of related) line(info,r.name+' · PID '+r.pid,'Parent '+r.ppid+' · '+pct(r.cpu)+' CPU · '+bytes(r.memory));
          if (!related.length) line(info,'No child processes visible','Short commands can finish between samples.');
          break;
        case 4:
          if (!known) line(info,unknown,'The connection list could not be read. It is not evidence that the agent has no connections.');
          for (const c of connections) line(info,c.scope+' · PID '+c.pid,'TCP ↔ '+address(c.remote,show));
          if (known && !connections.length) line(info,'No other TCP peers visible','Inactive or restricted sockets may be missing.');
          line(info,'Connection metadata only','The address and port cannot identify a message, its contents or who initiated it.'+(show ? '' : ' Turn on Show IP addresses under More to see peers.'));
          break;
      }
    }
    for (const r of g.rows.filter(r=>r.network>0).slice(0,3)) {
      line(events,r.name+' · PID '+r.pid,'↓ '+Devices.speed(r.rx)+'    ↑ '+Devices.speed(r.tx));
    }
    for (let i=g.points.length-1;i>=0 && events.children.length<14;i--) {
      const point = g.points[i], previous = g.points[i-1];
      const time = new Date(point.t).toLocaleTimeString();
      if (point.sockets!=null && previous?.sockets!=null && point.sockets!==previous.sockets)
        line(events,time,'Visible TCP links changed from '+previous.sockets+' to '+point.sockets);
      if (!point.signal) continue;
      const text = point.signal==='CPU' ? 'Working · '+pct(point.cpu)+' CPU' : point.signal==='Network' ?
        'Network traffic · '+Devices.speed(point.network) :
        (point.signal==='Child started' ? 'Started ' : 'Finished work in ')+point.command+' · PID '+point.pid;
      line(events,time,text);
    }
    if (!events.children.length) line(events,'Quiet','No activity above the detection thresholds in the last minute.');
  }

  function runView() {
    const current = steps[index-1];
    const nodes = sampleNodes.map(([name,subtitle,glyph],i)=>[name,enabledAt[i]?subtitle:'Disabled',glyph]);
    showNodes(nodes,enabledAt,current ? [current.from,current.to] : [],current ? {from:current.from,to:current.to} : null);
    set('lab-events-title','Message trace · '+index+' / '+steps.length);
    const info = $('lab-info'), events = $('lab-events');
    line(info,'Simulated role',descriptions[inspected]);
    if (!enabledAt[inspected]) line(info,'Disabled','Enable this role above to include it in a new run.');
    if (dirty) line(info,'Changes waiting','Your edits apply when you press Run, Step or Reset.');
    if (current) {
      const name = i=>nodes[i][0];
      for (let i=0;i<index;i++) line(events,(i+1)+'. '+name(steps[i].from)+' → '+name(steps[i].to),steps[i].message);
    } else line(events,'Ready','Edit the note or use the example. Run plays the conversation. Step advances one message.');
    set('sim-run',timer ? 'Pause' : index===steps.length ? 'Replay' : index ? 'Resume' : 'Run');
    $('sim-step').disabled = !!timer || (index===steps.length && !dirty);
    $('sim-back').disabled = !!timer || index===0;
  }
  function localView() {
    const selector = $('local-model');
    const models = (getData()?.models || []).filter(m=>m.local).map(m=>m.name);
    const signature = JSON.stringify(models);
    if (!busy && selector.dataset.items!==signature) {
      const old = selector.value;
      selector.replaceChildren(...models.map(name=>new Option(name,name)));
      if (!models.length) selector.append(new Option('No loaded model',''));
      if (models.includes(old)) selector.value=old;
      selector.dataset.items=signature;
    }
    const available = !!selector.value;
    selector.disabled = busy || !available;
    $('model-note').disabled=busy;
    set('model-run',busy ? 'Stop' : 'Send to Ollama');
    $('model-run').disabled=!busy && (!available || !$('model-note').value.trim());
    set('model-status',modelStatus || (available ?
      'Two roles use this loaded model. Only your task and the draft go to Ollama at 127.0.0.1:11434. Any app on this Mac could listen on that port, so use a server you trust.' :
      'No loaded local model detected. Load one in Ollama or try Swarm or the Guided demo without a model.'));
    const phase = trace.length===1 ? 1 : 2;
    showNodes(localNodes,[true,true,true,false,available],busy ? [phase,4] : [],busy ? {from:phase,to:4} : null);
    set('lab-events-title','Conversation');
    line($('lab-info'),'Role',[
      'Enter a short task. This sends two chat requests to the selected model. The agents have no tools.',
      'Drafts a response to your task and passes it to the reviewer.',
      'Checks the draft against the original task and sends you an improved response.',
      'Neither role can run shell commands, open files or call external tools through System Viewer.',
      'The app requests a model already loaded on the local Ollama server. It never installs models.'
    ][inspected]);
    const events = $('lab-events');
    if (trace.length) {
      for (const [route,text] of trace) line(events,route,text);
      if (busy) line(events,'Working…',modelStatus);
      else if (trace.length>1) line(events,'Note','Both replies are model output. They may be wrong and nothing in them was run or checked.');
    } else line(events,'Ready','Your task, the draft and the final answer will appear here in order.');
  }
  function cancelModel(message) {
    if (!busy) return;
    task++;
    busy=false;
    modelStatus=message;
    // Stop the running curl request too, so the next request does not wait behind it.
    bridge?.postMessage({cancel:'model'}).catch(()=>{});
  }
  async function runModel() {
    if (busy) { cancelModel('Stopped. The request to Ollama was cancelled.'); draw(); return; }
    const model = $('local-model').value, note = $('model-note').value.trim();
    if (!model || !note) return;
    const token = ++task;
    busy=true;
    trace=[['You → Planner',note]];
    modelStatus='Writing the draft with '+model+'…';
    announce(modelStatus);
    draw();
    try {
      const draft = await bridge.postMessage({model,note,role:'draft'});
      if (token!==task) return;
      trace.push(['Planner → Reviewer · model output',draft]);
      modelStatus='Reviewing the draft with '+model+'…';
      announce(modelStatus);
      draw();
      const reply = await bridge.postMessage({model,note,draft,role:'review'});
      if (token!==task) return;
      trace.push(['Reviewer → You · model output',reply]);
      modelStatus='Complete · Both roles used '+model+' on this Mac.';
    } catch {
      if (token===task) modelStatus='No response from Ollama. Check that the local model is loaded and supports chat.';
    } finally {
      if (token===task) { busy=false; announce(modelStatus); draw(); }
    }
  }

  function draw() {
    if ($('playground').hidden) return;
    $('lab-events').setAttribute('aria-live',mode==='guided' || mode==='local' ? 'polite' : 'off');
    if (mode==='swarm') return;
    if (mode!=='live') {
      $('lab-canvas-wrap').hidden = true;
      $('lab-graph').hidden = false;
      $('lab-paused').hidden = true;
      $('lab-log-filter').hidden = true;
      story(null);
      legend(mode);
    }
    if (mode==='local') localView();
    else if (mode==='guided') runView();
    else live(getData());
  }
  function stopPlayback() {
    clearInterval(timer);
    timer = null;
  }
  function stop() {
    cancelModel('Stopped. The request to Ollama was cancelled.');
    stopPlayback();
    SwarmView.stop();
    if (mode==='guided' && !$('playground').hidden) runView();
  }
  function reset() {
    stopPlayback();
    const options = {note:$('sim-note').value,delegate:$('sim-delegate').checked,
      tools:$('sim-tools').checked, api:$('sim-api').checked};
    steps = simulate(options);
    enabledAt = [true,true,options.delegate,options.tools,options.api];
    index=0;
    dirty=false;
    draw();
  }
  function describeStep() {
    const s = steps[index-1];
    if (s) announce(index+' of '+steps.length+'. '+sampleNodes[s.from][0]+' to '+sampleNodes[s.to][0]+'. '+s.message);
  }
  function advance() {
    if (index<steps.length) index++;
    describeStep();
    if (index===steps.length) stopPlayback();
    draw();
  }
  function play() {
    stopPlayback();
    timer=setInterval(advance,1600/(Number($('sim-speed').value) || 1));
  }
  function edited() {
    // Apply edits straight away before playback starts. During or after a run,
    // keep the current trace until the user runs again.
    if (!timer && index===0) reset();
    else { dirty=true; draw(); }
  }
  function setMode(next) {
    stopPlayback();
    cancelModel('Stopped. The request to Ollama was cancelled.');
    if (mode==='swarm' && next!=='swarm') SwarmView.hide();
    mode=next;
    inspected=1;
    for (const [id,key] of [['lab-live','live'],['lab-swarm','swarm'],['lab-sim','guided'],['lab-model','local']])
      $(id).setAttribute('aria-pressed',String(mode===key));
    $('live-controls').hidden = mode!=='live';
    $('swarm-controls').hidden = mode!=='swarm';
    $('sim-controls').hidden = mode!=='guided';
    $('model-controls').hidden = mode!=='local';
    $('lab-scroll').scrollTop=0;
    $('lab-legend').dataset.kind='';
    clearPanels();
    if (mode==='swarm') {
      handlers.onSelect = id=>SwarmView.select(id);
      handlers.onOpen = id=>SwarmView.fail(id);
      $('lab-graph').hidden = true;
      $('lab-canvas-wrap').hidden = false;
      $('lab-empty').hidden = true;
      $('lab-paused').hidden = true;
      $('lab-story').hidden = true;
      SwarmView.show();
    } else if (mode==='live') {
      handlers.onSelect = key=>{ if (key==null) { selected=null; draw(); } else choose(key); };
      handlers.onOpen = key=>{ choose(key); setLive('focus'); };
    }
    if (mode==='guided') reset();
    else draw();
  }
  function setLive(view) {
    liveView=view;
    inspected=1;
    $('lab-legend').dataset.kind='';
    draw();
  }
  function choose(key) {
    selected = key || null;
    inspected = 1;
    draw();
  }
  function open(key) {
    const agents = getData()?.agents || [];
    selected = key || agents.find(g=>g.signal)?.key || agents[0]?.key || null;
    $('ai-view').classList.add('playing');
    $('playground').hidden=false;
    liveView = key ? 'focus' : 'overview';
    setMode('live');
  }
  function focusSearch() {
    const field = $({live:'lab-search',swarm:'swarm-search',guided:'sim-note',local:'model-note'}[mode]);
    if (field && !field.disabled) { field.focus(); field.select(); }
  }
  function init(read,refresh) {
    getData=read;
    redraw=refresh;
    graph = GraphCanvas.create($('lab-canvas'),$('lab-tooltip'),handlers);
    SwarmView.init(graph,{line,announce,story});
    if (typeof ResizeObserver!=='undefined') new ResizeObserver(()=>edges()).observe($('lab-graph'));
    $('lab-open').onclick=()=>open();
    $('lab-close').onclick=()=>{
      stop();
      SwarmView.hide();
      $('ai-view').classList.remove('playing');
      $('playground').hidden=true;
      redraw();
      $('lab-open').focus();
    };
    $('lab-live').onclick=()=>setMode('live');
    $('lab-swarm').onclick=()=>setMode('swarm');
    $('lab-sim').onclick=()=>setMode('guided');
    $('lab-model').onclick=()=>setMode('local');
    $('lab-empty-swarm').onclick=()=>setMode('swarm');
    const track = ()=>{
      if ($('track-open').disabled) return announce('Resume live readings to track a process.');
      $('track-open').click();
    };
    $('lab-track').onclick=track;
    $('lab-empty-track').onclick=track;
    $('live-more').onclick=()=>SwarmView.toggle($('live-more'),$('live-advanced'));
    const count = value=>{
      liveCount = Swarm.clampCount(value);
      $('live-count').value = $('live-count-number').value = liveCount;
      for (const b of $('live-presets').children) b.setAttribute('aria-pressed',String(Number(b.dataset.count)===liveCount));
      draw();
    };
    $('live-count').oninput=e=>count(e.target.value);
    $('live-count-number').onchange=e=>count(e.target.value);
    for (const b of $('live-presets').children) b.onclick=()=>count(b.dataset.count);
    count(liveCount);
    $('lab-overview').onclick=()=>setLive('overview');
    $('lab-focus').onclick=()=>setLive('focus');
    $('lab-search').oninput=()=>draw();
    $('lab-search').onkeydown=e=>{
      if (e.key!=='Enter') return;
      const query = e.target.value.trim().toLowerCase();
      const match = (getData()?.agents || []).find(g=>matches(g,query));
      if (query && match) choose(match.key);
    };
    $('lab-addresses').onchange=()=>draw();
    $('model-note').oninput=()=>{ modelStatus=''; draw(); };
    $('model-note').onkeydown=e=>{ if (e.key==='Enter' && !busy) runModel(); };
    $('model-run').onclick=runModel;
    $('sim-note').oninput=edited;
    for (const id of ['sim-delegate','sim-tools','sim-api']) $(id).onchange=edited;
    $('sim-reset').onclick=reset;
    $('sim-step').onclick=()=>{ if (dirty || index===steps.length) reset(); advance(); };
    $('sim-back').onclick=()=>{ if (index>0) index--; describeStep(); draw(); };
    $('sim-speed').onchange=()=>{ if (timer) play(); };
    $('sim-run').onclick=()=>{
      if (timer) { stopPlayback(); draw(); return; }
      if (dirty || index===steps.length) reset();
      play();
      advance();
    };
  }
  return {init, open, draw, stop, focusSearch, simulate, source, origin, capability, address, visibleAgents};
})();
if (typeof module!=='undefined') module.exports = Playground;
