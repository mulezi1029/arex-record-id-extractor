/**
 * 注入脚本：注入到页面的主世界，拦截 fetch 和 XMLHttpRequest
 * 这个脚本运行在页面的主世界中，可以修改页面的全局对象
 */

(function() {
  'use strict';
  
  // 防止重复注入
  if (window.__arexInjected) {
    return;
  }
  window.__arexInjected = true;
  
  // 调试模式 - 已关闭以提高性能
  const DEBUG_MODE = false;
  
  // 拦截器状态（默认开启）
  let interceptorEnabled = false;
  
  // 白名单状态
  let whitelist = [];
  
  // 从 storage 加载拦截器状态
  function loadInterceptorStatus() {
    // 通过 content script 获取状态
    window.dispatchEvent(new CustomEvent('__arexMessage', {
      detail: { action: 'getStatus' }
    }));
  }
  
  // 从 storage 加载白名单状态
  function loadWhitelistStatus() {
    // 通过 content script 获取白名单状态
    window.dispatchEvent(new CustomEvent('__arexMessage', {
      detail: { action: 'getWhitelistStatus' }
    }));
  }
  
  // 监听状态更新
  window.addEventListener('__arexStatusUpdate', function(event) {
    interceptorEnabled = event.detail.enabled !== false;
    // if (DEBUG_MODE) {
      console.log(`【AREX-EXACTOR】[AREX注入] 拦截器状态已更新: ${interceptorEnabled ? '✅ 开启' : '❌ 关闭'}`);
    // }
  });
  
  // 监听白名单状态更新
  window.addEventListener('__arexWhitelistUpdate', function(event) {
    whitelist = event.detail.whitelist || [];
    // if (DEBUG_MODE) {
      console.log(`【AREX-EXACTOR】[AREX注入] 白名单状态已更新: 项目数=${whitelist.length}`);
    // }
  });
  
  // 监听清空数据命令，同步清空本地缓存
  window.addEventListener('__arexClearData', function() {
    localSeenRequests.clear();
    // if (DEBUG_MODE) {
      console.log('【AREX-EXACTOR】[AREX优化] 本地缓存已清空');
    // }
  });
  
  // 初始化时获取状态
  setTimeout(() => {
    loadInterceptorStatus();
    loadWhitelistStatus();
  }, 500);
  
  // 本地缓存，减少消息传递次数
  const localSeenRequests = new Set();
  const MAX_LOCAL_CACHE_SIZE = 1000;
  
  // 生成请求签名（优化版本）
  function generateRequestSignature(url, requestBody) {
    // 只使用URL的关键部分来生成签名，避免处理大型请求体
    try {
      const urlObj = new URL(url, window.location.origin);
      // 只使用路径和查询参数的哈希值，不包含完整内容
      const pathHash = urlObj.pathname + urlObj.search;
      // 使用简单的哈希算法代替完整字符串比较
      let hash = 0;
      for (let i = 0; i < pathHash.length; i++) {
        const char = pathHash.charCodeAt(i);
        hash = ((hash << 5) - hash) + char;
        hash = hash & hash; // 转换为32位整数
      }
      return `req_${hash}`;
    } catch (e) {
      return `req_${url.substring(0, 200)}`; // 仅使用URL的前200个字符
    }
  }
  
  // 生成响应签名（优化版本）
  function generateResponseSignature(responseBody) {
    // 简化响应签名生成，避免处理大型响应体
    if (!responseBody) return 'empty';
    
    try {
      // 只获取响应体的大小和类型信息，不处理具体内容
      if (typeof responseBody === 'string') {
        return `res_${responseBody.length}`;
      } else {
        return `res_${typeof responseBody}`;
      }
    } catch (e) {
      return 'res_error';
    }
  }
  
  // 发送消息到 content script（通过自定义事件）
  function sendToContentScript(action, data) {
    window.dispatchEvent(new CustomEvent('__arexMessage', {
      detail: { action, data }
    }));
  }
  
  // 检查请求是否在白名单中
  function isInWhitelist(url, method = '') {
    // 如果白名单为空，默认捕获所有请求（返回true）
    if (!whitelist || whitelist.length === 0) {
      return true;
    }
    // 检查是否匹配任何白名单规则
    for (const item of whitelist) {
      const { pattern, type } = item;
      // console.log("🚀 ~ isInWhitelist ~ pattern:", pattern)
      let res = false
      try {
        if (type === 'domain') {
          // 域名匹配：检查URL是否属于该域名（支持子域名）
          try {
            const urlObj = new URL(url, window.location.origin);
            // console.log("🚀 ~ isInWhitelist ~ urlObj:", urlObj)
            const urlHostname = urlObj.origin;
            // 处理泛域名匹配（如 .example.com 匹配 example.com 和所有子域名）
            const domainToCheck = pattern.startsWith('.') ? pattern.slice(1) : pattern;
            // 精确匹配或子域名匹配
            if (urlHostname === domainToCheck || urlHostname.endsWith(`.${domainToCheck}`)) {
              if (DEBUG_MODE) {
                console.log(`【AREX-EXACTOR】[白名单] 请求 ${url} 匹配域名白名单 ${pattern}`);
              }
              res = true;
            }
          } catch (e) {
            // URL解析失败时回退到包含匹配
            if (url.includes(pattern)) {
              if (DEBUG_MODE) {
                console.log(`【AREX-EXACTOR】[白名单] 请求 ${url} 匹配域名白名单 ${pattern} (回退匹配)`);
              }
              res = true;
            }
          }
        } else if (type === 'interface' || type === 'api') {
          // 接口名匹配：检查URL路径是否包含该接口名
          const apiName = extractApiName(url);
          // console.log("🚀 ~ isInWhitelist ~ apiName:", apiName)
          if (apiName.startsWith(pattern)) {
            if (DEBUG_MODE) {
              console.log(`【AREX-EXACTOR】[白名单] 请求 ${url} 匹配接口白名单 ${pattern}`);
            }
            res = true;
          }
        } else if (type === 'method' && method) {
          // 方法匹配：检查HTTP方法是否匹配（不区分大小写）
          if (method.toLowerCase() === pattern.toLowerCase()) {
            if (DEBUG_MODE) {
              console.log(`【AREX-EXACTOR】[白名单] 请求 ${url} 匹配方法白名单 ${pattern}`);
            }
            res = true;
          }
        }
        // 检查是否匹配任何白名单规则
        // console.log("🚀 ~ isInWhitelist ~ res:", res)
        if (res) {
          return true;
        }
      } catch (e) {
        if (DEBUG_MODE) {
          console.error('【AREX-EXACTOR】[白名单] 匹配白名单规则失败:', e);
        }
        // 出错时继续检查下一个规则
        continue;
      }
    }
    
    // 未匹配任何白名单规则
    if (DEBUG_MODE) {
      console.log(`【AREX-EXACTOR】[白名单] 请求 ${url} 未匹配任何白名单规则，将被跳过`);
    }
    return false;
  }
  
  // 检查是否为重复请求（优化版本）
  async function checkDuplicate(requestSig, responseSig) {
    const combinedSig = `${requestSig}||${responseSig}`;
    
    // 首先检查本地缓存
    if (localSeenRequests.has(combinedSig)) {
      return true;
    }
    
    try {
      // 仅当本地缓存未命中时才发送消息到background
      return new Promise((resolve) => {
        const id = Math.random().toString(36).substring(2, 10); // 更短的ID
        const handler = (e) => {
          if (e.detail && e.detail.id === id) {
            window.removeEventListener('__arexResponse', handler);
            const isDuplicate = e.detail.isDuplicate || false;
            
            // 更新本地缓存
            if (!isDuplicate) {
              if (localSeenRequests.size >= MAX_LOCAL_CACHE_SIZE) {
                // 简单的LRU缓存清理策略
                const firstKey = localSeenRequests.keys().next().value;
                localSeenRequests.delete(firstKey);
              }
              localSeenRequests.add(combinedSig);
            }
            
            resolve(isDuplicate);
          }
        };
        
        window.addEventListener('__arexResponse', handler);
        sendToContentScript('checkDuplicate', { id, requestSig, responseSig });
        
        // 缩短超时时间
        setTimeout(() => {
          window.removeEventListener('__arexResponse', handler);
          // 超时情况下，认为不是重复请求并添加到本地缓存
          localSeenRequests.add(combinedSig);
          resolve(false);
        }, 200); // 缩短超时时间从1000ms到200ms
      });
    } catch (e) {
      if (DEBUG_MODE) {
        console.error('【AREX-EXACTOR】[AREX优化] 重复检查出错:', e);
      }
      // 出错时默认不是重复请求
      return false;
    }
  }
  
  // 提取接口名称（优化版本）
  function extractApiName(url) {
    if (!url || typeof url !== 'string') {
      return '';
    }
    
    try {
      // 使用URL构造函数统一解析URL，自动处理完整URL和相对路径
      const urlObj = new URL(url, window.location.origin);
      // 提取路径和查询参数部分
      let path = urlObj.pathname + urlObj.search;
      // 移除URL中的哈希部分
      const hashIndex = path.indexOf('#');
      if (hashIndex !== -1) {
        path = path.substring(0, hashIndex);
      }
      // 清理路径首尾的斜杠
      return path.replace(/^\/+|\/+$/g, '');
    } catch (e) {
      // 发生错误时简单返回空字符串
      return '';
    }
  }
  
  // 发送记录
  function sendRecord(record) {
    // 在发送记录前检查是否在白名单中
    if (isInWhitelist(record.url, record.method)) {
      sendToContentScript('addRecord', { record });
    }
  }
  
  // 拦截 fetch
  const originalFetch = window.fetch;
  window.fetch = function(...args) {
    // 如果拦截器已关闭，直接调用原始 fetch
    if (!interceptorEnabled) {
      return originalFetch.apply(this, args);
    }

    const url = args[0];
    const options = args[1] || {};
    const method = options.method || 'GET';

    // 如果请求不在白名单中，不进行拦截处理
    if (!isInWhitelist(url, method)) {
      if (DEBUG_MODE) {
        console.log(`【AREX-EXACTOR】[白名单] fetch ${method} 请求 ${url} 不在白名单中，不进行拦截`);
      }
      return originalFetch.apply(this, args);
    }

    if (DEBUG_MODE) {
      console.log(`【AREX-EXACTOR】[AREX调试] 拦截到 fetch ${method} 请求: ${url}`);
    }
    
    return originalFetch.apply(this, args)
      .then(async response => {
        // 只检查状态码为200且有arex-record-id的响应
        if (response.status === 200) {
          const arexRecordId = response.headers.get('arex-record-id');
          
          // 仅当有arexRecordId时才进行进一步处理
          if (arexRecordId) {
            // 避免处理大型响应体，只获取content-type信息
            const contentType = response.headers.get('content-type') || '';
            
            // 使用请求与响应结合判断是否重复
            const requestSig = generateRequestSignature(url, options.body); // 使用请求体生成签名
            // 尝试获取响应体内容生成完整的响应签名
            let responseBody = null;
            try {
              // 克隆响应以获取内容而不影响原始响应
              const clonedResponse = response.clone();
              const text = await clonedResponse.text();
              responseBody = text;
            } catch (e) {
              if (DEBUG_MODE) {
                console.warn('【AREX-EXACTOR】[AREX警告] 无法获取响应体内容:', e);
              }
            }
            const responseSig = generateResponseSignature(responseBody);
            
            // 检查是否为重复请求
            const isDuplicate = await checkDuplicate(requestSig, responseSig);
            if (isDuplicate) {
              console.log(`【AREX-EXACTOR】[跳过] ${method} ${url} - arex-record-id: ${arexRecordId} (重复请求)`);
              return response;
            }
            
            
            // 提取接口名称
            const apiName = extractApiName(url);
            console.log(`
              【AREX-EXACTOR】Fetch [捕获] 请求详情：
                Method： ${method} ；
                Url： ${url} ；
                Arex-Record-ID： ${arexRecordId} ；
                ApiName： ${apiName} ；
              `);
            // 创建记录
            const record = {
              timestamp: new Date().toISOString(),
              url: url,
              method: method,
              arexRecordId: arexRecordId,
              apiName: apiName,
              status: response.status,
              statusText: response.statusText
            };
            
            // 发送记录
            sendRecord(record);
            
            // if (DEBUG_MODE) {
            // }
          }
        }
        
        return response;
      })
      .catch(error => {
        if (DEBUG_MODE) {
          console.error('【AREX-EXACTOR】[AREX错误] Fetch请求失败:', error);
        }
        throw error;
      });
  };
  
  // 拦截 XMLHttpRequest
  const originalXHROpen = XMLHttpRequest.prototype.open;
  const originalXHRSend = XMLHttpRequest.prototype.send;
  const originalXHRSetRequestHeader = XMLHttpRequest.prototype.setRequestHeader;
  
  XMLHttpRequest.prototype.open = function(method, url, ...rest) {
    this._method = method;
    this._url = url;
    this._requestHeaders = {};
    return originalXHROpen.apply(this, [method, url, ...rest]);
  };
  
  XMLHttpRequest.prototype.setRequestHeader = function(name, value) {
    if (!this._requestHeaders) {
      this._requestHeaders = {};
    }
    this._requestHeaders[name] = value;
    return originalXHRSetRequestHeader.apply(this, [name, value]);
  };
  
  XMLHttpRequest.prototype.send = function(...args) {
    const xhr = this;
    const method = xhr._method || 'GET';
    const url = xhr._url || '';

    // 如果拦截器已关闭，直接调用原始 send
    if (!interceptorEnabled) {
      return originalXHRSend.apply(this, args);
    }

    // 如果请求不在白名单中，不进行拦截处理
    if (!isInWhitelist(url, method)) {
      if (DEBUG_MODE) {
        console.log(`【AREX-EXACTOR】[白名单] XHR ${method} 请求 ${url} 不在白名单中，不进行拦截`);
      }
      return originalXHRSend.apply(this, args);
    }
    
    // 避免为同一个XHR多次添加事件监听器
    if (!xhr._arexProcessed) {
      xhr._arexProcessed = true;
      
      if (DEBUG_MODE) {
        console.log(`【AREX-EXACTOR】[AREX调试] 拦截到 XHR ${method} 请求: ${url}`);
      }
      
      xhr.addEventListener('load', async function() {
        try {
          // 只检查状态码为200且有arex-record-id的响应
          if (xhr.status === 200) {
            const arexRecordId = xhr.getResponseHeader('arex-record-id');
            
            // if (DEBUG_MODE) {
              // console.log(`【AREX-EXACTOR】[AREX调试] XHR ${method} ${url} - 状态码: ${xhr.status}, arex-record-id: ${arexRecordId || '(无)'}`);
            // }
            
            // 仅当有arexRecordId时才进行进一步处理
            if (arexRecordId) {
              // 避免处理大型响应体，只获取content-type信息
              const contentType = xhr.getResponseHeader('content-type') || '';
              
              // 使用请求与响应结合判断是否重复
              const requestBody = args[0]; // 获取请求体
              const requestSig = generateRequestSignature(url, requestBody); // 使用请求体生成签名
              // 尝试获取响应体内容生成完整的响应签名
              let responseBody = null;
              try {
                responseBody = xhr.responseText;
              } catch (e) {
                if (DEBUG_MODE) {
                  console.warn('【AREX-EXACTOR】[AREX警告] 无法获取XHR响应体内容:', e);
                }
              }
              const responseSig = generateResponseSignature(responseBody);
              
              // 检查是否为重复请求
              const isDuplicate = await checkDuplicate(requestSig, responseSig);
              if (isDuplicate) {
                console.log(`【AREX-EXACTOR】[跳过] ${method} ${url} - arex-record-id: ${arexRecordId} (重复请求)`);
                return;
              }

              // 提取接口名称
              const apiName = extractApiName(url);
              console.log(`
              【AREX-EXACTOR】Fetch [捕获] 请求详情：
                Method： ${method} ；
                Url： ${url} ；
                Arex-Record-ID： ${arexRecordId} ；
                ApiName： ${apiName} ；
              `);
              // 创建记录
              const record = {
                timestamp: new Date().toISOString(),
                url: url,
                method: method,
                arexRecordId: arexRecordId,
                apiName: apiName,
                status: xhr.status,
                statusText: xhr.statusText
              };
              
              // 发送记录
              sendRecord(record);
              
            }
          }
        } catch (e) {
          if (DEBUG_MODE) {
            console.error('【AREX-EXACTOR】[AREX错误] 读取XHR响应头失败:', e);
          }
        }
      });
    }
    
    return originalXHRSend.apply(this, args);
  };
  
  if (DEBUG_MODE) {
    console.log('【AREX-EXACTOR】[AREX注入] 拦截器已注入到主世界');
    console.log('【AREX-EXACTOR】[AREX验证] fetch 拦截:', window.fetch !== originalFetch ? '✅ 已生效' : '❌ 失败');
    console.log('【AREX-EXACTOR】[AREX验证] XMLHttpRequest 拦截:', XMLHttpRequest.prototype.send !== originalXHRSend ? '✅ 已生效' : '❌ 失败');
  }
})();