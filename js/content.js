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
        console.info('Elementor 桥接扫描失败，回退到 DOM 扫描:', result && result.error);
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
        if (this.panel) {
            this.panel.onProgress(step, total, message);
        }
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

    async openPanel() {
        if (!this.panel) {
            this.panel = new FloatingPanel(this);
        }
        await this.panel.open();
    }

    // 扫描页面主体内的所有图片位（含背景图），并测量实际渲染尺寸用于裁剪
    async scanPageImages() {
        this.detectEditor();
        if (this.editorType !== 'elementor') {
            return { success: false, error: '图片替换目前仅支持 Elementor 编辑器' };
        }

        const result = await this.callElementorBridge('scanImages');
        if (!result || !result.success) {
            return { success: false, error: (result && result.error) || '桥接不可用，请刷新页面重试' };
        }

        const doc = this.getElementorPreviewDocument();
        const items = result.items.map((item, index) => {
            let width = 1600;
            let height = 900;

            if (doc) {
                const el = doc.querySelector(`[data-id="${item.elementId}"]`);
                if (el) {
                    let target = el;
                    // 普通图片组件测 <img> 本身，背景图测容器
                    if (!/background|bg/i.test(item.settingKey) && item.elType === 'widget') {
                        target = el.querySelector('img') || el;
                    }
                    const rect = target.getBoundingClientRect();
                    if (rect.width > 20 && rect.height > 20) {
                        width = Math.round(rect.width);
                        height = Math.round(rect.height);
                    }
                }
            }

            // 大图/小图分类：真正影响页面效果的是大图（背景、横幅、板块配图），
            // 小图多为头像、图标类装饰
            const isLarge = width >= 600 || (width * height) >= 150000;

            return Object.assign({}, item, {
                index: index,
                width: width,
                height: height,
                sizeClass: isLarge ? 'large' : 'small'
            });
        });

        this.pageImages = items;
        return { success: true, items: items };
    }

    base64ToFile(base64, contentType, filename) {
        const binary = atob(base64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) {
            bytes[i] = binary.charCodeAt(i);
        }
        return new File([bytes], filename, { type: contentType });
    }

    // 通过 WordPress 原生 async-upload.php 上传到媒体库（复用当前登录会话）
    async uploadToMediaLibrary(base64, contentType, filename) {
        if (!this.uploadConfig) {
            const cfg = await this.callElementorBridge('getUploadConfig');
            if (!cfg || !cfg.success) {
                return { success: false, error: (cfg && cfg.error) || '获取上传凭证失败' };
            }
            this.uploadConfig = cfg;
        }

        const file = this.base64ToFile(base64, contentType, filename);
        const form = new FormData();
        form.append('name', filename);
        form.append('action', 'upload-attachment');
        form.append('_wpnonce', this.uploadConfig.nonce);
        form.append('async-upload', file, filename);

        const uploadUrl = new URL('async-upload.php', window.location.href).href;
        const response = await fetch(uploadUrl, {
            method: 'POST',
            body: form,
            credentials: 'same-origin'
        });

        if (!response.ok) {
            return { success: false, error: `上传请求失败 (${response.status})` };
        }

        const json = await response.json().catch(() => null);
        if (!json || !json.success || !json.data || !json.data.url) {
            const reason = json && json.data && json.data.message ? json.data.message : '未知原因';
            return { success: false, error: `媒体库拒绝上传：${reason}` };
        }

        return { success: true, id: json.data.id, url: json.data.url };
    }

    // 尽力设置附件的 alt/标题（需要 REST nonce，拿不到就静默跳过，不影响主流程）
    async trySetAttachmentAlt(attachmentId, alt) {
        if (!this.uploadConfig || !this.uploadConfig.restNonce || !alt) return;
        try {
            await fetch(new URL(`/wp-json/wp/v2/media/${attachmentId}`, window.location.origin).href, {
                method: 'POST',
                credentials: 'same-origin',
                headers: {
                    'X-WP-Nonce': this.uploadConfig.restNonce,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ alt_text: alt, title: alt })
            });
        } catch (e) {
            // 静默：alt 是锦上添花
        }
    }

    loadImageFromBase64(base64, contentType) {
        return new Promise((resolve, reject) => {
            const im = new Image();
            im.onload = () => resolve(im);
            im.onerror = () => reject(new Error('图片解码失败'));
            im.src = `data:${contentType};base64,${base64}`;
        });
    }

    // 在 canvas 上绘制文字水印（白字+暗色描影，四角可选）
    drawWatermark(ctx, canvasW, canvasH, wm) {
        if (!wm || !wm.text) return;

        const fontSize = Math.max(13, Math.round(canvasW * 0.022));
        const pad = Math.max(8, Math.round(canvasW * 0.018));
        ctx.font = `600 ${fontSize}px -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif`;

        const textWidth = ctx.measureText(wm.text).width;
        let x, y;
        switch (wm.pos) {
            case 'tl': x = pad; y = pad + fontSize; break;
            case 'tr': x = canvasW - pad - textWidth; y = pad + fontSize; break;
            case 'bl': x = pad; y = canvasH - pad; break;
            default:   x = canvasW - pad - textWidth; y = canvasH - pad; // br
        }

        ctx.shadowColor = 'rgba(0, 0, 0, 0.6)';
        ctx.shadowBlur = Math.max(2, Math.round(fontSize * 0.25));
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = 1;
        ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
        ctx.fillText(wm.text, x, y);
        ctx.shadowColor = 'transparent';
    }

    // 给已裁剪好的图片加水印（Unsplash 路径用，不改变尺寸）
    async applyWatermark(base64, contentType, wm) {
        if (!wm || !wm.text) {
            return { base64: base64, contentType: contentType };
        }

        const img = await this.loadImageFromBase64(base64, contentType);
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0);
        this.drawWatermark(ctx, canvas.width, canvas.height, wm);

        const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
        return { base64: dataUrl.split(',')[1], contentType: 'image/jpeg' };
    }

    // 把生成图裁剪成图片位的精确比例并压缩为 JPEG（网页加载速度优先）：
    // AI 模型只有几种固定尺寸，先生成最接近的，再用 canvas cover 裁剪到目标比例
    async resizeImageForSlot(base64, contentType, item, wm) {
        const targetW = Math.min(1920, Math.max(400, item.width * 2));
        const targetH = Math.max(1, Math.round(targetW * (item.height / item.width)));

        const img = await this.loadImageFromBase64(base64, contentType);

        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');

        // cover 裁剪：铺满目标比例，居中裁掉多余部分，不变形
        const scale = Math.max(targetW / img.width, targetH / img.height);
        const sw = targetW / scale;
        const sh = targetH / scale;
        const sx = (img.width - sw) / 2;
        const sy = (img.height - sh) / 2;
        ctx.drawImage(img, sx, sy, sw, sh, 0, 0, targetW, targetH);

        this.drawWatermark(ctx, targetW, targetH, wm);

        const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
        return { base64: dataUrl.split(',')[1], contentType: 'image/jpeg' };
    }

    // AI 生成图入库：裁剪压缩（含水印） → 上传媒体库 → 写回附件
    async replacePageImageFromData(item, base64, contentType, alt, filename, wm) {
        let resized;
        try {
            resized = await this.resizeImageForSlot(base64, contentType, item, wm);
        } catch (e) {
            return { success: false, error: e.message };
        }

        const up = await this.uploadToMediaLibrary(resized.base64, resized.contentType, filename);
        if (!up.success) return up;

        await this.trySetAttachmentAlt(up.id, alt);

        const result = await this.callElementorBridge('update', {
            meta: {
                elementId: item.elementId,
                settingKey: item.settingKey,
                repeater: item.repeater || null
            },
            value: { url: up.url, id: up.id, alt: alt || '' }
        });

        if (!result || !result.success) {
            return { success: false, error: (result && result.error) || '写回图片设置失败' };
        }
        return { success: true };
    }

    // 替换指定图片位：下载裁剪好的 Unsplash 图 → 上传到本站媒体库 → 写回附件 URL/ID
    // 全程本站域名，页面不依赖 Unsplash（SEO 站点必须资源自持）
    async replacePageImage(item, photo, alt, filenameBase, seq, wm) {
        const w = Math.min(2400, item.width * 2);
        const h = Math.min(2400, item.height * 2);
        // fm=jpg：统一转 JPEG，避免 WP 旧版本拒收 webp/avif
        const cropUrl = `${photo.raw}&fm=jpg&q=80&fit=crop&w=${w}&h=${h}`;

        const dl = await chrome.runtime.sendMessage({ action: 'downloadImage', url: cropUrl });
        if (!dl || !dl.success) {
            return { success: false, error: (dl && dl.error) || '图片下载失败' };
        }

        let fileData = { base64: dl.base64, contentType: dl.contentType || 'image/jpeg' };
        if (wm && wm.text) {
            try {
                fileData = await this.applyWatermark(fileData.base64, fileData.contentType, wm);
            } catch (e) {
                // 水印失败不阻断替换，用原图继续
                console.info('水印绘制失败，使用原图:', e.message);
            }
        }

        const filename = `${filenameBase}-${seq}.jpg`;
        const up = await this.uploadToMediaLibrary(fileData.base64, fileData.contentType, filename);
        if (!up.success) {
            return up;
        }

        await this.trySetAttachmentAlt(up.id, alt);

        const result = await this.callElementorBridge('update', {
            meta: {
                elementId: item.elementId,
                settingKey: item.settingKey,
                repeater: item.repeater || null
            },
            value: { url: up.url, id: up.id, alt: alt || '' }
        });

        if (!result || !result.success) {
            return { success: false, error: (result && result.error) || '写回图片设置失败' };
        }
        return { success: true };
    }

    // ========== WordPress 菜单 REST 操作 ==========
    // 页脚各列本质是"导航菜单挂件"引用的 WP 菜单，改菜单本体全站一次性生效

    async getWpRestNonce() {
        if (this.wpRestNonce) return this.wpRestNonce;
        const url = new URL('admin-ajax.php', window.location.href);
        url.searchParams.set('action', 'rest-nonce');
        const resp = await fetch(url.href, { credentials: 'same-origin' });
        const text = (await resp.text()).trim();
        if (!resp.ok || !text || text === '0' || text.length > 30) {
            throw new Error('获取 REST 凭证失败，请确认已登录 WordPress 后台');
        }
        this.wpRestNonce = text;
        return text;
    }

    async wpRest(path, options = {}) {
        const nonce = await this.getWpRestNonce();
        const url = new URL('/wp-json' + path, window.location.origin);
        const headers = { 'X-WP-Nonce': nonce };
        if (options.body) headers['Content-Type'] = 'application/json';

        const resp = await fetch(url.href, {
            method: options.method || 'GET',
            credentials: 'same-origin',
            headers: headers,
            body: options.body ? JSON.stringify(options.body) : undefined
        });

        const json = await resp.json().catch(() => null);
        if (!resp.ok) {
            const msg = (json && json.message) || `REST 请求失败 (${resp.status})`;
            throw new Error(msg);
        }
        return json;
    }

    async listWpMenus() {
        return this.wpRest('/wp/v2/menus?per_page=100');
    }

    async listWpMenuItems(menuId) {
        return this.wpRest(`/wp/v2/menu-items?menus=${menuId}&per_page=100`);
    }

    // 整体替换某菜单的全部菜单项：先清空再按序创建（自定义链接类型最稳）
    async replaceWpMenuItems(menuId, items) {
        const existing = await this.listWpMenuItems(menuId);
        for (const item of existing) {
            await this.wpRest(`/wp/v2/menu-items/${item.id}?force=true`, { method: 'DELETE' });
        }
        for (let i = 0; i < items.length; i++) {
            await this.wpRest('/wp/v2/menu-items', {
                method: 'POST',
                body: {
                    title: items[i].title,
                    url: items[i].url,
                    type: 'custom',
                    status: 'publish',
                    menus: menuId,
                    parent: 0,
                    menu_order: i + 1
                }
            });
        }
        return items.length;
    }

    // 替换页面主体内所有按钮链接（编辑器文档不含菜单/页尾，天然排除）
    // 多个链接按页面顺序循环分配
    async replaceButtonLinks(urls) {
        const cleaned = (urls || []).map(u => String(u).trim()).filter(u => u);
        if (cleaned.length === 0) {
            return { success: false, error: '请先填写至少一个链接' };
        }

        this.detectEditor();
        if (!this.editorType) {
            return { success: false, error: '未检测到受支持的编辑器' };
        }

        const result = await this.callElementorBridge('replaceLinks', { urls: cleaned }, 15000);
        if (!result) {
            return { success: false, error: '桥接不可用，请刷新页面后重试' };
        }
        return result;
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
            // 预期内情况：调用方会自动带严格提示词重试，用 info 避免出现在扩展 Errors 页
            console.info(`批次块数量不匹配: 期望 ${chunk.length}，实际 ${parts.length}，将重试`);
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

            case 'openFloatingPanel':
                await this.openPanel();
                return { success: true };

            case 'replaceButtonLinks':
                return this.replaceButtonLinks(request.urls);

            default:
                return { success: false, error: 'Unknown action' };
        }
    }
}

