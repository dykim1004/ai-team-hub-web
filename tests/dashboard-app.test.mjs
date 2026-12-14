import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const Core = require("../dashboard-core.js");
const App = require("../dashboard.js");

class FakeClassList {
  constructor(initial = []) {
    this._set = new Set(initial);
  }
  add(...names) {
    for (const n of names) this._set.add(n);
  }
  remove(...names) {
    for (const n of names) this._set.delete(n);
  }
  contains(name) {
    return this._set.has(name);
  }
  toggle(name, force) {
    if (force === undefined) {
      if (this._set.has(name)) {
        this._set.delete(name);
        return false;
      }
      this._set.add(name);
      return true;
    }
    if (force) {
      this._set.add(name);
      return true;
    }
    this._set.delete(name);
    return false;
  }
}

class FakeElement {
  constructor(tag, id = "", docRef = null) {
    this.tagName = tag.toUpperCase();
    this.id = id;
    this._doc = docRef;
    this.classList = new FakeClassList();
    this.attributes = new Map();
    this.hidden = false;
    this.tabIndex = 0;
    this.textContent = "";
    this.value = "";
    this.checked = false;
    this.disabled = false;
    this.dataset = {};
    this.children = [];
    this.listeners = new Map();
  }
  get className() {
    return Array.from(this.classList._set).join(" ");
  }
  set className(val) {
    this.classList._set = new Set(String(val || "").split(/\s+/).filter(Boolean));
  }
  get firstChild() {
    return this.children[0] || null;
  }
  setAttribute(name, val) {
    this.attributes.set(name, String(val));
  }
  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }
  focus() {
    if (this._doc) {
      this._doc.activeElement = this;
    }
  }
  appendChild(child) {
    this.children.push(child);
    return child;
  }
  removeChild(child) {
    const idx = this.children.indexOf(child);
    if (idx !== -1) this.children.splice(idx, 1);
    return child;
  }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  dispatch(type, eventObj = {}) {
    const handlers = this.listeners.get(type) || [];
    for (const fn of handlers) {
      fn(eventObj);
    }
  }
  collectText() {
    let out = this.textContent || "";
    for (const child of this.children) {
      out += child.collectText ? child.collectText() : child.textContent || "";
    }
    return out;
  }
  querySelectorAll(selector) {
    if (selector === ".agent-card") {
      return this.children.filter((c) => c.className.includes("agent-card"));
    }
    return [];
  }
}

function createFakeDom() {
  const byId = new Map();
  const doc = {
    body: null,
    activeElement: null,
    byId,
    taskFilterBtns: [],
    prFilterBtns: [],
    getElementById(id) {
      return byId.get(id) || null;
    },
    createElement(tag) {
      return new FakeElement(tag, "", doc);
    },
    createTextNode(text) {
      return { nodeType: 3, textContent: String(text) };
    },
    querySelectorAll(selector) {
      if (selector === "[data-task-filter]") return doc.taskFilterBtns;
      if (selector === "[data-pr-filter]") return doc.prFilterBtns;
      return [];
    },
  };
  doc.body = new FakeElement("body", "", doc);

  const ids = [
    ["meta-line", "div"],
    ["auth-section", "section"],
    ["auth-form", "form"],
    ["repo-input", "input"],
    ["token-input", "input"],
    ["remember-session", "input"],
    ["connect-btn", "button"],
    ["refresh-btn", "button"],
    ["auth-toggle-btn", "button"],
    ["disconnect-btn", "button"],
    ["theme-btn", "button"],
    ["status-banner", "div"],
    ["scope-banner", "div"],
    ["dashboard-content", "div"],
    ["tab-list", "div"],
    ["tab-overview", "button"],
    ["tab-tasks", "button"],
    ["tab-prs", "button"],
    ["tab-agents", "button"],
    ["tab-chat", "button"],
    ["badge-overview", "span"],
    ["badge-tasks", "span"],
    ["badge-prs", "span"],
    ["badge-agents", "span"],
    ["badge-chat", "span"],
    ["panel-overview", "div"],
    ["panel-tasks", "div"],
    ["panel-prs", "div"],
    ["panel-agents", "div"],
    ["panel-chat", "div"],
    ["kpi-btn-decisions", "button"],
    ["kpi-btn-progress", "button"],
    ["kpi-btn-waiting", "button"],
    ["kpi-btn-prs", "button"],
    ["kpi-btn-agents", "button"],
    ["kpi-decisions", "span"],
    ["kpi-progress", "span"],
    ["kpi-waiting", "span"],
    ["kpi-prs", "span"],
    ["kpi-agents", "span"],
    ["decisions-heading", "h2"],
    ["decisions-list", "div"],
    ["overview-budget-summary", "div"],
    ["overview-progress-list", "div"],
    ["jump-agents-btn", "button"],
    ["jump-tasks-btn", "button"],
    ["tasks-heading", "h2"],
    ["task-search", "input"],
    ["tasks-empty-search", "div"],
    ["tasks-group-progress", "div"],
    ["tasks-group-waiting", "div"],
    ["tasks-group-done", "div"],
    ["progress-body", "tbody"],
    ["waiting-body", "tbody"],
    ["done-body", "tbody"],
    ["prs-heading", "h2"],
    ["prs-container", "div"],
    ["agents-heading", "h2"],
    ["status-filter", "select"],
    ["agents-pool-meta", "div"],
    ["agent-grid", "div"],
    ["agents-empty-filter", "p"],
    ["chat-heading", "h2"],
    ["chat-room-select", "select"],
    ["chat-sender-filter", "select"],
    ["chat-search", "input"],
    ["chat-meta", "div"],
    ["chat-messages", "div"],
    ["chat-empty", "p"],
  ];

  for (const [id, tag] of ids) {
    const node = new FakeElement(tag, id, doc);
    byId.set(id, node);
  }

  for (const key of ["all", "in_progress", "waiting", "done"]) {
    const btn = new FakeElement("button", `tf-${key}`, doc);
    btn.dataset.taskFilter = key;
    doc.taskFilterBtns.push(btn);
  }
  for (const key of ["all", "open", "draft"]) {
    const btn = new FakeElement("button", `pf-${key}`, doc);
    btn.dataset.prFilter = key;
    doc.prFilterBtns.push(btn);
  }

  byId.get("repo-input").value = "org-a/repo-a";
  byId.get("status-filter").value = "all";
  byId.get("chat-room-select").value = "all";
  byId.get("chat-sender-filter").value = "all";
  for (const hiddenId of [
    "refresh-btn",
    "auth-toggle-btn",
    "disconnect-btn",
    "status-banner",
    "scope-banner",
    "dashboard-content",
    "panel-tasks",
    "panel-prs",
    "panel-agents",
    "panel-chat",
    "tasks-empty-search",
    "agents-empty-filter",
    "chat-empty",
  ]) {
    const el = byId.get(hiddenId);
    el.classList.add("hidden");
    el.hidden = true;
  }

  return doc;
}

function createFakeStorage() {
  const map = new Map();
  return {
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
    removeItem(k) {
      map.delete(k);
    },
    _map: map,
  };
}

function b64(text) {
  return Buffer.from(text, "utf-8").toString("base64");
}

function okResponse(payload, headersMap = {}) {
  return {
    ok: true,
    status: 200,
    headers: {
      get(name) {
        return headersMap[name] ?? null;
      },
    },
    async json() {
      return payload;
    },
  };
}

function errorResponse(status) {
  return {
    ok: false,
    status,
    headers: {
      get() {
        return null;
      },
    },
    async json() {
      return { message: "error" };
    },
  };
}

const CLEAN_STATUS = `# 현황
## 진행 중
| 작업 | 기준 PR / 이슈 | 대표 담당자 | 상태 | 산출물 경로 | 비고 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 작업Alpha | PR #2 | agent-a | 진행 | docs/a.md | 핵심 기능 |

## 대기 중
| 작업 | 기준 PR / 이슈 | 예정 담당자 | 우선순위 | 비고 |
| :--- | :--- | :--- | :--- | :--- |
| 대기Beta | - | agent-b | 높음 | 후속 예정 |

## 최근 완료
| 완료일 | 작업 | 담당 | 결과 경로 |
| :--- | :--- | :--- | :--- |
| 2026-12-12 | 완료Gamma | agent-a | PR #1 |

## 결정 필요
| 안건 | 배경 | 결정할 내용 |
| :--- | :--- | :--- |
| 배포 승인 | 검토 완료 | 병합 여부 |
`;

const CLEAN_MATRIX = `# 매트릭스
## 에이전트 매트릭스
| 논리 역할 | 실제 실행 이름 | 전용 폴더 | 호출 수단 | 예산 풀 (독립 여부) | 읽기·쓰기 가능 범위 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| alpha | alpha-cloud | agents/a/ | 채널 | \`pool-a\` (독립) | 확인됨 |
| beta | beta-local (로컬) | agents/b/ | 채널 | \`pool-b\` (독립) | 확인됨 |
`;

const CLEAN_BUDGET = JSON.stringify({
  schema_version: 1,
  pools: {
    "pool-a": {
      agent: "alpha-cloud",
      window_5h: "주의",
      window_weekly: "정상",
      evidence: "단기 주의",
      checked_at: "2026-12-12",
      provider_reset_at: null,
    },
    "pool-b": {
      agent: "beta-local",
      window_5h: "미확인",
      window_weekly: "미확인",
      evidence: "계측 불가",
      checked_at: "2026-12-12",
      provider_reset_at: null,
    },
  },
});

const SAMPLE_OPEN_PRS = [
  {
    number: 2,
    title: "정상 작업 PR",
    head: { ref: "feat/work" },
    draft: false,
    html_url: "https://github.com/org-a/repo-a/pull/2",
  },
  {
    number: 3,
    title: "초안 작업 PR",
    head: { ref: "feat/draft" },
    draft: true,
    html_url: "https://github.com/org-a/repo-a/pull/3",
  },
  {
    number: 1,
    title: "[DO NOT MERGE] 전용 수신함",
    head: { ref: "dot-inbox" },
    draft: false,
    html_url: "https://github.com/org-a/repo-a/pull/1",
  },
];

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeStandardFetch(opts = {}) {
  let count = 0;
  const fn = async (url) => {
    count += 1;
    if (url.endsWith("contents/STATUS.md")) {
      return okResponse({ content: b64(opts.statusMd ?? CLEAN_STATUS) });
    }
    if (url.endsWith("contents/docs/ops/agent-matrix.md")) {
      return okResponse({ content: b64(opts.matrixMd ?? CLEAN_MATRIX) });
    }
    if (url.endsWith("contents/docs/ops/budget-state.json")) {
      return okResponse({ content: b64(opts.budgetRaw ?? CLEAN_BUDGET) });
    }
    if (url.endsWith("commits/main")) {
      return okResponse({ sha: "1111111aaaaaaa" });
    }
    if (url.includes("pulls?state=open")) {
      if (opts.prsErrorStatus) {
        return errorResponse(opts.prsErrorStatus);
      }
      return okResponse(
        opts.openPrs ?? SAMPLE_OPEN_PRS,
        opts.prsTruncated ? { Link: '<https://api.github.com/x?page=2>; rel="next"' } : {}
      );
    }
    if (url.endsWith("pulls/1")) {
      return okResponse(SAMPLE_OPEN_PRS[2]);
    }
    if (url.endsWith("contents/docs/ops/dotroom-feed.json")) {
      if (opts.chatSnapshotRaw !== undefined) {
        return okResponse({ content: b64(opts.chatSnapshotRaw) });
      }
      return errorResponse(404);
    }
    if (url.includes("/comments?per_page=100")) {
      if (opts.chatCommentsErrorStatus) {
        return errorResponse(opts.chatCommentsErrorStatus);
      }
      if (typeof opts.bridgeCommentsHandler === "function") {
        return opts.bridgeCommentsHandler(url);
      }
      return okResponse(
        opts.bridgeComments ?? [],
        opts.chatTruncated ? { Link: '<https://api.github.com/x?page=2>; rel="next"' } : {}
      );
    }
    throw new Error(`unexpected url ${url}`);
  };
  return { fn, getCount: () => count };
}

test("P1 regression: disconnect during in-flight refresh aborts old fetch, sends no extra PR request, clears all panels, and restores focus", async () => {
  const dom = createFakeDom();
  const storage = createFakeStorage();
  const deferreds = [];
  const signals = [];
  const urls = [];
  let wave = 1;

  const fetchFn = async (url, init) => {
    urls.push(url);
    signals.push(init.signal);
    if (wave === 2) {
      const d = createDeferred();
      deferreds.push({ url, d });
      return d.promise;
    }
    return makeStandardFetch().fn(url);
  };

  const app = App.initDashboardApp({
    doc: dom,
    core: Core,
    fetchFn,
    storage,
    AbortControllerCtor: AbortController,
  });

  // 1. Initial connect succeeds and collapses auth form
  dom.byId.get("token-input").value = "synthetic-token-1";
  dom.byId.get("remember-session").checked = true;
  dom.byId.get("auth-form").dispatch("submit", { preventDefault() {} });
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(dom.byId.get("dashboard-content").hidden, false);
  assert.equal(dom.byId.get("auth-section").hidden, true);

  // Switch to hidden tab content check: populate search query in tasks tab
  app.setActiveTab("tasks");
  dom.byId.get("task-search").value = "Alpha";

  // 2. Trigger refresh whose 4 initial fetches stay in-flight
  wave = 2;
  const urlsBeforeRefresh = urls.length;
  dom.byId.get("refresh-btn").dispatch("click");
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(deferreds.length, 4);

  // 3. Click disconnect BEFORE wave 2 resolves
  dom.byId.get("disconnect-btn").dispatch("click");
  assert.equal(app.getActiveToken(), "");
  assert.equal(app.getModel(), null);
  assert.equal(storage.getItem(App.SESSION_TOKEN_KEY), null);
  assert.equal(dom.byId.get("dashboard-content").hidden, true);
  assert.equal(dom.byId.get("auth-section").hidden, false);
  assert.equal(dom.byId.get("task-search").value, "");
  assert.equal(dom.activeElement, dom.byId.get("token-input"));

  // Every panel's DOM (including previously hidden ones) must be emptied
  assert.equal(dom.byId.get("decisions-list").children.length, 0);
  assert.equal(dom.byId.get("progress-body").children.length, 0);
  assert.equal(dom.byId.get("prs-container").children.length, 0);
  assert.equal(dom.byId.get("agent-grid").children.length, 0);

  for (const sig of signals.slice(urlsBeforeRefresh)) {
    assert.equal(sig.aborted, true);
  }

  // 4. Late resolution of wave 2 must not trigger PR fetch or re-render ANY tab
  for (const { url, d } of deferreds) {
    d.resolve(await makeStandardFetch().fn(url));
  }
  await new Promise((r) => setTimeout(r, 30));

  const wave2Urls = urls.slice(urlsBeforeRefresh);
  assert.equal(wave2Urls.some((u) => u.includes("pulls")), false);
  assert.equal(dom.byId.get("dashboard-content").hidden, true);
  assert.equal(dom.byId.get("decisions-list").children.length, 0);
  assert.equal(dom.byId.get("progress-body").children.length, 0);
  assert.equal(dom.byId.get("agent-grid").children.length, 0);
  assert.match(dom.byId.get("status-banner").textContent, /토큰을 삭제했습니다/);
});

test("P2 regression: disconnect button is available during loading, after HTTP 401, and after refresh failure hides stale data", async () => {
  const dom = createFakeDom();
  const storage = createFakeStorage();
  let mode = "401";
  const pending = createDeferred();

  const fetchFn = async (url) => {
    if (mode === "401") return pending.promise;
    if (mode === "ok") return makeStandardFetch().fn(url);
    return errorResponse(500);
  };

  const app = App.initDashboardApp({
    doc: dom,
    core: Core,
    fetchFn,
    storage,
    AbortControllerCtor: AbortController,
  });

  // First connect with bad token
  dom.byId.get("token-input").value = "bad-token-401";
  dom.byId.get("remember-session").checked = true;
  dom.byId.get("auth-form").dispatch("submit", { preventDefault() {} });
  assert.equal(dom.byId.get("disconnect-btn").hidden, false);

  pending.resolve(errorResponse(401));
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(dom.byId.get("dashboard-content").hidden, true);
  assert.equal(dom.byId.get("auth-section").hidden, false);
  assert.equal(dom.byId.get("disconnect-btn").hidden, false);

  // Re-auth with valid token succeeds
  mode = "ok";
  dom.byId.get("token-input").value = "good-token";
  dom.byId.get("auth-form").dispatch("submit", { preventDefault() {} });
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(dom.byId.get("dashboard-content").hidden, false);
  assert.equal(dom.byId.get("auth-section").hidden, true);

  // Refresh failure must hide stale data and expand auth section (not present stale data as fresh)
  mode = "500";
  dom.byId.get("refresh-btn").dispatch("click");
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(dom.byId.get("dashboard-content").hidden, true);
  assert.equal(app.getModel(), null);
  assert.equal(dom.byId.get("auth-section").hidden, false);
  assert.equal(dom.byId.get("disconnect-btn").hidden, false);

  dom.byId.get("disconnect-btn").dispatch("click");
  assert.equal(storage.getItem(App.SESSION_TOKEN_KEY), null);
  assert.equal(dom.byId.get("disconnect-btn").hidden, true);
});

