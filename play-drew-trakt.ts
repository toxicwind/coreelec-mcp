
import * as trakt from './src/trakt.ts';
const hist = await trakt.history(null, 200, { timeoutMs: 60000 });
const d = (hist||[]).filter(h => h.show && String(h.show.ids.tmdb) === '97' && h.episode);
d.sort((a,b)=> b.watched_at.localeCompare(a.watched_at));
console.log('HIST_COUNT:', d.length);
console.log('RECENT:', JSON.stringify(d.slice(0,12).map(h=>({s:h.episode.season, e:h.episode.number, at:h.watched_at, title:h.episode.title})), null, 1));
