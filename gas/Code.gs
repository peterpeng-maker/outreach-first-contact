/**
 * 外展第一次接觸紀錄系統 - Google Apps Script 後端 API
 *
 * 部署方式：
 * 1. 建立一個新的 Google 試算表，打開「擴充功能 -> Apps Script」。
 * 2. 將此檔案內容貼入 Code.gs，並依需求設定下方的 CONFIG。
 * 3. 在編輯器上方執行一次 `initDatabase` 函式完成試算表分頁初始化與授權。
 * 4. 點選「部署 -> 新增部署作業」，類型選「網頁應用程式」：
 *    - 執行身分：我（試算表擁有者）
 *    - 誰可以存取：所有人（含未登入者，由本程式驗證 Google ID Token）
 * 5. 複製部署後的網頁應用程式網址（Web App URL），貼入前端設定檔。
 */

const CONFIG = {
  // 請填入 Google Cloud Console 申請的 OAuth 2.0 用戶端 ID（Web application）
  // 留空時會跳過 aud 檢查（僅建議開發測試階段，正式上線務必填入）
  GOOGLE_CLIENT_ID: '79043666827-9vcohq6tnfkmd11o1mr17n55g6rnbjgd.apps.googleusercontent.com',

  // 額外指定的管理員 Google Email（全小寫）。
  // 試算表擁有者（部署者）預設會自動成為管理員，不需重複填寫。
  ADMIN_EMAILS: [],

  // 時區設定（用於計算今日日期與超過 7 天提醒）
  TIMEZONE: 'Asia/Taipei',

  // 試算表分頁名稱
  SHEETS: {
    CONTACTS: '新朋友名單',
    LOGS: '聯繫紀錄',
    PARTNERS: '夥伴名單',
    EVENTS: '活動清單',
  },
};

const HEADERS = {
  CONTACTS: [
    'contact_id',
    'event_id',
    'event_name',
    'contact_date',
    'nickname',
    'channel',
    'contact_info',
    'consent',
    'notes',
    'contact_partner_name',
    'created_by_id',
    'created_by_name',
    'owner_id',
    'owner_name',
    'status',
    'no_reply_count',
    'success_count',
    'last_action_date',
    'transferred_at',
    'created_at',
    'updated_at',
  ],
  LOGS: [
    'log_id',
    'contact_id',
    'partner_id',
    'partner_name',
    'followup_date',
    'method',
    'outcome',
    'summary',
    'created_at',
    'updated_at',
  ],
  PARTNERS: [
    'partner_id',
    'email',
    'name',
    'role',
    'is_active',
    'created_at',
    'last_login_at',
  ],
  EVENTS: [
    'event_id',
    'event_name',
    'event_date',
    'is_active',
    'created_at',
  ],
};

/**
 * 手動執行：初始化試算表分頁與欄位標題
 */
function initDatabase() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  ensureSheet_(ss, CONFIG.SHEETS.CONTACTS, HEADERS.CONTACTS);
  ensureSheet_(ss, CONFIG.SHEETS.LOGS, HEADERS.LOGS);
  ensureSheet_(ss, CONFIG.SHEETS.PARTNERS, HEADERS.PARTNERS);
  const eventsSheet = ensureSheet_(ss, CONFIG.SHEETS.EVENTS, HEADERS.EVENTS);

  // 若活動清單完全是空的，建立一筆範例活動方便測試
  if (eventsSheet.getLastRow() === 1) {
    const today = formatDate_(new Date());
    eventsSheet.appendRow(['E001', '街頭外展活動（範例）', today, true, new Date().toISOString()]);
  }

  // 自動將試算表擁有者加入管理員（若尚無任何管理員）
  const ownerEmail = normalizeEmail_(Session.getEffectiveUser().getEmail());
  if (ownerEmail) {
    const partnersSheet = ss.getSheetByName(CONFIG.SHEETS.PARTNERS);
    const partners = readObjects_(partnersSheet, HEADERS.PARTNERS);
    const hasOwner = partners.some((p) => normalizeEmail_(p.email) === ownerEmail);
    if (!hasOwner) {
      partnersSheet.appendRow([
        generateNextId_(partners, 'partner_id', 'P', 3),
        ownerEmail,
        '管理員',
        'admin',
        true,
        new Date().toISOString(),
        '',
      ]);
    }
  }
}

/**
 * GET 測試端點（確認部署是否成功）
 */
function doGet() {
  return jsonResponse_({
    ok: true,
    service: 'outreach-first-contact-api',
    timestamp: new Date().toISOString(),
  });
}

/**
 * POST 主入口（前端使用 text/plain 送出 JSON 以避免 CORS preflight）
 */