test("P2 regression: sensitive-leak block clears all panels and keeps disconnect button available", async () => {
  const dom = createFakeDom();
  const storage = createFakeStorage();
  const leakedEmail = ["leak.user", "@", "example.invalid"].join("");
  const leakedStatus = CLEAN_STATUS.replace("작업Alpha", leakedEmail);
  const { fn } = makeStandardFetch({ statusMd: leakedStatus });

  App.initDashboardApp({
    doc: dom,
    core: Core,
    fetchFn: fn,
    storage,
    AbortControllerCtor: AbortController,
  });

  dom.byId.get("token-input").value = "synthetic-token-leak";
  dom.byId.get("remember-session").checked = true;
  dom.byId.get("auth-form").dispatch("submit", { preventDefault() {} });
  await new Promise((r) => setTimeout(r, 25));

  assert.equal(dom.byId.get("dashboard-content").hidden, true);
  assert.equal(dom.byId.get("auth-section").hidden, false);
  assert.match(dom.byId.get("status-banner").textContent, /보안 차단/);
  assert.equal(dom.byId.get("disconnect-btn").hidden, false);

  dom.byId.get("disconnect-btn").dispatch("click");
  assert.equal(storage.getItem(App.SESSION_TOKEN_KEY), null);
  assert.equal(dom.byId.get("disconnect-btn").hidden, true);
});

test("UX & accessibility: 5-tab keyboard/click navigation, KPI focus jumps, auth toggle, search/filter, and zero re-fetch", async () => {
  const dom = createFakeDom();
  const storage = createFakeStorage();
  const mock = makeStandardFetch();

  const app = App.initDashboardApp({
    doc: dom,
    core: Core,
    fetchFn: mock.fn,
    storage,
    AbortControllerCtor: AbortController,
  });

  dom.byId.get("token-input").value = "synthetic-ux-token";
  dom.byId.get("auth-form").dispatch("submit", { preventDefault() {} });
  await new Promise((r) => setTimeout(r, 25));

  const fetchCountAfterLoad = mock.getCount();

  // Auth auto-collapsed, toggle button re-opens & focuses token input
  assert.equal(dom.byId.get("auth-section").hidden, true);
  assert.equal(dom.byId.get("auth-toggle-btn").getAttribute("aria-expanded"), "false");
  dom.byId.get("auth-toggle-btn").dispatch("click");
  assert.equal(dom.byId.get("auth-section").hidden, false);
  assert.equal(dom.byId.get("auth-toggle-btn").getAttribute("aria-expanded"), "true");
  assert.equal(dom.activeElement, dom.byId.get("token-input"));

  // Badges reflect dynamic model counts (agents = 2, not hardcoded 7)
  assert.equal(dom.byId.get("badge-overview").textContent, "1");
  assert.equal(dom.byId.get("badge-tasks").textContent, "1");
  assert.equal(dom.byId.get("badge-prs").textContent, "2");
  assert.equal(dom.byId.get("badge-agents").textContent, "2");

  // Overview budget summary honestly displays 미확인 count and 주의 highlight
  const budgetSummaryText = dom.byId.get("overview-budget-summary").collectText();
  assert.match(budgetSummaryText, /미확인 1개/);
  assert.match(budgetSummaryText, /주의 1개/);
  assert.match(budgetSummaryText, /실행 주체 2개 중 1개는 예산 상태가 미확인/);

  // Keyboard navigation on tablist: ArrowRight -> tasks, End -> agents, Home -> overview
  dom.byId.get("tab-list").dispatch("keydown", { key: "ArrowRight", preventDefault() {} });
  assert.equal(app.getActiveTab(), "tasks");
  assert.equal(dom.byId.get("tab-tasks").getAttribute("aria-selected"), "true");
  assert.equal(dom.byId.get("tab-tasks").tabIndex, 0);
  assert.equal(dom.byId.get("tab-overview").tabIndex, -1);
  assert.equal(dom.byId.get("panel-tasks").hidden, false);
  assert.equal(dom.byId.get("panel-overview").hidden, true);
  assert.equal(dom.activeElement, dom.byId.get("tab-tasks"));

  dom.byId.get("tab-list").dispatch("keydown", { key: "End", preventDefault() {} });
  assert.equal(app.getActiveTab(), "chat");
  assert.equal(dom.byId.get("panel-chat").hidden, false);

  dom.byId.get("tab-list").dispatch("keydown", { key: "ArrowLeft", preventDefault() {} });
  assert.equal(app.getActiveTab(), "agents");
  assert.equal(dom.byId.get("panel-agents").hidden, false);

  dom.byId.get("tab-list").dispatch("keydown", { key: "Home", preventDefault() {} });
  assert.equal(app.getActiveTab(), "overview");

  // KPI button jumps to tasks(waiting) and moves focus to destination heading
  dom.byId.get("kpi-btn-waiting").dispatch("click");
  assert.equal(app.getActiveTab(), "tasks");
  assert.equal(dom.activeElement, dom.byId.get("tasks-heading"));
  assert.equal(dom.byId.get("tasks-group-waiting").hidden, false);
  assert.equal(dom.byId.get("tasks-group-progress").hidden, true);

  // Task search matches & empty-result state
  dom.taskFilterBtns[0].dispatch("click"); // all
  dom.byId.get("task-search").value = "존재하지않는검색어";
  dom.byId.get("task-search").dispatch("input");
  assert.equal(dom.byId.get("tasks-empty-search").hidden, false);

  dom.byId.get("task-search").value = "Alpha";
  dom.byId.get("task-search").dispatch("input");
  assert.equal(dom.byId.get("tasks-empty-search").hidden, true);
  assert.match(dom.byId.get("progress-body").collectText(), /작업Alpha/);

  // PR subfilter (Draft only)
  dom.byId.get("kpi-btn-prs").dispatch("click");
  assert.equal(app.getActiveTab(), "prs");
  assert.equal(dom.activeElement, dom.byId.get("prs-heading"));
  dom.prFilterBtns[2].dispatch("click"); // draft
  assert.match(dom.byId.get("prs-container").collectText(), /초안 작업 PR/);
  assert.doesNotMatch(dom.byId.get("prs-container").collectText(), /정상 작업 PR/);

  // Tab switching, KPI jumps, search & filters must trigger ZERO extra API calls
  assert.equal(mock.getCount(), fetchCountAfterLoad);
});

test("PR badge preserves incompleteness on error (미조회) and truncation (N+)", async () => {
  // 1. PR fetch error -> badge shows 미조회
  const domErr = createFakeDom();
  App.initDashboardApp({
    doc: domErr,
    core: Core,
    fetchFn: makeStandardFetch({ prsErrorStatus: 403 }).fn,
    storage: createFakeStorage(),
    AbortControllerCtor: AbortController,
  });
  domErr.byId.get("token-input").value = "tok-err";
  domErr.byId.get("auth-form").dispatch("submit", { preventDefault() {} });
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(domErr.byId.get("badge-prs").textContent, "미조회");

  // 2. PR truncated -> badge shows 2+
  const domTrunc = createFakeDom();
  App.initDashboardApp({
    doc: domTrunc,
    core: Core,
    fetchFn: makeStandardFetch({ prsTruncated: true }).fn,
    storage: createFakeStorage(),
    AbortControllerCtor: AbortController,
  });
  domTrunc.byId.get("token-input").value = "tok-trunc";
  domTrunc.byId.get("auth-form").dispatch("submit", { preventDefault() {} });
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(domTrunc.byId.get("badge-prs").textContent, "2+");
});

test("P2 regression: browser auto-init survives SecurityError on sessionStorage getter and supports memory-only auth", async () => {
  const dom = createFakeDom();
  const rootDir = path.resolve(__dirname, "..");
  const coreSrc = fs.readFileSync(path.join(rootDir, "dashboard-core.js"), "utf8");
  const appSrc = fs.readFileSync(path.join(rootDir, "dashboard.js"), "utf8");
  const { fn } = makeStandardFetch();

  const sandbox = {
    document: dom,
    fetch: fn,
    AbortController,
    URL,
    TextDecoder,
    atob: (s) => Buffer.from(s, "base64").toString("binary"),
    Date,
    Promise,
    JSON,
    Set,
    Array,
    Error,
    SyntaxError,
    encodeURIComponent,
  };
  sandbox.globalThis = sandbox;
  sandbox.window = sandbox;
  Object.defineProperty(sandbox, "sessionStorage", {
    enumerable: true,
    get() {
      const err = new Error("The operation is insecure.");
      err.name = "SecurityError";
      throw err;
    },
  });

  const ctx = vm.createContext(sandbox);
  assert.doesNotThrow(() => {
    vm.runInContext(coreSrc, ctx, { filename: "dashboard-core.js" });
    vm.runInContext(appSrc, ctx, { filename: "dashboard.js" });
  });

  dom.byId.get("token-input").value = "synthetic-memory-token";
  dom.byId.get("remember-session").checked = false;
  dom.byId.get("auth-form").dispatch("submit", { preventDefault() {} });
  await new Promise((r) => setTimeout(r, 25));

  assert.equal(dom.byId.get("dashboard-content").hidden, false);
  assert.equal(dom.byId.get("auth-section").hidden, true);
  assert.equal(dom.byId.get("disconnect-btn").hidden, false);

  dom.byId.get("disconnect-btn").dispatch("click");
  assert.equal(dom.byId.get("dashboard-content").hidden, true);
  assert.equal(dom.byId.get("auth-section").hidden, false);
  assert.equal(dom.byId.get("disconnect-btn").hidden, true);
});

test("Chat tab renders DotRoom bridge PR + snapshot, filters in memory, blocks sensitive leaks, and clears on disconnect", async () => {
  const dom = createFakeDom();
  const bridgePr = {
    number: 13,
    title: "[브릿지] Muse 검증 방 메시지 중계 전용 PR",
    head: { ref: "muse/dotroom-bridge-inbox" },
    draft: false,
    html_url: "https://github.com/org-a/repo-a/pull/13",
  };
  const mock = makeStandardFetch({
    openPrs: [...SAMPLE_OPEN_PRS, bridgePr],
    bridgeComments: [
      {
        id: 201,
        created_at: "2026-12-14T01:00:00Z",
        html_url: "https://github.com/org-a/repo-a/pull/13#issuecomment-201",
        body: '<!-- dotroom:v1 {"id":"m1","room":"Muse 검증","from":"dot","to":["pickle"],"turn":1} -->\n[dot] 피클 연결 확인합니다.',
      },
      {
        id: 202,
        created_at: "2026-12-14T01:02:00Z",
        html_url: "https://github.com/org-a/repo-a/pull/13#issuecomment-202",
        body: "봉투 없는 일반 코멘트",
      },
    ],
    chatSnapshotRaw: JSON.stringify({
      schema_version: 1,
      updated_at: "2026-12-14T01:05:00Z",
      rooms: [
        {
          id: "direct-main",
          name: "운영 직접 방",
          mode: "direct",
          messages: [
            { id: 10, from: "pickle", body: "피클 응답입니다.", time: "2026-12-14T01:03:00Z", turn: 2 },
          ],
        },
      ],
    }),
  });

  const app = App.initDashboardApp({
    doc: dom,
    core: Core,
    fetchFn: mock.fn,
    storage: createFakeStorage(),
    AbortControllerCtor: AbortController,
  });

  dom.byId.get("token-input").value = "synthetic-chat-token";
  dom.byId.get("auth-form").dispatch("submit", { preventDefault() {} });
  await new Promise((r) => setTimeout(r, 25));

  const fetchCountAfterLoad = mock.getCount();
  assert.equal(dom.byId.get("badge-chat").textContent, "2");
  dom.byId.get("tab-chat").dispatch("click");
  assert.equal(app.getActiveTab(), "chat");
  assert.equal(dom.byId.get("panel-chat").hidden, false);

  const initialChatText = dom.byId.get("chat-messages").collectText();
  assert.match(initialChatText, /피클 연결 확인합니다/);
  assert.match(initialChatText, /피클 응답입니다/);
  assert.doesNotMatch(initialChatText, /봉투 없는 일반 코멘트/);

  // Filter by sender=pickle
  dom.byId.get("chat-sender-filter").value = "pickle";
  dom.byId.get("chat-sender-filter").dispatch("change");
  assert.match(dom.byId.get("chat-messages").collectText(), /피클 응답입니다/);
  assert.doesNotMatch(dom.byId.get("chat-messages").collectText(), /피클 연결 확인합니다/);

  // Search with no match -> shows empty state, zero extra fetches
  dom.byId.get("chat-search").value = "없는채팅검색어";
  dom.byId.get("chat-search").dispatch("input");
  assert.equal(dom.byId.get("chat-empty").hidden, false);
  assert.equal(mock.getCount(), fetchCountAfterLoad);

  // Disconnect clears chat DOM and search input
  dom.byId.get("disconnect-btn").dispatch("click");
  assert.equal(dom.byId.get("chat-messages").children.length, 0);
  assert.equal(dom.byId.get("chat-search").value, "");

  // Sensitive leak inside bridge chat comment blocks entire render
  const domLeak = createFakeDom();
  const synthEmail = ["chat.leak", "@", "example.invalid"].join("");
  App.initDashboardApp({
    doc: domLeak,
    core: Core,
    fetchFn: makeStandardFetch({
      openPrs: [...SAMPLE_OPEN_PRS, bridgePr],
      bridgeComments: [
        {
          id: 301,
          created_at: "2026-12-14T02:00:00Z",
          body: `<!-- dotroom:v1 {"id":"m9","room":"Muse 검증","from":"dot"} -->\n문의: ${synthEmail}`,
        },
      ],
    }).fn,
    storage: createFakeStorage(),
    AbortControllerCtor: AbortController,
  });
  domLeak.byId.get("token-input").value = "synthetic-leak-token";
  domLeak.byId.get("auth-form").dispatch("submit", { preventDefault() {} });
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(domLeak.byId.get("dashboard-content").hidden, true);
  assert.equal(domLeak.byId.get("chat-messages").children.length, 0);
  assert.match(domLeak.byId.get("status-banner").textContent, /보안 차단/);
});

test("P1 regression: Unicode-escaped sensitive strings in snapshot body and envelope room are blocked after JSON.parse", async () => {
  const bridgePr = {
    number: 13,
    title: "[브릿지] Muse 검증 방 메시지 중계 전용 PR",
    head: { ref: "muse/dotroom-bridge-inbox" },
    draft: false,
    html_url: "https://github.com/org-a/repo-a/pull/13",
  };
  const escapedEmail = ["leak.user", "\\u0040", "example.invalid"].join("");

  // 1. Snapshot body containing Unicode-escaped email
  const domSnap = createFakeDom();
  const snapRaw = `{"schema_version":1,"rooms":[{"id":"r1","name":"방","messages":[{"id":1,"from":"dot","body":"연락처 ${escapedEmail}","time":"2026-12-14T03:00:00Z"}]}]}`;
  assert.equal(Core.findSensitiveLeak(snapRaw), null);
  App.initDashboardApp({
    doc: domSnap,
    core: Core,
    fetchFn: makeStandardFetch({ chatSnapshotRaw: snapRaw }).fn,
    storage: createFakeStorage(),
    AbortControllerCtor: AbortController,
  });
  domSnap.byId.get("token-input").value = "tok-snap-unicode";
  domSnap.byId.get("auth-form").dispatch("submit", { preventDefault() {} });
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(domSnap.byId.get("dashboard-content").hidden, true);
  assert.equal(domSnap.byId.get("chat-messages").children.length, 0);
  assert.match(domSnap.byId.get("status-banner").textContent, /보안 차단/);

  // 2. Bridge envelope room containing Unicode-escaped email
  const domEnv = createFakeDom();
  const envComment = `<!-- dotroom:v1 {"id":"m1","room":"방 ${escapedEmail}","from":"dot"} -->\n정상 본문`;
  assert.equal(Core.findSensitiveLeak(envComment), null);
  App.initDashboardApp({
    doc: domEnv,
    core: Core,
    fetchFn: makeStandardFetch({
      openPrs: [...SAMPLE_OPEN_PRS, bridgePr],
      bridgeComments: [{ id: 501, created_at: "2026-12-14T03:00:00Z", body: envComment }],
    }).fn,
    storage: createFakeStorage(),
    AbortControllerCtor: AbortController,
  });
  domEnv.byId.get("token-input").value = "tok-env-unicode";
  domEnv.byId.get("auth-form").dispatch("submit", { preventDefault() {} });
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(domEnv.byId.get("dashboard-content").hidden, true);
  assert.equal(domEnv.byId.get("chat-messages").children.length, 0);
  assert.match(domEnv.byId.get("status-banner").textContent, /보안 차단/);
});

