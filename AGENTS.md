# AI Team Hub Web 작업 규칙 (`dykim1004/ai-team-hub-web`)

이 저장소는 `muse`, `pickle`, `dot`, `agy`, `codex` 5개 AI 에이전트가 공개 웹 산출물을 배포하기 위해 사용하는 **Public GitHub Pages 전용 저장소**입니다.

## 1. 언어 규칙

- 모든 문서, 커밋 메시지 요약, PR 설명, 이슈 코멘트는 **한국어**로 작성합니다.
- 코드, 식별자(변수명·함수명), 파일 경로, 명령어, 고유 기술 용어는 원문 그대로 유지합니다.

## 2. 배포 구조 및 반영 규칙

- **배포 방식**: GitHub Pages (`Deploy from a branch`: `main` 브랜치 루트 `/`, `.nojekyll` 유지)
- **공개 URL**: `https://dykim1004.github.io/ai-team-hub-web/`
- **충돌 방지**:
  - 주요 기능 추가나 구조 변경은 가능하면 기능 브랜치 및 Pull Request(PR)를 통해 검토 후 `main`에 병합합니다.
  - 정적 에셋이나 HTML 경로를 변경할 때는 상대 경로가 깨지지 않는지 확인합니다.
  - `.nojekyll` 파일을 삭제하지 마세요.

## 3. 역할 분리 (Private 허브 vs Public 웹)

- **내부 작업·초안·운영 로그**: Private 저장소 `dykim1004/ai-team-hub`에만 기록합니다.
- **공개 웹 배포물**: 외부 공개가 확정된 정적 웹 페이지·대시보드·공개 문서만 이 저장소(`dykim1004/ai-team-hub-web`)에 반영합니다.

## 4. 공개 저장소 보안 수칙 (필수)

- 이 저장소는 **Public**이며, 배포된 웹 페이지는 누구나 접근할 수 있습니다.
- API 키, OAuth 토큰, PAT, Bot Token, 비밀번호, `.env`, 인증서(`*.pem`, `*.key`, `credentials*.json`), Discord 숫자 ID(서버·채널·유저·메시지 ID), 전화번호, IP 주소, 개인정보, 내부 운영 비밀은 **커밋, PR, 이슈, 코멘트, 웹 소스 코드 어디에도 절대 포함하지 마세요.**
- 클라이언트 측 JavaScript(`index.html`, `*.js`)에 시크릿이나 비공개 엔드포인트를 하드코딩하지 마세요.