function doPost(e) {
  try {
    const payload = parseRequestBody_(e);
    const action = payload.action || '';
    const idToken = payload.idToken || '';

    if (!idToken) {
      return jsonResponse_({ ok: false, error: '請先登入 Google 帳號' });
    }

    const tokenUser = verifyGoogleToken_(idToken);
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    ensureAllSheets_(ss);

    // 註冊名稱流程（首次登入）
    if (action === 'registerProfile') {
      return jsonResponse_(handleRegisterProfile_(ss, tokenUser, payload));
    }

    // 取得目前登入的夥伴資料
    const partner = findPartnerByEmail_(ss, tokenUser.email);
    if (!partner) {
      return jsonResponse_({
        ok: true,
        needsProfile: true,
        email: tokenUser.email,
        suggestedName: tokenUser.name || '',
      });
    }

    if (!toBool_(partner.is_active)) {
      return jsonResponse_({ ok: false, error: '您的帳號已被停用，請聯繫管理員' });
    }

    // 路由分派
    switch (action) {
      case 'bootstrap':
        return jsonResponse_(handleBootstrap_(ss, partner));
      case 'updateMyName':
        return jsonResponse_(handleUpdateMyName_(ss, partner, payload));
      case 'createContact':
        return jsonResponse_(handleCreateContact_(ss, partner, payload));
      case 'updateContact':
        return jsonResponse_(handleUpdateContact_(ss, partner, payload));
      case 'deleteContact':
        return jsonResponse_(handleDeleteContact_(ss, partner, payload));
      case 'saveFollowupLog':
        return jsonResponse_(handleSaveFollowupLog_(ss, partner, payload));
      case 'deleteFollowupLog':
        return jsonResponse_(handleDeleteFollowupLog_(ss, partner, payload));
      case 'markTransferred':
        return jsonResponse_(handleSetTransferState_(ss, partner, payload, true));
      case 'undoTransferred':
        return jsonResponse_(handleSetTransferState_(ss, partner, payload, false));
      case 'reassignContacts':
        return jsonResponse_(handleReassignContacts_(ss, partner, payload));
      case 'saveEvent':
        return jsonResponse_(handleSaveEvent_(ss, partner, payload));
      case 'updatePartnerRole':
        return jsonResponse_(handleUpdatePartnerRole_(ss, partner, payload));
      default:
        return jsonResponse_({ ok: false, error: '不支援的操作類型: ' + action });
    }
  } catch (err) {
    return jsonResponse_({
      ok: false,
      error: err && err.message ? err.message : String(err),
    });
  }
}

// ============================================================================
// Action Handlers
// ============================================================================

function handleRegisterProfile_(ss, tokenUser, payload) {
  const displayName = String(payload.name || '').trim();
  if (!displayName) {
    return { ok: false, error: '請輸入您的名稱' };
  }

  return withLock_(() => {
    const sheet = ss.getSheetByName(CONFIG.SHEETS.PARTNERS);
    const partners = readObjects_(sheet, HEADERS.PARTNERS);
    const existing = partners.find((p) => normalizeEmail_(p.email) === tokenUser.email);

    if (existing) {
      return handleBootstrap_(ss, existing);
    }

    const nowIso = new Date().toISOString();
    const isInitialAdmin = isAdminEmail_(ss, tokenUser.email);
    const newPartner = {
      partner_id: generateNextId_(partners, 'partner_id', 'P', 3),
      email: tokenUser.email,
      name: displayName,
      role: isInitialAdmin ? 'admin' : 'partner',
      is_active: true,
      created_at: nowIso,
      last_login_at: nowIso,
    };

    sheet.appendRow(objectToRow_(newPartner, HEADERS.PARTNERS));
    return handleBootstrap_(ss, newPartner);
  });
}

function handleUpdateMyName_(ss, partner, payload) {
  const displayName = String(payload.name || '').trim();
  if (!displayName) {
    return { ok: false, error: '名稱不可為空' };
  }

  return withLock_(() => {
    const sheet = ss.getSheetByName(CONFIG.SHEETS.PARTNERS);
    const rowIdx = findRowIndexById_(sheet, HEADERS.PARTNERS, 'partner_id', partner.partner_id);
    if (rowIdx === -1) {
      return { ok: false, error: '找不到夥伴資料' };
    }
    const nameCol = HEADERS.PARTNERS.indexOf('name') + 1;
    sheet.getRange(rowIdx, nameCol).setValue(displayName);
    partner.name = displayName;
    return { ok: true, user: sanitizeUser_(partner) };
  });
}

function handleBootstrap_(ss, partner) {
  touchLastLogin_(ss, partner.partner_id);

  const events = readObjects_(ss.getSheetByName(CONFIG.SHEETS.EVENTS), HEADERS.EVENTS);
  const partners = readObjects_(ss.getSheetByName(CONFIG.SHEETS.PARTNERS), HEADERS.PARTNERS);
  const allContacts = readObjects_(ss.getSheetByName(CONFIG.SHEETS.CONTACTS), HEADERS.CONTACTS);
  const allLogs = readObjects_(ss.getSheetByName(CONFIG.SHEETS.LOGS), HEADERS.LOGS);

  const isAdmin = partner.role === 'admin';
  const visibleContacts = isAdmin
    ? allContacts
    : allContacts.filter((c) => c.owner_id === partner.partner_id);

  const visibleContactIds = {};
  visibleContacts.forEach((c) => {
    visibleContactIds[c.contact_id] = true;
  });

  const visibleLogs = allLogs.filter((l) => visibleContactIds[l.contact_id]);
  const todayStr = formatDate_(new Date());

  // 附加逾期天數與是否超過 7 天標記
  const enrichedContacts = visibleContacts.map((c) => enrichContactForClient_(c, todayStr));

  // 一般夥伴僅需看到其他啟用中夥伴的 id 與名稱（不暴露他人 email）
  const partnerOptions = partners
    .filter((p) => toBool_(p.is_active))
    .map((p) => ({
      partner_id: p.partner_id,
      name: p.name,
      role: p.role,
    }));

  return {
    ok: true,
    today: todayStr,
    user: sanitizeUser_(partner),
    events: isAdmin ? events : events.filter((e) => toBool_(e.is_active)),
    partners: isAdmin
      ? partners.map((p) => ({
          partner_id: p.partner_id,
          name: p.name,
          email: p.email,
          role: p.role,
          is_active: toBool_(p.is_active),
        }))
      : partnerOptions,
    contacts: enrichedContacts,
    logs: visibleLogs,
  };
}

