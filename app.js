/**
 * InstaTracker — Instagram Follower & Following Tracker
 * 
 * Parses Instagram data exports (JSON/ZIP) and tracks changes
 * in followers and following across multiple snapshots.
 * All data is stored locally in localStorage for privacy.
 */

// ===== Constants =====
const STORAGE_KEY = 'instatracker_snapshots';

// ===== App State =====
const state = {
  snapshots: [],
  followersChart: null,
  followingChart: null,
};

// ===== Initialization =====
document.addEventListener('DOMContentLoaded', () => {
  loadSnapshots();
  initTabs();
  initUpload();
  initSearch();
  renderDashboard();
});

// ===== Tab Navigation =====
function initTabs() {
  const tabs = document.querySelectorAll('.nav-tab');
  tabs.forEach(tab => {
    tab.addEventListener('click', () => {
      const targetId = tab.dataset.tab;
      // Deactivate all
      tabs.forEach(t => t.classList.remove('active'));
      document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
      // Activate target
      tab.classList.add('active');
      const content = document.getElementById(`content-${targetId}`);
      if (content) {
        content.classList.add('active');
        // Re-trigger animation
        content.style.animation = 'none';
        content.offsetHeight; // trigger reflow
        content.style.animation = '';
      }
      // Re-render charts when trends tab is opened
      if (targetId === 'trends') {
        renderTrends();
      }
    });
  });
}

// ===== File Upload =====
function initUpload() {
  const dropZone = document.getElementById('dropZone');
  const fileInput = document.getElementById('fileInput');
  const btnSelect = document.getElementById('btnSelectFiles');

  // Click to upload
  btnSelect.addEventListener('click', (e) => {
    e.stopPropagation();
    fileInput.click();
  });
  dropZone.addEventListener('click', () => fileInput.click());

  // File selected
  fileInput.addEventListener('change', (e) => {
    if (e.target.files.length > 0) {
      handleFiles(Array.from(e.target.files));
    }
  });

  // Drag and drop
  dropZone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropZone.classList.add('dragover');
  });

  dropZone.addEventListener('dragleave', (e) => {
    e.preventDefault();
    dropZone.classList.remove('dragover');
  });

  dropZone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropZone.classList.remove('dragover');
    if (e.dataTransfer.files.length > 0) {
      handleFiles(Array.from(e.dataTransfer.files));
    }
  });
}

// ===== File Processing =====
async function handleFiles(files) {
  showProgress('Обработка файлов...', 10);

  try {
    let followers = [];
    let following = [];

    for (const file of files) {
      if (file.name.endsWith('.zip')) {
        showProgress('Распаковка ZIP-архива...', 30);
        const result = await parseZipFile(file);
        followers = followers.concat(result.followers);
        following = following.concat(result.following);
      } else if (file.name.endsWith('.json')) {
        showProgress(`Обработка ${file.name}...`, 30);
        const result = await parseJsonFile(file);
        followers = followers.concat(result.followers);
        following = following.concat(result.following);
      }
    }

    showProgress('Сохранение данных...', 80);

    if (followers.length === 0 && following.length === 0) {
      hideProgress();
      showToast('Не удалось найти данные о подписчиках/подписках в загруженных файлах', 'error');
      return;
    }

    // Deduplicate
    followers = [...new Set(followers)];
    following = [...new Set(following)];

    // Create snapshot
    const snapshot = {
      id: Date.now().toString(),
      date: new Date().toISOString(),
      followers,
      following,
    };

    state.snapshots.push(snapshot);
    saveSnapshots();

    showProgress('Готово!', 100);
    setTimeout(() => {
      hideProgress();
      showToast(`Загружено: ${followers.length} подписчиков, ${following.length} подписок`, 'success');
      renderDashboard();
      // Switch to dashboard tab
      document.querySelector('[data-tab="dashboard"]').click();
    }, 500);

  } catch (err) {
    hideProgress();
    console.error('Error processing files:', err);
    showToast('Ошибка обработки файлов: ' + err.message, 'error');
  }
}

