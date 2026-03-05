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

// MCP 服务配置（从 cursor/mcp.json 读取）
let MCP_URL = 'https://tdify.fat0.qa.nt.ctripcorp.com/mcp/server/4WMvnn91eRYUJwrP/mcp'; // 默认值

/**
 * 从 cursor/mcp.json 加载 MCP 服务配置
 */
async function loadMCPConfig() {
  try {
    const configUrl = chrome.runtime.getURL('cursor/mcp.json');
    const response = await fetch(configUrl);
    const config = await response.json();
    
    // 从配置中提取 URL
    if (config.mcpServers && config.mcpServers['saveRecordId']) {
      MCP_URL = config.mcpServers['saveRecordId'].url;
      console.log('【AREX-EXACTOR】[Background] MCP 配置已加载:', MCP_URL);
    } else {
      console.warn('【AREX-EXACTOR】[Background] MCP 配置格式不正确，使用默认值');
    }
  } catch (error) {
    console.warn('【AREX-EXACTOR】[Background] 加载 MCP 配置失败，使用默认值:', error);
  }
}

// 在扩展启动时加载配置
loadMCPConfig();

// ==================== Service Worker 保活机制 ====================

/**
 * Service Worker 保活机制：定期发送心跳，防止 Service Worker 被浏览器终止
 * Chrome 会在 Service Worker 空闲 30 秒后终止它，通过定期访问 chrome.storage
 * 可以保持 Service Worker 活跃
 */
let heartbeatInterval = null;

function startHeartbeat() {
  // 如果已经在运行，不重复启动
  if (heartbeatInterval) {
    return;
  }
  
  // 每 20 秒发送一次心跳（小于 30 秒的终止阈值）
  heartbeatInterval = setInterval(() => {
    try {
      // 简单的存储读取操作，保持 Service Worker 活跃
      chrome.storage.local.get('heartbeat', () => {
        // 静默处理，不需要实际使用结果
      });
    } catch (e) {
      console.warn('【AREX-EXACTOR】[Background] 心跳发送失败:', e);
    }
  }, 20000); // 20秒
  
  console.log('【AREX-EXACTOR】[Background] Service Worker 保活机制已启动');
}

function stopHeartbeat() {
  if (heartbeatInterval) {
    clearInterval(heartbeatInterval);
    heartbeatInterval = null;
    console.log('【AREX-EXACTOR】[Background] Service Worker 保活机制已停止');
  }
}

