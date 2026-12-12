# Page Structure and Navigation Specification

## Overview
Heal 플랫폼의 전체 화면 흐름과 하위 주소 라우팅(기존 Healing78 경로 및 신규 확장 `/my`, `/s/:spaceId/...`, `/p/:id/...`, `/albums`, `/games/:roomId`), 문맥 적응형 내비게이션 구조, 통합 허브·커뮤니티 트위터 홈 화면, 전용 앨범, 게임 로비·랭킹 연동, 그리고 3종 멀티 테마(`mono`, `excel`, `rose`) 기반 리스트형 UI 규격을 정의합니다.

모든 페이지는 단일 React 코드베이스에서 PC 웹(좌측 사이드바)과 모바일 웹/앱(상단 헤더 + 하단 고정 탭바 + 구분선 리스트 뷰)에 맞게 적응형(Adaptive)으로 렌더링됩니다.

## Business Rules & Logic

### 1. Sub-Route Navigation, Guest Viewing & Onboarding Flow
- **로그인 전(Before Login) vs 로그인 후(After Login) 분리 정책:**
  - 카카오톡 채팅방에 공유된 하위 주소(`/meetings`, `/meetings/26110701`, `/s/:spaceId/join?invite=...`, `/p/:id?invite=...`, `/games/:roomId` 등)를 클릭했을 때 로그인 전이라도 상단 헤더와 하단 탭바를 통해 해당 문맥을 유지한 채 진입할 수 있습니다.
  - 본문(`<main>`)은 회원 개인정보 보호를 위해 로그인 전에는 공통 로그인 화면(`LoginOnboardingPage`)을 표시하고(단, `/nickname`은 비로그인 본문 전체 열람 허용), 로그인 완료 시 접속했던 하위 주소의 본문이 즉시 열립니다.
- **상단 헤더 타이틀 및 페이지별 공유 텍스트 규격 (`src/core/routeMeta.js`):**
  - **Healing78 문맥 브라우저 타이틀 및 상단 헤더:** **`힐링78 - <페이지명>`**(예: `힐링78 - 홈`, `힐링78 - 일정`, `힐링78 - 앨범`, `힐링78 - 친구`, `힐링78 - 랭킹`, `힐링78 - 내 정보`, `힐링78 - 운영 관리`, `힐링78 - 마스터`, `힐링78 - 로그인`)으로 통일 표기합니다.
  - **비-Healing78 문맥(사적 공간 · 독립 번개 · 외부 허브 · 게임방) 타이틀 분리:**
    - 사적 공간(`/s/:spaceId/...`)에서는 `힐링78` 접두어 대신 **`{공간명} - <페이지명>`**으로 표기합니다.
    - 일회성 독립 번개(`/p/:id`), `/my`, `/albums`(외부 허브), `/games/:roomId`에서는 중립 타이틀(`Heal - <페이지명>` 또는 모임/게임명)을 사용하여 Healing78 브랜드 노출을 차단합니다.
  - **페이지별 `[공유]` 버튼 복사 텍스트 규격:**
    - **홈 및 일정 목록:** 진행 중인 일정 목록 전체를 `힐링78\nMM월 DD일 aaa 00시 00분 일정제목\nURL` 형태로 나열 (사적 공간에서는 `{공간명}\n...` 포맷 적용).
    - **일정 상세:** `힐링78 <일정이름> <시간>\nURL` (독립 모임/사적 공간에서는 `<공간명/모임명> <시간>\nURL`).
    - **벙대기실:** 벙대기실 화면(`subView === 'lounge'`) 내 `[공유]` 버튼 클릭 시, 모임 참석 신청자 중 아직 대기실에 들어오지 않은 미입장 인원의 닉네임 리스트를 카카오톡 공지용 포맷으로 생성하여 복사 및 공유:
      ```text
      힐링78
      카일 수원 기 남
      루크 인천 기 남
      https://healing78.web.app/meetings/26110701/lounge
      ```
      (참석자 전원이 대기실에 입장한 경우 "힐링78\n참석자 전원 대기실 입장 완료! 🎉\nURL"로 출력, 사적 공간·독립 번개는 해당 모임명/공간명 적용).
    - **프로필(내 정보):** `힐링78 <이름>\nURL` (외부 허브에서는 `<이름>\nURL`).
    - **랭킹 / 친구 / 앨범 / 신입닉네임:** 문맥별 라벨 및 `URL` 복사.
    - **운영 관리 · 마스터 · 공간 설정:** 공유 기능 비노출(상단 헤더의 공유 버튼 숨김).