// ========== 页面内浮动面板（钉住模式） ==========
// Chrome 的 popup 点击页面外部必然关闭（浏览器行为），
// 钉住后改用注入页面的可拖动面板，与 popup 共享 chrome.storage 数据。
class FloatingPanel {
    constructor(replacer) {
        this.replacer = replacer;
        this.el = null;
        this.generating = false;
    }

    $(id) {
        return this.el ? this.el.querySelector('#' + id) : null;
    }

    async open() {
        if (this.el) {
            this.el.style.display = 'flex';
            this.refreshStatus();
            return;
        }
        this.build();
        this.bindEvents();
        await this.restoreState();
        this.refreshStatus();
    }

    build() {
        const panel = document.createElement('div');
        panel.className = 'gtr-panel';
        panel.innerHTML = `
            <div class="gtr-panel-header">
                <span class="gtr-panel-title">📌 智能文字替换</span>
                <span class="gtr-panel-status" id="gtr-status"></span>
                <button class="gtr-panel-close" id="gtr-close" title="关闭面板">×</button>
            </div>
            <div class="gtr-panel-body">
                <div class="gtr-row">
                    <button id="gtr-scan" class="gtr-btn gtr-btn-primary">扫描文字</button>
                    <button id="gtr-highlight" class="gtr-btn">高亮</button>
                    <button id="gtr-unhighlight" class="gtr-btn">取消高亮</button>
                </div>
                <div class="gtr-info" id="gtr-scan-info">点击"扫描文字"识别页面中的可编辑文字</div>

                <label class="gtr-label">Claude API Key</label>
                <div class="gtr-row">
                    <input type="password" id="gtr-apikey" class="gtr-input" placeholder="输入 Claude API Key">
                    <button id="gtr-test" class="gtr-btn">测试</button>
                </div>

                <label class="gtr-label">模型选择 <span class="gtr-model-status" id="gtr-model-status"></span></label>
                <select id="gtr-model" class="gtr-input">
                    <option value="">-- 请先测试API Key --</option>
                </select>

                <label class="gtr-label">网站标题</label>
                <input type="text" id="gtr-title" class="gtr-input" placeholder="输入网站标题">

                <label class="gtr-label">网站描述</label>
                <textarea id="gtr-desc" class="gtr-input gtr-textarea" placeholder="简述网站或业务内容"></textarea>

                <label class="gtr-label">核心关键词</label>
                <input type="text" id="gtr-keywords" class="gtr-input" placeholder="关键词，用逗号分隔">

                <button id="gtr-generate" class="gtr-btn gtr-btn-generate">生成内容并替换页面文字</button>

                <label class="gtr-label">按钮链接替换（每行一个URL，多个则按顺序循环分配）</label>
                <textarea id="gtr-links" class="gtr-input gtr-textarea" placeholder="https://example.com/&#10;https://example2.com/"></textarea>
                <button id="gtr-replace-links" class="gtr-btn gtr-btn-links">替换页面按钮链接</button>

                <label class="gtr-label">图片来源</label>
                <div class="gtr-source-row">
                    <label class="gtr-radio-label"><input type="radio" name="gtr-img-source" value="unsplash" checked> Unsplash 图库</label>
                    <label class="gtr-radio-label"><input type="radio" name="gtr-img-source" value="ai"> AI 生成 (OpenAI)</label>
                </div>

                <div id="gtr-unsplash-block">
                    <label class="gtr-label">Unsplash Access Key</label>
                    <input type="password" id="gtr-unsplash-key" class="gtr-input" placeholder="输入 Unsplash Access Key">

                    <label class="gtr-label">图片搜索词（英文效果最好）</label>
                    <input type="text" id="gtr-img-query" class="gtr-input" placeholder="例如：payment fintech business">
                </div>

                <div id="gtr-ai-block" style="display: none;">
                    <label class="gtr-label">OpenAI API Key</label>
                    <div class="gtr-row">
                        <input type="password" id="gtr-openai-key" class="gtr-input" placeholder="输入 OpenAI API Key">
                        <button id="gtr-openai-models" class="gtr-btn">获取模型</button>
                    </div>

                    <label class="gtr-label">图片模型（默认最佳）</label>
                    <select id="gtr-openai-model" class="gtr-input">
                        <option value="">-- 请先获取模型 --</option>
                    </select>

                    <label class="gtr-label">质量（影响费用与生成速度）</label>
                    <select id="gtr-ai-quality" class="gtr-input">
                        <option value="low">低（最便宜）</option>
                        <option value="medium" selected>中（推荐）</option>
                        <option value="high">高（最贵）</option>
                    </select>

                    <label class="gtr-label">风格描述（整页图片保持一致的关键）</label>
                    <input type="text" id="gtr-ai-style" class="gtr-input" value="modern corporate fintech style, deep purple and blue accents, clean minimal composition, photorealistic">

                    <label class="gtr-checkbox-label">
                        <input type="checkbox" id="gtr-ai-with-text"> 图片带文字（默认纯图，勾选后把网站标题渲染进图中）
                    </label>
                </div>

                <label class="gtr-checkbox-label">
                    <input type="checkbox" id="gtr-wm-enabled" checked> 添加水印（两种图源都生效）
                </label>
                <div class="gtr-row" id="gtr-wm-config">
                    <input type="text" id="gtr-wm-text" class="gtr-input" placeholder="水印文字（默认当前域名）">
                    <select id="gtr-wm-pos" class="gtr-input gtr-wm-pos">
                        <option value="br" selected>右下角</option>
                        <option value="bl">左下角</option>
                        <option value="tr">右上角</option>
                        <option value="tl">左上角</option>
                    </select>
                </div>

                <div class="gtr-row">
                    <button id="gtr-scan-images" class="gtr-btn gtr-btn-primary">扫描图片</button>
                    <button id="gtr-replace-images" class="gtr-btn gtr-btn-images">替换选中图片</button>
                </div>
                <div class="gtr-img-toolbar" id="gtr-img-toolbar" style="display: none;">
                    <label class="gtr-img-selectall-label">
                        <input type="checkbox" id="gtr-img-selectall"> 全选
                    </label>
                    <button id="gtr-img-select-large" class="gtr-btn gtr-btn-small">只选大图</button>
                    <button id="gtr-img-select-small" class="gtr-btn gtr-btn-small">只选小图</button>
                    <span id="gtr-img-count"></span>
                </div>
                <div class="gtr-img-list" id="gtr-img-list" style="display: none;"></div>

                <label class="gtr-label">页脚菜单替换（改 WP 菜单本体，全站生效）</label>
                <div class="gtr-row">
                    <button id="gtr-menu-load" class="gtr-btn gtr-btn-primary">读取菜单</button>
                    <button id="gtr-menu-preview" class="gtr-btn">AI生成方案</button>
                    <button id="gtr-menu-apply" class="gtr-btn gtr-btn-menu">应用替换</button>
                </div>
                <div id="gtr-menu-list" style="display: none;"></div>
                <div id="gtr-menu-inputs" style="display: none;">
                    <label class="gtr-label">联系页面 URL</label>
                    <input type="text" id="gtr-menu-contact" class="gtr-input" placeholder="/contact-us/">
                    <label class="gtr-label">博客页面 URL</label>
                    <input type="text" id="gtr-menu-blog" class="gtr-input" placeholder="/blog/">
                    <label class="gtr-label">隐私政策 URL</label>
                    <input type="text" id="gtr-menu-privacy" class="gtr-input" placeholder="/privacy-policy/">
                    <label class="gtr-label">Telegram 链接</label>
                    <input type="text" id="gtr-menu-tg" class="gtr-input" placeholder="https://t.me/yourservice">
                    <label class="gtr-label">WhatsApp 链接</label>
                    <input type="text" id="gtr-menu-ws" class="gtr-input" placeholder="https://wa.me/85244065962">
                    <label class="gtr-label">电话</label>
                    <input type="text" id="gtr-menu-phone" class="gtr-input" placeholder="85244065962">
                    <label class="gtr-label">Facebook 主页</label>
                    <input type="text" id="gtr-menu-fb" class="gtr-input" placeholder="https://www.facebook.com/yourpage">
                </div>
                <div id="gtr-menu-plan" class="gtr-list" style="display: none;"></div>

                <div class="gtr-list-header">
                    <span>发现的文字内容</span>
                    <button id="gtr-refresh" class="gtr-btn gtr-btn-small">刷新列表</button>
                </div>
                <div class="gtr-list" id="gtr-list">
                    <div class="gtr-empty">暂未扫描</div>
                </div>
            </div>
            <div class="gtr-panel-footer">
                <div class="gtr-info" id="gtr-result"></div>
            </div>
        `;
        document.body.appendChild(panel);
        this.el = panel;
    }

