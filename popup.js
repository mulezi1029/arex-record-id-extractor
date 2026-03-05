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
  let allRecentRecords = []; // 存储所有最近记录
  let showAllRecords = false; // 是否显示所有记录
  const downloadCsvBtn = document.getElementById('download-csv');
  const downloadJsonBtn = document.getElementById('download-json');
  const clearDataBtn = document.getElementById('clear-data');
  const solidifyDataBtn = document.getElementById('solidify-data');
  const interceptorToggle = document.getElementById('interceptor-toggle');
  const statusIndicator = document.getElementById('status-indicator');
  const statusText = document.getElementById('interceptor-status-text');
  
  // 白名单相关元素
  const whitelistSection = document.getElementById('whitelist-section');
  const whitelistInput = document.getElementById('whitelist-input');
  const whitelistType = document.getElementById('whitelist-type');
  const addWhitelistBtn = document.getElementById('add-whitelist');
  const whitelistList = document.getElementById('whitelist-list');
  
  // 调试：检查白名单相关元素是否都已加载
  console.log('【AREX-EXACTOR】[Popup] 白名单元素检查:', {
    whitelistSection: !!whitelistSection,
    whitelistInput: !!whitelistInput,
    whitelistType: !!whitelistType,
    addWhitelistBtn: !!addWhitelistBtn,
    whitelistList: !!whitelistList
  });
  
  // 强制录制控制相关元素
  const forceRecordToggle = document.getElementById('force-record-toggle');
  const forceRecordIndicator = document.getElementById('force-record-indicator');
  const forceRecordStatusText = document.getElementById('force-record-status-text');
  const forceRecordTip = document.getElementById('force-record-tip');
  
  // 一键固化时下载CSV控制相关元素
  const downloadCsvToggle = document.getElementById('download-csv-toggle');
  const downloadCsvIndicator = document.getElementById('download-csv-indicator');
  const downloadCsvStatusText = document.getElementById('download-csv-status-text');
  
  // 添加白名单设置按钮
  const whitelistSettingsBtn = document.createElement('button');
  whitelistSettingsBtn.className = 'btn btn-secondary';
  whitelistSettingsBtn.innerHTML = '<span>🛡️</span><span>白名单设置</span>';
  
  // 将白名单设置按钮移动到白名单设置区域上方
  const contentDiv = document.querySelector('.content');
  // 注意：whitelistSection 已经在上面定义过了，这里直接使用
  if (contentDiv && whitelistSection) {
    // 将白名单按钮插入到白名单设置区域之前
    contentDiv.insertBefore(whitelistSettingsBtn, whitelistSection);
    whitelistSettingsBtn.style.marginBottom = '10px';
    whitelistSettingsBtn.style.width = '100%';
  }
  
  // 加载强制录制状态
  function loadForceRecordStatus() {
    chrome.storage.local.get(['forceRecordEnabled'], (result) => {
      const enabled = result.forceRecordEnabled !== false; // 默认为 true
      forceRecordToggle.checked = enabled;
      updateForceRecordUI(enabled);
    });
  }
  
  // 更新强制录制状态UI
  function updateForceRecordUI(enabled) {
    if (enabled) {
      forceRecordIndicator.className = 'status-indicator status-on';
      forceRecordStatusText.textContent = '强制录制';
      // 显示提示信息
      forceRecordTip.style.display = 'block';
    } else {
      forceRecordIndicator.className = 'status-indicator status-off';
      forceRecordStatusText.textContent = '强制录制';
      // 隐藏提示信息
      forceRecordTip.style.display = 'none';
    }
  }
  
  // 切换强制录制状态
  forceRecordToggle.addEventListener('change', (e) => {
    const enabled = e.target.checked;
    chrome.storage.local.set({ forceRecordEnabled: enabled }, () => {
      updateForceRecordUI(enabled);
      
      // 通知所有标签页更新强制录制状态
      chrome.tabs.query({}, (tabs) => {
        tabs.forEach(tab => {
          chrome.tabs.sendMessage(tab.id, {
            action: 'updateForceRecordStatus',
            enabled: enabled
          }).catch(() => {
            // 忽略错误（某些标签页可能无法接收消息）
          });
        });
      });
      
      console.log(`【AREX-EXACTOR】[Popup] 强制录制已${enabled ? '开启' : '关闭'}`);
    });
  });
  
  // 加载固化是否下载CSV设置
  function loadDownloadCsvSetting() {
    chrome.storage.local.get(['downloadCsvOnSolidify'], (result) => {
      const enabled = result.downloadCsvOnSolidify !== false; // 默认为 true
      downloadCsvToggle.checked = enabled;
      updateDownloadCsvUI(enabled);
    });
  }
  
  // 更新固化是否下载CSV状态UI
  function updateDownloadCsvUI(enabled) {
    if (enabled) {
      downloadCsvIndicator.className = 'status-indicator status-on';
      downloadCsvStatusText.textContent = '固化是否下载csv';
    } else {
      downloadCsvIndicator.className = 'status-indicator status-off';
      downloadCsvStatusText.textContent = '固化是否下载csv';
    }
  }
  
  // 切换固化是否下载CSV设置
  downloadCsvToggle.addEventListener('change', (e) => {
    const enabled = e.target.checked;
    chrome.storage.local.set({ downloadCsvOnSolidify: enabled }, () => {
      updateDownloadCsvUI(enabled);
      console.log(`【AREX-EXACTOR】[Popup] 固化是否下载csv已${enabled ? '开启' : '关闭'}`);
    });
  });
  
  // 初始化时加载强制录制状态
  loadForceRecordStatus();
  
  // 白名单设置按钮点击事件 - 刷新白名单列表
  whitelistSettingsBtn.addEventListener('click', () => {
    loadWhitelist();
  });
  
  // 加载白名单数据
  function loadWhitelist() {
    chrome.runtime.sendMessage({ action: 'getWhitelist' }, (response) => {
      if (response && response.whitelist) {
        displayWhitelist(response.whitelist);
      } else {
        displayWhitelist([]);
      }
    });
  }
  
  // 显示白名单列表
  function displayWhitelist(whitelist) {
    whitelistList.innerHTML = '';
    
    if (whitelist.length === 0) {
      whitelistList.innerHTML = '<div style="text-align: center; color: #999; font-size: 12px;">暂无白名单项目，当前默认捕获所有请求</div>';
      return;
    }
    
    // 添加白名单状态提示
    const statusInfo = document.createElement('div');
    statusInfo.className = 'whitelist-status';
    statusInfo.innerHTML = '<div style="text-align: center; color: #666; font-size: 12px; margin-bottom: 10px;">当前仅捕获白名单中的请求</div>';
    whitelistList.appendChild(statusInfo);
    
    whitelist.forEach((item, index) => {
      const whitelistItem = document.createElement('div');
      whitelistItem.className = 'whitelist-item';
      
      const typeText = item.type === 'domain' ? '域名' : (item.type === 'api' ? '接口' : (item.type === 'path' ? '路径' : '方法'));
      
      whitelistItem.innerHTML = `
        <span class="whitelist-item-type ${item.type === 'api' ? 'api' : ''}">${typeText}</span>
        <span class="whitelist-item-value">${item.pattern}</span>
        <button class="whitelist-item-delete" data-index="${index}">删除</button>
      `;
      
      whitelistList.appendChild(whitelistItem);
    });
    
    // 添加删除按钮的事件监听
    document.querySelectorAll('.whitelist-item-delete').forEach(button => {
      button.addEventListener('click', (e) => {
        const index = parseInt(e.target.getAttribute('data-index'));
        removeWhitelistItem(index);
      });
    });
  }
  
  // 添加白名单项目
  function addWhitelistItem() {
    console.log('【AREX-EXACTOR】[Popup] 添加白名单项目被调用');
    
    if (!whitelistInput || !whitelistType) {
      console.error('【AREX-EXACTOR】[Popup] 白名单输入元素不存在');
      alert('白名单输入元素未找到，请刷新页面重试');
      return;
    }
    
    const pattern = whitelistInput.value.trim();
    const type = whitelistType.value;
    
    console.log('【AREX-EXACTOR】[Popup] 准备添加白名单:', { pattern, type });
    
    if (!pattern) {
      alert('请输入域名、接口名或路径');
      return;
    }
    
    chrome.runtime.sendMessage({ 
      action: 'addWhitelistItem', 
      item: { pattern, type } 
    }, (response) => {
      console.log('【AREX-EXACTOR】[Popup] 添加白名单响应:', response);
      if (chrome.runtime.lastError) {
        console.error('【AREX-EXACTOR】[Popup] 添加白名单错误:', chrome.runtime.lastError);
        alert('添加白名单失败: ' + chrome.runtime.lastError.message);
        return;
      }
      
      if (response && response.success) {
        whitelistInput.value = '';
        loadWhitelist();
        console.log('【AREX-EXACTOR】[Popup] 白名单添加成功');
      } else {
        console.error('【AREX-EXACTOR】[Popup] 白名单添加失败:', response);
        alert('添加白名单失败，请重试');
      }
    });
  }
  
  // 删除白名单项目
  function removeWhitelistItem(index) {
    chrome.runtime.sendMessage({ 
      action: 'removeWhitelistItem', 
      index: index 
    }, (response) => {
      if (response && response.success) {
        loadWhitelist();
      }
    });
  }
  
  // 添加事件监听器
  if (addWhitelistBtn) {
    addWhitelistBtn.addEventListener('click', addWhitelistItem);
    console.log('【AREX-EXACTOR】[Popup] 白名单添加按钮事件监听器已绑定');
  } else {
    console.error('【AREX-EXACTOR】[Popup] 无法找到白名单添加按钮元素');
  }
  
  // 支持按Enter键添加白名单
  if (whitelistInput) {
    whitelistInput.addEventListener('keypress', (e) => {
      if (e.key === 'Enter') {
        addWhitelistItem();
      }
    });
  } else {
    console.error('【AREX-EXACTOR】[Popup] 无法找到白名单输入框元素');
  }
  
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
      
      // 重置显示状态
      showAllRecords = false;
      
      // 显示最近记录
      if (response.recentRecords && response.recentRecords.length > 0) {
        // 按时间倒序排序记录
        const sortedRecords = [...response.recentRecords].sort((a, b) => {
          // 确保记录有timestamp属性
          const timeA = a.timestamp ? new Date(a.timestamp).getTime() : 0;
          const timeB = b.timestamp ? new Date(b.timestamp).getTime() : 0;
          // 倒序排序（最新的在前）
          return timeB - timeA;
        });
        
        // 保存所有记录
        allRecentRecords = sortedRecords;
        
        // 渲染记录
        renderRecentRecords();
        
        recentRecordsEl.style.display = 'block';
      } else {
        recentRecordsEl.style.display = 'none';
      }
    });
  }
  
  // 渲染最近记录
  function renderRecentRecords() {
    const DEFAULT_SHOW_COUNT = 10;
    const recordsToShow = showAllRecords ? allRecentRecords : allRecentRecords.slice(0, DEFAULT_SHOW_COUNT);
    const hasMore = allRecentRecords.length > DEFAULT_SHOW_COUNT;
    
    recentListEl.innerHTML = recordsToShow.map(record => {
      const methodClass = `method-${record.method.toLowerCase()}`;
      const recordTime = formatLocalTime(record.timestamp);
      return `
        <div class="record-item">
          <div class="record-header">
            <span class="record-method ${methodClass}">${record.method}</span>
            <span class="record-api">${record.apiName || record.url}</span>
          </div>
          <div class="record-meta">
            <div class="record-id">ID: ${record.arexRecordId}</div>
            ${recordTime ? `<div class="record-time">时间: ${recordTime}</div>` : ''}
          </div>
        </div>
      `;
    }).join('');
    
    // 更新"显示更多"按钮
    const showMoreBtn = document.getElementById('show-more-records');
    if (hasMore) {
      if (!showMoreBtn) {
        // 创建"显示更多"按钮
        const btn = document.createElement('button');
        btn.id = 'show-more-records';
        btn.className = 'btn-show-more';
        btn.textContent = showAllRecords ? '收起' : `显示更多 (${allRecentRecords.length - DEFAULT_SHOW_COUNT}条)`;
        btn.style.cssText = 'width: 100%; padding: 8px; margin-top: 8px; background: #f5f5f5; border: 1px solid #ddd; border-radius: 4px; cursor: pointer; font-size: 12px; color: #666;';
        btn.addEventListener('click', () => {
          showAllRecords = !showAllRecords;
          renderRecentRecords();
        });
        recentListEl.parentElement.appendChild(btn);
      } else {
        showMoreBtn.textContent = showAllRecords ? '收起' : `显示更多 (${allRecentRecords.length - DEFAULT_SHOW_COUNT}条)`;
      }
    } else if (showMoreBtn) {
      showMoreBtn.remove();
    }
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
    if (confirm('确定要清空所有数据吗？此操作不可恢复。')) {
      chrome.runtime.sendMessage({ action: 'clearData' }, () => {
        loadStats();
      });
    }
  });
  
  // 一键固化
  solidifyDataBtn.addEventListener('click', () => {
    // 提示用户输入提交人姓名
    const userName = prompt('请输入提交人姓名：', '');
    
    // 如果用户取消或输入为空，则不执行固化
    if (userName === null || userName.trim() === '') {
      return;
    }
    
    // 禁用按钮，防止重复点击
    solidifyDataBtn.disabled = true;
    solidifyDataBtn.innerHTML = '<span>⏳</span><span>固化中...</span>';
    
    chrome.runtime.sendMessage({ 
      action: 'solidifyData',
      userName: userName.trim()
    }, (response) => {
      // 恢复按钮状态
      solidifyDataBtn.disabled = false;
      solidifyDataBtn.innerHTML = '<span>🔒</span><span>一键固化</span>';
      
      if (chrome.runtime.lastError) {
        alert('固化失败：' + chrome.runtime.lastError.message);
        return;
      }
      
      if (response && response.data) {
        const { successCount, failCount, failedCases } = response.data;
        let message = response.message || '';
        
        // 构建详细消息
        // 成功的case只显示数量，不显示recordid
        if (successCount > 0) {
          message += '\n\n成功case: ' + successCount + '个';
        }
        
        // 失败的case显示recordid列表
        if (failedCases && failedCases.length > 0) {
          message += '\n\n失败case (' + failCount + '个):\n';
          failedCases.forEach(failedCase => {
            message += `  - ${failedCase.recordid}: ${failedCase.error}\n`;
          });
        }
        
        alert(message);
      } else if (response && response.success) {
        alert('固化成功！');
      } else {
        alert('固化失败：' + (response?.message || '未知错误'));
      }
      
      // 刷新统计数据
      loadStats();
    });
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
  loadForceRecordStatus();
  loadDownloadCsvSetting();
  loadWhitelist(); // 自动加载白名单数据
  loadStats();
  
  // 监听数据更新
  chrome.runtime.onMessage.addListener((request) => {
    if (request.action === 'dataUpdated') {
      loadStats();
    }
  });
});