- **이원화된 온보딩 및 가입 승인 정책 (`/login`, `PendingApprovalPage`):**
  - **외부 사용자 1단계 무심사 온보딩 (Zero-Friction Onboarding):**
    - 사적 공간 초대 링크(`/s/:spaceId/join`), 일회성 번개(`/p/:id`), 게임방(`/games/:roomId`), 또는 일반 허브로 진입한 카카오 로그인 신규 사용자(`users/{uid}` 미등록, 비-Healing78)는 `PendingApprovalPage`를 완전히 생략하고 **자유 닉네임(`displayName`, 1~20자)** 1단계만 입력하면 즉시 `users/{uid}` 생성과 함께 서비스에 입장합니다.
  - **Healing78 정회원 가입 온보딩 & 승인 게이트웨이 (`approvalStatus: 'pending'`):**
    - Healing78 정회원 가입 시에는 기존 규격 항목(활동 닉네임 한글 1~3자 유일명, 실명 선택, 거주 지역 `RegionInput`, 결혼 여부, 성별, 정산 계좌 선택, 계정/서브폰 연동 요청)을 입력하며 `approvalStatus: 'pending'`으로 등록됩니다.
    - **승인 대기자 외부 문맥 접근 허용:** Healing78 `pending` 신청자라도 Healing78 전용 경로(`/`의 힐링78 영역, `/meetings`, `/friends`, `/ranking`, `/admin`, `/master`)는 승인 대기 화면(`PendingApprovalPage`)으로 차단하되, **본인의 `/my` 허브, 초대받은 사적 공간(`/s/:spaceId`), 일회성 독립 모임(`/p/:id`), 공유 게임방(`/games/:roomId`) 방문 및 활동은 정상 허용**합니다.
    - 실시간 승인 반영(`onSnapshot`), `rejected` 상태 안내, 계정/서브폰 연동 시 `Set` 중복 제거(`approveAccountLinkRequest`, `approveSubPhoneRequest`), 유령 UID 자가 치유(`displayAttendeeUids` 실존 회원 기준 계산, 운영자 유령 칩 일괄 정리, 마스터 전역 정리) 정책은 모두 그대로 유지됩니다.

### 2. Context-Aware Main Navigation Structure
접속한 문맥과 사용자 유형에 따라 모바일 하단 탭바(`mobile-tabbar`) 및 PC 좌측 사이드바(`pc-sidebar`) 메뉴가 3가지 모드로 자동 구성됩니다. 모바일에서 탭 수가 6개 이상일 때는 `.mobile-tabbar.is-dense` 클래스를 적용합니다.

1. **Healing78 Main Context (Healing78 정회원 메인):**
   - **상단/사이드바 공간 전환기 (Space Switcher):** 현재 위치(`Healing78` ↔ 가입된 사적 공간 `/s/:spaceId` ↔ **`일회성 번개`** `/my`)를 원클릭으로 오갈 수 있는 전환기를 배치합니다. 단, Healing78 정회원에게는 실제 일회성 번개 일정이 1건 이상 있거나 현재 허브 문맥(`/my`, `/p/:id`, `/games/:id`)에 있을 때만 `일회성 번개` 항목을 노출하며, 전환 가능한 항목이 1개 이하이면 드롭다운 자체를 숨깁니다(외부 사용자에게는 기존처럼 `내 모임` 허브 라벨 사용).
   - **기본 6개 탭:**
     1. **홈 (`/`, `home`):** 통합 허브 + 커뮤니티 트위터 피드 + (조건부) Healing78 공지/내 요약/TOP 5 랭킹.
     2. **일정 (`/meetings`, `/meetings/YYMMDD01`, `meetings`):** 캘린더 일정형 리스트, 벙기록 서브탭(운영진 전용), `+ 일정 등록` 카드, 개별 일정 상세/벙대기실.
     3. **앨범 (`/albums`, `albums`):** `[전체 사진 | 모임별 | 내 사진]` 3대 원천 통합 앨범 및 풀스크린 라이트박스.
     4. **친구 (`/friends`, `/members/:uid`, `friends`):** 전체 활동 회원 목록, 등급/지역 필터, 회원 프로필 상세.
     5. **랭킹 (`/ranking`, `/ranking?sub=games`, `ranking`):** `[전체 누적 | 이번 달 | 내 점수 내역 | 게임]` 4개 세그먼트 탭.
     6. **내 정보 (`/profile`, `profile`):** `[내 정보 수정 | 내 활동 리포트]` 서브탭, 닉네임 복사, 서브폰 관리, 시크릿 패널.
   - **조건부 메뉴 (권한별 전용):**
     7. **운영 관리 (`/admin`, `admin`):** `Leader`, `Deputy`, 최고관리자에게 노출 (`[로그인 | 모임 관리 | 요청 | 수동 점수 가감 | 시스템 설정]`).
     8. **마스터 관리 센터 (`/master`, `master`):** 최고관리자(`superAdminUids`)가 시크릿 패널에서 활성화한 경우에만 노출.
   - **호환 경로:** `/nickname`은 신입 닉네임 생성기 직접 경로로 계속 유지되며, `/reports` 접근 시 운영진은 `운영 관리 > 모임 관리`, 일반 회원은 `내 정보 > 내 활동 리포트`로 자동 분기됩니다.