function handleCreateContact_(ss, partner, payload) {
  const data = payload.contact || {};
  const nickname = String(data.nickname || '').trim();
  const eventId = String(data.event_id || '').trim();
  const channel = String(data.channel || '').trim();
  const contactInfo = String(data.contact_info || '').trim();
  const contactDate = normalizeDateStr_(data.contact_date) || formatDate_(new Date());
  const consent = toBool_(data.consent);
  const notes = String(data.notes || '').trim();
  const contactPartnerName = String(data.contact_partner_name || partner.name).trim();
  const requestedOwnerId = String(data.owner_id || partner.partner_id).trim();
  const forceCreate = Boolean(payload.forceCreate);

  if (!nickname) {
    return { ok: false, error: '請填寫新朋友稱呼' };
  }
  if (!eventId) {
    return { ok: false, error: '請選擇活動名稱' };
  }
  if (!channel) {
    return { ok: false, error: '請選擇聯絡管道' };
  }
  if (channel !== '已加 LINE 好友' && !contactInfo) {
    return { ok: false, error: '請填寫聯絡資訊（或改選「已加 LINE 好友」）' };
  }

  return withLock_(() => {
    const events = readObjects_(ss.getSheetByName(CONFIG.SHEETS.EVENTS), HEADERS.EVENTS);
    const eventObj = events.find((ev) => ev.event_id === eventId);
    if (!eventObj) {
      return { ok: false, error: '找不到指定的活動' };
    }

    const partners = readObjects_(ss.getSheetByName(CONFIG.SHEETS.PARTNERS), HEADERS.PARTNERS);
    const ownerObj = partners.find((p) => p.partner_id === requestedOwnerId && toBool_(p.is_active));
    if (!ownerObj) {
      return { ok: false, error: '找不到指定的負責追蹤夥伴' };
    }

    const contactsSheet = ss.getSheetByName(CONFIG.SHEETS.CONTACTS);
    const existingContacts = readObjects_(contactsSheet, HEADERS.CONTACTS);

    // 檢查重複登記
    if (!forceCreate) {
      const duplicates = findPotentialDuplicates_(existingContacts, {
        event_id: eventObj.event_id,
        nickname,
        channel,
        contact_info: contactInfo,
      });
      if (duplicates.length > 0) {
        return {
          ok: false,
          code: 'DUPLICATE_WARNING',
          duplicates: duplicates.map((d) => ({
            contact_id: d.contact_id,
            nickname: d.nickname,
            event_name: d.event_name,
            contact_date: d.contact_date,
            channel: d.channel,
            contact_info: d.contact_info,
            owner_name: d.owner_name,
            status: d.status,
          })),
        };
      }
    }

    const nowIso = new Date().toISOString();
    const datePrefix = 'C' + contactDate.replace(/-/g, '') + '-';
    const newId = generateNextDateSeqId_(existingContacts, 'contact_id', datePrefix, 3);

    const newContact = {
      contact_id: newId,
      event_id: eventObj.event_id,
      event_name: eventObj.event_name,
      contact_date: contactDate,
      nickname,
      channel,
      contact_info: contactInfo,
      consent,
      notes,
      contact_partner_name: contactPartnerName || partner.name,
      created_by_id: partner.partner_id,
      created_by_name: partner.name,
      owner_id: ownerObj.partner_id,
      owner_name: ownerObj.name,
      status: consent ? '待追蹤' : '停止追蹤',
      no_reply_count: 0,
      success_count: 0,
      last_action_date: contactDate,
      transferred_at: '',
      created_at: nowIso,
      updated_at: nowIso,
    };

    // 新朋友名單與聯繫紀錄：寫入前先確保純文字格式不會吃掉電話開頭 0
    const nextRow = contactsSheet.getLastRow() + 1;
    writeRowAt_(contactsSheet, nextRow, newContact, HEADERS.CONTACTS);
    const todayStr = formatDate_(new Date());

    return {
      ok: true,
      contact: enrichContactForClient_(newContact, todayStr),
      assignedToOther: ownerObj.partner_id !== partner.partner_id,
    };
  });
}

