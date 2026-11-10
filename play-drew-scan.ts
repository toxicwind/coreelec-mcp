
import * as kodi from './src/kodi.ts';
import * as trakt from './src/trakt.ts';
const key = '7b2b174744f774ba48145e2859bb2e2c';
// pull S8 + S9 + S7 full overviews
const out = [];
for (const season of [7,8,9]) {
  const res = await fetch('https://api.themoviedb.org/3/tv/97/season/' + season + '?api_key=' + key, { timeout: 30000 });
  const j = await res.json();
  for (const e of (j.episodes||[])) {
    const o = (e.overview || '');
    const l = o.toLowerCase();
    if (/party|affair|cheat|office|internet|mimi|steve/.test(l)) {
      out.push({season, ep: e.episode_number, name: e.name, overview: o.slice(0,220)});
    }
  }
}
console.log(JSON.stringify(out, null, 1));
