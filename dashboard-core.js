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

  function validateControlPrNumber(raw) {
    const n = Number(raw);
    if (!Number.isSafeInteger(n) || n <= 1 || n === 13) {
      return null;
    }
    return n;
  }

  function buildGitHubCommentPostUrl(repoSlug, prNumber) {
    const parsed = parseRepoSlug(repoSlug);
    if (!parsed) {
      throw new Error("유효하지 않은 저장소 형식입니다. 'owner/repo' 형식을 사용하세요.");
    }
    const pr = validateControlPrNumber(prNumber);
    if (!pr) {
      throw new Error("제어 PR 번호는 PR #1·#13을 제외한 2 이상 정수여야 합니다.");
    }
    return `https://api.github.com/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/issues/${pr}/comments`;
  }

  function buildGitHubViewerUrl() {
    return "https://api.github.com/user";
  }

  function canonicalizeValue(val) {
    if (val === null || typeof val !== "object") {
      return JSON.stringify(val);
    }
    if (Array.isArray(val)) {
      return "[" + val.map(canonicalizeValue).join(",") + "]";
    }
    const keys = Object.keys(val)
      .filter((k) => val[k] !== undefined)
      .sort();
    return "{" + keys.map((k) => JSON.stringify(k) + ":" + canonicalizeValue(val[k])).join(",") + "}";
  }

  function buildCommandSigningInput(params) {
    return JSON.stringify([
      "dotroom:cmd:v1",
      String(params.repo || "").trim().toLowerCase(),
      Number(params.pr),
      String(params.keyId || ""),
      Number(params.authorId),
      String(params.id || ""),
      Number(params.ts),
      String(params.op || ""),
      canonicalizeValue(params.args || {}),
    ]);
  }

  function buildCommandEnvelopeComment(params) {
    const meta = {
      v: 1,
      id: params.id,
      ts: params.ts,
      keyId: params.keyId,
      op: params.op,
      args: params.args || {},
      sig: params.sig,
    };
    const label = String(params.summary || `[제어 명령] ${params.op}`).trim();
    return `<!-- dotroom:cmd:v1 ${canonicalizeValue(meta)} -->\n${label}`;
  }

  const DOTROOM_CMD_PREFIX_RE = /^\s*<!--\s*dotroom:cmd:v1\s+(\{[\s\S]*?\})\s*-->/;
  const DOTROOM_CMD_ACK_RE = /^\s*<!--\s*dotroom:cmd-ack:v1\s+(\{[\s\S]*?\})\s*-->/;
  const ALLOWED_ACK_OPS = new Set([
    "create_topic_room",
    "meeting_post",
    "meeting_control",
    "meeting_add_minute",
    "archive_topic_room",
    "delete_topic_room",
  ]);
  const ALLOWED_ACK_STATUSES = new Set([
    "executed",
    "executed_feed_failed",
    "failed",
    "duplicate",
  ]);

  function buildAckSigningInput(params) {
    return JSON.stringify([
      "dotroom:cmd-ack:v1",
      String(params.repo || "").trim().toLowerCase(),
      Number(params.pr),
      String(params.keyId || ""),
      String(params.id || ""),
      String(params.op || ""),
      String(params.status || ""),
      params.roomId ? String(params.roomId) : "",
      String(params.summary || "").slice(0, 240),
      Number(params.ts),
    ]);
  }

  function parseCommandEnvelopeId(comment) {
    if (!comment || typeof comment.body !== "string") {
      return null;
    }
    const m = comment.body.match(DOTROOM_CMD_PREFIX_RE);
    if (!m) {
      return null;
    }
    let meta;
    try {
      meta = JSON.parse(m[1]);
    } catch (_) {
      return null;
    }
    if (!meta || typeof meta !== "object" || Array.isArray(meta) || meta.v !== 1) {
      return null;
    }
    if (typeof meta.id !== "string" || !/^[A-Za-z0-9_-]{12,64}$/.test(meta.id)) {
      return null;
    }
    return {
      id: meta.id,
      op: typeof meta.op === "string" ? meta.op : "",
      keyId: typeof meta.keyId === "string" ? meta.keyId : "",
      ts: Number.isSafeInteger(meta.ts) ? meta.ts : null,
    };
  }

  function parseCommandAckComment(comment) {
    if (!comment || typeof comment.body !== "string") {
      return null;
    }
    const m = comment.body.match(DOTROOM_CMD_ACK_RE);
    if (!m) {
      return null;
    }
    let ack;
    try {
      ack = JSON.parse(m[1]);
    } catch (_) {
      return null;
    }
    if (!ack || typeof ack !== "object" || Array.isArray(ack) || ack.v !== 1) {
      return null;
    }
    if (typeof ack.id !== "string" || !/^[A-Za-z0-9_-]{12,64}$/.test(ack.id)) {
      return null;
    }
    if (typeof ack.op !== "string" || !ALLOWED_ACK_OPS.has(ack.op)) {
      return null;
    }
    if (typeof ack.status !== "string" || !ALLOWED_ACK_STATUSES.has(ack.status)) {
      return null;
    }
    if (ack.roomId !== null && ack.roomId !== undefined && typeof ack.roomId !== "string") {
      return null;
    }
    if (!Number.isSafeInteger(ack.ts) || ack.ts <= 0) {
      return null;
    }
    if (typeof ack.keyId !== "string" || !/^[A-Za-z0-9_-]{1,32}$/.test(ack.keyId)) {
      return null;
    }
    if (
      typeof ack.sig !== "string" ||
      !(/^[A-Za-z0-9_-]{43}$/.test(ack.sig) || /^[A-Za-z0-9_-]{86}$/.test(ack.sig))
    ) {
      return null;
    }
    return {
      id: ack.id,
      op: ack.op,
      status: ack.status,
      roomId: ack.roomId ? String(ack.roomId) : null,
      summary: String(ack.summary || "").slice(0, 240),
      ts: ack.ts,
      keyId: ack.keyId,
      sig: ack.sig,
    };
  }

  function formatDiscordFallbackCommand(opts) {
    const o = opts || {};
    const targets = Array.isArray(o.targets) && o.targets.length > 0 ? o.targets.map((t) => `@${t}`).join(" ") : "";
    if (o.op === "create_topic_room") {
      const modeText =
        o.mode === "ai_discussion"
          ? `AI 토론(최대 ${o.maxRounds || 2}라운드, 호출 ${o.maxCalls || 6}회)`
          : "사용자 주도";
      const lines = [
        `@agy-cloud 새 주제 회의방을 만들어 진행해줘.`,
        `- 방 이름: ${o.name || "새 주제방"}`,
        `- 방식: ${modeText}`,
      ];
      if (targets) lines.push(`- 호출 대상: ${targets}`);
      if (o.text) lines.push(`- 첫 안건: ${o.text}`);
      return lines.join("\n");
    }
    if (o.op === "meeting_control") {
      const actMap = { start: "토론 시작", pause: "일시정지", resume: "재개", stop: "중지" };
      return `@agy-cloud [${o.roomName || "회의실"}] 회의를 ${actMap[o.action] || o.action}해줘.`;
    }
    if (o.op === "meeting_add_minute") {
      return `@agy-cloud [${o.roomName || "회의실"}] 방장 최종 결정으로 기록해줘: ${o.content || ""}`;
    }
    if (o.op === "archive_topic_room") {
      return `@agy-cloud [${o.roomName || "회의실"}] 방을 ${o.archived === false ? "보관 해제(복원)" : "보관"}해줘.`;
    }
    if (o.op === "delete_topic_room") {
      return `@agy-cloud [${o.roomName || "회의실"}] 방을 영구 삭제해줘.`;
    }
    return `@agy-cloud [${o.roomName || "회의실"}] ${targets ? `${targets} ` : ""}${o.text || ""}`.trim();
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

  function parseLinkPageNumber(linkHeader, rel) {
    if (!linkHeader || !rel) {
      return null;
    }
    const targetRel = String(rel).toLowerCase();
    const parts = String(linkHeader).split(",");
    for (const part of parts) {
      const m = part.match(/<([^>]+)>\s*;\s*rel="([^"]+)"/i);
      if (!m || m[2].toLowerCase() !== targetRel) {
        continue;
      }
      const pageMatch = m[1].match(/[?&]page=(\d+)/);
      if (pageMatch) {
        const num = Number(pageMatch[1]);
        if (Number.isSafeInteger(num) && num >= 1) {
          return num;
        }
      }
    }
    return null;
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
      chat: input.chat || buildChatModel({ fetched: true }),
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

  const DOTROOM_SIGN_PREFIX_RE = /^\s*<!--\s*dotroom:sign:v1\s+[A-Za-z0-9_-]{86}\s*-->\r?\n/;
  const DOTROOM_ENVELOPE_RE = /^\s*<!--\s*dotroom:v1\s+(\{[\s\S]*?\})\s*-->\s*/;
  const MAX_BRIDGE_PRS = 5;
  const MAX_CHAT_COMMENT_PAGES = 3;

  function normalizeChatSender(rawFrom) {
    const clean = String(rawFrom || "").trim();
    const lower = clean.toLowerCase();
    if (lower === "owner" || clean === "나" || clean === "방장") {
      return { key: "owner", label: "방장" };
    }
    if (lower === "dot") {
      return { key: "dot", label: "dot" };
    }
    if (lower === "muse" || clean === "뮤즈") {
      return { key: "muse", label: "Muse" };
    }
    if (lower === "pickle" || clean === "피클") {
      return { key: "pickle", label: "Pickle" };
    }
    if (lower === "agy" || lower === "agy-cloud") {
      return { key: "other", label: clean || "agy" };
    }
    if (lower === "codex" || lower === "codex-cloud") {
      return { key: "other", label: clean || "codex" };
    }
    return { key: "other", label: clean || "알 수 없음" };
  }

  function findBridgePrsWithMeta(openPrs) {
    const matched = [];
    for (const pr of openPrs || []) {
      if (!pr || typeof pr.number !== "number" || pr.number === 1) {
        continue;
      }
      const title = String(pr.title || "");
      const head = String((pr.head && pr.head.ref) || pr.headRefName || "");
      if (
        title.startsWith("[브릿지]") ||
        title.includes("중계 전용 PR") ||
        head.includes("dotroom-bridge-inbox")
      ) {
        matched.push({
          number: pr.number,
          title,
          headRefName: head,
          url: safeGitHubHttpsUrl(pr.html_url || pr.url),
        });
      }
    }
    return {
      prs: matched.slice(0, MAX_BRIDGE_PRS),
      truncated: matched.length > MAX_BRIDGE_PRS,
      totalMatched: matched.length,
    };
  }

  function findBridgePrs(openPrs) {
    return findBridgePrsWithMeta(openPrs).prs;
  }

  function parseDotRoomEnvelopeComment(comment, prInfo) {
    if (!comment || typeof comment.body !== "string") {
      return null;
    }
    let rawBody = comment.body;
    let hasSignHeader = false;
    const signMatch = rawBody.match(DOTROOM_SIGN_PREFIX_RE);
    if (signMatch) {
      hasSignHeader = true;
      rawBody = rawBody.slice(signMatch[0].length);
    } else if (/^\s*<!--\s*dotroom:sign:/i.test(rawBody)) {
      return null;
    }
    const match = rawBody.match(DOTROOM_ENVELOPE_RE);
    if (!match) {
      return null;
    }
    let meta;
    try {
      meta = JSON.parse(match[1]);
    } catch (_) {
      return null;
    }
    if (!meta || typeof meta !== "object" || Array.isArray(meta)) {
      return null;
    }
    let body = rawBody.slice(match[0].length).trim();
    const senderRaw = String(meta.from || "").trim();
    if (senderRaw) {
      const prefix = `[${senderRaw}]`;
      if (body.toLowerCase().startsWith(prefix.toLowerCase())) {
        body = body.slice(prefix.length).trim();
      }
    }
    const sender = normalizeChatSender(senderRaw);
    const roomName = String(meta.room || (prInfo && prInfo.title) || "브릿지 방").trim();
    const prNumber = prInfo && typeof prInfo.number === "number" ? prInfo.number : null;
    const roomKey = prNumber ? `bridge-pr-${prNumber}:${roomName}` : `bridge:${roomName}`;
    return {
      id: String(meta.id || comment.id || ""),
      roomKey,
      roomName,
      source: prNumber ? `GitHub 브릿지 PR #${prNumber}` : "GitHub 브릿지",
      senderKey: sender.key,
      senderLabel: sender.label,
      hasSignHeader,
      signatureVerified: false,
      to: Array.isArray(meta.to) ? meta.to.map((x) => String(x || "").trim()).filter(Boolean) : [],
      dispatches: [],
      turn: typeof meta.turn === "number" && Number.isSafeInteger(meta.turn) ? meta.turn : null,
      replyTo: meta.replyTo ? String(meta.replyTo) : null,
      body,
      time: String(comment.created_at || meta.time || ""),
      url: safeGitHubHttpsUrl(comment.html_url),
      prNumber,
    };
  }

  function normalizeMeetingMeta(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return null;
    }
    return {
      mode: String(raw.mode || "user_led"),
      status: String(raw.status || "idle"),
      generation: Number.isSafeInteger(raw.generation) ? raw.generation : null,
      currentRound: Number.isSafeInteger(raw.current_round) ? raw.current_round : 0,
      maxRounds: Number.isSafeInteger(raw.max_rounds) ? raw.max_rounds : 0,
      usedCalls: Number.isSafeInteger(raw.used_calls) ? raw.used_calls : 0,
      maxCalls: Number.isSafeInteger(raw.max_calls) ? raw.max_calls : 0,
      pendingDispatches: Number.isSafeInteger(raw.pending_dispatches) ? raw.pending_dispatches : 0,
      speakOrder: Array.isArray(raw.speak_order)
        ? raw.speak_order.map((x) => String(x || "").trim()).filter(Boolean)
        : [],
      callBudgetNote: raw.call_budget_note ? String(raw.call_budget_note) : "",
      archived: Boolean(raw.archived || raw.archived_at),
      archivedAt: raw.archived_at ? String(raw.archived_at) : null,
    };
  }

  function normalizeMeetingMinutes(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return null;
    }
    const groups = ["opinions", "agreements", "disagreements", "proposals", "decisions", "action_items"];
    const out = {};
    let total = 0;
    for (const g of groups) {
      const list = Array.isArray(raw[g]) ? raw[g] : [];
      out[g] = list
        .filter((item) => item && typeof item === "object")
        .map((item) => ({
          kind: String(item.kind || g),
          actor: String(item.actor || ""),
          author: String(item.author || item.actor || ""),
          content: String(item.content || "").trim(),
          assignee: item.assignee ? String(item.assignee) : null,
          status: String(item.status || "proposed"),
          approvedBy: item.approved_by ? String(item.approved_by) : null,
        }))
        .filter((item) => item.content);
      total += out[g].length;
    }
    return total > 0 ? out : null;
  }

  function parseDotRoomFeedSnapshot(snapshotJson) {
    if (!snapshotJson || typeof snapshotJson !== "object" || Array.isArray(snapshotJson)) {
      return { rooms: [], messages: [], updatedAt: null, roomsTotal: 0, roomsTruncated: false };
    }
    const rooms = [];
    const messages = [];
    const rawRooms = Array.isArray(snapshotJson.rooms) ? snapshotJson.rooms : [];
    for (const r of rawRooms) {
      if (!r || typeof r !== "object") {
        continue;
      }
      const roomId = String(r.id || r.name || "dotroom").trim();
      const roomName = String(r.name || roomId).trim();
      const roomKey = `snapshot:${roomId}`;
      const source =
        r.mode === "meeting"
          ? "DotRoom 공동 회의실"
          : r.mode === "direct"
          ? "DotRoom 미러 (직접 연결)"
          : "DotRoom 미러 스냅샷";
      rooms.push({
        id: roomId,
        key: roomKey,
        name: roomName,
        source,
        mode: r.mode ? String(r.mode) : null,
        meeting: normalizeMeetingMeta(r.meeting),
        minutes: normalizeMeetingMinutes(r.minutes),
        minutesTruncated: Boolean(r.minutes_truncated),
        minutesTotal: Number.isSafeInteger(r.minutes_total) ? r.minutes_total : null,
      });
      const rawMsgs = Array.isArray(r.messages) ? r.messages : [];
      for (const m of rawMsgs) {
        if (!m || typeof m !== "object") {
          continue;
        }
        const sender = normalizeChatSender(m.from || m.author || m.actor);
        const body = String(m.body || "").trim();
        if (!body) {
          continue;
        }
        const rawDispatches = Array.isArray(m.dispatches) ? m.dispatches : [];
        const dispatches = rawDispatches
          .filter((d) => d && typeof d === "object" && typeof d.target === "string")
          .map((d) => ({
            target: String(d.target || "").trim().toLowerCase(),
            state: String(d.state || "pending").trim().toLowerCase(),
          }))
          .filter((d) => d.target);
        messages.push({
          id: String(m.id != null ? m.id : ""),
          roomKey,
          roomName,
          source,
          senderKey: sender.key,
          senderLabel: sender.label,
          to: Array.isArray(m.to) ? m.to.map((x) => String(x || "").trim()).filter(Boolean) : [],
          dispatches,
          turn: typeof m.turn === "number" && Number.isSafeInteger(m.turn) ? m.turn : null,
          replyTo: m.question_id ? String(m.question_id) : null,
          body,
          time: String(m.time || ""),
          url: null,
          prNumber: null,
        });
      }
    }
    const roomsTotal = Number.isSafeInteger(snapshotJson.rooms_total)
      ? snapshotJson.rooms_total
      : rooms.length;
    const roomsTruncated = Boolean(snapshotJson.rooms_truncated || roomsTotal > rooms.length);
    return {
      rooms,
      messages,
      updatedAt: snapshotJson.updated_at ? String(snapshotJson.updated_at) : null,
      roomsTotal,
      roomsTruncated,
    };
  }

  function buildChatModel(input) {
    const opts = input || {};
    const roomMap = new Map();
    const messages = [];
    let ignoredComments = 0;

    const snap = parseDotRoomFeedSnapshot(opts.snapshotJson);
    for (const r of snap.rooms) {
      roomMap.set(r.key, r);
    }
    for (const m of snap.messages) {
      messages.push(m);
    }

    for (const entry of opts.bridgeFeeds || []) {
      const prInfo = entry.pr || {};
      const comments = Array.isArray(entry.comments) ? entry.comments : [];
      for (const comment of comments) {
        const parsed = parseDotRoomEnvelopeComment(comment, prInfo);
        if (!parsed) {
          ignoredComments += 1;
          continue;
        }
        if (!roomMap.has(parsed.roomKey)) {
          roomMap.set(parsed.roomKey, {
            key: parsed.roomKey,
            name: parsed.roomName,
            source: parsed.source,
            url: prInfo.url || null,
          });
        }
        messages.push(parsed);
      }
    }

    messages.sort((a, b) => {
      const ta = Date.parse(a.time || "");
      const tb = Date.parse(b.time || "");
      if (!Number.isNaN(ta) && !Number.isNaN(tb) && ta !== tb) {
        return ta - tb;
      }
      return String(a.id).localeCompare(String(b.id));
    });

    return {
      fetched: Boolean(opts.fetched !== false),
      hasSnapshot: Boolean(opts.snapshotJson),
      snapshotUpdatedAt: snap.updatedAt,
      snapshotRoomsTotal: snap.roomsTotal,
      snapshotRoomsTruncated: snap.roomsTruncated,
      bridgePrCount: (opts.bridgeFeeds || []).length,
      bridgePrsTruncated: Boolean(opts.bridgePrsTruncated),
      truncated: Boolean(opts.truncated || opts.bridgePrsTruncated || snap.roomsTruncated),
      error: opts.error || null,
      ignoredComments,
      rooms: Array.from(roomMap.values()),
      messages,
    };
  }

  function findModelSensitiveLeak(model) {
    if (!model || typeof model !== "object") {
      return null;
    }
    const candidates = [model.repoSlug, model.headSha, model.poolSummary];
    for (const d of model.decisions || []) {
      candidates.push(d.topic, d.background, d.action);
    }
    for (const r of model.inProgress || []) {
      candidates.push(r.task, r.ref, r.owner, r.state, r.note);
    }
    for (const r of model.waiting || []) {
      candidates.push(r.task, r.owner, r.priority, r.note);
    }
    for (const r of model.recentDone || []) {
      candidates.push(r.date, r.task, r.owner, r.path);
    }
    for (const a of model.agents || []) {
      candidates.push(
        a.logical,
        a.runtime,
        a.shortName,
        a.poolAlias,
        a.independence,
        a.window5h,
        a.windowWeekly,
        a.effective,
        a.evidence,
        a.checkedAt,
        a.providerResetAt
      );
    }
    const prs = model.prs || {};
    for (const p of prs.workPrs || []) {
      candidates.push(p.title, p.headRefName, p.url);
    }
    if (prs.dotPr) {
      candidates.push(prs.dotPr.title, prs.dotPr.headRefName, prs.dotPr.url);
    }
    const chat = model.chat || {};
    for (const room of chat.rooms || []) {
      candidates.push(room.key, room.name, room.source, room.url, room.mode);
      if (room.meeting && typeof room.meeting === "object") {
        candidates.push(
          room.meeting.mode,
          room.meeting.status,
          room.meeting.callBudgetNote,
          room.meeting.archivedAt,
          Array.isArray(room.meeting.speakOrder) ? room.meeting.speakOrder.join(" ") : ""
        );
      }
      if (room.minutes && typeof room.minutes === "object") {
        for (const group of Object.values(room.minutes)) {
          for (const item of Array.isArray(group) ? group : []) {
            candidates.push(
              item.kind,
              item.actor,
              item.author,
              item.content,
              item.assignee,
              item.status,
              item.approvedBy
            );
          }
        }
      }
    }
    for (const msg of chat.messages || []) {
      candidates.push(
        msg.id,
        msg.roomKey,
        msg.roomName,
        msg.source,
        msg.senderKey,
        msg.senderLabel,
        Array.isArray(msg.to) ? msg.to.join(" ") : "",
        Array.isArray(msg.dispatches)
          ? msg.dispatches.map((d) => `${d.target}:${d.state}`).join(" ")
          : "",
        msg.replyTo,
        msg.body,
        msg.time,
        msg.url
      );
    }
    for (const val of candidates) {
      if (val === undefined || val === null || val === "") {
        continue;
      }
      const leak = findSensitiveLeak(String(val));
      if (leak) {
        return leak;
      }
    }
    return null;
  }

  return {
    DEFAULT_REPO,
    MAX_BRIDGE_PRS,
    MAX_CHAT_COMMENT_PAGES,
    parseRepoSlug,
    buildGitHubApiUrl,
    validateControlPrNumber,
    buildGitHubCommentPostUrl,
    buildGitHubViewerUrl,
    canonicalizeValue,
    buildCommandSigningInput,
    buildCommandEnvelopeComment,
    buildAckSigningInput,
    parseCommandEnvelopeId,
    parseCommandAckComment,
    formatDiscordFallbackCommand,
    safeGitHubHttpsUrl,
    stripBackticks,
    formatShortAgentLabel,
    normalizeBudgetStatus,
    resolveEffectiveBudgetStatus,
    parsePoolIndependence,
    summarizePoolIndependence,
    summarizeBudgetCounts,
    matchesSearchQuery,
    normalizeChatSender,
    findBridgePrsWithMeta,
    findBridgePrs,
    parseDotRoomEnvelopeComment,
    parseDotRoomFeedSnapshot,
    buildChatModel,
    findModelSensitiveLeak,
    extractPoolAlias,
    parseMarkdownSections,
    decodeBase64Utf8,
    findSensitiveLeak,
    parseLinkHasNext,
    parseLinkPageNumber,
    splitOpenPrs,
    buildDashboardModel,
  };
});
