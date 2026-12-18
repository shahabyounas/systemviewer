const Metrics = (() => {
  const GB = 1024 ** 3;
  const gb = n => (n / GB).toFixed(2).replace(/\.?0+$/, '') + ' GB';
  const bytes = n => n >= GB ? gb(n) : n >= 1024 ** 2
    ? (n / 1024 ** 2).toFixed(1) + ' MB' : Math.round(n / 1024) + ' KB';
  const pct = n => n == null ? '—' : n.toFixed(1) + '%';

  function uptime(s) {
    const d = Math.floor(s / 86400), h = Math.floor(s / 3600) % 24, m = Math.floor(s / 60) % 60;
    return (d ? d + 'd ' : '') + h + 'h ' + m + 'm';
  }

  function memoryBlocks(memory, total, count) {
    const result = [];
    let end = 0;
    for (const kind of ['apps', 'wired', 'compressed', 'available']) {
      end += memory[kind];
      while (result.length < Math.round(count * end / total)) result.push(kind);
    }
    return result;
  }

  function applications(processes) {
    const apps = new Map();
    for (const p of processes) {
      if (!p.app) continue;
      if (!apps.has(p.app)) apps.set(p.app, { name: p.app, app: p.app, count: 0, pid: p.pid, cpu: null, memory: 0 });
      const row = apps.get(p.app);
      row.count++;
      row.memory += p.memory;
      if (p.cpu != null) row.cpu += p.cpu;
      if (p.name === p.app) row.pid = p.pid;
    }
    return [...apps.values()];
  }

  function ranked(processes, { apps, query, sort, desc, limit, bundle }) {
    const all = apps ? applications(processes) : processes;
    const needle = query.trim().toLowerCase();
    const rows = all.filter(p => bundle ? p.app === bundle : !needle || p.name.toLowerCase().includes(needle) ||
      (!apps && (String(p.pid).includes(needle) || p.app?.toLowerCase().includes(needle))));
    const key = sort === 'id' ? (apps ? 'count' : 'pid') : sort;
    rows.sort((a, b) => {
      if (a[key] == null || b[key] == null) return (a[key] == null) - (b[key] == null);
      const diff = key === 'name' ? a.name.localeCompare(b.name) : a[key] - b[key];
      return (desc ? -diff : diff) || a.pid - b.pid;
    });
    const n = limit === 'percent' ? Math.ceil(rows.length / 10) : limit === 'all' ? rows.length : 10;
    return rows.slice(0, n);
  }

  return { gb, bytes, pct, uptime, memoryBlocks, ranked };
})();

if (typeof module !== 'undefined') module.exports = Metrics;
