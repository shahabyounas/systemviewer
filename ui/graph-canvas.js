'use strict';

// Draws agents as small robots on one canvas, so 100 agents and their
// messages stay smooth. Colour, eyes and a corner badge show the state, so it
// never depends on colour alone. Supports hover, click, double-click and keys.
const GraphCanvas = (() => {
  const LOOK = {
    working:{top:'#9077ff', bottom:'#5a3de0', eye:'#a6f6ff', label:'Working', eyes:'up'},
    recent:{top:'#7cbdff', bottom:'#2f7ae5', eye:'#e3f3ff', label:'Recently active', eyes:'open'},
    waiting:{top:'#ffd365', bottom:'#dc9b00', eye:'#fff3c4', label:'Waiting', eyes:'side', badge:'clock'},
    stuck:{top:'#ffa066', bottom:'#dd5a2a', eye:'#ffe1cf', label:'Stuck', eyes:'flat', badge:'alert'},
    down:{top:'#c8cad5', bottom:'#8f94a6', eye:'#ff6b7a', label:'Down', eyes:'cross', badge:'cross'},
    idle:{top:'#e6e8ef', bottom:'#b9bece', eye:'#cfd3e4', label:'Idle', eyes:'closed', badge:'sleep'},
    measuring:{top:'#e6e8ef', bottom:'#b9bece', eye:'#cfd3e4', label:'Measuring', eyes:'dots', badge:'dots'},
    done:{top:'#63e0ac', bottom:'#14a06c', eye:'#e2fff2', label:'Done', eyes:'happy', badge:'check'}
  };
  const BADGE = {clock:'#dc9b00', alert:'#dd5a2a', cross:'#d63b4b', sleep:'#9aa0b2', check:'#14a06c', dots:'#9aa0b2'};
  const MESSAGE = {request:'#7f6af0', reply:'#16917c', retry:'#dd5a2a'};
  const EDGE = {peer:'#2f9a7c', parent:'#b3a9ea'};

  // One robot as SVG markup in a 48 × 48 box. Role adds a crown or a gear.
  function robot(state, role = 'worker', size = 48) {
    const s = LOOK[state] || LOOK.idle, id = 'rb-' + state + '-' + role;
    const eye = s.eye, dark = s.bottom;
    const pair = draw => draw(19) + draw(29);
    const eyes = {
      up:pair(x => `<rect x="${x-2.4}" y="21.6" width="4.8" height="5.8" rx="2.4" fill="${eye}"/>`),
      open:pair(x => `<rect x="${x-2.4}" y="22.6" width="4.8" height="5.8" rx="2.4" fill="${eye}"/>`),
      side:pair(x => `<circle cx="${x+1.6}" cy="25.5" r="2.4" fill="${eye}"/>`),
      flat:pair(x => `<rect x="${x-3}" y="24.4" width="6" height="2.2" rx="1.1" fill="${eye}"/>`),
      cross:pair(x => `<path d="M${x-2} 23.5l4 4m0-4-4 4" stroke="${eye}" stroke-width="2" stroke-linecap="round"/>`),
      closed:pair(x => `<path d="M${x-2.6} 25.2q2.6 2.4 5.2 0" stroke="${eye}" stroke-width="2" fill="none" stroke-linecap="round"/>`),
      dots:pair(x => `<circle cx="${x}" cy="25.5" r="1.4" fill="${eye}"/>`),
      happy:pair(x => `<path d="M${x-2.6} 27q2.6-3.6 5.2 0" stroke="${eye}" stroke-width="2.2" fill="none" stroke-linecap="round"/>`)
    }[s.eyes];
    const top = role === 'coordinator'
      ? '<path d="M15.5 12.5 16.6 4.8l3.9 3.9L24 3.6l3.5 5.1 3.9-3.9 1.1 7.7Z" fill="#ffc531" stroke="#d99a00" stroke-width="1" stroke-linejoin="round"/>'
      : role === 'tool'
        ? `<path d="M24 12.5V9" stroke="${dark}" stroke-width="2.2"/><circle cx="24" cy="6" r="3.4" fill="none" stroke="${dark}" stroke-width="2.6" stroke-dasharray="2.1 1.5"/><circle cx="24" cy="6" r="1.3" fill="${dark}"/>`
        : `<path d="M24 12.5V7.2" stroke="${dark}" stroke-width="2.2" stroke-linecap="round"/><circle cx="24" cy="5.4" r="2.9" fill="${eye}" stroke="${dark}" stroke-width="1.2"/>`;
    const glyph = {
      clock:'<path d="M39 7.6v3.6l2.3 1.5" stroke="#fff" stroke-width="1.6" fill="none" stroke-linecap="round"/>',
      alert:'<rect x="38.1" y="6.6" width="1.8" height="4.8" rx=".9" fill="#fff"/><circle cx="39" cy="13.8" r="1.05" fill="#fff"/>',
      cross:'<path d="M36.7 8.7l4.6 4.6m0-4.6-4.6 4.6" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/>',
      sleep:'<path d="M36.8 8.4h4.4l-4.4 5.2h4.4" stroke="#fff" stroke-width="1.5" fill="none" stroke-linejoin="round"/>',
      check:'<path d="M36.1 11.1l2.1 2.1 3.8-4.2" stroke="#fff" stroke-width="1.8" fill="none" stroke-linecap="round" stroke-linejoin="round"/>',
      dots:'<circle cx="36.6" cy="11" r="1" fill="#fff"/><circle cx="39" cy="11" r="1" fill="#fff"/><circle cx="41.4" cy="11" r="1" fill="#fff"/>'
    }[s.badge];
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="${size}" height="${size}" aria-hidden="true">` +
      `<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${s.top}"/><stop offset="1" stop-color="${s.bottom}"/></linearGradient></defs>` +
      '<ellipse cx="24" cy="43.6" rx="11.5" ry="2.3" fill="#1e1c3c" opacity=".13"/>' + top +
      `<rect x="4.6" y="21" width="4.6" height="10" rx="2.3" fill="${dark}"/><rect x="38.8" y="21" width="4.6" height="10" rx="2.3" fill="${dark}"/>` +
      `<rect x="8" y="12" width="32" height="28" rx="10" fill="url(#${id})"/>` +
      '<rect x="8.8" y="12.8" width="30.4" height="8" rx="6" fill="#fff" opacity=".18"/>' +
      '<rect x="12" y="18" width="24" height="15.5" rx="7.6" fill="#1e1c3a"/>' + eyes +
      '<rect x="21" y="35.4" width="6" height="1.7" rx=".85" fill="#fff" opacity=".55"/>' +
      (glyph ? `<circle cx="39" cy="11" r="6.6" fill="${BADGE[s.badge]}" stroke="#fff" stroke-width="2"/>` + glyph : '') +
      '</svg>';
  }
  const glyph = (state, role) => robot(state, role, 18);
  const label = state => (LOOK[state] || LOOK.idle).label;

  // Robots are drawn from cached images, one per state, role and pixel size.
  const sprites = new Map(), listeners = new Set();
  function sprite(state, role, px) {
    const key = state + '|' + role + '|' + px;
    let image = sprites.get(key);
    if (!image) {
      image = new Image();
      image.onload = () => listeners.forEach(fn => fn());
      image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(robot(state, role, px));
      sprites.set(key, image);
    }
    return image.complete && image.naturalWidth ? image : null;
  }

  function create(canvas, tooltip, handlers) {
    const ctx = canvas.getContext('2d');
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let scene = {nodes:[], lanes:[], edges:[], messages:[]};
    let placed = null, key = '', width = 0, height = 0, frame = 0, hover = null, index = new Map();

    function measure() {
      const rect = canvas.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
      if (Math.round(rect.width) === width && Math.round(rect.height) === height) return;
      width = Math.round(rect.width);
      height = Math.round(rect.height);
      canvas.width = Math.max(1, Math.round(width * dpr));
      canvas.height = Math.max(1, Math.round(height * dpr));
      ctx.setTransform(dpr,0,0,dpr,0,0);
      key = '';
    }
    function place() {
      const counts = scene.lanes.map(l => l.count);
      const next = width + 'x' + height + ':' + counts.join(',');
      if (next !== key) { key = next; placed = Swarm.layout(counts,width,height); }
    }
    const size = () => Math.round(Math.max(16, Math.min(60, placed.cell * 0.7)));
    const point = id => placed.points[index.get(id)];

    function curve(a,b,bend) {
      const mx = (a[0]+b[0])/2, my = (a[1]+b[1])/2, dx = b[0]-a[0], dy = b[1]-a[1];
      return [mx - dy*bend, my + dx*bend];
    }
    const along = (a,c,b,t) => [(1-t)*(1-t)*a[0] + 2*(1-t)*t*c[0] + t*t*b[0], (1-t)*(1-t)*a[1] + 2*(1-t)*t*c[1] + t*t*b[1]];
    function fit(text,max) {
      if (ctx.measureText(text).width <= max) return text;
      while (text.length > 1 && ctx.measureText(text + '…').width > max) text = text.slice(0,-1);
      return text + '…';
    }
    function fallback(state,x,y,r) { // Shown for a moment until a robot image loads.
      ctx.fillStyle = (LOOK[state] || LOOK.idle).bottom;
      ctx.beginPath(); ctx.roundRect(x - r, y - r*0.8, r*2, r*1.7, r*0.6); ctx.fill();
    }

    function draw() {
      frame = 0;
      measure();
      if (!width || !height) return;
      place();
      ctx.clearRect(0,0,width,height);
      const {nodes, edges = [], messages = [], selected = null, filter = null, animate = false} = scene;
      const S = size(), half = S/2, labels = placed.cell >= 58, dpr = window.devicePixelRatio || 1;
      const now = performance.now();

      ctx.font = '600 11px -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = '#7d8296';
      scene.lanes.forEach((l,i) => {
        const lane = placed.lanes[i];
        if (!l.count) return;
        // Narrow lanes can borrow the gap beside them. Drop the count before truncating the name.
        const room = Math.max(lane.width + 22, 64), full = l.name + ' · ' + l.count;
        ctx.fillText(ctx.measureText(full).width <= room ? full : fit(l.name, room), lane.x + lane.width/2, 18);
      });

      const focus = selected != null && index.has(selected);
      for (const e of edges) {
        const a = point(e.from), b = point(e.to);
        if (!a || !b) continue;
        const involved = !focus || e.from === selected || e.to === selected;
        ctx.globalAlpha = involved ? 0.85 : 0.2;
        ctx.strokeStyle = EDGE[e.kind] || EDGE.parent;
        ctx.lineWidth = e.kind === 'peer' ? 2.4 : 1.6;
        ctx.setLineDash(e.kind === 'parent' ? [5,4] : []);
        const c = curve(a,b,0.12);
        ctx.beginPath(); ctx.moveTo(a[0],a[1]); ctx.quadraticCurveTo(c[0],c[1],b[0],b[1]); ctx.stroke();
      }
      ctx.setLineDash([]);

      for (const m of messages) {
        const a = point(m.from), b = point(m.to);
        if (!a || !b) continue;
        const involved = !focus || m.from === selected || m.to === selected;
        const color = MESSAGE[m.kind] || MESSAGE.request;
        const c = curve(a,b,0.18);
        ctx.globalAlpha = involved ? 0.28 : 0.05;
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.moveTo(a[0],a[1]); ctx.quadraticCurveTo(c[0],c[1],b[0],b[1]); ctx.stroke();
        ctx.globalAlpha = involved ? 1 : 0.15;
        ctx.fillStyle = color;
        const t = motion.matches ? 0.62 : Math.min(1, Math.max(0, m.progress));
        const [px,py] = along(a,c,b,t);
        if (motion.matches) {
          const [qx,qy] = along(a,c,b,t - 0.06), angle = Math.atan2(py-qy, px-qx);
          ctx.beginPath();
          ctx.moveTo(px + 5*Math.cos(angle), py + 5*Math.sin(angle));
          ctx.lineTo(px + 5*Math.cos(angle+2.5), py + 5*Math.sin(angle+2.5));
          ctx.lineTo(px + 5*Math.cos(angle-2.5), py + 5*Math.sin(angle-2.5));
          ctx.fill();
        } else { ctx.beginPath(); ctx.arc(px,py,Math.max(2.4, Math.min(3.6, S*0.07)),0,Math.PI*2); ctx.fill(); }
      }

      nodes.forEach((n,i) => {
        const [x,y] = placed.points[i];
        const dim = (filter && n.state !== filter) || n.match === false;
        const alpha = dim ? 0.22 : 1;
        if (n.halo) {
          ctx.globalAlpha = alpha;
          ctx.strokeStyle = '#dd5a2a'; ctx.lineWidth = 2; ctx.setLineDash([4,3]);
          ctx.beginPath(); ctx.roundRect(x - half - 6, y - half - 6, S + 12, S + 12, S*0.3); ctx.stroke();
          ctx.setLineDash([]);
        }
        if (n.state === 'working' && animate && !motion.matches && !dim) { // A soft glow on the antenna.
          const pulse = 0.5 + 0.5 * Math.sin(now / 260 + i);
          ctx.globalAlpha = 0.18 + 0.22 * pulse;
          ctx.fillStyle = '#8ff2ff';
          ctx.beginPath(); ctx.arc(x, y - S*0.39, S*(0.1 + 0.05*pulse), 0, Math.PI*2); ctx.fill();
        }
        if (n.ring > 0.01) { // CPU use as an arc under the robot.
          ctx.globalAlpha = dim ? 0.15 : 0.6;
          ctx.strokeStyle = '#6545e8'; ctx.lineWidth = 2.5; ctx.lineCap = 'round';
          const span = Math.PI * 0.8, start = Math.PI/2 + span/2;
          ctx.beginPath(); ctx.arc(x, y - S*0.02, half + 3, start, start - span*Math.min(1,n.ring), true); ctx.stroke();
          ctx.lineCap = 'butt';
        }
        ctx.globalAlpha = alpha;
        const image = sprite(n.state, n.role || 'worker', Math.round(S * dpr));
        if (image) ctx.drawImage(image, x - half, y - half, S, S);
        else fallback(n.state, x, y, half*0.7);
        if (n.badge && S >= 22) {
          const label = n.badge > 99 ? '99+' : String(n.badge), bx = x - half*0.78, by = y - half*0.6;
          ctx.font = '700 9.5px -apple-system, sans-serif';
          const w = Math.max(15, ctx.measureText(label).width + 7);
          ctx.fillStyle = '#191a29';
          ctx.beginPath(); ctx.roundRect(bx - w/2, by - 7.5, w, 15, 7.5); ctx.fill();
          ctx.fillStyle = '#fff'; ctx.textBaseline = 'middle'; ctx.fillText(label,bx,by + 0.5);
          ctx.textBaseline = 'alphabetic';
        }
        if (n.id === selected || n.id === hover) {
          ctx.globalAlpha = 1;
          ctx.strokeStyle = n.id === selected ? '#191a29' : '#8b7ff0';
          ctx.lineWidth = n.id === selected ? 2.2 : 1.6;
          ctx.beginPath(); ctx.roundRect(x - half - 4, y - half - 3, S + 8, S + 6, S*0.28); ctx.stroke();
        }
        if (labels || n.id === selected) {
          ctx.globalAlpha = dim ? 0.3 : 1;
          ctx.font = '550 11px -apple-system, sans-serif';
          const text = fit(n.short || n.label, Math.max(placed.cell - 6, 84));
          const below = y + half + 13;
          if (!labels) { // A selected robot in a dense grid gets a readable chip.
            const tw = ctx.measureText(text).width;
            ctx.fillStyle = '#ffffffee';
            ctx.beginPath(); ctx.roundRect(x - tw/2 - 5, below - 11, tw + 10, 15, 5); ctx.fill();
          }
          ctx.fillStyle = '#3e4356';
          ctx.fillText(text,x,below);
        }
      });
      ctx.globalAlpha = 1;
      if (animate && !motion.matches) redraw();
    }
    const redraw = () => { if (!frame) frame = requestAnimationFrame(draw); };
    listeners.add(redraw);

    function hit(event) {
      if (!placed) return null;
      const rect = canvas.getBoundingClientRect();
      const x = event.clientX - rect.left, y = event.clientY - rect.top;
      const reach = Math.max(size() * 0.6, placed.cell * 0.45);
      let best = null, distance = Infinity;
      scene.nodes.forEach((n,i) => {
        const p = placed.points[i];
        const d = p ? Math.hypot(p[0]-x, p[1]-y) : Infinity;
        if (d < distance) { distance = d; best = n; }
      });
      return distance <= reach ? best : null;
    }
    function tip(node,event) {
      if (!node) { tooltip.hidden = true; return; }
      tooltip.replaceChildren();
      const title = document.createElement('strong');
      title.textContent = node.label;
      const detail = document.createElement('span');
      detail.textContent = node.sub || '';
      tooltip.append(title,detail);
      tooltip.hidden = false;
      const box = canvas.getBoundingClientRect();
      const x = event.clientX - box.left + 14, y = event.clientY - box.top + 14;
      tooltip.style.left = Math.max(4, Math.min(x, box.width - tooltip.offsetWidth - 8)) + 'px';
      tooltip.style.top = (y + tooltip.offsetHeight > box.height ? y - tooltip.offsetHeight - 22 : y) + 'px';
    }
    canvas.addEventListener('pointermove', event => {
      const node = hit(event);
      if ((node?.id ?? null) !== hover) { hover = node?.id ?? null; redraw(); }
      canvas.style.cursor = node ? 'pointer' : 'default';
      tip(node,event);
    });
    canvas.addEventListener('pointerleave', () => { hover = null; tooltip.hidden = true; redraw(); });
    canvas.addEventListener('click', event => handlers.onSelect?.(hit(event)?.id ?? null));
    canvas.addEventListener('dblclick', event => { const node = hit(event); if (node) handlers.onOpen?.(node.id); });
    canvas.addEventListener('keydown', event => {
      const list = scene.nodes;
      if (!list.length) return;
      const at = index.has(scene.selected) ? index.get(scene.selected) : -1;
      const rows = placed ? Math.max(1, Math.floor((height - 54) / placed.cell)) : 1;
      const moves = {ArrowRight:rows, ArrowLeft:-rows, ArrowDown:1, ArrowUp:-1, Home:-Infinity, End:Infinity};
      if (event.key in moves) {
        event.preventDefault();
        const step = moves[event.key];
        const next = at < 0 ? 0 : Math.max(0, Math.min(list.length - 1, at + step));
        handlers.onSelect?.(list[step === -Infinity ? 0 : step === Infinity ? list.length - 1 : next].id);
      } else if ((event.key === 'Enter' || event.key === ' ') && at >= 0) {
        event.preventDefault();
        handlers.onOpen?.(list[at].id);
      } else if (event.key === 'Escape' && at >= 0) {
        event.preventDefault();
        handlers.onSelect?.(null);
      }
    });
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(redraw).observe(canvas);
    motion.addEventListener?.('change', redraw);

    return {
      setScene(next) {
        scene = next;
        index = new Map(next.nodes.map((n,i) => [n.id,i]));
        redraw();
      },
      redraw
    };
  }
  return {create, robot, glyph, label, LOOK};
})();
if (typeof module !== 'undefined') module.exports = GraphCanvas;
