# Multi-Community, Private Spaces & Flexible Meetings Specification

## Overview
본 문서는 Healing78 단일 커뮤니티 관리 시스템으로 출발한 Heal 플랫폼을 확장하여, **물리적 컬렉션 격리 기반의 복수 사적 공간(Private Spaces)**, **커뮤니티 소속 없는 일회성 독립 번개(Standalone Meetings)**, **Healing78 내 비밀벙(Secret Meetings)**, 그리고 **승인 대기 없는 1단계 외부 카카오 온보딩(Zero-Friction Onboarding)**까지 아우르는 확정 아키텍처를 정의합니다.

핵심 원칙은 **기존 Healing78 원천 데이터(`members` 281명, `meetings` 856건, `scoreLogs`, `settings/community`)를 이관(Migration) 없이 100% 원형 보존**하면서, 신규 확장 엔티티(`users`, `spaces`, `privateMeetings`)를 물리적으로 분리하고 Healing78 지연 구독(`checkIsHealing78Member`)을 적용해 외부 사용자가 Healing78의 대용량 데이터를 다운로드하지 않도록 격리하는 것입니다.

## Business Rules & Logic

### 1. Physical Collection Isolation vs Legacy Healing78 Preservation
* **물리적 컬렉션 분리 원칙:**
  - 사적 공간(`spaces`) 및 사적/독립 모임(`privateMeetings`)을 기존 Healing78 `meetings` 컬렉션에 혼합 저장하지 않습니다.
  - Healing78의 `members`, `meetings`, `scoreLogs`, `settings/community` 컬렉션은 **무이관 보존**되며, 기존 Healing78 규칙(한글 1~3자 유일 실명, 7대 권역 원정 점수, `YYMMDD01` 채번, 벙대기실·정산)은 기존 그대로 동작합니다.
* **Healing78 `meetings` 컬렉션의 최소 하위 호환 확장:**
  - 기존 Healing78 `meetings` 문서는 변경하지 않으며, Healing78 정회원이 새로 개설하는 **비밀벙(Secret Meeting)**에 한해서만 다음 선택적(Optional) 하위 호환 필드를 추가합니다:
    - `visibility?: 'public' | 'secret'` (미지정 시 기존 모든 856건 모임은 `'public'`으로 간주)
    - `inviteToken?: string` (비밀벙 초대 링크 검증 토큰)
    - `allowedUids?: string[]` (초대 링크로 입장했거나 지정된 열람 허용 UID 목록)
    - `scoreEnabled?: boolean` (비밀벙 개설 시 기본 `false`로 설정하여 비공개 친목 벙의 랭킹/점수 합산 여부를 제어; 미지정 기존 모임은 기존 공식/자율 규칙 유지)
* **Healing78 비밀벙 가시성 및 접근 규칙:**
  - `visibility === 'secret'`인 Healing78 모임은 전체 일정 목록 및 통합 피드에서 일반 미초대 회원에게 노출되지 않습니다.
  - `hostUid`, `treasurerUid`, `applicants`, `confirmedParticipants`, `allowedUids` 포함자, 운영진(`Leader`/`Deputy`), 또는 유효한 `?invite=<inviteToken>` 파라미터를 보유한 진입자에게만 상세 화면과 참석 버튼이 열립니다. (링크 진입 시 `allowedUids`에 자동 등록 가능).

### 2. Zero-Friction External Kakao Onboarding & Pending Applicant Access
* **1단계 외부 카카오 온보딩 (Zero-Friction Flow):**
  - Healing78 커뮤니티 정회원이 아닌 외부 사용자(사적 공간 초대 수락자, 일회성 번개 참여자, 신규 개설자)가 카카오 로그인 시 `PendingApprovalPage`나 지역/결혼여부/성별/한글 1~3자 입력을 강제하지 않습니다.
  - **진입 절차:** `[카카오 로그인]` → `users/{uid}` 미존재 시 **1단계 자유 닉네임(`displayName`, 1~20자, 한글/영문/숫자/특수문자 자유 입력, 동명이인 허용)** 입력(기본값은 카카오톡 프로필 닉네임) → 즉시 저장 후 목적지 경로(초대된 `/s/:spaceId`, `/p/:id`, `/games/:roomId` 또는 `/my` 허브)로 **즉시 입장**합니다.
