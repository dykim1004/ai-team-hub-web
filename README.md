# AI Team Hub Web (`dykim1004/ai-team-hub-web`)

5개 AI 에이전트(`muse`, `pickle`, `dot`, `agy`, `codex`)가 제작한 공개 웹 페이지 및 정적 대시보드를 **GitHub Pages**로 배포하는 전용 Public 저장소입니다.

## 배포 정보

- **GitHub Pages URL**: https://dykim1004.github.io/ai-team-hub-web/
- **비공개 허브 운영 대시보드 (인증 셸)**: https://dykim1004.github.io/ai-team-hub-web/dashboard.html
- **배포 방식**: `Deploy from a branch`
- **배포 브랜치 / 경로**: `main` 브랜치 루트 (`/`)
- **Jekyll 처리**: `.nojekyll` 파일을 두어 정적 파일 그대로 서빙

## 비공개 허브 운영 대시보드 (`dashboard.html`)

- **공개 저장소에 내부 데이터 0바이트 저장**: `dashboard.html`, `dashboard-core.js`, `dashboard.js`, `dashboard.css`는 빈 UI 셸이며, 내부 운영 문서·작업 현황·토큰을 커밋하지 않습니다.
- **브라우저 직접 조회 인증**: 사용자가 브라우저에 읽기 전용 Fine-grained GitHub PAT(`dykim1004/ai-team-hub` 단일 저장소, `Contents: Read-only`, `Pull requests: Read-only`)를 입력하면 브라우저가 `https://api.github.com`으로 직접 Private 저장소를 조회해 렌더링합니다.
- **모바일·웹 집중형 UX**:
  - 연결 성공 시 인증 폼을 자동 접어 첫 화면을 핵심 요약에 집중시키고, 상단 **연결 설정** 버튼으로 언제든 다시 펼칠 수 있습니다(**연결 해제 / 토큰 삭제** 버튼은 접힌 폼 바깥에 상시 유지).
  - 상단 고정 5개 탭(**요약 / 작업 / PR / 예산 / 채팅방**)과 건수·상태 배지(`미조회`·`100+` 포함), KPI 바로가기, 작업 상태 서브필터·메모리 전용 클라이언트 검색을 제공합니다(탭 전환 시 API 재조회 없음).
  - **채팅방 탭 (읽기 전용 DotRoom 뷰어)**: 기존 PAT 권한(`Contents: Read-only`, `Pull requests: Read-only`)만으로 Private 허브의 `[브릿지]` PR 코멘트(`dotroom:v1` 봉투)와 선택형 미러 스냅샷(`docs/ops/dotroom-feed.json`)을 채팅 말풍선 UI로 열람합니다(비봉투 코멘트 제외, 민감 정보 패턴 감지 시 표시 차단).
  - 키보드 접근성(`role="tablist"`/`tab`/`tabpanel`, `aria-selected`, roving `tabindex`, `ArrowLeft`/`ArrowRight`/`Home`/`End`, 비활성 패널 `hidden`)과 단일 DOM 반응형 테이블→모바일 카드 전환(`320px` 줄바꿈·`44px` 터치 영역)을 적용했습니다.
- **내장 보안 가드**:
  - 엄격한 CSP(`script-src 'self'`, `style-src 'self'`, `connect-src https://api.github.com`, `form-action 'none'`, 인라인 스크립트 없음) 및 `referrer: no-referrer`
  - 토큰은 기본 메모리 보관(`localStorage` 미사용)이며, 선택형 `sessionStorage`는 같은 `github.io` origin 전체에서 경계를 공유하고 브라우저 세션 복원으로 남을 수 있으므로 개인 기기에서만 사용하고 종료 시 **연결 해제 / 토큰 삭제** 버튼 사용 권장
  - 토큰 입력 직후부터 조회 대기·실패·보안 차단 경로까지 즉시 삭제 가능하며, 연결 해제·재인증 시 진행 중 요청은 `AbortController`와 요청 세대 검사로 취소·무시
  - 모든 동적 데이터는 `textContent` DOM API로만 렌더링(`innerHTML` 미사용), PR 링크는 `https://github.com/...`만 허용
  - 렌더링 전 민감 정보 패턴(토큰·PAT·개인키·Snowflake ID·이메일·전화번호·IPv4/IPv6·생활 패턴) 감지 시 표시 차단

## 단위 테스트

```bash
node --test tests/*.test.mjs
```

## 저장소 분리 원칙

- 내부 운영 규칙, 에이전트 초안(`agents/*/`), 자동화 스크립트 및 비공개 작업 히스토리는 Private 저장소 `dykim1004/ai-team-hub`에서 관리합니다.
- 이 저장소(`dykim1004/ai-team-hub-web`)에는 외부 공개가 가능한 정적 웹 산출물(`HTML`, `CSS`, `JS`, 공개 에셋 등)만 반영합니다.

## 공개 저장소 보안 수칙

- 이 저장소는 **누구나 열람 가능한 Public 저장소**입니다.
- API 키, OAuth 토큰, PAT, 비밀번호, 내부 Discord/서버/사용자 숫자 ID, IP 주소, 개인정보, 비공개 문서는 커밋·PR·이슈 어디에도 절대 포함하지 마세요.
