# Community Management System (Heal) Specification

## Background & Motivation
힐(Heal) 커뮤니티 관리 시스템은 회원, 고유 닉네임 포맷, 역할(권한), 그리고 모임(벙) 참석 점수를 효율적으로 관리하기 위한 플랫폼으로 출발하여, 멀티 커뮤니티(사적 공간)·일회성 독립 번개·커뮤니티 피드·전용 앨범·플러그인형 미니게임 플랫폼까지 아우르는 범용 모임 허브로 확장됩니다. 백엔드 서비스로 Firebase를 활용하며, 카카오톡을 통해 사용자 인증을 처리합니다.

## Scope & Impact
- **Member Management (회원 관리):** Healing78 정회원 역할 관리(방장, 부방장, VIP, 일반회원, 신입, 외출자, 방랑자, 탈퇴자, 강퇴자 등), 커스텀 역할 설정, 엄격한 닉네임 포맷 규칙 적용.
- **Meeting Management (모임/벙 관리):** Healing78 정기 모임(공식)·번개 모임(자율)·비밀벙(초대 전용), 참석자 추적 및 점수 부여(지역 보너스 점수 및 수동 이벤트 점수 포함), 다차수 정산 및 안심귀가 지원.
- **Multi-Space & Standalone Meetings (신규 확장 - Wave 1~2):** 물리적 컬렉션 격리를 기반으로 사적 공간(`spaces`), 일회성 독립 번개(`privateMeetings`), 1단계 무심사 외부 카카오 온보딩(`users`)을 지원.
- **Community Feed & Dedicated Albums (신규 확장 - Wave 3):** 커뮤니티 트위터 타임라인(`posts`)과 3대 원천 통합 전용 앨범(`communityAlbums` 포함) 제공.
- **Extensible Game Platform (신규 확장 - Wave 4):** `GameRegistry` 플러그인 기반 실시간 공유 게임방(`gameRooms`), 불변 매치 로그(`gameMatches`), 독립 게임 랭킹 제공.
- **Authentication (인증):** 카카오톡 OAuth 연동 (웹 및 모바일 앱 환경 통합 지원).
- **Backend (백엔드):** Firebase 생태계 활용 (데이터 저장은 Firestore, 카카오 인증은 Firebase Auth, 프론트엔드 호스팅은 Firebase Hosting, 커스텀 토큰 발급은 선택적 Firebase Cloud Functions).
- **Multi-Platform Support (멀티플랫폼 지원):** 단일 React 코드베이스를 기반으로 **PC 웹, 모바일 웹(PWA), Android, iOS** 4개 환경을 동시에 지원.

## Proposed Solution

### Legacy Healing78 Collections (Preserved Without Migration)
기존 Healing78 운영 데이터인 `members`(281명), `meetings`(856건), `scoreLogs`, `settings/community`, `loginLogs` 컬렉션은 **어떠한 데이터 이관(Migration)이나 스키마 파괴 없이 100% 원형 보존**됩니다. 외부 사용자 및 사적 공간/일회성 모임 트래픽이 기존 Healing78 데이터에 섞이지 않도록 물리적으로 분리된 상태를 유지합니다.

- **members (Healing78 정회원)**:
  - `uid`: string (Firebase Auth / Kakao UID)
  - `realName`: string (활동 닉네임 - 한글 1~3자 유일명)
  - `city`: string (거주 도시/지역 - 규격 닉네임 표기 및 7대 권역 원정 보너스 판정 단일 기준)
  - `maritalStatus`: string (결혼 여부: `'single'` = 미혼, `'married'` = 기혼, `'divorced'` = 돌싱)
  - `gender`: string (성별: `'남'` = 남성, `'여'` = 여성)
  - `role`: string (회원 등급: `Leader`, `Deputy`, `VIP`, `Member`, `Rookie`, `OnLeave`, `Wanderer`, `Withdrawn`, `Expelled`)
  - `entryBadge`: string (가입일 기반 4자리 뱃지, 예: `'0829'`)
  - `customBadge`: string (운영진 부여 커스텀 뱃지)
  - `bankAccount`: string (개인별 정산용 은행 및 계좌번호)
  - `attendanceCount`: number (정산 완료된 누적 모임 참석 횟수 - 1회 이상 참석 시 자율벙 개설 자격 부여)
  - `totalScore`: number (누적 점수 = 기본 참석 점수 + 원정/해외 보너스 점수 + 수동 이벤트 점수)
  - `subUids`, `aliases`, `subCities`, `unlockedAlbums`, `approvalStatus`: 서브폰 연동·앨범 잠금해제·가입 승인 상태 지원 필드