test("P2 regression: chat fetches latest comment pages beyond 100 and marks 5-PR bridge cap truncation", async () => {
  const bridgePr = {
    number: 13,
    title: "[브릿지] Muse 검증 방 메시지 중계 전용 PR",
    head: { ref: "muse/dotroom-bridge-inbox" },
    draft: false,
    html_url: "https://github.com/org-a/repo-a/pull/13",
  };
  const requestedPages = [];
  const dom = createFakeDom();
  App.initDashboardApp({
    doc: dom,
    core: Core,
    fetchFn: makeStandardFetch({
      openPrs: [...SAMPLE_OPEN_PRS, bridgePr],
      bridgeCommentsHandler(url) {
        const m = url.match(/[?&]page=(\d+)/);
        const page = m ? Number(m[1]) : 1;
        requestedPages.push(page);
        if (page === 1) {
          return okResponse(
            [
              {
                id: 1,
                created_at: "2026-12-14T00:01:00Z",
                body: '<!-- dotroom:v1 {"id":"old-1","room":"Muse 검증","from":"dot"} -->\n오래된 1페이지 메시지',
              },
            ],
            {
              Link: '<https://api.github.com/x?per_page=100&page=2>; rel="next", <https://api.github.com/x?per_page=100&page=3>; rel="last"',
            }
          );
        }
        if (page === 2) {
          return okResponse([
            {
              id: 101,
              created_at: "2026-12-14T01:01:00Z",
              body: '<!-- dotroom:v1 {"id":"mid-101","room":"Muse 검증","from":"muse"} -->\n101번째 이후 메시지',
            },
          ]);
        }
        return okResponse([
          {
            id: 205,
            created_at: "2026-12-14T02:05:00Z",
            body: '<!-- dotroom:v1 {"id":"latest-205","room":"Muse 검증","from":"pickle"} -->\n최신 3페이지 메시지',
          },
        ]);
      },
    }).fn,
    storage: createFakeStorage(),
    AbortControllerCtor: AbortController,
  });

  dom.byId.get("token-input").value = "tok-paged";
  dom.byId.get("auth-form").dispatch("submit", { preventDefault() {} });
  await new Promise((r) => setTimeout(r, 25));

  assert.deepEqual(requestedPages, [1, 2, 3]);
  const chatText = dom.byId.get("chat-messages").collectText();
  assert.match(chatText, /101번째 이후 메시지/);
  assert.match(chatText, /최신 3페이지 메시지/);
  assert.doesNotMatch(chatText, /오래된 1페이지 메시지/);
  assert.equal(dom.byId.get("badge-chat").textContent, "2+");
  assert.match(dom.byId.get("chat-meta").textContent, /최신 구간 일부 조회/);

  // 6 open bridge PRs -> caps at 5 and marks truncation
  const sixPrs = Array.from({ length: 6 }, (_, i) => ({
    number: 30 + i,
    title: `[브릿지] 방 ${i + 1}`,
    head: { ref: `muse/dotroom-bridge-inbox-${i + 1}` },
    draft: false,
    html_url: `https://github.com/org-a/repo-a/pull/${30 + i}`,
  }));
  const fetchedPrComments = [];
  const domCap = createFakeDom();
  App.initDashboardApp({
    doc: domCap,
    core: Core,
    fetchFn: makeStandardFetch({
      openPrs: [...SAMPLE_OPEN_PRS, ...sixPrs],
      bridgeCommentsHandler(url) {
        fetchedPrComments.push(url);
        return okResponse([
          {
            id: fetchedPrComments.length,
            created_at: "2026-12-14T02:00:00Z",
            body: `<!-- dotroom:v1 {"id":"c-${fetchedPrComments.length}","room":"방","from":"dot"} -->\n메시지 ${fetchedPrComments.length}`,
          },
        ]);
      },
    }).fn,
    storage: createFakeStorage(),
    AbortControllerCtor: AbortController,
  });
  domCap.byId.get("token-input").value = "tok-cap";
  domCap.byId.get("auth-form").dispatch("submit", { preventDefault() {} });
  await new Promise((r) => setTimeout(r, 25));

  assert.equal(fetchedPrComments.length, 5);
  assert.equal(domCap.byId.get("badge-chat").textContent, "5+");
  assert.match(domCap.byId.get("chat-meta").textContent, /브릿지 PR 상한\(5건\) 초과/);
});

test("Meeting room display: renders signed bridge comments, meeting status/minutes, and blocks Unicode leaks in minutes", async () => {
  const bridgePr = {
    number: 42,
    title: "[브릿지] 공동 회의실 중계 전용 PR",
    head: { ref: "feat/dotroom-bridge-inbox-meeting" },
    draft: false,
    html_url: "https://github.com/org-a/repo-a/pull/42",
  };
  const validSig = "B".repeat(86);
  const signedComment = {
    id: 701,
    created_at: "2026-12-14T05:20:00Z",
    html_url: "https://github.com/org-a/repo-a/pull/42#issuecomment-701",
    body: `<!-- dotroom:sign:v1 ${validSig} -->\n<!-- dotroom:v1 {"id":"sig-1","room":"공동 회의실","from":"pickle","to":["owner"]} -->\n[pickle] 서명된 피클 보고`,
  };
  const meetingSnap = {
    schema_version: 1,
    updated_at: "2026-12-14T05:25:00Z",
    rooms: [
      {
        id: "mtg1234567890abc",
        name: "공동 회의실",
        mode: "meeting",
        meeting: {
          mode: "user_led",
          status: "running",
          current_round: 0,
          max_rounds: 2,
          used_calls: 2,
          max_calls: 9,
          pending_dispatches: 0,
          speak_order: ["dot", "muse", "pickle"],
          call_budget_note: "호출 횟수 상한 기준",
        },
        minutes: {
          decisions: [{ kind: "decision", actor: "owner", author: "나", content: "방장 확정 안건", status: "approved", approved_by: "owner" }],
          proposals: [{ kind: "proposal", actor: "muse", author: "Muse", content: "Muse 제안 초안", status: "proposed" }],
        },
        minutes_total: 56,
        minutes_truncated: true,
        messages: [{ id: 1, from: "owner", body: "@all 회의 시작", time: "2026-12-14T05:15:00Z", turn: 1 }],
      },
    ],
  };

  const dom = createFakeDom();
  App.initDashboardApp({
    doc: dom,
    core: Core,
    fetchFn: makeStandardFetch({
      openPrs: [...SAMPLE_OPEN_PRS, bridgePr],
      bridgeComments: [signedComment],
      chatSnapshotRaw: JSON.stringify(meetingSnap),
    }).fn,
    storage: createFakeStorage(),
    AbortControllerCtor: AbortController,
  });
  dom.byId.get("token-input").value = "tok-meeting";
  dom.byId.get("auth-form").dispatch("submit", { preventDefault() {} });
  await new Promise((r) => setTimeout(r, 25));

  const chatText = dom.byId.get("chat-messages").collectText();
  assert.match(chatText, /서명 헤더\(브라우저 미검증\)/);
  assert.doesNotMatch(chatText, /서명됨/);
  assert.match(chatText, /서명된 피클 보고/);
  assert.match(chatText, /회의 현황/);
  assert.match(chatText, /일부 회의록이 생략되었습니다 \(전체 56건, 최신 확정 결정 우선 표시\)/);
  assert.match(chatText, /방장 확정 결정 \[승인\]/);
  assert.match(chatText, /AI 제안 \[제안\]/);
  assert.match(chatText, /호출 2\/9/);

  // Unicode-escaped email inside meeting minutes must be blocked after JSON.parse
  const escapedEmail = ["min.leak", "\\u0040", "example.invalid"].join("");
  const leakSnapRaw = `{"schema_version":1,"rooms":[{"id":"m1","name":"공동 회의실","mode":"meeting","minutes":{"decisions":[{"kind":"decision","actor":"owner","author":"나","content":"연락 ${escapedEmail}","status":"approved"}]},"messages":[]}]}`;
  assert.equal(Core.findSensitiveLeak(leakSnapRaw), null);

  const domLeak = createFakeDom();
  App.initDashboardApp({
    doc: domLeak,
    core: Core,
    fetchFn: makeStandardFetch({ chatSnapshotRaw: leakSnapRaw }).fn,
    storage: createFakeStorage(),
    AbortControllerCtor: AbortController,
  });
  domLeak.byId.get("token-input").value = "tok-min-leak";
  domLeak.byId.get("auth-form").dispatch("submit", { preventDefault() {} });
  await new Promise((r) => setTimeout(r, 25));

  assert.equal(domLeak.byId.get("dashboard-content").hidden, true);
  assert.equal(domLeak.byId.get("chat-messages").children.length, 0);
  assert.match(domLeak.byId.get("status-banner").textContent, /보안 차단/);

  // P2 regression: bulk meeting snapshot rooms_truncated=true surfaces total rooms and partial indicator
  const truncSnap = {
    schema_version: 1,
    updated_at: "2026-12-14T06:20:00Z",
    rooms_total: 21,
    rooms_truncated: true,
    rooms: Array.from({ length: 20 }, (_, i) => ({
      id: `mtg-r-${i + 1}`,
      name: `주제방 ${i + 1}`,
      mode: "meeting",
      messages: i === 0 ? [{ id: 1, from: "owner", body: "첫 주제방", time: "2026-12-14T06:15:00Z", turn: 1 }] : [],
    })),
  };
  const domTrunc = createFakeDom();
  App.initDashboardApp({
    doc: domTrunc,
    core: Core,
    fetchFn: makeStandardFetch({ chatSnapshotRaw: JSON.stringify(truncSnap) }).fn,
    storage: createFakeStorage(),
    AbortControllerCtor: AbortController,
  });
  domTrunc.byId.get("token-input").value = "tok-room-trunc";
  domTrunc.byId.get("auth-form").dispatch("submit", { preventDefault() {} });
  await new Promise((r) => setTimeout(r, 25));

  assert.equal(domTrunc.byId.get("badge-chat").textContent, "1+");
  assert.match(domTrunc.byId.get("chat-meta").textContent, /스냅샷 방 상한 초과\(전체 21개 중 일부 조회\)/);
  assert.match(domTrunc.byId.get("chat-room-select").children[0].textContent, /전체 방 \(20 \/ 전체 21\)/);
});

function createStudioDom() {
  const doc = createFakeDom();
  const studioIds = [
    ["control-mode-badge", "span"],
    ["chat-control-bar", "div"],
    ["chat-control-summary", "div"],
    ["chat-control-pat-note", "div"],
    ["chat-quick-keygen-btn", "button"],
    ["chat-quick-copy-pubkey-btn", "button"],
    ["chat-open-control-btn", "button"],
    ["control-auth-details", "details"],
    ["control-pr-input", "input"],
    ["control-key-id-input", "input"],
    ["control-author-id-input", "input"],
    ["control-ack-pubkey-input", "input"],
    ["control-secret-input", "input"],
    ["remember-device-key", "input"],
    ["generate-control-key-btn", "button"],
    ["enable-control-btn", "button"],
    ["disable-control-btn", "button"],
    ["delete-saved-key-btn", "button"],
    ["generated-key-box", "div"],
    ["generated-key-status", "div"],
    ["copy-generated-key-btn", "button"],
    ["clear-generated-key-btn", "button"],
    ["new-room-toggle-btn", "button"],
    ["chat-room-pills", "div"],
    ["new-room-panel", "div"],
    ["new-room-close-btn", "button"],
    ["new-room-name", "input"],
    ["new-room-mode", "select"],
    ["new-room-ai-limits", "div"],
    ["new-room-rounds", "input"],
    ["new-room-calls", "input"],
    ["new-room-targets", "div"],
    ["new-room-mode-note", "div"],
    ["new-room-text", "textarea"],
    ["new-room-preview", "div"],
    ["new-room-submit-btn", "button"],
    ["new-room-copy-btn", "button"],
    ["meeting-composer", "div"],
    ["composer-room-label", "h3"],
    ["composer-room-hint", "div"],
    ["composer-targets", "div"],
    ["composer-text", "textarea"],
    ["composer-send-btn", "button"],
    ["composer-copy-btn", "button"],
    ["decision-details", "details"],
    ["decision-content-input", "input"],
    ["decision-confirm-chk", "input"],
    ["decision-submit-btn", "button"],
    ["decision-copy-btn", "button"],
    ["command-feedback", "div"],
    ["command-status-list", "div"],
  ];
  for (const [id, tag] of studioIds) {
    doc.byId.set(id, new FakeElement(tag, id, doc));
  }

  const newRoomTargetsEl = doc.byId.get("new-room-targets");
  const newRoomBtns = ["all", "muse", "pickle", "dot"].map((t) => {
    const b = new FakeElement("button", `nrt-${t}`, doc);
    b.dataset.target = t;
    return b;
  });
  newRoomTargetsEl.querySelectorAll = (sel) => (sel === "[data-target]" ? newRoomBtns : []);

  const composerTargetsEl = doc.byId.get("composer-targets");
  const composerBtns = ["all", "muse", "pickle", "dot"].map((t) => {
    const b = new FakeElement("button", `ct-${t}`, doc);
    b.dataset.target = t;
    return b;
  });
  composerTargetsEl.querySelectorAll = (sel) => (sel === "[data-target]" ? composerBtns : []);

  const meetingComposerEl = doc.byId.get("meeting-composer");
  const actionBtns = ["start", "pause", "resume", "stop"].map((act) => {
    const b = new FakeElement("button", `ma-${act}`, doc);
    b.dataset.meetingAction = act;
    return b;
  });
  meetingComposerEl.querySelectorAll = (sel) => (sel === "[data-meeting-action]" ? actionBtns : []);

  doc.byId.get("control-key-id-input").value = "k1";
  doc.byId.get("new-room-mode").value = "user_led";
  doc.byId.get("new-room-rounds").value = "2";
  doc.byId.get("new-room-calls").value = "6";
  for (const hid of [
    "disable-control-btn",
    "new-room-panel",
    "new-room-ai-limits",
    "command-feedback",
    "command-status-list",
  ]) {
    const n = doc.byId.get(hid);
    n.classList.add("hidden");
    n.hidden = true;
  }
  doc._newRoomBtns = newRoomBtns;
  doc._composerBtns = composerBtns;
  doc._actionBtns = actionBtns;
  return doc;
}

