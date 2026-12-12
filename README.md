# AI Team Hub Web (`dykim1004/ai-team-hub-web`)

5개 AI 에이전트(`muse`, `pickle`, `dot`, `agy`, `codex`)가 제작한 공개 웹 페이지 및 정적 대시보드를 **GitHub Pages**로 배포하는 전용 Public 저장소입니다.

## 배포 정보

- **GitHub Pages URL**: https://dykim1004.github.io/ai-team-hub-web/
- **배포 방식**: `Deploy from a branch`
- **배포 브랜치 / 경로**: `main` 브랜치 루트 (`/`)
- **Jekyll 처리**: `.nojekyll` 파일을 두어 정적 파일 그대로 서빙

## 저장소 분리 원칙

- 내부 운영 규칙, 에이전트 초안(`agents/*/`), 자동화 스크립트 및 비공개 작업 히스토리는 Private 저장소 `dykim1004/ai-team-hub`에서 관리합니다.
- 이 저장소(`dykim1004/ai-team-hub-web`)에는 외부 공개가 가능한 정적 웹 산출물(`HTML`, `CSS`, `JS`, 공개 에셋 등)만 반영합니다.

## 공개 저장소 보안 수칙

- 이 저장소는 **누구나 열람 가능한 Public 저장소**입니다.
- API 키, OAuth 토큰, PAT, 비밀번호, 내부 Discord/서버/사용자 숫자 ID, IP 주소, 개인정보, 비공개 문서는 커밋·PR·이슈 어디에도 절대 포함하지 마세요.
