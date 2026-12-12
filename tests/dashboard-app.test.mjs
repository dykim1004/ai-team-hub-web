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
  constructor(tag, id = "") {
    this.tagName = tag.toUpperCase();
    this.id = id;
    this.className = "";
    this.classList = new FakeClassList();
    this.textContent = "";
    this.value = "";
    this.checked = false;
    this.disabled = false;
    this.dataset = {};
    this.children = [];
    this.listeners = new Map();
  }
  get firstChild() {
    return this.children[0] || null;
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
  querySelectorAll(selector) {
    if (selector === ".agent-card") {
      return this.children.filter((c) => c.className.includes("agent-card"));
    }
    return [];
  }
}

function createFakeDom() {
  const byId = new Map();
  const ids = [
    ["meta-line", "div"],
    ["auth-form", "form"],
    ["repo-input", "input"],
    ["token-input", "input"],
    ["remember-session", "input"],
    ["connect-btn", "button"],
    ["refresh-btn", "button"],
    ["disconnect-btn", "button"],
    ["theme-btn", "button"],
    ["status-banner", "div"],
    ["scope-banner", "div"],
    ["dashboard-content", "div"],
    ["kpi-decisions", "div"],
    ["kpi-progress", "div"],
    ["kpi-waiting", "div"],
    ["kpi-prs", "div"],
    ["kpi-agents", "div"],
    ["decisions-list", "div"],
    ["status-filter", "select"],
    ["agent-grid", "div"],
    ["prs-container", "div"],
    ["progress-body", "tbody"],
    ["waiting-body", "tbody"],
    ["done-body", "tbody"],
  ];
  for (const [id, tag] of ids) {
    const node = new FakeElement(tag, id);
    byId.set(id, node);
  }
  byId.get("repo-input").value = "org-a/repo-a";
  byId.get("status-filter").value = "all";
  byId.get("refresh-btn").classList.add("hidden");
  byId.get("disconnect-btn").classList.add("hidden");
  byId.get("status-banner").classList.add("hidden");
  byId.get("scope-banner").classList.add("hidden");
  byId.get("dashboard-content").classList.add("hidden");

  const body = new FakeElement("body");
  return {
    body,
    byId,
    getElementById(id) {
      return byId.get(id) || null;
    },
    createElement(tag) {
      return new FakeElement(tag);
    },
    createTextNode(text) {
      return { nodeType: 3, textContent: String(text) };
    },
  };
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

const CLEAN_STATUS = `# 현황\n## 진행 중\n| 작업 | 기준 PR / 이슈 | 대표 담당자 | 상태 | 산출물 경로 | 비고 |\n| :--- | :--- | :--- | :--- | :--- | :--- |\n| 작업1 | PR #2 | agent-a | 진행 | docs/a.md | 비고 |\n`;
const CLEAN_MATRIX = `# 매트릭스\n## 에이전트 매트릭스\n| 논리 역할 | 실제 실행 이름 | 전용 폴더 | 호출 수단 | 예산 풀 (독립 여부) | 읽기·쓰기 가능 범위 |\n| :--- | :--- | :--- | :--- | :--- | :--- |\n| alpha | alpha-cloud | agents/a/ | 채널 | \`pool-a\` (독립) | 확인됨 |\n`;
const CLEAN_BUDGET = JSON.stringify({
  schema_version: 1,
  pools: {
    "pool-a": {
      agent: "alpha-cloud",
      window_5h: "미확인",
      window_weekly: "미확인",
      evidence: "계측 불가",
      checked_at: "2026-12-12",
      provider_reset_at: null,
    },
  },
});

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test("P1 regression: disconnect during in-flight refresh aborts old fetch, sends no extra PR request, and never re-renders", async () => {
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
    if (url.endsWith("contents/STATUS.md")) return okResponse({ content: b64(CLEAN_STATUS) });
    if (url.endsWith("contents/docs/ops/agent-matrix.md")) return okResponse({ content: b64(CLEAN_MATRIX) });
    if (url.endsWith("contents/docs/ops/budget-state.json")) return okResponse({ content: b64(CLEAN_BUDGET) });
    if (url.endsWith("commits/main")) return okResponse({ sha: "1111111aaaaaaa" });
    if (url.includes("pulls?state=open")) return okResponse([]);
    throw new Error(`unexpected url ${url}`);
  };

  const app = App.initDashboardApp({
    doc: dom,
    core: Core,
    fetchFn,
    storage,
    AbortControllerCtor: AbortController,
  });

  // 1. Initial successful connect
  dom.byId.get("token-input").value = "synthetic-token-1";
  dom.byId.get("remember-session").checked = true;
  dom.byId.get("auth-form").dispatch("submit", { preventDefault() {} });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(dom.byId.get("dashboard-content").classList.contains("hidden"), false);

  // 2. Trigger refresh whose 4 initial fetches stay in-flight
  wave = 2;
  const urlsBeforeRefresh = urls.length;
  dom.byId.get("refresh-btn").dispatch("click");
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(deferreds.length, 4);

  // 3. Click disconnect BEFORE wave 2 resolves
  dom.byId.get("disconnect-btn").dispatch("click");
  assert.equal(app.getActiveToken(), "");
  assert.equal(storage.getItem(App.SESSION_TOKEN_KEY), null);
  assert.equal(dom.byId.get("dashboard-content").classList.contains("hidden"), true);
  assert.equal(dom.byId.get("connect-btn").disabled, false);

  // Verify AbortSignal fired for wave 2 fetches
  for (const sig of signals.slice(urlsBeforeRefresh)) {
    assert.equal(sig.aborted, true);
  }

  // 4. Even if mocked fetch ignores signal and resolves late with valid data,
  //    no follow-up PR request may fire and private dashboard must stay hidden.
  for (const { url, d } of deferreds) {
    if (url.endsWith("contents/STATUS.md")) d.resolve(okResponse({ content: b64(CLEAN_STATUS) }));
    else if (url.endsWith("contents/docs/ops/agent-matrix.md")) d.resolve(okResponse({ content: b64(CLEAN_MATRIX) }));
    else if (url.endsWith("contents/docs/ops/budget-state.json")) d.resolve(okResponse({ content: b64(CLEAN_BUDGET) }));
    else if (url.endsWith("commits/main")) d.resolve(okResponse({ sha: "2222222bbbbbbb" }));
  }
  await new Promise((r) => setTimeout(r, 30));

  const wave2Urls = urls.slice(urlsBeforeRefresh);
  assert.equal(wave2Urls.some((u) => u.includes("pulls")), false);
  assert.equal(dom.byId.get("dashboard-content").classList.contains("hidden"), true);
  assert.match(dom.byId.get("status-banner").textContent, /토큰을 삭제했습니다/);
  assert.equal(dom.byId.get("disconnect-btn").classList.contains("hidden"), true);
});

