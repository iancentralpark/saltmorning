/**
 * Shared messenger UI (dayjs + autosize).
 * Used by teacher (Index.html) and student (Student.html) portals.
 */
(function(global) {
  var THEMES = {
    teacher: {
      mineSender: 'teacher',
      row: 'messenger-msg-row',
      bubble: 'messenger-msg-bubble',
      bubbleMine: 'from-teacher',
      bubbleTheirs: 'from-student',
      meta: 'messenger-msg-meta',
      time: 'messenger-msg-time',
      readMark: 'messenger-read-mark',
      dateSep: 'messenger-date-sep',
      emptyHtml: '<div class="messenger-chat-empty"><i class="fa-solid fa-comments"></i><div>No messages yet.<br>Say hello!</div></div>'
    },
    student: {
      mineSender: 'student',
      row: 'msg-row',
      bubble: 'msg-bubble',
      bubbleMine: 'msg-bubble-student',
      bubbleTheirs: 'msg-bubble-teacher',
      meta: 'msg-meta',
      time: 'msg-time',
      readMark: 'msg-read-mark',
      dateSep: 'msg-date-sep',
      emptyHtml: '<div class="msg-empty">No messages yet.</div>'
    }
  };

  function escapeHtml(text) {
    return String(text || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function msgTimeParts(createdAt) {
    var d = createdAt ? new Date(createdAt) : null;
    if (!d || isNaN(d.getTime())) return { time: '', dayKey: '', dayLabel: '' };
    var time = '';
    if (global.dayjs) {
      time = global.dayjs(d).format('h:mm A');
    } else {
      var hh = d.getHours();
      var mm = d.getMinutes();
      var ampm = hh < 12 ? 'AM' : 'PM';
      var h12 = hh % 12;
      if (h12 === 0) h12 = 12;
      time = h12 + ':' + (mm < 10 ? '0' + mm : mm) + ' ' + ampm;
    }
    var dayKey = d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
    var days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    var months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    var dayLabel = days[d.getDay()] + ', ' + months[d.getMonth()] + ' ' + d.getDate() + ', ' + d.getFullYear();
    return { time: time, dayKey: dayKey, dayLabel: dayLabel };
  }

  function fingerprint(messages) {
    return (messages || []).map(function(m) {
      var a = m.attachment ? (m.attachment.url ? 'u' : (m.attachment.expired ? 'x' : 'p')) : '';
      return (m.messageId || '') + ':' + (m.read ? '1' : '0') + ':' + (m.body || '') + a;
    }).join('|');
  }

  var ATTACH_MAX_BYTES = 10 * 1024 * 1024;
  var IMAGE_MAX_EDGE = 1920;
  var IMAGE_COMPRESS_OVER = 1.5 * 1024 * 1024;

  function formatBytes(n) {
    n = Number(n) || 0;
    if (n >= 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' MB';
    if (n >= 1024) return Math.round(n / 1024) + ' KB';
    return n + ' B';
  }

  function fileIconClass(name, type) {
    var ext = (/\.([a-z0-9]+)$/i.exec(name || '') || [])[1] || '';
    ext = ext.toLowerCase();
    if (/^image\//.test(type || '')) return 'fa-file-image';
    if (ext === 'pdf') return 'fa-file-pdf';
    if (/^(doc|docx|hwp|hwpx|txt)$/.test(ext)) return 'fa-file-lines';
    if (/^(xls|xlsx|csv)$/.test(ext)) return 'fa-file-excel';
    if (/^(ppt|pptx)$/.test(ext)) return 'fa-file-powerpoint';
    if (ext === 'zip') return 'fa-file-zipper';
    if (/^(mp3|m4a|wav)$/.test(ext)) return 'fa-file-audio';
    if (/^(mp4|mov)$/.test(ext)) return 'fa-file-video';
    return 'fa-file';
  }

  function isInlineImage(att) {
    return att && /^image\/(jpeg|png|gif|webp)$/i.test(att.type || '');
  }

  function buildAttachment(att) {
    var wrap = document.createElement('div');
    wrap.className = 'msg-attach';
    if (att.expired || !att.url) {
      wrap.classList.add('is-expired');
      wrap.innerHTML = '<i class="fa-solid ' + fileIconClass(att.name, att.type) + '"></i>' +
        '<span class="msg-attach-name">' + escapeHtml(att.name) + '</span>' +
        '<span class="msg-attach-size">' + (att.expired ? 'Expired' : '…') + '</span>';
      return wrap;
    }
    var link = document.createElement('a');
    link.href = att.url;
    link.target = '_blank';
    link.rel = 'noopener';
    if (isInlineImage(att)) {
      wrap.classList.add('is-image');
      var img = document.createElement('img');
      img.src = att.url;
      img.alt = att.name;
      img.onload = function() {
        var el = img.parentNode;
        while (el && el !== document.body) {
          var oy = getComputedStyle(el).overflowY;
          if ((oy === 'auto' || oy === 'scroll') && el.scrollHeight > el.clientHeight) {
            if (el.scrollHeight - el.scrollTop - el.clientHeight < img.offsetHeight + 160) {
              el.scrollTop = el.scrollHeight;
            }
            return;
          }
          el = el.parentNode;
        }
      };
      link.appendChild(img);
    } else {
      link.className = 'msg-attach-file';
      link.setAttribute('download', att.name);
      link.innerHTML = '<i class="fa-solid ' + fileIconClass(att.name, att.type) + '"></i>' +
        '<span class="msg-attach-name">' + escapeHtml(att.name) + '</span>' +
        '<span class="msg-attach-size">' + escapeHtml(formatBytes(att.size)) + '</span>';
    }
    wrap.appendChild(link);
    return wrap;
  }

  function readAsDataUrl(blob) {
    return new Promise(function(resolve, reject) {
      var r = new FileReader();
      r.onload = function() { resolve(String(r.result || '')); };
      r.onerror = function() { reject(new Error('Could not read the file.')); };
      r.readAsDataURL(blob);
    });
  }

  function compressImage(file) {
    return new Promise(function(resolve) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function() {
        URL.revokeObjectURL(url);
        var w = img.naturalWidth, h = img.naturalHeight;
        var scale = Math.min(1, IMAGE_MAX_EDGE / Math.max(w, h));
        var canvas = document.createElement('canvas');
        canvas.width = Math.round(w * scale);
        canvas.height = Math.round(h * scale);
        var ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        canvas.toBlob(function(blob) {
          if (!blob || blob.size >= file.size) return resolve(null);
          var base = String(file.name || 'photo').replace(/\.[^.]+$/, '');
          resolve({ blob: blob, name: base + '.jpg', type: 'image/jpeg' });
        }, 'image/jpeg', 0.85);
      };
      img.onerror = function() { URL.revokeObjectURL(url); resolve(null); };
      img.src = url;
    });
  }

  /** File → { name, type, size, data(base64 data URL) }; shrinks large photos first. */
  function prepareAttachment(file) {
    if (!file) return Promise.reject(new Error('No file selected.'));
    var type = file.type || '';
    var shrink = /^image\/(jpeg|png|webp|heic|heif)$/i.test(type) && file.size > IMAGE_COMPRESS_OVER;
    return (shrink ? compressImage(file) : Promise.resolve(null)).then(function(small) {
      var blob = small ? small.blob : file;
      var name = small ? small.name : (file.name || 'file');
      var outType = small ? small.type : (type || 'application/octet-stream');
      if (blob.size > ATTACH_MAX_BYTES) {
        throw new Error('File is too large (max 10MB). This file is ' + formatBytes(blob.size) + '.');
      }
      return readAsDataUrl(blob).then(function(data) {
        return { name: name, type: outType, size: blob.size, data: data };
      });
    });
  }

  function autoGrow(textarea, maxPx) {
    if (!textarea) return;
    maxPx = maxPx || 120;
    if (global.autosize) {
      try {
        global.autosize(textarea);
        textarea.style.maxHeight = maxPx + 'px';
        return;
      } catch (e) { /* fallback */ }
    }
    textarea.style.height = 'auto';
    textarea.style.height = Math.min(textarea.scrollHeight, maxPx) + 'px';
  }

  function destroyAutoGrow(textarea) {
    if (textarea && global.autosize) {
      try { global.autosize.destroy(textarea); } catch (e) { /* ignore */ }
    }
  }

  function buildRow(m, index, messages, theme) {
    var t = THEMES[theme] || THEMES.teacher;
    var parts = msgTimeParts(m.createdAt);
    var isSystem = String(m.sender || '') === 'system';
    var mine = !isSystem && m.sender === t.mineSender;
    var next = messages[index + 1];
    var showTime = true;
    if (next && next.sender === m.sender) {
      var np = msgTimeParts(next.createdAt);
      if (np.time === parts.time && np.dayKey === parts.dayKey) showTime = false;
    }

    var rowEl = document.createElement('div');
    rowEl.className = t.row + ' ' + (isSystem ? 'system' : (mine ? 'mine' : 'theirs'));
    if (m.messageId) rowEl.setAttribute('data-message-id', m.messageId);

    var bubble = document.createElement('div');
    bubble.className = t.bubble + ' ' +
      (isSystem ? 'from-system' : (mine ? t.bubbleMine : t.bubbleTheirs));
    bubble.style.whiteSpace = 'pre-wrap';
    if (m.attachment) {
      bubble.classList.add('has-attachment');
      bubble.appendChild(buildAttachment(m.attachment));
    } else {
      bubble.textContent = m.body || '';
    }

    var meta = document.createElement('span');
    meta.className = t.meta;
    if (mine && !m.read) {
      var rm = document.createElement('span');
      rm.className = t.readMark;
      rm.textContent = '1';
      meta.appendChild(rm);
    }
    if (showTime && parts.time) {
      var ts = document.createElement('span');
      ts.className = t.time;
      ts.textContent = parts.time;
      meta.appendChild(ts);
    }

    if (mine) {
      rowEl.appendChild(meta);
      rowEl.appendChild(bubble);
    } else {
      rowEl.appendChild(bubble);
      rowEl.appendChild(meta);
    }
    return rowEl;
  }

  function renderThread(container, messages, options) {
    if (!container) return false;
    options = options || {};
    var theme = options.theme || 'teacher';
    var t = THEMES[theme] || THEMES.teacher;
    var fp = fingerprint(messages);
    if (!options.force && container.dataset.msgFp === fp) return false;
    container.dataset.msgFp = fp;
    container.innerHTML = '';

    if (!messages || !messages.length) {
      container.innerHTML = t.emptyHtml;
      return true;
    }

    var lastDayKey = '';
    messages.forEach(function(m, i) {
      var parts = msgTimeParts(m.createdAt);
      if (parts.dayKey && parts.dayKey !== lastDayKey) {
        lastDayKey = parts.dayKey;
        var sep = document.createElement('div');
        sep.className = t.dateSep;
        sep.innerHTML = '<span>' + escapeHtml(parts.dayLabel) + '</span>';
        container.appendChild(sep);
      }
      container.appendChild(buildRow(m, i, messages, theme));
    });

    if (options.scroll !== false) {
      container.scrollTop = container.scrollHeight;
    }
    return true;
  }

  function patchReadMarks(container, theme) {
    if (!container) return;
    var t = THEMES[theme] || THEMES.teacher;
    container.querySelectorAll('.' + t.row + '.mine .' + t.readMark).forEach(function(el) {
      el.remove();
    });
  }

  global.MrParkMessengerUI = {
    THEMES: THEMES,
    escapeHtml: escapeHtml,
    msgTimeParts: msgTimeParts,
    fingerprint: fingerprint,
    autoGrow: autoGrow,
    destroyAutoGrow: destroyAutoGrow,
    buildRow: buildRow,
    renderThread: renderThread,
    patchReadMarks: patchReadMarks,
    prepareAttachment: prepareAttachment,
    formatBytes: formatBytes,
    ATTACH_MAX_BYTES: ATTACH_MAX_BYTES,
    ATTACH_ACCEPT: 'image/*,.pdf,.txt,.csv,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.hwp,.hwpx,.zip,.mp3,.m4a,.wav,.mp4,.mov'
  };
})(window);
