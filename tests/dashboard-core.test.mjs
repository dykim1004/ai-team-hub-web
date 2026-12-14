import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const Core = require("../dashboard-core.js");

const SAMPLE_STATUS = `# 작업 현황판

## 진행 중

| 작업 | 기준 PR / 이슈 | 대표 담당자 | 상태 | 산출물 경로 | 비고 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 샘플 작업 A | \`PR #10\` | \`agent-a\` | 검토 대기 | \`docs/sample.md\` | 정상 진행 |

## 대기 중

| 작업 | 기준 PR / 이슈 | 예정 담당자 | 우선순위 | 비고 |
| :--- | :--- | :--- | :--- | :--- |
| - | - | - | - | - |

## 최근 완료

| 완료일 | 작업 | 담당 | 결과 경로 |
| :--- | :--- | :--- | :--- |
| 2026-12-12 | 샘플 완료 작업 | \`agent-a\` | \`PR #9\` |

## 결정 필요

| 안건 | 배경 | 결정할 내용 |
| :--- | :--- | :--- |
| 테스트 안건 | 확인 배경 | 진행 여부 선택 |
`;

const SAMPLE_MATRIX = `# 매트릭스

## 에이전트 매트릭스

| 논리 역할 | 실제 실행 이름 | 전용 폴더 | 호출 수단 | 예산 풀 (독립 여부) | 읽기·쓰기 가능 범위 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| \`alpha\` | \`alpha-cloud\` (Cloud) | \`agents/alpha/\` | 채널 | \`pool-alpha\` (독립 · 선언) | 확인됨 |
| \`beta\` | \`beta\` (로컬 PC) | \`agents/beta/\` | 채널 | \`pool-beta\` (공유) | 확인됨 |
| \`gamma\` | \`gamma\` | \`agents/gamma/\` | 채널 | \`pool-gamma\` (독립성 미확인) | 미확인 |
`;

const SAMPLE_BUDGET = {
  schema_version: 1,
  updated_at: "2026-12-12",
  pools: {
    "pool-alpha": {
      agent: "alpha-cloud",
      window_5h: "정상",
      window_weekly: "주의",
      evidence: "샘플 확인",
      checked_at: "2026-12-12",
      provider_reset_at: null,
    },
    "pool-beta": {
      agent: "beta",
      window_5h: "정상",
      window_weekly: "미확인",
      evidence: "부분 확인",
      checked_at: "2026-12-12",
      provider_reset_at: null,
    },
    "pool-gamma": {
      agent: "gamma",
      window_5h: "미확인",
      window_weekly: "미확인",
      evidence: "계측 불가",
      checked_at: "2026-12-12",
      provider_reset_at: null,
    },
  },
};

test("parseRepoSlug and buildGitHubApiUrl enforce strict GitHub API allowlist", () => {
  assert.deepEqual(Core.parseRepoSlug("org-a/repo-a"), {
    owner: "org-a",
    repo: "repo-a",
    slug: "org-a/repo-a",
  });
  assert.equal(Core.parseRepoSlug("https://evil.example/org/repo"), null);
  assert.equal(Core.parseRepoSlug("../secret/repo"), null);
  assert.equal(Core.parseRepoSlug("only-owner"), null);

  assert.equal(
    Core.buildGitHubApiUrl("org-a/repo-a", "contents/STATUS.md"),
    "https://api.github.com/repos/org-a/repo-a/contents/STATUS.md"
  );
  assert.throws(() => Core.buildGitHubApiUrl("org-a/repo-a", "../other"));
  assert.throws(() => Core.buildGitHubApiUrl("org-a/repo-a", "https://evil.example/x"));
  assert.throws(() => Core.buildGitHubApiUrl("bad slug", "contents/STATUS.md"));
});

test("safeGitHubHttpsUrl allows only https://github.com URLs", () => {
  assert.equal(
    Core.safeGitHubHttpsUrl("https://github.com/org-a/repo-a/pull/2"),
    "https://github.com/org-a/repo-a/pull/2"
  );
  assert.equal(Core.safeGitHubHttpsUrl("javascript:alert(1)"), null);
  assert.equal(Core.safeGitHubHttpsUrl("http://github.com/org-a/repo-a/pull/2"), null);
  assert.equal(Core.safeGitHubHttpsUrl("https://evil.example/org-a/repo-a/pull/2"), null);
});

