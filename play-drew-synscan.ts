
import * as kodi from './src/kodi.ts';
import * as trakt from './src/trakt.ts';
const key = '7b2b174744f774ba48145e2859bb2e2c';
const res = await fetch('https://api.themoviedb.org/3/tv/97/season/8?api_key=' + key, { timeout: 30000 });
const j = await res.json();
// scan ALL S8 synopses for whore/prostitute/escort/hooker/affair/cheat
for (const e of (j.episodes||[])) {
  const o = (e.overview || '').toLowerCase();
  if (/whore|prostitut|escort|hooker|affair|cheat|sex/.test(o)) {
    console.log('S8E' + e.episode_number + ':', e.name);
    console.log('  ', (e.overview||'').slice(0,300));
  }
}
