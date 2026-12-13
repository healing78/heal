# Community Feed and Albums Specification

## Overview
Heal 플랫폼의 **커뮤니티 트위터 피드(`posts/{postId}`)**와 **3대 원천 통합 전용 앨범 탭(`/albums`, `/s/:spaceId/albums`)**의 기능 및 데이터 규격을 정의합니다.

두 기능은 Healing78 커뮤니티와 각 사적 공간(`/s/:spaceId`)의 공간 경계를 엄격히 준수하면서도, 기존 벙대기실 앨범 접근 제어(`canViewMeetingAlbum`), 랜덤박스 잠금(`RandomBoxQuestRegistry`), 구글 드라이브 브릿지(`googleDriveBridge.js`), 이미지 압축(`mediaCompressor.js`), 그리고 3종 테마 및 한국 문화 이름 빨간색 금지 규정을 완벽히 계승합니다.

## Business Rules & Logic

### 1. Community Twitter Feed (`posts/{postId}`)
- **노출 위치 및 스코프 격리:**
  - Healing78 정회원은 메인 홈(`/`) 피드에서 `scope === 'healing78'` 게시글(및 통합 허브 조건에 따른 공간 게시글)을 열람하며, 사적 공간 홈(`/s/:spaceId`)에서는 해당 공간(`scope === 'space'`, `spaceId`) 게시글만 독립적으로 열람합니다.
  - 공간 설정(`space.settings.allowMemberPost === false`)인 경우 해당 공간에서는 관리자(`ownerUid`, `adminUids`)만 글을 작성할 수 있습니다.
- **게시글 작성기 (Composer) 규격:**
  - **홈·사적 공간 플로팅 `+` 작성 진입 (`FloatingTweetComposer`):** 홈 `메세지` 탭과 사적 공간 홈에서는 상단 인라인 입력 바를 두지 않고, 화면 우측 하단 플로팅 `+` 버튼(FAB)으로 작성 진입점을 통일합니다. 클릭 시 상단 정렬 작성 모달(모바일 키보드 및 `@멘션` 팝업 가시성 확보, 미전송 초안 유지)이 열립니다.
  - **본문 길이:** 최대 **500자** (실시간 글자수 카운터 표시; 텍스트와 사진·모임 첨부가 모두 비어있으면 게시 불가).
  - **사진 첨부 (최대 4장):**
    - `src/utils/mediaCompressor.js`의 `compressImage(file, 960, 0.72)` 규격으로 리사이징(장변 최대 `960px`, 품질 `0.72`) 및 정사각 썸네일(`360px`) 생성.
    - **850KB 페이로드 가드:** Firestore 단일 문서 1MB 제한 초과를 방지하기 위해 전체 게시물 직렬화 크기(Base64 포함)가 **850KB**를 넘지 않도록 사전 검사하고 초과 시 업로드를 제한합니다.
    - 구글 드라이브 GAS 브릿지 URL(`getGoogleDriveBridgeUrl`)이 설정된 경우 `uploadMediaToGoogleDrive`로 원본/고화질 미디어를 드라이브에 저장하고 반환 URL을 `driveUrl`에 함께 보관합니다.
  - **해시태그 (`#hashtag`) 및 `@멘션` (개인 + 그룹 `@전체`·`@all`·`@참석자`):**
    - 본문 내 `#태그` 패턴(한글·영문·숫자·밑줄)을 정규식으로 자동 추출해 `hashtags: string[]`에 중복 없이 저장하며, `#태그` 칩 클릭 시 해당 해시태그가 포함된 게시글만 즉시 필터링해 상단에 `[#태그 ✕]` 칩을 노출합니다.
    - 홈·공간 `메세지`(글·인용·답글), 일정 상세 한줄 댓글, 벙대기실 실시간 대화 **4개 입력 위치 모두**에서 `@` 입력 시 공간 격리된 멤버·그룹(`@전체`, `@all`, 모임 내 `@참석자`) 자동완성 팝업(한글 초성 검색 포함)을 제공하며 `mentionUids: string[]` / `mentionGroups: string[]`를 저장합니다.
    - 본문 내 `@이름` 및 그룹 멘션은 한국 문화 빨간색 금기를 준수하여 모든 테마에서 `var(--color-text)`를 유지하고 나를 부른 멘션과 그룹 멘션은 테마별 비적색 강조 배경(`mono` 슬레이트 / `excel` 민트 / `rose` 소프트 라벤더)으로 표시합니다.
  - **모임 첨부 카드 (`attachedMeeting`):**
    - 작성자가 접근 권한을 가진 모임(Healing78 모임 또는 동일 공간 내 모임) 중 1건을 첨부할 수 있으며, 피드 카드 내 첨부 카드를 탭하면 해당 모임 상세 또는 벙대기실로 즉시 이동합니다.