2. **Private Space Context (`/s/:spaceId/...`):**
   - **브랜딩 격리:** 상단 헤더 및 PC 사이드바 타이틀에 **`{space.name}`** 공간명을 표시하고, Healing78 로고·이름 및 `.rose-only` 장식 요소는 완전히 숨깁니다. 상단/사이드바 공간 전환기를 통해 `/my` 또는 Healing78(정회원인 경우)로 복귀 가능합니다.
   - **전용 6개 탭:**
     1. **홈 (`/s/:spaceId`):** 해당 사적 공간 전용 홈(공간 공지/소개, 공간 열려있는 대기실, 공간 예정 일정, 공간 전용 트위터 타임라인).
     2. **일정 (`/s/:spaceId/meetings`, `/s/:spaceId/meetings/:id`):** 해당 공간 소속 `privateMeetings` 일정 목록, 개설 및 벙대기실.
     3. **앨범 (`/s/:spaceId/albums`):** 해당 공간 소속 모임 앨범 + 공간 피드 사진 + 공간 직접 업로드 미디어 통합 앨범.
     4. **게임 (`/s/:spaceId/games`):** 해당 공간 전용 게임 로비(새 게임방 개설, 진행 중인 방 입장) 및 공간 게임 순위·매치 기록.
     5. **친구 (`/s/:spaceId/friends`):** 해당 공간 참여 멤버(`space.memberUids`) 목록 및 프로필.
     6. **설정 (`/s/:spaceId/settings`):** 공간 정보, 초대 링크 복사·재발급, 멤버/관리자 관리(공간 관리자 및 일반 멤버 뷰 분기).

3. **External Hub Context (`/`, `/my`, `/albums`, `/p/:id` for Non-Healing78 Users & `/my` Hub):**
   - Healing78 미가입 외부 사용자(또는 승인 대기자가 외부 허브 이용 시)에게는 Healing78 브랜딩 및 랭킹/친구 메뉴를 숨기고 가벼운 4개 탭을 제공합니다.
   - **전용 4개 탭:**
     1. **홈 (`/`):** 외부 사용자용 통합 허브 홈(My Spaces 스트립, 퀵 생성, `[전체 | 공간 | 번개]` 필터, 통합 대기실/예정 일정).
     2. **내 모임 (`/my`):** 참여 중인 사적 공간과 내가 참여·개설한 일회성 독립 모임(`/p/:id`) 관리 허브.
     3. **앨범 (`/albums`):** 내가 접근 권한을 가진 공간·모임·직접 업로드 사진 통합 앨범.
     4. **프로필 (`/profile`):** 자유 닉네임(`displayName`, 1~20자) 수정, 연결 계정 정보, 테마 설정, (선택적) Healing78 정회원 가입 신청 진입.

### 3. Page-by-Page Specifications

#### A. Home Page (Unified Hub & 2-Tab Split: `메세지` | `모임`)
1. **모바일 상단 헤더 중복 제거 & 홈 2분할 탭 바 (`[메세지 | 모임]`):**
   - 공간 전환 드롭다운(`.space-switcher-btn`)이 활성화되면 모바일 헤더 제목에서 중복 공간 접두사를 제거해 간결한 화면명(`홈`, `일정` 등)만 표시합니다.
   - 홈 최상단은 **`[메세지 | 모임]`** 2분할 세그먼트 탭과 그 아래 1줄 통합 툴바(**문맥 필터 칩 + `[+ 만들기]` 버튼**)로 구성해 상단 버튼 중복을 제거합니다.
   - **문맥 필터 칩:**
     - Healing78 정회원: **`[전체 | 힐링78 | 내 모임]`**
     - 외부 사용자: **`[전체 | 공간 | 번개]`**
   - 상단 공간 전환 드롭다운은 참여 중인 공간 및 (조건부) **`일회성 번개`** 허브 전환에만 집중하며 `+ 새 공간` 개설 항목을 두지 않고 전환 대상이 1개 이하일 때는 숨깁니다. **`메세지`** 탭 툴바의 `[+ 번개]`(단독 번개 생성 가능 시)는 클릭 시 툴바 바로 아래에 단발성 번개 폼만 단일 용도로 펼칩니다.
