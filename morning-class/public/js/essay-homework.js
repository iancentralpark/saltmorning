(function (global) {
  function escapeHtml(s) {
    return String(s || '').replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }

  function categoryLabel(category) {
    return ({
      meaning: 'Meaning',
      logic: 'Topic and depth',
      naturalness: 'Natural English',
      grammar: 'Grammar'
    })[category] || category;
  }

  function highlightEssay(body, comments, activeId) {
    const text = String(body || '');
    const marks = (comments || [])
      .map(function (c) {
        let start = c.start;
        let end = c.end;
        if ((start == null || end == null) && c.quote) {
          start = text.indexOf(c.quote);
          end = start >= 0 ? start + c.quote.length : -1;
        }
        return { id: c.commentId, category: c.category, start: start, end: end };
      })
      .filter(function (m) { return m.start >= 0 && m.end > m.start; })
      .sort(function (a, b) { return a.start - b.start; });

    let html = '';
    let cursor = 0;
    marks.forEach(function (mark) {
      if (mark.start < cursor) return;
      html += escapeHtml(text.slice(cursor, mark.start));
      html += '<mark class="essay-mark ' + escapeHtml(mark.category) +
        (mark.id === activeId ? ' active' : '') +
        '" data-comment="' + escapeHtml(mark.id) + '">' +
        escapeHtml(text.slice(mark.start, mark.end)) + '</mark>';
      cursor = mark.end;
    });
    html += escapeHtml(text.slice(cursor));
    return html || '<span class="muted">No essay text yet.</span>';
  }

  function paragraphs(body) {
    const parts = String(body || '').split(/\n\s*\n/).map(function (p) { return p.trim(); }).filter(Boolean);
    return parts.length ? parts : [String(body || '')];
  }

  global.SaltEssay = {
    escapeHtml: escapeHtml,
    categoryLabel: categoryLabel,
    highlightEssay: highlightEssay,
    paragraphs: paragraphs
  };
})(window);