- **동일 공간 전용 리포스트 및 인용 리포스트 (`canRepostAcrossSpaces`):**
  - 게시글 공유 확산을 지원하되, 폐쇄형 커뮤니티 및 사적 공간의 글이 타 공간으로 무단 유출되는 것을 방지하기 위해 **동일 스코프·동일 공간 내에서만 리포스트 및 인용 리포스트(Quote Repost)를 허용**합니다.
  - `canRepostAcrossSpaces(sourcePost, targetSpaceId)` 검증 규칙:
    - `sourcePost.spaceId`와 `targetSpaceId`가 모두 존재하고 정확히 일치(`sourcePost.spaceId === targetSpaceId`)할 때만 `true` 반환.
    - 교차 공간(예: `healing78` ↔ `space`, `space A` ↔ `space B`) 리포스트 시도는 UI 버튼 숨김 및 서비스/규칙 레벨에서 차단합니다.
  - 인용 리포스트는 원글 요약 카드(`repostOf`)와 함께 최대 500자의 인용 코멘트 및 해시태그를 작성할 수 있습니다.
- **답글 스레드 (Replies):**
  - 최상위 게시글 하단에서 답글 목록(`replyToPostId === post.id`)을 펼치고 작성할 수 있습니다.
  - 답글은 최대 **500자** 텍스트와 **최대 1장의 사진**(동일 `960px/0.72` 압축 및 850KB 가드 적용)을 첨부할 수 있습니다.
- **핀 고정 (`Pin / Unpin`) 및 삭제:**
  - 공간 관리자(Healing78 `Leader`/`Deputy`, 사적 공간 `ownerUid`/`adminUids`)는 공지성·인기 게시글을 타임라인 최상단에 고정(`isPinned: true`)하거나 고정 해제할 수 있습니다.
  - 작성자 본인 또는 공간 관리자는 `useArmedAction` **2단계 안전 탭**(`삭제` → 3초 내 `삭제 확인`)을 통해 확인창(`window.confirm`) 없이 게시글 및 답글을 삭제합니다.
- **공감 및 무한 스크롤:**
  - 하트 좋아요(`likes`) 토글 지원, `IntersectionObserver` 하단 센티넬 기반 점진적 무한 스크롤(초기 20건, +20건씩 확장).

### 2. Dedicated Album Tab (`/albums`, `/s/:spaceId/albums`)
- **서브 탭 구성 (3개 탭):**
  1. **`전체 사진`:** 접근 가능한 모든 미디어를 최신순 그리드로 통합 표시.
  2. **`모임별`:** 모임 단위로 그룹핑된 앨범 폴더 카드 목록(모임명, 날짜, 사진 수, 잠금 상태 배지). 카드 클릭 시 해당 모임 사진 목록 또는 랜덤박스 잠금 해제 패널 표시.
  3. **`내 사진`:** 로그인 사용자가 직접 업로드했거나(`uploaderUid` / `authorUid`), 본인이 참석·공감한 모임에 속한 사진만 선별 표시.
- **3대 원천 통합 집계 (`aggregateUnifiedAlbums`):**
  전용 앨범 탭은 별도 이중 업로드 없이 아래 3가지 원천 미디어를 단일 통합 뷰로 수집·정렬합니다:
  1. **모임 벙대기실 앨범:** `meetings[].album` (Healing78) 및 `privateMeetings[].album` (사적 공간/독립 모임)
  2. **커뮤니티 트위터 피드 사진:** `posts[].media` (최상위 게시글 및 답글에 첨부된 사진)
  3. **전용 앨범 직접 업로드:** `communityAlbums/{mediaId}` 컬렉션에 직접 올린 사진·영상
