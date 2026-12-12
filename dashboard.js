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

    const els = {
      metaLine: doc.getElementById("meta-line"),
      authForm: doc.getElementById("auth-form"),
      repoInput: doc.getElementById("repo-input"),
      tokenInput: doc.getElementById("token-input"),
      rememberSession: doc.getElementById("remember-session"),
      connectBtn: doc.getElementById("connect-btn"),
      refreshBtn: doc.getElementById("refresh-btn"),
      disconnectBtn: doc.getElementById("disconnect-btn"),
      themeBtn: doc.getElementById("theme-btn"),
      statusBanner: doc.getElementById("status-banner"),
      scopeBanner: doc.getElementById("scope-banner"),
      dashboardContent: doc.getElementById("dashboard-content"),
      kpiDecisions: doc.getElementById("kpi-decisions"),
      kpiProgress: doc.getElementById("kpi-progress"),
      kpiWaiting: doc.getElementById("kpi-waiting"),
      kpiPrs: doc.getElementById("kpi-prs"),
      kpiAgents: doc.getElementById("kpi-agents"),
      decisionsList: doc.getElementById("decisions-list"),
      statusFilter: doc.getElementById("status-filter"),
      agentGrid: doc.getElementById("agent-grid"),
      prsContainer: doc.getElementById("prs-container"),
      progressBody: doc.getElementById("progress-body"),
      waitingBody: doc.getElementById("waiting-body"),
      doneBody: doc.getElementById("done-body"),
    };

    function clearChildren(node) {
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
      if (!message) {
        bannerEl.classList.add("hidden");
        bannerEl.textContent = "";
        bannerEl.classList.remove("error", "warn");
        return;
      }
      bannerEl.textContent = message;
      bannerEl.classList.remove("hidden", "error", "warn");
      if (kind === "error" || kind === "warn") {
        bannerEl.classList.add(kind);
      }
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

    function syncAuthControls() {
      const hasToken = Boolean(getActiveToken());
      els.disconnectBtn.classList.toggle("hidden", !hasToken);
      els.refreshBtn.classList.toggle("hidden", !hasToken);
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

    function wipeTokenAndState(message) {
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
      els.dashboardContent.classList.add("hidden");
      syncAuthControls();
      clearChildren(els.decisionsList);
      clearChildren(els.agentGrid);
      clearChildren(els.prsContainer);
      clearChildren(els.progressBody);
      clearChildren(els.waitingBody);
      clearChildren(els.doneBody);
      els.metaLine.textContent = "미연결 · 읽기 전용 GitHub PAT를 입력하면 브라우저에서 직접 비공개 허브를 조회합니다.";
      showBanner(els.scopeBanner, "", "");
      showBanner(els.statusBanner, message || "", "");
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
        err.remaining = resp.headers && resp.headers.get ? resp.headers.get("X-RateLimit-Remaining") : null;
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
        return "응답 JSON 파싱에 실패했습니다 (budget-state.json 형식을 확인하세요).";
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

    function applyStatusFilter() {
      const selected = els.statusFilter.value;
      const cards = els.agentGrid.querySelectorAll(".agent-card");
      for (const card of cards) {
        const st = (card.dataset && card.dataset.status) || "";
        card.classList.toggle("hidden", selected !== "all" && st !== selected);
      }
    }

    function renderDashboard(model) {
      els.metaLine.textContent = `갱신: ${model.fetchedAtLabel} · ${model.repoSlug} @ ${model.headSha} · ${model.poolSummary}`;
      els.kpiDecisions.textContent = `${model.summary.decisions}건`;
      els.kpiProgress.textContent = `${model.summary.inProgress}건`;
      els.kpiWaiting.textContent = `${model.summary.waiting}건`;
      els.kpiPrs.textContent = model.summary.openWorkPrsLabel;
      els.kpiAgents.textContent = `${model.summary.agents}개`;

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

      clearChildren(els.prsContainer);
      if (!model.prs.fetched) {
        els.prsContainer.appendChild(
          el("p", "empty", `오픈 PR을 불러오지 못했습니다 (${model.prs.error}). Pull requests 읽기 권한을 확인하세요.`)
        );
      } else {
        if (model.prs.truncated) {
          els.prsContainer.appendChild(
            el("div", "notice", "오픈 PR이 100건을 초과해 첫 페이지(최대 100건)만 표시되었습니다.")
          );
        }
        if (model.prs.workPrs.length === 0) {
          els.prsContainer.appendChild(el("p", "empty", "현재 열려 있는 일반 작업 PR이 없습니다."));
        } else {
          const wrap = el("div", "table-wrap");
          const table = el("table");
          const thead = el("thead");
          const hr = el("tr");
          for (const h of ["PR", "제목", "브랜치", "상태"]) {
            hr.appendChild(el("th", "", h));
          }
          thead.appendChild(hr);
          table.appendChild(thead);

          const tbody = el("tbody");
          for (const pr of model.prs.workPrs) {
            const tr = el("tr");
            const tdNum = el("td");
            if (pr.url) {
              const link = el("a", "", `#${pr.number}`);
              link.href = pr.url;
              link.target = "_blank";
              link.rel = "noopener noreferrer";
              tdNum.appendChild(link);
            } else {
              tdNum.textContent = `#${pr.number}`;
            }
            tr.appendChild(tdNum);
            tr.appendChild(el("td", "", pr.title));
            const tdBranch = el("td");
            tdBranch.appendChild(codeEl(pr.headRefName));
            tr.appendChild(tdBranch);
            tr.appendChild(el("td", "", pr.isDraft ? "Draft" : "Open"));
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

      clearChildren(els.progressBody);
      if (model.inProgress.length === 0) {
        const tr = el("tr");
        const td = el("td", "empty", "진행 중인 작업이 없습니다.");
        td.colSpan = 5;
        tr.appendChild(td);
        els.progressBody.appendChild(tr);
      } else {
        for (const item of model.inProgress) {
          const tr = el("tr");
          tr.appendChild(el("td", "", item.task));
          const tdRef = el("td");
          tdRef.appendChild(codeEl(item.ref));
          tr.appendChild(tdRef);
          const tdOwner = el("td");
          tdOwner.appendChild(codeEl(item.owner));
          tr.appendChild(tdOwner);
          tr.appendChild(el("td", "", item.state));
          tr.appendChild(el("td", "", item.note));
          els.progressBody.appendChild(tr);
        }
      }

      clearChildren(els.waitingBody);
      if (model.waiting.length === 0) {
        const tr = el("tr");
        const td = el("td", "empty", "대기 중인 작업이 없습니다.");
        td.colSpan = 4;
        tr.appendChild(td);
        els.waitingBody.appendChild(tr);
      } else {
        for (const item of model.waiting) {
          const tr = el("tr");
          tr.appendChild(el("td", "", item.task));
          const tdOwner = el("td");
          tdOwner.appendChild(codeEl(item.owner));
          tr.appendChild(tdOwner);
          tr.appendChild(el("td", "", item.priority));
          tr.appendChild(el("td", "", item.note));
          els.waitingBody.appendChild(tr);
        }
      }

      clearChildren(els.doneBody);
      if (model.recentDone.length === 0) {
        const tr = el("tr");
        const td = el("td", "empty", "최근 완료 기록이 없습니다.");
        td.colSpan = 4;
        tr.appendChild(td);
        els.doneBody.appendChild(tr);
      } else {
        for (const item of model.recentDone) {
          const tr = el("tr");
          const tdDate = el("td");
          tdDate.appendChild(codeEl(item.date));
          tr.appendChild(tdDate);
          tr.appendChild(el("td", "", item.task));
          const tdOwner = el("td");
          tdOwner.appendChild(codeEl(item.owner));
          tr.appendChild(tdOwner);
          const tdPath = el("td");
          tdPath.appendChild(codeEl(item.path));
          tr.appendChild(tdPath);
          els.doneBody.appendChild(tr);
        }
      }

      els.dashboardContent.classList.remove("hidden");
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
          els.dashboardContent.classList.add("hidden");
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
            els.dashboardContent.classList.add("hidden");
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
                els.dashboardContent.classList.add("hidden");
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
        });

        renderDashboard(model);
        showBanner(els.statusBanner, "", "");
      } catch (err) {
        if (isStale()) {
          return;
        }
        els.dashboardContent.classList.add("hidden");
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

    els.disconnectBtn.addEventListener("click", function () {
      wipeTokenAndState("연결을 해제하고 브라우저 메모리 및 세션에서 토큰을 삭제했습니다.");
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
    };
  }

  return {
    SESSION_TOKEN_KEY,
    SESSION_REPO_KEY,
    initDashboardApp,
  };
});