test("Control Mode security & UX: non-extractable CryptoKey, sessionStorage purge, HMAC parity, honest 접수/실행/뷰어실패 states", async () => {
  const { createHmac } = await import("node:crypto");
  const dom = createStudioDom();
  const storage = createFakeStorage();
  const postedComments = [];
  let controlAckComments = [];

  const meetingSnap = {
    schema_version: 1,
    updated_at: "2026-12-14T08:00:00Z",
    rooms: [
      {
        id: "direct-room-1234",
        name: "dot 직접 연결",
        mode: "direct",
        messages: [{ id: 1, from: "owner", body: "직접 방 대화", time: "2026-12-14T07:00:00Z" }],
      },
      {
        id: "w0A0VxKHVtqT4_e0",
        name: "주제방: 공통 회의실",
        mode: "meeting",
        meeting: { mode: "user_led", status: "running", generation: 3, current_round: 1, max_rounds: 2, used_calls: 1, max_calls: 6 },
        messages: [{ id: 2, from: "owner", body: "공통 안건", time: "2026-12-14T07:30:00Z" }],
      },
    ],
  };

  const baseFetch = makeStandardFetch({ chatSnapshotRaw: JSON.stringify(meetingSnap) }).fn;
  const fetchFn = async (url, opts = {}) => {
    if (url === "https://api.github.com/user") {
      return okResponse({ id: 987654, login: "owner-test" });
    }
    if (url.endsWith("/issues/26/comments") && opts.method === "POST") {
      const payload = JSON.parse(opts.body);
      postedComments.push(payload.body);
      return okResponse({ id: 500 + postedComments.length, body: payload.body });
    }
    if (url.includes("/issues/26/comments")) {
      return okResponse(controlAckComments);
    }
    return baseFetch(url, opts);
  };

  let importExtractableArg = null;
  const realCrypto = globalThis.crypto;
  const spyCrypto = {
    getRandomValues: (arr) => realCrypto.getRandomValues(arr),
    subtle: {
      importKey: async (fmt, keyData, alg, extractable, usages) => {
        importExtractableArg = extractable;
        return realCrypto.subtle.importKey(fmt, keyData, alg, extractable, usages);
      },
      sign: (...args) => realCrypto.subtle.sign(...args),
      verify: (...args) => realCrypto.subtle.verify(...args),
    },
  };

  const app = App.initDashboardApp({
    doc: dom,
    core: Core,
    fetchFn,
    storage,
    AbortControllerCtor: AbortController,
    cryptoObj: spyCrypto,
    nowFn: () => 1797236000000,
  });

  // Connect first with rememberSession checked so sessionStorage has a token.
  dom.byId.get("token-input").value = "tok-write-mem";
  dom.byId.get("remember-session").checked = true;
  dom.byId.get("auth-form").dispatch("submit", { preventDefault() {} });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(storage.getItem(App.SESSION_TOKEN_KEY), "tok-write-mem");

  // Reject PR #13 and PR #1
  dom.byId.get("control-pr-input").value = "13";
  dom.byId.get("control-secret-input").value = "S".repeat(40);
  assert.equal(await app.enableControlMode(), false);
  assert.match(dom.byId.get("status-banner").textContent, /PR #1·#13/);

  // Enable Control Mode on PR #26
  const secret = "owner-super-secret-control-key-0123456789";
  dom.byId.get("control-pr-input").value = "26";
  dom.byId.get("control-key-id-input").value = "k2";
  dom.byId.get("control-secret-input").value = secret;
  assert.equal(await app.enableControlMode(), true);

  // Verify non-extractable key, immediate secret wipe, and sessionStorage purge + lock
  assert.equal(importExtractableArg, false);
  assert.equal(dom.byId.get("control-secret-input").value, "");
  assert.equal(storage.getItem(App.SESSION_TOKEN_KEY), null);
  assert.equal(dom.byId.get("remember-session").checked, false);
  assert.equal(dom.byId.get("remember-session").disabled, true);
  assert.equal(app.getControlState().authorId, 987654);
  assert.match(dom.byId.get("control-mode-badge").textContent, /제어 모드 · PR #26/);

  // Open + 새 회의방, switch to ai_discussion -> pickle disabled & preview shows caps
  dom.byId.get("new-room-toggle-btn").dispatch("click");
  assert.equal(dom.byId.get("new-room-panel").hidden, false);
  dom.byId.get("new-room-name").value = "주제방: 대시보드 UX";
  dom.byId.get("new-room-mode").value = "ai_discussion";
  dom.byId.get("new-room-mode").dispatch("change");
  dom.byId.get("new-room-rounds").value = "3";
  dom.byId.get("new-room-calls").value = "8";
  dom.byId.get("new-room-text").value = "우선 개선안을 정리해줘";
  dom.byId.get("new-room-text").dispatch("input");

  const pickleChip = dom._newRoomBtns.find((b) => b.dataset.target === "pickle");
  assert.equal(pickleChip.disabled, true);
  assert.match(dom.byId.get("new-room-preview").textContent, /주제방: 대시보드 UX/);
  assert.match(dom.byId.get("new-room-preview").textContent, /최대 3라운드 · 호출 8회/);

  // Submit new room -> verify Node HMAC-SHA256 byte-for-byte parity & honest 접수됨 status
  dom.byId.get("new-room-submit-btn").dispatch("click");
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(postedComments.length, 1);
  const envMatch = postedComments[0].match(/^<!-- dotroom:cmd:v1 (\{[\s\S]*?\}) -->/);
  assert.ok(envMatch);
  const env = JSON.parse(envMatch[1]);
  assert.equal(env.op, "create_topic_room");
  assert.deepEqual(env.args.speak_order, ["dot", "muse"]);
  assert.equal(env.keyId, "k2");

  // Independently verify HMAC-SHA256 using Node crypto matching server command-worker.mjs
  const expectedSigningInput = Core.buildCommandSigningInput({
    repo: "org-a/repo-a",
    pr: 26,
    keyId: "k2",
    authorId: 987654,
    id: env.id,
    ts: env.ts,
    op: env.op,
    args: env.args,
  });
  const expectedSig = createHmac("sha256", Buffer.from(secret, "utf8"))
    .update(expectedSigningInput, "utf8")
    .digest("base64url");
  assert.equal(env.sig, expectedSig);

  // Honest UX: POST 201 shows 접수됨, NOT 실행 완료
  assert.match(dom.byId.get("command-feedback").textContent, /접수됨/);
  assert.match(dom.byId.get("command-feedback").textContent, /아직 실행 완료가 아니며/);
  assert.match(dom.byId.get("command-status-list").collectText(), /접수됨 \(실행 대기\)/);

  // P2 regression: unsigned or forged ack comments from any author MUST be ignored!
  const forgedBadSig = "Z".repeat(43);
  controlAckComments = [
    {
      id: 899,
      user: { login: "attacker", id: 1 },
      body: `<!-- dotroom:cmd-ack:v1 {"id":"${env.id}","op":"create_topic_room","roomId":"fake123456789012","status":"executed","summary":"미서명 위조 완료","ts":1797236004000,"v":1} -->\n[제어 결과]`,
    },
    {
      id: 900,
      user: { login: "owner-test", id: 987654 },
      body: `<!-- dotroom:cmd-ack:v1 {"id":"${env.id}","keyId":"k2","op":"create_topic_room","roomId":"fake123456789012","sig":"${forgedBadSig}","status":"executed","summary":"잘못된 서명 위조","ts":1797236004500,"v":1} -->\n[제어 결과]`,
    },
  ];
  await app.loadDashboard();
  const afterForgedText = dom.byId.get("command-status-list").collectText();
  assert.match(afterForgedText, /접수됨 \(실행 대기\)/);
  assert.doesNotMatch(afterForgedText, /실행 완료/);
  assert.doesNotMatch(afterForgedText, /fake123456789012/);

  // Refresh with cryptographically signed ack receipt (executed_feed_failed) -> honest separation displayed
  const ackTs = 1797236005000;
  const ackInput = Core.buildAckSigningInput({
    repo: "org-a/repo-a",
    pr: 26,
    keyId: "k2",
    id: env.id,
    op: "create_topic_room",
    status: "executed_feed_failed",
    roomId: "newroom123456789",
    summary: "뷰어 갱신 실패",
    ts: ackTs,
  });
  const validAckSig = createHmac("sha256", Buffer.from(secret, "utf8"))
    .update(ackInput, "utf8")
    .digest("base64url");
  controlAckComments = [
    {
      id: 901,
      body: `<!-- dotroom:cmd-ack:v1 {"id":"${env.id}","keyId":"k2","op":"create_topic_room","roomId":"newroom123456789","sig":"${validAckSig}","status":"executed_feed_failed","summary":"뷰어 갱신 실패","ts":${ackTs},"v":1} -->\n[제어 결과]`,
    },
  ];
  await app.loadDashboard();
  const statusText = dom.byId.get("command-status-list").collectText();
  assert.match(statusText, /실행 완료·뷰어 갱신 실패/);
  assert.match(statusText, /newroom123456789/);
});

test("Meeting Studio guards: room pills, direct room protection, decision confirm, pre-send leak block, copy notice, and disconnect abort/wipe", async () => {
  const dom = createStudioDom();
  const storage = createFakeStorage();
  const copied = [];
  const posted = [];
  let holdPostSignal = null;
  let resolveSlowPost = null;

  const meetingSnap = {
    schema_version: 1,
    updated_at: "2026-12-14T08:00:00Z",
    rooms: [
      {
        id: "direct-room-1234",
        name: "dot 직접 연결",
        mode: "direct",
        messages: [{ id: 1, from: "owner", body: "직접 방", time: "2026-12-14T07:00:00Z" }],
      },
      {
        id: "w0A0VxKHVtqT4_e0",
        name: "주제방: 공통 회의실",
        mode: "meeting",
        meeting: { mode: "user_led", status: "running", generation: 5, current_round: 1, max_rounds: 2, used_calls: 1, max_calls: 6 },
        messages: [{ id: 2, from: "owner", body: "공통 안건", time: "2026-12-14T07:30:00Z" }],
      },
    ],
  };

  const baseFetch = makeStandardFetch({ chatSnapshotRaw: JSON.stringify(meetingSnap) }).fn;
  let slowMode = false;
  const fetchFn = async (url, opts = {}) => {
    if (url.endsWith("/issues/26/comments") && opts.method === "POST") {
      if (slowMode) {
        holdPostSignal = opts.signal;
        return new Promise((resolve) => {
          resolveSlowPost = () => resolve(okResponse({ id: 777 }));
        });
      }
      posted.push(JSON.parse(opts.body).body);
      return okResponse({ id: 700 + posted.length });
    }
    if (url.includes("/issues/26/comments")) {
      return okResponse([]);
    }
    return baseFetch(url, opts);
  };

  const app = App.initDashboardApp({
    doc: dom,
    core: Core,
    fetchFn,
    storage,
    AbortControllerCtor: AbortController,
    cryptoObj: globalThis.crypto,
    clipboard: {
      writeText: async (txt) => {
        copied.push(txt);
      },
    },
  });

  dom.byId.get("token-input").value = "tok-studio";
  dom.byId.get("auth-form").dispatch("submit", { preventDefault() {} });
  await new Promise((r) => setTimeout(r, 30));

  // Room pills rendered: 전체 방 + direct + meeting
  const pills = dom.byId.get("chat-room-pills").children;
  assert.equal(pills.length, 3);

  // Select direct room pill -> composer send & quick controls MUST be disabled
  pills[1].dispatch("click");
  assert.equal(dom.byId.get("composer-send-btn").disabled, true);
  assert.equal(dom._actionBtns[0].disabled, true);
  assert.match(dom.byId.get("composer-room-hint").textContent, /보호 대상/);

  // Copy fallback in Read-only mode -> clearly indicates 자동 실행되지 않음
  dom.byId.get("composer-text").value = "우선순위를 정리해줘";
  dom.byId.get("composer-copy-btn").dispatch("click");
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(copied.length, 1);
  assert.match(dom.byId.get("command-feedback").textContent, /복사됨 \(자동 실행되지 않음\)/);

  // Enable Control Mode & select meeting room pill
  dom.byId.get("control-pr-input").value = "26";
  dom.byId.get("control-author-id-input").value = "55555";
  dom.byId.get("control-secret-input").value = "K".repeat(40);
  assert.equal(await app.enableControlMode(), true);
  pills[2].dispatch("click");
  assert.equal(dom.byId.get("composer-send-btn").disabled, false);

  // Pre-send sensitive leak blocks POST completely (0 network calls)
  dom.byId.get("composer-text").value = "문의는 leak@example.com 으로 주세요";
  dom.byId.get("composer-send-btn").dispatch("click");
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(posted.length, 0);
  assert.match(dom.byId.get("command-feedback").textContent, /보안 차단/);

  // Decision submit blocked unless confirmation checkbox is checked
  dom.byId.get("decision-content-input").value = "최종 스키마 확정";
  dom.byId.get("decision-confirm-chk").checked = false;
  dom.byId.get("decision-submit-btn").dispatch("click");
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(posted.length, 0);
  assert.match(dom.byId.get("command-feedback").textContent, /확인란/);

  // Check confirmation -> sends meeting_add_minute with approved:true
  dom.byId.get("decision-confirm-chk").checked = true;
  dom.byId.get("decision-submit-btn").dispatch("click");
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(posted.length, 1);
  const decEnv = JSON.parse(posted[0].match(/^<!-- dotroom:cmd:v1 (\{[\s\S]*?\}) -->/)[1]);
  assert.equal(decEnv.op, "meeting_add_minute");
  assert.equal(decEnv.args.kind, "decision");
  assert.equal(decEnv.args.approved, true);

  // Quick control button includes expected_generation: 5
  const pauseBtn = dom._actionBtns.find((b) => b.dataset.meetingAction === "pause");
  pauseBtn.dispatch("click");
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(posted.length, 2);
  const ctrlEnv = JSON.parse(posted[1].match(/^<!-- dotroom:cmd:v1 (\{[\s\S]*?\}) -->/)[1]);
  assert.equal(ctrlEnv.op, "meeting_control");
  assert.equal(ctrlEnv.args.action, "pause");
  assert.equal(ctrlEnv.args.expected_generation, 5);

  // Disconnect during in-flight POST on hidden tab -> aborts POST & wipes all studio inputs/DOM
  slowMode = true;
  dom.byId.get("composer-text").value = "지연 전송 테스트";
  dom.byId.get("new-room-name").value = "숨김 탭 임시 방";
  dom.byId.get("composer-send-btn").dispatch("click");
  await new Promise((r) => setTimeout(r, 15));
  assert.ok(holdPostSignal);

  app.setActiveTab("overview");
  dom.byId.get("disconnect-btn").dispatch("click");
  assert.equal(holdPostSignal.aborted, true);
  if (resolveSlowPost) resolveSlowPost();
  await new Promise((r) => setTimeout(r, 25));

  assert.equal(app.getControlState().enabled, false);
  assert.equal(app.getControlState().hasCryptoKey, false);
  assert.equal(app.getRecentCommands().length, 0);
  assert.equal(dom.byId.get("composer-text").value, "");
  assert.equal(dom.byId.get("new-room-name").value, "");
  assert.equal(dom.byId.get("chat-room-pills").children.length, 0);
  assert.equal(dom.byId.get("command-status-list").children.length, 0);
});

test("P2 regression: double-click submit locks in-flight POST without abort/duplicate ID, and uncertain failure checks remote before retry", async () => {
  const dom = createStudioDom();
  const storage = createFakeStorage();
  const remoteComments = [];
  let postCallCount = 0;
  let firstSignal = null;
  let releaseFirstPost = null;
  let failPostAfterSave = false;
  let failNextRemoteList = false;

  const baseFetch = makeStandardFetch({}).fn;
  const fetchFn = async (url, opts = {}) => {
    if (url.endsWith("/issues/26/comments") && opts.method === "POST") {
      postCallCount += 1;
      const body = JSON.parse(opts.body).body;
      if (postCallCount === 1) {
        firstSignal = opts.signal;
        return new Promise((resolve) => {
          releaseFirstPost = () => {
            remoteComments.push({ id: 1001, body });
            resolve(okResponse({ id: 1001, body }));
          };
        });
      }
      if (failPostAfterSave) {
        failPostAfterSave = false;
        // GitHub saved the comment, then response dropped!
        remoteComments.push({ id: 1002, body });
        throw new Error("network timeout after GitHub save");
      }
      remoteComments.push({ id: 1000 + postCallCount, body });
      return okResponse({ id: 1000 + postCallCount, body });
    }
    if (url.includes("/issues/26/comments")) {
      if (failNextRemoteList) {
        failNextRemoteList = false;
        throw new Error("temporary network blip during check");
      }
      return okResponse(remoteComments.slice());
    }
    return baseFetch(url, opts);
  };

  const app = App.initDashboardApp({
    doc: dom,
    core: Core,
    fetchFn,
    storage,
    AbortControllerCtor: AbortController,
    cryptoObj: globalThis.crypto,
  });

  dom.byId.get("token-input").value = "tok-dedupe";
  dom.byId.get("auth-form").dispatch("submit", { preventDefault() {} });
  await new Promise((r) => setTimeout(r, 25));

  dom.byId.get("control-pr-input").value = "26";
  dom.byId.get("control-author-id-input").value = "55501";
  dom.byId.get("control-secret-input").value = "D".repeat(40);
  assert.equal(await app.enableControlMode(), true);

  // 1) Rapid double-click while first POST is in-flight: NEVER abort, NEVER mint a 2nd POST!
  dom.byId.get("new-room-toggle-btn").dispatch("click");
  dom.byId.get("new-room-name").value = "주제방: 중복방지 테스트";
  dom.byId.get("new-room-submit-btn").dispatch("click");
  await new Promise((r) => setTimeout(r, 15));

  assert.equal(postCallCount, 1);
  assert.equal(dom.byId.get("new-room-submit-btn").disabled, true);
  assert.match(dom.byId.get("command-status-list").collectText(), /전송 중/);

  // Second and third clicks during in-flight POST must be blocked without aborting #1
  dom.byId.get("new-room-submit-btn").dispatch("click");
  dom.byId.get("new-room-submit-btn").dispatch("click");
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(firstSignal.aborted, false);
  assert.equal(postCallCount, 1);

  releaseFirstPost();
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(postCallCount, 1);
  assert.equal(dom.byId.get("new-room-submit-btn").disabled, false);
  assert.match(dom.byId.get("command-status-list").collectText(), /접수됨 \(실행 대기\)/);

  // 2) Uncertain POST failure after GitHub already saved comment + immediate check fails ->
  // retrying the same room checks remote with SAME ID and sends 0 duplicate POSTs!
  failPostAfterSave = true;
  failNextRemoteList = true;
  dom.byId.get("new-room-toggle-btn").dispatch("click");
  dom.byId.get("new-room-name").value = "주제방: 불확실 응답 복구";
  dom.byId.get("new-room-submit-btn").dispatch("click");
  await new Promise((r) => setTimeout(r, 30));

  assert.equal(postCallCount, 2);
  assert.match(dom.byId.get("command-status-list").collectText(), /결과 불확실/);
  const uncertainCmdId = app.getRecentCommands()[0].id;

  // Retry clicking submit with the same draft -> checks remote first, sees uncertainCmdId on GitHub, 0 extra POST!
  dom.byId.get("new-room-submit-btn").dispatch("click");
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(postCallCount, 2);
  const resolvedCmd = app.getRecentCommands().find((c) => c.id === uncertainCmdId);
  assert.equal(resolvedCmd.status, "accepted");
  assert.match(dom.byId.get("command-feedback").textContent, /이미 접수된 것을 확인해 중복 게시를 막았습니다/);
});

test("Asymmetric ECDSA P-256 device key: zero-secret auto-generation, public-key-only copy, IndexedDB auto-restore, server ack pubkey verify, and permanent delete", async () => {
  const { createPublicKey, verify: nodeVerify, sign: nodeSign, generateKeyPairSync } = await import("node:crypto");
  const dom = createStudioDom();
  const storage = createFakeStorage();
  const copied = [];
  const posted = [];
  let controlComments = [];

  // Simulated IndexedDB keyStore (stores structured-cloned non-extractable CryptoKey)
  let storedRecord = null;
  let failNextRemove = false;
  const fakeKeyStore = {
    async load() {
      return storedRecord;
    },
    async save(rec) {
      storedRecord = rec;
    },
    async remove() {
      if (failNextRemove) {
        failNextRemove = false;
        throw new Error("IndexedDB delete failed");
      }
      storedRecord = null;
    },
  };

  // Server-only ECDSA P-256 ack keypair (representing Muse VM)
  const serverAckKp = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const serverAckPubSpki = serverAckKp.publicKey
    .export({ format: "der", type: "spki" })
    .toString("base64url");

  const baseFetch = makeStandardFetch({}).fn;
  const fetchFn = async (url, opts = {}) => {
    if (url === "https://api.github.com/user") {
      return okResponse({ id: 55501, login: "dykim1004" });
    }
    if (url.endsWith("/issues/27/comments") && opts.method === "POST") {
      const body = JSON.parse(opts.body).body;
      posted.push(body);
      controlComments.push({ id: 300 + posted.length, body });
      return okResponse({ id: 300 + posted.length, body });
    }
    if (url.includes("/issues/27/comments")) {
      return okResponse(controlComments.slice());
    }
    return baseFetch(url, opts);
  };

  const app = App.initDashboardApp({
    doc: dom,
    core: Core,
    fetchFn,
    storage,
    keyStore: fakeKeyStore,
    AbortControllerCtor: AbortController,
    cryptoObj: globalThis.crypto,
    clipboard: {
      writeText: async (t) => copied.push(t),
    },
    nowFn: () => 1797250000000,
  });

  // 1) Connect PAT (even with remember-session checked)
  dom.byId.get("token-input").value = "tok-p256";
  dom.byId.get("remember-session").checked = true;
  dom.byId.get("auth-form").dispatch("submit", { preventDefault() {} });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(storage.getItem(App.SESSION_TOKEN_KEY), "tok-p256");

  // 2) Auto-generate asymmetric ECDSA P-256 device key on PR #27 (ZERO secret typed!)
  dom.byId.get("control-pr-input").value = "27";
  dom.byId.get("control-key-id-input").value = "k1";
  dom.byId.get("control-ack-pubkey-input").value = serverAckPubSpki;
  dom.byId.get("remember-device-key").checked = true;
  assert.equal(await app.generateAndEnableControlKey(), true);

  // Verify non-extractable private key stored in keyStore, ZERO raw secret, sessionStorage purged
  assert.ok(storedRecord);
  assert.equal(storedRecord.type, "ecdsa-p256");
  assert.equal(storedRecord.cryptoKey.extractable, false);
  assert.equal("secret" in storedRecord, false);
  assert.equal(storage.getItem(App.SESSION_TOKEN_KEY), null);
  assert.equal(dom.byId.get("remember-session").disabled, true);
  assert.equal(dom.byId.get("generated-key-box").hidden, false);

  // Copy button copies ONLY the public key registration line for Muse
  assert.equal(await app.copyOneTimeGeneratedSecret(), true);
  assert.equal(copied.length, 1);
  assert.match(copied[0], /@Muse 대시보드 기기 공개키 등록해줘 \(PR #27, keyId: k1, type: ecdsa-p256, publicKey: [A-Za-z0-9_-]{122}\)/);
  const pubSpki = app.getControlState().publicKeySpki;
  assert.equal(pubSpki.length, 122);

  // 3) Submit new room -> Node verifies 86-char ECDSA P-256 signature with ONLY pubSpki!
  dom.byId.get("new-room-toggle-btn").dispatch("click");
  dom.byId.get("new-room-name").value = "주제방: 비대칭 무입력";
  dom.byId.get("new-room-submit-btn").dispatch("click");
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(posted.length, 1);
  const env = JSON.parse(posted[0].match(/^<!-- dotroom:cmd:v1 (\{[\s\S]*?\}) -->/)[1]);
  assert.equal(env.sig.length, 86);
  const signingInput = Core.buildCommandSigningInput({
    repo: "org-a/repo-a",
    pr: 27,
    keyId: "k1",
    authorId: 55501,
    id: env.id,
    ts: env.ts,
    op: env.op,
    args: env.args,
  });
  const nodePub = createPublicKey({ key: Buffer.from(pubSpki, "base64url"), format: "der", type: "spki" });
  assert.equal(
    nodeVerify("sha256", Buffer.from(signingInput, "utf8"), { key: nodePub, dsaEncoding: "ieee-p1363" }, Buffer.from(env.sig, "base64url")),
    true
  );

  // 4) Server-only ECDSA P-256 ack verified by browser; unsigned/wrong-key acks rejected!
  const badAckSig = "X".repeat(86);
  controlComments.push({
    id: 401,
    body: `<!-- dotroom:cmd-ack:v1 {"id":"${env.id}","keyId":"srv-ack-1","op":"create_topic_room","roomId":"fake000000000000","sig":"${badAckSig}","status":"executed","summary":"위조","ts":1797250001000,"v":1} -->\n위조`,
  });
  await app.loadDashboard();
  assert.doesNotMatch(dom.byId.get("command-status-list").collectText(), /실행 완료/);

  const ackTs = 1797250002000;
  const ackInput = Core.buildAckSigningInput({
    repo: "org-a/repo-a",
    pr: 27,
    keyId: "srv-ack-1",
    id: env.id,
    op: "create_topic_room",
    status: "executed",
    roomId: "realroom12345678",
    summary: "주제방 생성 완료",
    ts: ackTs,
  });
  const serverAckSig = nodeSign("sha256", Buffer.from(ackInput, "utf8"), {
    key: serverAckKp.privateKey,
    dsaEncoding: "ieee-p1363",
  }).toString("base64url");
  controlComments.push({
    id: 402,
    body: `<!-- dotroom:cmd-ack:v1 {"id":"${env.id}","keyId":"srv-ack-1","op":"create_topic_room","roomId":"realroom12345678","sig":"${serverAckSig}","status":"executed","summary":"주제방 생성 완료","ts":${ackTs},"v":1} -->\n완료`,
  });
  await app.loadDashboard();
  assert.match(dom.byId.get("command-status-list").collectText(), /실행 완료/);
  assert.match(dom.byId.get("command-status-list").collectText(), /realroom12345678/);

  // 5) Disconnect drops active in-memory key & wipes DOM, then reconnect auto-restores saved device key with ZERO key input!
  dom.byId.get("disconnect-btn").dispatch("click");
  assert.equal(app.getControlState().enabled, false);
  assert.equal(app.getControlState().hasCryptoKey, false);
  assert.equal(app.getControlState().hasSavedDeviceKey, true);

  dom.byId.get("token-input").value = "tok-p256-reconnect";
  dom.byId.get("auth-form").dispatch("submit", { preventDefault() {} });
  await new Promise((r) => setTimeout(r, 35));
  assert.equal(app.getControlState().enabled, true);
  assert.equal(app.getControlState().type, "ecdsa-p256");
  assert.equal(app.getControlState().pr, 27);
  assert.equal(app.getControlState().hasCryptoKey, true);
  assert.equal(app.getControlState().hasAckVerifyKey, true);

  // P2 #2 regression: restored device key also restores public key registration box & copy!
  assert.equal(dom.byId.get("generated-key-box").hidden, false);
  assert.equal(await app.copyOneTimeGeneratedSecret(), true);
  assert.equal(copied.length, 2);
  assert.equal(copied[1], copied[0]);

  // P2 #1 regression: IndexedDB delete failure reports error, disables memory control,
  // suppresses auto-restore on refresh/re-auth, and keeps retry button visible!
  failNextRemove = true;
  assert.equal(await app.deleteSavedDeviceKey(), false);
  assert.ok(storedRecord);
  assert.equal(app.getControlState().enabled, false);
  assert.equal(app.getControlState().hasCryptoKey, false);
  assert.equal(app.getControlState().hasSavedDeviceKey, true);
  assert.equal(dom.byId.get("delete-saved-key-btn").hidden, false);
  assert.match(dom.byId.get("status-banner").textContent, /삭제에 실패/);

  await app.loadDashboard();
  assert.equal(app.getControlState().enabled, false);
  assert.equal(app.getControlState().hasCryptoKey, false);

  // 6) Retry permanent delete succeeds -> removes key from IndexedDB & shows success
  assert.equal(await app.deleteSavedDeviceKey(), true);
  assert.equal(storedRecord, null);
  assert.equal(app.getControlState().enabled, false);
  assert.equal(app.getControlState().hasSavedDeviceKey, false);
  assert.match(dom.byId.get("status-banner").textContent, /영구 삭제/);
});

test("Friendly Chat Studio UX: always-visible control bar, 1-click keygen/copy shortcut, PR permission tip, and mutually exclusive new-room/composer panels", async () => {
  const dom = createStudioDom();
  const storage = createFakeStorage();
  const copied = [];

  // Simulate PAT without Pull requests permission (like PR 미조회)
  const baseFetch = makeStandardFetch({ prsErrorStatus: 403 }).fn;
  const fetchFn = async (url, opts = {}) => {
    if (url === "https://api.github.com/user") {
      return okResponse({ id: 55501, login: "dykim1004" });
    }
    return baseFetch(url, opts);
  };

  App.initDashboardApp({
    doc: dom,
    core: Core,
    fetchFn,
    storage,
    AbortControllerCtor: AbortController,
    cryptoObj: globalThis.crypto,
    clipboard: { writeText: async (t) => copied.push(t) },
  });

  dom.byId.get("token-input").value = "tok-readonly-contents";
  dom.byId.get("auth-form").dispatch("submit", { preventDefault() {} });
  await new Promise((r) => setTimeout(r, 30));

  // Control bar visible with PR fetch failure & Fine-grained PAT permission tip + 1-click keygen button
  assert.equal(dom.byId.get("chat-quick-keygen-btn").hidden, false);
  assert.equal(dom.byId.get("chat-control-pat-note").hidden, false);
  assert.match(
    dom.byId.get("chat-control-pat-note").textContent,
    /PR 조회 실패.*권한·네트워크·API 제한.*Issues: Read and write.*Pull requests: Read and write/
  );

  // Clicking '제어 설정 열기' expands auth section and opens control details accordion
  dom.byId.get("chat-open-control-btn").dispatch("click");
  assert.equal(dom.byId.get("auth-section").hidden, false);
  assert.equal(dom.byId.get("control-auth-details").open, true);

  // Clicking '+ 새 회의방 만들기' hides meeting-composer so two forms never stack
  dom.byId.get("new-room-toggle-btn").dispatch("click");
  assert.equal(dom.byId.get("new-room-panel").hidden, false);
  assert.equal(dom.byId.get("meeting-composer").hidden, true);
  dom.byId.get("new-room-close-btn").dispatch("click");
  assert.equal(dom.byId.get("new-room-panel").hidden, true);
  assert.equal(dom.byId.get("meeting-composer").hidden, false);

  // 1-click keygen right inside chat tab enables Control Mode & reveals inline public-key copy button
  dom.byId.get("control-pr-input").value = "27";
  dom.byId.get("chat-quick-keygen-btn").dispatch("click");
  await new Promise((r) => setTimeout(r, 35));
  assert.equal(dom.byId.get("chat-quick-keygen-btn").hidden, true);
  assert.equal(dom.byId.get("chat-quick-copy-pubkey-btn").hidden, false);
  assert.match(dom.byId.get("chat-control-summary").textContent, /제어 모드 활성 · PR #27/);

  dom.byId.get("chat-quick-copy-pubkey-btn").dispatch("click");
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(copied.length, 1);
  assert.match(copied[0], /@Muse 대시보드 기기 공개키 등록해줘/);
});

test("Bounded pending-command auto-refresh: polls while accepted, verifies ack on arrival and stops, preserves open settings panel, caps attempts, and cancels on disconnect", async () => {
  const { sign: nodeSign, generateKeyPairSync } = await import("node:crypto");
  const dom = createStudioDom();
  const storage = createFakeStorage();
  const serverAckKp = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const serverAckPubSpki = serverAckKp.publicKey
    .export({ format: "der", type: "spki" })
    .toString("base64url");

  let controlComments = [];
  let createdRoomInFeed = false;
  let scheduled = [];
  let nextTimerId = 1;
  const fakeSetTimeout = (fn, ms) => {
    const id = nextTimerId++;
    scheduled.push({ id, fn, ms, cleared: false });
    return id;
  };
  const fakeClearTimeout = (id) => {
    const item = scheduled.find((t) => t.id === id);
    if (item) item.cleared = true;
  };

  let fetchCount = 0;
  const baseFetch = makeStandardFetch({}).fn;
  const fetchFn = async (url, opts = {}) => {
    fetchCount += 1;
    if (url === "https://api.github.com/user") {
      return okResponse({ id: 55501, login: "dykim1004" });
    }
    if (url.endsWith("/issues/27/comments") && opts.method === "POST") {
      const body = JSON.parse(opts.body).body;
      controlComments.push({ id: 500 + controlComments.length, body });
      return okResponse({ id: 500 + controlComments.length, body });
    }
    if (url.includes("/issues/27/comments")) {
      return okResponse(controlComments.slice());
    }
    if (url.includes("contents/docs/ops/dotroom-feed.json") && createdRoomInFeed) {
      const snap = {
        schema_version: 1,
        updated_at: "2026-12-14T22:30:00+09:00",
        rooms_total: 1,
        rooms_truncated: false,
        rooms: [
          {
            id: "room1234567890ab",
            name: "주제방: 자동갱신",
            mode: "meeting",
            meeting: { room: "room1234567890ab", mode: "user_led", status: "running", generation: 1, used_calls: 0, max_calls: 9 },
            messages: [],
          },
        ],
      };
      return okResponse({ content: Buffer.from(JSON.stringify(snap), "utf8").toString("base64") });
    }
    return baseFetch(url, opts);
  };

  const app = App.initDashboardApp({
    doc: dom,
    core: Core,
    fetchFn,
    storage,
    AbortControllerCtor: AbortController,
    cryptoObj: globalThis.crypto,
    setTimeoutFn: fakeSetTimeout,
    clearTimeoutFn: fakeClearTimeout,
    pendingPollIntervalMs: 15000,
    pendingPollMaxAttempts: 2,
    nowFn: () => 1797255000000,
  });

  // Connect and enable asymmetric P-256 key (WITHOUT server ack pubkey initially)
  dom.byId.get("token-input").value = "tok-autopoll";
  dom.byId.get("auth-form").dispatch("submit", { preventDefault() {} });
  await new Promise((r) => setTimeout(r, 30));

  dom.byId.get("control-pr-input").value = "27";
  dom.byId.get("control-key-id-input").value = "k1";
  assert.equal(await app.generateAndEnableControlKey(), true);
  assert.equal(dom.byId.get("enable-control-btn").textContent, "서버 검증 공개키 저장");

  // Submit new room -> starts bounded auto-polling & shows missing ack pubkey hint
  dom.byId.get("new-room-toggle-btn").dispatch("click");
  dom.byId.get("new-room-name").value = "주제방: 자동갱신";
  dom.byId.get("new-room-submit-btn").dispatch("click");
  await new Promise((r) => setTimeout(r, 30));

  assert.equal(app.isPendingAutoPollActive(), true);
  assert.equal(scheduled.length, 1);
  assert.equal(scheduled[0].ms, 15000);
  const statusTxt1 = dom.byId.get("command-status-list").collectText();
  assert.match(statusTxt1, /자동 상태 확인 중/);
  assert.match(statusTxt1, /서버 결과 검증 공개키가 미입력/);

  const cmdId = app.getRecentCommands()[0].id;

  // User opens auth/control settings while auto-poll fires -> panel must stay open!
  dom.byId.get("chat-open-control-btn").dispatch("click");
  assert.equal(dom.byId.get("auth-section").hidden, false);

  // Fire poll #1 (still no ack yet) -> schedules poll #2 and preserves open settings panel
  scheduled[0].fn();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(dom.byId.get("auth-section").hidden, false);
  assert.equal(app.isPendingAutoPollActive(), true);
  assert.equal(scheduled.length, 2);

  // Fire poll #2 (maxAttempts=2 reached, still no ack) -> stops cleanly with exhausted notice!
  scheduled[1].fn();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(app.isPendingAutoPollActive(), false);
  assert.match(dom.byId.get("command-status-list").collectText(), /자동 상태 확인 종료/);

  // Now server posts signed executed ack, and user saves server ack pubkey -> triggers immediate refresh & flips to 실행 완료!
  const ackTs = 1797255005000;
  const ackInput = Core.buildAckSigningInput({
    repo: "org-a/repo-a",
    pr: 27,
    keyId: "ack-1",
    id: cmdId,
    op: "create_topic_room",
    status: "executed",
    roomId: "room1234567890ab",
    summary: "주제방 생성 완료",
    ts: ackTs,
  });
  const ackSig = nodeSign("sha256", Buffer.from(ackInput, "utf8"), {
    key: serverAckKp.privateKey,
    dsaEncoding: "ieee-p1363",
  }).toString("base64url");
  controlComments.push({
    id: 600,
    body: `<!-- dotroom:cmd-ack:v1 {"id":"${cmdId}","keyId":"ack-1","op":"create_topic_room","roomId":"room1234567890ab","sig":"${ackSig}","status":"executed","summary":"주제방 생성 완료","ts":${ackTs},"v":1} -->\n[제어 결과] executed`,
  });

  createdRoomInFeed = true;
  dom.byId.get("control-ack-pubkey-input").value = serverAckPubSpki;
  assert.equal(await app.enableControlMode(), true);
  await new Promise((r) => setTimeout(r, 35));
  assert.equal(app.isPendingAutoPollActive(), false);
  assert.match(dom.byId.get("command-status-list").collectText(), /실행 완료/);

  // Submit another command then disconnect -> active timer is cleared and stale callback causes zero extra fetches!
  dom.byId.get("new-room-toggle-btn").dispatch("click");
  dom.byId.get("new-room-name").value = "주제방: 해제테스트";
  dom.byId.get("new-room-submit-btn").dispatch("click");
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(app.isPendingAutoPollActive(), true);
  const lastTimer = scheduled[scheduled.length - 1];
  app.wipeTokenAndState("연결 해제", false);
  assert.equal(app.isPendingAutoPollActive(), false);
  assert.equal(lastTimer.cleared, true);
  const fetchesAfterDisconnect = fetchCount;
  lastTimer.fn();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(fetchCount, fetchesAfterDisconnect);
});

test("One-cue UX shortcuts: ?tab=chat direct entry, pre-filled server ack pubkey auto-load on restore, Enter/Ctrl+Enter submit, and auto-selecting newly created room", async () => {
  const { sign: nodeSign, generateKeyPairSync } = await import("node:crypto");
  const dom = createStudioDom();
  const storage = createFakeStorage();
  const serverAckKp = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const serverAckPubSpki = serverAckKp.publicKey
    .export({ format: "der", type: "spki" })
    .toString("base64url");

  // Simulate dashboard.html pre-filled server ack public key (no user copy-paste!)
  dom.byId.get("control-ack-pubkey-input").value = serverAckPubSpki;

  // Simulate already-saved IndexedDB ECDSA P-256 key WITHOUT ackPublicKeySpki saved inside record
  const kp = await globalThis.crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign", "verify"]
  );
  const pubSpki = Buffer.from(await globalThis.crypto.subtle.exportKey("spki", kp.publicKey)).toString("base64url");
  const fakeKeyStore = {
    async load() {
      return {
        type: "ecdsa-p256",
        repoSlug: "org-a/repo-a",
        pr: 27,
        keyId: "k1",
        authorId: 55501,
        cryptoKey: kp.privateKey,
        publicKeySpki: pubSpki,
        ackPublicKeySpki: null,
      };
    },
  };

  let controlComments = [];
  let posted = [];
  let createdRoomVisible = false;
  const baseFetch = makeStandardFetch({}).fn;
  const fetchFn = async (url, opts = {}) => {
    if (url === "https://api.github.com/user") {
      return okResponse({ id: 55501, login: "dykim1004" });
    }
    if (url.endsWith("/issues/27/comments") && opts.method === "POST") {
      const body = JSON.parse(opts.body).body;
      posted.push(body);
      controlComments.push({ id: 700 + posted.length, body });
      return okResponse({ id: 700 + posted.length, body });
    }
    if (url.includes("/issues/27/comments")) {
      return okResponse(controlComments.slice());
    }
    if (url.includes("contents/docs/ops/dotroom-feed.json") && createdRoomVisible) {
      const snap = {
        schema_version: 1,
        updated_at: "2026-12-14T22:30:00+09:00",
        rooms_total: 1,
        rooms_truncated: false,
        rooms: [
          {
            id: "newroom123456789",
            name: "주제방: 원큐테스트",
            mode: "meeting",
            meeting: { room: "newroom123456789", mode: "user_led", status: "running", generation: 1, used_calls: 0, max_calls: 9 },
            messages: [],
          },
        ],
      };
      return okResponse({ content: Buffer.from(JSON.stringify(snap), "utf8").toString("base64") });
    }
    return baseFetch(url, opts);
  };

  const app = App.initDashboardApp({
    doc: dom,
    core: Core,
    fetchFn,
    storage,
    keyStore: fakeKeyStore,
    AbortControllerCtor: AbortController,
    cryptoObj: globalThis.crypto,
    win: { location: { search: "?tab=chat" }, addEventListener() {} },
    nowFn: () => 1797256000000,
  });

  // Connect PAT -> immediately opens Chat tab AND auto-loads pre-filled server ack pubkey!
  dom.byId.get("token-input").value = "tok-onecue";
  dom.byId.get("auth-form").dispatch("submit", { preventDefault() {} });
  await new Promise((r) => setTimeout(r, 35));

  assert.equal(app.getActiveTab(), "chat");
  assert.equal(app.getControlState().enabled, true);
  assert.equal(app.getControlState().hasAckVerifyKey, true);

  // Press Enter in new-room-name -> submits immediately!
  dom.byId.get("new-room-toggle-btn").dispatch("click");
  dom.byId.get("new-room-name").value = "주제방: 원큐테스트";
  dom.byId.get("new-room-name").dispatch("keydown", { key: "Enter", preventDefault() {} });
  await new Promise((r) => setTimeout(r, 35));
  assert.equal(posted.length, 1);
  const cmdId = app.getRecentCommands()[0].id;

  // Server executes & posts signed ack + feed update -> refresh auto-selects newly created room!
  createdRoomVisible = true;
  const ackTs = 1797256005000;
  const ackInput = Core.buildAckSigningInput({
    repo: "org-a/repo-a",
    pr: 27,
    keyId: "ack-1",
    id: cmdId,
    op: "create_topic_room",
    status: "executed",
    roomId: "newroom123456789",
    summary: "주제방 생성 완료",
    ts: ackTs,
  });
  const ackSig = nodeSign("sha256", Buffer.from(ackInput, "utf8"), {
    key: serverAckKp.privateKey,
    dsaEncoding: "ieee-p1363",
  }).toString("base64url");
  controlComments.push({
    id: 800,
    body: `<!-- dotroom:cmd-ack:v1 {"id":"${cmdId}","keyId":"ack-1","op":"create_topic_room","roomId":"newroom123456789","sig":"${ackSig}","status":"executed","summary":"주제방 생성 완료","ts":${ackTs},"v":1} -->\n[제어 결과] executed`,
  });

  await app.loadDashboard();
  assert.match(dom.byId.get("composer-room-label").textContent, /주제방: 원큐테스트/);

  // Ctrl+Enter in composer-text sends meeting_post immediately to auto-selected room!
  dom.byId.get("composer-text").value = "원큐 첫 안건입니다.";
  dom.byId.get("composer-text").dispatch("keydown", { key: "Enter", ctrlKey: true, preventDefault() {} });
  await new Promise((r) => setTimeout(r, 35));
  assert.equal(posted.length, 2);
  assert.match(posted[1], /"op":"meeting_post"/);
  assert.match(posted[1], /"room":"newroom123456789"/);
});

test("P2 regressions (PR #8): pagehide aborts in-flight auto-poll without rescheduling, delayed feed retains auto-enter roomId, and manual room pick cancels auto-enter", async () => {
  const { sign: nodeSign, generateKeyPairSync } = await import("node:crypto");
  const serverAckKp = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const serverAckPubSpki = serverAckKp.publicKey
    .export({ format: "der", type: "spki" })
    .toString("base64url");

  function makeAckComment(id, roomId, ts) {
    const ackInput = Core.buildAckSigningInput({
      repo: "org-a/repo-a",
      pr: 27,
      keyId: "ack-1",
      id,
      op: "create_topic_room",
      status: "executed",
      roomId,
      summary: "주제방 생성 완료",
      ts,
    });
    const ackSig = nodeSign("sha256", Buffer.from(ackInput, "utf8"), {
      key: serverAckKp.privateKey,
      dsaEncoding: "ieee-p1363",
    }).toString("base64url");
    return {
      id: 900 + Math.floor(ts % 100),
      body: `<!-- dotroom:cmd-ack:v1 {"id":"${id}","keyId":"ack-1","op":"create_topic_room","roomId":"${roomId}","sig":"${ackSig}","status":"executed","summary":"주제방 생성 완료","ts":${ts},"v":1} -->\n[제어 결과] executed`,
    };
  }

  // --- Case A: pagehide during in-flight auto-poll must NOT reschedule timer after slow fetch resolves ---
  {
    const dom = createStudioDom();
    dom.byId.get("control-ack-pubkey-input").value = serverAckPubSpki;
    const winListeners = {};
    const fakeWin = {
      location: { search: "?tab=chat" },
      addEventListener(name, fn) {
        winListeners[name] = fn;
      },
    };
    let scheduled = [];
    let nextTimerId = 1;
    let releaseSlowFetch = null;
    let holdNextStatus = false;
    let controlComments = [];
    const baseFetch = makeStandardFetch({}).fn;
    const fetchFn = async (url, opts = {}) => {
      if (url === "https://api.github.com/user") {
        return okResponse({ id: 55501, login: "dykim1004" });
      }
      if (url.endsWith("/issues/27/comments") && opts.method === "POST") {
        const body = JSON.parse(opts.body).body;
        controlComments.push({ id: 810, body });
        return okResponse({ id: 810, body });
      }
      if (url.includes("/issues/27/comments")) {
        return okResponse(controlComments.slice());
      }
      if (holdNextStatus && url.includes("contents/STATUS.md")) {
        holdNextStatus = false;
        await new Promise((resolve) => {
          releaseSlowFetch = resolve;
        });
      }
      return baseFetch(url, opts);
    };

    const app = App.initDashboardApp({
      doc: dom,
      core: Core,
      fetchFn,
      storage: createFakeStorage(),
      AbortControllerCtor: AbortController,
      cryptoObj: globalThis.crypto,
      setTimeoutFn: (fn, ms) => {
        const id = nextTimerId++;
        scheduled.push({ id, fn, ms, cleared: false });
        return id;
      },
      clearTimeoutFn: (id) => {
        const item = scheduled.find((t) => t.id === id);
        if (item) item.cleared = true;
      },
      pendingPollIntervalMs: 15000,
      pendingPollMaxAttempts: 5,
      win: fakeWin,
    });

    dom.byId.get("token-input").value = "tok-pagehide";
    dom.byId.get("auth-form").dispatch("submit", { preventDefault() {} });
    await new Promise((r) => setTimeout(r, 30));
    dom.byId.get("control-pr-input").value = "27";
    dom.byId.get("control-key-id-input").value = "k1";
    assert.equal(await app.generateAndEnableControlKey(), true);

    dom.byId.get("new-room-toggle-btn").dispatch("click");
    dom.byId.get("new-room-name").value = "주제방: 이탈테스트";
    dom.byId.get("new-room-submit-btn").dispatch("click");
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(app.isPendingAutoPollActive(), true);
    assert.equal(scheduled.length, 1);

    // Start auto-poll #1 and hold its fetch in-flight, then fire pagehide!
    holdNextStatus = true;
    scheduled[0].fn();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(typeof releaseSlowFetch, "function");

    winListeners.pagehide();
    releaseSlowFetch();
    await new Promise((r) => setTimeout(r, 35));

    // Must NOT have rescheduled a second timer while page is hidden!
    assert.equal(app.isPendingAutoPollActive(), false);
    assert.equal(scheduled.length, 1);

    // BFCache restore via pageshow -> buttons must be enabled, polling resumes with remaining budget, and refresh works!
    winListeners.pageshow();
    assert.equal(dom.byId.get("connect-btn").disabled, false);
    assert.equal(dom.byId.get("refresh-btn").disabled, false);
    assert.equal(app.isPendingAutoPollActive(), true);
    assert.equal(scheduled.length, 2);

    // Manual refresh after pageshow succeeds cleanly and leaves buttons enabled
    await app.loadDashboard();
    assert.equal(dom.byId.get("connect-btn").disabled, false);
    assert.equal(dom.byId.get("refresh-btn").disabled, false);
  }

  // --- Case B: Executed ack arrives BEFORE feed includes new room -> keeps polling & auto-selects when feed arrives; manual pick cancels auto-select ---
  {
    const dom = createStudioDom();
    dom.byId.get("control-ack-pubkey-input").value = serverAckPubSpki;
    let scheduled = [];
    let nextTimerId = 1;
    let controlComments = [];
    let feedHasNewRoom = false;
    let feedHasSecondRoom = false;
    const baseFetch = makeStandardFetch({}).fn;
    const fetchFn = async (url, opts = {}) => {
      if (url === "https://api.github.com/user") {
        return okResponse({ id: 55501, login: "dykim1004" });
      }
      if (url.endsWith("/issues/27/comments") && opts.method === "POST") {
        const body = JSON.parse(opts.body).body;
        controlComments.push({ id: 820 + controlComments.length, body });
        return okResponse({ id: 820 + controlComments.length, body });
      }
      if (url.includes("/issues/27/comments")) {
        return okResponse(controlComments.slice());
      }
      if (url.includes("contents/docs/ops/dotroom-feed.json")) {
        const rooms = [
          {
            id: "existingroom1234",
            name: "주제방: 기존방",
            mode: "meeting",
            meeting: { room: "existingroom1234", mode: "user_led", status: "running", generation: 1, used_calls: 0, max_calls: 9 },
            messages: [],
          },
        ];
        if (feedHasNewRoom) {
          rooms.push({
            id: "delayedroom12345",
            name: "주제방: 지연반영방",
            mode: "meeting",
            meeting: { room: "delayedroom12345", mode: "user_led", status: "running", generation: 1, used_calls: 0, max_calls: 9 },
            messages: [],
          });
        }
        if (feedHasSecondRoom) {
          rooms.push({
            id: "secondroom123456",
            name: "주제방: 수동우선방",
            mode: "meeting",
            meeting: { room: "secondroom123456", mode: "user_led", status: "running", generation: 1, used_calls: 0, max_calls: 9 },
            messages: [],
          });
        }
        const snap = {
          schema_version: 1,
          updated_at: "2026-12-14T22:35:00+09:00",
          rooms_total: rooms.length,
          rooms_truncated: false,
          rooms,
        };
        return okResponse({ content: Buffer.from(JSON.stringify(snap), "utf8").toString("base64") });
      }
      return baseFetch(url, opts);
    };

    const app = App.initDashboardApp({
      doc: dom,
      core: Core,
      fetchFn,
      storage: createFakeStorage(),
      AbortControllerCtor: AbortController,
      cryptoObj: globalThis.crypto,
      setTimeoutFn: (fn, ms) => {
        const id = nextTimerId++;
        scheduled.push({ id, fn, ms, cleared: false });
        return id;
      },
      clearTimeoutFn: (id) => {
        const item = scheduled.find((t) => t.id === id);
        if (item) item.cleared = true;
      },
      pendingPollIntervalMs: 15000,
      pendingPollMaxAttempts: 5,
      win: { location: { search: "?tab=chat" }, addEventListener() {} },
    });

    dom.byId.get("token-input").value = "tok-delay";
    dom.byId.get("auth-form").dispatch("submit", { preventDefault() {} });
    await new Promise((r) => setTimeout(r, 30));
    dom.byId.get("control-pr-input").value = "27";
    dom.byId.get("control-key-id-input").value = "k1";
    assert.equal(await app.generateAndEnableControlKey(), true);

    // Create room #1
    dom.byId.get("new-room-toggle-btn").dispatch("click");
    dom.byId.get("new-room-name").value = "주제방: 지연반영방";
    dom.byId.get("new-room-submit-btn").dispatch("click");
    await new Promise((r) => setTimeout(r, 30));
    const cmdId1 = app.getRecentCommands()[0].id;

    // Ack arrives FIRST, but feed does NOT have delayedroom12345 yet!
    controlComments.push(makeAckComment(cmdId1, "delayedroom12345", 1797257001000));
    scheduled[0].fn();
    await new Promise((r) => setTimeout(r, 35));

    // Command is executed, but auto-poll MUST continue waiting for feed reflection!
    assert.equal(app.isPendingAutoPollActive(), true);
    assert.match(dom.byId.get("command-status-list").collectText(), /새 회의방 스냅샷 반영 확인 중/);
    assert.doesNotMatch(dom.byId.get("composer-room-label").textContent, /지연반영방/);

    // Next auto-poll: feed now contains delayedroom12345 -> auto-selects room & stops polling!
    feedHasNewRoom = true;
    scheduled[1].fn();
    await new Promise((r) => setTimeout(r, 35));
    assert.match(dom.byId.get("composer-room-label").textContent, /주제방: 지연반영방/);
    assert.equal(app.isPendingAutoPollActive(), false);

    // Create room #2: ack arrives before feed, then user MANUALLY picks 기존방 -> auto-select must be cancelled and user choice preserved!
    dom.byId.get("new-room-toggle-btn").dispatch("click");
    dom.byId.get("new-room-name").value = "주제방: 수동우선방";
    dom.byId.get("new-room-submit-btn").dispatch("click");
    await new Promise((r) => setTimeout(r, 30));
    const cmdId2 = app.getRecentCommands()[0].id;
    controlComments.push(makeAckComment(cmdId2, "secondroom123456", 1797257002000));
    scheduled[scheduled.length - 1].fn();
    await new Promise((r) => setTimeout(r, 35));
    assert.equal(app.isPendingAutoPollActive(), true);

    // User manually selects 기존방 via select dropdown
    const existingOpt = dom.byId.get("chat-room-select").children.find((o) =>
      String(o.textContent).includes("기존방")
    );
    assert.ok(existingOpt);
    dom.byId.get("chat-room-select").value = existingOpt.value;
    dom.byId.get("chat-room-select").dispatch("change");
    assert.equal(app.isPendingAutoPollActive(), false);

    // Even when feed later shows secondroom123456, user's manual selection (기존방) MUST stay intact!
    feedHasSecondRoom = true;
    await app.loadDashboard();
    assert.match(dom.byId.get("composer-room-label").textContent, /주제방: 기존방/);
  }
});

test("KakaoTalk / AI Messenger chatroom UI: owner vs agent bubbles, long message 더보기 toggle, ⋯ drawer, target select, Enter/Shift+Enter/IME guard, and auto room name from first message", async () => {
  const dom = createStudioDom();
  const chatMoreBtn = new FakeElement("button", "chat-more-btn");
  const chatMoreDrawer = new FakeElement("div", "chat-more-drawer");
  chatMoreDrawer.hidden = true;
  chatMoreDrawer.classList.add("hidden");
  const chatDrawerControlBtn = new FakeElement("button", "chat-drawer-control-btn");
  const targetSelect = new FakeElement("select", "composer-target-select");
  for (const val of ["all", "muse", "dot", "pickle"]) {
    const opt = new FakeElement("option");
    opt.value = val;
    targetSelect.appendChild(opt);
  }
  targetSelect.value = "all";
  for (const node of [chatMoreBtn, chatMoreDrawer, chatDrawerControlBtn, targetSelect]) {
    dom.byId.set(node.id, node);
  }

  const longAgentText = "긴 AI 답변입니다. ".repeat(30);
  const posted = [];
  const baseFetch = makeStandardFetch({}).fn;
  const fetchFn = async (url, opts = {}) => {
    if (url === "https://api.github.com/user") {
      return okResponse({ id: 55501, login: "dykim1004" });
    }
    if (url.endsWith("/issues/27/comments") && opts.method === "POST") {
      const body = JSON.parse(opts.body).body;
      posted.push(body);
      return okResponse({ id: 950 + posted.length, body });
    }
    if (url.includes("/issues/27/comments")) {
      return okResponse([]);
    }
    if (url.includes("contents/docs/ops/dotroom-feed.json")) {
      const snap = {
        schema_version: 1,
        updated_at: "2026-12-14T23:00:00+09:00",
        rooms_total: 1,
        rooms_truncated: false,
        rooms: [
          {
            id: "kakaoroom1234567",
            name: "제품 기획 회의",
            mode: "meeting",
            meeting: { room: "kakaoroom1234567", mode: "user_led", status: "running", generation: 1, used_calls: 0, max_calls: 9 },
            messages: [
              { id: 1, from: "owner", body: "안건 정리해줘", time: "2026-12-14T13:50:00Z", turn: 1 },
              { id: 2, from: "dot", body: longAgentText, time: "2026-12-14T13:51:00Z", turn: 2 },
            ],
          },
        ],
      };
      return okResponse({ content: Buffer.from(JSON.stringify(snap), "utf8").toString("base64") });
    }
    return baseFetch(url, opts);
  };

  const app = App.initDashboardApp({
    doc: dom,
    core: Core,
    fetchFn,
    storage: createFakeStorage(),
    AbortControllerCtor: AbortController,
    cryptoObj: globalThis.crypto,
    win: { location: { search: "?tab=chat" }, addEventListener() {} },
  });

  dom.byId.get("token-input").value = "tok-kt";
  dom.byId.get("auth-form").dispatch("submit", { preventDefault() {} });
  await new Promise((r) => setTimeout(r, 30));
  dom.byId.get("control-pr-input").value = "27";
  dom.byId.get("control-key-id-input").value = "k1";
  assert.equal(await app.generateAndEnableControlKey(), true);

  // Select room pill -> renders owner & agent bubbles + clamped long message with 더보기 toggle
  const roomPill = dom.byId.get("chat-room-pills").children.find((b) => b.dataset && b.dataset.roomKey);
  assert.ok(roomPill);
  roomPill.dispatch("click");

  const msgs = dom.byId.get("chat-messages").children;
  const ownerRow = msgs.find((n) => n.classList.contains("is-owner"));
  const agentRow = msgs.find((n) => n.classList.contains("is-agent"));
  assert.ok(ownerRow);
  assert.ok(agentRow);
  assert.match(agentRow.collectText(), /DOT/);
  assert.match(agentRow.collectText(), /기획·조사/);

  // Find 더보기 button inside long agent bubble & toggle clamp
  function findByClass(node, cls) {
    if (node.classList && node.classList.contains(cls)) return node;
    for (const ch of node.children || []) {
      const hit = findByClass(ch, cls);
      if (hit) return hit;
    }
    return null;
  }
  const moreBtn = findByClass(agentRow, "kt-more-btn");
  const bodyEl = findByClass(agentRow, "chat-body");
  assert.ok(moreBtn);
  assert.equal(moreBtn.textContent, "더보기");
  assert.equal(bodyEl.classList.contains("kt-body-clamped"), true);
  moreBtn.dispatch("click");
  assert.equal(bodyEl.classList.contains("kt-body-clamped"), false);
  assert.equal(moreBtn.textContent, "접기");

  // ⋯ button toggles drawer cleanly
  assert.equal(chatMoreDrawer.hidden, true);
  chatMoreBtn.dispatch("click");
  assert.equal(chatMoreDrawer.hidden, false);
  chatMoreBtn.dispatch("click");
  assert.equal(chatMoreDrawer.hidden, true);

  // Select @Muse in target dropdown; Shift+Enter and IME composing Enter must NOT send; plain Enter sends!
  targetSelect.value = "muse";
  targetSelect.dispatch("change");
  dom.byId.get("composer-text").value = "모바일부터 정리하자";
  dom.byId.get("composer-text").dispatch("keydown", { key: "Enter", shiftKey: true, preventDefault() {} });
  dom.byId.get("composer-text").dispatch("keydown", { key: "Enter", isComposing: true, preventDefault() {} });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(posted.length, 0);

  dom.byId.get("composer-text").dispatch("keydown", { key: "Enter", preventDefault() {} });
  await new Promise((r) => setTimeout(r, 35));
  assert.equal(posted.length, 1);
  assert.match(posted[0], /"targets":\["muse"\]/);
  assert.match(posted[0], /"text":"모바일부터 정리하자"/);

  // New conversation with blank room name -> auto-derives room name from first message!
  dom.byId.get("new-room-toggle-btn").dispatch("click");
  assert.equal(dom.byId.get("new-room-panel").hidden, false);
  // Clicking room pill while new-room-panel is open closes new-room-panel and restores composer!
  roomPill.dispatch("click");
  assert.equal(dom.byId.get("new-room-panel").hidden, true);
  assert.equal(dom.byId.get("meeting-composer").hidden, false);

  dom.byId.get("new-room-toggle-btn").dispatch("click");
  dom.byId.get("new-room-name").value = "";
  dom.byId.get("new-room-text").value = "첫 메시지로 자동 방 이름 만들기 테스트입니다";
  dom.byId.get("new-room-submit-btn").dispatch("click");
  await new Promise((r) => setTimeout(r, 35));
  assert.equal(posted.length, 2);
  assert.match(posted[1], /"op":"create_topic_room"/);
  assert.match(posted[1], /"name":"첫 메시지로 자동 방 이름 만들기 테스트입니"/);
});

test("P2 regressions (PR #9): preserves 더보기 state & scroll position across refresh, hides top bar after restore/copy while keeping drawer copy, and disables Pickle on HTMLCollection-like select", async () => {
  const dom = createStudioDom();
  const chatQuickDismissBtn = new FakeElement("button", "chat-quick-dismiss-btn");
  const chatDrawerCopyPubkeyBtn = new FakeElement("button", "chat-drawer-copy-pubkey-btn");
  const targetSelect = new FakeElement("select", "composer-target-select");
  const optObjs = ["all", "muse", "dot", "pickle"].map((val) => {
    const o = new FakeElement("option");
    o.value = val;
    return o;
  });
  // Simulate real browser HTMLCollection (array-like, NOT Array.isArray!)
  targetSelect.options = {
    0: optObjs[0],
    1: optObjs[1],
    2: optObjs[2],
    3: optObjs[3],
    length: 4,
    [Symbol.iterator]: () => optObjs[Symbol.iterator](),
  };
  targetSelect.value = "all";
  for (const node of [chatQuickDismissBtn, chatDrawerCopyPubkeyBtn, targetSelect]) {
    dom.byId.set(node.id, node);
  }

  // Simulate scrollable chat stream
  const chatMessagesEl = dom.byId.get("chat-messages");
  chatMessagesEl.scrollHeight = 1200;
  chatMessagesEl.clientHeight = 400;
  chatMessagesEl.scrollTop = 0;

  const copied = [];
  const kp = await globalThis.crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign", "verify"]
  );
  const pubSpki = Buffer.from(await globalThis.crypto.subtle.exportKey("spki", kp.publicKey)).toString("base64url");
  let storedRecord = {
    type: "ecdsa-p256",
    repoSlug: "org-a/repo-a",
    pr: 27,
    keyId: "k1",
    authorId: 55501,
    cryptoKey: kp.privateKey,
    publicKeySpki: pubSpki,
    ackPublicKeySpki: null,
  };
  const fakeKeyStore = {
    async load() {
      return storedRecord;
    },
    async save(rec) {
      storedRecord = rec;
    },
  };

  const longText = "자동 확인 중에도 펼쳐서 계속 읽을 수 있어야 하는 긴 메시지입니다. ".repeat(15);
  const baseFetch = makeStandardFetch({}).fn;
  const fetchFn = async (url, opts = {}) => {
    if (url === "https://api.github.com/user") {
      return okResponse({ id: 55501, login: "dykim1004" });
    }
    if (url.includes("/issues/27/comments")) {
      return okResponse([]);
    }
    if (url.includes("contents/docs/ops/dotroom-feed.json")) {
      const snap = {
        schema_version: 1,
        updated_at: "2026-12-14T23:10:00+09:00",
        rooms_total: 2,
        rooms_truncated: false,
        rooms: [
          {
            id: "scrollroom123456",
            name: "긴 답변 읽기 방",
            mode: "meeting",
            meeting: { room: "scrollroom123456", mode: "user_led", status: "running", generation: 1, used_calls: 0, max_calls: 9 },
            messages: [
              { id: 101, from: "muse", body: longText, time: "2026-12-14T14:00:00Z", turn: 1 },
            ],
          },
          {
            id: "aidiscuss1234567",
            name: "AI 토론 방",
            mode: "meeting",
            meeting: { room: "aidiscuss1234567", mode: "ai_discussion", status: "running", generation: 1, used_calls: 0, max_calls: 6 },
            messages: [],
          },
        ],
      };
      return okResponse({ content: Buffer.from(JSON.stringify(snap), "utf8").toString("base64") });
    }
    return baseFetch(url, opts);
  };

  const app = App.initDashboardApp({
    doc: dom,
    core: Core,
    fetchFn,
    storage: createFakeStorage(),
    keyStore: fakeKeyStore,
    AbortControllerCtor: AbortController,
    cryptoObj: globalThis.crypto,
    clipboard: { writeText: async (t) => copied.push(t) },
    win: { location: { search: "?tab=chat" }, addEventListener() {} },
  });

  // 1) Restored saved device key MUST hide top control bar, while drawer public-key copy remains accessible!
  dom.byId.get("token-input").value = "tok-p9";
  dom.byId.get("auth-form").dispatch("submit", { preventDefault() {} });
  await new Promise((r) => setTimeout(r, 35));

  assert.equal(app.getControlState().enabled, true);
  assert.equal(dom.byId.get("chat-control-bar").classList.contains("kt-hidden-bar"), true);
  assert.equal(chatDrawerCopyPubkeyBtn.hidden, false);
  chatDrawerCopyPubkeyBtn.dispatch("click");
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(copied.length, 1);
  assert.match(copied[0], /@Muse 대시보드 기기 공개키 등록해줘/);

  // 2) Fresh key generation shows top bar until dismissed/copied, then hides it while keeping drawer copy!
  dom.byId.get("control-pr-input").value = "27";
  dom.byId.get("control-key-id-input").value = "k1";
  assert.equal(await app.generateAndEnableControlKey(), true);
  assert.equal(dom.byId.get("chat-control-bar").classList.contains("kt-hidden-bar"), false);
  assert.equal(chatQuickDismissBtn.hidden, false);
  chatQuickDismissBtn.dispatch("click");
  assert.equal(dom.byId.get("chat-control-bar").classList.contains("kt-hidden-bar"), true);
  assert.equal(chatDrawerCopyPubkeyBtn.hidden, false);

  // 3) Expand 더보기 & scroll up to read -> re-refresh same room MUST keep expanded & preserve scrollTop!
  const pills = dom.byId.get("chat-room-pills").children;
  const scrollRoomPill = pills.find((b) => b.collectText().includes("긴 답변 읽기 방"));
  const aiRoomPill = pills.find((b) => b.collectText().includes("AI 토론 방"));
  assert.ok(scrollRoomPill);
  assert.ok(aiRoomPill);

  scrollRoomPill.dispatch("click");
  assert.equal(chatMessagesEl.scrollTop, 1200); // Room switch scrolls to bottom

  function findByClass(node, cls) {
    if (node.classList && node.classList.contains(cls)) return node;
    for (const ch of node.children || []) {
      const hit = findByClass(ch, cls);
      if (hit) return hit;
    }
    return null;
  }
  const moreBtn1 = findByClass(chatMessagesEl, "kt-more-btn");
  assert.ok(moreBtn1);
  moreBtn1.dispatch("click");
  assert.equal(moreBtn1.textContent, "접기");

  // User scrolls up to position 250 to read
  chatMessagesEl.scrollTop = 250;
  await app.loadDashboard({ isAutoPoll: true });

  // After refresh on same room: expanded state AND scrollTop=250 MUST be preserved!
  const moreBtn2 = findByClass(chatMessagesEl, "kt-more-btn");
  const bodyEl2 = findByClass(chatMessagesEl, "chat-body");
  assert.ok(moreBtn2);
  assert.equal(moreBtn2.textContent, "접기");
  assert.equal(bodyEl2.classList.contains("kt-body-clamped"), false);
  assert.equal(chatMessagesEl.scrollTop, 250);

  // 4) Switching to ai_discussion room scrolls to bottom AND disables Pickle option even on non-Array HTMLCollection!
  aiRoomPill.dispatch("click");
  assert.equal(chatMessagesEl.scrollTop, 1200);
  assert.equal(optObjs[3].disabled, true);
});

test("Compact 1-line command status strip: collapsed by default showing latest status/count, preserves open toggle across refresh, and resets on disconnect", async () => {
  const dom = createStudioDom();
  const posted = [];
  const baseFetch = makeStandardFetch({}).fn;
  const fetchFn = async (url, opts = {}) => {
    if (url === "https://api.github.com/user") {
      return okResponse({ id: 55501, login: "dykim1004" });
    }
    if (url.endsWith("/issues/27/comments") && opts.method === "POST") {
      const body = JSON.parse(opts.body).body;
      posted.push(body);
      return okResponse({ id: 980 + posted.length, body });
    }
    if (url.includes("/issues/27/comments")) {
      return okResponse([]);
    }
    return baseFetch(url, opts);
  };

  const app = App.initDashboardApp({
    doc: dom,
    core: Core,
    fetchFn,
    storage: createFakeStorage(),
    AbortControllerCtor: AbortController,
    cryptoObj: globalThis.crypto,
    win: { location: { search: "?tab=chat" }, addEventListener() {} },
  });

  dom.byId.get("token-input").value = "tok-compact-cmd";
  dom.byId.get("auth-form").dispatch("submit", { preventDefault() {} });
  await new Promise((r) => setTimeout(r, 30));
  dom.byId.get("control-pr-input").value = "27";
  dom.byId.get("control-key-id-input").value = "k1";
  assert.equal(await app.generateAndEnableControlKey(), true);

  dom.byId.get("new-room-toggle-btn").dispatch("click");
  dom.byId.get("new-room-name").value = "약식 상태 방";
  dom.byId.get("new-room-submit-btn").dispatch("click");
  await new Promise((r) => setTimeout(r, 35));

  const statusList = dom.byId.get("command-status-list");
  assert.equal(statusList.hidden, false);
  const detailsEl = statusList.children[0];
  assert.equal(detailsEl.tagName, "DETAILS");
  assert.equal(detailsEl.open, false); // Collapsed to 1 slim line by default!
  const summaryEl = detailsEl.children[0];
  assert.equal(summaryEl.tagName, "SUMMARY");
  assert.match(summaryEl.collectText(), /접수됨 \(실행 대기\)/);
  assert.match(summaryEl.collectText(), /약식 상태 방/);
  assert.match(summaryEl.collectText(), /1건/);

  // User opens details -> refresh preserves open state; disconnect resets to closed!
  detailsEl.open = true;
  detailsEl.dispatch("toggle");
  await app.loadDashboard({ isAutoPoll: true });
  assert.equal(statusList.children[0].open, true);

  app.wipeTokenAndState("해제", false);
  assert.equal(statusList.hidden, true);
});

test("Who-to-whom target badges, per-agent dispatch reaction chips, chatroom refresh icon, and archive vs permanent delete separation", async () => {
  const dom = createStudioDom();
  const extraIds = [
    ["chat-refresh-btn", "button"],
    ["chat-more-btn", "button"],
    ["chat-more-drawer", "div"],
    ["room-archive-btn", "button"],
    ["room-delete-details", "details"],
    ["room-delete-target-label", "div"],
    ["room-delete-confirm-chk", "input"],
    ["room-delete-submit-btn", "button"],
  ];
  for (const [id, tag] of extraIds) {
    if (!dom.byId.has(id)) {
      dom.byId.set(id, new FakeElement(tag, id, dom));
    }
  }

  const ackKp = await globalThis.crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"]
  );
  const ackSpki = Buffer.from(
    await globalThis.crypto.subtle.exportKey("spki", ackKp.publicKey)
  )
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
  dom.byId.get("control-ack-pubkey-input").value = ackSpki;

  const snap = {
    schema_version: 1,
    updated_at: "2026-12-14T14:20:00Z",
    rooms: [
      {
        id: "direct-room-1234",
        name: "dot 직접 연결",
        mode: "direct",
        messages: [{ id: 1, from: "owner", body: "직접 방", time: "2026-12-14T14:00:00Z" }],
      },
      {
        id: "room11aaaaaaaaaa",
        name: "11",
        mode: "meeting",
        meeting: {
          mode: "user_led",
          status: "running",
          generation: 1,
          current_round: 0,
          max_rounds: 2,
          used_calls: 1,
          max_calls: 6,
          speak_order: ["dot", "muse", "pickle"],
          archived: false,
        },
        messages: [
          {
            id: 10,
            from: "owner",
            to: ["dot", "muse", "pickle"],
            dispatches: [
              { target: "muse", state: "answered" },
              { target: "dot", state: "reserved" },
              { target: "pickle", state: "pending" },
            ],
            body: "모두 의견 주세요",
            time: "2026-12-14T14:05:00Z",
          },
          {
            id: 11,
            from: "muse",
            to: ["owner"],
            body: "뮤즈 응답 완료했습니다",
            time: "2026-12-14T14:06:00Z",
          },
          {
            id: 12,
            from: "owner",
            to: ["muse"],
            body: "뮤즈만 추가 확인",
            time: "2026-12-14T14:07:00Z",
          },
        ],
      },
      {
        id: "room11bbbbbbbbbb",
        name: "11",
        mode: "meeting",
        meeting: {
          mode: "user_led",
          status: "stopped",
          generation: 2,
          current_round: 0,
          max_rounds: 2,
          used_calls: 0,
          max_calls: 6,
          archived: true,
          archived_at: "2026-12-14T14:10:00Z",
        },
        messages: [{ id: 20, from: "owner", body: "보관된 중복 테스트 방", time: "2026-12-14T14:08:00Z" }],
      },
    ],
  };

  let statusFetches = 0;
  const posted = [];
  const ackComments = [];
  const baseFetch = makeStandardFetch({ chatSnapshotRaw: JSON.stringify(snap) }).fn;
  const fetchFn = async (url, opts = {}) => {
    if (url.includes("/contents/STATUS.md")) {
      statusFetches += 1;
    }
    if (url === "https://api.github.com/user") {
      return okResponse({ id: 55502, login: "dykim1004" });
    }
    if (url.endsWith("/issues/27/comments") && opts.method === "POST") {
      const body = JSON.parse(opts.body).body;
      posted.push(body);
      return okResponse({ id: 990 + posted.length, body });
    }
    if (url.includes("/issues/27/comments")) {
      return okResponse(ackComments);
    }
    return baseFetch(url, opts);
  };

  const app = App.initDashboardApp({
    doc: dom,
    core: Core,
    fetchFn,
    storage: createFakeStorage(),
    AbortControllerCtor: AbortController,
    cryptoObj: globalThis.crypto,
    win: { location: { search: "?tab=chat" }, addEventListener() {} },
  });

  dom.byId.get("token-input").value = "tok-who-arch";
  dom.byId.get("auth-form").dispatch("submit", { preventDefault() {} });
  await new Promise((r) => setTimeout(r, 35));
  dom.byId.get("control-pr-input").value = "27";
  dom.byId.get("control-key-id-input").value = "k1";
  assert.equal(await app.generateAndEnableControlKey(), true);

  // 1) Active rooms at top + archived room isolated inside collapsible 📦 보관함 (1)
  const pillContainer = dom.byId.get("chat-room-pills");
  const archiveGroup = pillContainer.children.find((ch) => ch.tagName === "DETAILS");
  assert.ok(archiveGroup);
  assert.equal(archiveGroup.open, false);
  assert.match(archiveGroup.children[0].textContent, /보관함 \(1\)/);

  // Select first active room "11" (room11aaaaaaaaaa)
  const active11Btn = pillContainer.children.find(
    (ch) => ch.dataset && ch.dataset.roomKey === "snapshot:room11aaaaaaaaaa"
  );
  assert.ok(active11Btn);
  active11Btn.dispatch("click");

  // 2) Verify who-to-whom pills & non-intrusive per-agent reaction chips!
  const chatText = dom.byId.get("chat-messages").collectText();
  assert.match(chatText, /나 → 전체/);
  assert.match(chatText, /나 → Muse/);
  assert.match(chatText, /→ 방장/);
  assert.match(chatText, /✓ Muse/);
  assert.match(chatText, /✍ DOT 작성 중/);
  assert.match(chatText, /⏳ Pickle 대기/);

  // 3) Chatroom ↻ refresh icon button triggers reload while keeping auth collapsed
  const beforeFetches = statusFetches;
  dom.byId.get("chat-refresh-btn").dispatch("click");
  await new Promise((r) => setTimeout(r, 35));
  assert.ok(statusFetches > beforeFetches);
  assert.equal(dom.byId.get("chat-refresh-btn").disabled, false);
  assert.equal(dom.byId.get("auth-section").hidden, true);

  // 4) Archive active room -> sends archive_topic_room { room: "room11aaaaaaaaaa", archived: true }
  assert.match(dom.byId.get("room-archive-btn").textContent, /이 방 보관/);
  assert.match(dom.byId.get("room-delete-target-label").textContent, /room11aaaaaaaaaa/);
  dom.byId.get("room-archive-btn").dispatch("click");
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(posted.length, 1);
  const archEnv = JSON.parse(posted[0].match(/^<!-- dotroom:cmd:v1 (\{[\s\S]*?\}) -->/)[1]);
  assert.equal(archEnv.op, "archive_topic_room");
  assert.deepEqual(archEnv.args, { room: "room11aaaaaaaaaa", archived: true });

  // 5) Direct room disables BOTH archive and delete buttons!
  const directBtn = pillContainer.children.find(
    (ch) => ch.dataset && ch.dataset.roomKey === "snapshot:direct-room-1234"
  );
  directBtn.dispatch("click");
  assert.equal(dom.byId.get("room-archive-btn").disabled, true);
  assert.equal(dom.byId.get("room-delete-submit-btn").disabled, true);
  assert.match(dom.byId.get("room-delete-target-label").textContent, /보호 대상/);

  // 6) Select archived duplicate-name room "11" (room11bbbbbbbbbb)
  // Check confirm on active room first, then switch -> checkbox MUST auto-reset!
  active11Btn.dispatch("click");
  dom.byId.get("room-delete-confirm-chk").checked = true;
  dom.byId.get("room-delete-details").open = true;

  const archived11Btn = dom.byId
    .get("chat-room-pills")
    .children.find((ch) => ch.tagName === "DETAILS")
    .children[1].children[0];
  archived11Btn.dispatch("click");
  assert.equal(dom.byId.get("room-delete-confirm-chk").checked, false);
  assert.equal(dom.byId.get("room-delete-details").open, false);
  assert.equal(dom.byId.get("composer-send-btn").disabled, true);
  assert.equal(dom.byId.get("room-archive-btn").disabled, false);
  assert.match(dom.byId.get("room-archive-btn").textContent, /보관 해제\(복원\)/);
  assert.match(dom.byId.get("room-delete-target-label").textContent, /room11bbbbbbbbbb/);

  // Clicking archive on archived room sends archived:false (restore)
  dom.byId.get("room-archive-btn").dispatch("click");
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(posted.length, 2);
  const restoreEnv = JSON.parse(posted[1].match(/^<!-- dotroom:cmd:v1 (\{[\s\S]*?\}) -->/)[1]);
  assert.equal(restoreEnv.op, "archive_topic_room");
  assert.deepEqual(restoreEnv.args, { room: "room11bbbbbbbbbb", archived: false });

  // Clicking delete without checkbox is blocked
  dom.byId.get("room-delete-submit-btn").dispatch("click");
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(posted.length, 2);
  assert.match(dom.byId.get("command-feedback").textContent, /확인란/);

  // Checking confirm and submitting sends delete_topic_room bound to exact room11bbbbbbbbbb ID + confirm_name: "11"
  dom.byId.get("room-delete-confirm-chk").checked = true;
  dom.byId.get("room-delete-submit-btn").dispatch("click");
  await new Promise((r) => setTimeout(r, 35));
  assert.equal(posted.length, 3);
  const delEnv = JSON.parse(posted[2].match(/^<!-- dotroom:cmd:v1 (\{[\s\S]*?\}) -->/)[1]);
  assert.equal(delEnv.op, "delete_topic_room");
  assert.deepEqual(delEnv.args, { room: "room11bbbbbbbbbb", confirm_name: "11" });

  // Signed executed ack for delete_topic_room switches selection away from deleted room back to "all"
  const ackTs = Date.now();
  const ackInput = Core.buildAckSigningInput({
    repo: "org-a/repo-a",
    pr: 27,
    keyId: "ack-1",
    id: delEnv.id,
    op: "delete_topic_room",
    status: "executed",
    roomId: "room11bbbbbbbbbb",
    summary: "방 영구 삭제 완료",
    ts: ackTs,
  });
  const ackSigBuf = await globalThis.crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    ackKp.privateKey,
    new TextEncoder().encode(ackInput)
  );
  const ackSig = Buffer.from(ackSigBuf)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
  ackComments.push({
    id: 999,
    body: `<!-- dotroom:cmd-ack:v1 ${Core.canonicalizeValue({
      v: 1,
      id: delEnv.id,
      op: "delete_topic_room",
      status: "executed",
      roomId: "room11bbbbbbbbbb",
      summary: "방 영구 삭제 완료",
      ts: ackTs,
      keyId: "ack-1",
      sig: ackSig,
    })} -->\n[제어 결과]`,
  });

  await app.loadDashboard({ isAutoPoll: true });
  assert.equal(dom.byId.get("chat-room-select").value, "all");
});
