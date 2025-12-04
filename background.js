/**
 * 后台服务脚本：管理数据存储和跨标签页通信
 */

// ==================== 全局状态 ====================
let recordData = [];
let seenRequests = new Set();
let whitelist = [];

// ==================== 配置常量 ====================
const DATA_RETENTION_DAYS = 7;
const MAX_RECORDS_LIMIT = 1000;
const STORAGE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
const STORAGE_SIZE_THRESHOLD_MB = 50;
const INVALID_URL_PREFIXES = ['chrome://', 'about:', 'edge://', 'chrome-extension://'];

// ==================== 工具函数 ====================

/**
 * 检查标签页是否可以接收消息
 * @param {object} tab - Chrome标签页对象
 * @returns {boolean} 是否可以接收消息
 */
function isValidTab(tab) {
  if (!tab.url) {
    return false;
  }
  return !INVALID_URL_PREFIXES.some(prefix => tab.url.startsWith(prefix));
}

/**
 * 安全地发送消息到指定标签页
 * @param {number} tabId - 标签页ID
 * @param {object} message - 消息对象
 */
function sendMessageToTab(tabId, message) {
  chrome.tabs.sendMessage(tabId, message).catch(error => {
    // 静默忽略错误
  });
}

/**
 * 广播消息到所有有效标签页
 * @param {object} message - 消息对象
 */
function broadcastMessageToTabs(message) {
  chrome.tabs.query({}, (tabs) => {
    tabs.forEach(tab => {
      if (isValidTab(tab)) {
        sendMessageToTab(tab.id, message);
      }
    });
  });
}

/**
 * 通知所有标签页白名单已更新
 */
function notifyWhitelistUpdate() {
  broadcastMessageToTabs({
    action: 'updateWhitelistStatus',
    whitelist: whitelist
  });
}

/**
 * 获取记录的时间戳
 * @param {object} record - 记录对象
 * @returns {number} 时间戳（毫秒）
 */
function getRecordTimestamp(record) {
  const now = Date.now();
  
  if (!record.timestamp) {
    return now;
  }
  
  if (typeof record.timestamp === 'string') {
    try {
      const recordTime = new Date(record.timestamp).getTime();
      return isNaN(recordTime) ? now : recordTime;
    } catch (e) {
      return now;
    }
  }
  
  return record.timestamp;
}

/**
 * 匹配白名单规则
 * @param {object} item - 白名单项
 * @param {string} type - 检查类型
 * @param {string} value - 检查值
 * @returns {boolean} 是否匹配
 */
function matchWhitelistRule(item, type, value) {
  const { pattern, type: itemType } = item;
  
  try {
    if (itemType === 'domain' && type === 'domain') {
      return matchDomainRule(pattern, value);
    }
    
    if ((itemType === 'interface' || itemType === 'api') && type === 'api') {
      return value.startsWith(pattern);
    }
    
    if (itemType === 'method' && type === 'method') {
      return value.toLowerCase() === pattern.toLowerCase();
    }
  } catch (e) {
    return false;
  }
  
  return false;
}

/**
 * 匹配域名规则
 * @param {string} pattern - 域名模式
 * @param {string} value - URL值
 * @returns {boolean} 是否匹配
 */
function matchDomainRule(pattern, value) {
  try {
    const urlObj = new URL(value, window.location.origin);
    const urlHostname = urlObj.origin;
    const domainToCheck = pattern.startsWith('.') ? pattern.slice(1) : pattern;
    
    return urlHostname === domainToCheck || urlHostname.endsWith(`.${domainToCheck}`);
  } catch (e) {
    return value.includes(pattern);
  }
}

// ==================== 数据存储管理 ====================

/**
 * 保存数据到Chrome存储
 */
function saveData() {
  chrome.storage.local.set({
    recordData: recordData,
    seenRequests: Array.from(seenRequests),
    whitelist: whitelist
  });
}

/**
 * 清理过期数据
 */
function cleanupExpiredData() {
  const now = Date.now();
  const expirationTime = now - (DATA_RETENTION_DAYS * 24 * 60 * 60 * 1000);
  const originalLength = recordData.length;
  
  recordData = recordData.filter(record => {
    const recordTime = getRecordTimestamp(record);
    return recordTime > expirationTime;
  });
  
  if (recordData.length < originalLength) {
    console.log(`【AREX-EXACTOR】[Background] 清理了 ${originalLength - recordData.length} 条过期数据`);
    saveData();
    broadcastMessageToTabs({ action: 'dataUpdated', count: recordData.length });
  }
}

