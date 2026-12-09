# Game Platform and Plugin Architecture Specification

## Overview
Heal 플랫폼에 **확장 가능한 플러그인형 실시간 미니게임 플랫폼(`GameRegistry`)**을 도입하여, Healing78 정회원과 사적 공간(`/s/:spaceId`), 그리고 일회성 번개 모임(`/p/:id`) 참석자들이 별도 앱 설치 없이 링크 하나로 함께 게임을 즐길 수 있는 공유 로비·플레이·랭킹 체계를 정의합니다.

게임 점수와 랭킹은 불변 매치 로그(`gameMatches`)를 단일 진실 공급원(SSOT)으로 하여 **Healing78 벙점수(`members.totalScore`)와 100% 독립 분리**되어 집계됩니다.

## Business Rules & Logic

### 1. `GameRegistry` Plugin Contract (`src/games/gameRegistry.js`)
모든 게임은 플랫폼 코어(로비, 팀 배정, Firestore 동기화, 매치 기록 저장)와 분리된 플러그인 계약을 구현해 등록되며, 번들 크기 최적화를 위해 `React.lazy(...)`로 지연 로딩됩니다.

- **필수 플러그인 인터페이스 속성:**
  - `id`: string (고유 식별자, 예: `'universal-scoreboard'`, `'reaction-duel'`, `'liar-game'`)
  - `name`: string (화면 표시명, 예: `'만능 점수판'`, `'순발력 반응 대결'`, `'라이어 게임'`)
  - `category`: string (분류: `'utility'`, `'reflex'`, `'party'`)
  - `supportedModes`: `Array<'solo' | 'team'>` (지원 대전 모드)
  - `minPlayers`: number (최소 시작 인원)
  - `maxPlayers`: number (최대 수용 인원)
  - `defaultTeamCount`: number (팀 모드 선택 시 기본 팀 수, 예: `2`)
  - `supportsOfflineHostOnly`: boolean (참가자 전원 접속 없이 진행자 1명 화면만으로 진행·점수 입력 가능 여부)
  - `createInitialState(roomConfig)`: `{ settings, players, teams, mode }`를 받아 초기 `gameState` 순수 객체를 생성
  - `computeResults(room)`: 종료된 `room`의 최종 `gameState`, `players`, `teams`를 기반으로 순위·점수·승리 팀·요약 문구(`participants`, `winningTeamId`, `summaryText`)를 계산해 반환하는 순수 함수
  - `Component`: `React.lazy(() => import('./plugins/...'))` 지연 로딩 게임 UI 컴포넌트

### 2. Shared Game Lobby (`/games/:roomId`), Solo & Team Modes
- **공유 로비 및 초대 링크:**
  - 방 생성 시 고유 `roomId`와 초대 링크(`/games/:roomId?invite=<inviteToken>`)가 발급됩니다.
  - 접속한 로그인 사용자는 `[게임 참가하기]`로 즉시 플레이어 목록에 합류하며, 현장 참석자 중 스마트폰 접속이 어려운 인원은 호스트가 `[+ 현장 게스트 추가]`로 이름(1~20자)을 수동 추가할 수 있습니다.
- **개인전(Solo) & 팀전(Team, `2~6` teams):**
  - 게임이 `supportedModes`에 `'team'`을 포함하면 호스트가 **개인전 / 팀전(2~6팀)**을 선택할 수 있습니다.
  - **Fisher-Yates 균등 랜덤 팀 배정 (`assignTeamsRandomly`):**
    - 참가자 배열을 **Fisher-Yates 셔플**로 무작위 섞은 뒤, `0..teamCount-1` 팀에 라운드 로빈으로 순차 배정하여 모든 팀 간 인원수 차이가 **최대 1명**을 넘지 않도록 보장합니다.
  - **수동 팀 변경:** 로비 대기 중 호스트(또는 본인)가 플레이어 칩을 탭해 원하는 팀으로 수동 이동할 수 있습니다.
