
import * as trakt from './src/trakt.ts';
const hist = await trakt.history(null, 300, { timeoutMs: 60000 });
const d = (hist||[]).filter(h => h.show && String(h.show.ids.tmdb) === '97' && h.episode);
d.sort((a,b)=> b.watched_at.localeCompare(a.watched_at));
const byS = {};
for (const h of d) {
  const s = h.episode.season;
  if (!byS[s]) byS[s] = { maxE: 0, rows: [] };
  byS[s].maxE = Math.max(byS[s].maxE, h.episode.number);
  byS[s].rows.push({e:h.episode.number, at:h.watched_at.slice(0,16)});
}
console.log('BY_SEASON:', JSON.stringify(Object.entries(byS).map(([s,v])=>({s:Number(s), maxE:v.maxE, recent:v.rows.slice(-3)})), null, 1));
