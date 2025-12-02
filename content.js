/**
 * 内容脚本：负责将拦截脚本注入到主世界，并处理消息传递
 */

(function() {
  'use strict';
  
  console.log('【AREX-EXACTOR】[AREX Content Script] 内容脚本已加载');
  
  // 注入拦截脚本到主世界
  function injectScript() {
    try {
      // 方法1: 使用 script 标签注入
      const script = document.createElement('script');
      script.src = chrome.runtime.getURL('inject.js');
      script.onload = function() {
        this.remove();
        console.log('【AREX-EXACTOR】[AREX Content Script] ✅ 拦截脚本已注入到主世界');
      };
      script.onerror = function() {
        console.error('【AREX-EXACTOR】[AREX Content Script] ❌ 注入脚本失败，尝试备用方法');
        this.remove();
        // 备用方法：使用 scripting API
        injectScriptFallback();
      };
      
      // 尝试插入到 head 或 documentElement
      const container = document.head || document.documentElement;
      if (container) {
        container.appendChild(script);
      } else {
        // 如果都不存在，等待一下再试
        setTimeout(() => {
          const container2 = document.head || document.documentElement;
          if (container2) {
            container2.appendChild(script);
          } else {
            console.error('【AREX-EXACTOR】[AREX Content Script] ❌ 无法找到插入点');
            injectScriptFallback();
          }
        }, 10);
      }
    } catch (e) {
      console.error('【AREX-EXACTOR】[AREX Content Script] 注入失败:', e);
      injectScriptFallback();
    }
  }
  
  // 备用注入方法：使用 scripting API
  function injectScriptFallback() {
    chrome.runtime.sendMessage({ action: 'injectScript' }, (response) => {
      if (chrome.runtime.lastError) {
        console.error('【AREX-EXACTOR】[AREX Content Script] 备用注入方法也失败:', chrome.runtime.lastError.message);
      } else {
        console.log('【AREX-EXACTOR】[AREX Content Script] ✅ 使用备用方法注入成功');
      }
    });
  }
  
  // 监听来自主世界的消息
  window.addEventListener('__arexMessage', function(event) {
    const { action, data } = event.detail;
    
    if (action === 'checkDuplicate') {
      // 转发去重检查到 background
      chrome.runtime.sendMessage({
        action: 'checkDuplicate',
        requestSig: data.requestSig,
        responseSig: data.responseSig
      }, (response) => {
        if (chrome.runtime.lastError) {
          console.error('【AREX-EXACTOR】[AREX Content Script] 检查去重失败:', chrome.runtime.lastError.message);
          // 发送错误响应
          window.dispatchEvent(new CustomEvent('__arexResponse', {
            detail: {
              id: data.id,
              isDuplicate: false
            }
          }));
        } else {
          // 将结果发送回主世界
          window.dispatchEvent(new CustomEvent('__arexResponse', {
            detail: {
              id: data.id,
              isDuplicate: response?.isDuplicate || false
            }
          }));
        }
      });
    } else if (action === 'addRecord') {
      // 转发记录到 background
      chrome.runtime.sendMessage({
        action: 'addRecord',
        record: data.record
      }, (response) => {
        if (chrome.runtime.lastError) {
          console.error('【AREX-EXACTOR】[AREX Content Script] 发送记录失败:', chrome.runtime.lastError.message);
        }
      });
    } else if (action === 'getStatus') {
      // 主世界请求状态，从 storage 获取并返回
      chrome.storage.local.get(['interceptorEnabled'], (result) => {
        const enabled = result.interceptorEnabled !== false;
        window.dispatchEvent(new CustomEvent('__arexStatusUpdate', {
          detail: { enabled }
        }));
      });
    } else if (action === 'getWhitelistStatus') {
      // 获取白名单状态
      chrome.runtime.sendMessage({ action: 'getWhitelistStatus' }, (response) => {
        if (!chrome.runtime.lastError && response) {
          window.dispatchEvent(new CustomEvent('__arexWhitelistUpdate', {
            detail: {
              whitelist: response.whitelist
            }
          }));
        }
      });
    }
  });
  
  // 监听来自 popup/background 的状态更新消息
  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === 'updateInterceptorStatus') {
      // 将状态更新发送到主世界
      window.dispatchEvent(new CustomEvent('__arexStatusUpdate', {
        detail: { enabled: request.enabled }
      }));
      sendResponse({ success: true });
    } else if (request.action === 'clearLocalCache') {
      // 将清空本地缓存的命令发送到主世界
      window.dispatchEvent(new CustomEvent('__arexClearData', {}));
      sendResponse({ success: true });
    } else if (request.action === 'updateWhitelistFilter') {
      // 通知主世界更新白名单过滤状态
      window.dispatchEvent(new CustomEvent('__arexWhitelistUpdate', {
        detail: {
          whitelist: request.whitelist
        }
      }));
      sendResponse({ success: true });
    } else if (request.action === 'updateWhitelistStatus') {
      // 通知主世界更新白名单状态
      window.dispatchEvent(new CustomEvent('__arexWhitelistUpdate', {
        detail: {
          whitelist: request.whitelist
        }
      }));
      sendResponse({ success: true });
    }
    return true;
  });
  
  // 初始化时发送状态到主世界
  chrome.storage.local.get(['interceptorEnabled'], (result) => {
    const enabled = result.interceptorEnabled !== false;
    setTimeout(() => {
      window.dispatchEvent(new CustomEvent('__arexStatusUpdate', {
        detail: { enabled }
      }));
    }, 500); // 等待主世界脚本加载完成
  });
  
  // 立即尝试注入
  if (document.head || document.documentElement) {
    injectScript();
  } else {
    // 如果 DOM 还没准备好，使用 MutationObserver 等待
    const observer = new MutationObserver((mutations, obs) => {
      if (document.head || document.documentElement) {
        obs.disconnect();
        injectScript();
      }
    });
    observer.observe(document, { childList: true, subtree: true });
    
    // 也设置超时，防止一直等待
    setTimeout(() => {
      observer.disconnect();
      if (document.head || document.documentElement) {
        injectScript();
      } else {
        console.warn('【AREX-EXACTOR】[AREX Content Script] ⚠️ DOM 未准备好，延迟注入');
        // 延迟注入
        document.addEventListener('DOMContentLoaded', injectScript, { once: true });
        window.addEventListener('load', injectScript, { once: true });
      }
    }, 100);
  }
  
  // 监听页面加载完成后的情况（防止某些页面在 document_start 时注入失败）
  window.addEventListener('load', function() {
    // 检查是否已经注入（通过检查主世界的标记）
    setTimeout(() => {
      // 使用chrome.scripting.executeScript替代内联脚本
      chrome.runtime.sendMessage({ action: 'checkInjectionStatus' }, (response) => {
        if (chrome.runtime.lastError) {
          console.error('【AREX-EXACTOR】[AREX Content Script] 检查注入状态失败:', chrome.runtime.lastError.message);
        } else if (!response?.injected) {
          console.log('【AREX-EXACTOR】[AREX Content Script] 检测到主世界未注入，重新注入');
          injectScript();
        }
      });
    }, 100);
  });
  
  // 监听检查结果
  window.addEventListener('message', function(event) {
    if (event.data && event.data.type === '__arexCheckInjected') {
      if (!event.data.injected) {
        console.log('【AREX-EXACTOR】[AREX Content Script] 检测到主世界未注入，重新注入');
        injectScript();
      }
    }
  });
  
  console.log('【AREX-EXACTOR】[AREX Content Script] 内容脚本初始化完成');
})();
