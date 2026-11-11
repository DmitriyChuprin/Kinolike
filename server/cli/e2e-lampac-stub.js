/*
 * Test-only Lampac surface for docker-compose.playback-e2e.yml.
 * It serves legal synthetic HLS fixtures from the isolated Docker volume.
 * It never reads an external URL, credentials, or production media library.
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const media = '/media/online-hls';
const base = 'http://lampac:9118';
const episodes = { '1': [[1, 's01e01'], [2, 's01e02'], [10, 's01e10']], '2': [[1, 's02e01'], [2, 's02e02']] };

function send(res, status, body, contentType = 'text/plain; charset=utf-8') {
  res.writeHead(status, { 'content-type': contentType, 'cache-control': 'no-store' });
  res.end(body);
}
function card(value) { return `<i data-json='${JSON.stringify(value).replace(/'/g, '&#39;')}'></i>`; }
function stream(provider, name, query = '') { return `${base}/lite/${provider}/hls/${name}/index.m3u8${query}`; }
function onlineCards(provider, url) {
  const season = url.searchParams.get('s'); const translation = url.searchParams.get('t');
  if (url.searchParams.get('serial') === '1' && !season) {
    return Object.keys(episodes).map((number) => card({ url: `${base}/lite/${provider}?serial=1&s=${number}`, s: Number(number) })).join('');
  }
  if (!season) return card({ stream: stream(provider, 'movie', '?t=e2e'), translate: 'E2E test voice', maxquality: '360p' });
  if (!translation) return card({ stream: stream(provider, 'movie', '?t=e2e'), translate: 'E2E test voice' });
  return (episodes[season] || []).map(([episode, name]) => card({ stream: stream(provider, name, `?s=${season}&e=${episode}&t=e2e`), s: Number(season), e: episode, name: `${episode} серия` })).join('');
}
function safeFile(url) {
  const match = url.pathname.match(/^\/lite\/(?:phantom|cdnvideohub)\/hls\/([a-z0-9]+)\/(index\.m3u8|segment-\d+\.ts)$/);
  if (!match || !['movie', 's01e01', 's01e02', 's01e10', 's02e01', 's02e02'].includes(match[1])) return null;
  return path.join(media, match[1], match[2]);
}

http.createServer((req, res) => {
  const url = new URL(req.url || '/', base);
  if (url.pathname === '/health') return send(res, 200, 'ok');
  if (url.pathname === '/externalids') return send(res, 200, JSON.stringify({ kinopoisk_id: '990001' }), 'application/json');
  if (url.pathname === '/lite/phantom') return send(res, 200, onlineCards('phantom', url), 'text/html; charset=utf-8');
  if (url.pathname === '/lite/cdnvideohub') return send(res, 200, onlineCards('cdnvideohub', url), 'text/html; charset=utf-8');
  const file = safeFile(url);
  if (!file) return send(res, 404, 'not found');
  fs.stat(file, (error, stat) => {
    if (error || !stat.isFile()) return send(res, 404, 'not found');
    const type = file.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp2t';
    res.writeHead(200, { 'content-type': type, 'content-length': stat.size, 'accept-ranges': 'bytes' });
    fs.createReadStream(file).pipe(res);
  });
}).listen(9118, '0.0.0.0', () => console.info('isolated Lampac test double listening on 9118'));
