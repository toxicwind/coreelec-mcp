
import * as kodi from './src/kodi.ts';
const out = await kodi.sh('ls /storage/.kodi/userdata/addon_data/ 2>/dev/null | grep -iE "eternal|trakt|gears|redlight|fanart" | head -12', { timeoutMs: 60000 });
console.log('ADDONS:', out);
const out2 = await kodi.sh('ls /storage/.kodi/userdata/addon_data/plugin.video.eternal/ 2>/dev/null | head -30', { timeoutMs: 60000 });
console.log('ETERNAL:', out2);