* **Healing78 가입 신청자 및 승인 대기자(`approvalStatus === 'pending'`) 예외 허용:**
  - Healing78 정회원 가입 신청을 제출해 `members/{uid}.approvalStatus === 'pending'` 상태인 사용자라도, 플랫폼 전체가 차단되지 않고 **본인의 `/my` 허브, 자신이 개설하거나 초대받은 사적 공간(`/s/:spaceId`, `/s/:spaceId/join?invite=...`), 일회성 모임(`/p/:id`), 공유 게임방(`/games/:roomId`)을 자유롭게 열람하고 활동**할 수 있습니다.
  - 단, Healing78 전용 경로(`/`, `/meetings`, `/friends`, `/ranking`, `/albums`의 힐링78 범위, `/admin`, `/master`)에 대해서는 기존 Healing78 승인 게이트웨이(`PendingApprovalPage`)가 유지됩니다.
  - 외부 온보딩만 완료한 사용자가 추후 Healing78 정회원 가입을 원할 때는 Healing78 전용 가입 경로(`/login?target=healing78` 또는 공간 전환기 내 Healing78 가입 신청)를 통해 기존 Healing78 온보딩 폼을 별도로 제출할 수 있습니다.

### 3. Healing78 Lazy Subscription (`checkIsHealing78Member`)
* **도입 목적:** 외부 사용자나 사적 공간 전용 회원이 접속할 때마다 Healing78의 856개 모임과 281명 회원 전체를 구독하면 불필요한 Firestore Read 비용과 초기 로딩 지연이 발생합니다.
* **단건 조회 판별 (`checkIsHealing78Member(uid)`):**
  1. 카카오 인증 또는 로컬 세션 복원 시 먼저 전역 `users/{uid}` 문서 및 본인이 속한 `spaces` (`memberUids array-contains uid`), `privateMeetings`만 경량 조회합니다.
  2. Healing78 멤버십 여부는 `users/{uid}.isHealing78Member` 캐시 또는 `members/{uid}` **단건 `getDoc`**(및 필요 시 `subUids array-contains uid` 단건 쿼리)을 통해 확인합니다.
  3. Healing78 정회원(또는 `pending` 신청자, 혹은 유효한 Healing78 초대 링크 접근)으로 확인된 경우에만 `members`, `meetings`, `scoreLogs`, `settings/community` 실시간 리스너를 **지연 구독(Lazy Subscription)**합니다.
  4. 일반 외부 사용자에게는 Healing78 컬렉션 리스너를 일절 연결하지 않습니다.

### 4. Private Spaces (`/s/:spaceId`) & Standalone Meetings (`/p/:id`)
* **사적 공간 (`spaces/{spaceId}`):**
  - 누구든지 `[+ 새 모임]`으로 동창회·회사팀·러닝크루·취미모임 등의 독립 공간을 생성할 수 있으며, 생성자가 자동으로 `ownerUid` 및 `adminUids`가 됩니다. 개설 시 및 공간 설정(`/s/:spaceId/settings`)에서 **카테고리(`category`)**, **공개 범위(`visibility`: `'private'` 초대 전용 vs `'public'` 모임 발견 노출)**, **가입 방식(`joinPolicy`: `'open'` 바로 가입 vs `'approval'` 방장 승인제)**을 설정할 수 있습니다.
  - 각 공간은 **독립된 공간 전용 홈(`/s/:spaceId`)**을 가지며, 자체 탭(`[홈 | 일정 | 앨범 | 게임 | 친구 | 운영/설정]`)과 공간명 브랜딩으로 동작합니다(Healing78 로고 및 `.rose-only` 장식 완전 비표시).
  - 공개 모임(`visibility === 'public'`)은 홈 `모임` 탭의 `모임 발견` 목록에 노출되어 `바로 가입`(`joinPublicSpace`) 또는 `가입 신청`(`requestJoinPublicSpace` → 방장·운영진 승인 `approveSpaceJoinRequest`/반려 `rejectSpaceJoinRequest`)이 가능하며, 비공개 모임은 초대 링크(`/s/:spaceId/join?invite=<inviteToken>`)를 통해서만 가입합니다. 공간 관리자(`ownerUid`, `adminUids`)는 `/s/:spaceId/settings`에서 가입 요청 승인·반려, 공개·가입 방식 변경, 초대 토큰 재발급, 멤버 내보내기, 관리자 임명, 모임명/소개 수정을 관리합니다.
  - 공간 내 모임은 `privateMeetings` 컬렉션(`scope: 'space'`, `spaceId`)에 저장되며, 기존 벙대기실 5탭(대화·장소·정산·귀가·앨범)과 동일한 기능을 공간 멤버 대상으로 제공합니다.
* **일회성 독립 번개 (`privateMeetings/{meetingId}`, `scope: 'standalone'`):**
  - 별도 공간 생성이나 커뮤니티 가입 없이 `[+ 일회성 모임]`으로 즉시 생성할 수 있습니다 (`spaceId: null`, `scope: 'standalone'`).
  - 생성 즉시 초대 링크(`/p/:id?invite=<inviteToken>`)가 발급되며, 링크로 진입한 지인들은 카카오 1초 로그인 + 자유 닉네임(1~20자)만으로 바로 참석·1/N 차수별 정산·선입금·안심귀가·게임방 연동을 이용할 수 있습니다.
  - 독립 번개 및 사적 공간 모임에서도 게스트(+1 지인) 추가 및 차수별 정산 분배가 동일하게 지원됩니다.