// ===== ZIP Parsing =====
async function parseZipFile(file) {
  const zip = await JSZip.loadAsync(file);
  const followers = [];
  const following = [];

  // Search for relevant JSON files in the ZIP
  const fileEntries = Object.keys(zip.files);
  
  for (const path of fileEntries) {
    const lowerPath = path.toLowerCase();
    
    // Skip directories
    if (zip.files[path].dir) continue;
    
    // Only process JSON files
    if (!lowerPath.endsWith('.json')) continue;

    // Check if this is a followers or following file
    const isFollowers = lowerPath.includes('followers') && !lowerPath.includes('following');
    const isFollowing = lowerPath.includes('following');

    if (!isFollowers && !isFollowing) continue;

    try {
      const content = await zip.files[path].async('string');
      const data = JSON.parse(content);
      const usernames = extractUsernames(data);

      if (isFollowers) {
        followers.push(...usernames);
      } else if (isFollowing) {
        following.push(...usernames);
      }
    } catch (e) {
      console.warn(`Could not parse ${path}:`, e);
    }
  }

  return { followers, following };
}

// ===== JSON File Parsing =====
async function parseJsonFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const data = JSON.parse(e.target.result);
        const usernames = extractUsernames(data);
        const lowerName = file.name.toLowerCase();

        const isFollowers = lowerName.includes('followers');
        const isFollowing = lowerName.includes('following');

        // If filename doesn't indicate type, try to detect from content
        if (!isFollowers && !isFollowing) {
          // Put all usernames in both arrays as we can't determine
          resolve({ followers: usernames, following: [] });
        } else {
          resolve({
            followers: isFollowers ? usernames : [],
            following: isFollowing ? usernames : [],
          });
        }
      } catch (err) {
        reject(new Error(`Не удалось прочитать ${file.name}: ${err.message}`));
      }
    };
    reader.onerror = () => reject(new Error(`Ошибка чтения файла ${file.name}`));
    reader.readAsText(file);
  });
}

// ===== Extract Usernames from Instagram JSON =====
function extractUsernames(data) {
  const usernames = [];

  // Handle array format (newer exports)
  if (Array.isArray(data)) {
    for (const item of data) {
      if (item.string_list_data && Array.isArray(item.string_list_data)) {
        for (const entry of item.string_list_data) {
          if (entry.value) {
            usernames.push(entry.value);
          } else if (entry.href) {
            // Extract username from URL
            const match = entry.href.match(/instagram\.com\/([^/?]+)/);
            if (match) usernames.push(match[1]);
          }
        }
      }
    }
    return usernames;
  }

  // Handle object format (older exports)
  if (typeof data === 'object' && data !== null) {
    // Check common keys
    const keysToCheck = [
      'relationships_followers',
      'relationships_following',
      'followers',
      'following',
    ];

    for (const key of keysToCheck) {
      if (data[key] && Array.isArray(data[key])) {
        for (const item of data[key]) {
          if (item.string_list_data && Array.isArray(item.string_list_data)) {
            for (const entry of item.string_list_data) {
              if (entry.value) {
                usernames.push(entry.value);
              } else if (entry.href) {
                const match = entry.href.match(/instagram\.com\/([^/?]+)/);
                if (match) usernames.push(match[1]);
              }
            }
          }
          // Simpler format: just { username: "..." }
          if (item.username) {
            usernames.push(item.username);
          }
          // Another format: just a string
          if (typeof item === 'string') {
            usernames.push(item);
          }
        }
      }
    }

    // If no known keys found, try to find any array of users
    if (usernames.length === 0) {
      for (const key of Object.keys(data)) {
        if (Array.isArray(data[key])) {
          for (const item of data[key]) {
            if (item && item.string_list_data) {
              for (const entry of item.string_list_data) {
                if (entry.value) usernames.push(entry.value);
              }
            }
          }
        }
      }
    }
  }

  return usernames;
}

