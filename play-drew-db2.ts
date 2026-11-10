
import * as kodi from './src/kodi.ts';
const p1 = await kodi.sh('echo HOME=$HOME; pwd; ls /storage/.kodi/userdata/ 2>&1 | head -20; echo ---; ls /storage/.kodi/userdata/addon_data 2>&1 | head -8', { timeoutMs: 60000 });
console.log('P1:', p1);