    bindEvents() {
        this.$('gtr-close').addEventListener('click', () => {
            this.el.style.display = 'none';
        });

        this.$('gtr-scan').addEventListener('click', () => this.scan());
        this.$('gtr-refresh').addEventListener('click', () => this.scan());
        this.$('gtr-highlight').addEventListener('click', () => this.replacer.highlightBlocks());
        this.$('gtr-unhighlight').addEventListener('click', () => this.replacer.removeHighlights());
        this.$('gtr-test').addEventListener('click', () => this.testApiKey());
        this.$('gtr-generate').addEventListener('click', () => this.generate());
        this.$('gtr-replace-links').addEventListener('click', () => this.replaceLinks());

        this.$('gtr-links').addEventListener('input', () => {
            chrome.storage.local.set({ buttonLinks: this.$('gtr-links').value });
        });

        this.$('gtr-scan-images').addEventListener('click', () => this.scanImages());
        this.$('gtr-replace-images').addEventListener('click', () => this.replaceImages());
        this.$('gtr-unsplash-key').addEventListener('input', () => {
            chrome.storage.local.set({ unsplashKey: this.$('gtr-unsplash-key').value.trim() });
        });
        this.$('gtr-img-query').addEventListener('input', () => {
            chrome.storage.local.set({ imageQuery: this.$('gtr-img-query').value });
        });
        this.$('gtr-img-selectall').addEventListener('change', () => {
            const checked = this.$('gtr-img-selectall').checked;
            this.el.querySelectorAll('.gtr-img-check').forEach(cb => { cb.checked = checked; });
            this.updateImageCount();
        });
        this.$('gtr-img-select-large').addEventListener('click', () => this.selectImagesByClass('large'));
        this.$('gtr-img-select-small').addEventListener('click', () => this.selectImagesByClass('small'));

        // 图源切换
        this.el.querySelectorAll('input[name="gtr-img-source"]').forEach(radio => {
            radio.addEventListener('change', () => {
                const source = this.getImageSource();
                this.$('gtr-unsplash-block').style.display = source === 'unsplash' ? 'block' : 'none';
                this.$('gtr-ai-block').style.display = source === 'ai' ? 'block' : 'none';
                chrome.storage.local.set({ imgSource: source });
            });
        });

        this.$('gtr-openai-key').addEventListener('input', () => {
            chrome.storage.local.set({ openaiKey: this.$('gtr-openai-key').value.trim() });
        });
        this.$('gtr-openai-models').addEventListener('click', () => this.fetchOpenaiModels());
        this.$('gtr-openai-model').addEventListener('change', () => {
            chrome.storage.local.set({ openaiImageModel: this.$('gtr-openai-model').value });
        });
        this.$('gtr-ai-quality').addEventListener('change', () => {
            chrome.storage.local.set({ aiQuality: this.$('gtr-ai-quality').value });
        });
        this.$('gtr-ai-style').addEventListener('input', () => {
            chrome.storage.local.set({ aiStyle: this.$('gtr-ai-style').value });
        });
        this.$('gtr-ai-with-text').addEventListener('change', () => {
            chrome.storage.local.set({ aiWithText: this.$('gtr-ai-with-text').checked });
        });

        this.$('gtr-wm-enabled').addEventListener('change', () => {
            const on = this.$('gtr-wm-enabled').checked;
            this.$('gtr-wm-config').style.display = on ? 'flex' : 'none';
            chrome.storage.local.set({ wmEnabled: on });
        });
        this.$('gtr-wm-text').addEventListener('input', () => {
            chrome.storage.local.set({ wmText: this.$('gtr-wm-text').value });
        });
        this.$('gtr-wm-pos').addEventListener('change', () => {
            chrome.storage.local.set({ wmPos: this.$('gtr-wm-pos').value });
        });

        this.$('gtr-menu-load').addEventListener('click', () => this.menuLoad());
        this.$('gtr-menu-preview').addEventListener('click', () => this.menuPreviewPlan());
        this.$('gtr-menu-apply').addEventListener('click', () => this.menuApply());

        const menuFields = {
            'gtr-menu-contact': 'menuContactUrl',
            'gtr-menu-blog': 'menuBlogUrl',
            'gtr-menu-privacy': 'menuPrivacyUrl',
            'gtr-menu-tg': 'menuTgUrl',
            'gtr-menu-ws': 'menuWsUrl',
            'gtr-menu-phone': 'menuPhone',
            'gtr-menu-fb': 'menuFbUrl'
        };
        Object.entries(menuFields).forEach(([id, key]) => {
            this.$(id).addEventListener('input', () => {
                chrome.storage.local.set({ [key]: this.$(id).value });
            });
        });

        this.$('gtr-model').addEventListener('change', () => {
            const model = this.$('gtr-model').value;
            if (model) chrome.storage.local.set({ claudeModel: model });
        });

        // 表单自动保存（与 popup 共用同一批存储键）
        const saveForm = () => {
            chrome.storage.local.set({
                siteTitle: this.$('gtr-title').value,
                siteDescription: this.$('gtr-desc').value,
                keywords: this.$('gtr-keywords').value
            });
        };
        ['gtr-title', 'gtr-desc', 'gtr-keywords'].forEach(id => {
            this.$(id).addEventListener('input', saveForm);
        });
        this.$('gtr-apikey').addEventListener('input', () => {
            chrome.storage.local.set({ apiKey: this.$('gtr-apikey').value.trim() });
        });

        this.setupDrag();
    }

