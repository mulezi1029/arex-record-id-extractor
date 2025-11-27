/**
 * 浏览器控制台脚本：提取Response Headers中的arex-record-id并保存为CSV
 * 
 * 使用方法：
 * 1. 打开F12开发者工具
 * 2. 切换到Console面板
 * 3. 粘贴并运行此脚本
 * 4. 执行请求操作（刷新页面或触发接口调用）
 * 5. 脚本会自动收集所有请求的arex-record-id
 * 6. 运行 downloadCSV() 下载CSV文件
 */

(function() {
  'use strict';
  
  // 存储收集到的数据
  const recordData = [];
  
  // 存储已见过的请求-响应组合（用于去重）
  const seenRequests = new Set();
  
  // 生成请求签名（用于去重判断）
  // 只判断：URL + 请求体
  function generateRequestSignature(url, requestBody) {
      // 对请求体进行hash（如果存在）
      let bodyHash = '';
      if (requestBody) {
          if (typeof requestBody === 'string') {
              bodyHash = requestBody;
          } else if (requestBody instanceof FormData) {
              // FormData需要特殊处理
              const entries = Array.from(requestBody.entries());
              bodyHash = JSON.stringify(entries.sort());
          } else {
              bodyHash = JSON.stringify(requestBody);
          }
      }
      
      // 组合签名：URL + 请求体hash
      return `${url}|${bodyHash}`;
  }
  
  // 生成响应签名（用于去重判断）
  // 只判断：响应体
  function generateResponseSignature(responseBody) {
      // 对响应体进行hash（如果存在）
      let bodyHash = '';
      if (responseBody) {
          if (typeof responseBody === 'string') {
              // 限制响应体长度，避免内存问题
              bodyHash = responseBody.length > 1000 ? responseBody.substring(0, 1000) : responseBody;
          } else {
              bodyHash = JSON.stringify(responseBody);
          }
      }
      
      // 组合签名：响应体hash
      return bodyHash;
  }
  
  // 检查是否为重复请求
  function isDuplicateRequest(requestSig, responseSig) {
      const combinedSig = `${requestSig}||${responseSig}`;
      if (seenRequests.has(combinedSig)) {
          return true;
      }
      seenRequests.add(combinedSig);
      return false;
  }
  
  // 从URL提取接口名称（域名之后的完整路径，包含查询参数）
  function extractApiName(url) {
      if (!url || typeof url !== 'string') {
          console.warn('【AREX-EXACTOR】[接口名称提取] URL为空或不是字符串:', url);
          return '';
      }
      
      try {
          let urlObj;
          let isRelative = false;
          
          // 判断是否为完整URL
          if (url.startsWith('http://') || url.startsWith('https://')) {
              // 完整URL，直接解析
              urlObj = new URL(url);
          } else {
              // 相对路径，使用当前页面URL作为base
              isRelative = true;
              try {
                  urlObj = new URL(url, window.location.href);
              } catch (e) {
                  // 如果使用base URL也失败，尝试直接处理相对路径
                  console.warn('【AREX-EXACTOR】[接口名称提取] 相对路径解析失败，尝试字符串处理:', url, e);
                  throw e;
              }
          }
          
          const pathname = urlObj.pathname || '';
          const search = urlObj.search || ''; // 包含查询参数（包含?）
          
          // 移除路径开头和结尾的斜杠，保留中间的所有路径
          const path = pathname.replace(/^\/+|\/+$/g, '');
          
          // 组合路径和查询参数
          const apiName = path + search;
          
          // 如果路径为空，返回空字符串
          if (!apiName) {
              console.warn('【AREX-EXACTOR】[接口名称提取] 提取结果为空，URL:', url);
          }
          
          return apiName || '';
      } catch (e) {
          // 如果URL解析失败，尝试简单的字符串处理
          try {
              // 方法1: 匹配完整URL格式 (http://domain/path?query)
              let match = url.match(/https?:\/\/[^\/\?#]+(\/[^?#]*)(\?[^#]*)?/);
              if (match) {
                  const pathPart = (match[1] || '').replace(/^\/+|\/+$/g, '');
                  const queryPart = match[2] || '';
                  const result = pathPart + queryPart;
                  if (result) {
                      return result;
                  }
              }
              
              // 方法2: 匹配相对路径（以/开头）
              if (url.startsWith('/')) {
                  const parts = url.split('#')[0]; // 移除hash
                  const pathQuery = parts.replace(/^\/+/, '');
                  if (pathQuery) {
                      return pathQuery;
                  }
              }
              
              // 方法3: 如果URL不包含协议，可能是相对路径
              if (!url.includes('://') && url.includes('/')) {
                  const parts = url.split('#')[0]; // 移除hash
                  const pathQuery = parts.replace(/^\/+/, '');
                  if (pathQuery) {
                      return pathQuery;
                  }
              }
              
              // 方法4: 如果URL只包含查询参数（很少见的情况）
              if (url.startsWith('?')) {
                  return url.split('#')[0];
              }
              
          } catch (e2) {
              console.warn('【AREX-EXACTOR】[接口名称提取] 字符串处理也失败:', url, e2);
          }
          
          // 如果所有方法都失败，返回空字符串并记录警告
          console.warn('【AREX-EXACTOR】[接口名称提取] 无法提取接口名称，URL格式可能不支持:', url);
          return '';
      }
  }
  
  // 拦截fetch请求
  const originalFetch = window.fetch;
  window.fetch = function(...args) {
      const url = args[0];
      const options = args[1] || {};
      const method = options.method || 'GET';
      
      // 获取请求体和请求头
      let requestBody = options.body || null;
      const requestHeaders = options.headers || {};
      
      // 克隆响应以便读取响应体（不影响原始响应）
      return originalFetch.apply(this, args)
          .then(async response => {
              // 获取Response Headers
              const arexRecordId = response.headers.get('arex-record-id');
              
              // 只处理状态码为200的请求
              if (response.status !== 200) {
                  if (arexRecordId) {
                      console.log(`【AREX-EXACTOR】[跳过] ${method} ${url} - 状态码: ${response.status} (非200，已过滤)`);
                  }
                  return response;
              }
              
              if (arexRecordId) {
                  // 克隆响应以读取响应体（用于去重判断）
                  const clonedResponse = response.clone();
                  let responseBody = null;
                  
                  try {
                      // 尝试读取响应体（用于去重）
                      const contentType = response.headers.get('content-type') || '';
                      if (contentType.includes('application/json')) {
                          responseBody = await clonedResponse.json();
                      } else if (contentType.includes('text/')) {
                          responseBody = await clonedResponse.text();
                      }
                  } catch (e) {
                      // 如果读取失败，使用null（不影响去重逻辑）
                      responseBody = null;
                  }
                  
                  // 生成请求和响应签名（只判断URL、请求体、响应体）
                  const requestSig = generateRequestSignature(url, requestBody);
                  const responseSig = generateResponseSignature(responseBody);
                  
                  // 检查是否为重复请求
                  if (isDuplicateRequest(requestSig, responseSig)) {
                      console.log(`【AREX-EXACTOR】[跳过] ${method} ${url} - arex-record-id: ${arexRecordId} (重复请求)`);
                      return response;
                  }
                  
                  // 提取接口名称
                  const apiName = extractApiName(url);
                  
                  const record = {
                      timestamp: new Date().toISOString(),
                      url: url,
                      method: method,
                      arexRecordId: arexRecordId,
                      apiName: apiName,
                      status: response.status,
                      statusText: response.statusText
                  };
                  
                  recordData.push(record);
                  console.log(`【AREX-EXACTOR】[捕获] ${method} ${url} - arex-record-id: ${arexRecordId} - 接口: ${apiName}`);
              }
              
              return response;
          })
          .catch(error => {
              console.error('【AREX-EXACTOR】Fetch请求失败:', error);
              throw error;
          });
  };
  
  // 拦截XMLHttpRequest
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
      const requestBody = args[0] || null;
      const requestHeaders = xhr._requestHeaders || {};
      
      // 监听响应
      xhr.addEventListener('load', function() {
          try {
              const arexRecordId = xhr.getResponseHeader('arex-record-id');
              
              // 只处理状态码为200的请求
              if (xhr.status !== 200) {
                  if (arexRecordId) {
                      console.log(`【AREX-EXACTOR】[跳过] ${method} ${url} - 状态码: ${xhr.status} (非200，已过滤)`);
                  }
                  return;
              }
              
              if (arexRecordId) {
                  // 尝试获取响应体（用于去重）
                  let responseBody = null;
                  try {
                      const responseText = xhr.responseText;
                      const contentType = xhr.getResponseHeader('content-type') || '';
                      
                      if (contentType.includes('application/json') && responseText) {
                          try {
                              responseBody = JSON.parse(responseText);
                          } catch (e) {
                              responseBody = responseText;
                          }
                      } else if (responseText) {
                          responseBody = responseText;
                      }
                  } catch (e) {
                      // 如果读取失败，使用null
                      responseBody = null;
                  }
                  
                  // 生成请求和响应签名（只判断URL、请求体、响应体）
                  const requestSig = generateRequestSignature(url, requestBody);
                  const responseSig = generateResponseSignature(responseBody);
                  
                  // 检查是否为重复请求
                  if (isDuplicateRequest(requestSig, responseSig)) {
                      console.log(`【AREX-EXACTOR】[跳过] ${method} ${url} - arex-record-id: ${arexRecordId} (重复请求)`);
                      return;
                  }
                  
                  // 提取接口名称
                  const apiName = extractApiName(url);
                  
                  const record = {
                      timestamp: new Date().toISOString(),
                      url: url,
                      method: method,
                      arexRecordId: arexRecordId,
                      apiName: apiName,
                      status: xhr.status,
                      statusText: xhr.statusText
                  };
                  
                  recordData.push(record);
                  console.log(`【AREX-EXACTOR】[捕获] ${method} ${url} - arex-record-id: ${arexRecordId} - 接口: ${apiName}`);
              }
          } catch (e) {
              console.error('【AREX-EXACTOR】读取XHR响应头失败:', e);
          }
      });
      
      return originalXHRSend.apply(this, args);
  };
  
  // 从Performance API获取已完成的请求（补充方法）
  function collectFromPerformance() {
      try {
          const entries = performance.getEntriesByType('resource');
          entries.forEach(entry => {
              // Performance API不直接提供响应头，但可以记录URL
              // 主要用于补充记录
              if (entry.name && !recordData.find(r => r.url === entry.name)) {
                  console.log(`【AREX-EXACTOR】[发现] ${entry.name} (无法获取响应头，请使用Network面板导出HAR)`);
              }
          });
      } catch (e) {
          console.warn('【AREX-EXACTOR】Performance API不可用:', e);
      }
  }
  
  // 生成CSV内容
  function generateCSV() {
      if (recordData.length === 0) {
          return null;
      }
      
      // CSV头部：recordid, 接口名称, 接口请求时间
      const headers = ['recordid', '接口名称', '接口请求时间'];
      
      // CSV内容
      const rows = recordData.map((record) => {
          return [
              record.arexRecordId,
              record.apiName || '', // 接口名称，如果没有则为空
              record.timestamp // 请求时间
          ].map(field => {
              // 如果字段包含逗号、引号或换行符，需要用引号包裹并转义
              if (typeof field === 'string' && (field.includes(',') || field.includes('"') || field.includes('\n'))) {
                  return `"${field.replace(/"/g, '""')}"`;
              }
              return field;
          }).join(',');
      });
      
      // 添加BOM以支持Excel正确显示中文
      const BOM = '\uFEFF';
      return BOM + [headers.join(','), ...rows].join('\n');
  }
  
  // 下载CSV文件
  function downloadCSV(filename) {
      const csvContent = generateCSV();
      
      if (!csvContent) {
          console.warn('【AREX-EXACTOR】没有收集到任何arex-record-id数据！');
          console.log('【AREX-EXACTOR】提示：请先执行一些请求操作，然后再运行 downloadCSV()');
          return;
      }
      
      filename = filename || `arex-record-id-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.csv`;
      
      // 创建Blob对象
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      
      // 创建下载链接
      const link = document.createElement('a');
      const url = URL.createObjectURL(blob);
      
      link.setAttribute('href', url);
      link.setAttribute('download', filename);
      link.style.visibility = 'hidden';
      
      // 触发下载
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      
      // 清理URL对象
      setTimeout(() => URL.revokeObjectURL(url), 100);
      
      console.log(`【AREX-EXACTOR】✅ CSV文件已下载: ${filename}`);
      console.log(`【AREX-EXACTOR】📊 共收集 ${recordData.length} 条唯一记录`);
      console.log(`【AREX-EXACTOR】🔄 已处理 ${seenRequests.size} 个请求（已自动去重 ${seenRequests.size - recordData.length} 条重复记录）`);
  }
  
  // 显示统计信息
  function showStats() {
      console.log('【AREX-EXACTOR】\n📊 arex-record-id 收集统计:');
      console.log(`【AREX-EXACTOR】总记录数: ${recordData.length}`);
      console.log(`【AREX-EXACTOR】已去重请求数: ${seenRequests.size}`);
      
      if (recordData.length > 0) {
          console.log('【AREX-EXACTOR】\n最近5条记录:');
          recordData.slice(-5).forEach((record, index) => {
              console.log(`【AREX-EXACTOR】${index + 1}. [${record.method}] ${record.url}`);
              console.log(`【AREX-EXACTOR】   接口名称: ${record.apiName || '(未提取)'}`);
              console.log(`【AREX-EXACTOR】   arex-record-id: ${record.arexRecordId}`);
          });
          
          // 统计唯一值
          const uniqueIds = new Set(recordData.map(r => r.arexRecordId));
          console.log(`【AREX-EXACTOR】\n唯一arex-record-id数量: ${uniqueIds.size}`);
          
          // 显示去重效果
          const totalRequests = seenRequests.size;
          const savedRequests = totalRequests - recordData.length;
          if (savedRequests > 0) {
              console.log(`【AREX-EXACTOR】去重节省: ${savedRequests} 条重复记录`);
          }
      } else {
          console.log('【AREX-EXACTOR】暂无数据，请先执行一些请求操作');
      }
  }
  
  // 清空数据
  function clearData() {
      const count = recordData.length;
      const seenCount = seenRequests.size;
      recordData.length = 0;
      seenRequests.clear();
      console.log(`【AREX-EXACTOR】已清空 ${count} 条记录（已处理 ${seenCount} 个请求）`);
  }
  
  // 导出为JSON（备用）
  function exportJSON() {
      if (recordData.length === 0) {
          console.warn('【AREX-EXACTOR】没有数据可导出');
          return;
      }
      
      const jsonContent = JSON.stringify(recordData, null, 2);
      const blob = new Blob([jsonContent], { type: 'application/json;charset=utf-8;' });
      const link = document.createElement('a');
      const url = URL.createObjectURL(blob);
      
      const filename = `arex-record-id-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.json`;
      
      link.setAttribute('href', url);
      link.setAttribute('download', filename);
      link.style.visibility = 'hidden';
      
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      
      setTimeout(() => URL.revokeObjectURL(url), 100);
      console.log(`【AREX-EXACTOR】✅ JSON文件已下载: ${filename}`);
  }
  
  // 测试接口名称提取函数（用于调试）
  function testExtractApiName(testUrl) {
      if (!testUrl) {
          console.log('【AREX-EXACTOR】用法: arexRecordExtractor.testExtractApiName("你的URL")');
          console.log('【AREX-EXACTOR】示例:');
          console.log('【AREX-EXACTOR】  arexRecordExtractor.testExtractApiName("http://example.com/api/user/login?id=123")');
          console.log('【AREX-EXACTOR】  arexRecordExtractor.testExtractApiName("/api/user/login")');
          return;
      }
      
      const result = extractApiName(testUrl);
      console.log('【AREX-EXACTOR】测试URL:', testUrl);
      console.log('【AREX-EXACTOR】提取结果:', result);
      console.log('【AREX-EXACTOR】结果类型:', typeof result);
      console.log('【AREX-EXACTOR】结果长度:', result.length);
      return result;
  }

  function closeInterceptor(){
    window.fetch = originalFetch;
    XMLHttpRequest.prototype.open = originalXHROpen;
    XMLHttpRequest.prototype.send = originalXHRSend;
    XMLHttpRequest.prototype.setRequestHeader = originalXHRSetRequestHeader;
    console.log('【AREX-EXACTOR】拦截器已关闭');
  }

  function openInterceptor(){
    window.fetch = originalFetch;
    XMLHttpRequest.prototype.open = originalXHROpen;
    XMLHttpRequest.prototype.send = originalXHRSend;
    XMLHttpRequest.prototype.setRequestHeader = originalXHRSetRequestHeader;
    console.log('【AREX-EXACTOR】拦截器已打开');
  }
  
  // 暴露全局函数
  window.arexRecordExtractor = {
      // 下载CSV
      downloadCSV: downloadCSV,
      // 显示统计
      stats: showStats,
      // 清空数据
      clear: clearData,
      // 导出JSON
      exportJSON: exportJSON,
      // 获取数据
      getData: () => recordData,
      // 从Performance API收集
      collectFromPerformance: collectFromPerformance,
      // 测试接口名称提取
      testExtractApiName: testExtractApiName,
      // 关闭拦截器
      closeInterceptor: closeInterceptor,
      // 打开拦截器
      openInterceptor: openInterceptor,
  };
  
  console.log(`
╔════════════════════════════════════════════════════════════════╗
║     arex-record-id 提取器已启动！                               ║
╚════════════════════════════════════════════════════════════════╝

✅ 拦截器已启用，正在监控所有请求...

📝 使用方法：
 1. 执行请求操作（刷新页面、点击按钮等）
 2. 查看捕获的记录：arexRecordExtractor.stats()
 3. 下载CSV文件：arexRecordExtractor.downloadCSV()
 4. 清空数据：arexRecordExtractor.clear()

🔧 可用命令：
 • arexRecordExtractor.downloadCSV()        - 下载CSV文件
 • arexRecordExtractor.downloadCSV('自定义文件名.csv') - 自定义文件名
 • arexRecordExtractor.stats()               - 显示统计信息
 • arexRecordExtractor.clear()              - 清空收集的数据
 • arexRecordExtractor.exportJSON()         - 导出为JSON格式
 • arexRecordExtractor.getData()            - 获取原始数据数组
 • arexRecordExtractor.testExtractApiName('URL') - 测试接口名称提取

💡 提示：
 - 脚本会自动拦截 fetch 和 XMLHttpRequest 请求
 - 只记录状态码为 200 的请求（自动过滤异常请求）
 - 只记录包含 arex-record-id 响应头的请求
 - 自动去重：相同URL、请求体和响应体的请求只保存一次（其他参数不考虑）
 - CSV文件会自动下载到浏览器默认下载目录

═══════════════════════════════════════════════════════════════════
  `);
  
  // 自动从Performance API收集一次
  setTimeout(collectFromPerformance, 1000);
  
})();
