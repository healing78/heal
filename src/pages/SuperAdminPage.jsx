import React, { useMemo, useState } from 'react';
import {
  BUNG_TIER_BADGES,
  detectMeetingRegion,
  formatMemberNickname,
  getTierBadgeByScore,
  REGION_GROUPS,
  resolveRegionGroup,
  ROLE_KEYS,
  ROLE_META
} from '../core/communityRules';
import RegionInput from '../components/RegionInput';
import {
  INITIAL_COMMUNITY_CONFIG,
  INITIAL_MEETINGS,
  INITIAL_MEMBERS
} from '../core/initialData';
import {
  cleanupSimulationMembers,
  cleanOrphanMeetingAttendees
} from '../services/communityService';
import { useArmedAction } from '../utils/useArmedAction';

const AVATAR_BG_PALETTE = [
  '#f59e0b',
  '#3b82f6',
  '#10b981',
  '#8b5cf6',
  '#ec4899',
  '#06b6d4',
  '#0284c7'
];

function getAvatarBg(uid) {
  const str = String(uid || '');
  let sum = 0;
  for (let i = 0; i < str.length; i += 1) {
    sum += str.charCodeAt(i);
  }
  return AVATAR_BG_PALETTE[sum % AVATAR_BG_PALETTE.length];
}