    setupDrag() {
        const header = this.el.querySelector('.gtr-panel-header');
        header.addEventListener('mousedown', (e) => {
            if (e.target.closest('button')) return;
            e.preventDefault();

            const rect = this.el.getBoundingClientRect();
            const dx = e.clientX - rect.left;
            const dy = e.clientY - rect.top;

            const onMove = (ev) => {
                const x = Math.max(0, Math.min(ev.clientX - dx, window.innerWidth - rect.width));
                const y = Math.max(0, Math.min(ev.clientY - dy, window.innerHeight - 48));
                this.el.style.left = x + 'px';
                this.el.style.top = y + 'px';
                this.el.style.right = 'auto';
            };
            const onUp = () => {
                document.removeEventListener('mousemove', onMove);
                document.removeEventListener('mouseup', onUp);
                chrome.storage.local.set({
                    gtrPanelPosition: { left: this.el.style.left, top: this.el.style.top }
                });
            };
            document.addEventListener('mousemove', onMove);
            document.addEventListener('mouseup', onUp);
        });
    }

    async restoreState() {
        try {
            const data = await chrome.storage.local.get([
                'apiKey', 'siteTitle', 'siteDescription', 'keywords',
                'claudeModel', 'savedModels', 'gtrPanelPosition', 'buttonLinks',
                'unsplashKey', 'imageQuery',
                'imgSource', 'openaiKey', 'openaiModels', 'openaiImageModel',
                'aiQuality', 'aiStyle', 'aiWithText',
                'wmEnabled', 'wmText', 'wmPos',
                'menuContactUrl', 'menuBlogUrl', 'menuPrivacyUrl', 'menuTgUrl', 'menuWsUrl', 'menuPhone', 'menuFbUrl'
            ]);

            if (data.menuContactUrl) this.$('gtr-menu-contact').value = data.menuContactUrl;
            if (data.menuBlogUrl) this.$('gtr-menu-blog').value = data.menuBlogUrl;
            if (data.menuPrivacyUrl) this.$('gtr-menu-privacy').value = data.menuPrivacyUrl;
            if (data.menuTgUrl) this.$('gtr-menu-tg').value = data.menuTgUrl;
            if (data.menuWsUrl) this.$('gtr-menu-ws').value = data.menuWsUrl;
            if (data.menuPhone) this.$('gtr-menu-phone').value = data.menuPhone;
            if (data.menuFbUrl) this.$('gtr-menu-fb').value = data.menuFbUrl;

            if (data.buttonLinks) this.$('gtr-links').value = data.buttonLinks;
            if (data.unsplashKey) this.$('gtr-unsplash-key').value = data.unsplashKey;
            if (data.imageQuery) this.$('gtr-img-query').value = data.imageQuery;

            if (data.openaiKey) this.$('gtr-openai-key').value = data.openaiKey;
            if (data.aiQuality) this.$('gtr-ai-quality').value = data.aiQuality;
            if (data.aiStyle) this.$('gtr-ai-style').value = data.aiStyle;
            if (data.aiWithText) this.$('gtr-ai-with-text').checked = true;
            if (data.openaiModels && data.openaiModels.length > 0) {
                this.fillOpenaiModels(data.openaiModels, data.openaiImageModel || '');
            }
            if (data.wmEnabled === false) {
                this.$('gtr-wm-enabled').checked = false;
                this.$('gtr-wm-config').style.display = 'none';
            }
            if (data.wmText) this.$('gtr-wm-text').value = data.wmText;
            if (data.wmPos) this.$('gtr-wm-pos').value = data.wmPos;

            if (data.imgSource === 'ai') {
                const radio = this.el.querySelector('input[name="gtr-img-source"][value="ai"]');
                if (radio) {
                    radio.checked = true;
                    this.$('gtr-unsplash-block').style.display = 'none';
                    this.$('gtr-ai-block').style.display = 'block';
                }
            }

            if (data.apiKey) this.$('gtr-apikey').value = data.apiKey;
            if (data.siteTitle) this.$('gtr-title').value = data.siteTitle;
            if (data.siteDescription) this.$('gtr-desc').value = data.siteDescription;
            if (data.keywords) this.$('gtr-keywords').value = data.keywords;
            if (data.savedModels && data.savedModels.length > 0) {
                this.fillModels(data.savedModels, data.claudeModel || '');
            }
            if (data.gtrPanelPosition && data.gtrPanelPosition.left) {
                this.el.style.left = data.gtrPanelPosition.left;
                this.el.style.top = data.gtrPanelPosition.top;
                this.el.style.right = 'auto';
            }
        } catch (e) {
            // 静默
        }
    }

    refreshStatus() {
        this.replacer.detectEditor();
        const statusEl = this.$('gtr-status');
        const names = { gutenberg: '古腾堡', elementor: 'Elementor' };
        if (this.replacer.editorType) {
            statusEl.textContent = names[this.replacer.editorType] + ' ✓';
            statusEl.className = 'gtr-panel-status gtr-status-ok';
        } else {
            statusEl.textContent = '未检测到编辑器';
            statusEl.className = 'gtr-panel-status gtr-status-error';
        }
    }

