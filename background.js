/**
 * 后台服务脚本：管理数据存储和跨标签页通信
 */

// 存储收集到的数据
let recordData = [];
let seenRequests = new Set();

// 存储白名单数据
let whitelist = [];

// 数据管理配置
const DATA_RETENTION_DAYS = 7; // 数据保留天数
const MAX_RECORDS_LIMIT = 1000; // 最大记录数量限制
const STORAGE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000; // 24小时检查一次存储空间

// 清理过期数据
function cleanupExpiredData() {
  const now = Date.now();
  const expirationTime = now - (DATA_RETENTION_DAYS * 24 * 60 * 60 * 1000);
  
  // 过滤掉过期的数据
  const originalLength = recordData.length;
  recordData = recordData.filter(record => {
    // 尝试获取记录的时间戳，如果没有则使用当前时间（保留）
    let recordTime;
    if (!record.timestamp) {
      recordTime = now;
    } else if (typeof record.timestamp === 'string') {
      // 如果时间戳是ISO字符串格式，转换为数字时间戳
      try {
        recordTime = new Date(record.timestamp).getTime();
        // 如果转换失败（得到NaN），使用当前时间
        if (isNaN(recordTime)) {
          recordTime = now;
        }
      } catch (e) {
        recordTime = now;
      }
    } else {
      // 已经是数字时间戳格式
      recordTime = record.timestamp;
    }
    return recordTime > expirationTime;
  });
  
  // 如果有数据被清理，保存更新后的数据
  if (recordData.length < originalLength) {
    console.log(`【AREX-EXACTOR】[Background] 清理了 ${originalLength - recordData.length} 条过期数据`);
    saveData();
    
    // 通知所有标签页更新
    chrome.runtime.sendMessage({ action: 'dataUpdated', count: recordData.length });
  }
}

// 检查并限制数据量
function enforceDataLimit() {
  if (recordData.length > MAX_RECORDS_LIMIT) {
    const excessCount = recordData.length - MAX_RECORDS_LIMIT;
    // 删除最早的数据
    recordData = recordData.slice(excessCount);
    console.log(`【AREX-EXACTOR】[Background] 数据超过限制，已删除 ${excessCount} 条最早记录`);
    saveData();
    
    // 通知所有标签页更新
    chrome.runtime.sendMessage({ action: 'dataUpdated', count: recordData.length });
  }
}

// 检查存储空间使用情况
function checkStorageUsage() {
  chrome.storage.local.getBytesInUse(null, (bytesInUse) => {
    // 转换为MB
    const mbInUse = bytesInUse / (1024 * 1024);
    console.log(`【AREX-EXACTOR】[Background] 当前存储空间使用: ${mbInUse.toFixed(2)} MB`);
    
    // 如果使用空间超过50MB（一个合理的限制），强制清理更多数据
    if (mbInUse > 50) {
      console.log(`【AREX-EXACTOR】[Background] 存储空间超过阈值，执行深度清理`);
      // 保留更少的数据，比如只保留一半
      const targetSize = Math.floor(recordData.length * 0.5);
      recordData = recordData.slice(recordData.length - targetSize);
      saveData();
      
      // 通知所有标签页更新
      chrome.runtime.sendMessage({ action: 'dataUpdated', count: recordData.length });
    }
  });
}

// 初始化：从存储中加载数据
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
  
  // 初始化时进行一次数据清理
  cleanupExpiredData();
  enforceDataLimit();
  checkStorageUsage();
  
  // 设置定期检查
  setInterval(() => {
    cleanupExpiredData();
    enforceDataLimit();
    checkStorageUsage();
  }, STORAGE_CHECK_INTERVAL_MS);
});

// 保存数据到存储
function saveData() {
  chrome.storage.local.set({
    recordData: recordData,
    seenRequests: Array.from(seenRequests),
    whitelist: whitelist
  });
}

