import test from 'node:test';
import assert from 'node:assert/strict';
import AI from '../ui/ai.js';

const p = (pid,name,fields={}) => ({pid,name,ppid:1,app:null,age:20,started:'start',state:'S',
  child_ticks:42,cpu:0,memory:1024,...fields});
const codex = p(2,'codex');
const shell = p(3,'zsh',{ppid:2});
const status = (read, processes, t, extra) => read(AI.detect(processes),extra,t).groups[0];

test('agent identity uses executable or bundle, never a generic process name', () => {
  const rows = AI.detect([p(2,'CoreServicesUIAgent'),p(3,'CursorUIViewService'),p(4,'node'),
    p(5,'python'),p(6,'codex-old'),p(7,'claude',{state:'Z'}),p(8,'git',{app:'Visual Studio Code'}),
    p(9,'copilot-runtime',{app:'Visual Studio Code'}),p(10,'Claude',{app:'Claude'}),p(11,'claude')]);
  assert.deepEqual(rows.map(p=>p.match.name),['GitHub Copilot','Claude','Claude Code']);
});

test('embedded Codex is separate from ChatGPT and assigned children only once', () => {
  const rows = AI.detect([p(20,'ChatGPT',{app:'ChatGPT'}),
    {...codex,app:'ChatGPT',ppid:20},shell,p(4,'make',{ppid:3}),
    p(5,'node_repl',{ppid:2,app:'ChatGPT'}),p(6,'SystemViewer',{ppid:2})]);
  const view = AI.monitor()(rows,null,0);
  assert.equal(view.groups[0].name,'Codex');
  assert.deepEqual(view.groups[0].rows.map(p=>p.pid),[2,3,4,5]);
  assert.equal(view.groups[0].rows[2].parent,2);
  assert.equal(view.groups[1].name,'ChatGPT');
  assert.equal(view.memory,5*1024);
});

test('a quiet runtime or a loaded model alone is not active work', () => {
  const read = AI.monitor();
  const ollama = p(5,'ollama',{app:'Ollama'});
  const models = [{name:'example',size:1024}];
  const view = read(AI.detect([ollama,codex]),{models},0);
  assert.equal(view.active,0);
  assert.equal(view.ollama,true);
  assert.deepEqual(view.models,models);
  assert.equal(view.groups[1].type,'local');
  assert.equal(read(AI.detect([ollama]),null,2000).models,undefined);
});

test('one process launching work between samples is counted even with low CPU', () => {
  const read = AI.monitor();
  assert.equal(status(read,[codex],0).state,'Quiet');
  const start = status(read,[codex,{...shell,age:1}],2000);
  assert.equal(start.signal,'Child started');
  const end = status(read,[{...codex,child_ticks:80}],4000);
  assert.equal(end.signal,'Child finished');
  assert.equal(end.cpu,0);
  assert.equal(end.rows.length,1);
  assert.equal(status(read,[codex],6000).state,'Recent');
  assert.equal(status(read,[codex],12000).state,'Recent');
  assert.equal(status(read,[codex],18000).state,'Recent');
  assert.equal(status(read,[codex],20000).state,'Quiet');
});

test('traffic is per second and counter resets or re-used PIDs cannot produce spikes', () => {
  const read = AI.monitor();
  const traffic = (time,n,process=codex) => status(read,[process],time,{traffic:{2:[n,n]}});
  assert.equal(traffic(0,9000).network,null);
  assert.equal(traffic(2000,10024).signal,'Network');
  assert.equal(traffic(4000,20).network,null);
  const reused = traffic(6000,9000,{...codex,started:'new',child_ticks:100});
  assert.equal(reused.network,null);
  assert.equal(reused.state,'Quiet');
  assert.equal(reused.points.length,1);
});

test('CPU history is bounded and reset on pause, long gaps or process exit', () => {
  const read = AI.monitor();
  const rows = AI.detect([{...codex,cpu:4}]);
  assert.equal(status(read,[{...codex,cpu:null}],0).state,'Measuring');
  for (let i=1;i<=65;++i) read(rows,null,i*1000);
  const view = read(rows,null,66000);
  assert.equal(view.groups[0].signal,'CPU');
  assert.equal(view.totals.length,60);
  assert.equal(view.groups[0].points.length,60);
  assert.equal(read(rows,null,67000,true).totals.length,1);
  assert.equal(status(read,[codex],76000).state,'Quiet');
  assert.equal(read([],null,78000).groups.length,0);
  assert.equal(status(read,[codex],80000).points.length,1);
});

test('an unrelated application launched by an IDE is not automatically attributed to the agent', () => {
  const rows = AI.detect([p(10,'Cursor',{app:'Cursor'}),p(20,'python',{ppid:10}),p(30,'node',{ppid:20})]);
  assert.deepEqual(rows.map(p=>p.pid),[10]);
});

