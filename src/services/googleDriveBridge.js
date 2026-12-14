/**
 * Personal Google Drive Storage Bridge Client
 * Communicates with Google Apps Script (GAS) Web App
 */

export const getGoogleDriveBridgeUrl = (communityConfig) => {
  const envUrl = import.meta.env.VITE_GOOGLE_DRIVE_BRIDGE_URL || '';
  const configUrl = communityConfig?.googleDriveBridgeUrl || '';
  return (configUrl || envUrl || '').trim();
};

function sanitizeSegment(val, fallback = 'general') {
  const cleaned = String(val || '')
    .replace(/[\\/:*?"<>|]/g, '_')
    .trim()
    .slice(0, 80);
  return cleaned || fallback;
}

function getYearMonthSegments(dateStr = '') {
  const raw = String(dateStr || '').trim();
  const match = raw.match(/^(\d{4})-(\d{2})/);
  if (match) {
    return [match[1], `${match[1]}-${match[2]}`];
  }
  const now = new Date();
  const y = String(now.getFullYear());
  const m = String(now.getMonth() + 1).padStart(2, '0');
  return [y, `${y}-${m}`];
}

/**
 * Builds a structured Google Drive folder path to avoid placing too many files in one folder.
 * - healing78/meetings/YYYY/YYYY-MM/[meetingId] meetingTitle
 * - healing78/feed/YYYY/YYYY-MM
 * - healing78/feed-replies/YYYY/YYYY-MM
 * - healing78/albums/YYYY/YYYY-MM
 * - spaces/[spaceId] spaceName/{meetings|feed|feed-replies|albums}/YYYY/YYYY-MM(/...)
 * - standalone/YYYY/YYYY-MM/[meetingId] meetingTitle
 */
export function buildDriveFolderPath({
  scopeKind = 'healing78',
  spaceId = '',
  spaceName = '',
  area = 'meetings',
  meetingId = '',
  meetingTitle = '',
  dateStr = ''
} = {}) {
  const [year, yearMonth] = getYearMonthSegments(dateStr);

  if (scopeKind === 'standalone') {
    const folderLeaf = meetingId
      ? `[${sanitizeSegment(meetingId, 'mtg')}] ${sanitizeSegment(meetingTitle, '번개')}`
      : sanitizeSegment(meetingTitle, '번개');
    return ['standalone', year, yearMonth, folderLeaf];
  }

  const rootSegments =
    scopeKind === 'space' && spaceId && spaceId !== 'healing78'
      ? [
          'spaces',
          `[${sanitizeSegment(spaceId, 'space')}] ${sanitizeSegment(spaceName, '모임')}`
        ]
      : ['healing78'];

  const safeArea = ['meetings', 'feed', 'feed-replies', 'albums'].includes(area)
    ? area
    : 'meetings';

  if (safeArea === 'meetings' && meetingId) {
    return [
      ...rootSegments,
      'meetings',
      year,
      yearMonth,
      `[${sanitizeSegment(meetingId, 'mtg')}] ${sanitizeSegment(meetingTitle, '일정')}`
    ];
  }

  return [...rootSegments, safeArea, year, yearMonth];
}

/**
 * Uploads compressed media (Base64) to personal Google Drive via GAS Bridge.
 * @param {Object} params
 * @param {string} params.bridgeUrl
 * @param {string} params.meetingId
 * @param {string} params.meetingTitle
 * @param {string} params.uploaderName
 * @param {string} params.mimeType
 * @param {string} params.base64Data
 * @param {string[]} [params.folderPath]
 * @returns {Promise<{ok: boolean, fileId?: string, fileName?: string, folderName?: string, viewUrl?: string, downloadUrl?: string, thumbnailUrl?: string, error?: string}>}
 */
export async function uploadMediaToGoogleDrive({
  bridgeUrl,
  meetingId,
  meetingTitle,
  uploaderName,
  mimeType,
  base64Data,
  folderPath
}) {
  if (!bridgeUrl) {
    return {
      ok: false,
      error: 'Google Drive Bridge URL is not configured.'
    };
  }

  const payload = {
    meetingId: String(meetingId || 'general'),
    meetingTitle: String(meetingTitle || '일정'),
    uploaderName: String(uploaderName || '회원'),
    mimeType: String(mimeType || 'image/jpeg'),
    base64Data: String(base64Data || ''),
    ...(Array.isArray(folderPath) && folderPath.length > 0
      ? { folderPath: folderPath.map((s) => sanitizeSegment(s, '')).filter(Boolean) }
      : {})
  };

  try {
    const response = await fetch(bridgeUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8' // GAS doPost parses plain text safely without preflight OPTIONS CORS blockage
      },
      body: JSON.stringify(payload)
    });

    if (!response.ok) {
      throw new Error(`Google Apps Script HTTP error ${response.status}`);
    }

    const data = await response.json();
    return data;
  } catch (err) {
    console.warn('Google Drive Bridge upload failed, falling back to local storage:', err);
    return {
      ok: false,
      error: err.message || '네트워크 연결 오류'
    };
  }
}