// ===== LocalStorage =====
function saveSnapshots() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state.snapshots));
  } catch (e) {
    console.error('Failed to save to localStorage:', e);
    showToast('Ошибка сохранения данных. Возможно, хранилище переполнено.', 'error');
  }
}

function loadSnapshots() {
  try {
    const data = localStorage.getItem(STORAGE_KEY);
    if (data) {
      state.snapshots = JSON.parse(data);
    }
  } catch (e) {
    console.error('Failed to load from localStorage:', e);
    state.snapshots = [];
  }
}

// ===== Dashboard Rendering =====
function renderDashboard() {
  const hasData = state.snapshots.length > 0;
  
  document.getElementById('dashboardEmpty').style.display = hasData ? 'none' : 'block';
  document.getElementById('dashboardContent').style.display = hasData ? 'block' : 'none';

  if (!hasData) return;

  const latest = state.snapshots[state.snapshots.length - 1];
  const previous = state.snapshots.length > 1 ? state.snapshots[state.snapshots.length - 2] : null;

  // Stats
  animateCounter('statFollowers', latest.followers.length);
  animateCounter('statFollowing', latest.following.length);

  if (previous) {
    const latestFollowersSet = new Set(latest.followers);
    const prevFollowersSet = new Set(previous.followers);
    const latestFollowingSet = new Set(latest.following);
    const prevFollowingSet = new Set(previous.following);

    const gained = [...latestFollowersSet].filter(u => !prevFollowersSet.has(u));
    const lost = [...prevFollowersSet].filter(u => !latestFollowersSet.has(u));

    animateCounter('statGained', gained.length);
    animateCounter('statLost', lost.length);

    const followersDiff = latest.followers.length - previous.followers.length;
    const followingDiff = latest.following.length - previous.following.length;

    document.getElementById('statFollowersChange').textContent = 
      `${followersDiff >= 0 ? '+' : ''}${followersDiff} с прошлого снапшота`;
    document.getElementById('statFollowingChange').textContent = 
      `${followingDiff >= 0 ? '+' : ''}${followingDiff} с прошлого снапшота`;
  } else {
    animateCounter('statGained', 0);
    animateCounter('statLost', 0);
    document.getElementById('statFollowersChange').textContent = 'первый снапшот';
    document.getElementById('statFollowingChange').textContent = 'первый снапшот';
  }

  // Snapshot info
  const dateStr = formatDate(latest.date);
  document.getElementById('snapshotInfo').innerHTML = `
    <div class="snapshot-info__dot"></div>
    <span><span class="snapshot-info__label">Последний снапшот:</span> ${dateStr}</span>
    <span><span class="snapshot-info__label">Всего снапшотов:</span> ${state.snapshots.length}</span>
  `;

  // History
  renderHistory();

  // Update changes
  renderChanges();

  // Update non-mutual
  renderNonMutual();
}

// ===== Animate Counter =====
function animateCounter(elementId, targetValue) {
  const el = document.getElementById(elementId);
  const startValue = parseInt(el.textContent) || 0;
  const duration = 600;
  const startTime = performance.now();

  function update(currentTime) {
    const elapsed = currentTime - startTime;
    const progress = Math.min(elapsed / duration, 1);
    
    // Ease-out cubic
    const eased = 1 - Math.pow(1 - progress, 3);
    const current = Math.round(startValue + (targetValue - startValue) * eased);
    
    el.textContent = current.toLocaleString('ru-RU');
    
    if (progress < 1) {
      requestAnimationFrame(update);
    }
  }

  requestAnimationFrame(update);
}