- **비적색 6색 팀 배지 팔레트 & No-Red-Name Rule:**
  - 한국 문화의 사람 이름 빨간색 표기 금기를 준수하기 위해 팀 배지 색상 팔레트에서 빨간색 계열을 완전히 배제한 **6색 전용 팔레트**를 정의합니다:
    1. `blue` (블루)
    2. `emerald` (에메랄드)
    3. `violet` (바이올렛)
    4. `amber` (앰버)
    5. `slate` (슬레이트)
    6. `teal` (틸)
  - 팀 배지 칩 반경은 `var(--radius-pill)`(`6px` / `excel` `2px`)을 사용하며, **모든 플레이어 이름 텍스트는 팀 색상과 무관하게 항상 `var(--color-text, #0f172a)`로 렌더링**합니다.

### 3. Starter 3 Game Plugins
1. **`universal-scoreboard` (만능 점수판):**
   - **속성:** `category: 'utility'`, `supportedModes: ['solo', 'team']`, `minPlayers: 1`, `maxPlayers: 30`, `defaultTeamCount: 2`, `supportsOfflineHostOnly: true`.
   - **기능:** 오프라인 보드게임·볼링·당구·퀴즈·회식 내기 등 모든 현장 활동을 기록하는 범용 점수판. 호스트가 플레이어/팀별 `+1`, `+5`, `-1`, 직접 점수 증감 및 라운드 기록을 조작하고, 다른 참가자는 실시간으로 점수판을 관전합니다.
2. **`reaction-duel` (순발력 반응 대결):**
   - **속성:** `category: 'reflex'`, `supportedModes: ['solo', 'team']`, `minPlayers: 2`, `maxPlayers: 20`, `defaultTeamCount: 2`, `supportsOfflineHostOnly: false`.
   - **기능:** 설정된 라운드 수(기본 3라운드) 동안 `[준비 대기]` → 무작위 지연 후 **`[지금 탭!]`** 시그널 출현 시 각 참가자 기기의 반응 속도(ms)를 실시간 기록합니다. 시그널 전 미리 누르면 **부정 출발(False Start)** 패널티가 기록되며, 전체 라운드 합산 평균/최단 기록으로 최종 순위를 산출합니다.
3. **`liar-game` (라이어 게임):**
   - **속성:** `category: 'party'`, `supportedModes: ['solo', 'team']`, `minPlayers: 3`, `maxPlayers: 16`, `defaultTeamCount: 2`, `supportsOfflineHostOnly: true`.
   - **기능:** 카테고리(음식·장소·직업·동물 등) 및 제시어 자동/수동 배정 후 참가자 1명이 무작위 라이어(Liar)로 지정됩니다.
   - **길게 누르기 프라이버시 가림막 (Hold-to-Reveal Privacy Shield):** 한 기기를 돌려보거나 옆 사람과 함께 있을 때 제시어가 우연히 노출되지 않도록, 확인 버튼을 **누르고 있는 동안(`onPointerDown` ~ `onPointerUp`/`onPointerLeave`)만** 본인의 역할(`시민 + 제시어` 또는 `라이어`)이 일시 표시되고 손을 떼면 즉시 가려집니다.
   - **투표 및 역전 판정:** 각자 자기 기기에서 `gameState.votes.{uid}`로 라이어 지목 투표를 진행하며, 최다 득표자가 라이어인 경우 라이어에게 마지막 제시어 맞히기 역전 기회를 부여한 뒤 최종 승패와 점수를 계산합니다.

### 4. Dot-Notation Concurrency & Immutable `gameMatches/{matchId}` SSOT
- **동시성 충돌 방지 (Dot-Notation Firestore Updates):**
  - 여러 플레이어가 0.1초 단위로 동시에 반응하거나 투표할 때 `gameState` 전체 객체를 덮어쓰면 타인의 입력이 덮여 사라지는 문제를 방지하기 위해 반드시 Firestore `updateDoc` 점 표기법(Dot-notation) 경로를 사용합니다:
    - 반응속도 대결: `updateDoc(doc(db, 'gameRooms', roomId), { [`gameState.rounds.${r}.taps.${uid}`]: { elapsedMs, falseStart, tappedAt } })`
    - 라이어 게임 투표: `updateDoc(doc(db, 'gameRooms', roomId), { [`gameState.votes.${uid}`]: targetUid })`