- **접근 제어 및 랜덤박스 잠금 보존 (`canViewMeetingAlbum`):**
  - 기존 모임 앨범 보안 규칙(`src/services/randomBoxRegistry.js`의 `canViewMeetingAlbum(user, meeting)`)을 100% 그대로 준수합니다.
  - 미참석자이면서 `unlockedAlbums`에 해제되지 않은 모임 사진은 **`전체 사진` 및 `내 사진` 그리드에서 완전히 제외**되며, `모임별` 탭에서도 사진 썸네일을 노출하지 않고 **`🔒 랜덤박스 잠금`** 카드만 표시해 기존 랜덤박스 퀘스트(성실 힐러 박스, 벙주와의 인연 박스, 벙주 시크릿 퀴즈 박스)를 풀어야 열람할 수 있도록 보호합니다.
  - Healing78 `visibility === 'secret'` 모임 및 타 사적 공간 모임 역시 접근 권한이 없는 사용자에게는 집계 대상에서 제외됩니다.
- **직접 업로드 (`communityAlbums/{mediaId}`):**
  - 모임에 속하지 않은 일상·풍경 사진도 전용 앨범 탭 상단 `[+ 사진 올리기]`를 통해 현재 문맥(`healing78` 또는 `spaceId`)의 `communityAlbums`에 직접 등록할 수 있습니다 (`960px/0.72` 압축 + 850KB 가드 + GAS 구글 드라이브 브릿지 연동).
- **풀스크린 라이트박스 (Fullscreen Lightbox):**
  - 그리드에서 사진 클릭 시 전체 화면 라이트박스를 엽니다:
    - **이전 / 다음 탐색 (`Prev / Next`):** 좌우 화살표 버튼 및 터치/키보드(`ArrowLeft`, `ArrowRight`, `Escape`) 탐색.
    - **좋아요 (`Like`):** 원천(모임 앨범 항목 / 피드 글 / 직접 업로드 미디어)의 `likes` 배열에 즉시 토글.
    - **캡션 및 메타 정보:** 캡션, 출처(모임명/게시글/직접 업로드), 업로더 이름(반드시 `var(--color-text)` 사용, 빨간색 금지), 업로드 일시 표시.
    - **원천 바로가기 (`Jump to Source`):** 해당 사진이 속한 모임 벙대기실 앨범 탭(`/meetings/:id/lounge`, `/s/:spaceId/meetings/:id/lounge`, `/p/:id/lounge`) 또는 원 트위터 게시글 위치로 즉시 이동.
    - **다운로드 (`Drive Download`):** `driveDownloadUrl` 또는 `driveViewUrl`이 있으면 구글 드라이브 원본 다운로드/열기, 없으면 압축 DataURL 파일 다운로드 실행.
    - **2단계 삭제 (`2-Tap Delete`):** 업로더 본인 또는 공간 관리자에게만 노출되며 `useArmedAction` 2단계 탭으로 안전하게 삭제.
- **무한 스크롤:** 그리드 렌더링 시 `IntersectionObserver` 센티넬을 통해 초기 24~30장만 마운트하고 스크롤 시 +24장씩 점진 확장합니다.

### 3. Unified Activity & Message Stream (`messageStreamAggregator.js`, `mentionRules.js`)
- **홈/공간 통합 메세지 타임라인 및 `@나` 멘션함:**
  - `HomePage`의 `메세지` 탭과 `PrivateSpacePage`의 `메세지` 탭은 일반 게시글(`posts`)뿐만 아니라 커뮤니티 내 주요 이벤트를 단일 최신순 타임라인(`buildUnifiedMessageStream`)으로 통합 표시합니다.
  - 상단 1줄 카테고리 필터 바 **`[전체 | @나 | 글 | 대화·댓글 | 모임·사진 | 게임·소식]`** 으로 관심 영역과 나를 부른 멘션만 즉시 걸러낼 수 있습니다.
  - **`@나` 멘션함 & 읽음 동기화 (`buildUserMentionsInbox`):**
    - 게시글, 게시글 답글, 일정 댓글, 벙대기실 개별 대화(15분 묶음과 무관하게 누락 없이 검사)에서 본인 UID(서브폰 `subUids` 포함) 또는 스코프 내 그룹(`@전체`, `@all`, 모임 내 `@참석자`)을 언급한 모든 항목을 최신순 수집합니다.
    - `lastMentionSeenAt`(`users/{uid}`·`members/{uid}` + `localStorage`)을 기준으로 읽지 않은 멘션 건수를 계산해 모바일 상단 헤더·하단 `홈` 탭·PC 사이드바·`@나` 칩에 배지를 표시하고, 열람 시 읽음 상태를 동기화합니다.
