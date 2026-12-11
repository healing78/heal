# Firebase and Firestore Integration Specification

## Overview
힐(Heal) 커뮤니티 관리 시스템의 데이터를 영구 저장하고 실시간으로 동기화하기 위한 **Firebase(Firestore, Auth, Hosting, Cloud Functions) 연동 아키텍처**, **Spark 무료 플랜 호환 단일 인덱스 쿼리 및 보안 규칙(`firestore.rules`)**, **7개 신규 격리 컬렉션 스키마**, 그리고 **LocalStorage 영구 저장 폴백(Fallback) 이중 모드**를 정의합니다.

기존 Healing78 운영 컬렉션(`members`, `meetings`, `scoreLogs`, `settings/community`, `loginLogs`)은 어떠한 마이그레이션 없이 원형 그대로 보존되며, 확장 기능은 물리적으로 분리된 7개 컬렉션(`users`, `spaces`, `privateMeetings`, `posts`, `communityAlbums`, `gameRooms`, `gameMatches`)으로 운영됩니다.

## Business Rules & Logic

### 1. Dual-Mode Data Persistence (Firestore + LocalStorage Fallback)
- **Firestore Real-Time Mode (`isFirebaseConfigured === true`):**
  - `.env` 파일에 `VITE_FIREBASE_API_KEY` 및 `VITE_FIREBASE_PROJECT_ID`가 설정되어 있으면 자동으로 Firebase Firestore와 연결됩니다.
  - **Healing78 Lazy Subscription (`checkIsHealing78Member`):**
    - 앱 초기 로드 시 먼저 `users/{uid}` 및 사용자가 소속된 `spaces`, `privateMeetings` 등 경량 사용자 문맥만 구독합니다.
    - Healing78 정회원 여부 판별은 `members/{uid}` **단건 `getDoc`**(및 필요 시 `subUids array-contains` 단건 조회)으로 수행합니다.
    - 실제 Healing78 회원(또는 승인 대기자, 유효한 Healing78 초대 링크 접근)일 때만 `members`(281명), `meetings`(856건), `scoreLogs`, `settings/community`의 실시간 `onSnapshot` 리스너를 지연 구독합니다. 외부 사용자는 Healing78 대용량 컬렉션을 단 1건도 내려받지 않습니다.
- **LocalStorage Persistent Fallback Mode (`isFirebaseConfigured === false`):**
  - `.env` 설정 전 로컬 환경에서도 모든 기능이 중단 없이 동작하도록 `localStorage` 영구 저장 폴백을 제공합니다.
  - **기존 Healing78 LocalStorage 키(보존):**
    - `heal_community_v2_members`
    - `heal_community_v2_meetings`
    - `heal_community_v2_score_logs`
    - `heal_community_v2_config`
    - `heal_community_v2_current_uid`
    - `heal_community_v2_login_logs`
    - `heal_community_v2_deleted_meetings`
  - **신규 7개 도메인 LocalStorage 키(Wave 1~4 추가):**
    - `heal_v2_global_user`: 전역 카카오 사용자 프로필(`users`)
    - `heal_v2_my_spaces`: 내가 생성·가입한 사적 공간 목록(`spaces`)
    - `heal_v2_private_meetings`: 사적 공간 모임 및 일회성 독립 번개 목록(`privateMeetings`)
    - `heal_v2_posts`: 커뮤니티 트위터 피드 게시글 및 답글(`posts`)
    - `heal_v2_direct_albums`: 전용 앨범 직접 업로드 미디어(`communityAlbums`)
    - `heal_v2_game_rooms`: 실시간 게임 로비 및 방 상태(`gameRooms`)
    - `heal_v2_game_matches`: 종료된 게임 불변 매치 기록(`gameMatches`)

### 2. Single-Field Index Query Strategy (No Manual Composite Index Needed)
Firestore 콘솔에서 수동으로 복합 색인(Composite Index)을 생성·관리하지 않고 무료 Spark 플랜에서 즉시 동작하도록 모든 신규 컬렉션 쿼리는 **단일 필드 인덱스만 사용하는 쿼리 패턴**으로 제한하고, 정렬 및 2차 필터링은 클라이언트 JS 메모리에서 처리합니다.

