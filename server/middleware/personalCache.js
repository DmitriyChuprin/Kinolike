function personalCache(req, res, next) {
  if (/^\/(?:v1|auth|admin|home|lists|recommendations|watched|stats|taste-profile|streaming)(?:\/|$)/.test(req.path)
    || /^\/tmdb\/person(?:\/|$)/.test(req.path)) {
    res.setHeader('Cache-Control', 'private, no-store');
  }
  next();
}

module.exports = personalCache;
