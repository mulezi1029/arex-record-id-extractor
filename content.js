/**
 * 内容脚本：内容脚本的注入方式为静态声明的，在 manifest.json 中配置为 run_at: "document_start"
 * 作用：负责将 inject.js 脚本注入到主世界，用于处理消息传递和状态更新。
 * - content.js 运行在 隔离世界 ，负责管理扩展逻辑
 * - content.js 将 inject.js 注入到 主世界
 * - inject.js 在 主世界 中拦截fetch和XMLHttpRequest请求
 */

(function() {
  'use strict';
  
  console.log('【AREX-EXACTOR】[AREX Content Script] 内容脚本已加载，开始注入拦截脚本');
  
  // 防重复注入标记
  let scriptInjected = false;
  const MAX_INJECTION_ATTEMPTS = 3;
  let injectionAttemptCount = 0;
  
  // 统一的脚本注入函数
  function injectScript() {
    // 检查是否已经注入或尝试次数过多
    if (scriptInjected || injectionAttemptCount >= MAX_INJECTION_ATTEMPTS) {
      return;
    }
    
    injectionAttemptCount++;
    
    try {
      // 使用 script 标签注入
      const script = document.createElement('script');
      script.src = chrome.runtime.getURL('inject.js');
      script.setAttribute('data-arex-injected', 'true'); // 标记此脚本为AREX注入的
      
      script.onload = function() {
        this.remove();
        scriptInjected = true;
        console.log('【AREX-EXACTOR】[AREX Content Script] ✅ 拦截脚本已注入到主世界');
        
        // 初始化时发送状态到主世界
        sendInitialStatus();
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
    // 检查是否已经注入成功
    if (scriptInjected) return;
    
    chrome.runtime.sendMessage({ action: 'injectScript' }, (response) => {
      if (chrome.runtime.lastError) {
        console.error('【AREX-EXACTOR】[AREX Content Script] 备用注入方法也失败:', chrome.runtime.lastError.message);
      } else {
        scriptInjected = true;
        console.log('【AREX-EXACTOR】[AREX Content Script] ✅ 使用备用方法注入成功');
        
        // 初始化时发送状态到主世界
        sendInitialStatus();
      }
    });
  }
  
  // 发送初始状态到主世界
  function sendInitialStatus() {
    chrome.storage.local.get(['interceptorEnabled'], (result) => {
      const enabled = result.interceptorEnabled !== false;
      // 延迟一小段时间确保主世界脚本已完全加载
      setTimeout(() => {
        window.dispatchEvent(new CustomEvent('__arexStatusUpdate', {
          detail: { enabled }
        }));
        
        // 通知background脚本注入完成
        chrome.runtime.sendMessage({ action: 'scriptInjectionComplete' }, () => {
          // 忽略错误，这只是一个可选的通知
          if (chrome.runtime.lastError) {
            console.log('【AREX-EXACTOR】[AREX Content Script] 发送注入完成通知失败:', chrome.runtime.lastError.message);
          }
        });
      }, 100);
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
  
  // 统一的注入触发逻辑
  function setupInjectionTrigger() {
    // 立即尝试注入
    if (document.head || document.documentElement) {
      injectScript();
    } else {
      // 等待DOM准备好
      const handleDOMReady = () => {
        if (!scriptInjected) {
          injectScript();
        }
      };
      
      // 使用多种方式确保DOM准备好时触发注入
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', handleDOMReady, { once: true });
      } else {
        handleDOMReady();
      }
      
      // 作为最后保障，在页面完全加载后再尝试一次
      window.addEventListener('load', handleDOMReady, { once: true });
    }
  }
  
  // 检查注入状态并在需要时重新注入
  function checkAndReinjectIfNeeded() {
    if (scriptInjected) return; // 如果已确认注入成功，不再检查
    
    // 使用chrome.scripting.executeScript检查注入状态
    chrome.runtime.sendMessage({ action: 'checkInjectionStatus' }, (response) => {
      if (chrome.runtime.lastError) {
        console.error('【AREX-EXACTOR】[AREX Content Script] 检查注入状态失败:', chrome.runtime.lastError.message);
      } else if (!response?.injected && injectionAttemptCount < MAX_INJECTION_ATTEMPTS) {
        console.log('【AREX-EXACTOR】[AREX Content Script] 检测到主世界未注入，尝试重新注入');
        injectScript();
      }
    });
  }
  
  // 设置初始注入触发
  setupInjectionTrigger();
  
  // 监听页面加载完成后的情况（防止某些页面在 document_start 时注入失败）
  window.addEventListener('load', function() {
    // 延迟检查确保页面完全加载
    setTimeout(checkAndReinjectIfNeeded, 100);
  });
  
  // 监听来自background的检查请求，统一处理各种检查注入状态的请求
  window.addEventListener('message', function(event) {
    // 处理多种可能的检查注入请求格式
    if (event.data && (event.data.type === '__arexCheckInjected' || event.data.checkInjected)) {
      if (!scriptInjected && injectionAttemptCount < MAX_INJECTION_ATTEMPTS) {
        console.log('【AREX-EXACTOR】[AREX Content Script] 检测到主世界未注入，尝试重新注入');
        injectScript();
      }
    }
  });
  
  console.log('【AREX-EXACTOR】[AREX Content Script] 内容脚本初始化完成');
})();
