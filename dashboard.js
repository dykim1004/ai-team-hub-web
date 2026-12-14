(function (root, factory) {
  function getSafeSessionStorage(globalObj) {
    try {
      return globalObj && globalObj.sessionStorage ? globalObj.sessionStorage : null;
    } catch (_) {
      return null;
    }
  }

  function createSafeIndexedDbKeyStore(globalObj) {
    let idb = null;
    try {
      idb = globalObj && globalObj.indexedDB ? globalObj.indexedDB : null;
    } catch (_) {
      return null;
    }
    if (!idb || typeof idb.open !== "function") {
      return null;
    }
    const DB_NAME = "ai_team_hub_control_keys_v1";
    const STORE_NAME = "keys";
    const RECORD_KEY = "owner_control_key";

    function openDb() {
      return new Promise((resolve, reject) => {
        try {
          const req = idb.open(DB_NAME, 1);
          req.onupgradeneeded = function () {
            const db = req.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) {
              db.createObjectStore(STORE_NAME);
            }
          };
          req.onsuccess = function () {
            resolve(req.result);
          };
          req.onerror = function () {
            reject(req.error || new Error("IndexedDB 열기 실패"));
          };
        } catch (err) {
          reject(err);
        }
      });
    }

    return {
      async load() {
        const db = await openDb();
        return new Promise((resolve, reject) => {
          try {
            const tx = db.transaction(STORE_NAME, "readonly");
            const req = tx.objectStore(STORE_NAME).get(RECORD_KEY);
            req.onsuccess = () => resolve(req.result || null);
            req.onerror = () => reject(req.error || new Error("키 조회 실패"));
            tx.oncomplete = () => db.close();
          } catch (err) {
            db.close();
            reject(err);
          }
        });
      },
      async save(record) {
        const db = await openDb();
        return new Promise((resolve, reject) => {
          try {
            const tx = db.transaction(STORE_NAME, "readwrite");
            tx.objectStore(STORE_NAME).put(record, RECORD_KEY);
            tx.oncomplete = () => {
              db.close();
              resolve();
            };
            tx.onerror = () => {
              db.close();
              reject(tx.error || new Error("키 저장 실패"));
            };
          } catch (err) {
            db.close();
            reject(err);
          }
        });
      },
      async remove() {
        const db = await openDb();
        return new Promise((resolve, reject) => {
          try {
            const tx = db.transaction(STORE_NAME, "readwrite");
            tx.objectStore(STORE_NAME).delete(RECORD_KEY);
            tx.oncomplete = () => {
              db.close();
              resolve();
            };
            tx.onerror = () => {
              db.close();
              reject(tx.error || new Error("키 삭제 실패"));
            };
          } catch (err) {
            db.close();
            reject(err);
          }
        });
      },
    };
  }

  const api = factory();
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    root.HubDashboardApp = api;
    if (typeof document !== "undefined" && root.HubDashboardCore) {
      api.initDashboardApp({
        doc: document,
        core: root.HubDashboardCore,
        fetchFn: typeof fetch !== "undefined" ? fetch.bind(root) : null,
        storage: getSafeSessionStorage(root),
        keyStore: createSafeIndexedDbKeyStore(root),
        AbortControllerCtor: typeof AbortController !== "undefined" ? AbortController : null,
        cryptoObj: typeof crypto !== "undefined" ? crypto : null,
        clipboard:
          typeof navigator !== "undefined" && navigator && navigator.clipboard
            ? navigator.clipboard
            : null,
        nowFn: function () {
          return Date.now();
        },
        win: root,
      });
    }
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const SESSION_TOKEN_KEY = "ai_team_hub_pat_session";
  const SESSION_REPO_KEY = "ai_team_hub_repo_session";
  const TAB_ORDER = ["overview", "tasks", "prs", "agents", "chat"];
  const MAX_RECENT_COMMANDS = 20;
  const DEFAULT_PENDING_POLL_INTERVAL_MS = 15000;
  const DEFAULT_PENDING_POLL_MAX_ATTEMPTS = 24;

  function initDashboardApp(options) {
    const doc = options.doc;
    const Core = options.core;
    const fetchFn = options.fetchFn;
    const storage = options.storage;
    const keyStore = options.keyStore || null;
    const AbortControllerCtor = options.AbortControllerCtor;
    const cryptoObj =
      options.cryptoObj !== undefined
        ? options.cryptoObj
        : typeof globalThis !== "undefined" && globalThis.crypto
        ? globalThis.crypto
        : null;
    const clipboard = options.clipboard || null;
    const nowFn = typeof options.nowFn === "function" ? options.nowFn : () => Date.now();
    const setTimeoutFn =
      options.setTimeoutFn !== undefined
        ? options.setTimeoutFn
        : typeof setTimeout === "function"
        ? setTimeout
        : null;
    const clearTimeoutFn =
      options.clearTimeoutFn !== undefined
        ? options.clearTimeoutFn
        : typeof clearTimeout === "function"
        ? clearTimeout
        : null;
    const pendingPollIntervalMs =
      typeof options.pendingPollIntervalMs === "number" && options.pendingPollIntervalMs >= 10
        ? options.pendingPollIntervalMs
        : DEFAULT_PENDING_POLL_INTERVAL_MS;
    const pendingPollMaxAttempts =
      Number.isSafeInteger(options.pendingPollMaxAttempts) && options.pendingPollMaxAttempts > 0
        ? options.pendingPollMaxAttempts
        : DEFAULT_PENDING_POLL_MAX_ATTEMPTS;
    const winObj = options.win || null;

    if (!doc || !Core) {
      return null;
    }

    let memoryToken = "";
    let currentRepoSlug = Core.DEFAULT_REPO;
    let activeRequestGeneration = 0;
    let activeAbortController = null;
    let commandGeneration = 0;
    let commandAbortController = null;
    let commandSubmitInFlight = false;
    let pendingSubmission = null;
    let pendingOneTimeGeneratedSecret = "";
    let showInitialKeySetupNotice = false;
    let expandedMessageKeys = new Set();
    let lastRenderedChatRoom = null;
    let forceScrollToBottom = false;
    let cmdStatusExpanded = false;
    let archiveGroupExpanded = false;
    let pendingPollTimer = null;
    let pendingPollAttempts = 0;
    let pendingPollExhausted = false;
    let pendingPollGeneration = 0;
    let pendingAutoSelectRoomId = null;
    let pageHidden = false;
    let hasSavedDeviceKey = false;
    let userManuallyDisabledControl = false;
    let deleteFailedSuppressAutoRestore = false;
    let controlState = {
      enabled: false,
      type: "hmac",
      pr: null,
      keyId: "k1",
      authorId: null,
      cryptoKey: null,
      publicKeySpki: null,
      ackVerifyKey: null,
      ackPublicKeySpki: null,
      persisted: false,
    };
    let recentCommands = [];
    let newRoomTargets = new Set(["all"]);
    let composerTargets = new Set(["all"]);
    let currentModel = null;
    let initialTab = "overview";
    if (winObj && winObj.location && typeof winObj.location.search === "string") {
      try {
        const requestedTab = new URLSearchParams(winObj.location.search).get("tab");
        if (requestedTab && TAB_ORDER.includes(requestedTab)) {
          initialTab = requestedTab;
        }
      } catch (_) {
        // Ignore invalid URL query strings.
      }
    }
    let activeTab = initialTab;
    let taskFilter = "all";
    let prFilter = "all";
    let chatRoomFilter = "all";
    let chatSenderFilter = "all";
    let authExpanded = true;

    const els = {
      metaLine: doc.getElementById("meta-line"),
      authSection: doc.getElementById("auth-section"),
      authForm: doc.getElementById("auth-form"),
      repoInput: doc.getElementById("repo-input"),
      tokenInput: doc.getElementById("token-input"),
      rememberSession: doc.getElementById("remember-session"),
      connectBtn: doc.getElementById("connect-btn"),
      refreshBtn: doc.getElementById("refresh-btn"),
      authToggleBtn: doc.getElementById("auth-toggle-btn"),
      disconnectBtn: doc.getElementById("disconnect-btn"),
      themeBtn: doc.getElementById("theme-btn"),
      statusBanner: doc.getElementById("status-banner"),
      scopeBanner: doc.getElementById("scope-banner"),
      dashboardContent: doc.getElementById("dashboard-content"),
      tabList: doc.getElementById("tab-list"),
      tabs: {
        overview: doc.getElementById("tab-overview"),
        tasks: doc.getElementById("tab-tasks"),
        prs: doc.getElementById("tab-prs"),
        agents: doc.getElementById("tab-agents"),
        chat: doc.getElementById("tab-chat"),
      },
      badges: {
        overview: doc.getElementById("badge-overview"),
        tasks: doc.getElementById("badge-tasks"),
        prs: doc.getElementById("badge-prs"),
        agents: doc.getElementById("badge-agents"),
        chat: doc.getElementById("badge-chat"),
      },
      panels: {
        overview: doc.getElementById("panel-overview"),
        tasks: doc.getElementById("panel-tasks"),
        prs: doc.getElementById("panel-prs"),
        agents: doc.getElementById("panel-agents"),
        chat: doc.getElementById("panel-chat"),
      },
      kpiBtns: {
        decisions: doc.getElementById("kpi-btn-decisions"),
        progress: doc.getElementById("kpi-btn-progress"),
        waiting: doc.getElementById("kpi-btn-waiting"),
        prs: doc.getElementById("kpi-btn-prs"),
        agents: doc.getElementById("kpi-btn-agents"),
      },
      kpiDecisions: doc.getElementById("kpi-decisions"),
      kpiProgress: doc.getElementById("kpi-progress"),
      kpiWaiting: doc.getElementById("kpi-waiting"),
      kpiPrs: doc.getElementById("kpi-prs"),
      kpiAgents: doc.getElementById("kpi-agents"),
      decisionsHeading: doc.getElementById("decisions-heading"),
      decisionsList: doc.getElementById("decisions-list"),
      overviewBudgetSummary: doc.getElementById("overview-budget-summary"),
      overviewProgressList: doc.getElementById("overview-progress-list"),
      jumpAgentsBtn: doc.getElementById("jump-agents-btn"),
      jumpTasksBtn: doc.getElementById("jump-tasks-btn"),
      tasksHeading: doc.getElementById("tasks-heading"),
      taskSearch: doc.getElementById("task-search"),
      tasksEmptySearch: doc.getElementById("tasks-empty-search"),
      tasksGroupProgress: doc.getElementById("tasks-group-progress"),
      tasksGroupWaiting: doc.getElementById("tasks-group-waiting"),
      tasksGroupDone: doc.getElementById("tasks-group-done"),
      progressBody: doc.getElementById("progress-body"),
      waitingBody: doc.getElementById("waiting-body"),
      doneBody: doc.getElementById("done-body"),
      prsHeading: doc.getElementById("prs-heading"),
      prsContainer: doc.getElementById("prs-container"),
      agentsHeading: doc.getElementById("agents-heading"),
      statusFilter: doc.getElementById("status-filter"),
      agentsPoolMeta: doc.getElementById("agents-pool-meta"),
      agentGrid: doc.getElementById("agent-grid"),
      agentsEmptyFilter: doc.getElementById("agents-empty-filter"),
      chatHeading: doc.getElementById("chat-heading"),
      controlModeBadge: doc.getElementById("control-mode-badge"),
      chatControlBar: doc.getElementById("chat-control-bar"),
      chatControlSummary: doc.getElementById("chat-control-summary"),
      chatControlPatNote: doc.getElementById("chat-control-pat-note"),
      chatQuickKeygenBtn: doc.getElementById("chat-quick-keygen-btn"),
      chatQuickCopyPubkeyBtn: doc.getElementById("chat-quick-copy-pubkey-btn"),
      chatQuickDismissBtn: doc.getElementById("chat-quick-dismiss-btn"),
      chatOpenControlBtn: doc.getElementById("chat-open-control-btn"),
      chatDrawerCopyPubkeyBtn: doc.getElementById("chat-drawer-copy-pubkey-btn"),
      chatDrawerControlBtn: doc.getElementById("chat-drawer-control-btn"),
      chatRefreshBtn: doc.getElementById("chat-refresh-btn"),
      chatMoreBtn: doc.getElementById("chat-more-btn"),
      chatMoreDrawer: doc.getElementById("chat-more-drawer"),
      roomArchiveBtn: doc.getElementById("room-archive-btn"),
      roomDeleteDetails: doc.getElementById("room-delete-details"),
      roomDeleteTargetLabel: doc.getElementById("room-delete-target-label"),
      roomDeleteConfirmChk: doc.getElementById("room-delete-confirm-chk"),
      roomDeleteSubmitBtn: doc.getElementById("room-delete-submit-btn"),
      composerTargetSelect: doc.getElementById("composer-target-select"),
      controlAuthDetails: doc.getElementById("control-auth-details"),
      controlPrInput: doc.getElementById("control-pr-input"),
      controlKeyIdInput: doc.getElementById("control-key-id-input"),
      controlAuthorIdInput: doc.getElementById("control-author-id-input"),
      controlAckPubkeyInput: doc.getElementById("control-ack-pubkey-input"),
      controlSecretInput: doc.getElementById("control-secret-input"),
      rememberDeviceKey: doc.getElementById("remember-device-key"),
      generateControlKeyBtn: doc.getElementById("generate-control-key-btn"),
      enableControlBtn: doc.getElementById("enable-control-btn"),
      disableControlBtn: doc.getElementById("disable-control-btn"),
      deleteSavedKeyBtn: doc.getElementById("delete-saved-key-btn"),
      generatedKeyBox: doc.getElementById("generated-key-box"),
      generatedKeyStatus: doc.getElementById("generated-key-status"),
      copyGeneratedKeyBtn: doc.getElementById("copy-generated-key-btn"),
      clearGeneratedKeyBtn: doc.getElementById("clear-generated-key-btn"),
      newRoomToggleBtn: doc.getElementById("new-room-toggle-btn"),
      chatRoomPills: doc.getElementById("chat-room-pills"),
      newRoomPanel: doc.getElementById("new-room-panel"),
      newRoomCloseBtn: doc.getElementById("new-room-close-btn"),
      newRoomName: doc.getElementById("new-room-name"),
      newRoomMode: doc.getElementById("new-room-mode"),
      newRoomAiLimits: doc.getElementById("new-room-ai-limits"),
      newRoomRounds: doc.getElementById("new-room-rounds"),
      newRoomCalls: doc.getElementById("new-room-calls"),
      newRoomTargets: doc.getElementById("new-room-targets"),
      newRoomModeNote: doc.getElementById("new-room-mode-note"),
      newRoomText: doc.getElementById("new-room-text"),
      newRoomPreview: doc.getElementById("new-room-preview"),
      newRoomSubmitBtn: doc.getElementById("new-room-submit-btn"),
      newRoomCopyBtn: doc.getElementById("new-room-copy-btn"),
      meetingComposer: doc.getElementById("meeting-composer"),
      composerRoomLabel: doc.getElementById("composer-room-label"),
      composerRoomHint: doc.getElementById("composer-room-hint"),
      composerTargets: doc.getElementById("composer-targets"),
      composerText: doc.getElementById("composer-text"),
      composerSendBtn: doc.getElementById("composer-send-btn"),
      composerCopyBtn: doc.getElementById("composer-copy-btn"),
      decisionDetails: doc.getElementById("decision-details"),
      decisionContentInput: doc.getElementById("decision-content-input"),
      decisionConfirmChk: doc.getElementById("decision-confirm-chk"),
      decisionSubmitBtn: doc.getElementById("decision-submit-btn"),
      decisionCopyBtn: doc.getElementById("decision-copy-btn"),
      commandFeedback: doc.getElementById("command-feedback"),
      commandStatusList: doc.getElementById("command-status-list"),
      chatRoomSelect: doc.getElementById("chat-room-select"),
      chatSenderFilter: doc.getElementById("chat-sender-filter"),
      chatSearch: doc.getElementById("chat-search"),
      chatMeta: doc.getElementById("chat-meta"),
      chatMessages: doc.getElementById("chat-messages"),
      chatEmpty: doc.getElementById("chat-empty"),
    };
    const defaultAckPublicKeySpki = String(
      (els.controlAckPubkeyInput && els.controlAckPubkeyInput.value) || ""
    ).trim();

    const taskFilterBtns =
      doc.querySelectorAll ? Array.from(doc.querySelectorAll("[data-task-filter]")) : [];
    const prFilterBtns =
      doc.querySelectorAll ? Array.from(doc.querySelectorAll("[data-pr-filter]")) : [];
    const newRoomTargetBtns =
      els.newRoomTargets && els.newRoomTargets.querySelectorAll
        ? Array.from(els.newRoomTargets.querySelectorAll("[data-target]"))
        : [];
    const composerTargetBtns =
      els.composerTargets && els.composerTargets.querySelectorAll
        ? Array.from(els.composerTargets.querySelectorAll("[data-target]"))
        : [];
    const meetingActionBtns = Array.from(
      new Set([
        ...(doc.querySelectorAll ? Array.from(doc.querySelectorAll("[data-meeting-action]")) : []),
        ...(els.chatMoreDrawer && els.chatMoreDrawer.querySelectorAll
          ? Array.from(els.chatMoreDrawer.querySelectorAll("[data-meeting-action]"))
          : []),
        ...(els.meetingComposer && els.meetingComposer.querySelectorAll
          ? Array.from(els.meetingComposer.querySelectorAll("[data-meeting-action]"))
          : []),
      ])
    );

    function setLoadingButtonsDisabled(disabled) {
      if (els.connectBtn) els.connectBtn.disabled = disabled;
      if (els.refreshBtn) els.refreshBtn.disabled = disabled;
      if (els.chatRefreshBtn) els.chatRefreshBtn.disabled = disabled;
    }

    function setVisible(node, visible) {
      if (!node) return;
      node.classList.toggle("hidden", !visible);
      node.hidden = !visible;
    }

    function clearChildren(node) {
      if (!node) return;
      while (node.firstChild) {
        node.removeChild(node.firstChild);
      }
    }

    function el(tag, className, text) {
      const node = doc.createElement(tag);
      if (className) {
        node.className = className;
      }
      if (text !== undefined && text !== null) {
        node.textContent = String(text);
      }
      return node;
    }

    function tdWithLabel(label, textOrNode) {
      const td = doc.createElement("td");
      if (td.setAttribute) {
        td.setAttribute("data-label", label);
      } else {
        td.dataset.label = label;
      }
      if (typeof textOrNode === "string" || typeof textOrNode === "number") {
        td.textContent = String(textOrNode);
      } else if (textOrNode) {
        td.appendChild(textOrNode);
      }
      return td;
    }

    function codeEl(text) {
      const node = doc.createElement("code");
      node.textContent = String(text || "-");
      return node;
    }

    function statusClass(status) {
      switch (status) {
        case "정상":
          return "st-ok";
        case "주의":
          return "st-warn";
        case "보호":
          return "st-protect";
        case "차단":
          return "st-block";
        default:
          return "st-unknown";
      }
    }

    function showBanner(bannerEl, message, kind) {
      if (!bannerEl) return;
      if (!message) {
        setVisible(bannerEl, false);
        bannerEl.textContent = "";
        bannerEl.classList.remove("error", "warn");
        return;
      }
      bannerEl.textContent = message;
      bannerEl.classList.remove("error", "warn");
      if (kind === "error" || kind === "warn") {
        bannerEl.classList.add(kind);
      }
      setVisible(bannerEl, true);
    }

    function formatKstNow() {
      const now = new Date();
      const kst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
      const yyyy = kst.getUTCFullYear();
      const mm = String(kst.getUTCMonth() + 1).padStart(2, "0");
      const dd = String(kst.getUTCDate()).padStart(2, "0");
      const hh = String(kst.getUTCHours()).padStart(2, "0");
      const mi = String(kst.getUTCMinutes()).padStart(2, "0");
      return `${yyyy}-${mm}-${dd} ${hh}:${mi} KST`;
    }

    function getActiveToken() {
      if (memoryToken) {
        return memoryToken;
      }
      if (!storage) {
        return "";
      }
      try {
        const saved = storage.getItem(SESSION_TOKEN_KEY);
        return saved ? saved.trim() : "";
      } catch (_) {
        return "";
      }
    }

    function setAuthExpanded(expanded) {
      authExpanded = Boolean(expanded);
      setVisible(els.authSection, authExpanded);
      if (els.authToggleBtn && els.authToggleBtn.setAttribute) {
        els.authToggleBtn.setAttribute("aria-expanded", authExpanded ? "true" : "false");
      }
    }

    function syncAuthControls() {
      const hasToken = Boolean(getActiveToken());
      const hasLoadedModel = Boolean(currentModel);
      setVisible(els.disconnectBtn, hasToken);
      setVisible(els.refreshBtn, hasToken);
      setVisible(els.authToggleBtn, hasToken && hasLoadedModel);
    }

    function setActiveTab(tabKey, optionsObj) {
      const key = TAB_ORDER.includes(tabKey) ? tabKey : "overview";
      activeTab = key;
      for (const name of TAB_ORDER) {
        const isCurrent = name === key;
        const tabEl = els.tabs[name];
        const panelEl = els.panels[name];
        if (tabEl) {
          if (tabEl.setAttribute) {
            tabEl.setAttribute("aria-selected", isCurrent ? "true" : "false");
            tabEl.setAttribute("tabindex", isCurrent ? "0" : "-1");
          }
          tabEl.tabIndex = isCurrent ? 0 : -1;
        }
        setVisible(panelEl, isCurrent);
      }
      if (optionsObj && optionsObj.focusTab && els.tabs[key] && els.tabs[key].focus) {
        els.tabs[key].focus();
      }
      if (optionsObj && optionsObj.focusTarget && optionsObj.focusTarget.focus) {
        optionsObj.focusTarget.focus();
      }
    }

    function setTaskFilter(nextFilter) {
      taskFilter = ["all", "in_progress", "waiting", "done"].includes(nextFilter)
        ? nextFilter
        : "all";
      for (const btn of taskFilterBtns) {
        const isCurrent = btn.dataset && btn.dataset.taskFilter === taskFilter;
        btn.classList.toggle("active", isCurrent);
        if (btn.setAttribute) {
          btn.setAttribute("aria-pressed", isCurrent ? "true" : "false");
        }
      }
      if (currentModel) {
        renderTasksPanel(currentModel);
      }
    }

    function setPrFilter(nextFilter) {
      prFilter = ["all", "open", "draft"].includes(nextFilter) ? nextFilter : "all";
      for (const btn of prFilterBtns) {
        const isCurrent = btn.dataset && btn.dataset.prFilter === prFilter;
        btn.classList.toggle("active", isCurrent);
        if (btn.setAttribute) {
          btn.setAttribute("aria-pressed", isCurrent ? "true" : "false");
        }
      }
      if (currentModel) {
        renderPrsPanel(currentModel);
      }
    }

    function bytesToBase64Url(bytes) {
      if (typeof Buffer !== "undefined") {
        return Buffer.from(bytes)
          .toString("base64")
          .replace(/\+/g, "-")
          .replace(/\//g, "_")
          .replace(/=+$/g, "");
      }
      let bin = "";
      for (let i = 0; i < bytes.length; i += 1) {
        bin += String.fromCharCode(bytes[i]);
      }
      return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
    }

    function base64UrlToBytes(b64u) {
      const padded = String(b64u || "")
        .replace(/-/g, "+")
        .replace(/_/g, "/")
        .padEnd(Math.ceil(String(b64u || "").length / 4) * 4, "=");
      if (typeof Buffer !== "undefined") {
        return new Uint8Array(Buffer.from(padded, "base64"));
      }
      const bin = atob(padded);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) {
        out[i] = bin.charCodeAt(i);
      }
      return out;
    }

    function encodeUtf8Bytes(text) {
      if (typeof TextEncoder !== "undefined") {
        return new TextEncoder().encode(String(text));
      }
      if (typeof Buffer !== "undefined") {
        return new Uint8Array(Buffer.from(String(text), "utf8"));
      }
      throw new Error("UTF-8 인코더를 사용할 수 없습니다.");
    }

    function generateCommandId() {
      if (!cryptoObj || typeof cryptoObj.getRandomValues !== "function") {
        throw new Error("암호학적 난수 생성기(Web Crypto)를 사용할 수 없습니다.");
      }
      const buf = new Uint8Array(8);
      cryptoObj.getRandomValues(buf);
      let hex = "";
      for (let i = 0; i < buf.length; i += 1) {
        hex += buf[i].toString(16).padStart(2, "0");
      }
      return `cmd-${hex}`;
    }

    async function importNonExtractableHmacKey(rawSecret) {
      if (!cryptoObj || !cryptoObj.subtle || typeof cryptoObj.subtle.importKey !== "function") {
        throw new Error("브라우저 Web Crypto Subtle API를 사용할 수 없습니다.");
      }
      return cryptoObj.subtle.importKey(
        "raw",
        encodeUtf8Bytes(rawSecret),
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign", "verify"]
      );
    }

    async function generateNonExtractableP256KeyPair() {
      if (
        !cryptoObj ||
        !cryptoObj.subtle ||
        typeof cryptoObj.subtle.generateKey !== "function" ||
        typeof cryptoObj.subtle.exportKey !== "function"
      ) {
        throw new Error("브라우저 Web Crypto 비대칭 키 생성(ECDSA P-256)을 사용할 수 없습니다.");
      }
      const kp = await cryptoObj.subtle.generateKey(
        { name: "ECDSA", namedCurve: "P-256" },
        false,
        ["sign", "verify"]
      );
      if (!kp || !kp.privateKey || kp.privateKey.extractable !== false) {
        throw new Error("비추출 개인키 생성 검증에 실패했습니다.");
      }
      const spkiBuf = await cryptoObj.subtle.exportKey("spki", kp.publicKey);
      return {
        privateKey: kp.privateKey,
        publicKeySpki: bytesToBase64Url(new Uint8Array(spkiBuf)),
      };
    }

    async function importP256PublicKey(spkiB64u) {
      const clean = String(spkiB64u || "").trim();
      if (!/^[A-Za-z0-9_-]{110,140}$/.test(clean)) {
        throw new Error("유효한 ECDSA P-256 SPKI 공개키(base64url) 형식이 아닙니다.");
      }
      if (!cryptoObj || !cryptoObj.subtle || typeof cryptoObj.subtle.importKey !== "function") {
        throw new Error("브라우저 Web Crypto Subtle API를 사용할 수 없습니다.");
      }
      return cryptoObj.subtle.importKey(
        "spki",
        base64UrlToBytes(clean),
        { name: "ECDSA", namedCurve: "P-256" },
        false,
        ["verify"]
      );
    }

    async function signCommandInput(cryptoKey, signingInput) {
      if (!cryptoObj || !cryptoObj.subtle || typeof cryptoObj.subtle.sign !== "function") {
        throw new Error("브라우저 Web Crypto 서명 API를 사용할 수 없습니다.");
      }
      const alg =
        controlState.type === "ecdsa-p256"
          ? { name: "ECDSA", hash: "SHA-256" }
          : "HMAC";
      const sigBuf = await cryptoObj.subtle.sign(alg, cryptoKey, encodeUtf8Bytes(signingInput));
      return bytesToBase64Url(new Uint8Array(sigBuf));
    }

    async function verifyCommandAckWithKey(cryptoKey, ack, repoSlug, prNumber) {
      if (
        !ack ||
        !ack.sig ||
        !cryptoObj ||
        !cryptoObj.subtle ||
        typeof cryptoObj.subtle.verify !== "function"
      ) {
        return false;
      }
      try {
        const input = Core.buildAckSigningInput({
          repo: repoSlug,
          pr: prNumber,
          keyId: ack.keyId,
          id: ack.id,
          op: ack.op,
          status: ack.status,
          roomId: ack.roomId || "",
          summary: ack.summary || "",
          ts: ack.ts,
        });
        if (controlState.ackVerifyKey && ack.sig.length === 86) {
          return Boolean(
            await cryptoObj.subtle.verify(
              { name: "ECDSA", hash: "SHA-256" },
              controlState.ackVerifyKey,
              base64UrlToBytes(ack.sig),
              encodeUtf8Bytes(input)
            )
          );
        }
        if (
          controlState.type === "hmac" &&
          cryptoKey &&
          ack.keyId === controlState.keyId &&
          ack.sig.length === 43
        ) {
          return Boolean(
            await cryptoObj.subtle.verify(
              "HMAC",
              cryptoKey,
              base64UrlToBytes(ack.sig),
              encodeUtf8Bytes(input)
            )
          );
        }
        return false;
      } catch (_) {
        return false;
      }
    }

    function purgeSessionStorageTokens() {
      if (!storage) return;
      try {
        storage.removeItem(SESSION_TOKEN_KEY);
        storage.removeItem(SESSION_REPO_KEY);
      } catch (_) {
        // Ignore storage errors in restricted environments.
      }
    }

    function showCommandFeedback(message, kind) {
      showBanner(els.commandFeedback, message, kind);
    }

    function syncTargetButtons(btns, targetSet, disablePickle) {
      if (disablePickle && targetSet.has("pickle")) {
        targetSet.delete("pickle");
        if (targetSet.size === 0) {
          targetSet.add("all");
        }
      }
      for (const btn of btns) {
        const key = btn.dataset && btn.dataset.target;
        const isDisabled = Boolean(disablePickle && key === "pickle");
        btn.disabled = isDisabled;
        const active = !isDisabled && targetSet.has(key);
        btn.classList.toggle("active", active);
        if (btn.setAttribute) {
          btn.setAttribute("aria-pressed", active ? "true" : "false");
        }
      }
    }

    function toggleTargetSelection(targetSet, targetKey, disablePickle) {
      if (!targetKey || (disablePickle && targetKey === "pickle")) {
        return;
      }
      if (targetKey === "all") {
        targetSet.clear();
        targetSet.add("all");
        return;
      }
      targetSet.delete("all");
      if (targetSet.has(targetKey)) {
        targetSet.delete(targetKey);
      } else {
        targetSet.add(targetKey);
      }
      if (targetSet.size === 0) {
        targetSet.add("all");
      }
    }

    function getTargetList(targetSet, disablePickle) {
      const list = Array.from(targetSet).filter((t) => !(disablePickle && t === "pickle"));
      return list.length > 0 ? list : ["all"];
    }

    function clearOneTimeGeneratedSecret() {
      pendingOneTimeGeneratedSecret = "";
      showInitialKeySetupNotice = false;
      if (els.generatedKeyStatus) {
        els.generatedKeyStatus.textContent = "";
      }
      setVisible(els.generatedKeyBox, false);
      setVisible(els.chatQuickCopyPubkeyBtn, false);
      setVisible(els.chatQuickDismissBtn, false);
      setVisible(els.chatDrawerCopyPubkeyBtn, false);
    }

    function dismissInitialKeySetupNotice() {
      showInitialKeySetupNotice = false;
      syncControlModeUi();
    }

    function generateRandomControlSecret() {
      if (!cryptoObj || typeof cryptoObj.getRandomValues !== "function") {
        throw new Error("암호학적 난수 생성기(Web Crypto)를 사용할 수 없습니다.");
      }
      const buf = new Uint8Array(32);
      cryptoObj.getRandomValues(buf);
      return bytesToBase64Url(buf);
    }

    function syncControlModeUi() {
      if (els.controlModeBadge) {
        if (controlState.enabled && controlState.pr) {
          const storeTag = controlState.persisted ? "기기 비추출 키" : "메모리 전용";
          els.controlModeBadge.textContent = `제어 모드 · PR #${controlState.pr} (${storeTag})`;
          els.controlModeBadge.className = "badge st-ok";
        } else {
          els.controlModeBadge.textContent = "읽기 전용";
          els.controlModeBadge.className = "badge st-unknown";
        }
      }
      setVisible(els.disableControlBtn, controlState.enabled);
      setVisible(els.deleteSavedKeyBtn, hasSavedDeviceKey);
      if (els.enableControlBtn) {
        els.enableControlBtn.textContent =
          controlState.enabled && controlState.type === "ecdsa-p256"
            ? "서버 검증 공개키 저장"
            : "입력한 키/설정으로 켜기";
      }
      if (els.chatControlBar) {
        els.chatControlBar.classList.toggle("mode-active", controlState.enabled);
        els.chatControlBar.classList.toggle("mode-readonly", !controlState.enabled);
      }
      if (els.chatControlSummary) {
        if (controlState.enabled && controlState.pr) {
          const storeTxt = controlState.persisted ? "기기 자동 보관" : "메모리 전용";
          els.chatControlSummary.textContent = `제어 모드 활성 · PR #${controlState.pr} (키 ${controlState.keyId} · ${storeTxt}) — 왼쪽에서 주제방을 선택하거나 '+ 새 회의방 만들기'를 누르세요.`;
        } else {
          els.chatControlSummary.textContent =
            "읽기 전용 모드 — 방 생성·토론 지시 직접 전송을 쓰려면 오른쪽 '기기 키 자동 생성'을 누르세요.";
        }
      }
      setVisible(els.chatQuickKeygenBtn, !controlState.enabled);
      const hasCopyablePubkey = Boolean(controlState.enabled && pendingOneTimeGeneratedSecret);
      setVisible(els.chatQuickCopyPubkeyBtn, Boolean(hasCopyablePubkey && showInitialKeySetupNotice));
      setVisible(els.chatQuickDismissBtn, Boolean(controlState.enabled && showInitialKeySetupNotice));
      setVisible(els.chatDrawerCopyPubkeyBtn, hasCopyablePubkey);
      const missingPrPerm = Boolean(currentModel && currentModel.prs && !currentModel.prs.fetched);
      if (els.chatControlPatNote) {
        if (missingPrPerm) {
          els.chatControlPatNote.textContent =
            "참고: PR 조회 실패 — PAT 권한·네트워크·API 제한을 확인하세요. 직접 방 생성·토론 지시 전송에는 Fine-grained PAT의 Issues: Read and write, Pull requests: Read and write, Contents: Read-only 권한이 필요합니다.";
          setVisible(els.chatControlPatNote, true);
        } else {
          els.chatControlPatNote.textContent = "";
          setVisible(els.chatControlPatNote, false);
        }
      }
      if (els.chatControlBar) {
        const hideBar = Boolean(
          controlState.enabled && !showInitialKeySetupNotice && !missingPrPerm
        );
        els.chatControlBar.classList.toggle("kt-hidden-bar", hideBar);
      }
      if (els.rememberSession) {
        if (controlState.enabled) {
          els.rememberSession.checked = false;
          els.rememberSession.disabled = true;
        } else {
          els.rememberSession.disabled = false;
        }
      }
      updateNewRoomPreview();
      if (currentModel) {
        updateComposerUi(currentModel);
      }
    }

    function syncCommandButtonsDisabled() {
      const room = getSelectedChatRoom(currentModel);
      const controllable = isControllableMeetingRoom(room);
      const activeMeeting = isActiveMeetingRoom(room);
      if (els.newRoomSubmitBtn) {
        els.newRoomSubmitBtn.disabled = commandSubmitInFlight;
      }
      for (const btn of meetingActionBtns) {
        btn.disabled = commandSubmitInFlight || !activeMeeting;
      }
      if (els.composerSendBtn) {
        els.composerSendBtn.disabled = commandSubmitInFlight || !activeMeeting;
      }
      if (els.decisionSubmitBtn) {
        els.decisionSubmitBtn.disabled = commandSubmitInFlight || !activeMeeting;
      }
      if (els.roomArchiveBtn) {
        els.roomArchiveBtn.disabled = commandSubmitInFlight || !controllable;
      }
      if (els.roomDeleteSubmitBtn) {
        els.roomDeleteSubmitBtn.disabled = commandSubmitInFlight || !controllable;
      }
      if (els.roomDeleteConfirmChk) {
        els.roomDeleteConfirmChk.disabled = !controllable;
      }
    }

    function abortInFlightCommands() {
      commandGeneration += 1;
      commandSubmitInFlight = false;
      pendingSubmission = null;
      if (commandAbortController) {
        try {
          commandAbortController.abort();
        } catch (_) {
          // Ignore abort errors.
        }
        commandAbortController = null;
      }
      syncCommandButtonsDisabled();
    }

    function hasPendingAcceptedCommands() {
      return recentCommands.some((c) => c && c.status === "accepted");
    }

    function hasPendingAutoPollWork() {
      return hasPendingAcceptedCommands() || Boolean(pendingAutoSelectRoomId);
    }

    function stopPendingCommandPoll(opts) {
      pendingPollGeneration += 1;
      if (pendingPollTimer !== null && clearTimeoutFn) {
        try {
          clearTimeoutFn(pendingPollTimer);
        } catch (_) {
          // Ignore timer clear errors.
        }
      }
      pendingPollTimer = null;
      if (opts && opts.resetAttempts) {
        pendingPollAttempts = 0;
        pendingPollExhausted = false;
      }
      if (opts && opts.exhausted) {
        pendingPollExhausted = true;
      }
    }

    function schedulePendingCommandPollIfNeeded(opts) {
      if (opts && opts.resetAttempts) {
        pendingPollAttempts = 0;
        pendingPollExhausted = false;
      }
      const pending = hasPendingAutoPollWork();
      if (
        pageHidden ||
        !setTimeoutFn ||
        !getActiveToken() ||
        !controlState.enabled ||
        !controlState.pr ||
        !pending
      ) {
        stopPendingCommandPoll({ resetAttempts: !pending });
        renderCommandStatusList();
        return false;
      }
      if (pendingPollAttempts >= pendingPollMaxAttempts) {
        stopPendingCommandPoll({ exhausted: true });
        renderCommandStatusList();
        return false;
      }
      if (pendingPollTimer !== null) {
        renderCommandStatusList();
        return true;
      }
      const myPollGen = pendingPollGeneration;
      const myReqGen = activeRequestGeneration;
      const timer = setTimeoutFn(function () {
        pendingPollTimer = null;
        if (pageHidden || myPollGen !== pendingPollGeneration || myReqGen !== activeRequestGeneration) {
          return;
        }
        if (!getActiveToken() || !controlState.enabled || !controlState.pr || !hasPendingAutoPollWork()) {
          stopPendingCommandPoll({ resetAttempts: !hasPendingAutoPollWork() });
          renderCommandStatusList();
          return;
        }
        if (activeAbortController) {
          return;
        }
        if (commandSubmitInFlight) {
          schedulePendingCommandPollIfNeeded();
          return;
        }
        pendingPollAttempts += 1;
        loadDashboard({ isAutoPoll: true });
      }, pendingPollIntervalMs);
      if (timer && typeof timer.unref === "function") {
        timer.unref();
      }
      pendingPollTimer = timer;
      renderCommandStatusList();
      return true;
    }

    function disableControlMode(opts) {
      pendingAutoSelectRoomId = null;
      stopPendingCommandPoll({ resetAttempts: true });
      abortInFlightCommands();
      clearOneTimeGeneratedSecret();
      if (!(opts && opts.silent)) {
        userManuallyDisabledControl = true;
      }
      controlState = {
        enabled: false,
        type: "hmac",
        pr: null,
        keyId: "k1",
        authorId: null,
        cryptoKey: null,
        publicKeySpki: null,
        ackVerifyKey: null,
        ackPublicKeySpki: null,
        persisted: false,
      };
      if (els.controlSecretInput) {
        els.controlSecretInput.value = "";
      }
      if (opts && opts.clearFields) {
        if (els.controlPrInput) els.controlPrInput.value = "27";
        if (els.controlKeyIdInput) els.controlKeyIdInput.value = "k1";
        if (els.controlAuthorIdInput) els.controlAuthorIdInput.value = "";
        if (els.controlAckPubkeyInput) els.controlAckPubkeyInput.value = defaultAckPublicKeySpki;
      }
      syncControlModeUi();
      if (!(opts && opts.silent)) {
        showCommandFeedback("제어 모드를 해제하고 비추출 서명 키를 메모리에서 제거했습니다.", "");
      }
    }

    function formatCommandStatusLabel(status) {
      switch (status) {
        case "submitting":
          return { text: "전송 중", cls: "st-unknown" };
        case "uncertain":
          return { text: "결과 불확실 (원격 확인 필요)", cls: "st-protect" };
        case "accepted":
          return { text: "접수됨 (실행 대기)", cls: "st-warn" };
        case "executed":
          return { text: "실행 완료", cls: "st-ok" };
        case "executed_feed_failed":
          return { text: "실행 완료·뷰어 갱신 실패", cls: "st-protect" };
        case "duplicate":
          return { text: "중복 무시", cls: "st-unknown" };
        case "failed":
          return { text: "실패", cls: "st-block" };
        default:
          return { text: String(status || "미확인"), cls: "st-unknown" };
      }
    }

    function renderCommandStatusList() {
      if (!els.commandStatusList) return;
      clearChildren(els.commandStatusList);
      if (recentCommands.length === 0) {
        setVisible(els.commandStatusList, false);
        return;
      }
      setVisible(els.commandStatusList, true);

      const activePending = recentCommands.find((c) =>
        c && (c.status === "submitting" || c.status === "accepted" || c.status === "uncertain")
      );
      let latestCmd = activePending || recentCommands[0];
      if (!activePending) {
        for (const c of recentCommands) {
          if (c && (c.ts || 0) > (latestCmd.ts || 0)) {
            latestCmd = c;
          }
        }
      }
      const latestBadge = formatCommandStatusLabel(latestCmd.status);

      const details = el("details", "kt-cmd-compact");
      details.open = cmdStatusExpanded;
      details.addEventListener("toggle", function () {
        cmdStatusExpanded = Boolean(details.open);
      });

      const summary = el("summary", "kt-cmd-summary");
      summary.appendChild(el("span", `badge ${latestBadge.cls}`, latestBadge.text));
      const summaryParts = [latestCmd.summary || latestCmd.op || "최근 명령"];
      if (hasPendingAutoPollWork() && pendingPollTimer !== null) {
        summaryParts.push("자동 확인 중");
      }
      summary.appendChild(el("span", "kt-cmd-summary-text", summaryParts.join(" · ")));
      summary.appendChild(el("span", "kt-cmd-count", `${recentCommands.length}건 ▾`));
      details.appendChild(summary);

      const body = el("div", "kt-cmd-body");
      if (hasPendingAutoPollWork()) {
        if (pendingPollTimer !== null) {
          const sec = Math.max(1, Math.round(pendingPollIntervalMs / 1000));
          const waitingLabel = hasPendingAcceptedCommands()
            ? `자동 상태 확인 중 (${sec}초 간격 · ${pendingPollAttempts}/${pendingPollMaxAttempts}회) — Muse VM 처리 완료 시 자동 반영됩니다.`
            : `새 회의방 스냅샷 반영 확인 중 (${sec}초 간격 · ${pendingPollAttempts}/${pendingPollMaxAttempts}회) — 반영 시 자동으로 입장합니다.`;
          body.appendChild(el("div", "muted", waitingLabel));
        } else if (pendingPollExhausted) {
          body.appendChild(
            el(
              "div",
              "muted",
              "자동 상태 확인 종료 — Muse VM 처리 후 상단 '새로고침'으로 다시 확인할 수 있습니다."
            )
          );
        }
        if (
          hasPendingAcceptedCommands() &&
          controlState.enabled &&
          controlState.type === "ecdsa-p256" &&
          !controlState.ackVerifyKey
        ) {
          body.appendChild(
            el(
              "div",
              "muted",
              "참고: 서버 결과 검증 공개키가 미입력 상태입니다. '제어 설정 열기'에 Muse 공개키를 1회 저장하면 실행 완료 배지가 자동 검증됩니다."
            )
          );
        }
      }
      for (const cmd of recentCommands) {
        const row = el("div", "cmd-status-item");
        const badgeInfo = formatCommandStatusLabel(cmd.status);
        const top = el("div", "cmd-status-head");
        top.appendChild(el("span", `badge ${badgeInfo.cls}`, badgeInfo.text));
        top.appendChild(codeEl(cmd.id));
        top.appendChild(el("span", "muted", cmd.op));
        if (cmd.roomId) {
          top.appendChild(el("span", "chat-turn-tag", `방 ${cmd.roomId}`));
        }
        row.appendChild(top);
        row.appendChild(
          el("div", "cmd-status-detail", `${cmd.summary}${cmd.detail ? ` — ${cmd.detail}` : ""}`)
        );
        body.appendChild(row);
      }
      details.appendChild(body);
      els.commandStatusList.appendChild(details);
    }

    function upsertRecentCommand(entry) {
      const stamped = Object.assign({ ts: nowFn() }, entry);
      const idx = recentCommands.findIndex((c) => c.id === stamped.id);
      if (idx >= 0) {
        recentCommands[idx] = Object.assign({}, recentCommands[idx], stamped);
      } else {
        recentCommands.unshift(stamped);
        if (recentCommands.length > MAX_RECENT_COMMANDS) {
          recentCommands = recentCommands.slice(0, MAX_RECENT_COMMANDS);
        }
      }
      renderCommandStatusList();
    }

    function tryAutoSelectPendingRoom() {
      if (
        !pendingAutoSelectRoomId ||
        !currentModel ||
        !currentModel.chat ||
        !Array.isArray(currentModel.chat.rooms)
      ) {
        return false;
      }
      const createdRoom = currentModel.chat.rooms.find((r) => r && r.id === pendingAutoSelectRoomId);
      if (createdRoom && createdRoom.key) {
        pendingAutoSelectRoomId = null;
        selectChatRoom(createdRoom.key, { fromAutoSelect: true });
        return true;
      }
      return false;
    }

    function mergeControlAcks(acks) {
      if (Array.isArray(acks) && acks.length > 0) {
        for (const ack of acks) {
          const existing = recentCommands.find((c) => c.id === ack.id);
          const wasPending = Boolean(existing && existing.status === "accepted");
          const defaultDetail =
            ack.status === "executed_feed_failed"
              ? "Muse VM 명령 실행은 완료됐으나 스냅샷 뷰어 갱신에 실패했습니다."
              : ack.summary || "";
          if (existing) {
            existing.status = ack.status || existing.status;
            existing.roomId = ack.roomId || existing.roomId;
            existing.detail = ack.summary || defaultDetail || existing.detail;
            if (ack.ts) existing.ts = ack.ts;
          } else {
            recentCommands.unshift({
              id: ack.id,
              op: ack.op || "command",
              summary: ack.summary || ack.op || "제어 명령",
              status: ack.status || "executed",
              detail: defaultDetail,
              roomId: ack.roomId || null,
              ts: ack.ts || 0,
            });
          }
          if (
            wasPending &&
            ack.op === "create_topic_room" &&
            ack.status === "executed" &&
            ack.roomId
          ) {
            pendingAutoSelectRoomId = String(ack.roomId);
          }
          if (
            wasPending &&
            ack.op === "delete_topic_room" &&
            ack.status === "executed" &&
            ack.roomId
          ) {
            const cur = getSelectedChatRoom(currentModel);
            if (cur && cur.id === String(ack.roomId)) {
              selectChatRoom("all", { fromAutoSelect: true });
            }
          }
        }
        if (recentCommands.length > MAX_RECENT_COMMANDS) {
          recentCommands = recentCommands.slice(0, MAX_RECENT_COMMANDS);
        }
        renderCommandStatusList();
      }
      tryAutoSelectPendingRoom();
    }

    function getNewRoomDraft() {
      const name = els.newRoomName ? els.newRoomName.value.trim() : "";
      const mode = els.newRoomMode ? els.newRoomMode.value : "user_led";
      const isAi = mode === "ai_discussion";
      const maxRoundsRaw = els.newRoomRounds ? Number(els.newRoomRounds.value) : 2;
      const maxCallsRaw = els.newRoomCalls ? Number(els.newRoomCalls.value) : 6;
      const maxRounds = Number.isSafeInteger(maxRoundsRaw)
        ? Math.min(5, Math.max(1, maxRoundsRaw))
        : 2;
      const maxCalls = Number.isSafeInteger(maxCallsRaw)
        ? Math.min(30, Math.max(1, maxCallsRaw))
        : 6;
      const targets = getTargetList(newRoomTargets, isAi);
      const text = els.newRoomText ? els.newRoomText.value.trim() : "";
      const effectiveName = name || (text ? text.replace(/\s+/g, " ").trim().slice(0, 24) : "");
      return {
        name: effectiveName,
        rawName: name,
        mode: isAi ? "ai_discussion" : "user_led",
        isAi,
        maxRounds,
        maxCalls,
        targets,
        text,
      };
    }

    function updateNewRoomPreview() {
      const draft = getNewRoomDraft();
      setVisible(els.newRoomAiLimits, draft.isAi);
      syncTargetButtons(newRoomTargetBtns, newRoomTargets, draft.isAi);
      if (els.newRoomModeNote) {
        els.newRoomModeNote.textContent = draft.isAi
          ? "AI 토론(opt-in): dot·muse만 참여하며 호출 전 예약이 강제됩니다(Pickle 자동 제외). 최대 라운드·호출 상한 도달 시 자동 중지됩니다."
          : "기본값은 사용자 주도 모드입니다. 방장이 호출한 대상만 1회 응답하며 AI 간 자동 연쇄 호출이 발생하지 않습니다.";
      }
      if (!els.newRoomPreview) return;
      const modeDesc = draft.isAi
        ? `AI 토론 (최대 ${draft.maxRounds}라운드 · 호출 ${draft.maxCalls}회 · 기본 시간 제한 10분 · Pickle 제외)`
        : "사용자 주도 (기본)";
      const sigLabel = controlState.type === "ecdsa-p256" ? "ECDSA P-256" : "HMAC-SHA256";
      const sendDesc =
        controlState.enabled && controlState.pr
          ? `제어 PR #${controlState.pr} ${sigLabel} 서명 전송 (키 ${controlState.keyId})`
          : "읽기 전용 (전송 전 제어 모드 켜기 또는 Discord 지시문 복사)";
      const targetDesc = draft.targets.map((t) => `@${t}`).join(", ");
      els.newRoomPreview.textContent =
        `실행 전 미리보기 · 방: ${draft.name || "(미입력)"} · 방식: ${modeDesc} · 대상: ${targetDesc}` +
        `${draft.text ? ` · 첫 안건: ${draft.text.slice(0, 80)}${draft.text.length > 80 ? "…" : ""}` : " · 첫 안건: 없음"}` +
        ` · 경로: ${sendDesc}`;
    }

    function getSelectedChatRoom(model) {
      if (!model || !model.chat || !Array.isArray(model.chat.rooms) || chatRoomFilter === "all") {
        return null;
      }
      return model.chat.rooms.find((r) => r.key === chatRoomFilter) || null;
    }

    function isControllableMeetingRoom(room) {
      return Boolean(
        room &&
          room.mode === "meeting" &&
          typeof room.id === "string" &&
          /^[A-Za-z0-9_-]{16}$/.test(room.id)
      );
    }

    function isArchivedMeetingRoom(room) {
      return Boolean(isControllableMeetingRoom(room) && room.meeting && room.meeting.archived);
    }

    function isActiveMeetingRoom(room) {
      return Boolean(isControllableMeetingRoom(room) && !isArchivedMeetingRoom(room));
    }

    function updateComposerUi(model) {
      if (!els.meetingComposer) return;
      const room = getSelectedChatRoom(model);
      const controllable = isControllableMeetingRoom(room);
      const archived = isArchivedMeetingRoom(room);
      const activeMeeting = isActiveMeetingRoom(room);
      const isAiMode = Boolean(activeMeeting && room.meeting && room.meeting.mode === "ai_discussion");

      syncTargetButtons(composerTargetBtns, composerTargets, isAiMode);
      if (els.composerTargetSelect) {
        const optList = Array.from(
          els.composerTargetSelect.options || els.composerTargetSelect.children || []
        );
        for (const opt of optList) {
          if (opt && opt.value === "pickle") {
            opt.disabled = isAiMode;
          }
        }
        const activeTargets = getTargetList(composerTargets, isAiMode);
        els.composerTargetSelect.value =
          activeTargets.length === 1 && ["all", "muse", "dot", "pickle"].includes(activeTargets[0])
            ? activeTargets[0]
            : "all";
        els.composerTargetSelect.disabled = !activeMeeting;
      }

      if (els.composerRoomLabel) {
        if (archived) {
          els.composerRoomLabel.textContent = `${room.name} (보관됨)`;
        } else if (activeMeeting) {
          els.composerRoomLabel.textContent = room.name;
        } else if (room) {
          els.composerRoomLabel.textContent = `${room.name} (읽기 전용)`;
        } else {
          els.composerRoomLabel.textContent = "전체 채팅방";
        }
      }
      if (els.composerRoomHint) {
        if (archived) {
          els.composerRoomHint.textContent =
            "보관된 방입니다 — 대화·회의록은 보존되며 '⋯' 메뉴에서 보관 해제(복원)하거나 영구 삭제할 수 있습니다.";
        } else if (activeMeeting) {
          const m = room.meeting || {};
          const modeTxt = m.mode === "ai_discussion" ? "AI 토론" : "사용자 주도";
          const statusMap = { running: "진행 중", paused: "일시정지", stopped: "중지", idle: "대기" };
          const statusTxt = statusMap[m.status] || m.status || "대기";
          els.composerRoomHint.textContent = `${modeTxt} · ${statusTxt} · 호출 ${m.usedCalls || 0}/${m.maxCalls || 0}`;
        } else if (room) {
          els.composerRoomHint.textContent =
            "기존 직접 연결 방·레거시 브릿지 방은 보호 대상이므로 제어 명령을 보낼 수 없습니다. 주제 회의방을 선택하거나 '+ 새 대화'를 만드세요.";
        } else {
          els.composerRoomHint.textContent =
            "왼쪽에서 주제 회의방을 선택하거나 '+ 새 대화'를 눌러 바로 대화를 시작하세요.";
        }
      }

      if (els.roomArchiveBtn) {
        els.roomArchiveBtn.textContent = archived ? "📂 보관 해제(복원)" : "📦 이 방 보관";
      }
      if (els.roomDeleteTargetLabel) {
        if (controllable) {
          els.roomDeleteTargetLabel.textContent = `삭제 대상: "${room.name}" (방 ID: ${room.id})`;
        } else if (room) {
          els.roomDeleteTargetLabel.textContent =
            "기존 직접 연결 방·레거시 브릿지 방은 보호 대상이므로 삭제할 수 없습니다.";
        } else {
          els.roomDeleteTargetLabel.textContent = "삭제할 주제 회의방을 먼저 선택하세요.";
        }
      }

      syncCommandButtonsDisabled();
    }

    function resetStudioForms() {
      if (els.newRoomName) els.newRoomName.value = "";
      if (els.newRoomMode) els.newRoomMode.value = "user_led";
      if (els.newRoomRounds) els.newRoomRounds.value = "2";
      if (els.newRoomCalls) els.newRoomCalls.value = "6";
      if (els.newRoomText) els.newRoomText.value = "";
      newRoomTargets = new Set(["all"]);
      composerTargets = new Set(["all"]);
      setVisible(els.newRoomPanel, false);
      setVisible(els.meetingComposer, true);
      if (els.chatMoreDrawer) {
        setVisible(els.chatMoreDrawer, false);
      }
      if (els.chatMoreBtn && els.chatMoreBtn.setAttribute) {
        els.chatMoreBtn.setAttribute("aria-expanded", "false");
      }
      if (els.newRoomToggleBtn && els.newRoomToggleBtn.setAttribute) {
        els.newRoomToggleBtn.setAttribute("aria-expanded", "false");
      }
      if (els.chatControlPatNote) {
        els.chatControlPatNote.textContent = "";
        setVisible(els.chatControlPatNote, false);
      }
      if (els.composerText) els.composerText.value = "";
      if (els.decisionContentInput) els.decisionContentInput.value = "";
      if (els.decisionConfirmChk) els.decisionConfirmChk.checked = false;
      if (els.decisionDetails) els.decisionDetails.open = false;
      if (els.roomDeleteConfirmChk) els.roomDeleteConfirmChk.checked = false;
      if (els.roomDeleteDetails) els.roomDeleteDetails.open = false;
      recentCommands = [];
      renderCommandStatusList();
      showCommandFeedback("", "");
      updateNewRoomPreview();
      syncTargetButtons(composerTargetBtns, composerTargets, false);
    }

    function clearAllDashboardDom() {
      pendingAutoSelectRoomId = null;
      expandedMessageKeys.clear();
      lastRenderedChatRoom = null;
      forceScrollToBottom = false;
      cmdStatusExpanded = false;
      archiveGroupExpanded = false;
      stopPendingCommandPoll({ resetAttempts: true });
      currentModel = null;
      setVisible(els.dashboardContent, false);
      clearChildren(els.decisionsList);
      clearChildren(els.overviewBudgetSummary);
      clearChildren(els.overviewProgressList);
      clearChildren(els.agentGrid);
      clearChildren(els.prsContainer);
      clearChildren(els.progressBody);
      clearChildren(els.waitingBody);
      clearChildren(els.doneBody);
      clearChildren(els.chatMessages);
      clearChildren(els.chatRoomPills);
      if (els.chatRoomSelect) {
        clearChildren(els.chatRoomSelect);
        const allOpt = el("option", "", "전체 방");
        allOpt.value = "all";
        els.chatRoomSelect.appendChild(allOpt);
        els.chatRoomSelect.value = "all";
      }
      if (els.chatSenderFilter) els.chatSenderFilter.value = "all";
      if (els.chatSearch) els.chatSearch.value = "";
      if (els.chatMeta) els.chatMeta.textContent = "";
      setVisible(els.chatEmpty, false);
      if (els.agentsPoolMeta) els.agentsPoolMeta.textContent = "";
      if (els.taskSearch) els.taskSearch.value = "";
      if (els.statusFilter) els.statusFilter.value = "all";
      setVisible(els.tasksEmptySearch, false);
      setVisible(els.agentsEmptyFilter, false);
      taskFilter = "all";
      prFilter = "all";
      chatRoomFilter = "all";
      chatSenderFilter = "all";
      for (const btn of taskFilterBtns) {
        const isAll = btn.dataset && btn.dataset.taskFilter === "all";
        btn.classList.toggle("active", isAll);
        if (btn.setAttribute) btn.setAttribute("aria-pressed", isAll ? "true" : "false");
      }
      for (const btn of prFilterBtns) {
        const isAll = btn.dataset && btn.dataset.prFilter === "all";
        btn.classList.toggle("active", isAll);
        if (btn.setAttribute) btn.setAttribute("aria-pressed", isAll ? "true" : "false");
      }
      resetStudioForms();
      setActiveTab(initialTab);
    }

    function abortInFlightRequests() {
      activeRequestGeneration += 1;
      if (activeAbortController) {
        try {
          activeAbortController.abort();
        } catch (_) {
          // Ignore abort errors.
        }
        activeAbortController = null;
      }
    }

    function wipeTokenAndState(message, restoreFocus) {
      abortInFlightRequests();
      disableControlMode({ silent: true, clearFields: true });
      memoryToken = "";
      els.tokenInput.value = "";
      els.rememberSession.checked = false;
      purgeSessionStorageTokens();
      setLoadingButtonsDisabled(false);
      clearAllDashboardDom();
      setAuthExpanded(true);
      syncAuthControls();
      els.metaLine.textContent =
        "미연결 · 읽기 전용 GitHub PAT를 입력하면 브라우저에서 직접 비공개 허브를 조회합니다.";
      showBanner(els.scopeBanner, "", "");
      showBanner(els.statusBanner, message || "", "");
      if (restoreFocus && els.tokenInput && els.tokenInput.focus) {
        els.tokenInput.focus();
      }
    }

    async function githubGetJson(repoSlug, resourcePath, token, signal) {
      if (!fetchFn) {
        throw new Error("fetch API를 사용할 수 없습니다.");
      }
      const url = Core.buildGitHubApiUrl(repoSlug, resourcePath);
      const resp = await fetchFn(url, {
        method: "GET",
        mode: "cors",
        credentials: "omit",
        cache: "no-store",
        referrerPolicy: "no-referrer",
        signal,
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${token}`,
          "X-GitHub-Api-Version": "2022-11-28",
        },
      });
      if (!resp.ok) {
        const err = new Error(`GitHub API HTTP ${resp.status}`);
        err.status = resp.status;
        err.remaining =
          resp.headers && resp.headers.get ? resp.headers.get("X-RateLimit-Remaining") : null;
        throw err;
      }
      const data = await resp.json();
      return {
        data,
        link: resp.headers && resp.headers.get ? resp.headers.get("Link") : null,
        oauthScopes: resp.headers && resp.headers.get ? resp.headers.get("X-OAuth-Scopes") : null,
      };
    }

    async function githubGetViewer(token, signal) {
      if (!fetchFn) {
        throw new Error("fetch API를 사용할 수 없습니다.");
      }
      const url = Core.buildGitHubViewerUrl();
      const resp = await fetchFn(url, {
        method: "GET",
        mode: "cors",
        credentials: "omit",
        cache: "no-store",
        referrerPolicy: "no-referrer",
        signal,
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${token}`,
          "X-GitHub-Api-Version": "2022-11-28",
        },
      });
      if (!resp.ok) {
        const err = new Error(`GitHub API HTTP ${resp.status}`);
        err.status = resp.status;
        throw err;
      }
      return resp.json();
    }

    async function githubPostComment(repoSlug, prNumber, bodyText, token, signal) {
      if (!fetchFn) {
        throw new Error("fetch API를 사용할 수 없습니다.");
      }
      const url = Core.buildGitHubCommentPostUrl(repoSlug, prNumber);
      const resp = await fetchFn(url, {
        method: "POST",
        mode: "cors",
        credentials: "omit",
        cache: "no-store",
        referrerPolicy: "no-referrer",
        signal,
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          "X-GitHub-Api-Version": "2022-11-28",
        },
        body: JSON.stringify({ body: bodyText }),
      });
      if (!resp.ok) {
        const err = new Error(`GitHub API HTTP ${resp.status}`);
        err.status = resp.status;
        err.remaining =
          resp.headers && resp.headers.get ? resp.headers.get("X-RateLimit-Remaining") : null;
        throw err;
      }
      return resp.json();
    }

    async function activateControlModeWithSecret(rawSecret, opts) {
      const modeType = opts && opts.type === "ecdsa-p256" ? "ecdsa-p256" : "hmac";
      const token = getActiveToken();
      if (!token) {
        showBanner(
          els.statusBanner,
          "먼저 상단에서 GitHub PAT로 대시보드를 연결한 뒤 제어 모드를 켜세요.",
          "error"
        );
        return false;
      }
      const pr = Core.validateControlPrNumber(els.controlPrInput ? els.controlPrInput.value : "");
      if (!pr) {
        showBanner(
          els.statusBanner,
          "전용 제어 PR 번호는 PR #1·#13을 제외한 2 이상 정수여야 합니다.",
          "error"
        );
        return false;
      }
      const keyId = String((els.controlKeyIdInput && els.controlKeyIdInput.value) || "").trim();
      if (!/^[A-Za-z0-9_-]{1,32}$/.test(keyId)) {
        showBanner(els.statusBanner, "제어 키 ID는 1~32자 영문/숫자/_/- 형식이어야 합니다.", "error");
        return false;
      }
      if (modeType === "hmac" && (typeof rawSecret !== "string" || rawSecret.length < 32)) {
        showBanner(els.statusBanner, "방장 제어 키는 32자 이상이어야 합니다.", "error");
        return false;
      }
      if (els.controlSecretInput) {
        els.controlSecretInput.value = "";
      }

      const rawAuthor = String(
        (els.controlAuthorIdInput && els.controlAuthorIdInput.value) || ""
      ).trim();
      let authorId = null;
      if (rawAuthor) {
        const parsedAuthor = Number(rawAuthor);
        if (!Number.isSafeInteger(parsedAuthor) || parsedAuthor <= 0) {
          showBanner(els.statusBanner, "방장 GitHub 숫자 계정 ID는 양의 정수여야 합니다.", "error");
          return false;
        }
        authorId = parsedAuthor;
      }

      const rawAckPub = String(
        (els.controlAckPubkeyInput && els.controlAckPubkeyInput.value) || ""
      ).trim();

      // Immediately purge any sessionStorage token before enabling write/control mode.
      purgeSessionStorageTokens();
      if (els.rememberSession) {
        els.rememberSession.checked = false;
        els.rememberSession.disabled = true;
      }

      abortInFlightCommands();
      clearOneTimeGeneratedSecret();
      userManuallyDisabledControl = false;
      deleteFailedSuppressAutoRestore = false;
      const cmdGen = commandGeneration;
      const controller = AbortControllerCtor ? new AbortControllerCtor() : null;
      const signal = controller ? controller.signal : undefined;
      commandAbortController = controller;

      function isStale() {
        return cmdGen !== commandGeneration || Boolean(signal && signal.aborted);
      }

      try {
        let cryptoKey = null;
        let publicKeySpki = null;
        let ackVerifyKey = null;
        let ackPublicKeySpki = null;

        if (rawAckPub) {
          ackVerifyKey = await importP256PublicKey(rawAckPub);
          if (isStale()) return false;
          ackPublicKeySpki = rawAckPub;
        }

        if (modeType === "ecdsa-p256") {
          const kp = await generateNonExtractableP256KeyPair();
          if (isStale()) return false;
          cryptoKey = kp.privateKey;
          publicKeySpki = kp.publicKeySpki;
        } else {
          cryptoKey = await importNonExtractableHmacKey(rawSecret);
          if (isStale()) return false;
        }

        if (!authorId) {
          const viewer = await githubGetViewer(token, signal);
          if (isStale()) return false;
          const fetchedId = viewer && Number(viewer.id);
          if (!Number.isSafeInteger(fetchedId) || fetchedId <= 0) {
            throw new Error("GitHub /user 응답에서 숫자 계정 ID를 확인하지 못했습니다.");
          }
          authorId = fetchedId;
          if (els.controlAuthorIdInput) {
            els.controlAuthorIdInput.value = String(authorId);
          }
        }

        let persisted = false;
        const wantDeviceSave = Boolean(els.rememberDeviceKey && els.rememberDeviceKey.checked);
        if (wantDeviceSave && keyStore && typeof keyStore.save === "function") {
          try {
            // Store ONLY the non-extractable CryptoKey + public metadata (NEVER raw secret or PAT!).
            await keyStore.save({
              type: modeType,
              repoSlug: currentRepoSlug,
              pr,
              keyId,
              authorId,
              cryptoKey,
              publicKeySpki,
              ackPublicKeySpki,
            });
            if (isStale()) return false;
            persisted = true;
            hasSavedDeviceKey = true;
          } catch (_) {
            persisted = false;
          }
        }

        controlState = {
          enabled: true,
          type: modeType,
          pr,
          keyId,
          authorId,
          cryptoKey,
          publicKeySpki,
          ackVerifyKey,
          ackPublicKeySpki,
          persisted,
        };

        if (modeType === "ecdsa-p256" && publicKeySpki) {
          pendingOneTimeGeneratedSecret =
            `@Muse 대시보드 기기 공개키 등록해줘 (PR #${pr}, keyId: ${keyId}, type: ecdsa-p256, publicKey: ${publicKeySpki})`;
          showInitialKeySetupNotice = true;
          if (els.generatedKeyStatus) {
            els.generatedKeyStatus.textContent =
              `비추출 개인키(ECDSA P-256 · 키 ID '${keyId}')가 이 기기 브라우저 안에 생성되었습니다` +
              `${persisted ? " (IndexedDB 저장 완료 · 다음 접속부터 키 입력 없음)" : " (이번 세션 메모리 전용)"}. ` +
              `개인키는 절대 밖으로 나가지 않으며, 아래 버튼으로 비밀이 아닌 '공개키'만 복사해 Discord에 붙여넣으면 Muse가 VM에 등록합니다.`;
          }
          setVisible(els.generatedKeyBox, true);
        }

        syncControlModeUi();
        showBanner(
          els.statusBanner,
          `제어 모드가 켜졌습니다 (전용 제어 PR #${pr} · 키 ID ${keyId} · ${modeType === "ecdsa-p256" ? "비대칭 P-256 비추출 키" : "HMAC 비추출 키"} · ${persisted ? "기기 저장" : "메모리 전용"} · PAT sessionStorage 비활성).`,
          ""
        );
        showCommandFeedback(
          modeType === "ecdsa-p256"
            ? `기기 키 생성 완료: 아래 'Muse 등록용 공개키 문구 복사'로 공개키를 전달해 등록을 마치면 바로 PR #${pr}로 서명 명령을 실행할 수 있습니다.`
            : `제어 모드 활성: PR #${pr}로 서명 명령을 전송할 수 있습니다. 사용 후 반드시 '연결 해제 / 토큰 삭제'를 누르세요.`,
          ""
        );
        return true;
      } catch (err) {
        if (isStale()) return false;
        if (els.rememberSession && !controlState.enabled) {
          els.rememberSession.disabled = false;
        }
        const msg =
          err && typeof err.status === "number"
            ? describeApiError(err)
            : (err && err.message) || "제어 모드 활성화에 실패했습니다.";
        showBanner(els.statusBanner, msg, "error");
        return false;
      } finally {
        if (cmdGen === commandGeneration && commandAbortController === controller) {
          commandAbortController = null;
        }
      }
    }

    async function enableControlMode() {
      const rawSecret = String((els.controlSecretInput && els.controlSecretInput.value) || "");
      // If user updated server ack public key while already on a saved asymmetric device key, apply it cleanly!
      if (!rawSecret && controlState.enabled && controlState.type === "ecdsa-p256") {
        const rawAckPub = String(
          (els.controlAckPubkeyInput && els.controlAckPubkeyInput.value) || ""
        ).trim();
        try {
          const ackVerifyKey = rawAckPub ? await importP256PublicKey(rawAckPub) : null;
          controlState.ackVerifyKey = ackVerifyKey;
          controlState.ackPublicKeySpki = rawAckPub || null;
          if (controlState.persisted && keyStore && typeof keyStore.save === "function") {
            await keyStore.save({
              type: controlState.type,
              repoSlug: currentRepoSlug,
              pr: controlState.pr,
              keyId: controlState.keyId,
              authorId: controlState.authorId,
              cryptoKey: controlState.cryptoKey,
              publicKeySpki: controlState.publicKeySpki,
              ackPublicKeySpki: controlState.ackPublicKeySpki,
            });
          }
          showBanner(
            els.statusBanner,
            rawAckPub
              ? "서버 결과 검증 공개키를 저장했습니다. 최신 서명 실행 결과를 확인합니다."
              : "서버 결과 검증 공개키를 비웠습니다.",
            ""
          );
          renderCommandStatusList();
          if (rawAckPub && getActiveToken() && !activeAbortController) {
            loadDashboard({ preserveAuthExpanded: true });
          }
          return true;
        } catch (err) {
          showBanner(els.statusBanner, (err && err.message) || "공개키 형식을 확인하세요.", "error");
          return false;
        }
      }
      return activateControlModeWithSecret(rawSecret, { type: "hmac" });
    }

    async function generateAndEnableControlKey() {
      return activateControlModeWithSecret("", { type: "ecdsa-p256" });
    }

    async function copyOneTimeGeneratedSecret() {
      if (!pendingOneTimeGeneratedSecret) {
        showBanner(els.statusBanner, "복사할 공개키 등록 문구가 없습니다.", "warn");
        return false;
      }
      if (!clipboard || typeof clipboard.writeText !== "function") {
        showBanner(
          els.statusBanner,
          `이 브라우저에서 클립보드 복사를 사용할 수 없습니다. 아래 공개키 등록 문구를 직접 복사하세요: ${pendingOneTimeGeneratedSecret}`,
          "warn"
        );
        return false;
      }
      try {
        await clipboard.writeText(pendingOneTimeGeneratedSecret);
        showInitialKeySetupNotice = false;
        syncControlModeUi();
        const copiedMsg =
          "Muse 등록용 공개키 문구를 클립보드에 복사했습니다(비밀키가 아닌 공개키만 포함). Discord에 붙여넣으면 Muse가 VM에 등록합니다.";
        showBanner(els.statusBanner, copiedMsg, "");
        showCommandFeedback(copiedMsg, "");
        return true;
      } catch (_) {
        showBanner(els.statusBanner, "클립보드 복사에 실패했습니다. 브라우저 권한을 확인하세요.", "error");
        return false;
      }
    }

    async function tryRestoreSavedDeviceKey(targetRepoSlug) {
      if (!keyStore || typeof keyStore.load !== "function") {
        return false;
      }
      const cmdGen = commandGeneration;
      try {
        const saved = await keyStore.load();
        if (cmdGen !== commandGeneration) {
          return false;
        }
        const savedType = saved && saved.type === "ecdsa-p256" ? "ecdsa-p256" : "hmac";
        if (
          !saved ||
          !saved.cryptoKey ||
          saved.cryptoKey.extractable !== false ||
          !Core.validateControlPrNumber(saved.pr) ||
          !Number.isSafeInteger(saved.authorId) ||
          saved.authorId <= 0 ||
          typeof saved.keyId !== "string" ||
          !/^[A-Za-z0-9_-]{1,32}$/.test(saved.keyId)
        ) {
          hasSavedDeviceKey = false;
          syncControlModeUi();
          return false;
        }
        hasSavedDeviceKey = true;
        if (targetRepoSlug && saved.repoSlug && saved.repoSlug !== targetRepoSlug) {
          syncControlModeUi();
          return false;
        }
        const effectiveAckPubkey = String(
          saved.ackPublicKeySpki || defaultAckPublicKeySpki || ""
        ).trim();
        let ackVerifyKey = null;
        if (effectiveAckPubkey) {
          try {
            ackVerifyKey = await importP256PublicKey(effectiveAckPubkey);
            if (cmdGen !== commandGeneration) return false;
          } catch (_) {
            ackVerifyKey = null;
          }
        }
        // Always ensure PAT never lingers in sessionStorage when restoring Control Mode.
        purgeSessionStorageTokens();
        if (els.rememberSession) {
          els.rememberSession.checked = false;
          els.rememberSession.disabled = true;
        }
        controlState = {
          enabled: true,
          type: savedType,
          pr: saved.pr,
          keyId: saved.keyId,
          authorId: saved.authorId,
          cryptoKey: saved.cryptoKey,
          publicKeySpki: saved.publicKeySpki || null,
          ackVerifyKey,
          ackPublicKeySpki: ackVerifyKey ? effectiveAckPubkey : null,
          persisted: true,
        };
        if (els.controlPrInput) els.controlPrInput.value = String(saved.pr);
        if (els.controlKeyIdInput) els.controlKeyIdInput.value = saved.keyId;
        if (els.controlAuthorIdInput) els.controlAuthorIdInput.value = String(saved.authorId);
        if (els.controlAckPubkeyInput && effectiveAckPubkey) {
          els.controlAckPubkeyInput.value = effectiveAckPubkey;
        }
        if (savedType === "ecdsa-p256" && saved.publicKeySpki) {
          pendingOneTimeGeneratedSecret =
            `@Muse 대시보드 기기 공개키 등록해줘 (PR #${saved.pr}, keyId: ${saved.keyId}, type: ecdsa-p256, publicKey: ${saved.publicKeySpki})`;
          showInitialKeySetupNotice = false;
          if (els.generatedKeyStatus) {
            els.generatedKeyStatus.textContent =
              `이 기기에 저장된 비추출 개인키(ECDSA P-256 · 키 ID '${saved.keyId}')가 복원되었습니다. ` +
              `아직 Muse VM에 공개키를 등록하지 않았다면 아래 버튼으로 동일 공개키 등록 문구를 다시 복사할 수 있습니다.`;
          }
          setVisible(els.generatedKeyBox, true);
        }
        syncControlModeUi();
        return true;
      } catch (_) {
        return false;
      }
    }

    async function deleteSavedDeviceKey() {
      // Immediately disable in-memory control mode, suppress auto-restore, and invalidate in-flight ops.
      userManuallyDisabledControl = true;
      deleteFailedSuppressAutoRestore = true;
      disableControlMode({ silent: true });
      const delGen = commandGeneration;

      if (keyStore && typeof keyStore.remove === "function") {
        try {
          await keyStore.remove();
        } catch (_) {
          if (delGen !== commandGeneration) {
            return false;
          }
          hasSavedDeviceKey = true;
          syncControlModeUi();
          showBanner(
            els.statusBanner,
            "저장된 기기 키 삭제에 실패했습니다(IndexedDB 오류). 메모리 제어는 해제되었고 자동 복원을 중지했습니다. '이 기기 저장 키 영구 삭제'를 다시 시도하세요.",
            "error"
          );
          return false;
        }
      }

      if (delGen !== commandGeneration) {
        return false;
      }
      hasSavedDeviceKey = false;
      deleteFailedSuppressAutoRestore = false;
      if (els.controlPrInput) els.controlPrInput.value = "27";
      if (els.controlKeyIdInput) els.controlKeyIdInput.value = "k1";
      if (els.controlAuthorIdInput) els.controlAuthorIdInput.value = "";
      if (els.controlAckPubkeyInput) els.controlAckPubkeyInput.value = defaultAckPublicKeySpki;
      syncControlModeUi();
      showBanner(
        els.statusBanner,
        "이 기기에 저장된 비추출 제어 키를 영구 삭제하고 제어 모드를 해제했습니다.",
        ""
      );
      return true;
    }

    async function copyFallbackText(text, label) {
      const leak = Core.findSensitiveLeak(text);
      if (leak) {
        showCommandFeedback(
          `보안 차단: 지시문에서 민감 정보 패턴(${leak})이 감지되어 복사를 중단했습니다.`,
          "error"
        );
        return false;
      }
      if (!clipboard || typeof clipboard.writeText !== "function") {
        showCommandFeedback(
          `복사 불가 (자동 실행되지 않음): 이 브라우저에서 클립보드 API를 사용할 수 없습니다. 아래 내용을 직접 복사해 Discord #일반에 붙여넣으세요: ${text}`,
          "warn"
        );
        return false;
      }
      try {
        await clipboard.writeText(text);
        showCommandFeedback(
          `복사됨 (자동 실행되지 않음): ${label} 지시문을 클립보드에 복사했습니다. Discord #일반에 붙여넣어 실행하세요.`,
          ""
        );
        return true;
      } catch (_) {
        showCommandFeedback(
          "클립보드 복사에 실패했습니다 (자동 실행되지 않음). 브라우저 권한을 확인하세요.",
          "error"
        );
        return false;
      }
    }

    async function fetchControlPrLatestComments(repoSlug, prNumber, token, signal) {
      const firstRes = await githubGetJson(
        repoSlug,
        `issues/${prNumber}/comments?per_page=100&page=1`,
        token,
        signal
      );
      let comments = Array.isArray(firstRes.data) ? firstRes.data : [];
      const lastPage = Core.parseLinkPageNumber(firstRes.link, "last");
      if (lastPage && lastPage > 1) {
        if (lastPage === 2) {
          const p2Res = await githubGetJson(
            repoSlug,
            `issues/${prNumber}/comments?per_page=100&page=2`,
            token,
            signal
          );
          comments = comments.concat(Array.isArray(p2Res.data) ? p2Res.data : []);
        } else {
          const prevRes = await githubGetJson(
            repoSlug,
            `issues/${prNumber}/comments?per_page=100&page=${lastPage - 1}`,
            token,
            signal
          );
          const lastRes = await githubGetJson(
            repoSlug,
            `issues/${prNumber}/comments?per_page=100&page=${lastPage}`,
            token,
            signal
          );
          comments = (Array.isArray(prevRes.data) ? prevRes.data : []).concat(
            Array.isArray(lastRes.data) ? lastRes.data : []
          );
        }
      }
      return comments;
    }

    async function checkRemoteCommandPresence(repoSlug, prNumber, cmdId, token, signal) {
      try {
        const comments = await fetchControlPrLatestComments(repoSlug, prNumber, token, signal);
        return comments.some((c) => {
          const parsed = Core.parseCommandEnvelopeId(c);
          return Boolean(parsed && parsed.id === cmdId);
        });
      } catch (_) {
        return false;
      }
    }

    async function submitSignedCommand(op, args, summaryText) {
      if (commandSubmitInFlight) {
        showCommandFeedback(
          "이전 제어 명령이 전송 중입니다. 중복 생성을 막기 위해 완료될 때까지 기다려 주세요.",
          "warn"
        );
        return { ok: false, reason: "in_flight" };
      }

      const token = getActiveToken();
      const parsedRepo = Core.parseRepoSlug(currentRepoSlug);
      if (!parsedRepo || !token) {
        showCommandFeedback("먼저 대시보드를 GitHub PAT로 연결하세요.", "error");
        return { ok: false, reason: "no_auth" };
      }
      if (!controlState.enabled || !controlState.cryptoKey || !controlState.pr || !controlState.authorId) {
        showCommandFeedback(
          "현재 읽기 전용 모드입니다. '연결 설정'에서 제어 모드를 켜거나 '지시문 복사' 버튼을 사용하세요.",
          "warn"
        );
        return { ok: false, reason: "read_only" };
      }

      // Pre-send sensitive data check BEFORE signing or network access.
      const preLeak =
        Core.findSensitiveLeak(Core.canonicalizeValue(args)) ||
        Core.findSensitiveLeak(summaryText);
      if (preLeak) {
        showCommandFeedback(
          `보안 차단: 명령 내용에서 민감 정보 패턴(${preLeak})이 감지되어 서명·전송을 중단했습니다.`,
          "error"
        );
        return { ok: false, reason: "sensitive_leak" };
      }

      const payloadKey = Core.canonicalizeValue({ op, args });
      const isUncertainRetry = Boolean(
        pendingSubmission &&
          pendingSubmission.payloadKey === payloadKey &&
          pendingSubmission.status === "uncertain"
      );
      const id = isUncertainRetry ? pendingSubmission.id : generateCommandId();

      commandSubmitInFlight = true;
      syncCommandButtonsDisabled();
      const cmdGen = commandGeneration;
      const controller = AbortControllerCtor ? new AbortControllerCtor() : null;
      const signal = controller ? controller.signal : undefined;
      commandAbortController = controller;

      function isStale() {
        return cmdGen !== commandGeneration || Boolean(signal && signal.aborted);
      }

      pendingSubmission = {
        id,
        op,
        args,
        payloadKey,
        summary: summaryText,
        status: "submitting",
      };
      upsertRecentCommand({
        id,
        op,
        summary: summaryText,
        status: "submitting",
        detail: isUncertainRetry
          ? `동일 ID(${id}) 원격 접수 여부 확인 중...`
          : `GitHub 제어 PR #${controlState.pr} 전송 중...`,
        roomId: args && args.room ? String(args.room) : null,
      });

      try {
        if (isUncertainRetry) {
          const alreadyPosted = await checkRemoteCommandPresence(
            parsedRepo.slug,
            controlState.pr,
            id,
            token,
            signal
          );
          if (isStale()) return { ok: false, reason: "aborted" };
          if (alreadyPosted) {
            pendingSubmission = null;
            upsertRecentCommand({
              id,
              op,
              summary: summaryText,
              status: "accepted",
              detail: `GitHub 제어 PR #${controlState.pr} 원격 접수 확인 · Muse VM 실행 대기`,
              roomId: args && args.room ? String(args.room) : null,
            });
            showCommandFeedback(
              `접수됨 (${id}): 이전 전송이 GitHub 제어 PR #${controlState.pr}에 이미 접수된 것을 확인해 중복 게시를 막았습니다. Muse VM 실행 후 새로고침으로 확인하세요.`,
              ""
            );
            return { ok: true, id, remoteConfirmed: true };
          }
        }

        const ts = nowFn();
        const signingInput = Core.buildCommandSigningInput({
          repo: parsedRepo.slug,
          pr: controlState.pr,
          keyId: controlState.keyId,
          authorId: controlState.authorId,
          id,
          ts,
          op,
          args,
        });
        const sig = await signCommandInput(controlState.cryptoKey, signingInput);
        if (isStale()) return { ok: false, reason: "aborted" };

        const commentBody = Core.buildCommandEnvelopeComment({
          id,
          ts,
          keyId: controlState.keyId,
          op,
          args,
          sig,
          summary: summaryText,
        });
        const bodyLeak = Core.findSensitiveLeak(commentBody);
        if (bodyLeak) {
          pendingSubmission = null;
          upsertRecentCommand({
            id,
            op,
            summary: summaryText,
            status: "failed",
            detail: `민감 정보 패턴(${bodyLeak}) 차단`,
            roomId: args && args.room ? String(args.room) : null,
          });
          showCommandFeedback(
            `보안 차단: 전송 본문에서 민감 정보 패턴(${bodyLeak})이 감지되어 중단했습니다.`,
            "error"
          );
          return { ok: false, reason: "sensitive_leak" };
        }

        await githubPostComment(parsedRepo.slug, controlState.pr, commentBody, token, signal);
        if (isStale()) return { ok: false, reason: "aborted" };

        if (op === "meeting_post") {
          forceScrollToBottom = true;
        }
        pendingSubmission = null;
        upsertRecentCommand({
          id,
          op,
          summary: summaryText,
          status: "accepted",
          detail: `GitHub 제어 PR #${controlState.pr} 등록 · Muse VM 실행 대기`,
          roomId: args && args.room ? String(args.room) : null,
        });
        schedulePendingCommandPollIfNeeded({ resetAttempts: true });
        showCommandFeedback(
          `접수됨 (${id}): GitHub 제어 PR #${controlState.pr}에 서명 명령을 등록했습니다. 아직 실행 완료가 아니며, Muse VM 처리 시 자동으로 상태를 갱신합니다.`,
          ""
        );
        return { ok: true, id };
      } catch (err) {
        if (isStale()) return { ok: false, reason: "aborted" };
        const isDefiniteClientErr =
          err && typeof err.status === "number" && err.status >= 400 && err.status < 500;
        if (!isDefiniteClientErr) {
          // Uncertain network/5xx failure: GitHub may already have saved the comment!
          const alreadyPosted = await checkRemoteCommandPresence(
            parsedRepo.slug,
            controlState.pr,
            id,
            token,
            signal
          );
          if (isStale()) return { ok: false, reason: "aborted" };
          if (alreadyPosted) {
            pendingSubmission = null;
            upsertRecentCommand({
              id,
              op,
              summary: summaryText,
              status: "accepted",
              detail: `GitHub 제어 PR #${controlState.pr} 원격 접수 확인 · Muse VM 실행 대기`,
              roomId: args && args.room ? String(args.room) : null,
            });
            schedulePendingCommandPollIfNeeded({ resetAttempts: true });
            showCommandFeedback(
              `접수됨 (${id}): 응답은 유실됐으나 GitHub 제어 PR #${controlState.pr} 원격 접수를 확인했습니다. 중복 전송하지 않고 실행 결과를 자동 확인합니다.`,
              ""
            );
            return { ok: true, id, remoteConfirmed: true };
          }
          if (pendingSubmission && pendingSubmission.id === id) {
            pendingSubmission.status = "uncertain";
          }
          upsertRecentCommand({
            id,
            op,
            summary: summaryText,
            status: "uncertain",
            detail: "전송 응답 불확실 — 새로고침 또는 재시도 시 동일 ID로 원격 접수 여부를 먼저 확인합니다.",
            roomId: args && args.room ? String(args.room) : null,
          });
          showCommandFeedback(
            `전송 결과 불확실 (${id}): 네트워크 오류로 응답을 받지 못했습니다. 중복 방 생성을 막기 위해 새로고침하거나 다시 누르면 동일 ID의 원격 접수 여부를 먼저 확인합니다.`,
            "warn"
          );
          return { ok: false, reason: "uncertain", id };
        }

        pendingSubmission = null;
        let msg = describeApiError(err);
        if (err && err.status === 403) {
          msg =
            "권한 부족(403): 제어 PR 댓글 작성에는 Fine-grained PAT에 Issues: Read and write, Pull requests: Read and write, Contents: Read-only 권한이 필요합니다.";
        }
        upsertRecentCommand({
          id,
          op,
          summary: summaryText,
          status: "failed",
          detail: msg,
          roomId: args && args.room ? String(args.room) : null,
        });
        showCommandFeedback(`전송 실패: ${msg}`, "error");
        return { ok: false, reason: "error" };
      } finally {
        if (cmdGen === commandGeneration) {
          if (commandAbortController === controller) {
            commandAbortController = null;
          }
          commandSubmitInFlight = false;
          syncCommandButtonsDisabled();
        }
      }
    }

    function describeApiError(err) {
      if (err instanceof SyntaxError) {
        return "응답 JSON 파싱에 실패했습니다 (JSON 형식을 확인하세요).";
      }
      if (!err || typeof err.status !== "number") {
        return "네트워크 오류로 GitHub API에 연결하지 못했습니다.";
      }
      if (err.status === 401) {
        return "인증 실패(401): GitHub PAT가 유효하지 않거나 만료되었습니다. '연결 해제 / 토큰 삭제'로 토큰을 지우거나 새 토큰을 입력하세요.";
      }
      if (err.status === 403) {
        if (err.remaining === "0") {
          return "요청 한도 초과(403): GitHub API 레이트 리밋에 도달했습니다. 잠시 후 다시 시도하세요.";
        }
        return "권한 부족(403): 해당 저장소의 Contents/Pull requests 읽기 권한이 있는 토큰인지 확인하세요.";
      }
      if (err.status === 404) {
        return "저장소 또는 파일을 찾을 수 없습니다(404): 저장소 이름과 토큰 접근 대상 저장소를 확인하세요.";
      }
      return `GitHub API 요청이 실패했습니다 (HTTP ${err.status}).`;
    }

    function renderOverviewPanel(model) {
      els.kpiDecisions.textContent = `${model.summary.decisions}건`;
      els.kpiProgress.textContent = `${model.summary.inProgress}건`;
      els.kpiWaiting.textContent = `${model.summary.waiting}건`;
      els.kpiPrs.textContent = model.summary.openWorkPrsLabel;
      els.kpiAgents.textContent = `${model.summary.agents}개`;

      // 1. Decisions (Highest Priority)
      clearChildren(els.decisionsList);
      if (model.decisions.length === 0) {
        els.decisionsList.appendChild(el("p", "empty", "현재 사용자 결정을 기다리는 안건이 없습니다."));
      } else {
        for (const item of model.decisions) {
          const card = el("div", "item-card");
          card.appendChild(el("div", "item-title", item.topic));
          card.appendChild(el("div", "item-meta", item.background));
          card.appendChild(el("div", "item-action", `결정: ${item.action}`));
          els.decisionsList.appendChild(card);
        }
      }

      // 2. Budget Safety Net Summary (차단/보호/주의 우선 + 미확인 정직 표기)
      clearChildren(els.overviewBudgetSummary);
      const counts = model.budgetCounts || Core.summarizeBudgetCounts(model.agents);
      const pillsRow = el("div", "budget-summary-pills");
      for (const status of ["차단", "보호", "주의", "미확인", "정상"]) {
        pillsRow.appendChild(el("span", `badge ${statusClass(status)}`, `${status} ${counts[status]}개`));
      }
      els.overviewBudgetSummary.appendChild(pillsRow);

      const restrictedAgents = model.agents.filter(
        (a) => a.effective === "차단" || a.effective === "보호" || a.effective === "주의"
      );
      if (restrictedAgents.length > 0) {
        for (const agent of restrictedAgents) {
          const borderCls =
            agent.effective === "차단"
              ? "block-border"
              : agent.effective === "보호"
              ? "protect-border"
              : "";
          const card = el("div", `item-card ${borderCls}`.trim());
          card.appendChild(
            el("div", "item-title", `${agent.shortName} (${agent.effective})`)
          );
          card.appendChild(
            el(
              "div",
              "item-meta",
              `${agent.poolAlias} · 5시간 ${agent.window5h} / 주간 ${agent.windowWeekly} · ${agent.evidence}`
            )
          );
          els.overviewBudgetSummary.appendChild(card);
        }
      }

      if (counts.미확인 > 0) {
        els.overviewBudgetSummary.appendChild(
          el(
            "div",
            "notice",
            `실행 주체 ${model.summary.agents}개 중 ${counts.미확인}개는 예산 상태가 미확인입니다(실시간 계측 불가 항목은 정상으로 추정하지 않음). · ${model.poolSummary}`
          )
        );
      } else if (restrictedAgents.length === 0) {
        els.overviewBudgetSummary.appendChild(
          el("p", "empty", `실행 주체 ${model.summary.agents}개 모두 확인된 정상 상태입니다. (${model.poolSummary})`)
        );
      }

      // 3. In-Progress Preview
      clearChildren(els.overviewProgressList);
      if (model.inProgress.length === 0) {
        els.overviewProgressList.appendChild(el("p", "empty", "현재 진행 중인 작업이 없습니다."));
      } else {
        for (const item of model.inProgress.slice(0, 5)) {
          const card = el("div", "item-card info-border");
          card.appendChild(el("div", "item-title", item.task));
          card.appendChild(
            el("div", "item-meta", `담당: ${item.owner} · 상태: ${item.state} · 기준: ${item.ref}`)
          );
          els.overviewProgressList.appendChild(card);
        }
      }
    }

    function renderTasksPanel(model) {
      const query = els.taskSearch ? els.taskSearch.value : "";
      const filteredProgress = model.inProgress.filter((item) =>
        Core.matchesSearchQuery([item.task, item.ref, item.owner, item.state, item.note], query)
      );
      const filteredWaiting = model.waiting.filter((item) =>
        Core.matchesSearchQuery([item.task, item.owner, item.priority, item.note], query)
      );
      const filteredDone = model.recentDone.filter((item) =>
        Core.matchesSearchQuery([item.date, item.task, item.owner, item.path], query)
      );

      const showProgress = taskFilter === "all" || taskFilter === "in_progress";
      const showWaiting = taskFilter === "all" || taskFilter === "waiting";
      const showDone = taskFilter === "all" || taskFilter === "done";

      setVisible(els.tasksGroupProgress, showProgress);
      setVisible(els.tasksGroupWaiting, showWaiting);
      setVisible(els.tasksGroupDone, showDone);

      const totalVisibleMatches =
        (showProgress ? filteredProgress.length : 0) +
        (showWaiting ? filteredWaiting.length : 0) +
        (showDone ? filteredDone.length : 0);
      const hasQuery = Boolean(String(query || "").trim());
      setVisible(els.tasksEmptySearch, hasQuery && totalVisibleMatches === 0);

      clearChildren(els.progressBody);
      if (filteredProgress.length === 0) {
        const tr = el("tr");
        const td = el(
          "td",
          "empty",
          hasQuery ? "검색 결과에 해당하는 진행 중 작업이 없습니다." : "진행 중인 작업이 없습니다."
        );
        td.colSpan = 5;
        tr.appendChild(td);
        els.progressBody.appendChild(tr);
      } else {
        for (const item of filteredProgress) {
          const tr = el("tr");
          tr.appendChild(tdWithLabel("작업", item.task));
          tr.appendChild(tdWithLabel("기준 PR / 이슈", codeEl(item.ref)));
          tr.appendChild(tdWithLabel("대표 담당자", codeEl(item.owner)));
          tr.appendChild(tdWithLabel("상태", item.state));
          tr.appendChild(tdWithLabel("비고", item.note));
          els.progressBody.appendChild(tr);
        }
      }

      clearChildren(els.waitingBody);
      if (filteredWaiting.length === 0) {
        const tr = el("tr");
        const td = el(
          "td",
          "empty",
          hasQuery ? "검색 결과에 해당하는 대기 중 작업이 없습니다." : "대기 중인 작업이 없습니다."
        );
        td.colSpan = 4;
        tr.appendChild(td);
        els.waitingBody.appendChild(tr);
      } else {
        for (const item of filteredWaiting) {
          const tr = el("tr");
          tr.appendChild(tdWithLabel("작업", item.task));
          tr.appendChild(tdWithLabel("예정 담당자", codeEl(item.owner)));
          tr.appendChild(tdWithLabel("우선순위", item.priority));
          tr.appendChild(tdWithLabel("비고", item.note));
          els.waitingBody.appendChild(tr);
        }
      }

      clearChildren(els.doneBody);
      if (filteredDone.length === 0) {
        const tr = el("tr");
        const td = el(
          "td",
          "empty",
          hasQuery ? "검색 결과에 해당하는 완료 기록이 없습니다." : "최근 완료 기록이 없습니다."
        );
        td.colSpan = 4;
        tr.appendChild(td);
        els.doneBody.appendChild(tr);
      } else {
        for (const item of filteredDone) {
          const tr = el("tr");
          tr.appendChild(tdWithLabel("완료일", codeEl(item.date)));
          tr.appendChild(tdWithLabel("작업", item.task));
          tr.appendChild(tdWithLabel("담당", codeEl(item.owner)));
          tr.appendChild(tdWithLabel("결과 경로", codeEl(item.path)));
          els.doneBody.appendChild(tr);
        }
      }
    }

    function renderPrsPanel(model) {
      clearChildren(els.prsContainer);
      if (!model.prs.fetched) {
        els.prsContainer.appendChild(
          el(
            "p",
            "empty",
            `오픈 PR을 불러오지 못했습니다 (${model.prs.error}). Pull requests 읽기 권한을 확인하세요.`
          )
        );
        return;
      }

      if (model.prs.truncated) {
        els.prsContainer.appendChild(
          el("div", "notice", "오픈 PR이 100건을 초과해 첫 페이지(최대 100건)만 표시되었습니다.")
        );
      }

      const filteredPrs = model.prs.workPrs.filter((pr) => {
        if (prFilter === "open") return !pr.isDraft;
        if (prFilter === "draft") return pr.isDraft;
        return true;
      });

      if (filteredPrs.length === 0) {
        els.prsContainer.appendChild(
          el(
            "p",
            "empty",
            prFilter === "all"
              ? "현재 열려 있는 일반 작업 PR이 없습니다."
              : "선택한 상태에 해당하는 일반 작업 PR이 없습니다."
          )
        );
      } else {
        const wrap = el("div", "table-wrap");
        const table = el("table", "responsive-table");
        const thead = el("thead");
        const hr = el("tr");
        for (const h of ["PR", "제목", "브랜치", "상태"]) {
          hr.appendChild(el("th", "", h));
        }
        thead.appendChild(hr);
        table.appendChild(thead);

        const tbody = el("tbody");
        for (const pr of filteredPrs) {
          const tr = el("tr");
          if (pr.url) {
            const link = el("a", "", `#${pr.number}`);
            link.href = pr.url;
            link.target = "_blank";
            link.rel = "noopener noreferrer";
            tr.appendChild(tdWithLabel("PR", link));
          } else {
            tr.appendChild(tdWithLabel("PR", `#${pr.number}`));
          }
          tr.appendChild(tdWithLabel("제목", pr.title));
          tr.appendChild(tdWithLabel("브랜치", codeEl(pr.headRefName)));
          tr.appendChild(tdWithLabel("상태", pr.isDraft ? "Draft" : "Open"));
          tbody.appendChild(tr);
        }
        table.appendChild(tbody);
        wrap.appendChild(table);
        els.prsContainer.appendChild(wrap);
      }

      if (model.prs.dotPr) {
        const note = el("div", "dot-note");
        note.appendChild(doc.createTextNode("전용 수신함 (별도 관리): "));
        if (model.prs.dotPr.url) {
          const link = el("a", "", "PR #1");
          link.href = model.prs.dotPr.url;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          note.appendChild(link);
        } else {
          note.appendChild(doc.createTextNode("PR #1"));
        }
        note.appendChild(doc.createTextNode(` — ${model.prs.dotPr.title} (병합 금지)`));
        els.prsContainer.appendChild(note);
      } else if (model.prs.truncated) {
        els.prsContainer.appendChild(
          el("div", "dot-note", "전용 수신함 (PR #1): 목록 상한 도달로 미확인")
        );
      }
    }

    function applyStatusFilter() {
      const selected = els.statusFilter ? els.statusFilter.value : "all";
      const cards = els.agentGrid.querySelectorAll(".agent-card");
      let visibleCount = 0;
      for (const card of cards) {
        const st = (card.dataset && card.dataset.status) || "";
        const show = selected === "all" || st === selected;
        setVisible(card, show);
        if (show) visibleCount += 1;
      }
      setVisible(els.agentsEmptyFilter, cards.length > 0 && visibleCount === 0);
    }

    function renderAgentsPanel(model) {
      if (els.agentsPoolMeta) {
        els.agentsPoolMeta.textContent = `실행 주체 ${model.summary.agents}개 · ${model.poolSummary}`;
      }
      clearChildren(els.agentGrid);
      for (const agent of model.agents) {
        const card = el("div", "agent-card");
        card.dataset.status = agent.effective;

        const head = el("div", "agent-head");
        const titleBox = el("div");
        titleBox.appendChild(el("strong", "", agent.shortName));
        titleBox.appendChild(doc.createTextNode(" "));
        titleBox.appendChild(el("span", "muted", `(${agent.logical})`));
        head.appendChild(titleBox);
        head.appendChild(el("span", `badge ${statusClass(agent.effective)}`, agent.effective));
        card.appendChild(head);

        const poolLine = el("div", "agent-pool");
        poolLine.appendChild(codeEl(agent.poolAlias));
        poolLine.appendChild(doc.createTextNode(` · ${agent.independence}`));
        card.appendChild(poolLine);

        const winLine = el("div", "agent-windows");
        const s5 = el("span");
        s5.appendChild(doc.createTextNode("5시간: "));
        s5.appendChild(el("b", `pill ${statusClass(agent.window5h)}`, agent.window5h));
        const sw = el("span");
        sw.appendChild(doc.createTextNode("주간: "));
        sw.appendChild(el("b", `pill ${statusClass(agent.windowWeekly)}`, agent.windowWeekly));
        winLine.appendChild(s5);
        winLine.appendChild(sw);
        card.appendChild(winLine);

        card.appendChild(el("div", "agent-evidence", `${agent.evidence} · ${agent.checkedAt}`));
        els.agentGrid.appendChild(card);
      }
      applyStatusFilter();
    }

    function updateTabBadges(model) {
      if (els.badges.overview) {
        els.badges.overview.textContent = String(model.summary.decisions);
        els.badges.overview.classList.toggle("alert", model.summary.decisions > 0);
      }
      if (els.badges.tasks) {
        els.badges.tasks.textContent = String(model.summary.inProgress);
      }
      if (els.badges.prs) {
        if (!model.prs.fetched) {
          els.badges.prs.textContent = "미조회";
        } else if (model.prs.truncated) {
          els.badges.prs.textContent = `${model.prs.workPrs.length}+`;
        } else {
          els.badges.prs.textContent = String(model.prs.workPrs.length);
        }
      }
      if (els.badges.agents) {
        els.badges.agents.textContent = String(model.summary.agents);
      }
      if (els.badges.chat) {
        const chat = model.chat || { fetched: false, truncated: false, messages: [] };
        if (!chat.fetched) {
          els.badges.chat.textContent = "미조회";
        } else if (chat.truncated) {
          els.badges.chat.textContent = `${chat.messages.length}+`;
        } else {
          els.badges.chat.textContent = String(chat.messages.length);
        }
      }
    }

    function formatChatTime(rawTime) {
      if (!rawTime) {
        return "-";
      }
      const parsed = Date.parse(rawTime);
      if (Number.isNaN(parsed)) {
        return String(rawTime);
      }
      const kst = new Date(parsed + 9 * 60 * 60 * 1000);
      const yyyy = kst.getUTCFullYear();
      const mm = String(kst.getUTCMonth() + 1).padStart(2, "0");
      const dd = String(kst.getUTCDate()).padStart(2, "0");
      const hh = String(kst.getUTCHours()).padStart(2, "0");
      const mi = String(kst.getUTCMinutes()).padStart(2, "0");
      return `${yyyy}-${mm}-${dd} ${hh}:${mi} KST`;
    }

    function selectChatRoom(roomKey, opts) {
      const nextKey = roomKey || "all";
      if (!(opts && opts.fromAutoSelect)) {
        pendingAutoSelectRoomId = null;
      }
      if (nextKey !== chatRoomFilter) {
        if (els.roomDeleteConfirmChk) els.roomDeleteConfirmChk.checked = false;
        if (els.roomDeleteDetails) els.roomDeleteDetails.open = false;
      }
      if (els.newRoomPanel && !els.newRoomPanel.hidden) {
        setVisible(els.newRoomPanel, false);
        setVisible(els.meetingComposer, true);
        if (els.newRoomToggleBtn && els.newRoomToggleBtn.setAttribute) {
          els.newRoomToggleBtn.setAttribute("aria-expanded", "false");
        }
      }
      chatRoomFilter = nextKey;
      if (els.chatRoomSelect) {
        els.chatRoomSelect.value = chatRoomFilter;
      }
      if (currentModel) {
        renderChatPanel(currentModel);
      }
      if (!(opts && opts.fromAutoSelect) && !hasPendingAutoPollWork()) {
        stopPendingCommandPoll({ resetAttempts: true });
        renderCommandStatusList();
      }
    }

    function formatShortChatTime(rawTime) {
      if (!rawTime) {
        return "";
      }
      const parsed = Date.parse(rawTime);
      if (Number.isNaN(parsed)) {
        return "";
      }
      const kst = new Date(parsed + 9 * 60 * 60 * 1000);
      const hh = String(kst.getUTCHours()).padStart(2, "0");
      const mi = String(kst.getUTCMinutes()).padStart(2, "0");
      return `${hh}:${mi}`;
    }

    function getAgentAvatarMeta(senderKey, senderLabel) {
      if (senderKey === "dot") {
        return { glyph: "D", cls: "av-dot", name: "DOT", role: "기획·조사" };
      }
      if (senderKey === "muse") {
        return { glyph: "M", cls: "av-muse", name: "Muse", role: "운영·VM" };
      }
      if (senderKey === "pickle") {
        return { glyph: "P", cls: "av-pickle", name: "Pickle", role: "브릿지" };
      }
      const label = String(senderLabel || "AI").trim();
      return { glyph: (label[0] || "A").toUpperCase(), cls: "av-other", name: label, role: "" };
    }

    function formatParticipantName(rawKey) {
      const clean = String(rawKey || "").trim();
      const lower = clean.toLowerCase();
      if (lower === "all" || clean === "전체") return "전체";
      if (lower === "owner" || clean === "방장" || clean === "나") return "방장";
      if (lower === "dot") return "DOT";
      if (lower === "muse") return "Muse";
      if (lower === "pickle") return "Pickle";
      return clean || "알 수 없음";
    }

    function resolveMessageTargetLabel(m, room, originSenderByQuestionId) {
      const senderKey = String((m && m.senderKey) || "").toLowerCase();
      let rawTargets = Array.isArray(m && m.to) ? m.to.slice() : [];
      if (rawTargets.length === 0 && Array.isArray(m && m.dispatches) && m.dispatches.length > 0) {
        rawTargets = m.dispatches.map((d) => d.target);
      }
      if (rawTargets.length === 0 && m && m.replyTo && originSenderByQuestionId) {
        const origin = originSenderByQuestionId.get(m.replyTo);
        if (origin && origin !== senderKey) {
          rawTargets = [origin];
        }
      }
      if (rawTargets.length === 0 && m && typeof m.body === "string") {
        const mentionRe = /(?:^|[\s([「])@(all|dot|muse|pickle)\b/gi;
        let mm;
        while ((mm = mentionRe.exec(m.body)) !== null) {
          rawTargets.push(mm[1].toLowerCase());
        }
      }

      const unique = [];
      const seen = new Set();
      for (const t of rawTargets) {
        const norm = String(t || "").trim().toLowerCase();
        if (!norm || seen.has(norm)) continue;
        if (norm !== "all" && norm === senderKey) continue;
        seen.add(norm);
        unique.push(norm);
      }
      if (unique.length === 0) {
        return "";
      }
      if (seen.has("all")) {
        return "전체";
      }
      if (seen.has("dot") && seen.has("muse") && seen.has("pickle")) {
        return "전체";
      }
      if (
        room &&
        room.meeting &&
        room.meeting.mode === "ai_discussion" &&
        Array.isArray(room.meeting.speakOrder) &&
        room.meeting.speakOrder.length >= 2 &&
        room.meeting.speakOrder.every((p) => seen.has(String(p || "").toLowerCase()))
      ) {
        return "전체";
      }
      return unique.map(formatParticipantName).join(" · ");
    }

    function formatDispatchChip(d) {
      const name = formatParticipantName(d && d.target);
      const st = String((d && d.state) || "pending").toLowerCase();
      if (st === "answered") {
        return { cls: "st-answered", text: `✓ ${name}`, title: `${name} 응답 완료` };
      }
      if (st === "reserved") {
        return { cls: "st-reserved", text: `✍ ${name} 작성 중`, title: `${name} 응답 작성 중` };
      }
      if (st === "cancelled") {
        return { cls: "st-cancelled", text: `— ${name} 취소`, title: `${name} 호출 취소됨` };
      }
      return { cls: "st-pending", text: `⏳ ${name} 대기`, title: `${name} 응답 대기 중` };
    }

    function buildRoomPillButton(r, lastByRoom, statusMap) {
      const isArchived = Boolean(r.meeting && r.meeting.archived);
      let tag = "";
      if (isArchived) {
        tag = "보관됨";
      } else if (r.mode === "meeting") {
        const st = r.meeting ? statusMap[r.meeting.status] || r.meeting.status : "회의실";
        tag = st;
      } else if (r.mode === "direct") {
        tag = "직접 연결";
      } else {
        tag = "브릿지";
      }
      const lastMsg = lastByRoom.get(r.key);
      const btn = el("button", `room-pill kt-room-item${isArchived ? " is-archived" : ""}`);
      btn.type = "button";
      btn.dataset.roomKey = r.key;
      const isActive = chatRoomFilter === r.key;
      btn.classList.toggle("active", isActive);
      if (btn.setAttribute) {
        btn.setAttribute("aria-pressed", isActive ? "true" : "false");
      }
      const cleanTitle = String(r.name || "방").replace(/^주제방:\s*/, "");
      const avGlyph = isArchived ? "📦" : (cleanTitle[0] || "#").toUpperCase();
      const avCls = isArchived
        ? "mode-archived"
        : r.mode === "meeting"
        ? "mode-meeting"
        : r.mode === "direct"
        ? "mode-direct"
        : "";
      btn.appendChild(el("span", `kt-room-avatar ${avCls}`.trim(), avGlyph));

      const textWrap = el("span", "kt-room-text");
      const row1 = el("span", "kt-room-row1");
      row1.appendChild(el("span", "kt-room-name", r.name));
      const timeStr = lastMsg ? formatShortChatTime(lastMsg.time) : "";
      if (timeStr) {
        row1.appendChild(el("span", "kt-room-time", timeStr));
      }
      textWrap.appendChild(row1);
      const snippet = lastMsg
        ? `${lastMsg.senderLabel}: ${String(lastMsg.body || "").replace(/\s+/g, " ").trim()}`
        : tag;
      textWrap.appendChild(el("span", "kt-room-snippet", snippet));
      btn.appendChild(textWrap);

      btn.addEventListener("click", function () {
        selectChatRoom(r.key);
      });
      return btn;
    }

    function renderChatRoomPills(chat) {
      if (!els.chatRoomPills) return;
      clearChildren(els.chatRoomPills);

      const lastByRoom = new Map();
      for (const m of chat.messages || []) {
        if (m && m.roomKey) {
          lastByRoom.set(m.roomKey, m);
        }
      }

      const activeRooms = [];
      const archivedRooms = [];
      for (const r of chat.rooms || []) {
        if (r && r.meeting && r.meeting.archived) {
          archivedRooms.push(r);
        } else {
          activeRooms.push(r);
        }
      }

      const allBtn = el("button", "room-pill kt-room-item");
      allBtn.type = "button";
      allBtn.classList.toggle("active", chatRoomFilter === "all");
      if (allBtn.setAttribute) {
        allBtn.setAttribute("aria-pressed", chatRoomFilter === "all" ? "true" : "false");
      }
      const allAv = el("span", "kt-room-avatar mode-all", "#");
      const allText = el("span", "kt-room-text");
      const allRow1 = el("span", "kt-room-row1");
      const allLabel =
        archivedRooms.length > 0
          ? `전체 방 (${activeRooms.length} · 보관 ${archivedRooms.length})`
          : `전체 방 (${chat.rooms.length})`;
      allRow1.appendChild(el("span", "kt-room-name", allLabel));
      allText.appendChild(allRow1);
      allText.appendChild(el("span", "kt-room-snippet", `전체 메시지 ${(chat.messages || []).length}건`));
      allBtn.appendChild(allAv);
      allBtn.appendChild(allText);
      allBtn.addEventListener("click", function () {
        selectChatRoom("all");
      });
      els.chatRoomPills.appendChild(allBtn);

      const statusMap = {
        running: "진행 중",
        paused: "일시정지",
        stopped: "중지",
        idle: "대기",
      };
      for (const r of activeRooms) {
        els.chatRoomPills.appendChild(buildRoomPillButton(r, lastByRoom, statusMap));
      }

      if (archivedRooms.length > 0) {
        const viewingArchived = archivedRooms.some((r) => r.key === chatRoomFilter);
        const details = el("details", "kt-archive-group");
        details.open = Boolean(archiveGroupExpanded || viewingArchived);
        details.addEventListener("toggle", function () {
          archiveGroupExpanded = Boolean(details.open);
        });
        details.appendChild(el("summary", "kt-archive-summary", `📦 보관함 (${archivedRooms.length})`));
        const list = el("div", "kt-archive-list");
        for (const r of archivedRooms) {
          list.appendChild(buildRoomPillButton(r, lastByRoom, statusMap));
        }
        details.appendChild(list);
        els.chatRoomPills.appendChild(details);
      }
    }

    function renderChatPanel(model) {
      if (!els.chatMessages) return;
      const chat = model.chat || {
        fetched: false,
        hasSnapshot: false,
        bridgePrCount: 0,
        truncated: false,
        error: null,
        ignoredComments: 0,
        rooms: [],
        messages: [],
      };

      if (els.chatRoomSelect) {
        clearChildren(els.chatRoomSelect);
        const roomCountSuffix =
          chat.snapshotRoomsTruncated && chat.snapshotRoomsTotal
            ? ` / 전체 ${chat.snapshotRoomsTotal}`
            : "";
        const allOpt = el("option", "", `전체 방 (${chat.rooms.length}${roomCountSuffix})`);
        allOpt.value = "all";
        els.chatRoomSelect.appendChild(allOpt);
        const validKeys = new Set(["all"]);
        for (const r of chat.rooms) {
          validKeys.add(r.key);
          const archPrefix = r.meeting && r.meeting.archived ? "[보관] " : "";
          const opt = el("option", "", `${archPrefix}${r.name} · ${r.source}`);
          opt.value = r.key;
          els.chatRoomSelect.appendChild(opt);
        }
        if (!validKeys.has(chatRoomFilter)) {
          chatRoomFilter = "all";
        }
        els.chatRoomSelect.value = chatRoomFilter;
      }

      renderChatRoomPills(chat);
      updateComposerUi(model);

      const query = els.chatSearch ? els.chatSearch.value : "";
      const filtered = chat.messages.filter((m) => {
        if (chatRoomFilter !== "all" && m.roomKey !== chatRoomFilter) {
          return false;
        }
        if (chatSenderFilter !== "all" && m.senderKey !== chatSenderFilter) {
          return false;
        }
        return Core.matchesSearchQuery(
          [m.senderLabel, m.roomName, m.body, (m.to || []).join(" "), m.source],
          query
        );
      });

      if (els.chatMeta) {
        const parts = [
          `브릿지 PR ${chat.bridgePrCount}건`,
          chat.hasSnapshot
            ? `미러 스냅샷 연결${chat.snapshotUpdatedAt ? `(${formatChatTime(chat.snapshotUpdatedAt)})` : ""}`
            : "미러 스냅샷 미등록",
          `표시 ${filtered.length}/${chat.messages.length}건`,
        ];
        if (chat.bridgePrsTruncated) {
          parts.push(`브릿지 PR 상한(${Core.MAX_BRIDGE_PRS || 5}건) 초과`);
        }
        if (chat.snapshotRoomsTruncated) {
          parts.push(
            `스냅샷 방 상한 초과(전체 ${chat.snapshotRoomsTotal || chat.rooms.length}개 중 일부 조회)`
          );
        }
        if (chat.truncated) {
          parts.push("최신 구간 일부 조회");
        }
        if (chat.ignoredComments > 0) {
          parts.push(`비봉투 코멘트 ${chat.ignoredComments}건 제외`);
        }
        if (chat.error) {
          parts.push(`오류: ${chat.error}`);
        }
        els.chatMeta.textContent = parts.join(" · ");
      }

      const roomChanged = lastRenderedChatRoom !== chatRoomFilter;
      const prevScrollTop =
        typeof els.chatMessages.scrollTop === "number" ? els.chatMessages.scrollTop : 0;
      const prevScrollHeight =
        typeof els.chatMessages.scrollHeight === "number" ? els.chatMessages.scrollHeight : 0;
      const prevClientHeight =
        typeof els.chatMessages.clientHeight === "number" ? els.chatMessages.clientHeight : 0;
      const wasNearBottom =
        prevScrollHeight === 0 ||
        prevClientHeight === 0 ||
        prevScrollHeight - prevClientHeight - prevScrollTop <= 48;

      clearChildren(els.chatMessages);

      const meetingRooms = chat.rooms.filter((r) => {
        if (chatRoomFilter !== "all" && r.key !== chatRoomFilter) {
          return false;
        }
        return Boolean(r.meeting || r.minutes);
      });
      for (const r of meetingRooms) {
        const box = el("details", "chat-msg meeting-summary kt-pinned");
        const sumParts = [`📌 ${r.name} · 회의 현황`];
        if (r.meeting) {
          const modeLabel = r.meeting.mode === "ai_discussion" ? "AI 토론" : "사용자 주도";
          const statusMap = {
            running: "진행 중",
            paused: "일시정지",
            stopped: "중지됨",
            idle: "대기",
          };
          const statusLabel = statusMap[r.meeting.status] || r.meeting.status;
          sumParts.push(`${modeLabel} · ${statusLabel}`);
          sumParts.push(`라운드 ${r.meeting.currentRound}/${r.meeting.maxRounds} · 호출 ${r.meeting.usedCalls}/${r.meeting.maxCalls}`);
        }
        box.appendChild(el("summary", "", sumParts.join(" · ")));

        const pinnedBody = el("div", "kt-pinned-body");
        if (r.meeting && r.meeting.callBudgetNote) {
          pinnedBody.appendChild(el("div", "chat-time", r.meeting.callBudgetNote));
        }
        if (r.minutesTruncated) {
          pinnedBody.appendChild(
            el(
              "div",
              "chat-time",
              `참고: 일부 회의록이 생략되었습니다${r.minutesTotal ? ` (전체 ${r.minutesTotal}건, 최신 확정 결정 우선 표시)` : " (최신 확정 결정 우선 표시)"}.`
            )
          );
        }
        if (r.minutes) {
          const minuteLabels = [
            ["decisions", "방장 확정 결정"],
            ["proposals", "AI 제안"],
            ["agreements", "합의"],
            ["disagreements", "이견"],
            ["opinions", "의견"],
            ["action_items", "액션 아이템"],
          ];
          const body = el("div", "chat-body");
          const lines = [];
          for (const [key, label] of minuteLabels) {
            const list = r.minutes[key] || [];
            for (const item of list) {
              const badge = item.status === "approved" ? "[승인]" : "[제안]";
              const who = item.author ? ` (${item.author})` : "";
              const assign = item.assignee ? ` → ${item.assignee}` : "";
              lines.push(`${label} ${badge}${who}: ${item.content}${assign}`);
            }
          }
          body.textContent = lines.join("\n");
          if (lines.length > 0) {
            pinnedBody.appendChild(body);
          }
        }
        box.appendChild(pinnedBody);
        els.chatMessages.appendChild(box);
      }

      const roomByKey = new Map();
      for (const r of chat.rooms || []) {
        if (r && r.key) {
          roomByKey.set(r.key, r);
        }
      }
      const originSenderByQuestionId = new Map();
      for (const msg of chat.messages || []) {
        if (msg && msg.replyTo && msg.senderKey && !originSenderByQuestionId.has(msg.replyTo)) {
          originSenderByQuestionId.set(msg.replyTo, String(msg.senderKey).toLowerCase());
        }
      }

      for (let msgIdx = 0; msgIdx < filtered.length; msgIdx += 1) {
        const m = filtered[msgIdx];
        const msgKey = `${m.roomKey || ""}:${m.id !== undefined && m.id !== null ? m.id : m.time || msgIdx}:${m.senderKey || ""}`;
        const isOwner = m.senderKey === "owner";
        const msgRoom = roomByKey.get(m.roomKey) || null;
        const targetLabel = resolveMessageTargetLabel(m, msgRoom, originSenderByQuestionId);
        const shortTime = formatShortChatTime(m.time) || formatChatTime(m.time);
        const fullTime = formatChatTime(m.time);
        const bodyText = m.body || "(내용 없음)";
        const isLongBody = bodyText.length > 200 || bodyText.split("\n").length > 5;

        function buildBodyBlock(container) {
          let clamped = isLongBody && !expandedMessageKeys.has(msgKey);
          const bodyEl = el("div", "chat-body", bodyText);
          if (clamped) {
            bodyEl.classList.add("kt-body-clamped");
          }
          container.appendChild(bodyEl);
          if (isLongBody) {
            const moreBtn = el("button", "kt-more-btn", clamped ? "더보기" : "접기");
            moreBtn.type = "button";
            moreBtn.addEventListener("click", function () {
              clamped = !clamped;
              if (clamped) {
                expandedMessageKeys.delete(msgKey);
              } else {
                expandedMessageKeys.add(msgKey);
              }
              bodyEl.classList.toggle("kt-body-clamped", clamped);
              moreBtn.textContent = clamped ? "더보기" : "접기";
            });
            container.appendChild(moreBtn);
          }
        }

        if (isOwner) {
          const row = el("article", "chat-msg kt-row is-owner sender-owner");
          const ownerCol = el("div", "kt-owner-col");
          const wrap = el("div", "kt-owner-bubble-wrap");

          const timeEl = el("span", "kt-time-side", shortTime);
          timeEl.title = fullTime;
          wrap.appendChild(timeEl);

          const bubble = el("div", "kt-bubble kt-bubble-owner");
          if (chatRoomFilter === "all") {
            bubble.appendChild(el("div", "kt-reply-tag", m.roomName));
          }
          if (targetLabel) {
            bubble.appendChild(el("div", "kt-to-pill", `나 → ${targetLabel}`));
          }
          buildBodyBlock(bubble);
          wrap.appendChild(bubble);
          ownerCol.appendChild(wrap);

          if (Array.isArray(m.dispatches) && m.dispatches.length > 0) {
            const strip = el("div", "kt-dispatch-strip");
            strip.setAttribute && strip.setAttribute("aria-label", "에이전트 반응 상태");
            for (const d of m.dispatches) {
              const chipInfo = formatDispatchChip(d);
              const chip = el("span", `kt-dispatch-chip ${chipInfo.cls}`, chipInfo.text);
              chip.title = chipInfo.title;
              strip.appendChild(chip);
            }
            ownerCol.appendChild(strip);
          }

          row.appendChild(ownerCol);
          els.chatMessages.appendChild(row);
        } else {
          const meta = getAgentAvatarMeta(m.senderKey, m.senderLabel);
          const row = el("article", `chat-msg kt-row is-agent sender-${m.senderKey || "other"}`);
          const av = el("div", `kt-avatar ${meta.cls}`, meta.glyph);
          if (av.setAttribute) av.setAttribute("aria-hidden", "true");
          row.appendChild(av);

          const col = el("div", "kt-col");
          const senderLine = el("div", "kt-sender-line");
          senderLine.appendChild(el("span", "kt-name", meta.name));
          if (meta.role) {
            senderLine.appendChild(el("span", "kt-role", meta.role));
          }
          if (targetLabel) {
            senderLine.appendChild(el("span", "kt-to-pill", `→ ${targetLabel}`));
          }
          if (chatRoomFilter === "all") {
            senderLine.appendChild(el("span", "chat-room-tag", `${m.roomName} (${m.source})`));
          }
          if (m.hasSignHeader) {
            senderLine.appendChild(
              el(
                "span",
                "chat-turn-tag",
                m.signatureVerified ? "서명 검증됨" : "서명 헤더(브라우저 미검증)"
              )
            );
          }
          col.appendChild(senderLine);

          const wrap = el("div", "kt-bubble-wrap");
          const bubble = el("div", "kt-bubble kt-bubble-agent");
          buildBodyBlock(bubble);
          wrap.appendChild(bubble);

          const timeEl = el("span", "kt-time-side", shortTime);
          timeEl.title = fullTime;
          wrap.appendChild(timeEl);
          if (m.url) {
            const link = el("a", "kt-time-side", "원문");
            link.href = m.url;
            link.target = "_blank";
            link.rel = "noopener noreferrer";
            wrap.appendChild(link);
          }
          col.appendChild(wrap);
          row.appendChild(col);
          els.chatMessages.appendChild(row);
        }
      }

      if (typeof els.chatMessages.scrollHeight === "number") {
        if (roomChanged || forceScrollToBottom || wasNearBottom) {
          els.chatMessages.scrollTop = els.chatMessages.scrollHeight;
        } else {
          els.chatMessages.scrollTop = prevScrollTop;
        }
      }
      lastRenderedChatRoom = chatRoomFilter;
      forceScrollToBottom = false;

      setVisible(els.chatEmpty, filtered.length === 0 && meetingRooms.length === 0);
    }

    function renderDashboard(model, opts) {
      currentModel = model;
      els.metaLine.textContent = `갱신: ${model.fetchedAtLabel} · ${model.repoSlug} @ ${model.headSha} · ${model.poolSummary}`;
      updateTabBadges(model);
      renderOverviewPanel(model);
      renderTasksPanel(model);
      renderPrsPanel(model);
      renderAgentsPanel(model);
      renderChatPanel(model);
      setVisible(els.dashboardContent, true);
      if (!(opts && opts.preserveAuthExpanded)) {
        setAuthExpanded(false);
      }
      setActiveTab(activeTab);
      syncAuthControls();
      syncControlModeUi();
    }

    async function loadDashboard(opts) {
      if (pageHidden) {
        return;
      }
      const isAutoPoll = Boolean(opts && opts.isAutoPoll);
      const preserveAuthExpanded = Boolean(isAutoPoll || (opts && opts.preserveAuthExpanded));
      const token = getActiveToken();
      const parsedRepo = Core.parseRepoSlug(currentRepoSlug);
      if (!parsedRepo) {
        showBanner(els.statusBanner, "저장소 형식은 'owner/repo'여야 합니다.", "error");
        return;
      }
      if (!token) {
        syncAuthControls();
        showBanner(els.statusBanner, "읽기 전용 GitHub PAT를 입력하세요.", "error");
        return;
      }

      if (!isAutoPoll) {
        stopPendingCommandPoll({ resetAttempts: true });
      }
      abortInFlightRequests();
      const reqGen = activeRequestGeneration;
      const controller = AbortControllerCtor ? new AbortControllerCtor() : null;
      const signal = controller ? controller.signal : undefined;
      activeAbortController = controller;

      function isStale() {
        return pageHidden || reqGen !== activeRequestGeneration || Boolean(signal && signal.aborted);
      }

      syncAuthControls();
      setLoadingButtonsDisabled(true);
      if (!isAutoPoll) {
        showBanner(els.statusBanner, "Private 저장소에서 최신 대시보드 데이터를 불러오는 중...", "");
        showBanner(els.scopeBanner, "", "");
      }

      try {
        if (!controlState.enabled && !userManuallyDisabledControl && keyStore) {
          await tryRestoreSavedDeviceKey(parsedRepo.slug);
          if (isStale()) {
            return;
          }
        }
        const [statusRes, matrixRes, budgetRes, commitRes] = await Promise.all([
          githubGetJson(parsedRepo.slug, "contents/STATUS.md", token, signal),
          githubGetJson(parsedRepo.slug, "contents/docs/ops/agent-matrix.md", token, signal),
          githubGetJson(parsedRepo.slug, "contents/docs/ops/budget-state.json", token, signal),
          githubGetJson(parsedRepo.slug, "commits/main", token, signal),
        ]);
        if (isStale()) {
          return;
        }

        if (statusRes.oauthScopes && /\b(repo|write|admin|delete)\b/i.test(statusRes.oauthScopes)) {
          showBanner(
            els.scopeBanner,
            "주의: 현재 토큰에 쓰기 권한(Classic PAT 등)이 포함되어 있습니다. 보안을 위해 단일 저장소 Read-only Fine-grained PAT 사용을 권장합니다.",
            "warn"
          );
        }

        const statusMd = Core.decodeBase64Utf8(statusRes.data.content);
        const matrixMd = Core.decodeBase64Utf8(matrixRes.data.content);
        const budgetRaw = Core.decodeBase64Utf8(budgetRes.data.content);

        const sourceLeak =
          Core.findSensitiveLeak(statusMd) ||
          Core.findSensitiveLeak(matrixMd) ||
          Core.findSensitiveLeak(budgetRaw);
        if (sourceLeak) {
          clearAllDashboardDom();
          setAuthExpanded(true);
          syncAuthControls();
          showBanner(
            els.statusBanner,
            `보안 차단: 원본 파일에서 민감 정보 패턴(${sourceLeak})이 감지되어 화면 표시를 중단했습니다.`,
            "error"
          );
          return;
        }

        const budgetJson = JSON.parse(budgetRaw);
        const headSha = String((commitRes.data && commitRes.data.sha) || "unknown").slice(0, 7);

        let openPrs = [];
        let dotPrFallback = null;
        let prsTruncated = false;
        let prsError = null;

        try {
          if (isStale()) {
            return;
          }
          const prsRes = await githubGetJson(
            parsedRepo.slug,
            "pulls?state=open&per_page=100",
            token,
            signal
          );
          if (isStale()) {
            return;
          }
          openPrs = Array.isArray(prsRes.data) ? prsRes.data : [];
          prsTruncated = Core.parseLinkHasNext(prsRes.link);
          const prLeak = Core.findSensitiveLeak(
            openPrs.map((p) => `${p.title || ""} ${(p.head && p.head.ref) || ""}`).join("\n")
          );
          if (prLeak) {
            clearAllDashboardDom();
            setAuthExpanded(true);
            syncAuthControls();
            showBanner(
              els.statusBanner,
              `보안 차단: PR 제목/브랜치에서 민감 정보 패턴(${prLeak})이 감지되어 표시를 중단했습니다.`,
              "error"
            );
            return;
          }
          if (prsTruncated && !openPrs.some((p) => p.number === 1)) {
            if (isStale()) {
              return;
            }
            try {
              const dotRes = await githubGetJson(parsedRepo.slug, "pulls/1", token, signal);
              if (isStale()) {
                return;
              }
              dotPrFallback = dotRes.data;
              const dotLeak = Core.findSensitiveLeak(
                `${(dotPrFallback && dotPrFallback.title) || ""} ${(dotPrFallback && dotPrFallback.head && dotPrFallback.head.ref) || ""}`
              );
              if (dotLeak) {
                clearAllDashboardDom();
                setAuthExpanded(true);
                syncAuthControls();
                showBanner(
                  els.statusBanner,
                  `보안 차단: PR #1 제목/브랜치에서 민감 정보 패턴(${dotLeak})이 감지되어 표시를 중단했습니다.`,
                  "error"
                );
                return;
              }
            } catch (_) {
              if (isStale()) {
                return;
              }
              dotPrFallback = null;
            }
          }
        } catch (prErr) {
          if (isStale()) {
            return;
          }
          prsError = describeApiError(prErr);
        }

        if (isStale()) {
          return;
        }

        let snapshotJson = null;
        let chatError = null;
        let chatTruncated = Boolean(prsTruncated);
        const bridgeFeeds = [];
        let chatFetched = true;

        try {
          const snapRes = await githubGetJson(
            parsedRepo.slug,
            "contents/docs/ops/dotroom-feed.json",
            token,
            signal
          );
          if (isStale()) {
            return;
          }
          const snapRaw = Core.decodeBase64Utf8(snapRes.data.content);
          const snapLeak = Core.findSensitiveLeak(snapRaw);
          if (snapLeak) {
            clearAllDashboardDom();
            setAuthExpanded(true);
            syncAuthControls();
            showBanner(
              els.statusBanner,
              `보안 차단: 채팅 미러 스냅샷에서 민감 정보 패턴(${snapLeak})이 감지되어 표시를 중단했습니다.`,
              "error"
            );
            return;
          }
          snapshotJson = JSON.parse(snapRaw);
        } catch (snapErr) {
          if (isStale()) {
            return;
          }
          if (!snapErr || snapErr.status !== 404) {
            chatError = describeApiError(snapErr);
          }
        }

        const bridgeInfo = !prsError
          ? Core.findBridgePrsWithMeta(openPrs)
          : { prs: [], truncated: false, totalMatched: 0 };
        if (bridgeInfo.truncated) {
          chatTruncated = true;
        }
        if (prsError) {
          chatFetched = Boolean(snapshotJson);
          if (!chatError) {
            chatError = prsError;
          }
        } else {
          for (const bpr of bridgeInfo.prs) {
            if (isStale()) {
              return;
            }
            try {
              const firstRes = await githubGetJson(
                parsedRepo.slug,
                `issues/${bpr.number}/comments?per_page=100&page=1`,
                token,
                signal
              );
              if (isStale()) {
                return;
              }
              let comments = Array.isArray(firstRes.data) ? firstRes.data : [];
              const lastPage = Core.parseLinkPageNumber(firstRes.link, "last");
              const hasNext = Core.parseLinkHasNext(firstRes.link);

              if (lastPage && lastPage > 1) {
                if (lastPage === 2) {
                  if (isStale()) {
                    return;
                  }
                  const page2Res = await githubGetJson(
                    parsedRepo.slug,
                    `issues/${bpr.number}/comments?per_page=100&page=2`,
                    token,
                    signal
                  );
                  if (isStale()) {
                    return;
                  }
                  const page2 = Array.isArray(page2Res.data) ? page2Res.data : [];
                  comments = comments.concat(page2);
                } else {
                  chatTruncated = true;
                  const prevPage = lastPage - 1;
                  if (isStale()) {
                    return;
                  }
                  const prevRes = await githubGetJson(
                    parsedRepo.slug,
                    `issues/${bpr.number}/comments?per_page=100&page=${prevPage}`,
                    token,
                    signal
                  );
                  if (isStale()) {
                    return;
                  }
                  const lastRes = await githubGetJson(
                    parsedRepo.slug,
                    `issues/${bpr.number}/comments?per_page=100&page=${lastPage}`,
                    token,
                    signal
                  );
                  if (isStale()) {
                    return;
                  }
                  const prevComments = Array.isArray(prevRes.data) ? prevRes.data : [];
                  const lastComments = Array.isArray(lastRes.data) ? lastRes.data : [];
                  comments = prevComments.concat(lastComments);
                }
              } else if (hasNext) {
                const maxPages = Core.MAX_CHAT_COMMENT_PAGES || 3;
                let nextHasMore = true;
                for (let page = 2; page <= maxPages && nextHasMore; page += 1) {
                  if (isStale()) {
                    return;
                  }
                  const pageRes = await githubGetJson(
                    parsedRepo.slug,
                    `issues/${bpr.number}/comments?per_page=100&page=${page}`,
                    token,
                    signal
                  );
                  if (isStale()) {
                    return;
                  }
                  const pageData = Array.isArray(pageRes.data) ? pageRes.data : [];
                  comments = comments.concat(pageData);
                  nextHasMore = Core.parseLinkHasNext(pageRes.link);
                }
                if (nextHasMore) {
                  chatTruncated = true;
                }
              }

              const commentLeak = Core.findSensitiveLeak(
                comments.map((c) => String((c && c.body) || "")).join("\n")
              );
              if (commentLeak) {
                clearAllDashboardDom();
                setAuthExpanded(true);
                syncAuthControls();
                showBanner(
                  els.statusBanner,
                  `보안 차단: 브릿지 PR #${bpr.number} 대화에서 민감 정보 패턴(${commentLeak})이 감지되어 표시를 중단했습니다.`,
                  "error"
                );
                return;
              }
              bridgeFeeds.push({ pr: bpr, comments });
            } catch (cErr) {
              if (isStale()) {
                return;
              }
              chatFetched = Boolean(snapshotJson) || bridgeFeeds.length > 0;
              chatError = describeApiError(cErr);
            }
          }
        }

        if (isStale()) {
          return;
        }

        const controlAcks = [];
        const remoteCommandIds = new Set();
        if (controlState.enabled && controlState.pr && controlState.cryptoKey) {
          try {
            const ackComments = await fetchControlPrLatestComments(
              parsedRepo.slug,
              controlState.pr,
              token,
              signal
            );
            if (isStale()) {
              return;
            }
            for (const c of ackComments) {
              const cmdRef = Core.parseCommandEnvelopeId(c);
              if (cmdRef && cmdRef.id) {
                remoteCommandIds.add(cmdRef.id);
              }
              const ack = Core.parseCommandAckComment(c);
              if (!ack) continue;
              const verified = await verifyCommandAckWithKey(
                controlState.cryptoKey,
                ack,
                parsedRepo.slug,
                controlState.pr
              );
              if (isStale()) {
                return;
              }
              if (!verified) {
                // Strictly ignore unsigned, tampered, or wrong-key ack comments!
                continue;
              }
              const ackLeak = Core.findSensitiveLeak(
                `${ack.id} ${ack.op} ${ack.status} ${ack.roomId || ""} ${ack.summary}`
              );
              if (ackLeak) {
                clearAllDashboardDom();
                setAuthExpanded(true);
                syncAuthControls();
                showBanner(
                  els.statusBanner,
                  `보안 차단: 제어 PR #${controlState.pr} 결과 댓글에서 민감 정보 패턴(${ackLeak})이 감지되어 표시를 중단했습니다.`,
                  "error"
                );
                return;
              }
              controlAcks.push(ack);
            }
          } catch (_) {
            if (isStale()) {
              return;
            }
            // Control ack polling failure does not block read-only dashboard display.
          }
        }

        const chatModel = Core.buildChatModel({
          fetched: chatFetched,
          snapshotJson,
          bridgeFeeds,
          bridgePrsTruncated: bridgeInfo.truncated,
          truncated: chatTruncated,
          error: chatError,
        });

        const model = Core.buildDashboardModel({
          repoSlug: parsedRepo.slug,
          headSha,
          fetchedAtLabel: formatKstNow(),
          statusMd,
          matrixMd,
          budgetJson,
          openPrs,
          dotPrFallback,
          prsTruncated,
          prsError,
          chat: chatModel,
        });

        const modelLeak = Core.findModelSensitiveLeak(model);
        if (modelLeak) {
          clearAllDashboardDom();
          setAuthExpanded(true);
          syncAuthControls();
          showBanner(
            els.statusBanner,
            `보안 차단: 파싱된 표시 데이터에서 민감 정보 패턴(${modelLeak})이 감지되어 화면 표시를 중단했습니다.`,
            "error"
          );
          return;
        }

        renderDashboard(model, { preserveAuthExpanded });
        if (remoteCommandIds.size > 0) {
          for (const cmd of recentCommands) {
            if (cmd.status === "uncertain" && remoteCommandIds.has(cmd.id)) {
              cmd.status = "accepted";
              cmd.detail = `GitHub 제어 PR #${controlState.pr} 원격 접수 확인 · Muse VM 실행 대기`;
            }
          }
          if (
            pendingSubmission &&
            pendingSubmission.status === "uncertain" &&
            remoteCommandIds.has(pendingSubmission.id)
          ) {
            pendingSubmission = null;
          }
          renderCommandStatusList();
        }
        mergeControlAcks(controlAcks);
        schedulePendingCommandPollIfNeeded();
        if (!isAutoPoll) {
          showBanner(els.statusBanner, "", "");
        }
      } catch (err) {
        if (isStale()) {
          return;
        }
        clearAllDashboardDom();
        setAuthExpanded(true);
        syncAuthControls();
        showBanner(els.statusBanner, describeApiError(err), "error");
      } finally {
        if (reqGen === activeRequestGeneration) {
          if (activeAbortController === controller) {
            activeAbortController = null;
          }
          setLoadingButtonsDisabled(false);
          syncAuthControls();
        }
      }
    }

    // Tab clicks & keyboard navigation (ArrowLeft/ArrowRight/Home/End)
    for (const key of TAB_ORDER) {
      const tabBtn = els.tabs[key];
      if (!tabBtn) continue;
      tabBtn.addEventListener("click", function () {
        setActiveTab(key);
      });
    }

    if (els.tabList) {
      els.tabList.addEventListener("keydown", function (ev) {
        const idx = TAB_ORDER.indexOf(activeTab);
        if (idx === -1) return;
        let nextIdx = -1;
        if (ev.key === "ArrowRight") {
          nextIdx = (idx + 1) % TAB_ORDER.length;
        } else if (ev.key === "ArrowLeft") {
          nextIdx = (idx - 1 + TAB_ORDER.length) % TAB_ORDER.length;
        } else if (ev.key === "Home") {
          nextIdx = 0;
        } else if (ev.key === "End") {
          nextIdx = TAB_ORDER.length - 1;
        }
        if (nextIdx !== -1) {
          if (ev.preventDefault) ev.preventDefault();
          setActiveTab(TAB_ORDER[nextIdx], { focusTab: true });
        }
      });
    }

    // KPI button navigation + destination focus
    if (els.kpiBtns.decisions) {
      els.kpiBtns.decisions.addEventListener("click", function () {
        setActiveTab("overview", { focusTarget: els.decisionsHeading });
      });
    }
    if (els.kpiBtns.progress) {
      els.kpiBtns.progress.addEventListener("click", function () {
        setTaskFilter("in_progress");
        setActiveTab("tasks", { focusTarget: els.tasksHeading });
      });
    }
    if (els.kpiBtns.waiting) {
      els.kpiBtns.waiting.addEventListener("click", function () {
        setTaskFilter("waiting");
        setActiveTab("tasks", { focusTarget: els.tasksHeading });
      });
    }
    if (els.kpiBtns.prs) {
      els.kpiBtns.prs.addEventListener("click", function () {
        setActiveTab("prs", { focusTarget: els.prsHeading });
      });
    }
    if (els.kpiBtns.agents) {
      els.kpiBtns.agents.addEventListener("click", function () {
        setActiveTab("agents", { focusTarget: els.agentsHeading });
      });
    }

    if (els.jumpAgentsBtn) {
      els.jumpAgentsBtn.addEventListener("click", function () {
        setActiveTab("agents", { focusTarget: els.agentsHeading });
      });
    }
    if (els.jumpTasksBtn) {
      els.jumpTasksBtn.addEventListener("click", function () {
        setTaskFilter("in_progress");
        setActiveTab("tasks", { focusTarget: els.tasksHeading });
      });
    }

    for (const btn of taskFilterBtns) {
      btn.addEventListener("click", function () {
        setTaskFilter(btn.dataset.taskFilter);
      });
    }

    for (const btn of prFilterBtns) {
      btn.addEventListener("click", function () {
        setPrFilter(btn.dataset.prFilter);
      });
    }

    if (els.taskSearch) {
      els.taskSearch.addEventListener("input", function () {
        if (currentModel) {
          renderTasksPanel(currentModel);
        }
      });
    }

    if (els.chatRoomSelect) {
      els.chatRoomSelect.addEventListener("change", function () {
        selectChatRoom(els.chatRoomSelect.value || "all");
      });
    }

    if (els.chatSenderFilter) {
      els.chatSenderFilter.addEventListener("change", function () {
        chatSenderFilter = els.chatSenderFilter.value || "all";
        if (currentModel) {
          renderChatPanel(currentModel);
        }
      });
    }

    if (els.chatSearch) {
      els.chatSearch.addEventListener("input", function () {
        if (currentModel) {
          renderChatPanel(currentModel);
        }
      });
    }

    if (els.generateControlKeyBtn) {
      els.generateControlKeyBtn.addEventListener("click", function () {
        generateAndEnableControlKey();
      });
    }

    if (els.enableControlBtn) {
      els.enableControlBtn.addEventListener("click", function () {
        enableControlMode();
      });
    }

    if (els.disableControlBtn) {
      els.disableControlBtn.addEventListener("click", function () {
        disableControlMode();
      });
    }

    if (els.deleteSavedKeyBtn) {
      els.deleteSavedKeyBtn.addEventListener("click", function () {
        deleteSavedDeviceKey();
      });
    }

    if (els.copyGeneratedKeyBtn) {
      els.copyGeneratedKeyBtn.addEventListener("click", function () {
        copyOneTimeGeneratedSecret();
      });
    }

    if (els.clearGeneratedKeyBtn) {
      els.clearGeneratedKeyBtn.addEventListener("click", function () {
        clearOneTimeGeneratedSecret();
      });
    }

    if (els.chatQuickKeygenBtn) {
      els.chatQuickKeygenBtn.addEventListener("click", function () {
        generateAndEnableControlKey();
      });
    }

    if (els.chatQuickCopyPubkeyBtn) {
      els.chatQuickCopyPubkeyBtn.addEventListener("click", function () {
        copyOneTimeGeneratedSecret();
      });
    }

    if (els.chatQuickDismissBtn) {
      els.chatQuickDismissBtn.addEventListener("click", function () {
        dismissInitialKeySetupNotice();
      });
    }

    if (els.chatDrawerCopyPubkeyBtn) {
      els.chatDrawerCopyPubkeyBtn.addEventListener("click", function () {
        copyOneTimeGeneratedSecret();
      });
    }

    function openControlSettingsPanel() {
      setAuthExpanded(true);
      if (els.controlAuthDetails) {
        els.controlAuthDetails.open = true;
        if (typeof els.controlAuthDetails.scrollIntoView === "function") {
          els.controlAuthDetails.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      }
      if (els.generateControlKeyBtn && els.generateControlKeyBtn.focus) {
        els.generateControlKeyBtn.focus();
      }
    }

    if (els.chatOpenControlBtn) {
      els.chatOpenControlBtn.addEventListener("click", openControlSettingsPanel);
    }

    if (els.chatDrawerControlBtn) {
      els.chatDrawerControlBtn.addEventListener("click", openControlSettingsPanel);
    }

    if (els.chatRefreshBtn) {
      els.chatRefreshBtn.addEventListener("click", function () {
        loadDashboard({ preserveAuthExpanded: true });
      });
    }

    if (els.chatMoreBtn) {
      els.chatMoreBtn.addEventListener("click", function () {
        if (!els.chatMoreDrawer) return;
        const currentlyHidden = Boolean(
          els.chatMoreDrawer.hidden ||
            (els.chatMoreDrawer.classList && els.chatMoreDrawer.classList.contains("hidden"))
        );
        setVisible(els.chatMoreDrawer, currentlyHidden);
        if (els.chatMoreBtn.setAttribute) {
          els.chatMoreBtn.setAttribute("aria-expanded", currentlyHidden ? "true" : "false");
        }
      });
    }

    if (els.composerTargetSelect) {
      els.composerTargetSelect.addEventListener("change", function () {
        const room = getSelectedChatRoom(currentModel);
        const isAiMode = Boolean(
          isControllableMeetingRoom(room) && room.meeting && room.meeting.mode === "ai_discussion"
        );
        const val = String(els.composerTargetSelect.value || "all");
        if (isAiMode && val === "pickle") {
          composerTargets = new Set(["all"]);
          els.composerTargetSelect.value = "all";
        } else {
          composerTargets = new Set([val]);
        }
        syncTargetButtons(composerTargetBtns, composerTargets, isAiMode);
      });
    }

    function setNewRoomPanelOpen(open) {
      setVisible(els.newRoomPanel, open);
      setVisible(els.meetingComposer, !open);
      if (els.newRoomToggleBtn && els.newRoomToggleBtn.setAttribute) {
        els.newRoomToggleBtn.setAttribute("aria-expanded", open ? "true" : "false");
      }
      if (open) {
        updateNewRoomPreview();
        if (els.newRoomName && els.newRoomName.focus) {
          els.newRoomName.focus();
        }
      }
    }

    if (els.newRoomToggleBtn) {
      els.newRoomToggleBtn.addEventListener("click", function () {
        const isCurrentlyHidden = Boolean(
          els.newRoomPanel &&
            (els.newRoomPanel.hidden ||
              (els.newRoomPanel.classList && els.newRoomPanel.classList.contains("hidden")))
        );
        setNewRoomPanelOpen(isCurrentlyHidden);
      });
    }

    if (els.newRoomCloseBtn) {
      els.newRoomCloseBtn.addEventListener("click", function () {
        setNewRoomPanelOpen(false);
      });
    }

    for (const inputNode of [
      els.newRoomName,
      els.newRoomMode,
      els.newRoomRounds,
      els.newRoomCalls,
      els.newRoomText,
    ]) {
      if (!inputNode) continue;
      inputNode.addEventListener("input", updateNewRoomPreview);
      inputNode.addEventListener("change", updateNewRoomPreview);
    }

    for (const btn of newRoomTargetBtns) {
      btn.addEventListener("click", function () {
        const draft = getNewRoomDraft();
        toggleTargetSelection(newRoomTargets, btn.dataset && btn.dataset.target, draft.isAi);
        updateNewRoomPreview();
      });
    }

    if (els.newRoomName) {
      els.newRoomName.addEventListener("keydown", function (ev) {
        if (ev && ev.key === "Enter" && !ev.isComposing) {
          if (ev.preventDefault) ev.preventDefault();
          if (els.newRoomSubmitBtn && !els.newRoomSubmitBtn.disabled) {
            if (typeof els.newRoomSubmitBtn.click === "function") {
              els.newRoomSubmitBtn.click();
            } else if (typeof els.newRoomSubmitBtn.dispatch === "function") {
              els.newRoomSubmitBtn.dispatch("click");
            }
          }
        }
      });
    }

    if (els.newRoomText) {
      els.newRoomText.addEventListener("keydown", function (ev) {
        if (ev && ev.key === "Enter" && (ev.ctrlKey || ev.metaKey) && !ev.isComposing) {
          if (ev.preventDefault) ev.preventDefault();
          if (els.newRoomSubmitBtn && !els.newRoomSubmitBtn.disabled) {
            if (typeof els.newRoomSubmitBtn.click === "function") {
              els.newRoomSubmitBtn.click();
            } else if (typeof els.newRoomSubmitBtn.dispatch === "function") {
              els.newRoomSubmitBtn.dispatch("click");
            }
          }
        }
      });
    }

    if (els.composerText) {
      els.composerText.addEventListener("keydown", function (ev) {
        if (ev && ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) {
          if (ev.preventDefault) ev.preventDefault();
          if (els.composerSendBtn && !els.composerSendBtn.disabled) {
            if (typeof els.composerSendBtn.click === "function") {
              els.composerSendBtn.click();
            } else if (typeof els.composerSendBtn.dispatch === "function") {
              els.composerSendBtn.dispatch("click");
            }
          }
        }
      });
    }

    if (els.newRoomSubmitBtn) {
      els.newRoomSubmitBtn.addEventListener("click", async function () {
        const draft = getNewRoomDraft();
        if (!draft.name) {
          showCommandFeedback("새 회의방 이름 또는 첫 메시지를 입력하세요 (최대 60자).", "error");
          return;
        }
        const args = {
          name: draft.name,
          mode: draft.mode,
          invite_muse: true,
        };
        if (draft.isAi) {
          args.max_rounds = draft.maxRounds;
          args.max_calls = draft.maxCalls;
          args.speak_order = ["dot", "muse"];
        }
        if (draft.text) {
          args.text = draft.text;
          args.targets = draft.targets;
        }
        const res = await submitSignedCommand(
          "create_topic_room",
          args,
          `새 회의방 생성: ${draft.name}`
        );
        if (res && res.ok) {
          if (els.newRoomName) els.newRoomName.value = "";
          if (els.newRoomText) els.newRoomText.value = "";
          setNewRoomPanelOpen(false);
          updateNewRoomPreview();
        }
      });
    }

    if (els.newRoomCopyBtn) {
      els.newRoomCopyBtn.addEventListener("click", function () {
        const draft = getNewRoomDraft();
        if (!draft.name) {
          showCommandFeedback("복사할 새 회의방 이름을 먼저 입력하세요.", "error");
          return;
        }
        const cmdText = Core.formatDiscordFallbackCommand({
          op: "create_topic_room",
          name: draft.name,
          mode: draft.mode,
          maxRounds: draft.maxRounds,
          maxCalls: draft.maxCalls,
          targets: draft.targets,
          text: draft.text,
        });
        copyFallbackText(cmdText, "새 회의방 생성");
      });
    }

    for (const btn of composerTargetBtns) {
      btn.addEventListener("click", function () {
        const room = getSelectedChatRoom(currentModel);
        const isAiMode = Boolean(
          isControllableMeetingRoom(room) && room.meeting && room.meeting.mode === "ai_discussion"
        );
        toggleTargetSelection(composerTargets, btn.dataset && btn.dataset.target, isAiMode);
        syncTargetButtons(composerTargetBtns, composerTargets, isAiMode);
        if (els.composerTargetSelect) {
          const active = getTargetList(composerTargets, isAiMode);
          els.composerTargetSelect.value =
            active.length === 1 && ["all", "muse", "dot", "pickle"].includes(active[0])
              ? active[0]
              : "all";
        }
      });
    }

    for (const btn of meetingActionBtns) {
      btn.addEventListener("click", async function () {
        const action = btn.dataset && btn.dataset.meetingAction;
        const room = getSelectedChatRoom(currentModel);
        if (!isActiveMeetingRoom(room)) {
          showCommandFeedback(
            isArchivedMeetingRoom(room)
              ? "보관된 방입니다. 먼저 '보관 해제(복원)' 후 회의를 제어하세요."
              : "주제 회의방을 먼저 선택하세요. 기존 직접 연결·브릿지 방은 제어할 수 없습니다.",
            "error"
          );
          return;
        }
        const args = { room: room.id, action };
        if (room.meeting && Number.isSafeInteger(room.meeting.generation)) {
          args.expected_generation = room.meeting.generation;
        }
        await submitSignedCommand("meeting_control", args, `${room.name} 회의 ${action}`);
      });
    }

    if (els.roomArchiveBtn) {
      els.roomArchiveBtn.addEventListener("click", async function () {
        const room = getSelectedChatRoom(currentModel);
        if (!isControllableMeetingRoom(room)) {
          showCommandFeedback(
            "보관 또는 복원할 주제 회의방을 먼저 선택하세요. 기존 직접 연결·브릿지 방은 대상이 아닙니다.",
            "error"
          );
          return;
        }
        const nextArchived = !isArchivedMeetingRoom(room);
        await submitSignedCommand(
          "archive_topic_room",
          { room: room.id, archived: nextArchived },
          nextArchived ? `${room.name} 방 보관` : `${room.name} 방 복원`
        );
      });
    }

    if (els.roomDeleteSubmitBtn) {
      els.roomDeleteSubmitBtn.addEventListener("click", async function () {
        const room = getSelectedChatRoom(currentModel);
        if (!isControllableMeetingRoom(room)) {
          showCommandFeedback(
            "영구 삭제할 주제 회의방을 먼저 선택하세요. 기존 직접 연결·브릿지 방은 보호 대상이므로 삭제할 수 없습니다.",
            "error"
          );
          return;
        }
        if (!els.roomDeleteConfirmChk || !els.roomDeleteConfirmChk.checked) {
          showCommandFeedback(
            "영구 삭제 확인란을 체크한 뒤 실행하세요(복구 불가).",
            "error"
          );
          return;
        }
        const res = await submitSignedCommand(
          "delete_topic_room",
          { room: room.id, confirm_name: room.name },
          `${room.name} 방 영구 삭제`
        );
        if (res && res.ok) {
          if (els.roomDeleteConfirmChk) els.roomDeleteConfirmChk.checked = false;
          if (els.roomDeleteDetails) els.roomDeleteDetails.open = false;
        }
      });
    }

    if (els.composerSendBtn) {
      els.composerSendBtn.addEventListener("click", async function () {
        const room = getSelectedChatRoom(currentModel);
        if (!isActiveMeetingRoom(room)) {
          showCommandFeedback(
            isArchivedMeetingRoom(room)
              ? "보관된 방입니다. '⋯' 메뉴에서 '보관 해제(복원)' 후 메시지를 보낼 수 있습니다."
              : "주제 회의방을 먼저 선택하세요. 기존 직접 연결·브릿지 방은 제어할 수 없습니다.",
            "error"
          );
          return;
        }
        const text = els.composerText ? els.composerText.value.trim() : "";
        if (!text) {
          showCommandFeedback("보낼 토론 지시나 질문 내용을 입력하세요.", "error");
          return;
        }
        const isAiMode = Boolean(room.meeting && room.meeting.mode === "ai_discussion");
        const targets = getTargetList(composerTargets, isAiMode);
        const res = await submitSignedCommand(
          "meeting_post",
          { room: room.id, text, targets },
          `${room.name} 토론 지시`
        );
        if (res && res.ok && els.composerText) {
          els.composerText.value = "";
        }
      });
    }

    if (els.composerCopyBtn) {
      els.composerCopyBtn.addEventListener("click", function () {
        const text = els.composerText ? els.composerText.value.trim() : "";
        if (!text) {
          showCommandFeedback("복사할 토론 지시 내용을 먼저 입력하세요.", "error");
          return;
        }
        const room = getSelectedChatRoom(currentModel);
        const isAiMode = Boolean(
          isControllableMeetingRoom(room) && room.meeting && room.meeting.mode === "ai_discussion"
        );
        const targets = getTargetList(composerTargets, isAiMode);
        const cmdText = Core.formatDiscordFallbackCommand({
          op: "meeting_post",
          roomName: room ? room.name : "회의실",
          targets,
          text,
        });
        copyFallbackText(cmdText, "토론 지시");
      });
    }

    if (els.decisionSubmitBtn) {
      els.decisionSubmitBtn.addEventListener("click", async function () {
        const room = getSelectedChatRoom(currentModel);
        if (!isActiveMeetingRoom(room)) {
          showCommandFeedback(
            isArchivedMeetingRoom(room)
              ? "보관된 방입니다. 먼저 '보관 해제(복원)' 후 최종 결정을 기록하세요."
              : "최종 결정을 기록할 주제 회의방을 먼저 선택하세요.",
            "error"
          );
          return;
        }
        const content = els.decisionContentInput ? els.decisionContentInput.value.trim() : "";
        if (!content) {
          showCommandFeedback("확정할 최종 결정 내용을 입력하세요.", "error");
          return;
        }
        if (!els.decisionConfirmChk || !els.decisionConfirmChk.checked) {
          showCommandFeedback(
            "방장 최종 결정 확정 확인란을 체크한 뒤 전송하세요.",
            "error"
          );
          return;
        }
        const res = await submitSignedCommand(
          "meeting_add_minute",
          { room: room.id, kind: "decision", content, approved: true },
          `${room.name} 방장 최종 결정`
        );
        if (res && res.ok) {
          if (els.decisionContentInput) els.decisionContentInput.value = "";
          if (els.decisionConfirmChk) els.decisionConfirmChk.checked = false;
          if (els.decisionDetails) els.decisionDetails.open = false;
        }
      });
    }

    if (els.decisionCopyBtn) {
      els.decisionCopyBtn.addEventListener("click", function () {
        const content = els.decisionContentInput ? els.decisionContentInput.value.trim() : "";
        if (!content) {
          showCommandFeedback("복사할 최종 결정 내용을 먼저 입력하세요.", "error");
          return;
        }
        const room = getSelectedChatRoom(currentModel);
        const cmdText = Core.formatDiscordFallbackCommand({
          op: "meeting_add_minute",
          roomName: room ? room.name : "회의실",
          content,
        });
        copyFallbackText(cmdText, "최종 결정 기록");
      });
    }

    els.authForm.addEventListener("submit", function (ev) {
      ev.preventDefault();
      const repoInput = els.repoInput.value.trim() || Core.DEFAULT_REPO;
      const tokenVal = els.tokenInput.value.trim();
      if (!Core.parseRepoSlug(repoInput)) {
        showBanner(els.statusBanner, "저장소 형식은 'owner/repo'여야 합니다.", "error");
        return;
      }
      if (!tokenVal) {
        showBanner(els.statusBanner, "GitHub Fine-grained Read-only PAT를 입력하세요.", "error");
        return;
      }
      abortInFlightRequests();
      if (!deleteFailedSuppressAutoRestore) {
        userManuallyDisabledControl = false;
      }
      disableControlMode({ silent: true });
      clearAllDashboardDom();
      currentRepoSlug = repoInput;
      memoryToken = tokenVal;
      els.tokenInput.value = "";
      if (storage) {
        try {
          if (els.rememberSession.checked && !controlState.enabled) {
            storage.setItem(SESSION_TOKEN_KEY, tokenVal);
            storage.setItem(SESSION_REPO_KEY, repoInput);
          } else {
            storage.removeItem(SESSION_TOKEN_KEY);
            storage.removeItem(SESSION_REPO_KEY);
          }
        } catch (_) {
          // Ignore storage access errors.
        }
      }
      syncAuthControls();
      loadDashboard();
    });

    els.refreshBtn.addEventListener("click", function () {
      loadDashboard();
    });

    if (els.authToggleBtn) {
      els.authToggleBtn.addEventListener("click", function () {
        setAuthExpanded(!authExpanded);
        if (authExpanded && els.tokenInput && els.tokenInput.focus) {
          els.tokenInput.focus();
        }
      });
    }

    els.disconnectBtn.addEventListener("click", function () {
      const deviceNote = hasSavedDeviceKey
        ? " (이 기기에 저장된 비추출 기기 키는 유지됩니다 — 공용 기기라면 '이 기기 저장 키 영구 삭제'를 누르세요.)"
        : "";
      wipeTokenAndState(
        `연결을 해제하고 브라우저 메모리 및 세션에서 토큰을 삭제했습니다.${deviceNote}`,
        true
      );
    });

    els.themeBtn.addEventListener("click", function () {
      doc.body.classList.toggle("light");
    });

    els.statusFilter.addEventListener("change", applyStatusFilter);

    updateNewRoomPreview();

    if (keyStore && typeof keyStore.load === "function") {
      keyStore
        .load()
        .then(function (saved) {
          if (saved && saved.cryptoKey && saved.cryptoKey.extractable === false) {
            hasSavedDeviceKey = true;
            syncControlModeUi();
          }
        })
        .catch(function () {
          // Ignore IndexedDB probe errors.
        });
    }

    if (storage) {
      try {
        const savedRepo = storage.getItem(SESSION_REPO_KEY);
        if (savedRepo && Core.parseRepoSlug(savedRepo)) {
          currentRepoSlug = savedRepo;
          els.repoInput.value = savedRepo;
        }
        const savedToken = storage.getItem(SESSION_TOKEN_KEY);
        if (savedToken) {
          memoryToken = savedToken;
          els.rememberSession.checked = true;
          syncAuthControls();
          loadDashboard();
        }
      } catch (_) {
        // Ignore storage errors.
      }
    }

    if (winObj && typeof winObj.addEventListener === "function") {
      winObj.addEventListener("pagehide", function () {
        pageHidden = true;
        stopPendingCommandPoll();
        abortInFlightRequests();
        abortInFlightCommands();
        setLoadingButtonsDisabled(false);
        syncAuthControls();
      });
      winObj.addEventListener("pageshow", function () {
        pageHidden = false;
        if (!activeAbortController) {
          setLoadingButtonsDisabled(false);
        }
        syncAuthControls();
        syncCommandButtonsDisabled();
        schedulePendingCommandPollIfNeeded();
      });
    }

    return {
      loadDashboard,
      wipeTokenAndState,
      getActiveToken,
      syncAuthControls,
      setActiveTab,
      enableControlMode,
      generateAndEnableControlKey,
      copyOneTimeGeneratedSecret,
      tryRestoreSavedDeviceKey,
      deleteSavedDeviceKey,
      disableControlMode,
      isPendingAutoPollActive: () => pendingPollTimer !== null,
      getControlState: () => ({
        enabled: controlState.enabled,
        type: controlState.type,
        pr: controlState.pr,
        keyId: controlState.keyId,
        authorId: controlState.authorId,
        hasCryptoKey: Boolean(controlState.cryptoKey),
        publicKeySpki: controlState.publicKeySpki,
        hasAckVerifyKey: Boolean(controlState.ackVerifyKey),
        persisted: controlState.persisted,
        hasSavedDeviceKey,
      }),
      getRecentCommands: () => recentCommands.slice(),
      getActiveTab: () => activeTab,
      getModel: () => currentModel,
    };
  }

  return {
    SESSION_TOKEN_KEY,
    SESSION_REPO_KEY,
    TAB_ORDER,
    initDashboardApp,
  };
});