- **meetings (Healing78 모임/벙)**:
  - `id`: string (모임 고유 ID - `YYMMDD` + `01` 형식, 예: `'26110701'`)
  - `title`: string (모임 제목)
  - `dateOnly`, `startTime`, `date`: 모임 날짜(`'YYYY-MM-DD'`), 시작 시간(`'HH:mm'`), 결합 일시
  - `location`: string (7대 권역 기준 모임 지역)
  - `hostUid`: string (벙주 UID)
  - `treasurerUid`: string (총무 UID - 참석자 입금 계좌 기준)
  - `applicants`: array of uids (사전 참석 신청자 UID 목록)
  - `confirmedParticipants`: array of uids (모임 종료 후 정산 확정된 실참석자 UID 목록)
  - `rounds`: array of objects (`1차`, `2차` 등 차수별 장소명, 네이버/카카오 지도 링크, 참석자, 결제자, 비용, 영수증 사진, 골든벨 여부)
  - `sponsorships`, `manualAmounts`, `paymentStatuses`, `advanceDepositAmount`, `advanceDepositStatuses`, `safeReturns`, `settlementNotes`: 정산·선입금·안심귀가·비고 필드
  - `status`: string (`'open'` = 모집/진행중, `'settled'` = 마감 및 점수 정산 완료)
  - `type`: string (모임 유형: `'Official'` = 공식 모임, `'Casual'` = 자율/번개 모임)
  - `description`: string (모임 설명 및 상세 정보)
  - *(신규 하위 호환 선택 필드 — Healing78 비밀벙 전용)*: `visibility?: 'public' | 'secret'`, `inviteToken?: string`, `allowedUids?: string[]`, `scoreEnabled?: boolean`
- **scoreLogs (Healing78 점수 이력)**, **settings/community (공지·커뮤니티 설정)**, **loginLogs (로그인 접속 이력)**: 기존 구조 그대로 유지.

### Newly Isolated Platform Collections (Wave 1~4 Extension)
Healing78 원천 컬렉션과 물리적으로 격리된 7개의 신규 Firestore 컬렉션을 통해 멀티 공간·독립 번개·커뮤니티 피드·전용 앨범·게임 플랫폼을 제공합니다. 상세 스키마와 단일 인덱스 쿼리 전략은 `docs/specs/features/firebase-integration.md` 문서를 참조합니다.

1. **`users` (`users/{uid}`):** 모든 카카오 로그인 사용자의 전역 프로필(`displayName`, `photoUrl`, `joinedSpaceIds`, `isHealing78Member`). 1~20자 자유 닉네임만으로 승인 대기 없이 즉시 서비스 입장 가능.
2. **`spaces` (`spaces/{spaceId}`):** 동호회·크루·모임 등 사적 공간 메타데이터(`name`, `inviteToken`, `ownerUid`, `adminUids`, `memberUids`, `memberProfiles`, `settings`).
3. **`privateMeetings` (`privateMeetings/{meetingId}`):** 사적 공간 소속 모임(`spaceId != null`) 및 일회성 독립 번개(`spaceId == null`, `scope: 'standalone'`)의 일정·대기실·정산·안심귀가·앨범 저장.
4. **`posts` (`posts/{postId}`):** 커뮤니티 트위터 피드 게시글 및 답글(`scope: 'healing78' | 'space'`, 최대 500자, 사진 최대 4장, `#해시태그`, 모임 첨부, 동일 공간 내 리포스트/인용, 핀 고정).
5. **`communityAlbums` (`communityAlbums/{mediaId}`):** 모임과 무관하게 전용 앨범 탭에 직접 업로드한 사진·영상 미디어 메타데이터.
6. **`gameRooms` (`gameRooms/{roomId}`):** 공유 게임 로비 및 실시간 게임 진행 상태(`gameId`, `mode`, `players`, `teams`, `gameState` 점 표기법 동시성 갱신).
7. **`gameMatches` (`gameMatches/{matchId}`):** 종료된 게임의 불변(Immutable) 결과 원천 기록(SSOT). 게임 랭킹 집계에 사용되며 Healing78 벙점수와 완전히 분리.

