'use strict';

// A local, deterministic multi-agent simulation for the playground. It never
// calls the bridge, runs commands or opens connections. The same seed and
// settings replay the same run, because time advances in fixed 50 ms ticks.
const Swarm = (() => {
  const MIN = 5, MAX = 100, TICK = 50, DETECT = 1500;
  const STATES = ['thinking','sending','waiting','blocked','failed','idle','done'];
  const SCENARIOS = {
    fanout: {name:'Team job',
      intro:'A lead robot splits each job between workers, waits for every part and combines the results.',
      about:'Coordinators split each job across their workers, wait for every part and merge the results. Workers can call shared tools, which serve one request at a time.',
      tip:'Open More options and choose Frequent failures. Watch workers fail and their work move elsewhere.'},
    pipeline: {name:'Assembly line',
      intro:'Items pass from stage to stage, and the least busy robot in each stage takes the next one.',
      about:'The source releases items into stage 1. Each stage passes an item to the least busy agent in the next stage. The last stage reports back to the source.',
      tip:'Select a robot in a stage and click Make it fail. The rest of its stage picks up the slack.'},
    review: {name:'Write & review',
      intro:'Writers draft documents and reviewers approve them or send them back for changes.',
      about:'Writers draft documents and send them to a paired reviewer, who approves or asks for a revision (at most two). The coordinator assigns the next document.',
      tip:'Select a writer to follow its drafts going back and forth with its reviewer.'},
    bottleneck: {name:'One approver',
      intro:'Every worker needs sign-off from a single approver, so a queue forms in front of it.',
      about:'Every worker needs approval from one approver before continuing. The approver handles one request at a time, so its queue grows and workers become stuck.',
      tip:'Compare 10 and 100 agents. More workers make the queue, and the wait, much longer.'}
  };
  const clampCount = n => {
    const value = Math.round(Number(n));
    return Number.isFinite(value) ? Math.min(MAX, Math.max(MIN, value)) : MIN;
  };

  function random(seed) { // mulberry32
    let a = seed >>> 0;
    return () => {
      a = a + 0x6D2B79F5 | 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  const between = (w,lo,hi) => lo + w.rand() * (hi - lo);
  const range = n => Array.from({length:n}, (_,i) => i);

  function note(w,type,from,to,text) {
    w.log.push({n:++w.logged, t:w.t, type, from, to, text});
    if (w.log.length > 800) w.log.splice(0, 200);
  }
  function lane(w,name) { w.lanes.push(name); return w.lanes.length - 1; }
  function agent(w,role,name,laneIndex) {
    const a = {id:w.agents.length, role, name, lane:laneIndex, queue:[], work:null, pending:new Map(),
      failedUntil:0, down:false, lastSent:-1e9, busy:0, processed:0, sent:0, received:0, incoming:0,
      finished:false, handle:() => {}};
    w.agents.push(a);
    return a;
  }
  const alive = (w,a) => a.failedUntil <= w.t;
  const load = a => a.queue.length + a.incoming + (a.work ? 1 : 0);
  function leastLoaded(w,ids) {
    const up = ids.filter(id => alive(w,w.agents[id]));
    const list = up.length ? up : ids;
    const start = Math.floor(w.rand() * list.length);
    let best = null;
    for (let k = 0; k < list.length; k++) {
      const a = w.agents[list[(start + k) % list.length]];
      if (!best || load(a) < load(best)) best = a;
    }
    return best.id;
  }
  function schedule(w,delay,fn) { w.timers.push({at:w.t + delay, n:w.timers.length, fn}); }

  function send(w,a,to,kind,text,extra = {}) {
    const m = {id:++w.seq, from:a.id, to, kind, text, sentAt:w.t,
      arriveAt:w.t + Math.round(between(w,250,650)), ...extra};
    w.flying.push(m);
    w.agents[to].incoming++;
    a.sent++;
    a.lastSent = w.t;
    w.stats.sent++;
    w.sends.push(w.t);
    note(w, extra.retry ? 'retry' : extra.replyTo != null ? 'reply' : 'send', a.id, to,
      extra.why ? extra.why + ' · ' + text : text);
    return m;
  }
  function request(w,a,to,kind,text,pool,onReply,extra = {}) {
    const m = send(w,a,to,kind,text,extra);
    a.pending.set(m.id, {m, pool, onReply, extra, first:w.t, retryAt:null});
    return m;
  }
  const reply = (w,a,req,kind,text) => send(w,a,req.from,kind,text,{replyTo:req.id});
  function think(w,a,lo,hi,label,then,msg = null) {
    const ms = Math.round(between(w,lo,hi));
    a.work = {start:w.t, until:w.t + ms, ms, label, then, msg, crashAt:null};
    // Random failures skip coordinators so every run can finish.
    if (w.config.failure > 0 && a.role !== 'coordinator' && w.rand() < w.config.failure)
      a.work.crashAt = w.t + Math.round(ms * w.rand());
  }

  // A failed agent stops for a few seconds. Its inbox is kept and its current
  // work restarts after recovery. Requesters notice after a detection delay and
  // move messages still waiting in its inbox to another agent, if one can help.
  function fail(w,a,why) {
    if (!alive(w,a) || w.complete) return false;
    a.failedUntil = w.t + Math.round(between(w,3500,5500));
    a.down = true;
    w.stats.failures++;
    if (a.work) Object.assign(a.work, {start:a.failedUntil, until:a.failedUntil + a.work.ms, crashAt:null});
    note(w,'fail',a.id,null,a.name + ' failed · ' + why + '. Its current work restarts after recovery.');
    for (const other of w.agents) for (const p of other.pending.values())
      if (p.m.to === a.id && p.retryAt == null) p.retryAt = w.t + DETECT;
    return true;
  }
  function retry(w,a,key,p) {
    const target = w.agents[p.m.to];
    if (alive(w,target) || target.work?.msg?.id === p.m.id) { p.retryAt = null; return; }
    const queued = target.queue.findIndex(m => m.id === p.m.id);
    const flying = w.flying.findIndex(m => m.id === p.m.id);
    if (queued < 0 && flying < 0) { p.retryAt = null; return; } // Already handled. Wait for the reply.
    const options = p.pool.filter(id => id !== target.id && alive(w,w.agents[id]));
    if (!options.length) { p.retryAt = w.t + 1000; return; }
    if (queued >= 0) target.queue.splice(queued,1);
    else { w.flying.splice(flying,1); target.incoming--; }
    a.pending.delete(key);
    const m = request(w,a,leastLoaded(w,options),p.m.kind,p.m.text,p.pool,p.onReply,
      {...p.extra, retry:true, why:'Resent because ' + target.name + ' failed'});
    a.pending.get(m.id).first = p.first;
    w.stats.retries++;
  }

  function tickAgent(w,a) {
    if (!alive(w,a)) return;
    if (a.down) { a.down = false; note(w,'recover',a.id,null,a.name + ' recovered'); }
    for (const [key,p] of [...a.pending]) if (p.retryAt != null && w.t >= p.retryAt) retry(w,a,key,p);
    if (a.work) {
      if (a.work.crashAt != null && w.t >= a.work.crashAt) {
        fail(w,a,'crashed while ' + a.work.label.charAt(0).toLowerCase() + a.work.label.slice(1));
        return;
      }
      a.busy += TICK;
      if (w.t < a.work.until) return;
      const done = a.work;
      a.work = null;
      a.processed++;
      done.then();
    }
    while (!a.work && a.queue.length) {
      const m = a.queue.shift();
      if (m.replyTo != null) {
        const p = a.pending.get(m.replyTo);
        if (!p) { note(w,'note',a.id,m.from,'Ignored a duplicate reply from ' + w.agents[m.from].name); continue; }
        a.pending.delete(m.replyTo);
        w.waits.push(w.t - p.first);
        if (w.waits.length > 60) w.waits.shift();
        p.onReply(m);
      } else a.handle(m);
    }
  }

  function tick(w) {
    w.t += TICK;
    const due = w.timers.filter(x => x.at <= w.t).sort((x,y) => x.at - y.at || x.n - y.n);
    w.timers = w.timers.filter(x => x.at > w.t);
    for (const x of due) x.fn();
    const landed = [];
    w.flying = w.flying.filter(m => m.arriveAt > w.t || (landed.push(m), false));
    for (const m of landed) {
      const to = w.agents[m.to];
      to.incoming--;
      to.queue.push(m);
      to.received++;
      w.stats.delivered++;
    }
    for (const a of w.agents) tickAgent(w,a);
    while (w.sends.length && w.t - w.sends[0] > 5000) w.sends.shift();
    if (!w.complete && w.jobs.done >= w.jobs.total) {
      w.complete = true;
      w.completedAt = w.t;
      note(w,'done',null,null,'Run complete · ' + w.jobs.total + ' ' + w.jobs.unit + ' in ' + (w.t/1000).toFixed(1) + ' s');
    }
  }

  const setups = {
    fanout(w,n) {
      const coords = Math.max(1, Math.round(n/25));
      const tools = w.config.tools ? Math.max(1, Math.round(n/12)) : 0;
      const rounds = 3;
      const [lc,lw] = [lane(w,'Coordinators'), lane(w,'Workers')];
      const lt = tools ? lane(w,'Shared tools') : -1;
      const cs = range(coords).map(i => agent(w,'coordinator','Coordinator ' + (i+1),lc));
      const ws = range(n - coords - tools).map(i => agent(w,'worker','Worker ' + (i+1),lw));
      const ts = range(tools).map(i => agent(w,'tool','Tool ' + (i+1),lt));
      const toolIds = ts.map(t => t.id);
      w.jobs = {done:0, total:coords * rounds, unit:'jobs'};
      for (const t of ts) t.handle = m => think(w,t,250,700,'Serving ' + w.agents[m.from].name,
        () => reply(w,t,m,'data','Data for ' + m.subject), m);
      cs.forEach((c,ci) => {
        const team = ws.filter((_,i) => i % coords === ci);
        const pool = team.map(x => x.id);
        for (const x of team) x.handle = m => think(w,x,900,2600,'Working on ' + m.text, () => {
          const finish = () => reply(w,x,m,'result','Finished ' + m.text);
          if (toolIds.length && w.rand() < 0.6)
            request(w,x,leastLoaded(w,toolIds),'call','Look up data for ' + m.text,toolIds,
              () => think(w,x,250,600,'Using tool data for ' + m.text,finish,m),{subject:m.text});
          else finish();
        }, m);
        let round = 0;
        const job = () => {
          const id = (coords > 1 ? (ci+1) + '.' : '') + (++round);
          think(w,c,200,400,'Planning job ' + id, () => {
            let left = team.length;
            team.forEach((x,k) => request(w,c,x.id,'task','job ' + id + ' part ' + (k+1),pool, () => {
              if (--left) return;
              think(w,c,400,900,'Merging job ' + id, () => {
                w.jobs.done++;
                note(w,'job',c.id,null,c.name + ' completed job ' + id);
                if (round < rounds) job();
                else { c.finished = true; team.forEach(x => { x.finished = true; }); }
              });
            }));
          });
        };
        schedule(w,0,job);
      });
    },
    pipeline(w,n) {
      const stages = n <= 8 ? 2 : n <= 30 ? 3 : 4;
      const source = agent(w,'coordinator','Source',lane(w,'Source'));
      const sizes = range(stages).map(i => Math.floor((n-1)/stages) + (i < (n-1) % stages ? 1 : 0));
      const groups = sizes.map((size,s) => {
        const l = lane(w,'Stage ' + (s+1));
        return range(size).map(i => agent(w,'worker','Stage ' + (s+1) + ' · Agent ' + (i+1),l));
      });
      const ids = groups.map(g => g.map(a => a.id));
      const total = Math.max(10, Math.round(n * 1.5));
      w.jobs = {done:0, total, unit:'items'};
      groups.forEach((group,s) => {
        for (const a of group) a.handle = m => {
          const origin = m.origin ?? m.id;
          think(w,a,500,1400,'Stage ' + (s+1) + ' · ' + m.text, () => {
            if (s === stages - 1) send(w,a,source.id,'done',m.text + ' complete',{replyTo:origin});
            else send(w,a,leastLoaded(w,ids[s+1]),'item',m.text,{origin});
          }, m);
        };
      });
      let released = 0;
      const release = () => {
        const k = ++released;
        request(w,source,leastLoaded(w,ids[0]),'item','item ' + k,ids[0], () => { w.jobs.done++; });
        if (released < total) schedule(w,Math.round(between(w,150,350)),release);
        else source.finished = true;
      };
      schedule(w,0,release);
    },
    review(w,n) {
      const coordinator = agent(w,'coordinator','Coordinator',lane(w,'Coordinator'));
      const pairs = Math.floor((n-1)/2);
      const lw = lane(w,'Writers'), lr = lane(w,'Reviewers');
      const writers = range(pairs).map(i => agent(w,'writer','Writer ' + (i+1),lw));
      const reviewers = range(n - 1 - pairs).map(i => agent(w,'reviewer','Reviewer ' + (i+1),lr));
      const writerIds = writers.map(a => a.id), reviewerIds = reviewers.map(a => a.id);
      const total = pairs * 2;
      w.jobs = {done:0, total, unit:'documents'};
      for (const r of reviewers) r.handle = m => think(w,r,600,1500,'Reviewing ' + m.text, () => {
        const revise = m.version < 3 && w.rand() < 0.45;
        reply(w,r,m,revise ? 'revise' : 'approve',(revise ? 'Revise ' : 'Approved ') + m.doc);
      }, m);
      writers.forEach((x,i) => {
        x.handle = m => {
          let version = 0;
          const draft = () => think(w,x,900,2200,(version ? 'Revising ' : 'Drafting ') + m.text, () => {
            version++;
            const partner = w.agents[reviewerIds[i]];
            const to = alive(w,partner) ? partner.id : leastLoaded(w,reviewerIds);
            request(w,x,to,'draft','Draft ' + version + ' of ' + m.text,reviewerIds,
              r => r.kind === 'revise' ? draft() : reply(w,x,m,'final',m.text + ' approved'),
              {version, doc:m.text});
          }, m);
          draft();
        };
      });
      let assigned = 0;
      const brief = to => request(w,coordinator,to,'brief','document ' + (++assigned),writerIds, () => {
        w.jobs.done++;
        if (assigned < total) think(w,coordinator,150,300,'Assigning document ' + (assigned+1),
          () => brief(leastLoaded(w,writerIds)));
        else coordinator.finished = true;
      });
      schedule(w,0,() => think(w,coordinator,200,400,'Assigning briefs', () => writerIds.forEach(brief)));
    },
    bottleneck(w,n) {
      const approver = agent(w,'coordinator','Approver',lane(w,'Approver'));
      const lw = lane(w,'Workers');
      const workers = range(n-1).map(i => agent(w,'worker','Worker ' + (i+1),lw));
      const each = n > 40 ? 2 : 3;
      w.jobs = {done:0, total:workers.length * each, unit:'approvals'};
      approver.handle = m => think(w,approver,300,600,'Checking ' + m.text,
        () => reply(w,approver,m,'approved','Approved ' + m.text), m);
      for (const x of workers) {
        let k = 0;
        const work = () => think(w,x,700,1800,'Preparing change ' + (k+1), () => {
          k++;
          request(w,x,approver.id,'approval',x.name + ' change ' + k,[approver.id], () => {
            w.jobs.done++;
            if (k < each) work(); else x.finished = true;
          });
        });
        schedule(w,Math.round(between(w,0,1500)),work);
      }
    }
  };

  function create(options = {}) {
    const failure = Number(options.failure);
    const config = {
      count:clampCount(options.count ?? 25),
      scenario:SCENARIOS[options.scenario] ? options.scenario : 'fanout',
      seed:(Math.floor(Math.abs(Number(options.seed))) % 1e9) || 1,
      tools:options.tools !== false,
      failure:Number.isFinite(failure) ? Math.min(0.3, Math.max(0, failure)) : 0
    };
    const w = {config, t:0, acc:0, rand:random(config.seed), agents:[], lanes:[], flying:[], timers:[],
      log:[], logged:0, seq:0, sends:[], waits:[], stats:{sent:0, delivered:0, retries:0, failures:0},
      jobs:{done:0, total:0, unit:'tasks'}, complete:false, completedAt:null};
    setups[config.scenario](w, config.count);
    note(w,'start',null,null,'Started ' + SCENARIOS[config.scenario].name + ' with ' + config.count +
      ' agents · seed ' + config.seed);
    return w;
  }

  // Advance by real elapsed time multiplied by speed. Large gaps are capped.
  function advance(w,ms) {
    w.acc += Math.max(0, ms);
    let ticks = 0;
    while (w.acc >= TICK && !w.complete && ticks < 400) { tick(w); w.acc -= TICK; ticks++; }
    if (w.complete || ticks >= 400) w.acc = 0;
    return ticks;
  }
  // Advance to the next logged event, such as a message or failure.
  function stepEvent(w) {
    const before = w.logged;
    for (let i = 0; i < 1200 && w.logged === before && !w.complete; i++) tick(w);
    w.acc = 0;
  }
  function inject(w,id) {
    if (w.complete) return null;
    let a = id != null ? w.agents[id] : null;
    if (!a) {
      const busy = w.agents.filter(x => x.role !== 'coordinator' && x.work && alive(w,x));
      const any = w.agents.filter(x => x.role !== 'coordinator' && alive(w,x));
      const list = busy.length ? busy : any;
      a = list[Math.floor(w.rand() * list.length)];
    }
    return a && fail(w,a,'failure injected by you') ? a.id : null;
  }

  function stateOf(w,a) {
    if (!alive(w,a)) return 'failed';
    if (a.work) return 'thinking';
    if (w.t - a.lastSent < 350) return 'sending';
    if (a.pending.size) {
      for (const p of a.pending.values()) {
        const target = w.agents[p.m.to];
        if (!alive(w,target) || target.queue.length >= 4) return 'blocked';
      }
      return 'waiting';
    }
    return w.complete || a.finished ? 'done' : 'idle';
  }
  function summary(w) {
    const counts = Object.fromEntries(STATES.map(s => [s,0]));
    const states = w.agents.map(a => stateOf(w,a));
    for (const s of states) counts[s]++;
    let queued = 0, top = null;
    for (const a of w.agents) {
      queued += a.queue.length;
      if (!top || a.queue.length > top.queue.length) top = a;
    }
    const span = Math.min(5000, w.t) / 1000;
    return {t:w.t, counts, states, inFlight:w.flying.length, queued, rate:span ? w.sends.length / span : 0,
      wait:w.waits.length ? w.waits.reduce((s,x) => s + x, 0) / w.waits.length : null,
      done:w.jobs.done, total:w.jobs.total, unit:w.jobs.unit, complete:w.complete,
      bottleneck:top && top.queue.length >= 3 ? top.id : null, ...w.stats};
  }
  function describe(w,id) {
    const a = w.agents[id];
    if (!a) return null;
    const name = i => w.agents[i]?.name ?? '—';
    return {id, name:a.name, role:a.role, lane:w.lanes[a.lane], state:stateOf(w,a), task:a.work?.label ?? null,
      recovers:alive(w,a) ? 0 : a.failedUntil - w.t,
      queue:a.queue.map(m => ({from:name(m.from), text:m.text})),
      waiting:[...a.pending.values()].map(p => ({to:name(p.m.to), text:p.m.text, age:w.t - p.first,
        retrying:p.retryAt != null, ahead:w.agents[p.m.to].queue.length, down:!alive(w,w.agents[p.m.to])})),
      sent:a.sent, received:a.received, processed:a.processed, utilization:w.t ? a.busy / w.t : 0};
  }

  // Place lanes side by side as columns and fill each column top to bottom.
  // Returns the largest square cell that fits every lane in the area.
  function layout(counts,width,height) {
    const pad = 24, top = 30, gap = 24;
    const W = Math.max(40, width - 2*pad), H = Math.max(40, height - top - pad);
    const used = counts.map(n => Math.max(0, n));
    const gaps = gap * Math.max(0, used.filter(n => n).length - 1);
    let fit = null;
    for (let s = Math.min(150, H); s >= 6; s--) {
      const rows = Math.max(1, Math.floor(H / s));
      const cols = used.map(n => n ? Math.ceil(n / rows) : 0);
      if (cols.reduce((a,b) => a + b, 0) * s + gaps <= W) { fit = {s, rows, cols}; break; }
    }
    if (!fit) {
      const rows = Math.max(1, Math.floor(H / 6));
      fit = {s:6, rows, cols:used.map(n => n ? Math.ceil(n / rows) : 0)};
    }
    const {s, cols} = fit;
    const total = cols.reduce((a,b) => a + b, 0) * s + gaps;
    let x = pad + Math.max(0, (W - total) / 2);
    const points = [], lanes = [];
    used.forEach((n,l) => {
      const laneWidth = cols[l] * s;
      lanes.push({x, width:laneWidth});
      if (!n) return;
      const rows = Math.ceil(n / cols[l]);
      const y0 = top + (H - rows * s) / 2;
      for (let i = 0; i < n; i++)
        points.push([x + Math.floor(i / rows) * s + s/2, y0 + (i % rows) * s + s/2]);
      x += laneWidth + gap;
    });
    return {cell:s, points, lanes};
  }

  return {MIN, MAX, TICK, STATES, SCENARIOS, clampCount, create, advance, stepEvent, inject,
    stateOf, summary, describe, layout};
})();
if (typeof module !== 'undefined') module.exports = Swarm;