function handleUpdateContact_(ss, partner, payload) {
  const data = payload.contact || {};
  const contactId = String(data.contact_id || '').trim();
  if (!contactId) {
    return { ok: false, error: '缺少新朋友編號' };
  }

  return withLock_(() => {
    const contactsSheet = ss.getSheetByName(CONFIG.SHEETS.CONTACTS);
    const contacts = readObjects_(contactsSheet, HEADERS.CONTACTS);
    const rowIndex = contacts.findIndex((c) => c.contact_id === contactId);
    if (rowIndex === -1) {
      return { ok: false, error: '找不到此筆新朋友資料' };
    }

    const existing = contacts[rowIndex];
    if (!canAccessContact_(partner, existing)) {
      return { ok: false, error: '您沒有權限修改此筆資料' };
    }

    const nickname = String(data.nickname !== undefined ? data.nickname : existing.nickname).trim();
    const channel = String(data.channel !== undefined ? data.channel : existing.channel).trim();
    const contactInfo = String(data.contact_info !== undefined ? data.contact_info : existing.contact_info).trim();
    const contactDate = normalizeDateStr_(data.contact_date) || existing.contact_date;
    const consent = data.consent !== undefined ? toBool_(data.consent) : toBool_(existing.consent);
    const notes = String(data.notes !== undefined ? data.notes : existing.notes).trim();
    const contactPartnerName = String(
      data.contact_partner_name !== undefined ? data.contact_partner_name : existing.contact_partner_name
    ).trim();

    if (!nickname) {
      return { ok: false, error: '稱呼不可為空' };
    }
    if (channel !== '已加 LINE 好友' && !contactInfo) {
      return { ok: false, error: '請填寫聯絡資訊' };
    }

    let eventId = existing.event_id;
    let eventName = existing.event_name;
    if (data.event_id && data.event_id !== existing.event_id) {
      const events = readObjects_(ss.getSheetByName(CONFIG.SHEETS.EVENTS), HEADERS.EVENTS);
      const eventObj = events.find((ev) => ev.event_id === data.event_id);
      if (!eventObj) {
        return { ok: false, error: '找不到指定的活動' };
      }
      eventId = eventObj.event_id;
      eventName = eventObj.event_name;
    }

    const updated = Object.assign({}, existing, {
      event_id: eventId,
      event_name: eventName,
      contact_date: contactDate,
      nickname,
      channel,
      contact_info: contactInfo,
      consent,
      notes,
      contact_partner_name: contactPartnerName,
      updated_at: new Date().toISOString(),
    });

    // 若使用者在編輯時修改負責追蹤夥伴
    if (data.owner_id && data.owner_id !== existing.owner_id) {
      const partners = readObjects_(ss.getSheetByName(CONFIG.SHEETS.PARTNERS), HEADERS.PARTNERS);
      const newOwner = partners.find((p) => p.partner_id === data.owner_id && toBool_(p.is_active));
      if (!newOwner) {
        return { ok: false, error: '找不到指定的負責夥伴' };
      }
      updated.owner_id = newOwner.partner_id;
      updated.owner_name = newOwner.name;
    }

    const logs = getLogsForContact_(ss, contactId);
    const recalculated = recalculateContactState_(updated, logs);

    writeRowAt_(contactsSheet, rowIndex + 2, recalculated, HEADERS.CONTACTS);
    return {
      ok: true,
      contact: enrichContactForClient_(recalculated, formatDate_(new Date())),
    };
  });
}

function handleDeleteContact_(ss, partner, payload) {
  const contactId = String(payload.contact_id || '').trim();
  if (!contactId) {
    return { ok: false, error: '缺少新朋友編號' };
  }

  return withLock_(() => {
    const contactsSheet = ss.getSheetByName(CONFIG.SHEETS.CONTACTS);
    const contacts = readObjects_(contactsSheet, HEADERS.CONTACTS);
    const rowIndex = contacts.findIndex((c) => c.contact_id === contactId);
    if (rowIndex === -1) {
      return { ok: false, error: '找不到此筆資料' };
    }

    const existing = contacts[rowIndex];
    if (!canAccessContact_(partner, existing)) {
      return { ok: false, error: '您沒有權限刪除此筆資料' };
    }

    // 刪除該新朋友底下的所有聯繫紀錄
    const logsSheet = ss.getSheetByName(CONFIG.SHEETS.LOGS);
    const logs = readObjects_(logsSheet, HEADERS.LOGS);
    for (let i = logs.length - 1; i >= 0; i--) {
      if (logs[i].contact_id === contactId) {
        logsSheet.deleteRow(i + 2);
      }
    }

    contactsSheet.deleteRow(rowIndex + 2);
    return { ok: true, deletedContactId: contactId };
  });
}

