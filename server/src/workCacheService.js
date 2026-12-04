const WORK_CACHE_SEC = 300;
const workCache = new Map();

function workCacheKey(classId, dateStr, persona) {
  const base = String(classId) + '|' + String(dateStr);
  return persona ? base + '|' + persona : base;
}

function getWorkCache(classId, dateStr, persona) {
  const entry = workCache.get(workCacheKey(classId, dateStr, persona));
  if (!entry || Date.now() >= entry.expires) return null;
  return entry.data;
}

function setWorkCache(classId, dateStr, data, persona) {
  workCache.set(workCacheKey(classId, dateStr, persona), {
    data,
    expires: Date.now() + WORK_CACHE_SEC * 1000
  });
}

function invalidateWorkCache(classId, dateStr) {
  if (classId != null && classId !== '' && dateStr) {
    const prefix = String(classId) + '|' + String(dateStr);
    for (const key of workCache.keys()) {
      if (key === prefix || key.startsWith(prefix + '|')) workCache.delete(key);
    }
    return;
  }
  if (classId != null && classId !== '') {
    const prefix = String(classId) + '|';
    for (const key of workCache.keys()) {
      if (key.startsWith(prefix)) workCache.delete(key);
    }
    return;
  }
  workCache.clear();
}

module.exports = {
  WORK_CACHE_SEC,
  getWorkCache,
  setWorkCache,
  invalidateWorkCache
};