// ===== History Rendering =====
function renderHistory() {
  const container = document.getElementById('historyList');
  container.innerHTML = '';

  // Show snapshots in reverse order (newest first)
  const sorted = [...state.snapshots].reverse();

  for (const snapshot of sorted) {
    const item = document.createElement('div');
    item.className = 'history-item';
    item.innerHTML = `
      <div>
        <div class="history-item__date">${formatDate(snapshot.date)}</div>
      </div>
      <div class="history-item__stats">
        <span>👥 ${snapshot.followers.length}</span>
        <span>➡️ ${snapshot.following.length}</span>
      </div>
      <button class="history-item__delete" data-id="${snapshot.id}" title="Удалить снапшот">✕</button>
    `;
    container.appendChild(item);
  }

  // Delete handlers
  container.querySelectorAll('.history-item__delete').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = btn.dataset.id;
      if (confirm('Удалить этот снапшот?')) {
        state.snapshots = state.snapshots.filter(s => s.id !== id);
        saveSnapshots();
        renderDashboard();
        showToast('Снапшот удалён', 'info');
      }
    });
  });
}

// ===== Changes Rendering =====
function renderChanges() {
  const hasMultiple = state.snapshots.length >= 2;
  
  document.getElementById('changesEmpty').style.display = hasMultiple ? 'none' : 'block';
  document.getElementById('changesContent').style.display = hasMultiple ? 'block' : 'none';

  if (!hasMultiple) return;

  // Populate snapshot selectors
  populateSnapshotSelectors();

  // Get selected snapshots and compare
  compareSnapshots();
}

function populateSnapshotSelectors() {
  const fromSelect = document.getElementById('compareFrom');
  const toSelect = document.getElementById('compareTo');
  
  // Remove old event listeners by replacing elements
  const newFrom = fromSelect.cloneNode(false);
  const newTo = toSelect.cloneNode(false);
  fromSelect.parentNode.replaceChild(newFrom, fromSelect);
  toSelect.parentNode.replaceChild(newTo, toSelect);

  for (let i = 0; i < state.snapshots.length; i++) {
    const snapshot = state.snapshots[i];
    const label = formatDate(snapshot.date);
    
    const optFrom = document.createElement('option');
    optFrom.value = i;
    optFrom.textContent = label;
    newFrom.appendChild(optFrom);

    const optTo = document.createElement('option');
    optTo.value = i;
    optTo.textContent = label;
    newTo.appendChild(optTo);
  }

  // Default: compare second-to-last with last
  newFrom.value = state.snapshots.length - 2;
  newTo.value = state.snapshots.length - 1;

  newFrom.addEventListener('change', compareSnapshots);
  newTo.addEventListener('change', compareSnapshots);
}

function compareSnapshots() {
  const fromIdx = parseInt(document.getElementById('compareFrom').value);
  const toIdx = parseInt(document.getElementById('compareTo').value);

  if (isNaN(fromIdx) || isNaN(toIdx)) return;

  const from = state.snapshots[fromIdx];
  const to = state.snapshots[toIdx];

  if (!from || !to) return;

  const fromFollowers = new Set(from.followers);
  const toFollowers = new Set(to.followers);
  const fromFollowing = new Set(from.following);
  const toFollowing = new Set(to.following);

  const newFollowers = [...toFollowers].filter(u => !fromFollowers.has(u)).sort();
  const lostFollowers = [...fromFollowers].filter(u => !toFollowers.has(u)).sort();
  const newFollowing = [...toFollowing].filter(u => !fromFollowing.has(u)).sort();
  const unfollowed = [...fromFollowing].filter(u => !toFollowing.has(u)).sort();

  renderUserList('listNewFollowers', 'countNewFollowers', newFollowers);
  renderUserList('listLostFollowers', 'countLostFollowers', lostFollowers);
  renderUserList('listNewFollowing', 'countNewFollowing', newFollowing);
  renderUserList('listUnfollowed', 'countUnfollowed', unfollowed);
}