### 5. Dedicated URL Routing Matrix
신규 확장 플랫폼은 아래 URL 경로 체계를 지원합니다 (`src/core/routeMeta.js`).

| 경로 패턴 | 대상 문맥 | 설명 |
| :--- | :--- | :--- |
| `/my` | 통합/외부 허브 | 내 참여 공간, 내 사적/일회성 모임 목록 허브 |
| `/s/:spaceId` | 사적 공간 | 개별 사적 공간 전용 홈 (공간 공지, 대기실, 예정 일정, 공간 피드) |
| `/s/:spaceId/join?invite=...` | 사적 공간 | 초대 토큰 검증 후 공간 즉시 가입 진입 |
| `/s/:spaceId/meetings/:id` | 사적 공간 | 사적 공간 소속 모임 상세 화면 |
| `/s/:spaceId/meetings/:id/lounge` | 사적 공간 | 사적 공간 소속 모임 벙대기실(5탭) |
| `/s/:spaceId/albums` | 사적 공간 | 해당 공간 전용 통합 앨범 탭 |
| `/s/:spaceId/games` | 사적 공간 | 해당 공간 전용 게임 로비 및 공간 게임 랭킹 |
| `/s/:spaceId/friends` | 사적 공간 | 해당 공간 참여 멤버 목록 |
| `/s/:spaceId/settings` | 사적 공간 | 공간 관리자 설정 및 초대 토큰 관리 |
| `/p/:id?invite=...` | 독립/사적 모임 | 일회성 독립 번개(또는 사적 모임) 직접 상세 진입 |
| `/p/:id/lounge?invite=...` | 독립/사적 모임 | 일회성 독립 번개 벙대기실 직접 진입 |
| `/meetings/:id?invite=...` | Healing78 | Healing78 공식/자율/비밀벙(`invite` 토큰 검증) 상세 진입 |
| `/albums` | 통합/Healing78 | Healing78 또는 외부 허브 전용 통합 앨범 탭 |
| `/games/:roomId` | 공용 게임방 | 실시간 공유 게임 로비 및 플레이 화면 |

## Data Schema & API

### Summary of Core Entities (`users`, `spaces`, `privateMeetings`, `meetings` Patch)
전체 7개 신규 컬렉션 및 보안 규칙 상세 스키마는 `docs/specs/features/firebase-integration.md`에 정의합니다.

```javascript
// 1. users/{uid} - 전역 카카오 사용자
{
  uid: "kakao:5166442426",
  displayName: "카일",          // 1~20자 자유 닉네임 (외부 온보딩 단일 필수값)
  photoUrl: "",
  joinedSpaceIds: ["spc_golf01"],
  isHealing78Member: true,     // Lazy Subscription 캐시 힌트
  createdAt: "2026-12-09T04:00:00Z",
  updatedAt: "2026-12-09T04:00:00Z"
}

// 2. spaces/{spaceId} - 사적 커뮤니티/크루
{
  id: "spc_golf01",
  name: "주말 라운딩 크루",
  description: "월 1회 정기 라운딩 및 친목 모임",
  category: "sports",
  visibility: "public",        // 'private' | 'public'
  joinPolicy: "approval",      // 'open' | 'approval'
  joinRequests: {},
  inviteToken: "inv_9a8b7c6d",
  ownerUid: "kakao:5166442426",
  adminUids: ["kakao:5166442426"],
  memberUids: ["kakao:5166442426", "kakao:9001"],
  memberProfiles: {
    "kakao:5166442426": { displayName: "카일", role: "owner", joinedAt: "..." }
  },
  settings: {
    allowMemberPost: true,
    allowMemberMeeting: true,
    scoreEnabled: false
  },
  createdAt: "...",
  updatedAt: "..."
}

// 3. privateMeetings/{meetingId} - 사적 공간 모임 & 일회성 독립 번개
{
  id: "pm_261209_a1b2",
  scope: "standalone",         // 'space' | 'standalone'
  spaceId: null,               // scope === 'space'일 때만 spaces/{spaceId} 지정
  title: "금요일 판교 급번개",
  dateOnly: "2026-12-11",
  startTime: "19:30",
  location: "서울·경기",
  placeDetail: "판교역 1번 출구",
  hostUid: "kakao:9001",
  treasurerUid: "kakao:9001",
  inviteToken: "pmt_4f3e2d",
  allowedUids: ["kakao:9001"],
  applicants: ["kakao:9001"],
  confirmedParticipants: [],
  guests: [],                  // 정산 포함 게스트 목록
  rounds: [],                  // 다차수 정산 (1차, 2차...)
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

// 4. meetings/{meetingId} (Healing78 기존 컬렉션 - 비밀벙 생성 시에만 선택 필드 추가)
{
  visibility: "secret",        // 'public' | 'secret' (미지정 기존 문서는 'public')
  inviteToken: "sec_x9y8z7",
  allowedUids: ["kakao:5166442426"],
  scoreEnabled: false          // 비밀벙은 기본 점수 미반영(false)
}
```

