/**
 * 后台服务脚本：管理数据存储和跨标签页通信
 */

// 存储收集到的数据
let recordData = [];
let seenRequests = new Set();

// 存储白名单数据
let whitelist = [];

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
  if (request.action === 'addRecord') {
    const { record } = request;
    recordData.push(record);
    saveData();
    
    // 通知所有标签页更新
    chrome.runtime.sendMessage({ action: 'dataUpdated', count: recordData.length });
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
    sendResponse({
      whitelist: whitelist
    });
  } else if (request.action === 'addWhitelistItem') {
    const { item } = request;
    whitelist.push(item);
    saveData();
    
    // 通知所有标签页更新白名单状态
    chrome.tabs.query({}, (tabs) => {
      tabs.forEach(tab => {
        chrome.tabs.sendMessage(tab.id, {
          action: 'updateWhitelistStatus',
          whitelist: whitelist
        }).catch(() => {
          // 忽略错误（某些标签页可能无法接收消息）
        });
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
          chrome.tabs.sendMessage(tab.id, {
            action: 'updateWhitelistStatus',
            whitelist: whitelist
          }).catch(() => {
            // 忽略错误（某些标签页可能无法接收消息）
          });
        });
      });
      
      sendResponse({ success: true });
    } else {
      sendResponse({ success: false });
    }
  } else if (request.action === 'getWhitelistStatus') {
    sendResponse({ 
      whitelist: whitelist 
    });
  } else if (request.action === 'checkWhitelist') {
    const { type, value } = request;
    let isInWhitelist = false;
    
    if (type === 'domain') {
      // 域名白名单逻辑
      isInWhitelist = whitelist.some(item => 
        item.type === 'domain' && 
        (item.value === value || value.includes(item.value))
      );
    } else if (type === 'method') {
      // 方法白名单逻辑
      isInWhitelist = whitelist.some(item => 
        item.type === 'method' && 
        item.value.toLowerCase() === value.toLowerCase()
      );
    } else if (type === 'interface') {
      // 接口白名单逻辑
      isInWhitelist = whitelist.some(item => 
        item.type === 'interface' && 
        (item.value === value || value.includes(item.value))
      );
    }
    
    sendResponse({ isInWhitelist });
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
  }
  
  return true; // 保持消息通道开放
});

// 监听扩展安装
chrome.runtime.onInstalled.addListener(() => {
  console.log('【AREX-EXACTOR】AREX Record ID 提取器已安装');
});