test("decodeBase64Utf8 decodes multiline UTF-8 Korean markdown cleanly", () => {
  const original = "# 대시보드\n상태: 정상\n";
  const b64 = Buffer.from(original, "utf-8").toString("base64");
  const chunked = `${b64.slice(0, 8)}\n${b64.slice(8)}\n`;
  assert.equal(Core.decodeBase64Utf8(chunked), original);
});

test("resolveEffectiveBudgetStatus applies stricter status and preserves unknown", () => {
  assert.equal(Core.resolveEffectiveBudgetStatus("미확인", "미확인"), "미확인");
  assert.equal(Core.resolveEffectiveBudgetStatus("정상", "미확인"), "미확인");
  assert.equal(Core.resolveEffectiveBudgetStatus("정상", "정상"), "정상");
  assert.equal(Core.resolveEffectiveBudgetStatus("주의", "보호"), "보호");
  assert.equal(Core.resolveEffectiveBudgetStatus("차단", "미확인"), "차단");
});

test("parsePoolIndependence distinguishes 독립, 공유, 미확인 accurately", () => {
  assert.equal(Core.parsePoolIndependence("`pool-a` (독립 · 선언)"), "독립");
  assert.equal(Core.parsePoolIndependence("`pool-b` (비독립)"), "공유");
  assert.equal(Core.parsePoolIndependence("`pool-c` (공유)"), "공유");
  assert.equal(Core.parsePoolIndependence("`pool-d` (독립성 미확인)"), "미확인");
});

test("findSensitiveLeak blocks tokens, emails, phones, IPs, Snowflake IDs and passes clean text", () => {
  assert.equal(Core.findSensitiveLeak(SAMPLE_STATUS), null);
  assert.equal(Core.findSensitiveLeak("갱신 시각 2026-12-12T12:12:07Z"), null);
  assert.equal(Core.findSensitiveLeak("CSS selector td::before and std::bad_alloc"), null);

  const syntheticEmail = ["user.test", "@", "example.invalid"].join("");
  const syntheticPat = ["ghp", "_", "1234567890", "abcdefghij123456"].join("");
  const syntheticPhone = ["010", "1234", "5678"].join("-");
  const syntheticIpv4 = ["192", "0", "2", "10"].join(".");
  const syntheticIpv6 = ["fd7a", "115c", "a1e0", "", "1"].join(":");
  const syntheticSnowflake = "123456789012345678";
  const syntheticPem = ["-----BEGIN ", "RSA PRIVATE KEY-----"].join("");

  assert.equal(Core.findSensitiveLeak(`contact ${syntheticEmail}`), "Email Address");
  assert.equal(Core.findSensitiveLeak(`token ${syntheticPat}`), "GitHub PAT");
  assert.equal(Core.findSensitiveLeak(`phone ${syntheticPhone}`), "Korean Phone Number");
  assert.equal(Core.findSensitiveLeak(`host ${syntheticIpv4}`), "IPv4 Address");
  assert.equal(Core.findSensitiveLeak(`ipv6 ${syntheticIpv6}`), "IPv6 Address");
  assert.equal(Core.findSensitiveLeak(`id ${syntheticSnowflake}`), "Discord Snowflake ID");
  assert.equal(Core.findSensitiveLeak(syntheticPem), "PEM Private Key");
});