2. **`메세지` 탭 (`homeTab === 'messages'`):**
   - **1줄 공지 바 (`Notice Bar`, Healing78 정회원 & `'내 모임'` 필터 제외 시):** `[공지] 최신 공지 제목 ▼` 1줄 바로 압축 표시되며, 클릭 시 전체 공지 아코디언 드로어가 펼쳐집니다(방장 `Leader`의 작성·수정·삭제 지원). 공지 소식 카드 클릭 시에도 해당 드로어가 자동으로 펼쳐집니다.
   - **플로팅 `+` 메세지 작성기 (`FloatingTweetComposer`):** 상단 인라인 입력 바를 제거해 공지 바로 아래에서 타임라인이 시작되며, 우측 하단 플로팅 `+` 버튼(FAB)을 탭하면 작성 모달이 열려 500자 입력·최대 4장 사진·`#해시태그`·`@멘션` 자동완성(`@전체`, `@all`, 멤버)·모임 첨부를 수행합니다(미전송 초안 시 닫아도 내용 유지 및 FAB 인디케이터 표시).
   - **통합 메세지 스트림 (`TweetFeed` + `buildUnifiedMessageStream` + `buildUserMentionsInbox`):** 고정 게시글(`📌`) 최상단 배치와 최신순 무한 스크롤(`IntersectionObserver`)을 유지하면서 상단 카테고리 바 **`[전체 | @나 | 글 | 대화·댓글 | 모임·사진 | 게임·소식]`** 을 통해 글·일정 댓글·벙대기실 대화(15분 묶음)·앨범 업로드(30분 묶음, 랜덤박스 잠금 존중)·새 일정·대기실 오픈·골든벨·정산 마감·게임/소식(`activityEvents`) 및 나를 부른 멘션(`@나`, 미확인 배지 & `lastMentionSeenAt` 동기화 포함)을 통합 조회하며, 각 항목의 **`원본 보기` / `원본`** 버튼으로 원천 위치(게시글 스크롤, 댓글 영역 스크롤, 대기실 탭, 앨범, 게임방 등)로 1클릭 이동합니다. `#해시태그` 클릭 필터링, 첨부 모임 카드 바로가기, 좋아요, 답글 스레드(사진 1장 첨부 가능), **동일 공간 내 리포스트 및 인용 리포스트**(`canRepostAcrossSpaces`), 관리자 핀 고정/해제, `useArmedAction` 2단계 삭제를 지원합니다 (`docs/specs/features/community-feed-and-albums.md` 참조).
3. **`모임` 탭 (`homeTab === 'meetings'`, 커뮤니티 만들기 · 발견 · 가입 허브):**
   - **안내 및 빠른 개설 카드 (`.home-community-intro`):** 모임 기능 소개 1~2줄과 `[+ 새 모임 만들기]` · `[일회성 번개]` 버튼을 배치하며, 각 버튼 클릭 시 버튼 바로 아래(하단)로 해당 목적의 단일 폼만(내부 전환 메뉴 없이) 펼쳐집니다. 새 모임 개설 시 모임명·한 줄 소개·카테고리(`SPACE_CATEGORIES`)·공개 범위(`비공개` / `공개`)·가입 방식(`바로 가입` / `방장 승인`)을 설정합니다.
   - **내 모임 (`mySpaces` + 정회원은 `힐링78`):** 내가 참여 중인 모임 목록, 카테고리·공개 범위·멤버 수·운영자용 대기 요청 건수 배지(`요청 N`), 원클릭 `[초대]` 링크 복사를 제공합니다.
   - **모임 발견 (`publicSpaces`):** 아직 가입하지 않은 `visibility === 'public'` 공개 모임을 검색창과 카테고리 필터 바, `IntersectionObserver` 무한 스크롤로 탐색하며(빈 상태에서는 안내 문구만 표시), `바로 가입` 또는 `가입 신청`(`승인 대기` → 2단계 `취소 확인`)으로 참여합니다. (Healing78 외부 노출 여부는 `AdminPage > 공지 및 시스템 연동 설정`에서 운영진이 제어합니다.)
4. **사적 공간 전용 홈 (`/s/:spaceId`):**
   - 공간 소개·공지 헤더, 공간 내 열려있는 벙대기실, 공간 예정 일정, 그리고 우측 하단 플로팅 `+` 작성 모달과 공간 내 글·댓글·대기실 대화·사진·모임·게임·소식을 통합하고 `원본 보기` 딥링크를 지원하는 공간 전용 `메세지` 타임라인으로 구성되며 Healing78 전용 블록은 노출되지 않습니다.