/**
 * 检查并限制数据量
 */
function enforceDataLimit() {
  if (recordData.length > MAX_RECORDS_LIMIT) {
    const excessCount = recordData.length - MAX_RECORDS_LIMIT;
    recordData = recordData.slice(excessCount);
    console.log(`【AREX-EXACTOR】[Background] 数据超过限制，已删除 ${excessCount} 条最早记录`);
    saveData();
    broadcastMessageToTabs({ action: 'dataUpdated', count: recordData.length });
  }
}

/**
 * 检查存储空间使用情况
 */
function checkStorageUsage() {
  chrome.storage.local.getBytesInUse(null, (bytesInUse) => {
    const mbInUse = bytesInUse / (1024 * 1024);
    console.log(`【AREX-EXACTOR】[Background] 当前存储空间使用: ${mbInUse.toFixed(2)} MB`);
    
    if (mbInUse > STORAGE_SIZE_THRESHOLD_MB) {
      console.log(`【AREX-EXACTOR】[Background] 存储空间超过阈值，执行深度清理`);
      const targetSize = Math.floor(recordData.length * 0.5);
      recordData = recordData.slice(recordData.length - targetSize);
      saveData();
      broadcastMessageToTabs({ action: 'dataUpdated', count: recordData.length });
    }
  });
}

/**
 * 执行定期维护任务
 */
function performMaintenance() {
  cleanupExpiredData();
  enforceDataLimit();
  checkStorageUsage();
}

// ==================== 消息处理器 ====================

/**
 * 处理添加记录请求
 */
function handleAddRecord(request, sender, sendResponse) {
  const { record } = request;
  
  if (!record.timestamp) {
    record.timestamp = Date.now();
  }
  
  recordData.push(record);
  enforceDataLimit();
  saveData();
  
  broadcastMessageToTabs({ action: 'dataUpdated', count: recordData.length });
  sendResponse({ success: true });
  return true;
}

/**
 * 处理获取数据请求
 */
function handleGetData(request, sender, sendResponse) {
  sendResponse({ data: recordData, seenCount: seenRequests.size });
  return true;
}

/**
 * 处理清空数据请求
 */
function handleClearData(request, sender, sendResponse) {
  recordData = [];
  seenRequests.clear();
  saveData();
  
  chrome.tabs.query({}, (tabs) => {
    tabs.forEach(tab => {
      if (isValidTab(tab)) {
        sendMessageToTab(tab.id, { action: 'clearLocalCache' });
      }
    });
  });
  
  sendResponse({ success: true });
  return true;
}

/**
 * 处理重复检查请求
 */
function handleCheckDuplicate(request, sender, sendResponse) {
  const { requestSig, responseSig } = request;
  const combinedSig = `${requestSig}||${responseSig}`;
  const isDuplicate = seenRequests.has(combinedSig);
  
  if (!isDuplicate) {
    seenRequests.add(combinedSig);
    saveData();
  }
  
  sendResponse({ isDuplicate });
  return true;
}

/**
 * 处理获取统计信息请求
 */
function handleGetStats(request, sender, sendResponse) {
  const uniqueIds = new Set(recordData.map(r => r.arexRecordId));
  sendResponse({
    totalRecords: recordData.length,
    seenRequests: seenRequests.size,
    uniqueIds: uniqueIds.size,
    recentRecords: recordData.slice(-5)
  });
  return true;
}

/**
 * 处理获取白名单请求
 */
function handleGetWhitelist(request, sender, sendResponse) {
  sendResponse({ whitelist: whitelist });
  return true;
}

/**
 * 处理添加白名单项请求
 */
function handleAddWhitelistItem(request, sender, sendResponse) {
  const { item } = request;
  whitelist.push(item);
  saveData();
  notifyWhitelistUpdate();
  sendResponse({ success: true });
  return true;
}

/**
 * 处理删除白名单项请求
 */
function handleRemoveWhitelistItem(request, sender, sendResponse) {
  const { index } = request;
  
  if (index >= 0 && index < whitelist.length) {
    whitelist.splice(index, 1);
    saveData();
    notifyWhitelistUpdate();
    sendResponse({ success: true });
  } else {
    sendResponse({ success: false });
  }
  
  return true;
}

/**
 * 处理获取白名单状态请求
 */
function handleGetWhitelistStatus(request, sender, sendResponse) {
  sendResponse({ whitelist: whitelist });
  return true;
}