test("P2 regression: disconnect/wipe button is immediately available during loading and after initial HTTP 401 failure", async () => {
  const dom = createFakeDom();
  const storage = createFakeStorage();
  const pending = createDeferred();

  const fetchFn = async () => pending.promise;

  const app = App.initDashboardApp({
    doc: dom,
    core: Core,
    fetchFn,
    storage,
    AbortControllerCtor: AbortController,
  });

  // Submit token with sessionStorage enabled
  dom.byId.get("token-input").value = "bad-token-401";
  dom.byId.get("remember-session").checked = true;
  dom.byId.get("auth-form").dispatch("submit", { preventDefault() {} });

  // While loading, disconnect button MUST already be visible
  assert.equal(dom.byId.get("disconnect-btn").classList.contains("hidden"), false);
  assert.equal(storage.getItem(App.SESSION_TOKEN_KEY), "bad-token-401");

  // Resolve with HTTP 401
  pending.resolve(errorResponse(401));
  await new Promise((r) => setTimeout(r, 20));

  // After HTTP 401, dashboard stays hidden, error is shown, and disconnect button MUST remain visible
  assert.equal(dom.byId.get("dashboard-content").classList.contains("hidden"), true);
  assert.match(dom.byId.get("status-banner").textContent, /인증 실패\(401\)/);
  assert.equal(dom.byId.get("disconnect-btn").classList.contains("hidden"), false);

  // Clicking disconnect wipes sessionStorage and memory token
  dom.byId.get("disconnect-btn").dispatch("click");
  assert.equal(app.getActiveToken(), "");
  assert.equal(storage.getItem(App.SESSION_TOKEN_KEY), null);
  assert.equal(dom.byId.get("disconnect-btn").classList.contains("hidden"), true);
});

