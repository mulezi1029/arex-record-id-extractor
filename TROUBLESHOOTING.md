# AREX Record ID 提取器 - 问题排查与解决方案

本文档记录在开发和部署 Chrome 扩展过程中遇到的问题及其解决方案。

---

## 问题一：CORS 预检请求被拦截

### 现象
开启扩展后，原本正常的跨域请求报 CORS 错误，无法获取响应：
```
Access to fetch at 'https://api.example.com/...' from origin '...' has been blocked by CORS policy
```

### 原因分析
`inject.js` 在 JavaScript 层通过重写 `fetch` 和 `XMLHttpRequest` 自动给所有请求添加了自定义请求头 `arex-force-record`：

```javascript
// inject.js 中的问题代码
headersObj['arex-force-record'] = 'true';
```

根据 CORS 规范，一旦请求包含**自定义请求头**，浏览器就会发送 OPTIONS 预检请求。如果服务器未响应：
```
Access-Control-Allow-Headers: arex-force-record
```
浏览器会阻止该请求。

### 解决方案

使用 **Declarative Net Request (DNR)** API 替代 JavaScript 层添加请求头：

**1. 在 `rules.json` 中添加规则：**
```json
{
  "id": 2,
  "priority": 1,
  "action": {
    "type": "modifyHeaders",
    "requestHeaders": [
      {
        "header": "arex-force-record",
        "operation": "set",
        "value": "true"
      }
    ]
  },
  "condition": {
    "urlFilter": "*",
    "resourceTypes": ["xmlhttprequest"]
  }
}
```

**2. 移除 `inject.js` 中的手动添加逻辑：**
```javascript
// 修改前（会导致 CORS 问题）
const mergedOptions = { ...options };
if (!mergedOptions.headers) {
  mergedOptions.headers = {};
}
mergedOptions.headers['arex-force-record'] = 'true';
return originalFetch.apply(this, [url, mergedOptions]);

// 修改后（避免 CORS 问题）
// 注意：arex-force-record 请求头由 Declarative Net Request 规则自动添加
// 不在 JS 层添加，避免触发 CORS 预检请求
return originalFetch.apply(this, args);
```

**DNR 的优势：**
- 在浏览器网络层添加头，不触发 JavaScript CORS 检查
- 不需要服务器额外配置 CORS 头
- 性能更好，不占用 JavaScript 执行时间

---

## 问题二：DNR 规则修改后不生效

### 现象
修改 `rules.json` 后，请求头中仍然没有 `arex-force-record`。

### 原因分析
Chrome 扩展的 Declarative Net Request 规则在文件修改后**不会自动热更新**，必须重新加载扩展才能生效。

### 解决方案

**重新加载扩展：**
1. 访问 `chrome://extensions/`
2. 找到 AREX Record ID 提取器扩展
3. 点击刷新按钮（🔄）
4. 或禁用再启用扩展

**验证规则是否生效：**
```javascript
// 在 Service Worker 控制台执行
chrome.declarativeNetRequest.getDynamicRules().then(rules => {
  console.log('动态规则:', rules);
});
chrome.declarativeNetRequest.getEnabledRulesets().then(sets => {
  console.log('启用的规则集:', sets);
});
```

---

## 问题三：特定应用（NFES）无法捕获数据

### 现象
- 普通网站能正常捕获数据
- 特定 NFES 应用的数据无法捕获，popup 显示为空
- 控制台确认响应头中有 `arex-record-id`
- `window.__arexInjected` 为 `true`，但 `window.fetch` 显示为 `[native code]`

### 原因分析

**缓存引用问题**

NFES Model 等前端框架在页面加载早期就**缓存了 `window.fetch` 的引用**：

```javascript
// NFES Model 早期执行（在 inject.js 之前）
const nativeFetch = window.fetch;  // 保存原始 fetch 引用

function request(url, options) {
  // 使用缓存的引用，不经过 window.fetch
  return nativeFetch(url, options);
}
```

虽然 `inject.js` 重写了 `window.fetch`：
```javascript
const originalFetch = window.fetch;
window.fetch = function(...args) { /* 拦截逻辑 */ };
```

但 NFES 使用的是它自己保存的**原始引用**，完全绕过了重写后的函数。

**注入时机问题**

原来的注入方式是通过 `content.js` 动态注入：
```javascript
// content.js 动态注入
chrome.scripting.executeScript({
  target: { tabId: sender.tab.id },
  files: ['inject.js'],
  world: 'MAIN'
});
```

这种方式注入时机较晚，可能在 NFES 初始化之后。

### 解决方案

**静态注入，确保最先执行**

修改 `manifest.json`，将 `inject.js` 作为静态 `content_script` 注入：

```json
{
  "content_scripts": [
    {
      "matches": ["<all_urls>"],
      "js": ["inject.js"],
      "run_at": "document_start",
      "world": "MAIN"
    },
    {
      "matches": ["<all_urls>"],
      "js": ["content.js"],
      "run_at": "document_start",
      "world": "ISOLATED"
    }
  ]
}
```

**关键点：**
- `run_at: "document_start"` - 在页面任何脚本执行前注入
- `world: "MAIN"` - 在主世界执行，可以直接拦截页面请求
- `inject.js` 放在 `content.js` 之前，确保优先加载

**验证方法：**
```javascript
// 在页面控制台执行
console.log('fetch 被重写:', window.fetch.toString().includes('【AREX-EXACTOR】'));
// 应该返回 true
```

---

## 扩展架构说明

### 文件职责

| 文件 | 环境 | 职责 |
|------|------|------|
| `inject.js` | MAIN world | 拦截 fetch/XHR，提取 arex-record-id |
| `content.js` | ISOLATED world | 消息桥接，脚本注入协调 |
| `background.js` | Service Worker | 数据存储，跨标签通信 |
| `popup.js` | Popup | 用户界面，数据展示导出 |
| `rules.json` | DNR | 修改请求/响应头 |

### 通信流程

```
Main World (inject.js)
    ↕  CustomEvent (__arexMessage)
Isolated World (content.js)
    ↕  chrome.runtime.sendMessage
Service Worker (background.js)
    ↕  chrome.storage.local
Popup (popup.js)
```

---

## 调试技巧

### 1. 检查 inject.js 注入状态
```javascript
// 页面控制台
console.log('__arexInjected:', window.__arexInjected);
console.log('fetch 被重写:', window.fetch !== window.originalFetch);
```

### 2. 监听消息传递
```javascript
// 页面控制台
window.addEventListener('__arexMessage', (e) => {
  console.log('【消息发送】', e.detail);
});
```

### 3. 查看存储数据
```javascript
// Service Worker 控制台
chrome.storage.local.get(['recordData'], (result) => {
  console.log('记录数:', result.recordData?.length || 0);
  console.log('最新记录:', result.recordData?.slice(-3));
});
```

### 4. 检查 DNR 规则
```javascript
// Service Worker 控制台
chrome.declarativeNetRequest.getMatchedRules({}).then(result => {
  console.log('匹配的规则:', result);
});
```

---

## 注意事项

1. **修改 manifest.json 后必须重新加载扩展**
2. **修改 rules.json 后必须重新加载扩展**
3. **修改 JS 文件后刷新页面即可生效（无需重新加载扩展）**
4. **跨域请求依赖 DNR，同域请求依赖 inject.js 拦截**
5. **如果页面使用 iframe，可能需要额外的 content_scripts 配置**
