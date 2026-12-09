import React, { useEffect, useState } from 'react';
import { upsertGlobalUser } from '../services/spaceService';

export default function PrivateProfilePage({
  globalUser,
  canonicalUid,
  isHealing78Member = false,
  mySpaces = [],
  myPrivateMeetings = [],
  onUpdateGlobalProfile,
  onSwitchToHealing78,
  onLogout
}) {
  const [isEditing, setIsEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedBanner, setSavedBanner] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [form, setForm] = useState({
    displayName: globalUser?.displayName || '',
    bankAccount: globalUser?.bankAccount || ''
  });

  useEffect(() => {
    if (!isEditing) {
      setForm({
        displayName: globalUser?.displayName || '',
        bankAccount: globalUser?.bankAccount || ''
      });
    }
  }, [globalUser?.displayName, globalUser?.bankAccount, isEditing]);

  const trimmedName = form.displayName.trim();
  const isNameValid = trimmedName.length >= 1 && trimmedName.length <= 20;

  const handleSave = async (e) => {
    e.preventDefault();
    if (!isNameValid) {
      setErrorMsg('닉네임을 1~20자로 입력해 주세요.');
      return;
    }

    setErrorMsg('');
    setSaving(true);
    try {
      const patch = {
        displayName: trimmedName,
        bankAccount: form.bankAccount.trim()
      };
      if (onUpdateGlobalProfile) {
        await onUpdateGlobalProfile(patch);
      } else {
        const targetUid = canonicalUid || globalUser?.uid;
        if (targetUid) {
          await upsertGlobalUser(targetUid, patch);
        }
      }
      setIsEditing(false);
      setSavedBanner(true);
      setTimeout(() => setSavedBanner(false), 2500);
    } catch (err) {
      setErrorMsg(err?.message || '저장에 실패했습니다.');
    } finally {
      setSaving(false);
    }
  };

  const handleCancelEdit = () => {
    setForm({
      displayName: globalUser?.displayName || '',
      bankAccount: globalUser?.bankAccount || ''
    });
    setErrorMsg('');
    setIsEditing(false);
  };

  const displayName = globalUser?.displayName || '사용자';
  const bankAccount = (globalUser?.bankAccount || '').trim();

  return (
    <div className="list-container">
      <section className="list-section stack-gap">
        <div className="summary-header">
          <div>
            <span className="muted-text">내 프로필</span>
            <div className="my-nickname-row">
              <h2 style={{ color: 'var(--color-text, #0f172a)' }}>
                {displayName}
              </h2>
            </div>
          </div>
          {!isEditing && (
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => {
                setSavedBanner(false);
                setErrorMsg('');
                setIsEditing(true);
              }}
            >
              수정
            </button>
          )}
        </div>

        {/* 2-col stats */}
        <div
          className="stats-grid"
          style={{ gridTemplateColumns: 'repeat(2, 1fr)' }}
        >
          <div className="stat-box">
            <span className="stat-label">참여 공간</span>
            <span className="stat-value">{mySpaces.length}</span>
          </div>
          <div className="stat-box">
            <span className="stat-label">내 모임</span>
            <span className="stat-value">{myPrivateMeetings.length}</span>
          </div>
        </div>

        {!isEditing ? (
          <div className="stack-gap">
            <div className="divider-list">
              <div
                className="list-item-row"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '10px'
                }}
              >
                <span className="sub-meta">닉네임</span>
                <strong style={{ color: 'var(--color-text, #0f172a)' }}>
                  {displayName}
                </strong>
              </div>
              <div
                className="list-item-row"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '10px'
                }}
              >
                <span className="sub-meta">정산 계좌</span>
                <span style={{ color: 'var(--color-text, #0f172a)', fontSize: '0.88rem' }}>
                  {bankAccount || '미등록'}
                </span>
              </div>
            </div>

            {savedBanner && (
              <div className="success-banner" role="status">
                저장되었습니다.
              </div>
            )}

            <div className="btn-row" style={{ marginTop: '6px' }}>
              {isHealing78Member === true && (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => onSwitchToHealing78?.()}
                >
                  Healing78 이동
                </button>
              )}
              <button
                type="button"
                className="btn btn-outline"
                onClick={onLogout}
              >
                로그아웃
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSave} className="stack-gap">
            <div className="form-grid">
              <div className="form-field">
                <label htmlFor="private-prof-name">닉네임 *</label>
                <input
                  id="private-prof-name"
                  type="text"
                  required
                  maxLength={20}
                  autoFocus
                  placeholder="1~20자 자유 입력"
                  value={form.displayName}
                  onChange={(e) => {
                    setForm({ ...form, displayName: e.target.value });
                    setErrorMsg('');
                  }}
                />
              </div>

              <div className="form-field">
                <label htmlFor="private-prof-bank">정산 계좌</label>
                <input
                  id="private-prof-bank"
                  type="text"
                  maxLength={80}
                  placeholder="은행 계좌번호 (예금주)"
                  value={form.bankAccount}
                  onChange={(e) =>
                    setForm({ ...form, bankAccount: e.target.value })
                  }
                />
              </div>
            </div>

            {errorMsg && (
              <div className="warning-banner" role="alert">
                {errorMsg}
              </div>
            )}

            <div className="btn-row">
              <button
                type="button"
                className="btn btn-outline"
                disabled={saving}
                onClick={handleCancelEdit}
              >
                취소
              </button>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={saving || !isNameValid}
              >
                {saving ? '저장 중...' : '저장'}
              </button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}