- **허용되는 Firestore 쿼리 연산자:**
  1. **단건 문서 조회 (`getDoc` / `onSnapshot(doc(...))`):** `users/{uid}`, `members/{uid}`, `spaces/{spaceId}`, `privateMeetings/{meetingId}`, `gameRooms/{roomId}` 등.
  2. **단일 동등 비교 (`where(field, '==', value)`):** 예: `where('spaceId', '==', spaceId)`, `where('scope', '==', 'healing78')`, `where('roomId', '==', roomId)`.
  3. **단일 배열 포함 (`where(field, 'array-contains', uid)`):** 예: `spaces`의 `where('memberUids', 'array-contains', uid)`, `privateMeetings`의 `where('applicants', 'array-contains', uid)` 또는 `where('allowedUids', 'array-contains', uid)`.
  4. **10개 단위 청크 `in` 쿼리 (`where(field, 'in', chunk10)`):** 사용자가 가입한 공간이 10개를 초과할 수 있는 `posts`, `communityAlbums`, `privateMeetings`, `gameRooms`, `gameMatches` 조회 시 `spaceIds` 배열을 최대 **10개 단위로 분할(Chunked by 10)**해 병렬 쿼리한 뒤 클라이언트에서 병합·중복 제거(`Map`)·정렬합니다.
- **서버 `orderBy` 복합 쿼리 금지:** `where(...)`와 `orderBy('createdAt', 'desc')`를 한 쿼리에 결합하면 Firestore 복합 색인 에러(`failed-precondition`)가 발생하므로, 쿼리 결과 스냅샷을 클라이언트 JS에서 `sort()`하여 정렬합니다.

### 3. Concurrency Control via Dot-Notation Updates (`gameRooms`)
- 실시간 멀티플레이 게임(`reaction-duel`, `liar-game` 등) 중 여러 사용자가 동시에 탭하거나 투표할 때 `gameState` 객체 전체를 `setDoc`/`updateDoc`으로 덮어쓰면 다른 플레이어의 입력이 유실(Lost Update)될 수 있습니다.
- 이를 방지하기 위해 플레이어별 입력은 반드시 Firestore `updateDoc`의 **점 표기법(Dot-notation) 경로 업데이트**를 사용하여 해당 사용자 키만 원자적으로 갱신합니다:
  - 반응속도 대결 라운드 탭 기록:
    `updateDoc(doc(db, 'gameRooms', roomId), { [`gameState.rounds.${r}.taps.${uid}`]: { elapsedMs, falseStart, tappedAt } })`
  - 라이어 게임 지목 투표 기록:
    `updateDoc(doc(db, 'gameRooms', roomId), { [`gameState.votes.${uid}`]: targetUid })`
- 동일한 원리로 `meetings`/`privateMeetings`의 앨범 추가·삭제는 기존과 동일하게 `runTransaction`을 유지해 동시 업로드를 보호합니다.

### 4. Atomic Batch Settlement for Meetings (`writeBatch`)
- Healing78 모임 마감 및 점수 정산(`settleMeetingWithScores`) 실행 시 단일 원자적 배치(`writeBatch`)로 처리합니다:
  1. `meetings/{meetingId}`의 `status`를 `'settled'`로 변경하고 `confirmedParticipants`와 `memberScoreSnapshots`를 확정합니다.
  2. `scoreEnabled !== false`인 정식 Healing78 모임에 한해 실참석 회원의 `attendanceCount`, `baseScore`, `expeditionScore`, `totalScore`, `monthlyScore`를 가산하고 `scoreLogs/{logId}`를 기록합니다.
  3. 사적 공간/독립 모임(`privateMeetings`)과 `scoreEnabled: false` Healing78 비밀벙은 회비 정산 및 상태 `'settled'` 마감만 처리하며 Healing78 `members`/`scoreLogs`는 변경하지 않습니다.

### 5. Spark-Plan Compatible Firestore Security Rules (`firestore.rules`)
본 시스템은 무료 Spark 플랜 호환 하이브리드 카카오 인증(클라이언트 카카오 UID 세션 + 선택적 Firebase Auth Custom Token)을 지원하므로, `firestore.rules`는 `request.auth` 강제 차단에 의존하지 않고 **문서 스키마 무결성, 필드 길이 제한, 페이로드 가드, 불변성 규칙**을 DB 레벨에서 검증합니다.

- **기존 컬렉션 규칙 (유지):**
  - `members/{uid}`: 공개 읽기, 생성/수정/삭제 허용 (온보딩·관리자·서브폰 병합 지원).
  - `meetings/{meetingId}`: 공개 읽기, `isValidString(request.resource.data.title, 100)` 검증 후 생성/수정, 삭제 허용.
  - `scoreLogs/{logId}`, `loginLogs/{logId}`: 읽기/쓰기 허용.
  - `settings/{docId}`: 읽기/수정 허용, `create, delete` 차단.