    fillModels(models, selectedId) {
        const select = this.$('gtr-model');
        const chatModels = models.filter(m => m.id && m.id.startsWith('claude-'));
        if (chatModels.length === 0) return;

        chatModels.sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0));

        select.innerHTML = '';
        chatModels.forEach(model => {
            const option = document.createElement('option');
            option.value = model.id;
            option.textContent = model.display_name || model.id;
            select.appendChild(option);
        });
        if (selectedId && chatModels.some(m => m.id === selectedId)) {
            select.value = selectedId;
        }
        this.$('gtr-model-status').textContent = `${chatModels.length} 个可用`;
    }

    async testApiKey() {
        const apiKey = this.$('gtr-apikey').value.trim();
        if (!apiKey || apiKey.length < 10) {
            this.showResult('请先输入完整的 API Key');
            return;
        }

        const btn = this.$('gtr-test');
        btn.disabled = true;
        btn.textContent = '连接中';
        try {
            await chrome.storage.local.set({ apiKey: apiKey });
            const response = await chrome.runtime.sendMessage({ action: 'listModels', apiKey: apiKey });
            if (response && response.success && response.models) {
                await chrome.storage.local.set({ savedModels: response.models });
                this.fillModels(response.models, this.$('gtr-model').value);
                this.showResult('API Key 验证成功');
            } else {
                this.showResult(`测试失败：${response?.error || '未知错误'}`);
            }
        } catch (e) {
            this.showResult(`测试失败：${e.message}`);
        } finally {
            btn.disabled = false;
            btn.textContent = '测试';
        }
    }

    async scan() {
        this.$('gtr-scan-info').textContent = '正在扫描...';
        const texts = await this.replacer.getEditableTexts();
        this.$('gtr-scan-info').textContent = `发现 ${texts.length} 个可编辑文字元素`;

        const list = this.$('gtr-list');
        list.innerHTML = '';
        if (texts.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'gtr-empty';
            empty.textContent = '暂未扫描到文字块';
            list.appendChild(empty);
            return;
        }
        texts.forEach((item, index) => {
            const row = document.createElement('div');
            row.className = 'gtr-item';

            const num = document.createElement('span');
            num.className = 'gtr-item-num';
            num.textContent = index + 1;

            const content = document.createElement('span');
            content.className = 'gtr-item-text';
            content.title = item.text;
            content.textContent = `[${item.blockTypeName}] ${item.text}`;

            row.appendChild(num);
            row.appendChild(content);
            list.appendChild(row);
        });
    }

    onProgress(step, total, message) {
        if (this.generating) {
            this.$('gtr-generate').textContent = `${step}/${total} ${message}`;
        }
    }

    async generate() {
        const apiKey = this.$('gtr-apikey').value.trim();
        const claudeModel = this.$('gtr-model').value;
        const siteTitle = this.$('gtr-title').value.trim();
        const siteDescription = this.$('gtr-desc').value.trim();
        const keywords = this.$('gtr-keywords').value.trim();

        if (!apiKey) return this.showResult('请先输入 API Key');
        if (!claudeModel) return this.showResult('请先测试 API Key 并选择模型');
        if (!siteTitle || !siteDescription || !keywords) {
            return this.showResult('请填写完整的网站标题、描述和关键词');
        }

        const btn = this.$('gtr-generate');
        const originalText = btn.textContent;
        btn.disabled = true;
        this.generating = true;

        try {
            const result = await this.replacer.smartReplace(siteTitle, siteDescription, keywords, apiKey, claudeModel);
            if (result && result.success) {
                const total = result.total || result.replacements;
                const suffix = result.replacements < total ? `（${total - result.replacements} 个未替换）` : '';
                this.showResult(`完成！已替换 ${result.replacements}/${total} 个文字元素${suffix}`);
                setTimeout(() => this.scan(), 800);
            } else {
                this.showResult(`生成失败：${result?.error || '未知错误'}`);
            }
        } catch (e) {
            this.showResult(`生成出错：${e.message}`);
        } finally {
            this.generating = false;
            btn.disabled = false;
            btn.textContent = originalText;
        }
    }

    async replaceLinks() {
        const urls = this.$('gtr-links').value
            .split(/\n+/)
            .map(s => s.trim())
            .filter(Boolean);

        if (urls.length === 0) {
            return this.showResult('请输入至少一个链接（每行一个）');
        }

        const btn = this.$('gtr-replace-links');
        const originalText = btn.textContent;
        btn.disabled = true;
        btn.textContent = '正在替换链接...';

        try {
            const result = await this.replacer.replaceButtonLinks(urls);
            if (result && result.success) {
                this.showResult(`已替换 ${result.replaced}/${result.totalFound} 个按钮链接（${urls.length} 个URL循环分配）`);
            } else {
                this.showResult(`链接替换失败：${result?.error || '未知错误'}`);
            }
        } catch (e) {
            this.showResult(`链接替换出错：${e.message}`);
        } finally {
            btn.disabled = false;
            btn.textContent = originalText;
        }
    }

    // ========== 图片替换 ==========

    describeImageItem(item) {
        const keyNames = {
            'image': '图片',
            'background_image': '背景图',
            '_background_image': '背景图',
            'background_overlay_image': '背景叠加图',
            'testimonial_image': '人物图'
        };
        const typeNames = {
            'image': '图片组件',
            'image-box': '图片框',
            'section': '区块',
            'container': '容器',
            'column': '栏',
            'testimonial': '用户评价',
            'uael-infobox': '信息框'
        };
        const keyName = keyNames[item.settingKey] || item.settingKey;
        const typeName = typeNames[item.widgetType] || item.widgetType;
        return `${typeName} · ${keyName} · ${item.width}×${item.height}`;
    }

    // 图片位的稳定标识（重新扫描后据此还原勾选状态）
    imageItemKey(item) {
        const rep = item.repeater ? `${item.repeater.key}:${item.repeater.index}` : '';
        return `${item.elementId}::${item.settingKey}::${rep}`;
    }

    // preserveSelection: 替换后自动刷新时传入之前勾选的集合，保持勾选不变；
    // 手动点"扫描图片"不传，回到默认只勾大图
    async scanImages(preserveSelection) {
        const btn = this.$('gtr-scan-images');
        btn.disabled = true;
        try {
            const result = await this.replacer.scanPageImages();
            if (!result.success) {
                this.showResult(result.error);
                return;
            }
            this.imageItems = result.items;
            this.renderImages(preserveSelection);
            if (!preserveSelection) {
                this.showResult(`发现 ${result.items.length} 个图片位（含背景图）`);
            }
        } finally {
            btn.disabled = false;
        }
    }

    renderImages(preserveSelection) {
        const list = this.$('gtr-img-list');
        const toolbar = this.$('gtr-img-toolbar');
        list.innerHTML = '';

        if (!this.imageItems || this.imageItems.length === 0) {
            toolbar.style.display = 'none';
            list.style.display = 'none';
            return;
        }

        // 大图排前面（真正影响页面效果的），默认只勾选大图
        const sorted = [...this.imageItems].sort((a, b) =>
            (a.sizeClass === b.sizeClass) ? a.index - b.index : (a.sizeClass === 'large' ? -1 : 1));

        sorted.forEach((item) => {
            const row = document.createElement('label');
            row.className = 'gtr-img-item';

            const cb = document.createElement('input');
            cb.type = 'checkbox';
            cb.className = 'gtr-img-check';
            cb.checked = preserveSelection ?
                preserveSelection.has(this.imageItemKey(item)) :
                item.sizeClass === 'large';
            cb.dataset.index = item.index;
            cb.dataset.sizeClass = item.sizeClass;
            cb.addEventListener('change', () => this.updateImageCount());

            const thumb = document.createElement('img');
            thumb.className = 'gtr-img-thumb';
            thumb.src = item.url;
            thumb.loading = 'lazy';

            const tag = document.createElement('span');
            tag.className = 'gtr-img-tag ' + (item.sizeClass === 'large' ? 'gtr-img-tag-large' : 'gtr-img-tag-small');
            tag.textContent = item.sizeClass === 'large' ? '大图' : '小图';

            const info = document.createElement('span');
            info.className = 'gtr-img-info';
            info.textContent = this.describeImageItem(item);
            info.title = item.url;

            row.appendChild(cb);
            row.appendChild(thumb);
            row.appendChild(tag);
            row.appendChild(info);
            list.appendChild(row);
        });

        toolbar.style.display = 'flex';
        list.style.display = 'block';
        this.updateImageCount();
    }

    selectImagesByClass(sizeClass) {
        this.el.querySelectorAll('.gtr-img-check').forEach(cb => {
            cb.checked = cb.dataset.sizeClass === sizeClass;
        });
        this.$('gtr-img-selectall').checked = false;
        this.updateImageCount();
    }

    updateImageCount() {
        const checks = this.el.querySelectorAll('.gtr-img-check');
        const selected = this.el.querySelectorAll('.gtr-img-check:checked');
        this.$('gtr-img-count').textContent = `已选 ${selected.length}/${checks.length}`;
    }

    // 按需拉取候选图：缓存搜索结果，光标逐张前进；
    // 最多取前5页（150张，再往后相关性太差），耗尽后从头循环
    async getNextPhotos(accessKey, query, count) {
        if (!this.photoCache || this.photoCache.query !== query) {
            this.photoCache = { query: query, photos: [], cursor: 0, page: 0, done: false };
        }
        const cache = this.photoCache;

        while (!cache.done && (cache.photos.length - cache.cursor) < count) {
            const search = await chrome.runtime.sendMessage({
                action: 'unsplashSearch',
                accessKey: accessKey,
                query: query,
                page: cache.page + 1
            });

            if (!search || !search.success) {
                if (cache.photos.length === 0) {
                    throw new Error((search && search.error) || '未知错误');
                }
                cache.done = true;
                break;
            }

            cache.page++;
            const known = new Set(cache.photos.map(p => p.id));
            search.photos.forEach(p => {
                if (!known.has(p.id)) cache.photos.push(p);
            });

            if (search.photos.length < 30 || cache.page >= 5) {
                cache.done = true;
            }
        }

        const out = [];
        for (let i = 0; i < count; i++) {
            if (cache.cursor >= cache.photos.length) cache.cursor = 0;
            out.push(cache.photos[cache.cursor++]);
        }
        return out;
    }

    getImageSource() {
        const checked = this.el.querySelector('input[name="gtr-img-source"]:checked');
        return checked ? checked.value : 'unsplash';
    }

    // 水印选项：默认开启，文字默认当前站点域名
    getWatermarkOptions() {
        if (!this.$('gtr-wm-enabled').checked) return null;
        const text = this.$('gtr-wm-text').value.trim() || window.location.hostname;
        return { text: text, pos: this.$('gtr-wm-pos').value };
    }

    fillOpenaiModels(models, selectedId) {
        const select = this.$('gtr-openai-model');
        select.innerHTML = '';
        models.forEach((id, i) => {
            const option = document.createElement('option');
            option.value = id;
            option.textContent = i === 0 ? `${id}（最佳）` : id;
            select.appendChild(option);
        });
        // 默认选最佳（排序后的第一个），有历史选择且仍可用则恢复
        select.value = (selectedId && models.includes(selectedId)) ? selectedId : models[0];
        chrome.storage.local.set({ openaiImageModel: select.value });
    }

    async fetchOpenaiModels() {
        const apiKey = this.$('gtr-openai-key').value.trim();
        if (!apiKey) return this.showResult('请先输入 OpenAI API Key');

        const btn = this.$('gtr-openai-models');
        btn.disabled = true;
        btn.textContent = '获取中';
        try {
            const response = await chrome.runtime.sendMessage({ action: 'openaiListImageModels', apiKey: apiKey });
            if (response && response.success) {
                await chrome.storage.local.set({ openaiModels: response.models });
                this.fillOpenaiModels(response.models, this.$('gtr-openai-model').value);
                this.showResult(`获取到 ${response.models.length} 个图片模型，已默认选择最佳`);
            } else {
                this.showResult(`获取模型失败：${response?.error || '未知错误'}`);
            }
        } finally {
            btn.disabled = false;
            btn.textContent = '获取模型';
        }
    }

    // AI 模型只有固定尺寸，按图片位宽高比选最接近的方向
    aiSizeForItem(item, model) {
        const ratio = item.width / item.height;
        if (model.startsWith('dall-e-2')) return '1024x1024';
        if (model === 'dall-e-3') {
            return ratio > 1.2 ? '1792x1024' : (ratio < 0.83 ? '1024x1792' : '1024x1024');
        }
        return ratio > 1.2 ? '1536x1024' : (ratio < 0.83 ? '1024x1536' : '1024x1024');
    }

    // 提示词 = 业务上下文 + 图片位角色 + 统一风格串（整页一致的关键） + 文字开关
    buildAiPrompt(item, ctx) {
        const parts = [];
        parts.push(`Professional website marketing image. Theme: ${ctx.keyword}.`);
        if (ctx.title) parts.push(`Brand/site: ${ctx.title}.`);
        if (ctx.desc) parts.push(`Business context: ${ctx.desc.slice(0, 300)}`);

        const isBg = /background|bg/i.test(item.settingKey);
        if (isBg) {
            parts.push('Usage: wide page background banner. Soft low-contrast abstract or environmental scene with generous negative space, suitable for overlaying white text. No close-up faces.');
        } else if (item.sizeClass === 'large') {
            parts.push('Usage: featured section image with a clear subject related to the theme.');
        } else {
            parts.push('Usage: small thumbnail-size image. One simple, minimal subject, uncluttered.');
        }

        if (ctx.style) {
            parts.push(`Consistent series style (must match other images on the same page): ${ctx.style}.`);
        }

        if (ctx.withText) {
            const text = ctx.title || ctx.keyword;
            parts.push(`Render the short text "${text}" prominently and elegantly in the image, characters must be accurate.`);
        } else {
            parts.push('IMPORTANT: absolutely no text, no letters, no numbers, no typography, no logos, no watermarks anywhere in the image.');
        }

        return parts.join('\n');
    }

    async replaceImagesWithAI(selected) {
        const apiKey = this.$('gtr-openai-key').value.trim();
        const model = this.$('gtr-openai-model').value;
        const quality = this.$('gtr-ai-quality').value;

        if (!apiKey) return this.showResult('请先输入 OpenAI API Key');
        if (!model) return this.showResult('请先点击"获取模型"并选择图片模型');

        // 生图要花钱：用浏览器原生确认框，点"确定"立即开始，无歧义
        const price = { low: 0.011, medium: 0.042, high: 0.167 }[quality] || 0.042;
        const est = (price * selected.length).toFixed(2);
        const ok = window.confirm(
            `将用 ${model}（${quality} 质量）生成 ${selected.length} 张图片\n` +
            `预计费用约 $${est}\n\n点"确定"立即开始生成`
        );
        if (!ok) {
            this.showResult('已取消 AI 生成');
            return;
        }

        const ctx = {
            keyword: this.$('gtr-keywords').value.split(/[,，]/)[0].trim() || this.$('gtr-title').value.trim(),
            title: this.$('gtr-title').value.trim(),
            desc: this.$('gtr-desc').value.trim(),
            style: this.$('gtr-ai-style').value.trim(),
            withText: this.$('gtr-ai-with-text').checked
        };
        if (!ctx.keyword) return this.showResult('请先填写核心关键词（用于生成提示词）');

        const alt = ctx.keyword;
        const filenameBase = 'ai-' + ctx.keyword.toLowerCase().replace(/[^a-z0-9一-龥]+/g, '-').replace(/^-|-$/g, '')
            + '-' + Date.now().toString(36);

        const btn = this.$('gtr-replace-images');
        const originalText = btn.textContent;
        btn.disabled = true;

        try {
            let replaced = 0;
            let lastError = '';
            for (let i = 0; i < selected.length; i++) {
                btn.textContent = `AI生成中 ${i + 1}/${selected.length}（较慢请稍候）...`;
                this.showResult(`AI 正在生成第 ${i + 1}/${selected.length} 张（每张约15-60秒，请耐心等待）...`, true);
                const item = selected[i];

                const gen = await chrome.runtime.sendMessage({
                    action: 'openaiGenerateImage',
                    apiKey: apiKey,
                    model: model,
                    prompt: this.buildAiPrompt(item, ctx),
                    size: this.aiSizeForItem(item, model),
                    quality: quality
                });

                if (!gen || !gen.success) {
                    lastError = (gen && gen.error) || '生成失败';
                    this.showResult(`第 ${i + 1} 张生成失败：${lastError}`, true);
                    continue;
                }

                btn.textContent = `上传入库 ${i + 1}/${selected.length}...`;
                this.showResult(`第 ${i + 1}/${selected.length} 张已生成，正在上传到媒体库...`, true);
                const res = await this.replacer.replacePageImageFromData(
                    item, gen.base64, gen.contentType || 'image/png', alt, `${filenameBase}-${i + 1}.jpg`,
                    this.getWatermarkOptions());
                if (res.success) {
                    replaced++;
                } else {
                    lastError = res.error || '';
                }
            }

            const failNote = replaced < selected.length && lastError ? `；失败原因：${lastError}` : '';
            this.showResult(`AI 已生成并替换 ${replaced}/${selected.length} 张图片，均已存入媒体库${failNote}`);

            const selectionKeys = new Set(selected.map(item => this.imageItemKey(item)));
            setTimeout(() => this.scanImages(selectionKeys), 1000);
        } catch (e) {
            this.showResult(`AI 生成出错：${e.message}`);
        } finally {
            btn.disabled = false;
            btn.textContent = originalText;
        }
    }

    async replaceImages() {
        if (!this.imageItems || this.imageItems.length === 0) {
            return this.showResult('请先点击"扫描图片"');
        }

        const selected = [];
        this.el.querySelectorAll('.gtr-img-check:checked').forEach(cb => {
            const item = this.imageItems[parseInt(cb.dataset.index, 10)];
            if (item) selected.push(item);
        });
        if (selected.length === 0) return this.showResult('请至少勾选一张图片');

        if (this.getImageSource() === 'ai') {
            return this.replaceImagesWithAI(selected);
        }

        const accessKey = this.$('gtr-unsplash-key').value.trim();
        const query = this.$('gtr-img-query').value.trim();

        if (!accessKey) return this.showResult('请先输入 Unsplash Access Key');
        if (!query) return this.showResult('请输入图片搜索词（英文效果最好）');

        const btn = this.$('gtr-replace-images');
        const originalText = btn.textContent;
        btn.disabled = true;
        btn.textContent = '正在搜索图片...';

        try {
            // 光标式取图：每替换一张只消费一张候选，而不是整页翻30张，
            // 保证多次"换一批"时始终用的是相关性最高的前排结果
            let photos;
            try {
                photos = await this.getNextPhotos(accessKey, query, selected.length);
            } catch (e) {
                this.showResult(`图片搜索失败：${e.message}`);
                return;
            }

            // alt 用站点核心关键词（第一个），没有则用搜索词
            const firstKeyword = this.$('gtr-keywords').value.split(/[,，]/)[0].trim();
            const alt = firstKeyword || query;

            // SEO 友好文件名：搜索词 slug + 批次标识
            const filenameBase = query.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
                + '-' + Date.now().toString(36);

            const wm = this.getWatermarkOptions();

            let replaced = 0;
            let lastError = '';
            for (let i = 0; i < selected.length; i++) {
                btn.textContent = `下载上传中 ${i + 1}/${selected.length}...`;
                this.showResult(`正在下载上传第 ${i + 1}/${selected.length} 张...`, true);
                const res = await this.replacer.replacePageImage(selected[i], photos[i], alt, filenameBase, i + 1, wm);
                if (res.success) {
                    replaced++;
                } else {
                    lastError = res.error || '';
                }
            }

            const failNote = replaced < selected.length && lastError ? `；失败原因：${lastError}` : '';
            this.showResult(`已替换 ${replaced}/${selected.length} 张图片，均已存入媒体库${failNote}`);

            // 刷新缩略图但保持当前勾选，方便对同一批图连续"换一批"
            const selectionKeys = new Set(selected.map(item => this.imageItemKey(item)));
            setTimeout(() => this.scanImages(selectionKeys), 1000);
        } catch (e) {
            this.showResult(`图片替换出错：${e.message}`);
        } finally {
            btn.disabled = false;
            btn.textContent = originalText;
        }
    }

    // ========== 页脚菜单替换 ==========

    SCHEME_NAMES = {
        skip: '不处理',
        col1: '第一列·站内导航',
        col2: '第二列·权威外链',
        col3: '第三列·联系方式',
        main_rename: '主菜单·保留链接换名',
        main_intent: '主菜单·意图架构'
    };

    async menuLoad() {
        const btn = this.$('gtr-menu-load');
        btn.disabled = true;
        this.showResult('正在读取站点菜单...', true);
        try {
            const menus = await this.replacer.listWpMenus();
            if (!menus || menus.length === 0) {
                this.showResult('站点没有任何菜单');
                return;
            }
            // 附带各菜单项数
            this.wpMenus = [];
            for (const m of menus) {
                let items = [];
                try {
                    items = (await this.replacer.listWpMenuItems(m.id)).map(it => ({
                        title: (it.title && it.title.rendered) || '',
                        url: it.url || ''
                    }));
                } catch (e) { /* 单个菜单读取失败不阻断 */ }
                this.wpMenus.push({ id: m.id, name: m.name, count: items.length, items: items });
            }
            this.renderMenuList();
            this.$('gtr-menu-inputs').style.display = 'block';
            this.showResult(`读取到 ${this.wpMenus.length} 个菜单，请为需要替换的菜单选择方案`);
        } catch (e) {
            this.showResult(`读取菜单失败：${e.message}`);
        } finally {
            btn.disabled = false;
        }
    }

    renderMenuList() {
        const list = this.$('gtr-menu-list');
        list.innerHTML = '';

        // 默认方案：先按菜单名语义匹配（Services→站内导航、Industries→权威外链、About→联系方式），
        // 匹配不上的再按顺序补位，主菜单跳过
        const guessScheme = (name) => {
            if (/service|服务|产品|业务/i.test(name)) return 'col1';
            if (/industr|行业|资源|resource|link/i.test(name)) return 'col2';
            if (/about|关于|contact|联系/i.test(name)) return 'col3';
            return null;
        };
        const used = new Set();
        this.wpMenus.forEach(menu => {
            if (/main|主菜单|primary/i.test(menu.name)) return;
            const s = guessScheme(menu.name);
            if (s && !used.has(s)) used.add(s);
        });
        const remaining = ['col1', 'col2', 'col3'].filter(s => !used.has(s));
        let remainIndex = 0;

        this.wpMenus.forEach(menu => {
            const isMain = /main|主菜单|primary/i.test(menu.name);
            let defaultScheme;
            if (isMain) {
                defaultScheme = 'skip';
            } else {
                defaultScheme = guessScheme(menu.name) || remaining[remainIndex++] || 'skip';
            }

            const row = document.createElement('div');
            row.className = 'gtr-menu-row';

            const label = document.createElement('span');
            label.className = 'gtr-menu-name';
            label.textContent = `${menu.name}（${menu.count}项）`;

            const select = document.createElement('select');
            select.className = 'gtr-input gtr-menu-scheme';
            select.dataset.menuId = menu.id;
            Object.entries(this.SCHEME_NAMES).forEach(([value, name]) => {
                const opt = document.createElement('option');
                opt.value = value;
                opt.textContent = name;
                select.appendChild(opt);
            });
            select.value = defaultScheme;

            row.appendChild(label);
            row.appendChild(select);
            list.appendChild(row);
        });

        list.style.display = 'block';
    }

    getMenuInputs() {
        const val = (id, fallback) => this.$(id).value.trim() || fallback;
        const origin = window.location.origin;
        const abs = (u) => u.startsWith('http') || u.startsWith('tel:') ? u : origin + (u.startsWith('/') ? u : '/' + u);
        const phone = val('gtr-menu-phone', '85244065962').replace(/[^\d+]/g, '');
        return {
            homeUrl: origin + '/',
            contactUrl: abs(val('gtr-menu-contact', '/contact-us/')),
            blogUrl: abs(val('gtr-menu-blog', '/blog/')),
            privacyUrl: abs(val('gtr-menu-privacy', '/privacy-policy/')),
            tgUrl: val('gtr-menu-tg', 'https://t.me/yourservice'),
            wsUrl: val('gtr-menu-ws', 'https://wa.me/85244065962'),
            phone: phone,
            fbUrl: val('gtr-menu-fb', 'https://www.facebook.com/yourpage')
        };
    }

    buildMenuPlanPrompt(ctx, links) {
        return `你是SEO网站菜单规划师。为页脚菜单生成三组菜单项。

站点信息：
- 核心关键词：${ctx.keyword}
- 网站标题：${ctx.title}
- 网站描述：${ctx.desc}

【col1 站内导航】固定4项，标题自然融入核心关键词，不要生硬堆砌：
1. 核心关键词+首页类标题 → ${links.homeUrl}
2. 联系客服类标题 → ${links.contactUrl}
3. 核心关键词+核心业务词标题（按行业习惯，如"出租/搭建/解决方案"） → ${links.tgUrl}
4. 核心关键词+博客/教程类标题 → ${links.blogUrl}

【col2 权威外链】4项：与核心关键词行业强相关的真实权威网站。
- 只能用你百分之百确定真实存在的知名网站：维基百科相关词条、行业巨头官网、知名平台官网
- 宁可只填该网站的域名首页，也绝对不要编造不确定的深层路径
- 标题用中文，体现与行业的关联

【col3 联系方式】固定5项：
1. "联系TG客服" → ${links.tgUrl}
2. "WhatsApp咨询" → ${links.wsUrl}
3. "电话 +${links.phone}" → tel:+${links.phone}
4. "Facebook主页" → ${links.fbUrl}
5. "隐私政策" → ${links.privacyUrl}（正规站点必备，放联系/关于列符合惯例）

【列标题】为三列各起一个简短标题（2-6字，可含关键词核心词）：
- col1_title：站内导航类（如"产品服务"）
- col2_title：行业资源类（如"行业伙伴"）
- col3_title：联系类（如"联系我们"）

【品牌宣传】替换页脚"FOLLOW US"区块：
- brand_title：超短口号，6-12字，朗朗上口易记，风格类似"做支付 用塔塔"，必须包含品牌名或核心关键词
- brand_slogan：一句28字以内的补充宣传语，强调核心卖点

只输出严格的JSON，不要任何解释或markdown标记：
{"col1":[{"title":"","url":""}],"col2":[{"title":"","url":""}],"col3":[{"title":"","url":""}],"col1_title":"","col2_title":"","col3_title":"","brand_title":"","brand_slogan":""}`;
    }

    // 意图架构方案的可用 URL 池：站点已存在的地址（原菜单各页 + 首页/博客/联系），从根上杜绝 404
    getIntentAllowedUrls(menu) {
        const links = this.getMenuInputs();
        const list = [
            { url: links.homeUrl, hint: '首页' },
            { url: links.blogUrl, hint: '博客' },
            { url: links.contactUrl, hint: '联系页' }
        ];
        (menu.items || []).forEach(it => {
            if (it.url && !list.some(x => x.url === it.url)) {
                list.push({ url: it.url, hint: `现有页面（原菜单名：${it.title}）` });
            }
        });
        return list;
    }

    buildMainRenamePrompt(ctx, menu) {
        return `你是SEO站点架构师。主菜单保留原有URL不变，只重写菜单名称。

站点信息：
- 核心关键词：${ctx.keyword}
- 网站标题：${ctx.title}
- 网站描述：${ctx.desc}

当前主菜单（共${menu.items.length}项，URL的slug可提示该页面定位）：
${menu.items.map((it, i) => `${i + 1}. ${it.title} → ${it.url}`).join('\n')}

命名规则（重要）：
1. 每项代表一个**不同的子意图/业务角度**（如 出租、搭建、费率、通道、教程、联系），参考该项URL的slug判断页面定位
2. **严禁同义变体堆砌**：不能出现多个与核心关键词同义的名称并列（这会被谷歌判为关键词堆砌）
3. 核心关键词最多完整出现在2个菜单项中，其余用业务词自然表达
4. 名称为中文，2-8个字
5. 数量必须正好${menu.items.length}项，顺序与原菜单一一对应

只输出严格JSON，不要解释：
{"items":[{"title":"新名称","url":"对应原URL"}]}`;
    }

    buildMainIntentPrompt(ctx, menu, links) {
        const allowed = this.getIntentAllowedUrls(menu);
        return `你是SEO站点架构师。为主菜单设计"意图架构"方案：5-7个菜单项，每项代表一个独立的搜索子意图。

站点信息：
- 核心关键词：${ctx.keyword}
- 网站标题：${ctx.title}
- 网站描述：${ctx.desc}

子意图拆分参考（按行业实际选择）：出租/租用、搭建/定制开发、费率/价格、支付通道/地区、教程/博客、联系/演示。
**严禁同义变体**：不能出现多个与核心关键词同义的菜单项并列，核心关键词最多完整出现在2项中。

可用URL列表（每项的url**只能从下面选择**，禁止编造；按语义最匹配的原则分配，尽量分散使用不同URL）：
${allowed.map(a => `- ${a.url} （${a.hint}）`).join('\n')}

只输出严格JSON，不要解释：
{"items":[{"title":"菜单名(2-8字中文)","url":"从列表选择"}]}`;
    }

    parseMenuItems(content, assignment) {
        const start = content.indexOf('{');
        const end = content.lastIndexOf('}');
        if (start === -1 || end <= start) throw new Error('AI 返回中没有 JSON');
        const data = JSON.parse(content.slice(start, end + 1));
        let items = Array.isArray(data.items) ?
            data.items.filter(it => it && it.title && it.url) : [];

        if (assignment.scheme === 'main_rename') {
            if (items.length !== assignment.menu.items.length) {
                throw new Error(`「${assignment.menu.name}」生成数量不匹配（期望${assignment.menu.items.length}，实际${items.length}），请重试`);
            }
            // URL 强制沿用原菜单，只取 AI 的新名称，双保险防篡改
            items = items.map((it, i) => ({ title: it.title, url: assignment.menu.items[i].url }));
        } else {
            const allowed = new Set(this.getIntentAllowedUrls(assignment.menu).map(a => a.url));
            items = items.filter(it => allowed.has(it.url));
            if (items.length < 3) {
                throw new Error(`「${assignment.menu.name}」有效菜单项不足（AI 使用了列表外的URL），请重试`);
            }
        }
        return items;
    }

    parseMenuPlan(content) {
        const start = content.indexOf('{');
        const end = content.lastIndexOf('}');
        if (start === -1 || end <= start) throw new Error('AI 返回中没有 JSON');
        const plan = JSON.parse(content.slice(start, end + 1));
        ['col1', 'col2', 'col3'].forEach(key => {
            if (!Array.isArray(plan[key]) || plan[key].length === 0) {
                throw new Error(`AI 方案缺少 ${key}`);
            }
            plan[key] = plan[key].filter(it => it && it.title && it.url);
        });
        return plan;
    }

    async menuPreviewPlan() {
        const apiKey = this.$('gtr-apikey').value.trim();
        const claudeModel = this.$('gtr-model').value;
        const keyword = this.$('gtr-keywords').value.split(/[,，]/)[0].trim();

        if (!apiKey || !claudeModel) return this.showResult('请先在上方填写并测试 Claude API Key、选择模型');
        if (!keyword) return this.showResult('请先填写核心关键词');
        if (!this.wpMenus) return this.showResult('请先点击"读取菜单"');

        const btn = this.$('gtr-menu-preview');
        btn.disabled = true;
        try {
            const ctx = {
                keyword: keyword,
                title: this.$('gtr-title').value.trim(),
                desc: this.$('gtr-desc').value.trim()
            };
            const links = this.getMenuInputs();

            const assignments = [];
            this.el.querySelectorAll('.gtr-menu-scheme').forEach(select => {
                if (select.value === 'skip') return;
                const menu = this.wpMenus.find(m => m.id === parseInt(select.dataset.menuId, 10));
                if (menu) assignments.push({ menu: menu, scheme: select.value });
            });
            if (assignments.length === 0) {
                this.showResult('没有菜单被分配方案（全部为"不处理"）');
                return;
            }

            const plan = { perMenu: {} };

            // 页脚三列方案（有菜单分配到 col1/col2/col3 时生成一次）
            if (assignments.some(a => a.scheme.startsWith('col'))) {
                this.showResult('AI 正在生成页脚三列方案...', true);
                const response = await this.replacer.callAPI(apiKey, this.buildMenuPlanPrompt(ctx, links), claudeModel);
                if (!response || !response.success) {
                    throw new Error(response?.error || 'API 调用失败');
                }
                Object.assign(plan, this.parseMenuPlan(response.content));
            }

            // 主菜单方案（换名/意图架构，按菜单逐个生成）
            for (const a of assignments) {
                if (!a.scheme.startsWith('main_')) continue;
                this.showResult(`AI 正在生成「${a.menu.name}」的${this.SCHEME_NAMES[a.scheme]}方案...`, true);
                const prompt = a.scheme === 'main_rename' ?
                    this.buildMainRenamePrompt(ctx, a.menu) :
                    this.buildMainIntentPrompt(ctx, a.menu, links);
                const response = await this.replacer.callAPI(apiKey, prompt, claudeModel);
                if (!response || !response.success) {
                    throw new Error(response?.error || 'API 调用失败');
                }
                plan.perMenu[a.menu.id] = {
                    scheme: a.scheme,
                    menuName: a.menu.name,
                    items: this.parseMenuItems(response.content, a)
                };
            }

            this.menuPlan = plan;
            this.renderMenuPlan();
            this.showResult('方案已生成，请检查预览无误后点"应用替换"');
        } catch (e) {
            this.showResult(`生成方案失败：${e.message}`);
        } finally {
            btn.disabled = false;
        }
    }

    renderMenuPlan() {
        const box = this.$('gtr-menu-plan');
        box.innerHTML = '';
        const appendItems = (headText, items) => {
            const head = document.createElement('div');
            head.className = 'gtr-menu-plan-head';
            head.textContent = headText;
            box.appendChild(head);
            items.forEach(item => {
                const row = document.createElement('div');
                row.className = 'gtr-item';
                const text = document.createElement('span');
                text.className = 'gtr-item-text';
                text.textContent = `${item.title} → ${item.url}`;
                text.title = item.url;
                row.appendChild(text);
                box.appendChild(row);
            });
        };

        ['col1', 'col2', 'col3'].forEach(key => {
            if (!Array.isArray(this.menuPlan[key]) || this.menuPlan[key].length === 0) return;
            const colTitle = this.menuPlan[key + '_title'];
            appendItems(this.SCHEME_NAMES[key] + (colTitle ? `｜列标题：${colTitle}` : ''), this.menuPlan[key]);
        });

        Object.values(this.menuPlan.perMenu || {}).forEach(pm => {
            appendItems(`「${pm.menuName}」·${this.SCHEME_NAMES[pm.scheme]}`, pm.items);
        });

        if (this.menuPlan.brand_title || this.menuPlan.brand_slogan) {
            const head = document.createElement('div');
            head.className = 'gtr-menu-plan-head';
            head.textContent = '品牌宣传（替换 FOLLOW US 区块）';
            box.appendChild(head);

            const row = document.createElement('div');
            row.className = 'gtr-item';
            const text = document.createElement('span');
            text.className = 'gtr-item-text';
            text.textContent = `${this.menuPlan.brand_title || ''}｜${this.menuPlan.brand_slogan || ''}`;
            row.appendChild(text);
            box.appendChild(row);
        }

        box.style.display = 'block';
    }

    async menuApply() {
        if (!this.wpMenus) return this.showResult('请先点击"读取菜单"');
        if (!this.menuPlan) return this.showResult('请先点击"AI生成方案"并检查预览');

        const targets = [];
        this.el.querySelectorAll('.gtr-menu-scheme').forEach(select => {
            if (select.value !== 'skip') {
                const menu = this.wpMenus.find(m => m.id === parseInt(select.dataset.menuId, 10));
                if (menu) targets.push({ menu: menu, scheme: select.value });
            }
        });
        if (targets.length === 0) return this.showResult('没有菜单被分配方案（全部为"不处理"）');

        // 按方案类型取对应的菜单项：col* 用全局三列方案，main_* 用该菜单专属方案
        const resolveItems = (t) => {
            if (t.scheme.startsWith('main_')) {
                const pm = this.menuPlan.perMenu && this.menuPlan.perMenu[t.menu.id];
                return pm && pm.scheme === t.scheme ? pm.items : null;
            }
            const items = this.menuPlan[t.scheme];
            return Array.isArray(items) && items.length > 0 ? items : null;
        };

        for (const t of targets) {
            if (!resolveItems(t)) {
                return this.showResult(`「${t.menu.name}」的方案（${this.SCHEME_NAMES[t.scheme]}）尚未生成或方案已变更，请先点"AI生成方案"`);
            }
        }

        const summary = targets.map(t => `「${t.menu.name}」→ ${this.SCHEME_NAMES[t.scheme]}（${resolveItems(t).length}项）`).join('\n');
        const ok = window.confirm(
            `将替换以下菜单的全部菜单项（原有项会被清空，全站立即生效）：\n\n${summary}\n\n确定应用？`
        );
        if (!ok) return this.showResult('已取消');

        const btn = this.$('gtr-menu-apply');
        btn.disabled = true;
        try {
            let done = 0;
            for (const t of targets) {
                this.showResult(`正在替换「${t.menu.name}」(${done + 1}/${targets.length})...`, true);
                await this.replacer.replaceWpMenuItems(t.menu.id, resolveItems(t));
                done++;
            }

            // 更新页脚挂件：列标题（按挂件引用的菜单精确匹配）+ FOLLOW US 品牌宣传
            let widgetNote = '';
            try {
                this.showResult('正在更新列标题与品牌宣传语...', true);
                widgetNote = await this.updateFooterWidgets(targets);
            } catch (e) {
                widgetNote = `；列标题/宣传语更新失败：${e.message}（可到 外观→挂件 手动改）`;
            }

            this.showResult(`已替换 ${done} 个菜单${widgetNote}，前台刷新即可看到`);
            setTimeout(() => this.menuLoad(), 800);
        } catch (e) {
            this.showResult(`应用失败：${e.message}`);
        } finally {
            btn.disabled = false;
        }
    }

    // 通过挂件 REST API 改列标题和 FOLLOW US 区块。
    // 列标题：找到引用了对应菜单的"导航菜单"挂件改其 title；
    // 品牌宣传：页脚区域的文本挂件，title 换口号、正文换宣传语
    async updateFooterWidgets(targets) {
        // context=edit 必不可少：默认 view 模式不返回挂件的 instance 配置
        const widgets = await this.replacer.wpRest('/wp/v2/widgets?per_page=100&context=edit');
        let titleCount = 0;
        let brandDone = false;
        let skipped = 0;

        for (const t of targets) {
            const colTitle = this.menuPlan[t.scheme + '_title'];
            if (!colTitle) continue;

            const widget = widgets.find(w =>
                w.id_base === 'nav_menu' &&
                w.instance && w.instance.raw &&
                parseInt(w.instance.raw.nav_menu, 10) === t.menu.id
            );
            if (!widget) {
                skipped++;
                continue;
            }

            await this.replacer.wpRest(`/wp/v2/widgets/${widget.id}`, {
                method: 'POST',
                body: {
                    id: widget.id,
                    instance: { raw: Object.assign({}, widget.instance.raw, { title: colTitle }) }
                }
            });
            titleCount++;
        }

        if (this.menuPlan.brand_title || this.menuPlan.brand_slogan) {
            const textWidget = widgets.find(w =>
                w.id_base === 'text' && /footer/i.test(w.sidebar || ''));
            if (textWidget && textWidget.instance && textWidget.instance.raw) {
                await this.replacer.wpRest(`/wp/v2/widgets/${textWidget.id}`, {
                    method: 'POST',
                    body: {
                        id: textWidget.id,
                        instance: {
                            raw: Object.assign({}, textWidget.instance.raw, {
                                title: this.menuPlan.brand_title || textWidget.instance.raw.title,
                                text: this.menuPlan.brand_slogan || textWidget.instance.raw.text
                            })
                        }
                    }
                });
                brandDone = true;
            }
        }

        let note = `，已更新 ${titleCount} 个列标题`;
        if (brandDone) note += '和品牌宣传语';
        if (skipped > 0) note += `（${skipped} 个列标题未找到对应挂件，可手动改）`;
        return note;
    }

    // sticky: 进度类消息不自动消失，直到被下一条消息覆盖
    showResult(message, sticky) {
        const el = this.$('gtr-result');
        el.textContent = message;
        if (sticky) return;
        setTimeout(() => {
            if (el.textContent === message) el.textContent = '';
        }, 10000);
    }
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
        new GutenbergTextReplacer();
    });
} else {
    new GutenbergTextReplacer();
}
