# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

AREX Record ID 提取器 - A Chrome Extension (Manifest V3) that intercepts HTTP requests to extract `arex-record-id` from response headers for AREX testing/recordings.

## Development Workflow

This is a vanilla JavaScript Chrome Extension with no build system:

- **No package.json** - Pure JavaScript, no npm dependencies
- **No build step** - Load directly as unpacked extension
- **Installation**: Open `chrome://extensions/`, enable Developer Mode, click "Load unpacked", select this folder
- **Reload after changes**: Click the refresh icon on the extension card in `chrome://extensions/`

## Architecture

### File Responsibilities

| File | Environment | Purpose |
|------|-------------|---------|
| `background.js` | Service Worker | Data persistence, cross-tab communication, MCP integration, storage management |
| `content.js` | Isolated World | Script injection coordinator, message bridge between isolated and main worlds |
| `inject.js` | Main World | Request interception (fetch/XMLHttpRequest), header extraction, deduplication |
| `popup.js` | Popup | User interface, data export (CSV/JSON), whitelist management |
| `auto.js` | Console | Standalone script for temporary use without installing extension |
| `rules.json` | Declarative Net Request | Modifies response headers to expose `arex-record-id` via `Access-Control-Expose-Headers` |

### Communication Flow

```
Main World (inject.js) ←→ Isolated World (content.js) ←→ Service Worker (background.js) ←→ Popup (popup.js)
         ↓                           ↓
    Custom Events            chrome.runtime.sendMessage
    (__arexMessage)          chrome.tabs.sendMessage
```

1. **content.js → inject.js**: Uses `chrome.scripting.executeScript()` to inject script into main world
2. **inject.js → content.js**: Uses `window.dispatchEvent(new CustomEvent('__arexMessage'))`
3. **content.js → background.js**: Uses `chrome.runtime.sendMessage()`
4. **background.js → content.js**: Uses `chrome.tabs.sendMessage()`
5. **popup.js → background.js**: Uses `chrome.runtime.sendMessage()`

### Key Data Structures

**Record Entry** (stored in `background.js`):
```javascript
{
  id: string,              // Unique identifier
  timestamp: string,       // ISO 8601 format
  url: string,             // Full request URL
  method: string,          // HTTP method (GET, POST, etc.)
  arexRecordId: string,    // Extracted from response headers
  apiName: string,         // Extracted from URL path
  status: number,          // HTTP status code
  statusText: string,      // HTTP status text
  requestSignature: string // For deduplication
}
```

## Key Implementation Details

### Service Worker Keep-Alive

Chrome terminates Service Workers after 30 seconds of inactivity. A heartbeat mechanism runs every 20 seconds (`background.js:60`) to keep the worker alive:

```javascript
// background.js
setInterval(() => {
  chrome.storage.local.get('heartbeat', () => {});
}, 20000);
```

### Deduplication Strategy

Uses request signature (method + URL + status + arex-record-id) stored in a `Set` (`seenRequests`) to avoid duplicate entries. Both `inject.js` (local cache) and `background.js` (master set) perform deduplication.

### Whitelist Filtering

- Supports domain and API name matching
- Regex patterns supported
- When enabled, only matching requests are recorded

### Force Recording Mode

When enabled, records all requests regardless of whether `arex-record-id` header is present. Controlled via popup toggle.

### MCP Integration

Sends extracted record IDs to an external MCP server configured in `cursor/mcp.json`:
- Config path: `cursor/mcp.json`
- Default endpoint: `https://tdify.fat0.qa.nt.ctripcorp.com/mcp/server/...`
- Sends data on "solidify" action in popup

### Data Retention

- Maximum records: 1000 entries
- Retention period: 7 days
- Storage size threshold: 50MB (triggers cleanup)

### Message Actions Reference

Common message actions used across the extension:

| Action | Direction | Description |
|--------|-----------|-------------|
| `newRecord` | inject.js → background.js | New record detected |
| `getRecords` | popup.js → background.js | Retrieve all records |
| `clearData` | popup.js → background.js | Clear all stored data |
| `injectScript` | content.js → background.js | Request script injection |
| `getStatus` | inject.js → content.js | Get interceptor status |
| `updateStatus` | popup.js → content.js | Update interceptor status |
| `updateWhitelist` | popup.js → content.js | Update whitelist rules |
| `solidifyData` | popup.js → background.js | Send data to MCP server |

## Configuration Files

### cursor/mcp.json

MCP server configuration for external data submission:
```json
{
  "mcpServers": {
    "saveRecordId": {
      "url": "https://..."
    }
  }
}
```

### rules.json

Declarative Net Request rules that append `arex-record-id` to `Access-Control-Expose-Headers` on all responses, allowing the header to be read by the injected script.

## Extension Permissions

- `storage` - Local data persistence
- `activeTab` - Access current tab
- `scripting` - Inject scripts into pages
- `tabs` - Cross-tab communication
- `webRequest` - Monitor network requests
- `declarativeNetRequest` - Modify response headers
- `downloads` - Export CSV/JSON files
- `host_permissions: <all_urls>` - Works on all websites