#### B. Schedule List, Calendar Registration & Detail Page (`/meetings`, `/s/:spaceId/meetings`, `/p/:id`, `/my`)
- **고유 일정 번호 및 전용 URL:**
  - Healing78 모임은 `YYMMDD01` 포맷(`/meetings/26110701`, 비밀벙은 `?invite=...`), 사적/독립 모임은 `pm_...` 포맷(`/s/:spaceId/meetings/:id` 또는 `/p/:id?invite=...`)을 사용합니다.
- **통합 캘린더 일정 및 세로 라이브 대기실 (`/meetings`, `/s/:spaceId/meetings`, `/my`):**
  - 사적 공간이나 번개를 함께 보유한 사용자에게는 상단 범위 필터(`전체 | 힐링78 | 내 모임` 또는 `전체 | 내 모임 | 번개`)를 제공합니다.
  - 1번 메인 서브탭을 **`지금·예정`** 으로 구성하여, 상단에는 마감되지 않고 날짜가 지나지 않은 실제 오픈 대기실(`isActiveOpenLounge`)만 **최신 일정 우선 내림차순(`compareMeetingsLatestFirst`)** 세로 라이브 리스트(`.live-lounge-row`, 1탭 대기실 직행, 대화·사진·참석 인원 표시)로 배치하고, 하단에는 **월별 캘린더 날짜 타일(`요일/일자`) `진행 예정 벙`**(참석 인원, `신청됨`, `D-Day` 배지 포함)을 중복 없이 정돈합니다. 그 외 `지나간 일정`, `내 일정` 및 운영진 전용 `🔒 벙기록` 서브탭을 제공합니다.
  - **`생일` 7일 전 자동 표시 & `전체 생일` 토글(기본 `OFF`) & 단순 일정 안전장치:** 활동 회원(`OnLeave`, `Wanderer`, `Expelled`, `Withdrawn`, 미승인, 비공개 제외)의 양력·음력(KST `korean-lunar-calendar`) 다음 생일 중 기본적으로 **생일 7일 전~당일(`D-7 ~ D-Day`)** 대상만 자동 표시하며, 상단 **`전체 생일 (N)`** 토글(기본 `OFF`)을 켜면 1년 치 전체 월별 생일을 펼쳐 볼 수 있습니다. 생일 행 클릭 또는 당일 접속(방식 B) 시 결정적 ID(`bday_{YYYY}_{uid}`)의 시스템 축하 게시글을 `posts`에 1회 생성해 홈 `메세지` 탭으로 포커스 이동합니다. 참석 응답이 없는 단순 일정(`requestAttendance: false`)은 `열린 대기실`·`🔒 벙기록`·벙점수 집계에서 제외되고 `rounds: []`·`applicants: []`·`treasurerUid: ''`로 저장됩니다.
  - Healing78 `visibility === 'secret'` 모임은 허용된 사용자(`allowedUids`, `applicants`, `hostUid`, `treasurerUid`, 운영진)에게만 목록에 노출됩니다.
- **캘린더 스타일 일정 등록 카드 (`+ 일정 등록`):**
  - `일정 제목`, `시작/종료 일시`, `하루 종일` 토글, `위치 입력(선택)`(7대 권역 자동 감지 및 조건부 드롭다운), `선입금` 금액, `참석 여부 응답 요청` 토글, (Healing78 정회원 모임 개설 시) `비밀벙` 토글(`visibility: 'secret'`, `scoreEnabled: false` 기본값)을 제공합니다.
