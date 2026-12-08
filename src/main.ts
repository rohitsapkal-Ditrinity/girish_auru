import '@/styles/tokens.css';
import '@/styles/base.css';
import '@/styles/layout.css';
import '@/styles/components.css';

import { renderApp } from '@/app';
import { registerSessionWatchers } from '@/services/idleLockService';
import { registerLiveSync } from '@/services/liveSyncService';
import {
  onCloudStatusChange,
  refreshCloudSession,
} from '@/services/supabase/supabaseSyncService';
import { getSupabaseClient } from '@/services/supabase/supabaseClient';
import { store } from '@/state/store';
import { showToast } from '@/ui/components/toast';

store.onRender = renderApp;
store.onToast = showToast;

onCloudStatusChange(() => {
  if (store.view === 'more' || !store.vault) {
    renderApp();
  }
});

registerSessionWatchers();
registerLiveSync();
void refreshCloudSession();
getSupabaseClient()?.auth.onAuthStateChange(() => {
  window.setTimeout(() => void refreshCloudSession(), 0);
});
renderApp();
