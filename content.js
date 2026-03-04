/**
 * 内容脚本：内容脚本的注入方式为静态声明的，在 manifest.json 中配置为 run_at: "document_start"
 * 作用：负责将 inject.js 脚本注入到主世界，用于处理消息传递和状态更新。
 * - content.js 运行在 隔离世界 ，负责管理扩展逻辑
 * - content.js 将 inject.js 注入到 主世界
 * - inject.js 在 主世界 中拦截fetch和XMLHttpRequest请求
 */

(function() {
  'use strict';
  
  console.log('【AREX-EXACTOR】[AREX Content Script] 内容脚本已加载');
  
  // 防重复注入标记
  let scriptInjected = false;
  const MAX_INJECTION_ATTEMPTS = 3;
  let injectionAttemptCount = 0;
  
  // 统一的脚本注入函数 - 通过background中使用executeScript注入
  function injectScript() {
    // 检查是否已经注入或尝试次数过多
    if (scriptInjected || injectionAttemptCount >= MAX_INJECTION_ATTEMPTS) {
      return;
    }
    
    // 检查扩展上下文是否有效
    if (!isExtensionContextValid()) {
      console.warn('【AREX-EXACTOR】[AREX Content Script] 扩展上下文已失效，无法注入脚本');
      return;
    }
    
    injectionAttemptCount++;
  
    console.log('【AREX-EXACTOR】[AREX Content Script] 开始注入拦截脚本到主世界页面...');
  
    // 添加消息发送超时处理
    let timeoutId;
    const timeoutPromise = new Promise((_, reject) => {
      timeoutId = setTimeout(() => {
        reject(new Error('注入脚本超时'));
      }, 3000); // 3秒超时
    });
  
    const messagePromise = new Promise((resolve) => {
      if (!safeSendMessage({ action: 'injectScript' }, (response) => {
        clearTimeout(timeoutId);
        
        if (chrome.runtime.lastError) {
          if (chrome.runtime.lastError.message && 
              chrome.runtime.lastError.message.includes('Extension context invalidated')) {
            extensionContextValid = false;
            console.warn('【AREX-EXACTOR】[AREX Content Script] 扩展上下文已失效');
            startContextMonitoring();
            resolve(false);
            return;
          }
          console.error('【AREX-EXACTOR】[AREX Content Script] 通过background注入失败:', chrome.runtime.lastError.message);
          resolve(false);
        } else if (response?.success) {
          scriptInjected = true;
          extensionContextValid = true;
          stopContextMonitoring(); // 上下文有效，停止监控
          console.log('【AREX-EXACTOR】[AREX Content Script] ✅ 通过background注入成功');
          // 初始化时发送状态到主世界
          sendInitialStatus();
          resolve(true);
        } else {
          console.error('【AREX-EXACTOR】[AREX Content Script] background注入返回失败状态');
          resolve(false);
        }
      })) {
        // safeSendMessage 返回 false，表示上下文失效
        clearTimeout(timeoutId);
        resolve(false);
      }
    });
  
    // 使用Promise.race实现超时控制
    Promise.race([messagePromise, timeoutPromise]).catch(error => {
      console.error('【AREX-EXACTOR】[AREX Content Script] 注入脚本操作超时:', error);
    });
  }
  
  // 扩展上下文状态管理
  let extensionContextValid = true;
  let contextCheckInterval = null;
  
  // 检查扩展上下文是否有效
  function isExtensionContextValid() {
    try {
      // 尝试访问 chrome.runtime.id，如果上下文失效会抛出错误
      if (!chrome || !chrome.runtime) {
        extensionContextValid = false;
        return false;
      }
      const id = chrome.runtime.id;
      const isValid = id !== undefined;
      extensionContextValid = isValid;
      return isValid;
    } catch (e) {
      // 捕获所有可能的错误，包括 "Extension context invalidated"
      extensionContextValid = false;
      return false;
    }
  }
  
  // 启动上下文监控，定期检查扩展上下文是否恢复
  function startContextMonitoring() {
    if (contextCheckInterval) {
      return; // 已经在监控中
    }
    
    contextCheckInterval = setInterval(() => {
      if (!extensionContextValid) {
        // 尝试检查上下文是否已恢复
        if (isExtensionContextValid()) {
          console.log('【AREX-EXACTOR】[AREX Content Script] 扩展上下文已恢复，重新初始化');
          extensionContextValid = true;
          // 重新初始化
          if (!scriptInjected) {
            scriptInjected = false;
            injectionAttemptCount = 0;
            setupInjectionTrigger();
          } else {
            // 如果已注入，重新同步状态
            sendInitialStatus();
          }
        }
      }
    }, 2000); // 每2秒检查一次
  }
  
  // 停止上下文监控
  function stopContextMonitoring() {
    if (contextCheckInterval) {
      clearInterval(contextCheckInterval);
      contextCheckInterval = null;
    }
  }
  
  // 安全执行需要扩展上下文的操作
  function safeExecuteWithContext(operation, errorMessage = '操作失败') {
    if (!isExtensionContextValid()) {
      console.warn(`【AREX-EXACTOR】[AREX Content Script] 扩展上下文已失效，${errorMessage}`);
      startContextMonitoring(); // 启动监控，等待上下文恢复
      return false;
    }
    
    try {
      return operation();
    } catch (e) {
      if (e.message && e.message.includes('Extension context invalidated')) {
        extensionContextValid = false;
        console.warn(`【AREX-EXACTOR】[AREX Content Script] 扩展上下文已失效，${errorMessage}`);
        startContextMonitoring(); // 启动监控，等待上下文恢复
        return false;
      }
      throw e; // 重新抛出其他错误
    }
  }
  
  // 发送初始状态到主世界
  // 修改发送初始状态的函数，同时获取并发送白名单数据和强制录制状态
  async function sendInitialStatus() {
    // 使用 safeExecuteWithContext 包装整个函数
    return safeExecuteWithContext(async () => {
      // 先检查缓存
      const cached = getCachedStatus();
      if (cached) {
        console.log('【AREX-EXACTOR】[AREX Content Script] 使用缓存的状态');
        // 直接使用缓存的状态发送到主世界
        sendStatusToMainWorld(cached.interceptorEnabled, cached.whitelist, cached.forceRecordEnabled);
        return true;
      }
      
      // 等待 Service Worker 就绪
      const isReady = await waitForServiceWorker(2000);
      if (!isReady) {
        console.warn('【AREX-EXACTOR】[AREX Content Script] Service Worker 未就绪，延迟发送状态');
        setTimeout(() => sendInitialStatus(), 1000);
        return false;
      }
      
      safeStorageGet(['interceptorEnabled', 'whitelist', 'forceRecordEnabled'], (result) => {
        try {
          if (!result) {
            return; // 上下文失效，已由 safeStorageGet 处理
          }
          
          // 再次检查上下文（可能在回调中失效）
          if (!isExtensionContextValid()) {
            console.warn('【AREX-EXACTOR】[AREX Content Script] 扩展上下文在回调中失效，跳过状态同步');
            return;
          }
          
          const enabled = result.interceptorEnabled !== false;
          const whitelist = result.whitelist || [];
          const forceRecordEnabled = result.forceRecordEnabled !== false;
          
          // 更新缓存
          updateCache(enabled, whitelist, forceRecordEnabled);
          
          console.log('【AREX-EXACTOR】[AREX Content Script] 准备发送状态到主世界:', {
            interceptorEnabled: enabled,
            whitelistCount: whitelist.length,
            forceRecordEnabled: forceRecordEnabled
          });
          
          // 发送状态到主世界
          sendStatusToMainWorld(enabled, whitelist, forceRecordEnabled);
        } catch (e) {
          if (e.message && e.message.includes('Extension context invalidated')) {
            extensionContextValid = false;
            console.warn('【AREX-EXACTOR】[AREX Content Script] 扩展上下文在storage回调中失效');
            startContextMonitoring();
          } else {
            console.error('【AREX-EXACTOR】[AREX Content Script] storage回调中处理失败:', e);
          }
        }
      });
      return true;
    }, '无法发送初始状态');
  }
  
  // 发送状态到主世界的辅助函数
  function sendStatusToMainWorld(enabled, whitelist, forceRecordEnabled) {
    try {
      if (!isExtensionContextValid()) {
        console.warn('【AREX-EXACTOR】[AREX Content Script] 扩展上下文失效，跳过状态同步');
        return;
      }
      
      // 先发送白名单数据
      window.dispatchEvent(new CustomEvent('__arexWhitelistUpdate', {
        detail: { whitelist }
      }));
      console.log('【AREX-EXACTOR】[AREX Content Script] 已发送白名单更新事件');
      
      // 发送强制录制状态
      window.dispatchEvent(new CustomEvent('__arexForceRecordUpdate', {
        detail: { enabled: forceRecordEnabled }
      }));
      console.log('【AREX-EXACTOR】[AREX Content Script] 已发送强制录制状态更新事件');
      
      // 再发送拦截器状态
      window.dispatchEvent(new CustomEvent('__arexStatusUpdate', {
        detail: { enabled }
      }));
      console.log('【AREX-EXACTOR】[AREX Content Script] 已发送拦截器状态更新事件，状态:', enabled ? '开启' : '关闭');
      
      // 通知background脚本注入完成（添加错误处理）
      safeSendMessage({
        action: 'scriptInjectionComplete'
      }, (response) => {
        if (!chrome.runtime.lastError) {
          console.log('【AREX-EXACTOR】[AREX Content Script] 收到background响应:', response);
        }
      });
    } catch (e) {
      if (e.message && e.message.includes('Extension context invalidated')) {
        extensionContextValid = false;
        console.warn('【AREX-EXACTOR】[AREX Content Script] 扩展上下文在发送状态时失效');
        startContextMonitoring();
      } else {
        console.error('【AREX-EXACTOR】[AREX Content Script] 发送状态失败:', e);
      }
    }
  }
  
  // 安全的消息发送函数，包含错误处理
  function safeSendMessage(message, callback = null) {
    return safeExecuteWithContext(() => {
      try {
        chrome.runtime.sendMessage(message, (response) => {
          try {
            if (chrome.runtime.lastError) {
              // 检查是否是上下文失效错误
              if (chrome.runtime.lastError.message && 
                  chrome.runtime.lastError.message.includes('Extension context invalidated')) {
                extensionContextValid = false;
                console.warn('【AREX-EXACTOR】[AREX Content Script] 扩展上下文已失效');
                startContextMonitoring(); // 启动监控，等待上下文恢复
                return;
              }
            }
            
            if (callback && !chrome.runtime.lastError) {
              // 在回调中再次检查上下文
              if (isExtensionContextValid()) {
                callback(response);
              } else {
                console.warn('【AREX-EXACTOR】[AREX Content Script] 扩展上下文在回调中失效');
              }
            }
          } catch (e) {
            if (e.message && e.message.includes('Extension context invalidated')) {
              extensionContextValid = false;
              console.warn('【AREX-EXACTOR】[AREX Content Script] 扩展上下文在回调中失效');
              startContextMonitoring();
            }
          }
        });
        return true;
      } catch (e) {
        if (e.message && e.message.includes('Extension context invalidated')) {
          extensionContextValid = false;
          startContextMonitoring();
          return false;
        }
        throw e;
      }
    }, '无法发送消息');
  }
  
  // 安全的存储读取函数
  function safeStorageGet(keys, callback) {
    return safeExecuteWithContext(() => {
      try {
        chrome.storage.local.get(keys, (result) => {
          try {
            if (!isExtensionContextValid()) {
              console.warn('【AREX-EXACTOR】[AREX Content Script] 扩展上下文在存储回调中失效');
              return;
            }
            if (callback) {
              callback(result);
            }
          } catch (e) {
            if (e.message && e.message.includes('Extension context invalidated')) {
              extensionContextValid = false;
              console.warn('【AREX-EXACTOR】[AREX Content Script] 扩展上下文在存储回调中失效');
              startContextMonitoring();
            } else {
              console.error('【AREX-EXACTOR】[AREX Content Script] 存储回调处理失败:', e);
            }
          }
        });
        return true;
      } catch (e) {
        if (e.message && e.message.includes('Extension context invalidated')) {
          extensionContextValid = false;
          startContextMonitoring();
          return false;
        }
        throw e;
      }
    }, '无法读取存储');
  }
  
  // 修改监听来自主世界的消息处理
  window.addEventListener('__arexMessage', function(event) {
    try {
      const { action, data } = event.detail;
      
      if (action === 'checkDuplicate') {
        // 转发去重检查到 background
        if (!isExtensionContextValid()) {
          console.warn('【AREX-EXACTOR】[AREX Content Script] 扩展上下文已失效，无法检查重复');
          // 发送错误响应
          window.dispatchEvent(new CustomEvent('__arexResponse', {
            detail: {
              id: data.id,
              isDuplicate: false
            }
          }));
          return;
        }
        
        safeSendMessage({
          action: 'checkDuplicate',
          requestSig: data.requestSig,
          responseSig: data.responseSig
        }, (response) => {
          try {
            if (!isExtensionContextValid()) {
              console.warn('【AREX-EXACTOR】[AREX Content Script] 扩展上下文在回调中失效');
              // 发送错误响应
              window.dispatchEvent(new CustomEvent('__arexResponse', {
                detail: {
                  id: data.id,
                  isDuplicate: false
                }
              }));
              return;
            }
            
            if (!chrome.runtime.lastError) {
              // 将结果发送回主世界
              window.dispatchEvent(new CustomEvent('__arexResponse', {
                detail: {
                  id: data.id,
                  isDuplicate: response?.isDuplicate || false
                }
              }));
            } else {
              // 发送错误响应
              window.dispatchEvent(new CustomEvent('__arexResponse', {
                detail: {
                  id: data.id,
                  isDuplicate: false
                }
              }));
            }
          } catch (e) {
            if (e.message && e.message.includes('Extension context invalidated')) {
              console.warn('【AREX-EXACTOR】[AREX Content Script] 扩展上下文在回调中失效');
            } else {
              console.error('【AREX-EXACTOR】[AREX Content Script] 处理checkDuplicate回调失败:', e);
            }
            // 发送错误响应
            try {
              window.dispatchEvent(new CustomEvent('__arexResponse', {
                detail: {
                  id: data.id,
                  isDuplicate: false
                }
              }));
            } catch (e2) {
              // 忽略事件发送失败
            }
          }
        });
    } else if (action === 'addRecord') {
      // 转发记录到 background
      if (!isExtensionContextValid()) {
        console.warn('【AREX-EXACTOR】[AREX Content Script] 扩展上下文已失效，无法添加记录');
        return;
      }
      
      try {
        safeSendMessage({
          action: 'addRecord',
          record: data.record
        });
        // 不需要响应处理
      } catch (e) {
        if (e.message && e.message.includes('Extension context invalidated')) {
          console.warn('【AREX-EXACTOR】[AREX Content Script] 扩展上下文已失效，无法添加记录');
        } else {
          console.error('【AREX-EXACTOR】[AREX Content Script] 添加记录失败:', e);
        }
      }
    } else if (action === 'getStatus') {
      // 主世界请求状态（使用缓存）
      const cached = getCachedStatus();
      if (cached) {
        window.dispatchEvent(new CustomEvent('__arexStatusUpdate', {
          detail: { enabled: cached.interceptorEnabled }
        }));
        return;
      }
      
      if (!isExtensionContextValid()) {
        console.warn('【AREX-EXACTOR】[AREX Content Script] 扩展上下文已失效，无法获取状态');
        return;
      }
      
      safeStorageGet(['interceptorEnabled'], (result) => {
        if (!result) {
          return; // 上下文失效，已由 safeStorageGet 处理
        }
        const enabled = result.interceptorEnabled !== false;
        // 更新缓存（部分更新）
        cachedInterceptorStatus = enabled;
        cacheTimestamp = Date.now();
        window.dispatchEvent(new CustomEvent('__arexStatusUpdate', {
          detail: { enabled }
        }));
      });
    } else if (action === 'getWhitelistStatus') {
      // 获取白名单状态（使用缓存）
      const cached = getCachedStatus();
      if (cached) {
        window.dispatchEvent(new CustomEvent('__arexWhitelistUpdate', {
          detail: { whitelist: cached.whitelist }
        }));
        return;
      }
      
      if (!isExtensionContextValid()) {
        console.warn('【AREX-EXACTOR】[AREX Content Script] 扩展上下文已失效，无法获取白名单状态');
        return;
      }
      
      safeSendMessage({ action: 'getWhitelistStatus' }, (response) => {
        if (!chrome.runtime.lastError && response) {
          // 更新缓存（部分更新）
          cachedWhitelist = response.whitelist || [];
          cacheTimestamp = Date.now();
          window.dispatchEvent(new CustomEvent('__arexWhitelistUpdate', {
            detail: {
              whitelist: response.whitelist
            }
          }));
        }
      });
    } else if (action === 'getForceRecordStatus') {
      // 获取强制录制状态（使用缓存）
      const cached = getCachedStatus();
      if (cached) {
        window.dispatchEvent(new CustomEvent('__arexForceRecordUpdate', {
          detail: { enabled: cached.forceRecordEnabled }
        }));
        return;
      }
      
      if (!isExtensionContextValid()) {
        console.warn('【AREX-EXACTOR】[AREX Content Script] 扩展上下文已失效，无法获取强制录制状态');
        return;
      }
      
      safeStorageGet(['forceRecordEnabled'], (result) => {
        if (!result) {
          return; // 上下文失效，已由 safeStorageGet 处理
        }
        const enabled = result.forceRecordEnabled !== false;
        // 更新缓存（部分更新）
        cachedForceRecordStatus = enabled;
        cacheTimestamp = Date.now();
        window.dispatchEvent(new CustomEvent('__arexForceRecordUpdate', {
          detail: {
            enabled: enabled
          }
        }));
      });
    }
    } catch (e) {
      // 捕获整个消息处理过程中的任何错误
      if (e.message && e.message.includes('Extension context invalidated')) {
        console.warn('【AREX-EXACTOR】[AREX Content Script] 扩展上下文已失效，无法处理消息');
      } else {
        console.error('【AREX-EXACTOR】[AREX Content Script] 处理消息失败:', e);
      }
    }
  });
  
  // 监听来自 popup/background 的状态更新消息
  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    // 使用setTimeout确保异步处理
    setTimeout(() => {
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
      } else if (request.action === 'updateForceRecordStatus') {
        // 通知主世界更新强制录制状态
        window.dispatchEvent(new CustomEvent('__arexForceRecordUpdate', {
          detail: {
            enabled: request.enabled
          }
        }));
        sendResponse({ success: true });
      } else if (request.action === 'syncStatusOnTabSwitch') {
        // 标签页切换时同步状态
        console.log('【AREX-EXACTOR】[AREX Content Script] 收到标签页切换同步请求');
        
        try {
          // 检查扩展上下文是否有效
          if (!isExtensionContextValid()) {
            console.warn('【AREX-EXACTOR】[AREX Content Script] 扩展上下文已失效，无法同步状态');
            sendResponse({ success: false });
            return;
          }
          
          if (scriptInjected) {
            // 如果已注入，同步状态到主世界
            sendInitialStatus();
            sendResponse({ success: true });
          } else {
            // 如果未注入，尝试注入
            console.log('【AREX-EXACTOR】[AREX Content Script] 脚本未注入，尝试注入');
            // 重置注入标记，允许重新注入
            scriptInjected = false;
            injectionAttemptCount = 0;
            setupInjectionTrigger();
            sendResponse({ success: true });
          }
        } catch (e) {
          if (e.message && e.message.includes('Extension context invalidated')) {
            console.warn('【AREX-EXACTOR】[AREX Content Script] 扩展上下文已失效');
          } else {
            console.error('【AREX-EXACTOR】[AREX Content Script] 同步状态失败:', e);
          }
          sendResponse({ success: false });
        }
        
        return true; // 保持消息通道开放
      }
    }, 0);
    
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
    
    // 通过background检查注入状态
    safeSendMessage({ action: 'checkInjectionStatus' }, (response) => {
      if (!chrome.runtime.lastError && !response?.injected && injectionAttemptCount < MAX_INJECTION_ATTEMPTS) {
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
  
  // 同步状态到主世界的函数
  function syncStatusToMainWorld() {
    try {
      // 检查扩展上下文是否有效
      if (!isExtensionContextValid()) {
        // 静默处理，不显示警告（上下文失效是正常现象，会自动恢复）
        // 启动监控，等待上下文恢复
        startContextMonitoring();
        return;
      }
      
      // 上下文有效，停止监控
      if (contextCheckInterval) {
        stopContextMonitoring();
      }
      
      if (scriptInjected) {
        console.log('【AREX-EXACTOR】[AREX Content Script] 同步状态到主世界');
        sendInitialStatus();
      } else {
        console.log('【AREX-EXACTOR】[AREX Content Script] 脚本未注入，尝试注入');
        // 重置注入标记，允许重新注入
        scriptInjected = false;
        injectionAttemptCount = 0;
        setupInjectionTrigger();
      }
    } catch (e) {
      if (e.message && e.message.includes('Extension context invalidated')) {
        // 静默处理，启动监控等待恢复
        extensionContextValid = false;
        startContextMonitoring();
      } else {
        console.error('【AREX-EXACTOR】[AREX Content Script] 同步状态失败:', e);
      }
    }
  }
  
  // 状态缓存，减少存储访问
  let cachedInterceptorStatus = null;
  let cachedWhitelist = null;
  let cachedForceRecordStatus = null;
  let cacheTimestamp = 0;
  const CACHE_TTL = 5000; // 缓存5秒
  
  // 获取缓存的状态
  function getCachedStatus() {
    const now = Date.now();
    if (now - cacheTimestamp < CACHE_TTL && 
        cachedInterceptorStatus !== null && 
        cachedWhitelist !== null && 
        cachedForceRecordStatus !== null) {
      return {
        interceptorEnabled: cachedInterceptorStatus,
        whitelist: cachedWhitelist,
        forceRecordEnabled: cachedForceRecordStatus
      };
    }
    return null;
  }
  
  // 更新缓存
  function updateCache(interceptorEnabled, whitelist, forceRecordEnabled) {
    cachedInterceptorStatus = interceptorEnabled;
    cachedWhitelist = whitelist;
    cachedForceRecordStatus = forceRecordEnabled;
    cacheTimestamp = Date.now();
  }
  
  // 等待 Service Worker 就绪
  async function waitForServiceWorker(maxWait = 5000) {
    const startTime = Date.now();
    while (Date.now() - startTime < maxWait) {
      try {
        if (!isExtensionContextValid()) {
          await new Promise(resolve => setTimeout(resolve, 100));
          continue;
        }
        // 尝试发送ping消息检查Service Worker是否就绪
        await new Promise((resolve, reject) => {
          try {
            chrome.runtime.sendMessage({ action: 'ping' }, (response) => {
              if (chrome.runtime.lastError) {
                const errorMsg = chrome.runtime.lastError.message || '';
                // 如果是上下文失效或接收端不存在，继续等待
                if (errorMsg.includes('Extension context invalidated') || 
                    errorMsg.includes('Receiving end does not exist')) {
                  reject(new Error(errorMsg));
                } else {
                  // 其他错误，也继续等待
                  reject(new Error(errorMsg));
                }
              } else if (response && response.success) {
                resolve(response);
              } else {
                reject(new Error('Invalid response'));
              }
            });
          } catch (e) {
            reject(e);
          }
        });
        return true; // Service Worker 已就绪
      } catch (e) {
        // 继续等待
        await new Promise(resolve => setTimeout(resolve, 100));
      }
    }
    return false; // 超时
  }
  
  // 防抖的状态同步函数
  let statusSyncTimer = null;
  function debouncedSyncStatus() {
    clearTimeout(statusSyncTimer);
    statusSyncTimer = setTimeout(() => {
      syncStatusToMainWorld();
    }, 300); // 300ms 防抖
  }
  
  // 监听标签页可见性变化（切换标签页时触发）- 使用防抖
  document.addEventListener('visibilitychange', function() {
    if (!document.hidden) {
      console.log('【AREX-EXACTOR】[AREX Content Script] 标签页变为可见，准备同步状态');
      debouncedSyncStatus();
    }
  });
  
  // 监听窗口焦点变化（作为visibilitychange的补充）- 使用防抖
  window.addEventListener('focus', function() {
    console.log('【AREX-EXACTOR】[AREX Content Script] 窗口获得焦点，准备同步状态');
    debouncedSyncStatus();
  });
  
  // 监听页面显示事件（某些浏览器可能不支持visibilitychange）- 使用防抖
  window.addEventListener('pageshow', function(event) {
    if (event.persisted) {
      console.log('【AREX-EXACTOR】[AREX Content Script] 页面从缓存恢复，准备同步状态');
      debouncedSyncStatus();
    }
  });
  
  console.log('【AREX-EXACTOR】[AREX Content Script] 内容脚本初始化完成');
})();