- **실시간 프로젝션(이중 저장 없음) vs 경량 이벤트(`activityEvents`):**
  1. **실시간 프로젝션 원천:** 모임 일정 댓글(`meeting_comment`), 벙대기실 대화 15분 버스트 묶음(`lounge_chat`), 모임/직접 앨범 30분 버스트 업로드(`album_upload`), 열린 게임방(`game_room`) 및 종료된 게임 결과(`game_match`), 최근 개설 일정(`meeting_created` 폴백).
  2. **영속 이벤트 로그 (`activityEvents/{eventId}`):** `meeting_created`, `lounge_opened`, `golden_bell`, `meeting_settled`, `profile_updated`(닉네임·거주지 변경 전/후만 기록), `member_approved`, `member_role_changed`, `notice_created`, `space_member_joined`, `album_unlocked`.
- **원본 바로가기 (`원본 보기` / `원본`) 1클릭 딥링크:**
  - 모든 활동 카드와 컴팩트 소식 행은 원천 위치로 이동하는 딥링크 `target`을 포함하며, 클릭 시 `App.jsx`의 `handleOpenActivityTarget`이 해당 모임 댓글 영역 자동 스크롤(`focusSection: 'comments'`), 벙대기실 특정 탭(`loungeTab: 'chat' | 'album' | 'settlement'`), 공지 아코디언 자동 펼침(`expandNoticeNonce`), 앨범/게임방/사적 공간/회원 프로필로 즉시 이동합니다.
- **엄격한 접근 제어 및 프라이버시 격리:**
  - 벙대기실 대화는 해당 모임 참석자(`hostUid`, `treasurerUid`, `applicants`, `confirmedParticipants`) 또는 해당 범위 운영자(`isAdminUser` / `canManageSpace`)에게만 프로젝션됩니다.
  - 랜덤박스 잠금 미해제 모임(`canViewMeetingAlbum === false`)은 사진 썸네일을 노출하지 않고(`images: []`, `isLocked: true`) 잠금 안내만 표시합니다.
  - Healing78 `visibility === 'secret'` 모임, 타 사적 공간, 독립 모임(`standalone`)은 허용된 UID(`allowedUids`) 및 공간 멤버에게만 노출됩니다.
  - 계좌번호(`bankAccount`), 실명(`legalName`), 송금/정산 귀가 상태(`paymentStatuses`, `safeReturns`), 좋아요·게임 개별 탭·참석 취소·관리자 반려/제명은 스트림에서 제외합니다.

## Data Schema & API

### Firestore Schemas (`posts`, `communityAlbums`)
- `posts/{postId}` 및 `communityAlbums/{mediaId}` 전체 필드 구조는 `docs/specs/features/firebase-integration.md`를 참조합니다.
- **유니파이드 앨범 뷰 모델 (`UnifiedAlbumItem`):**
  ```javascript
  {
    uid: "source_key_unique",
    sourceType: "meeting_album" | "post_media" | "direct_album",
    sourceId: "26110701",        // meetingId | postId | mediaId
    mediaId: "m_1",
    scope: "healing78" | "space" | "standalone",
    spaceId: null,
    meetingId: "26110701",       // sourceType === 'meeting_album'일 때 존재
    meetingTitle: "수원 번개",
    uploaderUid: "kakao:1001",
    uploaderName: "카일",
    caption: "2차 단체샷",
    dataUrl: "...",
    thumbUrl: "...",
    driveViewUrl: "",
    driveDownloadUrl: "",
    likes: ["kakao:1002"],
    createdAt: "2026-12-09T..."
  }
  ```

