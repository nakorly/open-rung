/* Open Rung: finds the free, legal copy of a research paper.

   Everything runs in the visitor's browser. It asks open scholarly indexes (OpenAlex,
   Semantic Scholar, Europe PMC, Crossref) what they know and shows the copies that authors,
   universities and publishers have made free. It never fetches or unlocks a paywalled page. */
(function () {
  'use strict';

  var OPENALEX = 'https://api.openalex.org/works';
  var WORK_FIELDS = 'id,doi,title,publication_year,open_access,is_retracted,locations,authorships';
  var $ = function (id) { return document.getElementById(id); };

  /* ---------- small helpers ---------- */

  function el(tag, attrs) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (attrs[k] == null || attrs[k] === false) return;
      if (k === 'text') n.textContent = attrs[k];
      else if (k === 'class') n.className = attrs[k];
      else n.setAttribute(k, attrs[k]);
    });
    for (var i = 2; i < arguments.length; i++) {
      if (arguments[i] == null || arguments[i] === false) continue;
      n.appendChild(typeof arguments[i] === 'string' ? document.createTextNode(arguments[i]) : arguments[i]);
    }
    return n;
  }
  function out(href, label, cls) { return el('a', { href: href, class: cls || 'btn', target: '_blank', rel: 'noopener noreferrer', text: label }); }
  function plain(html) { return new DOMParser().parseFromString(html || '', 'text/html').body.textContent.replace(/\s+/g, ' ').trim(); }
  function norm(s) { return plain(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim(); }
  function hostOf(u) { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return ''; } }

  /* Answers null when there is no such record. Throws when the index could not be asked. */
  async function ask(url) {
    var stop = new AbortController();
    var timer = setTimeout(function () { stop.abort(); }, 15000);
    try {
      var r = await fetch(url, { signal: stop.signal });
      if (r.status === 404) return null;
      if (!r.ok) throw new Error('status ' + r.status);
      return await r.json();
    } finally { clearTimeout(timer); }
  }
  /* Crossref now and then drops a request that works a moment later. */
  function twice(job) {
    return job().catch(function () {
      return new Promise(function (r) { setTimeout(r, 1200); }).then(job);
    });
  }
  function quiet(promise) { return promise.catch(function () { return undefined; }); }

  /* ---------- what did they paste? ---------- */

  function tidyDoi(raw) {
    var d = raw;
    try { d = decodeURIComponent(raw); } catch (e) { /* keep it */ }
    d = (d.match(/10\.\d{4,9}\/[^\s"<>?#]+/) || [''])[0];
    return d.replace(/\/(full|abstract|pdf|epdf|meta|html|fulltext|summary)$/i, '').replace(/(\.full)?\.pdf$/i, '').replace(/[).,;\]]+$/, '')
      .replace(/^(10\.(?:1101|64898)\/.+?)v\d+(?:\.full.*)?$/i, '$1');   // bioRxiv and medRxiv add a version
  }

  function readInput(raw) {
    var s = (raw || '').trim();
    if (!s) return null;
    var arxiv = s.match(/arxiv(?:\.org\/(?:abs|pdf|html)\/|:\s*)(\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Z]{2})?\/\d{7})/i);
    if (arxiv) return { kind: 'doi', doi: '10.48550/arXiv.' + arxiv[1], arxiv: arxiv[1] };
    var doi = tidyDoi(s);
    if (doi) return { kind: 'doi', doi: doi };
    var m = s.match(/pubmed(?:\.ncbi\.nlm\.nih\.gov)?\/(\d{4,9})/i) || s.match(/^pmid:?\s*(\d{4,9})$/i);
    if (m) return { kind: 'pmid', id: m[1] };
    m = s.match(/(?:^|\/)(PMC\d{4,9})/i);
    if (m) return { kind: 'pmcid', id: m[1].toUpperCase() };
    m = s.match(/sciencedirect\.com\/.*\/pii\/([A-Z0-9]+)/i);
    if (m) return { kind: 'pii', id: m[1] };
    m = s.match(/nature\.com\/articles\/([a-z0-9-]+)/i);
    if (m) return { kind: 'doi', doi: '10.1038/' + m[1] };
    /* Sites whose addresses hold the last part of the DOI. */
    m = s.match(/jstor\.org\/stable\/(?:pdf\/)?(\d+)/i);
    if (m) return { kind: 'doi', doi: '10.2307/' + m[1] };
    m = s.match(/ssrn\.com\/.*abstract(?:_id)?=(\d+)/i);
    if (m) return { kind: 'doi', doi: '10.2139/ssrn.' + m[1] };
    m = s.match(/aclanthology\.org\/([A-Z]\d\d-\d{4}|\d{4}\.[a-z0-9_]+-[a-z0-9]+\.\d+)/i);
    if (m) return { kind: 'doi', doi: '10.18653/v1/' + m[1] };
    if (/^(https?:\/\/|www\.)\S+$/i.test(s)) return { kind: 'link' };
    return s.length >= 8 ? { kind: 'title', text: s } : null;
  }

  /* ---------- asking the indexes ---------- */

  function work(id) { return ask(OPENALEX + '/' + id + '?select=' + WORK_FIELDS); }

  /* ScienceDirect addresses carry the publisher's item number, not the DOI. Crossref can look
     it up but is slow. For many journals the DOI is the same number with punctuation, so try
     that at the same time and take whichever is confirmed first. */
  async function fromPii(id) {
    var tries = [twice(function () { return ask('https://api.crossref.org/works?rows=1&select=DOI&filter=alternative-id:' + id); }).then(function (c) {
      return c && c.message.items[0] ? c.message.items[0].DOI : null;
    })];
    var m = id.match(/^S(\d{4})(\d{3}[\dX])(\d{2})(\d{5})([\dX])$/i);
    if (m) {
      var guess = '10.1016/S' + m[1] + '-' + m[2] + '(' + m[3] + ')' + m[4] + '-' + m[5];
      tries.push(work('doi:' + guess).then(function (w) { return w ? guess : null; }));
    }
    var asked = false;   // did anyone answer at all?
    try {
      return await Promise.any(tries.map(function (t) {
        return t.then(function (d) { asked = true; if (!d) throw new Error('unknown'); return d; });
      }));
    } catch (e) {
      if (!asked) throw e;
      return null;
    }
  }

  /* A comma or bar would be read as filter syntax. */
  function searchable(title) { return encodeURIComponent(norm(title).slice(0, 220)); }

  function copiesFrom(w, s2, epmc) {
    var list = [];
    function add(url, pdf, where) {
      if (!/^https?:/i.test(url || '')) return;
      url = url.replace(/^http:/i, 'https:');
      var key = url.replace(/^https:\/\/(www\.)?/i, '').replace(/\/$/, '').toLowerCase();
      if (list.some(function (c) { return c.key === key; })) return;
      where = String(where || hostOf(url)).replace(/\s*\([^)]*\)\s*$/, '');
      if (list.some(function (c) { return c.where === where && c.pdf === !!pdf; })) return;   // one button per place
      list.push({ key: key, url: url, pdf: !!pdf, where: where });
    }
    ((w && w.locations) || []).forEach(function (l) {
      if (!l.is_oa) return;
      var name = l.source && l.source.display_name;
      if (l.pdf_url) add(l.pdf_url, true, name);
      else add(l.landing_page_url, false, name);
    });
    var hits = epmc && epmc.resultList && epmc.resultList.result;
    ((hits && hits[0] && hits[0].fullTextUrlList && hits[0].fullTextUrlList.fullTextUrl) || []).forEach(function (f) {
      if ((f.availabilityCode === 'OA' || f.availabilityCode === 'F') && f.documentStyle !== 'doi') add(f.url, f.documentStyle === 'pdf', f.site === 'PubMedCentral' ? 'PubMed Central' : 'Europe PMC');
    });
    /* Semantic Scholar sometimes answers with the plain DOI, which proves nothing. */
    var pdf = s2 && s2.openAccessPdf && s2.openAccessPdf.url;
    if (pdf && !/(^|\.)doi\.org$/i.test(hostOf(pdf))) add(pdf, true);
    return list.sort(function (a, b) { return (b.pdf ? 1 : 0) - (a.pdf ? 1 : 0); });
  }

  function authorIds(w) { return ((w && w.authorships) || []).map(function (a) { return a.author && a.author.id; }).filter(Boolean); }
  function authorNames(w) { return ((w && w.authorships) || []).map(function (a) { return a.author && a.author.display_name; }).filter(Boolean); }

  /* Free works by the same authors that match the title: the same paper under another record
     counts as a copy, the rest are offered as related reading. */
  async function neighbours(w) {
    var ids = authorIds(w).slice(0, 5).map(function (x) { return x.split('/').pop(); });
    if (!ids.length || !w.title) return { same: [], related: [] };
    var found = await quiet(ask(OPENALEX + '?filter=is_oa:true,authorships.author.id:' + ids.join('%7C') + '&search=' + searchable(w.title) + '&per-page=12&select=' + WORK_FIELDS));
    var same = [], related = [];
    ((found && found.results) || []).forEach(function (x) {
      if (x.id === w.id || !x.title) return;
      if (norm(x.title) === norm(w.title)) same.push(x);
      else if (!related.some(function (r) { return norm(r.title) === norm(x.title); })) related.push(x);
    });
    return { same: same, related: related.slice(0, 4) };
  }

  async function byDoi(doi, arxivId) {
    var id = encodeURIComponent(doi).replace(/%2F/gi, '/');
    var failed = false;
    var got = await Promise.all([
      work('doi:' + id).catch(function () { failed = true; return null; }),
      quiet(ask('https://api.semanticscholar.org/graph/v1/paper/DOI:' + id + '?fields=title,year,openAccessPdf,authors')),
      quiet(ask('https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=' + encodeURIComponent('DOI:"' + doi + '"') + '&format=json&resultType=core&pageSize=1'))
    ]);
    var w = got[0], s2 = got[1];
    var paper = {
      doi: doi,
      retracted: !!(w && w.is_retracted),
      title: plain((w && w.title) || (s2 && s2.title) || ''),
      year: (w && w.publication_year) || (s2 && s2.year) || '',
      authors: w ? authorNames(w) : ((s2 && s2.authors) || []).map(function (a) { return a.name; }),
      copies: copiesFrom(w, s2, got[2]), related: [], failed: false
    };
    if (arxivId) {
      paper.copies = paper.copies.filter(function (c) { return hostOf(c.url) !== 'arxiv.org'; });
      paper.copies.unshift({ url: 'https://arxiv.org/pdf/' + arxivId, pdf: true, where: 'arXiv' });
    }
    if (!paper.copies.length && w) {
      var near = await neighbours(w);
      near.same.forEach(function (x) { paper.copies = paper.copies.concat(copiesFrom(x)); });
      paper.related = near.related;
    }
    paper.failed = failed && !paper.copies.length;
    paper.known = !!(paper.title || arxivId);
    return paper;
  }

  /* ---------- showing it ---------- */

  function show() {
    var box = $('answer');
    box.textContent = '';
    for (var i = 0; i < arguments.length; i++) if (arguments[i]) box.appendChild(arguments[i]);
    box.hidden = false;
  }
  function cite(p) {
    var a = p.authors.slice(0, 3).join(', ') + (p.authors.length > 3 ? ' and ' + (p.authors.length - 3) + ' more' : '');
    return [a, p.year].filter(Boolean).join(' · ');
  }
  function note(heading, text) {
    show(el('div', { class: 'card' }, el('h2', { text: heading }), el('p', { class: 'soft', text: text })));
  }

  function copyButton(label, text) {
    var b = el('button', { class: 'btn', type: 'button', text: label });
    b.addEventListener('click', function () {
      function done(ok) { b.textContent = ok ? 'Copied' : 'Could not copy'; setTimeout(function () { b.textContent = label; }, 1600); }
      try { navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(false); }); } catch (e) { done(false); }
    });
    return b;
  }

  /* doi.org writes the reference itself, whichever agency registered the paper. */
  function citeButton(doi) {
    var label = 'Copy citation';
    var b = el('button', { class: 'btn', type: 'button', text: label });
    b.addEventListener('click', async function () {
      b.disabled = true;
      b.textContent = 'Getting it…';
      var ok = false;
      try {
        var text = await twice(async function () {
          var r = await fetch('https://doi.org/' + encodeURIComponent(doi).replace(/%2F/gi, '/'), { headers: { Accept: 'text/x-bibliography; style=apa' }, signal: AbortSignal.timeout(10000) });
          if (!r.ok) throw new Error('status ' + r.status);
          return plain(await r.text());
        });
        if (text) { await navigator.clipboard.writeText(text); ok = true; }
      } catch (e) { /* said below */ }
      b.disabled = false;
      b.textContent = ok ? 'Citation copied (APA)' : 'Could not get it';
      setTimeout(function () { b.textContent = label; }, 2200);
    });
    return b;
  }

  function wrongLink(p) {
    var where = 'https://github.com/nakorly/open-rung/issues/new?title=' + encodeURIComponent('Wrong answer for ' + p.doi) + '&body=' + encodeURIComponent('What did it get wrong? If you know of a free, legal copy, paste its link.\n\n');
    return el('p', { class: 'soft small' }, 'Is this wrong? ', out(where, 'Report it on GitHub', 'plainlink'), '.');
  }

  function letter(p) {
    return 'Dear ' + (p.authors[0] || 'author') + ',\n\nI would like to read your paper “' + p.title + '”' + (p.year ? ' (' + p.year + ')' : '') +
      ', but I do not have access to it. Would you be able to send me a copy?\n\nhttps://doi.org/' + p.doi + '\n\nThank you,\n';
  }

  function relatedList(list) {
    if (!list.length) return null;
    var ul = el('ul', { class: 'related' });
    list.forEach(function (x) {
      var c = copiesFrom(x)[0];
      if (!c) return;
      ul.appendChild(el('li', {}, out(c.url, plain(x.title), 'plainlink'), el('span', { class: 'soft', text: [x.publication_year, c.where].filter(Boolean).join(' · ') })));
    });
    return ul.children.length ? el('section', { class: 'card' }, el('h3', { text: 'Free to read, by the same authors' }), ul) : null;
  }

  function showPaper(p) {
    var head = [el('p', { class: 'tagline' }, 'DOI ' + p.doi), el('h2', { class: 'title', text: p.title || 'Untitled paper' }), el('p', { class: 'soft', text: cite(p) })];
    var card = el('article', { class: 'card' });
    var acts = el('div', { class: 'acts' });
    if (p.retracted) card.appendChild(el('p', { class: 'warnbox', text: 'This paper has been retracted. Check why before you rely on it.' }));

    if (p.copies.length) {
      card.appendChild(el('p', { class: 'verdict yes', text: p.copies.length === 1 ? 'Free copy found' : p.copies.length + ' free copies found' }));
      head.forEach(function (n) { card.appendChild(n); });
      p.copies.slice(0, 5).forEach(function (c, i) {
        acts.appendChild(out(c.url, (c.pdf ? 'PDF' : 'Read') + ' at ' + c.where + ' ↗', i ? 'btn' : 'btn go'));
      });
      if (/^10\./.test(p.doi)) acts.appendChild(citeButton(p.doi));
      card.appendChild(acts);
      card.appendChild(el('p', { class: 'soft small', text: 'Listed as free by open scholarly indexes. They are occasionally wrong, so if one asks you to pay, try the next.' }));
      card.appendChild(wrongLink(p));
      show(card);
      return;
    }
    if (p.failed) { note('The main index did not answer', 'OpenAlex is busy or unreachable, so there is no way to tell whether a free copy exists. Try again in a minute.'); return; }
    if (!p.known) { note('No paper has that DOI', 'Check it for a typo, or paste the paper’s title instead.'); return; }

    card.appendChild(el('p', { class: 'verdict no', text: 'No free copy listed' }));
    head.forEach(function (n) { card.appendChild(n); });
    card.appendChild(el('p', { text: 'None of the indexes knows a free, legal copy. These usually work:' }));
    var ways = el('ol', { class: 'ways' },
      el('li', {}, el('b', { text: 'Ask the author. ' }), 'Authors can usually send a copy to someone who asks, and many are glad to.'),
      el('li', {}, el('b', { text: 'Look for an author’s own copy. ' }), 'On Google Scholar, open “All versions” under the paper.'),
      el('li', {}, el('b', { text: 'Ask your library. ' }), 'Public and university libraries can often get a paper for you at no charge.'));
    card.appendChild(ways);
    acts.appendChild(copyButton('Copy an email to the author', letter(p)));
    acts.appendChild(out('https://scholar.google.com/scholar?q=' + encodeURIComponent('"' + p.title + '"'), 'Google Scholar ↗'));
    acts.appendChild(out('https://doi.org/' + p.doi, 'Publisher’s page ↗'));
    acts.appendChild(citeButton(p.doi));
    card.appendChild(acts);
    card.appendChild(wrongLink(p));
    show(card, relatedList(p.related));
  }

  function showChoices(list) {
    var ul = el('ul', { class: 'choices' });
    list.forEach(function (w) {
      var b = el('button', { type: 'button', class: 'choice' },
        el('b', { text: plain(w.title) }),
        el('span', { class: 'soft', text: [authorNames(w).slice(0, 2).join(', '), w.publication_year, w.open_access && w.open_access.is_oa ? 'free copy listed' : ''].filter(Boolean).join(' · ') }));
      b.addEventListener('click', function () { $('q').value = w.doi; go(); });
      ul.appendChild(el('li', {}, b));
    });
    show(el('div', { class: 'card' }, el('h2', { text: 'Which one is it?' }), ul));
  }

  /* ---------- running a search ---------- */

  var turn = 0;

  async function find(raw) {
    var q = readInput(raw);
    if (!q) return note('Paste a bit more', 'A DOI, a link to the paper, or its title.');
    if (q.kind === 'link') return note('That link has no paper number in it', 'Paste the paper’s title or its DOI instead. The DOI starts with 10. and is usually near the top of the page. The “Free copy?” button below can also read it from the page for you.');

    if (q.kind === 'pii') {
      var doi = await fromPii(q.id);
      if (!doi) return note('That ScienceDirect page isn’t in the index', 'Paste the paper’s title or DOI instead.');
      q = { kind: 'doi', doi: doi };
    }
    if (q.kind === 'pmid' || q.kind === 'pmcid') {
      var w = await work(q.kind + ':' + q.id);
      if (!w || !w.doi) {
        if (q.kind === 'pmcid') return showPaper({ doi: q.id, title: (w && plain(w.title)) || q.id, authors: authorNames(w), year: '', related: [], copies: [{ url: 'https://pmc.ncbi.nlm.nih.gov/articles/' + q.id + '/', pdf: false, where: 'PubMed Central' }] });
        return note('No paper has that number', 'Paste the title or DOI instead.');
      }
      q = { kind: 'doi', doi: tidyDoi(w.doi) };
    }
    if (q.kind === 'title') {
      var found = await ask(OPENALEX + '?search=' + searchable(q.text) + '&per-page=8&select=' + WORK_FIELDS);
      var list = ((found && found.results) || []).filter(function (x) { return x.doi && x.title; });
      var exact = list.filter(function (x) { return norm(x.title) === norm(q.text); });
      if (exact.length === 1) q = { kind: 'doi', doi: tidyDoi(exact[0].doi) };
      else if (list.length) return function () { showChoices((exact.length ? exact : list).slice(0, 6)); };
      else return note('Nothing matches that title', 'Check the spelling, or paste the DOI.');
    }
    var paper = await byDoi(q.doi, q.arxiv);
    return function () { showPaper(paper); };
  }

  async function go() {
    var raw = $('q').value;
    var mine = ++turn;
    var btn = $('go');
    btn.disabled = true;
    btn.textContent = 'Looking…';
    $('answer').hidden = true;
    var slow = setTimeout(function () { if (mine === turn) btn.textContent = 'Still looking…'; }, 4000);
    var render = null;
    try { render = await find(raw); }
    catch (e) { if (mine === turn) note('The index did not answer', 'It may be busy, or you may be offline. Try again in a minute.'); }
    clearTimeout(slow);
    if (mine !== turn) return;   // a newer search took over
    btn.disabled = false;
    btn.textContent = 'Find it';
    if (typeof render === 'function') render();
    try { history.replaceState(null, '', raw.trim() ? '?q=' + encodeURIComponent(raw.trim()) : location.pathname); } catch (e) { /* file:// */ }
  }

  $('ask').addEventListener('submit', function (e) { e.preventDefault(); go(); });
  $('q').addEventListener('input', function () {
    if (!$('go').disabled) return;
    turn++;   // editing the box abandons the search in flight
    $('go').disabled = false;
    $('go').textContent = 'Find it';
  });
  Array.prototype.forEach.call(document.querySelectorAll('[data-try]'), function (b) {
    b.addEventListener('click', function () { $('q').value = b.getAttribute('data-try'); go(); });
  });
  /* The bookmark: the DOI the page declares, else one in its address, else the first one it shows. */
  $('bm').setAttribute('href', 'javascript:' + encodeURIComponent('(function(){var r=/10\\.\\d{4,9}\\/[^\\s"<>?#]+/,m=document.querySelector(\'meta[name="citation_doi" i],meta[name="prism.doi" i],meta[name="dc.identifier" i][content*="10."]\'),u=location.href,t=document.body.innerText.match(r);window.open(' +
    JSON.stringify(location.href.split(/[?#]/)[0] + '?q=') + '+encodeURIComponent(m&&r.test(m.content)?m.content:r.test(decodeURIComponent(u))?u:t?t[0]:u))})()'));

  var start = new URLSearchParams(location.search).get('q');
  if (start) { $('q').value = start; go(); }
})();