test("P2 regression: disconnect/wipe button stays available when sensitive-leak guard blocks rendering", async () => {
  const dom = createFakeDom();
  const storage = createFakeStorage();
  const leakedEmail = ["leak.user", "@", "example.invalid"].join("");
  const leakedStatus = CLEAN_STATUS.replace("작업1", leakedEmail);

  const fetchFn = async (url) => {
    if (url.endsWith("contents/STATUS.md")) return okResponse({ content: b64(leakedStatus) });
    if (url.endsWith("contents/docs/ops/agent-matrix.md")) return okResponse({ content: b64(CLEAN_MATRIX) });
    if (url.endsWith("contents/docs/ops/budget-state.json")) return okResponse({ content: b64(CLEAN_BUDGET) });
    if (url.endsWith("commits/main")) return okResponse({ sha: "3333333ccccccc" });
    return okResponse([]);
  };

  App.initDashboardApp({
    doc: dom,
    core: Core,
    fetchFn,
    storage,
    AbortControllerCtor: AbortController,
  });

  dom.byId.get("token-input").value = "synthetic-token-leak";
  dom.byId.get("remember-session").checked = true;
  dom.byId.get("auth-form").dispatch("submit", { preventDefault() {} });
  await new Promise((r) => setTimeout(r, 20));

  assert.equal(dom.byId.get("dashboard-content").classList.contains("hidden"), true);
  assert.match(dom.byId.get("status-banner").textContent, /보안 차단/);
  assert.equal(dom.byId.get("disconnect-btn").classList.contains("hidden"), false);

  dom.byId.get("disconnect-btn").dispatch("click");
  assert.equal(storage.getItem(App.SESSION_TOKEN_KEY), null);
  assert.equal(dom.byId.get("disconnect-btn").classList.contains("hidden"), true);
});

test("P2 regression: browser auto-init survives SecurityError on sessionStorage getter and supports memory-only auth", async () => {
  const dom = createFakeDom();
  const rootDir = path.resolve(__dirname, "..");
  const coreSrc = fs.readFileSync(path.join(rootDir, "dashboard-core.js"), "utf8");
  const appSrc = fs.readFileSync(path.join(rootDir, "dashboard.js"), "utf8");

  const fetchFn = async (url) => {
    if (url.endsWith("contents/STATUS.md")) return okResponse({ content: b64(CLEAN_STATUS) });
    if (url.endsWith("contents/docs/ops/agent-matrix.md")) return okResponse({ content: b64(CLEAN_MATRIX) });
    if (url.endsWith("contents/docs/ops/budget-state.json")) return okResponse({ content: b64(CLEAN_BUDGET) });
    if (url.endsWith("commits/main")) return okResponse({ sha: "4444444ddddddd" });
    if (url.includes("pulls?state=open")) return okResponse([]);
    throw new Error(`unexpected url ${url}`);
  };

  const sandbox = {
    document: dom,
    fetch: fetchFn,
    AbortController,
    URL,
    TextDecoder,
    atob: (s) => Buffer.from(s, "base64").toString("binary"),
    Date,
    Promise,
    JSON,
    Set,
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

  // Memory-only auth works even when sessionStorage getter throws SecurityError
  dom.byId.get("token-input").value = "synthetic-memory-token";
  dom.byId.get("remember-session").checked = false;
  dom.byId.get("auth-form").dispatch("submit", { preventDefault() {} });
  await new Promise((r) => setTimeout(r, 25));

  assert.equal(dom.byId.get("dashboard-content").classList.contains("hidden"), false);
  assert.equal(dom.byId.get("disconnect-btn").classList.contains("hidden"), false);

  dom.byId.get("disconnect-btn").dispatch("click");
  assert.equal(dom.byId.get("dashboard-content").classList.contains("hidden"), true);
  assert.equal(dom.byId.get("disconnect-btn").classList.contains("hidden"), true);
});
