/* ==========================================================================
   YOUTH IGNITE 2026 — SMALL GROUP FINDER CONTROLLER
   Instant fuzzy search for Delegates, Small Group Leaders, Churches & Groups
   ========================================================================== */

'use strict';

(function () {
  const CLOUD_CACHE_KEY = 'yi_groups_cloud_cache_v1';
  let DATA = window.YI_GROUPS_DATA || { groups: [], pending: [] };
  let currentFingerprint = '';

  function dataFingerprint(d) {
    try {
      return JSON.stringify({
        groups: (d && d.groups) || [],
        pending: (d && d.pending) || [],
      });
    } catch (_) {
      return '';
    }
  }

  // Restore cached cloud snapshot if present and valid so repeat offline opens stay up-to-date
  try {
    const cachedRaw = localStorage.getItem(CLOUD_CACHE_KEY);
    if (cachedRaw) {
      const cached = JSON.parse(cachedRaw);
      if (cached && Array.isArray(cached.groups) && cached.groups.length > 0) {
        const bakedDate = String(DATA.updatedAt || '');
        const cachedDate = String(cached.updatedAt || '');
        if (cachedDate >= bakedDate) {
          DATA = cached;
        }
      }
    }
  } catch (_) {}

  const els = {
    statGroups: document.getElementById('stat-groups'),
    statLeaders: document.getElementById('stat-leaders'),
    tabFind: document.getElementById('tab-find'),
    tabBrowse: document.getElementById('tab-browse'),
    panelFind: document.getElementById('panel-find'),
    panelBrowse: document.getElementById('panel-browse'),
    searchInput: document.getElementById('search-input'),
    btnClearSearch: document.getElementById('btn-clear-search'),
    quickHints: document.getElementById('quick-hints'),
    searchStatus: document.getElementById('search-status'),
    matchList: document.getElementById('match-list'),
    assignmentView: document.getElementById('assignment-view'),
    welcomeCard: document.getElementById('welcome-card'),
    btnJumpBrowse: document.getElementById('btn-jump-browse'),
    browseFilter: document.getElementById('browse-filter'),
    btnClearBrowse: document.getElementById('btn-clear-browse'),
    browseCount: document.getElementById('browse-count'),
    groupsGrid: document.getElementById('groups-grid'),
    toast: document.getElementById('toast'),
  };

  /* ========================================================================
     1. NORMALIZATION & FORGIVING FUZZY SEARCH INDEX
     ======================================================================== */
  function norm(str) {
    return String(str || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function stripTitle(str) {
    return norm(str).replace(/^(?:ptr|pastor|rev|reverend|deaconess|bro|sis|kuya|ate)\s+/g, '').trim();
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function initials(name) {
    const clean = stripTitle(name);
    const parts = clean.split(' ').filter(Boolean);
    if (!parts.length) return 'YI';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  // Fast bounded edit distance <= 1 for forgiving typo matching on mobile keyboards
  function isOneEditAway(a, b) {
    if (Math.abs(a.length - b.length) > 1) return false;
    let i = 0, j = 0, diffs = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) {
        i++; j++;
      } else {
        diffs++;
        if (diffs > 1) return false;
        if (a.length > b.length) i++;
        else if (b.length > a.length) j++;
        else { i++; j++; }
      }
    }
    if (i < a.length || j < b.length) diffs++;
    return diffs <= 1;
  }

  // Build unified people index (Leaders + Delegates + Pending) and group map
  const groupByNum = new Map();
  const peopleIndex = [];

  function rebuildIndex(dataset) {
    DATA = dataset || { groups: [], pending: [] };
    currentFingerprint = dataFingerprint(DATA);
    groupByNum.clear();
    peopleIndex.length = 0;

    (DATA.groups || []).forEach((g) => {
      groupByNum.set(g.num, g);

      (g.leaders || []).forEach((ldr, idx) => {
        const nName = norm(ldr.name);
        const sName = stripTitle(ldr.name);
        peopleIndex.push({
          id: `ldr-${g.num}-${idx}`,
          kind: 'leader',
          roleLabel: g.leaders.length > 1 ? 'Co-Leader' : 'Small Group Leader',
          name: ldr.name,
          church: ldr.church || '',
          designation: 'Small Group Leader',
          groupNum: g.num,
          groupName: g.name,
          nName,
          sName,
          tokens: sName.split(' ').filter(Boolean),
          nChurch: norm(ldr.church),
          nGroup: norm(`group ${g.num} ${String(g.num).padStart(2, '0')} ${g.name}`),
        });
      });

      (g.members || []).forEach((m, idx) => {
        const nName = norm(m.name);
        peopleIndex.push({
          id: `mem-${g.num}-${idx}`,
          kind: 'delegate',
          roleLabel: m.designation && m.designation.toLowerCase() === 'volunteer' ? 'Volunteer' : 'Delegate',
          name: m.name,
          church: m.church || '',
          designation: m.designation || 'Youth',
          note: m.note || '',
          groupNum: g.num,
          groupName: g.name,
          nName,
          sName: nName,
          tokens: nName.split(' ').filter(Boolean),
          nChurch: norm(m.church),
          nGroup: norm(`group ${g.num} ${String(g.num).padStart(2, '0')} ${g.name}`),
        });
      });
    });

    (DATA.pending || []).forEach((p, idx) => {
      const nName = norm(p.name);
      peopleIndex.push({
        id: `pend-${idx}`,
        kind: 'pending',
        roleLabel: 'Pending Assignment',
        name: p.name,
        church: p.church || '',
        designation: p.designation || 'Youth',
        note: p.note || 'Pending age',
        groupNum: null,
        groupName: '',
        nName,
        sName: nName,
        tokens: nName.split(' ').filter(Boolean),
        nChurch: norm(p.church),
        nGroup: '',
      });
    });

    if (els.statGroups) els.statGroups.textContent = String(DATA.totalGroups || (DATA.groups || []).length);
    if (els.statLeaders) els.statLeaders.textContent = String(DATA.totalLeaders || 0);
  }

  rebuildIndex(DATA);

  function scorePerson(p, qNorm, qTokens) {
    if (!qNorm) return 0;

    // 1. Exact full name match
    if (p.nName === qNorm || p.sName === qNorm) return 1000;

    // 2. Full name starts with query
    if (p.sName.startsWith(qNorm) || p.nName.startsWith(qNorm)) return 850;

    // 3. Direct substring inside name
    if (p.nName.includes(qNorm) || p.sName.includes(qNorm)) return 720;

    // 4. Every query token matches a name token (handles "First Last", "Last First", middle initials, typos!)
    let allMatched = true;
    let tokenScore = 0;
    for (const qt of qTokens) {
      let bestTok = 0;
      for (const pt of p.tokens) {
        if (pt === qt) {
          bestTok = Math.max(bestTok, 220);
        } else if (pt.startsWith(qt)) {
          bestTok = Math.max(bestTok, 170);
        } else if (qt.length >= 3 && pt.includes(qt)) {
          bestTok = Math.max(bestTok, 115);
        } else if (qt.length >= 4 && pt.length >= 4 && isOneEditAway(qt, pt)) {
          bestTok = Math.max(bestTok, 95);
        }
      }
      // Also allow a token to match the person's church (e.g. "David Cansinala")
      if (!bestTok && p.nChurch && p.nChurch.includes(qt) && qt.length >= 3) {
        bestTok = 70;
      }
      if (!bestTok) {
        allMatched = false;
        break;
      }
      tokenScore += bestTok;
    }
    if (allMatched && tokenScore > 0) return 400 + tokenScore;

    // 5. Church-only search (e.g. "Cansinala", "Palmera", "Encounter")
    if (qNorm.length >= 3 && p.nChurch && p.nChurch.includes(qNorm)) {
      return 220;
    }

    return 0;
  }

  function findGroupDirectMatch(qNorm) {
    if (!qNorm) return null;
    // "group 8", "#8", "08", "8"
    const numM = qNorm.match(/^(?:group\s*)?(\d{1,2})$/);
    if (numM) {
      const n = parseInt(numM[1], 10);
      if (groupByNum.has(n)) return groupByNum.get(n);
    }
    // Exact or strong Bible group name match (e.g. "bethel", "eden", "galilee")
    for (const g of DATA.groups || []) {
      const gn = norm(g.name);
      if (gn === qNorm || (qNorm.length >= 4 && gn.startsWith(qNorm))) {
        return g;
      }
    }
    return null;
  }

  function highlightName(name, qTokens) {
    let html = escapeHtml(name);
    const useful = qTokens.filter((t) => t.length >= 2);
    if (!useful.length) return html;
    const escapedTokens = useful.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const re = new RegExp(`(${escapedTokens.join('|')})`, 'gi');
    return html.replace(re, '<mark>$1</mark>');
  }

  /* ========================================================================
     2. TOAST & CLIPBOARD HELPERS
     ======================================================================== */
  let toastTimer = null;
  function showToast(msg) {
    els.toast.textContent = msg;
    els.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      els.toast.hidden = true;
    }, 2200);
  }

  async function copyText(text, successMsg) {
    try {
      await navigator.clipboard.writeText(text);
      showToast(successMsg);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      showToast(successMsg);
    }
  }

  /* ========================================================================
     3. RENDER PERSONAL / GROUP ASSIGNMENT CARD
     ======================================================================== */
  function renderPendingCard(person) {
    els.assignmentView.innerHTML = `
      <div class="pending-card">
        <span class="role-badge role-badge--pending">PENDING GROUP ASSIGNMENT</span>
        <h2 style="margin-top:12px">${escapeHtml(person.name)}</h2>
        <p>
          Church: <strong>${escapeHtml(person.church || '—')}</strong><br />
          Your small group assignment is currently pending (${escapeHtml(person.note || 'confirming details')}).
          Please stop by the <strong>On-Site Registration Desk</strong> so we can assign your Small Group right away!
        </p>
        <button type="button" class="pill-btn pill-btn--ghost" id="btn-reset-pending">Search Another Name</button>
      </div>
    `;
    els.assignmentView.hidden = false;
    const btn = document.getElementById('btn-reset-pending');
    if (btn) btn.addEventListener('click', resetToSearch);
  }

  function renderGroupCard(group, selectedPerson) {
    if (!group) return;
    const numPad = String(group.num).padStart(2, '0');
    const isLeaderView = Boolean(selectedPerson && selectedPerson.kind === 'leader');
    const leaders = group.leaders || [];
    const members = group.members || [];

    const personBannerHtml = selectedPerson
      ? `
        <div class="person-banner ${isLeaderView ? 'is-leader-mode' : ''}">
          <div class="person-banner-text">
            <span class="person-banner-label">
              ${isLeaderView ? '★ YOU ARE LEADING THIS SMALL GROUP' : '✓ YOUR SMALL GROUP ASSIGNMENT'}
            </span>
            <span class="person-banner-name">${escapeHtml(selectedPerson.name)}</span>
            ${selectedPerson.church ? `<span class="person-banner-church">${escapeHtml(selectedPerson.church)}</span>` : ''}
          </div>
          <span class="role-badge ${
            isLeaderView
              ? 'role-badge--leader'
              : selectedPerson.roleLabel === 'Volunteer'
              ? 'role-badge--volunteer'
              : 'role-badge--delegate'
          }">${escapeHtml(selectedPerson.roleLabel)}</span>
        </div>
      `
      : '';

    const leadersHtml = leaders.length
      ? leaders
          .map((ldr) => {
            const isYou =
              isLeaderView && norm(ldr.name) === norm(selectedPerson.name);
            return `
              <div class="leader-row ${isYou ? 'is-you' : ''}">
                <div class="leader-info">
                  <div class="leader-avatar" aria-hidden="true">${escapeHtml(initials(ldr.name))}</div>
                  <div>
                    <div class="leader-name">
                      ${escapeHtml(ldr.name)}
                      ${isYou ? '<span class="you-tag">YOU</span>' : ''}
                    </div>
                    ${ldr.church ? `<div class="leader-church">${escapeHtml(ldr.church)}</div>` : ''}
                  </div>
                </div>
                <span class="role-badge role-badge--leader">${leaders.length > 1 ? 'Co-Leader' : 'Leader'}</span>
              </div>
            `;
          })
          .join('')
      : '<div class="leader-row"><div class="leader-name">To be announced at Registration</div></div>';

    const rosterHtml = members
      .map((m, idx) => {
        const isYou =
          selectedPerson &&
          selectedPerson.kind === 'delegate' &&
          norm(m.name) === norm(selectedPerson.name);
        const isVol = (m.designation || '').toLowerCase() === 'volunteer';
        return `
          <li class="roster-item ${isYou ? 'is-you' : ''}">
            <div class="roster-left">
              <span class="roster-num">${idx + 1}</span>
              <span class="roster-name">
                ${escapeHtml(m.name)}
                ${isYou ? '<span class="you-tag">YOU</span>' : ''}
              </span>
            </div>
            <div class="roster-right">
              ${isVol ? '<span class="role-badge role-badge--volunteer">Volunteer</span>' : ''}
              <span class="church-tag">${escapeHtml(m.church || '')}</span>
            </div>
          </li>
        `;
      })
      .join('');

    els.assignmentView.innerHTML = `
      <article class="assignment-card" aria-label="Small Group ${numPad} ${escapeHtml(group.name)}">
        <div class="card-top-row">
          <span class="card-kicker">YOUTH IGNITE 2026 &bull; SMALL GROUP</span>
          <span class="stat-pill"><strong>${members.length}</strong> Members</span>
        </div>

        <div class="group-hero">
          <div>
            <span class="group-num-tag">GROUP ${numPad}</span>
            <h2 class="group-name-big">${escapeHtml(group.name)}</h2>
          </div>
        </div>

        ${personBannerHtml}

        <div class="section-block">
          <div class="section-label">
            <span>${leaders.length > 1 ? 'Small Group Leaders' : 'Small Group Leader'}</span>
          </div>
          <div class="leaders-list">${leadersHtml}</div>
        </div>

        <div class="section-block">
          <div class="section-label">
            <span>${isLeaderView ? 'Your Small Group Roster' : 'Groupmates'}</span>
            <span>${members.length} total</span>
          </div>
          <ol class="roster-list">${rosterHtml}</ol>
        </div>

        <div class="card-actions">
          <button type="button" class="pill-btn pill-btn--primary" id="btn-copy-group">
            ${isLeaderView ? 'Copy Full Roster' : 'Copy My Group Info'}
          </button>
          <button type="button" class="pill-btn pill-btn--cyan" id="btn-share-group">
            Copy Group Link
          </button>
          <button type="button" class="pill-btn pill-btn--ghost" id="btn-search-another">
            Search Another Name
          </button>
        </div>
      </article>
    `;
    els.assignmentView.hidden = false;

    const btnCopy = document.getElementById('btn-copy-group');
    if (btnCopy) {
      btnCopy.addEventListener('click', () => {
        const leaderNames = leaders.map((l) => (l.church ? `${l.name} (${l.church})` : l.name)).join(' & ');
        const lines = [
          `YOUTH IGNITE 2026 — GROUP ${numPad}: ${group.name.toUpperCase()}`,
          `Leader: ${leaderNames}`,
          '',
          'Members:',
          ...members.map((m, i) => `${i + 1}. ${m.name}${m.church ? ' (' + m.church + ')' : ''}`),
        ];
        copyText(lines.join('\n'), 'Group roster copied!');
      });
    }

    const btnShare = document.getElementById('btn-share-group');
    if (btnShare) {
      btnShare.addEventListener('click', () => {
        const url = new URL(location.href);
        url.searchParams.delete('q');
        url.searchParams.set('group', String(group.num));
        copyText(url.toString(), `Link to Group ${numPad} copied!`);
      });
    }

    const btnReset = document.getElementById('btn-search-another');
    if (btnReset) btnReset.addEventListener('click', resetToSearch);
  }

  function resetToSearch() {
    els.searchInput.value = '';
    els.btnClearSearch.hidden = true;
    els.searchStatus.hidden = true;
    els.matchList.hidden = true;
    els.assignmentView.hidden = true;
    els.welcomeCard.hidden = false;
    els.quickHints.hidden = false;
    updateUrlParams('', '');
    els.searchInput.focus();
  }

  /* ========================================================================
     4. LIVE SEARCH HANDLER
     ======================================================================== */
  function updateUrlParams(q, groupNum) {
    try {
      const url = new URL(location.href);
      if (q) url.searchParams.set('q', q);
      else url.searchParams.delete('q');
      if (groupNum) url.searchParams.set('group', String(groupNum));
      else url.searchParams.delete('group');
      history.replaceState(null, '', url.toString());
    } catch {}
  }

  function runSearch(rawQuery) {
    const query = String(rawQuery || '').trim();
    els.btnClearSearch.hidden = !query;

    if (!query) {
      els.searchStatus.hidden = true;
      els.matchList.hidden = true;
      els.assignmentView.hidden = true;
      els.welcomeCard.hidden = false;
      els.quickHints.hidden = false;
      return;
    }

    els.welcomeCard.hidden = true;
    els.quickHints.hidden = true;

    const qNorm = norm(query);
    const qTokens = qNorm.split(' ').filter(Boolean);

    // Check direct group number / Bible name lookup (e.g. "12", "Group 8", "Bethel")
    const directGroup = findGroupDirectMatch(qNorm);

    const scored = [];
    for (const p of peopleIndex) {
      const sc = scorePerson(p, qNorm, qTokens);
      if (sc > 0) scored.push({ person: p, score: sc });
    }
    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (a.person.kind !== b.person.kind) return a.person.kind === 'leader' ? -1 : 1;
      return a.person.name.localeCompare(b.person.name);
    });

    // If user typed a group number/name and no strong person match, open the Group Card directly!
    if (directGroup && (scored.length === 0 || scored[0].score < 600)) {
      els.searchStatus.hidden = true;
      els.matchList.hidden = true;
      renderGroupCard(directGroup, null);
      return;
    }

    if (scored.length === 0) {
      els.searchStatus.hidden = true;
      els.matchList.hidden = true;
      els.assignmentView.innerHTML = `
        <div class="empty-card">
          <h2>No match found for “${escapeHtml(query)}”</h2>
          <p>
            Try searching just your <strong>first name</strong> or <strong>last name</strong> (without middle initial),
            or check with the <strong>On-Site Registration Desk</strong> if you registered late.
          </p>
          <button type="button" class="pill-btn pill-btn--ghost" id="btn-empty-browse">Browse All 35 Groups</button>
        </div>
      `;
      els.assignmentView.hidden = false;
      const bb = document.getElementById('btn-empty-browse');
      if (bb) bb.addEventListener('click', () => switchTab('browse'));
      return;
    }

    // Single clear match -> immediately open their full Small Group Card!
    if (scored.length === 1 || (scored[0].score >= 950 && scored[1].score < 700)) {
      const top = scored[0].person;
      els.searchStatus.hidden = true;
      els.matchList.hidden = true;
      if (top.kind === 'pending') {
        renderPendingCard(top);
      } else {
        renderGroupCard(groupByNum.get(top.groupNum), top);
      }
      return;
    }

    // Multiple matches -> show crisp picker list so user taps their own name
    els.assignmentView.hidden = true;
    const shown = scored.slice(0, 25);
    els.searchStatus.innerHTML = `
      <span>Found <strong>${scored.length}</strong> ${scored.length === 1 ? 'match' : 'matches'} — tap your name to open your group</span>
      ${scored.length > 25 ? '<span>Keep typing to narrow down</span>' : ''}
    `;
    els.searchStatus.hidden = false;

    els.matchList.innerHTML = '';
    shown.forEach(({ person }) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `match-btn is-${person.kind}`;
      const badgeCls =
        person.kind === 'leader'
          ? 'role-badge--leader'
          : person.kind === 'pending'
          ? 'role-badge--pending'
          : person.roleLabel === 'Volunteer'
          ? 'role-badge--volunteer'
          : 'role-badge--delegate';
      const groupPill =
        person.groupNum !== null
          ? `#${String(person.groupNum).padStart(2, '0')} ${person.groupName.toUpperCase()}`
          : 'PENDING';

      btn.innerHTML = `
        <div class="match-left">
          <span class="match-name">${highlightName(person.name, qTokens)}</span>
          <span class="match-meta">
            <span class="role-badge ${badgeCls}">${escapeHtml(person.roleLabel)}</span>
            ${person.church ? `<span>${escapeHtml(person.church)}</span>` : ''}
          </span>
        </div>
        <span class="match-group-pill">${escapeHtml(groupPill)}</span>
      `;
      btn.addEventListener('click', () => {
        els.matchList.hidden = true;
        els.searchStatus.innerHTML = `
          <span>Showing assignment for <strong>${escapeHtml(person.name)}</strong></span>
          <button type="button" class="pill-btn pill-btn--ghost" id="btn-back-matches" style="min-height:32px;padding:4px 10px;font-size:0.7rem">← Back to ${scored.length} results</button>
        `;
        els.searchStatus.hidden = false;
        const backBtn = document.getElementById('btn-back-matches');
        if (backBtn) {
          backBtn.addEventListener('click', () => {
            els.assignmentView.hidden = true;
            runSearch(els.searchInput.value);
          });
        }
        if (person.kind === 'pending') {
          renderPendingCard(person);
        } else {
          renderGroupCard(groupByNum.get(person.groupNum), person);
        }
        els.assignmentView.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
      els.matchList.appendChild(btn);
    });
    els.matchList.hidden = false;
  }

  /* ========================================================================
     5. ALL 35 SMALL GROUPS DIRECTORY
     ======================================================================== */
  function renderGroupsDirectory(filterText) {
    const q = norm(filterText);
    els.btnClearBrowse.hidden = !filterText;

    const list = (DATA.groups || []).filter((g) => {
      if (!q) return true;
      const hay = norm(
        `group ${g.num} ${String(g.num).padStart(2, '0')} ${g.name} ` +
          (g.leaders || []).map((l) => `${l.name} ${l.church}`).join(' ') +
          ' ' +
          (g.members || []).map((m) => `${m.name} ${m.church}`).join(' ')
      );
      return q.split(' ').every((tok) => hay.includes(tok));
    });

    els.browseCount.textContent = `Showing ${list.length} of ${(DATA.groups || []).length} groups`;
    els.groupsGrid.innerHTML = '';

    if (!list.length) {
      els.groupsGrid.innerHTML = `<div class="empty-card" style="grid-column:1/-1"><h2>No matching groups</h2><p>Try clearing the filter or searching by delegate name.</p></div>`;
      return;
    }

    list.forEach((g) => {
      const numPad = String(g.num).padStart(2, '0');
      const leaderStr = (g.leaders || []).map((l) => l.name).join(' & ') || 'TBA';
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'dir-card';
      card.innerHTML = `
        <div class="dir-head">
          <span class="dir-num">GROUP ${numPad}</span>
          <span class="dir-count">${(g.members || []).length} members</span>
        </div>
        <h3 class="dir-name">${escapeHtml(g.name)}</h3>
        <div class="dir-leader">Leader: <strong>${escapeHtml(leaderStr)}</strong></div>
      `;
      card.addEventListener('click', () => {
        switchTab('find');
        els.searchInput.value = `Group ${numPad} ${g.name}`;
        els.btnClearSearch.hidden = false;
        els.welcomeCard.hidden = true;
        els.quickHints.hidden = true;
        els.matchList.hidden = true;
        els.searchStatus.innerHTML = `
          <span>Viewing <strong>Group ${numPad}: ${escapeHtml(g.name)}</strong></span>
          <button type="button" class="pill-btn pill-btn--ghost" id="btn-back-dir" style="min-height:32px;padding:4px 10px;font-size:0.7rem">← All 35 Groups</button>
        `;
        els.searchStatus.hidden = false;
        const b = document.getElementById('btn-back-dir');
        if (b) b.addEventListener('click', () => switchTab('browse'));
        renderGroupCard(g, null);
        updateUrlParams('', g.num);
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
      els.groupsGrid.appendChild(card);
    });
  }

  /* ========================================================================
     6. TAB SWITCHING & WIRING
     ======================================================================== */
  function switchTab(mode) {
    const isFind = mode === 'find';
    els.tabFind.classList.toggle('is-active', isFind);
    els.tabFind.setAttribute('aria-selected', String(isFind));
    els.tabBrowse.classList.toggle('is-active', !isFind);
    els.tabBrowse.setAttribute('aria-selected', String(!isFind));
    els.panelFind.hidden = !isFind;
    els.panelBrowse.hidden = isFind;
    if (!isFind) {
      renderGroupsDirectory(els.browseFilter.value);
    }
  }

  els.tabFind.addEventListener('click', () => switchTab('find'));
  els.tabBrowse.addEventListener('click', () => switchTab('browse'));
  els.btnJumpBrowse.addEventListener('click', () => switchTab('browse'));

  els.searchInput.addEventListener('input', () => {
    const val = els.searchInput.value;
    runSearch(val);
  });

  els.searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const firstMatch = els.matchList.querySelector('.match-btn');
      if (firstMatch && !els.matchList.hidden) {
        firstMatch.click();
        e.preventDefault();
      }
    } else if (e.key === 'Escape') {
      resetToSearch();
    }
  });

  els.btnClearSearch.addEventListener('click', resetToSearch);

  els.browseFilter.addEventListener('input', () => {
    renderGroupsDirectory(els.browseFilter.value);
  });
  els.btnClearBrowse.addEventListener('click', () => {
    els.browseFilter.value = '';
    renderGroupsDirectory('');
    els.browseFilter.focus();
  });

  // Init stats + deep link (?q=... or ?group=...)
  if (els.statGroups) els.statGroups.textContent = String(DATA.totalGroups || (DATA.groups || []).length);
  if (els.statLeaders) els.statLeaders.textContent = String(DATA.totalLeaders || 0);

  const params = new URLSearchParams(location.search);
  const qParam = params.get('q');
  const gParam = params.get('group');
  if (gParam && groupByNum.has(parseInt(gParam, 10))) {
    const g = groupByNum.get(parseInt(gParam, 10));
    els.searchInput.value = `Group ${String(g.num).padStart(2, '0')} ${g.name}`;
    els.btnClearSearch.hidden = false;
    els.welcomeCard.hidden = true;
    els.quickHints.hidden = true;
    renderGroupCard(g, null);
  } else if (qParam) {
    els.searchInput.value = qParam;
    runSearch(qParam);
  }

  // Activate preloaded Google Fonts without blocking initial render
  const gf = document.getElementById('gfonts');
  if (gf && gf.rel !== 'stylesheet') {
    gf.rel = 'stylesheet';
  }

  // Live Cloud Sync: silently fetch latest Google Sheet data via Vercel Edge-cached /api/groups
  // Zero latency on first paint (static groups-data.js renders immediately), updates live within 60s of any sheet edit.
  (async function syncFromCloud() {
    try {
      const res = await fetch('./api/groups', { headers: { Accept: 'application/json' } });
      if (!res.ok) return;
      const live = await res.json();
      if (!live || !Array.isArray(live.groups) || live.groups.length === 0) return;

      try {
        localStorage.setItem(CLOUD_CACHE_KEY, JSON.stringify(live));
      } catch (_) {}

      const nextFp = dataFingerprint(live);
      if (nextFp && nextFp !== currentFingerprint) {
        rebuildIndex(live);
        if (!els.panelBrowse.hidden) {
          renderGroupsDirectory(els.browseFilter.value);
        } else if (els.searchInput.value.trim()) {
          runSearch(els.searchInput.value);
        } else {
          const pNow = new URLSearchParams(location.search);
          const gNow = pNow.get('group');
          if (gNow && groupByNum.has(parseInt(gNow, 10))) {
            renderGroupCard(groupByNum.get(parseInt(gNow, 10)), null);
          }
        }
      }
    } catch (_) {
      // Offline or fallback: static groups-data.js / cached snapshot stays active seamlessly
    }
  })();

  // Register offline-first Service Worker for instant 0ms repeat opens
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }
})();
