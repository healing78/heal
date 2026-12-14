# Firestore Quota & Read/Write Optimization Specification

## Overview
2026-12-14 운영 환경에서 답글 등록 시 **`Quota exceeded.`**(`resource-exhausted`) 에러가 발생함에 따라, Firebase 무료(Spark) 플랜의 일일 할당량 내에서 안정적으로 운영하기 위한 **원인 분석, 실시간/비실시간 데이터 구분 기준, 안전 가드레일, 그리고 최적화 케이스 기록**을 관리합니다.

### Free Tier (Spark Plan) Daily Limits
- **Reads:** 50,000건 / 일
- **Writes:** 20,000건 / 일
- **Deletes:** 20,000건 / 일
- **Reset Time:** 미국 태평양 시간 자정 기준 (**한국 시간 오후 5시경**)

### Non-Negotiable Data Integrity Guardrail
- 과거 **로컬 저장소(`localStorage`)에만 업데이트되고 서버(Firestore)에는 반영되지 않아 회원들이 작성한 내용이 유실**된 문제가 있었습니다.
- 따라서 모든 최적화는 아래 원칙을 반드시 지킵니다.
  1. **쓰기(Write)의 진실 원천(SSOT)은 항상 Firestore 서버**입니다.
  2. Firestore 쓰기 실패 시(할당량 초과, 네트워크 오류 등) 절대 조용히 성공 처리하지 않고 **명확한 오류 상태를 사용자에게 노출**합니다.
  3. 로컬 캐시(IndexedDB / `localStorage`)는 **읽기(Read) 절감 및 초기 로딩 가속 목적**으로만 사용합니다.

---

## Root Cause Analysis
현재 구조에서는 앱 접속 또는 새로고침 **1회당 약 1,200~1,500 Reads**가 발생합니다.

| 컬렉션 | 현재 구독 방식 | 대략 문서 수 | 문제점 |
| --- | --- | ---: | --- |
| `meetings` | `onSnapshot` (전체) | 875+ | 이미 마감·확정된 과거 벙기록까지 매 접속 시 전량 재조회 |
| `members` | `onSnapshot` (전체) | 280+ | 프로필·랭킹·닉네임 확인을 위해 매번 전량 재조회 |
| `scoreLogs` | `onSnapshot` (전체) | 가변 | 대부분 조회하지 않는 과거 점수 로그를 초기 로딩 시 함께 구독 |
| `loginLogs` | `onSnapshot` (전체) | 가변 | 운영진/본인 외 일반 접속에서도 전량 구독 |
| `posts` | `onSnapshot` (`spaceIds` 청크) | 증가 중 | `limit()` 없이 전체 게시글 구독 |
| `activityEvents` | `onSnapshot` (`spaceIds` 청크) | 증가 중 | `limit()` 없이 전체 활동 이벤트 구독 |
| `spaces` | `onSnapshot` (`mySpaces`, `publicSpaces`, 방장·마스터 `allSpaces`) | 증가 중 | 방장·마스터는 모든 사적 공간 ID까지 `visibleSpaceIds`에 포함해 구독 범위 확대 |

- 결과적으로 테스트·배포·새로고침이 집중되는 날에는 **약 35~40회 접속만으로도 일일 Reads 50,000건이 소진**될 수 있습니다.

---

## Real-Time vs On-Demand Classification

| 구분 | 대상 데이터 | 권장 방식 | 이유 |
| --- | --- | --- | --- |
| **실시간 필수 (`onSnapshot`)** | 진행 중 모임(`meetings`/`privateMeetings` open 상태) | `status != 'settled'` 또는 최근 N일 범위 `onSnapshot` | 신청·취소·대기실 채팅의 즉각 동기화 필수 |
| **실시간 필수 (`onSnapshot`)** | 미니게임 방(`gameRooms`) | 단일 문서/활성 방 `onSnapshot` | 실시간 게임 상태 동기화 필수 |
| **실시간 선택 (최신 N건 제한)** | 홈 피드(`posts`), 활동 이벤트(`activityEvents`) | `limit(30~50)` + `orderBy` 또는 페이지네이션 | 과거 글 전체를 매번 읽지 않도록 상한 설정 |
| **온디맨드 (`getDocs` + 캐시)** | 마감된 과거 모임(`meetings` 850건+) | 로컬 캐시 우선 + `updatedAt` 증분 조회 / 1회 `getDocs` | 확정된 과거 기록은 거의 변하지 않음 |
| **온디맨드 (`getDocs`)** | `scoreLogs` | 리포트/운영 탭 진입 시에만 1회 조회 | 홈·일정 화면에서는 불필요 |
| **온디맨드 (`getDocs`)** | `loginLogs` | `운영` 탭 / `활동` 탭 진입 시에만 1회 조회 | 실시간 구독 불필요 |
| **온디맨드 (`getDocs`)** | 완료된 게임 전적(`gameMatches`) | 랭킹 탭 진입 시에만 `limit()` 조회 | 매 접속마다 읽을 필요 없음 |
| **쓰기 최적화** | 사이트 접속 로깅(`recordSiteVisit`) | UID당 1문서 `merge` + **1시간 쿨다운** | 이미 적용 완료 (`dd1e1a7`) |