function handleSaveFollowupLog_(ss, partner, payload) {
  const data = payload.log || {};
  const contactId = String(data.contact_id || '').trim();
  const logId = String(data.log_id || '').trim();
  const followupDate = normalizeDateStr_(data.followup_date) || formatDate_(new Date());
  const method = String(data.method || '').trim();
  const outcome = String(data.outcome || '').trim();
  const summary = String(data.summary || '').trim();

  const validOutcomes = ['成功聯繫', '未回應', '不想再被聯絡'];
  if (!contactId) {
    return { ok: false, error: '缺少新朋友編號' };
  }
  if (!method) {
    return { ok: false, error: '請選擇聯絡方式' };
  }
  if (validOutcomes.indexOf(outcome) === -1) {
    return { ok: false, error: '無效的聯絡結果' };
  }

  return withLock_(() => {
    const contactsSheet = ss.getSheetByName(CONFIG.SHEETS.CONTACTS);
    const contacts = readObjects_(contactsSheet, HEADERS.CONTACTS);
    const contactIdx = contacts.findIndex((c) => c.contact_id === contactId);
    if (contactIdx === -1) {
      return { ok: false, error: '找不到此位新朋友' };
    }

    const contact = contacts[contactIdx];
    if (!canAccessContact_(partner, contact)) {
      return { ok: false, error: '您沒有權限記錄此位新朋友的聯繫' };
    }

    const logsSheet = ss.getSheetByName(CONFIG.SHEETS.LOGS);
    const allLogs = readObjects_(logsSheet, HEADERS.LOGS);
    const nowIso = new Date().toISOString();
    let savedLog;

    if (logId) {
      // 修改既有的聯繫紀錄
      const logIdx = allLogs.findIndex((l) => l.log_id === logId && l.contact_id === contactId);
      if (logIdx === -1) {
        return { ok: false, error: '找不到要修改的聯繫紀錄' };
      }
      const existingLog = allLogs[logIdx];
      savedLog = Object.assign({}, existingLog, {
        followup_date: followupDate,
        method,
        outcome,
        summary,
        updated_at: nowIso,
      });
      writeRowAt_(logsSheet, logIdx + 2, savedLog, HEADERS.LOGS);
      allLogs[logIdx] = savedLog;
    } else {
      // 新增聯繫紀錄
      const newLogId = generateNextDateSeqId_(allLogs, 'log_id', 'L' + followupDate.replace(/-/g, '') + '-', 3);
      savedLog = {
        log_id: newLogId,
        contact_id: contactId,
        partner_id: partner.partner_id,
        partner_name: partner.name,
        followup_date: followupDate,
        method,
        outcome,
        summary,
        created_at: nowIso,
        updated_at: nowIso,
      };
      const nextLogRow = logsSheet.getLastRow() + 1;
      writeRowAt_(logsSheet, nextLogRow, savedLog, HEADERS.LOGS);
      allLogs.push(savedLog);
    }

    const contactLogs = allLogs.filter((l) => l.contact_id === contactId);
    const recalculated = recalculateContactState_(contact, contactLogs);
    recalculated.updated_at = nowIso;
    writeRowAt_(contactsSheet, contactIdx + 2, recalculated, HEADERS.CONTACTS);

    return {
      ok: true,
      log: savedLog,
      contact: enrichContactForClient_(recalculated, formatDate_(new Date())),
    };
  });
}

function handleDeleteFollowupLog_(ss, partner, payload) {
  const contactId = String(payload.contact_id || '').trim();
  const logId = String(payload.log_id || '').trim();
  if (!contactId || !logId) {
    return { ok: false, error: '缺少必要參數' };
  }

  return withLock_(() => {
    const contactsSheet = ss.getSheetByName(CONFIG.SHEETS.CONTACTS);
    const contacts = readObjects_(contactsSheet, HEADERS.CONTACTS);
    const contactIdx = contacts.findIndex((c) => c.contact_id === contactId);
    if (contactIdx === -1) {
      return { ok: false, error: '找不到此位新朋友' };
    }

    const contact = contacts[contactIdx];
    if (!canAccessContact_(partner, contact)) {
      return { ok: false, error: '您沒有權限刪除此紀錄' };
    }

    const logsSheet = ss.getSheetByName(CONFIG.SHEETS.LOGS);
    const allLogs = readObjects_(logsSheet, HEADERS.LOGS);
    const logIdx = allLogs.findIndex((l) => l.log_id === logId && l.contact_id === contactId);
    if (logIdx === -1) {
      return { ok: false, error: '找不到該筆聯繫紀錄' };
    }

    logsSheet.deleteRow(logIdx + 2);
    const remainingLogs = allLogs.filter((l, idx) => idx !== logIdx && l.contact_id === contactId);

    const recalculated = recalculateContactState_(contact, remainingLogs);
    recalculated.updated_at = new Date().toISOString();
    writeRowAt_(contactsSheet, contactIdx + 2, recalculated, HEADERS.CONTACTS);

    return {
      ok: true,
      deletedLogId: logId,
      contact: enrichContactForClient_(recalculated, formatDate_(new Date())),
    };
  });
}