- **일정 상세보기, 운영자 통합 편집 & 5탭 벙대기실 (`/meetings/:id(/lounge)`):**
  - **상단 일정 상세 카드:** D-Day 배너, 제목, 한국어 일시, 대표 장소, `[참석]` 버튼, `N 명 참석` 인원 버튼(클릭 시 참석자 드로어 토글, 불필요한 `>` 화살표 제거).
  - **모임 내 `[🎮 게임방 만들기]` 1클릭 연동:** 벙대기실(또는 상세)에서 게임방을 생성하면 해당 모임 참석자(또는 대기실 입장자)가 게임 로비 플레이어로 자동 프리로드됩니다.
  - **운영자 전용 아코디언 (`벙주 변경` & `참석자 변경`):** `--admin-edit-*` 테마별 팔레트(`mono` 쿨 슬레이트, `excel` 민트 그린, `rose` 소프트 라벤더/퍼플) 유지.
  - **접근 권한 분리된 벙대기실 (`canAccessLounge` & `isMeetingLoungeOpen`):**
    - 당일 전 요청 카드(`[벙대기실 사용 요청]` ↔ `[벙대기실 사용 요청 완료]`, 운영진 `[즉시 오픈]` / `[운영진 승인]`, `window.alert` 미사용).
    - **5개 서브탭 (`[대화 | 장소 | 정산 | 귀가 | 앨범]`):**
      1. **`대화` (`친구보기` ↔ `친구닫기` 동적 전환):** 풀스크린 대화방(`is-lounge-chat-mode`), 노선도 프로그레스바(`.lounge-metro-row`) 및 단일 순환 진행 버튼(`시작` → `1차` → `2차` → `종료`), 게임 결과 공유 카드 수신, 사진 첨부 시 모임 앨범 자동 등록.
      2. **`장소`:** 차수별 아코디언 카드, 탭 재클릭 시 전체 접기/펼치기, 참석자 전용 결제자·골든벨 선택.
      3. **`정산`:** 3대 아코디언(`나의 회비`, `정산 내역`, `개인별 내역`), 선입금·최종 회비 2단계 컨펌, 1-Line 찬조 입력, 비고 실시간 저장, 게스트(+1) 정산 포함 (`docs/specs/features/settlement-and-advance-deposit.md` 참조).
      4. **`귀가`:** 내 안심귀가 체크 및 우측 `[최종 마감]` 버튼(`btn-settle-blue`).
      5. **`앨범`:** 모임 미디어 업로드, `canViewMeetingAlbum` 및 랜덤박스(`RandomBoxQuestRegistry`) 잠금 해제.
  - **하단 좋아요(❤️) 및 한줄 댓글 피드:** 공감 수 및 실시간 댓글 지원.

#### C. Dedicated Album Page (`/albums` & `/s/:spaceId/albums`)
- **서브 탭 구성:** **`[전체 사진 | 모임별 | 내 사진]`** 3개 세그먼트 탭으로 구성합니다.
- **3대 원천 통합 집계:**
  1. 접근 가능한 모임 벙대기실 앨범 (`meetings[].album` 및 `privateMeetings[].album`)
  2. 커뮤니티 트위터 피드·답글 사진 (`posts[].media`)
  3. 전용 앨범 탭 직접 업로드 미디어 (`communityAlbums/{mediaId}`)
- **보안 및 잠금 규칙 보존:** `canViewMeetingAlbum(user, meeting)` 및 `RandomBoxQuestRegistry` 잠금 규칙을 동일하게 적용하여 미참석·미해제 모임의 사진은 노출하지 않거나 잠금 상태로 보호합니다.
- **풀스크린 라이트박스:** 이전/다음 탐색, 좋아요, 캡션·업로더(이름은 `var(--color-text)` 준수), 원천 모임/게시글 바로가기, 구글 드라이브/파일 다운로드, `useArmedAction` 2단계 삭제, `IntersectionObserver` 무한 스크롤을 제공합니다.
- 상세 설계는 `docs/specs/features/community-feed-and-albums.md` 문서를 참조합니다.

#### D. Ranking & Score Page (`/ranking` & `/ranking?sub=games`)
- **서브 탭 구성 (4개 세그먼트 탭):** **`[전체 누적 | 이번 달 | 내 점수 내역 | 게임]`**
  - URL 쿼리 `/ranking?sub=games`로 `게임` 탭에 직접 진입할 수 있습니다.
- **Healing78 벙점수 탭 (`전체 누적`, `이번 달`, `내 점수 내역`):**
  - 기존 규칙과 동일하게 활동 회원(`Rookie`, `Member`, `VIP`, `Leader`, `Deputy`)만 집계하며, `OnLeave`, `Wanderer`, `Expelled`, `Withdrawn` 및 `scoreEnabled: false` 비밀벙·사적 공간 모임·일회성 번개는 제외합니다.
  - **월별 랭킹 이동 (`◀ YYYY년 M월 ▶`, `src/core/monthlyRankingRules.js`):** `이번 달` 랭킹 탭 및 `내 점수 > 이번 달` 필터에서 이전·다음 달로 자유롭게 이동하며 월별 정산 완료 벙(3명 이상, `subUids` 중복 제거, 스냅샷 우선) 기준의 월간 랭킹과 해당 월 참석·기본·원정 내역을 조회합니다. 과거 월을 열람 중일 때는 탭 라벨이 `{M}월`로 바뀌고 `[이번 달]` 복귀 버튼을 제공하며, 선택한 월에 기록이 없을 때는 가장 가까운 직전 활동 월 바로가기 버튼을 표시합니다.
  - `IntersectionObserver` 기반 무한 스크롤(초기 30명, +25명 확장) 및 `[내 위치]` 점프 지원.
