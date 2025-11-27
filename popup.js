/**
 * Popup 脚本：处理用户界面交互
 */

document.addEventListener('DOMContentLoaded', () => {
  const loadingEl = document.getElementById('loading');
  const emptyStateEl = document.getElementById('empty-state');
  const statsContainerEl = document.getElementById('stats-container');
  const totalRecordsEl = document.getElementById('total-records');
  const uniqueIdsEl = document.getElementById('unique-ids');
  const seenRequestsEl = document.getElementById('seen-requests');
  const recentRecordsEl = document.getElementById('recent-records');
  const recentListEl = document.getElementById('recent-list');
  const downloadCsvBtn = document.getElementById('download-csv');
  const downloadJsonBtn = document.getElementById('download-json');
  const clearDataBtn = document.getElementById('clear-data');
  const interceptorToggle = document.getElementById('interceptor-toggle');
  const statusIndicator = document.getElementById('status-indicator');
  const statusText = document.getElementById('interceptor-status-text');
  
  // 加载统计数据
  function loadStats() {
    chrome.runtime.sendMessage({ action: 'getStats' }, (response) => {
      loadingEl.style.display = 'none';
      
      if (!response || response.totalRecords === 0) {
        emptyStateEl.style.display = 'block';
        statsContainerEl.style.display = 'none';
        return;
      }
      
      emptyStateEl.style.display = 'none';
      statsContainerEl.style.display = 'block';
      
      totalRecordsEl.textContent = response.totalRecords;
      uniqueIdsEl.textContent = response.uniqueIds;
      seenRequestsEl.textContent = response.seenRequests;
      
      // 显示最近记录
      if (response.recentRecords && response.recentRecords.length > 0) {
        recentRecordsEl.style.display = 'block';
        recentListEl.innerHTML = response.recentRecords.map(record => {
          const methodClass = `method-${record.method.toLowerCase()}`;
          return `
            <div class="record-item">
              <span class="record-method ${methodClass}">${record.method}</span>
              <span class="record-api">${record.apiName || record.url}</span>
              <div class="record-id">ID: ${record.arexRecordId}</div>
            </div>
          `;
        }).join('');
      } else {
        recentRecordsEl.style.display = 'none';
      }
    });
  }
  
  // 将 ISO 时间戳转换为本地时间格式 YYYY-MM-DD hh:mm:ss
  function formatLocalTime(isoString) {
    if (!isoString) return '';
    try {
      const date = new Date(isoString);
      const year = date.getFullYear();
      const month = String(date.getMonth() + 1).padStart(2, '0');
      const day = String(date.getDate()).padStart(2, '0');
      const hours = String(date.getHours()).padStart(2, '0');
      const minutes = String(date.getMinutes()).padStart(2, '0');
      const seconds = String(date.getSeconds()).padStart(2, '0');
      return `${year}-${month}-${day} ${hours}:${minutes}:${seconds}`;
    } catch (e) {
      return isoString; // 如果转换失败，返回原始值
    }
  }
  
  // 生成CSV内容
  function generateCSV(data) {
    const headers = ['recordid', '接口名称', '接口请求时间'];
    const rows = data.map((record) => {
      return [
        record.arexRecordId,
        record.apiName || '',
        formatLocalTime(record.timestamp)
      ].map(field => {
        if (typeof field === 'string' && (field.includes(',') || field.includes('"') || field.includes('\n'))) {
          return `"${field.replace(/"/g, '""')}"`;
        }
        return field;
      }).join(',');
    });
    
    const BOM = '\uFEFF';
    return BOM + [headers.join(','), ...rows].join('\n');
  }
  
  // 下载CSV
  downloadCsvBtn.addEventListener('click', () => {
    chrome.runtime.sendMessage({ action: 'getData' }, (response) => {
      if (!response || !response.data || response.data.length === 0) {
        alert('没有数据可下载');
        return;
      }
      
      const csvContent = generateCSV(response.data);
      const filename = `arex-record-id-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.csv`;
      
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 100);
      loadStats();
    });
  });
  
  // 下载JSON
  downloadJsonBtn.addEventListener('click', () => {
    chrome.runtime.sendMessage({ action: 'getData' }, (response) => {
      if (!response || !response.data || response.data.length === 0) {
        alert('没有数据可下载');
        return;
      }
      
      // 转换时间格式为本地时间
      const dataWithLocalTime = response.data.map(record => ({
        ...record,
        timestamp: formatLocalTime(record.timestamp),
        timestampISO: record.timestamp // 保留原始 ISO 时间戳
      }));
      
      const jsonContent = JSON.stringify(dataWithLocalTime, null, 2);
      const filename = `arex-record-id-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.json`;
      
      const blob = new Blob([jsonContent], { type: 'application/json;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 100);
      loadStats();
    });
  });
  
  // 清空数据
  clearDataBtn.addEventListener('click', () => {
    // if (confirm('确定要清空所有数据吗？此操作不可恢复。')) {
      chrome.runtime.sendMessage({ action: 'clearData' }, () => {
        loadStats();
      });
    // }
  });
  
  // 加载拦截器状态
  function loadInterceptorStatus() {
    chrome.storage.local.get(['interceptorEnabled'], (result) => {
      const enabled = result.interceptorEnabled !== false; // 默认为 true
      interceptorToggle.checked = enabled;
      updateStatusUI(enabled);
    });
  }
  
  // 更新状态UI
  function updateStatusUI(enabled) {
    if (enabled) {
      statusIndicator.className = 'status-indicator status-on';
      statusText.textContent = '拦截器已开启';
    } else {
      statusIndicator.className = 'status-indicator status-off';
      statusText.textContent = '拦截器已关闭';
    }
  }
  
  // 切换拦截器状态
  interceptorToggle.addEventListener('change', (e) => {
    const enabled = e.target.checked;
    chrome.storage.local.set({ interceptorEnabled: enabled }, () => {
      updateStatusUI(enabled);
      
      // 通知所有标签页更新拦截器状态
      chrome.tabs.query({}, (tabs) => {
        tabs.forEach(tab => {
          chrome.tabs.sendMessage(tab.id, {
            action: 'updateInterceptorStatus',
            enabled: enabled
          }).catch(() => {
            // 忽略错误（某些标签页可能无法接收消息）
          });
        });
      });
      
      // 显示提示
      const message = enabled ? '拦截器已开启' : '拦截器已关闭';
      console.log(`【AREX-EXACTOR】[AREX Popup] ${message}`);
    });
  });
  
  // 初始化加载
  loadInterceptorStatus();
  loadStats();
  
  // 监听数据更新
  chrome.runtime.onMessage.addListener((request) => {
    if (request.action === 'dataUpdated') {
      loadStats();
    }
  });
});

