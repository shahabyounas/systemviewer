'use strict';

// In a browser, talk to the System Viewer app on this Mac over its local
// server. The app opens the page with a per-launch key in the address
// fragment. The key is kept for this site only and sent with each request.
// In the app window this file does nothing.
const BrowserBridge = (() => {
  if (window.webkit?.messageHandlers?.viewer || !/^https?:$/.test(location.protocol)) return null;
  document.documentElement.classList.add('in-browser');
  const KEY = 'systemviewer.key';
  const store = {
    get() { try { return localStorage.getItem(KEY); } catch { return null; } },
    set(value) { try { localStorage.setItem(KEY, value); } catch { /* Private mode keeps the key in memory only. */ } }
  };
  const found = location.hash.match(/(?:^#|&)token=([0-9a-f]{64})(?:&|$)/);
  if (found) {
    store.set(found[1]);
    history.replaceState(null, '', location.pathname + location.search); // Remove the key from the address bar.
  }
  let token = found?.[1] || store.get();
  return {
    postMessage: async body => {
      if (!token) throw new Error('Open this page from System Viewer: choose System Viewer → Open in Browser.');
      let response;
      try {
        response = await fetch('/api', {method:'POST', cache:'no-store', credentials:'omit',
          headers:{'Content-Type':'application/json', 'X-Viewer-Token':token}, body:JSON.stringify({body})});
      } catch {
        throw new Error('System Viewer is not running. Open the app, then choose Open in Browser.');
      }
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data.error) throw new Error(data.error || 'System Viewer could not answer this request.');
      return data.result;
    }
  };
})();
if (typeof module !== 'undefined') module.exports = BrowserBridge;