### Key Features
- **Nickname Generator (닉네임 생성기):** Healing78 전용 `이름 지역 결혼여부 성별 뱃지` 규격 닉네임 생성, 원클릭 복사 및 검증 로직.
- **Individual Meeting Pages, Multi-Round Settlement & Role-Based Reports (개별 벙 전용 페이지, 다차수 1/N 정산 및 역할별 리포트 분리):**
  - 모임 개설 시 `YYMMDD01` 고유 번호와 `/meetings/YYMMDD01` 전용 페이지가 생성되며, 차수별 장소·지도 링크·선입금·1/N 정산·총무 입금 컨펌·안심귀가·5탭 벙대기실(`대화 | 장소 | 정산 | 귀가 | 앨범`)을 제공합니다.
  - 운영진 전용 모임 관리 아코디언은 `[운영 관리]` 탭으로, 개인별 정산 및 활동 내역은 `[내 정보]` 탭의 `내 활동 리포트`로 분리되어 있습니다.
- **Attendance & 7-Region Scoring Logic (7대 권역 분리 및 점수 산정 로직):**
  - 7대 권역: ① `서울, 경기` ② `강원도` ③ `충청남북도, 대전` ④ `전라남북도, 광주` ⑤ `경상남북도, 부산` ⑥ `제주도` ⑦ `해외`.
  - 기본 점수: 모임 실참석 확정 시 **`+1점`** 부여 (원정 `+1점`, 해외 `+2점`, 운영진 수동 이벤트 점수 지원).
  - 단, 사적 공간 모임·일회성 독립 번개·`scoreEnabled: false` 비밀벙·게임 매치는 Healing78 벙점수에 합산되지 않습니다.
- **Multi-Space Hub & Flexible Meetings (신규 확장 - Wave 1~2):**
  - `checkIsHealing78Member` 단건 조회 기반의 Healing78 지연 구독(Lazy Subscription)으로 외부 사용자는 856건의 Healing78 모임을 내려받지 않습니다.
  - `/my`, `/s/:spaceId`, `/p/:id` 전용 라우팅과 사적 공간 홈·일정·친구·설정을 제공합니다.
  - 상세 설계는 `docs/specs/features/multi-community-and-flexible-meetings.md` 문서를 참조합니다.
- **Community Twitter Feed & Dedicated Albums (신규 확장 - Wave 3):**
  - 홈 및 사적 공간 홈에 통합된 트위터형 타임라인(`posts`), `#해시태그` 필터, 동일 공간 리포스트/인용, 답글 스레드, 그리고 3대 원천(벙대기실 앨범 + 피드 사진 + 직접 업로드 `communityAlbums`)을 모으는 전용 앨범 탭(`/albums`, `/s/:spaceId/albums`)을 제공합니다.
  - 상세 설계는 `docs/specs/features/community-feed-and-albums.md` 문서를 참조합니다.
- **Extensible Plugin Game Platform (신규 확장 - Wave 4):**
  - `GameRegistry` 플러그인 계약 기반의 공유 로비(`/games/:roomId`), 솔로/2~6팀 모드(Fisher-Yates 균등 배정 + 비적색 6색 팔레트), 스타터 3종(`universal-scoreboard`, `reaction-duel`, `liar-game`), 불변 `gameMatches` 기반 게임 랭킹(`/ranking?sub=games`, `/s/:spaceId/games`) 및 벙대기실 1클릭 참석자 연동을 제공합니다.
  - 상세 설계는 `docs/specs/features/game-platform.md` 문서를 참조합니다.
- **Context-Aware Navigation & Page Structure (문맥 기반 내비게이션):**
  - Healing78 메인 6탭(`[홈 | 일정 | 앨범 | 친구 | 랭킹 | 내 정보]` + 조건부 `운영`, `마스터` + 공간 전환기), 사적 공간 6탭(`[홈 | 일정 | 앨범 | 게임 | 친구 | 설정]`), 외부 허브 4탭(`[홈 | 내 모임 | 앨범 | 프로필]`)으로 문맥에 따라 적응형 전환됩니다.
  - 상세 화면 설계는 `docs/specs/features/page-structure.md` 문서를 참조합니다.

### Tech Stack
- **Frontend & Build:** React 18, Vite (빠른 HMR 및 PWA/Capacitor 플러그인 호환성을 위한 모던 번들러).
- **Multi-Platform & Packaging:**
  - **PC & Mobile Web:** 반응형 웹(Responsive Web) 및 PWA(Progressive Web App).
  - **Android & iOS:** Capacitor(`@capacitor/core`, `@capacitor/cli`) 기반 하이브리드 네이티브 패키징.
- **Backend & Database:** Firebase Firestore (Spark 무료 플랜 단일 인덱스 쿼리 호환), Firebase Cloud Functions, Firebase Hosting.
- **Authentication:** Firebase Auth + Kakao Custom Auth (Cloud Functions를 통한 커스텀 토큰 발급 및 Spark 플랜 클라이언트 폴백).
- **Styling:** Vanilla CSS (CSS Variables, 3종 테마 `mono` / `excel` / `rose`, Media Queries, Safe Area Insets 적용).

