(function () {
  'use strict';

  const STORAGE_TOKEN_KEY = 'outreach_first_contact_id_token';
  const OAUTH_STATE_KEY = 'outreach_first_contact_oauth_state';
  const OAUTH_NONCE_KEY = 'outreach_first_contact_oauth_nonce';

  function readStoredToken() {
    try {
      return localStorage.getItem(STORAGE_TOKEN_KEY) || sessionStorage.getItem(STORAGE_TOKEN_KEY) || '';
    } catch (_) {
      return '';
    }
  }

  function writeStoredToken(token) {
    try {
      if (token) {
        localStorage.setItem(STORAGE_TOKEN_KEY, token);
        sessionStorage.setItem(STORAGE_TOKEN_KEY, token);
      } else {
        localStorage.removeItem(STORAGE_TOKEN_KEY);
        sessionStorage.removeItem(STORAGE_TOKEN_KEY);
      }
    } catch (_) {
      // Ignore storage quota / private mode restrictions
    }
  }

  const state = {
    idToken: readStoredToken(),
    today: '',
    user: null,
    events: [],
    partners: [],
    contacts: [],
    logs: [],
    activeTab: 'contacts',
    selectedContactIds: new Set(),
    activeDetailContactId: null,
    pendingContactPayload: null,
    gsiInitialized: false,
    deferredInstallPrompt: null,
  };

  const els = {};

  function cacheElements() {
    const ids = [
      'toastContainer',
      'loadingOverlay',
      'loadingText',
      'loginView',
      'inAppBrowserNotice',
      'copyAppUrlBtn',
      'googleSignInArea',
      'googleBtnWrap',
      'googleRedirectBtn',
      'googleRedirectFallbackBtn',
      'clientIdNotice',
      'installAppLoginBtn',
      'profileSetupView',
      'setupEmailText',
      'profileSetupForm',
      'setupNameInput',
      'profileSetupSubmitBtn',
      'profileSetupSignOutBtn',
      'appShell',
      'currentUserName',
      'currentUserRoleBadge',
      'installAppHeaderBtn',
      'editMyNameBtn',
      'refreshBtn',
      'signOutBtn',
      'tabContacts',
      'tabEvents',
      'tabPartners',
      'statAll',
      'statOverdue',
      'statPending',
      'statReady',
      'statTransferred',
      'statInactive',
      'searchInput',
      'newContactBtn',
      'mobileNewContactFab',
      'filterEvent',
      'filterStatus',
      'filterOwner',
      'filterResultBar',
      'filterResultMeta',
      'clearFiltersBtn',
      'adminBatchBar',
      'selectAllVisibleCheckbox',
      'selectedCountText',
      'openReassignBtn',
      'contactList',
      'newEventBtn',
      'eventList',
      'partnerList',
      'contactFormModal',
      'contactFormTitle',
      'contactForm',
      'cfContactId',
      'cfNickname',
      'cfContactDate',
      'cfEventId',
      'cfChannel',
      'cfContactInfo',
      'cfContactInfoReq',
      'cfContactPartnerName',
      'cfOwnerId',
      'cfConsent',
      'cfNotes',
      'duplicateWarningBox',
      'duplicateList',
      'forceCreateBtn',
      'cfSubmitBtn',
      'contactDetailModal',
      'detailNickname',
      'detailStatusBadge',
      'detailOverdueBadge',
      'detailSubMeta',
      'detailInfoGrid',
      'detailQuickContactBar',
      'detailEditBtn',
      'detailTransferBtn',
      'detailUndoTransferBtn',
      'detailDeleteBtn',
      'logFormHeading',
      'cancelLogEditBtn',
      'followupForm',
      'lfLogId',
      'lfDate',
      'lfMethod',
      'lfOutcome',
      'lfSummary',
      'lfSubmitBtn',
      'detailTimeline',
      'reassignModal',
      'reassignForm',
      'reassignSummaryText',
      'reassignOwnerSelect',
      'reassignSubmitBtn',
      'eventFormModal',
      'eventFormTitle',
      'eventForm',
      'efEventId',
      'efEventName',
      'efEventDate',
      'efIsActive',
      'efSubmitBtn',
      'editNameModal',
      'editNameForm',
      'myNewNameInput',
      'editNameSubmitBtn',
    ];
    ids.forEach((id) => {
      els[id] = document.getElementById(id);
    });
  }

  function getConfig() {
    return window.APP_CONFIG || { WEB_APP_URL: '', GOOGLE_CLIENT_ID: '' };
  }

  function escapeHtml(str) {
    return String(str === null || str === undefined ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showToast(message, type) {
    const toast = document.createElement('div');
    toast.className = 'toast' + (type ? ' toast-' + type : '');
    toast.textContent = message;
    els.toastContainer.appendChild(toast);
    setTimeout(() => {
      toast.remove();
    }, 3600);
  }

  function setLoading(visible, text) {
    if (!els.loadingOverlay) return;
    els.loadingText.textContent = text || '載入資料中...';
    els.loadingOverlay.classList.toggle('hidden', !visible);
  }

  async function copyToClipboard(text) {
    const value = String(text || '');
    if (!value) return false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(value);
        return true;
      }
    } catch (_) {
      // Fallback below
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = value;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (_) {
      return false;
    }
  }

  function parseJwtPayload(token) {
    if (!token) return null;
    try {
      const parts = token.split('.');
      if (parts.length !== 3) return null;
      const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
      const binary = atob(padded);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      const jsonStr =
        typeof TextDecoder !== 'undefined'
          ? new TextDecoder('utf-8').decode(bytes)
          : decodeURIComponent(escape(binary));
      return JSON.parse(jsonStr);
    } catch (_) {
      return null;
    }
  }

  function isTokenExpired(token) {
    const payload = parseJwtPayload(token);
    if (!payload) return true;
    if (!payload.exp) return false;
    const nowSec = Math.floor(Date.now() / 1000);
    return payload.exp <= nowSec + 60;
  }

  function isInAppBrowser() {
    const ua = navigator.userAgent || '';
    return /Line\/|FBAN|FBAV|Instagram|MicroMessenger|; wv\)/i.test(ua);
  }

  function isIosSafari() {
    const ua = navigator.userAgent || '';
    const isIos = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const isWebkit = /WebKit/.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS/.test(ua);
    return isIos && isWebkit;
  }

  function isStandaloneMode() {
    return (
      window.matchMedia('(display-mode: standalone)').matches ||
      window.navigator.standalone === true
    );
  }

  function isMobileOrStandalone() {
    if (isStandaloneMode()) return true;
    const ua = navigator.userAgent || '';
    if (/Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua)) {
      return true;
    }
    if (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) {
      return true;
    }
    return false;
  }

  function todayLocalStr() {
    if (state.today) return state.today;
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  async function apiCall(action, payload) {
    const cfg = getConfig();
    if (!cfg.WEB_APP_URL) {
      throw new Error('尚未設定 WEB_APP_URL');
    }

    if (isTokenExpired(state.idToken)) {
      handleExpiredSession();
      throw new Error('Google 登入驗證已過期，請重新登入');
    }

    const body = Object.assign({ action, idToken: state.idToken }, payload || {});
    const resp = await fetch(cfg.WEB_APP_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body),
      redirect: 'follow',
    });

    if (!resp.ok) {
      throw new Error('伺服器連線失敗（HTTP ' + resp.status + '）');
    }

    const data = await resp.json();
    if (!data.ok && data.error && data.error.includes('Google 登入驗證失敗或已過期')) {
      handleExpiredSession();
    }
    return data;
  }

  function handleExpiredSession() {
    state.idToken = '';
    writeStoredToken('');
    state.user = null;
    closeAllModals();
    showView('login');
    initGoogleSignIn();
    showToast('登入已過期，請重新登入 Google 帳號', 'error');
  }

  function showView(viewName) {
    els.loginView.classList.toggle('hidden', viewName !== 'login');
    els.profileSetupView.classList.toggle('hidden', viewName !== 'setup');
    els.appShell.classList.toggle('hidden', viewName !== 'app');
    updateMobileFabVisibility();
  }

  function syncBodyModalLock() {
    const hasOpen = document.querySelector('.modal-backdrop:not(.hidden)') !== null;
    document.body.classList.toggle('modal-open', hasOpen);
  }

  function openModal(modalId) {
    const modal = document.getElementById(modalId);
    if (modal) {
      modal.classList.remove('hidden');
      syncBodyModalLock();
    }
  }

  function closeModal(modalId) {
    const modal = document.getElementById(modalId);
    if (modal) {
      modal.classList.add('hidden');
      syncBodyModalLock();
    }
  }

  function closeAllModals() {
    document.querySelectorAll('.modal-backdrop').forEach((m) => m.classList.add('hidden'));
    syncBodyModalLock();
  }

  function updateMobileFabVisibility() {
    if (!els.mobileNewContactFab) return;
    const inApp = !els.appShell.classList.contains('hidden');
    const onContacts = state.activeTab === 'contacts';
    els.mobileNewContactFab.classList.toggle('is-visible', inApp && onContacts);
  }

  // =========================================================================
  // PWA & Platform Install
  // =========================================================================

  function registerServiceWorker() {
    if ('serviceWorker' in navigator && window.location.protocol.startsWith('http')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {
        // Non-critical if SW registration fails
      });
    }
  }

  function updateInstallButtons() {
    const canInstallPrompt = Boolean(state.deferredInstallPrompt);
    const canShowIosHint = !isStandaloneMode() && isIosSafari();
    const showInstall = canInstallPrompt || canShowIosHint;
    if (els.installAppLoginBtn) els.installAppLoginBtn.classList.toggle('hidden', !showInstall);
    if (els.installAppHeaderBtn) els.installAppHeaderBtn.classList.toggle('hidden', !showInstall);
  }

  async function triggerInstallApp() {
    if (state.deferredInstallPrompt) {
      state.deferredInstallPrompt.prompt();
      const choice = await state.deferredInstallPrompt.userChoice;
      if (choice && choice.outcome === 'accepted') {
        state.deferredInstallPrompt = null;
        updateInstallButtons();
      }
      return;
    }
    if (isIosSafari() && !isStandaloneMode()) {
      showToast('請點 Safari 工具列的「分享」圖示，再選「加入主畫面」即可安裝', 'success');
    }
  }

  // =========================================================================
  // Auth & Bootstrap
  // =========================================================================

  function getOAuthRedirectUri() {
    const url = new URL(window.location.href);
    url.hash = '';
    url.search = '';
    url.pathname = url.pathname.replace(/index\.html$/i, '');
    if (!url.pathname.endsWith('/')) {
      url.pathname += '/';
    }
    return url.toString();
  }

  function generateRandomToken(byteLen) {
    const len = byteLen || 16;
    if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
      const bytes = new Uint8Array(len);
      window.crypto.getRandomValues(bytes);
      return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    }
    return Math.random().toString(36).slice(2) + Date.now().toString(36);
  }

  function readTempStorage(key) {
    try {
      return sessionStorage.getItem(key) || localStorage.getItem(key) || '';
    } catch (_) {
      return '';
    }
  }

  function writeTempStorage(key, value) {
    try {
      if (value) {
        sessionStorage.setItem(key, value);
        localStorage.setItem(key, value);
      } else {
        sessionStorage.removeItem(key);
        localStorage.removeItem(key);
      }
    } catch (_) {
      // Ignore storage restrictions
    }
  }

  function startGoogleRedirectSignIn() {
    const cfg = getConfig();
    if (!cfg.GOOGLE_CLIENT_ID) {
      showToast('尚未設定 GOOGLE_CLIENT_ID', 'error');
      return;
    }
    const oauthState = generateRandomToken(16);
    const oauthNonce = generateRandomToken(16);
    writeTempStorage(OAUTH_STATE_KEY, oauthState);
    writeTempStorage(OAUTH_NONCE_KEY, oauthNonce);

    const params = new URLSearchParams({
      client_id: cfg.GOOGLE_CLIENT_ID,
      redirect_uri: getOAuthRedirectUri(),
      response_type: 'id_token',
      scope: 'openid email profile',
      nonce: oauthNonce,
      state: oauthState,
      prompt: 'select_account',
    });
    window.location.assign('https://accounts.google.com/o/oauth2/v2/auth?' + params.toString());
  }

  function consumeOAuthRedirectCallback() {
    const hash = window.location.hash || '';
    const search = window.location.search || '';
    const hasAuthHash =
      hash.includes('id_token=') || hash.includes('error=') || hash.includes('state=');
    const searchParams = new URLSearchParams(search);
    const searchError = searchParams.get('error');

    if (!hasAuthHash && !searchError) {
      return { token: '', error: '' };
    }

    const hashParams = new URLSearchParams(hash.replace(/^#/, ''));
    const idToken = hashParams.get('id_token') || '';
    const returnedState = hashParams.get('state') || '';
    const errorCode = hashParams.get('error') || searchError || '';
    const errorDesc =
      hashParams.get('error_description') || searchParams.get('error_description') || '';

    const expectedState = readTempStorage(OAUTH_STATE_KEY);
    const expectedNonce = readTempStorage(OAUTH_NONCE_KEY);
    writeTempStorage(OAUTH_STATE_KEY, '');
    writeTempStorage(OAUTH_NONCE_KEY, '');

    try {
      const cleanUrl = window.location.pathname + (searchError ? '' : window.location.search);
      window.history.replaceState(null, '', cleanUrl || './');
    } catch (_) {
      // Ignore history restrictions
    }

    if (errorCode) {
      if (errorCode === 'access_denied') {
        return { token: '', error: '已取消 Google 登入' };
      }
      return {
        token: '',
        error: 'Google 登入失敗：' + (errorDesc || errorCode),
      };
    }

    if (!idToken) {
      return { token: '', error: '' };
    }

    if (expectedState && returnedState !== expectedState) {
      return { token: '', error: 'Google 登入驗證狀態不符，請重新登入' };
    }

    const payload = parseJwtPayload(idToken);
    const cfg = getConfig();
    if (!payload || (cfg.GOOGLE_CLIENT_ID && payload.aud !== cfg.GOOGLE_CLIENT_ID)) {
      return { token: '', error: 'Google 登入憑證無效，請重試' };
    }
    if (expectedNonce && payload.nonce !== expectedNonce) {
      return { token: '', error: 'Google 登入安全性驗證未通過，請重試' };
    }

    return { token: idToken, error: '' };
  }

  function initGoogleSignIn() {
    if (els.inAppBrowserNotice) {
      els.inAppBrowserNotice.classList.toggle('hidden', !isInAppBrowser());
    }

    const cfg = getConfig();
    if (!cfg.GOOGLE_CLIENT_ID) {
      els.googleSignInArea.classList.add('hidden');
      els.clientIdNotice.classList.remove('hidden');
      return;
    }

    els.googleSignInArea.classList.remove('hidden');
    els.clientIdNotice.classList.add('hidden');

    // On mobile browsers & standalone PWAs, full-page OAuth redirect avoids
    // GIS popup / 2-step verification getting stuck on a blank gsi/transform page.
    if (isMobileOrStandalone()) {
      els.googleBtnWrap.classList.add('hidden');
      if (els.googleRedirectBtn) els.googleRedirectBtn.classList.remove('hidden');
      if (els.googleRedirectFallbackBtn) els.googleRedirectFallbackBtn.classList.add('hidden');
      return;
    }

    els.googleBtnWrap.classList.remove('hidden');
    if (els.googleRedirectBtn) els.googleRedirectBtn.classList.add('hidden');
    if (els.googleRedirectFallbackBtn) els.googleRedirectFallbackBtn.classList.remove('hidden');

    let attempts = 0;
    const tryInit = () => {
      if (!window.google || !window.google.accounts || !window.google.accounts.id) {
        attempts += 1;
        if (attempts >= 20) {
          els.googleBtnWrap.classList.add('hidden');
          if (els.googleRedirectBtn) els.googleRedirectBtn.classList.remove('hidden');
          if (els.googleRedirectFallbackBtn) els.googleRedirectFallbackBtn.classList.add('hidden');
          return;
        }
        setTimeout(tryInit, 200);
        return;
      }
      if (!state.gsiInitialized) {
        window.google.accounts.id.initialize({
          client_id: cfg.GOOGLE_CLIENT_ID,
          callback: onGoogleCredentialResponse,
        });
        state.gsiInitialized = true;
      }
      const wrapW = els.googleBtnWrap.clientWidth || 280;
      const btnWidth = Math.max(200, Math.min(280, wrapW));
      els.googleBtnWrap.innerHTML = '';
      window.google.accounts.id.renderButton(els.googleBtnWrap, {
        theme: 'outline',
        size: 'large',
        text: 'signin_with',
        shape: 'pill',
        width: btnWidth,
      });
    };

    tryInit();
  }

  async function onGoogleCredentialResponse(response) {
    if (!response || !response.credential) {
      showToast('未能取得 Google 登入憑證，請重試', 'error');
      return;
    }
    state.idToken = response.credential;
    writeStoredToken(state.idToken);
    await loadBootstrap();
  }

  async function loadBootstrap() {
    if (!state.idToken || isTokenExpired(state.idToken)) {
      state.idToken = '';
      writeStoredToken('');
      showView('login');
      initGoogleSignIn();
      return;
    }
    setLoading(true, '同步最新資料中...');
    try {
      const res = await apiCall('bootstrap');
      if (!res.ok) {
        showToast(res.error || '載入資料失敗', 'error');
        showView('login');
        initGoogleSignIn();
        return;
      }
      if (res.needsProfile) {
        els.setupEmailText.textContent = res.email || '';
        els.setupNameInput.value = res.suggestedName || '';
        showView('setup');
        return;
      }
      applyBootstrapData(res);
      showView('app');
    } catch (err) {
      showToast(err.message || '無法連線後端 API', 'error');
      showView('login');
      initGoogleSignIn();
    } finally {
      setLoading(false);
    }
  }

  function applyBootstrapData(data) {
    state.today = data.today || '';
    state.user = data.user;
    state.events = data.events || [];
    state.partners = data.partners || [];
    state.contacts = data.contacts || [];
    state.logs = data.logs || [];
    state.selectedContactIds.clear();
    renderApp();
  }

  function signOut() {
    state.idToken = '';
    writeStoredToken('');
    state.user = null;
    state.contacts = [];
    state.logs = [];
    state.selectedContactIds.clear();
    closeAllModals();
    if (window.google && window.google.accounts && window.google.accounts.id) {
      window.google.accounts.id.disableAutoSelect();
    }
    showView('login');
    initGoogleSignIn();
  }

  // =========================================================================
  // Rendering
  // =========================================================================

  function isAdmin() {
    return state.user && state.user.role === 'admin';
  }

  function renderApp() {
    if (!state.user) return;
    els.currentUserName.textContent = state.user.name || state.user.email;
    els.currentUserRoleBadge.textContent = isAdmin() ? '管理員' : '夥伴';

    document.querySelectorAll('.admin-only').forEach((el) => {
      el.classList.toggle('hidden', !isAdmin());
    });

    if (!isAdmin() && state.activeTab !== 'contacts') {
      switchTab('contacts');
    }

    renderFilterOptions();
    renderStats();
    renderContacts();

    if (isAdmin()) {
      renderEvents();
      renderPartners();
    }

    if (state.activeDetailContactId && !els.contactDetailModal.classList.contains('hidden')) {
      const exists = state.contacts.some((c) => c.contact_id === state.activeDetailContactId);
      if (exists) {
        renderContactDetail(state.activeDetailContactId);
      } else {
        closeModal('contactDetailModal');
      }
    }
  }

  function renderFilterOptions() {
    const prevEvent = els.filterEvent.value;
    const eventOptions = ['<option value="">所有活動</option>']
      .concat(
        state.events.map(
          (ev) =>
            `<option value="${escapeHtml(ev.event_id)}">${escapeHtml(ev.event_name)}${
              ev.event_date ? ' (' + escapeHtml(ev.event_date) + ')' : ''
            }</option>`
        )
      )
      .join('');
    els.filterEvent.innerHTML = eventOptions;
    els.filterEvent.value = prevEvent;

    if (isAdmin()) {
      const prevOwner = els.filterOwner.value;
      const partnerOpts = ['<option value="">所有負責夥伴</option>']
        .concat(
          state.partners.map(
            (p) => `<option value="${escapeHtml(p.partner_id)}">${escapeHtml(p.name)}</option>`
          )
        )
        .join('');
      els.filterOwner.innerHTML = partnerOpts;
      els.filterOwner.value = prevOwner;
    }
  }

  function renderStats() {
    const all = state.contacts;
    const overdue = all.filter((c) => c.is_overdue).length;
    const pending = all.filter((c) => c.status === '待追蹤').length;
    const ready = all.filter((c) => c.status === '可轉入關懷').length;
    const transferred = all.filter((c) => c.status === '已轉入').length;
    const inactive = all.filter((c) => c.status === '暫停' || c.status === '停止追蹤').length;

    els.statAll.textContent = all.length;
    els.statOverdue.textContent = overdue;
    els.statPending.textContent = pending;
    els.statReady.textContent = ready;
    els.statTransferred.textContent = transferred;
    els.statInactive.textContent = inactive;
  }

  function hasActiveFilters() {
    return Boolean(
      els.searchInput.value.trim() ||
        els.filterEvent.value ||
        els.filterStatus.value ||
        (isAdmin() && els.filterOwner.value)
    );
  }

  function clearAllFilters() {
    els.searchInput.value = '';
    els.filterEvent.value = '';
    els.filterStatus.value = '';
    if (isAdmin()) els.filterOwner.value = '';
    document.querySelectorAll('[data-quick-filter]').forEach((c) => {
      c.classList.toggle('active', c.dataset.quickFilter === 'all');
    });
    renderContacts();
  }

  function getFilteredContacts() {
    const q = els.searchInput.value.trim().toLowerCase();
    const eventId = els.filterEvent.value;
    const statusFilter = els.filterStatus.value;
    const ownerId = isAdmin() ? els.filterOwner.value : '';

    return state.contacts
      .filter((c) => {
        if (eventId && c.event_id !== eventId) return false;
        if (ownerId && c.owner_id !== ownerId) return false;
        if (statusFilter === 'overdue') {
          if (!c.is_overdue) return false;
        } else if (statusFilter === 'paused_stopped') {
          if (c.status !== '暫停' && c.status !== '停止追蹤') return false;
        } else if (statusFilter && c.status !== statusFilter) {
          return false;
        }

        if (q) {
          const hay = [
            c.nickname,
            c.contact_info,
            c.channel,
            c.event_name,
            c.notes,
            c.contact_partner_name,
            c.owner_name,
          ]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (a.is_overdue !== b.is_overdue) return a.is_overdue ? -1 : 1;
        return String(b.contact_date || '').localeCompare(String(a.contact_date || ''));
      });
  }

  function statusBadgeClass(status) {
    switch (status) {
      case '待追蹤':
        return 'status-pending';
      case '可轉入關懷':
        return 'status-ready';
      case '已轉入':
        return 'status-transferred';
      case '暫停':
        return 'status-paused';
      case '停止追蹤':
        return 'status-stopped';
      default:
        return 'status-pending';
    }
  }

  function renderContacts() {
    const filtered = getFilteredContacts();
    const filtering = hasActiveFilters();

    if (els.filterResultBar) {
      els.filterResultBar.classList.toggle('hidden', !filtering);
      if (filtering) {
        els.filterResultMeta.textContent = `顯示 ${filtered.length} / ${state.contacts.length} 筆`;
      }
    }

    if (filtered.length === 0) {
      els.contactList.innerHTML = filtering
        ? '<div class="empty-state">找不到符合篩選條件的名單，請試著清除篩選條件。</div>'
        : '<div class="empty-state">目前還沒有新朋友名單，點擊「+ 新增新朋友」開始記錄。</div>';
      updateBatchSelectionUI(filtered);
      return;
    }

    els.contactList.innerHTML = filtered
      .map((c) => {
        const checked = state.selectedContactIds.has(c.contact_id) ? 'checked' : '';
        const infoDisplay = c.contact_info
          ? `${escapeHtml(c.channel)}：<strong>${escapeHtml(c.contact_info)}</strong>`
          : `<strong>${escapeHtml(c.channel)}</strong>`;

        const checkboxHtml = isAdmin()
          ? `<input type="checkbox" class="contact-select-cb" data-id="${escapeHtml(c.contact_id)}" ${checked} aria-label="選取 ${escapeHtml(c.nickname)}">`
          : '';

        const overdueBadge = c.is_overdue
          ? `<span class="overdue-badge">已過 ${Number(c.days_since_last_action || 0)} 天</span>`
          : '';

        const notesHtml = c.notes
          ? `<p class="contact-notes-preview">${escapeHtml(c.notes)}</p>`
          : '';

        return `
          <article class="contact-card ${c.is_overdue ? 'is-overdue' : ''}" data-contact-id="${escapeHtml(c.contact_id)}">
            <div class="contact-card-top">
              <div class="contact-title-group">
                ${checkboxHtml}
                <h3 class="contact-nickname">${escapeHtml(c.nickname)}</h3>
              </div>
              <div class="badge-group">
                ${overdueBadge}
                <span class="status-badge ${statusBadgeClass(c.status)}">${escapeHtml(c.status)}</span>
              </div>
            </div>

            <div class="contact-meta">
              <div>${infoDisplay}</div>
              <div>活動：<strong>${escapeHtml(c.event_name)}</strong>（${escapeHtml(c.contact_date)}）</div>
              <div>負責追蹤：<strong>${escapeHtml(c.owner_name)}</strong> ・ 最後行動：${escapeHtml(c.last_action_date || c.contact_date)}</div>
            </div>

            ${notesHtml}

            <div class="contact-card-footer">
              <span class="counts-text">成功 ${Number(c.success_count || 0)} 次 ・ 未回應 ${Number(c.no_reply_count || 0)} 次</span>
              <button type="button" class="btn btn-sm btn-outline open-detail-btn" data-id="${escapeHtml(c.contact_id)}">查看 / 記錄聯繫</button>
            </div>
          </article>
        `;
      })
      .join('');

    updateBatchSelectionUI(filtered);
  }

  function updateBatchSelectionUI(visibleContacts) {
    if (!isAdmin()) return;
    const count = state.selectedContactIds.size;
    els.selectedCountText.textContent = `已選 ${count} 筆`;
    els.openReassignBtn.disabled = count === 0;
    const visibleIds = (visibleContacts || getFilteredContacts()).map((c) => c.contact_id);
    els.selectAllVisibleCheckbox.checked =
      visibleIds.length > 0 && visibleIds.every((id) => state.selectedContactIds.has(id));
  }

  function renderEvents() {
    if (state.events.length === 0) {
      els.eventList.innerHTML = '<div class="empty-state">尚未建立任何活動。</div>';
      return;
    }

    els.eventList.innerHTML = state.events
      .map((ev) => {
        const active = ev.is_active === true || String(ev.is_active).toLowerCase() === 'true';
        return `
          <article class="manage-card">
            <div class="manage-card-head">
              <div>
                <h3 class="manage-card-title">${escapeHtml(ev.event_name)}</h3>
                <div class="muted-text">代碼：${escapeHtml(ev.event_id)} ・ 日期：${escapeHtml(ev.event_date || '-')}</div>
              </div>
              <span class="status-badge ${active ? 'status-ready' : 'status-paused'}">${active ? '啟用中' : '已停用'}</span>
            </div>
            <div class="manage-card-actions">
              <button type="button" class="btn btn-sm btn-outline edit-event-btn" data-event-id="${escapeHtml(ev.event_id)}">編輯</button>
              <button type="button" class="btn btn-sm btn-ghost toggle-event-btn" data-event-id="${escapeHtml(ev.event_id)}">${active ? '設為停用' : '重新啟用'}</button>
            </div>
          </article>
        `;
      })
      .join('');
  }

  function renderPartners() {
    if (state.partners.length === 0) {
      els.partnerList.innerHTML = '<div class="empty-state">尚無夥伴資料。</div>';
      return;
    }

    els.partnerList.innerHTML = state.partners
      .map((p) => {
        const isSelf = state.user && p.partner_id === state.user.partner_id;
        const active = p.is_active === true || String(p.is_active).toLowerCase() === 'true';
        const roleLabel = p.role === 'admin' ? '管理員' : '一般夥伴';
        return `
          <article class="manage-card">
            <div class="manage-card-head">
              <div>
                <h3 class="manage-card-title">${escapeHtml(p.name)}${isSelf ? '（我）' : ''}</h3>
                <div class="muted-text">${escapeHtml(p.email || '')}</div>
              </div>
              <div class="badge-group">
                <span class="status-badge ${p.role === 'admin' ? 'status-transferred' : 'status-pending'}">${roleLabel}</span>
                <span class="status-badge ${active ? 'status-ready' : 'status-stopped'}">${active ? '啟用' : '停用'}</span>
              </div>
            </div>
            <div class="manage-card-actions">
              <button type="button" class="btn btn-sm btn-outline toggle-partner-role-btn" data-partner-id="${escapeHtml(p.partner_id)}" ${isSelf ? 'disabled' : ''}>
                ${p.role === 'admin' ? '改為一般夥伴' : '設為管理員'}
              </button>
              <button type="button" class="btn btn-sm ${active ? 'btn-danger-outline' : 'btn-outline'} toggle-partner-active-btn" data-partner-id="${escapeHtml(p.partner_id)}" ${isSelf ? 'disabled' : ''}>
                ${active ? '停用帳號' : '啟用帳號'}
              </button>
            </div>
          </article>
        `;
      })
      .join('');
  }

  // =========================================================================
  // Contact Form & Duplicate Warning
  // =========================================================================

  function updateContactInfoRequirement() {
    const isLineAdded = els.cfChannel.value === '已加 LINE 好友';
    els.cfContactInfoReq.classList.toggle('hidden', isLineAdded);
  }

  function openContactForm(contact) {
    const activeEvents = state.events.filter(
      (ev) => ev.is_active === true || String(ev.is_active).toLowerCase() === 'true'
    );
    const eventPool = contact
      ? state.events
      : activeEvents.length > 0
      ? activeEvents
      : state.events;

    els.cfEventId.innerHTML = eventPool
      .map(
        (ev) =>
          `<option value="${escapeHtml(ev.event_id)}">${escapeHtml(ev.event_name)}${
            ev.event_date ? ' (' + escapeHtml(ev.event_date) + ')' : ''
          }</option>`
      )
      .join('');

    const activePartners = state.partners.filter(
      (p) => p.is_active === undefined || p.is_active === true || String(p.is_active).toLowerCase() === 'true'
    );
    els.cfOwnerId.innerHTML = activePartners
      .map((p) => `<option value="${escapeHtml(p.partner_id)}">${escapeHtml(p.name)}</option>`)
      .join('');

    els.duplicateWarningBox.classList.add('hidden');
    state.pendingContactPayload = null;

    if (contact) {
      els.contactFormTitle.textContent = '編輯新朋友資料';
      els.cfContactId.value = contact.contact_id;
      els.cfNickname.value = contact.nickname || '';
      els.cfContactDate.value = contact.contact_date || todayLocalStr();
      els.cfEventId.value = contact.event_id || '';
      els.cfChannel.value = contact.channel || '已加 LINE 好友';
      els.cfContactInfo.value = contact.contact_info || '';
      els.cfContactPartnerName.value = contact.contact_partner_name || '';
      els.cfOwnerId.value = contact.owner_id || (state.user ? state.user.partner_id : '');
      els.cfConsent.checked = Boolean(contact.consent);
      els.cfNotes.value = contact.notes || '';
    } else {
      els.contactFormTitle.textContent = '新增新朋友';
      els.cfContactId.value = '';
      els.cfNickname.value = '';
      els.cfContactDate.value = todayLocalStr();
      if (eventPool.length > 0) els.cfEventId.value = eventPool[0].event_id;
      els.cfChannel.value = '已加 LINE 好友';
      els.cfContactInfo.value = '';
      els.cfContactPartnerName.value = state.user ? state.user.name : '';
      els.cfOwnerId.value = state.user ? state.user.partner_id : '';
      els.cfConsent.checked = true;
      els.cfNotes.value = '';
    }

    updateContactInfoRequirement();
    openModal('contactFormModal');
  }

  async function submitContactForm(forceCreate) {
    const contactId = els.cfContactId.value.trim();
    const payload = {
      contact_id: contactId || undefined,
      nickname: els.cfNickname.value.trim(),
      contact_date: els.cfContactDate.value,
      event_id: els.cfEventId.value,
      channel: els.cfChannel.value,
      contact_info: els.cfContactInfo.value.trim(),
      contact_partner_name: els.cfContactPartnerName.value.trim(),
      owner_id: els.cfOwnerId.value,
      consent: els.cfConsent.checked,
      notes: els.cfNotes.value.trim(),
    };

    els.cfSubmitBtn.disabled = true;
    els.forceCreateBtn.disabled = true;
    try {
      const action = contactId ? 'updateContact' : 'createContact';
      const res = await apiCall(action, {
        contact: payload,
        forceCreate: Boolean(forceCreate),
      });

      if (!res.ok && res.code === 'DUPLICATE_WARNING') {
        state.pendingContactPayload = payload;
        els.duplicateList.innerHTML = (res.duplicates || [])
          .map(
            (d) =>
              `<li><strong>${escapeHtml(d.nickname)}</strong>（${escapeHtml(d.event_name)} / ${escapeHtml(
                d.channel
              )}${d.contact_info ? '：' + escapeHtml(d.contact_info) : ''}，負責：${escapeHtml(
                d.owner_name
              )}，狀態：${escapeHtml(d.status)}）</li>`
          )
          .join('');
        els.duplicateWarningBox.classList.remove('hidden');
        return;
      }

      if (!res.ok) {
        showToast(res.error || '儲存失敗', 'error');
        return;
      }

      upsertContactInState(res.contact);
      closeModal('contactFormModal');
      renderApp();

      if (res.assignedToOther) {
        showToast('已建立名單並轉派給指定負責夥伴', 'success');
      } else {
        showToast(contactId ? '已更新新朋友資料' : '已新增新朋友資料', 'success');
      }
    } catch (err) {
      showToast(err.message || '儲存時發生錯誤', 'error');
    } finally {
      els.cfSubmitBtn.disabled = false;
      els.forceCreateBtn.disabled = false;
    }
  }

  function upsertContactInState(contact) {
    if (!contact) return;
    const idx = state.contacts.findIndex((c) => c.contact_id === contact.contact_id);
    if (idx === -1) {
      state.contacts.unshift(contact);
    } else {
      state.contacts[idx] = contact;
    }
  }

  // =========================================================================
  // Contact Detail & Followup Logs
  // =========================================================================

  function openContactDetail(contactId) {
    state.activeDetailContactId = contactId;
    resetLogForm();
    renderContactDetail(contactId);
    openModal('contactDetailModal');
  }

  function renderQuickContactBar(contact) {
    if (!els.detailQuickContactBar) return;
    const info = String(contact.contact_info || '').trim();
    if (!info) {
      els.detailQuickContactBar.innerHTML = '';
      els.detailQuickContactBar.classList.add('hidden');
      return;
    }

    const actions = [];
    actions.push(
      `<button type="button" class="btn btn-sm btn-outline copy-contact-info-btn" data-copy-text="${escapeHtml(info)}">複製聯絡資訊</button>`
    );

    if (contact.channel === '手機號碼') {
      const telClean = info.replace(/[^+\d]/g, '');
      if (telClean) {
        actions.push(
          `<a class="btn btn-sm btn-outline" href="tel:${escapeHtml(telClean)}">撥打電話</a>`
        );
      }
    } else if (contact.channel === 'Email' && info.includes('@')) {
      actions.push(
        `<a class="btn btn-sm btn-outline" href="mailto:${escapeHtml(info)}">寄送 Email</a>`
      );
    } else if (contact.channel === 'Instagram') {
      const handle = info.replace(/^@+/, '').replace(/\s+/g, '');
      if (/^[A-Za-z0-9._]+$/.test(handle)) {
        actions.push(
          `<a class="btn btn-sm btn-outline" href="https://instagram.com/${escapeHtml(handle)}" target="_blank" rel="noopener noreferrer">開啟 IG</a>`
        );
      }
    }

    els.detailQuickContactBar.innerHTML = actions.join('');
    els.detailQuickContactBar.classList.remove('hidden');
  }

  function renderContactDetail(contactId) {
    const contact = state.contacts.find((c) => c.contact_id === contactId);
    if (!contact) return;

    els.detailNickname.textContent = contact.nickname;
    els.detailStatusBadge.textContent = contact.status;
    els.detailStatusBadge.className = 'status-badge ' + statusBadgeClass(contact.status);
    els.detailOverdueBadge.classList.toggle('hidden', !contact.is_overdue);
    els.detailSubMeta.textContent = `編號 ${contact.contact_id} ・ 建檔：${contact.created_by_name || '-'}`;

    const infoItems = [
      { label: '外展活動', value: `${contact.event_name}（${contact.contact_date}）` },
      { label: '聯絡管道', value: contact.channel },
      { label: '聯絡資訊', value: contact.contact_info || '（已加 LINE 好友）' },
      { label: '現場接觸夥伴', value: contact.contact_partner_name || '-' },
      { label: '負責追蹤夥伴', value: contact.owner_name || '-' },
      { label: '同意後續聯繫', value: contact.consent ? '是' : '否' },
      { label: '最後行動日期', value: `${contact.last_action_date || '-'}（已過 ${Number(contact.days_since_last_action || 0)} 天）` },
      { label: '聯繫統計', value: `成功 ${Number(contact.success_count || 0)} 次 / 未回應 ${Number(contact.no_reply_count || 0)} 次` },
    ];
    if (contact.notes) {
      infoItems.push({ label: '現場備註', value: contact.notes });
    }

    els.detailInfoGrid.innerHTML = infoItems
      .map(
        (item) => `
        <div class="detail-info-item">
          <span class="detail-info-label">${escapeHtml(item.label)}</span>
          <span class="detail-info-value">${escapeHtml(item.value)}</span>
        </div>`
      )
      .join('');

    renderQuickContactBar(contact);

    els.detailTransferBtn.classList.toggle('hidden', contact.status !== '可轉入關懷');
    els.detailUndoTransferBtn.classList.toggle('hidden', contact.status !== '已轉入');

    const contactLogs = state.logs
      .filter((l) => l.contact_id === contactId)
      .sort((a, b) => String(b.followup_date || '').localeCompare(String(a.followup_date || '')));

    if (contactLogs.length === 0) {
      els.detailTimeline.innerHTML = '<div class="empty-state">尚無聯繫紀錄，請在上方新增第一筆聯繫結果。</div>';
      return;
    }

    els.detailTimeline.innerHTML = contactLogs
      .map((l) => {
        const outcomeClass =
          l.outcome === '成功聯繫'
            ? 'outcome-success'
            : l.outcome === '未回應'
            ? 'outcome-noreply'
            : 'outcome-stop';
        return `
          <div class="timeline-item">
            <div class="timeline-item-head">
              <div>
                <strong>${escapeHtml(l.followup_date)}</strong>
                <span class="muted-text"> ・ ${escapeHtml(l.method)} ・ 記錄者：${escapeHtml(l.partner_name)}</span>
              </div>
              <span class="outcome-badge ${outcomeClass}">${escapeHtml(l.outcome)}</span>
            </div>
            ${l.summary ? `<p class="timeline-item-summary">${escapeHtml(l.summary)}</p>` : ''}
            <div class="timeline-item-actions">
              <button type="button" class="btn btn-sm btn-ghost edit-log-btn" data-log-id="${escapeHtml(l.log_id)}">編輯</button>
              <button type="button" class="btn btn-sm btn-ghost delete-log-btn" data-log-id="${escapeHtml(l.log_id)}">刪除</button>
            </div>
          </div>
        `;
      })
      .join('');
  }

  function resetLogForm() {
    els.lfLogId.value = '';
    els.lfDate.value = todayLocalStr();
    els.lfMethod.value = 'LINE 訊息';
    els.lfOutcome.value = '成功聯繫';
    els.lfSummary.value = '';
    els.logFormHeading.textContent = '新增聯繫紀錄';
    els.lfSubmitBtn.textContent = '新增聯繫紀錄';
    els.cancelLogEditBtn.classList.add('hidden');
  }

  function startEditLog(logId) {
    const log = state.logs.find((l) => l.log_id === logId);
    if (!log) return;
    els.lfLogId.value = log.log_id;
    els.lfDate.value = log.followup_date || todayLocalStr();
    els.lfMethod.value = log.method || 'LINE 訊息';
    els.lfOutcome.value = log.outcome || '成功聯繫';
    els.lfSummary.value = log.summary || '';
    els.logFormHeading.textContent = '編輯聯繫紀錄';
    els.lfSubmitBtn.textContent = '更新紀錄';
    els.cancelLogEditBtn.classList.remove('hidden');
  }

  async function submitFollowupLog(e) {
    e.preventDefault();
    const contactId = state.activeDetailContactId;
    if (!contactId) return;

    const logPayload = {
      contact_id: contactId,
      log_id: els.lfLogId.value.trim() || undefined,
      followup_date: els.lfDate.value,
      method: els.lfMethod.value,
      outcome: els.lfOutcome.value,
      summary: els.lfSummary.value.trim(),
    };

    els.lfSubmitBtn.disabled = true;
    try {
      const res = await apiCall('saveFollowupLog', { log: logPayload });
      if (!res.ok) {
        showToast(res.error || '儲存聯繫紀錄失敗', 'error');
        return;
      }

      const idx = state.logs.findIndex((l) => l.log_id === res.log.log_id);
      if (idx === -1) {
        state.logs.unshift(res.log);
      } else {
        state.logs[idx] = res.log;
      }
      upsertContactInState(res.contact);
      resetLogForm();
      renderApp();
      showToast(logPayload.log_id ? '已更新聯繫紀錄' : '已新增聯繫紀錄', 'success');
    } catch (err) {
      showToast(err.message || '儲存聯繫紀錄時發生錯誤', 'error');
    } finally {
      els.lfSubmitBtn.disabled = false;
    }
  }

  async function deleteFollowupLog(logId) {
    const contactId = state.activeDetailContactId;
    if (!contactId || !logId) return;
    if (!window.confirm('確定要刪除這筆聯繫紀錄嗎？')) return;

    try {
      const res = await apiCall('deleteFollowupLog', { contact_id: contactId, log_id: logId });
      if (!res.ok) {
        showToast(res.error || '刪除紀錄失敗', 'error');
        return;
      }
      state.logs = state.logs.filter((l) => l.log_id !== logId);
      upsertContactInState(res.contact);
      renderApp();
      showToast('已刪除聯繫紀錄', 'success');
    } catch (err) {
      showToast(err.message || '刪除時發生錯誤', 'error');
    }
  }

  async function toggleTransferState(markAsTransferred) {
    const contactId = state.activeDetailContactId;
    if (!contactId) return;
    const action = markAsTransferred ? 'markTransferred' : 'undoTransferred';

    try {
      const res = await apiCall(action, { contact_id: contactId });
      if (!res.ok) {
        showToast(res.error || '更新轉入狀態失敗', 'error');
        return;
      }
      upsertContactInState(res.contact);
      renderApp();
      showToast(markAsTransferred ? '已標記為「已轉入」' : '已取消「已轉入」標記', 'success');
    } catch (err) {
      showToast(err.message || '操作失敗', 'error');
    }
  }

  async function deleteActiveContact() {
    const contactId = state.activeDetailContactId;
    if (!contactId) return;
    if (!window.confirm('確定要永久刪除此筆新朋友資料與所有聯繫紀錄嗎？')) return;

    try {
      const res = await apiCall('deleteContact', { contact_id: contactId });
      if (!res.ok) {
        showToast(res.error || '刪除名單失敗', 'error');
        return;
      }
      state.contacts = state.contacts.filter((c) => c.contact_id !== contactId);
      state.logs = state.logs.filter((l) => l.contact_id !== contactId);
      state.selectedContactIds.delete(contactId);
      closeModal('contactDetailModal');
      renderApp();
      showToast('已刪除名單', 'success');
    } catch (err) {
      showToast(err.message || '刪除失敗', 'error');
    }
  }

  // =========================================================================
  // Admin Actions
  // =========================================================================

  function openReassignModal() {
    const count = state.selectedContactIds.size;
    if (count === 0) return;
    els.reassignSummaryText.textContent = `將把已選取的 ${count} 筆名單重新指派給：`;

    const activePartners = state.partners.filter(
      (p) => p.is_active === true || String(p.is_active).toLowerCase() === 'true'
    );
    els.reassignOwnerSelect.innerHTML = activePartners
      .map((p) => `<option value="${escapeHtml(p.partner_id)}">${escapeHtml(p.name)}</option>`)
      .join('');
    openModal('reassignModal');
  }

  async function submitReassign(e) {
    e.preventDefault();
    const contactIds = Array.from(state.selectedContactIds);
    const ownerId = els.reassignOwnerSelect.value;
    if (contactIds.length === 0 || !ownerId) return;

    els.reassignSubmitBtn.disabled = true;
    try {
      const res = await apiCall('reassignContacts', {
        contact_ids: contactIds,
        owner_id: ownerId,
      });
      if (!res.ok) {
        showToast(res.error || '改派失敗', 'error');
        return;
      }
      (res.updatedContacts || []).forEach(upsertContactInState);
      state.selectedContactIds.clear();
      closeModal('reassignModal');
      renderApp();
      showToast('已完成批次改派', 'success');
    } catch (err) {
      showToast(err.message || '改派時發生錯誤', 'error');
    } finally {
      els.reassignSubmitBtn.disabled = false;
    }
  }

  function openEventForm(eventObj) {
    if (eventObj) {
      els.eventFormTitle.textContent = '編輯活動';
      els.efEventId.value = eventObj.event_id;
      els.efEventName.value = eventObj.event_name || '';
      els.efEventDate.value = eventObj.event_date || todayLocalStr();
      els.efIsActive.checked =
        eventObj.is_active === true || String(eventObj.is_active).toLowerCase() === 'true';
    } else {
      els.eventFormTitle.textContent = '新增活動';
      els.efEventId.value = '';
      els.efEventName.value = '';
      els.efEventDate.value = todayLocalStr();
      els.efIsActive.checked = true;
    }
    openModal('eventFormModal');
  }

  async function saveEventPayload(eventData, closeOnSuccess) {
    const res = await apiCall('saveEvent', { event: eventData });
    if (!res.ok) {
      showToast(res.error || '儲存活動失敗', 'error');
      return false;
    }
    const idx = state.events.findIndex((ev) => ev.event_id === res.event.event_id);
    if (idx === -1) {
      state.events.push(res.event);
    } else {
      state.events[idx] = res.event;
    }
    if (closeOnSuccess) closeModal('eventFormModal');
    renderApp();
    showToast('已儲存活動設定', 'success');
    return true;
  }

  async function updatePartner(partnerId, nextRole, nextActive) {
    try {
      const res = await apiCall('updatePartnerRole', {
        partner_id: partnerId,
        role: nextRole,
        is_active: nextActive,
      });
      if (!res.ok) {
        showToast(res.error || '更新夥伴權限失敗', 'error');
        return;
      }
      const idx = state.partners.findIndex((p) => p.partner_id === res.partner.partner_id);
      if (idx !== -1) state.partners[idx] = res.partner;
      renderApp();
      showToast('已更新夥伴設定', 'success');
    } catch (err) {
      showToast(err.message || '更新夥伴時發生錯誤', 'error');
    }
  }

  // =========================================================================
  // Tabs & Event Listeners
  // =========================================================================

  function switchTab(tabName) {
    state.activeTab = tabName;
    document.querySelectorAll('.nav-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tabName);
    });
    els.tabContacts.classList.toggle('hidden', tabName !== 'contacts');
    els.tabEvents.classList.toggle('hidden', tabName !== 'events');
    els.tabPartners.classList.toggle('hidden', tabName !== 'partners');
    updateMobileFabVisibility();
  }

  function bindEvents() {
    // Modal close buttons, backdrop click & Escape key
    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
    });
    document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) closeModal(backdrop.id);
      });
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        const openModals = Array.from(document.querySelectorAll('.modal-backdrop:not(.hidden)'));
        if (openModals.length > 0) {
          closeModal(openModals[openModals.length - 1].id);
        }
      }
    });

    // Redirect sign-in buttons (mobile primary + desktop fallback)
    if (els.googleRedirectBtn) {
      els.googleRedirectBtn.addEventListener('click', startGoogleRedirectSignIn);
    }
    if (els.googleRedirectFallbackBtn) {
      els.googleRedirectFallbackBtn.addEventListener('click', startGoogleRedirectSignIn);
    }

    // Copy URL for in-app browsers
    if (els.copyAppUrlBtn) {
      els.copyAppUrlBtn.addEventListener('click', async () => {
        const ok = await copyToClipboard(window.location.href);
        showToast(
          ok ? '已複製網址，請改用 Safari 或 Chrome 開啟' : '請手動複製網址列並用 Safari / Chrome 開啟',
          ok ? 'success' : 'error'
        );
      });
    }

    // PWA Install buttons
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      state.deferredInstallPrompt = e;
      updateInstallButtons();
    });
    window.addEventListener('appinstalled', () => {
      state.deferredInstallPrompt = null;
      updateInstallButtons();
      showToast('已成功安裝到您的裝置！', 'success');
    });
    if (els.installAppLoginBtn) els.installAppLoginBtn.addEventListener('click', triggerInstallApp);
    if (els.installAppHeaderBtn) els.installAppHeaderBtn.addEventListener('click', triggerInstallApp);

    // Profile setup
    els.profileSetupForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = els.setupNameInput.value.trim();
      if (!name) return;
      els.profileSetupSubmitBtn.disabled = true;
      try {
        const res = await apiCall('registerProfile', { name });
        if (!res.ok) {
          showToast(res.error || '註冊失敗', 'error');
          return;
        }
        applyBootstrapData(res);
        showView('app');
        showToast('歡迎加入！', 'success');
      } catch (err) {
        showToast(err.message || '註冊時發生錯誤', 'error');
      } finally {
        els.profileSetupSubmitBtn.disabled = false;
      }
    });
    els.profileSetupSignOutBtn.addEventListener('click', signOut);

    // Header actions
    els.signOutBtn.addEventListener('click', signOut);
    els.refreshBtn.addEventListener('click', loadBootstrap);
    els.editMyNameBtn.addEventListener('click', () => {
      els.myNewNameInput.value = state.user ? state.user.name : '';
      openModal('editNameModal');
    });
    els.editNameForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = els.myNewNameInput.value.trim();
      if (!name) return;
      els.editNameSubmitBtn.disabled = true;
      try {
        const res = await apiCall('updateMyName', { name });
        if (!res.ok) {
          showToast(res.error || '修改名稱失敗', 'error');
          return;
        }
        state.user = res.user;
        const pIdx = state.partners.findIndex((p) => p.partner_id === res.user.partner_id);
        if (pIdx !== -1) state.partners[pIdx].name = res.user.name;
        closeModal('editNameModal');
        renderApp();
        showToast('已更新顯示名稱', 'success');
      } catch (err) {
        showToast(err.message || '修改失敗', 'error');
      } finally {
        els.editNameSubmitBtn.disabled = false;
      }
    });

    // Tabs
    document.querySelectorAll('.nav-tab').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    // Quick stat filter chips
    document.querySelectorAll('[data-quick-filter]').forEach((chip) => {
      chip.addEventListener('click', () => {
        document.querySelectorAll('[data-quick-filter]').forEach((c) => c.classList.remove('active'));
        chip.classList.add('active');
        const val = chip.dataset.quickFilter;
        els.filterStatus.value = val === 'all' ? '' : val;
        renderContacts();
      });
    });

    // Search & Filters
    els.searchInput.addEventListener('input', renderContacts);
    els.filterEvent.addEventListener('change', renderContacts);
    els.filterStatus.addEventListener('change', () => {
      const val = els.filterStatus.value || 'all';
      document.querySelectorAll('[data-quick-filter]').forEach((c) => {
        c.classList.toggle('active', c.dataset.quickFilter === val);
      });
      renderContacts();
    });
    els.filterOwner.addEventListener('change', renderContacts);
    if (els.clearFiltersBtn) {
      els.clearFiltersBtn.addEventListener('click', clearAllFilters);
    }

    // Contact list delegation (checkbox, detail button, or card tap)
    els.contactList.addEventListener('click', (e) => {
      const cb = e.target.closest('.contact-select-cb');
      if (cb) {
        if (cb.checked) {
          state.selectedContactIds.add(cb.dataset.id);
        } else {
          state.selectedContactIds.delete(cb.dataset.id);
        }
        updateBatchSelectionUI();
        return;
      }
      const openBtn = e.target.closest('.open-detail-btn');
      if (openBtn) {
        openContactDetail(openBtn.dataset.id);
        return;
      }
      const card = e.target.closest('.contact-card');
      if (card && !e.target.closest('button, a, input, label')) {
        openContactDetail(card.dataset.contactId);
      }
    });

    els.selectAllVisibleCheckbox.addEventListener('change', () => {
      const visible = getFilteredContacts();
      if (els.selectAllVisibleCheckbox.checked) {
        visible.forEach((c) => state.selectedContactIds.add(c.contact_id));
      } else {
        visible.forEach((c) => state.selectedContactIds.delete(c.contact_id));
      }
      renderContacts();
    });

    // Contact form (toolbar button + mobile FAB)
    els.newContactBtn.addEventListener('click', () => openContactForm(null));
    if (els.mobileNewContactFab) {
      els.mobileNewContactFab.addEventListener('click', () => openContactForm(null));
    }
    els.cfChannel.addEventListener('change', updateContactInfoRequirement);
    els.contactForm.addEventListener('submit', (e) => {
      e.preventDefault();
      submitContactForm(false);
    });
    els.forceCreateBtn.addEventListener('click', () => submitContactForm(true));

    // Detail modal quick copy & actions
    if (els.detailQuickContactBar) {
      els.detailQuickContactBar.addEventListener('click', async (e) => {
        const copyBtn = e.target.closest('.copy-contact-info-btn');
        if (!copyBtn) return;
        const ok = await copyToClipboard(copyBtn.dataset.copyText || '');
        showToast(ok ? '已複製聯絡資訊' : '複製失敗，請手動選取複製', ok ? 'success' : 'error');
      });
    }
    els.detailEditBtn.addEventListener('click', () => {
      const contact = state.contacts.find((c) => c.contact_id === state.activeDetailContactId);
      if (!contact) return;
      closeModal('contactDetailModal');
      openContactForm(contact);
    });
    els.detailTransferBtn.addEventListener('click', () => toggleTransferState(true));
    els.detailUndoTransferBtn.addEventListener('click', () => toggleTransferState(false));
    els.detailDeleteBtn.addEventListener('click', deleteActiveContact);

    // Followup logs
    els.followupForm.addEventListener('submit', submitFollowupLog);
    els.cancelLogEditBtn.addEventListener('click', resetLogForm);
    els.detailTimeline.addEventListener('click', (e) => {
      const editBtn = e.target.closest('.edit-log-btn');
      if (editBtn) {
        startEditLog(editBtn.dataset.logId);
        return;
      }
      const delBtn = e.target.closest('.delete-log-btn');
      if (delBtn) {
        deleteFollowupLog(delBtn.dataset.logId);
      }
    });

    // Admin batch reassign
    els.openReassignBtn.addEventListener('click', openReassignModal);
    els.reassignForm.addEventListener('submit', submitReassign);

    // Admin events
    els.newEventBtn.addEventListener('click', () => openEventForm(null));
    els.eventForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      els.efSubmitBtn.disabled = true;
      try {
        await saveEventPayload(
          {
            event_id: els.efEventId.value.trim() || undefined,
            event_name: els.efEventName.value.trim(),
            event_date: els.efEventDate.value,
            is_active: els.efIsActive.checked,
          },
          true
        );
      } finally {
        els.efSubmitBtn.disabled = false;
      }
    });
    els.eventList.addEventListener('click', async (e) => {
      const editBtn = e.target.closest('.edit-event-btn');
      if (editBtn) {
        const ev = state.events.find((item) => item.event_id === editBtn.dataset.eventId);
        if (ev) openEventForm(ev);
        return;
      }
      const toggleBtn = e.target.closest('.toggle-event-btn');
      if (toggleBtn) {
        const ev = state.events.find((item) => item.event_id === toggleBtn.dataset.eventId);
        if (!ev) return;
        const active = ev.is_active === true || String(ev.is_active).toLowerCase() === 'true';
        await saveEventPayload(
          {
            event_id: ev.event_id,
            event_name: ev.event_name,
            event_date: ev.event_date,
            is_active: !active,
          },
          false
        );
      }
    });

    // Admin partners
    els.partnerList.addEventListener('click', (e) => {
      const roleBtn = e.target.closest('.toggle-partner-role-btn');
      if (roleBtn) {
        const p = state.partners.find((item) => item.partner_id === roleBtn.dataset.partnerId);
        if (!p) return;
        const active = p.is_active === true || String(p.is_active).toLowerCase() === 'true';
        const nextRole = p.role === 'admin' ? 'partner' : 'admin';
        updatePartner(p.partner_id, nextRole, active);
        return;
      }
      const activeBtn = e.target.closest('.toggle-partner-active-btn');
      if (activeBtn) {
        const p = state.partners.find((item) => item.partner_id === activeBtn.dataset.partnerId);
        if (!p) return;
        const active = p.is_active === true || String(p.is_active).toLowerCase() === 'true';
        updatePartner(p.partner_id, p.role, !active);
      }
    });

    // Check token expiry when returning to PWA/tab from background
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && state.user && isTokenExpired(state.idToken)) {
        handleExpiredSession();
      }
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    cacheElements();
    bindEvents();

    const oauthResult = consumeOAuthRedirectCallback();
    if (oauthResult.token) {
      state.idToken = oauthResult.token;
      writeStoredToken(state.idToken);
    } else if (oauthResult.error) {
      showToast(oauthResult.error, 'error');
    }

    registerServiceWorker();
    updateInstallButtons();
    initGoogleSignIn();
    if (state.idToken && !isTokenExpired(state.idToken)) {
      loadBootstrap();
    } else {
      if (state.idToken) {
        state.idToken = '';
        writeStoredToken('');
      }
      showView('login');
    }
  });
})();
