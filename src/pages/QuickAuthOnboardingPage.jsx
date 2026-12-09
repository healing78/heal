import React, { useEffect, useState } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import { db, isFirebaseConfigured } from '../services/firebase';
import { isKakaoConfigured, loginWithKakao } from '../services/kakaoAuthService';
import { readLocalJson, upsertGlobalUser } from '../services/spaceService';

const PENDING_INVITE_STORAGE_KEY = 'heal_pending_invite';

function persistPendingInvite(inviteInfo) {
  if (!inviteInfo || typeof sessionStorage === 'undefined') return;
  try {
    sessionStorage.setItem(PENDING_INVITE_STORAGE_KEY, JSON.stringify(inviteInfo));
  } catch {
    // ignore sessionStorage write failures
  }
}

async function lookupExistingGlobalUser(uid) {
  if (!uid) return null;
  const cleanUid = String(uid);

  if (isFirebaseConfigured && db) {
    try {
      const snap = await getDoc(doc(db, 'users', cleanUid));
      if (snap.exists()) {
        const data = snap.data();
        if (data && data.displayName) {
          return { ...data, uid: data.uid || snap.id };
        }
      }
    } catch {
      // fall back to local lookup
    }
  }

  const stored = readLocalJson('heal_v2_global_user', {});
  if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
    if (stored.uid === cleanUid && stored.displayName) {
      return stored;
    }
    if (stored[cleanUid] && stored[cleanUid].displayName) {
      return stored[cleanUid];
    }
  }
  return null;
}

export default function QuickAuthOnboardingPage({
  inviteInfo = null,
  pendingKakaoUser: initialPendingUser = null,
  onComplete,
  onCancel
}) {
  const [pendingUser, setPendingUser] = useState(initialPendingUser);
  const [displayName, setDisplayName] = useState(() =>
    String(initialPendingUser?.nickname || '').trim().slice(0, 20)
  );
  const [bankAccount, setBankAccount] = useState('');
  const [showBankInput, setShowBankInput] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (inviteInfo) {
      persistPendingInvite(inviteInfo);
    }
  }, [inviteInfo]);

  useEffect(() => {
    if (initialPendingUser?.uid) {
      setPendingUser(initialPendingUser);
      setDisplayName((prev) =>
        prev || String(initialPendingUser.nickname || '').trim().slice(0, 20)
      );
    }
  }, [initialPendingUser]);

  const handleKakaoLogin = async () => {
    setErrorMsg('');
    if (inviteInfo) {
      persistPendingInvite(inviteInfo);
    }

    setAuthLoading(true);
    try {
      const kakaoUser = isKakaoConfigured
        ? await loginWithKakao()
        : { uid: `kakao:ext-${Date.now()}`, nickname: '' };

      const existingUser = await lookupExistingGlobalUser(kakaoUser.uid);
      if (existingUser) {
        if (onComplete) {
          await onComplete(existingUser);
        }
        return;
      }

      const nextPending = {
        uid: kakaoUser.uid,
        nickname: kakaoUser.nickname || ''
      };
      setPendingUser(nextPending);
      setDisplayName(String(nextPending.nickname || '').trim().slice(0, 20));
    } catch (err) {
      setErrorMsg(
        err?.error_description ||
          err?.message ||
          '로그인 처리 중 오류가 발생했습니다. 다시 시도해 주세요.'
      );
    } finally {
      setAuthLoading(false);
    }
  };

  const trimmedName = displayName.trim();
  const isNameValid = trimmedName.length >= 1 && trimmedName.length <= 20;

  const handleSubmitProfile = async (e) => {
    e.preventDefault();
    if (!pendingUser?.uid) return;
    if (!isNameValid) {
      setErrorMsg('닉네임을 1~20자로 입력해 주세요.');
      return;
    }

    setErrorMsg('');
    setSubmitting(true);
    try {
      const savedUser = await upsertGlobalUser(pendingUser.uid, {
        displayName: trimmedName,
        bankAccount: bankAccount.trim()
      });
      if (onComplete) {
        await onComplete(savedUser);
      }
    } catch (err) {
      setErrorMsg(err?.message || '저장에 실패했습니다. 다시 시도해 주세요.');
    } finally {
      setSubmitting(false);
    }
  };

  if (pendingUser) {
    return (
      <div className="list-container">
        <section className="list-section stack-gap">
          <div>
            <h2>{inviteInfo?.title || '프로필 설정'}</h2>
            {inviteInfo?.subtitle && (
              <div className="muted-text" style={{ marginTop: '4px' }}>
                {inviteInfo.subtitle}
              </div>
            )}
          </div>

          <form onSubmit={handleSubmitProfile} className="stack-gap">
            <div className="form-grid">
              <div className="form-field">
                <label htmlFor="quick-auth-display-name">닉네임 *</label>
                <input
                  id="quick-auth-display-name"
                  type="text"
                  required
                  maxLength={20}
                  autoFocus
                  placeholder="1~20자 자유 입력"
                  value={displayName}
                  onChange={(e) => {
                    setDisplayName(e.target.value);
                    setErrorMsg('');
                  }}
                />
              </div>

              {!showBankInput ? (
                <div>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => setShowBankInput(true)}
                  >
                    + 정산 계좌 (선택)
                  </button>
                </div>
              ) : (
                <div className="form-field">
                  <label htmlFor="quick-auth-bank">정산 계좌 (선택)</label>
                  <input
                    id="quick-auth-bank"
                    type="text"
                    maxLength={80}
                    placeholder="은행 계좌번호 (예금주)"
                    value={bankAccount}
                    onChange={(e) => setBankAccount(e.target.value)}
                  />
                </div>
              )}
            </div>

            {errorMsg && (
              <div className="warning-banner" role="alert">
                {errorMsg}
              </div>
            )}

            <div className="btn-row">
              {(onCancel || !initialPendingUser) && (
                <button
                  type="button"
                  className="btn btn-outline"
                  disabled={submitting}
                  onClick={() => {
                    if (onCancel) {
                      onCancel();
                    } else {
                      setPendingUser(null);
                      setErrorMsg('');
                    }
                  }}
                >
                  {onCancel ? '취소' : '이전'}
                </button>
              )}
              <button
                type="submit"
                className="btn btn-primary"
                disabled={!isNameValid || submitting}
                style={{
                  opacity: !isNameValid || submitting ? 0.5 : 1,
                  cursor: !isNameValid || submitting ? 'not-allowed' : 'pointer'
                }}
              >
                {submitting ? '저장 중...' : '시작하기'}
              </button>
            </div>
          </form>
        </section>
      </div>
    );
  }

  return (
    <div className="list-container">
      <section className="list-section stack-gap">
        <div style={{ textAlign: 'center', paddingTop: '8px' }}>
          <h2>{inviteInfo?.title || '간편 로그인'}</h2>
          {inviteInfo?.subtitle && (
            <div className="muted-text" style={{ marginTop: '6px' }}>
              {inviteInfo.subtitle}
            </div>
          )}
        </div>

        <div className="stack-gap" style={{ marginTop: '8px' }}>
          <button
            type="button"
            className="btn btn-kakao"
            disabled={authLoading}
            onClick={handleKakaoLogin}
          >
            {authLoading ? '로그인 연결 중...' : '카카오 로그인'}
          </button>

          {onCancel && (
            <button
              type="button"
              className="btn btn-outline"
              disabled={authLoading}
              onClick={onCancel}
            >
              취소
            </button>
          )}

          {errorMsg && (
            <div className="warning-banner" role="alert">
              {errorMsg}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
