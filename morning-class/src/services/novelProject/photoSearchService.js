'use strict';

/**
 * Editorial photography search for Novel Project Workbooks.
 * Uses Unsplash API when UNSPLASH_ACCESS_KEY is configured, and falls back
 * to Wikimedia Commons public API (no key required) for landscape photos.
 */

const USER_AGENT = 'SaltMorningWorkbookGenerator/1.0 (https://www.saltmorning.study)';
let fetchOverride = null;

function setFetcherForTests(fn) {
  fetchOverride = typeof fn === 'function' ? fn : null;
}

function stripHtml(value) {
  return String(value || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanQuery(q) {
  return String(q || '').replace(/[^\w\s-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
}

async function fetchJson(url, headers) {
  if (fetchOverride) return fetchOverride(url, headers);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const res = await fetch(url, {
      headers: Object.assign({ 'User-Agent': USER_AGENT, Accept: 'application/json' }, headers || {}),
      signal: controller.signal
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function searchUnsplash(query, limit) {
  const key = String(process.env.UNSPLASH_ACCESS_KEY || '').trim();
  if (!key) return [];
  const url = 'https://api.unsplash.com/search/photos?query=' + encodeURIComponent(query) +
    '&orientation=landscape&per_page=' + Math.min(10, Math.max(limit, 5)) +
    '&content_filter=high';
  const data = await fetchJson(url, { Authorization: 'Client-ID ' + key });
  const results = Array.isArray(data && data.results) ? data.results : [];
  return results
    .filter((item) => item && item.urls && item.urls.regular)
    .slice(0, limit)
    .map((item) => {
      const author = (item.user && (item.user.name || item.user.username)) || 'Unsplash contributor';
      const desc = stripHtml(item.description || item.alt_description || query);
      return {
        url: item.urls.regular,
        thumbUrl: item.urls.small || item.urls.thumb || item.urls.regular,
        caption: desc ? desc.slice(0, 180) : query,
        credit: 'Photo by ' + author + ' / Unsplash',
        license: 'Unsplash License',
        source: 'unsplash',
        query
      };
    });
}

async function searchWikimedia(query, limit) {
  const params = new URLSearchParams({
    action: 'query',
    format: 'json',
    generator: 'search',
    gsrsearch: query + ' filetype:bitmap',
    gsrnamespace: '6',
    gsrlimit: String(Math.min(20, Math.max(limit * 3, 12))),
    prop: 'imageinfo',
    iiprop: 'url|size|mime|extmetadata',
    iiurlwidth: '1280',
    origin: '*'
  });
  const url = 'https://commons.wikimedia.org/w/api.php?' + params.toString();
  const data = await fetchJson(url);
  const pages = (data && data.query && data.query.pages) ? Object.values(data.query.pages) : [];
  const out = [];
  for (const page of pages) {
    const info = Array.isArray(page && page.imageinfo) ? page.imageinfo[0] : null;
    if (!info) continue;
    const mime = String(info.mime || '').toLowerCase();
    if (!/^image\/(jpeg|jpg|png|webp)$/.test(mime)) continue;
    const w = Number(info.width) || 0;
    const h = Number(info.height) || 0;
    if (w < 600 || h < 350 || w <= h * 1.05) continue;
    const imageUrl = info.thumburl || info.url;
    if (!imageUrl || !/^https?:\/\//i.test(imageUrl)) continue;
    const meta = info.extmetadata || {};
    const artist = stripHtml(meta.Artist && meta.Artist.value).slice(0, 80) || 'Wikimedia Commons';
    const license = stripHtml(meta.LicenseShortName && meta.LicenseShortName.value).slice(0, 60) || 'Wikimedia Commons';
    const rawDesc = stripHtml(
      (meta.ImageDescription && meta.ImageDescription.value) ||
      (meta.ObjectName && meta.ObjectName.value) ||
      String(page.title || '').replace(/^File:/i, '').replace(/\.[a-z0-9]+$/i, '').replace(/[_-]+/g, ' ')
    );
    out.push({
      url: imageUrl,
      thumbUrl: info.thumburl || imageUrl,
      caption: (rawDesc || query).slice(0, 180),
      credit: artist + ' (' + license + ', Wikimedia Commons)',
      license,
      source: 'wikimedia',
      query
    });
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * Search landscape editorial photographs. Never throws on upstream outage —
 * returns [] so workbook generation can still succeed cleanly.
 */
async function searchPhotos(rawQuery, limit) {
  const query = cleanQuery(rawQuery);
  const max = Math.min(8, Math.max(1, Number(limit) || 5));
  if (!query) return [];
  try {
    const unsplash = await searchUnsplash(query, max);
    if (unsplash.length) return unsplash;
  } catch (e) {
    console.warn('[novel-project] unsplash search failed:', e.message);
  }
  try {
    const wiki = await searchWikimedia(query, max);
    if (wiki.length) return wiki;
    // Retry with a shorter 2-word core query if the full query was too specific.
    const words = query.split(' ').filter((w) => w.length > 2);
    if (words.length > 2) {
      return await searchWikimedia(words.slice(0, 2).join(' '), max);
    }
  } catch (e) {
    console.warn('[novel-project] wikimedia search failed:', e.message);
  }
  return [];
}

module.exports = {
  searchPhotos,
  setFetcherForTests
};
