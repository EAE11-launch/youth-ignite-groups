/* ==========================================================================
   YOUTH IGNITE 2026 - LIVE CLOUD SMALL GROUP SYNC API (Vercel Fluid Compute)
   Reads all 4 tabs directly from the Google Sheet in parallel (zero local
   server, zero Apps Script, zero tokens) and caches at Vercel Edge CDN for
   60 seconds (stale-while-revalidate 1 hour) for 200+ concurrent delegates.
   ========================================================================== */

const DEFAULT_SHEET_ID = '1MNGr3MyCERe8VF24b-Ya_zkSNMMw9_k_yoUdCbmspHU';
const SOURCE_SHEET_TITLE = 'Youth Ignite 2026 — 35 Small Groups & Dashboard (Final)';

const TABS = {
  allGroups: '1',   // All Groups (For IDs)
  pending: '2',     // Pending Age (New Youth)
  smallGroups: '3', // Small Groups (35)
  leaders: '5',     // Small Group Leaders
};

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function normalizeLeaderName(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/^(ptr\.?|pastor|rev\.?)\s+/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

async function fetchSheetCsv(sheetId, gid) {
  const url = `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv&gid=${gid}`;
  const res = await fetch(url, {
    method: 'GET',
    redirect: 'follow',
    headers: {
      Accept: 'text/csv,text/plain;q=0.9,*/*;q=0.8',
      'User-Agent': 'YouthIgnite2026-VercelCloudSync/2.0',
    },
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) {
    throw new Error(`Google Sheet export gid=${gid} returned HTTP ${res.status}`);
  }
  const text = await res.text();
  if (/^\s*<!doctype html|<html/i.test(text)) {
    throw new Error(`Google Sheet export gid=${gid} returned HTML instead of CSV (check sheet sharing)`);
  }
  return parseCsv(text);
}

function formatManilaTimestamp() {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Manila',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(new Date());
    const map = {};
    for (const p of parts) map[p.type] = p.value;
    return `${map.year}-${map.month}-${map.day} ${map.hour}:${map.minute}`;
  } catch {
    return new Date().toISOString().slice(0, 16).replace('T', ' ');
  }
}

export async function GET() {
  const sheetId = process.env.SHEET_ID || DEFAULT_SHEET_ID;

  try {
    const [leadersRows, sgRows, allRows, pendingRows] = await Promise.all([
      fetchSheetCsv(sheetId, TABS.leaders),
      fetchSheetCsv(sheetId, TABS.smallGroups),
      fetchSheetCsv(sheetId, TABS.allGroups),
      fetchSheetCsv(sheetId, TABS.pending),
    ]);

    // 1. Build leader church lookup from "Small Group Leaders"
    const leaderChurches = {};
    for (const row of leadersRows) {
      const fullName = String(row[0] || '').trim();
      const church = String(row[1] || '').trim();
      if (fullName && church && fullName !== 'Full Name') {
        leaderChurches[normalizeLeaderName(fullName)] = church;
      }
    }

    // 2. Parse leaders per group from "Small Groups (35)"
    // Split ONLY on "&" or " and " (never "/" inside church names like "(GMC-Davao / New Corella)")
    const leadersByGroup = {};
    let curG = 0;
    for (const row of sgRows) {
      const colA = String(row[0] || '').trim();
      const colB = String(row[1] || '').trim();
      const gm = colA.match(/^GROUP\s+(\d+):/i);
      if (gm) {
        curG = parseInt(gm[1], 10);
      } else if (/^Leader/i.test(colA) && curG > 0 && colB) {
        const parts = colB.split(/\s*(?:&|\band\b)\s*/i);
        const list = [];
        for (const raw of parts) {
          let name = raw.trim();
          if (!name) continue;
          let church = '';
          const pm = name.match(/^(.*?)\s*\(([^)]+)\)$/);
          if (pm) {
            name = pm[1].trim();
            church = pm[2].trim();
          }
          if (!church) {
            const norm = normalizeLeaderName(name);
            if (leaderChurches[norm]) church = leaderChurches[norm];
          }
          list.push({ name, church });
        }
        leadersByGroup[curG] = list;
      }
    }

    // 3. Parse members from "All Groups (For IDs)"
    const groupsMap = {};
    let totalMembers = 0;
    for (let i = 1; i < allRows.length; i++) {
      const row = allRows[i];
      const rawNum = String(row[0] || '').trim();
      const gName = String(row[1] || '').trim();
      const mName = String(row[2] || '').trim();
      if (!rawNum || !mName) continue;
      const gNum = parseInt(Number(rawNum), 10);
      if (!Number.isFinite(gNum) || gNum <= 0) continue;

      if (!groupsMap[gNum]) {
        groupsMap[gNum] = {
          num: gNum,
          name: gName,
          leaders: leadersByGroup[gNum] || [],
          members: [],
        };
      }

      groupsMap[gNum].members.push({
        name: mName,
        church: String(row[3] || '').trim(),
        designation: String(row[6] || '').trim() || 'Youth',
        note: String(row[7] || '').trim(),
      });
      totalMembers++;
    }

    // 4. Parse pending delegates from "Pending Age (New Youth)"
    const pending = [];
    for (let i = 1; i < pendingRows.length; i++) {
      const row = pendingRows[i];
      const pName = String(row[1] || '').trim();
      if (!pName) continue;
      pending.push({
        name: pName,
        church: String(row[2] || '').trim(),
        gender: String(row[4] || '').trim(),
        designation: String(row[5] || '').trim() || 'Youth',
        note: String(row[6] || '').trim() || 'Pending age',
      });
    }

    const orderedNums = Object.keys(groupsMap).map(Number).sort((a, b) => a - b);
    const groups = [];
    let totalLeaders = 0;
    for (const num of orderedNums) {
      groups.push(groupsMap[num]);
      totalLeaders += groupsMap[num].leaders.length;
    }

    if (groups.length === 0) {
      console.error('[api/groups] Parsed 0 groups from Google Sheet.');
      return Response.json(
        { ok: false, fallback: true, reason: 'empty_groups' },
        { status: 502, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const payload = {
      eventName: 'Youth Ignite 2026',
      theme: 'Momentum in Motion: UNSTOPPABLE',
      sourceSheet: SOURCE_SHEET_TITLE,
      updatedAt: formatManilaTimestamp(),
      totalGroups: groups.length,
      totalMembers,
      totalLeaders,
      groups,
      pending,
    };

    return Response.json(payload, {
      status: 200,
      headers: {
        'Cache-Control': 'public, max-age=30, s-maxage=60, stale-while-revalidate=3600',
        'X-Sync-Source': 'google-sheets-direct-cloud',
      },
    });
  } catch (err) {
    console.error('[api/groups] Direct Google Sheets cloud sync failed:', err instanceof Error ? err.message : String(err));
    return Response.json(
      { ok: false, fallback: true, reason: 'sheet_fetch_failed' },
      { status: 502, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
