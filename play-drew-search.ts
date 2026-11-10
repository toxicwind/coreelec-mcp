
import * as kodi from './src/kodi.ts';
import * as trakt from './src/trakt.ts';
const q = 'Drew';
const s = await kodi.searchShow(q, { timeoutMs: 60000 });
console.log('SEARCH:', JSON.stringify((s||[]).slice(0,5).map(x=>({file:x.file, label:x.label})), null, 1));
const tmdb = (s||[]).map(x=>x.file?.match(/tmdb_id=(\d+)/)?.[1]).find(Boolean);
console.log('TMDB:', tmdb);
if (tmdb) {
  const hist = await trakt.history(null, 100, { timeoutMs: 60000 });
  const d = hist.filter(h => h.show && String(h.show.ids.tmdb) === tmdb && h.episode);
  d.sort((a,b)=> b.watched_at.localeCompare(a.watched_at));
  console.log('HIST:', JSON.stringify(d.slice(0,6).map(h=>({s:h.episode.season, e:h.episode.number, at:h.watched_at, title:h.episode.title})), null, 1));
}