- **4번째 탭: `게임` (`/ranking?sub=games`):**
  - `gameMatches` 불변 매치 기록(SSOT)을 기반으로 Healing78 범위(`scope === 'healing78'`)의 **독립 게임 랭킹**을 집계해 표시합니다.
  - 게임 승점 공식(솔로: 1위 +3, 2위 +2, 3위 +1 + 참가 +1; 팀전: 승리 팀 +3 + 참가 +1)을 적용하며 Healing78 벙점수에는 일절 합산되지 않습니다.
  - 종목별 필터(`전체`, `만능 점수판`, `순발력 대결`, `라이어 게임`) 및 최근 매치 결과 리스트를 함께 제공합니다.

#### E. Game Lobby, Room & Space Games Tab (`/games/:roomId` & `/s/:spaceId/games`)
- **공유 게임 로비 (`/games/:roomId`):**
  - 솔로 모드 및 팀 모드(2~6팀, Fisher-Yates 균등 랜덤 배정 + 수동 팀 전환, 비적색 6색 팀 배지 팔레트 `blue`/`emerald`/`violet`/`amber`/`slate`/`teal`, 참가자 이름은 `var(--color-text)` 고정)를 지원합니다.
  - 초대 링크 복사, 오프라인 게스트 수동 추가, 게임별 설정 조정 후 게임을 시작합니다.
- **사적 공간 게임 탭 (`/s/:spaceId/games`):**
  - 해당 공간 전용 새 게임방 개설, 진행 중인 공간 게임방 목록, 공간 한정 `gameMatches` 게임 순위표를 제공합니다.
- 상세 설계는 `docs/specs/features/game-platform.md` 문서를 참조합니다.

#### F. Friends & Member Profile Page (`/friends`, `/members/:uid`, `/s/:spaceId/friends`)
- **친구 목록 (`/friends`):** 활동 회원 검색, 지역/등급 필터, `IntersectionObserver` 무한 스크롤(초기 30명, +25명 확장). 행 우측 `'상세 >'` 꼬리표 없이 깔끔한 행 클릭으로 `/members/:uid` 프로필 상세 이동.
- **사적 공간 친구 목록 (`/s/:spaceId/friends`):** 해당 사적 공간 `memberUids`와 `memberProfiles` 기반 멤버 명단 및 공간 내 역할(`방장/관리자/멤버`) 표시.
- **회원 프로필 상세 (`/members/:uid`):** 회원 활동 요약 및 운영진 인라인 역할·뱃지 편집 아코디언 제공.

#### G. My Profile & Activity Report Page (`/profile`)
- **Healing78 정회원 (`[내 정보 수정 | 내 활동 리포트]`):**
  - **내 정보 수정:** 규격 닉네임 생성/복사, 거주 지역(`RegionInput`), 정산 계좌, 연결된 서브폰 관리(`useArmedAction` 연결 해제), 스텔스 이스터 에그(상단 "내 정보" 타이틀 5회 탭 시 마스터 탭 토글/UID 확인 시크릿 패널).
  - **내 활동 리포트:** `벙점수/참석`, `벙주횟수`, `총 회비` 3열 요약 카드 및 참여한 모임 최신순 무한 스크롤(`IntersectionObserver`, 초기 20건, +20건씩 확장), 검색·다중 정렬.
- **외부 사용자 (`프로필` 탭):**
  - 자유 닉네임(`displayName`, 1~20자) 및 프로필 사진 수정, 참여 중인 공간·독립 모임 요약, 테마 전환, (희망 시) Healing78 정회원 가입 신청 진입을 제공합니다.

#### H. Admin Management Page (`/admin`) & Master Management Page (`/master`)
- **운영 관리 (`Leader`, `Deputy`, 최고관리자):** `[로그인 | 모임 관리 | 요청 | 수동 점수 가감 | 시스템 설정]` 5개 서브탭 유지. 모임 관리 리스트 무한 스크롤(초기 25건, +25건 확장), 요청 탭의 계정/서브폰/대기실 조기 오픈 심사(`useArmedAction` 2단계 탭 확인), 시스템 설정 내 `생일 일괄 등록`(`parseBirthdayListText` 미리보기 및 2단계 반영 `bulkUpdateMemberBirthdays`) 제공.
- **마스터 관리 센터 (스텔스 최고관리자 전용):** 시크릿 패널 활성화 시 노출, 전체 DB 백업, 구글 드라이브 앨범 브릿지 URL 설정, 슈퍼 관리자 화이트리스트, 온보딩 시뮬레이터 & `cleanupSimulationMembers`, 유령 참석자 일괄 정리(`cleanOrphanMeetingAttendees`), 회원 시점 열람(Impersonate) 유지.

