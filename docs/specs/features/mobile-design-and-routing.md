# Mobile Web Design and Sub-Route Sharing Specification

## Overview
Heal 플랫폼의 **4종 멀티 테마 시스템(① 힐링 로즈, ② 오피스 모노 무채색, ③ 엑셀 시트 업무용 스텔스 모드, ④ 큰글씨 네이비 3단계 테마)**, **구분선(Divider) 중심 모바일 리스트 및 밀집형 탭바(`.mobile-tabbar.is-dense`) 규격**, **문맥 분리된 하위 주소 라우팅(`/my`, `/s/...`, `/p/...`, `/albums`, `/games/:roomId`)**, 그리고 **Healing78 브랜드 유출을 방지하는 중립 빌드 타임 Open Graph 메타데이터 생성 규격**을 정의합니다.

## Business Rules & Logic

### 1. 4-Way Theme System, Office Stealth Mode & Large Text Scale (`src/core/theme.js`, `src/styles/global.css`)
- **기본 테마 (`mono`: 오피스 모노 — 무채색 화이트):**
  - 최초 접속 시 기본 적용되는 테마로, 순백색(`#FFFFFF`) 배경과 차콜 슬레이트(`#1e293b` ~ `#334155`) 무채색 포인트만 사용하여 회사나 공공장소에서도 부담 없이 열람할 수 있습니다.
  - 상단 원형 꽃/유니콘 로고, 로그인 화면 대형 대표 이미지, 화려한 이모지를 모두 숨기고 깔끔한 텍스트 중심으로 렌더링합니다.
- **엑셀 시트 테마 (`excel`: 스프레드시트 업무 모드):**
  - MS Excel 시그니처 딥 그린(`#107c41`)과 직각 셀 격자 테두리(`1px solid #d1d5db`), 짝수 행 교차 배경(`#f9fafb`), 상단 `fx` 수식 표시줄 및 `A | B | C` 열 헤더, 하단 시트 탭 디자인을 적용하여 업무용 스프레드시트 화면처럼 보이게 합니다.
- **힐링 로즈 테마 (`rose`: 대표 이미지 화사한 테마):**
  - Healing78 문맥에서 로즈 핑크(`#e11d48`) & 바이올렛(`#8b5cf6`) 컬러와 로그인 대형 히어로 이미지, 상단 원형 썸네일 아이콘(`.rose-only`)을 표시합니다.
- **문맥별 `.rose-only` 및 브랜드 격리 규칙:**
  - 사적 공간(`/s/:spaceId/...`), 일회성 독립 번개(`/p/:id/...`), 내 허브(`/my`), 공유 게임방(`/games/:roomId`), 외부 사용자 홈(`/`)에서는 로즈 테마 선택 시에도 **Healing78 로고 이미지 및 `.rose-only` Healing78 전용 장식 요소를 숨기고** 해당 공간명 또는 중립 플랫폼 헤더를 표시합니다.
- **신규 컴포넌트 3종 테마 변수 준수:**
  - 공간 전환기, 커뮤니티 트위터 피드, 전용 앨범 그리드·라이트박스, 게임 로비·팀 배지·스코어보드 등 모든 신규 UI는 원색 하드코딩 대신 반드시 `src/styles/global.css`의 CSS 변수(`--color-primary`, `--color-surface`, `--color-subtle-bg`, `--color-divider`, `--color-border`, `--color-text`, `--color-text-muted`, `--radius-base`, `--radius-pill`, `--admin-edit-*`)를 사용합니다.
- **한국 문화 사람 이름 빨간색 표기 절대 금지 (No-Red-Name Rule):**
  - 피드 작성자, 답글러, 리포스터, 앨범 업로더, 게임 참가자·우승자 등 모든 사람 이름·닉네임 텍스트는 `rose` 테마를 포함한 전 테마에서 항상 `var(--color-text, #0f172a)`로 렌더링합니다.
  - 게임 팀 모드 배지 역시 빨간색을 제외한 **6색 비적색 팔레트(`blue`, `emerald`, `violet`, `amber`, `slate`, `teal`)**만 사용합니다.