- **신규 8개 컬렉션 규칙 (추가):**
  1. `users/{uid}`: 읽기 허용; 생성/수정 시 `displayName` 문자열 1~20자(`isValidString(data.displayName, 20)`) 및 `uid` 일치 검증.
  2. `spaces/{spaceId}`: 읽기 허용; 생성/수정 시 `name` 문자열 1~40자, `ownerUid` 문자열 필수, `memberUids`·`adminUids` 리스트 타입 검증.
  3. `privateMeetings/{meetingId}`: 읽기 허용; 생성/수정 시 `title` 1~100자 및 `scope in ['space', 'standalone']` 검증.
  4. `posts/{postId}`: 읽기 허용; 생성/수정 시 `content` 문자열 500자 이하(`data.content is string && data.content.size() <= 500`), `media` 리스트 최대 4개(`!(data.media is list) || data.media.size() <= 4`), `scope in ['healing78', 'space']` 검증.
  5. `communityAlbums/{mediaId}`: 읽기 허용; 생성/수정 시 `scope in ['healing78', 'space']`, `uploaderUid` 필수 문자열 검증.
  6. `gameRooms/{roomId}`: 읽기 허용; 생성/수정 시 `gameId` 문자열 필수, `mode in ['solo', 'team']`, `status in ['waiting', 'playing', 'finished']` 검증.
  7. `gameMatches/{matchId}`: 읽기 허용; **불변성(Immutability) 강제** — `allow create` 시 `gameId`, `mode`, `participants` 리스트 검증, **`allow update, delete: if false`**로 결과 위변조 원천 차단.
  8. `activityEvents/{eventId}`: 읽기·삭제 허용; 생성/수정 시 `spaceId`, `eventType`, `actorUid`가 모두 문자열인지 검증.

