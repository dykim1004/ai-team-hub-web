(function (root, factory) {
  const api = factory();
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    root.HubDashboardCore = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const DEFAULT_REPO = "dykim1004/ai-team-hub";
  const REPO_SLUG_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
  const ALLOWED_BUDGET_STATUSES = new Set(["미확인", "정상", "주의", "보호", "차단"]);
  const RESTRICTED_RANK = { 주의: 1, 보호: 2, 차단: 3 };

  const SENSITIVE_PATTERNS = [
    ["PEM Private Key", /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/],
    ["GitHub PAT", /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/],
    ["Discord Bot Token", /[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{6}\.[A-Za-z0-9_-]{20,}/],
    ["Discord Mention ID", /<[@#]!?[0-9]{17,20}>/],
    ["Discord Snowflake ID", /(^|[^0-9])[0-9]{17,20}(?![0-9])/],
    ["Email Address", /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/],
    ["Korean Phone Number", /(^|[^0-9])01[016789]-?[0-9]{3,4}-?[0-9]{4}(?![0-9])/],
    [
      "IPv4 Address",
      /\b(?:(?:25[0-5]|2[0-4][0-9]|1?[0-9]?[0-9])\.){3}(?:25[0-5]|2[0-4][0-9]|1?[0-9]?[0-9])\b/,
    ],
    [
      "Personal Routine/Schedule",
      /(?:기상|취침|잠든|잠자는|일어난|출근|퇴근)\s*(?:시간|시각)?\s*[:은는이가]?\s*(?:오전|오후|새벽|밤|아침|저녁)?\s*[0-9]{1,2}\s*(?:시|:[0-9]{2})|(?:(?:오전|오후|새벽|밤|아침|저녁)\s*)?[0-9]{1,2}\s*(?:시|:[0-9]{2})\s*에?\s*(?:기상|취침|잠|일어남|일어났|출근|퇴근)/,
    ],
  ];

  function parseRepoSlug(raw) {
    const text = String(raw || "").trim();
    if (!REPO_SLUG_RE.test(text)) {
      return null;
    }
    const parts = text.split("/");
    const owner = parts[0];
    const repo = parts[1];
    if (owner === "." || owner === ".." || repo === "." || repo === "..") {
      return null;
    }
    return { owner, repo, slug: `${owner}/${repo}` };
  }

  function buildGitHubApiUrl(repoSlug, resourcePath) {
    const parsed = parseRepoSlug(repoSlug);
    if (!parsed) {
      throw new Error("유효하지 않은 저장소 형식입니다. 'owner/repo' 형식을 사용하세요.");
    }
    const cleanPath = String(resourcePath || "").replace(/^\/+/, "");
    if (
      !cleanPath ||
      cleanPath.includes("..") ||
      cleanPath.startsWith("http:") ||
      cleanPath.startsWith("https:") ||
      /[\r\n\t\s]/.test(cleanPath)
    ) {
      throw new Error("허용되지 않은 GitHub API 경로입니다.");
    }
    return `https://api.github.com/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/${cleanPath}`;
  }

  function safeGitHubHttpsUrl(rawUrl) {
    if (!rawUrl) {
      return null;
    }
    const text = String(rawUrl).trim();
    if (!text || /[\r\n\t\s]/.test(text)) {
      return null;
    }
    try {
      const parsed = new URL(text);
      if (parsed.protocol !== "https:" || parsed.hostname !== "github.com") {
        return null;
      }
      return parsed.toString();
    } catch (_) {
      return null;
    }
  }

  function stripBackticks(text) {
    return String(text || "").replace(/`+/g, "").trim();
  }

  function formatShortAgentLabel(runtimeDisplay) {
    const clean = stripBackticks(runtimeDisplay);
    const base = clean.split(" (")[0].trim();
    if (clean.includes("로컬") && !base.includes("로컬")) {
      return `${base} (로컬)`;
    }
    return base || "-";
  }

  function normalizeBudgetStatus(value) {
    const val = String(value || "").trim();
    return ALLOWED_BUDGET_STATUSES.has(val) ? val : "미확인";
  }

  function resolveEffectiveBudgetStatus(window5h, windowWeekly) {
    const s5 = normalizeBudgetStatus(window5h);
    const sw = normalizeBudgetStatus(windowWeekly);
    const restricted = [s5, sw].filter((s) => Object.prototype.hasOwnProperty.call(RESTRICTED_RANK, s));
    if (restricted.length > 0) {
      restricted.sort((a, b) => RESTRICTED_RANK[b] - RESTRICTED_RANK[a]);
      return restricted[0];
    }
    if (s5 === "정상" && sw === "정상") {
      return "정상";
    }
    return "미확인";
  }

  function parsePoolIndependence(poolCell) {
    const clean = stripBackticks(poolCell);
    if (
      clean.includes("독립성 미확인") ||
      clean.includes("독립 여부 미확인") ||
      clean.includes("미확인")
    ) {
      return "미확인";
    }
    if (clean.includes("비독립") || clean.includes("공유")) {
      return "공유";
    }
    if (/(^|[^가-힣])독립(?!성)/.test(clean)) {
      return "독립";
    }
    return "미확인";
  }

  function summarizePoolIndependence(agentRows) {
    if (!agentRows || agentRows.length === 0) {
      return "등록 에이전트 없음";
    }
    const counts = { 독립: 0, 공유: 0, 미확인: 0 };
    for (const row of agentRows) {
      const key = Object.prototype.hasOwnProperty.call(counts, row.independence)
        ? row.independence
        : "미확인";
      counts[key] += 1;
    }
    const total = agentRows.length;
    if (counts.독립 === total) {
      return "전원 독립 풀";
    }
    if (counts.공유 === total) {
      return "전원 공유 풀";
    }
    if (counts.미확인 === total) {
      return "독립성 미확인";
    }
    const parts = [];
    for (const label of ["독립", "공유", "미확인"]) {
      if (counts[label] > 0) {
        parts.push(`${label} ${counts[label]}`);
      }
    }
    return `혼합 풀(${parts.join(" / ")})`;
  }

  function extractPoolAlias(poolCell) {
    const match = String(poolCell || "").match(/`(pool-[a-z0-9-]+)`/);
    if (match) {
      return match[1];
    }
    const cleaned = stripBackticks(String(poolCell || "").split("(")[0]);
    return cleaned || "미확인";
  }

  function parseMarkdownSections(markdownText) {
    const sections = {};
    let currentSection = null;
    const lines = String(markdownText || "").split(/\r?\n/);
    let i = 0;

    while (i < lines.length) {
      const line = lines[i].trim();
      if (line.startsWith("## ")) {
        currentSection = line.slice(3).trim();
        if (!Object.prototype.hasOwnProperty.call(sections, currentSection)) {
          sections[currentSection] = [];
        }
        i += 1;
        continue;
      }

      if (currentSection && line.startsWith("|") && i + 1 < lines.length) {
        const sep = lines[i + 1].trim();
        if (sep.startsWith("|") && sep.includes("---")) {
          const headers = line
            .replace(/^\|/, "")
            .replace(/\|$/, "")
            .split("|")
            .map((cell) => cell.trim());
          i += 2;
          while (i < lines.length && lines[i].trim().startsWith("|")) {
            const rawRow = lines[i].trim();
            const cells = rawRow
              .replace(/^\|/, "")
              .replace(/\|$/, "")
              .split("|")
              .map((cell) => cell.trim());
            while (cells.length < headers.length) {
              cells.push("");
            }
            const row = {};
            for (let idx = 0; idx < headers.length; idx += 1) {
              row[headers[idx]] = cells[idx];
            }
            const firstVal = String(row[headers[0]] || "").trim();
            if (firstVal && firstVal !== "-") {
              sections[currentSection].push(row);
            }
            i += 1;
          }
          continue;
        }
      }
      i += 1;
    }
    return sections;
  }

  function decodeBase64Utf8(base64Text) {
    const cleaned = String(base64Text || "").replace(/\s+/g, "");
    if (!cleaned) {
      return "";
    }
    if (typeof Buffer !== "undefined") {
      return Buffer.from(cleaned, "base64").toString("utf-8");
    }
    const binary = atob(cleaned);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder("utf-8").decode(bytes);
  }

  function looksLikeIpv6(candidate) {
    if (!candidate || !candidate.includes(":")) {
      return false;
    }
    const clean = candidate.split("%")[0];
    if (clean.includes("::")) {
      const parts = clean.split("::");
      if (parts.length !== 2) {
        return false;
      }
      const left = parts[0] ? parts[0].split(":") : [];
      const right = parts[1] ? parts[1].split(":") : [];
      if (left.length + right.length > 7) {
        return false;
      }
      const hexRe = /^[0-9a-fA-F]{1,4}$/;
      return left.every((g) => hexRe.test(g)) && right.every((g) => hexRe.test(g));
    }
    const groups = clean.split(":");
    if (groups.length !== 8) {
      return false;
    }
    return groups.every((g) => /^[0-9a-fA-F]{1,4}$/.test(g));
  }

  function findSensitiveLeak(text) {
    const content = String(text || "");
    for (const [label, pattern] of SENSITIVE_PATTERNS) {
      if (pattern.test(content)) {
        return label;
      }
    }
    const ipv6Re = /(^|[^A-Za-z0-9_:])([0-9a-fA-F:]+(?:%[A-Za-z0-9_.-]+)?)(?=$|[^A-Za-z0-9_:])/g;
    let match;
    while ((match = ipv6Re.exec(content)) !== null) {
      const candidate = match[2];
      if (candidate.split(":").length >= 3 && looksLikeIpv6(candidate)) {
        return "IPv6 Address";
      }
    }
    return null;
  }

  function parseLinkHasNext(linkHeader) {
    if (!linkHeader) {
      return false;
    }
    return /rel="next"/i.test(String(linkHeader));
  }

  function splitOpenPrs(prList, dotPrFallback, truncated) {
    const workPrs = [];
    let dotPr = null;
    for (const pr of prList || []) {
      const normalized = {
        number: pr.number,
        title: String(pr.title || ""),
        headRefName: String(pr.head && pr.head.ref ? pr.head.ref : pr.headRefName || ""),
        isDraft: Boolean(pr.draft !== undefined ? pr.draft : pr.isDraft),
        url: safeGitHubHttpsUrl(pr.html_url || pr.url),
      };
      if (normalized.number === 1) {
        dotPr = normalized;
      } else {
        workPrs.push(normalized);
      }
    }
    if (!dotPr && dotPrFallback && dotPrFallback.state === "open") {
      dotPr = {
        number: dotPrFallback.number,
        title: String(dotPrFallback.title || ""),
        headRefName: String(
          dotPrFallback.head && dotPrFallback.head.ref
            ? dotPrFallback.head.ref
            : dotPrFallback.headRefName || ""
        ),
        isDraft: Boolean(dotPrFallback.draft !== undefined ? dotPrFallback.draft : dotPrFallback.isDraft),
        url: safeGitHubHttpsUrl(dotPrFallback.html_url || dotPrFallback.url),
      };
    }
    return {
      workPrs,
      dotPr,
      truncated: Boolean(truncated),
    };
  }

  function buildDashboardModel(input) {
    const statusSections = parseMarkdownSections(input.statusMd || "");
    const matrixSections = parseMarkdownSections(input.matrixMd || "");
    const budgetData = input.budgetJson || {};
    const pools = budgetData.pools || {};

    const matrixRows = matrixSections["에이전트 매트릭스"] || [];
    const agents = matrixRows.map((row) => {
      const poolCell = row["예산 풀 (독립 여부)"] || "";
      const poolAlias = extractPoolAlias(poolCell);
      const poolEntry = pools[poolAlias] || {};
      const w5 = normalizeBudgetStatus(poolEntry.window_5h);
      const ww = normalizeBudgetStatus(poolEntry.window_weekly);
      const effective = resolveEffectiveBudgetStatus(w5, ww);
      const runtime = stripBackticks(row["실제 실행 이름"] || "");
      return {
        logical: stripBackticks(row["논리 역할"] || ""),
        runtime,
        shortName: formatShortAgentLabel(runtime),
        poolAlias,
        independence: parsePoolIndependence(poolCell),
        window5h: w5,
        windowWeekly: ww,
        effective,
        evidence: String(poolEntry.evidence || "미등록"),
        checkedAt: String(poolEntry.checked_at || "-"),
        providerResetAt: poolEntry.provider_reset_at || null,
      };
    });

    const decisions = (statusSections["결정 필요"] || []).map((r) => ({
      topic: stripBackticks(r["안건"] || ""),
      background: stripBackticks(r["배경"] || ""),
      action: stripBackticks(r["결정할 내용"] || ""),
    }));

    const inProgress = (statusSections["진행 중"] || []).map((r) => ({
      task: stripBackticks(r["작업"] || ""),
      ref: stripBackticks(r["기준 PR / 이슈"] || ""),
      owner: stripBackticks(r["대표 담당자"] || ""),
      state: stripBackticks(r["상태"] || ""),
      note: stripBackticks(r["비고"] || ""),
    }));

    const waiting = (statusSections["대기 중"] || []).map((r) => ({
      task: stripBackticks(r["작업"] || ""),
      owner: stripBackticks(r["예정 담당자"] || ""),
      priority: stripBackticks(r["우선순위"] || ""),
      note: stripBackticks(r["비고"] || ""),
    }));

    const recentDone = (statusSections["최근 완료"] || []).slice(0, 5).map((r) => ({
      date: stripBackticks(r["완료일"] || ""),
      task: stripBackticks(r["작업"] || ""),
      owner: stripBackticks(r["담당"] || ""),
      path: stripBackticks(r["결과 경로"] || ""),
    }));

    const prSplit = splitOpenPrs(input.openPrs || [], input.dotPrFallback || null, input.prsTruncated);
    const prFetched = !input.prsError;
    const openWorkPrsLabel = !prFetched
      ? "미조회"
      : prSplit.truncated
      ? `${prSplit.workPrs.length}건+(일부)`
      : `${prSplit.workPrs.length}건`;

    return {
      repoSlug: input.repoSlug || DEFAULT_REPO,
      headSha: input.headSha || "unknown",
      fetchedAtLabel: input.fetchedAtLabel || "-",
      poolSummary: summarizePoolIndependence(agents),
      budgetCounts: summarizeBudgetCounts(agents),
      summary: {
        decisions: decisions.length,
        inProgress: inProgress.length,
        waiting: waiting.length,
        openWorkPrsLabel,
        agents: agents.length,
      },
      decisions,
      inProgress,
      waiting,
      recentDone,
      agents,
      prs: {
        fetched: prFetched,
        error: input.prsError || null,
        truncated: prSplit.truncated,
        workPrs: prSplit.workPrs,
        dotPr: prSplit.dotPr,
      },
    };
  }

  function summarizeBudgetCounts(agents) {
    const counts = { 차단: 0, 보호: 0, 주의: 0, 미확인: 0, 정상: 0 };
    for (const agent of agents || []) {
      const key = Object.prototype.hasOwnProperty.call(counts, agent.effective)
        ? agent.effective
        : "미확인";
      counts[key] += 1;
    }
    return counts;
  }

  function matchesSearchQuery(fields, rawQuery) {
    const q = String(rawQuery || "").trim().toLowerCase();
    if (!q) {
      return true;
    }
    return (fields || []).some((val) => String(val || "").toLowerCase().includes(q));
  }

  return {
    DEFAULT_REPO,
    parseRepoSlug,
    buildGitHubApiUrl,
    safeGitHubHttpsUrl,
    stripBackticks,
    formatShortAgentLabel,
    normalizeBudgetStatus,
    resolveEffectiveBudgetStatus,
    parsePoolIndependence,
    summarizePoolIndependence,
    summarizeBudgetCounts,
    matchesSearchQuery,
    extractPoolAlias,
    parseMarkdownSections,
    decodeBase64Utf8,
    findSensitiveLeak,
    parseLinkHasNext,
    splitOpenPrs,
    buildDashboardModel,
  };
});