/**
 * 处理检查白名单请求
 */
function handleCheckWhitelist(request, sender, sendResponse) {
  const { type, value } = request;
  let isInWhitelist = false;
  
  if (!whitelist || whitelist.length === 0) {
    isInWhitelist = true;
  } else {
    for (const item of whitelist) {
      if (matchWhitelistRule(item, type, value)) {
        isInWhitelist = true;
        break;
      }
    }
  }
  
  sendResponse({ isInWhitelist });
  return true;
}

/**
 * 处理脚本注入请求
 */
function handleInjectScript(request, sender, sendResponse) {
  if (!sender.tab || !sender.tab.id) {
    sendResponse({ success: false });
    return true;
  }
  
  try {
    chrome.scripting.executeScript({
      target: { tabId: sender.tab.id },
      files: ['inject.js'],
      world: 'MAIN'
    }, () => {
      if (chrome.runtime.lastError) {
        console.error('【AREX-EXACTOR】[Background] 备用注入方法执行失败:', chrome.runtime.lastError.message);
        sendResponse({ success: false });
      } else {
        console.log('【AREX-EXACTOR】[Background] 备用注入方法执行成功');
        sendResponse({ success: true });
      }
    });
  } catch (e) {
    console.error('【AREX-EXACTOR】[Background] 备用注入方法异常:', e);
    sendResponse({ success: false });
  }
  
  return true;
}

/**
 * 处理检查注入状态请求
 */
function handleCheckInjectionStatus(request, sender, sendResponse) {
  if (!sender.tab || !sender.tab.id) {
    sendResponse({ injected: false });
    return true;
  }
  
  try {
    chrome.scripting.executeScript({
      target: { tabId: sender.tab.id },
      function: () => {
        return { injected: !!window.__arexInjected };
      }
    }, (results) => {
      if (chrome.runtime.lastError) {
        console.error('【AREX-EXACTOR】[Background] 检查注入状态执行脚本失败:', chrome.runtime.lastError.message);
        sendResponse({ injected: false });
      } else if (results && results.length > 0) {
        sendResponse({ injected: results[0].result.injected });
      } else {
        sendResponse({ injected: false });
      }
    });
  } catch (e) {
    console.error('【AREX-EXACTOR】[Background] 检查注入状态异常:', e);
    sendResponse({ injected: false });
  }
  
  return true;
}

/**
 * 处理脚本注入完成通知
 */
function handleScriptInjectionComplete(request, sender, sendResponse) {
  console.log('✅️【AREX-EXACTOR】[Background] 接收到脚本注入完成通知');
  sendResponse({ success: true });
  return true;
}

/**
 * 消息路由器 - 将消息分发到对应的处理器
 */
const messageHandlers = {
  'addRecord': handleAddRecord,
  'getData': handleGetData,
  'clearData': handleClearData,
  'checkDuplicate': handleCheckDuplicate,
  'getStats': handleGetStats,
  'getWhitelist': handleGetWhitelist,
  'addWhitelistItem': handleAddWhitelistItem,
  'removeWhitelistItem': handleRemoveWhitelistItem,
  'getWhitelistStatus': handleGetWhitelistStatus,
  'checkWhitelist': handleCheckWhitelist,
  'injectScript': handleInjectScript,
  'checkInjectionStatus': handleCheckInjectionStatus,
  'scriptInjectionComplete': handleScriptInjectionComplete
};

// ==================== 事件监听器 ====================

/**
 * 监听来自content script的消息
 */
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  const handler = messageHandlers[request.action];
  
  if (handler) {
    return handler(request, sender, sendResponse);
  }
  
  console.warn('【AREX-EXACTOR】[Background] 收到未知的action类型:', request.action);
  sendResponse({ success: false, message: 'Unknown action type' });
  return true;
});

/**
 * 监听扩展安装
 */
chrome.runtime.onInstalled.addListener(() => {
  console.log('✅️【AREX-EXACTOR】AREX Record ID 提取器已安装');
});

// ==================== 初始化 ====================

/**
 * 从存储中加载数据并初始化
 */
chrome.storage.local.get(['recordData', 'seenRequests', 'whitelist'], (result) => {
  if (result.recordData) {
    recordData = result.recordData;
  }
  if (result.seenRequests) {
    seenRequests = new Set(result.seenRequests);
  }
  if (result.whitelist) {
    whitelist = result.whitelist;
  }
  
  performMaintenance();
  setInterval(performMaintenance, STORAGE_CHECK_INTERVAL_MS);
});