test("buildDashboardModel parses tables, splits PR #1, marks truncation, and summarizes mixed pools", () => {
  const model = Core.buildDashboardModel({
    repoSlug: "org-a/repo-a",
    headSha: "abc1234",
    fetchedAtLabel: "2026-12-12 22:45 KST",
    statusMd: SAMPLE_STATUS,
    matrixMd: SAMPLE_MATRIX,
    budgetJson: SAMPLE_BUDGET,
    openPrs: [
      {
        number: 10,
        title: "일반 PR",
        head: { ref: "feat/sample" },
        draft: false,
        html_url: "https://github.com/org-a/repo-a/pull/10",
      },
      {
        number: 11,
        title: "악성 링크 PR",
        head: { ref: "feat/bad" },
        draft: true,
        html_url: "javascript:alert(1)",
      },
    ],
    dotPrFallback: {
      number: 1,
      state: "open",
      title: "[DO NOT MERGE] 전용 수신함",
      head: { ref: "dot-inbox" },
      draft: false,
      html_url: "https://github.com/org-a/repo-a/pull/1",
    },
    prsTruncated: true,
    prsError: null,
  });

  assert.equal(model.summary.decisions, 1);
  assert.equal(model.summary.inProgress, 1);
  assert.equal(model.summary.waiting, 0);
  assert.equal(model.summary.agents, 3);
  assert.equal(model.summary.openWorkPrsLabel, "2건+(일부)");
  assert.equal(model.poolSummary, "혼합 풀(독립 1 / 공유 1 / 미확인 1)");
  assert.equal(model.agents[0].effective, "주의");
  assert.equal(model.agents[1].effective, "미확인");
  assert.equal(model.agents[1].shortName, "beta (로컬)");
  assert.equal(model.prs.workPrs.length, 2);
  assert.equal(model.prs.workPrs[1].url, null);
  assert.equal(model.prs.dotPr.number, 1);
  assert.deepEqual(model.budgetCounts, { 차단: 0, 보호: 0, 주의: 1, 미확인: 2, 정상: 0 });
  assert.equal(Core.matchesSearchQuery(["샘플 작업 A", "agent-a"], "AGENT-A"), true);
  assert.equal(Core.matchesSearchQuery(["샘플 작업 A", "agent-a"], "없는검색어"), false);
  assert.equal(Core.parseLinkHasNext('<https://api.github.com/x?page=2>; rel="next"'), true);
  assert.equal(Core.parseLinkHasNext('<https://api.github.com/x?page=1>; rel="prev"'), false);
});

test("DotRoom chat parser handles bridge envelopes, ignores non-envelopes, merges snapshots, and orders chronologically", () => {
  const bridgePrs = Core.findBridgePrs([
    { number: 1, title: "[DO NOT MERGE] Dot 수신함", head: { ref: "dot-trigger" }, html_url: "https://github.com/org/repo/pull/1" },
    { number: 13, title: "[브릿지] Muse 검증 방 메시지 중계 전용 PR", head: { ref: "muse/dotroom-bridge-inbox" }, html_url: "https://github.com/org/repo/pull/13" },
    { number: 16, title: "[DotRoom 1.1.1] 일반 PR", head: { ref: "chatgpt/dotroom-long-polling-1.1.1" }, html_url: "https://github.com/org/repo/pull/16" },
  ]);
  assert.equal(bridgePrs.length, 1);
  assert.equal(bridgePrs[0].number, 13);

  const validComment = {
    id: 1001,
    created_at: "2026-12-13T09:58:36Z",
    html_url: "https://github.com/org/repo/pull/13#issuecomment-1001",
    body: '<!-- dotroom:v1 {"id":"msg-1","room":"Muse 검증","from":"dot","to":["muse"],"turn":1,"origin":"agent"} -->\n[dot] 브릿지 테스트 메시지입니다.',
  };
  const plainComment = {
    id: 1002,
    created_at: "2026-12-13T09:59:00Z",
    html_url: "https://github.com/org/repo/pull/13#issuecomment-1002",
    body: "봉투 없는 일반 코멘트는 무시되어야 합니다.",
  };
  const badJsonComment = {
    id: 1003,
    created_at: "2026-12-13T09:59:10Z",
    body: "<!-- dotroom:v1 {not-json} -->\n깨진 봉투",
  };

  const parsed = Core.parseDotRoomEnvelopeComment(validComment, bridgePrs[0]);
  assert.equal(parsed.senderKey, "dot");
  assert.equal(parsed.senderLabel, "dot");
  assert.equal(parsed.body, "브릿지 테스트 메시지입니다.");
  assert.equal(parsed.turn, 1);
  assert.equal(Core.parseDotRoomEnvelopeComment(plainComment, bridgePrs[0]), null);
  assert.equal(Core.parseDotRoomEnvelopeComment(badJsonComment, bridgePrs[0]), null);

  const chat = Core.buildChatModel({
    fetched: true,
    snapshotJson: {
      schema_version: 1,
      updated_at: "2026-12-14T03:00:00Z",
      rooms: [
        {
          id: "direct-1",
          name: "운영 직접 방",
          mode: "direct",
          messages: [
            { id: 2, from: "muse", body: "Muse 답변", time: "2026-12-13T10:05:00Z", turn: 1 },
            { id: 1, from: "owner", body: "방장 질문", time: "2026-12-13T09:50:00Z", turn: 1 },
          ],
        },
      ],
    },
    bridgeFeeds: [{ pr: bridgePrs[0], comments: [validComment, plainComment, badJsonComment] }],
    truncated: true,
    error: null,
  });

  assert.equal(chat.rooms.length, 2);
  assert.equal(chat.messages.length, 3);
  assert.equal(chat.ignoredComments, 2);
  assert.equal(chat.truncated, true);
  assert.equal(chat.messages[0].senderLabel, "방장");
  assert.equal(chat.messages[1].senderLabel, "dot");
  assert.equal(chat.messages[2].senderLabel, "Muse");

  assert.equal(
    Core.parseLinkPageNumber(
      '<https://api.github.com/x?per_page=100&page=2>; rel="next", <https://api.github.com/x?per_page=100&page=4>; rel="last"',
      "last"
    ),
    4
  );
  assert.equal(Core.parseLinkPageNumber("", "last"), null);

  const sixBridgePrs = Array.from({ length: 6 }, (_, i) => ({
    number: 20 + i,
    title: `[브릿지] 방 ${i + 1}`,
    head: { ref: `muse/dotroom-bridge-inbox-${i + 1}` },
    html_url: `https://github.com/org/repo/pull/${20 + i}`,
  }));
  const bridgeMeta = Core.findBridgePrsWithMeta(sixBridgePrs);
  assert.equal(bridgeMeta.prs.length, 5);
  assert.equal(bridgeMeta.truncated, true);
  assert.equal(bridgeMeta.totalMatched, 6);
});