- **큰글씨 테마 (`large`: 네이비 고가독성 3단계 테마):**
  - 시인성을 중시하는 회원을 위해 차분한 **딥 네이비(`--color-primary: #1e3a5f`)**, 부드러운 고대비 텍스트(`--color-text: #0f172a`, `--color-text-muted: #475569`), 넉넉한 줄간격(`line-height: 1.65`) 및 카드 여백을 적용하며, 오피스 스텔스 정책(`.rose-only` 비노출)과 사람 이름 빨간색 금지 원칙을 동일하게 준수합니다.
  - 운영자 편집 영역(`--admin-edit-*`)은 네이비와 조화되는 소프트 네이비 슬레이트(`#f0f4f8` / `#bcccdc` / `#1e3a5f` / `#d9e2ec`)를 사용합니다.
  - **3단계 루트 스케일링 (`data-large-scale`):** `large` 테마 선택 시에만 PC 사이드바 및 모바일 헤더 하단에 `글씨 크기 [1단계 | 2단계 | 3단계]` 선택 바를 표시하며, `<html>` 루트 `font-size`를 제어합니다.
    - `1단계`: 크게 (`110%`)
    - `2단계` (기본값): 더 크게 (`118%`)
    - `3단계`: 아주 크게 (`126%`)
  - 다른 테마(`rose`, `mono`, `excel`)로 전환하면 `data-large-scale` 속성을 즉시 제거하여 기본 크기(`100%`)로 복원합니다.
  - **전 화면 `rem` 폰트 통일 원칙:** 모든 본문/카드/인라인 폰트 크기는 `px` 하드코딩 대신 **`rem` (`16px = 1rem` 기준)**을 사용하여 `큰글` 1·2·3단계에서 모든 탭이 동일한 비율로 확대되도록 유지합니다. 상단 헤더·하단 탭바 고정 UI만 오버플로우 방지를 위해 `px` 상한을 유지합니다.
  - **큰글씨 5단 공통 타이포그래피 규격 (`html[data-theme='large']`):**
    - 페이지 제목 (`h2`): `1.28rem` / `800`
    - 카드 제목 · 이름 · 작성자: `0.98rem`
    - 본문 (`.tweet-body`, `.activity-compact-text`): `0.94rem` / `line-height: 1.65`
    - 서브탭 · 세그먼트 (`.meetings-subtab-btn`, `.subtab-btn`, `.ranking-seg-btn`): `0.86rem`
    - 보조 메타 · 배지 (`.sub-meta`, `.activity-badge`, `.community-tag`, `.tweet-space-tag`): `0.80rem`
  - **홈 서류철(폴더 인덱스) 탭 규격:**
    - 비활성 탭: `0.84rem` / `padding: 6px 6px 6px`, 옅은 배경(`var(--color-subtle-bg)`)
    - 선택된 탭 (`active`): `0.92rem` / `padding: 9px 9px 7px` / `font-weight: 800`, 위로 돌출되어 하단 본문과 자연스럽게 연결됩니다.
- **상단 원터치 테마 전환기 (`.mobile-theme-toggle`, `.theme-switcher-group`):**
  - 모바일 상단 헤더 우측과 PC 좌측 사이드바 상단에 `[로즈 | 무채색 | 엑셀 | 큰글]` 4단 토글 스위치 제공. 선택된 테마는 `localStorage`(`healing78_ui_theme_v2`), 큰글씨 단계는 `localStorage`(`healing78_large_font_scale_v1`)에 영구 저장됩니다.

### 2. Mobile Divider-List Layout & `.mobile-tabbar.is-dense` Rule
- **모바일 웹 (`< 768px`):**
  - 구분선(`1px solid var(--color-divider)`) 중심의 리스트형 스타일과 **Zero-Explanation UI 원칙**(설명 줄글·가이드 박스 배제, 홈 공지 본문만 예외)을 유지합니다.
  - **하단 고정 탭바 밀집형 규격 (`.mobile-tabbar.is-dense`):**
    - Healing78 메인(`6`개 + 조건부 `운영`·`마스터` 최대 `8`개) 또는 사적 공간(`6`개)처럼 하단 탭 개수가 **6개 이상**인 경우 `.mobile-tabbar`에 **`is-dense`** 클래스를 자동 부여합니다.
    - `.mobile-tabbar.is-dense`는 320px~375px 소형 모바일 뷰포트에서도 가로 스크롤이나 라벨 두 줄 깨짐 없이 한 화면에 균등 배치되도록 아이콘 크기, 내부 패딩(`padding: 4px 2px`), 라벨 폰트(`font-size: 10px`, `white-space: nowrap`)를 컴팩트하게 조정합니다.
    - 외부 허브 4개 탭(`[홈 | 내 모임 | 앨범 | 프로필]`)에서는 기본 여유 폭을 유지합니다.
- **데스크톱 웹 (`>= 768px`):**
  - 좌측 고정 사이드바(`pc-sidebar`)와 우측 본문 레이아웃을 유지하며, 사이드바 상단에 공간 전환기(Space Switcher)를 통합 제공합니다.

