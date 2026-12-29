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

  function commentMarks(text, comments) {
    return (comments || [])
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
  }

  function highlightRange(text, marks, activeId, rangeStart, rangeEnd) {
    let html = '';
    let cursor = rangeStart;
    marks.forEach(function (mark) {
      if (mark.end <= rangeStart || mark.start >= rangeEnd) return;
      const start = Math.max(mark.start, rangeStart);
      const end = Math.min(mark.end, rangeEnd);
      if (start < cursor || end <= start) return;
      html += escapeHtml(text.slice(cursor, start));
      html += '<mark class="essay-mark ' + escapeHtml(mark.category) +
        (mark.id === activeId ? ' active' : '') +
        '" data-comment="' + escapeHtml(mark.id) + '">' +
        escapeHtml(text.slice(start, end)) + '</mark>';
      cursor = end;
    });
    html += escapeHtml(text.slice(cursor, rangeEnd));
    return html;
  }

  function paragraphRanges(body) {
    const text = String(body || '');
    const ranges = [];
    const re = /\n\s*\n/g;
    let last = 0;
    let match;
    while ((match = re.exec(text))) {
      if (text.slice(last, match.index).trim()) {
        ranges.push({ start: last, end: match.index });
      }
      last = match.index + match[0].length;
    }
    if (text.slice(last).trim() || !ranges.length) {
      ranges.push({ start: last, end: text.length });
    }
    return ranges;
  }

  function highlightEssay(body, comments, activeId) {
    const text = String(body || '');
    if (!text.trim()) return '<span class="muted">No essay text yet.</span>';
    const marks = commentMarks(text, comments);
    return paragraphRanges(text).map(function (range, index) {
      return '<p class="essay-para" id="essay-para-' + index + '" data-para="' + index + '">' +
        highlightRange(text, marks, activeId, range.start, range.end) + '</p>';
    }).join('');
  }

  function paragraphs(body) {
    const text = String(body || '');
    return paragraphRanges(text).map(function (range) {
      return text.slice(range.start, range.end).trim();
    }).filter(Boolean);
  }

  function paragraphStart(body, index) {
    const ranges = paragraphRanges(body);
    return ranges[index] ? ranges[index].start : 0;
  }

  global.SaltEssay = {
    escapeHtml: escapeHtml,
    categoryLabel: categoryLabel,
    highlightEssay: highlightEssay,
    paragraphs: paragraphs,
    paragraphStart: paragraphStart
  };
})(window);