### Service & Utility API (`src/core/spaceRules.js`, `src/core/albumAggregator.js`, `src/services/feedService.js`, `src/services/albumService.js`)
- **Pure Rules (`src/core/spaceRules.js`, `src/core/albumAggregator.js`, `src/core/mentionRules.js`):**
  - `extractHashtags(text)`: `#태그` 문자열 추출·정규화 순수 함수.
  - `buildMentionCandidates(...)` / `filterMentionCandidates(...)` / `extractMentionsFromText(...)` / `tokenizeTextWithMentionsAndHashtags(...)` / `buildUserMentionsInbox(...)`: 공간 격리 `@멘션`(한글 초성·조사 및 그룹 `@전체`·`@all`·`@참석자`) 파싱·자동완성·멘션함 집계 순수 함수.
  - `canRepostAcrossSpaces(sourcePost, targetSpaceId)`: 동일 공간 리포스트 가능 여부 판별 순수 함수.
  - `aggregateUnifiedAlbums({ isHealing78Member, currentUser, canonicalUid, healingMeetings, privateMeetings, spaces, posts, directAlbums, filterSpaceId, communityConfig })`: 3대 원천 미디어 통합 및 `canViewMeetingAlbum` 권한 필터링 순수 함수.
- **Feed Service (`src/services/feedService.js`):**
  - `subscribePostsForSpaces(spaceIds, cb)`
  - `createPost({ spaceId, authorUid, authorName, content, mentionUids, mentionGroups, images, attachedMeeting, repostOfPost, isQuote })`
  - `togglePostLike(postId, uid)` / `togglePostPin(postId, isPinned)` / `deletePost(postId)`
  - `addPostReply(postId, { authorUid, authorName, content, mentionUids, mentionGroups, imageUrl, thumbUrl, replyToReplyId, replyToUid, replyToAuthorName })` / `deletePostReply(postId, replyId)` / `toggleReplyLike(postId, replyId, uid)`
- **Album Service (`src/services/albumService.js`):**
  - `subscribeDirectAlbumsForSpaces(spaceIds, cb)`
  - `createDirectAlbumItem({ spaceId, uploaderUid, uploaderName, mediaType, url, thumbUrl, driveFileId, driveViewUrl, driveDownloadUrl, caption })`
  - `toggleDirectAlbumLike(mediaId, uid)` / `deleteDirectAlbumItem(mediaId)`
- **Activity Stream (`src/core/messageStreamAggregator.js`, `src/services/activityService.js`):**
  - `buildUnifiedMessageStream({ isHealing78Member, currentUser, canonicalUid, members, healingMeetings, privateMeetings, spaces, directAlbums, gameRooms, gameMatches, activityEvents, communityConfig, filterSpaceId })`
  - `subscribeActivityEventsForSpaces(spaceIds, uid, cb)`
  - `logActivityEvent({ spaceId, visibility, allowedUids, eventType, category, actorUid, actorName, title, summary, target })`

## Edge Cases & Validation
- **850KB 페이로드 초과 방지:** 다중 사진(4장)을 첨부했을 때 압축 후에도 직렬화 크기가 850KB를 넘으면 품질/해상도 2차 압축 또는 업로드 차단 인라인 경고를 표시해 Firestore 쓰기 실패를 사전에 방지합니다.
- **교차 공간 리포스트 차단:** URL 조작이나 상태 꼬임으로 타 공간 `postId`를 인용·리포스트 호출해도 `canRepostAcrossSpaces`가 `false`를 반환해 저장을 거부합니다.
- **랜덤박스 잠금 우회 차단:** `전체 사진` 탭과 `내 사진` 탭에서도 모임 사진 집계 전 반드시 `canViewMeetingAlbum(currentUser, meeting)`을 호출해 미해제 사진이 그리드나 라이트박스에 절대 섞이지 않도록 합니다.
- **No-Red-Name & No-Pill-Radius & No-Native-Dialog 준수:** 모든 작성자·업로더 이름은 `var(--color-text)`를 유지하고, 해시태그·필터 칩 반경은 `var(--radius-pill)`을 사용하며, 삭제·오류 피드백에 `window.alert`/`window.confirm`을 사용하지 않습니다.
- **삭제된 원천 게시글 처리:** 인용/리포스트된 원글이 삭제된 경우에도 자식 글이 크래시되지 않고 `[삭제된 게시글입니다]` 플레이스홀더를 표시합니다.