---

## Optimization Strategies & Roadmap

### Phase 1: Quick Wins (낮은 위험, 큰 효과)
1. **Firestore 오프라인 지속성 / 로컬 캐시 활성화 (`persistentLocalCache`)**
   - 새로고침해도 변경되지 않은 문서를 서버에서 재조회하지 않도록 방지.
   - 단, 오프라인 큐로 인해 저장 실패가 숨겨지지 않도록 쓰기 에러 핸들링 유지.
2. **비실시간 컬렉션 지연 로딩(`Lazy Load`)**
   - `scoreLogs`, `loginLogs`는 초기 `subscribeCommunityData`에서 분리해 `ReportsPage` / `AdminPage` / 홈 `활동` 탭 진입 시에만 조회.
3. **`recordSiteVisit` 쿨다운 유지 및 검증**
   - 1시간 `sessionStorage` 쿨다운을 유지해 불필요한 Write 방지.

### Phase 2: Query Bounding & Incremental Sync (핵심 절감)
1. **과거 마감 `meetings` 증분 캐시**
   - 마감 완료(`status === 'settled'`)된 과거 850건+ 모임은 로컬 캐시하고, 이후에는 `updatedAt > lastSyncAt` 조건으로 변경분만 조회.
2. **`posts` / `activityEvents` 조회 상한 (`limit`)**
   - 최신 30~50건만 초기 구독하고, 스크롤 하단 도달 시 추가 조회(페이지네이션).
3. **`otherManagedSpaces` 온디맨드 구독**
   - 방장·마스터라도 드롭다운에서 **특정 관리 공간을 실제 선택했을 때** 해당 공간의 `posts` / `albums` / `activityEvents`를 구독.

### Phase 3: Architectural Options (필요 시)
- **요약 문서(Aggregation Doc) 패턴:** `members` 요약 목록(`realName`, `role`, `score`, `region` 등 최소 필드만 모은 단일 문서)으로 280+ Reads → **1 Read**로 축소.
- **Firebase Blaze 전환 검토:** 커뮤니티 규모가 커져 무료 한도(50K Reads/일)로 구조적 한계가 오면, `kakaoCustomAuth` 보안 규칙 강화와 함께 종량제 전환 검토.

---

## Optimization Case Log

| Case | 일자 | 대상 | 문제/변경 내용 | 상태 |
| :---: | --- | --- | --- | :---: |
| **#1** | 2026-12-14 | `loginLogs` (`recordSiteVisit`) | 재방문 로깅을 `addDoc` 누적 대신 UID당 1문서 `merge` + 1시간 `sessionStorage` 쿨다운으로 구현 (`dd1e1a7`, TDZ 수정 `5f0fb34`) | **적용 완료** |
| **#2** | 2026-12-14 | 전체 `Quota exceeded.` | Spark 플랜 일일 한도 초과 확인. 초기 전량 `onSnapshot`(약 1,200~1,500 Reads/접속)이 주원인 | **문서화 완료** |
| **#3** | 2026-12-14 | Firestore SDK (`firebase.js`) | `persistentLocalCache` + `persistentMultipleTabManager` 활성화(미지원 브라우저 fallback). 새로고침 시 변경 없는 문서 재조회 대폭 감소 | **적용 완료** |
| **#4** | 2026-12-14 | `scoreLogs` / `loginLogs` | 실시간 불필요 로그 컬렉션을 `onSnapshot` → `getDocs` 1회 조회로 전환 | **적용 완료** |
| **#5** | 2026-12-14 | `otherManagedSpaces` (`App.jsx`) | 방장·마스터 접속 시 전체 비가입 공간 즉시 구독 제거 → 공간 선택 시 온디맨드 구독으로 전환 | **적용 완료** |
| **#6** | 예정 | `meetings` (875건+) | 과거 마감 모임 로컬 캐시 + `updatedAt` 증분 조회 전환 | 계획 |
| **#7** | 예정 | `posts` / `activityEvents` | `limit()` 기반 초기 조회 + 무한 스크롤 추가 조회 | 계획 |

---

## Verification & Monitoring Checklist
1. **사용량 모니터링:** Firebase Console → **Firestore Database → 사용량(Usage)**에서 일별 Reads / Writes / Deletes 추이 확인.
2. **쓰기 무결성 검증:** 어떤 캐시·최적화 적용 후에도 시크릿 창/타 기기에서 새로 작성한 글·댓글·출석이 **서버 기준으로 즉시 동일하게 조회되는지** 반드시 확인.
3. **에러 가시성 검증:** 서버 쓰기 실패 시 사용자에게 명확한 오류 메시지가 표시되고, 로컬에만 성공처럼 남지 않는지 확인.