export default function SuperAdminPage({
  currentUser,
  members = [],
  meetings = [],
  communityConfig = {},
  onAdminUpdateMember,
  onAdminUpdateConfig,
  onToggleMasterTab,
  onNavigateTab,
  onSwitchUser,
  onImpersonateUser,
  onBatchSyncData,
  onResetInitialData,
  onDeleteMember,
  onReassignMemberUid,
  onStartOnboardingSimulation,
  onAuditBungScores,
  onRecalculateBungScores,
  onRecalculateSingleMemberScore,
  onUpdateMeetingRegionOnly,
  onResettleMeetingRegion
}) {
  const [searchQuery, setSearchQuery] = useState('');
  const [newSuperUid, setNewSuperUid] = useState('');
  const [copiedUid, setCopiedUid] = useState(false);
  const [actionFeedback, setActionFeedback] = useState('');
  const { isArmed, runArmed } = useArmedAction();
  const [editingBadgeUid, setEditingBadgeUid] = useState(null);
  const [badgeInput, setBadgeInput] = useState('');
  const [driveBridgeUrl, setDriveBridgeUrl] = useState(
    communityConfig.googleDriveBridgeUrl || ''
  );
  const [bungRawText, setBungRawText] = useState('');
  const [showBungPasteBox, setShowBungPasteBox] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [duplicateQuery, setDuplicateQuery] = useState('');
  const [reassignSourceUid, setReassignSourceUid] = useState('');
  const [reassignNewUid, setReassignNewUid] = useState('');
  const [isReassigning, setIsReassigning] = useState(false);
  const [manualUidMode, setManualUidMode] = useState(false);
  const [masterSubTab, setMasterSubTab] = useState('scores'); // 'scores' | 'members' | 'simulation' | 'system'

  // 벙점수 무결성 검증 & 원천 데이터 동기화 센터 States
  const [auditResult, setAuditResult] = useState(null);
  const [isAuditing, setIsAuditing] = useState(false);
  const [isRecalculating, setIsRecalculating] = useState(false);
  const [showAnomalies, setShowAnomalies] = useState(false);
  const [driftFilter, setDriftFilter] = useState('all');

  // 1인 벙점수 단독 재계산 State
  const [singleRecalcUid, setSingleRecalcUid] = useState(members[0]?.uid || '');
  const [isSingleRecalculating, setIsSingleRecalculating] = useState(false);
  const [singleRecalcNotice, setSingleRecalcNotice] = useState('');

  // 마감 모임 권역 검색 및 수동 지정 State
  const [regionMeetingQuery, setRegionMeetingQuery] = useState('');
  const [meetingRegionDrafts, setMeetingRegionDrafts] = useState({});
  const [meetingRegionNotice, setMeetingRegionNotice] = useState('');
  const [isProcessingMeetingRegion, setIsProcessingMeetingRegion] = useState(null);

  // 회원 거주지 미인식/미기재 및 동적 별칭 관리 State
  const [cityFixDrafts, setCityFixDrafts] = useState({});
  const [aliasGroupDrafts, setAliasGroupDrafts] = useState({});
  const [cityFixNotice, setCityFixNotice] = useState('');
  const [cityIssueFilter, setCityIssueFilter] = useState('all'); // 'all' | 'unrecognized' | 'missing'
  const [isSavingCityFix, setIsSavingCityFix] = useState(null);

  const regionAliases = communityConfig?.regionAliases || {};

  const memberCityIssues = useMemo(() => {
    const missing = [];
    const unrecognized = [];
    const termMap = {};

    (members || []).forEach((m) => {
      if (!m || m.role === 'Withdrawn' || m.role === 'Expelled') return;
      const rawHome = (m.homeCity || '').trim();
      const rawCity = (m.city || '').trim();
      if (!rawHome && !rawCity) {
        missing.push({
          uid: m.uid,
          realName: m.realName,
          nickname: m.nickname || '',
          role: m.role,
          city: '',
          homeCity: '',
          issueType: 'missing',
          rawInput: ''
        });
        return;
      }
      const primaryCity = rawHome || rawCity;
      const reg = resolveRegionGroup(primaryCity, regionAliases);
      if (!reg.recognized) {
        unrecognized.push({
          uid: m.uid,
          realName: m.realName,
          nickname: m.nickname || '',
          role: m.role,
          city: rawCity,
          homeCity: rawHome,
          issueType: 'unrecognized',
          rawInput: primaryCity
        });
        if (!termMap[primaryCity]) {
          termMap[primaryCity] = { term: primaryCity, count: 0, members: [] };
        }
        termMap[primaryCity].count += 1;
        termMap[primaryCity].members.push({ uid: m.uid, name: m.realName });
      }
    });

    const terms = Object.values(termMap).sort(
      (a, b) => b.count - a.count || a.term.localeCompare(b.term, 'ko')
    );

    const all = [...unrecognized, ...missing];
    const filtered =
      cityIssueFilter === 'unrecognized'
        ? unrecognized
        : cityIssueFilter === 'missing'
          ? missing
          : all;

    return { missing, unrecognized, terms, all, filtered };
  }, [members, regionAliases, cityIssueFilter]);

  const duplicateCandidates = useMemo(() => {
    const q = duplicateQuery.trim().toLowerCase();
    if (!q) return [];
    return members.filter((m) => {
      const real = (m.realName || '').toLowerCase();
      return real.includes(q) || q.includes(real);
    });
  }, [members, duplicateQuery]);

  const sourceMember = useMemo(() => {
    return members.find((m) => m.uid === reassignSourceUid);
  }, [members, reassignSourceUid]);

  const destMember = useMemo(() => {
    return members.find((m) => m.uid === reassignNewUid.trim());
  }, [members, reassignNewUid]);

  const handleDeleteDuplicate = async (targetUid) => {
    if (!onDeleteMember) return;
    try {
      const target = members.find((m) => m.uid === targetUid);
      await onDeleteMember(targetUid);
      setActionFeedback(`✅ 중복 계정 [${target?.realName || targetUid}]이(가) 영구 삭제되었습니다.`);
      setTimeout(() => setActionFeedback(''), 3000);
    } catch (err) {
      setActionFeedback(`❌ 계정 삭제 실패: ${err.message || err}`);
    }
  };

  const handleCleanupSimulations = async () => {
    try {
      const removed = await cleanupSimulationMembers();
      setActionFeedback(`🧹 테스트 시뮬레이션 데이터 (${removed}건)가 안전하게 정리되었습니다.`);
      setTimeout(() => setActionFeedback(''), 3000);
    } catch (err) {
      setActionFeedback(`❌ 정리 실패: ${err.message || err}`);
    }
  };

  const handleCleanOrphanAttendees = async () => {
    try {
      const { totalOrphansRemoved, changedMeetingsCount } = await cleanOrphanMeetingAttendees();
      setActionFeedback(
        `🧹 모임 내 유령 참석자 (${totalOrphansRemoved}건, 모임 ${changedMeetingsCount}개)가 안전하게 정리되었습니다.`
      );
      setTimeout(() => setActionFeedback(''), 4000);
    } catch (err) {
      setActionFeedback(`❌ 유령 참석자 정리 실패: ${err.message || err}`);
    }
  };

  // 벙점수 무결성 검증 (Dry-Run Audit)
  const handleRunAudit = () => {
    if (!onAuditBungScores) return;
    setIsAuditing(true);
    try {
      const res = onAuditBungScores({ meetings, members, regionAliases });
      setAuditResult(res);
      setActionFeedback(
        `🔍 분석 완료: 마감 벙 ${res.totalSettledMeetings}건 검사 완료. (불일치 ${res.drifts.length}명 감지)`
      );
      setTimeout(() => setActionFeedback(''), 4000);
    } catch (err) {
      console.error(err);
      setActionFeedback(`❌ 분석 실패: ${err.message || err}`);
    } finally {
      setIsAuditing(false);
    }
  };

  // 원천 데이터 기준 전체 벙점수 일괄 재계산 및 영구 동기화
  const handleExecuteRecalculation = async () => {
    if (!onRecalculateBungScores) return;
    setIsRecalculating(true);
    try {
      const res = await onRecalculateBungScores();
      setActionFeedback(
        `✅ 원천 데이터 기준 전체 벙점수 재동기화 완료: 총 ${res.updatedMembersCount}명 회원 점수/출석/호스트/뱃지가 성공적으로 갱신되었습니다!`
      );
      if (onAuditBungScores) {
        setAuditResult(onAuditBungScores({ meetings, members, regionAliases }));
      }
      setTimeout(() => setActionFeedback(''), 6000);
    } catch (err) {
      console.error(err);
      setActionFeedback(`❌ 재계산 동기화 실패: ${err.message || err}`);
    } finally {
      setIsRecalculating(false);
    }
  };

  const handleSingleRecalculate = async () => {
    if (!onRecalculateSingleMemberScore || !singleRecalcUid) return;
    setIsSingleRecalculating(true);
    try {
      const res = await onRecalculateSingleMemberScore(singleRecalcUid);
      const memName =
        res.member.realName || res.member.nickname || singleRecalcUid;
      setSingleRecalcNotice(
        `✅ [${memName}] 점수 최신화 완료: 총 ${res.attendedCount}개 모임 역추적 → 출석 ${res.oldAtt}→${res.newAtt}회, 벙점수 ${res.oldTotal}→${res.newTotal}점 (${res.diffTotal >= 0 ? '+' : ''}${res.diffTotal}점)`
      );
      if (onAuditBungScores) {
        setAuditResult(onAuditBungScores({ meetings, members, regionAliases }));
      }
      setTimeout(() => setSingleRecalcNotice(''), 6000);
    } catch (err) {
      console.error(err);
      setSingleRecalcNotice(`❌ 재계산 실패: ${err.message || err}`);
    } finally {
      setIsSingleRecalculating(false);
    }
  };

  const handleSaveMeetingRegionOnly = async (meetingId, regionName) => {
    if (!onUpdateMeetingRegionOnly) return;
    setIsProcessingMeetingRegion(meetingId);
    try {
      await onUpdateMeetingRegionOnly(meetingId, regionName);
      setMeetingRegionNotice(
        `✅ [#${meetingId}] 권역이 '${regionName}'(으)로 저장되었습니다.`
      );
      setTimeout(() => setMeetingRegionNotice(''), 4000);
    } catch (err) {
      console.error(err);
      setMeetingRegionNotice(`❌ 저장 실패: ${err.message || err}`);
    } finally {
      setIsProcessingMeetingRegion(null);
    }
  };

  const handleResettleMeetingRegionAction = async (meetingId, regionName) => {
    if (!onResettleMeetingRegion) return;
    setIsProcessingMeetingRegion(meetingId);
    try {
      const res = await onResettleMeetingRegion(meetingId, regionName);
      setMeetingRegionNotice(
        `✅ [#${meetingId}] 권역이 '${regionName}'(으)로 변경되고 참석자 ${res.affectedCount}명의 벙점수가 성공적으로 재정산되었습니다.`
      );
      if (onAuditBungScores) {
        setAuditResult(onAuditBungScores({ meetings, members, regionAliases }));
      }
      setTimeout(() => setMeetingRegionNotice(''), 6000);
    } catch (err) {
      console.error(err);
      setMeetingRegionNotice(`❌ 재정산 실패: ${err.message || err}`);
    } finally {
      setIsProcessingMeetingRegion(null);
    }
  };

  const handleSaveMemberCity = async (memberItem) => {
    if (!onAdminUpdateMember) return;
    const nextVal = String(cityFixDrafts[memberItem.uid] ?? '').trim();
    if (!nextVal) {
      setCityFixNotice('❌ 저장할 거주 지역명을 입력해 주세요.');
      return;
    }
    setIsSavingCityFix(memberItem.uid);
    try {
      await onAdminUpdateMember(memberItem.uid, {
        homeCity: nextVal,
        city: memberItem.city || nextVal
      });
      const resolved = resolveRegionGroup(nextVal, regionAliases);
      setCityFixNotice(
        `✅ [${memberItem.realName}] 거주지가 '${nextVal}'(${resolved.recognized ? resolved.name : '미인식'})으로 저장되었습니다.`
      );
      setCityFixDrafts((prev) => {
        const next = { ...prev };
        delete next[memberItem.uid];
        return next;
      });
      if (onAuditBungScores) {
        setAuditResult(onAuditBungScores({ meetings, members, regionAliases }));
      }
      setTimeout(() => setCityFixNotice(''), 5000);
    } catch (err) {
      console.error(err);
      setCityFixNotice(`❌ 저장 실패: ${err.message || err}`);
    } finally {
      setIsSavingCityFix(null);
    }
  };

  const handleSaveRegionAlias = async (term, groupId) => {
    if (!onAdminUpdateConfig || !term) return;
    const targetId = Number(groupId || 1);
    const targetGroup = REGION_GROUPS.find((g) => g.id === targetId);
    if (!targetGroup) return;
    setIsSavingCityFix(`alias:${term}`);
    try {
      const nextAliases = { ...regionAliases, [term]: targetId };
      await onAdminUpdateConfig({ regionAliases: nextAliases });
      setCityFixNotice(
        `✅ 지역명 '${term}' → '${targetGroup.name}' 권역으로 연결되었습니다. (재동기화 시 점수 반영)`
      );
      if (onAuditBungScores) {
        setAuditResult(
          onAuditBungScores({ meetings, members, regionAliases: nextAliases })
        );
      }
      setTimeout(() => setCityFixNotice(''), 5000);
    } catch (err) {
      console.error(err);
      setCityFixNotice(`❌ 별칭 저장 실패: ${err.message || err}`);
    } finally {
      setIsSavingCityFix(null);
    }
  };

  const handleRemoveRegionAlias = async (term) => {
    if (!onAdminUpdateConfig || !term) return;
    setIsSavingCityFix(`alias:${term}`);
    try {
      const nextAliases = { ...regionAliases };
      delete nextAliases[term];
      await onAdminUpdateConfig({ regionAliases: nextAliases });
      setCityFixNotice(`🗑️ 별칭 '${term}' 연결이 해제되었습니다.`);
      if (onAuditBungScores) {
        setAuditResult(
          onAuditBungScores({ meetings, members, regionAliases: nextAliases })
        );
      }
      setTimeout(() => setCityFixNotice(''), 4000);
    } catch (err) {
      console.error(err);
      setCityFixNotice(`❌ 별칭 삭제 실패: ${err.message || err}`);
    } finally {
      setIsSavingCityFix(null);
    }
  };

  const filteredSettledMeetings = useMemo(() => {
    const q = regionMeetingQuery.trim().toLowerCase();
    const settled = meetings.filter((m) => m.status === 'settled');
    if (!q) return settled.slice(0, 20);
    return settled
      .filter(
        (m) =>
          String(m.id).includes(q) ||
          (m.title || '').toLowerCase().includes(q) ||
          (m.location || '').toLowerCase().includes(q) ||
          (m.region || '').toLowerCase().includes(q) ||
          (m.date || '').includes(q)
      )
      .slice(0, 30);
  }, [meetings, regionMeetingQuery]);

  const handleAdminExecuteReassign = async (e) => {
    e.preventDefault();
    if (!reassignSourceUid || !reassignNewUid.trim() || !onReassignMemberUid) return;
    setIsReassigning(true);
    try {
      await onReassignMemberUid(reassignSourceUid, reassignNewUid.trim());
      const sNick = sourceMember?.realName || reassignSourceUid;
      const dNick = destMember?.realName || reassignNewUid.trim();
      setActionFeedback(
        `✅ [${sNick}] 계정의 모든 이력(점수/출석/주최/가입일)이 [${dNick}] 계정으로 성공적으로 통합되었습니다!`
      );
      setReassignSourceUid('');
      setReassignNewUid('');
    } catch (err) {
      setActionFeedback(`❌ 계정 인계(합치기) 실패: ${err.message || err}`);
    } finally {
      setIsReassigning(false);
      setTimeout(() => setActionFeedback(''), 6000);
    }
  };

  const superAdminUids = Array.isArray(communityConfig?.superAdminUids)
    ? communityConfig.superAdminUids
    : [];

  const handleCopyUid = async (uidToCopy) => {
    try {
      await navigator.clipboard.writeText(uidToCopy);
      setCopiedUid(true);
      setTimeout(() => setCopiedUid(false), 2000);
    } catch {
      setCopiedUid(false);
    }
  };

  const handleSaveDriveBridge = (e) => {
    e.preventDefault();
    onAdminUpdateConfig({ googleDriveBridgeUrl: driveBridgeUrl.trim() });
    setActionFeedback('✅ 구글 드라이브 앨범 브릿지 URL이 저장되었습니다.');
    setTimeout(() => setActionFeedback(''), 3000);
  };

  const handleDownloadBackup = () => {
    const backupPayload = {
      version: '1.0.0',
      exportedAt: new Date().toISOString(),
      communityConfig,
      members,
      meetings
    };
    const blob = new Blob([JSON.stringify(backupPayload, null, 2)], {
      type: 'application/json'
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `healing78_backup_${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    setActionFeedback('✅ 전체 데이터 백업(JSON)이 다운로드되었습니다.');
    setTimeout(() => setActionFeedback(''), 3000);
  };

  const handleSyncStandardSeed = async () => {
    if (!onBatchSyncData) return;
    setIsSyncing(true);
    try {
      await onBatchSyncData(INITIAL_MEMBERS, INITIAL_MEETINGS, INITIAL_COMMUNITY_CONFIG);
      setActionFeedback(
        `✅ 공식 벙기록 표준 데이터(회원 ${INITIAL_MEMBERS.length}명, 모임 ${INITIAL_MEETINGS.length}건)가 Firestore 및 로컬에 완벽히 동기화되었습니다.`
      );
    } catch (err) {
      setActionFeedback(`❌ 동기화 중 오류가 발생했습니다: ${err.message || err}`);
    } finally {
      setIsSyncing(false);
      setTimeout(() => setActionFeedback(''), 5000);
    }
  };

  const handleEnrichLiveMembersOnly = async () => {
    if (!onBatchSyncData) return;
    setIsSyncing(true);
    try {
      const enrichedMap = new Map(INITIAL_MEMBERS.map((m) => [m.realName, m]));
      let count = 0;
      const mergedMembers = members.map((live) => {
        const enriched = enrichedMap.get(live.realName);
        if (enriched) {
          count++;
          return {
            ...live,
            city: enriched.city,
            homeCity: enriched.homeCity,
            maritalStatus: enriched.maritalStatus,
            gender: enriched.gender,
            joinedAt: enriched.joinedAt,
            entryBadge: enriched.entryBadge
          };
        }
        return live;
      });

      await onBatchSyncData(mergedMembers, meetings, communityConfig);
      setActionFeedback(
        `✅ 원천 입장로그(001.log) 기반으로 회원 ${count}명의 도시, 성별, 결혼여부, 가입일이 즉시 갱신되었습니다.`
      );
    } catch (err) {
      setActionFeedback(`❌ 회원 정보 갱신 중 오류가 발생했습니다: ${err.message || err}`);
    } finally {
      setIsSyncing(false);
      setTimeout(() => setActionFeedback(''), 5000);
    }
  };

  const handleParseAndSyncCustomText = async (e) => {
    e.preventDefault();
    if (!bungRawText.trim() || !onBatchSyncData) return;
    setIsSyncing(true);
    try {
      // 1. Host counts
      const hostCounts = {};
      const hostMatch = bungRawText.match(/🔥 누가 얼마나 벙을 쳤을까요\?([\s\S]*?)(?:2️⃣|$)/);
      if (hostMatch) {
        const lines = hostMatch[1].trim().split('\n');
        for (const line of lines) {
          const m = line.match(/^\s*(\d+)\s*:\s*(.+)$/);
          if (m) {
            const count = parseInt(m[1], 10);
            const names = m[2].trim().split(/\s+/);
            for (const name of names) {
              if (name) hostCounts[name] = count;
            }
          }
        }
      }

      // 2. Member scores & attendance
      const memberMatch = bungRawText.match(/1️⃣\s*개인별 벙기록([\s\S]*?)(?:🔥|2️⃣|$)/);
      const parsedMembersMap = new Map();
      if (memberMatch) {
        const lines = memberMatch[1].split('\n');
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed || trimmed.startsWith('벙점수') || trimmed.startsWith('괄호의')) continue;
          const colonIdx = trimmed.indexOf(':');
          if (colonIdx === -1) continue;
          const left = trimmed.slice(0, colonIdx).trim();
          const right = trimmed.slice(colonIdx + 1).trim();
          const scoreMatch = left.match(/^(\d+)/);
          if (!scoreMatch) continue;
          const score = parseInt(scoreMatch[1], 10);
          const tokenRegex = /([가-힣a-zA-Z0-9]+)(?:\((\d+)\))?/g;
          let tm;
          while ((tm = tokenRegex.exec(right)) !== null) {
            const name = tm[1];
            const attendance = tm[2] !== undefined ? parseInt(tm[2], 10) : score;
            if (!parsedMembersMap.has(name)) {
              parsedMembersMap.set(name, {
                name,
                totalScore: score,
                attendanceCount: attendance,
                expeditionScore: Math.max(0, score - attendance),
                hostCount: hostCounts[name] || 0
              });
            }
          }
        }
      }

      if (parsedMembersMap.size === 0) {
        setActionFeedback('⚠️ 텍스트에서 회원 데이터를 찾을 수 없습니다. 1️⃣ 개인별 벙기록 양식을 확인해 주세요.');
        setTimeout(() => setActionFeedback(''), 4000);
        setIsSyncing(false);
        return;
      }

      // Merge with current members
      const memberMapByRealName = new Map();
      for (const m of members) {
        memberMapByRealName.set(m.realName, { ...m });
      }

      let nextUidSeq = 1001 + members.length;
      for (const [name, stats] of parsedMembersMap.entries()) {
        if (memberMapByRealName.has(name)) {
          const existing = memberMapByRealName.get(name);
          existing.totalScore = stats.totalScore;
          existing.attendanceCount = stats.attendanceCount;
          existing.baseScore = stats.attendanceCount;
          existing.expeditionScore = stats.expeditionScore;
          if (stats.hostCount) existing.hostCount = stats.hostCount;
        } else {
          const newUid = `kakao:${nextUidSeq++}`;
          memberMapByRealName.set(name, {
            uid: newUid,
            realName: name,
            city: '서울',
            homeCity: '서울',
            maritalStatus: 'single',
            gender: '남',
            role: stats.totalScore >= 100 ? 'VIP' : 'Member',
            entryBadge: '0101',
            customBadge: '',
            bankAccount: '',
            attendanceCount: stats.attendanceCount,
            baseScore: stats.attendanceCount,
            expeditionScore: stats.expeditionScore,
            eventScore: 0,
            totalScore: stats.totalScore,
            monthlyScore: 0,
            hostCount: stats.hostCount || 0,
            joinedAt: '2024-01-01',
            unlockedAlbums: []
          });
        }
      }

      const mergedMembers = Array.from(memberMapByRealName.values());
      await onBatchSyncData(mergedMembers, meetings, communityConfig);
      setActionFeedback(
        `✅ 입력한 텍스트에서 회원 ${parsedMembersMap.size}명의 기록을 추출하여 전체 ${mergedMembers.length}명의 회원 DB에 성공적으로 동기화했습니다.`
      );
      setBungRawText('');
      setShowBungPasteBox(false);
    } catch (err) {
      setActionFeedback(`❌ 텍스트 파싱/동기화 실패: ${err.message || err}`);
    } finally {
      setIsSyncing(false);
      setTimeout(() => setActionFeedback(''), 5000);
    }
  };

  const handleAssignLeader = (targetUid) => {
    const targetMember = members.find((m) => m.uid === targetUid);
    const targetNick = targetMember ? formatMemberNickname(targetMember) : targetUid;
    onAdminUpdateMember(targetUid, { role: 'Leader' });
    setActionFeedback(`✅ ${targetNick} 님이 방장(Leader)으로 지정되었습니다.`);
    setTimeout(() => setActionFeedback(''), 3000);
  };

  const handleAddSuperUid = (e) => {
    e.preventDefault();
    const clean = newSuperUid.trim();
    if (!clean) return;
    if (superAdminUids.includes(clean)) {
      setActionFeedback('⚠️ 이미 등록된 슈퍼 어드민 UID입니다.');
      setTimeout(() => setActionFeedback(''), 3000);
      return;
    }
    const nextList = [...superAdminUids, clean];
    onAdminUpdateConfig({ superAdminUids: nextList });
    setNewSuperUid('');
    setActionFeedback(`✅ UID (${clean})가 슈퍼 어드민 화이트리스트에 추가되었습니다.`);
    setTimeout(() => setActionFeedback(''), 3000);
  };

  const handleRemoveSuperUid = (targetUid) => {
    const nextList = superAdminUids.filter((u) => u !== targetUid);
    onAdminUpdateConfig({ superAdminUids: nextList });
    setActionFeedback(`✅ UID (${targetUid})가 슈퍼 어드민 목록에서 제거되었습니다.`);
    setTimeout(() => setActionFeedback(''), 3000);
  };

  const handleSaveBadge = (targetUid) => {
    onAdminUpdateMember(targetUid, { customBadge: badgeInput.trim() });
    setEditingBadgeUid(null);
    setBadgeInput('');
    setActionFeedback('✅ 커스텀 뱃지가 업데이트되었습니다.');
    setTimeout(() => setActionFeedback(''), 2500);
  };

  const filteredMembers = members.filter((m) => {
    const nick = formatMemberNickname(m);
    const q = searchQuery.toLowerCase().trim();
    return (
      !q ||
      nick.toLowerCase().includes(q) ||
      m.realName.toLowerCase().includes(q) ||
      m.uid.toLowerCase().includes(q) ||
      (m.city || m.homeCity || '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="list-container">
      {/* Header */}
      <section className="list-section">
        <div className="section-title-row">
          <h2>마스터 관리 센터</h2>
          <span className="platform-badge" style={{ background: '#7c3aed', color: '#fff' }}>
            👑 Master
          </span>
        </div>
        <p className="sub-meta" style={{ marginTop: '4px' }}>
          최고관리자(Stealth SuperAdmin) 전용 콘솔입니다. 벙점수 무결성 검증, 회원 및 권한 관리, 시뮬레이터, 시스템 백업을 안전하게 제어합니다.
        </p>

        {actionFeedback && (
          <div className="success-banner" style={{ marginTop: '10px' }}>
            {actionFeedback}
          </div>
        )}

        {/* Master Navigation Subtab Bar */}
        <div
          className="subtab-bar"
          style={{
            marginTop: '14px',
            display: 'flex',
            gap: '6px',
            overflowX: 'auto',
            paddingBottom: '4px'
          }}
        >
          <button
            type="button"
            className={`subtab-btn ${masterSubTab === 'scores' ? 'active' : ''}`}
            onClick={() => setMasterSubTab('scores')}
          >
            🛡️ 벙점수 & 모임
            {auditResult && auditResult.drifts.length > 0 && (
              <span
                style={{
                  marginLeft: '5px',
                  background: '#ef4444',
                  color: '#fff',
                  borderRadius: '10px',
                  padding: '1px 6px',
                  fontSize: '0.6875rem',
                  fontWeight: 700
                }}
              >
                {auditResult.drifts.length}
              </span>
            )}
          </button>
          <button
            type="button"
            className={`subtab-btn ${masterSubTab === 'members' ? 'active' : ''}`}
            onClick={() => setMasterSubTab('members')}
          >
            👥 회원 & 계정 ({members.length})
          </button>
          <button
            type="button"
            className={`subtab-btn ${masterSubTab === 'simulation' ? 'active' : ''}`}
            onClick={() => setMasterSubTab('simulation')}
          >
            🧪 시뮬레이터 & 테스트
          </button>
          <button
            type="button"
            className={`subtab-btn ${masterSubTab === 'system' ? 'active' : ''}`}
            onClick={() => setMasterSubTab('system')}
          >
            ⚙️ 시스템 & 백업
          </button>
        </div>
      </section>

      {/* ======================================================== */}
      {/* 1. 🛡️ 벙점수 & 모임 서브탭 */}
      {/* ======================================================== */}
      {masterSubTab === 'scores' && (
      <section className="list-section" style={{ background: '#f0fdf4', border: '1px solid #bbf7d0' }}>
        <div className="section-title-row">
          <h3 style={{ margin: 0, color: '#166534', display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span>🛡️ 벙점수 무결성 검증 & 원천 데이터 동기화 센터</span>
          </h3>
          <span className="platform-badge" style={{ background: '#15803d', color: '#fff' }}>
            SSOT Engine
          </span>
        </div>
        <p className="sub-meta" style={{ marginTop: '6px', marginBottom: '12px', lineHeight: 1.5, color: '#14532d' }}>
          850회 이상의 전체 마감 벙(모임) 원천 기록을 기반으로 모든 참가자의 <strong>벙점수(기본 점수 + 권역별 원정 점수)</strong>와 <strong>출석/호스트 횟수</strong>를 멱등(Idempotent)하게 재계산하여 현재 저장된 값과의 불일치를 분석하고, 원천 데이터 오류 수정 시 언제든 안전하게 일괄 보정합니다.
        </p>

        {/* 1. 요약 메트릭 카드 3개 */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: '8px', marginBottom: '12px' }}>
          <div style={{ padding: '10px', background: '#ffffff', border: '1px solid #dcfce7', borderRadius: '8px', textAlign: 'center' }}>
            <div style={{ fontSize: '0.6875rem', color: '#64748b' }}>마감 벙 기록</div>
            <strong style={{ fontSize: '1rem', color: '#0f172a' }}>
              {meetings.filter((m) => m.status === 'settled').length}건
            </strong>
          </div>
          <div style={{ padding: '10px', background: '#ffffff', border: '1px solid #dcfce7', borderRadius: '8px', textAlign: 'center' }}>
            <div style={{ fontSize: '0.6875rem', color: '#64748b' }}>등록 회원 수</div>
            <strong style={{ fontSize: '1rem', color: '#0f172a' }}>
              {members.length}명
            </strong>
          </div>
          <div style={{ padding: '10px', background: '#ffffff', border: '1px solid #dcfce7', borderRadius: '8px', textAlign: 'center' }}>
            <div style={{ fontSize: '0.6875rem', color: '#64748b' }}>탐지된 불일치(Drift)</div>
            <strong style={{ fontSize: '1rem', color: auditResult ? (auditResult.drifts.length > 0 ? '#ef4444' : '#16a34a') : '#64748b' }}>
              {auditResult ? `${auditResult.drifts.length}명` : '검사 전'}
            </strong>
          </div>
        </div>

        {/* 2. 컨트롤 버튼 그룹 */}
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '12px' }}>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            style={{ background: '#0284c7', borderColor: '#0369a1' }}
            disabled={isAuditing}
            onClick={handleRunAudit}
          >
            {isAuditing ? '분석 중...' : '🔍 실시간 불일치 분석 (Dry-Run)'}
          </button>

          {auditResult && (
            <button
              type="button"
              className="btn btn-outline btn-sm"
              style={{ fontSize: '0.75rem', background: '#ffffff' }}
              onClick={() => setShowAnomalies((prev) => !prev)}
            >
              {showAnomalies
                ? '⚠️ 원천 이상치 닫기'
                : `⚠️ 원천 이상치 보기 (${
                    auditResult.anomalies.unrecognizedRegionMeetings.length +
                    auditResult.anomalies.emptyAttendeeMeetings.length +
                    auditResult.anomalies.missingHomeCityMembers.length +
                    (auditResult.anomalies.unrecognizedCityMembers?.length || 0)
                  }건)`}
            </button>
          )}

          <button
            type="button"
            className="btn btn-outline btn-sm"
            style={{ color: '#dc2626', borderColor: '#fca5a5', background: '#ffffff', fontWeight: 600 }}
            disabled={isRecalculating}
            onClick={() =>
              runArmed('recalculate-all-scores', handleExecuteRecalculation)
            }
          >
            {isRecalculating
              ? '동기화 반영 중...'
              : isArmed('recalculate-all-scores')
              ? '확인: 전체 벙점수 일괄 재동기화 실행'
              : '⚡ 원천 기준 전체 재동기화'}
          </button>
        </div>

        {/* 3. 원천 데이터 이상치(Anomaly) 세부 리포트 (토글) */}
        {showAnomalies && auditResult && (
          <div style={{ padding: '12px', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '8px', marginBottom: '12px', fontSize: '0.75rem' }}>
            <strong style={{ color: '#b45309' }}>⚠️ 원천 데이터 이상치 검사 결과</strong>
            <div style={{ marginTop: '6px', display: 'flex', flexDirection: 'column', gap: '4px', color: '#78350f' }}>
              <div>· 권역 미감지 마감 벙: {auditResult.anomalies.unrecognizedRegionMeetings.length}건 {auditResult.anomalies.unrecognizedRegionMeetings.map(m => `[#${m.id} ${m.title}]`).join(', ')}</div>
              <div>· 참석자 0명 마감 벙: {auditResult.anomalies.emptyAttendeeMeetings.length}건 {auditResult.anomalies.emptyAttendeeMeetings.map(m => `[#${m.id} ${m.title}]`).join(', ')}</div>
              <div>· 거주지(시/군/구) 미기재 회원: {auditResult.anomalies.missingHomeCityMembers.length}명 {auditResult.anomalies.missingHomeCityMembers.map(m => `${m.name}`).slice(0, 10).join(', ')}</div>
              <div>
                · 권역 추출 실패 거주지 회원: {auditResult.anomalies.unrecognizedCityMembers?.length || 0}명
                {auditResult.anomalies.unrecognizedCityMembers?.length > 0 &&
                  ` (${auditResult.anomalies.unrecognizedCityMembers
                    .slice(0, 10)
                    .map((m) => `${m.name}[${m.rawInput}]`)
                    .join(', ')})`}
              </div>
            </div>
          </div>
        )}

        {/* 4. 불일치(Drift) 분석 결과 리포트 테이블 */}
        {auditResult && (
          <div style={{ background: '#ffffff', border: '1px solid #cbd5e1', borderRadius: '8px', overflow: 'hidden' }}>
            <div style={{ padding: '10px 12px', background: '#f8fafc', borderBottom: '1px solid #e2e8f0', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: '0.7812rem', fontWeight: 700, color: '#1e293b' }}>
                {auditResult.drifts.length === 0
                  ? '🎉 완벽합니다! 모든 참가자의 벙점수가 원천 벙기록과 100% 일치합니다.'
                  : `⚠️ 불일치 감지 회원 (${auditResult.drifts.length}명)`}
              </span>
              {auditResult.drifts.length > 0 && (
                <span className="sub-meta" style={{ fontSize: '0.6875rem' }}>
                  재동기화 시 아래 계산값으로 자동 보정됩니다
                </span>
              )}
            </div>

            {auditResult.drifts.length > 0 && (
              <div style={{ maxHeight: '280px', overflowY: 'auto' }}>
                <table className="settle-data-table" style={{ margin: 0, fontSize: '0.75rem' }}>
                  <thead>
                    <tr style={{ background: '#f1f5f9' }}>
                      <th style={{ width: '25%' }}>회원명</th>
                      <th style={{ width: '25%', textAlign: 'center' }}>현재 벙점수</th>
                      <th style={{ width: '25%', textAlign: 'center' }}>원천 재계산</th>
                      <th style={{ width: '25%', textAlign: 'right' }}>변동 차액</th>
                    </tr>
                  </thead>
                  <tbody>
                    {auditResult.drifts.map((d) => (
                      <tr key={d.uid} style={{ borderBottom: '1px solid #f1f5f9' }}>
                        <td>
                          <strong>{d.realName}</strong> {d.nickname ? `(${d.nickname})` : ''}
                          <div className="sub-meta" style={{ fontSize: '0.6562rem' }}>
                            출석 {d.current.attendance}회 → {d.calculated.attendance}회
                          </div>
                        </td>
                        <td style={{ textAlign: 'center', color: '#64748b' }}>
                          {d.current.total}점
                          <div style={{ fontSize: '0.625rem', color: '#94a3b8' }}>
                            (기본 {d.current.base} / 원정 {d.current.expedition})
                          </div>
                        </td>
                        <td style={{ textAlign: 'center', fontWeight: 700, color: '#0f172a' }}>
                          {d.calculated.total}점
                          <div style={{ fontSize: '0.625rem', color: '#0284c7' }}>
                            (기본 {d.calculated.base} / 원정 {d.calculated.expedition})
                          </div>
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          <span
                            className="platform-badge"
                            style={{
                              fontSize: '0.6875rem',
                              fontWeight: 700,
                              background: d.diffTotal > 0 ? '#dcfce7' : d.diffTotal < 0 ? '#fee2e2' : '#f1f5f9',
                              color: d.diffTotal > 0 ? '#15803d' : d.diffTotal < 0 ? '#b91c1c' : '#475569',
                              borderColor: d.diffTotal > 0 ? '#86efac' : d.diffTotal < 0 ? '#fca5a5' : '#cbd5e1'
                            }}
                          >
                            {d.diffTotal > 0 ? `+${d.diffTotal}점` : `${d.diffTotal}점`}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* 5. 특정 회원 1인 벙점수 단독 재계산 (개별 복원) */}
        <div
          style={{
            marginTop: '16px',
            padding: '14px',
            background: '#ffffff',
            border: '1px solid #cbd5e1',
            borderRadius: '8px'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
            <span style={{ fontSize: '0.9375rem' }}>👤</span>
            <strong style={{ fontSize: '0.8438rem', color: '#1e293b' }}>
              특정 회원 1인 벙점수 단독 재계산 (개별 복원)
            </strong>
          </div>
          <p className="sub-meta" style={{ marginBottom: '12px', lineHeight: 1.5 }}>
            강퇴자(예: 으쓱), 탈퇴자, 일반 회원 중 벙점수가 누락되었거나 최신화가 필요한 회원을 선택하면, 해당 회원의 참석 모임을 역추적하여 점수를 단독 복원합니다.
          </p>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center', marginBottom: '10px' }}>
            <select
              style={{
                flex: '1 1 260px',
                padding: '8px 12px',
                fontSize: '0.8125rem',
                border: '1px solid #cbd5e1',
                borderRadius: '6px',
                background: '#ffffff'
              }}
              value={singleRecalcUid}
              onChange={(e) => setSingleRecalcUid(e.target.value)}
            >
              {members.map((m) => (
                <option key={m.uid} value={m.uid}>
                  {formatMemberNickname(m)} [{ROLE_META[m.role]?.label || m.role || '회원'}] (현재 {m.totalScore}점 / {m.attendanceCount || 0}회)
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              style={{ background: '#ffffff', color: '#0284c7', borderColor: '#38bdf8', fontWeight: 600, padding: '8px 14px' }}
              disabled={isSingleRecalculating || !singleRecalcUid}
              onClick={handleSingleRecalculate}
            >
              {isSingleRecalculating ? '점수 역추적 재계산 중...' : '⚡ 이 회원의 점수 최신화'}
            </button>
          </div>
          {singleRecalcNotice && (
            <div
              style={{
                padding: '8px 12px',
                background: '#dcfce7',
                color: '#166534',
                border: '1px solid #bbf7d0',
                borderRadius: '6px',
                fontSize: '0.7812rem',
                fontWeight: 600
              }}
            >
              {singleRecalcNotice}
            </div>
          )}
        </div>

        {/* 6. 마감 모임 권역 검색 및 수동 지정 / 즉시 재정산 */}
        <div
          style={{
            marginTop: '16px',
            padding: '14px',
            background: '#ffffff',
            border: '1px solid #cbd5e1',
            borderRadius: '8px'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
            <span style={{ fontSize: '0.9375rem' }}>📍</span>
            <strong style={{ fontSize: '0.8438rem', color: '#1e293b' }}>
              마감 모임 권역 검색 및 수동 교정 / 즉시 재정산
            </strong>
          </div>
          <p className="sub-meta" style={{ marginBottom: '12px', lineHeight: 1.5 }}>
            과거 장소명이 불분명하여 권역이 잘못 인식된 모임을 검색하여 올바른 권역(예: 서울·경기, 충청·대전 등)을 부여하고 즉시 참석자 점수를 재정산할 수 있습니다.
          </p>
          <div style={{ marginBottom: '12px' }}>
            <input
              type="text"
              placeholder="모임 제목, 장소, 일시, 또는 모임 ID 검색 (예: 영등포, 수수루, 2610...)"
              value={regionMeetingQuery}
              onChange={(e) => setRegionMeetingQuery(e.target.value)}
              style={{
                width: '100%',
                padding: '8px 12px',
                fontSize: '0.8125rem',
                border: '1px solid #cbd5e1',
                borderRadius: '6px'
              }}
            />
          </div>

          {meetingRegionNotice && (
            <div
              style={{
                padding: '8px 12px',
                background: '#dcfce7',
                color: '#166534',
                border: '1px solid #bbf7d0',
                borderRadius: '6px',
                fontSize: '0.7812rem',
                marginBottom: '10px',
                fontWeight: 600
              }}
            >
              {meetingRegionNotice}
            </div>
          )}

          <div style={{ maxHeight: '340px', overflowY: 'auto', border: '1px solid #e2e8f0', borderRadius: '6px' }}>
            <table className="settle-data-table" style={{ margin: 0, fontSize: '0.75rem' }}>
              <thead>
                <tr style={{ background: '#f8fafc' }}>
                  <th style={{ width: '40%' }}>모임 정보</th>
                  <th style={{ width: '22%', textAlign: 'center' }}>감지 / 현재 권역</th>
                  <th style={{ width: '38%', textAlign: 'right' }}>권역 지정 및 재정산</th>
                </tr>
              </thead>
              <tbody>
                {filteredSettledMeetings.map((mtg) => {
                  const det = detectMeetingRegion(mtg);
                  const autoDetectedName = det.recognized ? (det.matchedKeyword || det.group?.name) : '미감지';
                  const currentSavedRegion = mtg.region || '';
                  const currentSelected = meetingRegionDrafts[mtg.id] || currentSavedRegion || autoDetectedName || '서울·경기';
                  const isProcessing = isProcessingMeetingRegion === mtg.id;

                  return (
                    <tr key={mtg.id}>
                      <td>
                        <div style={{ fontWeight: 600, color: '#0f172a' }}>
                          #{mtg.id} {mtg.title}
                        </div>
                        <div style={{ fontSize: '0.6875rem', color: '#64748b', marginTop: '2px' }}>
                          {mtg.date} · 장소: {mtg.location || mtg.placeDetail || '미기재'}
                        </div>
                      </td>
                      <td style={{ textAlign: 'center' }}>
                        {currentSavedRegion ? (
                          <span
                            className="platform-badge"
                            style={{ background: '#dbeafe', color: '#1e40af', borderColor: '#93c5fd' }}
                          >
                            수동: {currentSavedRegion}
                          </span>
                        ) : (
                          <span
                            className="platform-badge"
                            style={{ background: '#f1f5f9', color: '#475569' }}
                          >
                            자동: {autoDetectedName}
                          </span>
                        )}
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                          <select
                            style={{
                              fontSize: '0.7188rem',
                              padding: '3px 6px',
                              borderRadius: '4px',
                              border: '1px solid #cbd5e1',
                              background: '#ffffff'
                            }}
                            value={currentSelected}
                            onChange={(e) =>
                              setMeetingRegionDrafts({
                                ...meetingRegionDrafts,
                                [mtg.id]: e.target.value
                              })
                            }
                          >
                            {REGION_GROUPS.map((g) => (
                              <option key={g.id} value={g.name}>
                                {g.name}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            className="btn btn-outline btn-xs"
                            style={{ fontSize: '0.6875rem', padding: '3px 6px', background: '#ffffff' }}
                            disabled={isProcessing}
                            onClick={() => handleSaveMeetingRegionOnly(mtg.id, currentSelected)}
                            title="권역명만 저장합니다 (추후 전체 재동기화 시 반영)"
                          >
                            {isProcessing ? '...' : '권역저장'}
                          </button>
                          <button
                            type="button"
                            className="btn btn-primary btn-xs"
                            style={{ fontSize: '0.6875rem', padding: '3px 6px', background: '#0284c7', borderColor: '#0369a1' }}
                            disabled={isProcessing}
                            onClick={() => handleResettleMeetingRegionAction(mtg.id, currentSelected)}
                            title="이 모임 참가자들의 점수를 즉시 재정산합니다"
                          >
                            {isProcessing ? '처리중...' : '재정산 ⚡'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* 7. 거주지 권역 미인식 · 미기재 회원 및 동적 별칭(Alias) 관리 */}
        <div
          style={{
            marginTop: '16px',
            padding: '14px',
            background: '#ffffff',
            border: '1px solid #cbd5e1',
            borderRadius: '8px'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap', marginBottom: '8px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span style={{ fontSize: '0.9375rem' }}>🏙️</span>
              <strong style={{ fontSize: '0.8438rem', color: '#1e293b' }}>
                거주지 권역 미인식 · 미기재 회원 및 지역명 관리
              </strong>
            </div>
            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
              <span className="platform-badge" style={{ background: '#fef3c7', color: '#92400e', borderColor: '#fcd34d' }}>
                권역 미인식 {memberCityIssues.unrecognized.length}명
              </span>
              <span className="platform-badge" style={{ background: '#fee2e2', color: '#991b1b', borderColor: '#fca5a5' }}>
                거주지 미기재 {memberCityIssues.missing.length}명
              </span>
            </div>
          </div>
          <p className="sub-meta" style={{ marginBottom: '12px', lineHeight: 1.5 }}>
            약어·오타 등으로 권역 추출에 실패했거나 거주지가 비어 있는 회원을 확인하고 즉시 수정할 수 있습니다. 추출 불가 지역명을 권역에 연결해 두면 코드 수정 없이도 즉시 점수 계산에 반영됩니다.
          </p>

          {cityFixNotice && (
            <div
              style={{
                padding: '8px 12px',
                background: cityFixNotice.startsWith('❌') ? '#fee2e2' : '#dcfce7',
                color: cityFixNotice.startsWith('❌') ? '#991b1b' : '#166534',
                border: `1px solid ${cityFixNotice.startsWith('❌') ? '#fca5a5' : '#bbf7d0'}`,
                borderRadius: '6px',
                fontSize: '0.7812rem',
                marginBottom: '10px',
                fontWeight: 600
              }}
            >
              {cityFixNotice}
            </div>
          )}

          {/* 7-1. 추출 불가 지역명 리스트 & 일괄 권역 연결 */}
          {memberCityIssues.terms.length > 0 && (
            <div style={{ marginBottom: '12px', padding: '10px 12px', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '6px' }}>
              <div style={{ fontSize: '0.75rem', fontWeight: 700, color: '#92400e', marginBottom: '8px' }}>
                ⚠️ 권역 추출 실패 지역명 ({memberCityIssues.terms.length}종) — 권역 연결로 일괄 해결
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                {memberCityIssues.terms.map((item) => {
                  const selectedGroupId = aliasGroupDrafts[item.term] || 1;
                  const busy = isSavingCityFix === `alias:${item.term}`;
                  return (
                    <div
                      key={item.term}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '8px',
                        flexWrap: 'wrap',
                        padding: '6px 8px',
                        background: '#ffffff',
                        border: '1px solid #fde68a',
                        borderRadius: '6px',
                        fontSize: '0.75rem'
                      }}
                    >
                      <div>
                        <strong style={{ color: '#b45309' }}>"{item.term}"</strong>
                        <span style={{ marginLeft: '6px', color: '#64748b' }}>
                          ({item.count}명: {item.members.slice(0, 4).map((m) => m.name).join(', ')}
                          {item.members.length > 4 ? ` 외 ${item.members.length - 4}명` : ''})
                        </span>
                      </div>
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                        <select
                          style={{
                            fontSize: '0.7188rem',
                            padding: '3px 6px',
                            borderRadius: '4px',
                            border: '1px solid #cbd5e1',
                            background: '#ffffff'
                          }}
                          value={selectedGroupId}
                          onChange={(e) =>
                            setAliasGroupDrafts((prev) => ({
                              ...prev,
                              [item.term]: Number(e.target.value)
                            }))
                          }
                        >
                          {REGION_GROUPS.map((g) => (
                            <option key={g.id} value={g.id}>
                              {g.name}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          className="btn btn-primary btn-xs"
                          style={{ fontSize: '0.6875rem', padding: '3px 8px', background: '#d97706', borderColor: '#b45309' }}
                          disabled={busy}
                          onClick={() => handleSaveRegionAlias(item.term, selectedGroupId)}
                        >
                          {busy ? '저장중...' : '권역 연결'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* 7-2. 현재 등록된 동적 지역 별칭 목록 */}
          {Object.keys(regionAliases).length > 0 && (
            <div style={{ marginBottom: '12px', padding: '8px 10px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '6px', fontSize: '0.7188rem' }}>
              <div style={{ fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
                🔗 등록된 커스텀 지역 별칭 ({Object.keys(regionAliases).length}건)
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                {Object.entries(regionAliases).map(([term, groupId]) => {
                  const grp = REGION_GROUPS.find((g) => g.id === Number(groupId));
                  return (
                    <span
                      key={term}
                      className="platform-badge"
                      style={{ background: '#e0f2fe', color: '#0369a1', borderColor: '#7dd3fc', display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                    >
                      <span>{term} → {grp ? grp.name : `권역#${groupId}`}</span>
                      <button
                        type="button"
                        onClick={() => handleRemoveRegionAlias(term)}
                        style={{ border: 'none', background: 'transparent', color: '#0369a1', cursor: 'pointer', fontWeight: 700, padding: 0, fontSize: '0.75rem' }}
                        title="별칭 연결 해제"
                      >
                        ×
                      </button>
                    </span>
                  );
                })}
              </div>
            </div>
          )}

          {/* 7-3. 회원별 거주지 이상치 필터 & 테이블 */}
          <div style={{ display: 'flex', gap: '6px', marginBottom: '8px', flexWrap: 'wrap' }}>
            {[
              { key: 'all', label: `전체 (${memberCityIssues.all.length})` },
              { key: 'unrecognized', label: `권역 미인식 (${memberCityIssues.unrecognized.length})` },
              { key: 'missing', label: `거주지 미기재 (${memberCityIssues.missing.length})` }
            ].map((tab) => (
              <button
                key={tab.key}
                type="button"
                className={`btn btn-xs ${cityIssueFilter === tab.key ? 'btn-primary' : 'btn-outline'}`}
                style={{ fontSize: '0.7188rem', padding: '4px 10px' }}
                onClick={() => setCityIssueFilter(tab.key)}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {memberCityIssues.filtered.length === 0 ? (
            <div style={{ padding: '14px', textAlign: 'center', fontSize: '0.7812rem', color: '#166534', background: '#f0fdf4', borderRadius: '6px', border: '1px solid #bbf7d0' }}>
              🎉 모든 활동 회원의 거주 지역이 정상적으로 권역에 매칭되었습니다!
            </div>
          ) : (
            <div style={{ maxHeight: '320px', overflowY: 'auto', border: '1px solid #e2e8f0', borderRadius: '6px' }}>
              <table className="settle-data-table" style={{ margin: 0, fontSize: '0.75rem' }}>
                <thead>
                  <tr style={{ background: '#f8fafc' }}>
                    <th style={{ width: '32%' }}>회원</th>
                    <th style={{ width: '24%', textAlign: 'center' }}>현재 거주지</th>
                    <th style={{ width: '44%', textAlign: 'right' }}>지역명 직접 수정</th>
                  </tr>
                </thead>
                <tbody>
                  {memberCityIssues.filtered.map((item) => {
                    const draftVal = cityFixDrafts[item.uid] ?? item.rawInput;
                    const busy = isSavingCityFix === item.uid;
                    return (
                      <tr key={item.uid}>
                        <td>
                          <div style={{ fontWeight: 600, color: '#0f172a' }}>
                            {item.realName} {item.nickname ? `(${item.nickname})` : ''}
                          </div>
                          <div style={{ fontSize: '0.6562rem', color: '#64748b' }}>
                            {ROLE_META[item.role]?.label || item.role}
                          </div>
                        </td>
                        <td style={{ textAlign: 'center' }}>
                          {item.issueType === 'missing' ? (
                            <span className="platform-badge" style={{ background: '#fee2e2', color: '#991b1b', borderColor: '#fca5a5' }}>
                              미기재
                            </span>
                          ) : (
                            <span className="platform-badge" style={{ background: '#fef3c7', color: '#92400e', borderColor: '#fcd34d' }}>
                              미인식: {item.rawInput}
                            </span>
                          )}
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', width: '100%', maxWidth: '260px', justifyContent: 'flex-end' }}>
                            <div style={{ flex: 1, minWidth: '140px', textAlign: 'left' }}>
                              <RegionInput
                                id={`fix-city-${item.uid}`}
                                value={draftVal}
                                placeholder="표준 지역명 입력"
                                onChange={(val) =>
                                  setCityFixDrafts((prev) => ({
                                    ...prev,
                                    [item.uid]: val
                                  }))
                                }
                              />
                            </div>
                            <button
                              type="button"
                              className="btn btn-primary btn-xs"
                              style={{ fontSize: '0.6875rem', padding: '6px 10px', whiteSpace: 'nowrap' }}
                              disabled={busy}
                              onClick={() => handleSaveMemberCity(item)}
                            >
                              {busy ? '...' : '저장'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>
      )}

      {/* ======================================================== */}
      {/* 2. 👥 회원 & 계정 서브탭 */}
      {/* ======================================================== */}
      {masterSubTab === 'members' && (
        <>
          {/* Section 3: Master Member Management & Impersonation */}
      <section className="list-section">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
          <h3 style={{ margin: 0 }}>전체 회원 관리 & 시점 열람(Impersonate)</h3>
          <span className="sub-meta">총 {members.length}명 ({filteredMembers.length}명 표시)</span>
        </div>

        <div className="filter-bar" style={{ marginTop: 0, marginBottom: '12px' }}>
          <input
            type="text"
            placeholder="회원 이름, 닉네임, UID, 거주지역 검색..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>

        <div className="divider-list">
          {filteredMembers.map((m) => {
            const isMe = m.uid === currentUser?.uid;
            const isEditingBadge = editingBadgeUid === m.uid;

            return (
              <div key={m.uid} className="list-item-row admin-member-row">
                <div className="admin-member-info">
                  <div className="rank-name-line">
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        width: '26px',
                        height: '26px',
                        borderRadius: '50%',
                        background: getAvatarBg(m.uid),
                        color: '#fff',
                        fontWeight: 700,
                        fontSize: '0.75rem',
                        marginRight: '6px'
                      }}
                    >
                      {m.realName?.slice(0, 1) || '회'}
                    </span>
                    <strong>{formatMemberNickname(m)}</strong>
                    <span
                      className="role-pill"
                      style={{
                        backgroundColor:
                          ROLE_META[m.role]?.badgeColor || 'var(--role-member, #64748b)'
                      }}
                    >
                      {ROLE_META[m.role]?.label || '일반회원'}
                    </span>
                    {m.customBadge && (
                      <span className="role-pill" style={{ backgroundColor: '#0284c7' }}>
                        {m.customBadge}
                      </span>
                    )}
                  </div>
                  <div className="sub-meta">
                    UID: <span style={{ fontFamily: 'monospace' }}>{m.uid}</span> · 거주지역: {m.city || m.homeCity} ·
                    참석 {m.attendanceCount}회 · 총점 {m.totalScore}점 (기본 {m.baseScore} / 원정 {m.expeditionScore} / 이벤트 {m.eventScore})
                  </div>
                </div>

                <div className="admin-member-controls">
                  <div style={{ display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' }}>
                    {/* Impersonate Button */}
                    {!isMe && onImpersonateUser && (
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        style={{ fontSize: '0.6875rem', padding: '4px 8px' }}
                        onClick={() => onImpersonateUser(m.uid)}
                        title="해당 회원의 시점으로 화면을 열람합니다."
                      >
                        👁️ 이 회원으로 보기
                      </button>
                    )}

                    {/* Assign Leader Button */}
                    {m.role !== 'Leader' && (
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        style={{ fontSize: '0.6875rem', padding: '4px 8px', color: '#f59e0b' }}
                        onClick={() =>
                          runArmed(`assign-leader:${m.uid}`, () =>
                            handleAssignLeader(m.uid)
                          )
                        }
                        title="해당 회원을 방장(Leader)으로 지정합니다."
                      >
                        {isArmed(`assign-leader:${m.uid}`) ? '지정 확인' : '👑 방장 지정'}
                      </button>
                    )}

                    {/* Role Dropdown */}
                    <div className="control-inline">
                      <label htmlFor={`super-role-${m.uid}`}>등급</label>
                      <select
                        id={`super-role-${m.uid}`}
                        value={m.role}
                        onChange={(e) =>
                          onAdminUpdateMember(m.uid, { role: e.target.value })
                        }
                      >
                        {ROLE_KEYS.map((roleKey) => (
                          <option key={roleKey} value={roleKey}>
                            {ROLE_META[roleKey].label} ({roleKey})
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Custom Badge Edit */}
                    {isEditingBadge ? (
                      <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
                        <input
                          type="text"
                          placeholder="커스텀 뱃지..."
                          value={badgeInput}
                          onChange={(e) => setBadgeInput(e.target.value)}
                          style={{ width: '100px', padding: '2px 6px', fontSize: '0.75rem' }}
                        />
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          style={{ padding: '2px 6px', fontSize: '0.6875rem' }}
                          onClick={() => handleSaveBadge(m.uid)}
                        >
                          저장
                        </button>
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          style={{ padding: '2px 6px', fontSize: '0.6875rem' }}
                          onClick={() => setEditingBadgeUid(null)}
                        >
                          취소
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        style={{ fontSize: '0.6875rem', padding: '4px 8px' }}
                        onClick={() => {
                          setEditingBadgeUid(m.uid);
                          setBadgeInput(m.customBadge || '');
                        }}
                      >
                        🏷️ 뱃지
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

          {/* Section 1-4: Kakao UID Account Reassignment Console */}
      <section className="list-section">
        <div className="section-title-row">
          <h3 style={{ marginBottom: '4px' }}>카카오 UID 계정 인계(합치기) 도구</h3>
          <span className="platform-badge" style={{ background: '#0284c7', color: '#fff' }}>
            🔗 계정 통합
          </span>
        </div>
        <p className="sub-meta" style={{ marginBottom: '12px' }}>
          카카오 로그인으로 생성된 신규 계정에 과거 벙기록/점수/출석/가입일 데이터를 통째로 합칩니다.
          새 계정이 최고관리자(슈퍼어드민)인 경우 슈퍼 권한이 그대로 유지되며, 원본 과거 계정은 안전하게 정리됩니다.
        </p>

        <form onSubmit={handleAdminExecuteReassign} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '12px' }}>
            {/* Step 1: Source */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <label style={{ fontSize: '0.8125rem', fontWeight: 600, color: 'var(--color-text-primary, #1e293b)' }}>
                1️⃣ 원본 계정 (점수/이력을 가져올 이전 계정)
              </label>
              <select
                value={reassignSourceUid}
                onChange={(e) => setReassignSourceUid(e.target.value)}
                style={{ padding: '8px 10px', fontSize: '0.8125rem', borderRadius: '6px', border: '1px solid #cbd5e1' }}
              >
                <option value="">-- 이전할 원본 계정 선택 --</option>
                {members.map((m) => (
                  <option key={m.uid} value={m.uid}>
                    {formatMemberNickname(m)} ({m.totalScore || 0}점 / {m.attendanceCount || 0}회 출석 / {m.uid})
                  </option>
                ))}
              </select>
            </div>

            {/* Step 2: Destination */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <label style={{ fontSize: '0.8125rem', fontWeight: 600, color: 'var(--color-text-primary, #1e293b)' }}>
                  2️⃣ 대상 계정 (이전받을 실제 로그인 새 계정)
                </label>
                <button
                  type="button"
                  onClick={() => setManualUidMode(!manualUidMode)}
                  style={{
                    border: 'none',
                    background: 'transparent',
                    fontSize: '0.6875rem',
                    color: '#6366f1',
                    cursor: 'pointer',
                    textDecoration: 'underline'
                  }}
                >
                  {manualUidMode ? '목록에서 선택하기' : '직접 UID 입력하기'}
                </button>
              </div>

              {manualUidMode ? (
                <input
                  type="text"
                  placeholder="예: kakao:3948572910"
                  value={reassignNewUid}
                  onChange={(e) => setReassignNewUid(e.target.value)}
                  style={{ padding: '8px 10px', fontSize: '0.8125rem', borderRadius: '6px', border: '1px solid #cbd5e1' }}
                />
              ) : (
                <select
                  value={reassignNewUid}
                  onChange={(e) => setReassignNewUid(e.target.value)}
                  style={{ padding: '8px 10px', fontSize: '0.8125rem', borderRadius: '6px', border: '1px solid #cbd5e1' }}
                >
                  <option value="">-- 이전받을 새 계정 선택 --</option>
                  {members
                    .filter((m) => m.uid !== reassignSourceUid)
                    .map((m) => {
                      const isSuper = superAdminUids.includes(m.uid);
                      return (
                        <option key={m.uid} value={m.uid}>
                          {isSuper ? '👑 [슈퍼어드민] ' : ''}{formatMemberNickname(m)} ({m.totalScore || 0}점 / {m.uid})
                        </option>
                      );
                    })}
                </select>
              )}
            </div>
          </div>

          {/* Merge Preview Box */}
          {sourceMember && (
            <div
              style={{
                padding: '12px',
                borderRadius: '8px',
                background: 'var(--color-bg-secondary, #f8fafc)',
                border: '1px solid var(--color-border, #e2e8f0)',
                fontSize: '0.8125rem',
                lineHeight: '1.6'
              }}
            >
              <div style={{ fontWeight: 600, color: 'var(--color-text-primary, #1e293b)', marginBottom: '8px' }}>
                🔍 계정 통합 미리보기
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '10px' }}>
                <div style={{ background: '#fef2f2', border: '1px solid #fecaca', padding: '10px', borderRadius: '6px' }}>
                  <div style={{ fontWeight: 700, color: '#991b1b', marginBottom: '4px' }}>
                    [원본 계정] {formatMemberNickname(sourceMember)}
                  </div>
                  <div>📊 점수: <strong>{sourceMember.totalScore || 0}점</strong> (출석 {sourceMember.attendanceCount || 0}회 / 주최 {sourceMember.hostCount || 0}회)</div>
                  <div>📅 최초 가입일: <strong>{sourceMember.joinedAt || '2024-01-26'}</strong> (뱃지: {sourceMember.entryBadge || '-'})</div>
                  <div>🏷️ 등급: {sourceMember.role}</div>
                  <div style={{ fontFamily: 'monospace', fontSize: '0.6875rem', color: '#64748b', marginTop: '4px' }}>UID: {sourceMember.uid}</div>
                </div>

                <div style={{ background: '#eef2ff', border: '1px solid #c7d2fe', padding: '10px', borderRadius: '6px' }}>
                  <div style={{ fontWeight: 700, color: '#3730a3', marginBottom: '4px' }}>
                    [이전받을 계정] {destMember ? formatMemberNickname(destMember) : (reassignNewUid || '새 계정 선택 대기중')}
                  </div>
                  <div>📊 현재 점수: <strong>{destMember?.totalScore || 0}점</strong></div>
                  <div>👑 슈퍼어드민 여부: {destMember && superAdminUids.includes(destMember.uid) ? '✅ 최고관리자 계정 유지됨' : '일반/운영진'}</div>
                  <div style={{ fontFamily: 'monospace', fontSize: '0.6875rem', color: '#64748b', marginTop: '4px' }}>UID: {reassignNewUid || '미선택'}</div>
                </div>
              </div>
              <div style={{ marginTop: '10px', color: '#047857', fontSize: '0.75rem', fontWeight: 500 }}>
                💡 [실행 시] 원본 계정의 모든 점수, 출석기록, 주최기록, 가입일, 뱃지가 새 계정으로 합쳐집니다.
                새 계정의 슈퍼관리자 권한은 완벽히 유지되며, 이전 원본 계정은 DB에서 안전하게 삭제됩니다.
              </div>
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '4px' }}>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={!reassignSourceUid || !reassignNewUid.trim() || isReassigning}
            >
              {isReassigning ? '⏳ 계정 인계 처리 중...' : '🔗 계정 인계(합치기) 실행'}
            </button>
          </div>
        </form>
      </section>

          {/* Section 1-3: Duplicate Member Search & Removal Console */}
      <section className="list-section">
        <h3 style={{ marginBottom: '8px' }}>유사 이름 검색 및 중복 회원 삭제</h3>
        <p className="sub-meta" style={{ marginBottom: '10px' }}>
          입장 기록과 벙기록에서 유사하거나 중복 생성된 회원(예: 쭈 ↔ 쭈우, 초롱 ↔ 안양초롱)을 검색하여 단순 중복 계정을 영구 삭제합니다.
        </p>

        <div style={{ display: 'flex', gap: '8px', marginBottom: '10px' }}>
          <input
            type="text"
            placeholder="검색할 이름 입력 (예: 쭈, 초롱, 뚠뚠)..."
            value={duplicateQuery}
            onChange={(e) => setDuplicateQuery(e.target.value)}
            style={{ flex: 1, padding: '7px 10px', fontSize: '0.8125rem', borderRadius: '6px', border: '1px solid #cbd5e1' }}
          />
        </div>

        {duplicateCandidates.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', marginTop: '6px' }}>
            {duplicateCandidates.map((cand) => (
              <div
                key={cand.uid}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '8px 12px',
                  background: '#ffffff',
                  border: '1px solid #e2e8f0',
                  borderRadius: '6px'
                }}
              >
                <div>
                  <span style={{ fontWeight: 700, fontSize: '0.875rem', marginRight: '6px' }}>
                    {formatMemberNickname(cand)}
                  </span>
                  <span style={{ fontSize: '0.75rem', color: '#64748b' }}>
                    (점수 {cand.totalScore || 0}점 / 참석 {cand.attendanceCount || 0}회 / UID: {cand.uid})
                  </span>
                </div>

                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  style={{ color: '#ef4444', borderColor: '#fca5a5', fontSize: '0.6875rem', padding: '3px 8px' }}
                  onClick={() =>
                    runArmed(`delete-dup:${cand.uid}`, () => handleDeleteDuplicate(cand.uid))
                  }
                >
                  {isArmed(`delete-dup:${cand.uid}`) ? '삭제 확인' : '🗑️ 중복 계정 삭제'}
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

          {/* Section 3: Super Admin Whitelist Management */}
      <section className="list-section">
        <h3 style={{ marginBottom: '12px' }}>최고 관리자(슈퍼 계정) 화이트리스트 관리</h3>
        <p className="sub-meta" style={{ marginBottom: '10px' }}>
          여기에 등록된 카카오 UID는 등급(Role)이 일반회원으로 disguise(위장)되어 있어도
          시스템의 모든 슈퍼 관리 권한 및 마스터 탭을 독점적으로 이용할 수 있습니다.
        </p>

        <form onSubmit={handleAddSuperUid} style={{ display: 'flex', gap: '8px', marginBottom: '12px' }}>
          <input
            type="text"
            placeholder="추가할 회원의 카카오 UID 입력..."
            value={newSuperUid}
            onChange={(e) => setNewSuperUid(e.target.value)}
            style={{ flex: 1 }}
          />
          <button type="submit" className="btn btn-primary btn-sm">
            ➕ UID 추가
          </button>
        </form>

        <div className="divider-list">
          {superAdminUids.map((uid) => {
            const matchedMember = members.find((m) => m.uid === uid);
            const isMe = uid === currentUser?.uid;
            return (
              <div
                key={uid}
                className="list-item-row"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '10px 12px'
                }}
              >
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <strong style={{ fontFamily: 'monospace', fontSize: '0.8125rem' }}>{uid}</strong>
                    {isMe && (
                      <span className="role-pill" style={{ background: '#7c3aed', color: '#fff', fontSize: '0.625rem' }}>
                        내 계정
                      </span>
                    )}
                  </div>
                  <div className="sub-meta" style={{ fontSize: '0.75rem', marginTop: '2px' }}>
                    {matchedMember
                      ? `${formatMemberNickname(matchedMember)} (${matchedMember.realName} / ${matchedMember.role})`
                      : '등록된 회원 프로필 없음 (UID 단독 등록)'}
                  </div>
                </div>

                <div style={{ display: 'flex', gap: '6px' }}>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    style={{ fontSize: '0.6875rem', padding: '3px 8px' }}
                    onClick={() => handleCopyUid(uid)}
                  >
                    복사
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    style={{ fontSize: '0.6875rem', padding: '3px 8px', color: '#ef4444' }}
                    onClick={() =>
                      runArmed(`remove-super:${uid}`, () => handleRemoveSuperUid(uid))
                    }
                  >
                    {isArmed(`remove-super:${uid}`)
                      ? uid === currentUser?.uid
                        ? '본인 해제 확인'
                        : '제거 확인'
                      : '제거'}
                  </button>
                </div>
              </div>
            );
          })}
          {superAdminUids.length === 0 && (
            <div className="empty-notice">등록된 최고관리자 UID가 없습니다.</div>
          )}
        </div>
      </section>
        </>
      )}

      {/* ======================================================== */}
      {/* 3. 🧪 시뮬레이터 & 테스트 서브탭 */}
      {/* ======================================================== */}
      {masterSubTab === 'simulation' && (
        <>
                {/* Section 0-1: Onboarding & Sub-Phone Simulator */}
      <section className="list-section" style={{ background: '#f8fafc', border: '1px solid #cbd5e1' }}>
        <div className="section-title-row">
          <h3 style={{ margin: 0, color: '#1e293b' }}>
            🧪 신규 가입 & 서브폰 온보딩 시뮬레이터 (Sandbox)
          </h3>
          <span className="platform-badge" style={{ background: '#16a34a', color: '#fff' }}>
            Simulator
          </span>
        </div>
        <p className="sub-meta" style={{ marginTop: '6px', marginBottom: '12px', lineHeight: 1.5 }}>
          실제 카카오 로그아웃이나 별도 세컨폰 없이도, 가상의 신규 카카오 사용자 환경으로 온보딩 화면에 즉시 진입하여
          중복 이름 검증, 서브폰 연동 신청, 과거 이력 승계 UI를 실시간으로 테스트하고 디버깅할 수 있습니다.
        </p>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            style={{ background: '#16a34a', borderColor: '#15803d' }}
            onClick={() => onStartOnboardingSimulation && onStartOnboardingSimulation()}
          >
            🚀 온보딩 시뮬레이터 즉시 실행
          </button>
          <a
            href="/?debug=onboarding"
            target="_blank"
            rel="noreferrer"
            className="btn btn-outline btn-sm"
            style={{ fontSize: '0.75rem', color: '#15803d', borderColor: '#86efac', textDecoration: 'none', display: 'inline-flex', alignItems: 'center' }}
          >
            🔗 새 창에서 온보딩 테스트 열기 (?debug=onboarding)
          </a>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            style={{ fontSize: '0.75rem', color: '#64748b' }}
            onClick={() =>
              runArmed('cleanup-simulations', () => handleCleanupSimulations())
            }
          >
            {isArmed('cleanup-simulations') ? '확인: 테스트 데이터 일괄 정리' : '🧹 테스트 데이터 정리'}
          </button>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            style={{ fontSize: '0.75rem', color: '#dc2626', borderColor: '#fca5a5' }}
            onClick={() =>
              runArmed('cleanup-orphan-attendees', () => handleCleanOrphanAttendees())
            }
          >
            {isArmed('cleanup-orphan-attendees')
              ? '확인: 모임 유령 참석자 일괄 정리'
              : '🧹 모임 유령 참석자 정리'}
          </button>
        </div>
      </section>

                {/* Section 0: Account Switcher for Master */}
      {onSwitchUser && (
        <section className="list-section">
          <div className="section-title-row">
            <h3>🔄 계정 전환 (권한/회원 체험)</h3>
            <span className="platform-badge" style={{ background: '#2563eb', color: '#fff' }}>
              Master Switcher
            </span>
          </div>
          <p className="sub-meta" style={{ marginTop: '4px', marginBottom: '10px' }}>
            원하는 회원의 계정으로 전환하여 권한별(신입, 일반, VIP, 운영진 등) 화면을 실시간으로 테스트합니다.
          </p>
          <div className="stack-gap">
            <select
              aria-label="마스터 계정 전환"
              className="switcher-select"
              value={currentUser?.uid || ''}
              onChange={(e) => onSwitchUser(e.target.value)}
            >
              {members.map((m) => (
                <option key={m.uid} value={m.uid}>
                  [{ROLE_META[m.role]?.label}] {formatMemberNickname(m)} (참석 {m.attendanceCount}회, {m.totalScore}점)
                </option>
              ))}
              <option value="__LOGOUT__">→ 로그아웃 (비로그인 상태로 전환)</option>
            </select>
          </div>
        </section>
      )}
        </>
      )}

      {/* ======================================================== */}
      {/* 4. ⚙️ 시스템 & 백업 서브탭 */}
      {/* ======================================================== */}
      {masterSubTab === 'system' && (
        <>
          {/* Section 1: Master Account & DB Backup */}
      <section className="list-section">
        <h3 style={{ marginBottom: '12px' }}>마스터 계정 정보 & 전체 데이터 백업</h3>
        <div
          style={{
            padding: '14px',
            background: 'var(--color-bg-secondary, #f8fafc)',
            border: '1px solid var(--color-border, #e2e8f0)',
            borderRadius: '8px',
            display: 'flex',
            flexDirection: 'column',
            gap: '12px'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
            <div>
              <div style={{ fontSize: '0.8125rem', color: '#64748b' }}>현재 접속 마스터 UID:</div>
              <div style={{ fontFamily: 'monospace', fontSize: '0.875rem', fontWeight: 600, color: '#0f172a' }}>
                {currentUser?.uid || '미확인'}
              </div>
            </div>
            {currentUser?.uid && (
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => handleCopyUid(currentUser.uid)}
              >
                {copiedUid ? '✅ 복사됨!' : '📋 내 UID 복사'}
              </button>
            )}
          </div>

          <div style={{ borderTop: '1px solid var(--color-border, #e2e8f0)', paddingTop: '10px', display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleDownloadBackup}
              title="전체 데이터베이스(회원, 모임, 설정)를 JSON 파일로 다운로드합니다."
            >
              💾 전체 DB 데이터 백업 (JSON 다운로드)
            </button>
            {onToggleMasterTab && (
              <button
                type="button"
                className="btn btn-outline"
                style={{ color: '#ef4444', borderColor: '#fca5a5' }}
                onClick={() => {
                  onToggleMasterTab(false);
                  if (onNavigateTab) onNavigateTab('profile');
                }}
                title="마스터 탭을 네비게이션 메뉴에서 숨기고 프로필 화면으로 이동합니다."
              >
                🔒 마스터 탭 숨기기 (비활성화)
              </button>
            )}
          </div>
        </div>
      </section>

          {/* Section 2: Google Drive Album Bridge URL */}
      <section className="list-section">
        <h3 style={{ marginBottom: '8px' }}>구글 드라이브 앨범 브릿지 연동 설정</h3>
        <p className="sub-meta" style={{ marginBottom: '10px' }}>
          개인 구글 드라이브를 모임 사진/동영상 업로드 저장소로 연동하는 Google Apps Script Web App URL입니다. (최고관리자만 수정 가능)
        </p>
        <form onSubmit={handleSaveDriveBridge} style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <input
            type="url"
            placeholder="https://script.google.com/macros/s/.../exec"
            value={driveBridgeUrl}
            onChange={(e) => setDriveBridgeUrl(e.target.value)}
            style={{ flex: 1, minWidth: '240px' }}
          />
          <button type="submit" className="btn btn-primary btn-sm">
            저장
          </button>
        </form>
      </section>

          {/* Section 1-2: Bung Records Data Sync & Badge Milestone Engine */}
      <section className="list-section">
        <div className="section-title-row">
          <h3>벙기록 문서 데이터 동기화 & 뱃지 엔진</h3>
          <span className="platform-badge" style={{ background: '#0284c7', color: '#fff' }}>
            852회 아카이브
          </span>
        </div>
        <p className="sub-meta" style={{ marginTop: '4px', marginBottom: '12px' }}>
          기존 운영 벙기록 문서의 회원 랭킹, 참석/원정 점수, 주최 횟수 및 마일스톤 뱃지를 일괄 동기화합니다.
        </p>

        {/* Milestone Badge Preview Table */}
        <div
          style={{
            padding: '12px',
            background: 'var(--color-bg-secondary, #f8fafc)',
            border: '1px solid var(--color-border, #e2e8f0)',
            borderRadius: '8px',
            marginBottom: '14px'
          }}
        >
          <div style={{ fontSize: '0.8125rem', fontWeight: 600, marginBottom: '8px', color: '#334155' }}>
            🏷️ 공식 마일스톤 뱃지 체계 규격 (500점 단위 별 추가 순환)
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
            {BUNG_TIER_BADGES.map((b) => (
              <span
                key={b.minScore}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  padding: '3px 8px',
                  borderRadius: '6px',
                  fontSize: '0.75rem',
                  background: '#fff',
                  border: '1px solid #cbd5e1',
                  color: '#1e293b'
                }}
              >
                <span>{b.badge}</span>
                <span style={{ fontWeight: 600 }}>{b.minScore}점</span>
                <span style={{ color: '#64748b', fontSize: '0.6875rem' }}>({b.label})</span>
              </span>
            ))}
          </div>
        </div>

        {/* Quick Batch Actions */}
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '12px' }}>
          <button
            type="button"
            className="btn btn-primary"
            disabled={true}
            style={{
              opacity: 0.5,
              cursor: 'not-allowed',
              background: '#64748b',
              borderColor: '#94a3b8'
            }}
            title="실운영 데이터 보호를 위해 비활성화되어 있습니다."
          >
            🔒 공식 벙기록 표준 시드 동기화 (비활성화됨)
          </button>

          <button
            type="button"
            className="btn btn-outline"
            onClick={() => setShowBungPasteBox((prev) => !prev)}
          >
            {showBungPasteBox ? '▲ 텍스트 입력창 닫기' : '📋 벙기록 텍스트 직접 입력 / 파싱 동기화'}
          </button>
        </div>

        {/* Paste Accordion */}
        {showBungPasteBox && (
          <form
            onSubmit={handleParseAndSyncCustomText}
            style={{
              padding: '12px',
              background: '#f1f5f9',
              border: '1px solid #cbd5e1',
              borderRadius: '8px',
              display: 'flex',
              flexDirection: 'column',
              gap: '8px'
            }}
          >
            <div style={{ fontSize: '0.75rem', color: '#475569' }}>
              카카오톡/노션 등에 보관된 벙기록 텍스트(예: <code>1️⃣ 개인별 벙기록</code>, <code>360 🥇🐴: 쭈(311)</code> 등)를 붙여넣으시면 실시간으로 점수와 뱃지를 파싱하여 회원 DB에 즉시 업데이트합니다.
            </div>
            <textarea
              rows={8}
              value={bungRawText}
              onChange={(e) => setBungRawText(e.target.value)}
              placeholder="여기에 벙기록 텍스트를 붙여넣으세요..."
              style={{
                width: '100%',
                padding: '8px',
                fontFamily: 'monospace',
                fontSize: '0.75rem',
                borderRadius: '6px',
                border: '1px solid #cbd5e1'
              }}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              <button
                type="submit"
                className="btn btn-primary btn-sm"
                disabled={isSyncing || !bungRawText.trim()}
              >
                {isSyncing ? '동기화 진행 중...' : '텍스트 파싱 & DB 일괄 업데이트'}
              </button>
            </div>
          </form>
        )}
      </section>
        </>
      )}
    </div>
  );
}