### 3. Extended Sub-Route Architecture & Context-Aware Sharing (`src/core/routeMeta.js`)
- **지원 하위 주소 전체 목록:**
  - **Healing78 & 공통:** `/` (또는 `/home`), `/meetings`, `/meetings/:id`, `/meetings/:id/lounge`, `/meetings/:id?invite=...`, `/albums`, `/friends`, `/members/:uid`, `/ranking`, `/ranking?sub=games`, `/nickname`, `/profile`, `/login`, `/admin`, `/master`, `/reports`(레거시 호환).
  - **통합 허브 · 사적 공간 · 일회성 번개 · 게임방:**
    - `/my`: 내 참여 공간 및 내 사적/일회성 모임 허브
    - `/s/:spaceId`: 사적 공간 전용 홈
    - `/s/:spaceId/join?invite=...`: 공간 초대 링크 수락 및 가입
    - `/s/:spaceId/meetings`, `/s/:spaceId/meetings/:id`, `/s/:spaceId/meetings/:id/lounge`: 공간 모임 목록·상세·벙대기실
    - `/s/:spaceId/albums`: 공간 전용 앨범
    - `/s/:spaceId/games`: 공간 전용 게임 로비/순위
    - `/s/:spaceId/friends`: 공간 멤버 목록
    - `/s/:spaceId/settings`: 공간 관리자 설정
    - `/p/:id?invite=...`, `/p/:id/lounge?invite=...`: 일회성 독립 번개 직접 상세 및 벙대기실
    - `/games/:roomId`: 실시간 공유 게임 로비 및 플레이 방
- **상단 헤더 요약 및 문맥별 타이틀 정책:**
  - Healing78 문맥은 **`힐링78 - <페이지명>`**을 사용합니다.
  - 사적 공간(`/s/:spaceId/...`)은 **`{space.name} - <페이지명>`**을 사용합니다.
  - 일회성 모임(`/p/:id`), `/my`, `/games/:roomId`, 외부 사용자 `/albums`는 `힐링78` 접두어 없이 중립 타이틀(`Heal - 내 모임`, `{meeting.title}`, `{game.name}` 등)을 적용합니다.
  - 20자 초과 시 `toShortSummary(text, 20)`으로 말줄임(`…`) 처리합니다.
- **원클릭 카톡 공유 포맷 (`shareRouteInfo`):**
  - URL과 문맥별 제목을 결합해 클립보드 복사 및 Web Share API 호출. 사적 공간 초대, 독립 번개 초대, 게임방 초대 공유 시에는 **`힐링78` 명칭이 절대 섞이지 않도록** 문맥에 맞는 접두어만 사용합니다.
  - **No-Arrow Rule 준수:** 공유 및 리스트 UI 어디에도 `'상세 >'`, `'입장 >'`, `'>'` 꼬리표를 사용하지 않습니다.

### 4. Neutral Build-Time Sub-Route Open Graph Generation (`scripts/generate-route-meta.mjs`)
- 카카오톡·슬랙 등 메신저 크롤러 봇은 JS를 실행하지 않으므로 빌드 시점(`npm run build`)에 정적 HTML을 생성해 `<title>`, `<meta property="og:title">`, `<meta property="og:description">`, `<meta name="description">`, `<meta property="og:image">`를 주입합니다.
- **Healing78 경로 HTML 생성 (기존 유지):**
  - `dist/meetings/index.html`, `dist/friends/index.html`, `dist/reports/index.html`, `dist/ranking/index.html`, `dist/nickname/index.html`, `dist/profile/index.html`, `dist/login/index.html`, `dist/admin/index.html`, `dist/master/index.html`
- **신규 중립 경로 HTML 생성 (`힐링78` 유출 방지 필수):**
  - 외부 사용자에게 초대 링크를 공유할 때 `힐링78` 커뮤니티 이름·설명·로고가 미리보기 카드에 유출(Leakage)되지 않도록 아래 5개 경로를 **완전 중립 OG 메타**로 생성합니다:
    1. `dist/my/index.html`: 제목 `Heal - 내 공간 · 내 모임`, 중립 설명 (참여 중인 공간과 모임을 관리하세요.)
    2. `dist/s/index.html`: 제목 `Heal - 프라이빗 공간`, 중립 설명 (초대받은 프라이빗 모임 공간으로 입장하세요.)
    3. `dist/p/index.html`: 제목 `Heal - 모임 초대`, 중립 설명 (초대받은 모임 일정과 정산을 바로 확인하세요.)
    4. `dist/albums/index.html`: 제목 `Heal - 모임 앨범`, 중립 설명 (함께한 모임과 공간의 사진 앨범을 확인하세요.)
    5. `dist/games/index.html`: 제목 `Heal - 함께하는 게임방`, 중립 설명 (초대받은 실시간 게임방에 입장해 함께 플레이하세요.)
  - 위 중립 경로의 `og:image`는 `healing78-logo.jpg` 대신 중립 앱 아이콘(`/icon.svg` 또는 중립 OG 에셋)을 참조하거나 Healing78 전용 홍보 이미지를 노출하지 않도록 분리합니다.

