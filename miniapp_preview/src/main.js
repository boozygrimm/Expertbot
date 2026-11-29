// miniapp_preview/src/main.js
// Entry point for RAID: Магия стали (ES Modules bundled via esbuild).
import { initConfigState } from './config_data.js';
import { initAchievementsCatalog } from './state_storage.js';
import { bootRaidApp } from './init_onboarding.js';

initConfigState();
initAchievementsCatalog();
bootRaidApp();
