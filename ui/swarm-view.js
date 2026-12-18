'use strict';

// The Simulation mode: 5 to 100 scripted robots in the playground. Kept simple:
// pick what they do and how many, press Run, and read the status line.
const SwarmView = (() => {
  let world, graph, ui, visible = false;
  let running = false, raf = 0, last = 0, lastPanel = 0, lastLog = -1;
  let selected = null, filter = null;
  // Engine states folded into six that read well at a glance.
  const SHOW = {thinking:'working', sending:'working', waiting:'waiting', blocked:'stuck', failed:'down', idle:'idle', done:'done'};
  const ORDER = ['working','waiting','stuck','down','idle','done'];

  const speed = () => Number($('swarm-speed').value) || 1;
  const seconds = ms => (ms/1000).toFixed(ms < 10000 ? 1 : 0) + ' s';
  const plural = (n,word) => n + ' ' + word + (n === 1 ? '' : 's');
  const settings = () => ({count:Swarm.clampCount($('swarm-count-number').value), scenario:$('swarm-scenario').value,
    seed:Number($('swarm-seed').value), tools:$('swarm-tools').checked, failure:Number($('swarm-failures').value)});

  function rebuild() {
    world = Swarm.create(settings());
    $('swarm-seed').value = world.config.seed;
    selected = null;
    filter = null;
    lastLog = -1;
    $('swarm-tools').disabled = world.config.scenario !== 'fanout';
    $('swarm-tools').parentElement.title = world.config.scenario === 'fanout' ? '' : 'Shared tools apply to Team job';
    render(true);
  }
  function setCount(value) {
    const count = Swarm.clampCount(value);
    $('swarm-count').value = $('swarm-count-number').value = count;
    for (const button of $('swarm-presets').children)
      button.setAttribute('aria-pressed', String(Number(button.dataset.count) === count));
    if (world && world.config.count !== count) { const on = running; rebuild(); setRunning(on); }
  }

  function loop(now) {
    raf = 0;
    if (!running || !visible) return;
    Swarm.advance(world, Math.min(250, now - last) * speed());
    last = now;
    render();
    if (world.complete) {
      setRunning(false);
      render(true);
      ui.announce('Done. ' + world.jobs.total + ' ' + world.jobs.unit + ' finished in ' + seconds(world.completedAt) + '.');
    } else raf = requestAnimationFrame(loop);
  }
  function setRunning(on) {
    running = on && visible && !world.complete;
    if (running && !raf) { last = performance.now(); raf = requestAnimationFrame(loop); }
    if (!running && raf) { cancelAnimationFrame(raf); raf = 0; }
    set('swarm-run', running ? 'Pause' : world.complete ? 'Replay' : world.t ? 'Resume' : 'Run');
    $('swarm-step').disabled = running || world.complete;
    $('swarm-start').hidden = !visible || running || world.t > 0;
    render(true);
  }

  function scene(states) {
    const query = $('swarm-search').value.trim().toLowerCase();
    const t = world.t + world.acc;
    return {
      nodes:world.agents.map((a,i) => ({id:a.id, role:a.role, label:a.name,
        short:a.name.replace(/^Stage (\d+) · Agent /,'S$1·'),
        sub:GraphCanvas.label(states[i]) + (a.work && states[i] === 'working' ? ' · ' + a.work.label : '') +
          (a.queue.length ? ' · ' + a.queue.length + ' waiting in its inbox' : ''),
        state:states[i], badge:a.queue.length >= 2 ? a.queue.length : 0, halo:false,
        match:!query || a.name.toLowerCase().includes(query)})),
      lanes:world.lanes.map((name,l) => ({name, count:world.agents.filter(a => a.lane === l).length})),
      edges:[],
      messages:world.flying.map(m => ({from:m.from, to:m.to, progress:(t - m.sentAt) / (m.arriveAt - m.sentAt),
        kind:m.retry ? 'retry' : m.replyTo != null ? 'reply' : 'request'})),
      selected, filter, animate:running
    };
  }

  function render(force = false) {
    if (!world || !visible) return;
    const summary = Swarm.summary(world);
    const states = summary.states.map(s => SHOW[s]);
    const counts = Object.fromEntries(ORDER.map(s => [s, 0]));
    for (const s of states) counts[s]++;
    const view = scene(states);
    if (summary.bottleneck != null) view.nodes[summary.bottleneck].halo = true;
    graph.setScene(view);
    const now = performance.now();
    if (force || !running || now - lastPanel > 300) {
      lastPanel = now;
      panels(summary, counts, force);
    }
  }

  function story(summary, counts) {
    const n = world.agents.length, scenario = Swarm.SCENARIOS[world.config.scenario];
    const top = summary.bottleneck != null ? world.agents[summary.bottleneck] : null;
    const progress = {label:'Progress', value:summary.done + ' / ' + summary.total + ' ' + summary.unit,
      bar:summary.total ? summary.done / summary.total : 0};
    const time = {label:'Simulated time', value:seconds(world.t)};
    if (!world.t) return {state:'idle', title:n + ' simulated robots are ready', text:scenario.intro + ' Press Run to start.', stats:[progress]};
    if (summary.complete) return {state:'done', title:'Done. ' + summary.total + ' ' + summary.unit + ' finished in ' + seconds(world.completedAt),
      text:'Press Replay to watch again, or change what the robots do or how many there are.', stats:[progress, time]};
    const parts = [counts.working + ' working', counts.waiting + ' waiting'];
    if (counts.stuck) parts.push(counts.stuck + ' stuck');
    if (counts.down) parts.push(counts.down + ' down');
    let text, state = 'working', action = null;
    if (top) {
      text = top.name + ' is the bottleneck. ' + plural(top.queue.length, 'request') + ' are queued for it, so other robots are stuck waiting.';
      state = 'stuck';
      action = {label:'Show ' + top.name, run:() => select(top.id)};
    } else if (counts.down) {
      text = plural(counts.down, 'robot') + ' failed. Their work restarts when they recover, and queued work moves to other robots.';
      state = 'down';
    } else if (counts.stuck) {
      text = plural(counts.stuck, 'robot') + ' are stuck behind a busy or failed robot.';
      state = 'stuck';
    } else if (counts.waiting > counts.working) {
      text = 'Most robots are waiting for replies from others.';
      state = 'waiting';
    } else if (counts.working) text = 'Work is spread across the team.';
    else { text = 'Robots are between tasks.'; state = 'idle'; }
    return {state, title:parts.join(' · '), text:(running ? '' : 'Paused. ') + text, action, stats:[progress, time]};
  }

  function legend(counts) {
    const box = $('lab-legend');
    if (box.dataset.kind !== 'swarm') {
      box.dataset.kind = 'swarm';
      box.replaceChildren();
      for (const state of ORDER) {
        const chip = document.createElement('button');
        chip.className = 'legend-chip';
        chip.dataset.state = state;
        chip.title = 'Highlight robots that are ' + GraphCanvas.label(state).toLowerCase();
        chip.innerHTML = GraphCanvas.glyph(state) + '<span></span><b></b>';
        chip.querySelector('span').textContent = GraphCanvas.label(state);
        chip.onclick = () => { filter = filter === state ? null : state; render(true); };
        box.append(chip);
      }
      const note = document.createElement('span');
      note.className = 'legend-note';
      note.textContent = 'Dots moving between robots are messages. A number shows how many messages wait in a robot’s inbox.';
      box.append(note);
    }
    for (const chip of box.querySelectorAll('.legend-chip')) {
      chip.querySelector('b').textContent = counts[chip.dataset.state];
      chip.setAttribute('aria-pressed', String(filter === chip.dataset.state));
    }
  }

  function panels(summary, counts, force) {
    legend(counts);
    ui.story(story(summary, counts));
    $('lab-canvas').setAttribute('aria-label', world.agents.length + ' simulated robots. ' +
      ORDER.filter(s => counts[s]).map(s => counts[s] + ' ' + GraphCanvas.label(s).toLowerCase()).join(', ') +
      '. Use arrow keys to move between robots and Escape to clear the selection.');
    inspector();
    if (force || world.logged !== lastLog) { lastLog = world.logged; log(); }
  }

  function sentence(d) {
    const first = d.waiting[0];
    switch (SHOW[d.state]) {
      case 'working': return d.task || 'Sending a message';
      case 'waiting': return 'Waiting for a reply from ' + first.to + ' (' + seconds(first.age) + ' so far)';
      case 'stuck': {
        const block = d.waiting.find(p => p.down || p.ahead >= 4) || first;
        return 'Stuck: ' + block.to + (block.down ? ' is down' : ' has ' + block.ahead + ' requests ahead of this one');
      }
      case 'down': return 'Down. It recovers in ' + seconds(d.recovers) + ' and restarts its work.';
      case 'done': return 'Finished its part';
      default: return 'Idle, ready for the next task';
    }
  }
  function inspector() {
    const info = $('lab-info');
    info.replaceChildren();
    const d = selected != null ? Swarm.describe(world, selected) : null;
    $('lab-log-filter').hidden = !d;
    const scenario = Swarm.SCENARIOS[world.config.scenario];
    if (!d) {
      set('lab-info-title', scenario.name);
      ui.line(info,'What happens',scenario.about);
      ui.line(info,'Try this',scenario.tip);
      ui.line(info,'Explore','Click any robot to see what it is doing. Click a state below the map to highlight those robots.');
      ui.line(info,'Not real agents','These robots are scripted in this window. To watch agents running on your Mac, choose My agents.');
      return;
    }
    set('lab-info-title', d.name);
    const card = document.createElement('div');
    card.className = 'agent-card';
    card.innerHTML = GraphCanvas.robot(SHOW[d.state], world.agents[d.id].role, 44) + '<div><strong></strong><span></span></div>';
    card.querySelector('strong').textContent = GraphCanvas.label(SHOW[d.state]);
    card.querySelector('span').textContent = sentence(d);
    info.append(card);
    ui.line(info,'Group',d.lane);
    ui.line(info,'Inbox',d.queue.length ? plural(d.queue.length,'message') + ' waiting · next from ' + d.queue[0].from : 'Empty');
    if (d.waiting.length > 1) ui.line(info,'Waiting on',d.waiting.slice(0,4).map(p => p.to + ' · ' + p.text).join('\n') +
      (d.waiting.length > 4 ? '\n+' + (d.waiting.length - 4) + ' more' : ''));
    ui.line(info,'So far',plural(d.processed,'task') + ' handled · busy ' + Math.round(d.utilization*100) + '% of the time');
    if (!world.complete && SHOW[d.state] !== 'down') ui.line(info,'Make it fail','See how the others cope', () => fail(d.id));
    ui.line(info,'Clear selection','Press Escape or click an empty spot', () => select(null));
  }

  function log() {
    const events = $('lab-events');
    events.replaceChildren();
    const only = selected != null && $('lab-log-selected').checked;
    const name = id => world.agents[id]?.name;
    const entries = [];
    for (let i = world.log.length - 1; i >= 0 && entries.length < 40; i--) {
      const e = world.log[i];
      if (!only || e.from === selected || e.to === selected) entries.push(e);
    }
    set('lab-events-title','Activity · newest first');
    for (const e of entries) {
      const route = e.from != null && e.to != null ? name(e.from) + ' → ' + name(e.to) : '';
      const row = ui.line(events, seconds(e.t), (route ? route + ' · ' : '') + e.text);
      row.dataset.type = e.type;
    }
    if (!entries.length) line(events,'Quiet','No messages yet.');
  }
  const line = (...args) => ui.line(...args);

  function select(id) {
    selected = world.agents[id] ? id : null;
    if (selected != null) ui.announce(world.agents[id].name + ' · ' + GraphCanvas.label(SHOW[Swarm.stateOf(world, world.agents[id])]));
    render(true);
  }
  function fail(id) {
    const hit = Swarm.inject(world, id);
    ui.announce(hit == null ? (world.complete ? 'The run is complete.' : 'That robot is already down.') :
      world.agents[hit].name + ' failed. Watch which robots wait, resend or get stuck.');
    if (hit != null && selected == null) selected = hit;
    render(true);
  }
  function toggle(button, panel) {
    const open = panel.hidden;
    panel.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
  }

  function init(canvasGraph, helpers) {
    graph = canvasGraph;
    ui = helpers;
    $('swarm-scenario').replaceChildren(...Object.entries(Swarm.SCENARIOS).map(([key,s]) => new Option(s.name,key)));
    $('swarm-count').oninput = e => { $('swarm-count-number').value = e.target.value; };
    $('swarm-count').onchange = e => setCount(e.target.value);
    $('swarm-count-number').onchange = e => setCount(e.target.value);
    for (const button of $('swarm-presets').children) button.onclick = () => setCount(button.dataset.count);
    const restart = () => { const on = running; rebuild(); setRunning(on); };
    for (const id of ['swarm-scenario','swarm-tools','swarm-failures','swarm-seed']) $(id).onchange = restart;
    $('swarm-shuffle').onclick = () => { $('swarm-seed').value = 1 + Math.floor(Math.random() * 99999); restart(); };
    $('swarm-reset').onclick = () => { rebuild(); setRunning(false); };
    const run = () => {
      if (running) return setRunning(false);
      if (world.complete) rebuild();
      setRunning(true);
    };
    $('swarm-run').onclick = run;
    $('swarm-start').onclick = () => { run(); $('lab-canvas').focus(); };
    $('swarm-more').onclick = () => toggle($('swarm-more'), $('swarm-advanced'));
    $('swarm-step').onclick = () => { setRunning(false); Swarm.stepEvent(world); render(true); };
    $('swarm-speed').onchange = () => { last = performance.now(); };
    $('swarm-search').oninput = () => render(true);
    $('swarm-search').onkeydown = e => {
      if (e.key !== 'Enter') return;
      const query = e.target.value.trim().toLowerCase();
      const match = world.agents.find(a => a.name.toLowerCase().includes(query));
      if (query && match) select(match.id);
    };
    $('lab-log-selected').addEventListener('change', () => { if (visible) log(); });
    setCount($('swarm-count').value);
    rebuild();
  }

  return {
    init,
    show() {
      visible = true;
      $('lab-legend').dataset.kind = '';
      graph.setScene({nodes:[], lanes:[], edges:[], messages:[]});
      setRunning(false);
    },
    hide() { visible = false; setRunning(false); $('swarm-start').hidden = true; },
    stop() { if (world) setRunning(false); },
    select, fail, toggle
  };
})();
if (typeof module !== 'undefined') module.exports = SwarmView;