// ===== Non-Mutual Rendering =====
function renderNonMutual() {
  const hasData = state.snapshots.length > 0;
  
  document.getElementById('nonmutualEmpty').style.display = hasData ? 'none' : 'block';
  document.getElementById('nonmutualContent').style.display = hasData ? 'block' : 'none';

  if (!hasData) return;

  const latest = state.snapshots[state.snapshots.length - 1];
  const followersSet = new Set(latest.followers);
  const followingSet = new Set(latest.following);

  // Fans: follow you but you don't follow them
  const fans = [...followersSet].filter(u => !followingSet.has(u)).sort();
  
  // Not following back: you follow them but they don't follow you
  const notFollowingBack = [...followingSet].filter(u => !followersSet.has(u)).sort();

  renderUserList('listFans', 'countFans', fans);
  renderUserList('listNotFollowingBack', 'countNotFollowingBack', notFollowingBack);
}

// ===== Render User List =====
function renderUserList(listId, countId, usernames) {
  const list = document.getElementById(listId);
  const count = document.getElementById(countId);

  count.textContent = usernames.length;
  list.innerHTML = '';

  if (usernames.length === 0) {
    list.innerHTML = `
      <div class="change-panel__empty">
        <div class="change-panel__empty-icon">✨</div>
        <div>Пусто</div>
      </div>
    `;
    return;
  }

  // Store full list for search
  list.dataset.allUsers = JSON.stringify(usernames);

  for (const username of usernames) {
    const li = document.createElement('li');
    li.className = 'user-item';
    li.innerHTML = `
      <div class="user-item__avatar">${username.charAt(0).toUpperCase()}</div>
      <span class="user-item__name">@${escapeHtml(username)}</span>
      <a class="user-item__link" href="https://instagram.com/${encodeURIComponent(username)}" target="_blank" rel="noopener">↗</a>
    `;
    list.appendChild(li);
  }
}

// ===== Search =====
function initSearch() {
  document.querySelectorAll('.search-input').forEach(input => {
    input.addEventListener('input', (e) => {
      const query = e.target.value.toLowerCase().trim();
      const listId = e.target.dataset.list;
      const list = document.getElementById(listId);
      
      if (!list || !list.dataset.allUsers) return;

      const allUsers = JSON.parse(list.dataset.allUsers);
      const filtered = query 
        ? allUsers.filter(u => u.toLowerCase().includes(query))
        : allUsers;

      // Re-render filtered list
      list.innerHTML = '';
      
      if (filtered.length === 0) {
        list.innerHTML = `
          <div class="change-panel__empty">
            <div class="change-panel__empty-icon">🔍</div>
            <div>Ничего не найдено</div>
          </div>
        `;
        return;
      }

      for (const username of filtered) {
        const li = document.createElement('li');
        li.className = 'user-item';
        li.innerHTML = `
          <div class="user-item__avatar">${username.charAt(0).toUpperCase()}</div>
          <span class="user-item__name">@${escapeHtml(username)}</span>
          <a class="user-item__link" href="https://instagram.com/${encodeURIComponent(username)}" target="_blank" rel="noopener">↗</a>
        `;
        list.appendChild(li);
      }
    });
  });
}

