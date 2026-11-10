
import * as kodi from './src/kodi.ts';
import * as trakt from './src/trakt.ts';
const key = '7b2b174744f774ba48145e2859bb2e2c';
// TMDB season 8 overviews
const res = await fetch('https://api.themoviedb.org/3/tv/97/season/8?api_key=' + key, { timeout: 30000 });
const j = await res.json();
const eps = j.episodes || [];
for (const e of eps.filter(x => x.episode_number >= 5 && x.episode_number <= 9)) {
  console.log('E' + e.episode_number + ':', e.name);
  console.log('  SYNOPSIS:', (e.overview || '').slice(0, 400));
}
