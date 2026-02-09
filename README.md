# Gutenberg AI Text Replacer - WordPress SEO Content Generator

> Chrome Extension | WordPress Gutenberg Editor | Claude AI Powered | SEO Content Automation

A Chrome extension that uses **Claude AI** to intelligently generate and batch-replace text content in the **WordPress Gutenberg block editor**, boosting content creation efficiency and SEO performance.

## Features

- **Auto-detect Gutenberg Editor** - Automatically identifies WordPress Gutenberg block editor pages (supports WP API, DOM, URL pattern, and Spectra plugin detection)
- **Smart Page Scanning** - One-click scan of all editable text blocks (headings, paragraphs, lists, buttons, etc.)
- **AI Content Generation** - 3-step content generation powered by Claude AI:
  1. Initial content generation based on site info and keywords
  2. SEO optimization pass (keyword density, readability)
  3. Mechanical combination fix (natural language polish)
- **Dynamic Model Selection** - Automatically fetches available Claude models via API, always stay up-to-date
- **Visual Highlighting** - Highlight editable text elements on the page for easy identification
- **Data Persistence** - Auto-save API key, site info, and model selection across sessions
- **Dual Update Path** - Updates content via WordPress Block API first, falls back to DOM manipulation

## Installation

1. Download or clone this repository
2. Open Chrome and navigate to `chrome://extensions/`
3. Enable **Developer mode** (toggle in top-right corner)
4. Click **Load unpacked** and select the project folder
5. Pin the extension in the toolbar for quick access

## Usage

1. Open a WordPress post/page in the **Gutenberg editor**
2. Click the extension icon in Chrome toolbar
3. Click **Scan Text** to detect all editable text blocks
4. Enter your **Claude API Key** and click **Test Connection** to fetch available models
5. Select a Claude model from the dropdown
6. Fill in your **Site Title**, **Description**, and **Keywords**
7. Click **Generate Content and Replace** to start AI-powered content generation

## Supported Block Types

| Block Type | Support |
|---|---|
| Heading (`core/heading`) | Yes |
| Paragraph (`core/paragraph`) | Yes |
| List (`core/list`) | Yes |
| Button (`core/button`) | Yes |
| Quote (`core/quote`) | Yes |
| Column (`core/column`) | Yes |
| Group (`core/group`) | Yes |
| Spectra (UAG) blocks | Yes |

## Tech Stack

- **Chrome Extension** - Manifest V3
- **AI Engine** - Anthropic Claude API (`/v1/messages`, `/v1/models`)
- **Target Platform** - WordPress Gutenberg (Block Editor)
- **Language** - Vanilla JavaScript (no frameworks)

## Project Structure

```
gutenberg-ai-text-replacer/
├── manifest.json          # Chrome extension manifest (MV3)
├── popup/
│   ├── popup.html         # Extension popup UI
│   ├── popup.js           # Popup logic & model management
│   └── popup.css          # Popup styles
├── js/
│   ├── background.js      # Service worker (API proxy, retry logic)
│   └── content.js         # Content script (page scanning, block editing)
├── css/
│   └── content.css        # Content script styles (highlights, badges)
└── icons/
```

## Requirements

- Google Chrome (or Chromium-based browser)
- WordPress site with Gutenberg editor enabled
- Anthropic Claude API key ([Get one here](https://console.anthropic.com/))

## Keywords

`wordpress` `gutenberg` `chrome-extension` `claude-ai` `seo` `content-generator` `ai-writing` `text-replacer` `wordpress-plugin` `anthropic` `block-editor` `seo-optimization` `content-automation` `ai-content` `wordpress-seo`

## License

MIT License

---

**Star this repo if you find it useful!**