- **불변 매치 로그 (`gameMatches/{matchId}`) 및 독립 점수 공식:**
  - 호스트가 게임 종료(`finishGameRoom`)를 확정하면 `plugin.computeResults(room)`이 실행되어 `gameRooms/{roomId}.status = 'finished'`로 전환되고, **`gameMatches/{matchId}`** 컬렉션에 불변(`allow update, delete: if false`) 매치 문서를 1회 기록합니다.
  - **게임 승점 공식 (Game Ranking SSOT):**
    - **개인전 (`mode === 'solo'`):**
      - 참가 기본 점수: 전원 **`+1점`**
      - 순위 보너스: 1위 **`+3점`**, 2위 **`+2점`**, 3위 **`+1점`**
      - 합계: 1위 총 **`+4점`**, 2위 총 **`+3점`**, 3위 총 **`+2점`**, 4위 이하 **`+1점`**
    - **팀전 (`mode === 'team'`):**
      - 참가 기본 점수: 전원 **`+1점`**
      - 승리 팀 보너스: 승리 팀 전원 **`+3점`**
      - 합계: 승리 팀 전원 총 **`+4점`**, 패배 팀 전원 **`+1점`**
  - **Healing78 벙점수 완전 격리:** `gameMatches`에서 산출된 게임 점수는 오직 게임 랭킹 집계에만 사용되며 `members.totalScore`, `baseScore`, `expeditionScore`, `eventScore`, `attendanceCount`, `scoreLogs`에는 일절 영향을 주지 않습니다.

### 5. Platform Integration (Ranking, Space Games & Meeting Lounge)
- **Healing78 `랭킹 > 게임` 탭 (`/ranking?sub=games`):**
  - `scope === 'healing78'`인 `gameMatches`를 집계하여 Healing78 정회원의 누적 게임 점수, 우승 횟수, 참여 횟수, 종목별 필터 랭킹과 최근 경기 기록을 표시합니다.
- **사적 공간 `게임` 탭 (`/s/:spaceId/games`):**
  - 해당 사적 공간 전용 게임 로비(진행 중인 방 목록, `[+ 새 게임방 만들기]`) 및 해당 `spaceId`의 `gameMatches` 기반 공간 내 자체 게임 순위표를 제공합니다.
- **벙대기실 1-Click Attendee Preload & Result Chat Sharing:**
  - Healing78 또는 사적/독립 모임의 벙대기실 내 `[🎮 게임방 만들기]` 버튼을 누르면 해당 모임의 현재 참석자(또는 대기실 입장자 `loungeVisitors` / `applicants` / 게스트)를 플레이어로 **1클릭 자동 프리로드**해 `/games/:roomId` 방을 즉시 생성합니다.
  - 연결된 모임(`room.meetingId`)이 있는 게임이 종료되면, 결과 요약 카드(`summaryText` 및 순위표)를 해당 모임 벙대기실 `chatMessages` 대화방에 1클릭(또는 자동) 시스템 결과 카드로 공유할 수 있습니다.

## Data Schema & API

### Firestore Schemas (`gameRooms`, `gameMatches`)
`gameRooms/{roomId}` 및 `gameMatches/{matchId}` 전체 스키마는 `docs/specs/features/firebase-integration.md`를 참조합니다.

### Core Registry & Service API (`src/core/gameRules.js`, `src/games/gameRegistry.js`, `src/services/gameService.js`)
- `GAME_REGISTRY`, `GAME_LIST`, `getGamePlugin(gameId)`: `src/games/gameRegistry.js`에 등록된 플러그인 맵·배열·조회 헬퍼.
- `TEAM_COLOR_PALETTE`: `['blue', 'emerald', 'violet', 'amber', 'slate', 'teal']` 비적색 6색 토큰 매핑.
- `assignTeamsRandomly(playerUids, teams)`: Fisher-Yates 셔플 기반 균등 팀 배정 순수 함수.
- `computeStandardGamePoints({ mode, rank, won })`: 솔로(+3/+2/+1 + 참가 +1) 및 팀(+3 + 참가 +1) 점수 산출 순수 함수.
- `aggregateGameRankings(matches, { gameId, mode, period })`: `gameMatches` SSOT에서 플레이어별 누적 게임 승점·승수·참가수를 집계하는 순수 함수.
- `createGameRoom({ gameId, spaceId, meetingId, title, hostUser, mode, teamCount, initialPlayers })`
- `joinGameRoom(roomId, tokenOrNull, userProfile)` / `leaveGameRoom(roomId, uid)` / `updateGameRoom(roomId, patch)` / `deleteGameRoom(roomId)`
- `updateGameStateField(roomId, dotPath, value)` (Dot-notation `updateDoc`)
- `finishGameRoomAndRecordMatch(room, computedResult)` (결과 저장 및 `gameMatches/{matchId}` 불변 생성)