test('count distinct launches, collapse supervisors, exclude helpers, models and services', () => {
  const rows = AI.detect([codex,p(3,'codex',{ppid:2}),p(4,'node',{ppid:3,cpu:11}),
    p(5,'codex',{terminal:'ttys002'}),p(6,'copilot-language-server'),p(7,'ollama'),p(8,'aneuserd')]);
  const data = AI.monitor()(rows,null,0);
  assert.deepEqual(data.agents.map(g=>g.root.pid),[2,5]);
  assert.equal(data.activeAgents,1);
  assert.equal(data.agentCpu,11);
  assert.equal(data.agentMemory,4096);
  assert.equal(data.agents[0].rows.length,3);
  assert.equal(data.agents[1].state,'Quiet');
});

test('manual labels apply to a single running instance and never a reused PID', () => {
  const custom = p(9,'python3');
  const labels = new Map([[AI.id(custom),'Experiment']]);
  const data = AI.monitor()(AI.detect([custom,p(10,'node',{ppid:9}),p(11,'python3')],labels),null,0);
  assert.equal(data.agents.length,1);
  assert.equal(data.agents[0].name,'Experiment');
  assert.equal(data.agents[0].rows.length,2);
  assert.equal(AI.detect([{...custom,started:'later'}],labels).length,0);
});

test('only a reversed TCP pair links two agents, never a shared service', () => {
  const rows = AI.detect([codex,p(5,'claude')]);
  const connections = [
    {pid:2,local:'127.0.0.1:101',remote:'127.0.0.1:102'},
    {pid:5,local:'127.0.0.1:102',remote:'127.0.0.1:101'},
    {pid:2,local:'192.0.2.1:801',remote:'192.0.2.15:443'},
    {pid:5,local:'192.0.2.1:802',remote:'192.0.2.15:443'}];
  const data = AI.monitor()(rows,{connections},0);
  const [a,b] = data.agents;
  assert.equal(a.connections[0].peer,b.key);
  assert.equal(b.connections[0].peer,a.key);
  assert.equal(a.connections[1].scope,'Network');
  assert.equal(b.connections[1].peer,null);
  assert.equal(data.activeAgents,0);
});

test('playground switches change the actual message route and text analysis', async () => {
  const {default:lab} = await import('../ui/playground.js');
  const note='Review this release. Test the release.';
  const steps=lab.simulate({note,delegate:true,tools:true,api:true});
  assert.deepEqual(steps.map(e=>[e.from,e.to]),[[0,1],[1,2],[2,3],[3,2],[2,1],[1,4],[4,1],[1,0]]);
  assert.match(steps.at(-1).message,/6 words.*release/);
  const minimal=lab.simulate({note,delegate:false,tools:false,api:false});
  assert.ok(minimal.every(e=>e.from<2 && e.to<2));
  assert.match(minimal.at(-1).message,/Kept locally/);
});

test('a failed or pending connection scan is never reported as no connections', () => {
  const rows = AI.detect([codex]);
  assert.equal(AI.monitor()(rows,{traffic:{}},0).connectionStatus,'unavailable');
  assert.equal(AI.monitor()(rows,{connectionStatus:'pending'},0).connectionStatus,'pending');
  assert.equal(AI.monitor()(rows,{connections:[],connectionStatus:'ok'},0).connectionStatus,'ok');
  assert.equal(AI.monitor()(AI.detect([]),null,0).connectionStatus,'ok');
});

test('playground hides peer IP addresses unless asked, but keeps loopback readable', async () => {
  const {default:lab} = await import('../ui/playground.js');
  assert.equal(lab.address('192.0.2.20:443',false),'Hidden address:443');
  assert.equal(lab.address('[2001:db8::1]:8080',false),'Hidden address:8080');
  assert.equal(lab.address('127.0.0.1:11434',false),'localhost:11434');
  assert.equal(lab.address('[::1]:9000',false),'localhost:9000');
  assert.equal(lab.address('192.0.2.20:443',true),'192.0.2.20:443');
});

test('My agents shows the most active agents first, up to the chosen count', async () => {
  const {default:lab} = await import('../ui/playground.js');
  const agent = (pid,name,cpu,signal=null,state='Quiet') => ({key:'k'+pid,name,cpu,signal,state,root:{pid},rows:[{pid,name:name.toLowerCase()}]});
  const all = [agent(1,'Codex',0.1),agent(2,'Claude Code',40,'CPU','Active'),agent(3,'Codex',0,null,'Recent'),
    agent(4,'Aider',0.2),agent(5,'Claude Code',5,'CPU','Active'),agent(6,'Gemini CLI',0)];
  assert.deepEqual(lab.visibleAgents(all,3,'',null).map(g=>g.root.pid),[2,5,3]);
  // The selected agent stays visible even when it is not among the most active.
  assert.deepEqual(lab.visibleAgents(all,3,'','k4').map(g=>g.root.pid),[4,2,5,3]);
  assert.deepEqual(lab.visibleAgents(all,5,'codex',null).map(g=>g.root.pid),[1,3]);
  assert.equal(lab.visibleAgents(all,100,'',null).length,6);
});