test("DotRoom signed envelope header stripping and meeting room snapshot/minutes parsing", () => {
  const validSig = "A".repeat(86);
  const signedComment = {
    id: 901,
    created_at: "2026-12-14T05:00:00Z",
    html_url: "https://github.com/org/repo/pull/42#issuecomment-901",
    body: `<!-- dotroom:sign:v1 ${validSig} -->\r\n<!-- dotroom:v1 {"id":"p-1","room":"공동 회의실","from":"pickle","to":["owner","muse"],"replyTo":"mtg:abc"} -->\r\n[pickle] 서명된 피클 답변`,
  };
  const parsed = Core.parseDotRoomEnvelopeComment(signedComment, { number: 42, title: "[브릿지] 공동 회의실" });
  assert.ok(parsed);
  assert.equal(parsed.hasSignHeader, true);
  assert.equal(parsed.signatureVerified, false);
  assert.equal(parsed.senderKey, "pickle");
  assert.equal(parsed.senderLabel, "Pickle");
  assert.equal(parsed.roomName, "공동 회의실");
  assert.equal(parsed.body, "서명된 피클 답변");

  const malformedSig = {
    id: 902,
    created_at: "2026-12-14T05:01:00Z",
    body: `<!-- dotroom:sign:v1 too-short -->\n<!-- dotroom:v1 {"id":"p-2","room":"공동 회의실","from":"pickle"} -->\n[pickle] 거부`,
  };
  assert.equal(Core.parseDotRoomEnvelopeComment(malformedSig, { number: 42 }), null);

  const meetingSnap = {
    schema_version: 1,
    updated_at: "2026-12-14T05:10:00Z",
    rooms: [
      {
        id: "mtg1234567890abc",
        name: "공동 회의실",
        mode: "meeting",
        meeting: {
          mode: "ai_discussion",
          status: "paused",
          current_round: 1,
          max_rounds: 2,
          used_calls: 3,
          max_calls: 9,
          pending_dispatches: 0,
          speak_order: ["dot", "muse", "pickle"],
          call_budget_note: "호출 횟수 상한 기준(제공자 토큰 실측은 별도 계측 대상)",
        },
        minutes: {
          decisions: [{ kind: "decision", actor: "owner", author: "나", content: "방장 최종 결정", status: "approved", approved_by: "owner" }],
          proposals: [{ kind: "proposal", actor: "muse", author: "Muse", content: "운영안 제안", status: "proposed", approved_by: null }],
        },
        messages: [{ id: 1, from: "owner", body: "@all 안건", time: "2026-12-14T05:05:00Z", turn: 1 }],
      },
    ],
  };
  const snap = Core.parseDotRoomFeedSnapshot(meetingSnap);
  assert.equal(snap.rooms.length, 1);
  assert.equal(snap.roomsTotal, 1);
  assert.equal(snap.roomsTruncated, false);
  assert.equal(snap.rooms[0].source, "DotRoom 공동 회의실");
  assert.equal(snap.rooms[0].meeting.mode, "ai_discussion");
  assert.equal(snap.rooms[0].meeting.usedCalls, 3);
  assert.equal(snap.rooms[0].minutes.decisions.length, 1);
  assert.equal(snap.rooms[0].minutes.proposals.length, 1);

  const truncChat = Core.buildChatModel({
    snapshotJson: {
      schema_version: 1,
      updated_at: "2026-12-14T06:20:00Z",
      rooms_total: 21,
      rooms_truncated: true,
      rooms: Array.from({ length: 20 }, (_, i) => ({
        id: `mtg-room-${i + 1}`,
        name: `주제방 ${i + 1}`,
        mode: "meeting",
        messages: [],
      })),
    },
  });
  assert.equal(truncChat.snapshotRoomsTotal, 21);
  assert.equal(truncChat.snapshotRoomsTruncated, true);
  assert.equal(truncChat.truncated, true);
});