function handleSetTransferState_(ss, partner, payload, isTransferred) {
  const contactId = String(payload.contact_id || '').trim();
  if (!contactId) {
    return { ok: false, error: '缺少新朋友編號' };
  }

  return withLock_(() => {
    const contactsSheet = ss.getSheetByName(CONFIG.SHEETS.CONTACTS);
    const contacts = readObjects_(contactsSheet, HEADERS.CONTACTS);
    const contactIdx = contacts.findIndex((c) => c.contact_id === contactId);
    if (contactIdx === -1) {
      return { ok: false, error: '找不到此位新朋友' };
    }

    const contact = contacts[contactIdx];
    if (!canAccessContact_(partner, contact)) {
      return { ok: false, error: '您沒有權限操作此名單' };
    }

    const logs = getLogsForContact_(ss, contactId);
    const updated = Object.assign({}, contact, {
      transferred_at: isTransferred ? new Date().toISOString() : '',
      updated_at: new Date().toISOString(),
    });

    const recalculated = recalculateContactState_(updated, logs);
    if (isTransferred && recalculated.status !== '已轉入') {
      return { ok: false, error: '必須至少成功聯繫 1 次且未拒絕聯絡，才可標記為「已轉入」' };
    }

    writeRowAt_(contactsSheet, contactIdx + 2, recalculated, HEADERS.CONTACTS);
    return {
      ok: true,
      contact: enrichContactForClient_(recalculated, formatDate_(new Date())),
    };
  });
}

function handleReassignContacts_(ss, partner, payload) {
  if (partner.role !== 'admin') {
    return { ok: false, error: '僅管理員可以重新分派名單' };
  }

  const contactIds = Array.isArray(payload.contact_ids) ? payload.contact_ids : [];
  const newOwnerId = String(payload.owner_id || '').trim();
  if (contactIds.length === 0 || !newOwnerId) {
    return { ok: false, error: '請選擇名單與新的負責夥伴' };
  }

  return withLock_(() => {
    const partners = readObjects_(ss.getSheetByName(CONFIG.SHEETS.PARTNERS), HEADERS.PARTNERS);
    const newOwner = partners.find((p) => p.partner_id === newOwnerId && toBool_(p.is_active));
    if (!newOwner) {
      return { ok: false, error: '找不到目標夥伴或該夥伴已停用' };
    }

    const contactsSheet = ss.getSheetByName(CONFIG.SHEETS.CONTACTS);
    const contacts = readObjects_(contactsSheet, HEADERS.CONTACTS);
    const idSet = {};
    contactIds.forEach((id) => {
      idSet[String(id)] = true;
    });

    const nowIso = new Date().toISOString();
    const todayStr = formatDate_(new Date());
    const updatedContacts = [];

    contacts.forEach((c, idx) => {
      if (idSet[c.contact_id]) {
        const updated = Object.assign({}, c, {
          owner_id: newOwner.partner_id,
          owner_name: newOwner.name,
          updated_at: nowIso,
        });
        writeRowAt_(contactsSheet, idx + 2, updated, HEADERS.CONTACTS);
        updatedContacts.push(enrichContactForClient_(updated, todayStr));
      }
    });

    return { ok: true, updatedContacts };
  });
}

function handleSaveEvent_(ss, partner, payload) {
  if (partner.role !== 'admin') {
    return { ok: false, error: '僅管理員可以管理活動清單' };
  }

  const data = payload.event || {};
  const eventId = String(data.event_id || '').trim();
  const eventName = String(data.event_name || '').trim();
  const eventDate = normalizeDateStr_(data.event_date) || formatDate_(new Date());
  const isActive = data.is_active !== undefined ? toBool_(data.is_active) : true;

  if (!eventName) {
    return { ok: false, error: '請輸入活動名稱' };
  }

  return withLock_(() => {
    const sheet = ss.getSheetByName(CONFIG.SHEETS.EVENTS);
    const events = readObjects_(sheet, HEADERS.EVENTS);

    if (eventId) {
      const idx = events.findIndex((ev) => ev.event_id === eventId);
      if (idx === -1) {
        return { ok: false, error: '找不到指定的活動' };
      }
      const updated = Object.assign({}, events[idx], {
        event_name: eventName,
        event_date: eventDate,
        is_active: isActive,
      });
      writeRowAt_(sheet, idx + 2, updated, HEADERS.EVENTS);
      return { ok: true, event: updated };
    }

    const newEvent = {
      event_id: generateNextId_(events, 'event_id', 'E', 3),
      event_name: eventName,
      event_date: eventDate,
      is_active: isActive,
      created_at: new Date().toISOString(),
    };
    sheet.appendRow(objectToRow_(newEvent, HEADERS.EVENTS));
    return { ok: true, event: newEvent };
  });
}

function handleUpdatePartnerRole_(ss, partner, payload) {
  if (partner.role !== 'admin') {
    return { ok: false, error: '僅管理員可以調整夥伴權限' };
  }

  const targetId = String(payload.partner_id || '').trim();
  const role = payload.role === 'admin' ? 'admin' : 'partner';
  const isActive = payload.is_active !== undefined ? toBool_(payload.is_active) : true;

  if (!targetId) {
    return { ok: false, error: '缺少夥伴編號' };
  }
  if (targetId === partner.partner_id && (role !== 'admin' || !isActive)) {
    return { ok: false, error: '不可移除或停用自己的管理員權限' };
  }

  return withLock_(() => {
    const sheet = ss.getSheetByName(CONFIG.SHEETS.PARTNERS);
    const partners = readObjects_(sheet, HEADERS.PARTNERS);
    const idx = partners.findIndex((p) => p.partner_id === targetId);
    if (idx === -1) {
      return { ok: false, error: '找不到指定的夥伴' };
    }

    const updated = Object.assign({}, partners[idx], {
      role,
      is_active: isActive,
    });
    writeRowAt_(sheet, idx + 2, updated, HEADERS.PARTNERS);
    return {
      ok: true,
      partner: {
        partner_id: updated.partner_id,
        name: updated.name,
        email: updated.email,
        role: updated.role,
        is_active: toBool_(updated.is_active),
      },
    };
  });
}