// ===== Trends / Charts =====
function renderTrends() {
  const hasMultiple = state.snapshots.length >= 2;
  
  document.getElementById('trendsEmpty').style.display = hasMultiple ? 'none' : 'block';
  document.getElementById('trendsContent').style.display = hasMultiple ? 'block' : 'none';

  if (!hasMultiple) return;

  const labels = state.snapshots.map(s => formatDateShort(s.date));
  const followersData = state.snapshots.map(s => s.followers.length);
  const followingData = state.snapshots.map(s => s.following.length);

  // Chart.js defaults for dark theme
  Chart.defaults.color = '#8e8ea0';
  Chart.defaults.borderColor = 'rgba(255, 255, 255, 0.04)';
  Chart.defaults.font.family = "'Inter', sans-serif";

  // Followers chart
  if (state.followersChart) {
    state.followersChart.destroy();
  }

  const followersCtx = document.getElementById('followersChart').getContext('2d');
  const followersGradient = followersCtx.createLinearGradient(0, 0, 0, 280);
  followersGradient.addColorStop(0, 'rgba(131, 58, 180, 0.3)');
  followersGradient.addColorStop(1, 'rgba(131, 58, 180, 0.0)');

  state.followersChart = new Chart(followersCtx, {
    type: 'line',
    data: {
      labels,
      datasets: [{
        label: 'Подписчики',
        data: followersData,
        borderColor: '#833AB4',
        backgroundColor: followersGradient,
        fill: true,
        tension: 0.4,
        pointRadius: 5,
        pointHoverRadius: 7,
        pointBackgroundColor: '#833AB4',
        pointBorderColor: '#0a0a0f',
        pointBorderWidth: 2,
        borderWidth: 2,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: {
        intersect: false,
        mode: 'index',
      },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: 'rgba(14, 14, 24, 0.95)',
          titleColor: '#f0f0f5',
          bodyColor: '#8e8ea0',
          borderColor: 'rgba(255, 255, 255, 0.08)',
          borderWidth: 1,
          padding: 12,
          cornerRadius: 8,
          displayColors: false,
        },
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: { font: { size: 11 } },
        },
        y: {
          grid: { color: 'rgba(255, 255, 255, 0.03)' },
          ticks: { font: { size: 11 } },
          beginAtZero: false,
        },
      },
    },
  });

  // Following chart
  if (state.followingChart) {
    state.followingChart.destroy();
  }

  const followingCtx = document.getElementById('followingChart').getContext('2d');
  const followingGradient = followingCtx.createLinearGradient(0, 0, 0, 280);
  followingGradient.addColorStop(0, 'rgba(99, 102, 241, 0.3)');
  followingGradient.addColorStop(1, 'rgba(99, 102, 241, 0.0)');

  state.followingChart = new Chart(followingCtx, {
    type: 'line',
    data: {
      labels,
      datasets: [{
        label: 'Подписки',
        data: followingData,
        borderColor: '#6366f1',
        backgroundColor: followingGradient,
        fill: true,
        tension: 0.4,
        pointRadius: 5,
        pointHoverRadius: 7,
        pointBackgroundColor: '#6366f1',
        pointBorderColor: '#0a0a0f',
        pointBorderWidth: 2,
        borderWidth: 2,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: {
        intersect: false,
        mode: 'index',
      },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: 'rgba(14, 14, 24, 0.95)',
          titleColor: '#f0f0f5',
          bodyColor: '#8e8ea0',
          borderColor: 'rgba(255, 255, 255, 0.08)',
          borderWidth: 1,
          padding: 12,
          cornerRadius: 8,
          displayColors: false,
        },
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: { font: { size: 11 } },
        },
        y: {
          grid: { color: 'rgba(255, 255, 255, 0.03)' },
          ticks: { font: { size: 11 } },
          beginAtZero: false,
        },
      },
    },
  });
}

// ===== Progress Bar =====
function showProgress(text, percent) {
  const container = document.getElementById('uploadProgress');
  const fill = document.getElementById('progressFill');
  const label = document.getElementById('progressText');

  container.classList.add('show');
  fill.style.width = percent + '%';
  label.textContent = text;
}

function hideProgress() {
  const container = document.getElementById('uploadProgress');
  container.classList.remove('show');
}

// ===== Toast Notifications =====
function showToast(message, type = 'info') {
  const container = document.getElementById('toastContainer');
  const toast = document.createElement('div');
  toast.className = `toast toast--${type}`;
  
  const icons = { success: '✅', error: '❌', info: 'ℹ️' };
  toast.innerHTML = `<span>${icons[type] || 'ℹ️'}</span> ${escapeHtml(message)}`;
  
  container.appendChild(toast);

  setTimeout(() => {
    toast.classList.add('removing');
    setTimeout(() => toast.remove(), 300);
  }, 4000);
}

// ===== Utility Functions =====
function formatDate(isoString) {
  const date = new Date(isoString);
  return date.toLocaleDateString('ru-RU', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatDateShort(isoString) {
  const date = new Date(isoString);
  return date.toLocaleDateString('ru-RU', {
    day: 'numeric',
    month: 'short',
  });
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}
