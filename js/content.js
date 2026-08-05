class GutenbergTextReplacer {
    constructor() {
        this.isGutenbergPage = false;
        this.editorType = null; // 'gutenberg' | 'elementor' | null
        this.textBlocks = [];
        this.replacementRules = [];
        this.init();
    }

    init() {
        this.detectEditor();

        // 延迟再次检测（给Spectra/Elementor等更多加载时间）
        setTimeout(() => this.detectEditor(), 2000);
        setTimeout(() => this.detectEditor(), 5000);

        this.setupMessageListener();
    }

    detectEditor() {
        // Elementor 编辑器优先检测（其 URL 同样是 post.php，必须先于古腾堡判断）
        const isElementor = !!(
            window.location.href.includes('action=elementor') ||
            document.getElementById('elementor-editor-wrapper') ||
            document.getElementById('elementor-preview-iframe') ||
            (document.body && document.body.classList.contains('elementor-editor-active'))
        );

        if (isElementor) {
            this.editorType = 'elementor';
            this.isGutenbergPage = true; // 兼容旧字段：表示"检测到受支持的编辑器"
            return this.editorType;
        }

        const isGutenberg = !!(
            (window.wp && window.wp.data && window.wp.data.select) ||
            document.querySelector('.block-editor') ||
            document.querySelector('.wp-block-post-content') ||
            document.querySelector('[data-type]') ||
            document.querySelector('.edit-post-layout') ||
            document.querySelector('.interface-skeleton') ||
            document.querySelector('.editor-styles-wrapper') ||
            document.querySelector('.uagb-block') ||
            document.querySelector('[class*="wp-block"]') ||
            (window.location.href.includes('post.php') || window.location.href.includes('post-new.php')) &&
            !document.querySelector('#postdivrich')
        );

        this.editorType = isGutenberg ? 'gutenberg' : null;
        this.isGutenbergPage = isGutenberg;
        return this.editorType;
    }

    async scanForBlocks() {
        this.textBlocks = [];

        if (!this.editorType) {
            this.detectEditor();
        }

        if (this.editorType === 'elementor') {
            await this.scanElementorBlocks();
            return this.textBlocks;
        }

        if (!this.isGutenbergPage) {
            return this.textBlocks;
        }

        try {
            if (window.wp && window.wp.data && window.wp.data.select) {
                const blocks = window.wp.data.select('core/block-editor').getBlocks();
                this.textBlocks = this.extractTextBlocks(blocks);
            } else {
                this.scanGutenbergDOM();
            }
        } catch (error) {
            console.warn('扫描古腾堡块失败，使用备用方案:', error);
            this.scanGutenbergDOM();
        }

        return this.textBlocks;
    }

    // ========== Elementor 支持 ==========

    // 与 MAIN world 桥接脚本 (js/elementor-main.js) 通信
    callElementorBridge(action, payload, timeoutMs = 8000) {
        return new Promise((resolve) => {
            const requestId = 'gtr-' + Date.now() + '-' + Math.random().toString(36).slice(2);

            const timer = setTimeout(() => {
                window.removeEventListener('GTR_BRIDGE_RESPONSE', onResponse);
                resolve(null);
            }, timeoutMs);

            const onResponse = (event) => {
                let data;
                try {
                    data = JSON.parse(event.detail);
                } catch (e) {
                    return;
                }
                if (!data || data.id !== requestId) return;
                clearTimeout(timer);
                window.removeEventListener('GTR_BRIDGE_RESPONSE', onResponse);
                resolve(data.result);
            };

            window.addEventListener('GTR_BRIDGE_RESPONSE', onResponse);
            window.dispatchEvent(new CustomEvent('GTR_BRIDGE_REQUEST', {
                detail: JSON.stringify({ id: requestId, action: action, payload: payload || {} })
            }));
        });
    }

    async scanElementorBlocks() {
        const result = await this.callElementorBridge('scan');

        if (result && result.success && Array.isArray(result.items)) {
            result.items.forEach(item => {
                const repeaterSuffix = item.repeater ? `::${item.repeater.key}::${item.repeater.index}` : '';
                this.textBlocks.push({
                    name: 'elementor/' + item.widgetType,
                    clientId: `${item.elementId}::${item.settingKey}${repeaterSuffix}`,
                    attributes: { content: item.text },
                    isElementorBlock: true,
                    elementorMeta: {
                        elementId: item.elementId,
                        settingKey: item.settingKey,
                        repeater: item.repeater || null
                    }
                });
            });
            return;
        }

        // 桥接不可用（旧版 Chrome / Elementor 未加载）时回退到预览 iframe 的 DOM 扫描
        console.warn('Elementor 桥接扫描失败，回退到 DOM 扫描:', result && result.error);
        this.scanElementorDOM();
    }

    scanElementorDOM() {
        const doc = this.getElementorPreviewDocument();
        if (!doc) return;

        const selector = [
            '.elementor-widget-heading .elementor-heading-title',
            '.elementor-widget-text-editor .elementor-widget-container',
            '.elementor-widget-button .elementor-button-text',
            '.elementor-widget-icon-box .elementor-icon-box-title',
            '.elementor-widget-icon-box .elementor-icon-box-description',
            '.elementor-widget-image-box .elementor-image-box-title',
            '.elementor-widget-image-box .elementor-image-box-description',
            '.elementor-widget-icon-list .elementor-icon-list-text',
            '.elementor-widget-testimonial .elementor-testimonial-content',
            '.elementor-widget-blockquote .elementor-blockquote__content'
        ].join(', ');

        doc.querySelectorAll(selector).forEach(element => {
            const text = element.textContent.trim();
            if (text.length > 2 && text.length < 500) {
                const widgetEl = element.closest('[data-widget_type]') || element.closest('[data-id]');
                const widgetType = widgetEl ?
                    (widgetEl.getAttribute('data-widget_type') || 'unknown').split('.')[0] : 'unknown';

                this.textBlocks.push({
                    name: 'elementor/' + widgetType,
                    clientId: 'elementor-dom-' + Math.random().toString(36).slice(2),
                    attributes: { content: text },
                    element: element,
                    isDOMBlock: true,
                    isElementorBlock: true,
                    elementorMeta: widgetEl ? { elementId: widgetEl.getAttribute('data-id') } : null
                });
            }
        });
    }

    getElementorPreviewDocument() {
        const iframe = document.getElementById('elementor-preview-iframe');
        if (!iframe) return null;
        try {
            return iframe.contentDocument || (iframe.contentWindow && iframe.contentWindow.document) || null;
        } catch (error) {
            // 跨域 iframe 无法访问
            return null;
        }
    }

    async updateElementorBlock(block, newText) {
        if (!block.elementorMeta || !block.elementorMeta.settingKey) return false;

        const result = await this.callElementorBridge('update', {
            meta: block.elementorMeta,
            value: newText
        });

        if (!result || !result.success) {
            console.warn('Elementor 更新失败:', result && result.error);
            return false;
        }
        return true;
    }

    // ========== 古腾堡支持 ==========

    extractTextBlocks(blocks) {
        const textBlocks = [];

        const textBlockTypes = [
            'core/paragraph',
            'core/heading',
            'core/list',
            'core/quote',
            'core/verse',
            'core/preformatted'
        ];

        const processBlocks = (blockList) => {
            blockList.forEach(block => {
                if (textBlockTypes.includes(block.name) && this.getBlockTextContent(block).trim()) {
                    textBlocks.push(block);
                }
                if (block.innerBlocks && block.innerBlocks.length > 0) {
                    processBlocks(block.innerBlocks);
                }
            });
        };

        processBlocks(blocks);
        return textBlocks;
    }

    getBlockTextContent(block) {
        if (!block.attributes) return '';

        switch (block.name) {
            case 'core/paragraph':
            case 'core/heading':
            case 'core/verse':
            case 'core/preformatted':
                return block.attributes.content || '';
            case 'core/quote':
                return block.attributes.value || '';
            case 'core/list':
                return block.attributes.values || '';
            default:
                return block.attributes.content || block.attributes.value || '';
        }
    }

    scanGutenbergDOM() {
        // 合并所有选择器为一次查询以提升性能
        const combinedSelector = [
            // 标准古腾堡块
            '[data-type="core/paragraph"] p',
            '[data-type="core/heading"] h1', '[data-type="core/heading"] h2', '[data-type="core/heading"] h3',
            '[data-type="core/heading"] h4', '[data-type="core/heading"] h5', '[data-type="core/heading"] h6',
            '[data-type="core/list"] li',
            '[data-type="core/quote"] p',
            '.wp-block-paragraph',
            '.wp-block-heading',
            '.wp-block-list li',
            '.wp-block-quote p',
            // Spectra (UAGB) 块
            '.uagb-block p',
            '.uagb-block h1', '.uagb-block h2', '.uagb-block h3', '.uagb-block h4', '.uagb-block h5', '.uagb-block h6',
            '.wp-block-uagb-advanced-heading',
            '.wp-block-uagb-info-box .uagb-ifb-title',
            '.wp-block-uagb-info-box .uagb-ifb-desc',
            '.wp-block-uagb-call-to-action .uagb-cta-title',
            '.wp-block-uagb-call-to-action .uagb-cta-text',
            // UAGB Counter 块
            '.wp-block-uagb-counter .uagb-counter__title',
            // 按钮
            '.uagb-buttons-repeater .uagb-button__link',
            '.wp-block-button .wp-block-button__link',
            '.wp-block-uagb-buttons .uagb-button__link',
            // Testimonial
            '.uagb-tm__desc',
            '.uagb-tm__author-name',
            // 通用块选择器
            '[class*="wp-block-"] p',
            '[class*="wp-block-"] h1', '[class*="wp-block-"] h2', '[class*="wp-block-"] h3',
            '[class*="wp-block-"] h4', '[class*="wp-block-"] h5', '[class*="wp-block-"] h6',
            '[class*="wp-block-"] span',
            '[class*="wp-block-"] a',
            // 通用UAGB选择器
            '[class*="uagb-"] span',
            '[class*="uagb-"] a',
            '[class*="uagb-"] p',
            '[class*="uagb-"] h1', '[class*="uagb-"] h2', '[class*="uagb-"] h3',
            '[class*="uagb-"] h4', '[class*="uagb-"] h5', '[class*="uagb-"] h6',
            // 编辑器通用
            '.editor-styles-wrapper p',
            '.editor-styles-wrapper h1', '.editor-styles-wrapper h2', '.editor-styles-wrapper h3',
            '.editor-styles-wrapper h4', '.editor-styles-wrapper h5', '.editor-styles-wrapper h6',
            '.editor-styles-wrapper span',
            '.editor-styles-wrapper a'
        ].join(', ');

        const processedElements = new Set();
        const elements = document.querySelectorAll(combinedSelector);

        elements.forEach(element => {
            if (processedElements.has(element)) return;
            processedElements.add(element);

            const text = element.textContent.trim();
            if (text.length > 2 && text.length < 500) {
                const blockElement = element.closest('[data-type]') || element.closest('[class*="wp-block-"]');
                let blockType = 'unknown';

                if (blockElement) {
                    blockType = blockElement.getAttribute('data-type') ||
                               (blockElement.className.match(/wp-block-[\w-]+/) || ['unknown'])[0];
                } else if (element.className.includes('uagb-')) {
                    blockType = (element.className.match(/uagb-[\w-]+/) || ['uagb-block'])[0];
                }

                const mockBlock = {
                    name: blockType,
                    clientId: blockElement ?
                             (blockElement.getAttribute('data-block') || 'dom-' + Date.now() + Math.random()) :
                             'dom-fallback-' + Math.random(),
                    attributes: { content: text },
                    element: element,
                    isDOMBlock: true
                };

                this.textBlocks.push(mockBlock);
            }
        });

        this.scanSpecificCounterBlocks();
    }

    scanSpecificCounterBlocks() {
        const specificCounters = [
            { containerClass: 'uagb-block-e9dc0748', title: 'Offices', identifier: 'counter-offices' },
            { containerClass: 'uagb-block-f2816807', title: 'Employees', identifier: 'counter-employees' },
            { containerClass: 'uagb-block-cfb0b899', title: 'Clients', identifier: 'counter-clients' },
            { containerClass: 'uagb-block-3b56793a', title: 'Countries', identifier: 'counter-countries' }
        ];

        specificCounters.forEach(counter => {
            const container = document.querySelector(`.${counter.containerClass}`);
            if (!container) return;

            // 数字元素
            const numberElement = container.querySelector('.uagb-counter-block-number');
            if (numberElement) {
                this.addCounterBlock(numberElement, counter, 'number', 'uagb/counter-number');
            }

            // 后缀元素
            const suffixElement = container.querySelector('.uagb-counter-block-suffix');
            if (suffixElement) {
                this.addCounterBlock(suffixElement, counter, 'suffix', 'uagb/counter-suffix');
            }

            // 标题元素
            const titleElement = container.querySelector('.uagb-counter__title');
            if (titleElement) {
                this.addCounterBlock(titleElement, counter, 'title', 'uagb/counter-title');
            }
        });
    }

    addCounterBlock(element, counter, type, blockName) {
        const identifier = `${counter.identifier}-${type}`;
        const exists = this.textBlocks.some(block => block.counterIdentifier === identifier);
        if (exists) return;

        this.textBlocks.push({
            name: blockName,
            clientId: `counter-${type}-${counter.containerClass}`,
            attributes: {
                content: element.textContent.trim(),
                counterType: type,
                originalTitle: counter.title
            },
            element: element,
            isDOMBlock: true,
            isCounterBlock: true,
            counterIdentifier: identifier
        });
    }

    shouldSkipElement(element) {
        const skipSelectors = [
            'nav', 'header', 'footer', 'aside',
            '.menu', '.navigation', '.nav',
            '.header', '.footer', '.sidebar',
            'script', 'style', 'noscript',
            '[role="navigation"]'
        ];

        return skipSelectors.some(selector => {
            return element.closest(selector) || element.matches(selector);
        });
    }

    async highlightBlocks() {
        await this.scanForBlocks();

        if (this.editorType === 'elementor') {
            this.highlightElementorBlocks();
            return;
        }

        this.textBlocks.forEach((block, index) => {
            let targetElement;

            if (block.isDOMBlock && block.element) {
                targetElement = block.element;
            } else {
                targetElement = document.querySelector(`[data-block="${block.clientId}"]`);
                if (!targetElement) {
                    const blockElements = document.querySelectorAll('[data-type]');
                    for (let el of blockElements) {
                        if (el.getAttribute('data-block') === block.clientId ||
                            el.querySelector(`[data-block="${block.clientId}"]`)) {
                            targetElement = el;
                            break;
                        }
                    }
                }
            }

            if (targetElement) {
                targetElement.classList.add('gutenberg-text-replacer-highlight');
                targetElement.setAttribute('data-replacer-index', index);

                const badge = document.createElement('div');
                badge.className = 'gutenberg-text-replacer-badge';
                badge.textContent = index + 1;

                const rect = targetElement.getBoundingClientRect();
                badge.style.position = 'fixed';
                badge.style.top = (rect.top + window.scrollY - 10) + 'px';
                badge.style.left = (rect.left + window.scrollX - 10) + 'px';

                document.body.appendChild(badge);
            }
        });
    }

    highlightElementorBlocks() {
        const doc = this.getElementorPreviewDocument();
        if (!doc) return;

        this.ensureElementorHighlightStyles(doc);

        const badgedElements = new Set();
        this.textBlocks.forEach((block, index) => {
            let targetElement = null;

            if (block.element) {
                targetElement = block.element;
            } else if (block.elementorMeta && block.elementorMeta.elementId) {
                targetElement = doc.querySelector(`[data-id="${block.elementorMeta.elementId}"]`);
            }

            if (!targetElement) return;

            targetElement.classList.add('gutenberg-text-replacer-highlight');
            targetElement.setAttribute('data-replacer-index', index);

            // 一个 widget 可能包含多个文字设置项，元素只加一个角标
            if (badgedElements.has(targetElement)) return;
            badgedElements.add(targetElement);

            const badge = doc.createElement('div');
            badge.className = 'gutenberg-text-replacer-badge';
            badge.textContent = index + 1;

            const rect = targetElement.getBoundingClientRect();
            const win = doc.defaultView;
            badge.style.position = 'absolute';
            badge.style.top = (rect.top + win.scrollY - 10) + 'px';
            badge.style.left = (rect.left + win.scrollX - 10) + 'px';

            doc.body.appendChild(badge);
        });
    }

    // content.css 不会注入到预览 iframe，高亮样式需手动注入
    ensureElementorHighlightStyles(doc) {
        if (doc.getElementById('gutenberg-text-replacer-styles')) return;

        const style = doc.createElement('style');
        style.id = 'gutenberg-text-replacer-styles';
        style.textContent = `
            .gutenberg-text-replacer-highlight {
                outline: 2px solid #0073aa !important;
                outline-offset: 2px !important;
                background-color: rgba(0, 115, 170, 0.1) !important;
            }
            .gutenberg-text-replacer-badge {
                position: absolute;
                background: #0073aa;
                color: #fff;
                border-radius: 50%;
                width: 24px;
                height: 24px;
                font-size: 12px;
                display: flex;
                align-items: center;
                justify-content: center;
                z-index: 99999;
                font-family: -apple-system, BlinkMacSystemFont, sans-serif;
                font-weight: 600;
                box-shadow: 0 2px 8px rgba(0,0,0,0.3);
            }
        `;
        (doc.head || doc.documentElement).appendChild(style);
    }

    removeHighlights() {
        const docs = [document];
        const previewDoc = this.getElementorPreviewDocument();
        if (previewDoc) docs.push(previewDoc);

        docs.forEach(doc => {
            doc.querySelectorAll('.gutenberg-text-replacer-highlight').forEach(element => {
                element.classList.remove('gutenberg-text-replacer-highlight');
                element.removeAttribute('data-replacer-index');
            });
            doc.querySelectorAll('.gutenberg-text-replacer-badge').forEach(badge => {
                badge.remove();
            });
        });
    }

    async replaceText(rules) {
        if (!Array.isArray(rules)) return 0;

        this.replacementRules = rules;
        let totalReplacements = 0;

        await this.scanForBlocks();

        for (const block of this.textBlocks) {
            let currentText = this.getBlockTextContent(block);
            let hasChanges = false;

            rules.forEach(rule => {
                if (rule.oldText && rule.newText) {
                    const regex = new RegExp(rule.oldText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g');
                    if (regex.test(currentText)) {
                        currentText = currentText.replace(regex, rule.newText);
                        hasChanges = true;
                        totalReplacements++;
                    }
                }
            });

            if (hasChanges) {
                await this.updateBlockContent(block, currentText);
            }
        }

        return totalReplacements;
    }

    async updateBlockContent(block, newText) {
        try {
            if (block.isDOMBlock) {
                return this.updateDOMBlock(block, newText);
            } else if (block.isElementorBlock) {
                return await this.updateElementorBlock(block, newText);
            } else {
                return this.updateGutenbergBlock(block, newText);
            }
        } catch (error) {
            console.error('更新块内容失败:', error);
            return false;
        }
    }

    updateGutenbergBlock(block, newText) {
        try {
            if (!window.wp || !window.wp.data) {
                throw new Error('WordPress API 不可用');
            }

            const { dispatch } = window.wp.data;
            const blockEditor = dispatch('core/block-editor');

            if (!blockEditor || !blockEditor.updateBlockAttributes) {
                throw new Error('块编辑器API不可用');
            }

            let attributes = {};

            switch (block.name) {
                case 'core/paragraph':
                case 'core/heading':
                case 'core/verse':
                case 'core/preformatted':
                    attributes.content = newText;
                    break;
                case 'core/quote':
                    attributes.value = newText;
                    break;
                case 'core/list':
                    attributes.values = newText;
                    break;
                default:
                    attributes.content = newText;
            }

            blockEditor.updateBlockAttributes(block.clientId, attributes);
            return true;

        } catch (error) {
            console.warn('古腾堡API更新失败:', error);
            return false;
        }
    }

    updateDOMBlock(block, newText) {
        try {
            if (block.element) {
                // 使用textContent防止XSS注入
                block.element.textContent = newText;

                // 触发DOM事件
                this.triggerDOMEvents(block.element);

                return true;
            }
            return false;
        } catch (error) {
            console.warn('DOM块更新失败:', error);
            return false;
        }
    }

    triggerDOMEvents(element) {
        const events = ['input', 'change', 'blur', 'keyup'];

        events.forEach(eventType => {
            try {
                const event = new Event(eventType, {
                    bubbles: true,
                    cancelable: true
                });
                element.dispatchEvent(event);
            } catch (e) {
                // 事件触发失败可静默忽略
            }
        });
    }

    async smartReplace(siteTitle, siteDescription, keywords, apiKey, claudeModel) {
        await this.scanForBlocks();

        if (this.textBlocks.length === 0) {
            return { success: false, error: '未找到可编辑的文字块' };
        }

        try {
            const replacements = await this.generateContent(
                this.textBlocks,
                siteTitle,
                siteDescription,
                keywords,
                apiKey,
                claudeModel
            );

            let totalReplacements = 0;
            for (let index = 0; index < replacements.length; index++) {
                const newText = replacements[index];
                if (newText && this.textBlocks[index]) {
                    const success = await this.updateBlockContent(this.textBlocks[index], newText);
                    if (success) totalReplacements++;
                }
            }

            if (this.editorType === 'gutenberg') {
                this.triggerGutenbergSaveState();
            }

            return { success: true, replacements: totalReplacements, total: this.textBlocks.length };
        } catch (error) {
            return { success: false, error: error.message };
        }
    }

    triggerGutenbergSaveState() {
        try {
            if (window.wp && window.wp.data && window.wp.data.dispatch) {
                const coreEditor = window.wp.data.dispatch('core/editor');
                if (coreEditor && coreEditor.editPost) {
                    coreEditor.editPost({ status: 'draft' });

                    const coreEditorSelect = window.wp.data.select('core/editor');
                    if (coreEditorSelect && coreEditorSelect.isEditedPostDirty && !coreEditorSelect.isEditedPostDirty()) {
                        coreEditor.editPost({ title: coreEditorSelect.getEditedPostAttribute('title') });
                    }
                }
            }
        } catch (error) {
            console.warn('触发保存状态失败:', error);
        }
    }

    // --- 内容生成辅助函数（从 generateContent 拆分出） ---

    // 按块类型给出长度约束，防止按钮/计数器标题被写成长文
    getBlockLengthRule(block) {
        const name = block.name || '';
        const typeName = this.getBlockTypeDisplayName(name);

        if (/button|按钮/i.test(name) || /按钮/.test(typeName) ||
            (block.elementorMeta && /button/i.test(block.elementorMeta.settingKey || ''))) {
            return '按钮文字，2-8个字，简短有行动力';
        }
        if (/counter|计数器/i.test(name)) {
            return '计数器标签，最多10个字';
        }
        if (block.elementorMeta && /(prefix|suffix)$/i.test(block.elementorMeta.settingKey || '')) {
            return '前缀/后缀，保持与原文相近的长度';
        }
        if (/heading|标题/i.test(name) || /标题/.test(typeName) ||
            (block.elementorMeta && /(title|heading)/i.test(block.elementorMeta.settingKey || ''))) {
            return '标题，10-30个字，自然融入关键词';
        }
        if (/text-editor|paragraph|editor|description/i.test(name) ||
            (block.elementorMeta && /(editor|description|content)/i.test(block.elementorMeta.settingKey || ''))) {
            return '正文段落，100-200个字，信息详实';
        }
        return '与原文长度相近';
    }

    buildInitialPrompt(blocks, siteTitle, siteDescription, keywordArray, chunkTarget, strict) {
        const strictWarning = strict ?
            `\n⚠️ 上次输出的块数量不正确。这次必须严格输出 ${blocks.length} 个内容块，用 ||| 分隔，一个都不能多、不能少、不能合并。\n` : '';

        return `你是一个专业的SEO内容创作专家。请为WordPress网站重写以下 ${blocks.length} 个页面文字块。

网站信息：
- 网站标题：${siteTitle}
- 业务描述：${siteDescription}
- 核心关键词：${keywordArray.join(', ')}
${strictWarning}
原文字块（仅用于理解每个位置的用途，禁止照抄进输出）：
${blocks.map((block, i) => {
    const content = this.getBlockTextContent(block);
    const blockTypeName = this.getBlockTypeDisplayName(block.name);
    const lengthRule = this.getBlockLengthRule(block);
    return `${i + 1}. [${blockTypeName} | ${lengthRule}] ${content}`;
}).join('\n')}

硬性规则（必须全部遵守）：
1. **完全覆盖**：你输出的内容将直接替换原文。禁止保留原文、禁止翻译原文、禁止"原文+新内容"拼接。原文是英文的也要输出全新的内容。
2. **输出语言**：与核心关键词语言一致（关键词是中文就全部输出中文）。
3. **数量对齐**：必须正好输出 ${blocks.length} 个内容块，每块之间只用 ||| 分隔，顺序与原文字块一一对应。不要加序号、不要加解释、不要加空块。
4. **长度约束**：严格按每个块标注的长度要求输出，按钮就是短短几个字，不要写成句子。
5. **关键词布局**：核心关键词"${keywordArray[0]}"自然分布在标题和段落中（本组合计出现约${Math.max(3, Math.ceil(blocks.length / 3))}次），按钮等短文字不强求。避免"XX行业${keywordArray[0]}"这种生硬的机械组合，要写成"${keywordArray[0]}解决方案"“专业的${keywordArray[0]}服务"这类自然表达。
6. **内容质量**：段落合计约${chunkTarget}字，内容专业、具体、可信，与业务描述高度相关，不要空洞套话。

直接输出 ${blocks.length} 个内容块，用 ||| 分隔：`;
    }

    buildOptimizePrompt(parts, blocks, siteTitle, siteDescription, keywordArray) {
        return `你是一个专业的SEO优化专家。请对以下 ${parts.length} 个内容块做最终优化。

网站核心信息：
- 网站标题：${siteTitle}
- 业务描述：${siteDescription}
- 核心关键词：${keywordArray.join(', ')}

当前内容块（[]内是该块的类型与长度要求）：
${parts.map((part, i) => {
    const block = blocks && blocks[i];
    const hint = block ? `[${this.getBlockTypeDisplayName(block.name)} | ${this.getBlockLengthRule(block)}] ` : '';
    return `内容块${i + 1}: ${hint}${part}`;
}).join('\n\n')}

优化要求：
1. **关键词**：核心关键词"${keywordArray[0]}"分布自然，标题和长段落尽量包含，短文字（按钮等）不强求；避免堆砌。
2. **修复机械组合**：把"XX行业${keywordArray[0]}"“XX领域${keywordArray[0]}"这类生硬拼接改为自然表达（如"${keywordArray[0]}解决方案"“专业的${keywordArray[0]}服务"）。
3. **内容过滤**：出现培训、学院、报告、课程、教育、学习等词时，替换为服务、解决方案、专业、定制、优化等商业化词汇。
4. **长度**：严格遵守每个块标注的长度要求，不要把短文字改长。
5. **格式**：必须保持 ${parts.length} 个内容块，顺序不变，每块之间只用 ||| 分隔，不要加序号或解释。

直接输出优化后的 ${parts.length} 个内容块，用 ||| 分隔：`;
    }

    parseAIResponse(content) {
        // 清理内容：移除解释文字
        const cleanLines = content.split('\n').filter(line => {
            const trimmed = line.trim();
            if (trimmed.includes('开始生成') ||
                trimmed.includes('每个元素') ||
                trimmed.includes('分割符') ||
                trimmed.includes('以下是') ||
                trimmed.includes('为您生成') ||
                trimmed.includes('优化后')) {
                return false;
            }
            return true;
        });

        const cleaned = cleanLines.join('\n');

        // 分割并清理每一块
        return cleaned.split('|||').map(text => {
            let part = text.trim();
            // 移除序号
            part = part.replace(/^[\d]+[\.\、\)\]\：\:]\s*/, '');
            // 移除markdown标记
            part = part.replace(/^[\*\-\+]\s+/, '');
            // 移除引号
            part = part.replace(/^["'`]|["'`]$/g, '');
            return part.trim();
        }).filter(text => text.length > 0); // 按钮等超短文本也是合法块，只过滤空块
    }

    applyBlacklist(parts) {
        const replacements = {
            '培训': '服务',
            '学院': '中心',
            '报告': '方案',
            '课程': '项目',
            '教育': '专业',
            '学习': '了解',
            '教学': '指导',
            '授课': '咨询'
        };

        return parts.map(part => {
            let cleaned = part;
            Object.entries(replacements).forEach(([word, replacement]) => {
                if (cleaned.includes(word)) {
                    cleaned = cleaned.replace(new RegExp(word, 'g'), replacement);
                }
            });
            return cleaned;
        });
    }

    async callAPI(apiKey, prompt, claudeModel) {
        try {
            const response = await chrome.runtime.sendMessage({
                action: 'callClaudeAPI',
                apiKey: apiKey,
                prompt: prompt,
                model: claudeModel
            });
            return response;
        } catch (error) {
            if (error.message.includes('Extension context invalidated')) {
                throw new Error('插件需要重新加载，请刷新页面后重试');
            }
            throw error;
        }
    }

    sendProgress(step, total, message) {
        try {
            chrome.runtime.sendMessage({
                action: 'progressUpdate',
                step: step,
                totalSteps: total,
                message: message
            });
        } catch (e) {
            // 静默忽略
        }
    }

    // 单批生成：数量不匹配返回 null（由调用方决定重试或跳过），API 错误直接抛出
    async generateChunk(chunk, siteTitle, siteDescription, keywordArray, chunkTarget, apiKey, claudeModel, strict) {
        const prompt = this.buildInitialPrompt(chunk, siteTitle, siteDescription, keywordArray, chunkTarget, strict);
        const response = await this.callAPI(apiKey, prompt, claudeModel);

        if (!response || !response.success) {
            throw new Error(`API调用失败: ${response?.error || '未知错误'}`);
        }

        const parts = this.parseAIResponse(response.content);
        if (parts.length !== chunk.length) {
            console.warn(`批次块数量不匹配: 期望 ${chunk.length}，实际 ${parts.length}`);
            return null;
        }
        return parts;
    }

    // 分批生成：每批数量严格对齐，避免长页面一次性生成被截断导致漏替换/错位。
    // 返回与 blocks 等长的数组，生成失败的批次对应位置为 null（保留原文）。
    async generateContent(blocks, siteTitle, siteDescription, keywords, apiKey, claudeModel) {
        const keywordArray = keywords.split(',').map(k => k.trim()).filter(k => k);

        const CHUNK_SIZE = 10;
        const chunks = [];
        for (let i = 0; i < blocks.length; i += CHUNK_SIZE) {
            chunks.push(blocks.slice(i, i + CHUNK_SIZE));
        }

        const totalTarget = 1000; // 页面段落总字数目标
        const chunkTarget = Math.max(150, Math.ceil(totalTarget / chunks.length));

        const results = new Array(blocks.length).fill(null);
        const totalSteps = chunks.length * 2;
        let failedChunks = 0;

        for (let c = 0; c < chunks.length; c++) {
            const chunk = chunks[c];
            const offset = c * CHUNK_SIZE;

            // 第一步：生成（数量不匹配时严格重试一次）
            this.sendProgress(c * 2 + 1, totalSteps, `正在生成内容（批次 ${c + 1}/${chunks.length}）...`);
            let parts = await this.generateChunk(chunk, siteTitle, siteDescription, keywordArray, chunkTarget, apiKey, claudeModel, false);
            if (!parts) {
                parts = await this.generateChunk(chunk, siteTitle, siteDescription, keywordArray, chunkTarget, apiKey, claudeModel, true);
            }
            if (!parts) {
                // 两次都对不齐数量：该批保留原文，绝不错位替换
                failedChunks++;
                continue;
            }

            parts = this.applyBlacklist(parts);

            // 第二步：SEO 优化 + 机械组合修复（失败则使用初稿）
            this.sendProgress(c * 2 + 2, totalSteps, `正在SEO优化（批次 ${c + 1}/${chunks.length}）...`);
            try {
                const optimizePrompt = this.buildOptimizePrompt(parts, chunk, siteTitle, siteDescription, keywordArray);
                const optimizeResponse = await this.callAPI(apiKey, optimizePrompt, claudeModel);

                if (optimizeResponse && optimizeResponse.success) {
                    const optimizedParts = this.parseAIResponse(optimizeResponse.content);
                    if (optimizedParts.length === parts.length) {
                        parts = this.applyBlacklist(optimizedParts);
                    }
                }
            } catch (error) {
                console.warn('SEO优化失败，使用初稿内容:', error);
            }

            parts.forEach((part, i) => {
                results[offset + i] = part;
            });
        }

        if (failedChunks === chunks.length) {
            throw new Error('所有批次生成失败，请重试或更换模型');
        }

        return results;
    }

    getBlockTypeDisplayName(blockName) {
        if (blockName && blockName.startsWith('elementor/')) {
            const widgetType = blockName.slice('elementor/'.length);
            const elementorNames = {
                'heading': '标题',
                'text-editor': '文本编辑器',
                'button': '按钮',
                'icon-box': '图标框',
                'image-box': '图片框',
                'icon-list': '图标列表',
                'testimonial': '用户评价',
                'testimonial-carousel': '评价轮播',
                'counter': '计数器',
                'call-to-action': '行动号召',
                'flip-box': '翻转盒',
                'alert': '提醒框',
                'blockquote': '引用',
                'animated-headline': '动态标题',
                'accordion': '手风琴',
                'toggle': '折叠面板',
                'tabs': '选项卡',
                'price-table': '价格表',
                'price-list': '价格列表',
                'slides': '幻灯片',
                'progress': '进度条',
                'unknown': '组件'
            };
            return (elementorNames[widgetType] || widgetType) + ' · Elementor';
        }

        const displayNames = {
            'core/paragraph': '段落',
            'core/heading': '标题',
            'core/list': '列表',
            'core/quote': '引用',
            'core/verse': '诗句',
            'core/preformatted': '预格式化文本',
            'uagb/counter': '计数器',
            'uagb/counter-number': '计数器数字',
            'uagb/counter-suffix': '计数器后缀',
            'uagb/counter-title': '计数器标题',
            'unknown': '文字块'
        };
        return displayNames[blockName] || '文字块';
    }

    async getEditableTexts() {
        await this.scanForBlocks();
        return this.textBlocks.map((block, index) => ({
            index: index,
            text: this.getBlockTextContent(block).trim(),
            blockType: block.name,
            blockTypeName: this.getBlockTypeDisplayName(block.name),
            clientId: block.clientId,
            isDOMBlock: block.isDOMBlock || false,
            isElementorBlock: block.isElementorBlock || false,
            isCounterBlock: block.isCounterBlock || false,
            counterIdentifier: block.counterIdentifier || null
        }));
    }

    async checkConnection() {
        try {
            await chrome.runtime.sendMessage({action: 'ping'});
            return true;
        } catch (error) {
            return false;
        }
    }

    setupMessageListener() {
        chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
            this.handleMessage(request)
                .then(response => sendResponse(response))
                .catch(error => sendResponse({ success: false, error: error.message }));
            return true;
        });
    }

    async handleMessage(request) {
        switch (request.action) {
            case 'scanElements': {
                const texts = await this.getEditableTexts();
                return { success: true, texts: texts, count: texts.length };
            }

            case 'highlightElements':
                await this.highlightBlocks();
                return { success: true };

            case 'removeHighlights':
                this.removeHighlights();
                return { success: true };

            case 'replaceText': {
                const replacements = await this.replaceText(request.rules);
                return { success: true, replacements: replacements };
            }

            case 'smartReplace':
                return this.smartReplace(
                    request.siteTitle,
                    request.siteDescription,
                    request.keywords,
                    request.apiKey,
                    request.claudeModel
                );

            case 'checkGutenberg':
                this.detectEditor();
                return { isGutenberg: !!this.editorType, editorType: this.editorType };

            default:
                return { success: false, error: 'Unknown action' };
        }
    }
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
        new GutenbergTextReplacer();
    });
} else {
    new GutenbergTextReplacer();
}