// ============================================================================
// Core Business Logic (Pure Rules)
// ============================================================================

/**
 * 依據基本資料與所有聯繫紀錄，重新計算狀態、未回應次數與最後聯繫日期
 */
function recalculateContactState_(contact, logs) {
  const consent = toBool_(contact.consent);
  let noReplyCount = 0;
  let successCount = 0;
  let hasRefusal = false;
  let lastActionDate = normalizeDateStr_(contact.contact_date) || formatDate_(new Date());

  (logs || []).forEach((log) => {
    if (log.outcome === '未回應') {
      noReplyCount += 1;
    } else if (log.outcome === '成功聯繫') {
      successCount += 1;
    } else if (log.outcome === '不想再被聯絡') {
      hasRefusal = true;
    }

    const logDate = normalizeDateStr_(log.followup_date);
    if (logDate && logDate > lastActionDate) {
      lastActionDate = logDate;
    }
  });

  let status = '待追蹤';
  let transferredAt = contact.transferred_at || '';

  if (!consent || hasRefusal) {
    status = '停止追蹤';
    transferredAt = '';
  } else if (successCount >= 1) {
    // 只要成功聯繫至少 1 次，即使之後又有未回應也不會退回「暫停」
    status = transferredAt ? '已轉入' : '可轉入關懷';
  } else {
    transferredAt = '';
    if (noReplyCount >= 3) {
      status = '暫停';
    } else {
      status = '待追蹤';
    }
  }

  return Object.assign({}, contact, {
    consent,
    status,
    no_reply_count: noReplyCount,
    success_count: successCount,
    last_action_date: lastActionDate,
    transferred_at: transferredAt,
  });
}

/**
 * 計算距離最後一次行動的天數與 7 天逾期旗標
 */
function enrichContactForClient_(contact, todayStr) {
  const lastDate = normalizeDateStr_(contact.last_action_date) || normalizeDateStr_(contact.contact_date);
  const daysElapsed = diffDays_(lastDate, todayStr);
  const isOverdue = contact.status === '待追蹤' && daysElapsed > 7;

  return Object.assign({}, contact, {
    consent: toBool_(contact.consent),
    no_reply_count: Number(contact.no_reply_count || 0),
    success_count: Number(contact.success_count || 0),
    days_since_last_action: daysElapsed,
    is_overdue: isOverdue,
  });
}

/**
 * 檢查疑似重複登記的新朋友
 */
function findPotentialDuplicates_(existingContacts, candidate) {
  const candNickname = normalizeText_(candidate.nickname);
  const candInfo = normalizeContactInfo_(candidate.contact_info);
  const candIsLineAddedOnly = candidate.channel === '已加 LINE 好友' || !candInfo;

  return (existingContacts || []).filter((existing) => {
    const existingInfo = normalizeContactInfo_(existing.contact_info);

    // 若有填寫電話或帳號，直接比對聯絡資訊
    if (!candIsLineAddedOnly && existingInfo && candInfo === existingInfo) {
      return true;
    }

    // 若只選「已加 LINE 好友」（無電話或帳號），比對同一活動 + 相同稱呼
    if (
      candIsLineAddedOnly &&
      existing.event_id === candidate.event_id &&
      normalizeText_(existing.nickname) === candNickname
    ) {
      return true;
    }

    return false;
  });
}

// ============================================================================
// Auth & Helpers
// ============================================================================

function verifyGoogleToken_(idToken) {
  const url = 'https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(idToken);
  const resp = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
  if (resp.getResponseCode() !== 200) {
    throw new Error('Google 登入驗證失敗或已過期，請重新登入');
  }

  const info = JSON.parse(resp.getContentText());
  if (CONFIG.GOOGLE_CLIENT_ID && info.aud !== CONFIG.GOOGLE_CLIENT_ID) {
    throw new Error('Google 用戶端 ID 不符');
  }
  if (info.email_verified !== 'true' && info.email_verified !== true) {
    throw new Error('您的 Google Email 尚未通過驗證');
  }

  const email = normalizeEmail_(info.email);
  if (!email) {
    throw new Error('無法取得 Google Email');
  }

  return {
    email,
    name: String(info.name || '').trim(),
  };
}

function canAccessContact_(partner, contact) {
  return partner.role === 'admin' || contact.owner_id === partner.partner_id;
}

function isAdminEmail_(ss, email) {
  const ownerEmail = normalizeEmail_(Session.getEffectiveUser().getEmail());
  if (ownerEmail && ownerEmail === email) {
    return true;
  }
  const configured = (CONFIG.ADMIN_EMAILS || []).map(normalizeEmail_);
  return configured.indexOf(email) !== -1;
}