// 启动保活机制
startHeartbeat();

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
    
    if (itemType === 'path' && type === 'path') {
      return value.includes(pattern);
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
    const urlObj = new URL(value);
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
  // 返回所有记录，前端控制显示数量
  sendResponse({
    totalRecords: recordData.length,
    seenRequests: seenRequests.size,
    uniqueIds: uniqueIds.size,
    recentRecords: recordData.slice() // 返回所有记录的副本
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
  
  // 检查URL是否有效（不能是chrome://等特殊页面）
  chrome.tabs.get(sender.tab.id, (tab) => {
    if (chrome.runtime.lastError) {
      console.error('【AREX-EXACTOR】[Background] 获取标签页信息失败:', chrome.runtime.lastError.message);
      sendResponse({ success: false });
      return;
    }
    
    // 检查是否是无效URL
    if (!tab || !tab.url || INVALID_URL_PREFIXES.some(prefix => tab.url.startsWith(prefix))) {
      console.log('【AREX-EXACTOR】[Background] 跳过无效URL的注入:', tab?.url);
      sendResponse({ success: false });
      return;
    }
    
    try {
      chrome.scripting.executeScript({
        target: { tabId: sender.tab.id },
        files: ['inject.js'],
        world: 'MAIN'
      }, () => {
        if (chrome.runtime.lastError) {
          // 静默处理错误，某些页面无法注入是正常的
          console.log('【AREX-EXACTOR】[Background] 注入失败（可能是特殊页面）:', chrome.runtime.lastError.message);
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
  });
  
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
  
  // 检查URL是否有效
  chrome.tabs.get(sender.tab.id, (tab) => {
    if (chrome.runtime.lastError) {
      sendResponse({ injected: false });
      return;
    }
    
    // 检查是否是无效URL
    if (!tab || !tab.url || INVALID_URL_PREFIXES.some(prefix => tab.url.startsWith(prefix))) {
      sendResponse({ injected: false });
      return;
    }
    
    try {
      chrome.scripting.executeScript({
        target: { tabId: sender.tab.id },
        function: () => {
          return { injected: !!window.__arexInjected };
        }
      }, (results) => {
        if (chrome.runtime.lastError) {
          // 静默处理错误，某些页面无法执行脚本是正常的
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
  });
  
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
 * 处理一键固化请求
 */
function handleSolidifyData(request, sender, sendResponse) {
  // 检查是否有数据
  if (!recordData || recordData.length === 0) {
    sendResponse({ success: false, message: '没有数据可固化' });
    return true;
  }
  
  // 获取提交人姓名
  const userName = request.userName || '';
  if (!userName || userName.trim() === '') {
    sendResponse({ success: false, message: '提交人姓名不能为空' });
    return true;
  }
  
  console.log('【AREX-EXACTOR】[Background] 提交人姓名:', userName);
  
  // 提取唯一的recordid数量
  const uniqueRecordIds = [...new Set(recordData.map(record => record.arexRecordId).filter(id => id))];
  console.log('【AREX-EXACTOR】[Background] 开始调用MCP服务，总记录数:', recordData.length, '唯一recordid数:', uniqueRecordIds.length);
  
  // 检查是否需要在固化时下载CSV文件
  chrome.storage.local.get(['downloadCsvOnSolidify'], (result) => {
    const downloadCsv = result.downloadCsvOnSolidify !== false; // 默认为 true
    
    if (downloadCsv) {
      // 将数据转换为CSV格式（仅包含recordid一列）
      const csvContent = generateCSVForMCP(recordData);
      
      // 保存CSV文件到项目临时目录（作为备份）
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const downloadFilename = `arex-exactor/temp/arex-record-id-${timestamp}.csv`;
      
      // 将CSV内容转换为base64编码的data URL
      const base64Content = btoa(unescape(encodeURIComponent(csvContent)));
      const dataUrl = `data:text/csv;charset=utf-8;base64,${base64Content}`;
      
      // 通过chrome.downloads API保存文件到项目临时目录（作为备份，不阻塞MCP服务调用）
      chrome.downloads.download({
        url: dataUrl,
        filename: downloadFilename,
        saveAs: false,
        conflictAction: 'overwrite'
      }, (downloadId) => {
        if (chrome.runtime.lastError) {
          console.warn('【AREX-EXACTOR】[Background] 保存CSV文件失败（不影响MCP服务调用）:', chrome.runtime.lastError.message);
          // 如果保存失败，尝试保存到下载目录根目录
          const fallbackFilename = `arex-record-id-${timestamp}.csv`;
          chrome.downloads.download({
            url: dataUrl,
            filename: fallbackFilename,
            saveAs: false,
            conflictAction: 'overwrite'
          }, (fallbackId) => {
            if (chrome.runtime.lastError) {
              console.warn('【AREX-EXACTOR】[Background] 备用保存方案也失败（不影响MCP服务调用）:', chrome.runtime.lastError.message);
            } else {
              console.log('【AREX-EXACTOR】[Background] CSV文件已保存到下载目录:', fallbackFilename);
            }
          });
        } else {
          console.log('【AREX-EXACTOR】[Background] CSV文件已保存到临时目录:', downloadFilename);
        }
      });
    } else {
      console.log('【AREX-EXACTOR】[Background] 用户已关闭一键固化时下载CSV功能，跳过CSV文件下载');
    }
    
    // 直接调用MCP服务（不等待文件保存完成）
    callMCPService();
  });
  
  // 调用MCP服务的函数（userName 通过闭包访问）
  function callMCPService() {
    // 调用MCP服务（使用从配置文件加载的 URL）
    const mcpUrl = MCP_URL;
    
    if (uniqueRecordIds.length === 0) {
      sendResponse({ success: false, message: '没有有效的recordid可保存' });
      return;
    }
    
    console.log('【AREX-EXACTOR】[Background] 准备调用MCP服务 saveRecordId，URL:', mcpUrl);
    console.log('【AREX-EXACTOR】[Background] 需要保存的recordid数量:', uniqueRecordIds.length);
    
    // 循环调用MCP服务，每次传入一个recordid
    let successCount = 0;
    let failCount = 0;
    const errors = [];
    
    // 使用Promise.allSettled来并行处理所有recordid（或者使用顺序处理）
    // 为了更稳定，使用顺序处理
    async function processRecordIds() {
      // 只记录失败的recordid列表（成功的只返回数量）
      const failedRecordIds = [];
      
      for (let i = 0; i < uniqueRecordIds.length; i++) {
        const recordid = uniqueRecordIds[i];
        
        // 生成 caseName：系统时间年月日recordid
        const now = new Date();
        const year = now.getFullYear();
        const month = String(now.getMonth() + 1).padStart(2, '0');
        const day = String(now.getDate()).padStart(2, '0');
        const dateStr = `${year}${month}${day}`;
        const caseName = `${dateStr}${recordid}`;
        
        // 构建 JSON-RPC 2.0 请求
        const jsonRpcRequest = {
          jsonrpc: '2.0',
          id: 's',
          method: 'tools/call',
          params: {
            name: 'saveRecordId',
            arguments: {
              recordId: recordid,
              caseName: caseName,
              userName: userName.trim()
            }
          }
        };
        
        console.log(`【AREX-EXACTOR】[Background] 调用MCP服务保存recordid (${i + 1}/${uniqueRecordIds.length}):`, recordid);
        console.log('【AREX-EXACTOR】[Background] JSON-RPC请求:', JSON.stringify(jsonRpcRequest, null, 2));
        
        try {
          const response = await fetch(mcpUrl, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json'
            },
            body: JSON.stringify(jsonRpcRequest)
          });
          
          const responseText = await response.text();
          console.log(`【AREX-EXACTOR】[Background] MCP服务响应状态:`, response.status);
          console.log(`【AREX-EXACTOR】[Background] MCP服务完整响应:`, responseText);
          
          if (!response.ok) {
            throw new Error(`HTTP ${response.status}: ${response.statusText}`);
          }
          
          // 解析JSON-RPC响应
          const data = JSON.parse(responseText);
          
          // 检查 JSON-RPC 错误格式
          if (data.error) {
            const errorMsg = data.error.message || JSON.stringify(data.error);
            throw new Error(errorMsg);
          }
          
          // 检查响应体中的 message 字段
          const responseMessage = data.message || (data.result && data.result.message);
          if (responseMessage !== undefined && responseMessage !== 'success') {
            throw new Error(responseMessage || 'MCP服务返回失败');
          }
          
          successCount++;
          console.log(`【AREX-EXACTOR】[Background] recordid ${recordid} 保存成功`);
        } catch (error) {
          failCount++;
          const errorMsg = error.message || String(error);
          failedRecordIds.push(recordid);
          errors.push({ recordid, error: errorMsg });
          console.error(`【AREX-EXACTOR】[Background] recordid ${recordid} 保存失败:`, errorMsg);
        }
      }
      
      // 所有recordid处理完成，返回结果
      // 成功的case只返回数量，失败的case返回recordid列表
      const result = {
        success: failCount === 0,
        message: failCount === 0 
          ? `成功保存 ${successCount} 个recordid`
          : `保存完成：成功 ${successCount} 个，失败 ${failCount} 个`,
        data: {
          successCount,
          failCount,
          totalCount: uniqueRecordIds.length,
          failedCases: failedRecordIds.map(recordid => {
            const errorInfo = errors.find(e => e.recordid === recordid);
            return {
              recordid: recordid,
              error: errorInfo ? errorInfo.error : '未知错误'
            };
          })
        }
      };
      
      sendResponse(result);
    }
    
    // 开始处理
    processRecordIds();
  }
  
  return true;
}

/**
 * 生成用于MCP服务的CSV内容（仅包含recordid一列）
 */
function generateCSVForMCP(data) {
  // 只提取recordid，去重
  const recordIds = [...new Set(data.map(record => record.arexRecordId).filter(id => id))];
  
  // CSV格式：只有一列recordid，包含表头
  const headers = ['recordid'];
  const rows = recordIds.map(recordId => {
    // 转义CSV特殊字符
    if (typeof recordId === 'string' && (recordId.includes(',') || recordId.includes('"') || recordId.includes('\n'))) {
      return `"${recordId.replace(/"/g, '""')}"`;
    }
    return recordId;
  });
  
  // 添加BOM以支持Excel正确显示
  const BOM = '\uFEFF';
  return BOM + [headers.join(','), ...rows].join('\n');
}

/**
 * 消息路由器 - 将消息分发到对应的处理器
 */
/**
 * 处理 ping 消息（用于检查 Service Worker 是否就绪）
 */
function handlePing(request, sender, sendResponse) {
  sendResponse({ success: true, message: 'pong' });
  return true;
}

const messageHandlers = {
  'ping': handlePing,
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
  'scriptInjectionComplete': handleScriptInjectionComplete,
  'solidifyData': handleSolidifyData
};

// ==================== 事件监听器 ====================

/**
 * 监听来自content script的消息
 */
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  console.log('【AREX-EXACTOR】[Background] 收到消息:', request.action, '可用handlers:', Object.keys(messageHandlers));
  
  const handler = messageHandlers[request.action];
  
  if (handler) {
    return handler(request, sender, sendResponse);
  }
  
  console.warn('【AREX-EXACTOR】[Background] 收到未知的action类型:', request.action);
  console.warn('【AREX-EXACTOR】[Background] 可用的action类型:', Object.keys(messageHandlers));
  sendResponse({ success: false, message: 'Unknown action type' });
  return true;
});

/**
 * 监听扩展安装
 */
chrome.runtime.onInstalled.addListener(() => {
  console.log('✅️【AREX-EXACTOR】AREX Record ID 提取器已安装');
});

/**
 * 监听标签页激活（切换标签页时触发）
 */
chrome.tabs.onActivated.addListener((activeInfo) => {
  // 当标签页切换时，同步状态到新激活的标签页
  chrome.tabs.get(activeInfo.tabId, (tab) => {
    if (chrome.runtime.lastError) {
      return;
    }
    
    // 检查是否是有效标签页
    if (!tab || !tab.url) {
      return;
    }
    
    // 检查是否是无效URL（chrome://等特殊页面）
    if (INVALID_URL_PREFIXES.some(prefix => tab.url.startsWith(prefix))) {
      return; // 跳过特殊页面，避免错误
    }
    
    console.log('【AREX-EXACTOR】[Background] 标签页切换，同步状态到标签页:', tab.id, tab.url);
    
    // 优化的消息发送函数：检查 Service Worker 状态后再重试
    const sendSyncMessage = async (attempt = 0) => {
      if (attempt >= 3) {
        return; // 静默失败，某些页面无法接收消息是正常的
      }
      
      // 先检查 Service Worker 是否可用（通过发送 ping 消息）
      try {
        // 尝试访问 chrome.runtime 来检查 Service Worker 是否活跃
        if (!chrome.runtime.id) {
          // Service Worker 可能已被终止，延迟更长时间后重试
          setTimeout(() => sendSyncMessage(attempt + 1), 1000 * (attempt + 1));
          return;
        }
      } catch (e) {
        // Service Worker 不可用，延迟更长时间后重试
        setTimeout(() => sendSyncMessage(attempt + 1), 1000 * (attempt + 1));
        return;
      }
      
      setTimeout(() => {
        chrome.tabs.sendMessage(activeInfo.tabId, {
          action: 'syncStatusOnTabSwitch'
        }, (response) => {
          if (chrome.runtime.lastError) {
            // 检查是否是上下文失效错误
            const errorMsg = chrome.runtime.lastError.message || '';
            if (errorMsg.includes('Extension context invalidated') || 
                errorMsg.includes('Receiving end does not exist')) {
              // 这些错误通常表示 content script 未加载或已失效，不重试
              return;
            }
            // 其他错误，重试
            if (attempt < 2) {
              sendSyncMessage(attempt + 1);
            }
          } else {
            console.log('【AREX-EXACTOR】[Background] 同步消息发送成功');
          }
        });
      }, 100 * (attempt + 1)); // 递增延迟
    };
    
    sendSyncMessage();
  });
});

/**
 * 监听标签页更新（页面刷新或导航时触发）
 */
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  // 当页面加载完成时，同步状态
  if (changeInfo.status === 'complete' && tab && tab.url) {
    // 检查是否是无效URL（chrome://等特殊页面）
    if (INVALID_URL_PREFIXES.some(prefix => tab.url.startsWith(prefix))) {
      return; // 跳过特殊页面，避免错误
    }
    
    console.log('【AREX-EXACTOR】[Background] 页面加载完成，同步状态到标签页:', tabId, tab.url);
    
    // 优化的消息发送：检查 Service Worker 状态
    const sendSyncMessage = async () => {
      try {
        // 检查 Service Worker 是否可用
        if (!chrome.runtime.id) {
          return; // Service Worker 不可用，跳过
        }
      } catch (e) {
        return; // Service Worker 不可用，跳过
      }
      
      setTimeout(() => {
        chrome.tabs.sendMessage(tabId, {
          action: 'syncStatusOnTabSwitch'
        }, (response) => {
          if (chrome.runtime.lastError) {
            const errorMsg = chrome.runtime.lastError.message || '';
            // 静默处理错误，某些页面无法接收消息是正常的
            if (!errorMsg.includes('Extension context invalidated') && 
                !errorMsg.includes('Receiving end does not exist')) {
              // 非上下文失效错误，记录日志
              console.warn('【AREX-EXACTOR】[Background] 页面加载完成时同步消息发送失败:', errorMsg);
            }
          } else {
            console.log('【AREX-EXACTOR】[Background] 页面加载完成时同步消息发送成功');
          }
        });
      }, 300);
    };
    
    sendSyncMessage();
  }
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