### 5. Badge & Chip Component Radius Standardization (No Pill Radius)
- **알약형(`border-radius: 9999px / 999px`) 사용 전면 금지:**
  - 모든 테마(`mono`, `excel`, `rose`)에서 기존 컴포넌트는 물론 **신규 컴포넌트(공간 칩, 문맥 필터 칩, 출처 태그 `[힐링78]`/`[번개]`, 해시태그 `#태그` 칩, 게임 팀 배지, 앨범 필터 탭)**까지 하드코딩된 `999px`/`9999px` 사용을 금지하고 반드시 `var(--radius-pill)` 또는 `var(--radius-base)`를 사용합니다.
- **테마별 반경 토큰 규칙:**
  - `mono` (오피스 모노): `--radius-pill: 6px;`, `--radius-base: 6px;`
  - `excel` (엑셀 스텔스): `--radius-pill: 2px;`, `--radius-base: 2px;`
  - `rose` (로즈 테마): `--radius-pill: 6px;`, `--radius-base: 6px;`

## Data Schema & API

### Route Meta Helper Interface (`src/core/routeMeta.js`)
- `parseCurrentRoute()`: 현재 URL 경로(`pathname`)와 쿼리(`?id=`, `?invite=`, `?sub=`, `?q=`)를 분석하여 `{ tab, contextType, spaceId, meetingId, roomId, memberUid, subView, inviteToken, subTab, memberQuery, friendsFilter, debugMode }` 반환.
- `pushRouteUrl(tab, params, replace)`: 문맥(`spaceId`, `roomId`, `privateMeetingId` 등)에 맞는 URL을 Browser History API(`pushState`/`replaceState`)로 전환.
- `buildRouteMeta({ tab, contextType, space, meeting, room, members, currentUser })`: 현재 문맥에 맞게 Healing78 브랜드 또는 중립/공간 브랜드로 `{ headerSummary, pageTitle, description, shareText, sharePath }` 생성.
- `syncDocumentMeta(meta)`: `document.title` 및 DOM 내 Open Graph 메타 태그 동기화.
- `shareRouteInfo(meta)`: 문맥별 요약 문구 + 전체 URL 클립보드 복사 및 Web Share API 실행.

## Edge Cases & Validation
- **6~8개 탭 모바일 오버플로우 방지:** `.mobile-tabbar.is-dense` 상태에서 `display: grid` 또는 균등 `flex: 1 1 0`과 `min-width: 0`, `overflow: hidden`, `text-overflow: ellipsis`를 적용해 320px 폭에서도 수평 스크롤바나 탭 겹침이 발생하지 않아야 합니다.
- **잘못된 `/s/:spaceId` 또는 `/p/:id` 경로 접근:** 존재하지 않거나 접근 권한이 없는 공간/모임 ID로 진입 시 크래시 없이 인라인 안내 카드와 `[내 모임으로 이동]`(`/my`) 버튼을 제공합니다.
- **20자 초과 제목 처리:** 긴 공간명이나 모임 제목도 `toShortSummary(text, 20)`을 통해 모바일 상단 헤더에서 줄바꿈 없이 말줄임(`…`) 처리됩니다.

## Test Scenarios
1. **`.mobile-tabbar.is-dense` 반응형 검증:**
   - 375px 모바일 뷰포트에서 Healing78 정회원(6~8탭) 및 사적 공간(6탭)으로 전환했을 때 모든 탭 아이콘과 라벨이 한 줄로 잘리지 않고 나란히 배치되는지 확인.
2. **신규 컴포넌트 3종 테마 & No-Red-Name & No-Pill-Radius 검증:**
   - `mono`, `excel`, `rose` 3개 테마를 전환하며 트위터 피드, 전용 앨범, 게임 로비·팀 배지·참가자 이름을 확인했을 때:
     - 어떤 테마에서도 사람 이름이 빨간색으로 렌더링되지 않는지 확인.
     - 어떤 칩/배지에도 `border-radius: 999px` 알약형이 남아있지 않고 `6px`(`excel`은 `2px`)로 렌더링되는지 확인.
     - `/s/:spaceId`와 `/p/:id`에서 로즈 테마를 켜도 Healing78 로고와 `.rose-only` 장식이 숨겨지는지 확인.
3. **중립 빌드 타임 OG HTML 검증:**
   - `npm run build` 실행 후 `dist/my/index.html`, `dist/s/index.html`, `dist/p/index.html`, `dist/albums/index.html`, `dist/games/index.html` 파일이 모두 생성되고, 해당 HTML 내부의 `<title>`, `og:title`, `og:description`에 `힐링78` 또는 `Healing78` 문자열이 전혀 포함되지 않는지 확인.
