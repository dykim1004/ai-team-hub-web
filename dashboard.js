(function (root, factory) {
  function getSafeSessionStorage(globalObj) {
    try {
      return globalObj && globalObj.sessionStorage ? globalObj.sessionStorage : null;
    } catch (_) {
      return null;
    }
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
        AbortControllerCtor: typeof AbortController !== "undefined" ? AbortController : null,
      });
    }
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const SESSION_TOKEN_KEY = "ai_team_hub_pat_session";
  const SESSION_REPO_KEY = "ai_team_hub_repo_session";
  const TAB_ORDER = ["overview", "tasks", "prs", "agents", "chat"];

  function initDashboardApp(options) {
    const doc = options.doc;
    const Core = options.core;
    const fetchFn = options.fetchFn;
    const storage = options.storage;
    const AbortControllerCtor = options.AbortControllerCtor;

    if (!doc || !Core) {
      return null;
    }

    let memoryToken = "";
    let currentRepoSlug = Core.DEFAULT_REPO;
    let activeRequestGeneration = 0;
    let activeAbortController = null;
    let currentModel = null;
    let activeTab = "overview";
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
      chatRoomSelect: doc.getElementById("chat-room-select"),
      chatSenderFilter: doc.getElementById("chat-sender-filter"),
      chatSearch: doc.getElementById("chat-search"),
      chatMeta: doc.getElementById("chat-meta"),
      chatMessages: doc.getElementById("chat-messages"),
      chatEmpty: doc.getElementById("chat-empty"),
    };

    const taskFilterBtns =
      doc.querySelectorAll ? Array.from(doc.querySelectorAll("[data-task-filter]")) : [];
    const prFilterBtns =
      doc.querySelectorAll ? Array.from(doc.querySelectorAll("[data-pr-filter]")) : [];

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

    function clearAllDashboardDom() {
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
      setActiveTab("overview");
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
      memoryToken = "";
      els.tokenInput.value = "";
      els.rememberSession.checked = false;
      if (storage) {
        try {
          storage.removeItem(SESSION_TOKEN_KEY);
          storage.removeItem(SESSION_REPO_KEY);
        } catch (_) {
          // Ignore storage access errors in private browsing modes.
        }
      }
      els.connectBtn.disabled = false;
      els.refreshBtn.disabled = false;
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
          const opt = el("option", "", `${r.name} · ${r.source}`);
          opt.value = r.key;
          els.chatRoomSelect.appendChild(opt);
        }
        if (!validKeys.has(chatRoomFilter)) {
          chatRoomFilter = "all";
        }
        els.chatRoomSelect.value = chatRoomFilter;
      }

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

      clearChildren(els.chatMessages);

      const meetingRooms = chat.rooms.filter((r) => {
        if (chatRoomFilter !== "all" && r.key !== chatRoomFilter) {
          return false;
        }
        return Boolean(r.meeting || r.minutes);
      });
      for (const r of meetingRooms) {
        const box = el("article", "chat-msg meeting-summary");
        const head = el("div", "chat-msg-head");
        head.appendChild(el("span", "chat-sender", `${r.name} · 회의 현황`));
        if (r.meeting) {
          const modeLabel = r.meeting.mode === "ai_discussion" ? "AI 토론" : "사용자 주도";
          const statusMap = {
            running: "진행 중",
            paused: "일시정지",
            stopped: "중지됨",
            idle: "대기",
          };
          const statusLabel = statusMap[r.meeting.status] || r.meeting.status;
          head.appendChild(el("span", "chat-room-tag", `${modeLabel} · ${statusLabel}`));
          head.appendChild(
            el(
              "span",
              "chat-turn-tag",
              `라운드 ${r.meeting.currentRound}/${r.meeting.maxRounds} · 호출 ${r.meeting.usedCalls}/${r.meeting.maxCalls}`
            )
          );
        }
        box.appendChild(head);
        if (r.meeting && r.meeting.callBudgetNote) {
          box.appendChild(el("div", "chat-time", r.meeting.callBudgetNote));
        }
        if (r.minutesTruncated) {
          box.appendChild(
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
            box.appendChild(body);
          }
        }
        els.chatMessages.appendChild(box);
      }

      for (const m of filtered) {
        const card = el("article", `chat-msg sender-${m.senderKey || "other"}`);
        const head = el("div", "chat-msg-head");
        head.appendChild(el("span", "chat-sender", m.senderLabel));
        head.appendChild(el("span", "chat-room-tag", `${m.roomName} (${m.source})`));
        if (m.hasSignHeader) {
          head.appendChild(
            el(
              "span",
              "chat-turn-tag",
              m.signatureVerified ? "서명 검증됨" : "서명 헤더(브라우저 미검증)"
            )
          );
        }
        if (m.turn !== null && m.turn !== undefined) {
          head.appendChild(el("span", "chat-turn-tag", `턴 #${m.turn}`));
        }
        if (m.to && m.to.length > 0) {
          head.appendChild(el("span", "chat-turn-tag", `→ ${m.to.join(", ")}`));
        }
        head.appendChild(el("span", "chat-time", formatChatTime(m.time)));
        if (m.url) {
          const link = el("a", "chat-time", "원문");
          link.href = m.url;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          head.appendChild(link);
        }
        card.appendChild(head);
        card.appendChild(el("div", "chat-body", m.body || "(내용 없음)"));
        els.chatMessages.appendChild(card);
      }

      setVisible(els.chatEmpty, filtered.length === 0 && meetingRooms.length === 0);
    }

    function renderDashboard(model) {
      currentModel = model;
      els.metaLine.textContent = `갱신: ${model.fetchedAtLabel} · ${model.repoSlug} @ ${model.headSha} · ${model.poolSummary}`;
      updateTabBadges(model);
      renderOverviewPanel(model);
      renderTasksPanel(model);
      renderPrsPanel(model);
      renderAgentsPanel(model);
      renderChatPanel(model);
      setVisible(els.dashboardContent, true);
      setAuthExpanded(false);
      setActiveTab(activeTab);
      syncAuthControls();
    }

    async function loadDashboard() {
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

      abortInFlightRequests();
      const reqGen = activeRequestGeneration;
      const controller = AbortControllerCtor ? new AbortControllerCtor() : null;
      const signal = controller ? controller.signal : undefined;
      activeAbortController = controller;

      function isStale() {
        return reqGen !== activeRequestGeneration || Boolean(signal && signal.aborted);
      }

      syncAuthControls();
      els.connectBtn.disabled = true;
      els.refreshBtn.disabled = true;
      showBanner(els.statusBanner, "Private 저장소에서 최신 대시보드 데이터를 불러오는 중...", "");
      showBanner(els.scopeBanner, "", "");

      try {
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

        renderDashboard(model);
        showBanner(els.statusBanner, "", "");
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
          els.connectBtn.disabled = false;
          els.refreshBtn.disabled = false;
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
        chatRoomFilter = els.chatRoomSelect.value || "all";
        if (currentModel) {
          renderChatPanel(currentModel);
        }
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
      clearAllDashboardDom();
      currentRepoSlug = repoInput;
      memoryToken = tokenVal;
      els.tokenInput.value = "";
      if (storage) {
        try {
          if (els.rememberSession.checked) {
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
      wipeTokenAndState("연결을 해제하고 브라우저 메모리 및 세션에서 토큰을 삭제했습니다.", true);
    });

    els.themeBtn.addEventListener("click", function () {
      doc.body.classList.toggle("light");
    });

    els.statusFilter.addEventListener("change", applyStatusFilter);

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

    return {
      loadDashboard,
      wipeTokenAndState,
      getActiveToken,
      syncAuthControls,
      setActiveTab,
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