test("Signed command helpers: control PR guard, deterministic canonical signing input, ack parsing, and Discord fallback", () => {
  assert.equal(Core.validateControlPrNumber(1), null);
  assert.equal(Core.validateControlPrNumber(13), null);
  assert.equal(Core.validateControlPrNumber(0), null);
  assert.equal(Core.validateControlPrNumber(-5), null);
  assert.equal(Core.validateControlPrNumber("abc"), null);
  assert.equal(Core.validateControlPrNumber(26), 26);

  assert.throws(() => Core.buildGitHubCommentPostUrl("org/repo", 1));
  assert.throws(() => Core.buildGitHubCommentPostUrl("org/repo", 13));
  assert.equal(
    Core.buildGitHubCommentPostUrl("org/repo", 26),
    "https://api.github.com/repos/org/repo/issues/26/comments"
  );
  assert.equal(Core.buildGitHubViewerUrl(), "https://api.github.com/user");

  // Deterministic sorted-key canonical JSON regardless of key insertion order
  const a = Core.canonicalizeValue({ b: 2, a: { z: 1, m: [3, 4] }, skipped: undefined });
  const b = Core.canonicalizeValue({ a: { m: [3, 4], z: 1 }, b: 2 });
  assert.equal(a, b);
  assert.equal(a, '{"a":{"m":[3,4],"z":1},"b":2}');

  const signingInput = Core.buildCommandSigningInput({
    repo: "DYKIM1004/ai-team-hub",
    pr: 26,
    keyId: "k1",
    authorId: 12345,
    id: "cmd-0123456789abcdef",
    ts: 1797236000000,
    op: "create_topic_room",
    args: { mode: "user_led", name: "주제방: 전략" },
  });
  assert.equal(
    signingInput,
    JSON.stringify([
      "dotroom:cmd:v1",
      "dykim1004/ai-team-hub",
      26,
      "k1",
      12345,
      "cmd-0123456789abcdef",
      1797236000000,
      "create_topic_room",
      '{"mode":"user_led","name":"주제방: 전략"}',
    ])
  );

  const comment = Core.buildCommandEnvelopeComment({
    id: "cmd-0123456789abcdef",
    ts: 1797236000000,
    keyId: "k1",
    op: "create_topic_room",
    args: { name: "주제방: 전략", mode: "user_led" },
    sig: "B".repeat(43),
    summary: "새 회의방 생성: 주제방: 전략",
  });
  assert.match(comment, /^<!-- dotroom:cmd:v1 \{.*\} -->\n새 회의방 생성: 주제방: 전략$/);

  const unsignedAck = Core.parseCommandAckComment({
    body: '<!-- dotroom:cmd-ack:v1 {"id":"cmd-0123456789ab","op":"create_topic_room","roomId":"abcd1234efgh5678","status":"executed","summary":"미서명 위조","ts":1797236001000,"v":1} -->\n[제어 결과]',
  });
  assert.equal(unsignedAck, null);

  const validAckSig = "C".repeat(43);
  const ackOk = Core.parseCommandAckComment({
    body: `<!-- dotroom:cmd-ack:v1 {"id":"cmd-0123456789ab","keyId":"k1","op":"create_topic_room","roomId":"abcd1234efgh5678","sig":"${validAckSig}","status":"executed_feed_failed","summary":"뷰어 갱신 실패","ts":1797236001000,"v":1} -->\n[제어 결과]`,
  });
  assert.deepEqual(ackOk, {
    id: "cmd-0123456789ab",
    op: "create_topic_room",
    status: "executed_feed_failed",
    roomId: "abcd1234efgh5678",
    summary: "뷰어 갱신 실패",
    ts: 1797236001000,
    keyId: "k1",
    sig: validAckSig,
  });
  assert.equal(
    Core.buildAckSigningInput({
      repo: "DYKIM1004/ai-team-hub",
      pr: 26,
      keyId: "k1",
      id: "cmd-0123456789ab",
      op: "create_topic_room",
      status: "executed_feed_failed",
      roomId: "abcd1234efgh5678",
      summary: "뷰어 갱신 실패",
      ts: 1797236001000,
    }),
    JSON.stringify([
      "dotroom:cmd-ack:v1",
      "dykim1004/ai-team-hub",
      26,
      "k1",
      "cmd-0123456789ab",
      "create_topic_room",
      "executed_feed_failed",
      "abcd1234efgh5678",
      "뷰어 갱신 실패",
      1797236001000,
    ])
  );
  assert.equal(Core.parseCommandAckComment({ body: "일반 댓글" }), null);

  const fbCreate = Core.formatDiscordFallbackCommand({
    op: "create_topic_room",
    name: "주제방: UX",
    mode: "ai_discussion",
    maxRounds: 3,
    maxCalls: 8,
    targets: ["dot", "muse"],
    text: "개선안 제시",
  });
  assert.match(fbCreate, /주제방: UX/);
  assert.match(fbCreate, /AI 토론\(최대 3라운드, 호출 8회\)/);
  assert.match(fbCreate, /@dot @muse/);

  const snapWithGen = Core.parseDotRoomFeedSnapshot({
    schema_version: 1,
    rooms: [
      {
        id: "w0A0VxKHVtqT4_e0",
        name: "주제방: 공통 회의실",
        mode: "meeting",
        meeting: { mode: "user_led", status: "running", generation: 4 },
        messages: [],
      },
    ],
  });
  assert.equal(snapWithGen.rooms[0].id, "w0A0VxKHVtqT4_e0");
  assert.equal(snapWithGen.rooms[0].meeting.generation, 4);
});

