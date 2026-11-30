/* Runs in the PAGE world at document_start. Records JSON responses and write
   requests, then hands them to the isolated-world toolkit. Nothing is modified.
   Same technique as Madigan's hook.js, minus the redistricting injector. */
(function () {
  if (window.__pptHooked) return;
  window.__pptHooked = true;
  const MAX_CHARS = 20e6;

  function post(url, method, status, text, via) {
    try {
      if (!text || text.length > MAX_CHARS) return;
      let i = 0;
      while (i < text.length && /\s|\uFEFF/.test(text[i])) i++;
      const ch = text[i];
      if (ch !== '{' && ch !== '[') return;
      const json = JSON.parse(text);
      window.postMessage({ __ppt: 'capture', capture: { url: String(url), method: method || 'GET', status, via, size: text.length, ts: Date.now(), json } }, '*');
    } catch (e) { /* not JSON */ }
  }

  function describeBody(b) {
    try {
      if (b == null) return null;
      if (typeof b === 'string') return b;
      if (b instanceof URLSearchParams) return b.toString();
      if (typeof FormData !== 'undefined' && b instanceof FormData) {
        const o = [];
        b.forEach((v, k) => o.push(k + '=' + (typeof v === 'string' ? v : '[file]')));
        return 'FormData: ' + o.join('&');
      }
      if (b instanceof ArrayBuffer || ArrayBuffer.isView(b)) return '[binary ' + b.byteLength + ' bytes]';
      return String(b);
    } catch (e) { return '[unreadable body]'; }
  }

  function note(url, method, body, headers, via) {
    try {
      const t = describeBody(body);
      window.postMessage({ __ppt: 'request', req: { url: String(url), method: String(method || 'GET').toUpperCase(), via, ts: Date.now(), bodyLen: t ? t.length : 0, body: t ? t.slice(0, 1500) : null, headerNames: headers || [] } }, '*');
    } catch (e) {}
  }

  const of = window.fetch;
  if (of) {
    window.fetch = function (input, init) {
      const url = (input && input.url) || input;
      const method = (init && init.method) || (input && input.method) || 'GET';
      try {
        let hn = [];
        const hh = init && init.headers;
        if (hh) hn = typeof Headers !== 'undefined' && hh instanceof Headers ? Array.from(hh.keys()) : Object.keys(hh);
        note(url, method, init && init.body, hn, 'fetch');
      } catch (e) {}
      const p = of.apply(this, arguments);
      p.then(res => { try { res.clone().text().then(t => post(res.url || url, method, res.status, t, 'fetch')); } catch (e) {} }).catch(() => {});
      return p;
    };
  }

  const oo = XMLHttpRequest.prototype.open;
  const os = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (m, u) { this.__ppt = { m, u }; return oo.apply(this, arguments); };
  XMLHttpRequest.prototype.send = function (body) {
    try { note(this.__ppt && this.__ppt.u, this.__ppt && this.__ppt.m, body, [], 'xhr'); } catch (e) {}
    this.addEventListener('load', () => {
      try {
        const t = this.responseType === '' || this.responseType === 'text' ? this.responseText
          : (this.responseType === 'json' && this.response != null ? JSON.stringify(this.response) : null);
        post(this.responseURL || (this.__ppt && this.__ppt.u), this.__ppt && this.__ppt.m, this.status, t, 'xhr');
      } catch (e) {}
    });
    return os.call(this, body);
  };

  /* Read the page's own JS globals on request (chamber tables keep their rows there). */
  window.addEventListener('message', ev => {
    if (ev.source !== window || !ev.data) return;
    if (ev.data.__ppt !== 'read-globals') return;
    const want = ev.data.keys || [];
    const out = {};
    for (const k of want) {
      try {
        const v = window[k];
        out[k] = v == null ? null : JSON.parse(JSON.stringify(v));
      } catch (e) { out[k] = null; }
    }
    window.postMessage({ __ppt: 'globals', id: ev.data.id, values: out }, '*');
  });
})();