## Test Scenarios
1. **트위터 게시글 작성 · 압축 · 해시태그 필터 검증:**
   - 500자 초과 입력이 차단되고, 사진 4장 첨부 시 `960px/0.72` 압축 및 850KB 이하 검증이 동작하며, 본문 `#수원벙` 입력 후 게시 시 타임라인에서 `#수원벙` 칩 클릭으로 필터링되는지 확인.
2. **동일 공간 리포스트 허용 & 교차 공간 리포스트 차단 검증:**
   - `space A` 게시글을 `space A` 내에서 리포스트/인용 리포스트할 때는 정상 동작하고, `space B` 또는 `healing78`로 교차 리포스트 시 `canRepostAcrossSpaces`가 차단하는지 확인.
3. **답글 사진 첨부(1장 제한) & 관리자 핀 고정 · 2단계 삭제 검증:**
   - 답글 작성 시 사진이 최대 1장으로 제한되고, 공간 관리자가 게시글을 핀 고정 시 최상단에 고정되며, `삭제` → `삭제 확인` 2단계 탭으로 `window.confirm` 없이 삭제되는지 확인.
4. **전용 앨범 3대 원천 통합 & 랜덤박스 잠금 보존 검증:**
   - `/albums` 진입 시 모임 앨범 + 피드 사진 + 직접 업로드 사진이 시간순으로 통합 노출되는지 확인.
   - 미참석 모임 중 랜덤박스가 잠긴 모임의 사진은 `전체 사진`에서 숨겨지고 `모임별`에서 잠금 카드로 표시되며, 퀴즈 해제 후 즉시 라이트박스로 열람·다운로드·원천 이동이 가능한지 확인.


## Event Posts & Home Activity Tab

### Overview
홈 피드의 소통성 이벤트(골든벨, 신규 가입, 공지, 정산 마감, 역할 변경)를 `posts` 컬렉션의 별도 게시글로 생성하여 댓글·좋아요·멘션·고정을 지원하고, 로그인·접속·승인 요청 같은 시스템성 기록은 홈 서류철의 전용 **`활동`** 탭으로 분리합니다.

### Folder Tab Bar & Home Layout
- **서류철(폴더 인덱스) 탭 구성:** `전체` · `@나` · `글` · `대화` · `사진` · `게임` · `활동` (우측 `검색` 토글 버튼 클릭 시 정렬·검색 바 펼침)
- **공간 스코프 필터:** 추가 가입한 소모임이 있는 경우(`mySpaces.length > 0`)에만 `전체 | 힐링78 | 내 모임` 텍스트 탭을 노출합니다.
- **구분선 리스트:** 피드 카드는 사방 테두리 없이 순백색 배경 위 `border-bottom` 구분선으로 렌더링하며, `고정`/`삭제` 액션은 우측 상단 `⋯` 메뉴(2단계 삭제 확인 유지)에 수납합니다.

### System Event Posts (`ensureEventPost`)
- **위치:** `src/services/feedService.js` (`ensureEventPost`)
- **중복 방지:** `post_ev_<sanitized eventKey>` 결정론적 문서 ID + Firestore `runTransaction`으로 동일 이벤트당 최대 1건만 생성합니다.
- **지원 `postKind` 및 배지:**
  - `birthday` (`생일` — 기존 `ensureBirthdayPost`)
  - `golden_bell` (`골든벨`)
  - `member_approved` (`가입`)
  - `notice_created` (`공지`)
  - `meeting_settled` (`정산`)
  - `member_role_changed` (`역할`)

### Activity Log Tab (`buildActivityLogItems`)
- **위치:** `src/core/messageStreamAggregator.js` (`buildActivityLogItems`)
- **분리 원칙:** 로그인·접속·요청 항목은 `전체` 탭에 섞이지 않고 서류철 **`활동`** 탭에서만 렌더링합니다.
- **권한 분리:**
  - **운영진 (`Leader` / `Deputy` / `SuperAdmin`):** 전체 대기 요청(신규 가입·기기변경·서브폰, 클릭 시 `운영` 탭 이동) + 전체 `loginLogs` + 활동 이벤트 로그
  - **일반 회원:** 본인 대기 요청 + 본인 `loginLogs` + 공개 활동 이벤트 로그