### Multi-Platform Strategy & Feature Specs Index
- 반응형 레이아웃 및 Capacitor 전략: `docs/specs/features/multi-platform-architecture.md`
- 전체 화면 구조 및 내비게이션: `docs/specs/features/page-structure.md`
- 모바일 디자인, 3종 테마, 라우팅 및 중립 OG 빌드: `docs/specs/features/mobile-design-and-routing.md`
- Firebase 컬렉션 스키마, 보안 규칙 및 LocalStorage 폴백: `docs/specs/features/firebase-integration.md`
- 카카오 OAuth 및 서브폰/온보딩 명세: `docs/specs/features/kakao-auth.md`
- 멀티 공간, 일회성 모임, 비밀벙 및 지연 구독 명세: `docs/specs/features/multi-community-and-flexible-meetings.md`
- 커뮤니티 트위터 피드 및 전용 앨범 탭 명세: `docs/specs/features/community-feed-and-albums.md`
- 플러그인 게임 플랫폼 및 게임 랭킹 명세: `docs/specs/features/game-platform.md`
- 대용량 리스트 무한 스크롤 및 성능 최적화: `docs/specs/features/large-list-optimization.md`
- 벙대기실 정산탭 및 선입금·정산표 명세: `docs/specs/features/settlement-and-advance-deposit.md`
- Firebase Hosting 배포 및 PWA 명세: `docs/specs/features/web-deployment.md`

## Roadmap & Implementation Phases

### Phase 1: Environment & Multi-Platform Foundation
1. Vite 기반 React 빌드 환경 및 PWA/Capacitor 멀티플랫폼 설정 초기화.
2. PC(사이드바) / 모바일(하단 탭바 + Safe Area) 적응형 `AppLayout` 구축.
3. Firebase 프로젝트 초기화 및 카카오 로그인 커스텀 토큰 연동 환경 구성.
4. Firestore 보안 규칙(`firestore.rules`) 정의.

### Phase 2: Healing78 Core (Members, Meetings, Settlement, Albums)
1. Healing78 회원 스키마(`members`) 및 규격 닉네임 생성/검증 유틸리티 구현.
2. 모임(`meetings`) 개설, 5탭 벙대기실, 다차수 정산·선입금·안심귀가·랜덤박스 앨범 구현.
3. 7대 권역 점수 계산 및 랭킹·친구·운영·마스터 관리 화면 구축.

### Phase 3: Multi-Space, Community Feed, Albums & Game Platform (Wave 1~4)
1. **Wave 1 (Core Isolation & Onboarding):** 7개 신규 컬렉션 서비스/보안 규칙 분리, `checkIsHealing78Member` 지연 구독, 1단계 외부 카카오 온보딩 및 승인 대기자의 외부 공간 접근 허용.
2. **Wave 2 (Spaces & Private Meetings):** `/my`, `/s/:spaceId/...`, `/p/:id/...` 라우팅, 통합 홈 허브, 사적 공간 전용 홈·일정·친구·설정, Healing78 비밀벙 구현.
3. **Wave 3 (Community Feed & Albums):** 커뮤니티 트위터 타임라인(`posts`), 동일 공간 리포스트, 해시태그 필터, 전용 앨범 탭(`/albums`, `/s/:spaceId/albums`) 및 풀스크린 라이트박스 구현.
4. **Wave 4 (Game Platform):** `GameRegistry` 플러그인 엔진, 공유 로비(`/games/:roomId`), 스타터 3종 게임(`universal-scoreboard`, `reaction-duel`, `liar-game`), `gameMatches` 기반 게임 랭킹(`/ranking?sub=games`) 및 벙대기실 연동 구현.

### Phase 4: Native Packaging & Production Rollout
1. 중립 OG 메타 태그 정적 HTML 생성(`scripts/generate-route-meta.mjs`) 및 Firebase Hosting 배포.
2. Capacitor 기반 Android/iOS 네이티브 빌드 및 푸시 알림(FCM) 연동.

## Verification & Testing
- 닉네임 포맷 생성 및 유효성 검사 단위 테스트(Unit Tests).
- 지역 보너스를 포함한 벙점수 산정 로직 통합 테스트(Integration Tests).
- 카카오 로그인, 1단계 외부 온보딩 및 Healing78 지연 구독 분기 검증.
- 7개 신규 컬렉션 단일 인덱스 쿼리, `gameRooms` 점 표기법 동시성 갱신 및 3종 테마/반응형 뷰포트 검증.