function findPartnerByEmail_(ss, email) {
  const sheet = ss.getSheetByName(CONFIG.SHEETS.PARTNERS);
  const partners = readObjects_(sheet, HEADERS.PARTNERS);
  return partners.find((p) => normalizeEmail_(p.email) === email) || null;
}

function touchLastLogin_(ss, partnerId) {
  const sheet = ss.getSheetByName(CONFIG.SHEETS.PARTNERS);
  const rowIdx = findRowIndexById_(sheet, HEADERS.PARTNERS, 'partner_id', partnerId);
  if (rowIdx !== -1) {
    const col = HEADERS.PARTNERS.indexOf('last_login_at') + 1;
    sheet.getRange(rowIdx, col).setValue(new Date().toISOString());
  }
}

function sanitizeUser_(partner) {
  return {
    partner_id: partner.partner_id,
    email: partner.email,
    name: partner.name,
    role: partner.role,
  };
}

function getLogsForContact_(ss, contactId) {
  const logs = readObjects_(ss.getSheetByName(CONFIG.SHEETS.LOGS), HEADERS.LOGS);
  return logs.filter((l) => l.contact_id === contactId);
}

// ============================================================================
// Sheet & Utility Helpers
// ============================================================================

function ensureAllSheets_(ss) {
  ensureSheet_(ss, CONFIG.SHEETS.CONTACTS, HEADERS.CONTACTS);
  ensureSheet_(ss, CONFIG.SHEETS.LOGS, HEADERS.LOGS);
  ensureSheet_(ss, CONFIG.SHEETS.PARTNERS, HEADERS.PARTNERS);
  ensureSheet_(ss, CONFIG.SHEETS.EVENTS, HEADERS.EVENTS);
}

function ensureSheet_(ss, name, headers) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
  }
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(headers);
    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
    // 將整張表的欄位預設為純文字格式，避免手機號碼開頭 0 被吃掉或日期被自動轉換
    sheet.getRange(2, 1, Math.max(sheet.getMaxRows() - 1, 1), headers.length).setNumberFormat('@');
  }
  return sheet;
}

function readObjects_(sheet, headers) {
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) {
    return [];
  }
  const values = sheet.getRange(2, 1, lastRow - 1, headers.length).getValues();
  return values.map((row) => {
    const obj = {};
    headers.forEach((h, i) => {
      const val = row[i];
      if (val instanceof Date) {
        obj[h] = h.indexOf('_at') !== -1 ? val.toISOString() : formatDate_(val);
      } else {
        obj[h] = val;
      }
    });
    return obj;
  });
}

function objectToRow_(obj, headers) {
  return headers.map((h) => (obj[h] !== undefined && obj[h] !== null ? obj[h] : ''));
}

function writeRowAt_(sheet, rowNumber, obj, headers) {
  const range = sheet.getRange(rowNumber, 1, 1, headers.length);
  range.setNumberFormat('@');
  range.setValues([objectToRow_(obj, headers)]);
}

function findRowIndexById_(sheet, headers, idField, idValue) {
  const rows = readObjects_(sheet, headers);
  const idx = rows.findIndex((r) => r[idField] === idValue);
  return idx === -1 ? -1 : idx + 2;
}

function generateNextId_(items, idField, prefix, padLen) {
  let maxNum = 0;
  items.forEach((item) => {
    const val = String(item[idField] || '');
    if (val.indexOf(prefix) === 0) {
      const num = parseInt(val.slice(prefix.length), 10);
      if (!isNaN(num) && num > maxNum) {
        maxNum = num;
      }
    }
  });
  return prefix + String(maxNum + 1).padStart(padLen, '0');
}

function generateNextDateSeqId_(items, idField, prefix, padLen) {
  return generateNextId_(items, idField, prefix, padLen);
}

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

function parseRequestBody_(e) {
  if (!e || !e.postData || !e.postData.contents) {
    return {};
  }
  return JSON.parse(e.postData.contents);
}

function jsonResponse_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON
  );
}

function formatDate_(dateObj) {
  return Utilities.formatDate(dateObj, CONFIG.TIMEZONE, 'yyyy-MM-dd');
}

function normalizeDateStr_(val) {
  if (!val) return '';
  if (val instanceof Date) return formatDate_(val);
  const str = String(val).trim();
  const match = str.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match ? match[0] : '';
}

function diffDays_(startDateStr, endDateStr) {
  if (!startDateStr || !endDateStr) return 0;
  const s = new Date(startDateStr + 'T00:00:00Z');
  const e = new Date(endDateStr + 'T00:00:00Z');
  if (isNaN(s.getTime()) || isNaN(e.getTime())) return 0;
  return Math.floor((e.getTime() - s.getTime()) / (1000 * 60 * 60 * 24));
}

function normalizeEmail_(email) {
  return String(email || '').trim().toLowerCase();
}

function normalizeText_(text) {
  return String(text || '').trim().toLowerCase();
}

function normalizeContactInfo_(info) {
  return String(info || '')
    .trim()
    .toLowerCase()
    .replace(/[\s\-()]/g, '');
}

function toBool_(val) {
  if (typeof val === 'boolean') return val;
  const str = String(val || '').trim().toLowerCase();
  return str === 'true' || str === '1' || str === '是' || str === 'yes';
}
