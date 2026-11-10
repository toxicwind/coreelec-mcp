
import * as trakt from './src/trakt.ts';
const hist = await trakt.history(null, 300, { timeoutMs: 60000 });
const d = (hist||[]).filter(h => h.show && String(h.show.ids.tmdb) === '97' && h.episode);
d.sort((a,b)=> b.watched_at.localeCompare(a.watched_at));
// dedupe by season:episode keep most recent
const seen = new Map();
for (const h of d) {
  const k = h.episode.season + 'x' + h.episode.number;
  if (!seen.has(k)) seen.set(k, h);
}
const uniq = [...seen.values()].sort((a,b)=> b.watched_at.localeCompare(a.watched_at));
console.log('UNIQUE:', JSON.stringify(uniq.slice(0,25).map(h=>({s:h.episode.season, e:h.episode.number, at:h.watched_at.slice(0,16), title:h.episode.title})), null, 1));