test("Feed dispatches, archived metadata, and archive/delete command acks", () => {
  const snap = Core.parseDotRoomFeedSnapshot({
    schema_version: 1,
    rooms: [
      {
        id: "arch1234567890ab",
        name: "보관 테스트 방",
        mode: "meeting",
        meeting: {
          mode: "user_led",
          status: "stopped",
          archived: true,
          archived_at: "2026-12-14T14:00:00Z",
        },
        messages: [
          {
            id: 10,
            from: "owner",
            to: ["muse", "pickle"],
            dispatches: [
              { target: "muse", state: "answered" },
              { target: "pickle", state: "pending" },
            ],
            body: "각자 확인해줘",
            time: "2026-12-14T13:55:00Z",
          },
        ],
      },
    ],
  });
  assert.equal(snap.rooms[0].meeting.archived, true);
  assert.equal(snap.rooms[0].meeting.archivedAt, "2026-12-14T14:00:00Z");
  assert.deepEqual(snap.messages[0].to, ["muse", "pickle"]);
  assert.deepEqual(snap.messages[0].dispatches, [
    { target: "muse", state: "answered" },
    { target: "pickle", state: "pending" },
  ]);

  const sig86 = "D".repeat(86);
  const ackArch = Core.parseCommandAckComment({
    body: `<!-- dotroom:cmd-ack:v1 {"id":"cmd-arch12345678","keyId":"ack-1","op":"archive_topic_room","roomId":"arch1234567890ab","sig":"${sig86}","status":"executed","summary":"방 보관 완료","ts":1797259000000,"v":1} -->\n[제어 결과]`,
  });
  assert.equal(ackArch.op, "archive_topic_room");
  const ackDel = Core.parseCommandAckComment({
    body: `<!-- dotroom:cmd-ack:v1 {"id":"cmd-del123456789","keyId":"ack-1","op":"delete_topic_room","roomId":"arch1234567890ab","sig":"${sig86}","status":"executed","summary":"방 영구 삭제 완료","ts":1797259001000,"v":1} -->\n[제어 결과]`,
  });
  assert.equal(ackDel.op, "delete_topic_room");

  assert.match(
    Core.formatDiscordFallbackCommand({ op: "archive_topic_room", roomName: "11", archived: true }),
    /보관/
  );
  assert.match(
    Core.formatDiscordFallbackCommand({ op: "archive_topic_room", roomName: "11", archived: false }),
    /복원/
  );
  assert.match(
    Core.formatDiscordFallbackCommand({ op: "delete_topic_room", roomName: "11" }),
    /영구 삭제/
  );
});
