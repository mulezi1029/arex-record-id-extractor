/**
 * inject.js：注入到页面的主世界，拦截网页的 fetch 和 XMLHttpRequest
 * 代码运行在主世界
 */

(function() {
  'use strict';
  
  // 防止重复注入
  if (window.__arexInjected) {
    return;
  }
  window.__arexInjected = true;
  
  // 调试模式 - 临时开启以排查问题
  const DEBUG_MODE = true;
  
  // 拦截器状态（默认开启，如果storage中没有值则默认为true）
  let interceptorEnabled = true;
  
  // 白名单状态
  let whitelist = [];
  
  // 强制录制状态
  let forceRecordEnabled = false;
  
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
  
  // 从 storage 加载强制录制状态
  function loadForceRecordStatus() {
    // 通过 content script 获取强制录制状态
    window.dispatchEvent(new CustomEvent('__arexMessage', {
      detail: { action: 'getForceRecordStatus' }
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
  
  // 监听强制录制状态更新
  window.addEventListener('__arexForceRecordUpdate', function(event) {
    forceRecordEnabled = event.detail.enabled !== false;
    console.log(`【AREX-EXACTOR】[AREX注入] 强制录制状态已更新: ${forceRecordEnabled ? '✅ 开启' : '❌ 关闭'}`);
  });
  
  // 监听清空数据命令，同步清空本地缓存
  window.addEventListener('__arexClearData', function() {
    localSeenRequests.clear();
    // if (DEBUG_MODE) {
      console.log('【AREX-EXACTOR】[AREX优化] 本地缓存已清空');
    // }
  });
  
  // 初始化时获取状态
  loadInterceptorStatus();
  loadWhitelistStatus();
  loadForceRecordStatus();
  
  // 输出初始化信息
  console.log('【AREX-EXACTOR】[AREX注入] 拦截脚本已加载，拦截器默认状态:', interceptorEnabled ? '✅ 开启' : '❌ 关闭');
  console.log('【AREX-EXACTOR】[AREX注入] 等待状态同步...');
  
  // 添加一个标志，记录上次状态加载时间，避免频繁加载
  let lastStatusLoadTime = 0;
  const STATUS_LOAD_INTERVAL = 1000; // 至少间隔1秒才重新加载
  
  // 重新加载所有状态的函数（带防抖）
  function reloadAllStatus() {
    const now = Date.now();
    if (now - lastStatusLoadTime < STATUS_LOAD_INTERVAL) {
      console.log('【AREX-EXACTOR】[AREX注入] 状态加载太频繁，跳过');
      return; // 太频繁，跳过
    }
    lastStatusLoadTime = now;
    
    console.log('【AREX-EXACTOR】[AREX注入] 重新加载所有状态');
    loadInterceptorStatus();
    loadWhitelistStatus();
    loadForceRecordStatus();
  }
  
  // 防抖的状态重新加载函数
  let statusReloadTimer = null;
  function debouncedReloadStatus() {
    clearTimeout(statusReloadTimer);
    statusReloadTimer = setTimeout(() => {
      reloadAllStatus();
    }, 300); // 300ms 防抖
  }
  
  // 监听页面可见性变化（切换标签页时触发）- 使用防抖
  document.addEventListener('visibilitychange', function() {
    if (!document.hidden) {
      console.log('【AREX-EXACTOR】[AREX注入] 标签页变为可见，准备重新加载状态');
      debouncedReloadStatus();
    }
  });
  
  // 监听窗口焦点变化（作为visibilitychange的补充）- 使用防抖
  window.addEventListener('focus', function() {
    console.log('【AREX-EXACTOR】[AREX注入] 窗口获得焦点，准备重新加载状态');
    debouncedReloadStatus();
  });
  
  // 监听页面显示事件（某些浏览器可能不支持visibilitychange）- 使用防抖
  window.addEventListener('pageshow', function(event) {
    if (event.persisted) {
      console.log('【AREX-EXACTOR】[AREX注入] 页面从缓存恢复，准备重新加载状态');
      debouncedReloadStatus();
    }
  });
  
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
    // 如果白名单为空，默认捕获所有请求
    if (!whitelist || whitelist.length === 0) {
      return true;
    }
    
    // 检查是否匹配任何白名单规则
    for (const item of whitelist) {
      const { pattern, type } = item;
      try {
        if (type === 'domain') {
          // 域名匹配：检查URL是否属于该域名（支持子域名）
          try {
            const urlObj = new URL(url, window.location.origin);
            const urlHostname = urlObj.hostname; // 修复：使用 hostname 而不是 origin
            // 处理泛域名匹配（如 .example.com 匹配 example.com 和所有子域名）
            const domainToCheck = pattern.startsWith('.') ? pattern.slice(1) : pattern;
            // 精确匹配或子域名匹配
            if (urlHostname === domainToCheck || urlHostname.endsWith(`.${domainToCheck}`)) {
              if (DEBUG_MODE) {
                console.log(`【AREX-EXACTOR】[白名单] 请求 ${url} 匹配域名白名单 ${pattern} (hostname: ${urlHostname})`);
              }
              return true;
            } else {
              if (DEBUG_MODE) {
                console.log(`【AREX-EXACTOR】[白名单] 请求 ${url} 不匹配域名白名单 ${pattern} (hostname: ${urlHostname}, pattern: ${domainToCheck})`);
              }
            }
          } catch (e) {
            // URL解析失败时回退到包含匹配
            if (url.includes(pattern)) {
              if (DEBUG_MODE) {
                console.log(`【AREX-EXACTOR】[白名单] 请求 ${url} 匹配域名白名单 ${pattern} (回退匹配)`);
              }
              return true;
            }
          }
        } else if (type === 'interface' || type === 'api') {
          // 接口名匹配：检查URL路径是否包含该接口名
          const apiName = extractApiName(url);
          // 修改：从 startsWith 改为 includes，只要接口名包含白名单中的模式就匹配
          if (apiName.includes(pattern)) {
            if (DEBUG_MODE) {
              console.log(`【AREX-EXACTOR】[白名单] 请求 ${url} 匹配接口白名单 ${pattern}`);
            }
            return true;
          }
        } else if (type === 'method' && method) {
          // 方法匹配：检查HTTP方法是否匹配（不区分大小写）
          if (method.toLowerCase() === pattern.toLowerCase()) {
            if (DEBUG_MODE) {
              console.log(`【AREX-EXACTOR】[白名单] 请求 ${url} 匹配方法白名单 ${pattern}`);
            }
            return true;
          }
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
  
  // 从响应体中提取 arex-record-id（兼容性支持）
  function extractArexRecordIdFromBody(responseBody, contentType, requestUrl) {
    if (!responseBody) {
      return null;
    }
    
    try {
      let jsonData = null;
      
      // 如果是JSON格式，尝试解析JSON
      if (contentType && contentType.includes('application/json')) {
        if (typeof responseBody === 'string') {
          jsonData = JSON.parse(responseBody);
        } else if (typeof responseBody === 'object') {
          jsonData = responseBody;
        }
      } else if (typeof responseBody === 'string') {
        // 尝试解析为JSON（即使content-type不是json）
        try {
          jsonData = JSON.parse(responseBody);
        } catch (e) {
          // 不是JSON格式，继续使用正则表达式
        }
      } else if (typeof responseBody === 'object') {
        jsonData = responseBody;
      }
      
      // 如果成功解析为JSON对象
      if (jsonData && typeof jsonData === 'object') {
        // 特殊处理：针对特定URL，从response.headers节点中查找（仅数组格式）
        const specialUrl = 'http://canary.fws.qa.nt.ctripcorp.com/api/http/test';
        if (requestUrl && requestUrl.includes(specialUrl)) {
          if (DEBUG_MODE) {
            console.log('【AREX-EXACTOR】[AREX调试] 检测到特殊URL，使用特殊提取逻辑:', requestUrl);
            console.log('【AREX-EXACTOR】[AREX调试] 响应体结构:', JSON.stringify(jsonData, null, 2));
          }
          
          // 从response.headers节点中查找（仅数组格式）
          let headersNode = jsonData.response?.headers;
          
          if (headersNode) {
            if (DEBUG_MODE) {
              console.log('【AREX-EXACTOR】[AREX调试] 找到response.headers节点:', headersNode);
              console.log('【AREX-EXACTOR】[AREX调试] headers节点类型:', Array.isArray(headersNode) ? '数组' : '对象');
            }
            
            // 只处理数组格式
            if (Array.isArray(headersNode)) {
              if (DEBUG_MODE) {
                console.log('【AREX-EXACTOR】[AREX调试] response.headers是数组，长度:', headersNode.length);
              }
              
              for (let i = 0; i < headersNode.length; i++) {
                const header = headersNode[i];
                if (header && typeof header === 'object') {
                  const headerKey = header.key || header.name || header.Key || header.Name;
                  if (DEBUG_MODE) {
                    console.log(`【AREX-EXACTOR】[AREX调试] 检查headers[${i}]，key:`, headerKey, '完整对象:', header);
                  }
                  if (headerKey === 'arex-record-id') {
                    const recordId = header.value || header.Value || header.val;
                    if (recordId) {
                      if (DEBUG_MODE) {
                        console.log('【AREX-EXACTOR】[AREX调试] ✅ 从特殊URL的response.headers数组中提取到arex-record-id:', recordId);
                      }
                      return recordId;
                    } else {
                      if (DEBUG_MODE) {
                        console.warn('【AREX-EXACTOR】[AREX警告] 找到key为arex-record-id的项，但value为空:', header);
                      }
                    }
                  }
                }
              }
              
              if (DEBUG_MODE) {
                console.log('【AREX-EXACTOR】[AREX调试] response.headers数组中未找到key为arex-record-id的项');
              }
            } else {
              if (DEBUG_MODE) {
                console.warn('【AREX-EXACTOR】[AREX警告] response.headers不是数组格式，跳过特殊提取逻辑');
              }
            }
          } else {
            if (DEBUG_MODE) {
              console.log('【AREX-EXACTOR】[AREX调试] 特殊URL的响应体中未找到response.headers节点');
            }
          }
        }
        
        // 优先检查是否有headers字段（支持多种路径）
        let headers = jsonData.headers || jsonData.response?.headers || jsonData.data?.headers || 
                      jsonData.body?.headers || jsonData.result?.headers;
        
        if (headers) {
          
          // 情况1: headers是对象（key-value形式）
          if (typeof headers === 'object' && !Array.isArray(headers)) {
            // 直接通过key获取（精确匹配）
            if (headers.hasOwnProperty('arex-record-id') && headers['arex-record-id']) {
              const recordId = headers['arex-record-id'];
              if (DEBUG_MODE) {
                console.log('【AREX-EXACTOR】[AREX调试] 从headers对象中提取到arex-record-id:', recordId);
              }
              return recordId;
            }
            // 尝试驼峰命名
            if (headers.hasOwnProperty('arexRecordId') && headers['arexRecordId']) {
              const recordId = headers['arexRecordId'];
              if (DEBUG_MODE) {
                console.log('【AREX-EXACTOR】[AREX调试] 从headers对象中提取到arexRecordId:', recordId);
              }
              return recordId;
            }
          }
          
          // 情况2: headers是数组（包含key和value的对象数组）
          if (Array.isArray(headers)) {
            if (DEBUG_MODE) {
              console.log('【AREX-EXACTOR】[AREX调试] headers是数组，长度:', headers.length);
              console.log('【AREX-EXACTOR】[AREX调试] headers数组内容:', JSON.stringify(headers, null, 2));
            }
            
            for (let i = 0; i < headers.length; i++) {
              const header = headers[i];
              if (header && typeof header === 'object') {
                if (DEBUG_MODE) {
                  console.log(`【AREX-EXACTOR】[AREX调试] 检查headers[${i}]:`, header);
                }
                
                // 支持多种key字段名：key, name, Key, Name, header, Header, headerName, headerKey
                const headerKey = header.key || header.name || header.Key || header.Name || 
                                 header.header || header.Header || header.headerName || 
                                 header.headerKey || header['header-name'] || header['headerName'];
                
                if (DEBUG_MODE) {
                  console.log(`【AREX-EXACTOR】[AREX调试] headerKey值: ${headerKey}`);
                }
                
                // 检查key是否匹配（支持多种命名方式）
                if (headerKey && (
                  headerKey === 'arex-record-id' || 
                  headerKey === 'arexRecordId' ||
                  headerKey === 'Arex-Record-Id' ||
                  headerKey === 'AREX-RECORD-ID' ||
                  headerKey.toLowerCase() === 'arex-record-id'
                )) {
                  // 支持多种value字段名：value, Value, val, Val, values, Values
                  const recordId = header.value || header.Value || header.val || header.Val || 
                                 header.values || header.Values || header['record-id'] || 
                                 header.recordId || header['recordId'];
                  
                  if (DEBUG_MODE) {
                    console.log(`【AREX-EXACTOR】[AREX调试] 找到匹配的header，recordId: ${recordId}`);
                    console.log(`【AREX-EXACTOR】[AREX调试] 完整header对象:`, JSON.stringify(header, null, 2));
                  }
                  
                  if (recordId) {
                    if (DEBUG_MODE) {
                      console.log('【AREX-EXACTOR】[AREX调试] ✅ 从headers数组中提取到arex-record-id:', recordId);
                    }
                    return recordId;
                  } else {
                    if (DEBUG_MODE) {
                      console.warn('【AREX-EXACTOR】[AREX警告] 找到匹配的key但value为空，header对象:', header);
                    }
                  }
                }
              }
            }
            
            if (DEBUG_MODE) {
              console.log('【AREX-EXACTOR】[AREX调试] headers数组中未找到arex-record-id');
            }
          }
        }
        
        // 如果没有headers字段，尝试从response对象中查找
        if (!headers && jsonData.response) {
          headers = jsonData.response.headers;
          if (DEBUG_MODE && headers) {
            console.log('【AREX-EXACTOR】[AREX调试] 从response.headers中找到headers');
          }
        }
        
        // 如果没有headers字段，尝试直接从JSON对象中提取 arex-record-id
        if (jsonData['arex-record-id']) {
          if (DEBUG_MODE) {
            console.log('【AREX-EXACTOR】[AREX调试] 从根级别提取到arex-record-id:', jsonData['arex-record-id']);
          }
          return jsonData['arex-record-id'];
        }
        // 也尝试驼峰命名
        if (jsonData['arexRecordId']) {
          if (DEBUG_MODE) {
            console.log('【AREX-EXACTOR】[AREX调试] 从根级别提取到arexRecordId:', jsonData['arexRecordId']);
          }
          return jsonData['arexRecordId'];
        }
        
        // 尝试从嵌套对象中查找（递归查找，但限制深度）
        function findInObject(obj, depth = 0) {
          if (depth > 3 || !obj || typeof obj !== 'object') {
            return null;
          }
          for (const key in obj) {
            if (key === 'arex-record-id' || key === 'arexRecordId') {
              return obj[key];
            }
            if (typeof obj[key] === 'object') {
              const found = findInObject(obj[key], depth + 1);
              if (found) return found;
            }
          }
          return null;
        }
        const found = findInObject(jsonData);
        if (found) {
          if (DEBUG_MODE) {
            console.log('【AREX-EXACTOR】[AREX调试] 从嵌套对象中提取到arex-record-id:', found);
          }
          return found;
        }
      }
      
      // 如果是文本格式，尝试使用正则表达式查找（仅在无法解析JSON时使用）
      if (typeof responseBody === 'string' && !jsonData) {
        // 优先匹配 headers 对象中的 arex-record-id
        // 使用更精确的匹配：确保匹配的是"arex-record-id"紧跟着的值
        const headersObjMatch = responseBody.match(/"arex-record-id"\s*:\s*"([^"]+)"(?=[^}]*\})/i);
        if (headersObjMatch && headersObjMatch[1]) {
          // 验证这个匹配是否在headers对象内
          const beforeMatch = responseBody.substring(0, headersObjMatch.index);
          if (beforeMatch.includes('"headers"') || beforeMatch.match(/"headers"\s*:\s*\{/i)) {
            return headersObjMatch[1];
          }
        }
        
        // 匹配 headers 数组中的 arex-record-id
        // 确保key和value在同一个对象中，使用非贪婪匹配
        const headersArrayKeyMatch = responseBody.match(/\{[^}]*"key"\s*:\s*"arex-record-id"[^}]*"value"\s*:\s*"([^"]+)"[^}]*\}/i);
        if (headersArrayKeyMatch && headersArrayKeyMatch[1]) {
          // 验证这个匹配是否在headers数组内
          const beforeMatch = responseBody.substring(0, headersArrayKeyMatch.index);
          if (beforeMatch.includes('"headers"') && beforeMatch.match(/"headers"\s*:\s*\[/i)) {
            return headersArrayKeyMatch[1];
          }
        }
        
        // 也支持name字段作为key的数组格式
        const headersArrayNameMatch = responseBody.match(/\{[^}]*"name"\s*:\s*"arex-record-id"[^}]*"value"\s*:\s*"([^"]+)"[^}]*\}/i);
        if (headersArrayNameMatch && headersArrayNameMatch[1]) {
          const beforeMatch = responseBody.substring(0, headersArrayNameMatch.index);
          if (beforeMatch.includes('"headers"') && beforeMatch.match(/"headers"\s*:\s*\[/i)) {
            return headersArrayNameMatch[1];
          }
        }
        
        // 尝试匹配 JSON 格式的 arex-record-id（根级别，不在headers中）
        // 先检查是否在headers对象/数组外
        const allMatches = [];
        let match;
        const regex = /"arex-record-id"\s*:\s*"([^"]+)"/gi;
        while ((match = regex.exec(responseBody)) !== null) {
          const beforeMatch = responseBody.substring(0, match.index);
          // 检查是否在headers对象或数组内
          const inHeadersObj = beforeMatch.match(/"headers"\s*:\s*\{[^}]*$/i);
          const inHeadersArray = beforeMatch.match(/"headers"\s*:\s*\[[^\]]*$/i);
          if (!inHeadersObj && !inHeadersArray) {
            // 不在headers内，这是根级别的匹配
            return match[1];
          }
        }
        
        // 尝试匹配驼峰命名（根级别）
        const camelRegex = /"arexRecordId"\s*:\s*"([^"]+)"/gi;
        while ((match = camelRegex.exec(responseBody)) !== null) {
          const beforeMatch = responseBody.substring(0, match.index);
          const inHeadersObj = beforeMatch.match(/"headers"\s*:\s*\{[^}]*$/i);
          const inHeadersArray = beforeMatch.match(/"headers"\s*:\s*\[[^\]]*$/i);
          if (!inHeadersObj && !inHeadersArray) {
            return match[1];
          }
        }
      }
    } catch (e) {
      if (DEBUG_MODE) {
        console.warn('【AREX-EXACTOR】[AREX警告] 从响应体中提取arex-record-id失败:', e);
      }
    }
    
    return null;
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
    const url = args[0];
    const options = args[1] || {};
    const method = options.method || 'GET';

    // 如果拦截器已关闭，直接调用原始 fetch（快速返回，不进行任何处理）
    if (!interceptorEnabled) {
      return originalFetch.apply(this, args);
    }

    // 如果白名单不为空且请求不在白名单中，直接调用原始 fetch（快速返回）
    if (whitelist && whitelist.length > 0 && !isInWhitelist(url, method)) {
      return originalFetch.apply(this, args);
    }

    if (DEBUG_MODE) {
      console.log(`【AREX-EXACTOR】[AREX调试] 拦截到 fetch ${method} 请求: ${url}`);
    }

    // 注意：arex-force-record 请求头由 Declarative Net Request 规则自动添加
    // 不在 JS 层添加，避免触发 CORS 预检请求

    return originalFetch.apply(this, args)
      .then(async response => {
        if (DEBUG_MODE) {
          console.log(`【AREX-EXACTOR】[AREX调试] Fetch响应: ${method} ${url} - 状态码: ${response.status}`);
        }
        
        // 只检查状态码为200且有arex-record-id的响应
        if (response.status === 200) {
          let arexRecordId = null;
          let contentType = '';
          
          // 安全地读取响应头（某些header可能被浏览器拒绝访问）
          try {
            arexRecordId = response.headers.get('arex-record-id');
            contentType = response.headers.get('content-type') || '';
          } catch (e) {
            if (DEBUG_MODE) {
              console.warn('【AREX-EXACTOR】[AREX警告] 无法读取响应头:', e);
            }
            // 如果读取header失败，尝试从响应体中提取
          }
          
          if (DEBUG_MODE) {
            console.log(`【AREX-EXACTOR】[AREX调试] 响应头中的arex-record-id: ${arexRecordId || '(无)'}`);
            console.log(`【AREX-EXACTOR】[AREX调试] Content-Type: ${contentType}`);
          }
          
          // 如果响应头中没有arex-record-id，或者需要读取响应体用于去重，则读取响应体
          let responseBody = null;
          const needReadBody = !arexRecordId; // 需要从响应体提取arex-record-id
          
          if (needReadBody || arexRecordId) {
            try {
              // 只clone一次响应，避免多次clone导致的问题
              const clonedResponse = response.clone();
              const text = await clonedResponse.text();
              responseBody = text;
              
              if (DEBUG_MODE && needReadBody) {
                console.log(`【AREX-EXACTOR】[AREX调试] 尝试从响应体中提取arex-record-id，响应体长度: ${text.length}`);
              }
              
              // 如果响应头中没有arex-record-id，尝试从响应体中提取
              if (!arexRecordId) {
                arexRecordId = extractArexRecordIdFromBody(responseBody, contentType, url);
                if (DEBUG_MODE) {
                  console.log(`【AREX-EXACTOR】[AREX调试] 从响应体中提取到的arex-record-id: ${arexRecordId || '(无)'}`);
                }
              }
            } catch (e) {
              if (DEBUG_MODE) {
                console.warn('【AREX-EXACTOR】[AREX警告] 无法读取响应体:', e);
              }
              // 如果读取失败，但响应头中有arex-record-id，仍然可以继续处理
              if (!arexRecordId) {
                if (DEBUG_MODE) {
                  console.log(`【AREX-EXACTOR】[AREX调试] 既没有响应头也没有响应体，跳过处理`);
                }
                return response; // 既没有响应头也没有响应体，直接返回
              }
            }
          }
          
          // 仅当有arexRecordId时才进行进一步处理
          if (arexRecordId) {
            // 使用请求与响应结合判断是否重复
            const requestSig = generateRequestSignature(url, options.body);
            const responseSig = generateResponseSignature(responseBody);
            
            // 检查是否为重复请求
            const isDuplicate = await checkDuplicate(requestSig, responseSig);
            if (isDuplicate) {
              console.log(`【AREX-EXACTOR】[跳过] ${method} ${url} - arex-record-id: ${arexRecordId} (重复请求)`);
              return response;
            }
            
            // 提取接口名称
            const apiName = extractApiName(url);
            console.log("🚀 ~ apiName:", apiName)
            console.group("【AREX-EXACTOR】Fetch [捕获] 请求详情");
            console.log(`Method：${method}`);
            console.log(`Url：${url}`);
            console.log(`Arex-Record-ID：${arexRecordId}`);
            console.log(`ApiName：${apiName}`);
            console.groupEnd();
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
          } else {
            if (DEBUG_MODE) {
              console.log(`【AREX-EXACTOR】[AREX调试] Fetch ${method} ${url} - 状态码: ${response.status}, arex-record-id: ${arexRecordId || '(无)'} - 跳过记录`);
            } else {
              console.log(`【AREX-EXACTOR】 Fetch ${method} ${url} - 状态码: ${response.status}, arex-record-id: ${arexRecordId || '(无)'}`);
            }
          }
        } else {
          if (DEBUG_MODE) {
            console.log(`【AREX-EXACTOR】[AREX调试] Fetch ${method} ${url} - 状态码: ${response.status} (非200，跳过)`);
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

    // 如果拦截器已关闭，直接调用原始 send（快速返回，不进行任何处理）
    if (!interceptorEnabled) {
      return originalXHRSend.apply(this, args);
    }

    // 如果白名单不为空且请求不在白名单中，直接调用原始 send（快速返回）
    if (whitelist && whitelist.length > 0 && !isInWhitelist(url, method)) {
      return originalXHRSend.apply(this, args);
    }
    
    // 避免为同一个XHR多次添加事件监听器
    if (!xhr._arexProcessed) {
      xhr._arexProcessed = true;

      // 注意：arex-force-record 请求头由 Declarative Net Request 规则自动添加
      // 不在 JS 层添加，避免触发 CORS 预检请求

      if (DEBUG_MODE) {
        console.log(`【AREX-EXACTOR】[AREX调试] 拦截到 XHR ${method} 请求: ${url}`);
      }
      
      xhr.addEventListener('load', async function() {
        try {
          if (DEBUG_MODE) {
            console.log(`【AREX-EXACTOR】[AREX调试] XHR响应: ${method} ${url} - 状态码: ${xhr.status}`);
          }
          
          // 只检查状态码为200且有arex-record-id的响应
          if (xhr.status === 200) {
            let arexRecordId = null;
            let contentType = '';
            
            // 安全地读取响应头（某些header可能被浏览器拒绝访问）
            try {
              arexRecordId = xhr.getResponseHeader('arex-record-id');
              contentType = xhr.getResponseHeader('content-type') || '';
            } catch (e) {
              if (DEBUG_MODE) {
                console.warn('【AREX-EXACTOR】[AREX警告] 无法读取XHR响应头:', e);
              }
              // 如果读取header失败，尝试从响应体中提取
            }
            
            if (DEBUG_MODE) {
              console.log(`【AREX-EXACTOR】[AREX调试] 响应头中的arex-record-id: ${arexRecordId || '(无)'}`);
              console.log(`【AREX-EXACTOR】[AREX调试] Content-Type: ${contentType}`);
            }
            
            // 如果响应头中没有arex-record-id，或者需要读取响应体用于去重，则读取响应体
            let responseBody = null;
            const needReadBody = !arexRecordId; // 需要从响应体提取arex-record-id
            
            if (needReadBody || arexRecordId) {
              try {
                responseBody = xhr.responseText;
                
                if (DEBUG_MODE && needReadBody) {
                  console.log(`【AREX-EXACTOR】[AREX调试] 尝试从响应体中提取arex-record-id，响应体长度: ${responseBody ? responseBody.length : 0}`);
                }
                
                // 如果响应头中没有arex-record-id，尝试从响应体中提取
                if (!arexRecordId) {
                  arexRecordId = extractArexRecordIdFromBody(responseBody, contentType, url);
                  if (DEBUG_MODE) {
                    console.log(`【AREX-EXACTOR】[AREX调试] 从响应体中提取到的arex-record-id: ${arexRecordId || '(无)'}`);
                  }
                }
              } catch (e) {
                if (DEBUG_MODE) {
                  console.warn('【AREX-EXACTOR】[AREX警告] 无法读取XHR响应体:', e);
                }
                // 如果读取失败，但响应头中有arex-record-id，仍然可以继续处理
                if (!arexRecordId) {
                  if (DEBUG_MODE) {
                    console.log(`【AREX-EXACTOR】[AREX调试] 既没有响应头也没有响应体，跳过处理`);
                  }
                  return; // 既没有响应头也没有响应体，直接返回
                }
              }
            }
            
            // 仅当有arexRecordId时才进行进一步处理
            if (arexRecordId) {
              // 使用请求与响应结合判断是否重复
              const requestBody = args[0]; // 获取请求体
              const requestSig = generateRequestSignature(url, requestBody);
              const responseSig = generateResponseSignature(responseBody);
              
              // 检查是否为重复请求
              const isDuplicate = await checkDuplicate(requestSig, responseSig);
              if (isDuplicate) {
                console.log(`【AREX-EXACTOR】[跳过] ${method} ${url} - arex-record-id: ${arexRecordId} (重复请求)`);
                return;
              }

              // 提取接口名称
              const apiName = extractApiName(url);
              console.group("【AREX-EXACTOR】 XHR [捕获] 请求详情");
              console.log(`Method：${method}`);
              console.log(`Url：${url}`);
              console.log(`Arex-Record-ID：${arexRecordId}`);
              console.log(`ApiName：${apiName}`);
              console.groupEnd();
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
              
            } else {
              if (DEBUG_MODE) {
                console.log(`【AREX-EXACTOR】[AREX调试] XHR ${method} ${url} - 状态码: ${xhr.status}, arex-record-id: ${arexRecordId || '(无)'} - 跳过记录`);
              } else {
                console.log(`【AREX-EXACTOR】 XHR ${method} ${url} - 状态码: ${xhr.status}, arex-record-id: ${arexRecordId || '(无)'}`);
              }
            }
          } else {
            if (DEBUG_MODE) {
              console.log(`【AREX-EXACTOR】[AREX调试] XHR ${method} ${url} - 状态码: ${xhr.status} (非200，跳过)`);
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