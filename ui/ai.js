'use strict';

// Match known programs exactly. A generic "agent", interpreter, editor or
// browser process is not enough evidence to identify an AI workload.
const AI = (() => {
  const agents = new Map([
    ['codex','Codex'], ['codex-cli','Codex'], ['claude','Claude Code'], ['claude-code','Claude Code'],
    ['copilot-runtime','GitHub Copilot'], ['copilot','GitHub Copilot'], ['github-copilot-cli','GitHub Copilot'],
    ['copilot-language-server','GitHub Copilot'], ['cursor-agent','Cursor Agent'], ['gemini','Gemini CLI'],
    ['opencode','OpenCode'], ['aider','Aider'], ['openclaw','OpenClaw'], ['openclaw-gateway','OpenClaw'],
    ['cline','Cline'], ['kimi','Kimi Code'], ['qwen','Qwen Code']
  ]);
  const engines = new Map([
    ['ollama','Ollama'], ['ollama_llama_server','Ollama'], ['llama-server','llama.cpp'],
    ['llama-cli','llama.cpp'], ['llama-bench','llama.cpp'], ['llama-run','llama.cpp'],
    ['mlx_lm.server','MLX LM'], ['mlx_lm.generate','MLX LM'], ['vllm','vLLM'],
    ['llmster','LM Studio'], ['local-ai','LocalAI'], ['localai','LocalAI'], ['jan-server','Jan'],
    ['whisper-cli','Whisper'], ['whisper-server','Whisper'], ['whisper','Whisper']
  ]);
  const apps = new Map(['ChatGPT','Claude','Codex','Cursor','Windsurf','Perplexity','Microsoft Copilot',
    'GitHub Copilot','GitHub Copilot for Xcode','Gemini','Antigravity','Chatbox','Raycast AI',
    'Msty','Cherry Studio','OpenCode','Ollama','LM Studio','GPT4All','Jan','DiffusionBee','Draw Things',
    'ComfyUI','MacWhisper'].map(name => [name.toLowerCase(), name]));
  const local = new Set(['Ollama','LM Studio','GPT4All','Jan','DiffusionBee','Draw Things','ComfyUI','MacWhisper']);
  const services = new Map([['aneuserd','Neural Engine service'],['aned','Neural Engine service'],
    ['modelmanagerd','Apple model manager'],['intelligenceplatformcomputeservice','Intelligence Platform']]);
  const kind = {agent:'Agent', local:'Local runtime', app:'AI app', system:'System service'};
  const id = p => p.pid + ':' + p.started;
  const tracked = type => type === 'agent' || type === 'local';

  function identify(p) {
    const exe = p.name.toLowerCase(), bundle = p.app?.toLowerCase();
    const app = apps.get(bundle);
    if (app && p.name === p.app) {
      return {name:app, type:local.has(app) ? 'local' : 'app', role:'App'};
    }
    if (exe==='openclaw-gateway' || exe==='copilot-language-server')
      return {name:agents.get(exe), type:'agent', role:'Helper'};
    if (agents.has(exe)) return {name:agents.get(exe), type:'agent', role:'Runtime'};
    if (engines.has(exe)) return {name:engines.get(exe), type:'local', role:'Runtime'};
    if (exe === 'codex-code-mode-host' || bundle === 'codex computer use') {
      return {name:'Codex',type:'agent',role:'Helper'};
    }
    if (services.has(exe)) return {name:services.get(exe),type:'system',role:'Service'};
    return app ? {name:app, type:local.has(app) ? 'local' : 'app',role:'Helper'} : null;
  }

  function detect(processes, manual = new Map()) {
    const alive = processes.filter(p => p.state !== 'Z' && p.pid > 1);
    const all = new Map(alive.map(p => [p.pid,p]));
    const direct = new Map(alive.map(p => [p.pid, manual.has(id(p))
      ? {name:manual.get(id(p)),type:'agent',role:'Runtime',manual:true}
      : identify(p)]));
    const rows = [];
    for (const p of alive) {
      let match = direct.get(p.pid);
      if (p.app === 'System Viewer' || p.name === 'SystemViewer') continue;
      // Keep known runtimes distinct even when bundled in a larger desktop app.
      // Only attribute generic descendants to agent/model executables, not IDEs.
      if (!match || match.role === 'Helper') {
        let parent = all.get(p.ppid);
        for (let depth=0; parent && depth<24; ++depth) {
          const owner = direct.get(parent.pid);
          if (owner && tracked(owner.type) && owner.role === 'Runtime') {
            match = {name:owner.name, type:owner.type, role:'Child', parent:parent.pid};
            break;
          }
          if (owner?.role === 'App' || parent.name === 'SystemViewer' || (parent.app && parent.app !== p.app && !owner)) break;
          parent = all.get(parent.ppid);
        }
      }
      if (!match) continue;
      // A supervisor and its same-product worker represent one local launch.
      // Separate terminals, different products and explicit user tags stay distinct.
      if (match.type==='agent' && (match.role==='Runtime' || match.role==='Child')) {
        let root = all.get(match.parent || p.pid);
        for (let depth=0; depth<24; depth++) {
          const up = direct.get(root.ppid);
          if (direct.get(root.pid)?.manual || !up || up.manual || up.role!=='Runtime' ||
              up.type!=='agent' || up.name!==match.name) break;
          root = all.get(root.ppid);
        }
        const origin = all.get(root.ppid);
        match = {...match, agent:id(root), root:root.pid,
          launcher:origin?.app || origin?.name, manual:direct.get(root.pid).manual};
      }
      rows.push({...p, match});
    }
    return rows;
  }

  function attachConnections(groups, sockets) {
    const owners = new Map();
    for (const g of groups) {
      g.connections = [];
      for (const row of g.rows) if (g.root) owners.set(row.pid,g);
    }
    // A shared remote IP does not establish communication between agents.
    // A peer requires both reversed endpoint pairs, sampled at the same time.
    const pairs = new Map(sockets.map(c=>[c.local+'>'+c.remote,owners.get(c.pid)]));
    for (const c of sockets) {
      const owner = owners.get(c.pid);
      if (!owner) continue;
      const peer = pairs.get(c.remote+'>'+c.local);
      const local = /^(127\.|\[::1\]:|\[::ffff:127\.)/i.test(c.remote);
      owner.connections.push({...c, scope:peer && peer!==owner ? 'Agent' : local || peer ? 'Local' : 'Network',
        peer:peer && peer!==owner ? peer.key : null});
    }
  }

  function monitor() {
    let last = null, previous = new Map(), histories = new Map(), totals = [];
    return function sample(rows, extra, now, reset = false) {
      const dt = last == null ? 0 : (now - last) / 1000;
      if (reset || dt <= 0 || dt > 8) {
        previous.clear();
        histories.clear();
        totals = [];
        last = null;
      }
      const groups = new Map(), current = new Map();
      let memory = 0, cpu = rows.length ? null : 0;
      for (const p of rows) {
        const {name, type, role, parent} = p.match;
        const key = id(p), prior = previous.get(key);
        const traffic = extra?.traffic?.[p.pid];
        const old = prior?.traffic;
        const network = traffic && old && traffic[0] >= old[0] && traffic[1] >= old[1]
          ? (traffic[0]-old[0] + traffic[1]-old[1]) / dt : null;
        const childDone = p.child_ticks != null && prior?.child_ticks != null && p.child_ticks > prior.child_ticks;
        const started = role === 'Child' && !prior && last != null && p.age != null && p.age <= Math.ceil(dt);
        const signal = tracked(type) && (childDone || started) ? (started ? 'Child started' : 'Child finished') :
          network >= 1024 ? 'Network' : p.cpu >= 2 ? 'CPU' : null;
        const seen = signal ? now : prior?.seen;
        const row = {...p, key, network, signal, seen, traffic, role, parent,
          rx:network==null ? null : (traffic[0]-old[0])/dt,
          tx:network==null ? null : (traffic[1]-old[1])/dt,
          path:extra?.paths?.[p.pid]};
        current.set(key,row);
        const groupKey = p.match.agent || ('tool:'+name);
        if (!groups.has(groupKey)) groups.set(groupKey,{key:groupKey,name,type,rows:[],cpu:null,memory:0,network:null});
        const group = groups.get(groupKey);
        if (p.pid === p.match.root) group.root = row;
        if (type === 'agent') group.type = type;
        group.rows.push(row);
        if (p.cpu != null) {
          group.cpu = (group.cpu ?? 0) + p.cpu;
          cpu = (cpu ?? 0) + p.cpu;
        }
        if (network != null) group.network = (group.network ?? 0) + network;
        memory += p.memory;
        group.memory += p.memory;
      }

      const next = new Map();
      function record(history, values) {
        const series = (history || []).filter(point => now - point.t < 60000);
        series.push({t:now,...values});
        return series;
      }
      attachConnections(groups.values(), extra?.connections || []);
      for (const g of groups.values()) {
        const priority = {Runtime:0, App:1, Service:2, Child:3, Helper:4};
        g.rows.sort((a,b) => priority[a.role]-priority[b.role] || a.pid-b.pid);
        const event = g.rows.find(p=>p.signal?.startsWith('Child'));
        g.signal = event?.signal || (g.network >= 1024 ? 'Network' : g.cpu >= 2 ? 'CPU' : null);
        const continuity = g.rows.some(p=>previous.has(p.key));
        const history = continuity && histories.get(g.key);
        g.last = g.signal ? now : history?.last;
        g.points = record(history?.points, {signal:g.signal, cpu:g.cpu, network:g.network,
          command:event?.name, pid:event?.pid, sockets:extra?.connections ? g.connections.length : null});
        next.set(g.key, {last:g.last, points:g.points});
        g.state = g.signal ? 'Active' : g.cpu == null ? 'Measuring' :
          g.last != null && now-g.last <= 15000 ? 'Recent' : 'Quiet';
        g.category = g.type==='agent' && !g.root ? 'Agent helper' : kind[g.type];
      }
      const order = ['agent','local','app','system'];
      const list = [...groups.values()].sort((a,b) => order.indexOf(a.type)-order.indexOf(b.type) || a.name.localeCompare(b.name));
      const agents = list.filter(g=>g.root).sort((a,b)=>a.name.localeCompare(b.name) || a.root.pid-b.root.pid);
      const agentCpu = agents.length && agents.every(g=>g.cpu==null) ? null : agents.reduce((sum,g)=>sum+(g.cpu||0),0);
      const agentMemory = agents.reduce((sum,g)=>sum+g.memory,0);
      totals = record(totals, {cpu:agentCpu});
      previous = current;
      histories = next;
      last = now;
      return {groups:list, cpu, memory, totals, now, count:rows.length, active:list.filter(g=>g.signal).length,
        agents, agentCpu, agentMemory, activeAgents:agents.filter(g=>g.signal).length,
        ollama:groups.has('tool:Ollama'), models:extra?.models, trafficAvailable:!!extra?.traffic,
        // ok: a finished scan. pending: first scan still running. unavailable: the scan failed.
        connectionStatus:extra?.connections ? 'ok' : extra?.connectionStatus === 'pending' ? 'pending' :
          agents.length ? 'unavailable' : 'ok'};
    };
  }
  return {detect, monitor, id};
})();
if (typeof module !== 'undefined') module.exports = AI;