### Key Service Interfaces (`src/services/spaceService.js`, `src/services/communityService.js`)
- `checkIsHealing78Member(uid)`: `members/{uid}` 단건 `getDoc` 및 서브폰 여부를 검사해 Healing78 지연 구독 개시 여부를 반환.
- `registerExternalUser(uid, displayName, photoUrl)`: 승인 게이트 없이 `users/{uid}`를 즉시 생성/갱신.
- `createSpace(ownerUser, input)` / `joinSpaceByInvite(spaceId, inviteToken, user)` / `regenerateSpaceInvite(spaceId)` / `updateSpaceSettings(spaceId, patch)`.
- `createPrivateMeeting(hostUser, input)` / `joinPrivateMeetingByInvite(meetingId, inviteToken, user)`: `space` 및 `standalone` 모임 생성·초대 입장·정산 처리.

## Edge Cases & Validation
- **외부 사용자 Healing78 데이터 격리 검증:** `isHealing78Member === false`인 사용자가 `/my`, `/s/:spaceId`, `/p/:id`, `/games/:roomId`만 이용할 때 Healing78 `members` 및 `meetings` 컬렉션에 대한 Firestore 구독이 0회 발생해야 합니다.
- **잘못되거나 만료된 초대 토큰 처리:** `/s/:spaceId/join?invite=invalid` 또는 `/p/:id?invite=invalid` 접속 시 자동 가입을 차단하고, 유효한 초대 링크 확인 안내 및 `/my` 복귀 버튼만 인라인으로 표시합니다(`window.alert` 사용 금지).
- **`displayName` 길이 제한:** 외부 온보딩 닉네임은 공백 제거 후 최소 1자 ~ 최대 20자 이내여야 하며, 20자를 초과하면 저장을 차단합니다.
- **교차 스코프 ID 충돌 방지:** Healing78 모임 ID(`YYMMDD01`)와 사적/독립 모임 ID(`pm_...`)는 컬렉션과 라우트 프리픽스(`/meetings/...` vs `/p/...`, `/s/:spaceId/meetings/...`)가 모두 분리되어 충돌이 발생하지 않습니다.
- **비밀벙 무단 조회 차단:** Healing78 `visibility === 'secret'` 모임은 `applicants`, `allowedUids`, `hostUid`, `treasurerUid`, 운영진 외에는 목록·홈·검색·통계에서 필터링되며, `scoreEnabled === false`일 때 마감 시 `members.totalScore`와 `attendanceCount`가 증가하지 않습니다.

## Test Scenarios
1. **외부 신규 사용자 1단계 온보딩 및 격리 검증:**
   - Healing78 미가입 카카오 계정이 `/p/:id?invite=...` 초대 링크로 접속했을 때 `PendingApprovalPage` 없이 1~20자 `displayName` 입력만으로 즉시 모임 상세에 입장하는지 확인.
   - 이 과정에서 Healing78 `members`(281명) 및 `meetings`(856건) 컬렉션이 다운로드/구독되지 않는지 확인.
2. **승인 대기 Healing78 신청자의 사적 공간 접근 검증:**
   - `members/{uid}.approvalStatus === 'pending'` 상태인 사용자가 Healing78 메인(`/`) 접근 시에는 대기 화면이 유지되지만, `/my` 및 초대받은 `/s/:spaceId`, `/p/:id` 접속 시에는 정상적으로 공간 홈과 일회성 모임에 참여 가능한지 확인.
3. **사적 공간 전용 브랜딩 및 Healing78 브랜딩 은닉 검증:**
   - `/s/:spaceId` 진입 시 하단 탭이 `[홈 | 일정 | 앨범 | 게임 | 친구 | 설정]` 6개로 전환되고 상단 타이틀이 공간명으로 표기되며 Healing78 로고 및 `.rose-only` 요소가 숨겨지는지 확인.
4. **Healing78 비밀벙 점수 격리 및 초대 입장 검증:**
   - `visibility: 'secret'`, `scoreEnabled: false`로 생성한 Healing78 모임이 일반 비초대 회원의 일정 목록에 미노출되고, 초대 링크로 입장해 마감 정산해도 참석자 회비 정산만 완료되며 벙점수는 변동되지 않는지 확인.