#### I. Private Space Settings Page (`/s/:spaceId/settings`)
- **공간 멤버 일반 뷰:** 공간명·설명 확인, 공간 나가기(2단계 확인 탭, `ownerUid` 제외).
- **공간 관리자(`ownerUid`, `adminUids`) 뷰:** 공간명·설명 편집, 초대 링크 복사 및 초대 토큰 재발급(`regenerateSpaceInvite`), 멤버 관리자 지정/해제 및 내보내기(2단계 확인 탭), 공간 게시물/모임 개설 권한 토글(`allowMemberPost`, `allowMemberMeeting`).

## Data Schema & API
- 핵심 컬렉션(`members`, `meetings`, `scoreLogs`, `settings/community`, `loginLogs` 및 신규 7개 컬렉션 `users`, `spaces`, `privateMeetings`, `posts`, `communityAlbums`, `gameRooms`, `gameMatches`)의 상세 필드 정의는 `docs/specs/features/firebase-integration.md`를 따릅니다.
- 라우트 상태 매핑 및 메타 생성 API는 `src/core/routeMeta.js` 및 `docs/specs/features/mobile-design-and-routing.md`를 따릅니다.

## Edge Cases & Validation
- **회원 이름 규칙 및 문맥별 분리:**
  - Healing78 정회원 활동명(`realName`)은 **한글 1~3자 유일명**(`/^[가-힣]{1,3}$/`, 동명이인 불가)을 엄격히 유지합니다.
  - 외부 사용자(`users/{uid}.displayName`) 및 사적 공간/독립 번개 프로필은 **1~20자 자유 닉네임**을 허용합니다.
- **한국 문화 이름 표기 금기 규정 (Korean Name Color Taboo):** 로즈(`rose`) 테마를 포함한 모든 테마에서 회원·작성자·업로더·게임 참가자 이름 텍스트는 어떠한 경우에도 빨간색 계열(`--color-primary`, `#e11d48`, `#dc2626` 등)로 표시하지 않고 항상 `var(--color-text, #0f172a)`로 렌더링합니다.
- **No Native Dialog Rule:** 모든 삭제·반려·연결 해제·공간 탈퇴·게임 종료 확정 동작에는 `window.alert`/`window.confirm`/`window.prompt`를 사용하지 않고 `src/utils/useArmedAction.js` 2단계 탭 또는 인라인 상태 변화를 사용합니다.
- **No Arrow/Detail Suffix Rule:** 모든 클릭 가능한 리스트 행(홈 열려있는 대기실, 친구 목록, 랭킹, 앨범 모임별 리스트)에 `'상세 >'`, `'입장 >'`, `'>'` 등 이동 꼬리표를 표기하지 않습니다.
- **Zero-Explanation UI Rule:** 홈 공지 아코디언 본문을 제외한 모든 화면에서 설명 문구·가이드 박스·부연 줄글을 배제합니다.

## Test Scenarios
1. **3-문맥 내비게이션 전환 검증:**
   - Healing78 정회원 접속 시 `[홈 | 일정 | 앨범 | 친구 | 랭킹 | 내 정보]` 6탭(+ 공간 전환기)이 표시되고, `/s/:spaceId` 진입 시 `[홈 | 일정 | 앨범 | 게임 | 친구 | 설정]` 6탭과 공간명 브랜딩(Healing78 로고 및 `.rose-only` 숨김)으로 전환되며, 비-Healing78 외부 사용자는 `[홈 | 내 모임 | 앨범 | 프로필]` 4탭으로 렌더링되는지 확인.
2. **통합 홈 허브 + 조건부 Healing78 블록 필터링 검증:**
   - Healing78 정회원이 홈에서 `'전체'` 또는 `'힐링78'` 선택 시 공지 아코디언(기본 접힘), 내 요약, TOP 5가 노출되고 `'내 모임'` 선택 시 해당 3개 블록이 숨겨지며, 외부 사용자에게는 항상 숨겨지는지 확인.
3. **승인 대기 Healing78 신청자의 외부 공간·번개 접근 검증:**
   - `approvalStatus: 'pending'` 계정이 Healing78 `/` 경로에서는 `PendingApprovalPage`로 제한되면서, `/my` 및 초대받은 `/s/:spaceId`, `/p/:id`에서는 정상 입장 및 활동이 가능한지 확인.
4. **랭킹 `게임` 탭 및 전용 앨범·게임 로비 연동 검증:**
   - `/ranking?sub=games` 진입 시 `gameMatches` 기반 게임 순위가 표시되고 벙점수 순위(`전체 누적`)와 섞이지 않는지, 벙대기실에서 `[🎮 게임방 만들기]` 클릭 시 참석자 프리로드 후 게임 종료 결과가 대화창에 공유되는지 확인.