## Edge Cases & Validation
- **최소/최대 인원 검증:** 로비에서 현재 참가자 수가 플러그인 `minPlayers` 미만이거나 `maxPlayers`를 초과하면 `[게임 시작]` 버튼을 비활성화하고 필요한 인원 수를 표시합니다.
- **중복 게임 종료 및 점수 중복 기록 방지:** `finishGameRoom` 실행 시 이미 `room.status === 'finished'` 또는 동일 `roomId`의 `gameMatches`가 존재하면 새 매치 문서를 생성하지 않습니다.
- **동점자 처리:** 솔로 모드에서 동점자가 발생한 경우 동일 순위 보너스(또는 공동 순위 기준 상위 포인트)를 공정하게 부여하고, 팀전 무승부 시에는 전원 참가 기본 `+1점`만 지급합니다.
- **게스트(`isGuest: true`)의 랭킹 집계 정책:** 오프라인 현장 게스트는 게임방 및 해당 매치 결과표에는 정상 표시되지만, 카카오 UID 기반 전역 게임 랭킹 집계에서는 실회원 UID와 분리(또는 게스트 제외)해 랭킹 오염을 방지합니다.
- **프라이버시 가림막 터치 이탈 보호:** `liar-game`의 Hold-to-Reveal 버튼에서 `onPointerLeave`, `onPointerCancel`, `onBlur` 발생 시에도 즉시 제시어를 숨겨 터치 드래그로 인한 노출 잔류를 방지합니다.
- **No-Native-Dialog & No-Red-Name 준수:** 방 나가기·게임 강제 종료에는 `useArmedAction` 2단계 탭을 사용하고, 모든 참가자 이름은 `var(--color-text)`를 유지합니다.

## Test Scenarios
1. **Fisher-Yates 균등 팀 배정 및 비적색 팔레트 검증:**
   - 7명의 플레이어를 3개 팀으로 랜덤 배정 시 팀별 인원이 `[3, 2, 2]`로 편차 1 이내 균등 배정되고, 모든 팀 배지가 `blue`/`emerald`/`violet`/`amber`/`slate`/`teal` 중 하나이며 플레이어 이름은 `var(--color-text)`로 표시되는지 확인.
2. **동시성 점 표기법 업데이트 검증 (`reaction-duel` & `liar-game`):**
   - 2명 이상의 플레이어가 동시에 `reaction-duel` 라운드 탭과 `liar-game` 투표를 실행할 때 `gameState.rounds.{r}.taps.{uid}`와 `gameState.votes.{uid}`가 서로 덮어쓰지 않고 모두 기록되는지 확인.
3. **게임 승점 공식 및 Healing78 벙점수 격리 검증:**
   - 솔로 게임 종료 시 1~4위가 각각 `+4, +3, +2, +1` 게임 점수를 획득해 `/ranking?sub=games`에 반영되고, Healing78 회원의 `members.totalScore`와 `attendanceCount`는 전혀 변하지 않는지 확인.
4. **라이어 게임 Hold-to-Reveal 프라이버시 가림막 검증:**
   - 확인 버튼을 누르고 있는 동안만 제시어/라이어 역할이 노출되고 손가락/마우스를 떼거나 영역을 벗어나면 즉시 가림막으로 복귀하는지 확인.
5. **벙대기실 1클릭 프리로드 및 결과 대화방 공유 검증:**
   - 모임 벙대기실에서 `[🎮 게임방 만들기]` 실행 시 참석자가 로비에 자동 등록되고, 게임 종료 후 결과 요약이 해당 모임 벙대기실 `chatMessages`에 정상 공유되는지 확인.
