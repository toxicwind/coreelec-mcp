
import * as kodi from './src/kodi.ts';
import * as trakt from './src/trakt.ts';
const key = '7b2b174744f774ba48145e2859bb2e2c';
const out = [];
for (const season of [8,9]) {
  const res = await fetch('https://api.themoviedb.org/3/tv/97/season/' + season + '?api_key=' + key, { timeout: 30000 });
  const j = await res.json();
  for (const e of (j.episodes||[])) {
    const o = (e.overview || '');
    const l = o.toLowerCase();
    // episodes where the plot is steve+mimi and/or a party ending
    if (/steve/.test(l) && /mimi/.test(l)) {
      out.push('S'+season+'E'+e.episode_number+' '+e.name+': '+o.slice(0,300));
    }
  }
}
console.log(out.join('\n---\n'));