// 监听来自 content script 的消息
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  // 使用 setTimeout 确保异步处理不会导致消息通道关闭
  setTimeout(() => {
    if (request.action === 'addRecord') {
      const { record } = request;
      
      // 添加时间戳便于后续清理
      if (!record.timestamp) {
        record.timestamp = Date.now();
      }
      
      recordData.push(record);
      
      // 检查并应用数据限制
      enforceDataLimit();
      
      saveData();
      
      // 通知所有标签页更新（添加错误处理）
      try {
        chrome.runtime.sendMessage({ action: 'dataUpdated', count: recordData.length });
      } catch (e) {
        // 静默忽略，因为有些标签页可能无法接收消息
      }
      sendResponse({ success: true });
    } else if (request.action === 'getData') {
      sendResponse({ data: recordData, seenCount: seenRequests.size });
    } else if (request.action === 'clearData') {
      recordData = [];
      seenRequests.clear();
      saveData();
      // 发送消息到所有标签页，通知清空本地缓存
      chrome.tabs.query({}, (tabs) => {
        tabs.forEach(tab => {
          try {
            chrome.tabs.sendMessage(tab.id, { action: 'clearLocalCache' });
          } catch (e) {
            // 忽略无法发送消息的标签页
          }
        });
      });
      sendResponse({ success: true });
    } else if (request.action === 'checkDuplicate') {
      const { requestSig, responseSig } = request;
      const combinedSig = `${requestSig}||${responseSig}`;
      const isDuplicate = seenRequests.has(combinedSig);
      if (!isDuplicate) {
        seenRequests.add(combinedSig);
        saveData();
      }
      sendResponse({ isDuplicate });
    } else if (request.action === 'getStats') {
      const uniqueIds = new Set(recordData.map(r => r.arexRecordId));
      sendResponse({
        totalRecords: recordData.length,
        seenRequests: seenRequests.size,
        uniqueIds: uniqueIds.size,
        recentRecords: recordData.slice(-5)
      });
    } else if (request.action === 'getWhitelist') {
      sendResponse({ whitelist: whitelist });
    } else if (request.action === 'addWhitelistItem') {
      const { item } = request;
      whitelist.push(item);
      saveData();
      
      // 通知所有标签页更新白名单状态
      chrome.tabs.query({}, (tabs) => {
        tabs.forEach(tab => {
          try {
            chrome.tabs.sendMessage(tab.id, {
              action: 'updateWhitelistStatus',
              whitelist: whitelist
            });
          } catch (e) {
            // 忽略错误
          }
        });
      });
      
      sendResponse({ success: true });
    } else if (request.action === 'removeWhitelistItem') {
      const { index } = request;
      if (index >= 0 && index < whitelist.length) {
        whitelist.splice(index, 1);
        saveData();
        
        // 通知所有标签页更新白名单状态
        chrome.tabs.query({}, (tabs) => {
          tabs.forEach(tab => {
            try {
              chrome.tabs.sendMessage(tab.id, {
                action: 'updateWhitelistStatus',
                whitelist: whitelist
              });
            } catch (e) {
              // 忽略错误
            }
          });
        });
        
        sendResponse({ success: true });
      } else {
        sendResponse({ success: false });
      }
    } else if (request.action === 'getWhitelistStatus') {
      sendResponse({ whitelist: whitelist });
    } else if (request.action === 'checkWhitelist') {
      const { type, value } = request;
      let isInWhitelist = false;
      
      // 如果白名单为空，默认捕获所有请求
      if (!whitelist || whitelist.length === 0) {
        isInWhitelist = true;
      } else {
        // 检查是否匹配任何白名单规则
        for (const item of whitelist) {
          const { pattern, type: itemType } = item;
          try {
            if (itemType === 'domain' && type === 'domain') {
              // 域名匹配：检查URL是否属于该域名（支持子域名）
              try {
                const urlObj = new URL(value, window.location.origin);
                const urlHostname = urlObj.origin;
                // 处理泛域名匹配（如 .example.com 匹配 example.com 和所有子域名）
                const domainToCheck = pattern.startsWith('.') ? pattern.slice(1) : pattern;
                // 精确匹配或子域名匹配
                if (urlHostname === domainToCheck || urlHostname.endsWith(`.${domainToCheck}`)) {
                  isInWhitelist = true;
                  break;
                }
              } catch (e) {
                // URL解析失败时回退到包含匹配
                if (value.includes(pattern)) {
                  isInWhitelist = true;
                  break;
                }
              }
            } else if ((itemType === 'interface' || itemType === 'api') && type === 'api') {
              // 接口名匹配：检查URL路径是否包含该接口名
              if (value.startsWith(pattern)) {
                isInWhitelist = true;
                break;
              }
            } else if (itemType === 'method' && type === 'method') {
              // 方法匹配：检查HTTP方法是否匹配（不区分大小写）
              if (value.toLowerCase() === pattern.toLowerCase()) {
                isInWhitelist = true;
                break;
              }
            }
          } catch (e) {
            // 出错时继续检查下一个规则
            continue;
          }
        }
      }
      
      sendResponse({ isInWhitelist });
    } else if (request.action === 'injectScript') {
      if (sender.tab && sender.tab.id) {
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
      } else {
        sendResponse({ success: false });
      }
    } else if (request.action === 'checkInjectionStatus') {
      // 使用scripting API检查注入状态
      if (sender.tab && sender.tab.id) {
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
      } else {
        sendResponse({ injected: false });
      }
    } else if (request.action === 'scriptInjectionComplete') {
      // 接收来自主世界的注入完成通知
      console.log('✅️【AREX-EXACTOR】[Background] 接收到脚本注入完成通知');
      sendResponse({ success: true });
    }
  }, 0);
  
  // 必须返回true以保持异步消息通道开放
  return true;
});

// 监听扩展安装
chrome.runtime.onInstalled.addListener(() => {
  console.log('✅️【AREX-EXACTOR】AREX Record ID 提取器已安装');
});