### 6. Step-by-Step Firebase Console Setup Guide
1. [Firebase Console](https://console.firebase.google.com/) 접속 후 프로젝트 생성 (`asia-northeast3 (Seoul)` 리전 권장).
2. **Firestore Database 활성화:** `[모든 제품] → [Firestore Database] → [데이터베이스 만들기]` 완료 후 `[규칙(Rules)]` 탭에 프로젝트의 `firestore.rules` 배포(`npm run deploy:rules`).
3. **웹 앱 등록 및 `.env` 설정:** `[프로젝트 설정] → [내 앱(웹)]`에서 `firebaseConfig` 복사 후 `.env`에 `VITE_FIREBASE_*` 입력 및 `npm run dev` 재시작.

## Data Schema & API

### Legacy Firestore Collections (Preserved)
- `members/{uid}`: Healing78 정회원 프로필, `role`, `attendanceCount`, 점수, `subUids`, `aliases`, `unlockedAlbums`, `approvalStatus`, 선택적 생일 필드(`birthMonth?`, `birthDay?`, `birthdayCalendar?: 'solar' | 'lunar'`, `birthdayIsLeapMonth?`, `birthdayPublic?`).
- `meetings/{meetingId}`: Healing78 모임 정보, 차수(`rounds`), 정산·선입금·귀가, 앨범, 선택적 비밀벙 필드(`visibility?: 'public' | 'secret'`, `inviteToken?`, `allowedUids?`, `scoreEnabled?`).
- `scoreLogs/{logId}`: Healing78 회원별 점수 가감 상세 이력.
- `settings/community`: Healing78 공지사항, `superAdminUids`, `regionAliases`, `googleDriveBridgeUrl`.
- `loginLogs/{logId}`: 카카오 로그인 접속 일시 및 누적 횟수 로그.

### Newly Isolated Firestore Collections (8 Collections)

#### 1. `users/{uid}` (Global Kakao Users)
```javascript
{
  uid: "kakao:381920391",      // string (문서 ID와 동일)
  displayName: "민수",          // string (1~20자 자유 닉네임)
  photoUrl: "",                // string (선택)
  joinedSpaceIds: ["spc_1"],   // string[] (참여 사적 공간 ID 캐시)
  isHealing78Member: false,    // boolean (Healing78 멤버십 힌트)
  lastLoginAt: "2026-12-09T...",
  createdAt: "2026-12-09T...",
  updatedAt: "2026-12-09T..."
}
```

#### 2. `spaces/{spaceId}` (Private Spaces)
```javascript
{
  id: "spc_ab12cd34",          // string (문서 ID와 동일)
  name: "판교 러닝 크루",        // string (1~40자)
  description: "주 2회 탄천 러닝", // string (최대 200자)
  category: "sports",          // string ('social' | 'game' | 'sports' | 'food' | 'hobby' | 'etc')
  visibility: "public",        // 'private' (기본값) | 'public' (단일 필드 where 공개 조회 대상)
  joinPolicy: "approval",      // 'open' (바로 가입) | 'approval' (방장 승인제)
  joinRequests: {},            // { [uid]: { uid, displayName, message, requestedAt } }
  inviteToken: "inv_9f8e7d6c", // string (재발급 가능)
  ownerUid: "kakao:1001",      // string (최초 개설자)
  adminUids: ["kakao:1001"],   // string[]
  memberUids: ["kakao:1001"],  // string[] (array-contains 쿼리 대상)
  memberProfiles: {            // map ({ [uid]: { displayName, role, joinedAt } })
    "kakao:1001": { displayName: "카일", role: "owner", joinedAt: "..." }
  },
  settings: {
    allowMemberPost: true,
    allowMemberMeeting: true,
    scoreEnabled: false
  },
  createdAt: "...",
  updatedAt: "..."
}
```

#### 3. `privateMeetings/{meetingId}` (Space & Standalone Meetings)
```javascript
{
  id: "pm_261209_x1y2",
  scope: "space",              // 'space' | 'standalone'
  spaceId: "spc_ab12cd34",     // string | null (standalone이면 null)
  title: "금요일 탄천 야간 러닝",
  dateOnly: "2026-12-11",
  startTime: "20:00",
  endDateOnly: "2026-12-11",
  endTime: "22:30",
  allDay: false,
  location: "서울·경기",
  placeDetail: "서현역 4번 출구",
  description: "",
  hostUid: "kakao:1001",
  treasurerUid: "kakao:1001",
  inviteToken: "pmt_1a2b3c",
  allowedUids: ["kakao:1001"], // string[] (array-contains 쿼리 대상)
  applicants: ["kakao:1001"],  // string[] (array-contains 쿼리 대상)
  confirmedParticipants: [],
  guests: [],                  // [{ guestId, name, inviterUid, paymentStatus }]
  rounds: [],                  // 다차수 정산 배열
  sponsorships: [],
  manualAmounts: {},
  paymentStatuses: {},
  advanceDepositAmount: 0,
  advanceDepositStatuses: {},
  safeReturns: {},
  settlementNotes: {},
  loungeVisitors: [],
  loungeStatus: null,
  loungeChat: [],
  album: [],
  status: "open",              // 'open' | 'settled'
  createdAt: "...",
  updatedAt: "..."
}
```

#### 4. `posts/{postId}` (Community Twitter Feed)
```javascript
{
  id: "post_261209_9a8b",
  scope: "healing78",          // 'healing78' | 'space'
  spaceId: null,               // string | null (scope === 'space'일 때 공간 ID)
  authorUid: "kakao:1001",
  authorName: "카일",
  postKind: "birthday",        // 선택 ('birthday'일 때 authorUid: "system:birthday", id: "bday_{YYYY}_{uid}")
  birthdayTargetUid: "kakao:1009", // 선택 (생일자 UID)
  birthdayYear: 2026,          // 선택
  birthdayDateOnly: "2026-08-04", // 선택 (양력 환산 일자)
  content: "오늘 한강 번개 즐거웠습니다 #한강 #번개", // 최대 500자
  media: [                     // 최대 4개 (답글은 최대 1개)
    { id: "m_1", dataUrl: "...", thumbUrl: "...", driveUrl: "", width: 960, height: 720 }
  ],
  hashtags: ["한강", "번개"],   // 본문에서 자동 추출 정규화된 태그 목록
  attachedMeeting: {           // 선택 모임 첨부 카드
    id: "26110701",
    scope: "healing78",
    spaceId: null,
    title: "수원 번개",
    dateOnly: "2026-11-07",
    startTime: "19:00",
    placeDetail: "인계동"
  },
  repostOf: null,              // { postId, authorUid, authorName, content, spaceId } | null
  isQuote: false,              // 인용 리포스트 여부
  replyToPostId: null,         // 답글인 경우 부모 postId
  replyCount: 0,
  repostCount: 0,
  likes: [],                   // string[] (공감 UID)
  isPinned: false,
  pinnedAt: null,
  pinnedByUid: null,
  createdAt: "...",
  updatedAt: "..."
}
```

#### 5. `communityAlbums/{mediaId}` (Direct Album Media)
```javascript
{
  id: "alb_261209_c3d4",
  scope: "space",              // 'healing78' | 'space'
  spaceId: "spc_ab12cd34",     // string | null
  uploaderUid: "kakao:1001",
  uploaderName: "카일",
  caption: "정기 라운딩 단체사진",
  dataUrl: "...",
  thumbUrl: "...",
  driveFileId: "",
  driveViewUrl: "",
  driveDownloadUrl: "",
  mimeType: "image/jpeg",
  width: 960,
  height: 720,
  likes: [],
  createdAt: "..."
}
```

#### 6. `gameRooms/{roomId}` (Real-Time Shared Game Rooms)
```javascript
{
  id: "gm_261209_e5f6",
  gameId: "reaction-duel",     // GameRegistry 플러그인 ID
  title: "1차 순발력 내기",
  hostUid: "kakao:1001",
  scope: "healing78",          // 'healing78' | 'space' | 'standalone'
  spaceId: null,               // string | null
  meetingId: "26110701",       // string | null (벙대기실 연동 시 모임 ID)
  mode: "team",                // 'solo' | 'team'
  status: "playing",           // 'waiting' | 'playing' | 'finished'
  inviteToken: "gmr_7788",
  players: [
    { uid: "kakao:1001", displayName: "카일", teamId: "team_1", isGuest: false, joinedAt: "..." }
  ],
  teams: [                     // teamId 및 비적색 6색 팔레트 키
    { id: "team_1", name: "1팀", colorKey: "blue" },
    { id: "team_2", name: "2팀", colorKey: "emerald" }
  ],
  settings: { totalRounds: 3 },
  gameState: {                 // 플러그인별 동적 상태 (점 표기법으로 부분 갱신)
    currentRound: 1,
    rounds: {
      "1": {
        status: "active",
        taps: {
          "kakao:1001": { elapsedMs: 248, falseStart: false, tappedAt: "..." }
        }
      }
    }
  },
  createdAt: "...",
  updatedAt: "..."
}
```

#### 7. `gameMatches/{matchId}` (Immutable Game Match Logs - SSOT)
```javascript
{
  id: "mat_261209_g7h8",
  roomId: "gm_261209_e5f6",
  gameId: "reaction-duel",
  gameName: "순발력 반응 대결",
  scope: "healing78",          // 'healing78' | 'space' | 'standalone'
  spaceId: null,
  meetingId: "26110701",
  mode: "team",                // 'solo' | 'team'
  winningTeamId: "team_1",     // string | null (solo일 때 null)
  participants: [
    {
      uid: "kakao:1001",
      displayName: "카일",
      teamId: "team_1",
      rank: 1,
      gameScore: 248,
      pointsAwarded: 4         // 승리 팀 +3 + 참가 +1 = 4점
    }
  ],
  summaryText: "🎮 순발력 반응 대결 결과: 1팀 승리! (카일 +4점)",
  finishedAt: "...",
  createdByUid: "kakao:1001"
}
```

#### 8. `activityEvents/{eventId}` (Unified Activity Event Log)
```javascript
{
  id: "evt_...",
  spaceId: "healing78",        // 'healing78' | spaceId | 'standalone'
  visibility: "public",        // 'public' | 'secret'
  allowedUids: [],             // 비밀벙·독립 모임 접근 허용 UID 목록
  eventType: "meeting_settled", // 'meeting_created' | 'lounge_opened' | 'golden_bell' | 'meeting_settled' | 'profile_updated' | 'member_approved' | 'member_role_changed' | 'notice_created' | 'space_member_joined' | 'album_unlocked'
  category: "media",           // 'media' | 'games' | 'news'
  actorUid: "kakao:1001",
  actorName: "카일",
  title: "수원 모임",
  summary: "수원 모임 정산이 마감되었습니다 (8명 참석).",
  target: {
    kind: "lounge",            // 'meeting' | 'lounge' | 'album' | 'game' | 'space' | 'member' | 'notice'
    scopeKind: "healing78",    // 'healing78' | 'space' | 'standalone'
    spaceId: "healing78",
    meetingId: "26110701",
    loungeTab: "settlement"
  },
  createdAt: "2026-12-11T..."
}
```
- **단일 필드 쿼리 및 폴백:** `spaceId in [...]` (10개 단위 청크) 및 독립 모임용 `allowedUids array-contains <uid>` 쿼리를 병합 구독하며, 오프라인·미설정 환경에서는 `LocalStorage`(`heal_v2_activity_events`) 폴백을 사용합니다.
- **프라이버시 제외 원칙:** `bankAccount`, `legalName`, `paymentStatuses`, `safeReturns`, 좋아요·게임 개별 탭·참석 취소·관리자 반려/제명 이력은 절대 기록하지 않습니다.
- **Firestore 규칙 (`firestore.rules` #13):** 읽기·삭제 허용, 생성·수정 시 `spaceId`, `eventType`, `actorUid`가 문자열인지 검증합니다.

### Key Service Modules
- `src/services/communityService.js`: Healing78 핵심 서비스(`checkIsHealing78Member` 단건 `getDoc`, `subscribeCommunityData` 지연 구독, 정산·회원 관리).
- `src/services/spaceService.js`: `users`, `spaces`, `privateMeetings` CRUD, 10개 단위 `in` 청크 쿼리, 단일 필드 `visibility === 'public'` 공개 모임 구독·승인제 가입 및 LocalStorage 폴백.
- `src/services/feedAlbumService.js`: `posts`, `communityAlbums` CRUD, 850KB 페이로드 가드, 3대 원천 통합 앨범 집계.
- `src/services/gameService.js`: `gameRooms` 점 표기법 동시성 업데이트, `gameMatches` 불변 기록 생성 및 랭킹 집계.
- `src/services/activityService.js`: `activityEvents` 병합 실시간 구독(`subscribeActivityEventsForSpaces`) 및 실패 비차단 경량 이벤트 기록(`logActivityEvent`).

## Edge Cases & Validation
- **환경변수 누락 시 안전한 폴백:** `.env` 파일이 없거나 일부 키가 비어 있어도 앱이 크래시되지 않고 기존 `heal_community_v2_*` 및 신규 `heal_v2_*` `LocalStorage` 영구 저장 모드로 자동 전환됩니다.
- **Firestore 1MB 문서 한도 보호 (850KB Payload Guard):** `posts` 및 `communityAlbums` 저장 시 직렬화된 문서 크기가 850KB를 초과하면 저장을 차단하고 Google Drive GAS 브릿지 업로드 또는 사진 수량/용량 축소를 유도합니다.
- **10개 초과 가입 공간 `in` 쿼리 안전성:** 사용자가 11개 이상의 `spaces`에 가입한 경우에도 `spaceIds`를 10개씩 청크 분할해 쿼리하므로 Firestore `in` 10개(또는 30개) 제한 에러를 방지합니다.
- **중복 정산 및 중복 매치 기록 방지:** `settleMeetingWithScores`는 이미 `'settled'`인 모임을 차단하며, 게임 종료 시 `gameRooms.status`가 `'finished'`이면 `gameMatches` 중복 생성을 방지합니다.

## Test Scenarios
1. **외부 사용자 Lazy Subscription 격리 검증:**
   - Healing78 미가입 UID 로그인 시 `checkIsHealing78Member` 단건 `getDoc` 결과 `false`를 반환하고 `members`·`meetings` 컬렉션 리스너가 생성되지 않는지 확인.
2. **복합 색인 없는 단일 필드 쿼리 동작 검증:**
   - 에뮬레이터 또는 실제 Firestore 환경에서 `spaces`, `privateMeetings`, `posts`, `communityAlbums`, `gameRooms`, `gameMatches` 조회 시 복합 색인 생성 에러 없이 정상 조회 및 JS 정렬되는지 확인.
3. **게임방 점 표기법 동시성 갱신 및 매치 불변성 검증:**
   - 두 기기에서 동시에 `gameState.rounds.1.taps.{uid}` 업데이트 시 서로의 탭 기록이 덮어쓰기되지 않고 보존되는지, 종료 후 `gameMatches/{matchId}` 수정·삭제 시도가 `firestore.rules`에 의해 거부되는지 확인.
4. **LocalStorage 폴백 영속성 검증:**
   - `.env` 미설정 상태에서 `heal_v2_*` 키에 저장된 사적 공간, 독립 모임, 피드 글, 앨범 사진, 게임 매치 기록이 브라우저 새로고침(`F5`) 후에도 유지되는지 확인.
